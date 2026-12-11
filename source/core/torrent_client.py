# -*- coding: utf-8 -*-
"""磁力链下载：用 libtorrent 把一个 magnet 落成一个本地文件。

anime-downloader 的站点大多只能给出 magnet（subsplease 就是这样：API 里只有
res/torrent/magnet，没有直链），HTTP/HLS 后端接不了，这里补一条 BT 后端：
一个任务一个会话、只挂一个种子、下完挑最大的那个视频文件。

「自动选快的」的做法：同一集往往有好几个档位（480p/720p/1080p）各一条磁力，
先把它们同时挂进一个会话跑几秒，看谁真的在动（download_rate 与 peer 数），
留下最快的那个继续下，其余移除。公开种的做种者数量差异很大，这一步常常
就是几十 KB/s 与几百 KB/s 的差别。

暂停/取消沿用 TaskControl 的语义：暂停时把 handle 暂停（进度冻结在磁盘上），
取消时移除种子并把半成品逻辑交给调用方清理。
"""
import os
import time

from .logging_setup import get_logger
from .utils import human_size

logger = get_logger("moanime.download.torrent")

_VIDEO_EXT = {".mkv", ".mp4", ".m4v", ".avi", ".ts", ".webm", ".mov", ".flv"}

#: 会话级参数。默认值太保守（连接少、无内网穿透），公开种上会被 peer 数拖死。
_SESSION_SETTINGS = {
    "listen_interfaces": "0.0.0.0:6881",
    "enable_dht": True,
    "enable_lsd": True,
    "enable_upnp": True,
    "enable_natpmp": True,
    "announce_to_all_trackers": True,
    "announce_to_all_tiers": True,
    "connections_limit": 320,      # 默认 200，热门种靠连接数吃饭
    "connection_speed": 60,        # 每秒发起连接数（默认 10 太少）
    "active_downloads": 4,
    "alert_mask": 0,               # 不需要 alert 队列，省内存与唤醒
}


def libtorrent_available() -> bool:
    try:
        import libtorrent  # noqa: F401
    except Exception:  # noqa: BLE001
        return False
    return True


def _import_lt():
    try:
        import libtorrent as lt
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError("未安装 libtorrent（python -m pip install libtorrent）") from exc
    return lt


def _new_session(lt):
    session = lt.session()
    try:
        session.apply_settings(dict(_SESSION_SETTINGS))
    except Exception:  # noqa: BLE001
        pass
    return session


def _pick_file(ti):
    """挑种子里的主视频文件：优先视频扩展名，其次最大文件。"""
    files = ti.files()
    best, best_size = -1, 0
    fallback, fallback_size = -1, 0
    for index in range(files.num_files()):
        size = files.file_size(index)
        if size <= 0:
            continue
        path = files.file_path(index)
        ext = os.path.splitext(path)[1].lower()
        if ext in _VIDEO_EXT and size > best_size:
            best, best_size = index, size
        if size > fallback_size:
            fallback, fallback_size = index, size
    index = best if best >= 0 else fallback
    if index < 0:
        raise RuntimeError("种子内没有可下载的文件")
    return files.file_path(index), index


def _race(session, lt, items, seconds, control, parse=None):
    """把多条磁力同时挂上去跑 seconds 秒，返回 (最快的那条, 每条的成绩)。

    items: [(label, magnet)]；返回 (label, magnet, 成绩列表)。
    成绩里 rate 取这段时间的峰值下载速率（刚连上时抖动大，峰值比均值更能
    反映这条种子的真实上限定），peers 取最后采样值。
    """
    parse = parse or (lambda m: lt.parse_magnet_uri(m))
    handles = []
    for label, magnet in items:
        try:
            params = parse(magnet)
            params.save_path = os.path.join(_race_tmp_root(), "probe")
            handle = session.add_torrent(params)
        except Exception as exc:  # noqa: BLE001
            logger.warning("测速挂载失败 %s：%s", label, exc)
            continue
        handles.append({"label": label, "magnet": magnet, "handle": handle,
                        "rate": 0.0, "peers": 0, "total": 0})

    if not handles:
        return None, []

    deadline = time.time() + max(1.0, float(seconds))
    race_started = time.time()
    # 刚挂上的种子 peer 还在握手，前几秒的速率几乎全 0；那段不参与峰值统计，
    # 否则谁先连上谁就赢，测速等于抽签。
    warmup = min(3.0, max(0.0, float(seconds) * 0.35))
    while time.time() < deadline:
        if control is not None:
            try:
                control.check()
            except Exception:  # noqa: BLE001
                break
        paused = bool(control is not None and control.is_paused())
        for row in handles:
            try:
                st = row["handle"].status()
            except Exception:  # noqa: BLE001
                continue
            rate = float(getattr(st, "download_rate", 0) or 0)
            if rate > row["rate"] and time.time() - race_started >= warmup:
                row["rate"] = rate
            row["peers"] = int(getattr(st, "num_peers", 0) or 0)
            row["seeds"] = int(getattr(st, "num_seeds", 0) or 0)
            row["total"] = int(getattr(st, "total_wanted", 0) or 0)
            row["done"] = int(getattr(st, "total_done", 0) or 0)
            if paused:
                try:
                    row["handle"].pause()
                except Exception:  # noqa: BLE001
                    pass
        time.sleep(0.4)

    # 选「预计最早下完」而不是「速率最高」：1080p 往往比 720p 快一倍但文件大
    # 一倍有余，只看速率会挑中一条更晚收工的。拿不到总大小时退回按速率排。
    def eta(row):
        value = _eta_seconds(row)
        return value if value is not None else float("inf")

    ranked = sorted(handles, key=lambda r: (eta(r), -r["rate"], -r.get("peers", 0)))
    return ranked[0], ranked


def _eta_seconds(row) -> float:
    """按已测速率估算还要多久下完；没有总大小时返回 None。"""
    rate = float(row.get("rate") or 0)
    total = int(row.get("total") or 0)
    done = int(row.get("done") or 0)
    if rate <= 0 or total <= 0 or total <= done:
        return None
    return (total - done) / rate


def _eta_text(row) -> str:
    sec = _eta_seconds(row)
    if sec is None:
        return ""
    if sec < 90:
        return "（约 %d 秒）" % sec
    if sec < 5400:
        return "（约 %d 分钟）" % round(sec / 60.0)
    return "（约 %.1f 小时）" % (sec / 3600.0)


def _race_tmp_root() -> str:
    root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                        "downloads", ".tmp", "bt-race")
    try:
        os.makedirs(root, exist_ok=True)
    except OSError:
        return os.getcwd()
    return root


def download_magnet(control, magnet: str, work_dir: str,
                    meta_timeout: float = 150.0, idle_timeout: float = 300.0,
                    total_timeout: float = 6 * 3600.0,
                    candidates=None, probe_seconds: float = 8.0) -> str:
    """下载 magnet 到 work_dir，返回落地文件路径（原文件名）。

    candidates 若给出（同一集的多个档位/多个源），先各跑 probe_seconds 秒测速，
    挑最快的那个下；磁力链相同时自动忽略重复项。
    """
    lt = _import_lt()
    os.makedirs(work_dir, exist_ok=True)

    # 候选整理：优先用传入的清单，磁力相同只留第一条（保持原顺序）
    pool = []
    seen = set()
    for item in ([("当前源", magnet)] + list(candidates or [])):
        if isinstance(item, dict):
            label, uri = (item.get("label") or item.get("quality") or "候选",
                          item.get("url") or "")
        else:
            label, uri = item
        uri = (uri or "").strip()
        key = uri.split("&dn=")[0].lower()
        if not uri.lower().startswith("magnet:") or key in seen:
            continue
        seen.add(key)
        pool.append((str(label), uri))

    session = _new_session(lt)
    picked_label = ""
    try:
        if len(pool) > 1 and float(probe_seconds) > 0:
            if control is not None:
                control.set(phase="torrent", speed=0, done_bytes=0, total_bytes=0,
                            message="测速中：%d 个候选各跑 %.0f 秒，挑最快的"
                                    % (len(pool), float(probe_seconds)))
            winner, ranked = _race(session, lt, pool, probe_seconds, control)
            # 竞速用的临时目录与正式目录不同，胜出的那条要重新挂到 work_dir
            for row in ranked:
                try:
                    session.remove_torrent(row["handle"])
                except Exception:  # noqa: BLE001
                    pass
            if winner is None:
                raise RuntimeError("候选磁力全部挂载失败")
            picked_label = winner["label"]
            magnet = winner["magnet"]
            score = " · ".join(
                "%s %s/s%s" % (r["label"], human_size(r["rate"]), _eta_text(r))
                for r in ranked[:4])
            logger.info("测速结果 %s；选 %s", score, picked_label)

        params = lt.parse_magnet_uri(magnet)
        params.save_path = work_dir
        handle = session.add_torrent(params)

        started = time.time()
        last_done_at = time.time()
        last_done = 0
        last_log_at = time.time()
        last_log_pct = -10.0
        paused = False
        # 「当前源」是原磁力的占位标签，写进消息里会变成「已选 当前源，当前源」
        shown_label = picked_label if picked_label and picked_label != "当前源" else ""
        prefix = "已选 %s，" % shown_label if shown_label else ""

        while True:
            if control is not None:
                control.check()
            status = handle.status()

            # 暂停/继续：直接作用在种子上，避免暂停后仍在抢带宽
            want_pause = bool(control is not None and control.is_paused())
            if want_pause != paused:
                if want_pause:
                    handle.pause()
                else:
                    handle.resume()
                paused = want_pause
            if paused and control is not None:
                time.sleep(0.3)
                continue

            now = time.time()
            if not status.has_metadata:
                if now - started > meta_timeout:
                    raise RuntimeError("%.0f 秒内没拿到种子元数据，磁力链可能失效或长时间没有做种者"
                                       % meta_timeout)
                if control is not None:
                    control.set(phase="torrent", message=prefix + "连接种子，等待元数据…",
                                speed=0, done_bytes=0, total_bytes=0)
                time.sleep(0.5)
                continue

            total = int(status.total_wanted or 0)
            done = int(status.total_done or 0)
            speed = float(status.download_rate or 0)
            pct = (done * 100.0 / total) if total else 0.0
            if control is not None:
                control.set(phase="torrent", done_bytes=done, total_bytes=total,
                            progress=min(99.5, pct), speed=speed,
                            connections=int(status.num_peers or 0),
                            message="%sBT 下载 %s / %s（%d 个连接）"
                                    % (prefix, human_size(done),
                                       human_size(total) if total else "?",
                                       int(status.num_peers or 0)))

            # 进度日志：每 10% 或每 20 秒一条，日志页才看得出任务在动
            if total and (pct - last_log_pct >= 10 or now - last_log_at >= 20):
                last_log_pct, last_log_at = pct, now
                logger.info("BT 进度 %.1f%%（%s / %s，%s/s，%d 个连接%s） · %s",
                            pct, human_size(done), human_size(total),
                            human_size(speed), int(status.num_peers or 0),
                            _eta_text({"rate": speed, "total": total, "done": done}),
                            ("已选 %s" % shown_label) if shown_label else "当前源")

            if done > last_done:
                last_done = done
                last_done_at = now
            if status.is_seeding or (total and done >= total):
                break
            if now - last_done_at > idle_timeout:
                raise RuntimeError("%.0f 秒没有进展，种子可能没有做种者" % idle_timeout)
            if now - started > total_timeout:
                raise RuntimeError("超过 %.0f 小时仍未下完" % (total_timeout / 3600))
            time.sleep(0.5)

        ti = handle.torrent_file()
        if ti is None:
            raise RuntimeError("种子没有元数据")
        logger.info("BT 下载完成：%s / %s，用时 %.1f 分钟",
                    human_size(done), human_size(total or done),
                    (time.time() - started) / 60.0)
        rel_path, _index = _pick_file(ti)
        local = os.path.join(work_dir, rel_path)
        if not os.path.exists(local):
            raise RuntimeError("下载完成但文件不存在：%s" % rel_path)
        return local
    finally:
        try:
            session.remove_torrent(handle)
        except Exception:  # noqa: BLE001
            pass
        time.sleep(0.2)
        try:
            del session
        except Exception:  # noqa: BLE001
            pass
