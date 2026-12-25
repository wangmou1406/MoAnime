# -*- coding: utf-8 -*-
"""服务端客户端状态：主题/个性化、播放器偏好与续播、音乐队列、搜索待处理等。

所有浏览器/设备共用同一份服务端状态（SQLite client_state 表），写入后通过
socket.io 广播 client_state 事件，让其它打开的页面实时跟随。
"""
import json
import time

from core.database import db

from ._base import api, body, fail, ok

# 允许的命名空间白名单：避免任意 key 把数据库撑大
ALLOWED_KEYS = {
    "ui.theme", "ui.mode", "ui.density", "ui.personalization", "ui.tabs",
    "audio.prefs", "audio.state",
    "video.prefs", "video.resume",
    "search.pending",
}
MAX_VALUE_BYTES = 1024 * 1024  # 单个值序列化后不超过 1MB


def _clean(values):
    if not isinstance(values, dict):
        return None, "state 必须是对象"
    cleaned = {}
    for key, value in values.items():
        if key not in ALLOWED_KEYS:
            return None, "不支持的客户端状态项：%s" % key
        try:
            raw = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
        except (TypeError, ValueError):
            return None, "状态值无法序列化：%s" % key
        if len(raw.encode("utf-8")) > MAX_VALUE_BYTES:
            return None, "状态值过大：%s" % key
        cleaned[key] = value
    return cleaned, ""


@api.get("/client-state")
def client_state_get():
    return ok({"state": db.client_state_all(), "revision": time.time()})


@api.post("/client-state")
def client_state_post():
    data = body()
    values = data.get("state") if isinstance(data, dict) else None
    cleaned, error = _clean(values)
    if error:
        return fail(error)
    only_missing = bool(data.get("only_missing"))
    applied = db.client_state_set(cleaned, only_missing=only_missing)
    if applied:
        try:
            from web.app import socketio
            socketio.emit("client_state", {"state": applied, "revision": time.time()})
        except Exception:  # noqa: BLE001
            pass
    revision = time.time()
    if only_missing:
        # 迁移语义：返回全量状态，客户端据此以服务端已有值为准
        return ok({"state": db.client_state_all(), "applied": applied, "revision": revision})
    return ok({"state": applied, "applied": applied, "revision": revision})
