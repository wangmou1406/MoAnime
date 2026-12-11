# -*- coding: utf-8 -*-
"""anime-downloader 站点源（anime_downloader.sites 连接器）。

一条源记录 = anime-downloader 里的一个站点。检索、剧集目录、取流全部交给
上游库的站点类，本项目不再重复实现一套爬虫：

* 检索    SiteClass.search(keyword) —— 库内维护的站点搜索
* 剧集    Anime(url) 抓一次目录页 → [(集号, 集页 url)]
* 取流    AnimeEpisode(集页, parent=anime) → 库内 extractor 解出 mp4/m3u8

站点连接器的选择器由上游库维护（最后一次发布是 2023 年），站点改版或下线
都会直接报错——在「源列表 → 测试」里能看到原因，取消勾选即可，不影响别的源。
"""
import importlib
import inspect
import threading
import time
from typing import List, Optional

from core.logging_setup import get_logger
from core.utils import clean_text
from .base import (NoResultError, SourceError, SourcePlugin, UnresolvableError,
                   register)

logger = get_logger("moanime.sources.animedl")

#: 目录页缓存：站点改版频繁、一次下载要连取多次，缓存 15 分钟够用
_CACHE = {}
_CACHE_LOCK = threading.Lock()
_CACHE_TTL = 900

#: 磁力链（BT）—— 本项目的下载引擎走 HTTP/HLS，接不了
_TORRENT_PREFIX = ("magnet:", "magnet?xt=")


def _site_table() -> List[tuple]:
    """上游注册表：(模块名, 站点名, 类名)。"""
    try:
        from anime_downloader.sites import ALL_ANIME_SITES
    except Exception as exc:  # pragma: no cover - 依赖缺失时给出人话
        raise SourceError("没有安装 anime-downloader：%s" % exc)
    return list(ALL_ANIME_SITES)


def site_catalog() -> List[dict]:
    """给前端/种子用的站点清单。"""
    return [{"site": site, "module": module, "cls": cls}
            for module, site, cls in _site_table()]


def _find_anime_class(module: str, cls_name: str = ""):
    mod = importlib.import_module("anime_downloader.sites.%s" % module)
    if cls_name and hasattr(mod, cls_name):
        return getattr(mod, cls_name)
    from anime_downloader.sites.anime import Anime
    for _, obj in vars(mod).items():
        if (inspect.isclass(obj) and issubclass(obj, Anime) and obj is not Anime
                and getattr(obj, "sitename", "")):
            return obj
    raise SourceError("模块 %s 里没有站点类" % module)


def _resolve_site(name: str):
    """站点名（sitename）→ 站点类。也接受模块名。"""
    name = (name or "").strip()
    if not name:
        raise SourceError("没有配置站点")
    for module, site, cls_name in _site_table():
        if name in (site, module):
            return _find_anime_class(module, cls_name), site
    # 不在注册表里但模块存在的（上游注释掉的站点），按模块名再试一次
    try:
        return _find_anime_class(name), name
    except Exception:
        raise SourceError("anime-downloader 里没有这个站点：%s" % name)


def _pick_quality(cls, wanted: str) -> str:
    qualities = list(getattr(cls, "QUALITIES", []) or ["720p"])
    if wanted in qualities:
        return wanted
    for candidate in ("720p", "1080p", "480p", "360p"):
        if candidate in qualities:
            return candidate
    return qualities[0]


def _ep_label(no) -> str:
    text = str(no or "").strip()
    if not text:
        return "剧集"
    if text.isdigit():
        return "第%s集" % text.zfill(2)
    return text


@register("animedl", display_name="anime-downloader 站点（上游连接器）",
          description="直接调用 anime-downloader 库的站点连接器：检索、剧集、"
                      "取流全交给上游库维护，本项目只做包装与下载。",
          config_schema=[
              {"key": "site", "label": "站点（sitename 或模块名）", "type": "text",
               "placeholder": "animekisa / animesuge / gogoanime …"},
              {"key": "quality", "label": "清晰度", "type": "text", "default": "720p",
               "placeholder": "1080p / 720p / 480p"},
              {"key": "audio", "label": "音轨", "type": "text", "default": "sub",
               "placeholder": "sub / dub / any"},
          ])
class AnimeDlSite(SourcePlugin):
    type_name = "animedl"
    display_name = "anime-downloader 站点"

    # ------------------------------------------------------------ 内部
    @property
    def site(self) -> str:
        return (self.cfg("site") or self.record.get("name") or "").strip()

    def _cls(self):
        cls, sitename = _resolve_site(self.site)
        self._sitename = sitename
        return cls

    def _subbed(self):
        audio = (self.cfg("audio") or "sub").lower()
        if audio.startswith("sub"):
            return True
        if audio.startswith("dub"):
            return False
        return None

    def _anime_for(self, anime_url: str, quality: str):
        """按指定清晰度构造 Anime（抓目录页），带 15 分钟缓存。

        「自动选快的」要按档位各取一条流，所以档位必须能显式指定。
        """
        cls = self._cls()
        quality = _pick_quality(cls, (quality or "720p").lower())
        key = (self._sitename, anime_url, quality, self._subbed())
        now = time.time()
        with _CACHE_LOCK:
            hit = _CACHE.get(key)
            if hit and now - hit[0] < _CACHE_TTL:
                return hit[1]
        try:
            anime = cls(anime_url, quality=quality, subbed=self._subbed())
        except TypeError:
            anime = cls(anime_url, quality=quality)
        except Exception as exc:
            raise SourceError("%s 打不开番剧页：%s" % (self._sitename, exc))
        with _CACHE_LOCK:
            if len(_CACHE) > 64:
                _CACHE.clear()
            _CACHE[key] = (now, anime)
        return anime

    def _load_anime(self, anime_url: str):
        """按配置的清晰度构造 Anime（抓目录页）。"""
        return self._anime_for(anime_url, self.cfg("quality") or "720p")

    # ------------------------------------------------------------ 接口
    def search(self, keyword: str, page: int = 1) -> List[dict]:
        keyword = (keyword or "").strip()
        if not keyword:
            raise NoResultError("关键字为空")
        cls = self._cls()
        try:
            raw = cls.search(keyword) or []
        except Exception as exc:
            raise SourceError("%s 检索失败：%s" % (self._sitename, exc))

        items, seen = [], set()
        for row in raw:
            if isinstance(row, dict):
                title, url = row.get("title") or "", row.get("url") or ""
                cover = row.get("poster") or row.get("image") or ""
                meta = row.get("meta") or ""
            else:
                title = getattr(row, "title", "") or ""
                url = getattr(row, "url", "") or ""
                cover = getattr(row, "poster", "") or ""
                meta = getattr(row, "meta", "") or ""
            url = (url or "").strip()
            if not url or url in seen:
                continue
            seen.add(url)
            items.append(self.normalize_search_item({
                "name": clean_text(title) or url.rstrip("/").split("/")[-1],
                "url": url,
                "cover": cover,
                "update_info": clean_text(str(meta)) if meta else "",
            }))

        if not items:
            raise NoResultError("%s 没有匹配「%s」的结果" % (self._sitename, keyword))
        return items

    def episodes(self, anime_url: str, anime_name: str = "") -> List[dict]:
        if not anime_url:
            raise SourceError("缺少番剧页地址")
        anime = self._load_anime(anime_url)
        rows = getattr(anime, "_episode_urls", None) or []
        out, seen = [], set()
        for row in rows:
            try:
                no, url = row[0], row[1]
            except Exception:
                continue
            url = (url or "").strip()
            if not url or url in seen:
                continue
            seen.add(url)
            out.append(self.normalize_episode({
                "name": _ep_label(no),
                "url": url,
                "episode": no,
            }))
        if not out:
            raise NoResultError("%s 没有解析出剧集" % self._sitename)
        return out

    def resolve_video_url(self, episode_url: str, anime_url: str = "",
                          episode_name: str = "") -> Optional[str]:
        if not episode_url:
            raise SourceError("缺少剧集地址")
        anime = self._load_anime(anime_url) if anime_url else None
        if anime is None:
            raise UnresolvableError(
                "%s 需要番剧页地址才能解析该集（缺少 anime_url）" % self.site)

        ep_no = None
        for row in getattr(anime, "_episode_urls", []) or []:
            try:
                if row[1] == episode_url:
                    ep_no = row[0]
                    break
            except Exception:
                continue

        from anime_downloader.sites.anime import AnimeEpisode
        ep_cls = AnimeEpisode.subclasses.get(self._sitename)
        if ep_cls is None:
            raise UnresolvableError("%s 没有剧集解析器" % self._sitename)

        try:
            episode = ep_cls(episode_url, parent=anime, ep_no=ep_no)
        except Exception as exc:
            raise UnresolvableError("%s 解析视频地址失败：%s" % (self._sitename, exc))

        # 上游把真实地址放在 _sources 里，也放在 extractor 对象上；AnimeEpisode.stream_url
        # 只是个空的类属性（site 给的 "no_extractor" 取不到提取器），所以直接读原始源。
        stream = ""
        try:
            episode.get_data()
            first = (episode._sources or [None])[0]  # noqa: SLF001
            if isinstance(first, (tuple, list)) and len(first) >= 2:
                stream = str(first[1] or "").strip()
        except Exception as exc:  # noqa: BLE001
            raise UnresolvableError("%s 解析视频地址失败：%s" % (self._sitename, exc))
        if not stream:
            try:
                stream = str(episode.source(0).stream_url or "").strip()
            except Exception:  # noqa: BLE001
                stream = (getattr(episode, "stream_url", "") or "").strip()

        if not stream:
            raise UnresolvableError("%s 没给出可播放地址" % self._sitename)

        # subsplease 这类站点只有磁力链：交给下载内核的 BT 分支，不再当错误
        if stream.lower().startswith(_TORRENT_PREFIX):
            self.last_resolve_meta = {
                "referer": "",
                "headers": {},
                "quality": getattr(episode, "quality", ""),
                "site": self._sitename,
                "kind": "torrent",
            }
            return stream

        headers = dict(getattr(episode, "headers", {}) or {})
        self.last_resolve_meta = {
            "referer": headers.get("Referer") or episode_url,
            "headers": headers,
            "quality": getattr(episode, "quality", ""),
            "site": self._sitename,
        }
        return stream

    def candidates(self, episode_url: str, anime_url: str = "",
                   episode_name: str = "") -> List[dict]:
        """同一集在各清晰度档位上的候选流，给下载器测速择优。

        上游一个 episode 只按构造时给的 quality 出一条流，所以要逐档重建；
        目录页有 15 分钟缓存，多次重建不会重复打站点。
        """
        if not episode_url or not anime_url:
            return []
        from anime_downloader.sites.anime import AnimeEpisode

        cls = self._cls()
        ep_cls = AnimeEpisode.subclasses.get(self._sitename)
        if ep_cls is None:
            return []

        qualities = [str(q).lower() for q in (getattr(cls, "QUALITIES", []) or [])]
        wanted = (self.cfg("quality") or "").lower()
        ordered = ([wanted] if wanted in qualities else []) + \
                  [q for q in qualities if q != wanted]

        out, seen = [], set()
        for quality in ordered[:4]:
            try:
                anime = self._anime_for(anime_url, quality)
            except Exception as exc:  # noqa: BLE001
                logger.debug("档位 %s 构造失败：%s", quality, exc)
                continue

            ep_no = None
            for row in getattr(anime, "_episode_urls", []) or []:
                try:
                    if row[1] == episode_url:
                        ep_no = row[0]
                        break
                except Exception:  # noqa: BLE001
                    continue

            try:
                episode = ep_cls(episode_url, parent=anime, ep_no=ep_no)
                episode.get_data()
                first = (episode._sources or [None])[0]  # noqa: SLF001
                stream = (str(first[1] or "").strip()
                          if isinstance(first, (tuple, list)) and len(first) >= 2 else "")
            except Exception as exc:  # noqa: BLE001
                logger.debug("档位 %s 取流失败：%s", quality, exc)
                continue

            if not stream or stream in seen:
                continue
            seen.add(stream)
            out.append({
                "label": quality or (getattr(episode, "quality", "") or "候选"),
                "quality": quality,
                "url": stream,
                "kind": ("torrent" if stream.lower().startswith(_TORRENT_PREFIX)
                         else "http"),
            })
        if len(out) > 1:
            logger.info("%s %s 候选 %d 条：%s", self._sitename, episode_name or episode_url,
                        len(out), "、".join(c["label"] for c in out))
        return out
