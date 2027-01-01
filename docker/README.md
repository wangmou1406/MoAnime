# Docker 版

镜像内**自带 ffmpeg、Node.js 与 playwright-core**；Chrome Headless Shell 浏览器内核在容器**首次启动时后台下载**到 `/data/_pwt/browsers`（约 120MB，之后重启复用，不烘焙进镜像），宿主机不需要装任何依赖。

## 目录里有什么

| 文件 | 作用 |
| --- | --- |
| `Dockerfile` | 镜像构建脚本：装 ffmpeg、Node、playwright-core 与 Python 依赖（浏览器内核首次启动时下载） |
| `docker-compose.yml` | 从源码构建的编排：端口、挂载、环境变量（**路径都在这里改**） |
| `compose.release.yml` | 直接用发布镜像的部署编排（安装脚本用它） |
| `install.sh` / `install.ps1` | 一键部署：建目录、写 `.env`、启动并等健康检查 |
| `.env.example` | compose 变量模板，复制成 `.env` 用 |

> `.dockerignore` 在 **`source/`**（构建上下文根目录）。Docker 只认构建上下文根目录下的
> `.dockerignore`，而上下文必须是 `source/`（那里才有 `core/ web/ static/`）。

## 一键部署（推荐）

不需要克隆仓库，脚本会拉发布镜像并建好目录：

```bash
# Linux / macOS / NAS
sh install.sh --dir /opt/moanime --port 8848 \
  --downloads /volume1/video/anime --data /volume1/docker/moanime

# Windows（Docker Desktop）
.\install.ps1 -Dir D:\moanime -Port 8848 -Downloads D:\Anime -DataDir D:\moanime-data
```

脚本参数：`--dir` 安装目录、`--port` 宿主机端口、`--downloads` 视频目录、
`--data` 数据目录、`--tag` 镜像版本、`--name` 容器名；加 `--build`（Windows 为 `-Build`）
则改为从当前仓库源码构建。

## 快速开始（从源码构建）

```bash
cd docker

# 一条命令构建并启动
docker compose up -d --build

# 打开 http://localhost:8848
```

**浏览器内核首次启动下载**：Chrome Headless Shell（约 120MB，解压后约 273MB）在容器首次启动时由 entrypoint 后台下载到 `/data/_pwt/browsers`，**同时 Web 服务先启动**（约 1–2 秒可访问）；缓存随 `/data` 卷持久化，重启/重建容器复用、不再下载。

- 默认下载源是 npmmirror（`https://cdn.npmmirror.com/binaries/playwright`），失败自动回退官方 CDN；可用 `.env` / compose environment 的 `PLAYWRIGHT_DOWNLOAD_HOST` 覆盖。
- 离线环境或自行准备内核：在数据卷的 `_pwt/browsers` 下预置 `chromium_headless_shell-*`，或设 `AD_BROWSER_AUTO_DOWNLOAD=0` 跳过自动下载。
- 浏览器下载失败不会阻止服务启动，日志会提示；浏览器取流功能在下载成功后可用。

### 国内完整加速（apt / pip / Node / npm 四层都走镜像）

这台机器实测：不加速时 apt 只有 35 KB/s，197 MB 依赖要一个半小时；换镜像后**全程约 4 分钟**。

```bash
docker build -f docker/Dockerfile \
  --build-arg APT_MIRROR=mirrors.ustc.edu.cn \
  --build-arg PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple \
  --build-arg NPM_REGISTRY=https://registry.npmmirror.com \
  --build-arg NODE_DOWNLOAD_HOST=https://cdn.npmmirror.com/binaries/node \
  -t anime-downloader:latest source
```

各层耗时参考：apt 约 70s、Node + playwright-core 约 40s、pip 约 90s、打包导出约 15–20s（浏览器内核不在构建期下载，首次启动时按需下载约 2 分钟）。

> **pip 源不要用清华**：`pypi.tuna.tsinghua.edu.cn` 对容器里的 pip 返回 **403 Forbidden**
> （实测 `urllib` 直连也是 403，换 aliyun / 腾讯云都正常）。报错长这样，很容易误判成依赖不存在：
>
> ```
> ERROR: Could not find a version that satisfies the requirement Flask>=3.0 (from versions: none)
> ```

### 镜像体积与组成

- 旧完整镜像（3.4.3 之前）：未压缩约 2875 MB（Docker 显示 3.01 GB），GHCR 压缩约 761.8 MB。
- 当前精简镜像：未压缩 **1593.8 MB**（Docker 显示 1.67 GB，约 -44.6%）；GHCR 压缩层合计 **423.1 MB**（旧 761.8 MB，约 -44.5%）。当前 GHCR `3.4.3` / `latest` 的 manifest list digest 为 `sha256:3b342aa9…`，linux/amd64 digest 为 `sha256:d4014c7d…`。
- 镜像不再包含：完整 Chromium（改首次启动下载 Chrome Headless Shell）、`webui/node_modules`（122.6MB）、opencv-python 的 GUI/GL 库、多余 Noto CJK 字体、Node 的 npm/include/lib。
- 仍保留：ffmpeg、Node + playwright-core、Chrome Headless Shell 运行库（含 libgbm1 带入的 mesa/LLVM）、OCR（opencv-python-headless + onnxruntime + rapidocr 模型）——OCR 与浏览器取流、转封装功能不变。

## 改下载路径

```bash
cp .env.example .env
# 编辑 .env：
#   AD_DOWNLOAD_HOST=/volume1/video/anime     ← NAS
#   AD_DOWNLOAD_HOST=D:/Anime                 ← Windows
docker compose up -d          # 改完必须重建容器
```

只想改容器内路径时用 `AD_IN_DOWNLOAD`。临时目录会自动跟随下载目录
（`<下载目录>/.tmp`），**不要**再单独设 `AD_TEMP_DIR`。

## 挂载

| 宿主机默认 | 容器内 | 内容 |
| --- | --- | --- |
| `../docker-data` | `/data` | 数据库、设置、日志、缩略图缓存 |
| `../downloads` | `/downloads` | 视频与字幕 |

> 相对路径是相对**本目录**（`docker/`）解析的，所以默认值写成 `../downloads`。

## ⚠️ 端口冲突

容器默认绑 **8848**。如果本地 Python 版也在跑，两个都会"启动成功"但请求会串。
同时使用时给容器换端口：

```bash
echo "AD_HOST_PORT=18848" >> .env
docker compose up -d
```

## 常用命令

```bash
docker compose config        # 看展开后的最终配置（改完路径先跑这个）
docker compose up -d --build # 构建 + 启动/更新
docker compose up -d         # 只重建容器（改 .env 后用）
docker compose logs -f       # 跟日志
docker compose ps            # 状态（含 healthy）
docker compose down          # 停止（挂卷数据不动）
```

## 离线分发

不想让对方自己构建，可以直接给镜像归档（在项目 `dist/` 下）：

```bash
docker load -i anime-downloader-3.4.3.tar
docker run -d --name anime -p 8848:8848 \
  -v /volume1/docker/anime-data:/data \
  -v /volume1/video/anime:/downloads \
  --shm-size 1gb --restart unless-stopped \
  anime-downloader:latest
```

---

## 平台与下载位置

**支持：Linux**（镜像 linux/amd64；Windows / macOS 通过 Docker Desktop 也能跑）

| 内容 | 容器内路径 | 宿主机默认位置 | 怎么改 |
| --- | --- | --- | --- |
| 下载的视频 | `/downloads/` | `<项目根>/downloads/` | `AD_DOWNLOAD_HOST` |
| 临时分片 | `/downloads/.tmp/` | 同上 | 跟随下载目录，别单独设 `AD_TEMP_DIR` |
| 数据（库/设置/日志） | `/data/` | `<项目根>/docker-data/` | `AD_DATA_HOST` |

```bash
cp .env.example .env
# 编辑 .env：AD_DOWNLOAD_HOST=/volume1/video/anime
docker compose up -d
```
