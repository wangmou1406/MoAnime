# -*- coding: utf-8 -*-
"""内置动漫源：AGE 动漫（agedm.io）。

源实现见 sources/age.py，做法来自 theamusing/AnimeDownloader 的 AGE 连接器：
接口检索 + 详情给线路/剧集 + 播放页 HTML 里的 var Vurl 直接给出 m3u8。

为什么只剩一个源：
* 上一版把 anime-downloader 的 37 个站点全导了进来，2026-12 实测只有 subsplease
  能检索，而它给的是磁力链（BT），与「点一集就下成 mp4」的目标不符；
* 本站的 m3u8 线路（ffm3u8 / bfzym3u8 / hnm3u8 / lzm3u8 / wolong）能直连取流，
  由 ffmpeg 封成 mp4，链路短、可暂停可重试。
"""
import os
import threading

from core.database import DATABASE_FILE

#: 旧源一次性清理标记：只清一次，之后用户自己加的源不再动
PURGE_FLAG = os.path.join(os.path.dirname(DATABASE_FILE), ".sources-age")

#: 内置源的显示名
AGE_NAME = "AGE动漫"
HANIME_NAME = "Hanime1"

HANIME_CONFIG = {
    "base_url": "https://hanime1.me",
    "prefer_quality": "1080",
    "test_keyword": "中字",
    "note": "成人向站点（hanime1.me）：搜索页取条目，播放页 <source size> 直接给签名 mp4，纯 HTTP 取流；站点对部分网络会间歇超时",
}

AGE_CONFIG = {
    "api_base": "https://api.agedm.io",
    "site_base": "https://www.agedm.io",
    "prefer_line": "",
    "sniff_wait": 12000,
    "verify_ssl": False,
    "test_keyword": "芙莉莲",
    "note": "接口检索 + 播放页直链；zj 线路的页面里直接写着 m3u8，xigua 线路交给浏览器嗅探",
}

#: 补充的 MacCMS 动漫采集接口（2026-12 逐站实测可检索）
MACCMS_SOURCES = [
    ("无尽资源", "https://api.wujinapi.com"),
    ("虎牙资源", "https://www.huyaapi.com"),
    ("360资源", "https://360zy.com"),
    ("百度资源", "https://api.apibdzy.com"),
    ("红牛资源", "https://www.hongniuzy2.com"),
]

_LOCK = threading.Lock()


def seed_sources(force: bool = False) -> dict:
    """把源列表切换成 AGE（幂等）。

    * 第一次运行：删掉所有旧源，写入 AGE 并启用
    * 之后：AGE 已存在就什么都不做，用户改过的配置保留
    """
    from core.database import db
    from core.logging_setup import get_logger

    logger = get_logger("moanime.seed")
    result = {"added": [], "skipped": [], "purged": 0}

    with _LOCK:
        if not os.path.exists(PURGE_FLAG):
            for row in db.list_sources():
                db.delete_source(row["id"])
                result["purged"] += 1
            try:
                os.makedirs(os.path.dirname(PURGE_FLAG), exist_ok=True)
                with open(PURGE_FLAG, "w", encoding="utf-8") as fh:
                    fh.write("AGE source seeded\n")
            except OSError as exc:
                logger.warning("写迁移标记失败：%s", exc)

        if db.get_source(name=AGE_NAME):
            result["skipped"].append(AGE_NAME)
        else:
            db.add_source({
                "name": AGE_NAME,
                "type": "age",
                "base_url": AGE_CONFIG["site_base"],
                "config": dict(AGE_CONFIG),
                "enabled": True,
                "builtin": True,
                "note": AGE_CONFIG["note"],
            })
            result["added"].append(AGE_NAME)

        if db.get_source(name=HANIME_NAME):
            result["skipped"].append(HANIME_NAME)
        else:
            db.add_source({
                "name": HANIME_NAME,
                "type": "hanime",
                "base_url": HANIME_CONFIG["base_url"],
                "config": dict(HANIME_CONFIG),
                # 站点对多数网络不可达（ConnectTimeout），默认停用；本地能连时手动勾选即可
                "enabled": False,
                "builtin": True,
                "note": HANIME_CONFIG["note"],
            })
            result["added"].append(HANIME_NAME)

        for name, host in MACCMS_SOURCES:
            if db.get_source(name=name):
                result["skipped"].append(name)
                continue
            api = host.rstrip("/") + "/api.php/provide/vod/"
            db.add_source({
                "name": name,
                "type": "maccms",
                "base_url": host,
                "config": {"api": api},
                "enabled": True,
                "builtin": True,
                "note": "MacCMS 采集接口，2026-12 实测可检索",
            })
            result["added"].append(name)

        if result["added"]:
            rows = db.list_sources()
            preferred = [AGE_NAME, HANIME_NAME] + [n for n, _ in MACCMS_SOURCES]
            order = []
            for want in preferred:
                order += [r["id"] for r in rows if r.get("name") == want and r["id"] not in order]
            order += [r["id"] for r in rows if r["id"] not in order]
            db.reorder_sources(order)

    if result["purged"]:
        logger.info("已移除 %d 个旧源", result["purged"])
    if result["added"]:
        logger.info("已写入内置源：%s", "、".join(result["added"]))
    return result
