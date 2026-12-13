/* 音乐：搜索 → 试听/入队 → 下载。
   播放本身交给 audio.js 的 MoAudio：常驻播放条、队列、音量、播放模式、
   本地音乐库都在那边，这里只负责「找到歌」与「把歌交给播放器」。 */
(function () {
  let songs = [];
  let tasks = [];
  let localTracks = [];
  let renderPending = false;
  let localPending = false;
  let localTimer = 0;

  function moAudio() {
    return window.moAudio || null;
  }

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
    if (task.status === 'completed') scheduleLocalRefresh();
  }

  window.onMusicUpdate = mergeTask;

  function scheduleLocalRefresh() {
    if (localTimer) return;
    localTimer = setTimeout(() => {
      localTimer = 0;
      loadLocal(true);
    }, 1200);
  }

  window.loadMusicTasks = async function () {
    const resp = await api('/api/music/tasks');
    if (resp && resp.ok) {
      tasks = (resp.data && resp.data.tasks) || [];
      if (typeof views !== 'undefined' && views.musicTasks) views.musicTasks(tasks);
    }
    await loadLocal();
  };

  async function loadLocal(force) {
    if (localPending) return;
    localPending = true;
    try {
      const resp = await api('/api/music/library');
      if (!resp || !resp.ok) {
        if (force) toastErr((resp && resp.error) || '读取本地音乐失败');
        return;
      }
      const data = resp.data || {};
      const items = data.items || [];
      localTracks = items.map(audioTrackFromLocal);
      if (typeof views !== 'undefined' && views.musicLibrary) views.musicLibrary(data);
      const player = moAudio();
      if (player) player._paintRows();
    } finally {
      localPending = false;
    }
  }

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
      if (typeof views !== 'undefined' && views.musicResults) views.musicResults(songs);
      const player = moAudio();
      if (player) player._paintRows();
      if (!songs.length) toast('没有搜到「' + keyword + '」', 'warn');
    } finally {
      if (button) button.classList.remove('is-busy');
    }
  }

  async function download(song) {
    if (!song) return;
    const resp = await api('/api/music/download', 'POST', { song: song });
    if (!resp || !resp.ok) { toast((resp && resp.error) || '入队失败', 'err'); return; }
    mergeTask(resp.data && resp.data.task);
    toast('已加入下载：' + song.name, 'ok');
  }

  function playSongAt(index) {
    const player = moAudio();
    const song = songs[index];
    if (!player || !song) return;
    if (player.current && player.current.song_id === song.song_id) {
      player.toggle();
      return;
    }
    player.playList(songs.map(audioTrackFromSong), index);
  }

  function playLocalAt(index) {
    const player = moAudio();
    const track = localTracks[index];
    if (!player || !track) return;
    if (player.current && player.current.path === track.path) {
      player.toggle();
      return;
    }
    player.playList(localTracks, index);
  }

  function bind() {
    if (!window.moAudio) {
      const audio = document.getElementById('music-audio');
      if (audio) window.moAudio = new MoAudio(audio);
    }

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
        if (resp && resp.ok) { await window.loadMusicTasks(); toast('已清空完成的任务', 'ok'); }
      });
    }

    const results = document.querySelector('#music-results');
    if (results) {
      results.addEventListener('click', (event) => {
        const row = event.target.closest('.ms-row');
        if (!row) return;
        const index = Number(row.dataset.index);
        if (event.target.closest('.js-ms-preview')) {
          event.preventDefault();
          playSongAt(index);
        } else if (event.target.closest('.js-ms-download')) {
          const song = songs.find((item) => item.song_id === row.dataset.songId);
          download(song);
        }
      });
    }

    const local = document.querySelector('#music-local-list');
    if (local) {
      local.addEventListener('click', (event) => {
        const row = event.target.closest('.ml-row');
        if (!row) return;
        const index = Number(row.dataset.localIndex);
        playLocalAt(index);
      });
    }

    const refresh = document.querySelector('#btn-music-local-refresh');
    if (refresh) {
      refresh.addEventListener('click', async () => {
        refresh.classList.add('is-busy');
        try { await loadLocal(true); toast('已刷新本地音乐', 'ok'); }
        finally { refresh.classList.remove('is-busy'); }
      });
    }

    const queueAll = document.querySelector('#btn-music-local-queue');
    if (queueAll) {
      queueAll.addEventListener('click', () => {
        const player = moAudio();
        if (!player) return;
        if (!localTracks.length) { toastWarn('本地还没有音乐'); return; }
        player.enqueue(localTracks);
        toast('已把 ' + localTracks.length + ' 首加入队列', 'ok');
      });
    }

    loadLocal();
  }

  if (document.readyState === 'loading' || typeof document.getElementById !== 'function') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})();
