# ============================================================
#  动漫下载机 Anime Downloader —— Docker 镜像（精简版）
#
#  镜像内自带 ffmpeg、Node.js、playwright-core 与 Python 依赖；
#  浏览器内核不在镜像里：容器首次启动时 entrypoint 后台下载 Chrome Headless Shell
#  到挂载卷 /data/_pwt/browsers（约 120MB，之后重启复用；下载期间服务先启动）。
#
#  体积优化：
#    - 不把 source/webui/node_modules 带进构建上下文/镜像（运行时只用 static/spa 构建产物）
#    - COPY --chown 替代 chown -R /app，避免重复拷贝一整层 /app
#    - OCR 改用 opencv-python-headless（去掉 opencv-python 的 GUI/GL 大库）
#    - 浏览器改用 Playwright --only-shell 的 Chrome Headless Shell，且不在构建期烘焙进镜像
#    - Noto CJK 只保留 Regular 字体；Node 删除 npm/include/lib 等构建期文件
#
#  构建（上下文必须是 source/，与 docker/README 一致）：
#    docker build -f docker/Dockerfile -t anime-downloader:latest source
#  运行后访问 http://localhost:8848
# ============================================================
FROM python:3.12-slim

LABEL org.opencontainers.image.title="Anime Downloader" \
      org.opencontainers.image.description="动漫下载机：多源聚合检索 + m3u8 转封装 mp4 + 字幕下载 + 广告体检（内置 ffmpeg；浏览器内核首次启动按需下载）" \
      org.opencontainers.image.source="https://github.com/196632094/XiaoMoAnime"

ARG NODE_VERSION=22.11.0
ARG PLAYWRIGHT_VERSION=1.64.1

# 国内加速（均可选，默认走官方源；构建时用 --build-arg 覆盖）：
#   APT_MIRROR          apt 镜像域名（不含协议、不含 /debian 路径），如 mirrors.ustc.edu.cn
#   PIP_INDEX_URL       pip 源，如 https://mirrors.aliyun.com/pypi/simple
#   NPM_REGISTRY        npm registry，如 https://registry.npmmirror.com
#   NODE_DOWNLOAD_HOST  nodejs.org 的镜像，如 https://cdn.npmmirror.com/binaries/node
ARG APT_MIRROR=
ARG PIP_INDEX_URL=
ARG NPM_REGISTRY=
ARG NODE_DOWNLOAD_HOST=

ENV DEBIAN_FRONTEND=noninteractive \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1 \
    LANG=C.UTF-8

# ---------------------------------------------------------------- 系统依赖
# ffmpeg             : HLS 分片转封装 mp4（核心依赖，打进镜像）
# p7zip-full         : 解压 assrt 的整季 rar 字幕包
# curl / ca-certs    : 健康检查、HTTPS（运行时下载浏览器内核也依赖 ca-certificates）
# xz-utils           : 解压 node 的 .tar.xz
# libgomp1           : onnxruntime（文字广告体检的 OCR）依赖
# libglib2.0-0       : Chromium / opencv-headless 依赖
# fonts-noto-cjk     : 浏览器渲染中文（只保留 NotoSansCJK-Regular.ttc，删掉 Serif/Bold 等约 70MB）
# libgbm1 等         : Chrome Headless Shell 的运行库（libgbm1 会带入 mesa/LLVM，headless 也需要）
#
# 注意：不再安装 libgl1（opencv-python-headless 无 GUI/GL 依赖）；ffmpeg 自身仍依赖 libGL。
RUN if [ -n "$APT_MIRROR" ]; then \
      sed -i "s|deb.debian.org|${APT_MIRROR}|g; s|security.debian.org|${APT_MIRROR}/debian-security|g" \
        /etc/apt/sources.list.d/debian.sources /etc/apt/sources.list 2>/dev/null || true; \
    fi \
 && apt-get update \
 && apt-get install -y --no-install-recommends \
      ffmpeg \
      p7zip-full \
      curl \
      ca-certificates \
      xz-utils \
      libgomp1 \
      libglib2.0-0 \
      fonts-noto-cjk \
      fonts-liberation \
      libnss3 \
      libatk1.0-0 \
      libatk-bridge2.0-0 \
      libcups2 \
      libdrm2 \
      libxkbcommon0 \
      libxcomposite1 \
      libxdamage1 \
      libxfixes3 \
      libxrandr2 \
      libgbm1 \
      libpango-1.0-0 \
      libcairo2 \
      libasound2 \
      libatspi2.0-0 \
 && rm -rf /var/lib/apt/lists/* \
 && find /usr/share/fonts/opentype/noto -type f ! -name "NotoSansCJK-Regular.ttc" -delete

# ---------------------------------------------------------------- 内置内核
# Node 与 playwright-core 在镜像里；浏览器内核放 /data/_pwt/browsers（挂载卷，不放 data 外被卷遮住）
ENV AD_BUNDLED_DIR=/opt/pwt \
    AD_BROWSERS_DIR=/data/_pwt/browsers \
    PLAYWRIGHT_BROWSERS_PATH=/data/_pwt/browsers \
    AD_BROWSER_AUTO_DOWNLOAD=1

# Node.js 运行时 + playwright-core（合并同一 RUN：安装后删除 npm/include/lib，避免留在前面层）
ENV PATH=/opt/pwt/node/bin:$PATH \
    AD_PLAYWRIGHT_DIR=/opt/pwt/node_modules/playwright-core

RUN set -eux; \
    mkdir -p /opt/pwt/node; \
    curl -fsSL "${NODE_DOWNLOAD_HOST:-https://nodejs.org/dist}/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-x64.tar.xz" \
      | tar -xJ --strip-components=1 -C /opt/pwt/node; \
    /opt/pwt/node/bin/node --version; \
    cd /opt/pwt; \
    /opt/pwt/node/bin/npm init -y >/dev/null 2>&1; \
    /opt/pwt/node/bin/npm install --no-audit --no-fund \
      --registry="${NPM_REGISTRY:-https://registry.npmjs.org}" \
      "playwright-core@${PLAYWRIGHT_VERSION}"; \
    rm -rf /root/.npm /tmp/playwright*; \
    rm -rf /opt/pwt/node/include /opt/pwt/node/share /opt/pwt/node/lib; \
    rm -f /opt/pwt/node/README.md /opt/pwt/node/LICENSE /opt/pwt/node/CHANGELOG.md; \
    rm -f /opt/pwt/node/bin/npm /opt/pwt/node/bin/npx /opt/pwt/node/bin/corepack; \
    test -f /opt/pwt/node_modules/playwright-core/cli.js; \
    /opt/pwt/node/bin/node --version; \
    chmod -R a+rX /opt/pwt

# ---------------------------------------------------------------- Python 依赖
# OCR 依赖 rapidocr-onnxruntime；其元数据会拉 opencv-python（带 GUI/GL 大库）。
# Docker 镜像里改用 opencv-python-headless，并显式安装 rapidocr 其余依赖后 --no-deps 安装 rapidocr。
WORKDIR /app
COPY requirements.txt /app/requirements.txt
RUN set -eux; \
    if [ -n "$PIP_INDEX_URL" ]; then pipopt="--index-url $PIP_INDEX_URL"; else pipopt=""; fi; \
    grep -v "^rapidocr-onnxruntime" /app/requirements.txt > /tmp/req-base.txt; \
    pip install --no-cache-dir $pipopt -r /tmp/req-base.txt \
      "opencv-python-headless>=4.5.1.48" \
      "pyclipper>=1.2.0" \
      "six>=1.15.0" \
      "Shapely!=2.0.4,>=1.7.1" \
      "PyYAML" \
      "Pillow" \
      "onnxruntime>=1.7.0" \
      "tqdm"; \
    pip install --no-cache-dir $pipopt --no-deps "rapidocr-onnxruntime>=1.3"; \
    rm -f /tmp/req-base.txt; \
    python -c "from rapidocr_onnxruntime import RapidOCR; print('OCR import ok')"

# ---------------------------------------------------------------- 应用代码
# .dockerignore 已排除 webui/（122MB node_modules 不进镜像）、data/ downloads/ logs/ .venv/ tools/ffmpeg.exe
RUN useradd -m -u 1000 -s /bin/bash anime \
 && mkdir -p /data/_pwt/browsers /downloads /tmp/sniffer \
 && chown -R anime:anime /data /downloads /tmp/sniffer
COPY --chown=anime:anime . /app
COPY --chmod=755 docker-entrypoint.sh /usr/local/bin/moanime-entrypoint.sh
RUN rm -f /app/tools/ffmpeg.exe \
 && rm -rf /app/data/_pwt /app/.venv
USER anime

# ---------------------------------------------------------------- 目录与端口
ENV AD_DATA_DIR=/data \
    AD_LOG_DIR=/data/logs \
    AD_DOWNLOAD_DIR=/downloads \
    AD_SNIFFER_TMP=/tmp/sniffer \
    AD_HOST=0.0.0.0 \
    AD_PORT=8848

VOLUME ["/data", "/downloads"]
EXPOSE 8848

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8848/api/meta > /dev/null || exit 1

ENTRYPOINT ["/usr/local/bin/moanime-entrypoint.sh"]
CMD ["python", "run.py", "--host", "0.0.0.0", "--port", "8848", "--no-browser"]
