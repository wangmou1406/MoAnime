# -*- coding: utf-8 -*-
"""ffmpeg 定位：给系统状态、番剧库、下载引擎共用。

按顺序找：配置里的 FFMPEG_PATH 环境变量 → 项目 tools/ → PATH →
WinGet 链接目录 → C:\ffmpeg\bin → POSIX 常见目录。找不到返回空串。
"""
import os
import shutil
import threading

from .config import ROOT_DIR

_LOCK = threading.Lock()
_CACHE = {"path": None}


def _candidates():
    env = os.environ.get("FFMPEG_PATH")
    if env:
        yield env
    names = ["ffmpeg.exe", "ffmpeg"] if os.name == "nt" else ["ffmpeg"]
    for base in (os.path.join(ROOT_DIR, "tools", "ffmpeg"),
                 os.path.join(ROOT_DIR, "tools", "ffmpeg", "bin"),
                 os.path.join(ROOT_DIR, "bin"),
                 os.path.join(ROOT_DIR, "tools", "ffmpeg", "ffmpeg")):
        for name in names:
            yield os.path.join(base, name)
    found = shutil.which("ffmpeg")
    if found:
        yield found
    local = os.environ.get("LOCALAPPDATA")
    if local:
        yield os.path.join(local, "Microsoft", "WinGet", "Links", "ffmpeg.exe")
        yield os.path.join(local, "Programs", "ffmpeg", "ffmpeg.exe")
    for base in (r"C:\ffmpeg\bin", "/usr/bin", "/usr/local/bin", "/opt/homebrew/bin"):
        for name in names:
            yield os.path.join(base, name)


def find_ffmpeg() -> str:
    with _LOCK:
        if _CACHE["path"] is not None:
            return _CACHE["path"]
        for path in _candidates():
            if path and os.path.isfile(path):
                _CACHE["path"] = os.path.abspath(path)
                return _CACHE["path"]
        _CACHE["path"] = ""
        return ""


def ffmpeg_available() -> bool:
    return bool(find_ffmpeg())


def reset_cache() -> None:
    with _LOCK:
        _CACHE["path"] = None
