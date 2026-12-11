/* 音乐下载：搜索 → 试听 → 入队，进度通过 socket 的 music_update 推进来。
   参考 Melody 的流程（先搜到条目，再取直链；取不到就明说不可下载），
   但不搬它的播放器与歌单同步——这里只做「找到、听到、存下来」三件事。
   试听是一次性的：同一首点一下暂停、再点继续，底部常驻条给出「暂停/继续 + 停止」。 */
(function () {
  let songs = [];
  let tasks = [];
  let currentSong = null;
  let renderPending = false;

  function renderTasksSoon() {
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => {
      renderPending = false;
      if (typeof views !== 'undefined' && views.musicTasks) views.musicTasks(tasks);
    });
  }

  function mergeTask(task) {
    if (!task || !task.id) return;
    const index = tasks.findIndex((item) => item.id === task.id);
    if (index >= 0) tasks[index] = Object.assign({}, tasks[index], task);
    else tasks.unshift(task);
    renderTasksSoon();
  }

  window.onMusicUpdate = mergeTask;

  window.loadMusicTasks = async function () {
    const resp = await api('/api/music/tasks');
    if (!resp || !resp.ok) return;
    tasks = (resp.data && resp.data.tasks) || [];
    if (typeof views !== 'undefined' && views.musicTasks) views.musicTasks(tasks);
  };

  async function searchMusic() {
    const input = document.querySelector('#music-keyword');
    const keyword = input ? input.value.trim() : '';
    if (!keyword) { toast('先输入歌名或歌手', 'warn'); return; }
    const button = document.querySelector('#btn-music-search');
    if (button) button.classList.add('is-busy');
    const summary = document.querySelector('#music-summary');
    if (summary) summary.textContent = '搜索中…';
    try {
      const resp = await api('/api/music/search', 'POST', { keyword: keyword, limit: 20 });
      if (!resp || !resp.ok) {
        if (summary) summary.textContent = '搜索失败';
        toast((resp && resp.error) || '搜索失败', 'err');
        return;
      }
      songs = (resp.data && resp.data.songs) || [];
      // 换一批结果时把上一首的播放状态收起来，避免按钮指着已经不在列表里的歌
      if (currentSong && !songs.some((item) => item.song_id === currentSong.song_id)) {
        stopMusic(true);
      }
      views.musicResults(songs);
      paintRows();
      if (!songs.length) toast('没有搜到「' + keyword + '」', 'warn');
    } finally {
      if (button) button.classList.remove('is-busy');
    }
  }

  // 迷你播放条必须脱离 #view-music 才能跨标签常驻：视图切走时整个 section 会 display:none，
  // 条子跟着一起消失（实测切到检索页后 getBoundingClientRect 全是 0）。挂到 body 上即可。
  function mountBar() {
    const bar = document.querySelector('#music-now');
    if (bar && bar.parentElement !== document.body) document.body.appendChild(bar);
  }

  function audioEl() {
    return document.querySelector('#music-audio');
  }

  function paintRows() {
    // 正在播放的那一行把按钮换成「暂停」，其余还原「试听」
    const audio = audioEl();
    const playingId = currentSong && audio && !audio.paused ? currentSong.song_id : null;
    document.querySelectorAll('#music-results .ms-row').forEach((row) => {
      const button = row.querySelector('.js-ms-preview');
      if (!button) return;
      const on = row.dataset.songId === playingId;
      row.classList.toggle('is-playing', on);
      button.innerHTML = on
        ? '<i class="bi bi-pause-fill"></i> 暂停'
        : '<i class="bi bi-play-fill"></i> 试听';
    });
  }

  function paintBar() {
    const bar = document.querySelector('#music-now');
    const audio = audioEl();
    if (!bar || !audio) return;
    bar.hidden = !currentSong;
    if (!currentSong) return;
    const name = document.querySelector('#music-now-name');
    const artist = document.querySelector('#music-now-artist');
    const cover = document.querySelector('#music-now-cover');
    if (name) name.textContent = currentSong.name || '';
    if (artist) artist.textContent = currentSong.artist || '';
    if (cover) {
      cover.innerHTML = currentSong.cover
        ? '<img src="' + currentSong.cover + '" alt="" referrerpolicy="no-referrer">'
        : '<i class="bi bi-music-note"></i>';
    }
    const toggle = document.querySelector('#btn-music-toggle');
    if (toggle) {
      toggle.innerHTML = audio.paused
        ? '<i class="bi bi-play-fill"></i> 继续'
        : '<i class="bi bi-pause-fill"></i> 暂停';
    }
  }

  function stopMusic(silent) {
    const audio = audioEl();
    if (audio) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    currentSong = null;
    paintRows();
    paintBar();
    if (!silent) toast('已停止播放', 'ok');
  }

  window.stopMusic = stopMusic;

  async function preview(song) {
    const audio = audioEl();
    if (!audio || !song) return;
    // 同一首：点一下就是播放/暂停切换（试听是高频操作，不该每次都重新取地址）
    if (currentSong && currentSong.song_id === song.song_id && audio.getAttribute('src')) {
      if (audio.paused) {
        try { await audio.play(); } catch (err) { toast('再点一次试听', 'warn'); return; }
      } else {
        audio.pause();
      }
      paintRows();
      paintBar();
      return;
    }
    const resp = await api('/api/music/preview', 'POST', { song_id: song.song_id });
    if (!resp || !resp.ok) { toast((resp && resp.error) || '这首听不了', 'warn'); return; }
    if (currentSong && currentSong.song_id !== song.song_id) {
      // 换歌：停掉上一首再装新的，别让两首叠着
      audio.pause();
    }
    currentSong = song;
    audio.src = resp.data.url;
    paintBar();
    try {
      await audio.play();
      paintRows();
      toast('试听：' + song.name + '（底部可暂停/停止）', 'ok');
    } catch (err) {
      paintRows();
      toast('浏览器拦住了自动播放，再点一次试听', 'warn');
    }
  }

  async function download(song) {
    if (!song) return;
    const resp = await api('/api/music/download', 'POST', { song: song });
    if (!resp || !resp.ok) { toast((resp && resp.error) || '入队失败', 'err'); return; }
    mergeTask(resp.data && resp.data.task);
    toast('已加入下载：' + song.name, 'ok');
  }

  function bind() {
    mountBar();
    const button = document.querySelector('#btn-music-search');
    if (button) button.addEventListener('click', searchMusic);
    const input = document.querySelector('#music-keyword');
    if (input) {
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); searchMusic(); }
      });
    }
    const clear = document.querySelector('#btn-music-clear');
    if (clear) {
      clear.addEventListener('click', async () => {
        const resp = await api('/api/music/tasks/clear', 'POST', {});
        if (resp && resp.ok) { await loadMusicTasks(); toast('已清空完成的任务', 'ok'); }
      });
    }
    const audio = audioEl();
    if (audio) {
      audio.addEventListener('play', () => { paintRows(); paintBar(); });
      audio.addEventListener('pause', () => { paintRows(); paintBar(); });
      audio.addEventListener('ended', () => { stopMusic(true); });
    }
    const toggle = document.querySelector('#btn-music-toggle');
    if (toggle) {
      toggle.addEventListener('click', async () => {
        const el = audioEl();
        if (!el || !currentSong) return;
        if (el.paused) {
          try { await el.play(); } catch (err) { toast('再点一次继续', 'warn'); }
        } else {
          el.pause();
        }
        paintBar();
        paintRows();
      });
    }
    const stop = document.querySelector('#btn-music-stop');
    if (stop) stop.addEventListener('click', () => stopMusic(false));
    const results = document.querySelector('#music-results');
    if (results) {
      results.addEventListener('click', (event) => {
        const row = event.target.closest('.ms-row');
        if (!row) return;
        const song = songs.find((item) => item.song_id === row.dataset.songId);
        if (!song) return;
        if (event.target.closest('.js-ms-preview')) preview(song);
        else if (event.target.closest('.js-ms-download')) download(song);
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
  else bind();
})();
