# -*- coding: utf-8 -*-
"""3.4.1 新功能单测：路径包含/前缀安全、版本比较、更新资源挑选、下载 SHA-256 校验。

不访问外网：下载校验用本机 127.0.0.1 的临时 HTTP 服务。
"""
import hashlib
import http.server
import os
import platform
import sys
import tempfile
import threading

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE)

from core import updater  # noqa: E402
from core.config import path_is_inside  # noqa: E402


class _Server:
    def __init__(self, payload: bytes):
        self.payload = payload

    def __enter__(self):
        payload = self.payload

        class Handler(http.server.BaseHTTPRequestHandler):
            def do_GET(self):  # noqa: N802
                self.send_response(200)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, *_args):
                pass

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        return self.httpd.server_address[1]

    def __exit__(self, *_exc):
        self.httpd.shutdown()
        self.httpd.server_close()


def main():
    checks = []
    tmp = tempfile.mkdtemp(prefix="mo-updater-test-")
    try:
        # ---------- 路径包含（前缀陷阱、相同路径、空值） ----------
        checks += [
            ("子路径在根内", path_is_inside(os.path.join(tmp, "a", "b.mp4"), os.path.join(tmp, "a")), True),
            ("同名前缀不算在内", path_is_inside(os.path.join(tmp, "ab"), os.path.join(tmp, "a")), False),
            ("路径自身算在内", path_is_inside(os.path.join(tmp, "a"), os.path.join(tmp, "a")), True),
            ("空根路径", path_is_inside(tmp, ""), False),
        ]

        # ---------- 版本比较 ----------
        checks += [
            ("v3.4.1 > 3.4.0", updater.is_newer("v3.4.1", "3.4.0"), True),
            ("3.4.0 不大于自身", updater.is_newer("3.4.0", "3.4.0"), False),
            ("3.4.10 > 3.4.9", updater.is_newer("3.4.10", "3.4.9"), True),
            ("_ver_tuple 去 v", updater._ver_tuple("v3.4.1"), (3, 4, 1)),
        ]

        # ---------- Release 响应整理 ----------
        data = {
            "tag_name": "v3.4.1", "name": "MoAnime 3.4.1", "body": "notes here",
            "html_url": "https://github.com/wangmou1406/MoAnime/releases/tag/v3.4.1",
            "published_at": "2026-12-25T00:00:00Z",
            "assets": [
                {"name": "MoAnime-3.4.1-Setup.exe", "size": 123, "digest": "sha256:abc",
                 "browser_download_url": "https://example.invalid/setup.exe"},
                {"name": "MoAnime-3.4.1-Python.zip", "size": 45,
                 "browser_download_url": "https://example.invalid/portable.zip"},
            ],
        }
        info = updater._release_info(data, "3.4.0")
        checks += [
            ("最新版本解析", info["latest"], "3.4.1"),
            ("has_update", info["has_update"], True),
            ("安装包被挑中", (info.get("installer") or {}).get("name"), "MoAnime-3.4.1-Setup.exe"),
            ("资产数", len(info["assets"]), 2),
            ("can_auto_install 与平台一致", info["can_auto_install"], platform.system() == "Windows"),
            ("更新日志带入", "notes here" in info["notes"], True),
            ("无更新时 has_update=False", updater._release_info(data, "3.4.1")["has_update"], False),
        ]

        # ---------- 下载 + SHA-256 校验（本地 HTTP，不走外网） ----------
        payload = b"MZ" + b"0" * 4095
        digest = hashlib.sha256(payload).hexdigest()
        old_data = updater.DATA_DIR
        updater.DATA_DIR = tmp
        try:
            with _Server(payload) as port:
                url = "http://127.0.0.1:%d/Moanime-Test-Setup.exe" % port
                asset = {"name": "Moanime-Test-Setup.exe", "size": len(payload),
                         "digest": "sha256:" + digest, "url": url}
                updater._download.update({"status": "idle", "done": 0, "percent": 0,
                                           "error": "", "message": "", "file": ""})
                updater._download_worker(asset)
                st = updater.download_state()
                path = st.get("file") or ""
                checks += [
                    ("下载完成状态", st.get("status"), "completed"),
                    ("下载完成百分比", st.get("percent"), 100),
                    ("下载文件存在", os.path.isfile(path), True),
                    ("下载内容一致", open(path, "rb").read() == payload, True),
                    ("sha256 记录", st.get("sha256"), "sha256:" + digest),
                ]
                # 篡改期望摘要 -> 必须失败
                bad = dict(asset, digest="sha256:" + "0" * 64)
                updater._download.update({"status": "idle", "done": 0, "percent": 0,
                                           "error": "", "message": "", "file": ""})
                updater._download_worker(bad)
                bad_state = updater.download_state()
                checks += [
                    ("sha256 不符判失败", bad_state.get("status"), "failed"),
                    ("失败原因含校验", "校验失败" in str(bad_state.get("error")), True),
                ]
        finally:
            updater.DATA_DIR = old_data
    finally:
        import shutil
        shutil.rmtree(tmp, ignore_errors=True)

    all_ok = True
    for label, got, want in checks:
        ok = got == want
        all_ok = all_ok and ok
        print("  [%s] %-24s %r" % ("PASS" if ok else "FAIL", label, got))
    print("\n总结论: %s（%d 项）" % ("全部通过" if all_ok else "有失败项", len(checks)))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
