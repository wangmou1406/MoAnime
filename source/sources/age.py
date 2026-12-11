# -*- coding: utf-8 -*-
"""AGE 动漫（agedm.io）源插件。

来源与做法
----------
移植 theamusing/AnimeDownloader 的 AGE 连接器（原仓库 api/AGE.js）：

* **检索** ``GET {api}/v2/search?query=&page=``，带 ``Referer: https://m.agedm.io/``；
* **详情** ``GET {api}/v2/detail/{id}``，返回 ``video.playlists``（每条线路一组
  ``[集名, age_link]``）与 ``player_jx``（``vip`` / ``zj`` 两条播放器前缀）；
* **取流** 播放页 ``player_jx.vip + age_link`` 只是一层「云播放器」壳，真实
  m3u8/mp4 地址由页面 JS 现场请求，纯 HTTP 拿不到 —— 所以这里复用
  :mod:`core.browser_resolver`（无头浏览器 + 网络监听），和原仓库用 puppeteer
  ``page.waitForResponse`` 是同一思路，但不需要为站点写 mock 脚本。

站点更名说明：原仓库写死的 ``api.agedm.org`` / ``m.agedm.org`` 已失效
（DNS 解析不到、主域 443 拒连），现役入口是 ``api.agedm.io`` 与
``www.agedm.io``，所以默认值改到 .io，并留成可配置项。

证书说明：``api.agedm.io`` 的证书链缺中间证书，``requests`` 默认校验会抛
``CERTIFICATE_VERIFY_FAILED``（curl 与浏览器能过）。因此默认 ``verify_ssl``
为关；打开后仍失败会自动退回不校验并记一条日志。
"""
import re
from typing import List, Optional

from .base import NoResultError, SourceError, SourcePlugin, register

DEFAULT_API = "https://api.agedm.io"
DEFAULT_SITE = "https://www.agedm.io"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/126.0 Safari/537.36")


def _ep_num(title: str) -> float:
    m = re.search(r"(\d+(?:\.\d+)?)", title or "")
    return float(m.group(1)) if m else 0.0


@register("age", display_name="AGE动漫（agedm.io）",
          description="AGE 动漫网：一个接口聚合检索与剧集，播放页用无头浏览器嗅探取流"
                      "（需 Node + Edge/Chrome + playwright-core）。")
class AgeSource(SourcePlugin):
    type_name = "age"
    display_name = "AGE动漫"
    description = "AGE 动漫网，接口检索 + 浏览器嗅探取流"
    config_schema = [
        {"key": "api_base", "label": "接口地址", "type": "text",
         "default": DEFAULT_API, "placeholder": DEFAULT_API,
         "hint": "站点接口根地址；站点搬家时改这里，不用改代码"},
        {"key": "site_base", "label": "站点地址", "type": "text",
         "default": DEFAULT_SITE, "placeholder": DEFAULT_SITE},
        {"key": "prefer_line", "label": "首选线路（可空）", "type": "text",
         "default": "", "placeholder": "如 ffm3u8 / vip",
         "hint": "留空则用集数最多的那条线路；失败会自动换下一条"},
        {"key": "sniff_wait", "label": "嗅探等待（毫秒）", "type": "number",
         "default": 12000,
         "hint": "打开播放页后等多久收网络请求；站点慢可调大（8000~20000）"},
        {"key": "verify_ssl", "label": "校验 HTTPS 证书", "type": "switch",
         "default": False,
         "hint": "接口证书链不完整，默认关闭；关不掉时保持关闭即可"},
    ]

    # ------------------------------------------------------------ 内部
    def __init__(self, record: dict, manager=None):
        super().__init__(record, manager)
        self._anime_cache = {}

    @property
    def api_base(self) -> str:
        return (self.cfg("api_base") or DEFAULT_API).rstrip("/")

    @property
    def site_base(self) -> str:
        return (self.cfg("site_base") or DEFAULT_SITE).rstrip("/")

    def _headers(self) -> dict:
        return {
            "Referer": self.site_base.replace("www.", "m.") + "/",
            "Origin": self.site_base,
            "User-Agent": UA,
            "Accept": "application/json, text/plain, */*",
        }

    def _api(self, path: str, params: dict = None) -> dict:
        import requests

        url = self.api_base + path
        want_verify = bool(self.cfg("verify_ssl"))
        last = None
        for verify in ((True, False) if want_verify else (False,)):
            try:
                resp = self.session.get(url, params=params, headers=self._headers(),
                                        timeout=25, verify=verify)
                resp.raise_for_status()
                return resp.json()
            except requests.exceptions.SSLError as exc:
                last = exc
                if verify:
                    self.log("证书校验失败，改用不校验重试（可到源设置里关掉校验）",
                             "warning")
                continue
            except Exception as exc:  # noqa: BLE001
                raise SourceError("接口请求失败：%s" % exc) from exc
        raise SourceError("接口 TLS 握手失败：%s" % last)

    # ------------------------------------------------------------ 检索
    def search(self, keyword: str, page: int = 1) -> List[dict]:
        keyword = (keyword or "").strip()
        if not keyword:
            return []
        try:
            pages = max(1, int(self.cfg("search_pages") or 1))
        except (TypeError, ValueError):
            pages = 1

        videos, total_page = [], 1
        for num in range(page, page + pages):
            data = self._api("/v2/search", {"query": keyword, "page": num})
            payload = data.get("data") or {}
            if num == page:
                total_page = int(payload.get("totalPage") or 1)
            batch = payload.get("videos") or []
            videos.extend(batch)
            if num >= total_page or not batch:
                break

        if not videos:
            raise NoResultError("AGE 没有匹配「%s」的内容" % keyword)

        results = []
        for v in videos:
            vid = v.get("id")
            if not vid:
                continue
            results.append(self.normalize_search_item({
                "name": v.get("name") or "",
                "url": "age://%s" % vid,
                "cover": v.get("cover") or "",
                "update_info": v.get("uptodate") or v.get("status") or "",
                "anime_id": vid,
                "year": (v.get("premiere") or "")[:4],
                "playable": True,
            }))
        self.log("「%s」命中 %d 部（共 %d 页）" % (keyword, len(results), total_page))
        return results

    # ------------------------------------------------------------ 详情
    def _anime(self, anime_url: str) -> dict:
        m = re.match(r"^age://(\d+)", anime_url or "")
        if not m:
            raise SourceError("剧集地址格式不对（应为 age://<ID>）")
        vid = m.group(1)
        cached = self._anime_cache.get(vid)
        if cached:
            return cached
        data = self._api("/v2/detail/%s" % vid)
        video = data.get("video") or {}
        if not video:
            raise SourceError("详情接口没返回内容（ID %s）" % vid)
        info = {
            "id": vid,
            "name": video.get("name") or "",
            "playlists": video.get("playlists") or {},
            "player_jx": data.get("player_jx") or {},
        }
        if not info["playlists"]:
            raise SourceError("详情里没有剧集线路（站点结构可能改了）")
        self._anime_cache[vid] = info
        return info

    def _line_keys(self, info: dict) -> List[str]:
        """按集数从多到少排线路；首选线路排最前。"""
        playlists = info["playlists"]
        keys = sorted(playlists, key=lambda k: len(playlists[k] or []), reverse=True)
        prefer = (self.cfg("prefer_line") or "").strip()
        if prefer and prefer in playlists:
            keys = [prefer] + [k for k in keys if k != prefer]
        return keys

    # ------------------------------------------------------------ 剧集
    def episodes(self, anime_url: str, anime_name: str = "") -> List[dict]:
        info = self._anime(anime_url)
        keys = self._line_keys(info)
        if not keys:
            raise SourceError("没有可用线路")
        key = keys[0]
        items = info["playlists"][key] or []
        if not items:
            raise SourceError("线路 %s 下没有剧集" % key)

        out = []
        for idx, pair in enumerate(items):
            title = (pair[0] if len(pair) > 0 else "") or ("第%02d集" % (idx + 1))
            out.append(self.normalize_episode({
                "name": title,
                "url": "age://%s/%s/%d" % (info["id"], key, idx),
                "title": title,
            }))
        out.sort(key=lambda e: _ep_num(e.get("name") or ""))
        self.log("%s 取得 %d 集（线路 %s，共 %d 条线路）"
                 % (info["name"] or info["id"], len(out), key, len(keys)))
        return out

    # ------------------------------------------------------------ 取流
    def _page_urls(self, info: dict, idx: int) -> List[dict]:
        """同一集在各线路上的播放页地址（首选线路排前，去重）。"""
        playlists = info["playlists"]
        jx = info["player_jx"] or {}
        prefixes = [p for p in (jx.get("vip"), jx.get("zj")) if p]

        urls, seen = [], set()
        for k in self._line_keys(info):
            items = playlists.get(k) or []
            if idx >= len(items):
                continue
            link = items[idx][1] if len(items[idx]) > 1 else ""
            if not link:
                continue
            for prefix in prefixes:
                url = prefix + link
                if url in seen:
                    continue
                seen.add(url)
                urls.append({"line": k, "url": url})
        return urls

    #: 播放页把真实地址写在 var Vurl = ... 里（m3u8 直链或站点内 ID）
    VURL_RX = re.compile(r"var\s+Vurl\s*=\s*'([^']*)'")

    def _page_vurl(self, page_url: str) -> str:
        """取播放页 HTML 里的 var Vurl。"""
        resp = self.session.get(page_url, timeout=25, verify=False,
                                headers={"User-Agent": UA,
                                         "Referer": self.site_base + "/"})
        resp.raise_for_status()
        found = self.VURL_RX.search(resp.text or "")
        return (found.group(1) if found else "").strip()

    @staticmethod
    def _is_direct(url: str) -> bool:
        u = (url or "").lower()
        return u.startswith("http") and (".m3u8" in u or ".mp4" in u)

    def _direct_lines(self, info: dict, idx: int) -> List[dict]:
        """逐线路取直链。zj 前缀的页面里直接写着地址，vip 前缀多是一层壳。"""
        jx = info["player_jx"] or {}
        prefixes = [p for p in (jx.get("zj"), jx.get("vip")) if p]
        out = []
        for k in self._line_keys(info):
            items = info["playlists"].get(k) or []
            if idx >= len(items):
                continue
            link = items[idx][1] if len(items[idx]) > 1 else ""
            if not link:
                continue
            for prefix in prefixes:
                page = prefix + link
                try:
                    vurl = self._page_vurl(page)
                except Exception as exc:  # noqa: BLE001
                    self.log("线路 %s 播放页打不开：%s" % (k, exc), "warning")
                    continue
                if self._is_direct(vurl):
                    out.append({"line": k, "url": vurl, "page": page})
                    break
        if len(out) > 1 and str(self.cfg("pick_fastest", True)).lower() not in ("0", "false", "off"):
            out = self._rank_lines(out)
        return out
    def _first_segment(self, playlist_url: str, referer: str) -> str:
        """把播放列表（可能是 master）解到第一个切片地址。"""
        from urllib.parse import urljoin

        cur = playlist_url
        for _ in range(2):
            resp = self.session.get(cur, timeout=(4, 8), verify=False,
                                    headers={"User-Agent": UA, "Referer": referer})
            resp.raise_for_status()
            text = resp.text or ""
            nxt = ""
            want_variant = "#EXT-X-STREAM-INF" in text
            for raw in text.splitlines():
                line = raw.strip()
                if not line or line.startswith("#"):
                    continue
                if want_variant and ".m3u8" not in line:
                    # 变体播放列表里紧跟 STREAM-INF 的那条才是子列表
                    nxt = urljoin(cur, line)
                    break
                nxt = urljoin(cur, line)
                break
            if not nxt:
                return ""
            if ".m3u8" in nxt:
                cur = nxt
                continue
            return nxt
        return ""

    def _measure(self, url: str, referer: str, budget: float = 3.0, cap: int = 1024 * 1024) -> float:
        """从收到第一个字节开始计时，在 budget 秒内尽量多拉，返回字节/秒。握手与 TLS 不计入。"""
        import time as _time

        began = 0.0
        got = 0
        try:
            resp = self.session.get(url, timeout=(4, budget + 4), verify=False, stream=True,
                                    headers={"User-Agent": UA, "Referer": referer,
                                             "Accept": "*/*"})
            if resp.status_code >= 400:
                resp.close()
                return 0.0
            for chunk in resp.iter_content(64 * 1024):
                if not chunk:
                    continue
                if not began:
                    began = _time.time()
                got += len(chunk)
                if got >= cap or _time.time() - began >= budget:
                    break
            resp.close()
        except Exception:  # noqa: BLE001
            return 0.0
        if not began:
            return 0.0
        spent = _time.time() - began
        return (got / spent) if spent > 0.15 and got else 0.0

    def _rank_lines(self, items: List[dict]) -> List[dict]:
        """按「真切片拉取速度」排序：延迟小不等于带宽够，只有实际下几秒才分得出快慢。"""
        from concurrent.futures import ThreadPoolExecutor

        def _score(item: dict):
            try:
                seg = self._first_segment(item["url"], item["page"])
            except Exception as exc:  # noqa: BLE001
                self.log("线路 %s 播放列表打不开：%s" % (item["line"], exc), "warning")
                return None
            if not seg:
                return None
            return (self._measure(seg, item["page"]), item)

        # 并行测，六条线路总耗时约等于最慢那条
        with ThreadPoolExecutor(max_workers=min(6, len(items))) as pool:
            scored = [r for r in pool.map(_score, items) if r]
        if not scored:
            return items
        scored.sort(key=lambda pair: pair[0], reverse=True)
        best = scored[0]
        if best[0] <= 0:
            self.log("线路测速：全部拉不动，按原顺序取 %s" % items[0]["line"], "warning")
            return items
        def _fmt(rate: float) -> str:
            if rate <= 0:
                return "拉不动"
            if rate >= 1024 * 1024:
                return "%.1f MB/s" % (rate / 1024 / 1024)
            return "%.0f KB/s" % (rate / 1024)

        self.log("线路测速：%s，选 %s"
                 % ("、".join("%s %s" % (it["line"], _fmt(rate)) for rate, it in scored[:4]),
                    best[1]["line"]))
        return [it for _, it in scored]


    def resolve_video_url(self, episode_url: str, anime_url: str = "",
                          episode_name: str = "") -> Optional[str]:
        found = re.match(r"^age://(\d+)/([^/]+)/(\d+)$", episode_url or "")
        if not found:
            raise SourceError("剧集地址格式不对（应为 age://<ID>/<线路>/<序号>）")
        vid, key, idx = found.group(1), found.group(2), int(found.group(3))

        info = self._anime("age://%s" % vid)

        # 快路径：播放页 HTML 里直接写着 m3u8/mp4，不用开浏览器
        direct = self._direct_lines(info, idx)
        if direct:
            hit = direct[0]
            kind = "m3u8" if ".m3u8" in hit["url"].lower() else "mp4"
            self.last_resolve_meta = {
                "referer": hit["page"],
                "kind": kind,
                "line": hit["line"],
                "headers": {"User-Agent": UA, "Referer": hit["page"]},
            }
            self.log("取流成功（线路 %s，%s 直链）" % (hit["line"], kind))
            return hit["url"]

        return self._resolve_with_browser(info, idx)

    def _resolve_with_browser(self, info: dict, idx: int) -> Optional[str]:
        """xigua 之类只给站点内 ID 的线路：让浏览器自己去请求。"""
        from core import browser_resolver

        pages = self._page_urls(info, idx)
        if not pages:
            raise SourceError("这一集没有可用的播放页地址")

        detail = browser_resolver.available()
        if not detail["usable"]:
            why = ("已在设置中关闭" if not detail["enabled"]
                   else (detail["reason"] or "环境不满足"))
            raise SourceError("AGE 取流需要浏览器嗅探，但当前不可用（%s）。"
                              "请在「设置 → 浏览器取流」查看依赖与开关。" % why)

        try:
            wait_ms = int(self.cfg("sniff_wait") or 12000)
        except (TypeError, ValueError):
            wait_ms = 12000

        errors = []
        for page in pages:
            result = browser_resolver.resolve_with_browser(page["url"], wait_ms=wait_ms)
            if result.get("ok") and result.get("video"):
                headers = {}
                if result.get("cookies"):
                    headers["Cookie"] = result["cookies"]
                if result.get("ua"):
                    headers["User-Agent"] = result["ua"]
                self.last_resolve_meta = {
                    "referer": result.get("referer") or page["url"],
                    "browser_resolved": True,
                    "kind": result.get("kind") or "",
                    "line": page["line"],
                }
                if headers:
                    self.last_resolve_meta["headers"] = headers
                self.log("取流成功（线路 %s，%s）"
                         % (page["line"], result.get("kind") or "未知类型"))
                return result["video"]
            errors.append("%s：%s" % (page["line"], result.get("error") or "没截获"))
            self.log("线路 %s 没取到地址，换下一条" % page["line"], "warning")

        raise SourceError("浏览器没截获到视频地址（%s）" % "；".join(errors[:3]))

    def playlist_options(self, episode_url: str, anime_url: str = "") -> List[dict]:
        m = re.match(r"^age://(\d+)/([^/]+)/(\d+)$", episode_url or "")
        if not m:
            return []
        info = self._anime("age://%s" % m.group(1))
        idx = int(m.group(3))
        return [{"name": k, "url": "age://%s/%s/%d" % (m.group(1), k, idx)}
                for k in self._line_keys(info)
                if len(info["playlists"].get(k) or []) > idx]

    def test(self) -> dict:
        keyword = self.cfg("test_keyword") or "芙莉莲"
        results = self.search(keyword, 1)
        note = ""
        try:
            eps = self.episodes(results[0]["url"], results[0]["name"])
            note = "首条 %d 集" % len(eps)
        except Exception as exc:  # noqa: BLE001
            note = "剧集读取失败：%s" % exc
        return {"ok": bool(results), "count": len(results), "keyword": keyword,
                "sample": results[:3], "note": note}

