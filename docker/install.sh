#!/usr/bin/env sh
# ============================================================
#  动漫下载机 · Docker 一键部署（Linux / macOS / NAS）
#  ------------------------------------------------------------
#  默认拉发布镜像 ghcr.io/wangmou1406/moanime:3.3.0，不需要项目源码：
#
#     sh install.sh                       # 装到 ./moanime，端口 8848
#     sh install.sh --dir /opt/moanime --port 18848 \
#                   --downloads /volume1/video/anime --data /volume1/docker/moanime
#
#  想从当前源码构建（需要仓库里的 source/）：
#
#     sh install.sh --build --dir ./moanime
#
#  脚本只做四件事：检查 docker、建目录、写 .env、compose up -d，
#  然后等健康检查通过并打印访问地址。
# ============================================================
set -eu

TAG="${AD_TAG:-3.3.0}"
PORT="${AD_HOST_PORT:-8848}"
NAME="${AD_CONTAINER_NAME:-anime-downloader}"
WORK_DIR=""
DOWNLOAD_DIR=""
DATA_DIR=""
BUILD=0

usage() {
    cat <<'EOF'
用法：install.sh [选项]

  --dir <路径>        安装目录（放 .env 与默认的数据/下载目录），默认 ./moanime
  --port <端口>       宿主机端口，默认 8848
  --downloads <路径>  视频/字幕/音乐的宿主机目录，默认 <安装目录>/downloads
  --data <路径>       数据库/设置/日志的宿主机目录，默认 <安装目录>/data
  --tag <版本>        镜像标签，默认 3.3.0
  --name <容器名>     容器名，默认 anime-downloader
  --build             改为从当前仓库源码构建（需要 source/ 目录）
  -h, --help          显示这份帮助
EOF
}

while [ $# -gt 0 ]; do
    case "$1" in
        --dir) WORK_DIR="$2"; shift 2 ;;
        --port|-p) PORT="$2"; shift 2 ;;
        --downloads|-d) DOWNLOAD_DIR="$2"; shift 2 ;;
        --data) DATA_DIR="$2"; shift 2 ;;
        --tag) TAG="$2"; shift 2 ;;
        --name) NAME="$2"; shift 2 ;;
        --build) BUILD=1; shift ;;
        -h|--help) usage; exit 0 ;;
        *) echo "未知参数：$1" >&2; usage; exit 2 ;;
    esac
done

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO_ROOT=$(dirname "$SCRIPT_DIR")

if [ -z "$WORK_DIR" ]; then
    WORK_DIR="$(pwd)/moanime"
fi
mkdir -p "$WORK_DIR"

absolute_dir() {
    mkdir -p "$1"
    (CDPATH= cd -- "$1" && pwd)
}

if [ -z "$DOWNLOAD_DIR" ]; then DOWNLOAD_DIR="$WORK_DIR/downloads"; fi
if [ -z "$DATA_DIR" ]; then DATA_DIR="$WORK_DIR/data"; fi
DOWNLOAD_DIR=$(absolute_dir "$DOWNLOAD_DIR")
DATA_DIR=$(absolute_dir "$DATA_DIR")
WORK_DIR=$(absolute_dir "$WORK_DIR")

# ------------------------------------------------------------ 环境检查
if ! command -v docker >/dev/null 2>&1; then
    echo "没有找到 docker。先安装 Docker Engine / Docker Desktop，再回来跑这个脚本。" >&2
    exit 1
fi
if docker compose version >/dev/null 2>&1; then
    COMPOSE="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE="docker-compose"
else
    echo "docker 已安装，但缺少 compose 插件（docker compose）。" >&2
    echo "Docker Desktop 自带；Linux 请装 docker-compose-plugin。" >&2
    exit 1
fi

if [ "$BUILD" -eq 1 ]; then
    if [ ! -d "$REPO_ROOT/source" ]; then
        echo "--build 需要仓库源码，但找不到 $REPO_ROOT/source。" >&2
        exit 1
    fi
    COMPOSE_FILE="$SCRIPT_DIR/docker-compose.yml"
else
    COMPOSE_FILE="$SCRIPT_DIR/compose.release.yml"
fi

# ------------------------------------------------------------ 写 .env
ENV_FILE="$WORK_DIR/.env"
{
    echo "# 由 docker/install.sh 生成；改路径/端口后重新跑一次脚本即可"
    echo "AD_TAG=$TAG"
    echo "AD_HOST_PORT=$PORT"
    echo "AD_CONTAINER_NAME=$NAME"
    echo "AD_DATA_HOST=$DATA_DIR"
    echo "AD_DOWNLOAD_HOST=$DOWNLOAD_DIR"
    echo "AD_IN_DOWNLOAD=/downloads"
    echo "AD_CONCURRENT_TASKS=3"
    echo "AD_SEGMENT_THREADS=8"
    echo "AD_LOG_LEVEL=INFO"
    echo "AD_THEME=light"
} > "$ENV_FILE"

echo "安装目录：$WORK_DIR"
echo "视频目录：$DOWNLOAD_DIR"
echo "数据目录：$DATA_DIR"
echo "镜像标签：$TAG"
echo "端口：$PORT"

# ------------------------------------------------------------ 启动
echo "正在启动容器…"
if [ "$BUILD" -eq 1 ]; then
    $COMPOSE -f "$COMPOSE_FILE" --env-file "$ENV_FILE" --project-directory "$WORK_DIR" up -d --build
else
    $COMPOSE -f "$COMPOSE_FILE" --env-file "$ENV_FILE" --project-directory "$WORK_DIR" up -d
fi

# ------------------------------------------------------------ 等健康检查
printf "等待服务就绪"
TRIES=0
STATUS="unknown"
while [ "$TRIES" -lt 60 ]; do
    STATUS=$(docker inspect -f '{{.State.Health.Status}}' "$NAME" 2>/dev/null || echo missing)
    case "$STATUS" in
        healthy) echo " 就绪"; break ;;
        unhealthy)
            echo " 失败"
            echo "最近 40 行日志："
            docker logs --tail 40 "$NAME" 2>&1 || true
            exit 1
            ;;
    esac
    TRIES=$((TRIES + 1))
    sleep 2
    printf "."
done
if [ "$STATUS" != "healthy" ]; then
    echo " 超时"
    echo "容器还没通过健康检查，用下面的命令看日志："
    echo "    docker logs -f $NAME"
    exit 1
fi

echo ""
echo "部署完成：http://localhost:$PORT"
echo "查看日志：docker logs -f $NAME"
echo "停止服务：docker compose -f \"$COMPOSE_FILE\" --env-file \"$ENV_FILE\" down"
