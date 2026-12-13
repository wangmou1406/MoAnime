# -*- coding: utf-8 -*-
"""本地媒体模块单测：字幕转 VTT、弹幕解析、路径安全、音乐目录扫描（不联网）。

播放器能不能正确显示字幕/弹幕，取决于这里三件事：
  · SRT 的逗号毫秒与 ASS 的百分秒都要变成 WebVTT 的时间轴
  · ASS 的覆盖标签（大括号里的 pos 之类）必须剥掉，否则字幕里会露出源码
  · 弹幕 XML 的 p 属性顺序、ASS 的 move/an8/an2 要还原成同一种模式
"""
import os
import sys
import tempfile

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE)

from core import danmaku  # noqa: E402
from core import media  # noqa: E402

SRT = """1
00:00:01,500 --> 00:00:04,000
第一句字幕

2
00:00:05,250 --> 00:00:07,800
第二句
换行也保留

3
坏块，没有时间轴，应当跳过
"""

ASS = """[Script Info]
Title: 测试

[V4+ Styles]
Format: Name, Fontname
Style: Danmaku,Microsoft YaHei

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.50,0:00:04.00,Danmaku,,0,0,0,,{\\pos(960,1080)\\c&H0000FF&}第一句\\N第二行
Dialogue: 0,0:00:05.25,0:00:07.80,Default,,0,0,0,,{\\i1}斜体文字{\\i0}
"""

XML = ('<?xml version="1.0" encoding="UTF-8"?><i>'
       '<d p="1.500,1,25,16777215,1500,0,0,0">第一条滚动</d>'
       '<d p="2.250,5,25,16711680,2250,0,0,0">顶部 &amp; 符号</d>'
       '<d p="3.000,4,25,255,3000,0,0,0"></d>'
       '</i>')


def main():
    all_ok = True
    checks = []

    print("== 1) SRT → WebVTT ==")
    vtt = media.srt_to_vtt(SRT)
    checks += [
        ("有 WEBVTT 头", vtt.startswith("WEBVTT"), True),
        ("逗号毫秒转点号", "00:00:01.500 --> 00:00:04.000" in vtt, True),
        ("第二块时间", "00:00:05.250 --> 00:00:07.800" in vtt, True),
        ("多行文本保留", "第二句\n换行也保留" in vtt, True),
        ("坏块被跳过", "坏块" in vtt, False),
        ("块数与空行", vtt.count("-->"), 2),
    ]

    print("\n== 2) ASS → WebVTT ==")
    ass_vtt = media.ass_to_vtt(ASS)
    checks += [
        ("有 WEBVTT 头", ass_vtt.startswith("WEBVTT"), True),
        ("百分秒补齐毫秒", "00:00:01.500 --> 00:00:04.000" in ass_vtt, True),
        ("覆盖标签被剥掉", "\\pos" in ass_vtt, False),
        ("颜色标签被剥掉", "\\c&H" in ass_vtt, False),
        ("\\N 变真换行", "第一句\n第二行" in ass_vtt, True),
        ("第二条也在", "斜体文字" in ass_vtt, True),
        ("事件数", ass_vtt.count("-->"), 2),
    ]

    print("\n== 3) 弹幕 XML ==")
    items = media.parse_danmaku_xml(XML)
    checks += [
        ("条数（空文本丢弃）", len(items), 2),
        ("时间", items[0]["t"], 1.5),
        ("模式 5", items[1]["m"], 5),
        ("颜色", items[1]["c"], 16711680),
        ("实体还原", items[1]["x"], "顶部 & 符号"),
    ]

    print("\n== 4) 弹幕 ASS（与 core.danmaku 对得上）==")
    samples = [
        {"time": 1.5, "mode": 1, "size": 25, "color": 16777215, "text": "滚动"},
        {"time": 2.5, "mode": 5, "size": 25, "color": 16711680, "text": "顶部"},
        {"time": 3.5, "mode": 4, "size": 25, "color": 255, "text": "底部"},
    ]
    ass_text = danmaku.to_ass(samples)
    parsed = media.parse_danmaku_ass(ass_text)
    checks += [
        ("条数", len(parsed), 3),
        ("滚动 → 模式 1", parsed[0]["m"], 1),
        ("顶部 → 模式 5", parsed[1]["m"], 5),
        ("底部 → 模式 4", parsed[2]["m"], 4),
        ("颜色回到 RGB", parsed[1]["c"], 16711680),
        ("时间", parsed[2]["t"], 3.5),
        ("文字无标签", "\\move" in parsed[0]["x"], False),
    ]

    print("\n== 5) 路径安全 ==")
    good = os.path.join(BASE, "downloads", "孤独摇滚！", "第01集.mp4")
    checks += [
        ("下载目录内可访问", media.under_roots(good), True),
        ("系统目录不可访问", media.under_roots("C:\\Windows\\win.ini"), False),
        ("上级目录不可访问", media.under_roots(os.path.join(BASE, "..", "x.mp4")), False),
        ("空路径返回空", media.resolve(""), ""),
        ("非媒体扩展名被拒", media.resolve(good + ".txt"), ""),
    ]

    print("\n== 6) 字幕语言标签 ==")
    checks += [
        ("第01集.zh.ass", media.subtitle_language("第01集.zh.ass", "第01集"), "简体中文"),
        ("第01集.chs.srt", media.subtitle_language("第01集.chs.srt", "第01集"), "简体中文"),
        ("第01集.srt", media.subtitle_language("第01集.srt", "第01集"), ""),
        ("第01集.en.vtt", media.subtitle_language("第01集.en.vtt", "第01集"), "English"),
    ]

    print("\n== 7) 本地音乐库扫描 ==")
    try:
        with tempfile.TemporaryDirectory() as folder:
            artist_dir = os.path.join(folder, "某歌手")
            os.makedirs(artist_dir)
            song = os.path.join(artist_dir, "某首歌.mp3")
            with open(song, "wb") as fh:
                fh.write(b"ID3" + b"\x00" * 128)
            with open(os.path.join(artist_dir, "某首歌.jpg"), "wb") as fh:
                fh.write(b"\xff\xd8\xff")
            with open(os.path.join(artist_dir, "某首歌.lrc"), "w", encoding="utf-8") as fh:
                fh.write("[00:00.00]歌词")

            # 只替换这一次调用的取值，别把测试目录写进用户的 settings.json
            original = media.config.music_dir
            media.config.music_dir = lambda: folder
            try:
                data = media.scan_music()
            finally:
                media.config.music_dir = original
            entry = data["items"][0] if data["items"] else {}
            checks += [
                ("扫到一首", data["total"], 1),
                ("歌手取目录名", entry.get("artist"), "某歌手"),
                ("歌名取文件名", entry.get("name"), "某首歌"),
                ("有封面", bool(entry.get("cover")), True),
                ("有歌词", entry.get("has_lyric"), True),
                ("有流地址", entry.get("url", "").startswith("/api/media/stream?path="), True),
            ]
    except (PermissionError, OSError) as exc:
        # 受限环境（例如沙箱拒绝临时目录）下不把扫描测成失败，但要明说
        print("   ! 跳过：无法创建临时目录（%s）" % exc)

    for label, got, want in checks:
        ok = got == want
        all_ok = all_ok and ok
        print("   %s %-22s %s" % ("✓" if ok else "✗", label, got))

    print("\n  总结论: %s" % ("全部通过 ✓" if all_ok else "有失败项 ✗"))
    return 0 if all_ok else 1


if __name__ == "__main__":
    sys.exit(main())
