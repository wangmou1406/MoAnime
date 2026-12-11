# -*- coding: utf-8 -*-
"""封面代理：把第三方图床转成同源地址。

为什么要代理：
    浏览器上下文访问不到外网图床（实测 img 1ms 内 onerror、fetch 直接
    Failed to fetch），而服务端 requests 取同一 URL 是 200 image/jpeg。
    同源代理一次性解决跨站不可达、防盗链 Referer、http/https 混合内容三件事。

缓存：磁盘 source/data/cover-cache/<sha1>.<ext> + 内存 LRU（最多 240 条）。
上游失败返回 1x1 透明 PNG，img 的 onerror 兜底不会把布局撑开。
"""

import hashlib
import io
import ipaddress
import os
import socket
import threading
from urllib.parse import urlsplit, unquote

import requests
from flask import Response, request

from ._base import api, logger

_CACHE_DIR = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "data", "cover-cache")

_MEM = {}
_MEM_LOCK = threading.Lock()
_MEM_LIMIT = 240

_HEADERS = {
    "User-Agent": ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                   "(KHTML, like Gecko) Chrome/126.0 Safari/537.36"),
    "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
}

# 站点对 Referer 敏感，按域名补上
_REFERERS = (
    ("agedm", "https://www.agedm.io/"),
    ("baidu.com", "https://www.agedm.io/"),
    ("aqdstatic", "https://www.agedm.io/"),
    ("hanime", "https://hanime.tv/"),
)

_EMPTY = bytes.fromhex(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4"
    "890000000a49444154789c6300010000050001"

    "0d0a2db40000000049454e44ae426082")


def _blocked(host: str) -> bool:
    """挡掉内网地址，避免这个开放代理被当成内网扫描跳板。"""
    try:
        infos = socket.getaddrinfo(host, None)
    except Exception:  # noqa: BLE001
        return False
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            continue
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            return True
    return False


def _ext_for(content_type: str, url: str) -> str:
    ctype = (content_type or "").lower()
    if "png" in ctype:
        return ".png"
    if "webp" in ctype:
        return ".webp"
    if "gif" in ctype:
        return ".gif"
    if "svg" in ctype:
        return ".svg"
    if url.lower().split("?")[0].endswith((".png", ".jpg", ".jpeg", ".webp", ".gif")):
        return os.path.splitext(url.lower().split("?")[0])[1]
    return ".jpg"


def _inner_src(url: str):
    """百度图床把真图地址塞在 ?src= 里；外层挂掉时直接取内层。"""
    query = urlsplit(url).query or ""
    for pair in query.split("&"):
        if pair.startswith("src="):
            inner = unquote(pair[4:])
            if inner.lower().startswith(("http://", "https://")):
                return inner
    return ""


@api.route("/cover", methods=["GET"])
def cover_proxy():
    """GET /api/cover?u=<urlencoded 图片地址> → 图片字节。"""
    raw = (request.args.get("u") or request.args.get("url") or "").strip()
    if not raw:
        return Response(_EMPTY, mimetype="image/png")
    # Flask 已经解过一次码：只有明显还是编码态时才再解，
    # 二次解码会把图床 URL 内层的 src=https%3A%2F%2F… 拆成裸 //，上游直接 400。
    url = raw if raw.lower().startswith(("http://", "https://")) else unquote(raw)
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return Response(_EMPTY, mimetype="image/png")
    if _blocked(parts.hostname):
        logger.warning("封面代理拒绝了内网地址：%s", parts.hostname)
        return Response(_EMPTY, mimetype="image/png")

    key = hashlib.sha1(url.encode("utf-8")).hexdigest()
    with _MEM_LOCK:
        hit = _MEM.get(key)
    if hit:
        return Response(hit[0], mimetype=hit[1],
                        headers={"Cache-Control": "public, max-age=604800"})

    headers = dict(_HEADERS)
    low = url.lower()
    for token, referer in _REFERERS:
        if token in low:
            headers["Referer"] = referer
            break

    try:
        os.makedirs(_CACHE_DIR, exist_ok=True)
    except Exception:  # noqa: BLE001
        pass

    data, ctype = None, "image/jpeg"
    for name in os.listdir(_CACHE_DIR) if os.path.isdir(_CACHE_DIR) else []:
        if name.startswith(key + "."):
            try:
                with open(os.path.join(_CACHE_DIR, name), "rb") as fh:
                    data = fh.read()
                ctype = "image/" + (name.rsplit(".", 1)[-1] or "jpeg").replace("jpg", "jpeg")
                break
            except OSError:
                data = None

    if data is None:
        try:
            resp = requests.get(url, headers=headers, timeout=15, stream=False)
            if resp.status_code >= 400:
                inner = _inner_src(url)
                if inner:
                    resp = requests.get(inner, headers=headers, timeout=15, stream=False)
            if resp.status_code >= 400:
                logger.debug("封面代理上游 %s 返回 %s", parts.hostname, resp.status_code)
                return Response(_EMPTY, mimetype="image/png")
            ctype = (resp.headers.get("Content-Type") or "image/jpeg").split(";")[0]
            if not ctype.startswith("image/"):
                return Response(_EMPTY, mimetype="image/png")
            data = resp.content
        except Exception as exc:  # noqa: BLE001
            logger.debug("封面代理取图失败 %s：%s", parts.hostname, exc)
            return Response(_EMPTY, mimetype="image/png")
        try:
            with open(os.path.join(_CACHE_DIR, key + _ext_for(ctype, url)), "wb") as fh:
                fh.write(data)
        except OSError:
            pass

    with _MEM_LOCK:
        if len(_MEM) >= _MEM_LIMIT:
            _MEM.clear()
        _MEM[key] = (data, ctype)
    return Response(data, mimetype=ctype,
                    headers={"Cache-Control": "public, max-age=604800"})
