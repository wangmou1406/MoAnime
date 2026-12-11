/* ============================================================
   自绘下拉菜单（select-menu）
   ------------------------------------------------------------
   原生的 <select> 弹出层是浏览器窗口，CSS/transition 拿不到，
   所以给指定的 select 换成「按钮 + 菜单」，原生 select 仍留在
   DOM 里当数据源：选择后写回 value 并派发 change，原有监听照常。

   用法：<select data-select-menu ...>，脚本加载后自动接管。
   ============================================================ */
(function () {
  'use strict';

  const MAX_OPEN = 1;
  let openMenu = null;

  function labelOf(select) {
    const opt = select.options[select.selectedIndex];
    return opt ? opt.textContent.trim() : '';
  }

  function close(menu) {
    if (!menu) return;
    menu.wrap.classList.remove('open');
    menu.trigger.setAttribute('aria-expanded', 'false');
    if (openMenu === menu) openMenu = null;
  }

  function open(menu) {
    if (openMenu && openMenu !== menu) close(openMenu);
    if (menu.sync) menu.sync();
    menu.wrap.classList.add('open');
    menu.trigger.setAttribute('aria-expanded', 'true');
    menu.setActive(menu.select.selectedIndex);
    openMenu = menu;
  }

  function enhance(select) {
    if (!select || select.dataset.selectMenu === '1') return null;
    select.dataset.selectMenu = '1';

    const wrap = document.createElement('div');
    wrap.className = 'select-menu';
    // 触发器宽度跟着原来的 select 走，避免「宽下拉变成小胶囊」的跳变
    const box = select.getBoundingClientRect();
    if (box.width > 24) wrap.style.minWidth = Math.round(box.width) + 'px';

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'select-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');

    const value = document.createElement('span');
    value.className = 'select-value';
    value.textContent = labelOf(select);
    const caret = document.createElement('i');
    caret.className = 'bi bi-chevron-down select-caret';
    trigger.append(value, caret);

    const popup = document.createElement('div');
    popup.className = 'select-popup';
    popup.setAttribute('role', 'listbox');

    const menu = {
      select, wrap, trigger, popup,
      active: -1,
      setActive(i) {
        menu.active = i;
        [...popup.children].forEach((li, idx) => {
          li.classList.toggle('active', idx === i);
        });
      },
      // 选项是 JS 之后才填的（弹窗里的命名方案、剧集列表等），
      // 建菜单时拍一次快照不够，打开前与 select 变动时都要重新同步。
      sync() {
        popup.textContent = '';
        [...select.options].forEach((opt, i) => {
          const li = document.createElement('div');
          li.className = 'select-option';
          li.setAttribute('role', 'option');
          li.setAttribute('aria-selected', i === select.selectedIndex ? 'true' : 'false');
          li.textContent = opt.textContent.trim();
          li.addEventListener('click', () => menu.commit(i));
          popup.append(li);
        });
        const text = labelOf(select);
        value.textContent = text;
        if (!text) value.textContent = '请选择';
        if (!wrap.style.minWidth) wrap.style.minWidth = '132px';
        menu.setActive(select.selectedIndex);
      },
      commit(i) {
        const opt = select.options[i];
        if (!opt) return;
        const changed = select.selectedIndex !== i;
        select.selectedIndex = i;
        value.textContent = labelOf(select);
        [...popup.children].forEach((li, idx) => {
          li.setAttribute('aria-selected', idx === i ? 'true' : 'false');
        });
        close(menu);
        if (changed) select.dispatchEvent(new Event('change', { bubbles: true }));
      },
    };

    menu.sync();
    new MutationObserver(() => menu.sync()).observe(select, { childList: true });

    select.classList.add('select-native');
    select.parentNode.insertBefore(wrap, select);
    wrap.append(trigger, popup, select);

    trigger.addEventListener('click', (e) => {
      e.stopPropagation();
      if (wrap.classList.contains('open')) close(menu);
      else open(menu);
    });

    trigger.addEventListener('keydown', (e) => {
      const total = popup.children.length;
      if (!total) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        if (wrap.classList.contains('open')) menu.commit(menu.active);
        else open(menu);
      } else if (e.key === 'Escape') {
        close(menu);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!wrap.classList.contains('open')) open(menu);
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const next = (menu.active + step + total) % total;
        menu.setActive(next);
        const li = popup.children[next];
        if (li && li.scrollIntoView) li.scrollIntoView({ block: 'nearest' });
      }
    });

    return menu;
  }

  // 全站接管：不再只认 data-select-menu，也不再把数量卡在 1 个。
  // 浏览器原生弹层是窗口，CSS 拿不到（方角 + 灰条选中），跟玻璃界面完全两套。
  // 想保留原生行为的 select 加 data-native。
  function enhanceAll(root) {
    const list = (root || document).querySelectorAll('select:not([data-native])');
    let last = null;
    list.forEach((sel) => { last = enhance(sel) || last; });
    return last;
  }

  document.addEventListener('click', () => close(openMenu));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close(openMenu);
  });

  window.SelectMenu = { enhance, enhanceAll, close: () => close(openMenu) };

  document.addEventListener('DOMContentLoaded', () => enhanceAll(document));

  // 视图与弹窗是 JS 渲染的，新出现的 select 也要接管
  let pending = 0;
  const mo = new MutationObserver(() => {
    clearTimeout(pending);
    pending = setTimeout(() => enhanceAll(document), 120);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });
})();
