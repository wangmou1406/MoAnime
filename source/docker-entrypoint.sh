#!/bin/sh
# 首次启动后台下载 Chrome Headless Shell 到挂载卷（默认 /data/_pwt/browsers），
# 之后启动直接复用缓存；下载期间服务照常先启动，不阻塞健康检查。
set -eu
BROWSERS_DIR="${AD_BROWSERS_DIR:-/data/_pwt/browsers}"
export PLAYWRIGHT_BROWSERS_PATH="$BROWSERS_DIR"

install_browser() {
  node_cli=/opt/pwt/node_modules/playwright-core/cli.js
  if [ ! -f "$node_cli" ]; then
    echo "[moanime] 缺少 playwright-core，无法下载浏览器内核" >&2
    return 1
  fi
  mkdir -p "$BROWSERS_DIR" 2>/dev/null || {
    echo "[moanime] 无法创建浏览器缓存目录 $BROWSERS_DIR" >&2
    return 1
  }
  echo "[moanime] 首次启动：下载 Chrome Headless Shell 到 $BROWSERS_DIR（约 120MB，之后复用缓存）"
  host="${PLAYWRIGHT_DOWNLOAD_HOST:-https://cdn.npmmirror.com/binaries/playwright}"
  if ! PLAYWRIGHT_DOWNLOAD_HOST="$host" /opt/pwt/node/bin/node "$node_cli" install --only-shell chromium; then
    echo "[moanime] 镜像源下载失败，回退官方 CDN 重试…" >&2
    if ! (unset PLAYWRIGHT_DOWNLOAD_HOST; /opt/pwt/node/bin/node "$node_cli" install --only-shell chromium); then
      echo "[moanime] 浏览器内核下载失败（服务继续运行，浏览器取流暂不可用；检查网络后重启容器重试）" >&2
      return 1
    fi
  fi
  rm -rf "$BROWSERS_DIR"/ffmpeg-* /tmp/playwright* 2>/dev/null || true
  echo "[moanime] 浏览器内核下载完成"
}

if [ "${AD_BROWSER_AUTO_DOWNLOAD:-1}" != "0" ] \
   && ! find "$BROWSERS_DIR" -maxdepth 4 -type f -name chrome-headless-shell 2>/dev/null | grep -q .; then
  ( install_browser ) &
fi

exec "$@"
