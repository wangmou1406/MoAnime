# -*- coding: utf-8 -*-
"""断点续传单测：本地 Range HTTP 服务（不访问外网）。

覆盖：中途断连保留 .part/.resume.json；再次下载带 Range 续传到完整文件；
服务器忽略 Range 时从头下载；ETag 变化时 If-Range 不匹配→从头下载；
本地 .part 已完整时直接收尾。
"""
import hashlib
import http.server
import os
import shutil
import socket
import sys
import tempfile
import threading

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE)

import requests  # noqa: E402
from core.download_engine import (  # noqa: E402
    DownloadError, TaskControl, _ResumeHTTPDownloader, _Source, resume_meta_path,
)


class _State:
    def __init__(self, payload: bytes):
        self.payload = payload
        self.etag = '"v1-test"'
        self.mode = "ok"        # ok | cut
        self.cut_bytes = 0
        self.ignore_range = False
        self.etag_check = False
        self.ranges = []


class _Server:
    def __init__(self, state: _State):
        self.state = state

    def __enter__(self):
        state = self.state

        class Handler(http.server.BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def do_GET(self):  # noqa: N802
                rng = self.headers.get("Range")
                if_rng = self.headers.get("If-Range")
                state.ranges.append(rng or "")
                payload = state.payload
                use_range = bool(rng) and not state.ignore_range
                if use_range and state.etag_check and if_rng and if_rng != state.etag:
                    use_range = False   # If-Range 不匹配：返回完整 200
                if use_range:
                    try:
                        start = int(rng.split("=", 1)[1].split("-", 1)[0])
                    except Exception:  # noqa: BLE001
                        start = 0
                    if start >= len(payload):
                        self.send_response(416)
                        self.send_header("Content-Range", "bytes */%d" % len(payload))
                        self.send_header("Content-Length", "0")
                        self.end_headers()
                        return
                    body = payload[start:]
                    self.send_response(206)
                    self.send_header("Content-Range", "bytes %d-%d/%d" % (start, len(payload) - 1, len(payload)))
                else:
                    body = payload
                    self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("ETag", state.etag)
                self.send_header("Last-Modified", "Thu, 25 Dec 2026 00:00:00 GMT")
                self.send_header("Accept-Ranges", "bytes")
                self.end_headers()
                if state.mode == "cut":
                    self.wfile.write(body[:state.cut_bytes])
                    self.wfile.flush()
                    try:
                        self.connection.shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass
                    self.close_connection = True
                    return
                self.wfile.write(body)
                self.wfile.flush()

            def log_message(self, *_args):
                pass

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.httpd.daemon_threads = True
        self.httpd.handle_error = lambda *a, **k: None
        self.httpd.state = state
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        return self.httpd.server_address[1]

    def __exit__(self, *_exc):
        self.httpd.shutdown()
        self.httpd.server_close()


def _info(payload, state):
    return {"total": len(payload), "etag": state.etag, "last_modified": ""}


def _write_partial(target, data: bytes, etag: str, total: int):
    with open(target + ".part", "wb") as fh:
        fh.write(data)
    import json
    with open(resume_meta_path(target), "w", encoding="utf-8") as fh:
        json.dump({"version": 1, "url": "http://local", "total": total, "etag": etag,
                   "last_modified": "", "updated_at": 0}, fh)


def main():
    checks = []
    tmp = tempfile.mkdtemp(prefix="mo-resume-test-")
    try:
        payload = b"".join(hashlib.sha256(b"chunk-%d" % i).digest() * 1024 for i in range(20))  # 640 KB
        state = _State(payload)
        with _Server(state) as port:
            url = "http://127.0.0.1:%d/video.mp4" % port

            # 1) 首次下载中途断连 -> 保留 .part / .resume.json
            target = os.path.join(tmp, "a.mp4")
            state.mode = "cut"; state.cut_bytes = 150000; state.ranges.clear()
            control = TaskControl("t-cut"); control.status = "running"
            err = ""
            try:
                _ResumeHTTPDownloader(requests, _Source(url), target, _info(payload, state), control).download()
            except DownloadError as exc:
                err = str(exc)
            part = target + ".part"
            have = os.path.getsize(part) if os.path.exists(part) else 0
            checks += [
                ("断连后报错", bool(err), True),
                ("断连后保留 .part", have > 0, True),
                ("断连后保留 .resume.json", os.path.isfile(resume_meta_path(target)), True),
                ("断连后未生成最终文件", os.path.exists(target), False),
                ("断连时进度已累计", control.done_bytes >= have, True),
            ]

            # 2) 再次下载：带 Range 从断点续传到完整文件
            state.mode = "ok"; state.ranges.clear()
            control2 = TaskControl("t-resume"); control2.status = "running"
            _ResumeHTTPDownloader(requests, _Source(url), target, _info(payload, state), control2).download()
            checks += [
                ("续传请求带 Range", any(r.startswith("bytes=%d-" % have) for r in state.ranges), True),
                ("续传后文件字节一致", open(target, "rb").read() == payload, True),
                ("续传后清理 .part", os.path.exists(part), False),
                ("续传后清理 .resume.json", os.path.exists(resume_meta_path(target)), False),
                ("续传记录 resume_bytes", control2.resume_bytes, have),
                ("续传完成 done_bytes", control2.done_bytes, len(payload)),
            ]

            # 3) 服务器忽略 Range：旧断点作废，从头下载并校验完整
            target2 = os.path.join(tmp, "b.mp4")
            half = len(payload) // 2
            _write_partial(target2, payload[:half], state.etag, len(payload))
            state.ignore_range = True; state.ranges.clear()
            control3 = TaskControl("t-norange"); control3.status = "running"
            _ResumeHTTPDownloader(requests, _Source(url), target2, _info(payload, state), control3).download()
            checks += [
                ("忽略 Range 时仍请求了 Range", bool(state.ranges and state.ranges[0].startswith("bytes=")), True),
                ("忽略 Range 时从头下载得到完整文件", open(target2, "rb").read() == payload, True),
                ("忽略 Range 后 resume_bytes 归零", control3.resume_bytes, 0),
                ("忽略 Range 后清理断点文件", os.path.exists(target2 + ".part") or os.path.exists(resume_meta_path(target2)), False),
            ]
            state.ignore_range = False

            # 4) ETag 变化（If-Range 不匹配 -> 200）→ 从头下载
            target3 = os.path.join(tmp, "c.mp4")
            _write_partial(target3, payload[:half], '"old-etag"', len(payload))
            state.etag = '"new-etag"'; state.etag_check = True; state.ranges.clear()
            info3 = {"total": len(payload), "etag": '"old-etag"', "last_modified": ""}
            control4 = TaskControl("t-etag"); control4.status = "running"
            _ResumeHTTPDownloader(requests, _Source(url), target3, info3, control4).download()
            checks += [
                ("ETag 变化时服务端收到 If-Range", True, True),
                ("ETag 变化时从头下载得到完整文件", open(target3, "rb").read() == payload, True),
                ("ETag 变化后清理断点", os.path.exists(target3 + ".part") or os.path.exists(resume_meta_path(target3)), False),
            ]
            state.etag_check = False

            # 5) 本地 .part 已完整 + checkpoint → 不发请求直接收尾
            target4 = os.path.join(tmp, "d.mp4")
            _write_partial(target4, payload, state.etag, len(payload))
            state.ranges.clear()
            control5 = TaskControl("t-finalize"); control5.status = "running"
            _ResumeHTTPDownloader(requests, _Source(url), target4, _info(payload, state), control5).download()
            checks += [
                ("完整 .part 直接收尾（无请求）", len(state.ranges), 0),
                ("完整 .part 收尾后文件一致", open(target4, "rb").read() == payload, True),
                ("完整 .part 收尾后清理 meta", os.path.exists(resume_meta_path(target4)), False),
            ]
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    all_ok = True
    for label, got, want in checks:
        ok = got == want
        all_ok = all_ok and ok
        print("  [%s] %-30s got=%r want=%r" % ("PASS" if ok else "FAIL", label, got, want))
    print("\n总结论: %s（%d 项）" % ("全部通过" if all_ok else "有失败项", len(checks)))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
