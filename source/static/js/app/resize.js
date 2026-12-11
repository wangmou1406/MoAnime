/* ============================================================
   可拖拽布局：侧栏宽度 / 主区宽度 / 番剧块高度 / 长列表卡高度
   ------------------------------------------------------------
   四个把手都只改一个 CSS 变量（--sidebar-w / --main-w /
   --librow-h / --card-h），拖动时不动任何子元素，所以重排只发生
   在 grid 列宽和那一个容器的 max-height 上。
   番剧块与卡片高度为 0 表示「不限高」，拖动时从当前实际高度起算，
   拖到哪儿就存到哪儿；双击把手复位。
   尺寸存进 /api/settings 的 custom_layout，和主题一起跟随账号；
   config.update 只收 DEFAULT_SETTINGS 里的键或 custom_ 前缀，
   用 custom_layout 不必改后端。
   ============================================================ */
(function installLayoutResize() {
  const root = document.documentElement;
  const DEFAULTS = { sidebar: 232, main: 1064, librow: 0, card: 0 };
  const LIMITS = { sidebar: [180, 380], main: [720, 1680], librow: [80, 1000], card: [200, 1400] };
  const state = { ...DEFAULTS };
  let saveTimer = 0;
  let ensureTimer = 0;

  const clamp = (value, [lo, hi]) => Math.max(lo, Math.min(hi, Math.round(value)));

  function apply(patch) {
    Object.assign(state, patch || {});
    root.style.setProperty('--sidebar-w', state.sidebar + 'px');
    root.style.setProperty('--main-w', state.main + 'px');
    if (state.librow > 0) {
      root.dataset.librow = '1';
      root.style.setProperty('--librow-h', state.librow + 'px');
    } else {
      delete root.dataset.librow;
      root.style.removeProperty('--librow-h');
    }
    if (state.card > 0) {
      root.dataset.cardh = '1';
      root.style.setProperty('--card-h', state.card + 'px');
    } else {
      delete root.dataset.cardh;
      root.style.removeProperty('--card-h');
    }
  }

  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { api('/api/settings', 'POST', { custom_layout: { ...state } }); } catch (err) { /* 存不上不影响拖动 */ }
    }, 420);
  }

  function bind(el, kind) {
    const vertical = kind === 'sidebar' || kind === 'main';
    el.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const origin = vertical ? event.clientX : event.clientY;
      let base = state[kind];
      if (!base) {
        // 还没限高过：从当前实际高度起算，避免第一次拖动「跳」到某个默认值
        const box = kind === 'librow'
          ? el.closest('.lib-anime') && el.closest('.lib-anime').querySelector('.lib-eps')
          : el.closest('.card') && el.closest('.card').querySelector('.card-body.flush');
        base = Math.round((box && box.getBoundingClientRect().height) || 320);
        // 卡片还没限高时它有整页那么高，直接从这里起算等于永远只能往下拉；
        // 从「一屏左右」起算，往上一拖就收成可滚动的高度。
        if (kind === 'card') base = Math.min(base, Math.round(window.innerHeight * 0.85));
      }
      el.classList.add('is-dragging');
      root.classList.add('is-resizing');
      try { el.setPointerCapture(event.pointerId); } catch (err) { /* 合成事件没有真实指针 */ }

      const move = (ev) => {
        const delta = (vertical ? ev.clientX : ev.clientY) - origin;
        apply({ [kind]: clamp(base + delta, LIMITS[kind]) });
      };
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        el.classList.remove('is-dragging');
        root.classList.remove('is-resizing');
        persist();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    });

    el.addEventListener('dblclick', () => {
      apply({ [kind]: DEFAULTS[kind] });
      persist();
    });
  }

  function makeHandle(kind, cls, title) {
    const el = document.createElement('div');
    el.className = 'splitter ' + cls;
    el.dataset.split = kind;
    el.title = title;
    el.setAttribute('role', 'separator');
    el.setAttribute('aria-orientation', kind === 'sidebar' || kind === 'main' ? 'vertical' : 'horizontal');
    bind(el, kind);
    return el;
  }

  function ensure() {
    const sidebar = document.querySelector('.app-shell > .sidebar');
    if (sidebar && !sidebar.querySelector(':scope > .splitter')) {
      sidebar.appendChild(makeHandle('sidebar', 'splitter-v', '拖动调整侧栏宽度，双击复位'));
    }
    const main = document.querySelector('.main');
    if (main && !main.querySelector(':scope > .splitter')) {
      main.appendChild(makeHandle('main', 'splitter-v', '拖动调整主区宽度，双击复位'));
    }
    // 把手挂在 details 上而不是 .lib-eps 里：.lib-eps 限高后自己是滚动容器，
    // 把手放在里面会跟着内容滚走，抓不到。
    document.querySelectorAll('#library-list .lib-anime[open]').forEach((card) => {
      if (!card.querySelector(':scope > .splitter-h')) {
        card.appendChild(makeHandle('librow', 'splitter-h', '拖动调整剧集区高度，双击不限高'));
      }
    });
    document.querySelectorAll('.card').forEach((card) => {
      if (card.classList.contains('has-splitter')) return;
      const list = card.querySelector('#task-list, .rack, .log-box');
      if (!list) return;
      const head = card.querySelector(':scope > .card-head');
      if (!head) return;
      // 滚动容器取「卡片里包住这个列表的直接子元素」：任务页的 #task-list
      // 并不在 .card-body.flush 里，日志卡又没有 flush 这层，按名字猜会漏。
      const scroller = Array.from(card.children).find((el) => el !== head && el.contains(list));
      if (!scroller) return;
      scroller.dataset.scroll = '1';
      card.classList.add('has-splitter');
      const grip = makeHandle('card', 'splitter-grip', '上下拖动调整卡片高度，双击复位');
      grip.innerHTML = '<i class="bi bi-arrows-vertical" aria-hidden="true"></i>';
      grip.setAttribute('aria-label', '调整卡片高度');
      head.appendChild(grip);
    });
  }

  const scheduleEnsure = () => {
    clearTimeout(ensureTimer);
    ensureTimer = setTimeout(ensure, 180);
  };

  async function load() {
    try {
      const resp = await api('/api/settings');
      const saved = resp && resp.data && resp.data.settings && resp.data.settings.custom_layout;
      if (saved && typeof saved === 'object') {
        apply({
          sidebar: clamp(Number(saved.sidebar) || DEFAULTS.sidebar, LIMITS.sidebar),
          main: clamp(Number(saved.main) || DEFAULTS.main, LIMITS.main),
          librow: Math.max(0, Math.min(LIMITS.librow[1], Number(saved.librow) || 0)),
          card: Math.max(0, Math.min(LIMITS.card[1], Number(saved.card) || 0)),
        });
      } else {
        apply({});
      }
    } catch (err) {
      apply({});
    }
    ensure();
  }

  document.addEventListener('toggle', scheduleEnsure, true);
  document.addEventListener('click', (event) => {
    if (event.target && event.target.closest && event.target.closest('.tab')) scheduleEnsure();
  });
  // 列表是异步渲染的（任务/源/日志/番剧库），挂一个粗粒度观察者补把手
  if (window.MutationObserver) {
    new MutationObserver(scheduleEnsure).observe(document.body, { childList: true, subtree: true });
  }
  window.LayoutResize = { apply, ensure, state };

  load();
})();
