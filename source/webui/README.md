# MoAnime WebUI

3.4.3 起的 MoAnime 前端：**React 19 + TypeScript + Vite 8 + lucide-react + glisse**，
基于 **清岚 II v1.3.1** 模板的壳层、主题与设计 tokens 重做。

液态玻璃主题由 `glisse@1.0.2` 提供：共享 `Modal`、`CommandPalette` 与全站按钮/输入/选择/开关/滑块/面板都使用 glisse 组件或 `Glass` 材质。旧样式包在 `@layer legacy` 中，视觉由无层级的 glisse 样式接管；主题色/亮暗映射在 `src/styles/glisse.css`，React 适配层在 `src/components/glisse.tsx`。

## 开发

```bash
npm ci
npm run dev        # http://127.0.0.1:5173，/api 与 /socket.io 代理到 127.0.0.1:8848
npm run typecheck
npm run build      # 输出到 ../static/spa（哈希资源 + .vite/manifest.json）
```

要求 Node.js 22+（CI 使用 24）。构建产物需要提交：Flask 的 `source/web/app.py` 里的
`spa_assets()` 读取 `source/static/spa/.vite/manifest.json`，把入口 JS/CSS 注入
`source/templates/index.html` 这个最小 SPA 壳。

## 目录

- `src/mo/MoApp.tsx` — 路由 hash、主题/个性化应用、壳层装配
- `src/mo/store.tsx` — API 数据、Socket.IO 推送、toast/确认框/免责声明/视频会话
- `src/mo/shell.tsx` — 侧栏、顶栏、页签、命令面板、弹窗
- `src/mo/VideoPlayer.tsx` — 视频播放器（HLS/字幕/弹幕/续播/连播/快捷键）
- `src/mo/Audio.tsx` — 音频 Provider + 底部播放条 + 队列
- `src/mo/pages/*` — 概览/检索/动漫源/任务/番剧库/音乐/设置/日志
- `src/mo/settingGroups.json` — 从旧设置页抽出的 57 项设置 schema
- `src/mo/{mo,player}.css` — 业务补充样式与播放器样式
- `src/components/glisse.tsx` — glisse 适配层（GButton/GInput/GSelect/GlassPanel 等）
- `src/styles/glisse.css` — glisse `--lg-*` 主题桥接、玻璃面板布局与选中态高亮
- `src/components/` `src/lib/` `src/styles/` — 复用的清岚模板 UI、个性化 tokens 与样式

## 与后端约定

- `/api/*` 接口语义与数据格式不变；`settings.json` / SQLite / 下载目录 / 字幕弹幕命名兼容。
- 实时：Socket.IO 事件 `task_update` / `task_removed` / `tasks_cleared` / `log` / `music_update` / `ffmpeg_status`。
- 视频本地：`/api/media/stream?path=…`；在线：`/api/video/resolve` → `/api/video/stream?url=…`。
- 字幕：`/api/media/subtitles?path=…`；弹幕：`/api/media/danmaku?path=…`。

## 注意

- 旧版 DOM id/class 钩子已随原生 JS 移除（项目设置 R2 已更新）；功能与 API 保持。
- 旧版「外观自定义」的服务端 settings 字段仍在 设置 → 外观与个性化 → 服务端外观设置（旧版兼容）里可编辑；
  界面实际外观由清岚个性化（3.4.2 起存服务端 `client_state` 表：`ui.theme` / `ui.mode` / `ui.density` / `ui.personalization`，经 `src/mo/serverState.ts` 同步，多端共享并实时跟随）控制；旧版 localStorage 键仅在首次加载时自动迁移到服务端（`only_missing`，服务端已有值优先）。

## 音乐歌词候选（3.4.4）

- 音乐页每首歌（在线搜索结果与本地音乐）都有「歌词」按钮：弹窗预览并选择不同版本。候选来自网易云（多版本 + 原文/翻译/罗马音）与 LRCLIB（同步歌词/纯文本），由 `source/core/lyrics.py` 聚合、打分排序、去重与缓存；单个来源失败不影响其它来源。
- 本地歌曲确认后调用 `POST /api/music/lyrics/download` 写入音乐目录内同名 `.lrc`（校验目录范围/音频扩展名，原子写，仅确认时覆盖）。在线歌曲可用「仅记住此版本」后正常下载，或直接「下载歌曲并使用此版本」；`POST /api/music/download` 接收 `lyric_candidate_id`，下载任务优先写所选歌词版本，不选则沿用默认自动歌词。
- 前端组件：`src/mo/LyricPicker.tsx`（glisse Modal，含来源状态、候选列表、歌词全文预览、亮/暗与 375px 适配）。
