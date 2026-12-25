# -*- coding: utf-8 -*-
"""应用内更新：检查 GitHub Releases、下载 Windows 安装包、校验 SHA-256 并启动安装。

只在 Windows 上能自动安装（运行 Setup.exe）。Docker / Linux 下检查更新仍可用，
但安装步骤由调用方提示用户用 docker compose pull 或从 Release 下载。
"""
import hashlib
import json
import os
import platform
import subprocess
import threading
import time
import urllib.request

from core.config import DATA_DIR, VERSION

RELEASES_LATEST = os.environ.get(
    "MOANIME_UPDATE_URL",
    "https://api.github.com/repos/wangmou1406/MoAnime/releases/latest",
)
USER_AGENT = "MoAnime-Updater"
CHECK_TTL = 600.0

_check_lock = threading.Lock()
_check_cache = {"at": 0.0, "data": None}
_download_lock = threading.Lock()
_download = {
    "status": "idle", "version": "", "name": "", "file": "", "total": 0,
    "done": 0, "percent": 0, "error": "", "message": "", "started_at": 0,
    "sha256": "",
}
_install = {"started": False, "message": "", "at": 0.0}


class UpdateError(Exception):
    """更新过程中的可展示错误。"""


def _ver_tuple(value) -> tuple:
    """'v3.4.1' -> (3, 4, 1)。只取数字段，忽略后缀（rc/beta 不影响比较）。"""
    parts = []
    for chunk in str(value or "").strip().lstrip("vV").split("."):
        digits = ""
        for ch in chunk:
            if ch.isdigit():
                digits += ch
            else:
                break
        if digits:
            parts.append(int(digits))
    return tuple(parts) or (0,)


def is_newer(latest: str, current: str = None) -> bool:
    return _ver_tuple(latest) > _ver_tuple(current or VERSION)


def _pick_windows_asset(assets):
    for item in assets or []:
        name = str((item or {}).get("name") or "")
        if name.lower().endswith("setup.exe"):
            return item
    return None


def _release_info(data: dict, current: str = None) -> dict:
    """把 GitHub Releases API 的响应整理成前端用的形状（纯函数，便于测试）。"""
    current = current or VERSION
    assets = data.get("assets") or []
    installer = _pick_windows_asset(assets)
    latest = str(data.get("tag_name") or "").strip().lstrip("vV")
    simplified = [{
        "name": a.get("name") or "",
        "size": a.get("size") or 0,
        "digest": a.get("digest") or "",
        "url": a.get("browser_download_url") or "",
    } for a in assets]
    return {
        "current": current,
        "latest": latest,
        "has_update": is_newer(latest, current),
        "name": data.get("name") or data.get("tag_name") or "",
        "notes": data.get("body") or "",
        "url": data.get("html_url") or "",
        "published_at": data.get("published_at") or "",
        "assets": simplified,
        "installer": ({
            "name": installer.get("name") or "",
            "size": installer.get("size") or 0,
            "digest": installer.get("digest") or "",
            "url": installer.get("browser_download_url") or "",
        } if installer else None),
        "platform": platform.system().lower(),
        "can_auto_install": platform.system() == "Windows" and installer is not None,
    }


def _fetch_latest(timeout: float = 15.0) -> dict:
    req = urllib.request.Request(RELEASES_LATEST, headers={
        "User-Agent": USER_AGENT, "Accept": "application/vnd.github+json",
    })
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.load(resp)
    except Exception as exc:  # noqa: BLE001
        raise UpdateError("检查更新失败：%s" % str(exc)[:200]) from exc


def check_update(force: bool = False, current: str = None) -> dict:
    now = time.time()
    with _check_lock:
        if not force and _check_cache["data"] and now - _check_cache["at"] < CHECK_TTL:
            cached = dict(_check_cache["data"])
            cached["current"] = current or VERSION
            cached["has_update"] = is_newer(cached["latest"], cached["current"])
            return cached
    data = _fetch_latest()
    info = _release_info(data, current=current)
    with _check_lock:
        _check_cache.update(at=time.time(), data=dict(info))
    return info


def download_state() -> dict:
    with _download_lock:
        return dict(_download)


def _patch_download(**fields) -> dict:
    with _download_lock:
        _download.update(fields)
        snapshot = dict(_download)
    return snapshot


def start_download() -> dict:
    """开始下载当前最新版本的 Windows 安装包（后台线程）。"""
    with _download_lock:
        if _download["status"] in ("downloading", "verifying"):
            return dict(_download)
    info = check_update(force=False)
    if not info.get("has_update"):
        raise UpdateError("当前已是最新版本，无需更新。")
    installer = info.get("installer")
    if not installer or not installer.get("url"):
        raise UpdateError("最新版本没有找到可用的 Windows 安装包（Setup.exe）。")
    with _download_lock:
        _download.update({
            "status": "downloading", "version": info.get("latest") or "",
            "name": installer.get("name") or "", "file": "", "total": installer.get("size") or 0,
            "done": 0, "percent": 0, "error": "", "message": "正在连接 GitHub 下载…",
            "started_at": time.time(), "sha256": "",
        })
    thread = threading.Thread(target=_download_worker, args=(installer,), daemon=True)
    thread.start()
    return download_state()


def _download_worker(asset: dict) -> None:
    target_dir = os.path.join(DATA_DIR, "updates")
    try:
        os.makedirs(target_dir, exist_ok=True)
        name = os.path.basename(str(asset.get("name") or "MoAnime-Updater-Setup.exe"))
        target = os.path.join(target_dir, name)
        part = target + ".part"
        digest = hashlib.sha256()
        done = 0
        total = int(asset.get("size") or 0)
        last = 0.0
        req = urllib.request.Request(asset["url"], headers={"User-Agent": USER_AGENT})
        with urllib.request.urlopen(req, timeout=60) as resp, open(part, "wb") as fh:
            while True:
                chunk = resp.read(256 * 1024)
                if not chunk:
                    break
                fh.write(chunk)
                digest.update(chunk)
                done += len(chunk)
                now = time.time()
                if now - last >= 0.3:
                    last = now
                    _patch_download(done=done, percent=round(done * 100.0 / total, 1) if total else 0,
                                    message="正在下载安装包…")
        if total and done != total:
            raise UpdateError("下载不完整：%d / %d 字节" % (done, total))
        sha = "sha256:" + digest.hexdigest()
        expected = str(asset.get("digest") or "").strip().lower()
        if expected and sha.lower() != expected:
            raise UpdateError("安装包校验失败（SHA-256 不匹配）。")
        os.replace(part, target)
        _patch_download(status="completed", file=target, sha256=sha, done=done,
                        percent=100, message="安装包已下载并校验完成。")
    except Exception as exc:  # noqa: BLE001
        try:
            if os.path.exists(part):
                os.remove(part)
        except OSError:
            pass
        _patch_download(status="failed", error=str(exc)[:300], message="下载失败：" + str(exc)[:200])


def install_update() -> dict:
    """启动已下载的安装程序（仅 Windows）。"""
    with _download_lock:
        state = dict(_download)
    if platform.system() != "Windows":
        return {"started": False, "manual": True,
                "message": "Docker / Linux 请在宿主机更新：docker compose pull && docker compose up -d；"
                           "或从 GitHub Release 下载最新版本。"}
    if state.get("status") != "completed" or not state.get("file"):
        raise UpdateError("还没有下载好安装包。")
    path = state.get("file") or ""
    if not os.path.isfile(path):
        raise UpdateError("安装包文件不存在，请重新下载。")
    try:
        subprocess.Popen([path, "/S"], close_fds=True)
    except Exception as exc:  # noqa: BLE001
        raise UpdateError("启动安装程序失败：%s" % exc) from exc
    result = {"started": True, "manual": False, "file": path,
              "message": "安装程序已启动，请按安装向导完成更新；完成后重新打开应用。"}
    with _download_lock:
        _install.update(started=True, message=result["message"], at=time.time())
    return result


def install_state() -> dict:
    with _download_lock:
        return dict(_install)
