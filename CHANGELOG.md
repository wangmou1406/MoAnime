# 更新日志

本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/)。
版本号在 `source/core/config.py` 的 `VERSION` 里，改版本时记得同步
`desktop/installer.nsi`、`desktop/version_info.txt` 与 `desktop/webview2-host/*.csproj`。

## [Unreleased]

### 新增

* **概览页留白优化（仅概览）**：修复概览网格缺少上间距紧贴指标卡的问题；桌面下放大留白：`.mo-quick-search` padding 24px 26px、`.metric-grid` gap 20px、`.metric-card` min-height 164px / padding 22px 24px 18px、`.mo-overview-grid` margin-top/gap 20px、`.mo-overview-side` gap 20px、`.mo-overview-card` padding 22px 24px、概览 panel-head 下间距 18px；≤760px 移动端保留原紧凑值。
* **概览页桌面端间距再加大一档**：仅 `@media (min-width: 761px)` 生效：`.mo-quick-search` padding 28px 30px / margin-bottom 24px、表单 gap 24px；`.metric-grid` gap 24px；`.metric-card` min-height 172px / padding 26px 28px 22px；`.metric-value` margin-top 8px、`.metric-foot` padding-top 13px（次行 5px）；`.mo-overview-grid` margin-top/gap 24px；`.mo-overview-side` gap 24px；`.mo-overview-card` padding 26px 28px；概览 panel-head margin-bottom 22px；recent-row padding 13px 0；shortcut padding 14px 16px。≤760px 移动端保持原值（quick 16/mb14、metric gap 10、metric-card 128/13 13 10、overview mt/gap 14、overview-card 16、panel-head 12）；1912/1262 计算样式与截图确认、375 overflow=0；页签保持 3.4.2 旧样式。
* **歌词多来源预览与版本选择**：
  - 新增 `source/core/lyrics.py`：聚合网易云（同名歌曲不同版本 + 原文/翻译/罗马音）与 LRCLIB（同步歌词，缺失时回退纯文本）候选；按歌名/歌手/专辑/时长打分排序、跨来源相同文本去重；单个来源失败不影响另一个来源，返回各来源状态与可读错误；候选文本内存缓存（30 分钟）与搜索缓存（5 分钟），缓存失效后可按候选 id 重新取回。
  - 新增接口 `POST /api/music/lyrics/search`（按歌名/歌手/专辑/时长/歌曲 id 搜候选）与 `POST /api/music/lyrics/download`（把选中候选写入音乐目录内某首本地音频同名 .lrc；校验音乐目录范围/存在/音频扩展名，UTF-8 临时文件 + os.replace 原子写入，仅用户确认时覆盖已有歌词）。
  - `/api/music/download` 支持 `lyric_candidate_id`；`MusicManager` 任务内部保存所选歌词文本（不广播全文、不落任务列表），`_write_sidecars` 优先写入所选版本；已存在的歌曲带所选歌词时也会更新 .lrc 并提示「已存在，已更新歌词版本」；不选时保持原网易云自动歌词逻辑。任务返回 `lyric_candidate_id` / `lyric_version`。
  - 音乐页在线搜索结果与本地音乐每首歌都新增「歌词」按钮（本地无歌词显示「下载歌词」，已有显示「更换歌词」）；新增 `source/webui/src/mo/LyricPicker.tsx`（glisse Modal）：来源徽标/数量、候选列表（来源、原文/翻译/罗马音或同步/纯文本、版本、歌名、歌手、专辑、时长）、歌词全文滚动预览、加载/空/失败状态；本地歌「使用此版本」写 .lrc 并刷新本地库、「歌词」徽标与按钮；在线歌支持「仅记住此版本」（行内歌词按钮显示已选标记，之后点下载自动带所选候选）与「下载歌曲并使用此版本」；弹窗适配亮/暗与 375px。
  - 修复音乐搜索结果时长毫秒被当秒显示的问题（如 270738 → 4:31 而非 4512:18）。
* **测试**：新增 `source/tools/test_lyrics.py`（47 项：双来源聚合/去重/排序、LRCLIB 失败容错、双来源失败空结果、缓存/按 id 重取、路径越界与非音频拒绝、原子写与覆盖、在线下载所选歌词优先与默认回退、失效候选拒绝、路由透传）并加入 CI；浏览器实测概览 1262/1912/375、音乐页本地/在线歌词预览选择、写盘、徽标刷新、暗色与 375 弹窗；typecheck/build/check_frontend 通过，selftest 43/0 与既有单测（server_state 18 / resume 21 / download_resume 16 / updater_paths 22）全部通过。

* **页签条恢复 3.4.2 旧一体化样式**：按反馈回退页签条的 glisse 胶囊统一改造（a8b53ac/e7cb78f），WorkspaceTabs 恢复 3.4.2 原生 div + button 结构，由旧 koi.css/motion.css 的 `.workspace-tab` 一体化样式生效（激活页签整颗旧 accent 背景、X 与标题同一胶囊、关闭全部旧文字按钮）；移除 glisse.css 中页签专用覆盖块。概览留白与歌词多来源预览/版本选择改动保留。

* **Docker 镜像瘦身（GHCR 3.4.3 / latest 重建）**：镜像不再烘焙 Chrome Headless Shell 与前端 `webui/node_modules`；首次启动由新增的 `source/docker-entrypoint.sh` 在后台把 Chrome Headless Shell（约 120MB）下载到 `/data/_pwt/browsers`（约 125 秒完成，期间 Web 服务 1.4 秒即可用；缓存随 `/data` 卷持久化，重启/重建容器复用不再下载；默认源 npmmirror、失败回退官方 CDN，`PLAYWRIGHT_DOWNLOAD_HOST` 可覆盖、`AD_BROWSER_AUTO_DOWNLOAD=0` 可关闭）。其他优化：`source/.dockerignore` 排除 `webui/`、`COPY --chown` 去掉重复 chown 层、OCR 改 `opencv-python-headless`、Noto CJK 只留 `NotoSansCJK-Regular.ttc`、Node + playwright-core 合并同一层并删除 npm/include/lib；`source/core/browser_resolver.py` 支持 `AD_BROWSERS_DIR` 与 `chromium_headless_shell-*`；compose / `.env.example` 补齐运行期浏览器下载变量。实测镜像未压缩体积 2875.1 MB → 1593.8 MB（-44.6%，Docker 显示 3.01 GB → 1.67 GB），GHCR 压缩层合计 761.8 MB → 423.1 MB（-44.5%）；已通过新增手动 workflow `.github/workflows/docker-publish.yml`（GitHub Actions run 53117444214 success，1m32s）推送到 GHCR `3.4.3` 与 `latest`（index digest `sha256:3b342aa9…`，linux/amd64 digest `sha256:d4014c7d…`）；容器内 OCR 实际识别 `HELLO 12345`、本地视频请求嗅探抓到 `probe-video.mp4`、重启缓存复用嗅探 4.7 秒成功；`selftest` 因外部源真实下载用例超时改用定向检查（`py_compile`、入口脚本 `sh -n`、`AD_BROWSERS_DIR` 发现测试通过），完整测试交给 CI。

## [3.4.3] - 2026-12-26

### 新增

* **glisse 液态玻璃全站重构**：WebUI 接入 `glisse@1.0.2`（React 18+，已实测兼容 React 19；自带材质与样式、无运行时依赖），按真实液态玻璃材质重做全站界面：
  - 新增适配层 `source/webui/src/components/glisse.tsx`：`GButton` / `GInput` / `GSelect` / `GlassPanel` 等封装，把原有 `<button className="btn ...">`、`<input>`、`<select>`、`.panel` 容器批量迁移到 glisse Button / Input / Select / Glass，原有受控逻辑、事件与业务 API 保持不变。
  - 全站覆盖：侧栏导航（激活项 accent filled）、顶栏、工作页签条、卡片/面板、按钮（glass / filled / destructive）、输入框与搜索框、开关（Switch）、滑块（Slider）、分段控件（SegmentedControl）、进度条（Progress）、Toast、Modal、路径选择器、Ctrl+K 命令面板；侧栏/顶栏/页签/面板全部由 glisse Glass 渲染。
  - 主题桥接 `source/webui/src/styles/glisse.css`：`--lg-*` 映射清岚 `--accent/--text/--panel/--line` 等变量；`body[data-theme=resolvedMode]` 驱动 glisse 亮/暗；`ambient-bg` 标记 `data-glisse-backdrop`；玻璃模糊 9px / 饱和度 1.85；旧样式包进 `@layer legacy` 让 glisse 无层级样式接管视觉，并补回目录字段、命令面板等布局规则与 `is-active` / `aria-pressed` / `aria-current` 选中态高亮。
  - 设置页开关、动漫源开关改用 glisse Switch；主题卡/设置标签/筛选胶囊/背景选项等恢复 accent 选中反馈。
* **glisse 弹窗**：共享 `Modal` 改由 glisse Modal（原生 dialog top-layer 玻璃）渲染，保留 `open/onClose/title/description/footer/size/busy/hideClose` API，PathPicker / 确认框 / 免责声明自动获得玻璃弹窗；CommandPalette 改由 glisse Modal 渲染，修复标题栏留白、宽度与列表滚动。
* 主题家族（glass / mica / classic）下 glisse 控件随主题色与亮暗模式变化；3.4.2 的服务端客户端状态、旧 localStorage 迁移逻辑保持不变。

### 测试与实测

* `npm run typecheck`、`npm run build`、`node source/tools/check_frontend.cjs` 通过；SPA 产物更新为 `assets/index-CctuTjkC.js`（596,080 B）与 `assets/index-BCtZ_DZR.css`。
* 浏览器实测：概览 / 检索 / 动漫源 / 任务 / 媒体库 / 音乐 / 设置 / 日志 8 个页面正常渲染；桌面 1912 与 1256、移动 375（iframe）均无横向溢出；计算样式确认 `.lg-glass` 带 `data-rim` / base64 折射边、`backdrop-filter` 与玻璃背景；主题卡 mica↔glass 服务端同步、Switch/Input/Select/checkbox 交互、路径选择器选中目录更新字段、命令面板过滤 + Enter 跳转任务页均通过；无白屏。
* 后端回归：`selftest.py` 43/0；`test_server_state.py` 18、`test_resume.py` 21、`test_download_resume.py` 16、`test_updater_paths.py` 22 全部通过。

## [3.4.2] - 2026-12-25

### 新增

* **客户端状态服务端化**：SQLite 新增 `client_state` 表；`GET/POST /api/client-state`（命名空间白名单、单值序列化
  上限 1MB、`only_missing` 迁移语义）+ socket.io `client_state` 实时广播。
  - 主题家族 / 明暗 / 密度 / 全部界面个性化 / 工作页签 → `ui.*`
  - 视频播放偏好（音量/静音/倍速/字幕/弹幕及样式）→ `video.prefs`；续播位置 → `video.resume`
  - 音乐队列 / 当前曲目 / 播放进度 → `audio.state`；音量 / 静音 / 循环模式 → `audio.prefs`
  - 搜索待处理关键词 → `search.pending`（概览快速检索跳转检索页）
  - 以上全部由服务端唯一数据源驱动：多浏览器/设备共享，任何一端修改实时广播给其它打开的页面。
  - `localStorage` 仅作为首屏缓存与旧版本数据的一次性迁移来源，不再驱动界面（删除旧的 usePersistentState）。
* **旧 localStorage 自动迁移**：首次加载时若本浏览器尚未迁移，把旧键
  `ql.theme` / `ql.mode` / `ql.density` / `ql.v1.personalization` / `mo.v1.tabs` /
  `moanime.player.prefs` / `moanime.audio.prefs` / `moanime.audio.state` / `moanime.progress.*` /
  `sessionStorage['mo.search.pending']` 补齐到服务端缺失键（`only_missing`）；服务端已有值优先不覆盖；
  迁移后写本地迁移标记，之后不再重复迁移。
* **下载断点续传**：新增 `_ResumeHTTPDownloader`（`<target>.part` + `<target>.resume.json`）：
  - 续传请求带 `Range: bytes=N-` 与 `If-Range`（ETag / Last-Modified）；
  - 206 且 `Content-Range` 起点/总长一致 → 追加写；200（服务器不支持 Range 或资源变化）→ 丢弃旧断点从头写；
    416 → 清除无效断点；暂停/连接中断保留断点；完成后校验总长并 `os.replace` 原子落盘，清理断点文件。
  - `_probe` 增加 ETag / Last-Modified / Accept-Ranges；默认下载内核改为 `resume`（单连接 Range，可续传）；
    旧版本默认 `pySmartDL` 一次性自动升级为 `resume`；仍可在设置里选择 pySmartDL（多线程更快，但**不跨进程续传**）。
  - m3u8（ffmpeg）与磁力任务不支持跨进程续传（ffmpeg 无法从中间续拉）。
* **下载进度持久化与恢复**：`tasks` 表新增 `resume_bytes` 列；进度事件 socket 广播保持每次实时，SQLite 写入节流
  （0.5 秒或状态/消息/错误/save_path 等变化时立即写）；重启后 `resume_pending` 恢复 control 的
  progress/total/done/resume_bytes/save_path；`start()` 把 running 改为 queued 并提示「将从断点续传」；
  `clean_orphan_files` 保留有有效 `.resume.json` 的 `*.part`（超过 `temp_keep_days` 才清理）。

### 测试与实测

* 新增 `source/tools/test_resume.py`（21 项：断连保留断点、Range 续传、忽略 Range 回退、ETag 变化重启、完整 .part 收尾）；
  `test_server_state.py`（18 项：GET/POST/only_missing/非法 key/超限/落盘）；
  `test_download_resume.py`（16 项：DownloadManager + SQLite 重启续传集成、节流字段落库）；全部加入 CI。
* 浏览器实测：旧 localStorage 迁移且服务端已有 `ui.theme` 不被覆盖；主页面切换主题后 iframe 客户端 `data-theme` 实时跟随、
  服务端一致；POST `audio.state`/`audio.prefs` 后两端音频坞显示远端歌曲/时间与音量；刷新后服务端值优先于旧 localStorage；
  迁移来的 `search.pending` 被检索页消费并在输入框填入关键词。
* 真实 Flask 进程 E2E：限速 2MB Range 源下载到 25%（done 524288）直接杀进程；重启后 `/api/tasks` 先显示
  `running 25% done=524288 resume_bytes=524288` 与「从断点继续下载（已下 512.0 KB）」；源收到 `Range: bytes=524288-`；
  最终 completed 100%、2,097,152 字节、SHA-256 与源 payload 完全一致，`.part/.resume.json` 已清理。

## [3.4.1] - 2026-12-25

### 新增

* **每类媒体独立目录**：设置 → 下载位置 现在有 番剧目录（沿用 download_dir，下载 + 媒体库根）、
  电影目录（`movie_dir`，留空 = `<番剧目录>/电影`）、电视剧目录（`tv_dir`，留空 = `<番剧目录>/电视剧`）、
  音乐目录（`music_dir`）。每个目录字段都有「选择」按钮：弹窗含快捷位置（下载目录 / 数据目录 / 程序目录 /
  我的电脑）、当前路径、可用空间、文件夹列表、上一级、新建文件夹与「选择此路径」。
  新建文件夹调用新增的 `POST /api/fs/mkdir`。
* **媒体库按类型展示**：`GET /api/library` 扫描 番剧 / 电影 / 电视剧 三个根目录，条目带 `media_type` /
  `media_type_label`；页面有 全部 / 番剧 / 电影 / 电视剧 筛选与类型徽标；根目录下的散装视频也能识别成条目。
  默认的 电影 / 电视剧 / 音乐 子目录不会被当成番剧。
* **排除文件夹**：设置 → 常规设置 → 排除文件夹（用同一个路径选择弹窗添加/移除）。排除的目录及其子目录
  不参与番剧库 / 音乐库扫描、整理、去重，并受删除保护：`/api/library/delete`、`/api/library/delete-anime`
  拒绝删除排除目录内的文件/包含排除目录的文件夹。取消排除后恢复显示。
* **应用内更新**：设置 → 系统与维护 → 软件更新。检查 GitHub Releases 最新版本（10 分钟缓存），
  展示当前版本 / 最新版本 / 更新日志 / Release 链接。Windows 可「下载并安装更新」：
  后台下载 `Setup.exe`、校验 GitHub 提供的 SHA-256，完成后「运行安装程序」以静默方式启动安装包；
  Docker / Linux 环境给出 `docker compose pull && docker compose up -d` 等手动更新指引。
  新增接口：`GET /api/system/update`、`POST /api/system/update/download`、`GET /api/system/update/status`、
  `POST /api/system/update/install`。
* **间距优化**：统一设置面板、表单网格、标签页、按钮行、媒体库工具栏的间距。

### 修复

* 设置页保存时会把加载时的旧 `disclaimer_accepted` / `disclaimer_version` 一并 POST 回去，
  导致已同意的免责声明被冲成未同意、再次弹窗。现在保存设置不再写这两个内部字段。

### 工程

* 新增 `source/tools/test_updater_paths.py`（22 项：路径包含/前缀安全、版本比较、更新资源挑选、
  SHA-256 校验成功与失败分支）并加入 CI。
* 扫描时一次性计算 ignored roots / 媒体根，避免逐目录重复走 `_usable_dir` 写探测。
* 版本同步 3.4.1：config.py / installer.nsi / version_info / csproj / README / docker 标签 / 前端 package。

## [3.4.0] - 2026-12-18

整个 WebUI 用清岚 II v1.3.1 模板重做为 React 19 + TypeScript + Vite 8 单页应用。
后端仍是 Flask，`/api` 语义、SQLite 数据、settings.json 格式、下载目录与字幕/弹幕命名规则都不变。

### 新增

* **清岚 II 界面壳层**：242px 侧栏 + 58px 顶栏 + 多页签条；可折叠侧栏、移动端抽屉导航；
  `Ctrl K` 命令面板（跳转页面、切换深浅色）；实时连接状态与下载中任务数。
* **三套主题家族**：液态玻璃 / Microsoft 云母 / PCL；浅色 / 深色 / 跟随系统；舒适 / 紧凑密度。
* **个性化中心**：8 个强调色 + 自定义取色、背景预设与自定义壁纸、面板不透明度 / 圆角 / 模糊 /
  内容宽度、减弱动效、自定义 CSS，全部存 localStorage；沿用清岚 motion tokens（140/240/420/900ms）。
* **React 页面**：概览、番剧检索（流式 NDJSON + 跨源同名合并 + 剧集多选批量下载 / 在线播放）、
  动漫源（启停、上下移、测试报告、增删改、导入导出、质量排序）、下载任务（筛选、单条/批量操作）、
  番剧库（展开剧集、播放、字幕、弹幕、自动整理 / 去重计划与执行、清理缺失、删除整部）、
  音乐（搜索试听下载、本地音乐、下载任务）、设置（57 项 schema 驱动表单 + 个性化 + 系统维护）、
  系统日志（级别筛选、搜索、暂停跟随、导出、清空）。
* **视频播放器重写为 React 组件**：HLS 清晰度、字幕轨、弹幕 Canvas、断点续播提示、5 秒连播、
  全部快捷键、倍速、音量、画中画、全屏与自动隐藏控制条（功能与 3.3.0 对齐）。
* **音频播放器**：React Context + 常驻底部播放条，队列面板、顺序 / 单曲 / 随机、进度、音量、
  MediaSession、本地与远程音乐混播、进度持久化。
* **免责声明门槛**保留：首次启动未同意时弹出，同意后写入服务端。

### 工程

* `source/webui/`：React 19 + TypeScript + Vite 8 + lucide-react；`npm run build` 输出到
  `source/static/spa/`（哈希 JS/CSS + `.vite/manifest.json`）。
* Flask 首页改为最小 SPA 壳：读取 manifest 注入 `spa_js` / `spa_css`，`/api` 与 Socket.IO 不变。
* CI 新增 Node 24 的 `npm ci`、`npm run typecheck`、`npm run build`；`check_frontend.cjs` 改为
  校验 manifest / 产物 / 模板；selftest 改为检查首页引用的哈希资源与 vendor 资源。
* selftest 的视频地址可用性检查支持无扩展名 CDN 直链（Range 预检代理响应 Content-Type）。
* 删除旧版原生 JS 视图（`source/static/js`、`source/static/css`）与 Bootstrap / Sortable 等 vendor，
  只保留 hls.js 与 Socket.IO。原 DOM id/class 钩子不再保留（项目设置 R1/R2 已同步更新）。

### 兼容

* `/api` 接口、SQLite、settings.json、下载目录与字幕/弹幕命名规则保持兼容。
* 旧版「外观自定义」的服务端设置字段保留，可在「设置 → 外观与个性化 → 服务端外观设置（旧版兼容）」中读写；
  实际界面外观由清岚个性化配置控制。

## [3.3.0] - 2026-12-13

这一版把「能播」做成「好用的播放器」：视频有了自绘控制条、快捷键、断点续播、
自动连播、弹幕与字幕；音乐页有了跨标签常驻的播放条与播放队列，下载到本地的音乐
也能直接听。顺手修了一个下载目录被并发探测误判、导致播放请求 404 的回归。

### 新增

* **视频播放器（在线 + 本地）**：在线 HLS 与番剧库里的本地文件共用一套自绘控制条，
  不再依赖各浏览器长得不一样的原生控件。
  * 控制条：上一集 / 播放暂停 / 下一集 / 进度（含缓冲条）/ 时间 / 倍速（0.5–2x）/
    清晰度（hls.js 档位）/ 字幕 / 弹幕 / 音量与静音 / 画中画 / 全屏。
  * 快捷键：空格或 `K` 播放暂停，`←` `→` 快退前进 5 秒（按住 `Shift` 10 秒），
    `J` `L` ±10 秒，`↑` `↓` 音量，`M` 静音，`F` 全屏，`P` 画中画，`N` 下一集，
    `C` 字幕开关，`D` 弹幕开关，`<` `>` 调速，`Esc` 收起菜单。
  * **断点续播**：按媒体键把进度存进 localStorage（在线用源+剧集地址，本地用文件路径）。
    再次打开会先暂停并给出「上次看到 12:34 / 继续播放 / 从头开始」，
    提示门槛按片长算（长片 20 秒后、短片 3 秒后），30 秒的短片也不会被写死阈值挡住。
  * **自动连播**：一集结束弹「5 秒后播放下一集」，可「立即播放」或「取消」；
    上一集/下一集按钮会在首尾自动禁用。
  * 控制条 2.8 秒无操作自动淡出，鼠标移动/触摸立刻回来；全屏、画中画都从当前播放器外壳进入。
  * 移动端：窄屏隐藏时间与音量滑杆、保留核心按钮；按钮都带无障碍标签。
* **弹幕渲染（服务端解析，前端 Canvas 画）**：
  * 新增 `/api/media/danmaku`，把视频旁边的 `.xml` / `.ass` / `.json` 弹幕统一成
    `{t, m, c, x}`；XML 按 `<d p="时间,模式,字号,颜色…">` 解析，ASS 还原
    `\move` / `\an8` / `\an2` 与 `\c&HBBGGRR&` 颜色。
  * 画布支持滚动、顶部、底部三种模式，彩色与描边；弹幕开关、字号（小/中/大）、
    透明度（30/55/85/100%）都在菜单里，选择会记住。
* **字幕轨道**：新增 `/api/media/subtitles` 与 `/api/media/subtitle`，把同目录的
  `.srt` / `.ass` / `.ssa` 转成浏览器原生 `<track>` 认的 WebVTT（兼容 GBK/BIG5 老字幕），
  按 `第01集.zh.ass` 这类后缀显示语言；菜单可切换或关闭，选择会记住。
  * 之前弹幕和字幕都叫 `第01集.ass`，现在番剧库与播放器用同一套「按内容判断」的识别，
    不会把弹幕当字幕挂出去。
* **音频播放器**：音乐页从「一次性试听」升级为常驻播放条：
  * 封面、歌名、歌手、可拖动进度、当前/总时长、上一首、播放暂停、下一首、
    顺序 / 单曲 / 随机三种模式、音量、队列、停止；
  * 队列面板可点任意一首、可单曲移出、可清空；
  * 支持系统媒体控制（MediaSession），耳机/锁屏的上一首下一首与进度跳转可用；
  * 新增「本地音乐」列表：扫描音乐目录，显示封面/歌手/格式/体积/是否有歌词，
    点任意一首直接进队列播放；「全部入队」一键把本地音乐加入队列；
  * 播放条与队列挂在 body 上，切到检索页/番剧库也不会消失；刷新后恢复上次的队列与进度；
  * 看视频时自动暂停音乐并收起播放条，关掉视频再回来。
* **新接口**：`/api/media/stream`（本地视频/音频流，Range 206 与正确 MIME）、
  `/api/media/subtitles`、`/api/media/subtitle`、`/api/media/danmaku`、
  `/api/media/lyric`、`/api/media/cover`、`/api/music/library`。
  所有路径都限制在下载目录/音乐目录内，越界直接 404。
* **单测**：新增 `source/tools/test_media.py`（40 项：SRT/ASS 转 VTT、弹幕三种格式、
  路径安全、语言标签、音乐目录扫描），已加入 CI。
* **Docker 一键部署脚本**：`docker/install.sh`（Linux/macOS）与 `docker/install.ps1`
  （Windows），自动建目录、写 `.env`、`docker compose up -d` 并等健康检查；
  默认拉 `ghcr.io/wangmou1406/moanime:3.3.0`，`--build` 可改为从源码构建。

### 修复

* **下载目录被并发探测误判**：`config._usable_dir` 用固定文件名 `.write-probe` 做可写探测，
  播放器取流、番剧库扫描、下载线程同时调用时会互相删掉对方刚建的文件，
  被误判成「目录不可用」而整体退回备用目录，随后 `/api/media/stream` 拿不到文件，
  播放器报「格式不支持」。改为每次用唯一探测文件名（`uuid`）。
* **字幕自动选择会写坏偏好**：接口某次恰好返回 0 条字幕时，自动选择被当成用户「关闭字幕」
  并持久化，之后每集都不再显示。自动选择改为不落盘，只有菜单里的显式选择才记住；
  字幕列表为空时再重试一次。
* **连播倒计时被清零**：`_showNext` 里调用的取消逻辑把 `countdown` 一起归零，
  「5 秒后连播」实际 1 秒就跳；改为只清定时器。
* **自动播放被拦后没有播放入口**：现在会在暂停且未结束时显示中央播放按钮，
  点画面也能播放/暂停，提示 4 秒后自动消失。
* **新环境服务起不来**：`core/download_engine.py` 依赖 `anime_downloader.downloader`，
  但 `requirements.txt` 一直没写这个包（开发机全局装过所以看不出来）。
  补上 `anime-downloader==5.0.9`，Docker / CI / 新机器按依赖装完即可启动。
  它的 `cfscrape` 仍依赖 urllib3 1.x 的 `DEFAULT_CIPHERS`，因此同时钉 `urllib3<2`。

### 说明

* 播放器只读播放，不参与下载；下载传输层、ffmpeg 转封装、下载器选择都没有改动。
* 浏览器不支持原生 HLS 时（Firefox）在线剧集仍会明确提示换 Chrome/Edge 或下载后本地看。
* 画中画依赖浏览器支持；不支持的按钮会给出提示而不是静默失败。

## [3.2.2] - 2026-10-30

### 修复

* **设置页整个空白**（3.2.1 的严重回归）：新增的「弹幕保存格式」下拉把选项写成了
  `{ value, label }` 对象，而设置渲染器只认 `[值, 标签]` 数组对，解构时抛
  `object is not iterable`，导致整页 46 个字段一个都渲染不出来。
  * 该字段改回数组对写法；
  * 渲染器同时兼容两种写法 —— 以后再有字段写错，最坏只是那一项显示异常，
    不会把整页搞白。

## [3.2.1] - 2026-10-25

这一版加上了弹幕下载：番剧库里点一下就能把整部番的弹幕抓到视频旁边，
默认走 B 站，配上外部弹幕服务后可以覆盖爱奇艺 / 腾讯 / 优酷等平台。

### 新增

* **弹幕下载**：番剧库每部番多了「下载弹幕」按钮，按集号从 B 站抓弹幕，存到视频旁边。
  * **命名遵守播放器/媒体服务器通用规范**：视频同目录，文件名与视频一致，只换扩展名 ——
    `第54集.mp4` → `第54集.xml`（B 站原生）/ `第54集.ass`（可压进视频）。
    早期版本写成 `第54集.danmaku.ass`，飞牛影视/Kodi/Plex/Jellyfin 都不认，已改掉；
    写新文件时会顺手删掉旧的 `.danmaku.ass` 残留。
  * 识别端同步支持规范的全部形态：扩展名 `.xml`/`.ass`/`.ssa`/`.json`/`.txt`（`.srt` 不算弹幕），
    命名「主名 + 可选后缀 + 扩展名」（`第54集.zh.ass`、`第54集_弹幕.xml`），
    位置支持视频同目录或 `弹幕`/`Danmu`/`danmu`/`Danmaku`/`danmaku`/`subtitles`/`Subs` 子目录。
  * 因为弹幕与字幕现在可能同名（都是 `第54集.ass`），「有没有字幕」改为**读内容**判断：
    XML 含 `<d p=`、ASS 含 `Style: Danmaku` 就归为弹幕，不再污染字幕计数与字幕列表。
  * 支持整集抓取：走分段接口（`seg.so`）逐段取，长番也能拿全，最后按时间排序；
    分段接口不可用时退回老接口（`list.so`）。
  * 两种格式：「设置 → 下载后处理 → 弹幕保存格式」可选 `XML`（播放器通用）、
    `ASS`（可直接压进视频）、`both`。ASS 里滚动弹幕用 `\move`、顶部/底部用 `\an8`/`\an2`，
    颜色按 ASS 的 BBGGRR 转换。
  * 匹配逻辑：番剧名 → 搜 B 站季 → 按集号对本地已下载的集数，覆盖集数最多的那个季胜出；
    对不上的集（B 站没有）跳过并在结果里报告。
  * **进度显示**：整集批量是前端逐集调 `/api/danmaku/episode` 的，右下角「后台作业」
    会显示 `第N集（k/总数）` 和进度条，按钮上也有 `k/总数` 计数。
    单集失败只记一笔、不中断整批（网络抖一下不会让整批停住）。
  * **日志**：每存一集写一行 `弹幕 <番名> 第N集：<条数> 条 → <文件名>`，
    批量结束再写一行汇总，「系统日志」里能直接看到进度。
  * 新增接口 `/api/danmaku/providers`、`/api/danmaku/preview`、`/api/danmaku/episode`、
    `/api/danmaku/service/test`、`/api/danmaku/download`（后者是服务端批量，供 API 调用）。
  * 新增单测 `source/tools/test_danmaku.py`（38 项：XML 解析 / protobuf 解析 / 两种输出 /
    落盘 / 外部服务格式与标题匹配），已加入 CI；selftest 增加 2 项接口断言（47 → 49）。
* **支持外部弹幕服务**：设置里新增「外部弹幕服务地址」，填 [danmu_api](https://github.com/huangxd-/danmu_api)
  之类的弹弹play 兼容服务后，一次覆盖爱奇艺 / 腾讯 / 优酷 / 芒果等平台。
  * 取数顺序：配了外部服务就先用它，拿不到再退回 B 站（`fetch_for_episode`），
    所以配错了也不会比只开 B 站更差。
  * 外部服务的番名标题带装饰（`狐妖小红娘(2015)【国漫】from tencent`），
    直接比相似度只有 0.43；这里先清掉年份/分类/`from xx` 再比，能到 1.00，
    并从后缀里抽出真实平台名写进日志。
  * 服务端返回的番剧排序不可靠（实测「狐妖小红娘」会先给「狐妖小红娘 黄风岭篇」），
    所以改成自己按番名相似度排序 + 集号校验（≥0.6 才用）。
  * 设置页该字段带「测试连接」按钮，直接报延迟与候选数。
  * 实测（本地起 danmu_api，源=腾讯）：正确选中 `狐妖小红娘(2015)【国漫】from tencent` 第 1 集，
    取到 9446 条（同集 B 站 2350 条）。

### 说明

* 只有 B 站能自动抓。实测结论：
  * 爱奇艺：老的 `cmts.iqiyi.com/bullet/...` 接口已下线，各种路径拼法都返回 404，
    现有接口要登录态和签名；
  * 腾讯视频：`dm.video.qq.com/barrage/...` 需要 11 位 vid，而腾讯搜索页是前端渲染的，
    静态拿不到 vid；
  * 优酷：同样要 mtop 签名。
  `source/core/danmaku.py` 里的 `PROVIDERS` 留了注册位，哪家恢复公开接口时加个函数就能接上。

## [3.2.0] - 2026-10-24

这一版把「整理、去重、删除」补齐成了完整的库管理，任务页加了速度曲线与剩余时间，
下载失败的重试机制也修了；三份发行版（便携 / 桌面 / Docker）同步重建并发布。

### 新增

* **整部删除**、**去重**、**整理时按已有目录反推季**、**速度折线图 + 剩余时间**、**粘贴分篇表**、
  **解析失败自动重试** —— 详见下面各条。

### 构建

* **三种发行版同步重建**（便携 / 桌面 / Docker），此前三份产物都停在 10-18，落后源码 6 天。
  * **便携版**：`python/build-portable.ps1` 之前还是按**旧的扁平目录**写的 —— 它去仓库根找
    `core/`、`web/`、`data/_pwt`，而现在是 `source/` 与 `python/data/_pwt`，结果只打进去 8 个文件。
    另外脚本把 Python 的 `"""docstring"""` 放在 `param()` 前面，PowerShell 把那段当表达式，
    `-NoKernel` / `-NoZip` 全部失效并报 `param 不是 cmdlet`（`desktop/build.ps1` 里早写过这个坑）。
    现已改为从 `source/` 取代码、从 `python/data/_pwt` 取内核、输出到 `python/dist/`，
    并把 `param()` 挪到第一条语句。产物 702 MB / 524 文件，zip 298 MB。
  * **桌面版**：PyInstaller → dotnet 宿主 → NSIS 三步全部重跑，安装包 342 MB。
  * **Docker 版**：先按「旧镜像上覆盖代码层」出过一个版本（依赖清单与镜像逐行一致，几十秒完成），
    之后又用镜像加速**完整重建了一遍**，验证整条链路可用：
    `APT_MIRROR=mirrors.ustc.edu.cn` + `PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple`
    + `NPM_REGISTRY` / `NODE_DOWNLOAD_HOST` / `PLAYWRIGHT_DOWNLOAD_HOST` 走 npmmirror，
    全程约 4 分钟（apt 58s、Node 3s、Chromium 21s、pip 72s），不加速时 apt 只有 35 KB/s。
    坑：**pypi 清华源对容器返回 403**，pip 会报「Could not find a version that satisfies Flask>=3.0」，
    看起来像依赖不存在，换阿里云/腾讯云即可。
    镜像内 ffmpeg 7.1.5 + Node 22.11.0 + Chromium 156 齐全，
    `/api/meta`、`/api/library/dedup/plan`、首页速度面板都验证通过；归档 678 MB，含 `3.1.0` 与 `latest` 两个标签。
  * `docker/dist/README.md` 里「构建上下文是项目根」的说法是旧的，改为 `source/`。

### 新增

* **番剧自动整理**：番剧库页面新增「自动整理」，把已经下好的文件按当前命名方案
  重新归档。适用场景：从「简洁」规则换成 Jellyfin 的 `Season 01` 结构、
  文件堆在下载根目录、文件名带着 `[字幕组]`/`[1080p]` 标签。
  * 先出计划再执行，逐条列出「源路径 → 目标路径」以及跳过原因
  * 只移动和改名，**不删除任何文件**；单条失败不中断整批
  * 同一集多份时体积大的保留标准名，其余加 ` (2)`；目标已存在时自动加序号
  * 外挂字幕跟随改名（`第04集.zh.ass` → `示例番剧 S01E04.zh.ass`）
  * `.tmp` 与未完成的 `.part` 整目录跳过；搬空的目录顺带清理
  * 整理后同步更新下载历史里的路径，番剧库不出现幽灵记录
  * `simple` / `anime` 这类不体现季号的方案，遇到非默认季会保留一层 `Season` 目录，
    避免把两季压成同一集
* 新增接口 `POST /api/library/organize/plan`（只看不动）与
  `POST /api/library/organize/apply`（执行；服务端重算计划，不接受前端传路径）。
* **集数校验（B 站）**：两个入口 —— 番剧库每部番的「校验集数」核对**已下载**是否齐全；
  检索页剧集面板的「校验集数」核对**这个源给出的剧集**是否给全（下载前先看一眼）。
  * B 站两个接口：搜索需要 wbi 签名（`img_key`/`sub_key` 每天轮换，现取现算并缓存 1 小时），
    详情免签名，两者都不需要登录。
  * 搜索会从全名退化成分词/前几字，因为**精确全名反而可能搜不到**
    （实测「狐妖小红娘」0 条，而「狐妖」「小红娘」都能命中）；再按标题相似度排序。
  * 低于 50% 的相似度判定为「名字对不上」，返回最接近的候选让用户手动换；
    不会拿错番的集数当基准。
  * 比对区间取 `1..total`：`total` 是官方正片集数，而 `episodes` 可能更多
    （总集篇，或后几集标题写成「总集篇（一）」导致编号解析不出来）。
  * 本地没有文件时不再输出「缺 1..N」，只展示官方信息。
  * 只覆盖 B 站上架的番；没上架会明确说「没有搜到」，不会假装一致。
  * 新增接口 `POST /api/library/bili/check`。

* **局域网访问**：另一台电脑（或手机）用浏览器打开同一台机器上的服务，
  看到的就是同一份源、任务和下载历史（同一个服务，不是同步），进度实时。
  * 设置页新增「远程访问」面板：显示当前监听状态、可访问地址（默认路由那块网卡标「推荐」）、
    一键在「允许局域网访问 / 仅本机」之间切换，地址可一键复制。
  * 新增可选的**访问令牌**：设了之后本机以外的请求必须带对令牌，
    第一次用 `?token=xxx` 打开会种 30 天 cookie，之后地址栏里的令牌会被自动擦掉。
    不设令牌时同网络内任何设备都能操作（包括删文件），面板里会明确提示这一点。
  * 新增接口 `GET /api/system/network`（监听状态、局域网地址、令牌开关）。
* **「无法解析视频地址」的排查与修复**：这行报错原来什么原因都不说，任务也就直接判死。
  * 解析拿到空结果时**自动重试 3 次**（间隔 3s、6s），重试期间任务消息会显示进度。
    实测过同一集失败后过几分钟再解析就正常 —— 那是源站限流/抖动，不该当成永久失败。
  * 错误信息按原因分开：源站限流（重试 3 次仍为空）/ 源站数据缺失 / 源信息丢失。
  * **修了一个更隐蔽的 bug**：重试所需的 `episode_url`、`source_id`、`anime_url` 以前只存在
    内存里，服务重启后 `retry()` 拿不到 → 新任务既没源也没地址 → 一直卡在「准备下载」。
    现在这三项落库（`tasks` 表自动加列，老库无需处理），并且空地址会明确报错而不是静默返回。
  * 解析逻辑抽成 `_resolve_video()`，配 6 条分支单测（空→空→成功、一直空、一直异常、
    剧集地址本身就是 m3u8、源没给地址、meta 已有地址）。
  * 实测：之前失败的 第13/14 集重新提交后**下载完成**，第15/24/29/30/31 集正常排队下载。
* **下载速度曲线 + 预估剩余时间**：任务页新增「下载速度」面板。
  * 每秒采样一次，保留最近 60 个点画成**折线图**：折线下方渐变填充、25%/50%/75% 三条网格线、
    最新点用圆点高亮，左上角标峰值。
  * 汇总剩余时间 = 未完成任务的剩余字节 / 45 秒窗口实测的字节速率，显示「剩 X · 预计 Y」。
  * 每行任务也显示自己的剩余时间，放在百分比旁边（`剩 1:05 · 89%`），用紧凑格式避免折行。
  * 估算改用**进度速率的最小二乘斜率**，修掉三个把时间算飞的原因：
      * 后端 `total_bytes` 是按码率估的，实测出现「已下载 121 MB、total 只有 98 MB」，不能用来算剩余；
      * 后端瞬时 `speed` 抖动极大，退回它会把 6 分钟算成 1 小时 39 分 —— 现在宁可**不显示**；
      * 首尾两点相减对阶梯式进度太敏感（单元测试里 27 秒误差），最小二乘后降到 1–2 秒。
  * 只有 2 个采样点时用两点定斜率 —— 后台标签页被浏览器把定时器压到每分钟一次，
    原来的「至少 3 个点」会直接失效。
  * 新增 `rateFromSamples` / `taskEtaSecondsSmoothed` / `fmtEta` / `fmtEtaShort`，
    删掉不再使用的 `taskEtaSeconds`。
  * 实测（前台 2.5 秒轮询）：页面 2:00 vs 实测 1:43、21:51 vs 24:40，误差约 15%。
* **删除整部番**：番剧库每部番卡片新增垃圾桶按钮，两种删法 ——
  「只删记录」（清条目 + 下载历史 + 任务，文件留着）与「连文件一起删」（删整个文件夹）。
  点了就执行，不做二次确认。
  * 有正在下载/排队/暂停的任务时拒绝删除，避免删到一半还在写。
  * 只允许删下载目录下的一级子目录，`..`、二级路径都会被拒。
  * 顺手清掉 `_重复/<番名>/` 里的回收文件。
  * 新增接口 `POST /api/library/delete-anime` 与数据库方法
    `delete_history_anime` / `delete_tasks_anime`。
* **去重**：番剧库工具栏新增「去重」，找出同一部番同一集的多份文件。
  * 判定看「番名 + 集号」，所以 `第29集.mp4` / `第29集 (2).mp4` / `第29集.mkv` 都算一组。
  * 留体积最大的那份；体积相同时留已归档进季目录的。
  * 点「删除重复」直接删除，不做二次确认。
  * 设置里新增「整理后自动去重」（默认开），整理完顺手删一次。
  * 新增接口 `POST /api/library/dedup/plan` 与 `/apply`。
* **整理不再压平已分好的目录**：自动整理拿不到分季规则时，改为从现有子目录反推 ——
  取每层子目录的最小集号，相邻差值就是上一季的集数。这样重复点「自动整理」不会把
  `番名/下沙篇/` 拆散回 `番名/第NN集.mp4`（这个坑我自己踩了一次，把 122 个文件压平了再恢复）。
  另外 `_重复/` 已加入整理时的跳过名单，不会被当成一部番。
* **按季整理**：番剧库工具栏新增「按季整理」，把一部番的连续集号拆进 `Season 01`/`Season 02`。
  * 季边界可以手填「每季集数」（`100,43` = 1–100、101–143），也可以点「自动爬取」问 B 站。
  * 自动爬取读番剧详情里的 `seasons`（同系列所有季），逐条补 `total`；
    按标题过滤掉配音版/总集篇，并且只保留标题以主篇名开头的条目 ——
    否则「鬼灭学园物语」「交响音乐会」会被当成两季。
  * B 站自己没分季的番（如狐妖小红娘）会明确说「只有 1 季，拆不了」，不瞎猜边界。
  * 季目录可以起名字：填 `下沙篇:13,王权篇:14` 就生成 `番名/下沙篇/…`，不再统一叫 `Season 01`。
    自动爬取也会用 B 站给的季标题当目录名（会去掉番名前缀）。
  * 「从网页粘贴分篇表」：B 站没分季的番（如狐妖小红娘），把萌娘百科/豆瓣的分篇文字
    整段贴进面板，程序解析成「篇名:集数」并填入。认「《篇名》……共 N 话」和「篇名 N」两种写法，
    剧场版/总集篇这类单集特典自动跳过（判据：该行提到剧场版/总集篇且集数 ≤ 3）。
    新增接口 `POST /api/library/organize/parse-arcs`。
  * 说明：萌娘百科无法从程序直接抓 —— 页面 403（Cloudflare）、`action=parse` 返回
    `action-notallowed`（不开放匿名 API）、镜像与程序内置 Chromium 同样过不去。
  * 第 1 季也会建 `Season 01` 目录，避免同一部番有的季在子目录、有的散在根目录。
  * 只移动和改名，不删除文件；重复执行幂等。
  * 新增接口 `POST /api/library/organize/suggest`；`/organize/plan` 与 `/organize/apply`
    增加 `season_rules` 参数。

## [3.1.0] - 2026-10-17

三种交付形态：**Docker 版 / Python 版 / Windows 桌面版**（共用一份源码）。

### 新增

* **桌面版**：System WebView 方案 —— C# 宿主调用系统自带的 WebView2 渲染界面，
  **不打包任何浏览器内核**（省约 540 MB）；关窗口即结束后端进程树。
* **NSIS 安装包**：可装到 `C:\Program Files`（提权），或指定任意目录；
  带卸载程序、公共桌面/开始菜单快捷方式、注册到「应用和功能」。
* **应用图标**：`desktop/make_icon.py` 用 PIL 生成多尺寸 `app.ico`（16~256），
  同时用于宿主 exe、后端 exe、安装包与运行期窗口。
* **Python 版 Linux 支持**：`python/启动.sh` / `停止.sh`，
  在 `python:3.12-slim` 容器里实测通过（检索→解析 1180 集→下载）。
* 广告体检两条通道：时长对比（众数基准）+ 画面文字（RapidOCR），跑完自动排序。
* 单实例保护：重复启动会提示「已经在运行」，不再抢同一个日志文件。

### 修复

* `web/routes/ads.py` 定位 `tools/` 的目录层级算错（`web/routes_api.py` 拆成
  `web/routes/*.py` 时漏改），导致文字广告体检报
  `No module named 'ad_detect'`。改用 `config.ROOT_DIR` 这个单一真源。
* `config.download_dir()` / `temp_dir()` 只会 `makedirs`，路径不可写时直接抛
  `PermissionError` 把程序带崩。改成「创建 + 真实写入探测」，失败退到备用目录并告警。
* `clear_logs()` 只清内存环形缓冲、不清磁盘文件（恢复出厂设置后旧日志仍在）。
* 日志疯长：`urllib3` 对每个跳过证书校验的请求打 `InsecureRequestWarning`，
  实测一天能写 750 MB，把真正的错误埋掉。已静音。
* `python/launcher.ps1` 有 11 行注释漏了 `#`，整个脚本语法错误 —— 即
  「双击 启动.bat」这条推荐入口之前根本跑不起来。
* Docker：移除 Dockerfile 里写死的 `AD_TEMP_DIR`，让临时目录正确跟随
  `AD_DOWNLOAD_DIR`（否则自定义挂载时分会写到不存在的路径）。
* Docker：ffmpeg 转封装前补 `ensure_parent_dir()`（输出目录不存在时直接失败）。
* NSIS：安装包不再把运行期 `data/`、`webview2/` 打进去
  （会把开发机配置带给用户，且 SQLite 被占用时构建直接失败）。
* 桌面版数据目录三级回退（`%LOCALAPPDATA%` → `%APPDATA%` → `%TEMP%` → 程序目录），
  `%LOCALAPPDATA%` 不可写时不再 Fatal 退出。
* WebView2 的 `UserDataFolder` 跟随已解析的数据目录（否则窗口闪一下就关）。

### 变更

* 目录重组：根目录只剩 `source/` + `docker/` + `python/` + `desktop/`。
  运行期数据收进 `python/`，构建产物各回自己版本的 `dist/`。
* 新增 Linux 启动脚本；`settings.json` 里存的是绝对路径，重组时已同步迁移。

## [3.0.0] - 2026-10-13

* 代码拆分为 `core/ web/routes/ sources/ tools/` 与前端 `static/js/app/`，补注释。
* 剧集面板竖向排列 + 预览图；在线预览播放。
* 深色模式 / 配色 / 背景图 / 标题 / 动效等外观设置。
* 首次使用免责声明；「恢复出厂设置」。

## [2.x]

* 多源聚合检索（MacCMS / 通用选择器 / JSON 接口 / JSON 订阅 / anime1）。
* HLS 分片并发下载 + AES-128 解密 + ffmpeg 转封装 mp4。
* 字幕下载（assrt / opensubtitles 等）。
* 浏览器取流（Playwright + Node 执行站点 JS）。

## [1.0.0]

* 初版：单源检索与下载。
