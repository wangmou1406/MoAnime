/* ============================================================
   MoAnime · 音频播放器
   ------------------------------------------------------------
   一条常驻底部的播放条 + 一个可展开的队列：
     · 搜到的网易云歌曲（远程直链，按需解析）
     · 已下载到音乐目录的本地文件（直接走 /api/media/stream）
     · 顺序 / 单曲 / 随机三种模式，进度可拖动，音量与状态会记住
     · 支持系统媒体控制（MediaSession），耳机/锁屏上的上一首下一首也能用

   远程直链有时效，所以每首歌的地址都带一个「多久之前解析」的缓存；
   播放报错时清掉缓存重新解析一次，仍然失败才跳过。
   ============================================================ */

var MP_AUDIO_PREFS = 'moanime.audio.prefs';
var MP_AUDIO_STATE = 'moanime.audio.state';
var MP_AUDIO_CACHE_MS = 20 * 60 * 1000;

function audioEl(id) {
  return document.getElementById(id);
}

function audioFmt(seconds) {
  return mpFmt(seconds);
}

function audioTrackFromSong(song) {
  return {
    id: 'song:' + song.song_id,
    song_id: String(song.song_id || ''),
    kind: 'remote',
    name: song.name || '',
    artist: song.artist || '',
    album: song.album || '',
    cover: song.cover || '',
    duration: Number(song.duration) || 0,
  };
}

function audioTrackFromLocal(item) {
  return {
    id: 'local:' + item.id,
    kind: 'local',
    name: item.name || '',
    artist: item.artist || '',
    cover: item.cover || '',
    src: item.url || ('/api/media/stream?path=' + encodeURIComponent(item.path || '')),
    path: item.path || '',
    duration: 0,
  };
}

class MoAudio {
  constructor(audio) {
    this.audio = audio;
    this.queue = [];
    this.index = -1;
    this.mode = 'order';
    this.pendingSeek = 0;
    this.resolving = false;
    this.cache = {};
    this.saveTimer = 0;
    this.retried = {};
    this._elements();
    this._mount();
    this._bind();
    this._restore();
  }

  /* 播放条与队列要跨标签常驻：留在 view-music 里会被 display:none 一起藏掉 */
  _mount() {
    if (this.bar && this.bar.parentElement !== document.body) document.body.appendChild(this.bar);
    if (this.queueEl && this.queueEl.parentElement !== document.body) document.body.appendChild(this.queueEl);
  }

  _elements() {
    this.bar = audioEl('music-now');
    this.coverEl = audioEl('music-now-cover');
    this.nameEl = audioEl('music-now-name');
    this.artistEl = audioEl('music-now-artist');
    this.seekEl = audioEl('music-now-seek');
    this.curEl = audioEl('music-now-time');
    this.durEl = audioEl('music-now-duration');
    this.toggleEl = audioEl('btn-music-toggle');
    this.modeEl = audioEl('btn-music-mode');
    this.volumeEl = audioEl('music-now-volume');
    this.muteEl = audioEl('btn-music-volume');
    this.queueEl = audioEl('music-queue');
    this.queueListEl = audioEl('music-queue-list');
    this.queueCountEl = audioEl('music-queue-count');
    this.queueBadgeEl = audioEl('mq-count');
  }

  _bind() {
    var self = this;
    var audio = this.audio;
    if (!audio) return;

    audio.addEventListener('play', function () { self.render(); self._saveState(); });
    audio.addEventListener('pause', function () { self.render(); self._saveState(); });
    audio.addEventListener('timeupdate', function () { self._paintTime(); self._saveSoon(); });
    audio.addEventListener('loadedmetadata', function () { self._paintTime(); });
    audio.addEventListener('durationchange', function () { self._paintTime(); });
    audio.addEventListener('volumechange', function () { self._paintVolume(); });
    audio.addEventListener('ended', function () { self.next(true); });
    audio.addEventListener('error', function () { self._onError(); });

    var toggle = this.toggleEl;
    if (toggle) toggle.addEventListener('click', function () { self.toggle(); });

    var prev = audioEl('btn-music-prev');
    if (prev) prev.addEventListener('click', function () { self.prev(); });
    var next = audioEl('btn-music-next');
    if (next) next.addEventListener('click', function () { self.next(false); });

    var stop = audioEl('btn-music-stop');
    if (stop) stop.addEventListener('click', function () { self.stop(); });

    if (this.modeEl) this.modeEl.addEventListener('click', function () { self.cycleMode(); });

    if (this.coverEl) {
      this.coverEl.addEventListener('click', function () {
        if (typeof showView === 'function') showView('music');
      });
    }

    if (this.seekEl) {
      this.seekEl.addEventListener('input', function () {
        var duration = self.audio.duration;
        if (isFinite(duration) && duration > 0) {
          self.audio.currentTime = (Number(self.seekEl.value) / 1000) * duration;
        }
      });
    }

    if (this.volumeEl) {
      this.volumeEl.addEventListener('input', function () {
        self.audio.muted = false;
        self.audio.volume = mpClamp(Number(self.volumeEl.value) / 100, 0, 1);
        self._savePrefs();
      });
    }
    if (this.muteEl) {
      this.muteEl.addEventListener('click', function () {
        self.audio.muted = !self.audio.muted;
        self._savePrefs();
        self._paintVolume();
      });
    }

    var queueBtn = audioEl('btn-music-queue');
    if (queueBtn) queueBtn.addEventListener('click', function () { self.toggleQueue(); });
    var queueClose = audioEl('btn-music-queue-close');
    if (queueClose) queueClose.addEventListener('click', function () { self.toggleQueue(false); });
    var queueClear = audioEl('btn-music-queue-clear');
    if (queueClear) {
      queueClear.addEventListener('click', function () {
        self.queue = [];
        self.index = -1;
        self.stop(true);
        self.renderQueue();
        self.render();
      });
    }

    if (this.queueListEl) {
      this.queueListEl.addEventListener('click', function (event) {
        var remove = event.target.closest('[data-remove]');
        if (remove) {
          event.stopPropagation();
          self.remove(Number(remove.getAttribute('data-remove')));
          return;
        }
        var row = event.target.closest('[data-queue-index]');
        if (row) self.playIndex(Number(row.getAttribute('data-queue-index')));
      });
    }

    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', function () { self.toggle(); });
        navigator.mediaSession.setActionHandler('pause', function () { self.toggle(); });
        navigator.mediaSession.setActionHandler('previoustrack', function () { self.prev(); });
        navigator.mediaSession.setActionHandler('nexttrack', function () { self.next(false); });
        navigator.mediaSession.setActionHandler('seekbackward', function () { self.seekBy(-10); });
        navigator.mediaSession.setActionHandler('seekforward', function () { self.seekBy(10); });
      } catch (err) { /* 老浏览器不支持全部动作 */ }
    }

    window.addEventListener('beforeunload', function () { self._saveState(); });
  }

  get current() {
    return this.queue[this.index] || null;
  }

  _prefs() {
    return mpReadJSON(MP_AUDIO_PREFS, {});
  }

  _savePrefs() {
    mpWriteJSON(MP_AUDIO_PREFS, {
      volume: this.audio.volume,
      muted: this.audio.muted,
      mode: this.mode,
    });
  }

  _restore() {
    var prefs = this._prefs();
    this.mode = prefs.mode === 'one' || prefs.mode === 'shuffle' ? prefs.mode : 'order';
    var volume = isFinite(prefs.volume) ? mpClamp(prefs.volume, 0, 1) : 0.9;
    this.audio.volume = volume;
    this.audio.muted = !!prefs.muted;
    if (this.volumeEl) this.volumeEl.value = String(Math.round(volume * 100));

    var saved = mpReadJSON(MP_AUDIO_STATE, null);
    if (saved && Array.isArray(saved.tracks) && saved.tracks.length) {
      this.queue = saved.tracks.slice(0, 100);
      this.index = mpClamp(saved.index, 0, this.queue.length - 1);
      this.pendingSeek = Number(saved.time) || 0;
      this.render();
      this.renderQueue();
    } else {
      this.render();
      this.renderQueue();
    }
  }

  _saveSoon() {
    var now = Date.now();
    if (now - this.saveTimer > 5000) this._saveState();
  }

  _saveState() {
    this.saveTimer = Date.now();
    if (!this.queue.length) {
      try { localStorage.removeItem(MP_AUDIO_STATE); } catch (err) { /* 忽略 */ }
      return;
    }
    mpWriteJSON(MP_AUDIO_STATE, {
      tracks: this.queue.slice(0, 100),
      index: this.index,
      time: isFinite(this.audio.currentTime) ? this.audio.currentTime : 0,
      at: Date.now(),
    });
  }

  playList(tracks, index) {
    this.queue = (tracks || []).slice(0, 200);
    this.index = mpClamp(index == null ? 0 : index, 0, Math.max(0, this.queue.length - 1));
    this.renderQueue();
    this.render();
    if (this.queue.length) this.playIndex(this.index);
  }

  enqueue(tracks, options) {
    var self = this;
    var startIndex = -1;
    (tracks || []).forEach(function (track) {
      if (!track || !track.id) return;
      var existing = self.queue.findIndex(function (item) { return item.id === track.id; });
      if (existing >= 0) return;
      if (startIndex < 0) startIndex = self.queue.length;
      self.queue.push(track);
    });
    if (this.queue.length > 200) this.queue = this.queue.slice(0, 200);
    this.renderQueue();
    this.render();
    if (startIndex >= 0 && (options && options.play)) this.playIndex(startIndex);
  }

  remove(index) {
    if (index < 0 || index >= this.queue.length) return;
    var wasCurrent = index === this.index;
    this.queue.splice(index, 1);
    if (this.index > index) this.index -= 1;
    else if (wasCurrent) {
      if (this.queue.length) {
        this.index = Math.min(this.index, this.queue.length - 1);
        this.playIndex(this.index);
      } else {
        this.index = -1;
        this.stop(true);
      }
    }
    this.renderQueue();
    this.render();
  }

  clear() {
    this.queue = [];
    this.index = -1;
    this.stop(true);
    this.renderQueue();
    this.render();
  }

  async playIndex(index, options) {
    if (index < 0 || index >= this.queue.length) return;
    this.index = index;
    var track = this.queue[index];
    if (!track) return;
    this.render();
    this.renderQueue();
    this._setBusy(true);
    try {
      var src = await this._sourceOf(track);
      if (!src) throw new Error('没有拿到播放地址');
      if (this.audio.src !== src) this.audio.src = src;
      var seek = (options && options.seek) || this.pendingSeek || 0;
      this.pendingSeek = 0;
      if (seek > 0) {
        var self = this;
        var apply = function () {
          self.audio.removeEventListener('loadedmetadata', apply);
          if (isFinite(self.audio.duration) && seek < self.audio.duration - 2) {
            self.audio.currentTime = seek;
          }
        };
        this.audio.addEventListener('loadedmetadata', apply);
      }
      await this.audio.play();
      this._setBusy(false);
      this._updateSession(track);
    } catch (err) {
      this._setBusy(false);
      var name = track.name || '这首';
      toast('「' + name + '」播放失败：' + (err && err.message ? err.message : err), 'warn');
    }
  }

  async _sourceOf(track) {
    if (track.kind === 'local') return track.src;
    var cached = this.cache[track.id];
    if (cached && Date.now() - cached.at < MP_AUDIO_CACHE_MS) return cached.src;
    var resp = await api('/api/music/preview', 'POST', { song_id: track.song_id });
    if (!resp || !resp.ok) throw new Error((resp && resp.error) || '解析失败');
    var src = resp.data && resp.data.url;
    if (!src) throw new Error('没有可播放的直链');
    this.cache[track.id] = { src: src, at: Date.now() };
    return src;
  }

  _onError() {
    var track = this.current;
    if (!track) return;
    if (track.kind === 'remote' && !this.retried[track.id]) {
      this.retried[track.id] = true;
      delete this.cache[track.id];
      toast('直链可能过期了，重新解析一次', 'warn');
      this.playIndex(this.index, { seek: this.audio.currentTime || 0 });
      return;
    }
    toast('音频加载失败：' + (this.audio.error ? '错误码 ' + this.audio.error.code : '未知原因'), 'err');
  }

  toggle() {
    if (!this.queue.length) {
      toast('队列是空的，先搜一首或从本地音乐里选一首', 'warn');
      return;
    }
    if (this.audio.paused) {
      if (!this.audio.src) this.playIndex(this.index >= 0 ? this.index : 0);
      else this.audio.play().catch(function () {});
    } else {
      this.audio.pause();
    }
  }

  next(auto) {
    if (!this.queue.length) return;
    if (auto && this.mode === 'one') {
      this.audio.currentTime = 0;
      this.audio.play().catch(function () {});
      return;
    }
    var nextIndex;
    if (this.mode === 'shuffle' && this.queue.length > 1) {
      do {
        nextIndex = Math.floor(Math.random() * this.queue.length);
      } while (nextIndex === this.index);
    } else {
      nextIndex = this.index + 1;
      if (nextIndex >= this.queue.length) {
        if (auto) {
          this.audio.pause();
          this.render();
          return;
        }
        nextIndex = 0;
      }
    }
    this.playIndex(nextIndex);
  }

  prev() {
    if (!this.queue.length) return;
    if (this.audio.currentTime > 3) {
      this.audio.currentTime = 0;
      return;
    }
    var prevIndex = this.index - 1;
    if (prevIndex < 0) prevIndex = this.queue.length - 1;
    this.playIndex(prevIndex);
  }

  seekBy(seconds) {
    var duration = this.audio.duration;
    if (!isFinite(duration) || duration <= 0) return;
    this.audio.currentTime = mpClamp(this.audio.currentTime + seconds, 0, duration);
  }

  cycleMode() {
    var order = ['order', 'one', 'shuffle'];
    var index = order.indexOf(this.mode);
    this.mode = order[(index + 1) % order.length];
    this._savePrefs();
    this.render();
    var label = this.mode === 'one' ? '单曲循环' : (this.mode === 'shuffle' ? '随机播放' : '顺序播放');
    toast('播放模式：' + label, 'ok');
  }

  stop(silent) {
    this.audio.pause();
    this.audio.removeAttribute('src');
    try { this.audio.load(); } catch (err) { /* 忽略 */ }
    this.index = -1;
    this.pendingSeek = 0;
    this.render();
    if (this.queueEl) this.queueEl.hidden = true;
    if (!silent) toast('已停止播放', 'ok');
  }

  toggleQueue(force) {
    if (!this.queueEl) return;
    var show = force === undefined ? this.queueEl.hidden : force;
    this.queueEl.hidden = !show;
    if (show) this.renderQueue();
  }

  _setBusy(busy) {
    if (this.toggleEl) this.toggleEl.classList.toggle('is-busy', !!busy);
  }

  _paintTime() {
    var duration = Number(this.audio.duration);
    var time = Number(this.audio.currentTime) || 0;
    if (this.curEl) this.curEl.textContent = audioFmt(time);
    if (this.durEl) this.durEl.textContent = audioFmt(isFinite(duration) ? duration : 0);
    if (this.seekEl) {
      var ratio = isFinite(duration) && duration > 0 ? time / duration : 0;
      this.seekEl.value = String(Math.round(mpClamp(ratio, 0, 1) * 1000));
      this.seekEl.style.setProperty('--mp-ratio', (ratio * 100) + '%');
    }
  }

  _paintVolume() {
    var muted = this.audio.muted || this.audio.volume === 0;
    if (this.muteEl) {
      this.muteEl.innerHTML = '<i class="bi bi-' + (muted ? 'volume-mute-fill'
        : (this.audio.volume < 0.5 ? 'volume-down-fill' : 'volume-up-fill')) + '"></i>';
    }
    if (this.volumeEl && document.activeElement !== this.volumeEl) {
      this.volumeEl.value = String(Math.round((this.audio.muted ? 0 : this.audio.volume) * 100));
    }
  }

  _updateSession(track) {
    if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.name || '未知歌曲',
        artist: track.artist || '',
        album: track.album || '',
        artwork: track.cover ? [{ src: track.cover, sizes: '512x512', type: 'image/jpeg' }] : [],
      });
    } catch (err) { /* 忽略 */ }
  }

  render() {
    var track = this.current;
    if (this.bar) this.bar.hidden = !track;
    if (this.toggleEl) {
      this.toggleEl.innerHTML = this.audio.paused
        ? '<i class="bi bi-play-fill"></i>'
        : '<i class="bi bi-pause-fill"></i>';
      this.toggleEl.disabled = !track;
      this.toggleEl.title = this.audio.paused ? '播放' : '暂停';
    }
    if (!track) return;
    if (this.nameEl) this.nameEl.textContent = track.name || '';
    if (this.artistEl) this.artistEl.textContent = track.artist || '';
    if (this.coverEl) {
      if (track.cover) {
        this.coverEl.innerHTML = '<img src="' + esc(track.cover) + '" alt="" referrerpolicy="no-referrer">';
      } else {
        this.coverEl.innerHTML = '<i class="bi bi-music-note"></i>';
      }
    }
    if (this.modeEl) {
      var icon = this.mode === 'one' ? 'repeat-1' : (this.mode === 'shuffle' ? 'shuffle' : 'repeat');
      this.modeEl.innerHTML = '<i class="bi bi-' + icon + '"></i>';
      this.modeEl.title = this.mode === 'one' ? '单曲循环' : (this.mode === 'shuffle' ? '随机播放' : '顺序播放');
    }
    if (this.queueCountEl) this.queueCountEl.textContent = String(this.queue.length);
    if (this.queueBadgeEl) this.queueBadgeEl.textContent = String(this.queue.length);
    this._paintVolume();
    this._paintTime();
    this._paintRows();
    if ('mediaSession' in navigator) {
      try { navigator.mediaSession.playbackState = this.audio.paused ? 'paused' : 'playing'; } catch (err) { /* 忽略 */ }
    }
  }

  /* 搜索行与本地音乐行的播放状态：正在播放的那一行换成暂停图标 */
  _paintRows() {
    var track = this.current;
    var playing = !!track && !this.audio.paused;
    document.querySelectorAll('#music-local-list .ml-row').forEach(function (row) {
      var active = !!track && row.getAttribute('data-path') === track.path;
      row.classList.toggle('is-active', active);
      var button = row.querySelector('.ml-play');
      if (button) {
        button.classList.toggle('is-playing', active && playing);
        button.innerHTML = '<i class="bi ' + (active && playing ? 'bi-pause-fill' : 'bi-play-fill') + '"></i>';
      }
    });
    document.querySelectorAll('#music-results .ms-row').forEach(function (row) {
      var active = !!track && !!track.song_id && row.getAttribute('data-song-id') === track.song_id;
      row.classList.toggle('is-playing', active);
      var button = row.querySelector('.js-ms-preview');
      if (button) {
        button.innerHTML = '<i class="bi ' + (active && playing ? 'bi-pause-fill' : 'bi-play-fill') + '"></i> '
          + (active && playing ? '暂停' : '播放');
      }
    });
  }

  renderQueue() {
    if (!this.queueListEl) return;
    if (this.queueCountEl) this.queueCountEl.textContent = String(this.queue.length);
    if (this.queueBadgeEl) this.queueBadgeEl.textContent = String(this.queue.length);
    if (!this.queue.length) {
      this.queueListEl.innerHTML = '<div class="mq-empty">队列是空的<br><span>在「搜索」或「本地音乐」里点播放就会加进来</span></div>';
      return;
    }
    var self = this;
    this.queueListEl.innerHTML = this.queue.map(function (track, index) {
      var active = index === self.index ? ' is-active' : '';
      var cover = track.cover
        ? '<img src="' + esc(track.cover) + '" alt="" loading="lazy" referrerpolicy="no-referrer">'
        : '<i class="bi bi-music-note"></i>';
      return '<div class="mq-row' + active + '" data-queue-index="' + index + '">'
        + '<span class="mq-no">' + (index === self.index && !self.audio.paused ? '<i class="bi bi-soundwave"></i>' : String(index + 1)) + '</span>'
        + '<span class="mq-cover">' + cover + '</span>'
        + '<span class="mq-main"><span class="mq-name">' + esc(track.name) + '</span>'
        + '<span class="mq-artist">' + esc(track.artist) + (track.kind === 'local' ? ' · 本地' : '') + '</span></span>'
        + '<button class="mq-remove" type="button" data-remove="' + index + '" title="移出队列"><i class="bi bi-x-lg"></i></button>'
        + '</div>';
    }).join('');
  }
}

window.MoAudio = MoAudio;
window.audioTrackFromSong = audioTrackFromSong;
window.audioTrackFromLocal = audioTrackFromLocal;
