# -*- coding: utf-8 -*-
"""歌词多来源候选 / 写盘 / 在线下载所选版本 单元测试（不触网，不碰真实数据）。"""
import os
import shutil
import sys
import tempfile
import time
from unittest.mock import patch

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TMP = tempfile.mkdtemp(prefix="mo-lyrics-test-")
os.environ["AD_DATA_DIR"] = TMP
os.environ["AD_LOG_DIR"] = os.path.join(TMP, "logs")
os.environ["AD_DOWNLOAD_DIR"] = os.path.join(TMP, "downloads")
sys.path.insert(0, BASE)

NETEASE_SEARCH = [
    {"id": "1001", "name": "晴天", "artist": "周杰伦", "album": "叶惠美", "duration": 269},
    {"id": "1002", "name": "晴天 (Live)", "artist": "周杰伦", "album": "无与伦比演唱会", "duration": 275},
    {"id": "1003", "name": "晴天娃娃", "artist": "其他", "album": "其他", "duration": 200},
    {"id": "1004", "name": "完全无关", "artist": "某人", "album": "", "duration": 100},
]
NETEASE_LYRIC = {
    "1001": {
        "lrc": {"lyric": "[00:00.00]故事的小黄花\n[00:10.00]从出生那年就飘着"},
        "tlyric": {"lyric": "[00:00.00]The little yellow flower"},
        "romalrc": {"lyric": "[00:00.00]gu shi de xiao huang hua"},
    },
    "1002": {"lrc": {"lyric": "[00:00.00]晴天 Live 版本歌词"}},
    "1003": {"lrc": {"lyric": ""}},
    "1004": {"lrc": {"lyric": "无关歌词"}},
}
LRCLIB_RECORDS = [
    {"id": 501, "trackName": "晴天", "artistName": "周杰伦", "albumName": "叶惠美", "duration": 269,
     "syncedLyrics": "[00:00.00]LRCLIB 晴天版本", "plainLyrics": "LRCLIB 纯文本"},
    {"id": 502, "trackName": "晴天", "artistName": "翻唱歌手", "albumName": "翻唱集", "duration": 268,
     "syncedLyrics": "[00:00.00]LRCLIB 翻唱版本"},
    {"id": 503, "trackName": "晴天 (伴奏)", "artistName": "周杰伦", "albumName": "", "duration": 269,
     "syncedLyrics": "", "plainLyrics": "纯文本伴奏版"},
    {"id": 504, "trackName": "晴天", "artistName": "周杰伦", "albumName": "叶惠美", "duration": 269,
     "syncedLyrics": "[00:00.00]故事的小黄花\n[00:10.00]从出生那年就飘着"},
]


class FakeResp:
    def __init__(self, payload):
        self.status_code = 200
        self._payload = payload

    def json(self):
        return self._payload


class FakeSession:
    def __init__(self, lyric_text="[00:00.00]默认自动歌词"):
        self.calls = []
        self.lyric_text = lyric_text

    def get(self, url, **kwargs):
        self.calls.append((url, kwargs))
        return FakeResp({"lrc": {"lyric": self.lyric_text}})


def main():
    checks = []

    def check(name, got, want):
        checks.append((name, got == want, got, want))

    try:
        from core.lyrics import LyricsError, LyricsService, lyrics_service
        from core.config import config
        from core import music as music_mod
        from core.music import MusicError, MusicManager

        def netease_service(svc=None, fail_lrclib=False, fail_both=False):
            svc = svc or LyricsService()

            def ne_search(keyword, limit=12):
                if fail_both:
                    raise RuntimeError("netease down")
                return [dict(x) for x in NETEASE_SEARCH]

            svc._fetch_netease_search = ne_search
            svc._fetch_netease_lyric = lambda sid: dict(NETEASE_LYRIC.get(str(sid), {}))

            def lrc_search(name, artist, album):
                if fail_both:
                    raise RuntimeError("lrclib down")
                if fail_lrclib:
                    raise RuntimeError("lrclib down")
                return [dict(x) for x in LRCLIB_RECORDS]

            svc._fetch_lrclib_search = lrc_search
            return svc

        # 1) 双来源聚合 + 去重 + 排序 + 字段
        svc = netease_service()
        res = svc.search("晴天", "周杰伦", "叶惠美", 269)
        ids = [c["id"] for c in res["candidates"]]
        sources = {s["source"]: s for s in res["sources"]}
        check("双来源均 ok", (sources["netease"]["ok"], sources["lrclib"]["ok"]), (True, True))
        check("网易云候选数>0", sources["netease"]["count"] > 0, True)
        check("LRCLIB 候选数>0", sources["lrclib"]["count"] > 0, True)
        check("首选网易云原版", ids[0] if ids else "", "netease:1001:lrc")
        check("包含翻译候选", "netease:1001:tlyric" in ids, True)
        check("包含罗马音候选", "netease:1001:romalrc" in ids, True)
        check("包含 Live 版本", "netease:1002:lrc" in ids, True)
        check("包含 LRCLIB 同步歌词", "lrclib:501:synced" in ids, True)
        check("LRCLIB 无同步时回退纯文本", "lrclib:503:plain" in ids, True)
        check("跨来源相同文本去重", ids.count("lrclib:504:synced") + ids.count("netease:1001:lrc"), 1)
        by_id = {c["id"]: c for c in res["candidates"]}
        check("翻译候选类型标签", (by_id["netease:1001:tlyric"]["kind"], by_id["netease:1001:tlyric"]["kind_label"]), ("translation", "翻译"))
        check("Live 版本标签", by_id["netease:1002:lrc"]["version"], "Live")
        check("LRCLIB 来源标签", by_id["lrclib:501:synced"]["source_label"], "LRCLIB")
        check("候选带歌词文本", "故事的小黄花" in by_id["netease:1001:lrc"]["text"], True)
        check("不暴露内部字段", any(k.startswith("_") for c in res["candidates"] for k in c), False)
        check("明显无关结果被过滤", "netease:1004:lrc" in ids, False)

        # 2) LRCLIB 失败不影响网易云
        svc2 = netease_service(fail_lrclib=True)
        res2 = svc2.search("晴天", "周杰伦", "叶惠美", 269)
        s2 = {s["source"]: s for s in res2["sources"]}
        check("LRCLIB 失败时仍有网易云候选", any(c["source"] == "netease" for c in res2["candidates"]), True)
        check("LRCLIB 失败状态标记", s2["lrclib"]["ok"], False)
        check("LRCLIB 失败原因可读", "lrclib down" in s2["lrclib"]["error"], True)

        # 3) 双来源失败 → 空候选 + 两个来源错误
        svc3 = netease_service(fail_both=True)
        res3 = svc3.search("晴天", "周杰伦", "叶惠美", 269)
        s3 = {s["source"]: s for s in res3["sources"]}
        check("双来源失败返回空候选", res3["candidates"], [])
        check("双来源失败均标记", (s3["netease"]["ok"], s3["lrclib"]["ok"]), (False, False))
        check("双来源错误均非空", bool(s3["netease"]["error"]) and bool(s3["lrclib"]["error"]), True)

        # 4) 按 id 取回（缓存/失效重取）
        got = svc.get_candidate("netease:1001:tlyric")
        check("缓存取翻译歌词", "little yellow flower" in (got or {}).get("text", ""), True)
        svc.reset_cache()
        got2 = svc.get_candidate("netease:1001:lrc")
        check("缓存失效后重取网易云歌词", "故事的小黄花" in (got2 or {}).get("text", ""), True)
        svc.reset_cache()
        svc._fetch_lrclib_get = lambda rid: {"id": 501, "trackName": "晴天", "artistName": "周杰伦",
                                            "albumName": "叶惠美", "duration": 269,
                                            "syncedLyrics": "[00:00.00]LRCLIB get 版本"}
        got3 = svc.get_candidate("lrclib:501:synced")
        check("缓存失效后重取 LRCLIB 歌词", "LRCLIB get 版本" in (got3 or {}).get("text", ""), True)
        check("非法候选 id 返回 None", svc.get_candidate("netease:bad:lrc"), None)

        # 5) save_local：目录校验 / 原子写 / 覆盖更新
        svc = netease_service()
        svc.search("晴天", "周杰伦", "叶惠美", 269)
        root = config.music_dir()
        song_dir = os.path.join(root, "周杰伦")
        os.makedirs(song_dir, exist_ok=True)
        audio = os.path.join(song_dir, "晴天.mp3")
        with open(audio, "wb") as fh:
            fh.write(b"ID3" + b"\x00" * 4096)
        saved = svc.save_local(audio, "netease:1001:tlyric")
        lrc = os.path.splitext(audio)[0] + ".lrc"
        check("写盘返回 .lrc 路径", os.path.normcase(os.path.realpath(saved.get("path", ""))), os.path.normcase(os.path.realpath(lrc)))
        check("写盘内容为所选翻译", "little yellow flower" in open(lrc, encoding="utf-8").read(), True)
        check("写盘元数据", (saved.get("source_label"), saved.get("kind_label")), ("网易云", "翻译"))
        svc.save_local(audio, "netease:1001:lrc")
        check("确认覆盖已有 .lrc", "故事的小黄花" in open(lrc, encoding="utf-8").read(), True)
        check("无临时文件残留", [f for f in os.listdir(song_dir) if f.startswith(".mo-lyric-")], [])

        outside_dir = tempfile.mkdtemp(prefix="mo-lyrics-outside-")
        outside = os.path.join(outside_dir, "外部.mp3")
        with open(outside, "wb") as fh:
            fh.write(b"ID3" + b"\x00" * 64)
        bad_path_ok = False
        try:
            svc.save_local(outside, "netease:1001:lrc")
        except LyricsError as exc:
            bad_path_ok = "音乐目录" in str(exc)
        check("拒绝音乐目录外写盘", bad_path_ok, True)
        txt = os.path.join(song_dir, "不是音频.txt")
        with open(txt, "w", encoding="utf-8") as fh:
            fh.write("x")
        bad_ext_ok = False
        try:
            svc.save_local(txt, "netease:1001:lrc")
        except LyricsError:
            bad_ext_ok = True
        check("拒绝非音频文件", bad_ext_ok, True)
        invalid_cand_ok = False
        try:
            svc.save_local(audio, "netease:1001:unknown")
        except LyricsError as exc:
            invalid_cand_ok = "失效" in str(exc)
        check("无效歌词候选被拒绝", invalid_cand_ok, True)

        # 6) MusicManager：在线下载带所选歌词 / 默认回退 / 失效候选
        class TestManager(MusicManager):
            def __init__(self, target, session):
                super().__init__(workers=1)
                self._t = target
                self._session = session

            def resolve(self, song_id):
                return "http://fake/audio.mp3"

            def _target_path(self, task):
                return self._t

            def _fetch_file(self, task_id, url, target):
                with open(target, "wb") as fh:
                    fh.write(b"x" * 4096)

        def wait_done(mgr):
            t0 = time.time()
            while time.time() - t0 < 5:
                tasks = mgr.list()
                if tasks and tasks[0]["status"] in ("completed", "failed"):
                    return tasks[0]
                time.sleep(0.05)
            return {}

        selected_dir = tempfile.mkdtemp(prefix="mo-lyrics-sel-")
        target1 = os.path.join(selected_dir, "晴天.mp3")
        sess1 = FakeSession("[00:00.00]默认自动歌词")
        mgr1 = TestManager(target1, sess1)
        try:
            fake_cand = {"id": "netease:1001:tlyric", "source_label": "网易云", "kind_label": "翻译", "text": "[00:00.00]用户所选翻译歌词"}
            with patch.object(music_mod.lyrics_service, "get_candidate", return_value=fake_cand):
                task1 = mgr1.submit({"song_id": "1001", "name": "晴天", "artist": "周杰伦"}, lyric_candidate_id="netease:1001:tlyric")
            done1 = wait_done(mgr1)
            check("带所选歌词任务完成", done1.get("status"), "completed")
            check("任务记录歌词版本标签", done1.get("lyric_version"), "网易云 · 翻译")
            lrc1 = os.path.splitext(target1)[0] + ".lrc"
            check("写入所选歌词内容", "用户所选翻译歌词" in open(lrc1, encoding="utf-8").read(), True)
            check("所选歌词时不请求默认歌词", sess1.calls, [])
        finally:
            mgr1._pool.shutdown(wait=True)

        default_dir = tempfile.mkdtemp(prefix="mo-lyrics-def-")
        target2 = os.path.join(default_dir, "晴天.mp3")
        sess2 = FakeSession("[00:00.00]默认自动歌词")
        mgr2 = TestManager(target2, sess2)
        try:
            mgr2.submit({"song_id": "1001", "name": "晴天", "artist": "周杰伦"})
            done2 = wait_done(mgr2)
            check("不带所选歌词任务完成", done2.get("status"), "completed")
            check("不选时保持默认歌词", "默认自动歌词" in open(os.path.splitext(target2)[0] + ".lrc", encoding="utf-8").read(), True)
            check("不选时走默认歌词请求", len(sess2.calls) >= 1, True)
        finally:
            mgr2._pool.shutdown(wait=True)

        bad_choice_ok = False
        with patch.object(music_mod.lyrics_service, "get_candidate", return_value=None):
            try:
                mgr2.submit({"song_id": "1001", "name": "晴天", "artist": "周杰伦"}, lyric_candidate_id="bad")
            except MusicError as exc:
                bad_choice_ok = "失效" in str(exc)
        check("失效候选阻止创建任务", bad_choice_ok, True)

        # 7) Flask 路由：搜索/写盘/下载透传所选歌词
        from web.app import create_app
        app = create_app()
        client = app.test_client()
        with patch.object(lyrics_service, "search", return_value={"candidates": [{"id": "netease:1:lrc"}], "sources": []}):
            r = client.post("/api/music/lyrics/search", json={"name": "晴天", "artist": "周杰伦"}).get_json()
            check("歌词搜索路由 ok", r.get("ok"), True)
            check("歌词搜索路由返回候选", (r.get("data") or {}).get("candidates", [{}])[0].get("id"), "netease:1:lrc")
        with patch.object(lyrics_service, "save_local", return_value={"path": "x.lrc"}):
            r = client.post("/api/music/lyrics/download", json={"path": "x.mp3", "candidate_id": "netease:1:lrc"}).get_json()
            check("歌词写盘路由 ok", r.get("ok"), True)
        captured = {}

        def fake_submit(song, lyric_candidate_id=""):
            captured["song"] = song
            captured["lyric_candidate_id"] = lyric_candidate_id
            return {"id": "t1", "lyric_candidate_id": lyric_candidate_id}

        with patch.object(music_mod.music_manager, "submit", side_effect=fake_submit):
            r = client.post("/api/music/download", json={"song": {"song_id": "1001", "name": "晴天"},
                                                          "lyric_candidate_id": "netease:1001:tlyric"}).get_json()
            check("音乐下载路由 ok", r.get("ok"), True)
            check("下载路由透传歌词候选", captured.get("lyric_candidate_id"), "netease:1001:tlyric")

    except Exception as exc:  # noqa: BLE001
        import traceback
        traceback.print_exc()
        checks.append(("未捕获异常: %s" % exc, False, None, None))
    finally:
        shutil.rmtree(TMP, ignore_errors=True)

    passed = sum(1 for _, ok, _, _ in checks if ok)
    for name, ok, got, want in checks:
        if not ok:
            print("[FAIL] %s  got=%r want=%r" % (name, got, want))
    print("总结论: %s（%d 项）" % ("全部通过" if passed == len(checks) else "存在失败", len(checks)))
    sys.exit(0 if passed == len(checks) else 1)


if __name__ == "__main__":
    main()
