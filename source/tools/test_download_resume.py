# -*- coding: utf-8 -*-
"""重启后续传集成测试：DownloadManager + SQLite + 本地 Range HTTP 服务（临时 DATA_DIR，不联网）。"""
import hashlib
import http.server
import json
import os
import shutil
import sys
import tempfile
import threading
import time

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix="mo-dlresume-test-")
DL = os.path.join(TMP, "downloads")
os.environ["AD_DATA_DIR"] = TMP
os.environ["AD_LOG_DIR"] = os.path.join(TMP, "logs")
os.environ["AD_DOWNLOAD_DIR"] = DL
sys.path.insert(0, BASE)


class _State:
    def __init__(self, payload: bytes):
        self.payload = payload
        self.etag = '"resume-it"'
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
                state.ranges.append(rng or "")
                payload = state.payload
                if rng:
                    try:
                        start = int(rng.split("=", 1)[1].split("-", 1)[0])
                    except Exception:  # noqa: BLE001
                        start = 0
                    self.send_response(206)
                    self.send_header("Content-Range", "bytes %d-%d/%d" % (start, len(payload) - 1, len(payload)))
                    body = payload[start:]
                else:
                    self.send_response(200)
                    body = payload
                self.send_header("Content-Type", "video/mp4")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("ETag", state.etag)
                self.send_header("Accept-Ranges", "bytes")
                self.end_headers()
                try:
                    self.wfile.write(body)
                    self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, OSError):
                    pass

            def log_message(self, *_args):
                pass

        self.httpd = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.httpd.daemon_threads = True
        self.httpd.handle_error = lambda *a, **k: None  # 客户端探测时提前关闭连接属正常现象
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        return self.httpd.server_address[1]

    def __exit__(self, *_exc):
        self.httpd.shutdown()
        self.httpd.server_close()


def main():
    from core.config import config, path_is_inside  # noqa: E402
    from core.database import db  # noqa: E402
    from core.download_engine import TaskControl  # noqa: E402
    from core.naming import build_download_path  # noqa: E402
    from core.task_manager import DownloadManager  # noqa: E402

    checks = []
    runner = None
    try:
        payload = b"".join(hashlib.sha256(b"dl-%d" % i).digest() * 512 for i in range(20))  # 320 KB
        state = _State(payload)
        with _Server(state) as port:
            url = "http://127.0.0.1:%d/video.mp4" % port
            target = os.path.abspath(build_download_path("续传番剧", "第01集", "mp4"))
            checks.append(("目标位于临时下载目录内", path_is_inside(target, DL), True))
            os.makedirs(os.path.dirname(target), exist_ok=True)
            part_size = 120000
            with open(target + ".part", "wb") as fh:
                fh.write(payload[:part_size])
            with open(target + ".resume.json", "w", encoding="utf-8") as fh:
                json.dump({"version": 1, "url": url, "total": len(payload), "etag": state.etag,
                           "last_modified": "", "updated_at": time.time()}, fh)

            # —— 进度字段写库验证（模拟控制事件）——
            mgr = DownloadManager()
            persist_ctl = TaskControl("persist-check")
            persist_ctl.status = "paused"
            persist_ctl.progress = 33.3
            persist_ctl.total_bytes = 1000
            persist_ctl.done_bytes = 333
            persist_ctl.speed = 12.5
            persist_ctl.resume_bytes = 100
            persist_ctl.message = "下载中"
            db.add_task({"id": "persist-check", "status": "paused", "anime_name": "x", "episode_name": "y",
                         "url": "http://example.invalid"})
            mgr._on_control_event(persist_ctl)
            row = db.get_task("persist-check") or {}
            checks += [
                ("控制事件写 DB progress", row.get("progress"), 33.3),
                ("控制事件写 DB done_bytes", row.get("done_bytes"), 333),
                ("控制事件写 DB total_bytes", row.get("total_bytes"), 1000),
                ("控制事件写 DB speed", row.get("speed"), 12.5),
                ("控制事件写 DB resume_bytes", row.get("resume_bytes"), 100),
                ("控制事件写 DB message", row.get("message"), "下载中"),
            ]
            db.delete_task("persist-check")

            # —— 模拟上次运行残留：DB 里 queued 任务（带进度现场） ——
            task_id = "resume-restart-1"
            db.add_task({
                "id": task_id, "source": "本地测试", "anime_name": "续传番剧", "episode_name": "第01集",
                "episode_num": 1, "url": url, "status": "queued",
                "progress": round(part_size * 100.0 / len(payload), 2),
                "total_bytes": len(payload), "done_bytes": part_size, "resume_bytes": part_size,
                "message": "程序重启，已重新排队（将从断点续传）", "source_id": 0,
                "episode_url": url, "anime_url": "",
            })
            state.ranges.clear()
            runner = DownloadManager()
            runner.start()
            deadline = time.time() + 25
            rec = {}
            while time.time() < deadline:
                rec = db.get_task(task_id) or {}
                if rec.get("status") in ("completed", "failed", "canceled"):
                    break
                time.sleep(0.2)
            runner.stop()
            runner = None

            checks += [
                ("重启后任务完成", rec.get("status"), "completed"),
                ("完成后 progress=100", rec.get("progress"), 100),
                ("完成后 done_bytes=总长", rec.get("done_bytes"), len(payload)),
                ("resume_bytes 保留断点起点", rec.get("resume_bytes"), part_size),
                ("save_path 指向最终文件", os.path.abspath(rec.get("save_path") or ""), target),
                ("GB 续传请求带断点 Range", ("bytes=%d-" % part_size) in state.ranges, True),
                ("最终文件字节一致", os.path.isfile(target) and open(target, "rb").read() == payload, True),
                ("完成后清理 .part", os.path.exists(target + ".part"), False),
                ("完成后清理 .resume.json", os.path.exists(target + ".resume.json"), False),
            ]
    finally:
        if runner is not None:
            try:
                runner.stop()
            except Exception:  # noqa: BLE001
                pass
        shutil.rmtree(TMP, ignore_errors=True)

    all_ok = True
    for label, got, want in checks:
        ok = got == want
        all_ok = all_ok and ok
        print("  [%s] %-32s got=%r want=%r" % ("PASS" if ok else "FAIL", label, got, want))
    print("\n总结论: %s（%d 项）" % ("全部通过" if all_ok else "有失败项", len(checks)))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
