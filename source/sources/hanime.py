# -*- coding: utf-8 -*-
"""Hanime1.me 源（成人向，hanime1.me）。

做法参考 mingjiezxc/hanime-dl 的抓取路径，但那边用 Chrome DevTools Protocol 驱动
无头浏览器只是为了过 Cloudflare；本站实测纯 HTTP 就能拿到：

* 搜索页 /search?query=<kw>&page=N，每张卡是 div.video-item-container，
  里面 a.video-link 指向 /watch?v=<id>，封面为 img.main-thumb，时长在 .duration；
* 播放页 /watch?v=<id> 的 <video> 下有若干条
  <source src="https://vdownload.hembed.com/...mp4?secure=...,<ts>" size="480|720|1080|2160">，
  secure 参数自带过期时间戳，拿到就是可直下的 mp4（没有 m3u8）。

一条视频 = 一个条目 + 一集，所以 episodes() 只回一条；取流时按 size 挑最高并回退。
"""
import html
import re
from typing import Dict, List, Optional
from urllib.parse import quote

from .base import SourcePlugin, UnresolvableError, register

DEFAULT_BASE = "https://hanime1.me"

_ITEM_SPLIT = re.compile(r'class="video-item-container"')
_HREF = re.compile(r'href="https://hanime1\.me/watch\?v=(\d+)"')
_IMG = re.compile(r'<img class="main-thumb" src="([^"]+)"')
_TITLE_DIV = re.compile(r'<div class="title">\s*([^<]+?)\s*</div>', re.S)
_DURATION = re.compile(r'<div class="duration">\s*([^<]+?)\s*</div>', re.S)
_SUBTITLE = re.compile(r'<div class="subtitle">\s*(?:<a[^>]*>\s*)?([^<]+?)\s*(?:</a>)?\s*</div>', re.S)
_PAGE_TITLE = re.compile(r"<title>(.*?)</title>", re.S)
_SOURCE = re.compile(r'<source[^>]+src="([^"]+)"[^>]*?(?:size="(\d+)")?[^>]*>', re.S)
_SIZE_ATTR = re.compile(r'size="(\d+)"')


@register(
    "hanime",
    display_name="Hanime1（成人）",
    description="hanime1.me：搜索页取条目，播放页 <source> 直接给签名 mp4，纯 HTTP 取流",
    config_schema=[
        {"key": "base_url", "label": "站点地址", "type": "text", "default": DEFAULT_BASE,
         "hint": "留空用官方域名 hanime1.me；镜像站同结构也能用"},
        {"key": "prefer_quality", "label": "优先清晰度", "type": "text", "default": "1080",
         "placeholder": "1080", "hint": "按 <source size> 挑；没有这一档就取最接近的更低一档"},
        {"key": "test_keyword", "label": "测试关键字", "type": "text", "default": "中字"},
    ],
)
class HanimeSource(SourcePlugin):
    display_name = "Hanime1（成人）"
    description = "hanime1.me 源：一条视频一集，播放页直出 mp4 签名直链"

    def __init__(self, record, manager=None):
        super().__init__(record, manager)
        self.base_url = (self.base_url or DEFAULT_BASE).rstrip("/")

    # ------------------------------------------------------------ 基础
    @property
    def _site(self) -> str:
        return (self.base_url or DEFAULT_BASE).rstrip("/")

    def _headers(self, referer: str = "") -> Dict[str, str]:
        return {
            "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                           "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"),
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-TW,zh;q=0.9,ja;q=0.8,en;q=0.7",
            "Referer": referer or (self._site + "/"),
        }

    def _get(self, url: str, referer: str = "") -> str:
        from .base import SourceError
        try:
            resp = self.session.get(url, headers=self._headers(referer), timeout=25)
        except Exception as exc:  # noqa: BLE001 - 网络异常统一转成源错误
            raise SourceError("%s 请求失败：%s" % (self.name, exc)) from exc
        if resp.status_code >= 400:
            raise SourceError("%s 返回 %s：%s" % (self.name, resp.status_code, url))
        resp.encoding = resp.encoding or "utf-8"
        return resp.text

    def _clean(self, text: str) -> str:
        text = html.unescape(re.sub(r"<[^>]+>", "", text or ""))
        return re.sub(r"\s+", " ", text).strip()

    # ------------------------------------------------------------ 检索
    def search(self, keyword: str, page: int = 1) -> List[dict]:
        url = "%s/search?query=%s&page=%d" % (self._site, quote(keyword), max(1, int(page or 1)))
        body = self._get(url)
        items: List[dict] = []
        seen = set()
        for chunk in _ITEM_SPLIT.split(body)[1:]:
            block = chunk[:4000]
            href = _HREF.search(block)
            if not href:
                continue  # 赞助商广告卡指向站点外
            vid = href.group(1)
            if vid in seen:
                continue
            seen.add(vid)
            img = _IMG.search(block)
            title = _TITLE_DIV.search(block)
            duration = _DURATION.search(block)
            sub = _SUBTITLE.search(block)
            name = self._clean(title.group(1)) if title else ""
            attr = re.search(r'title="([^"]*)"', block[:200])
            if not name and attr:
                name = self._clean(attr.group(1))
            if not name:
                continue
            items.append(self.normalize_search_item({
                "name": name,
                "url": "%s/watch?v=%s" % (self._site, vid),
                "cover": html.unescape(img.group(1)) if img else "",
                "update_info": self._clean(duration.group(1)) if duration else "",
                "remark": self._clean(sub.group(1))[:60] if sub else "",
                "vid": vid,
            }))
        self.log("检索「%s」命中 %d 条" % (keyword, len(items)))
        return items

    # ------------------------------------------------------------ 剧集
    def _page(self, watch_url: str) -> dict:
        body = self._get(watch_url, referer=self._site + "/")
        title_match = _PAGE_TITLE.search(body)
        title = ""
        if title_match:
            title = self._clean(re.sub(r"&nbsp;", " ", title_match.group(1)))
            title = re.split(r"\s+-\s+", title)[0].strip()
        sources = []
        for match in _SOURCE.finditer(body):
            src = html.unescape(match.group(1))
            if not src.startswith("http"):
                continue
            size_match = _SIZE_ATTR.search(match.group(0))
            try:
                size = int(size_match.group(1)) if size_match else 0
            except (TypeError, ValueError):
                size = 0
            sources.append({"url": src, "size": size})
        if not sources:
            # 有些页面用 <video src=...> 单条
            single = re.search(r'<video[^>]+src="([^"]+\.mp4[^"]*)"', body)
            if single:
                sources.append({"url": html.unescape(single.group(1)), "size": 0})
        return {"title": title, "sources": sources, "body_len": len(body)}

    def episodes(self, anime_url: str, anime_name: str = "") -> List[dict]:
        info = self._page(anime_url)
        name = info["title"] or anime_name or "单集"
        label = "全集" if info["sources"] else "全集（取流时解析）"
        self.log("取得《%s》%d 条播放地址" % (name, len(info["sources"])))
        return [self.normalize_episode({
            "name": label,
            "url": anime_url,
            "episode": 1,
            "title": name,
        })]

    # ------------------------------------------------------------ 取流
    def _pick(self, sources: List[dict]) -> Optional[dict]:
        if not sources:
            return None
        try:
            prefer = int(str(self.cfg("prefer_quality") or "1080").strip() or 1080)
        except (TypeError, ValueError):
            prefer = 1080
        ordered = sorted(sources, key=lambda s: s.get("size") or 0, reverse=True)
        exact = [s for s in ordered if (s.get("size") or 0) == prefer]
        if exact:
            return exact[0]
        lower = [s for s in ordered if 0 < (s.get("size") or 0) < prefer]
        return lower[0] if lower else ordered[0]

    def resolve_video_url(self, episode_url: str, anime_url: str = "",
                          episode_name: str = "") -> Optional[str]:
        info = self._page(episode_url or anime_url)
        picked = self._pick(info["sources"])
        if not picked:
            raise UnresolvableError("%s 播放页没有可用的 mp4 地址：%s" % (self.name, episode_url))
        self.last_resolve_meta = {
            "referer": episode_url or anime_url,
            "headers": {"Referer": episode_url or anime_url, "User-Agent": self._headers()["User-Agent"]},
            "quality": ("%sp" % picked["size"]) if picked.get("size") else "自动",
        }
        self.log("取流成功（%s，mp4 直链）" % self.last_resolve_meta["quality"])
        return picked["url"]

    def playlist_options(self, episode_url: str, anime_url: str = "") -> List[dict]:
        try:
            info = self._page(episode_url or anime_url)
        except Exception:  # noqa: BLE001 - 列线路失败不影响主流程
            return []
        options = []
        for src in sorted(info["sources"], key=lambda s: s.get("size") or 0, reverse=True):
            label = ("%sp" % src["size"]) if src.get("size") else "原始"
            options.append({"name": label, "url": src["url"]})
        return options
