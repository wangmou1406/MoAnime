# -*- coding: utf-8 -*-
"""本地媒体接口：流式播放、字幕转 VTT、弹幕、歌词封面、本地音乐库。

纯逻辑（格式解析 / 路径校验 / 目录扫描）在 core/media.py，这里只做 HTTP。

  · /api/media/stream      本地视频/音频流（Range 由 send_file 处理）
  · /api/media/subtitles   列出视频旁边可挂载的字幕
  · /api/media/subtitle    外挂字幕 → WebVTT
  · /api/media/danmaku     视频旁边的弹幕 → [{t,m,c,x}]
  · /api/media/lyric       同名 .lrc
  · /api/media/cover       同名封面
  · /api/music/library     本地音乐列表

旁车文件识别复用 library.py 的那套逻辑：同一份「第01集.ass」在番剧库与
播放器里必须被认成同一个东西（字幕还是弹幕）。
"""
import os
from urllib.parse import quote

from flask import Response, request, send_file

from core import media as media_core
from core.logging_setup import get_logger

from ._base import api, fail, ok
from .library import _find_danmaku, _find_subtitles

logger = get_logger("moanime.media")


@api.get("/media/stream")
def media_stream():
    """本地媒体流。send_file(conditional=True) 自带 Range / 304 处理。"""
    path = media_core.resolve(request.args.get("path") or "")
    if not path:
        return fail("文件不存在，或不在下载目录内", 404)
    ext = os.path.splitext(path)[1].lower()
    response = send_file(path, mimetype=media_core.MIME.get(ext, "application/octet-stream"),
                         conditional=True, max_age=0)
    response.headers["Cache-Control"] = "no-store"
    return response


@api.get("/media/subtitles")
def media_subtitles():
    """列出视频旁边能被浏览器挂载的字幕（只列能转成 VTT 的四种）。"""
    video = media_core.resolve(request.args.get("path") or "")
    if not video:
        return ok({"tracks": []})
    stem = os.path.splitext(os.path.basename(video))[0]
    tracks = []
    for entry in _find_subtitles(video):
        ext = os.path.splitext(entry["name"])[1].lower()
        if ext not in media_core.SUB_EXTS:
            continue
        tracks.append({
            "name": entry["name"],
            "path": entry["path"],
            "format": ext.lstrip("."),
            "language": media_core.subtitle_language(entry["name"], stem),
            "url": "/api/media/subtitle?path=" + quote(entry["path"], safe=""),
        })
    return ok({"tracks": tracks})


@api.get("/media/subtitle")
def media_subtitle():
    """把外挂字幕转成 WebVTT。浏览器原生 <track> 只吃这一种格式。"""
    path = media_core.resolve(request.args.get("path") or "", media_core.SUB_EXTS)
    if not path:
        return fail("字幕文件不存在", 404)
    try:
        text = media_core.to_vtt(path)
    except OSError as exc:
        logger.warning("读取字幕失败：%s（%s）", path, exc)
        return fail("读取字幕失败：%s" % exc, 500)
    response = Response(text, mimetype="text/vtt")
    response.headers["Cache-Control"] = "no-store"
    return response


@api.get("/media/danmaku")
def media_danmaku():
    """视频旁边的弹幕：XML 优先，其次 JSON/ASS。"""
    video = media_core.resolve(request.args.get("path") or "")
    if not video:
        return ok({"items": [], "file": "", "count": 0})
    files = _find_danmaku(video)
    if not files:
        return ok({"items": [], "file": "", "count": 0})
    order = {".xml": 0, ".json": 1, ".ass": 2, ".ssa": 3}
    files.sort(key=lambda entry: order.get(os.path.splitext(entry["name"])[1].lower(), 9))
    picked = files[0]
    items = media_core.load_danmaku(picked)
    return ok({
        "items": items,
        "file": picked["name"],
        "path": picked["path"],
        "count": len(items),
    })


@api.get("/media/lyric")
def media_lyric():
    audio = media_core.resolve(request.args.get("path") or "", media_core.AUDIO_EXTS)
    if not audio:
        return fail("音频文件不存在", 404)
    base = os.path.splitext(audio)[0]
    for ext in (".lrc", ".txt"):
        candidate = base + ext
        if os.path.isfile(candidate):
            response = Response(media_core.read_text(candidate), mimetype="text/plain")
            response.headers["Cache-Control"] = "no-store"
            return response
    return fail("这首没有歌词文件", 404)


@api.get("/media/cover")
def media_cover():
    audio = media_core.resolve(request.args.get("path") or "", media_core.AUDIO_EXTS)
    if not audio:
        return fail("音频文件不存在", 404)
    base = os.path.splitext(audio)[0]
    for ext in (".jpg", ".jpeg", ".png", ".webp"):
        candidate = base + ext
        if os.path.isfile(candidate):
            return send_file(candidate, max_age=3600)
    return fail("这首没有封面文件", 404)


@api.get("/music/library")
def music_library():
    """本地音乐列表：音乐目录里的音频文件 + 同名歌词/封面是否齐全。"""
    return ok(media_core.scan_music())
