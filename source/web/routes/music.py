# -*- coding: utf-8 -*-
"""音乐：搜索、试听直链、歌词候选/下载、下载任务（参考 Melody 的「搜到再下」流程）"""
from core.lyrics import LyricsError, lyrics_service
from core.music import MusicError, music_manager

from ._base import api, body, fail, logger, ok


@api.post("/music/search")
def music_search():
    data = body()
    try:
        songs = music_manager.search(data.get("keyword") or "", data.get("limit") or 20)
        return ok({"keyword": (data.get("keyword") or "").strip(), "songs": songs})
    except MusicError as exc:
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.error("音乐搜索失败：%s", exc, exc_info=True)
        return fail("音乐搜索失败：%s" % exc, 500)


@api.post("/music/preview")
def music_preview():
    data = body()
    try:
        url = music_manager.resolve(data.get("song_id"))
        return ok({"url": url})
    except MusicError as exc:
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.error("音乐试听解析失败：%s", exc, exc_info=True)
        return fail("解析失败：%s" % exc, 500)


@api.post("/music/download")
def music_download():
    data = body()
    song = data.get("song") if isinstance(data.get("song"), dict) else data
    try:
        task = music_manager.submit({
            "song_id": song.get("song_id"),
            "name": song.get("name"),
            "artist": song.get("artist"),
            "album": song.get("album"),
            "cover": song.get("cover"),
            "duration": song.get("duration"),
        }, lyric_candidate_id=data.get("lyric_candidate_id") or song.get("lyric_candidate_id") or "")
        return ok({"task": task})
    except MusicError as exc:
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.error("创建音乐任务失败：%s", exc, exc_info=True)
        return fail("创建音乐任务失败：%s" % exc, 500)


@api.get("/music/tasks")
def music_tasks():
    return ok({"tasks": music_manager.list()})


@api.post("/music/tasks/clear")
def music_tasks_clear():
    return ok({"count": music_manager.clear_finished()})


@api.post("/music/lyrics/search")
def music_lyrics_search():
    """按歌名/歌手聚合歌词候选：网易云（多版本 + 翻译/罗马音）+ LRCLIB。"""
    data = body()
    try:
        res = lyrics_service.search(
            data.get("name") or data.get("title") or "",
            data.get("artist") or "",
            data.get("album") or "",
            data.get("duration") or 0,
            data.get("song_id") or "",
        )
        return ok(res)
    except LyricsError as exc:
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.error("歌词候选搜索失败：%s", exc, exc_info=True)
        return fail("歌词候选搜索失败：%s" % str(exc)[:160], 500)


@api.post("/music/lyrics/download")
def music_lyrics_download():
    """把选中的歌词候选写入音乐目录内某首本地歌曲同名的 .lrc。"""
    data = body()
    try:
        res = lyrics_service.save_local(data.get("path") or "", data.get("candidate_id") or "")
        return ok(res)
    except LyricsError as exc:
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.error("歌词写盘失败：%s", exc, exc_info=True)
        return fail("歌词写盘失败：%s" % str(exc)[:160], 500)
