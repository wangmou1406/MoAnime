# -*- coding: utf-8 -*-
"""下载引擎：传输层全部交给 anime-downloader 的上游实现。

anime_downloader.downloader 提供三种传输后端，本项目直接沿用，不再自己写下载协议：

  pySmartDL   downloader.SmartDL.pySmartDL            多线程分块，默认后端
  http        downloader.http_downloader.HTTPDownloader  Range 分段、单连接
  ffmpeg      downloader.external_downloader.ExternalDownloader  外部命令（m3u8 走这条）

本文件只负责三件事：探测地址、驱动上游下载器、把进度/暂停/取消接到 TaskControl。

hakuneko 是 Electron 应用，代码无法嵌进 Flask；它的下载模型——连接器拿到直链后
入队、按任务重试、下完做后处理——由 task_manager 的队列与这里的 retry 包装承担。
"""
import json
import os
import re
import shutil
import subprocess
import threading
import time

import requests

from anime_downloader.downloader import HTTPDownloader as _UpHTTP
from anime_downloader.downloader import pySmartDL as _UpSmartDL
from anime_downloader.downloader.external_downloader import ExternalDownloader as _UpExternal

from .config import config
from .ffmpeg_tools import ffmpeg_available, find_ffmpeg
from .logging_setup import get_logger
from .naming import build_download_path, guess_ext_from_url, resolve_existing_path
from .utils import human_size, sanitize_filename

logger = get_logger("moanime.download.engine")

_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
       "(KHTML, like Gecko) Chrome/120.0 Safari/537.36")
_MIN_FREE = 200 * 1024 * 1024
_NO_WINDOW = 0x08000000 if os.name == "nt" else 0
_PART_RE = re.compile(r"\.\d{3}$")


class DownloadError(Exception):
    """下载失败，消息直接给用户看。"""


class DownloadCanceled(Exception):
    """用户取消。不算失败，保留现场。"""


class PlaylistError(DownloadError):
    """播放列表不可用。"""


def _now() -> str:
    return time.strftime("%Y-%m-%d %H:%M:%S")


# ---------------------------------------------------------------- 控制容器
class TaskControl:
    """任务进度与控制容器（线程安全）。

    UI 与 task_manager 按 snapshot() 的字段读进度，暂停/取消用两个 Event 传递。
    """

    _SPEED_ALPHA = 0.35

    def __init__(self, task_id: str, meta: dict = None):
        self.id = task_id
        self.meta = dict(meta or {})
        self.pause_event = threading.Event()
        self.pause_event.set()
        self.stop_event = threading.Event()
        self._lock = threading.RLock()

        self.status = "queued"
        self.progress = 0.0
        self.total_bytes = 0
        self.done_bytes = 0
        self.segments_total = 0
        self.segments_done = 0
        self.speed = 0.0
        self.message = "等待开始"
        self.error = ""
        self.save_path = ""
        self.started_at = ""
        self.finished_at = ""
        self.retries = 0
        self.phase = "idle"
        self.connections = 0
        self.resume_bytes = 0

        self._speed_bytes = 0
        self._speed_time = time.time()
        self._listeners = []

    def add_listener(self, callback):
        self._listeners.append(callback)

    def _notify(self):
        if not self._listeners:
            return
        snapshot = self.snapshot()
        for callback in list(self._listeners):
            try:
                callback(snapshot)
            except Exception:  # noqa: BLE001
                pass

    def snapshot(self) -> dict:
        with self._lock:
            speed = self.speed
            remaining = max(0, (self.total_bytes or 0) - (self.done_bytes or 0))
            eta = int(remaining / speed) if speed > 0 and remaining else 0
            return {
                "id": self.id,
                "status": self.status,
                "progress": round(self.progress, 2),
                "total_bytes": self.total_bytes,
                "done_bytes": self.done_bytes,
                "segments_total": self.segments_total,
                "segments_done": self.segments_done,
                "speed": round(speed, 1),
                "eta": eta,
                "phase": self.phase,
                "connections": self.connections,
                "resume_bytes": self.resume_bytes,
                "message": self.message,
                "error": self.error,
                "save_path": self.save_path,
                "retries": self.retries,
                "started_at": self.started_at,
                "finished_at": self.finished_at,
            }

    def set(self, **fields):
        with self._lock:
            for key, value in fields.items():
                setattr(self, key, value)
        self._notify()

    def update_bytes(self, delta: int):
        if not delta:
            return
        now = time.time()
        with self._lock:
            self.done_bytes += int(delta)
            span = now - self._speed_time
            if span >= 0.4:
                instant = (self.done_bytes - self._speed_bytes) / span
                if self.speed <= 0:
                    self.speed = instant
                else:
                    self.speed = self.speed * (1 - self._SPEED_ALPHA) + instant * self._SPEED_ALPHA
                self._speed_bytes = self.done_bytes
                self._speed_time = now
            if self.total_bytes > 0:
                self.progress = min(99.5, self.done_bytes * 100.0 / self.total_bytes)
        self._notify()

    def update_segments(self, done: int, total: int):
        with self._lock:
            self.segments_done = int(done)
            self.segments_total = int(total)
        self._notify()

    def pause(self):
        self.pause_event.clear()
        self.set(status="paused", message="已暂停", speed=0)

    def resume(self):
        self.pause_event.set()
        self.set(status="running", message="继续下载")

    def is_paused(self) -> bool:
        return not self.pause_event.is_set()

    def cancel(self):
        self.stop_event.set()
        self.pause_event.set()

    def wait_if_paused(self) -> bool:
        while not self.pause_event.is_set():
            if self.stop_event.is_set():
                return False
            self.pause_event.wait(0.2)
        return not self.stop_event.is_set()

    def check(self):
        if self.stop_event.is_set():
            raise DownloadCanceled()


# ---------------------------------------------------------------- 上游适配
class _Source:
    """上游 BaseDownloader 只认这三个属性。"""

    def __init__(self, stream_url: str, headers: dict = None, referer: str = ""):
        self.stream_url = stream_url
        self.headers = dict(headers or {})
        self.referer = referer


def _prepare_headers(source: _Source) -> dict:
    headers = dict(source.headers or {})
    if not headers.get("User-Agent"):
        headers["User-Agent"] = _UA
    headers.pop("user-agent", None)
    if source.referer:
        headers["Referer"] = source.referer
    return headers


class _SmartDLDownloader(_UpSmartDL):
    """上游 pySmartDL 适配器，补上进度轮询、暂停与取消。

    上游只调 obj.start() 就返回，进度和暂停都没有接出来；
    pySmartDL 的分块文件是 <目标>.000/.001…，合计大小就是已下字节。
    """

    control = None
    total_hint = 0

    def check_if_exists(self):
        # 上游这里比对文件长度并 sys.exit，存在性由引擎自己管更安全
        self._total_size = int(self.total_hint or 0)
        return False

    def _download(self):
        from pySmartDL import SmartDL

        path = str(self.path)
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        threads = max(1, int(config.get("downloader_threads", 4) or 4))
        obj = SmartDL(self.source.stream_url, path,
                      request_args={"headers": _prepare_headers(self.source)},
                      threads=threads, progress_bar=False, verify=False)
        obj.start(blocking=False)
        total = int(getattr(obj, "filesize", 0) or 0)
        self.control.set(total_bytes=total, connections=threads, phase="direct",
                         message="多线程下载中（%d 线程）" % threads)
        sent = 0
        paused = False
        while not obj.isFinished():
            if self.control.stop_event.is_set():
                obj.stop()
                _clean_parts(path)
                raise DownloadCanceled()
            if self.control.is_paused():
                if not paused:
                    obj.pause()
                    paused = True
                    self.control.set(speed=0, message="已暂停")
                time.sleep(0.2)
                continue
            if paused:
                obj.unpause()
                paused = False
                self.control.set(message="继续下载")
            current = _parts_size(path)
            if current > sent:
                self.control.update_bytes(current - sent)
                sent = current
            time.sleep(0.25)
        errors = obj.get_errors() or []
        if errors or not obj.isSuccessful():
            _clean_parts(path)
            reason = str(errors[0]) if errors else "上游下载器未成功"
            raise DownloadError("下载中断：%s" % reason)
        self.control.update_bytes(max(0, os.path.getsize(path) - sent))


class _RangedHTTPDownloader(_UpHTTP):
    """上游 HTTPDownloader，补上进度、暂停与取消检查。

    上游按 Range 逐段写同一个文件，进度回调只加固定 chunk 大小，不准；
    这里直接看文件长度。
    """

    control = None
    total_hint = 0
    _sent = 0

    def check_if_exists(self):
        self._total_size = int(self.total_hint or 0)
        return False

    def report_chunk_downloaded(self):
        if self.control is not None:
            if not self.control.wait_if_paused():
                raise DownloadCanceled()
        try:
            size = os.path.getsize(self.path)
        except OSError:
            size = 0
        if size > self._sent and self.control is not None:
            self.control.update_bytes(size - self._sent)
        self._sent = max(self._sent, size)


class _FfmpegDownloader(_UpExternal):
    """上游 ExternalDownloader 的 ffmpeg 形态。

    上游 _download 只有 Popen().wait()，没有进度也不能停，所以这里重写：
    解析 ffmpeg -progress 的 total_size / out_time，按播放时长换算百分比。
    """

    control = None
    duration = 0.0          # 秒，0 表示未知
    _paused = False

    def _download(self):
        binary = find_ffmpeg()
        if not binary:
            raise DownloadError("没找到 ffmpeg，m3u8 需要它；请安装 ffmpeg 或把它放进 tools/ffmpeg")
        target = str(self.path)
        tmp = target + ".part"
        headers = _prepare_headers(self.source)
        header_text = "".join("%s: %s\r\n" % (k, v) for k, v in headers.items())
        while True:
            cmd = [binary, "-y", "-nostdin", "-loglevel", "error",
                   "-progress", "pipe:1", "-nostats"]
            if header_text:
                cmd += ["-headers", header_text]
            cmd += ["-protocol_whitelist", "file,http,https,tcp,tls,crypto",
                    "-reconnect", "1", "-reconnect_streamed", "1",
                    "-reconnect_delay_max", "5",
                    "-i", self.source.stream_url,
                    "-c", "copy", "-bsf:a", "aac_adtstoasc",
                    "-movflags", "+faststart", "-f", "mp4", tmp]
            proc = subprocess.Popen(cmd, stdin=subprocess.DEVNULL,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                    creationflags=_NO_WINDOW, text=True,
                                    encoding="utf-8", errors="replace")
            sent = 0
            tail = []
            stopped = None
            for line in proc.stdout:
                line = line.strip()
                if line.startswith("total_size="):
                    try:
                        size = int(line.split("=", 1)[1])
                    except ValueError:
                        continue
                    if size > sent:
                        self.control.update_bytes(size - sent)
                        sent = size
                elif line.startswith("out_time_us="):
                    try:
                        seconds = int(line.split("=", 1)[1]) / 1_000_000
                    except ValueError:
                        continue
                    if self.duration > 0:
                        self.control.set(
                            progress=min(99.5, seconds * 100.0 / self.duration),
                            message="已拉流 %s / %s" % (_mmss(seconds), _mmss(self.duration)))
                elif line.startswith("out_time="):
                    pass
                if self.control.stop_event.is_set():
                    stopped = "cancel"
                    break
                if self.control.is_paused():
                    stopped = "pause"
                    break
            if stopped:
                _kill(proc)
                try:
                    tail = (proc.stderr.read() or "").strip().splitlines()[-6:]
                except Exception:  # noqa: BLE001
                    tail = []
                if stopped == "cancel":
                    _remove(tmp)
                    raise DownloadCanceled()
                self._paused = True
                self.control.set(speed=0, message="已暂停（继续时从头部重新拉流）")
                while self.control.is_paused():
                    if self.control.stop_event.is_set():
                        _remove(tmp)
                        raise DownloadCanceled()
                    time.sleep(0.3)
                # ffmpeg 不能从中间续传：计数归零，进度条不要从旧值倒退回 0 让人以为出错
                self.control.set(progress=0, done_bytes=0, total_bytes=0, speed=0,
                                 message="继续拉流（ffmpeg 不支持断点续传，从头开始）")
                _remove(tmp)
                continue
            code = proc.wait()
            err = (proc.stderr.read() or "").strip()
            if code != 0:
                _remove(tmp)
                detail = " / ".join(err.splitlines()[-3:]) or ("ffmpeg 退出码 %d" % code)
                raise DownloadError("ffmpeg 拉流失败：%s" % detail[:240])
            if not os.path.exists(tmp) or os.path.getsize(tmp) < 1024:
                _remove(tmp)
                raise DownloadError("ffmpeg 没有产出可用的视频文件")
            os.replace(tmp, target)
            self.control.set(progress=99.5)
            return


def _kill(proc):
    try:
        proc.terminate()
        proc.wait(timeout=5)
    except Exception:  # noqa: BLE001
        try:
            proc.kill()
        except Exception:  # noqa: BLE001
            pass


def _remove(path):
    try:
        if os.path.exists(path):
            os.remove(path)
    except OSError:
        pass


def _mmss(seconds: float) -> str:
    seconds = max(0, int(seconds))
    return "%02d:%02d" % (seconds // 60, seconds % 60)


def _parts_size(path: str) -> int:
    total = 0
    folder = os.path.dirname(path) or "."
    prefix = os.path.basename(path) + "."
    try:
        for name in os.listdir(folder):
            if name.startswith(prefix) and _PART_RE.search(name):
                try:
                    total += os.path.getsize(os.path.join(folder, name))
                except OSError:
                    pass
    except OSError:
        pass
    return total


def _clean_parts(path: str):
    folder = os.path.dirname(path) or "."
    prefix = os.path.basename(path) + "."
    try:
        for name in os.listdir(folder):
            if name.startswith(prefix) and _PART_RE.search(name):
                _remove(os.path.join(folder, name))
    except OSError:
        pass


_RESUME_PART_SUFFIX = ".part"
_RESUME_META_SUFFIX = ".resume.json"


def resume_meta_path(target: str) -> str:
    return target + _RESUME_META_SUFFIX


def _read_resume_meta(target: str) -> dict:
    try:
        with open(resume_meta_path(target), "r", encoding="utf-8") as fh:
            raw = json.load(fh)
        return raw if isinstance(raw, dict) else {}
    except Exception:  # noqa: BLE001
        return {}


def _write_resume_meta(target: str, meta: dict) -> None:
    path = resume_meta_path(target)
    try:
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        tmp = path + ".tmp"
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(meta, fh, ensure_ascii=False)
        os.replace(tmp, path)
    except OSError:
        pass


def _remove_resume_meta(target: str) -> None:
    try:
        os.remove(resume_meta_path(target))
    except OSError:
        pass


def _discard_resume_files(target: str) -> None:
    for path in (target + _RESUME_PART_SUFFIX, resume_meta_path(target)):
        try:
            if os.path.isfile(path):
                os.remove(path)
        except OSError:
            pass


def _parse_content_range(value: str):
    """解析 'bytes 100-199/200' → (start, total)；total 为 '*' 或解析失败时 total=0。"""
    match = re.match(r"bytes\s+(\d+)-(\d+)/(\d+|\*)", value or "")
    if not match:
        return None, 0
    total = int(match.group(3)) if match.group(3).isdigit() else 0
    return int(match.group(1)), total


class _ResumeHTTPDownloader:
    """支持跨进程断点续传的单连接 HTTP Range 下载器。

    数据先写 <target>.part，旁边 <target>.resume.json 记校验信息（总长 / ETag /
    Last-Modified）。续传时带 Range 与 If-Range：
      · 206 且 Content-Range 起点/总长一致 → 追加写 .part；
      · 200（服务器不支持 Range 或资源已变化）→ 丢弃旧断点从头写；
      · 连接中断/暂停 → 保留 .part 与 checkpoint，下次从已有字节继续；
      · 校验通过后 os.replace(.part → target)，完成下载。
    """

    CHUNK = 256 * 1024

    def __init__(self, session, source, target, info, control):
        self.session = session
        self.source = source
        self.target = target
        self.info = info
        self.control = control
        self.part = target + _RESUME_PART_SUFFIX
        self.total = int(info.get("total") or 0)
        self.etag = str(info.get("etag") or "")
        self.last_modified = str(info.get("last_modified") or "")
        self.resumed_offset = 0   # 本次从断点沿用的起始字节数（0 = 从头下载）

    def _size(self) -> int:
        try:
            return os.path.getsize(self.part) if os.path.isfile(self.part) else 0
        except OSError:
            return 0

    def _persist_meta(self) -> None:
        _write_resume_meta(self.target, {
            "version": 1, "url": self.source.stream_url, "total": int(self.total or 0),
            "etag": self.etag, "last_modified": self.last_modified, "updated_at": time.time(),
        })

    def _baseline(self, have: int, total: int, message: str = "") -> None:
        fields = {
            "done_bytes": int(have), "total_bytes": int(total),
            "resume_bytes": int(self.resumed_offset),
            "progress": round(min(99.5, have * 100.0 / total), 2) if total else 0.0,
            "speed": 0, "phase": "direct", "connections": 1,
        }
        if message:
            fields["message"] = message
        self.control.set(**fields)

    def download(self) -> str:
        control = self.control
        meta = _read_resume_meta(self.target)
        have = self._size()
        resumable = bool(have > 0 and meta and meta.get("version") == 1)
        if resumable and meta.get("total") and self.total and int(meta["total"]) != self.total:
            resumable = False
        if resumable:
            if self.total <= 0:
                self.total = int(meta.get("total") or 0)
            if self.total and have > self.total:
                resumable = False
            elif self.total and have == self.total:
                try:
                    os.replace(self.part, self.target)
                    _remove_resume_meta(self.target)
                    self.resumed_offset = have
                    self._baseline(have, self.total, "断点已完成")
                    return self.target
                except OSError:
                    resumable = False
        if not resumable:
            _discard_resume_files(self.target)
            have = 0
        resume_from = have
        self.resumed_offset = resume_from
        resumed_once = False

        while True:
            control.check()
            headers = _prepare_headers(self.source)
            headers["Accept-Encoding"] = "identity"
            if resume_from > 0:
                headers["Range"] = "bytes=%d-" % resume_from
                validator = self.etag or self.last_modified
                if validator:
                    headers["If-Range"] = validator
            try:
                resp = self.session.get(
                    self.source.stream_url, headers=headers, stream=True, timeout=(15, 90),
                    verify=bool(config.get("verify_ssl", False)))
            except requests.RequestException as exc:
                raise DownloadError("连不上源站：%s" % exc.__class__.__name__) from exc

            paused = False
            interrupted = None
            try:
                with resp:
                    code = resp.status_code
                    if code >= 400 and not (code == 416 and resume_from > 0):
                        raise DownloadError("源站返回 HTTP %d" % code)
                    if code == 416:
                        _discard_resume_files(self.target)
                        raise DownloadError("断点位置无效（HTTP 416），已清除断点，重试将从头下载")
                    started_from = resume_from
                    if resume_from > 0 and code == 206:
                        start, total = _parse_content_range(resp.headers.get("Content-Range") or "")
                        if (start is not None and start != resume_from) or \
                                (total and self.total and total != self.total):
                            code = 200  # 起点/总长对不上 → 当作资源变化
                        elif total:
                            self.total = total
                    if resume_from > 0 and code == 200:
                        # 服务器不支持 Range 或 If-Range 校验没通过：旧断点作废
                        _discard_resume_files(self.target)
                        resume_from = 0
                        started_from = 0
                        self.resumed_offset = 0
                        control.set(progress=0.0, done_bytes=0, total_bytes=self.total,
                                    resume_bytes=0, message="资源已变化或服务器不支持续传，从头下载")
                    if code == 200:
                        mode = "wb"
                        length = resp.headers.get("Content-Length") or ""
                        if length.isdigit():
                            self.total = int(length)
                    elif code == 206:
                        mode = "ab"
                    else:
                        raise DownloadError("源站返回了意外的 HTTP %d" % code)
                    self.etag = resp.headers.get("ETag") or self.etag
                    self.last_modified = resp.headers.get("Last-Modified") or self.last_modified
                    self._persist_meta()
                    self._baseline(started_from, self.total,
                                   ("从断点继续下载（已下 %s）" % human_size(started_from))
                                   if started_from > 0 else "正在下载…")
                    if started_from > 0:
                        resumed_once = True
                    try:
                        with open(self.part, mode) as fh:
                            for chunk in resp.iter_content(chunk_size=self.CHUNK):
                                if not chunk:
                                    continue
                                fh.write(chunk)
                                control.update_bytes(len(chunk))
                                if control.stop_event.is_set():
                                    raise DownloadCanceled()
                                if control.is_paused():
                                    paused = True
                                    break
                            try:
                                fh.flush()
                                os.fsync(fh.fileno())
                            except OSError:
                                pass
                    except DownloadCanceled:
                        raise
                    except Exception as exc:  # noqa: BLE001
                        interrupted = exc
            except DownloadCanceled:
                _discard_resume_files(self.target)
                control.set(speed=0)
                raise
            except DownloadError:
                raise

            if paused:
                resume_from = self._size()
                self._baseline(resume_from, self.total, "已暂停（断点已保存）")
                control.set(speed=0)
                while control.is_paused():
                    if control.stop_event.is_set():
                        _discard_resume_files(self.target)
                        raise DownloadCanceled()
                    time.sleep(0.2)
                control.set(message="继续下载…", speed=0)
                continue
            if interrupted is not None:
                resume_from = self._size()
                self._baseline(resume_from, self.total)
                raise DownloadError("下载中断（%s），断点已保存" % str(interrupted)[:80])
            size = self._size()
            if self.total and size < self.total:
                resume_from = size
                raise DownloadError("连接提前结束：已下 %s / %s，断点已保存"
                                    % (human_size(size), human_size(self.total)))
            if self.total and size > self.total:
                _discard_resume_files(self.target)
                raise DownloadError("下载内容超过预期大小，已清除异常断点")
            if size <= 0:
                raise DownloadError("没有拿到数据")
            try:
                os.replace(self.part, self.target)
            except OSError as exc:
                raise DownloadError("保存文件失败：%s" % exc) from exc
            _remove_resume_meta(self.target)
            self._baseline(size, size or self.total, "断点续传完成" if resumed_once else "下载完成")
            return self.target


# ---------------------------------------------------------------- 引擎
class DownloadEngine:
    """一个任务从 URL 到落地文件的流程：探测 → 交给上游下载器 → 收尾。"""

    def __init__(self, session=None):
        self._session = session

    @property
    def http(self):
        return self._session or requests

    # ---------------------------------------------------------------- 入口
    def download(self, control: TaskControl, url: str, anime_name: str, episode_name: str,
                 referer: str = "", headers: dict = None, ext: str = None,
                 candidates=None) -> str:
        if not url:
            raise DownloadError("下载地址为空")

        if url.lower().startswith("magnet:"):
            logger.info("开始下载（磁力）：%s %s，候选 %d 条",
                        anime_name, episode_name, len(candidates or []))
            return self._run_torrent(control, url, anime_name, episode_name,
                                     candidates=candidates)

        control.set(status="running", started_at=_now(), message="探测下载地址",
                    phase="probing", error="", retries=0, speed=0)
        try:
            info = self._probe(url, referer, headers)
            if info["is_html"]:
                raise DownloadError("地址返回的是网页而不是视频（可能需要登录或防盗链），"
                                    "换一个源或稍后重试")
            if ext:
                suffix = ext
            elif info["is_m3u8"]:
                suffix = "mp4"
            else:
                suffix = guess_ext_from_url(info["final_url"] or url) or "mp4"

            target = build_download_path(anime_name, episode_name, suffix)
            existing = resolve_existing_path(anime_name, episode_name)
            if existing and bool(config.get("skip_existing", True)):
                size = os.path.getsize(existing)
                if size > 1024:
                    logger.info("已存在，跳过：%s（%s）", existing, human_size(size))
                    control.set(save_path=existing, total_bytes=size, done_bytes=size,
                                progress=100.0, status="completed", message="已存在，跳过",
                                finished_at=_now(), speed=0)
                    return existing

            if info["total"]:
                self._check_space(target, info["total"])
            control.set(save_path=target)
            if info["is_m3u8"]:
                control.set(progress=0.0, done_bytes=0, total_bytes=0, resume_bytes=0)
            else:
                self._prepare_resume_control(control, target, info)

            source = _Source(info["final_url"] or url, headers, referer)
            attempts = max(1, int(config.get("max_retries", 3) or 1))
            last_error = None
            for attempt in range(1, attempts + 1):
                try:
                    if attempt > 1:
                        control.set(retries=attempt - 1,
                                    message="第 %d 次重试" % (attempt - 1))
                    if info["is_m3u8"]:
                        result = self._run_hls(control, source, target)
                    else:
                        result = self._run_direct(control, source, info, target)
                    break
                except DownloadCanceled:
                    raise
                except DownloadError as exc:
                    last_error = exc
                    if attempt >= attempts:
                        raise
                    logger.warning("下载失败（第 %d/%d 次）：%s", attempt, attempts, exc)
                    delay = min(15.0, 1.5 * (2 ** (attempt - 1)))
                    control.set(message="%s；%.1f 秒后重试" % (str(exc)[:80], delay), speed=0)
                    if not self._sleep(control, delay):
                        raise DownloadCanceled()
            else:
                raise last_error or DownloadError("下载失败")

            if not result or not os.path.exists(result):
                raise DownloadError("没有产出文件")
            size = os.path.getsize(result)
            if size < 1024:
                raise DownloadError("产出文件异常（只有 %s）" % human_size(size))

            control.set(save_path=result, total_bytes=size, done_bytes=size,
                        progress=100.0, status="completed", speed=0,
                        message="下载完成 %s" % human_size(size), finished_at=_now())
            logger.info("完成：%s %s -> %s（%s）", anime_name, episode_name, result,
                        human_size(size))
            return result

        except DownloadCanceled:
            control.set(status="canceled", message="已取消", speed=0, finished_at=_now())
            logger.info("取消：%s %s", anime_name, episode_name)
            return ""
        except Exception as exc:  # noqa: BLE001
            message = str(exc) or exc.__class__.__name__
            control.set(status="failed", error=message,
                        message="下载失败：%s" % message[:180], speed=0, finished_at=_now())
            logger.error("下载失败 %s %s：%s", anime_name, episode_name, message)
            raise

    # ---------------------------------------------------------------- 直链
    def _prepare_resume_control(self, control, target, info):
        """下载开始前按已有 .part/.resume.json 设置初始进度（不清零可续传的断点）。"""
        part = target + _RESUME_PART_SUFFIX
        meta = _read_resume_meta(target)
        try:
            have = os.path.getsize(part) if os.path.isfile(part) else 0
        except OSError:
            have = 0
        total = int(info.get("total") or 0)
        resumable = bool(have > 0 and meta and meta.get("version") == 1)
        if resumable and meta.get("total") and total and int(meta["total"]) != total:
            resumable = False
        if resumable:
            if total <= 0:
                total = int(meta.get("total") or 0)
            progress = round(min(99.5, have * 100.0 / total), 2) if total else 0.0
            control.set(total_bytes=total, done_bytes=have, progress=progress, resume_bytes=have,
                        message="发现断点：已下 %s，继续续传" % human_size(have))
        else:
            _discard_resume_files(target)
            control.set(total_bytes=total, done_bytes=0, progress=0.0, resume_bytes=0)

    def _run_direct(self, control, source, info, target):
        backend = str(config.get("downloader", "resume") or "resume")
        control.set(phase="direct")
        total = int(info.get("total") or 0)
        has_checkpoint = bool(_read_resume_meta(target)) and os.path.isfile(target + _RESUME_PART_SUFFIX)
        if backend.lower() == "pysmartdl" and not has_checkpoint:
            # 可选高速内核：多线程分块，但不支持跨进程断点续传
            path = target.replace("\\", "/")
            downloader = _SmartDLDownloader(source, path, force=True,
                                            range_size=None,
                                            callback=lambda *a: None)
            downloader.control = control
            downloader.total_hint = total
            downloader.download()
        else:
            # 默认 resume（以及 http / 已有断点）：单连接 Range + checkpoint，可断点续传
            downloader = _ResumeHTTPDownloader(self.http, source, target, info, control)
            downloader.download()

        size = os.path.getsize(target) if os.path.exists(target) else 0
        if info["total"] and size < info["total"]:
            raise DownloadError("文件不完整（%s / %s）" % (human_size(size),
                                                        human_size(info["total"])))
        if not size:
            raise DownloadError("没有拿到数据")
        _clean_parts(target)
        return target

    # ---------------------------------------------------------------- 磁力链
    def _run_torrent(self, control, magnet, anime_name, episode_name, candidates=None):
        """站点只给 magnet 时（subsplease 这类）走 libtorrent 落盘。

        candidates 是同一集其它档位/其它源给出的磁力清单：[{label,url}]；
        开启 torrent_auto_pick 时先测速再挑，慢的候选不占用下载时间。
        """
        from .torrent_client import download_magnet, libtorrent_available

        if not libtorrent_available():
            raise DownloadError("这个源只提供磁力链，需要先安装 libtorrent："
                                "python -m pip install libtorrent")

        control.set(status="running", started_at=_now(), phase="torrent",
                    message="BT 下载：连接种子", error="", retries=0,
                    progress=0.0, done_bytes=0, total_bytes=0, speed=0)

        existing = resolve_existing_path(anime_name, episode_name)
        if existing and bool(config.get("skip_existing", True)):
            size = os.path.getsize(existing)
            if size > 1024:
                logger.info("已存在，跳过：%s（%s）", existing, human_size(size))
                control.set(save_path=existing, total_bytes=size, done_bytes=size,
                            progress=100.0, status="completed", message="已存在，跳过",
                            finished_at=_now(), speed=0)
                return existing

        download_dir = config.get("download_dir") or os.getcwd()
        work_dir = os.path.join(download_dir, ".tmp", "bt-%d" % int(time.time() * 1000))
        pool = None
        probe = 0.0
        if bool(config.get("torrent_auto_pick", True)) and candidates:
            pool = [item for item in candidates if item]
            probe = float(config.get("torrent_probe_seconds", 8) or 8)
        local = download_magnet(control, magnet, work_dir,
                                candidates=pool, probe_seconds=probe)
        name = os.path.basename(local)
        suffix = (os.path.splitext(name)[1] or ".mkv").lstrip(".").lower()
        size = os.path.getsize(local)
        self._check_space(download_dir, size)

        target = build_download_path(anime_name, episode_name, suffix)
        os.makedirs(os.path.dirname(target) or ".", exist_ok=True)
        if os.path.exists(target):
            _remove(target)
        control.set(message="正在移动到下载目录", phase="post")
        shutil.move(local, target)

        # 浏览器只认 mp4：mkv 里有 h264/aac 时无转码重封装一份
        if target.lower().endswith(".mkv") and bool(config.get("remux_to_mp4", True)) \
                and ffmpeg_available():
            mp4 = os.path.splitext(target)[0] + ".mp4"
            control.set(message="重封装为 mp4", phase="post")
            if self._remux(target, mp4):
                _remove(target)
                target = mp4

        shutil.rmtree(work_dir, ignore_errors=True)
        parent = os.path.dirname(work_dir)
        try:
            if parent and not os.listdir(parent):
                os.rmdir(parent)
        except OSError:
            pass

        control.set(save_path=target, total_bytes=os.path.getsize(target),
                    done_bytes=os.path.getsize(target), progress=100.0, speed=0)
        return target

    def _remux(self, src, dst):
        exe = find_ffmpeg()
        if not exe:
            return False
        cmd = [exe, "-y", "-loglevel", "error", "-i", src,
               "-c", "copy", "-movflags", "+faststart", dst]
        try:
            proc = subprocess.run(cmd, creationflags=_NO_WINDOW,
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  timeout=1800)
        except Exception as exc:  # noqa: BLE001
            logger.warning("重封装失败：%s", exc)
            return False
        ok = proc.returncode == 0 and os.path.exists(dst) and os.path.getsize(dst) > 1024
        if not ok:
            logger.warning("重封装失败（%s）：%s", proc.returncode,
                           (proc.stderr or b"").decode("utf-8", "ignore")[:200])
            _remove(dst)
        return ok

    # ---------------------------------------------------------------- HLS
    def _run_hls(self, control, source, target):
        control.set(phase="segments", message="ffmpeg 拉流中")
        duration = self._playlist_duration(source.stream_url, source)
        if not target.lower().endswith(".mp4"):
            target = os.path.splitext(target)[0] + ".mp4"
        downloader = _FfmpegDownloader(source, target.replace("\\", "/"), force=True,
                                       range_size=None, callback=lambda *a: None)
        downloader.control = control
        downloader.duration = duration
        if duration:
            control.set(message="共 %s，开始拉流" % _mmss(duration))
        downloader.download()
        _remove(target + ".part")
        return target

    # ---------------------------------------------------------------- 探测
    def _probe(self, url: str, referer: str, headers: dict = None) -> dict:
        sess = self._session or requests
        hdrs = dict(headers or {})
        hdrs.setdefault("User-Agent", _UA)
        if referer:
            hdrs.setdefault("Referer", referer)
        probe_headers = dict(hdrs)
        probe_headers["Range"] = "bytes=0-2047"
        try:
            resp = sess.get(url, headers=probe_headers, stream=True,
                            timeout=min(15, int(config.get("request_timeout", 15) or 15)),
                            verify=bool(config.get("verify_ssl", False)))
        except requests.RequestException as exc:
            raise DownloadError("连不上源站：%s" % exc.__class__.__name__)
        etag = ""
        last_modified = ""
        accept_ranges = ""
        with resp:
            if resp.status_code >= 400:
                raise DownloadError("源站返回 HTTP %d" % resp.status_code)
            etag = resp.headers.get("ETag") or ""
            last_modified = resp.headers.get("Last-Modified") or ""
            accept_ranges = resp.headers.get("Accept-Ranges") or ""
            ctype = (resp.headers.get("Content-Type") or "").lower()
            head = b""
            try:
                for chunk in resp.iter_content(2048):
                    head = chunk or b""
                    break
            except requests.RequestException:
                head = b""
            total = 0
            content_range = resp.headers.get("Content-Range") or ""
            if "/" in content_range:
                tail = content_range.rsplit("/", 1)[1].strip()
                if tail.isdigit():
                    total = int(tail)
            if not total and resp.status_code == 200:
                length = resp.headers.get("Content-Length") or ""
                if length.isdigit():
                    total = int(length)
            final_url = resp.url or url

        sniff = head.lstrip()[:16].lower()
        is_m3u8 = ("mpegurl" in ctype
                   or head.lstrip().startswith(b"#EXTM3U")
                   or ".m3u8" in final_url.split("?")[0].lower())
        is_html = ("text/html" in ctype
                   or sniff.startswith(b"<!doctype")
                   or sniff.startswith(b"<html"))
        return {"url": url, "final_url": final_url, "total": total,
                "is_m3u8": is_m3u8, "is_html": is_html, "content_type": ctype,
                "etag": etag, "last_modified": last_modified, "accept_ranges": accept_ranges}

    def _playlist_duration(self, url: str, source: _Source) -> float:
        """读 m3u8 算总时长，让 ffmpeg 的进度有分母；失败就返回 0。"""
        sess = self._session or requests
        headers = _prepare_headers(source)
        try:
            text = self._fetch_playlist(sess, url, headers)
            for _ in range(4):
                if "#EXT-X-STREAM-INF" not in text:
                    break
                variant = self._best_variant(text, url)
                if not variant:
                    return 0.0
                url = variant
                text = self._fetch_playlist(sess, url, headers)
        except Exception:  # noqa: BLE001
            return 0.0
        total = 0.0
        for line in text.splitlines():
            line = line.strip()
            if line.startswith("#EXTINF:"):
                try:
                    total += float(line.split(":", 1)[1].split(",")[0])
                except ValueError:
                    continue
        return total

    @staticmethod
    def _fetch_playlist(sess, url, headers) -> str:
        resp = sess.get(url, headers=headers, timeout=20,
                        verify=bool(config.get("verify_ssl", False)))
        if resp.status_code >= 400:
            raise PlaylistError("播放列表 HTTP %d" % resp.status_code)
        return resp.text

    @staticmethod
    def _best_variant(text: str, base_url: str) -> str:
        best, best_bw = "", -1
        lines = text.splitlines()
        for index, line in enumerate(lines):
            line = line.strip()
            if not line.startswith("#EXT-X-STREAM-INF"):
                continue
            match = re.search(r"BANDWIDTH=(\d+)", line)
            bandwidth = int(match.group(1)) if match else 0
            for nxt in lines[index + 1:]:
                nxt = nxt.strip()
                if nxt and not nxt.startswith("#"):
                    if bandwidth > best_bw:
                        best, best_bw = nxt, bandwidth
                    break
        if not best:
            return ""
        if best.startswith("http"):
            return best
        return requests.compat.urljoin(base_url, best)

    # ---------------------------------------------------------------- 杂项
    @staticmethod
    def _check_space(target: str, size: int) -> None:
        folder = os.path.dirname(os.path.abspath(target)) or "."
        try:
            os.makedirs(folder, exist_ok=True)
            free = shutil.disk_usage(folder).free
        except OSError:
            return
        if free < size + _MIN_FREE:
            raise DownloadError("磁盘空间不足：需要 %s，可用 %s"
                                % (human_size(size + _MIN_FREE), human_size(free)))

    @staticmethod
    def _sleep(control, seconds: float) -> bool:
        end = time.time() + seconds
        while time.time() < end:
            if control.stop_event.is_set():
                return False
            time.sleep(0.2)
        return True

    # ---------------------------------------------------------------- 清理
    @classmethod
    def clean_orphan_files(cls) -> dict:
        """删下载目录里的残片（*.part / *.merging / pySmartDL 的 .000 块）。"""
        removed = 0
        freed = 0
        ts_count = 0
        part_count = 0
        folders = [config.download_dir(), config.temp_dir()]
        for folder in folders:
            if not folder or not os.path.isdir(folder):
                continue
            for root, _dirs, files in os.walk(folder):
                for name in files:
                    path = os.path.join(root, name)
                    suffix = name.lower()
                    # 断点续传现场：*.part + 同名 *.resume.json 是活跃断点，不能当垃圾清掉
                    if suffix.endswith(".part"):
                        meta_path = path[:-5] + _RESUME_META_SUFFIX
                        if os.path.isfile(meta_path):
                            try:
                                keep_days = float(config.get("temp_keep_days", 7) or 0)
                                newest = max(os.path.getmtime(path), os.path.getmtime(meta_path))
                                if keep_days <= 0 or (time.time() - newest) <= keep_days * 86400:
                                    continue
                            except OSError:
                                continue
                            for stale_path in (path, meta_path):
                                try:
                                    os.remove(stale_path)
                                except OSError:
                                    pass
                            removed += 1
                            continue
                    stale = suffix.endswith((".part", ".merging", ".tmp"))
                    if not stale and _PART_RE.search(name) and name[:-4].endswith((".mp4", ".ts", ".m3u8")):
                        stale = True
                    if not stale:
                        continue
                    try:
                        size = os.path.getsize(path)
                        os.remove(path)
                    except OSError:
                        continue
                    removed += 1
                    freed += size
                    if suffix.endswith((".ts", ".m3u8")):
                        ts_count += 1
                    else:
                        part_count += 1
        if removed:
            logger.info("清理残片 %d 个，释放 %s", removed, human_size(freed))
        return {"removed": removed, "freed": freed, "ts": ts_count, "part": part_count}
