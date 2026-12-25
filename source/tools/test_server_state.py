# -*- coding: utf-8 -*-
"""服务端客户端状态 API 单测（临时 DATA_DIR，不接触真实数据）。"""
import os
import shutil
import sys
import tempfile

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix="mo-state-test-")
os.environ["AD_DATA_DIR"] = TMP
os.environ["AD_LOG_DIR"] = os.path.join(TMP, "logs")
os.environ["AD_DOWNLOAD_DIR"] = os.path.join(TMP, "downloads")
sys.path.insert(0, BASE)


def main():
    checks = []
    try:
        from web.app import create_app
        app = create_app()
        client = app.test_client()

        r = client.get("/api/client-state").get_json()
        checks += [("GET 初始为空", r.get("ok"), True), ("初始 state 为空对象", r.get("data", {}).get("state"), {})]

        r = client.post("/api/client-state", json={"state": {
            "ui.theme": "dark", "video.prefs": {"rate": 1.5}, "ui.personalization": {"accent": "#123456"},
        }}).get_json()
        checks += [
            ("POST 写入成功", r.get("ok"), True),
            ("返回 applied 包含键", sorted((r.get("data") or {}).get("applied", {}).keys()), ["ui.personalization", "ui.theme", "video.prefs"]),
        ]

        r = client.get("/api/client-state").get_json()
        st = r.get("data", {}).get("state", {})
        checks += [
            ("GET 读回主题", st.get("ui.theme"), "dark"),
            ("GET 读回嵌套对象", (st.get("video.prefs") or {}).get("rate"), 1.5),
            ("GET 读回个性化", (st.get("ui.personalization") or {}).get("accent"), "#123456"),
        ]

        # 覆盖写
        client.post("/api/client-state", json={"state": {"ui.theme": "glass"}})
        st = client.get("/api/client-state").get_json().get("data", {}).get("state", {})
        checks += [("普通 POST 覆盖旧值", st.get("ui.theme"), "glass")]

        # only_missing：已存在键不覆盖，缺失键补上（模拟旧 localStorage 迁移）
        r = client.post("/api/client-state", json={"state": {
            "ui.theme": "light", "ui.mode": "dark", "audio.state": {"tracks": [{"id": "a"}], "index": 0, "time": 12},
        }, "only_missing": True}).get_json()
        data = r.get("data", {})
        st = data.get("state", {})
        checks += [
            ("only_missing 不覆盖已有 ui.theme", st.get("ui.theme"), "glass"),
            ("only_missing 补上 ui.mode", st.get("ui.mode"), "dark"),
            ("only_missing applied 不含已有键", sorted((data.get("applied") or {}).keys()), ["audio.state", "ui.mode"]),
            ("only_missing 返回全量 state", st.get("ui.theme"), "glass"),
        ]

        # 非法 key 拒绝
        r = client.post("/api/client-state", json={"state": {"evil.key": 1}}).get_json()
        checks += [("非法 key 被拒绝", r.get("ok"), False), ("非法 key 有错误说明", "不支持" in str(r.get("error")), True)]

        # 值过大拒绝（>1MB）
        r = client.post("/api/client-state", json={"state": {"ui.personalization": {"x": "a" * 1100000}}}).get_json()
        checks += [("超大值被拒绝", r.get("ok"), False), ("超大值错误提示", "过大" in str(r.get("error")), True)]

        # state 非对象拒绝
        r = client.post("/api/client-state", json={"state": [1, 2]}).get_json()
        checks += [("state 非对象被拒绝", r.get("ok"), False)]

        # 持久化：新 app 实例（同一 DB 文件）仍读到
        app2 = create_app()
        st2 = app2.test_client().get("/api/client-state").get_json().get("data", {}).get("state", {})
        checks += [("重新创建 app 仍读到状态（落盘）", st2.get("ui.theme"), "glass")]
    finally:
        shutil.rmtree(TMP, ignore_errors=True)

    all_ok = True
    for label, got, want in checks:
        ok = got == want
        all_ok = all_ok and ok
        print("  [%s] %-34s got=%r want=%r" % ("PASS" if ok else "FAIL", label, got, want))
    print("\n总结论: %s（%d 项）" % ("全部通过" if all_ok else "有失败项", len(checks)))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
