# -*- coding: utf-8 -*-
"""音乐搜索与下载（参考 Melody 的做法：先搜再取直链，取不到就明确说不可下载）

为什么单开一套队列而不复用动漫任务队列：
动漫任务的核心是「源 → 剧集 → m3u8/磁力」，任务表、命名方案、番剧库扫描都挂在那条链上；
音乐是「歌曲 → 外链 → mp3 + lrc + 封面」，没有剧集概念，硬塞进 download_manager
会让番剧库把音乐目录当成番剧扫进去。所以这里只复用它的两样东西：
  · core.download_engine 的 TaskControl（进度/暂停/取消的状态容器）
  · logging_setup 的 logger 与前端同一条 Socket 通道（事件名 music_update）
"""
from __future__ import annotations

import os
import re
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import List

import requests

from .config import config
from .logging_setup import get_logger
from .lyrics import lyrics_service, write_lyric_file
from .utils import human_size, sanitize_filename

logger = get_logger(__name__)

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
MUSIC_DIR_NAME = "音乐"


class MusicError(Exception):
    pass


def _session() -> requests.Session:
    s = requests.Session()
    s.headers.update({
        "User-Agent": UA,
        "Referer": "https://music.163.com/",
        "Accept": "*/*",
    })
    return s


def _num(v, default=0):
    try:
        return int(v)
    except (TypeError, ValueError):
        return default


class MusicManager:
    """搜索 + 下载。下载在后台线程池里跑，进度通过 broadcaster 推给前端。"""

    def __init__(self, broadcaster=None, workers: int = 2):
        self.broadcaster = broadcaster
        self._lock = threading.RLock()
        self._tasks: dict[str, dict] = {}
        self._task_lyrics: dict[str, dict] = {}
        self._pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="music")
        self._session = _session()

    # ------------------------------------------------------------ 事件
    def _emit(self, task: dict) -> None:
        if not self.broadcaster:
            return
        try:
            self.broadcaster("music_update", dict(task))
        except Exception:  # noqa: BLE001
            pass

    # ------------------------------------------------------------ 搜索
    def search(self, keyword: str, limit: int = 20) -> List[dict]:
        keyword = (keyword or "").strip()
        if not keyword:
            return []
        limit = max(1, min(_num(limit, 20), 50))
        try:
            resp = self._session.post(
                "https://music.163.com/api/search/get/web",
                data={"s": keyword, "type": 1, "limit": limit, "offset": 0,
                      "total": "true", "csrf_token": ""},
                timeout=12,
            )
            payload = resp.json() or {}
        except Exception as exc:  # noqa: BLE001
            raise MusicError("搜索失败：%s" % str(exc)[:120]) from exc

        songs = ((payload.get("result") or {}).get("songs")) or []
        out = []
        for song in songs:
            artists = "、".join(a.get("name") or "" for a in (song.get("artists") or []) if a.get("name"))
            album = song.get("album") or {}
            out.append({
                "song_id": str(song.get("id") or ""),
                "name": song.get("name") or "",
                "artist": artists or "未知歌手",
                "album": album.get("name") or "",
                "cover": album.get("picUrl") or "",
                "duration": _num(song.get("duration"), 0) or _num(song.get("dt"), 0),
            })
        if out:
            self._fill_covers(out)
        return out

    def _fill_covers(self, songs: List[dict]) -> None:
        """搜索接口这一版不返封面，补一次详情；失败就留空，不影响搜索本身。"""
        ids = "[%s]" % ",".join(s["song_id"] for s in songs if s.get("song_id"))
        try:
            detail = self._session.get(
                "https://music.163.com/api/song/detail", params={"ids": ids}, timeout=12
            ).json() or {}
        except Exception as exc:  # noqa: BLE001
            logger.debug("补封面失败：%s", exc)
            return
        by_id = {}
        for item in detail.get("songs") or []:
            album = item.get("album") or {}
            by_id[str(item.get("id") or "")] = {
                "cover": album.get("picUrl") or "",
                "album": album.get("name") or "",
            }
        for song in songs:
            extra = by_id.get(song["song_id"]) or {}
            if not song.get("cover") and extra.get("cover"):
                song["cover"] = extra["cover"]
            if not song.get("album") and extra.get("album"):
                song["album"] = extra["album"]

    # ------------------------------------------------------------ 直链
    def resolve(self, song_id: str) -> str:
        """拿可下载的音频直链；拿不到就抛 MusicError 并说明原因。"""
        song_id = str(song_id or "").strip()
        if not song_id.isdigit():
            raise MusicError("歌曲 id 不合法")
        try:
            resp = self._session.get(
                "https://music.163.com/song/media/outer/url?id=%s.mp3" % song_id,
                allow_redirects=True, stream=True, timeout=15,
            )
            ctype = (resp.headers.get("Content-Type") or "").lower()
            final = resp.url or ""
            resp.close()
        except Exception as exc:  # noqa: BLE001
            raise MusicError("解析直链失败：%s" % str(exc)[:120]) from exc

        if ctype.startswith("audio/") and "404" not in final:
            return final
        raise MusicError("这首没有可下载的外链（平台只给会员或无版权），换一首试试")

    # ------------------------------------------------------------ 提交
    def submit(self, song: dict, lyric_candidate_id: str = "") -> dict:
        name = (song.get("name") or "").strip()
        song_id = str(song.get("song_id") or "").strip()
        if not name or not song_id:
            raise MusicError("缺少歌名或歌曲 id")
        lyric_candidate_id = str(lyric_candidate_id or song.get("lyric_candidate_id") or "").strip()
        selected_lyric = None
        if lyric_candidate_id:
            cand = lyrics_service.get_candidate(lyric_candidate_id)
            if not cand or not str(cand.get("text") or "").strip():
                raise MusicError("所选歌词版本已失效，请重新搜索选择")
            selected_lyric = {
                "candidate_id": lyric_candidate_id,
                "text": str(cand.get("text") or ""),
                "source_label": str(cand.get("source_label") or ""),
                "kind_label": str(cand.get("kind_label") or ""),
            }
        task_id = uuid.uuid4().hex[:16]
        task = {
            "id": task_id,
            "song_id": song_id,
            "name": name,
            "artist": (song.get("artist") or "未知歌手").strip(),
            "album": (song.get("album") or "").strip(),
            "cover": (song.get("cover") or "").strip(),
            "duration": _num(song.get("duration"), 0),
            "status": "queued",
            "progress": 0.0,
            "done_bytes": 0,
            "total_bytes": 0,
            "speed": 0,
            "save_path": "",
            "message": "排队中",
            "error": "",
            "lyric_candidate_id": lyric_candidate_id,
            "lyric_version": ("%s · %s" % (selected_lyric["source_label"], selected_lyric["kind_label"])).strip(" ·") if selected_lyric else "",
            "created_at": time.time(),
        }
        with self._lock:
            self._tasks[task_id] = task
            if selected_lyric:
                self._task_lyrics[task_id] = selected_lyric
        self._emit(task)
        self._pool.submit(self._run, task_id)
        return task

    def list(self) -> List[dict]:
        with self._lock:
            items = sorted(self._tasks.values(), key=lambda t: t["created_at"], reverse=True)
        return [dict(t) for t in items]

    def clear_finished(self) -> int:
        with self._lock:
            done = [tid for tid, t in self._tasks.items()
                    if t["status"] in ("completed", "failed", "canceled")]
            for tid in done:
                self._tasks.pop(tid, None)
                self._task_lyrics.pop(tid, None)
        return len(done)

    def _patch(self, task_id: str, **fields) -> dict:
        with self._lock:
            task = self._tasks.get(task_id)
            if not task:
                return {}
            task.update(fields)
            snapshot = dict(task)
        self._emit(snapshot)
        return snapshot

    # ------------------------------------------------------------ 下载
    def _target_path(self, task: dict) -> str:
        base = os.path.join(config.music_dir(),
                            sanitize_filename(task["artist"], 60) or "未知歌手")
        os.makedirs(base, exist_ok=True)
        return os.path.join(base, (sanitize_filename(task["name"], 80) or task["song_id"]) + ".mp3")

    def _run(self, task_id: str) -> None:
        with self._lock:
            task = dict(self._tasks.get(task_id) or {})
        if not task:
            return
        try:
            self._patch(task_id, status="resolving", message="解析下载地址")
            url = self.resolve(task["song_id"])
            self._patch(task_id, status="downloading", message="开始下载")
            target = self._target_path(task)
            if os.path.exists(target) and os.path.getsize(target) > 1024:
                size = os.path.getsize(target)
                updated = self._consume_selected_lyric(task_id, target)
                self._patch(task_id, status="completed", save_path=target,
                            total_bytes=size, done_bytes=size, progress=100.0,
                            speed=0, message="已存在，已更新歌词版本" if updated else "已存在，跳过")
                logger.info("音乐已存在，%s：%s", "已更新所选歌词" if updated else "跳过", target)
                return
            self._fetch_file(task_id, url, target)
            self._write_sidecars(task_id, task, target)
            size = os.path.getsize(target) if os.path.exists(target) else 0
            self._patch(task_id, status="completed", save_path=target,
                        total_bytes=size, done_bytes=size, progress=100.0,
                        speed=0, message="完成 %s" % human_size(size))
            logger.info("音乐下载完成：%s - %s -> %s", task["artist"], task["name"], target)
        except MusicError as exc:
            self._patch(task_id, status="failed", error=str(exc), message=str(exc), speed=0)
            logger.warning("音乐下载失败：%s - %s（%s）", task.get("artist"), task.get("name"), exc)
        except Exception as exc:  # noqa: BLE001
            self._patch(task_id, status="failed", error=str(exc)[:200],
                        message="下载失败：%s" % str(exc)[:160], speed=0)
            logger.error("音乐下载异常：%s", exc, exc_info=True)
        finally:
            with self._lock:
                self._task_lyrics.pop(task_id, None)

    def _fetch_file(self, task_id: str, url: str, target: str) -> None:
        tmp = target + ".part"
        started = time.time()
        done = 0
        total = 0
        try:
            with self._session.get(url, stream=True, timeout=20) as resp:
                if resp.status_code != 200:
                    raise MusicError("下载返回 %s" % resp.status_code)
                total = _num(resp.headers.get("Content-Length"), 0)
                chunk = 256 * 1024
                last = 0.0
                with open(tmp, "wb") as fh:
                    for block in resp.iter_content(chunk):
                        if not block:
                            continue
                        fh.write(block)
                        done += len(block)
                        now = time.time()
                        if now - last >= 0.3:
                            last = now
                            speed = done / max(0.001, now - started)
                            progress = (done / total * 100.0) if total else 0.0
                            self._patch(task_id, done_bytes=done, total_bytes=total,
                                        progress=round(progress, 1), speed=round(speed))
            if done < 1024:
                raise MusicError("拿到的文件只有 %s，可能不是音频" % human_size(done))
            os.replace(tmp, target)
        finally:
            if os.path.exists(tmp):
                try:
                    os.remove(tmp)
                except OSError:
                    pass

    def _consume_selected_lyric(self, task_id: str, target: str) -> bool:
        """写入用户所选的歌词版本（若存在）；每次任务只消费一次。"""
        with self._lock:
            selected = self._task_lyrics.pop(task_id, None)
        if not selected:
            return False
        text = str(selected.get("text") or "").strip()
        if not text:
            return False
        try:
            lrc_path = write_lyric_file(target, text)
            logger.info("已写入所选歌词版本：%s（%s）", lrc_path, selected.get("candidate_id") or "")
            return True
        except Exception as exc:  # noqa: BLE001
            logger.warning("所选歌词写入失败：%s", exc)
            return False

    def _write_sidecars(self, task_id: str, task: dict, target: str) -> None:
        """歌词与封面放在同目录同名，播放器能自动认出来；失败不影响下载结果。
        若任务带了用户选择的歌词版本，优先写入所选版本；否则沿用默认自动抓取。"""
        base, _ = os.path.splitext(target)
        if not self._consume_selected_lyric(task_id, target):
            try:
                lyric = self._session.get(
                    "https://music.163.com/api/song/lyric",
                    params={"id": task["song_id"], "lv": 1, "kv": 1, "tv": -1},
                    timeout=12,
                ).json() or {}
                text = ((lyric.get("lrc") or {}).get("lyric")) or ""
                if text.strip() and not os.path.exists(base + ".lrc"):
                    with open(base + ".lrc", "w", encoding="utf-8") as fh:
                        fh.write(text)
            except Exception as exc:  # noqa: BLE001
                logger.debug("歌词写入失败：%s", exc)
        cover = (task.get("cover") or "").strip()
        if not cover or os.path.exists(base + ".jpg"):
            return
        try:
            resp = self._session.get(cover, timeout=15)
            if resp.status_code == 200 and resp.content[:3] == b"\xff\xd8\xff":
                with open(base + ".jpg", "wb") as fh:
                    fh.write(resp.content)
        except Exception as exc:  # noqa: BLE001
            logger.debug("封面写入失败：%s", exc)


def _attach_broadcaster(manager: MusicManager, emitter) -> MusicManager:
    manager.broadcaster = emitter
    return manager


music_manager = MusicManager()


def set_broadcaster(emitter) -> None:
    _attach_broadcaster(music_manager, emitter)
