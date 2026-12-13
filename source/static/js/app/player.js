/* ============================================================
   动漫下载机 · 播放器接入层
   ------------------------------------------------------------
   MoPlayer（media.js）负责控制条 / 快捷键 / 弹幕 / 字幕 / 连播，
   这里只做三件事：
     1. 把在线剧集与本地文件都整理成同一种 playlist；
     2. 在线地址解析（/api/video/resolve）交给 MoPlayer 的 resolver；
     3. 保持原有函数名（openPlayer / openLocalPlayer / closePlayer）与
        #preview-video、#player-video、#player-mask 这些 DOM 钩子不变，
        事件层与以前的调用点都不用改。

   播放诊断（浏览器 Console）：
     playerDiag()  —— 当前状态与 hls 轨迹
     playerRetry() —— 重新加载当前这一集
   ============================================================ */

const playerState = {
  hls: null,
  url: '',
  events: [],
  index: -1,
  player: null,
  local: null,
};

function playerLog(name, extra) {
  playerState.events.push(extra ? name + ' ' + extra : name);
  if (playerState.events.length > 80) playerState.events.shift();
}

function playerDiag() {
  const video = $('#preview-video');
  const info = {
    解析到的地址: playerState.url || '(还没有)',
    播放器: playerState.player ? '已创建' : '未创建',
    清晰度档位: playerState.player ? playerState.player.quality.length : 0,
    当前档位: playerState.player && playerState.player.hls ? playerState.player.hls.currentLevel : null,
    弹窗显示中: (() => {
      const m = document.getElementById('player-modal');
      return m ? (m.classList.contains('show') ? '是' : '否') : 'N/A';
    })(),
    video_readyState: video ? video.readyState : 'N/A',
    video_networkState: video ? video.networkState : 'N/A',
    video_currentTime: video ? Number(video.currentTime.toFixed(2)) : 'N/A',
    video_duration: video && isFinite(video.duration)
      ? Number(video.duration.toFixed(1)) : String(video && video.duration),
    video_error: video && video.error ? video.error.code + ': ' + video.error.message : '无',
    最新画面尺寸: video ? video.videoWidth + 'x' + video.videoHeight : 'N/A',
    事件轨迹: playerState.events.slice(-14),
  };
  if (console.table) console.table(info);
  else console.log(info);
  return info;
}

window.playerDiag = playerDiag;
window.playerState = playerState;

/* ---------------------------------------------------------- 在线播放 */

function onlinePlaylist() {
  const anime = state.currentAnime;
  const episodes = state.episodes || [];
  return episodes.map((ep, index) => ({
    title: ep.name || ('第' + (index + 1) + '集'),
    key: 'online:' + (anime && anime.source_id ? anime.source_id : '') + ':' + (ep.url || index),
    remote: {
      source_id: anime ? anime.source_id : '',
      episode_url: ep.url,
      anime_url: anime ? anime.url : '',
    },
  }));
}

function ensureOnlinePlayer() {
  if (playerState.player) return playerState.player;
  const modal = document.getElementById('player-modal');
  const runner = new MoPlayer({
    video: document.getElementById('preview-video'),
    shell: modal ? modal.querySelector('.player-wrap') : document.getElementById('preview-video').parentElement,
    controls: document.getElementById('preview-controls'),
    mask: document.getElementById('player-mask'),
    maskLabel: document.getElementById('player-mask-text'),
    danmaku: document.getElementById('preview-danmaku'),
    kind: 'remote',
    onTitle: function (title) {
      const node = document.getElementById('player-title');
      const anime = state.currentAnime;
      if (node) node.textContent = (anime && anime.name ? anime.name + ' · ' : '') + title;
    },
  });
  runner.resolver = async function (item) {
    const remote = item.remote || {};
    const resp = await api('/api/video/resolve', 'POST', {
      source_id: remote.source_id,
      episode_url: remote.episode_url,
      anime_url: remote.anime_url,
    });
    if (!resp.ok) throw new Error(resp.error || '解析播放地址失败');
    playerState.url = resp.data.url;
    playerLog('解析成功', resp.data.url.slice(0, 50));
    const info = document.getElementById('player-info');
    if (info) {
      info.innerHTML = '<i class="bi bi-link-45deg"></i>'
        + '<span class="mono" style="word-break:break-all">' + esc(resp.data.url.slice(0, 160)) + '</span>';
    }
    return { url: resp.data.url };
  };
  playerState.player = runner;
  return runner;
}

async function openPlayer(index) {
  const anime = state.currentAnime;
  if (!anime) return;
  playerState.index = index;
  playerState.url = '';
  playerState.events = [];
  playerLog('openPlayer', '第' + (index + 1) + '集');
  const title = document.getElementById('player-title');
  const source = document.getElementById('player-source');
  const info = document.getElementById('player-info');
  if (title) title.textContent = anime.name + ' · ' + ((state.episodes[index] || {}).name || '');
  if (source) source.textContent = anime.source || '';
  if (info) info.innerHTML = '';

  enterWatchMode();
  getModal('player-modal').show();
  const runner = ensureOnlinePlayer();
  await runner.loadRemote({
    playlist: onlinePlaylist(),
    index: index,
    resolve: runner.resolver,
  });
  playerState.hls = runner.hls;
}

function playerRetry() {
  if (!playerState.player || playerState.index < 0) return;
  openPlayer(playerState.index);
}

window.playerRetry = playerRetry;

/* ---------------------------------------------------------- 本地播放 */

function localPlaylistFor(path) {
  const episodes = [];
  const items = state.libraryItems || [];
  for (let a = 0; a < items.length; a += 1) {
    const list = items[a].episodes || [];
    for (let i = 0; i < list.length; i += 1) {
      const ep = list[i];
      if ((ep.path || '') === path) {
        for (let j = 0; j < list.length; j += 1) {
          const entry = list[j];
          if (!entry.path || entry.exists === false) continue;
          episodes.push({
            title: entry.episode_name || entry.name || fileStem(entry.path),
            path: entry.path,
            key: 'local:' + entry.path,
            src: '/api/media/stream?path=' + encodeURIComponent(entry.path),
          });
        }
        return { playlist: episodes, index: episodes.findIndex(function (e) { return e.path === path; }) };
      }
    }
  }
  return {
    playlist: [{ title: fileStem(path), path: path, key: 'local:' + path,
      src: '/api/media/stream?path=' + encodeURIComponent(path) }],
    index: 0,
  };
}

function fileStem(path) {
  const name = String(path || '').split(/[\\/]/).pop() || '预览';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function ensureLocalPlayer() {
  if (playerState.local) return playerState.local;
  const runner = new MoPlayer({
    video: document.getElementById('player-video'),
    shell: document.getElementById('local-player-shell'),
    controls: document.getElementById('local-controls'),
    danmaku: document.getElementById('local-danmaku'),
    kind: 'local',
    onTitle: function (title) {
      const node = document.getElementById('local-player-title');
      if (node) node.textContent = title || '预览';
    },
  });
  playerState.local = runner;
  return runner;
}

async function openLocalPlayer(path, name, options) {
  if (!path) return;
  const prepared = options && options.playlist
    ? { playlist: options.playlist, index: options.index || 0 }
    : localPlaylistFor(path);
  const title = document.getElementById('local-player-title');
  const meta = document.getElementById('local-player-meta');
  if (title) title.textContent = name || fileStem(path);
  if (meta) meta.textContent = prepared.playlist.length > 1
    ? (prepared.index + 1) + ' / ' + prepared.playlist.length + ' 集'
    : '';
  enterWatchMode();
  getModal('modal-player').show();
  const runner = ensureLocalPlayer();
  await runner.loadLocal({ playlist: prepared.playlist, index: prepared.index });
}

function destroyPlayer() {
  if (playerState.player) playerState.player.destroy();
  playerState.hls = null;
  document.body.classList.remove('is-watching');
  // 弹窗隐藏时 Bootstrap 会给它加 aria-hidden；若焦点还在弹窗内，浏览器会报
  // 「Blocked aria-hidden on an element because its descendant retained focus」。
  try {
    const modal = document.getElementById('player-modal');
    const active = document.activeElement;
    if (modal && active && modal.contains(active) && typeof active.blur === 'function') active.blur();
  } catch (err) { /* 忽略 */ }
}

function destroyPlayerForNewVideo() {
  // 换一集时保留弹窗焦点，只释放旧的 hls / 媒体源
  if (playerState.player) {
    if (playerState.player.hls) {
      try { playerState.player.hls.destroy(); } catch (err) { /* 忽略 */ }
      playerState.player.hls = null;
    }
  }
}

function closePlayer() {
  destroyPlayer();
  playerMask(false);
}

function playerMask(show, text) {
  const mask = document.getElementById('player-mask');
  if (!mask) return;
  mask.style.display = show ? '' : 'none';
  const label = document.getElementById('player-mask-text');
  if (text !== undefined && label) {
    label.textContent = text;
    playerLog('遮罩:' + text);
  }
}

/* ---------------------------------------------------------- 本地弹窗按钮 */
function bindPlayerChrome() {
  const reveal = document.getElementById('btn-local-reveal');
  if (reveal) {
    reveal.addEventListener('click', async function () {
      const player = playerState.local;
      const item = player && player.playlist ? player.playlist[player.index] : null;
      if (!item || !item.path) { toastWarn('还不知道要定位哪个文件'); return; }
      const resp = await api('/api/fs/reveal', 'POST', { path: item.path });
      if (resp.ok) toastOk('已在文件管理器中定位'); else toastErr(resp.error);
    });
  }
  const modal = document.getElementById('modal-player');
  if (modal) {
    modal.addEventListener('hidden.bs.modal', function () {
      if (playerState.local) playerState.local.destroy();
      document.body.classList.remove('is-watching');
    });
  }
}

/* 看视频时把音频播放条收起来：两个浮层叠在一起既挡画面也容易误点 */
function enterWatchMode() {
  document.body.classList.add('is-watching');
  const player = window.moAudio;
  if (player && player.audio && !player.audio.paused) player.audio.pause();
}

// 前端检查脚本会用最小 DOM 桩跑这些文件，桩里没有 getElementById；
// 这种情况下只注册、不执行，避免一行初始化把「boot 注册」检查带崩。
if (document.readyState === 'loading' || typeof document.getElementById !== 'function') {
  document.addEventListener('DOMContentLoaded', bindPlayerChrome);
} else {
  bindPlayerChrome();
}
