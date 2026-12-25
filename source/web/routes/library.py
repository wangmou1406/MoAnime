# -*- coding: utf-8 -*-
"""番剧库与播放：库扫描、字幕搜索下载、在线播放流、缩略图、删除

（从原 web/routes_api.py 按职责拆出；路由仍注册在同一个 api 蓝图上。）
"""

import os
import re
import shutil
import subprocess
from flask import Response, request, send_file
from core.config import DATA_DIR, config, path_is_inside
from core.database import db
from core.download_engine import find_ffmpeg
from sources.manager import source_manager
from core.subtitle import SubtitleError
from core.utils import episode_number
from core import bili
from core import danmaku
from core import dedup
from core import organizer
from core import subtitle

# 跨模块引用
from ._base import _SUB_EXT, api, body, fail, logger, ok
from .search import episodes

_SUBTITLE_EXTS = (".ass", ".srt", ".ssa", ".vtt", ".sub", ".smi")
# 弹幕扩展名（播放器/媒体服务器认这几种；.srt 不算弹幕）
_DANMAKU_EXTS = (".xml", ".ass", ".ssa", ".json", ".txt")
# 允许放弹幕的子目录名
_DANMAKU_DIRS = ("弹幕", "Danmu", "danmu", "Danmaku", "danmaku", "subtitles", "Subs")


def _find_subtitles(video_path: str) -> list:
    """找出与视频同目录、同主名的外挂字幕（含 第01集.zh.ass 这类语言后缀）。

    弹幕现在也叫 `第01集.ass`（播放器只认这个规范），所以不能只看文件名 ——
    要读内容把弹幕挑出去，否则「有字幕」计数和字幕列表都会被污染。
    """
    if not video_path:
        return []
    folder = os.path.dirname(video_path)
    stem = os.path.splitext(os.path.basename(video_path))[0]
    if not os.path.isdir(folder):
        return []
    out = []
    try:
        for name in sorted(os.listdir(folder)):
            base, ext = os.path.splitext(name)
            if ext.lower() not in _SUBTITLE_EXTS:
                continue
            # 早期版本的弹幕（第01集.danmaku.ass）按名字就能排除
            if base == stem + ".danmaku" or base.endswith(".danmaku"):
                continue
            # 主名一致，或 主名.语言（如 第01集.zh）
            if base == stem or base.startswith(stem + "."):
                full = os.path.join(folder, name)
                if ext.lower() in (".ass", ".ssa") and _is_danmaku_file(full):
                    continue
                try:
                    size = os.path.getsize(full)
                except OSError:
                    size = 0
                out.append({"name": name, "path": full, "size": size})
    except OSError:
        return []
    return out


def _is_danmaku_file(path: str) -> bool:
    """看内容判断这是不是弹幕文件。

    播放器/媒体服务器认的是「视频主名 + .ass」，所以弹幕和字幕会撞名。
    我们的弹幕有两个稳定特征：XML 里有 `<d p=`，ASS 里有 `Style: Danmaku`。
    """
    try:
        with open(path, "rb") as fh:
            head = fh.read(4096).decode("utf-8", "ignore")
    except OSError:
        return False
    if "<d p=" in head:
        return True
    return "Style: Danmaku" in head


def _find_danmaku(video_path: str) -> list:
    """找与视频配套的弹幕文件。

    按通用规范：主名一致或「主名 + 可选后缀」，扩展名限 .xml/.ass/.ssa/.json/.txt；
    位置是视频同目录，或下面这几个子目录（`弹幕`/`danmu`/`subtitles` 等）。
    """
    if not video_path:
        return []
    folder = os.path.dirname(video_path)
    stem = os.path.splitext(os.path.basename(video_path))[0]
    if not os.path.isdir(folder):
        return []

    candidates = [folder]
    for sub in _DANMAKU_DIRS:
        sub_path = os.path.join(folder, sub)
        if os.path.isdir(sub_path):
            candidates.append(sub_path)

    out = []
    for base_dir in candidates:
        try:
            names = sorted(os.listdir(base_dir))
        except OSError:
            continue
        for name in names:
            base, ext = os.path.splitext(name)
            if ext.lower() not in _DANMAKU_EXTS:
                continue
            # 主名本身，或「主名 + 后缀」（第01集.zh.ass / 第01集_弹幕.xml）
            if not (base == stem or base.startswith(stem + ".")
                    or base.startswith(stem + "_")):
                continue
            full = os.path.join(base_dir, name)
            if not os.path.isfile(full):
                continue
            # .ass/.ssa/.xml 光看名字分不清是弹幕还是字幕（第54集.zh.ass 两种都可能），
            # 所以按内容判断：XML 有 <d p=、ASS 有 Style: Danmaku 才算弹幕。
            if ext.lower() in (".ass", ".ssa", ".xml") and not _is_danmaku_file(full):
                continue
            try:
                size = os.path.getsize(full)
            except OSError:
                size = 0
            out.append({"name": name, "path": full, "size": size,
                        "dir": "" if base_dir == folder else os.path.basename(base_dir)})
    return out


_LIBRARY_VIDEO_EXTS = (".mp4", ".mkv", ".ts", ".avi", ".flv", ".webm", ".m4v", ".rmvb")
_LIBRARY_LABELS = {"anime": "番剧", "movie": "电影", "tv": "电视剧"}


def _library_roots():
    """媒体库扫描根：番剧 + 电影 + 电视剧（同一物理目录只保留第一个）。"""
    out, seen = [], set()
    for media_type, path in config.video_roots().items():
        root = os.path.abspath(path)
        key = os.path.normcase(root)
        if key in seen:
            continue
        seen.add(key)
        out.append((media_type, root))
    return out


def _library_media_type(path: str, roots=None) -> str:
    """按文件路径推断媒体类型（最长匹配的根优先）。"""
    best_type, best_len = "anime", -1
    for media_type, root in (roots or _library_roots()):
        if path_is_inside(path, root) and len(root) > best_len:
            best_type, best_len = media_type, len(root)
    return best_type


def _library_root_keys():
    keys = {os.path.normcase(os.path.abspath(p)) for _t, p in _library_roots()}
    keys.add(os.path.normcase(os.path.abspath(config.music_dir())))
    return keys


def _scan_library_video_files(folder: str, others=None):
    """列出一个文件夹（递归）下的视频文件；跳过排除文件夹与其它媒体根目录。"""
    files = []
    if not os.path.isdir(folder):
        return files
    others = _library_root_keys() if others is None else others
    for root, dirs, filenames in os.walk(folder):
        dirs[:] = sorted(
            d for d in dirs
            if not d.startswith(".")
            and not config.is_excluded(os.path.join(root, d))
            and os.path.normcase(os.path.abspath(os.path.join(root, d))) not in others
        )
        for filename in filenames:
            if filename.startswith("."):
                continue
            if os.path.splitext(filename)[1].lower() not in _LIBRARY_VIDEO_EXTS:
                continue
            full = os.path.join(root, filename)
            try:
                files.append({"name": filename, "path": full,
                              "size": os.path.getsize(full),
                              "mtime": os.path.getmtime(full)})
            except OSError:
                continue
    return files


@api.get("/library")
def library():
    base = config.download_dir()
    roots = _library_roots()
    others = _library_root_keys()
    history = db.list_history()
    known = {}
    for item in history:
        path = item.get("path") or ""
        if path and config.is_excluded(path):
            continue
        media_type = _library_media_type(path, roots)
        key = (media_type, item.get("anime_name") or "未分类")
        entry = known.setdefault(key, {"anime_name": key[1], "media_type": media_type,
                                       "media_type_label": _LIBRARY_LABELS[media_type],
                                       "episodes": [], "size": 0,
                                       "source": item.get("source")})
        episode = dict(item)
        episode["exists"] = os.path.exists(path)
        episode["size"] = episode.get("size") or (os.path.getsize(path)
                                                  if episode["exists"] else 0)
        episode["subtitles"] = _find_subtitles(path)
        episode["danmaku"] = _find_danmaku(path)
        entry["episodes"].append(episode)
        entry["size"] += episode["size"] or 0

    # 扫描各个媒体目录：顶层子目录一部；根目录下的散装视频逐个当条目（适合电影）
    scanned = []
    for media_type, root in roots:
        if not os.path.isdir(root) or config.is_excluded(root):
            continue
        try:
            top_names = sorted(os.listdir(root))
        except OSError:
            continue
        for name in top_names:
            path = os.path.join(root, name)
            if name.startswith(".") or not os.path.isdir(path):
                continue
            if config.is_excluded(path):
                continue
            if os.path.normcase(os.path.abspath(path)) in others:
                continue  # 默认的 电影/电视剧/音乐 子目录不是番剧
            files = _scan_library_video_files(path, others)
            if not files:
                continue
            scanned.append({
                "anime_name": name,
                "media_type": media_type,
                "media_type_label": _LIBRARY_LABELS[media_type],
                "path": path,
                "episodes": [{"episode_name": os.path.splitext(f["name"])[0], "path": f["path"],
                              "size": f["size"], "exists": True, "added_at": f["mtime"],
                              "subtitles": _find_subtitles(f["path"]),
                              "danmaku": _find_danmaku(f["path"])}
                             for f in sorted(files, key=lambda x: x["name"])],
                "size": sum(f["size"] for f in files),
                "scanned": True,
            })
        try:
            loose = sorted(os.listdir(root))
        except OSError:
            loose = []
        for filename in loose:
            full = os.path.join(root, filename)
            if not os.path.isfile(full) or filename.startswith("."):
                continue
            if os.path.splitext(filename)[1].lower() not in _LIBRARY_VIDEO_EXTS:
                continue
            if config.is_excluded(full):
                continue
            try:
                size, mtime = os.path.getsize(full), os.path.getmtime(full)
            except OSError:
                continue
            stem = os.path.splitext(filename)[0]
            scanned.append({
                "anime_name": stem,
                "media_type": media_type,
                "media_type_label": _LIBRARY_LABELS[media_type],
                "path": full,
                "episodes": [{"episode_name": stem, "path": full, "size": size,
                              "exists": True, "added_at": mtime,
                              "subtitles": _find_subtitles(full),
                              "danmaku": _find_danmaku(full)}],
                "size": size,
                "scanned": True,
            })

    merged = {}
    for entry in list(known.values()) + scanned:
        entry.setdefault("media_type", "anime")
        entry.setdefault("media_type_label", _LIBRARY_LABELS.get(entry["media_type"], "番剧"))
        key = (entry.get("media_type") or "anime", entry["anime_name"])
        # 过滤掉「文件已不在磁盘」的历史记录，避免媒体库里出现幽灵条目
        entry["episodes"] = [e for e in entry["episodes"] if e.get("exists")]
        if not entry["episodes"]:
            continue
        entry["size"] = sum(e.get("size") or 0 for e in entry["episodes"])
        if key in merged:
            have = {e["path"] for e in merged[key]["episodes"]}
            for episode in entry["episodes"]:
                if episode["path"] not in have:
                    merged[key]["episodes"].append(episode)
            merged[key]["size"] = max(merged[key]["size"], entry["size"])
        else:
            merged[key] = entry

    items = sorted(merged.values(), key=lambda item: (item.get("media_type") or "anime", item["anime_name"]))
    for item in items:
        item["episode_count"] = len(item["episodes"])
        item["episodes"].sort(key=lambda e: str(e.get("episode_name")))
    counts = {t: sum(1 for it in items if it.get("media_type") == t) for t in ("anime", "movie", "tv")}
    return ok({"download_dir": base, "items": items,
               "media_dirs": {t: p for t, p in roots},
               "media_count": counts,
               "exclude_dirs": config.exclude_dirs(),
               "total_size": sum(item["size"] for item in items)})

@api.route("/library/clean-missing", methods=["GET", "POST"])
def library_clean_missing():
    """清理「文件已被删除」的下载历史记录。"""
    removed = db.clear_history_missing()
    logger.info("已清理 %d 条失效的下载历史", removed)
    return ok({"removed": removed})


@api.route("/library/bili/check", methods=["GET", "POST"])
def library_bili_check():
    """用 B 站官方集数核对本地这一部番。

    本地剧集名由服务端自己扫，不信任前端传进来的列表；
    season_id 可选，用来在多个候选（第二季/剧场版）之间指定一个。
    """
    data = body()
    anime_name = (data.get("anime_name") or "").strip()
    if not anime_name:
        return fail("缺少 anime_name")
    season_id = data.get("season_id")
    try:
        season_id = int(season_id) if season_id else None
    except (TypeError, ValueError):
        season_id = None

    names = data.get("episode_names")
    if isinstance(names, list) and names:
        # 剧集面板用：这里传的是刚解析出来的源剧集名，只拿来做集号解析，
        # 不参与任何文件访问，所以接受前端传值没有风险。
        names = [str(item) for item in names if str(item).strip()][:5000]
    else:
        names = _local_episode_names(anime_name)
    try:
        result = bili.check(anime_name, names, season_id=season_id)
    except bili.BiliError as exc:
        return fail("查询 B 站失败：%s" % exc)
    result["local_files"] = len(names)
    return ok(result)


def _local_episode_names(anime_name: str) -> list:
    """扫下载目录里这部番的视频文件名（不含后缀）。"""
    base = config.download_dir()
    folder = os.path.join(base, anime_name)
    if not os.path.isdir(folder):
        # 名字大小写/全半角不完全一致时，按规范化后的名字再找一次
        target = anime_name.strip().lower()
        if os.path.isdir(base):
            for entry in os.listdir(base):
                if entry.strip().lower() == target and os.path.isdir(os.path.join(base, entry)):
                    folder = os.path.join(base, entry)
                    break
    if not os.path.isdir(folder):
        return []

    out = []
    for root, _dirs, files in os.walk(folder):
        for name in files:
            if name.startswith("."):
                continue
            stem, ext = os.path.splitext(name)
            if ext.lower() in (".mp4", ".mkv", ".ts", ".avi", ".flv", ".webm", ".m4v", ".rmvb"):
                out.append(stem)
    return sorted(out)


@api.route("/library/dedup/plan", methods=["GET", "POST"])
def library_dedup_plan():
    """列出重复的剧集（同一部番的同一集有多份）。只看不动文件。"""
    return ok(dedup.scan())


@api.route("/library/dedup/apply", methods=["POST"])
def library_dedup_apply():
    """执行去重：默认挪到 _重复/，只有显式传 action=delete 才真删。"""
    data = body()
    action = data.get("action") or "move"
    result = dedup.apply(action=action)
    stats = result["stats"]
    logger.info("去重完成：%s %d 个文件，释放 %.1f MB，失败 %d 个",
                "删除" if action == "delete" else "移动",
                stats["handled"], stats["bytes"] / 1024 / 1024, stats["failed"])
    return ok(result)


@api.route("/library/organize/parse-arcs", methods=["POST"])
def library_organize_parse_arcs():
    """把用户从网页复制的分篇文字解析成「篇名 + 集数」规则。

    萌娘百科/豆瓣/粉丝整理的表都能贴：网页本身从程序这边抓不到
    （Cloudflare + 匿名 API 被禁），所以让用户复制一段文字过来最省事。
    """
    data = body()
    text = data.get("text") or ""
    if not str(text).strip():
        return fail("没有收到文本")
    result = organizer.parse_arc_text(str(text)[:20000])
    return ok(result)


@api.route("/library/organize/suggest", methods=["GET", "POST"])
def library_organize_suggest():
    """自动爬取一部番的分季信息，换算成「每季集数」。

    数据来自 B 站番剧详情里的 seasons 字段（同系列所有季），逐条补 total，
    滤掉配音版/总集篇/衍生作。拿不到就是拿不到，不会瞎猜。
    """
    data = body()
    anime_name = (data.get("anime_name") or "").strip()
    if not anime_name:
        return fail("缺少 anime_name")
    season_id = data.get("season_id")
    try:
        season_id = int(season_id) if season_id else None
    except (TypeError, ValueError):
        season_id = None

    try:
        info = bili.series_seasons(anime_name, season_id=season_id)
    except bili.BiliError as exc:
        return fail("查询 B 站失败：%s" % exc)

    counts = [int(item["total"]) for item in info.get("seasons") or []]
    return ok({
        "anime_name": anime_name,
        "found": info.get("found"),
        "reason": info.get("reason") or "",
        "series_title": info.get("series_title") or "",
        "seasons": info.get("seasons") or [],
        "counts": counts,
        "total": sum(counts),
        "reliable": info.get("reliable", False),
        "splittable": len(counts) > 1 and info.get("reliable", False),
    })


@api.route("/library/organize/plan", methods=["GET", "POST"])
def library_organize_plan():
    """生成番剧整理计划（只看不动文件）。

    season_rules: {动漫名: [每季集数]}，用于「按季整理」。
    传了就把文件按集号区间分到各季，并强制建 Season 目录。
    """
    data = body()
    plan = organizer.build_plan(
        scheme=data.get("scheme"),
        season=data.get("season"),
        history_paths=organizer.history_index(),
        season_rules=data.get("season_rules") if isinstance(data.get("season_rules"), dict) else None,
    )
    return ok(plan)


@api.route("/library/organize/apply", methods=["POST"])
def library_organize_apply():
    """执行整理：重新算一遍计划再动文件，不接受前端传来的路径。

    重新算一遍而不是用前端回传的计划，是为了避免客户端塞进
    下载目录之外的目标路径。
    """
    data = body()
    plan = organizer.build_plan(
        scheme=data.get("scheme"),
        season=data.get("season"),
        history_paths=organizer.history_index(),
        season_rules=data.get("season_rules") if isinstance(data.get("season_rules"), dict) else None,
    )
    if not plan["stats"]["move"]:
        logger.info("自动整理：没有需要移动的文件")
        return ok({"moved": [], "failed": [], "skipped": [],
                   "pruned_dirs": 0, "stats": plan["stats"]})

    result = organizer.apply_plan(plan)
    stats = result["stats"]

    # 整理完顺手去重：重下/换源会在同一集堆出多份，留体积最大的那份，
    # 其余直接删掉。可以在设置里关掉。
    dedup_stats = None
    if bool(config.get("dedup_on_organize", True)):
        try:
            dedup_result = dedup.apply(action="delete")
            dedup_stats = dedup_result["stats"]
            result["dedup"] = dedup_stats
        except Exception as exc:  # noqa: BLE001
            logger.warning("整理后自动去重失败：%s", exc)
            result["dedup"] = {"error": str(exc)[:120]}

    logger.info("自动整理完成：移动 %d 个、失败 %d 个、跳过 %d 个，清理空目录 %d 个",
                stats["moved"], stats["failed"], stats["skipped"], result["pruned_dirs"])
    if dedup_stats:
        logger.info("自动去重：删除重复 %d 个（%.1f MB）",
                    dedup_stats["handled"], dedup_stats["bytes"] / 1024 / 1024)
    return ok(result)


@api.route("/subtitle/sources", methods=["GET", "POST"])
def subtitle_sources():
    """列出可用的字幕源。"""
    return ok({"sources": subtitle.list_sources(), "default": subtitle.DEFAULT_SOURCE})


@api.route("/subtitle/search", methods=["GET", "POST"])
def subtitle_search():
    data = body()
    keyword = (data.get("keyword") or "").strip()
    source = (data.get("source") or "").strip()
    lang = (data.get("lang") or "").strip()
    limit = max(1, min(int(data.get("limit") or 20), 60))
    try:
        return ok({"results": subtitle.search(keyword, limit=limit, source=source, lang=lang),
                   "source": source or subtitle.DEFAULT_SOURCE})
    except SubtitleError as exc:
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.error("字幕搜索失败：%s", exc, exc_info=True)
        return fail("字幕搜索失败：%s" % exc, 500)


@api.route("/subtitle/files", methods=["GET", "POST"])
def subtitle_files():
    data = body()
    # 兼容两种调用：直接给条目对象，或只给 url（opensubtitles 这类直接可下）
    entry = data.get("entry")
    if not isinstance(entry, dict):
        url = (data.get("url") or "").strip()
        if not url:
            return fail("缺少字幕条目地址")
        entry = {"url": url, "source": (data.get("source") or "").strip(),
                 "download_url": (data.get("download_url") or "").strip(),
                 "file_name": (data.get("file_name") or "").strip()}
    try:
        return ok({"files": subtitle.list_files(entry)})
    except SubtitleError as exc:
        return fail(str(exc))


@api.route("/subtitle/download", methods=["GET", "POST"])
def subtitle_download():
    """下载一个字幕文件；给定动漫/剧集名时按集号保存到视频同目录。"""
    data = body()
    url = (data.get("url") or "").strip()
    if not url:
        return fail("缺少字幕文件地址")
    anime_name = (data.get("anime_name") or "").strip()
    episode_name = (data.get("episode_name") or "").strip()
    suffix = (data.get("suffix") or "").strip()
    # 语言标签映射成文件名后缀（.zh / .zh-Hant / .en …），避免多语言互相覆盖
    lang_label = ""
    code = (data.get("lang") or "").lower()
    if code:
        lang_label = {"chi": ".zh", "chs": ".zh", "zht": ".zh-Hant",
                      "eng": ".en", "jpn": ".ja"}.get(code, "")
    try:
        raw = subtitle.fetch(url)
        if anime_name and episode_name:
            target = subtitle.resolve_target_path(anime_name, episode_name)
            saved = subtitle.save_as(raw, target, suffix, episode_name, lang_label)
        else:
            folder = os.path.join(config.download_dir(), "字幕")
            name = os.path.basename(url.split("?")[0]) or "subtitle.srt"
            saved = os.path.join(folder, name)
            os.makedirs(folder, exist_ok=True)
            with open(saved, "wb") as fh:
                fh.write(raw)
        logger.info("字幕已保存：%s", saved)
        return ok({"path": saved, "size": os.path.getsize(saved)})
    except SubtitleError as exc:
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.error("字幕下载失败：%s", exc, exc_info=True)
        return fail("字幕下载失败：%s" % exc, 500)


def _local_episode_paths(anime_name: str) -> dict:
    """扫这部番的目录，返回 {集号: 视频绝对路径}。

    取不到集号的（PV、合集之类）跳过 —— 弹幕是按集号跟 B 站对的。
    """
    base = config.download_dir()
    folder = os.path.join(base, anime_name)
    if not os.path.isdir(folder):
        return {}
    result = {}
    for root, _dirs, files in os.walk(folder):
        for name in files:
            if name.startswith("."):
                continue
            stem, ext = os.path.splitext(name)
            if ext.lower() not in (".mp4", ".mkv", ".ts", ".avi", ".flv", ".webm", ".m4v"):
                continue
            number = episode_number(stem, 0)
            if number > 0 and number not in result:
                result[int(number)] = os.path.join(root, name)
    return result


@api.route("/danmaku/providers", methods=["GET", "POST"])
def danmaku_providers():
    """能自动抓弹幕的平台：B 站总是有；配了外部服务时再加一个。"""
    return ok({"providers": danmaku.list_providers(),
               "default": danmaku.DEFAULT_PROVIDER,
               "service": danmaku.service_base() or ""})


@api.route("/danmaku/preview", methods=["GET", "POST"])
def danmaku_preview():
    """预览：这部番能抓哪些集。

    B 站匹配得上就带上每集的 cid（失败时还能退回 B 站）；
    匹配不上但配了外部弹幕服务时，只要本地有剧集也给出计划（全交给外服）。
    """
    data = body()
    anime_name = (data.get("anime_name") or "").strip()
    if not anime_name:
        return fail("缺少 anime_name")
    local = _local_episode_paths(anime_name)
    if not local:
        return fail("这部番还没有下载好的剧集")

    service_on = bool(danmaku.service_base())
    season = None
    candidates = []
    try:
        candidates = danmaku.match(anime_name, limit=5)
        if candidates:
            season = danmaku.episodes(int(candidates[0]["season_id"]))
    except danmaku.DanmakuError as exc:
        if not service_on:
            return fail(str(exc))
        logger.warning("弹幕预览：B 站匹配失败（%s），改用外部服务", exc)
    except Exception as exc:  # noqa: BLE001
        logger.error("弹幕预览失败：%s", exc, exc_info=True)
        if not service_on:
            return fail("弹幕预览失败：%s" % exc, 500)

    if season is None and not service_on:
        return fail("B 站没搜到《%s》" % anime_name)

    remote = (season or {}).get("episodes") or {}
    if remote:
        covered = sorted(set(remote) & set(local))
        plan = [{"number": n, "cid": remote[n].get("cid"), "path": local[n],
                 "name": os.path.splitext(os.path.basename(local[n]))[0]}
                for n in covered]
    else:
        # 只有外服：本地每一集都算进计划，cid 留空由外服按番名+集号匹配
        plan = [{"number": n, "cid": None, "path": local[n],
                 "name": os.path.splitext(os.path.basename(local[n]))[0]}
                for n in sorted(local)]

    return ok({
        "anime_name": anime_name,
        "season_id": (season or {}).get("season_id") or 0,
        "season_title": (season or {}).get("title") or "",
        "candidates": candidates,
        "service": danmaku.service_base() or "",
        "local_count": len(local),
        "matched_count": len(plan),
        "matched_episodes": [p["number"] for p in plan],
        "missing": sorted(set(local) - set(remote)) if remote else [],
        # 前端按这个列表逐集抓，好显示进度
        "plan": plan,
    })


@api.route("/danmaku/episode", methods=["POST"])
def danmaku_episode():
    """抓单集弹幕。前端逐集调用，这样进度条能一集一集往前走。

    source 可选：auto（默认，先外服再 B 站）/ service / bilibili。
    """
    data = body()
    path = (data.get("path") or "").strip()
    if not path:
        return fail("缺少视频路径")
    if not os.path.isfile(path):
        return fail("视频不存在：%s" % path)

    anime_name = (data.get("anime_name") or "").strip()
    number = data.get("number")
    source = (data.get("source") or "auto").strip().lower()
    if source not in ("auto", "service", "bilibili"):
        source = "auto"

    cid = data.get("cid")
    try:
        cid = int(cid) if cid else None
    except (TypeError, ValueError):
        cid = None
    if source == "bilibili" and not cid:
        return fail("缺少 cid")
    if source in ("auto", "bilibili") and not cid and not danmaku.service_base():
        return fail("缺少 cid")

    label = "%s 第%s集" % (anime_name, number) if anime_name and number else path
    try:
        result = danmaku.fetch_for_episode(anime_name or path, number or 0,
                                           cid=cid, prefer=source)
        if not result["items"]:
            logger.warning("弹幕 %s：这一集没有弹幕", label)
            return ok({"count": 0, "files": [], "message": "这一集没有弹幕"})
        files = danmaku.save(result["items"], path,
                             fmt=(data.get("format") or "").strip() or None, cid=cid or 0)
    except danmaku.DanmakuError as exc:
        logger.warning("弹幕 %s 失败：%s", label, exc)
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.error("弹幕 %s 失败：%s", label, exc, exc_info=True)
        return fail("抓取弹幕失败：%s" % exc, 500)

    logger.info("弹幕 %s：%d 条（%s）→ %s", label, result["count"],
                result.get("source") or "?", ", ".join(os.path.basename(f) for f in files))
    return ok({"count": result["count"], "files": files,
               "source": result.get("source") or ""})


@api.route("/danmaku/service/test", methods=["POST"])
def danmaku_service_test():
    """测试外部弹幕服务地址能不能用（设置页的「测试」按钮）。

    「连不上」是正常结果，不是服务端错误 —— 统一 200 返回，前端看 data.ok。
    """
    data = body()
    url = data.get("url")
    keyword = (data.get("keyword") or "测试").strip()
    result = danmaku.service_test(url=url, keyword=keyword)
    if result.get("ok"):
        logger.info("外部弹幕服务可用：%s（%d 个候选）", result.get("base"), result.get("animes") or 0)
    else:
        logger.warning("外部弹幕服务不可用：%s", result.get("error"))
    return ok(result)


@api.route("/danmaku/download", methods=["POST"])
def danmaku_download():
    """给这部番已下载的每一集抓弹幕，存到视频旁边。"""
    data = body()
    anime_name = (data.get("anime_name") or "").strip()
    if not anime_name:
        return fail("缺少 anime_name")
    local = _local_episode_paths(anime_name)
    if not local:
        return fail("这部番还没有下载好的剧集")

    only = data.get("episodes")
    if isinstance(only, list) and only:
        wanted = set()
        for item in only:
            try:
                wanted.add(int(item))
            except (TypeError, ValueError):
                continue
        local = {k: v for k, v in local.items() if k in wanted} or local

    season_id = data.get("season_id")
    fmt = (data.get("format") or "").strip() or None
    try:
        result = danmaku.download_for_anime(
            anime_name, local,
            season_id=int(season_id) if season_id else None, fmt=fmt)
    except danmaku.DanmakuError as exc:
        return fail(str(exc))
    except Exception as exc:  # noqa: BLE001
        logger.error("弹幕下载失败：%s", exc, exc_info=True)
        return fail("弹幕下载失败：%s" % exc, 500)

    logger.info("弹幕下载完成：%s 季=%s 成功 %d 集 / %d 条（跳过 %d、失败 %d）",
                anime_name, result.get("season_id"), result["downloaded"],
                result["count"], len(result["skipped"]), len(result["failed"]))
    return ok(result)


@api.route("/subtitle/auto", methods=["GET", "POST"])
def subtitle_auto():
    """按番剧名搜索字幕并逐集匹配保存。

    episodes: [{name, number}]；不给则只按集号在字幕文件名里匹配。
    """
    data = body()
    keyword = (data.get("keyword") or data.get("anime_name") or "").strip()
    anime_name = (data.get("anime_name") or keyword).strip()
    episodes = data.get("episodes") or []
    limit = max(1, min(int(data.get("limit") or 40), 200))
    if not keyword:
        return fail("缺少字幕关键字")

    saved, failed, skipped = [], [], []
    source = (data.get("source") or "").strip()
    lang = (data.get("lang") or "").strip()
    # 默认先试中文动漫字幕最全的 assrt，没有结果再退到 opensubtitles
    sources_to_try = [source] if source and source != "all" else [subtitle.ASSRT, subtitle.OPENSUB]
    entries = []
    for key in sources_to_try:
        try:
            found = subtitle.search(keyword, limit=limit, source=key, lang=lang)
        except SubtitleError as exc:
            logger.warning("字幕源 %s 搜索失败：%s", key, exc)
            continue
        if found:
            entries.extend(found)
            logger.info("字幕源 %s 找到 %d 个条目", key, len(found))
    if not entries:
        return fail("没有搜到「%s」的字幕" % keyword)

    targets = []
    for index, episode in enumerate(episodes[:limit]):
        name = (episode.get("name") if isinstance(episode, dict) else str(episode)) or ""
        number = episode.get("number") if isinstance(episode, dict) else None
        if number is None:
            number = subtitle.episode_number_of(name)
        targets.append({"name": name, "number": number, "index": index})
    if not targets:
        return fail("没有指定要匹配的剧集")

    want = {t["number"] for t in targets if t["number"] is not None}
    known = {t["name"] for t in targets}
    done_eps = set()

    def relevant(title: str) -> bool:
        """排除明显不是正片字幕的合集（OPED、字幕组工具包、K值合集等）。"""
        bad = ("OPED", "NCOP", "NCED", "K值", "AEGISUB", "字体", "工具", "模板", "合集",
               "OP&ED", "OP/ED", "OP.ED")
        upper = (title or "").upper()
        if any(word in upper for word in bad):
            return False
        # 标题里只提 OP/ED 的一般是片头片尾字幕合集
        if re.search(r"(?:^|[^A-Z])(?:OP|ED)(?:\d*)(?:[^A-Z]|$)", upper) and "第" not in title:
            return False
        return True

    # 先收集候选（含覆盖率），再按匹配度从高到低处理，避免被无关合集抢先
    candidates = []
    for entry in entries:
        if not relevant(entry.get("title")):
            logger.info("跳过关联合集：%s", entry.get("title")[:40])
            continue
        try:
            files = subtitle.list_files(entry)
        except Exception:  # noqa: BLE001
            continue
        for item in files:
            candidates.append({"entry": entry, "item": item, "cover": 0})

    # 预估覆盖率：压缩包看包内集号，单文件看文件名集号
    # 超大压缩包（整站合集，动辄几十 MB）直接跳过，避免白下载
    max_archive = 12 * 1024 * 1024
    for candidate in candidates:
        item = candidate["item"]
        number = subtitle.episode_number_of(subtitle._clean_release_name(item["name"]))
        if item["ext"] in _SUB_EXT:
            candidate["cover"] = 1 if number in want else 0
            continue
        size = subtitle.content_length(item["url"])
        if size and size > max_archive:
            logger.info("跳过 %s（单个压缩包 %.1f MB，可能是整站合集）",
                        item["name"][:40], size / 1048576.0)
            candidate["skip"] = True
            continue
        try:
            raw = subtitle.fetch(item["url"])
            members = subtitle.list_archive_members(raw)
        except Exception:  # noqa: BLE001
            continue
        numbers = {subtitle.episode_number_of(subtitle._clean_release_name(m)) for m in members}
        numbers = {n for n in numbers if n is not None}
        candidate["raw"] = raw
        candidate["numbers"] = numbers
        candidate["cover"] = len(numbers & want)
    candidates = [c for c in candidates if not c.get("skip")]
    candidates.sort(key=lambda c: c["cover"], reverse=True)

    for candidate in candidates:
        if len(done_eps) >= len(targets):
            break
        if not candidate["cover"]:
            continue
        entry, item = candidate["entry"], candidate["item"]

        if item["ext"] in _SUB_EXT:
            number = subtitle.episode_number_of(subtitle._clean_release_name(item["name"]))
            target = next((t for t in targets
                           if t["number"] == number and t["name"] not in done_eps), None)
            if not target:
                continue
            try:
                raw = candidate.get("raw") or subtitle.fetch(item["url"])
                base = subtitle.resolve_target_path(anime_name, target["name"])
                path = subtitle.save_as(raw, base, episode_name=target["name"])
                saved.append({"episode": target["name"], "path": path, "from": item["name"]})
                done_eps.add(target["name"])
            except Exception as exc:  # noqa: BLE001
                failed.append({"episode": target["name"], "error": str(exc)[:80]})
            continue

        # 压缩包
        raw = candidate.get("raw") or subtitle.fetch(item["url"])
        numbers = candidate.get("numbers")
        if numbers is None:
            try:
                numbers = {subtitle.episode_number_of(subtitle._clean_release_name(m))
                           for m in subtitle.list_archive_members(raw)}
            except Exception as exc:  # noqa: BLE001
                failed.append({"episode": item["name"], "error": str(exc)[:80]})
                continue
        numbers = {n for n in numbers if n is not None}

        if len(numbers & want) > 1:
            # 整季包：一次解出所有能对上的集
            try:
                packed = subtitle.extract_season(raw, anime_name)
            except Exception as exc:  # noqa: BLE001
                logger.warning("字幕包解压失败 %s: %s", item["name"][:40], exc)
                failed.append({"episode": item["name"], "error": str(exc)[:80]})
                continue
            logger.info("字幕包 %s 解出 %d 个字幕文件", item["name"][:40], len(packed))
            for row in packed:
                if row["episode"] in done_eps or row["episode"] not in known:
                    continue
                saved.append(row)
                done_eps.add(row["episode"])
            continue

        for target in targets:
            if target["name"] in done_eps or target["number"] is None:
                continue
            if target["number"] not in numbers:
                continue
            try:
                base = subtitle.resolve_target_path(anime_name, target["name"])
                path = subtitle.save_as(raw, base, episode_name=target["name"])
                saved.append({"episode": target["name"], "path": path, "from": item["name"]})
                done_eps.add(target["name"])
            except Exception as exc:  # noqa: BLE001
                failed.append({"episode": target["name"], "error": str(exc)[:80]})

    for target in targets:
        if target["name"] not in done_eps:
            skipped.append(target["name"])
    logger.info("字幕匹配：成功 %d，未匹配 %d", len(saved), len(skipped))
    return ok({"saved": saved, "failed": failed, "skipped": skipped,
               "entries": len(entries)})


@api.route("/video/stream", methods=["GET"])
def video_stream():
    """把远程 m3u8 / 分片代理给浏览器，用于**在线预览播放**。

    为什么需要代理：视频站的分片不允许跨域（CORS），浏览器里 hls.js 直接拉会被拦；
    而且播放列表里是相对地址。这里统一：拉取 → 重写播放列表里的 URL → 回传给前端。
    """
    import mimetypes
    import urllib.parse

    from core.utils import build_session

    target = (request.args.get("url") or "").strip()
    if not target or not target.lower().startswith(("http://", "https://")):
        return fail("缺少 url 参数")

    session = build_session()
    session.verify = False
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                      "(KHTML, like Gecko) Chrome/122.0 Safari/537.36",
        "Accept": "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9",
    }
    # 把浏览器带来的 Range 透传下去，分片拖动/续传才不会整段重下
    range_header = request.headers.get("Range")
    if range_header:
        headers["Range"] = range_header

    try:
        upstream = session.get(target, headers=headers, timeout=25, stream=True)
    except Exception as exc:  # noqa: BLE001
        return fail("拉取失败：%s" % str(exc)[:120], 502)

    content_type = (upstream.headers.get("Content-Type") or "").lower()
    is_playlist = (".m3u8" in target.lower() or "mpegurl" in content_type
                   or target.lower().endswith(".m3u"))

    def proxy_url(raw: str) -> str:
        absolute = urllib.parse.urljoin(target, raw.strip())
        return "/api/video/stream?url=" + urllib.parse.quote(absolute, safe="")

    # ---------------- 播放列表：重写里面的地址 ----------------
    if is_playlist:
        text = upstream.content.decode("utf-8", "ignore")
        out_lines = []
        for line in text.splitlines():
            stripped = line.strip()
            if not stripped:
                out_lines.append(line)
                continue
            if stripped.startswith("#"):
                # 关键帧/加密信息里也可能带 URI（例如 EXT-X-KEY 的密钥地址）
                if "URI=" in stripped:
                    def _swap(match):
                        return 'URI="%s"' % proxy_url(match.group(1))
                    stripped = re.sub(r'URI="([^"]+)"', _swap, stripped)
                out_lines.append(stripped)
                continue
            out_lines.append(proxy_url(stripped))
        body = "\n".join(out_lines).encode("utf-8")
        return Response(body, mimetype="application/vnd.apple.mpegurl",
                        headers={"Cache-Control": "no-store",
                                 "Access-Control-Allow-Origin": "*"})

    # ---------------- 普通分片：流式回传 ----------------
    def generate():
        try:
            for chunk in upstream.iter_content(chunk_size=64 * 1024):
                if chunk:
                    yield chunk
        finally:
            upstream.close()

    resp = Response(generate(), status=upstream.status_code,
                    mimetype=mimetypes.guess_type(target.split("?")[0])[0] or "video/mp2t")
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Accept-Ranges"] = "bytes"
    for name in ("Content-Length", "Content-Range"):
        if upstream.headers.get(name):
            resp.headers[name] = upstream.headers[name]
    return resp


@api.route("/video/thumbnail", methods=["GET", "POST"])
def video_thumbnail():
    """抽取某集的首帧作为预览图（秒级返回，不下载整集）。

    参数：source_id / episode_url（必填）；anime_url、time（默认 3 秒）、width。
    如果传了本地文件路径 path，则直接对该文件抽帧。
    """
    from core.download_engine import find_ffmpeg

    data = body()
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        return fail("没有 ffmpeg，无法生成预览图")

    # 缩略图统一放在数据目录，按 url 哈希缓存，避免重复抽帧
    import hashlib
    cache_dir = os.path.join(DATA_DIR, "thumbs")
    os.makedirs(cache_dir, exist_ok=True)

    local_path = (data.get("path") or "").strip()
    if local_path:
        if not os.path.exists(local_path):
            return fail("文件不存在：%s" % local_path, 404)
        source = local_path
        key = hashlib.md5(("file:" + local_path).encode()).hexdigest()[:16]
    else:
        source_id = data.get("source_id")
        episode_url = (data.get("episode_url") or "").strip()
        if not source_id or not episode_url:
            return fail("缺少 source_id 或 episode_url")
        try:
            video_url = source_manager.resolve_video_url(
                int(source_id), episode_url, data.get("anime_url") or "", "")
        except Exception as exc:  # noqa: BLE001
            return fail("解析视频地址失败：%s" % str(exc)[:120])
        source = video_url
        key = hashlib.md5(video_url.encode()).hexdigest()[:16]

    out = os.path.join(cache_dir, "%s.jpg" % key)
    if os.path.exists(out) and os.path.getsize(out) > 512:
        return ok({"file": out, "url": "/api/video/thumbnail/file/" + os.path.basename(out),
                   "cached": True})

    seconds = max(0, min(int(data.get("time") or 3), 600))
    width = max(120, min(int(data.get("width") or 480), 1280))
    cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error",
           "-ss", str(seconds), "-i", source, "-frames:v", "1",
           "-vf", "scale=%d:-2" % width, "-q:v", "4", out]
    try:
        proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90)
    except Exception as exc:  # noqa: BLE001
        return fail("抽帧失败：%s" % exc)
    if proc.returncode != 0 or not os.path.exists(out):
        # 首帧可能取不到（例如开头是空白），退回到第 1 秒再试一次
        cmd[cmd.index("-ss") + 1] = "1"
        try:
            subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90)
        except Exception:  # noqa: BLE001
            pass
    if not os.path.exists(out) or os.path.getsize(out) < 512:
        return fail("抽帧失败：%s" % proc.stderr.decode("utf-8", "ignore")[-160:])
    return ok({"file": out, "url": "/api/video/thumbnail/file/" + os.path.basename(out),
               "cached": False})


@api.get("/video/thumbnail/file/<name>")
def video_thumbnail_file(name: str):
    """读取已生成的预览图（限制在 thumbs 目录内）。"""
    safe = os.path.basename(name or "")
    path = os.path.join(DATA_DIR, "thumbs", safe)
    if not safe.lower().endswith(".jpg") or not os.path.isfile(path):
        return fail("预览图不存在", 404)
    return send_file(path, mimetype="image/jpeg", max_age=3600)


@api.post("/library/delete-anime")
def library_delete_anime():
    """删掉一整部番。

    两种模式：
        delete_file = false  只清记录（历史 + 任务），磁盘文件留着
        delete_file = true   连下载目录里这部番的文件夹一起删
    有正在下载/排队的任务时直接拒绝 —— 否则删到一半后台还在写，会留下残片。
    """
    data = body()
    anime_name = (data.get("anime_name") or "").strip()
    if not anime_name:
        return fail("缺少 anime_name")
    delete_file = bool(data.get("delete_file", False))

    # 正在跑的不让删
    busy = [t for t in db.tasks_of_anime(anime_name)
            if str(t.get("status") or "") in ("running", "queued", "paused")]
    if busy:
        return fail("这部番还有 %d 个任务在下载/排队/暂停，先停掉再删" % len(busy), 409)

    media_type = str(data.get("media_type") or "anime")
    roots = config.video_roots()
    base = os.path.abspath(roots.get(media_type) or roots["anime"])
    removed_files = 0
    removed_bytes = 0
    folder_deleted = ""

    if delete_file:
        folder = os.path.abspath(os.path.join(base, anime_name))
        # 只允许删媒体根目录下的一级子目录，防止 ../ 或空名字把整个目录带走
        if os.path.dirname(folder) != base or not os.path.isdir(folder):
            return fail("找不到这个剧集/电影的文件夹：%s" % folder, 404)
        if not _inside_media_dirs(folder) or folder == base:
            return fail("拒绝删除媒体目录本身", 403)
        if config.is_excluded(folder):
            return fail("该路径位于排除文件夹中，已拒绝删除。", 403)
        for walk_root, walk_dirs, walk_files in os.walk(folder):
            for entry_name in list(walk_dirs) + list(walk_files):
                if config.is_excluded(os.path.join(walk_root, entry_name)):
                    return fail("要删除的文件夹里包含排除文件夹，已拒绝：%s"
                                % os.path.join(walk_root, entry_name), 403)
        for root, _dirs, files in os.walk(folder):
            for name in files:
                try:
                    removed_bytes += os.path.getsize(os.path.join(root, name))
                    removed_files += 1
                except OSError:
                    continue
        try:
            shutil.rmtree(folder)
            folder_deleted = folder
        except OSError as exc:
            return fail("删除文件夹失败：%s" % exc, 500)

        # 去重回收站里同一部番的也一起清掉
        dup_folder = os.path.join(base, "_重复", anime_name)
        if os.path.isdir(dup_folder) and _inside_media_dirs(dup_folder) and not config.is_excluded(dup_folder):
            try:
                shutil.rmtree(dup_folder)
            except OSError as exc:
                logger.warning("清理 _重复 里的 %s 失败：%s", anime_name, exc)

    removed_history = db.delete_history_anime(anime_name)
    removed_tasks = db.delete_tasks_anime(anime_name)
    logger.info("删除番剧 %s：文件 %d 个（%.1f MB）、历史 %d 条、任务 %d 条%s",
                anime_name, removed_files, removed_bytes / 1024 / 1024,
                removed_history, removed_tasks,
                "，文件夹已删除" if folder_deleted else "，文件保留")
    return ok({
        "anime_name": anime_name,
        "deleted_folder": folder_deleted,
        "files": removed_files,
        "bytes": removed_bytes,
        "history": removed_history,
        "tasks": removed_tasks,
    })


@api.post("/library/delete")
def library_delete():
    data = body()
    paths = data.get("paths") or ([data["path"]] if data.get("path") else [])
    delete_file = bool(data.get("delete_file", False))
    removed = 0
    for path in paths:
        path = os.path.abspath(path)
        if config.is_excluded(path):
            return fail("该路径在排除文件夹内，已拒绝删除：%s" % path, 403)
        if not _inside_media_dirs(path):
            return fail("只能删除媒体目录内的文件：%s" % path, 403)
        if delete_file and os.path.isfile(path):
            try:
                os.remove(path)
                removed += 1
            except OSError as exc:
                logger.warning("删除文件失败 %s: %s", path, exc)
    db_paths = [os.path.abspath(p) for p in paths]
    if db_paths:
        db.execute("DELETE FROM history WHERE path IN (%s)" %
                   ", ".join("?" for _ in db_paths), tuple(db_paths))
    return ok({"removed": removed})


def _inside_media_dirs(path: str) -> bool:
    """path 是否在 番剧/电影/电视剧 三个媒体根目录之一内。"""
    return any(path_is_inside(path, root) for root in config.video_roots().values())


@api.get("/library/stream")
def library_stream():
    """在浏览器里预览已下载的视频（支持 Range）。"""
    path = request.args.get("path") or ""
    if not path or not os.path.isfile(path):
        return fail("文件不存在", 404)
    ext = os.path.splitext(path)[1].lower()
    mimetype = {".mp4": "video/mp4", ".mkv": "video/x-matroska", ".ts": "video/mp2t",
                ".webm": "video/webm", ".flv": "video/x-flv", ".avi": "video/x-msvideo",
                ".m4v": "video/mp4"}.get(ext, "application/octet-stream")
    return send_file(path, mimetype=mimetype, conditional=True)
