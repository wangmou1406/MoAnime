/* ============================================================
   MoAnime · 视频播放器
   ------------------------------------------------------------
   自绘控制条 / 快捷键 / 倍速 / 音量与进度记忆 / 断点续播 /
   自动连播 / 弹幕画布 / 字幕轨道 / 画中画 / 全屏 / 移动端。

   为什么不用原生 <video controls>：
   原生控件在弹窗里样式不可控（不同浏览器长得完全不一样），也没法把
   弹幕、清晰度、字幕、连播放进同一条控制栏。这里把交互全部接过来，
   视频本身只负责解码。

   进度记忆按「媒体键」存 localStorage：
   在线用 源id + 剧集地址，本地用文件路径。刷新页面或换一集再回来都能接着看。
   ============================================================ */

var MP_SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
var MP_PREF_KEY = 'moanime.player.prefs';
var MP_POS_PREFIX = 'moanime.progress.';

/* ---------------------------------------------------------- 小工具 */

function mpFmt(seconds) {
  var value = Number(seconds);
  if (!isFinite(value) || value < 0) return '0:00';
  var total = Math.floor(value);
  var hour = Math.floor(total / 3600);
  var minute = Math.floor((total % 3600) / 60);
  var second = total % 60;
  var pad = function (n) { return n < 10 ? '0' + n : String(n); };
  return hour ? hour + ':' + pad(minute) + ':' + pad(second) : minute + ':' + pad(second);
}

function mpClamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

function mpReadJSON(key, fallback) {
  try {
    var raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    return fallback;
  }
}

function mpWriteJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* 隐私模式忽略 */ }
}

function mpPrefs() {
  var prefs = mpReadJSON(MP_PREF_KEY, null);
  return prefs && typeof prefs === 'object' ? prefs : {};
}

function mpSavePrefs(patch) {
  var next = Object.assign({}, mpPrefs(), patch);
  mpWriteJSON(MP_PREF_KEY, next);
  return next;
}

function mpProgressGet(key) {
  if (!key) return null;
  var saved = mpReadJSON(MP_POS_PREFIX + key, null);
  if (!saved || !isFinite(saved.t) || saved.t < 0) return null;
  return saved;
}

function mpProgressSet(key, time, duration) {
  if (!key || !isFinite(time) || !isFinite(duration) || duration <= 0) return;
  mpWriteJSON(MP_POS_PREFIX + key, { t: Math.round(time), d: Math.round(duration), at: Date.now() });
}

function mpProgressClear(key) {
  if (!key) return;
  try { localStorage.removeItem(MP_POS_PREFIX + key); } catch (err) { /* 忽略 */ }
}

function mpIsTyping(target) {
  if (!target || !target.tagName) return false;
  var tag = target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  return !!target.isContentEditable;
}

/* ---------------------------------------------------------- 弹幕画布 */

class MoDanmaku {
  constructor(canvas, video) {
    this.canvas = canvas;
    this.video = video;
    this.ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
    this.items = [];
    this.enabled = true;
    this.opacity = 0.85;
    this.fontScale = 1;
    this.raf = 0;
    this.cursor = 0;
    this.lastTime = -1;
    this.width = 0;
    this.height = 0;
    this.lanes = 18;
    this._resize = this.resize.bind(this);
    this._frame = this.frame.bind(this);
    window.addEventListener('resize', this._resize);
    document.addEventListener('fullscreenchange', this._resize);
    if (typeof ResizeObserver !== 'undefined' && canvas) {
      try { new ResizeObserver(this._resize).observe(canvas); } catch (err) { /* 忽略 */ }
    }
    if (video) {
      video.addEventListener('play', () => this.start());
      video.addEventListener('pause', () => { this.stop(); this.draw(); });
      video.addEventListener('seeked', () => this.draw());
      video.addEventListener('loadedmetadata', this._resize);
    }
    this.resize();
  }

  setItems(items) {
    this.items = (items || []).slice().sort((a, b) => a.t - b.t);
    this.items.forEach((item) => { item.w = 0; });
    if (this.video && this.video.paused) this.draw();
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!this.enabled) this.clear();
    else this.draw();
  }

  setOpacity(value) {
    this.opacity = mpClamp(value, 0.1, 1);
    this.draw();
  }

  setFontScale(value) {
    this.fontScale = mpClamp(value, 0.6, 1.8);
    this.items.forEach((item) => { item.w = 0; });
    this.resize();
    this.draw();
  }

  resize() {
    if (!this.canvas) return;
    var rect = this.canvas.getBoundingClientRect ? this.canvas.getBoundingClientRect() : { width: 0, height: 0 };
    var width = Math.max(1, Math.round(rect.width || this.canvas.width || 0));
    var height = Math.max(1, Math.round(rect.height || this.canvas.height || 0));
    var ratio = window.devicePixelRatio || 1;
    this.width = width;
    this.height = height;
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    if (this.ctx && this.ctx.setTransform) this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.lineHeight = Math.max(20, Math.round(height * 0.052 * this.fontScale));
    this.lanes = Math.max(4, Math.floor((height * 0.78) / this.lineHeight));
    this.items.forEach((item) => { item.w = 0; });
    if (this.video && this.video.paused) this.draw();
  }

  clear() {
    if (!this.ctx) return;
    this.ctx.clearRect(0, 0, this.width, this.height);
  }

  start() {
    if (this.raf || !this.ctx) return;
    this.raf = requestAnimationFrame(this._frame);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  frame() {
    this.raf = requestAnimationFrame(this._frame);
    this.draw();
  }

  syncCursor(now) {
    if (now < this.lastTime - 1) this.cursor = 0;
    while (this.cursor < this.items.length && this.items[this.cursor].t < now - 9) this.cursor += 1;
    this.lastTime = now;
  }

  draw() {
    if (!this.ctx || !this.video) return;
    var now = this.video.currentTime || 0;
    var width = this.width;
    var height = this.height;
    this.ctx.clearRect(0, 0, width, height);
    if (!this.enabled || !this.items.length) return;
    this.syncCursor(now);

    var fontPx = Math.max(14, Math.round(height * 0.052 * this.fontScale));
    var lineHeight = this.lineHeight;
    var ctx = this.ctx;
    ctx.globalAlpha = this.opacity;
    ctx.font = '600 ' + fontPx + 'px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.lineWidth = Math.max(2, Math.round(fontPx / 8));
    ctx.strokeStyle = 'rgba(0, 0, 0, .72)';

    for (var i = this.cursor; i < this.items.length; i += 1) {
      var item = this.items[i];
      if (item.t > now) break;
      var color = '#' + ('000000' + (item.c || 0xFFFFFF).toString(16)).slice(-6);
      if (item.m === 5 || item.m === 4) {
        var fixedLife = 4;
        if (now - item.t > fixedLife) continue;
        if (!item.w) item.w = ctx.measureText(item.x).width;
        var fx = Math.max(0, (width - item.w) / 2);
        var fy = item.m === 5
          ? 6 + (i % 3) * lineHeight
          : height - (3 - (i % 3)) * lineHeight - fontPx - 6;
        this.paint(item, color, fx, fy, fontPx, ctx);
        continue;
      }
      var life = 8;
      var progress = (now - item.t) / life;
      if (progress > 1) continue;
      if (!item.w) item.w = ctx.measureText(item.x).width;
      var x = width - progress * (width + item.w);
      var y = 6 + (i % this.lanes) * lineHeight;
      this.paint(item, color, x, y, fontPx, ctx);
    }
    ctx.globalAlpha = 1;
  }

  paint(item, color, x, y, fontPx, ctx) {
    ctx.fillStyle = color;
    ctx.strokeText(item.x, x, y);
    ctx.fillText(item.x, x, y);
  }

  destroy() {
    this.stop();
    window.removeEventListener('resize', this._resize);
    document.removeEventListener('fullscreenchange', this._resize);
    this.clear();
  }
}

/* ---------------------------------------------------------- 视频播放器 */

class MoPlayer {
  constructor(options) {
    var opts = options || {};
    this.video = opts.video;
    this.shell = opts.shell || this.video.parentElement;
    this.controls = opts.controls;
    this.mask = opts.mask || null;
    this.maskLabel = opts.maskLabel || null;
    this.kind = opts.kind || 'video';
    this.onTitle = opts.onTitle || null;
    this.resolver = null;
    this.prefs = mpPrefs();
    this.playlist = [];
    this.index = -1;
    this.key = '';
    this.src = '';
    this.isHls = false;
    this.hls = null;
    this.tracks = [];
    this.quality = [];
    this.menuKind = '';
    this.hideTimer = 0;
    this.saveTimer = 0;
    this.countdownTimer = 0;
    this.countdown = 0;
    this.seeking = false;
    this.restored = false;
    this.masking = false;
    this.danmaku = opts.danmaku ? new MoDanmaku(opts.danmaku, this.video) : null;
    this._build();
    this._bind();
    this._applyPrefs();
  }

  /* ------------------------------------------------------- 构建 */
  _build() {
    var html = ''
      + '<div class="mp-bar">'
      +   '<div class="mp-track" data-track>'
      +     '<span class="mp-buffer" data-buffer></span>'
      +     '<span class="mp-played" data-played></span>'
      +     '<input class="mp-seek" type="range" min="0" max="1000" step="1" value="0" data-seek aria-label="播放进度">'
      +   '</div>'
      + '</div>'
      + '<div class="mp-row">'
      +   '<button class="mp-btn" type="button" data-act="prev" title="上一集" aria-label="上一集"><i class="bi bi-skip-start-fill"></i></button>'
      +   '<button class="mp-btn mp-main" type="button" data-act="play" title="播放 / 暂停（空格）" aria-label="播放"><i class="bi bi-play-fill" data-icon="play"></i></button>'
      +   '<button class="mp-btn" type="button" data-act="next" title="下一集（N）" aria-label="下一集"><i class="bi bi-skip-end-fill"></i></button>'
      +   '<span class="mp-clock"><span data-cur>0:00</span><span class="mp-slash">/</span><span data-dur>0:00</span></span>'
      +   '<span class="mp-grow"></span>'
      +   '<button class="mp-btn mp-text" type="button" data-act="speed" data-anchor="speed" title="播放速度">1.0x</button>'
      +   '<button class="mp-btn" type="button" data-act="quality" data-anchor="quality" title="清晰度" hidden><i class="bi bi-badge-hd"></i></button>'
      +   '<button class="mp-btn" type="button" data-act="subtitle" data-anchor="subtitle" title="字幕（C）" hidden><i class="bi bi-badge-cc"></i></button>'
      +   '<button class="mp-btn" type="button" data-act="danmaku" data-anchor="danmaku" title="弹幕（D）"><i class="bi bi-chat-square-text"></i><span class="mp-count" data-dm-count hidden></span></button>'
      +   '<span class="mp-vol">'
      +     '<button class="mp-btn" type="button" data-act="mute" title="静音（M）"><i class="bi bi-volume-up-fill" data-icon="vol"></i></button>'
      +     '<input class="mp-vol-range" type="range" min="0" max="100" step="1" value="100" data-volume aria-label="音量">'
      +   '</span>'
      +   '<button class="mp-btn" type="button" data-act="pip" title="画中画（P）"><i class="bi bi-pip"></i></button>'
      +   '<button class="mp-btn" type="button" data-act="fullscreen" title="全屏（F）"><i class="bi bi-arrows-fullscreen" data-icon="fs"></i></button>'
      + '</div>'
      + '<div class="mp-menu" data-menu hidden></div>';
    if (this.controls) this.controls.innerHTML = html;

    this.seekEl = this.controls ? this.controls.querySelector('[data-seek]') : null;
    this.playedEl = this.controls ? this.controls.querySelector('[data-played]') : null;
    this.bufferEl = this.controls ? this.controls.querySelector('[data-buffer]') : null;
    this.curEl = this.controls ? this.controls.querySelector('[data-cur]') : null;
    this.durEl = this.controls ? this.controls.querySelector('[data-dur]') : null;
    this.menuEl = this.controls ? this.controls.querySelector('[data-menu]') : null;
    this.volEl = this.controls ? this.controls.querySelector('[data-volume]') : null;
    this.speedLabel = this.controls ? this.controls.querySelector('[data-act="speed"]') : null;
    this.subtitleBtn = this.controls ? this.controls.querySelector('[data-act="subtitle"]') : null;
    this.qualityBtn = this.controls ? this.controls.querySelector('[data-act="quality"]') : null;
    this.danmakuBtn = this.controls ? this.controls.querySelector('[data-act="danmaku"]') : null;

    this.bigEl = document.createElement('button');
    this.bigEl.type = 'button';
    this.bigEl.className = 'mp-bigplay';
    this.bigEl.hidden = true;
    this.bigEl.innerHTML = '<i class="bi bi-play-fill"></i>';
    this.shell.appendChild(this.bigEl);

    this.flashEl = document.createElement('div');
    this.flashEl.className = 'mp-flash';
    this.flashEl.hidden = true;
    this.shell.appendChild(this.flashEl);

    // 本地播放器没有模板里的遮罩，自己补一个；在线播放器用模板里的那个。
    if (!this.mask) {
      this.mask = document.createElement('div');
      this.mask.className = 'mp-mask';
      this.mask.innerHTML = '<span class="spinner-border spinner-border-sm"></span>'
        + '<div class="mp-mask-text" data-mask-text>正在缓冲…</div>';
      this.shell.appendChild(this.mask);
    }
    this.maskLabel = this.mask.querySelector('[data-mask-text]') || this.maskLabel;

    this.resumeEl = document.createElement('div');
    this.resumeEl.className = 'mp-resume';
    this.resumeEl.hidden = true;
    this.resumeEl.innerHTML = '<span class="mp-resume-text" data-resume-text>上次看到 0:00</span>'
      + '<button class="mp-chip" type="button" data-resume="yes">继续播放</button>'
      + '<button class="mp-chip mp-chip-ghost" type="button" data-resume="no">从头开始</button>';
    this.shell.appendChild(this.resumeEl);

    this.nextEl = document.createElement('div');
    this.nextEl.className = 'mp-next';
    this.nextEl.hidden = true;
    this.nextEl.innerHTML = '<div class="mp-next-title" data-next-title></div>'
      + '<div class="mp-next-ops">'
      + '<button class="mp-chip" type="button" data-next="now">立即播放</button>'
      + '<button class="mp-chip mp-chip-ghost" type="button" data-next="cancel">取消</button>'
      + '</div>';
    this.shell.appendChild(this.nextEl);
  }

  /* ------------------------------------------------------- 事件 */
  _bind() {
    var self = this;
    var video = this.video;
    if (!video) return;

    video.addEventListener('loadedmetadata', function () { self._onMeta(); });
    video.addEventListener('durationchange', function () { self._paintTime(); });
    video.addEventListener('timeupdate', function () { self._onTime(); });
    video.addEventListener('progress', function () { self._paintBuffer(); });
    video.addEventListener('play', function () { self._paintPlay(); self._wake(); self._saveSoon(); });
    video.addEventListener('pause', function () { self._paintPlay(); self._savePos(); self._wake(); });
    video.addEventListener('waiting', function () { self.shell.classList.add('is-buffering'); });
    video.addEventListener('playing', function () { self.shell.classList.remove('is-buffering'); });
    video.addEventListener('canplay', function () { self.shell.classList.remove('is-buffering'); });
    video.addEventListener('ended', function () { self._onEnded(); });
    video.addEventListener('error', function () { self._onError(); });
    video.addEventListener('volumechange', function () { self._paintVolume(); });
    video.addEventListener('ratechange', function () { self._paintSpeed(); });
    video.addEventListener('click', function () { self.toggle(); });
    video.addEventListener('dblclick', function () { self._fullscreen(); });

    if (this.controls) {
      this.controls.addEventListener('click', function (event) {
        var pick = event.target.closest('[data-pick]');
        if (pick) {
          event.preventDefault();
          self._pick(pick.getAttribute('data-pick'), pick.getAttribute('data-value'));
          return;
        }
        var button = event.target.closest('[data-act]');
        if (!button) return;
        event.preventDefault();
        self._act(button.getAttribute('data-act'), button);
      });
    }

    if (this.bigEl) this.bigEl.addEventListener('click', function () { self.toggle(); });

    if (this.seekEl) {
      this.seekEl.addEventListener('input', function () {
        self.seeking = true;
        self._paintSeek(Number(self.seekEl.value) / 1000);
      });
      this.seekEl.addEventListener('change', function () {
        var duration = self.duration();
        if (duration) video.currentTime = (Number(self.seekEl.value) / 1000) * duration;
        self.seeking = false;
        self._wake();
      });
    }

    if (this.volEl) {
      this.volEl.addEventListener('input', function () {
        var value = Number(self.volEl.value) / 100;
        video.muted = false;
        video.volume = mpClamp(value, 0, 1);
        mpSavePrefs({ volume: video.volume, muted: false });
      });
    }

    if (this.resumeEl) {
      this.resumeEl.addEventListener('click', function (event) {
        var flag = event.target.getAttribute('data-resume');
        if (!flag) return;
        if (flag === 'yes') {
          if (self.resumeAt > 0) video.currentTime = self.resumeAt;
          self._flash('已从 ' + mpFmt(self.resumeAt) + ' 继续', 2000);
        } else {
          mpProgressClear(self.key);
          self._flash('已从头播放', 1800);
        }
        self.resumeAt = 0;
        self.resumeEl.hidden = true;
        self.playSafe();
      });
    }

    if (this.nextEl) {
      this.nextEl.addEventListener('click', function (event) {
        var flag = event.target.getAttribute('data-next');
        if (!flag) return;
        if (flag === 'now') {
          self._cancelNext();
          self.playItem(self.index + 1);
        } else {
          self._cancelNext();
          self._flash('已取消连播', 1600);
        }
      });
    }

    this.shell.addEventListener('mousemove', function () { self._wake(); });
    this.shell.addEventListener('touchstart', function () { self._wake(); }, { passive: true });
    this.shell.addEventListener('click', function (event) {
      if (self.menuEl && !self.menuEl.hidden && !self.menuEl.contains(event.target)
        && !event.target.closest('[data-anchor]')) {
        self._closeMenu();
      }
    });

    document.addEventListener('keydown', function (event) { self._onKey(event); });
    window.addEventListener('beforeunload', function () { self._savePos(); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') self._savePos();
    });
  }

  _applyPrefs() {
    var prefs = mpPrefs();
    var video = this.video;
    var volume = isFinite(prefs.volume) ? mpClamp(prefs.volume, 0, 1) : 1;
    video.volume = volume;
    video.muted = !!prefs.muted;
    video.playbackRate = isFinite(prefs.rate) ? mpClamp(prefs.rate, 0.5, 2) : 1;
    if (this.volEl) this.volEl.value = String(Math.round(volume * 100));
    if (this.danmaku) {
      this.danmaku.setEnabled(prefs.danmaku !== false);
      this.danmaku.setOpacity(isFinite(prefs.danmakuOpacity) ? prefs.danmakuOpacity : 0.85);
      this.danmaku.setFontScale(isFinite(prefs.danmakuScale) ? prefs.danmakuScale : 1);
    }
    this._paintSpeed();
    this._paintVolume();
    this._paintPlay();
  }

  /* ------------------------------------------------------- 对外 */
  async loadRemote(options) {
    this.kind = 'remote';
    this.playlist = (options && options.playlist) || [];
    this.resolver = (options && options.resolve) || null;
    this.onTitle = (options && options.onTitle) || this.onTitle;
    this.index = (options && isFinite(options.index)) ? options.index : 0;
    await this.playItem(this.index, { autoplay: true });
  }

  async loadLocal(options) {
    this.kind = 'local';
    this.playlist = (options && options.playlist) || [];
    this.index = (options && isFinite(options.index)) ? options.index : 0;
    this.onTitle = (options && options.onTitle) || this.onTitle;
    await this.playItem(this.index, { autoplay: true });
  }

  async playItem(index, options) {
    var opts = options || {};
    if (!this.playlist.length) return;
    if (index < 0) index = 0;
    if (index >= this.playlist.length) index = this.playlist.length - 1;
    this.index = index;
    var item = this.playlist[index] || {};
    this.restored = false;
    this.resumeAt = 0;
    if (this.resumeEl) this.resumeEl.hidden = true;
    this._cancelNext();
    this._destroyHls();
    this._clearTracks();
    if (this.danmaku) {
      this.danmaku.setItems([]);
      this.danmaku.stop();
      this.danmaku.clear();
    }
    this._setTitle(item.title || '');
    this.key = item.key || item.path || item.src || (item.remote && item.remote.episodeUrl) || ('item-' + index);
    this.src = '';
    this.isHls = false;

    if (item.remote) {
      this._mask(true, '正在解析播放地址…');
      try {
        var resolved = this.resolver ? await this.resolver(item) : null;
        if (!resolved || !resolved.url) {
          this._mask(true, '解析失败，换个源试试');
          return;
        }
        this.src = resolved.url;
        this.isHls = /\.m3u8(\?|$)/i.test(resolved.url);
        this._start('/api/video/stream?url=' + encodeURIComponent(resolved.url), this.isHls, item);
      } catch (err) {
        this._mask(true, '解析失败：' + (err && err.message ? err.message : err));
      }
      return;
    }

    this.src = item.src || '';
    this.isHls = !!item.isHls;
    this._start(this.src, this.isHls, item);
  }

  _start(src, isHls, item) {
    var self = this;
    var video = this.video;
    if (!src) {
      this._mask(true, '没有拿到播放地址');
      return;
    }
    this.quality = [];
    if (this.qualityBtn) this.qualityBtn.hidden = true;

    if (this.flashEl) this.flashEl.hidden = true;
    this._paintPlay();
    if (isHls && typeof Hls !== 'undefined' && Hls.isSupported()) {
      this._mask(true, '正在缓冲…');
      var hls = new Hls({ lowLatencyMode: false, maxBufferLength: 30, enableWorker: true });
      this.hls = hls;
      hls.loadSource(src);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, function () {
        self.quality = (hls.levels || []).map(function (level, index) {
          return { index: index, height: level.height || 0, name: level.name || '' };
        });
        if (self.qualityBtn && self.quality.length > 1) self.qualityBtn.hidden = false;
        self._mask(false);
        self._paintPlay();
        if (self._autoplay()) self.playSafe();
      });
      hls.on(Hls.Events.ERROR, function (event, data) {
        if (!data || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && item && item.remote && self.resolver && !item.__retried) {
          item.__retried = true;
          self._mask(true, '这个地址打不开，正在重新解析…');
          Promise.resolve(self.resolver(item)).then(function (next) {
            if (!next || !next.url) {
              self._mask(true, '网络错误，重新解析也没拿到新地址');
              return;
            }
            self._destroyHls();
            self.src = next.url;
            self._start('/api/video/stream?url=' + encodeURIComponent(next.url), true, item);
          }).catch(function () { self._mask(true, '网络错误，重新解析失败'); });
          return;
        }
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          self._mask(true, '网络错误，正在重试…');
          try { hls.startLoad(); return; } catch (err) { /* 落到下面 */ }
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          self._mask(true, '解码错误，正在恢复…');
          try { hls.recoverMediaError(); return; } catch (err) { /* 落到下面 */ }
        }
        self._mask(true, '播放失败：' + (data.details || data.type));
      });
      this._loadSidecars(item);
      return;
    }

    // 原生播放：mp4 直链、移动端 HLS、或浏览器自带 HLS
    this._mask(true, '正在缓冲…');
    if (video.canPlayType && isHls && !video.canPlayType('application/vnd.apple.mpegurl')) {
      this._mask(true, '这个浏览器不能直接播放 HLS，可换 Chrome/Edge 或下载后本地看');
    }
    video.onloadeddata = function () {
      video.onloadeddata = null;
      self._mask(false);
      self._paintPlay();
      if (self._autoplay()) self.playSafe();
    };
    video.src = src;
    this._loadSidecars(item);
  }

  _autoplay() {
    // 有续播提示挂着时先别自动播：让用户选「继续」还是「从头」
    if (this.resumeAt > 0 && this.resumeEl && !this.resumeEl.hidden) return false;
    return true;
  }

  async _loadSidecars(item) {
    if (!item || !item.path) {
      if (this.subtitleBtn) this.subtitleBtn.hidden = true;
      if (this.danmakuBtn) this.danmakuBtn.hidden = true;
      if (this.danmaku) this.danmaku.setItems([]);
      return;
    }
    var self = this;
    var path = item.path;
    var itemKey = this.key;
    var loadTracks = function () {
      return api('/api/media/subtitles?path=' + encodeURIComponent(path));
    };
    try {
      var resp = await loadTracks();
      var tracks = (resp && resp.ok && resp.data && resp.data.tracks) || [];
      self._setTracks(tracks);
      // 下载目录刚被并发探测判成不可用时，这个接口会短暂返回空列表；
      // 隔一会儿再问一次，别让用户以为这部片没有字幕。
      if (!tracks.length) {
        setTimeout(function () {
          if (self.key !== itemKey) return;
          loadTracks().then(function (again) {
            var list = (again && again.ok && again.data && again.data.tracks) || [];
            if (list.length) self._setTracks(list);
          }).catch(function () { /* 忽略 */ });
        }, 1500);
      }
    } catch (err) { /* 字幕失败不影响播放 */ }
    try {
      var dm = await api('/api/media/danmaku?path=' + encodeURIComponent(path));
      if (dm && dm.ok && dm.data && dm.data.items) {
        self._setDanmaku(dm.data.items, dm.data.file);
      }
    } catch (err) { /* 弹幕失败不影响播放 */ }
  }

  _setTracks(tracks) {
    var self = this;
    var video = this.video;
    // 先清掉上一次挂的 track，再装新的（顺序反了会把刚拿到的列表清空）
    this._clearTracks();
    this.tracks = tracks || [];
    this.tracks.forEach(function (track, index) {
      track.label = track.language || track.name || ('字幕 ' + (index + 1));
      self._mountTrack(track, 0);
    });
    if (this.subtitleBtn) this.subtitleBtn.hidden = !this.tracks.length;
    var prefs = mpPrefs();
    // 自动选择不要落盘：某次接口恰好没返回字幕时，不能把用户的「开字幕」
    // 偏好永久写成关闭，否则之后每集都再也不显示字幕了。
    if (this.tracks.length && prefs.subtitle !== false) this._pick('subtitle', '0', false);
    else this._pick('subtitle', 'off', false);
  }

  /* 动态挂 track 偶尔会撞上 <video> 还在切换源，浏览器把这次加载判成 error。
     实测同一个地址手动重建就好，所以 error 时带一个防缓存参数重建一次。 */
  _mountTrack(track, attempt) {
    var self = this;
    var video = this.video;
    var node = document.createElement('track');
    node.setAttribute('data-mo', '1');
    node.kind = 'subtitles';
    node.label = track.label;
    node.srclang = (track.language || 'zh').slice(0, 8);
    node.src = track.url + (track.url.indexOf('?') >= 0 ? '&' : '?') + '_r=' + attempt;
    node.addEventListener('load', function () {
      if (track.wanted) node.track.mode = 'showing';
    });
    node.addEventListener('error', function () {
      if (attempt >= 1) return;
      try { node.remove(); } catch (err) { /* 忽略 */ }
      self._mountTrack(track, attempt + 1);
    });
    video.appendChild(node);
    track.node = node;
    if (track.wanted) node.track.mode = 'showing';
  }

  _setDanmaku(items, file) {
    if (!this.danmaku) return;
    this.danmaku.setItems(items || []);
    if (this.danmakuBtn) {
      this.danmakuBtn.hidden = !(items && items.length);
      var badge = this.danmakuBtn.querySelector('[data-dm-count]');
      if (badge) {
        badge.hidden = !(items && items.length);
        badge.textContent = items && items.length > 999
          ? Math.round(items.length / 100) / 10 + 'k'
          : String((items && items.length) || 0);
      }
      this.danmakuBtn.title = items && items.length
        ? '弹幕：' + items.length + ' 条' + (file ? '（' + file + '）' : '')
        : '没有弹幕文件';
    }
    if (mpPrefs().danmaku !== false) this.danmaku.setEnabled(true);
  }

  _clearTracks() {
    this.tracks = [];
    if (!this.video) return;
    Array.prototype.slice.call(this.video.querySelectorAll('track[data-mo]')).forEach(function (node) {
      node.remove();
    });
    if (this.subtitleBtn) this.subtitleBtn.hidden = true;
  }

  duration() {
    var value = Number(this.video.duration);
    return isFinite(value) && value > 0 ? value : 0;
  }

  toggle() {
    if (this.video.paused || this.video.ended) this.playSafe();
    else this.video.pause();
  }

  playSafe() {
    var self = this;
    var promise = this.video.play();
    if (promise && promise.catch) {
      promise.catch(function (err) {
        // 浏览器自动播放策略：没有用户手势时先停住，等用户点画面
        self._flash('点一下画面开始播放', 4000);
        if (self.bigEl) self.bigEl.hidden = false;
      });
    }
  }

  nudge(seconds) {
    var duration = this.duration();
    var next = mpClamp(this.video.currentTime + seconds, 0, duration || this.video.currentTime + seconds);
    this.video.currentTime = next;
    this._flash((seconds > 0 ? '+' : '') + seconds + ' 秒', 900);
  }

  setVolume(delta) {
    this.video.muted = false;
    this.video.volume = mpClamp(this.video.volume + delta, 0, 1);
    mpSavePrefs({ volume: this.video.volume, muted: false });
    this._flash('音量 ' + Math.round(this.video.volume * 100) + '%', 900);
  }

  /* ------------------------------------------------------- 动作 */
  _act(name, button) {
    switch (name) {
      case 'play':
        this.toggle();
        break;
      case 'prev':
        this.playItem(this.index - 1);
        break;
      case 'next':
        this.playItem(this.index + 1);
        break;
      case 'speed':
      case 'quality':
      case 'subtitle':
      case 'danmaku':
        this._openMenu(name);
        break;
      case 'mute':
        this.video.muted = !this.video.muted;
        mpSavePrefs({ muted: this.video.muted });
        this._paintVolume();
        break;
      case 'pip':
        this._pip();
        break;
      case 'fullscreen':
        this._fullscreen();
        break;
      default:
        break;
    }
    this._wake();
  }

  _openMenu(kind) {
    if (!this.menuEl) return;
    if (this.menuKind === kind && !this.menuEl.hidden) {
      this._closeMenu();
      return;
    }
    this.menuKind = kind;
    var prefs = mpPrefs();
    var items = [];
    if (kind === 'speed') {
      var rate = Number(this.video.playbackRate) || 1;
      items = MP_SPEEDS.map(function (value) {
        return { label: value + 'x', value: String(value), active: Math.abs(value - rate) < 0.01 };
      });
      this.menuEl.innerHTML = '<div class="mp-menu-label">播放速度</div>' + this._menuHTML('speed', items);
    } else if (kind === 'quality') {
      var current = this.hls ? this.hls.currentLevel : -1;
      var list = [{ label: '自动', value: '-1', active: current === -1 }];
      this.quality.forEach(function (level, index) {
        list.push({
          label: level.height ? level.height + 'p' : ('档位 ' + (index + 1)),
          value: String(index),
          active: current === index,
        });
      });
      this.menuEl.innerHTML = '<div class="mp-menu-label">清晰度</div>' + this._menuHTML('quality', list);
    } else if (kind === 'subtitle') {
      var track = this._currentTrack();
      items = [{ label: '关闭字幕', value: 'off', active: !track }];
      this.tracks.forEach(function (entry, index) {
        items.push({ label: entry.language || entry.name, value: String(index), active: track === entry });
      });
      this.menuEl.innerHTML = '<div class="mp-menu-label">字幕</div>' + this._menuHTML('subtitle', items);
    } else if (kind === 'danmaku') {
      var on = prefs.danmaku !== false;
      var scale = isFinite(prefs.danmakuScale) ? prefs.danmakuScale : 1;
      var opacity = isFinite(prefs.danmakuOpacity) ? prefs.danmakuOpacity : 0.85;
      this.menuEl.innerHTML = '<div class="mp-menu-label">弹幕</div>'
        + this._menuHTML('danmaku', [{ label: on ? '已开启' : '已关闭', value: 'toggle', active: on }])
        + '<div class="mp-menu-label">字号</div>'
        + this._menuHTML('danmaku-scale', [
          { label: '小', value: '0.8', active: Math.abs(scale - 0.8) < 0.05 },
          { label: '中', value: '1', active: Math.abs(scale - 1) < 0.05 },
          { label: '大', value: '1.3', active: Math.abs(scale - 1.3) < 0.05 },
        ])
        + '<div class="mp-menu-label">透明度</div>'
        + this._menuHTML('danmaku-opacity', [
          { label: '30%', value: '0.3', active: Math.abs(opacity - 0.3) < 0.05 },
          { label: '55%', value: '0.55', active: Math.abs(opacity - 0.55) < 0.05 },
          { label: '85%', value: '0.85', active: Math.abs(opacity - 0.85) < 0.05 },
          { label: '100%', value: '1', active: Math.abs(opacity - 1) < 0.05 },
        ]);
    }
    this.menuEl.hidden = false;
    this.shell.classList.add('is-menu-open');
    var anchor = this.controls ? this.controls.querySelector('[data-anchor="' + kind + '"]') : null;
    if (anchor && anchor.getBoundingClientRect && this.menuEl.getBoundingClientRect) {
      var shellRect = this.shell.getBoundingClientRect();
      var rect = anchor.getBoundingClientRect();
      var right = Math.max(8, shellRect.right - rect.right);
      this.menuEl.style.right = right + 'px';
    }
  }

  _menuHTML(kind, items) {
    return items.map(function (item) {
      return '<button type="button" class="mp-menu-item' + (item.active ? ' is-active' : '') + '"'
        + ' data-pick="' + kind + '" data-value="' + item.value + '">'
        + '<span>' + item.label + '</span>'
        + (item.active ? '<i class="bi bi-check2"></i>' : '')
        + '</button>';
    }).join('');
  }

  _closeMenu() {
    this.menuKind = '';
    if (this.menuEl) this.menuEl.hidden = true;
    this.shell.classList.remove('is-menu-open');
  }

  _pick(kind, value, remember) {
    var prefs = mpPrefs();
    if (kind === 'speed') {
      var rate = mpClamp(Number(value) || 1, 0.5, 2);
      this.video.playbackRate = rate;
      mpSavePrefs({ rate: rate });
      this._paintSpeed();
    } else if (kind === 'quality') {
      if (this.hls) {
        var level = Number(value);
        this.hls.currentLevel = isFinite(level) ? level : -1;
        this._flash(level < 0 ? '清晰度：自动' : '清晰度：' + (this.quality[level] ? this.quality[level].height + 'p' : level), 1500);
      }
    } else if (kind === 'subtitle') {
      this._selectTrack(value, remember !== false);
    } else if (kind === 'danmaku') {
      var on = prefs.danmaku === false;
      if (this.danmaku) this.danmaku.setEnabled(on);
      mpSavePrefs({ danmaku: on });
      this._flash(on ? '弹幕已开启' : '弹幕已关闭', 1200);
    } else if (kind === 'danmaku-scale') {
      var scale = Number(value) || 1;
      if (this.danmaku) this.danmaku.setFontScale(scale);
      mpSavePrefs({ danmakuScale: scale });
    } else if (kind === 'danmaku-opacity') {
      var opacity = Number(value) || 0.85;
      if (this.danmaku) this.danmaku.setOpacity(opacity);
      mpSavePrefs({ danmakuOpacity: opacity });
    }
    this._closeMenu();
    this._wake();
  }

  _selectTrack(value, remember) {
    var chosenIndex = value === 'off' ? -1 : Number(value);
    var self = this;
    this.tracks.forEach(function (track, index) {
      track.wanted = index === chosenIndex;
    });
    var chosen = chosenIndex >= 0 ? this.tracks[chosenIndex] : null;
    var video = this.video;
    if (video.textTracks) {
      for (var i = 0; i < video.textTracks.length; i += 1) video.textTracks[i].mode = 'disabled';
    }
    if (chosen) {
      if (chosen.node && chosen.node.readyState === 3) {
        try { chosen.node.remove(); } catch (err) { /* 忽略 */ }
        this._mountTrack(chosen, 1);
      } else if (chosen.node && chosen.node.track) {
        chosen.node.track.mode = 'showing';
      }
    }
    if (remember) mpSavePrefs({ subtitle: !!chosen });
    if (this.subtitleBtn) this.subtitleBtn.classList.toggle('is-on', !!chosen);
  }

  _currentTrack() {
    if (!this.video || !this.video.textTracks) return null;
    for (var i = 0; i < this.video.textTracks.length; i += 1) {
      if (this.video.textTracks[i].mode === 'showing') {
        var src = this.video.textTracks[i];
        for (var j = 0; j < this.tracks.length; j += 1) {
          if (this.tracks[j].node && this.tracks[j].node.track === src) return this.tracks[j];
        }
      }
    }
    return null;
  }

  _pip() {
    var video = this.video;
    if (document.pictureInPictureElement) {
      document.exitPictureInPicture().catch(function () {});
      return;
    }
    if (!document.pictureInPictureEnabled || !video.requestPictureInPicture) {
      this._flash('这个浏览器不支持画中画', 2000);
      return;
    }
    video.requestPictureInPicture().catch(function () {});
  }

  _fullscreen() {
    var shell = this.shell;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(function () {});
      return;
    }
    if (shell.requestFullscreen) shell.requestFullscreen().catch(function () {});
    else if (shell.webkitRequestFullscreen) shell.webkitRequestFullscreen();
    else this._flash('这个浏览器不支持全屏', 2000);
  }

  /* ------------------------------------------------------- 绘制 */
  _setTitle(title) {
    if (this.onTitle) this.onTitle(title, this.index);
    this._updateTitleClass();
  }

  _updateTitleClass() {
    if (!this.controls) return;
    var prev = this.controls.querySelector('[data-act="prev"]');
    var next = this.controls.querySelector('[data-act="next"]');
    if (prev) prev.disabled = this.index <= 0;
    if (next) next.disabled = !this.playlist.length || this.index >= this.playlist.length - 1;
  }

  _paintTime() {
    if (this.curEl) this.curEl.textContent = mpFmt(this.video.currentTime);
    if (this.durEl) this.durEl.textContent = mpFmt(this.duration());
    this._paintSeek(this.duration() ? this.video.currentTime / this.duration() : 0);
  }

  _paintSeek(ratio) {
    if (this.playedEl) this.playedEl.style.width = (mpClamp(ratio, 0, 1) * 100) + '%';
    if (this.seekEl && !this.seeking) this.seekEl.value = String(Math.round(mpClamp(ratio, 0, 1) * 1000));
  }

  _paintBuffer() {
    var video = this.video;
    var duration = this.duration();
    if (!this.bufferEl || !duration || !video.buffered || !video.buffered.length) return;
    var end = 0;
    for (var i = 0; i < video.buffered.length; i += 1) {
      if (video.buffered.start(i) <= video.currentTime + 0.5 && video.buffered.end(i) >= video.currentTime) {
        end = video.buffered.end(i);
        break;
      }
      end = Math.max(end, video.buffered.end(i));
    }
    this.bufferEl.style.width = (mpClamp(end / duration, 0, 1) * 100) + '%';
  }

  _paintPlay() {
    var playing = !this.video.paused && !this.video.ended;
    if (playing && this.flashEl && this.flashEl.textContent === '点一下画面开始播放') {
      this.flashEl.hidden = true;
    }
    var icon = this.controls ? this.controls.querySelector('[data-icon="play"]') : null;
    if (icon) icon.className = 'bi ' + (playing ? 'bi-pause-fill' : 'bi-play-fill');
    this.shell.classList.toggle('is-playing', playing);
    if (this.bigEl) this.bigEl.hidden = playing || this.video.ended || this.masking;
    if (this.danmaku) {
      if (playing) this.danmaku.start();
      else { this.danmaku.stop(); this.danmaku.draw(); }
    }
  }

  _paintSpeed() {
    var rate = Number(this.video.playbackRate) || 1;
    if (this.speedLabel) this.speedLabel.textContent = (rate % 1 === 0 ? rate.toFixed(1) : String(rate)) + 'x';
  }

  _paintVolume() {
    var video = this.video;
    var volume = video.muted ? 0 : video.volume;
    var icon = this.controls ? this.controls.querySelector('[data-icon="vol"]') : null;
    if (icon) {
      var name = volume === 0 ? 'volume-mute-fill'
        : volume < 0.5 ? 'volume-down-fill' : 'volume-up-fill';
      icon.className = 'bi bi-' + name;
    }
    if (this.volEl && document.activeElement !== this.volEl) {
      this.volEl.value = String(Math.round((video.muted ? 0 : video.volume) * 100));
    }
  }

  _onMeta() {
    this._paintTime();
    var duration = this.duration();
    var saved = this.restored ? null : mpProgressGet(this.key);
    // 门槛按片长算：长片 20 秒后才值得提示，短片（几十秒的片段）3 秒就够。
    // 写死 20 秒会让 30 秒的测试片永远弹不出续播，体验上也不合理。
    var startAt = Math.min(20, duration * 0.1);
    if (saved && duration && saved.t > startAt && saved.t < duration - 5) {
      this.resumeAt = saved.t;
      if (this.resumeEl) {
        var label = this.resumeEl.querySelector('[data-resume-text]');
        if (label) label.textContent = '上次看到 ' + mpFmt(saved.t);
        this.resumeEl.hidden = false;
        // 先停住：否则提示还挂着，画面已经从头播了十几秒
        if (!this.video.paused) this.video.pause();
      }
    }
    this.restored = true;
    this._paintBuffer();
  }

  _onTime() {
    var now = Date.now();
    this._paintTime();
    this._paintBuffer();
    if (now - this.saveTimer > 5000) this._savePos();
    if (this.video.paused && this.danmaku) this.danmaku.draw();
  }

  _saveSoon() {
    this.saveTimer = Date.now();
  }

  _savePos() {
    this.saveTimer = Date.now();
    var duration = this.duration();
    var time = this.video.currentTime;
    if (!this.key || !duration) return;
    if (time < 5 || time > duration - 5) return;
    mpProgressSet(this.key, time, duration);
  }

  _onEnded() {
    this._savePos();
    mpProgressClear(this.key);
    this._flash('本集播放结束', 2200);
    if (this.index + 1 < this.playlist.length) this._showNext();
  }

  _showNext() {
    var next = this.playlist[this.index + 1];
    if (!next || !this.nextEl) return;
    // 只清旧定时器，不要走 _cancelNext(true)：它会把 countdown 一起归零，
    // 结果「5 秒后连播」变成 1 秒后就跳下一集。
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    this.countdownTimer = 0;
    this.countdown = 5;
    var titleEl = this.nextEl.querySelector('[data-next-title]');
    if (titleEl) titleEl.textContent = '即将播放：' + (next.title || '下一集');
    this.nextEl.hidden = false;
    this._paintCountdown();
    var self = this;
    this.countdownTimer = setInterval(function () {
      self.countdown -= 1;
      if (self.countdown <= 0) {
        self._cancelNext();
        self.playItem(self.index + 1);
        return;
      }
      self._paintCountdown();
    }, 1000);
  }

  _paintCountdown() {
    if (!this.nextEl) return;
    var titleEl = this.nextEl.querySelector('[data-next-title]');
    if (titleEl) {
      var title = (this.playlist[this.index + 1] || {}).title || '下一集';
      titleEl.textContent = '即将播放：' + title + '（' + this.countdown + ' 秒）';
    }
  }

  _cancelNext(keepElement) {
    if (this.countdownTimer) clearInterval(this.countdownTimer);
    this.countdownTimer = 0;
    this.countdown = 0;
    if (!keepElement && this.nextEl) this.nextEl.hidden = true;
  }

  _mask(show, text) {
    this.masking = !!show;
    if (this.mask) {
      this.mask.style.display = show ? '' : 'none';
      if (text && this.maskLabel) this.maskLabel.textContent = text;
      return;
    }
  }

  _flash(text, timeout) {
    if (!this.flashEl) return;
    this.flashEl.textContent = text;
    this.flashEl.hidden = false;
    clearTimeout(this.flashTimer);
    if (timeout !== 0) {
      var self = this;
      this.flashTimer = setTimeout(function () { self.flashEl.hidden = true; }, timeout || 2000);
    }
  }

  _wake() {
    if (!this.shell) return;
    this.shell.classList.remove('is-idle');
    clearTimeout(this.hideTimer);
    if (!this.video.paused) {
      var self = this;
      this.hideTimer = setTimeout(function () { self.shell.classList.add('is-idle'); }, 2800);
    }
  }

  _onError() {
    var error = this.video.error;
    var code = error ? error.code : 0;
    var message = code === 2 ? '网络错误，视频加载失败'
      : code === 3 ? '解码失败，这个文件可能不是浏览器支持的编码'
        : code === 4 ? '地址不可用，或服务器不允许这种请求'
          : '播放出错了';
    this._mask(true, message + '。可换个源，或下载后用本地播放器看。');
    this._flash(message, 4000);
  }

  _onKey(event) {
    if (!this.isOpen() || mpIsTyping(event.target)) return;
    var key = event.key;
    var handled = true;
    switch (key) {
      case ' ':
      case 'Space':
      case 'Spacebar':
      case 'k':
      case 'K':
        this.toggle();
        break;
      case 'ArrowLeft':
        this.nudge(event.shiftKey ? -10 : -5);
        break;
      case 'ArrowRight':
        this.nudge(event.shiftKey ? 10 : 5);
        break;
      case 'j':
      case 'J':
        this.nudge(-10);
        break;
      case 'l':
      case 'L':
        this.nudge(10);
        break;
      case 'ArrowUp':
        this.setVolume(0.1);
        break;
      case 'ArrowDown':
        this.setVolume(-0.1);
        break;
      case 'm':
      case 'M':
        this.video.muted = !this.video.muted;
        mpSavePrefs({ muted: this.video.muted });
        this._paintVolume();
        break;
      case 'f':
      case 'F':
        this._fullscreen();
        break;
      case 'p':
      case 'P':
        this._pip();
        break;
      case 'n':
      case 'N':
        this.playItem(this.index + 1);
        break;
      case 'c':
      case 'C':
        this._pick('subtitle', this._currentTrack() ? 'off' : '0');
        break;
      case 'd':
      case 'D':
        this._pick('danmaku', 'toggle');
        break;
      case '<':
      case ',':
        this._pick('speed', String(Math.max(0.5, (Number(this.video.playbackRate) || 1) - 0.25)));
        break;
      case '>':
      case '.':
        this._pick('speed', String(Math.min(2, (Number(this.video.playbackRate) || 1) + 0.25)));
        break;
      case 'Escape':
        this._closeMenu();
        break;
      default:
        handled = false;
    }
    if (handled) event.preventDefault();
  }

  isOpen() {
    if (!this.shell) return false;
    var modal = this.shell.closest ? this.shell.closest('.modal') : null;
    return !modal || modal.classList.contains('show');
  }

  _destroyHls() {
    if (this.hls) {
      try { this.hls.destroy(); } catch (err) { /* 忽略 */ }
      this.hls = null;
    }
  }

  destroy() {
    this._savePos();
    this._cancelNext();
    this._destroyHls();
    this._closeMenu();
    if (this.danmaku) this.danmaku.stop();
    try { this.video.pause(); } catch (err) { /* 忽略 */ }
    this.video.removeAttribute('src');
    try { this.video.load(); } catch (err) { /* 忽略 */ }
    this.shell.classList.remove('is-playing', 'is-buffering', 'is-idle');
  }
}

window.MoDanmaku = MoDanmaku;
window.MoPlayer = MoPlayer;
