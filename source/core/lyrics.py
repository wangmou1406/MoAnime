# -*- coding: utf-8 -*-
"""多来源歌词候选：网易云音乐 + LRCLIB（公开免费歌词库）。

只负责三件事，不依赖 Flask，方便单测：
  · search()       按歌名/歌手/专辑/时长聚合歌词候选（同名不同版本 + 原文/翻译/罗马音 + LRCLIB）
  · get_candidate() 按候选 id 取回歌词文本（内存缓存；缓存失效时按来源重新拉取）
  · save_local()   校验本地音频位于音乐目录内，把选中的歌词原子写入同名 .lrc

候选会在内存中缓存一段时间，供随后的写盘 / 在线下载任务按 candidate_id 取用。
"""
from __future__ import annotations

import hashlib
import os
import re
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Dict, List, Optional, Tuple

import requests

from .config import config
from .logging_setup import get_logger
from .media import AUDIO_EXTS

logger = get_logger("moanime.lyrics")

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36")
NETEASE_REFERER = "https://music.163.com/"
MAX_TEXT = 120_000
MAX_CANDIDATES = 18
CACHE_TTL = 1800
SEARCH_CACHE_TTL = 300

_NETEASE_KINDS = {
    "lrc": ("lrc", "原文"),
    "tlyric": ("translation", "翻译"),
    "romalrc": ("romaji", "罗马音"),
}
_NETEASE_TOKENS = {"lrc": "lrc", "translation": "tlyric", "romaji": "romalrc"}


class LyricsError(Exception):
    pass


def _session() -> requests.Session:
    s = requests.Session()
    s.headers.update({
        "User-Agent": UA,
        "Referer": NETEASE_REFERER,
        "Accept": "*/*",
    })
    return s


def _num(v, default=0):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return default


def _short_error(exc: BaseException) -> str:
    msg = str(exc).strip() or exc.__class__.__name__
    return msg[:180]


def _clean_text(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    text = value.replace("\ufeff", "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if len(text) > MAX_TEXT:
        text = text[:MAX_TEXT].rstrip()
    return text


def _norm(value: Any) -> str:
    s = str(value or "").lower()
    s = re.sub(r"[\s\-_.·'\"“”‘’]+", "", s)
    return s


def _base_norm(value: Any) -> str:
    s = str(value or "").lower()
    s = re.sub(r"[（(\[【].*?[）)\]】]", "", s)
    return _norm(s)


def _known_artist(artist: Any) -> bool:
    a = str(artist or "").strip()
    return bool(a) and a not in ("未知歌手", "未知", "Unknown", "unknown")


def _detect_version(title: Any, album: Any = "") -> str:
    raw = (str(title or "") + " " + str(album or "")).lower()
    rules = [
        ("现场", "Live"), ("live", "Live"), ("演唱会", "Live"), ("unplugged", "Live"),
        ("伴奏", "伴奏"), ("instrumental", "伴奏"), ("off vocal", "伴奏"), ("karaoke", "伴奏"),
        ("纯音乐", "纯音乐"), ("remix", "Remix"), ("dj", "DJ版"), ("翻唱", "翻唱"), ("cover", "翻唱"),
        ("钢琴", "钢琴版"), ("piano", "钢琴版"), ("吉他", "吉他版"), ("guitar", "吉他版"),
        ("加速", "加速版"), ("降调", "降调版"), ("demo", "Demo"), ("acoustic", "Acoustic"),
    ]
    for needle, label in rules:
        if needle in raw:
            return label
    return "原版/其他"


def _score(name: str, artist: str, album: str, duration: int,
           title: str, cand_artist: str, cand_album: str, cand_duration: int) -> float:
    n_name, n_title = _norm(name), _norm(title)
    b_name, b_title = _base_norm(name), _base_norm(title)
    score = 0.0
    if n_name and n_title:
        if n_name == n_title:
            score += 1.0
        elif b_name and b_title and b_name == b_title:
            score += 0.85
        elif (n_name in n_title or n_title in n_name) and min(len(n_name), len(n_title)) >= 2:
            score += 0.55
    if score == 0.0 and b_name and b_title and (b_name in b_title or b_title in b_name):
        score += 0.35
    if score == 0.0:
        return 0.0
    if _known_artist(artist):
        a, b = _norm(artist), _norm(cand_artist)
        if a and b:
            if a == b:
                score += 0.5
            elif a in b or b in a:
                score += 0.35
    else:
        score += 0.15
    if _norm(album) and _norm(cand_album) and (_norm(album) in _norm(cand_album) or _norm(cand_album) in _norm(album)):
        score += 0.15
    if duration and cand_duration:
        diff = abs(int(duration) - int(cand_duration))
        if diff <= 2:
            score += 0.25
        elif diff <= 5:
            score += 0.12
        elif diff <= 15:
            score += 0.03
    return score


def _text_hash(text: str) -> str:
    return hashlib.sha1(re.sub(r"\s+", "", text).encode("utf-8", "ignore")).hexdigest()


def _make_candidate(cid: str, source: str, source_label: str, kind: str, kind_label: str,
                    version: str, title: str, artist: str, album: str, duration: int,
                    text: str, score: float = 0.0, order: int = 0) -> Dict[str, Any]:
    return {
        "id": cid,
        "source": source,
        "source_label": source_label,
        "kind": kind,
        "kind_label": kind_label,
        "version": version or "原版/其他",
        "title": str(title or ""),
        "artist": str(artist or ""),
        "album": str(album or ""),
        "duration": int(duration or 0),
        "text": text,
        "_score": float(score),
        "_order": int(order),
    }


def _public(candidate: Dict[str, Any]) -> Dict[str, Any]:
    return {k: v for k, v in candidate.items() if not k.startswith("_")}


def _ensure_newline(text: str) -> str:
    t = text.replace("\r\n", "\n").replace("\r", "\n").rstrip()
    return t + "\n"


def _atomic_write_text(path: str, text: str) -> None:
    directory = os.path.dirname(path) or "."
    fd, tmp = tempfile.mkstemp(prefix=".mo-lyric-", suffix=".tmp", dir=directory)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
            fh.flush()
            try:
                os.fsync(fh.fileno())
            except OSError:
                pass
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


def write_lyric_file(audio_path: str, text: str) -> str:
    """把歌词写到音频同目录同名的 .lrc；调用方负责路径校验。"""
    base, _ = os.path.splitext(audio_path)
    lrc_path = base + ".lrc"
    _atomic_write_text(lrc_path, _ensure_newline(text))
    return lrc_path


class LyricsService:
    """聚合网易云与 LRCLIB 的歌词候选，并缓存候选文本。"""

    def __init__(self) -> None:
        self._session = _session()
        self._lock = threading.RLock()
        self._cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}
        self._search_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}

    # ------------------------------------------------------------ 缓存
    def reset_cache(self) -> None:
        with self._lock:
            self._cache.clear()
            self._search_cache.clear()

    def _remember(self, candidate: Dict[str, Any]) -> None:
        now = time.time()
        with self._lock:
            self._cache[candidate["id"]] = (now, dict(candidate))
            if len(self._cache) > 500:
                items = sorted(self._cache.items(), key=lambda kv: kv[1][0])
                for key, _ in items[: len(self._cache) - 350]:
                    self._cache.pop(key, None)

    def _cached(self, cid: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            item = self._cache.get(cid)
            if not item:
                return None
            stamp, cand = item
            if time.time() - stamp > CACHE_TTL:
                self._cache.pop(cid, None)
                return None
            return dict(cand)

    def _search_cached(self, key: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            item = self._search_cache.get(key)
            if not item:
                return None
            stamp, data = item
            if time.time() - stamp > SEARCH_CACHE_TTL:
                self._search_cache.pop(key, None)
                return None
            return {"candidates": [dict(c) for c in data["candidates"]],
                    "sources": [dict(s) for s in data["sources"]]}

    def _search_remember(self, key: str, data: Dict[str, Any]) -> None:
        with self._lock:
            self._search_cache[key] = (time.time(), {
                "candidates": [dict(c) for c in data["candidates"]],
                "sources": [dict(s) for s in data["sources"]],
            })
            if len(self._search_cache) > 150:
                items = sorted(self._search_cache.items(), key=lambda kv: kv[1][0])
                for k, _ in items[: len(self._search_cache) - 100]:
                    self._search_cache.pop(k, None)

    # ------------------------------------------------------------ 网易云
    def _fetch_netease_search(self, keyword: str, limit: int = 12) -> List[Dict[str, Any]]:
        resp = self._session.post(
            "https://music.163.com/api/search/get/web",
            data={"s": keyword, "type": 1, "limit": limit, "offset": 0, "total": "true", "csrf_token": ""},
            timeout=8,
        )
        if getattr(resp, "status_code", 200) != 200:
            raise LyricsError("网易云搜索返回 %s" % resp.status_code)
        payload = resp.json() or {}
        songs = ((payload.get("result") or {}).get("songs")) or []
        out: List[Dict[str, Any]] = []
        for song in songs:
            if not isinstance(song, dict):
                continue
            sid = str(song.get("id") or "").strip()
            if not sid:
                continue
            artists = "、".join(a.get("name") or "" for a in (song.get("artists") or []) if a.get("name"))
            album = song.get("album") or {}
            dur = _num(song.get("duration"), 0) or _num(song.get("dt"), 0)
            if dur > 10000:  # 网易云搜索接口的 duration 是毫秒
                dur = int(round(dur / 1000.0))
            out.append({
                "id": sid,
                "name": song.get("name") or "",
                "artist": artists or "未知歌手",
                "album": album.get("name") or "",
                "duration": dur,
            })
        return out

    def _fetch_netease_lyric(self, song_id: str) -> Dict[str, Any]:
        resp = self._session.get(
            "https://music.163.com/api/song/lyric",
            params={"id": str(song_id), "lv": 1, "kv": 1, "tv": 1, "rv": 1},
            timeout=6,
        )
        if getattr(resp, "status_code", 200) != 200:
            raise LyricsError("网易云歌词返回 %s" % resp.status_code)
        data = resp.json() or {}
        return data if isinstance(data, dict) else {}

    def _netease_candidates(self, name: str, artist: str, album: str, duration: int, song_id: str) -> List[Dict[str, Any]]:
        raw_songs: List[Dict[str, Any]] = []
        given = str(song_id or "").strip()
        if given.isdigit():
            raw_songs.append({"id": given, "name": name, "artist": artist or "未知歌手",
                              "album": album, "duration": int(duration or 0)})
        seen_ids = {s["id"] for s in raw_songs}
        queries = [name]
        if _known_artist(artist):
            queries.append((name + " " + artist).strip())
        last_err: Optional[BaseException] = None
        succeeded = False
        for query in queries:
            try:
                results = self._fetch_netease_search(query, 12)
                succeeded = True
            except Exception as exc:  # noqa: BLE001
                last_err = exc
                continue
            for song in results or []:
                sid = str(song.get("id") or "").strip()
                if not sid or sid in seen_ids:
                    continue
                seen_ids.add(sid)
                raw_songs.append({
                    "id": sid,
                    "name": song.get("name") or "",
                    "artist": song.get("artist") or "未知歌手",
                    "album": song.get("album") or "",
                    "duration": _num(song.get("duration"), 0),
                })
        if not succeeded and not raw_songs and last_err is not None:
            raise LyricsError("网易云搜索失败：%s" % _short_error(last_err))
        if not succeeded and not raw_songs:
            return []

        scored: List[Tuple[float, int, Dict[str, Any]]] = []
        for idx, song in enumerate(raw_songs):
            sc = _score(name, artist, album, duration,
                        song["name"], song["artist"], song["album"], song["duration"])
            if str(song.get("id")) == given:
                sc += 2.0
            if sc <= 0.25 and str(song.get("id")) != given:
                continue
            scored.append((sc, idx, song))
        scored.sort(key=lambda item: (-item[0], item[1]))
        selected = [(sc, song) for sc, _, song in scored[:8]]
        if not selected:
            return []

        def fetch_one(pair: Tuple[float, Dict[str, Any]]):
            sc, song = pair
            try:
                return sc, song, self._fetch_netease_lyric(str(song["id"]))
            except Exception as exc:  # noqa: BLE001
                logger.debug("网易云歌词拉取失败 %s：%s", song.get("id"), exc)
                return sc, song, {}

        workers = min(4, len(selected))
        with ThreadPoolExecutor(max_workers=max(1, workers)) as pool:
            results = list(pool.map(fetch_one, selected))

        out: List[Dict[str, Any]] = []
        order = 0
        for sc, song, lyric in results:
            if not isinstance(lyric, dict):
                continue
            version = _detect_version(song.get("name"), song.get("album"))
            for token in ("lrc", "tlyric", "romalrc"):
                block = lyric.get(token)
                if not isinstance(block, dict):
                    continue
                text = _clean_text(block.get("lyric"))
                if not text:
                    continue
                kind, kind_label = _NETEASE_KINDS[token]
                cid = "netease:%s:%s" % (song["id"], token)
                cand = _make_candidate(
                    cid, "netease", "网易云", kind, kind_label, version,
                    song.get("name") or "", song.get("artist") or "", song.get("album") or "",
                    _num(song.get("duration"), 0), text, score=sc, order=order,
                )
                out.append(cand)
                order += 1
        return out

    # ------------------------------------------------------------ LRCLIB
    def _fetch_lrclib_search(self, name: str, artist: str, album: str) -> List[Dict[str, Any]]:
        params: Dict[str, Any] = {"track_name": name}
        if _known_artist(artist):
            params["artist_name"] = artist
        if album:
            params["album_name"] = album
        resp = self._session.get("https://lrclib.net/api/search", params=params, timeout=8)
        if getattr(resp, "status_code", 200) == 404:
            return []
        if getattr(resp, "status_code", 200) != 200:
            raise LyricsError("LRCLIB 返回 %s" % resp.status_code)
        data = resp.json()
        return data if isinstance(data, list) else []

    def _fetch_lrclib_get(self, rid: str) -> Dict[str, Any]:
        resp = self._session.get("https://lrclib.net/api/get/%s" % rid, timeout=8)
        if getattr(resp, "status_code", 200) == 404:
            return {}
        if getattr(resp, "status_code", 200) != 200:
            raise LyricsError("LRCLIB 返回 %s" % resp.status_code)
        data = resp.json() or {}
        return data if isinstance(data, dict) else {}

    def _lrclib_candidates(self, name: str, artist: str, album: str, duration: int) -> List[Dict[str, Any]]:
        records = self._fetch_lrclib_search(name, artist, album)
        scored: List[Tuple[float, int, Dict[str, Any]]] = []
        for idx, rec in enumerate(records or []):
            if not isinstance(rec, dict):
                continue
            rid = str(rec.get("id") or "").strip()
            if not rid:
                continue
            rtitle = str(rec.get("trackName") or rec.get("name") or "")
            rartist = str(rec.get("artistName") or "")
            ralbum = str(rec.get("albumName") or "")
            rdur = _num(rec.get("duration"), 0)
            sc = _score(name, artist, album, duration, rtitle, rartist, ralbum, rdur)
            if sc <= 0.25:
                continue
            synced = _clean_text(rec.get("syncedLyrics"))
            plain = _clean_text(rec.get("plainLyrics"))
            if not synced and not plain:
                continue
            scored.append((sc, idx, {
                "id": rid, "title": rtitle, "artist": rartist, "album": ralbum,
                "duration": rdur, "synced": synced, "plain": plain,
            }))
        scored.sort(key=lambda item: (-item[0], item[1]))
        out: List[Dict[str, Any]] = []
        order = 0
        for sc, _, rec in scored[:8]:
            if rec["synced"]:
                kind, kind_label, text, token = "synced", "同步歌词", rec["synced"], "synced"
            else:
                kind, kind_label, text, token = "plain", "纯文本", rec["plain"], "plain"
            cid = "lrclib:%s:%s" % (rec["id"], token)
            out.append(_make_candidate(
                cid, "lrclib", "LRCLIB", kind, kind_label,
                _detect_version(rec["title"], rec["album"]),
                rec["title"], rec["artist"], rec["album"], rec["duration"],
                text, score=sc, order=order,
            ))
            order += 1
        return out

    # ------------------------------------------------------------ 聚合搜索
    def _collect(self, fn) -> Tuple[List[Dict[str, Any]], str]:
        try:
            return fn(), ""
        except Exception as exc:  # noqa: BLE001
            logger.warning("歌词来源失败：%s", exc)
            return [], _short_error(exc)

    def search(self, name: str, artist: str = "", album: str = "", duration: Any = 0,
               song_id: str = "") -> Dict[str, Any]:
        name = (name or "").strip()
        if not name:
            raise LyricsError("缺少歌名，无法搜索歌词")
        artist = (artist or "").strip()
        album = (album or "").strip()
        duration = _num(duration, 0)
        if duration < 0:
            duration = 0
        song_id = str(song_id or "").strip()

        cache_key = "|".join([_norm(name), _norm(artist), _norm(album), str(duration), song_id])
        cached = self._search_cached(cache_key)
        if cached is not None:
            return cached

        with ThreadPoolExecutor(max_workers=2) as pool:
            f_netease = pool.submit(self._collect, lambda: self._netease_candidates(name, artist, album, duration, song_id))
            f_lrclib = pool.submit(self._collect, lambda: self._lrclib_candidates(name, artist, album, duration))
            netease_cands, netease_err = f_netease.result()
            lrclib_cands, lrclib_err = f_lrclib.result()

        sources = [
            {"source": "netease", "label": "网易云", "ok": not netease_err, "count": len(netease_cands), "error": netease_err},
            {"source": "lrclib", "label": "LRCLIB", "ok": not lrclib_err, "count": len(lrclib_cands), "error": lrclib_err},
        ]

        combined = list(netease_cands) + list(lrclib_cands)
        combined.sort(key=lambda c: (-c.get("_score", 0.0), 0 if c.get("source") == "netease" else 1, c.get("_order", 0)))
        seen_ids = set()
        seen_hash = set()
        merged: List[Dict[str, Any]] = []
        for cand in combined:
            if cand["id"] in seen_ids:
                continue
            h = _text_hash(cand["text"])
            if h in seen_hash:
                continue
            seen_ids.add(cand["id"])
            seen_hash.add(h)
            merged.append(cand)
            if len(merged) >= MAX_CANDIDATES:
                break
        for cand in merged:
            self._remember(cand)
        result = {"candidates": [_public(c) for c in merged], "sources": sources}
        self._search_remember(cache_key, result)
        return {"candidates": [dict(c) for c in result["candidates"]], "sources": [dict(s) for s in sources]}

    # ------------------------------------------------------------ 按 id 取回
    def get_candidate(self, candidate_id: str) -> Optional[Dict[str, Any]]:
        cid = str(candidate_id or "").strip()
        if not cid or len(cid) > 200:
            return None
        cached = self._cached(cid)
        if cached is not None:
            return _public(cached)
        parts = cid.split(":")
        if len(parts) != 3:
            return None
        source, rid, token = parts
        if source == "netease":
            if not rid.isdigit() or token not in _NETEASE_KINDS:
                return None
            try:
                lyric = self._fetch_netease_lyric(rid)
            except Exception as exc:  # noqa: BLE001
                logger.warning("按 id 取网易云歌词失败：%s", exc)
                return None
            block = lyric.get(token) if isinstance(lyric, dict) else None
            text = _clean_text(block.get("lyric") if isinstance(block, dict) else "")
            if not text:
                return None
            kind, kind_label = _NETEASE_KINDS[token]
            cand = _make_candidate(cid, "netease", "网易云", kind, kind_label, "",
                                   "", "", "", 0, text)
            self._remember(cand)
            return _public(cand)
        if source == "lrclib":
            if not re.match(r"^[A-Za-z0-9_-]+$", rid) or token not in ("synced", "plain"):
                return None
            try:
                rec = self._fetch_lrclib_get(rid)
            except Exception as exc:  # noqa: BLE001
                logger.warning("按 id 取 LRCLIB 歌词失败：%s", exc)
                return None
            if not isinstance(rec, dict):
                return None
            if token == "synced":
                text = _clean_text(rec.get("syncedLyrics"))
                kind, kind_label = "synced", "同步歌词"
            else:
                text = _clean_text(rec.get("plainLyrics"))
                kind, kind_label = "plain", "纯文本"
            if not text:
                return None
            cand = _make_candidate(
                cid, "lrclib", "LRCLIB", kind, kind_label,
                _detect_version(rec.get("trackName"), rec.get("albumName")),
                rec.get("trackName") or "", rec.get("artistName") or "", rec.get("albumName") or "",
                _num(rec.get("duration"), 0), text,
            )
            self._remember(cand)
            return _public(cand)
        return None

    # ------------------------------------------------------------ 写本地 .lrc
    def save_local(self, path: str, candidate_id: str) -> Dict[str, Any]:
        raw = str(path or "").strip()
        if not raw:
            raise LyricsError("缺少本地歌曲路径")
        candidate = self.get_candidate(candidate_id)
        if not candidate or not _clean_text(candidate.get("text")):
            raise LyricsError("所选歌词版本已失效，请重新搜索选择")
        try:
            full = os.path.realpath(raw)
            root = os.path.realpath(config.music_dir())
            in_root = os.path.normcase(os.path.commonpath([root, full])) == os.path.normcase(root)
        except ValueError:
            in_root = False
        if not in_root:
            raise LyricsError("只能给音乐目录内的歌曲写歌词")
        if not os.path.isfile(full):
            raise LyricsError("找不到这首本地歌曲")
        if os.path.splitext(full)[1].lower() not in AUDIO_EXTS:
            raise LyricsError("目标不是支持的音频文件")
        lrc_path = write_lyric_file(full, candidate["text"])
        return {
            "path": lrc_path,
            "candidate_id": candidate.get("id") or candidate_id,
            "source": candidate.get("source") or "",
            "source_label": candidate.get("source_label") or "",
            "kind_label": candidate.get("kind_label") or "",
            "version": candidate.get("version") or "",
            "title": candidate.get("title") or "",
            "artist": candidate.get("artist") or "",
            "chars": len(candidate.get("text") or ""),
        }


lyrics_service = LyricsService()
