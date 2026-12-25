# -*- coding: utf-8 -*-
"""本地媒体处理：字幕转 WebVTT、弹幕解析、路径校验、音乐目录扫描。

这里只放「不依赖 Flask」的纯逻辑，路由层（web/routes/media.py）只负责
收发 HTTP。这样两个好处：

  · 单测直接 import core.media，不用把整个 Flask 应用拉起来；
  · 播放器格式支持（哪天要加 .vtt 以外的格式或新的弹幕样式）只改一处。

三条规则值得单独说明：

1) 浏览器原生 <track> 只吃 WebVTT，SRT/ASS 必须转换，且毫秒要用点号。
2) ASS 的覆盖标签（\\pos、\\c&H 等）必须剥掉，否则字幕里会露出源码。
3) 弹幕 XML 的 p 属性与 ASS 的 \\move/\\an8/\\an2 是 B 站那套规则，
   统一还原成 {t, m, c, x} 给前端画布，前端不再关心来源格式。
"""
import html as html_module
import json
import os
import re
import threading

from .config import config
from .logging_setup import get_logger

logger = get_logger("moanime.media")

# ---------------------------------------------------------------- 常量

AUDIO_EXTS = (".mp3", ".m4a", ".aac", ".flac", ".wav", ".ogg", ".opus", ".wma")
VIDEO_EXTS = (".mp4", ".m4v", ".mkv", ".webm", ".mov", ".avi", ".flv", ".ts")
MEDIA_EXTS = AUDIO_EXTS + VIDEO_EXTS
SUB_EXTS = (".srt", ".ass", ".ssa", ".vtt")

MIME = {
    ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm",
    ".mkv": "video/x-matroska", ".mov": "video/quicktime",
    ".avi": "video/x-msvideo", ".flv": "video/x-flv", ".ts": "video/mp2t",
    ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".aac": "audio/aac",
    ".flac": "audio/flac", ".wav": "audio/wav", ".ogg": "audio/ogg",
    ".opus": "audio/ogg", ".wma": "audio/x-ms-wma",
}

# 语言后缀 → 显示名。字幕文件名末尾常有 .zh / .chs / .sc 这类标记。
LANG_LABEL = {
    "zh": "简体中文", "chs": "简体中文", "sc": "简体中文", "chi": "中文",
    "cht": "繁体中文", "tc": "繁体中文", "zht": "繁体中文",
    "en": "English", "eng": "English", "ja": "日本語", "jpn": "日本語",
    "ko": "한국어", "kor": "한국어",
}


# ---------------------------------------------------------------- 路径

def roots():
    """允许读写的两个根：下载目录与音乐目录（音乐默认就在下载目录里）。"""
    out = []
    for path in (config.download_dir(), config.music_dir()):
        try:
            out.append(os.path.abspath(path))
        except (OSError, ValueError):
            continue
    return out


def under_roots(path: str) -> bool:
    """path 必须落在允许的根下面，防止接口被当成任意文件读取器。"""
    target = os.path.normcase(os.path.abspath(path))
    for root in roots():
        try:
            root_norm = os.path.normcase(root)
            if os.path.commonpath([target, root_norm]) == root_norm:
                return True
        except ValueError:
            # 不同盘符时 commonpath 会抛 ValueError，直接不是同一个根
            continue
    return False


def resolve(raw: str, exts=MEDIA_EXTS) -> str:
    """把请求里的路径解析成允许访问的真实文件；不合法返回空串。"""
    raw = (raw or "").strip()
    if not raw:
        return ""
    try:
        path = os.path.abspath(os.path.expanduser(raw))
    except (OSError, ValueError):
        return ""
    ext = os.path.splitext(path)[1].lower()
    if exts and ext not in exts:
        return ""
    if not os.path.isfile(path) or not under_roots(path):
        return ""
    return path


# ---------------------------------------------------------------- 文本

def read_text(path: str) -> str:
    """读字幕/歌词：UTF-8 优先，再退 GBK/BIG5，最后按 latin-1 兜底。

    动漫字幕有一大半是 GBK 编码的老资源，直接 utf-8 打开会整段乱码。
    """
    with open(path, "rb") as fh:
        raw = fh.read()
    if raw[:3] == b"\xef\xbb\xbf":
        raw = raw[3:]
    for encoding in ("utf-8", "gb18030", "big5"):
        try:
            return raw.decode(encoding)
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1", "replace")


# ---------------------------------------------------------------- 字幕

def _srt_time(value: str) -> str:
    """00:01:02,345 → 00:01:02.345（VTT 用点号，且要补足毫秒）。"""
    match = re.match(r"\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*$", value or "")
    if not match:
        return ""
    hour, minute, second, milli = match.groups()
    return "%02d:%02d:%02d.%s" % (int(hour), int(minute), int(second), milli.ljust(3, "0"))


def srt_to_vtt(text: str) -> str:
    """SRT → WebVTT。空块、缺时间轴的坏块都跳过，不让一条脏数据毁掉整条字幕。"""
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n").lstrip("\ufeff")
    blocks = re.split(r"\n{2,}", text)
    out = ["WEBVTT", ""]
    for block in blocks:
        lines = [line for line in block.split("\n") if line.strip()]
        if not lines:
            continue
        start = 0
        if re.fullmatch(r"\d+", lines[0].strip()):
            start = 1
        if start >= len(lines):
            continue
        match = re.match(r"\s*([0-9:,.]+)\s*-->\s*([0-9:,.]+)", lines[start])
        if not match:
            continue
        begin, end = _srt_time(match.group(1)), _srt_time(match.group(2))
        content = "\n".join(lines[start + 1:]).strip()
        if not (begin and end and content):
            continue
        out.extend([begin + " --> " + end, content, ""])
    return "\n".join(out)


def ass_seconds(value: str) -> float:
    """ASS 时间：0:00:01.23 / 0:00:01.2 都可能出现。"""
    match = re.match(r"\s*(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?\s*$", value or "")
    if not match:
        return -1.0
    hour, minute, second, milli = match.groups()
    fraction = float("0." + (milli or "0"))
    return int(hour) * 3600 + int(minute) * 60 + int(second) + fraction


def vtt_from_seconds(value: float) -> str:
    if value < 0:
        return ""
    total_ms = int(round(value * 1000))
    hour, rest = divmod(total_ms, 3600000)
    minute, rest = divmod(rest, 60000)
    second, milli = divmod(rest, 1000)
    return "%02d:%02d:%02d.%03d" % (hour, minute, second, milli)


def ass_clean(raw: str) -> str:
    """去掉 ASS 的覆盖标签（{\\pos(..)} 之类），保留可读文字。"""
    text = re.sub(r"\{[^}]*\}", "", raw or "")
    text = text.replace("\\N", "\n").replace("\\n", "\n").replace("\\h", " ")
    return text.strip()


def ass_to_vtt(text: str) -> str:
    """ASS/SSA → WebVTT。

    只取 Dialogue 的文字与时间，样式（字体、描边、定位）不搬 —— 浏览器的
    原生字幕轨道不接受 ASS 样式，强行近似反而不如让 CSS 统一控制观感。
    """
    lines = (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    out = ["WEBVTT", ""]
    in_events = False
    fields = None
    for line in lines:
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith("[") and stripped.endswith("]"):
            in_events = stripped.lower() == "[events]"
            continue
        if not in_events:
            continue
        lower = stripped.lower()
        if lower.startswith("format:"):
            fields = [name.strip().lower() for name in stripped.split(":", 1)[1].split(",")]
            continue
        if not lower.startswith("dialogue:") or not fields:
            continue
        parts = stripped.split(":", 1)[1].split(",", len(fields) - 1)
        row = dict(zip(fields, parts))
        begin, end = ass_seconds(row.get("start", "")), ass_seconds(row.get("end", ""))
        content = ass_clean(row.get("text", ""))
        if begin < 0 or end <= begin or not content:
            continue
        out.extend([vtt_from_seconds(begin) + " --> " + vtt_from_seconds(end), content, ""])
    return "\n".join(out)


def to_vtt(path: str) -> str:
    ext = os.path.splitext(path)[1].lower()
    text = read_text(path)
    if ext == ".vtt":
        return text if text.lstrip().startswith("WEBVTT") else "WEBVTT\n\n" + text
    if ext == ".srt":
        return srt_to_vtt(text)
    if ext in (".ass", ".ssa"):
        return ass_to_vtt(text)
    return "WEBVTT\n\n"


def subtitle_language(name: str, stem: str) -> str:
    base = os.path.splitext(name)[0]
    if base.lower().startswith(stem.lower() + "."):
        tag = base[len(stem) + 1:].strip().lower()
        if tag:
            return LANG_LABEL.get(tag, tag)
    return ""


# ---------------------------------------------------------------- 弹幕

_DANMAKU_CACHE = {}
_DANMAKU_LOCK = threading.Lock()


def parse_danmaku_xml(text: str) -> list:
    """B 站 XML：<d p="时间,模式,字号,颜色,时间戳,池,用户,行号">内容</d>。"""
    items = []
    for match in re.finditer(r'<d p="([^"]*)"[^>]*>(.*?)</d>', text, re.S):
        parts = match.group(1).split(",")
        try:
            start = float(parts[0])
        except (TypeError, ValueError):
            continue
        try:
            mode = int(parts[1]) if len(parts) > 1 else 1
        except (TypeError, ValueError):
            mode = 1
        try:
            size = int(parts[2]) if len(parts) > 2 else 25
        except (TypeError, ValueError):
            size = 25
        try:
            color = int(parts[3]) if len(parts) > 3 else 0xFFFFFF
        except (TypeError, ValueError):
            color = 0xFFFFFF
        content = html_module.unescape(match.group(2)).strip()
        if start < 0 or not content:
            continue
        items.append({"t": round(start, 3), "m": mode, "s": size,
                      "c": max(0, min(color, 0xFFFFFF)), "x": content[:200]})
    return items


def ass_color_to_rgb(ass_value: str) -> int:
    """ASS 的 &HBBGGRR& → 0xRRGGBB（前端 Canvas 直接用）。"""
    value = (ass_value or "").strip().strip("&").lstrip("hH")
    # 可能是 &H00FFFFFF&（带 alpha），取低 6 位
    try:
        bgr = int(value, 16) & 0xFFFFFF
    except ValueError:
        return 0xFFFFFF
    red = bgr & 0xFF
    green = (bgr >> 8) & 0xFF
    blue = (bgr >> 16) & 0xFF
    return (red << 16) | (green << 8) | blue


def parse_danmaku_ass(text: str) -> list:
    """我们自己生成的弹幕 ASS：滚动是 \\move，顶部/底部是 \\an8/\\an2。"""
    lines = (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    items = []
    in_events = False
    fields = None
    for line in lines:
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith("[") and stripped.endswith("]"):
            in_events = stripped.lower() == "[events]"
            continue
        if not in_events:
            continue
        lower = stripped.lower()
        if lower.startswith("format:"):
            fields = [name.strip().lower() for name in stripped.split(":", 1)[1].split(",")]
            continue
        if not lower.startswith("dialogue:") or not fields:
            continue
        parts = stripped.split(":", 1)[1].split(",", len(fields) - 1)
        row = dict(zip(fields, parts))
        start = ass_seconds(row.get("start", ""))
        raw = row.get("text", "")
        if start < 0 or not raw.strip():
            continue
        mode = 1
        if re.search(r"\\an8", raw, re.I):
            mode = 5
        elif re.search(r"\\an2", raw, re.I):
            mode = 4
        color_match = re.search(r"\\c&H([0-9A-Fa-f]{1,6})&", raw)
        color = ass_color_to_rgb(color_match.group(1)) if color_match else 0xFFFFFF
        content = ass_clean(raw)
        if not content:
            continue
        items.append({"t": round(start, 3), "m": mode, "s": 25, "c": color, "x": content[:200]})
    return items


def parse_danmaku_json(text: str) -> list:
    """弹弹play 风格的 JSON 也兼容一下：字段名太杂，只认 time/text 这一对。"""
    try:
        payload = json.loads(text)
    except ValueError:
        return []
    if isinstance(payload, dict):
        payload = payload.get("comments") or payload.get("data") or payload.get("items") or []
    if not isinstance(payload, list):
        return []
    items = []
    for entry in payload:
        if not isinstance(entry, dict):
            continue
        try:
            start = float(entry.get("time", entry.get("t", entry.get("start"))))
        except (TypeError, ValueError):
            continue
        content = entry.get("text", entry.get("x", entry.get("content", "")))
        if not isinstance(content, str) or not content.strip():
            continue
        try:
            mode = int(entry.get("mode", entry.get("m", 1)) or 1)
        except (TypeError, ValueError):
            mode = 1
        try:
            color = int(entry.get("color", entry.get("c", 0xFFFFFF)) or 0xFFFFFF)
        except (TypeError, ValueError):
            color = 0xFFFFFF
        items.append({"t": round(start, 3), "m": mode, "s": 25,
                      "c": color & 0xFFFFFF, "x": content.strip()[:200]})
    return items


def load_danmaku(item: dict) -> list:
    """读一个弹幕文件；按路径 + 修改时间缓存，翻来覆去拖进度条时不用重解析。"""
    path = item.get("path") or ""
    try:
        stamp = os.path.getmtime(path)
    except OSError:
        return []
    key = (path, stamp)
    with _DANMAKU_LOCK:
        cached = _DANMAKU_CACHE.get(key)
    if cached is not None:
        return cached

    ext = os.path.splitext(path)[1].lower()
    text = read_text(path)
    if ext == ".xml":
        items = parse_danmaku_xml(text)
    elif ext in (".ass", ".ssa"):
        items = parse_danmaku_ass(text)
    elif ext == ".json":
        items = parse_danmaku_json(text)
    else:
        items = []
    items.sort(key=lambda entry: entry["t"])
    with _DANMAKU_LOCK:
        if len(_DANMAKU_CACHE) > 24:
            _DANMAKU_CACHE.clear()
        _DANMAKU_CACHE[key] = items
    return items


# ---------------------------------------------------------------- 音乐库

def scan_music() -> dict:
    """本地音乐列表：音乐目录里的音频文件 + 同名歌词/封面是否齐全。

    不读 ID3 标签：mutagen 不是运行依赖，而且这套下载流程本身就把
    「歌手/歌名」写进了目录名与文件名，直接拿目录结构更稳。
    """
    root = os.path.abspath(config.music_dir())
    items = []
    if os.path.isdir(root):
        for dirpath, dirnames, filenames in os.walk(root):
            dirnames[:] = sorted(name for name in dirnames if not name.startswith(".")
                                    and not config.is_excluded(os.path.join(dirpath, name)))
            for name in sorted(filenames):
                ext = os.path.splitext(name)[1].lower()
                if ext not in AUDIO_EXTS:
                    continue
                full = os.path.join(dirpath, name)
                if not os.path.isfile(full):
                    continue
                if config.is_excluded(full):
                    continue
                base, _ = os.path.splitext(full)
                is_root = os.path.normcase(dirpath) == os.path.normcase(root)
                try:
                    size = os.path.getsize(full)
                    stamp = int(os.path.getmtime(full))
                except OSError:
                    size, stamp = 0, 0
                has_cover = any(os.path.isfile(base + suffix)
                                for suffix in (".jpg", ".jpeg", ".png", ".webp"))
                items.append({
                    "id": os.path.relpath(full, root).replace(os.sep, "/"),
                    "path": full,
                    "name": os.path.splitext(name)[0],
                    "artist": "未知歌手" if is_root else os.path.basename(dirpath),
                    "ext": ext.lstrip("."),
                    "size": size,
                    "mtime": stamp,
                    "has_lyric": any(os.path.isfile(base + suffix)
                                     for suffix in (".lrc", ".txt")),
                    "cover": "/api/media/cover?path=" + _quote(full) if has_cover else "",
                    "url": "/api/media/stream?path=" + _quote(full),
                })
    items.sort(key=lambda entry: (entry["artist"].lower(), entry["name"].lower()))
    return {"root": root, "items": items[:2000], "total": len(items)}


def _quote(path: str) -> str:
    from urllib.parse import quote
    return quote(path, safe="")
