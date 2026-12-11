/* ============================================================
   动漫下载机 · 启动与骨架：全局 state、boot() 初始化流程、视图切换、Socket 连接
   ------------------------------------------------------------
   由原 static/js/app.js（单文件 3021 行）按职责拆出，
   所有文件都是普通脚本（非 ES module），共享全局作用域。
   加载顺序见 templates/index.html 底部的 <script> 列表。
   ============================================================ */
const state = {
  meta: null,
  sources: [],
  sourceTypes: [],
  schemes: {},
  settings: {},
  search: null,
  lastKeyword: null,
  currentAnime: null,
  lastSlot: null,
  episodes: [],
  editingSourceId: null,
  sortable: null,
  folderPickTarget: 'download_dir',
  tasks: [],
  stats: {},
  lastFinished: {},
  autoScroll: true,
  taskFilter: 'all',
  collapsedGroups: {},
  lastSearchMethod: '',
  sourceSortMode: 'manual',
  // 检索结果里用户为某部番显式选过的源：{ 番剧名: source_id }
  pickedSource: {},
};

/* ============================================================
   初始化
   ============================================================ */
/* ============================================================
   免责声明（首次使用必须同意）
   ------------------------------------------------------------
   未同意时不加载任何功能：检索、下载、源管理全都不可用。
   同意状态存在设置里（disclaimer_accepted / disclaimer_version），
   条款版本提高后会自动要求重新确认。
   ============================================================ */

async function ensureDisclaimer() {
  let resp;
  try {
    resp = await api('/api/disclaimer');
  } catch (err) {
    return true;                       // 接口异常不该把程序锁死
  }
  if (!resp || !resp.ok) return true;   // 同上
  if (resp.data && resp.data.accepted) return true;

  const check = $('#disclaimer-agree');
  const accept = $('#btn-disclaimer-accept');
  const exit = $('#btn-disclaimer-exit');
  if (!check || !accept || !exit) return true;   // 模板缺失时放行

  check.checked = false;
  accept.disabled = true;
  check.onchange = () => { accept.disabled = !check.checked; };

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };

    accept.onclick = async () => {
      accept.disabled = true;
      const r = await api('/api/disclaimer', 'POST', { accept: true });
      if (!r.ok) {
        toastErr('记录同意状态失败：' + (r.error || '未知错误'));
        accept.disabled = false;
        return;
      }
      hideModal('modal-disclaimer');
      finish(true);
    };

    exit.onclick = () => {
      // 浏览器只允许脚本关闭「由脚本打开」的窗口，多数情况关不掉，
      // 所以关不掉就换成一块挡住整页的提示
      try { window.open('', '_self'); window.close(); } catch (err) { /* 忽略 */ }
      setTimeout(() => {
        showExitedScreen();
        finish(false);
      }, 300);
    };

    showModal('modal-disclaimer');
  });
}

/** 用户选择「不同意」后挡屏。 */

function showExitedScreen() {
  hideModal('modal-disclaimer');
  document.querySelectorAll('.modal-backdrop').forEach((n) => n.remove());
  document.body.classList.remove('modal-open');
  if (document.getElementById('disclaimer-exited')) return;
  const wrap = document.createElement('div');
  wrap.id = 'disclaimer-exited';
  wrap.className = 'disclaimer-exited';
  wrap.innerHTML = `
    <div class="disclaimer-exited-card">
      <i class="bi bi-slash-circle"></i>
      <h4>已停止</h4>
      <p>你未同意使用条款，程序不会运行。</p>
      <p class="text-dim" style="font-size:12.5px">
        如果这是误操作，点下面的按钮重新阅读条款。</p>
      <button class="btn btn-outline-light btn-sm" onclick="location.reload()">
        <i class="bi bi-arrow-clockwise"></i> 重新载入</button>
    </div>`;
  document.body.appendChild(wrap);
}

async function boot() {
  installNav();
  installEvents();

  const meta = await api('/api/meta');
  if (!meta.ok) {
    toastErr('无法连接后端服务：' + (meta.error || '未知错误'));
    return;
  }
  state.meta = meta.data;
  state.sourceTypes = meta.data.source_types || [];
  state.schemes = meta.data.naming_schemes || {};
  setFfmpegState(meta.data.ffmpeg);
  setFrontendVersion(meta.data.version);

  // 首次使用：必须同意免责声明，否则不加载任何功能
  const agreed = await ensureDisclaimer();
  if (!agreed) return;

  fillSourceTypeSelect();
  await loadSettings();
  await loadSources();
  await loadSearchHistory();
  await refreshTasks();
  await refreshLogs();
  await refreshStats();
  views.ticker(currentView());
  connectSocket();
  setInterval(refreshStats, 6000);
  setInterval(() => { if (currentView() === 'tasks') refreshTasks(true); }, 2500);

  // 只有显式带 ?q=关键字 / ?keyword=关键字 时才自动检索（便于分享/收藏）。
  // 不带参数时**不预填**任何关键字：输入框保持空白，检索历史用下面的快捷标签点选
  const params = new URLSearchParams(location.search);
  const preset = params.get('q') || params.get('keyword');
  const mode = params.get('mode');
  if (mode && $('#search-mode')) $('#search-mode').value = mode;
  if (preset) {
    $('#search-keyword').value = preset;
    doSearch();
  }
}

const FRONTEND_BUILD = '20261013-2';

function setFrontendVersion(backendVersion) {
  const node = $('#tick-front');
  if (!node) return;
  node.textContent = `前端 ${FRONTEND_BUILD}`;
  node.title = '前端脚本构建号；若与后端版本不符，刷新页面（Ctrl+F5）即可更新';
}

function setFfmpegState(available) {
  const node = $('#foot-ffmpeg');
  if (!node) return;
  node.innerHTML = available
    ? '<i class="bi bi-check2"></i> ffmpeg 已就绪（输出 mp4）'
    : '<i class="bi bi-exclamation-triangle"></i> 无 ffmpeg（输出 .ts）';
  node.dataset.state = available ? 'ok' : 'warn';
}

function currentView() {
  const active = $('.view.active');
  return active ? active.id.replace('view-', '') : 'search';
}

/** 切视图时让页头与卡片分层浮起一次；Socket 推送造成的重绘不走这里 */
function playViewEntrance(view) {
  if (!view) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (document.documentElement.dataset.anim === 'off') return;
  view.classList.remove('fx-enter');
  void view.offsetWidth;                 // 重新触发动画
  view.classList.add('fx-enter');
  clearTimeout(view.__fxTimer);
  view.__fxTimer = setTimeout(() => view.classList.remove('fx-enter'), 900);
}

let navView = null;
/* 每个视图只在本次加载里第一次打开时播入场。标签是高频操作，
   每次切都让整页重新浮起 = 连续点就是抽搐。 */

function switchView(name) {
  // 点的就是当前这一页：整页入场不再重播（否则每点一下整屏都重新浮起一次）
  const repeat = navView === name;
  navView = name;
  $$('.tab').forEach((item) => item.classList.toggle('active', item.dataset.view === name));
  $$('.view').forEach((view) => view.classList.toggle('active', view.id === `view-${name}`));
  views.ticker(name);
  // 每次切页都播一次入场（点当前页除外）：用户切到任一标签都该看到反馈，
  // 只首访播会让「第二次进来什么都没有」看起来像坏了。整屏淡入已删，
  // 这里只是子元素错峰浮起（transform/opacity，不触发布局）。
  if (!repeat) playViewEntrance($('#view-' + name));
  if (location.hash !== `#${name}`) history.replaceState(null, '', `#${name}`);
  if (name === 'library') {
    // 已经有上一帧的列表时立刻播，别等 /api/library 回来（实测 130ms，
    // 那时页头早浮完，动画会显得是后补的一下）。列表为空才让 views.library
    // 渲染完再补播；数据没变时 views.library 不重建 DOM，但会原地重播。
    const libBox = $('#library-list');
    const hasItems = !!(libBox && libBox.querySelector('.lib-anime'));
    state.__libEnterPending = !hasItems;
    if (hasItems) requestAnimationFrame(() => views.playLibEntrance());
    loadLibrary();
  }
  if (name === 'tasks') {
    // 已经有上一帧的任务列表时立刻播，别等 /api/tasks 回来（实测 600ms，
    // 那时卡片早浮完了，动画会显得是后补的一下）。列表还是空的才让
    // refreshTasks 渲染完之后补播。
    const listBox = $('#task-list');
    const hasRows = !!(listBox && listBox.querySelector('.task-group, .task-row'));
    state.__taskEnterPending = !hasRows;
    if (hasRows) requestAnimationFrame(() => views.playTaskEntrance());
    refreshTasks();
  }
  if (name === 'sources') loadSources();
  if (name === 'music' && typeof loadMusicTasks === 'function') loadMusicTasks();
  if (name === 'logs') refreshLogs();
}

function installNav() {
  $$('.tab').forEach((item) => item.addEventListener('click', () => switchView(item.dataset.view)));
  window.addEventListener('hashchange', () => {
    const name = (location.hash || '').replace('#', '');
    if (name && $(`#view-${name}`)) switchView(name);
  });
  const initial = (location.hash || '').replace('#', '');
  if (initial && $(`#view-${initial}`)) switchView(initial);
}

/* ============================================================
   Socket.IO 实时通道
   ============================================================ */

function connectSocket() {
  if (typeof io === 'undefined') {
    $('#conn-state').textContent = '轮询模式';
    return;
  }
  const socket = io({ transports: ['websocket', 'polling'] });
  socket.on('connect', () => { $('#conn-state').textContent = '已连接'; });
  socket.on('disconnect', () => { $('#conn-state').textContent = '连接已断开'; });
  socket.on('log', (entry) => {
    if (currentView() === 'logs' || entry.level === 'ERROR') {
      views.appendLog(entry, state.autoScroll !== false);
    }
  });
  socket.on('task_update', (snapshot) => {
    const index = state.tasks.findIndex((t) => t.id === snapshot.id);
    if (index >= 0) {
      state.tasks[index] = { ...state.tasks[index], ...snapshot };
      renderTaskList();
    } else {
      refreshTasks(true);
    }
    if (snapshot.status === 'completed' && state.lastFinished[snapshot.id] !== 'completed') {
      state.lastFinished[snapshot.id] = 'completed';
      const task = state.tasks.find((t) => t.id === snapshot.id) || {};
      toastOk(`下载完成：${task.anime_name || ''} ${task.episode_name || ''}`);
    }
    if (snapshot.status === 'failed' && state.lastFinished[snapshot.id] !== 'failed') {
      state.lastFinished[snapshot.id] = 'failed';
      toastErr(`下载失败：${snapshot.error || '未知错误'}`);
    }
    refreshStats();
  });
  socket.on('task_removed', () => refreshTasks(true));
  socket.on('tasks_cleared', () => refreshTasks(true));
  socket.on('ffmpeg_status', () => { if ($('#ffmpeg-status')) loadFfmpegStatus(true); });
  // 音乐下载进度：推一条就把本地那条替换掉再重绘，不重建整个列表
  socket.on('music_update', (task) => { if (typeof onMusicUpdate === 'function') onMusicUpdate(task); });
  state.socket = socket;
}

/* ============================================================
   数据加载
   ============================================================ */
/** 把源列表与检索页的源选择器一起刷新（顺序一变两处都要跟）。 */

/* ============================================================
   有背景图时：滚动期间临时撤掉卡片模糊（html.is-scrolling）
   ------------------------------------------------------------
   卡片 blur(14px) 把自定义背景图磨成低频色块，面板才像一块玻璃；
   但滚动时每个玻璃面板都要重新采样背景，长列表会掉帧
   （F52 实测 113 行卡片 blur 让滚动 p95 从 16.8ms 升到 33ms）。
   所以滚动中撤掉模糊，停手 220ms 再恢复 —— 模糊本身是低频的，
   恢复时几乎看不出跳变。
   ============================================================ */
/* 番剧库展开某一部时，剧集列表轻浮入一次。
   details 的 toggle 事件不冒泡，必须在捕获阶段收。 */
document.addEventListener('toggle', (event) => {
  const card = event.target;
  if (!card || !card.classList || !card.classList.contains('lib-anime') || !card.open) return;
  const body = card.querySelector('.lib-eps');
  if (!body) return;
  body.classList.remove('fx-eps-in');
  void body.offsetWidth;
  body.classList.add('fx-eps-in');
  clearTimeout(body.__fxTimer);
  body.__fxTimer = setTimeout(() => body.classList.remove('fx-eps-in'), 420);
}, true);

/* 曾经这里有一个 installGlassScrollGuard：滚动时给 html 挂 .is-scrolling，
   让卡片在滚动期间撤掉 backdrop-filter。实测保留模糊反而更稳（p95 16.9ms、
   长帧 0），而开关本身要重新栅格化整块卡片，会出现 91ms 长帧，卡片里的
   背景在滚动开始/结束时清晰度突变 —— 用户感受就是「背景有延迟」。
   已删除，模糊常驻。 */


/* ============================================================
   番剧库收起：details 原生关闭是瞬间的
   ------------------------------------------------------------
   展开走浏览器默认（高度撑开 + 剧集列表 fx-eps-in 浮入），
   收起没有过渡，看起来像被"啪"地切掉。
   这里在 summary 上拦一次 click：先把 .lib-eps 的高度、
   上下内边距、分隔线一起收到 0（240ms），收完再把 details
   关掉。内联样式 + 先写起始值再改目标值，保证过渡真的触发。
   ============================================================ */
(function installLibCollapse() {
  const root = document.documentElement;
  const off = () =>
    root.dataset.anim === 'off' ||
    (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!target || !target.closest) return;
    const summary = target.closest('.lib-anime > summary');
    if (!summary) return;
    const card = summary.parentElement;
    if (!card || !card.open) return;
    const body = card.querySelector('.lib-eps');
    if (!body || off()) return;

    event.preventDefault();

    const from = body.getBoundingClientRect().height;
    body.style.transition =
      'height 240ms cubic-bezier(.16,1,.3,1), padding-top 240ms cubic-bezier(.16,1,.3,1), ' +
      'padding-bottom 240ms cubic-bezier(.16,1,.3,1), opacity 160ms linear, border-top-color 160ms linear';
    body.style.overflow = 'hidden';
    body.style.height = from + 'px';
    void body.offsetHeight;

    body.style.height = '0px';
    body.style.paddingTop = '0px';
    body.style.paddingBottom = '0px';
    body.style.borderTopColor = 'transparent';
    body.style.opacity = '0';

    clearTimeout(body.__collapseTimer);
    body.__collapseTimer = setTimeout(() => {
      card.open = false;
      body.style.transition = '';
      body.style.overflow = '';
      body.style.height = '';
      body.style.paddingTop = '';
      body.style.paddingBottom = '';
      body.style.borderTopColor = '';
      body.style.opacity = '';
    }, 250);
  }, true);
})();
