/* 液态玻璃：按 github.com/xiaojiaenen/liquid-glass 的引擎重写（m10002「换成…」）。
   参考源码（已抓在 tools/xj-ref/）：
     src/lib/displacementMap.ts  calculateDisplacementMap1D / 2D / calculateSpecularHighlight
     src/lib/LiquidGlassFilter.tsx  滤镜链：blur → feImage(位移) → feDisplacementMap → saturate →
                                    feImage(镜面) → feComponentTransfer → feBlend(screen)
     src/lib/tokens.ts  glassPresets：pill 10/38、control 16/62、card 26/100，refractionScale 统一 φ 的倒数 .618
   与原实现一致的关键点（此前自己实现时改错的地方）：
     · 剖面按「表面法线 + Snell 折射 + 穿玻璃厚度的水平偏移」求，再除以 max(|profile|) 归一化；
     · 贴图里写 128 ± 比例*127，feDisplacementMap 的 scale = 2 × bezelWidth × refractionScale，
       于是边缘最大位移正好是 bezelWidth × 0.618 像素；
     · 镜面环带宽 1.5px、光源 60°，走 feBlend mode=screen（不是普通的叠加）；
     · 预模糊只有 0.2–0.5px——折射靠位移而不是糊，这是「透镜」与「毛玻璃」的分界。
   大元素（卡片、侧栏）不能按原始尺寸生成贴图（1254×12604 会卡死），按最长边 420px 缩放后由
   feImage preserveAspectRatio=none 拉回，方向与比例不变。 */
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var MAX_MAP_SIDE = 420;
  var SAMPLES = 128;
  var REFRACTIVE_INDEX = 1.5;
  var SPECULAR_ANGLE = 60;
  var SPECULAR_RIM = 1.5;
  var SATURATE = 1.3;

  var PRESETS = {
    pill: { bezelWidth: 10, glassThickness: 38, refractionScale: 0.618, blur: 0.2 },
    control: { bezelWidth: 16, glassThickness: 62, refractionScale: 0.618, blur: 0.35 },
    card: { bezelWidth: 26, glassThickness: 100, refractionScale: 0.618, blur: 0.5 }
  };

  // 每块玻璃都要生成两张贴图，数量必须收着：任务页 157 行 × 每行 6 个按钮，
  // 全挂上去会一次生成上千张 canvas（实测 637 个），页面直接卡住。
  // 只给「眼睛会停留」的层上折射，列表里的小按钮与徽标不上。
  var TARGETS = [
    { sel: '.card, .lib-anime, .speed-card, .app-shell > .sidebar', preset: 'card', limit: 16 },
    { sel: '.modal-content, .ops-menu, .job-panel, .toast-item, .select-popup', preset: 'control', limit: 12 },
    { sel: '.btn, .form-control, .form-select, .select-trigger', preset: 'control', limit: 28,
      skip: '.task-row, .rack-row, .lib-ep, .log-line' }
  ];

  var svg = null;
  var seq = 0;
  var timer = 0;
  var observer = null;
  var watched = new WeakSet();

  /* ---------- 参考实现：calculateDisplacementMap1D ---------- */

  function surfaceConvex(x) {
    return Math.pow(1 - Math.pow(1 - x, 4), 0.25);
  }

  function profile1D(thickness, bezel, sf, ri, samples) {
    var e = 1 / ri;
    var out = new Array(samples);
    for (var i = 0; i < samples; i++) {
      var u = i / samples;
      var y = sf(u);
      var eps = u < 1 ? 0.0001 : -0.0001;
      var d = (sf(Math.max(0, Math.min(1, u + eps))) - y) / eps;
      var m = Math.sqrt(d * d + 1);
      var nx = -d / m;
      var ny = -1 / m;
      var k = 1 - e * e * (1 - ny * ny);
      if (k < 0) {
        out[i] = 0;
      } else {
        var rx = -(e * ny + Math.sqrt(k)) * nx;
        var ry = e - (e * ny + Math.sqrt(k)) * ny;
        out[i] = rx * ((y * bezel + thickness) / ry);
      }
    }
    return out;
  }

  /* ---------- 参考实现：calculateDisplacementMap2D ---------- */

  function map2D(size, radius, bezel, pMap, maxDisp) {
    var w = size.w;
    var h = size.h;
    var cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    var ctx = cv.getContext('2d');
    var img = ctx.createImageData(w, h);
    var data = img.data;
    for (var i = 0; i < data.length; i += 4) {
      data[i] = 128;
      data[i + 1] = 128;
      data[i + 3] = 255;
    }
    var rad = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
    var rSq = rad * rad;
    var rp1Sq = (rad + 1) * (rad + 1);
    var rmSq = Math.max(0, rad - bezel);
    rmSq *= rmSq;
    var wB = w - rad * 2;
    var hB = h - rad * 2;

    for (var y1 = 0; y1 < h; y1++) {
      for (var x1 = 0; x1 < w; x1++) {
        var x = x1 < rad ? x1 - rad : x1 >= w - rad ? x1 - rad - wB : 0;
        var y = y1 < rad ? y1 - rad : y1 >= h - rad ? y1 - rad - hB : 0;
        var dSq = x * x + y * y;
        if (dSq > rp1Sq || dSq < rmSq) continue;
        var dist = Math.sqrt(dSq);
        var op = dSq < rSq ? 1 : 1 - (dist - rad) / (Math.sqrt(rp1Sq) - rad);
        var bIdx = Math.floor(Math.max(0, Math.min(1, (rad - dist) / bezel)) * pMap.length);
        var dVal = pMap[Math.max(0, Math.min(bIdx, pMap.length - 1))] || 0;
        var cx = dist > 0 ? x / dist : 0;
        var cy = dist > 0 ? y / dist : 0;
        var dx = maxDisp > 0 ? (-cx * dVal) / maxDisp : 0;
        var dy = maxDisp > 0 ? (-cy * dVal) / maxDisp : 0;
        var o = (y1 * w + x1) * 4;
        data[o] = Math.max(0, Math.min(255, 128 + dx * 127 * op));
        data[o + 1] = Math.max(0, Math.min(255, 128 + dy * 127 * op));
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv.toDataURL();
  }

  /* ---------- 参考实现：calculateSpecularHighlight ---------- */

  function specMap(size, radius) {
    var w = size.w;
    var h = size.h;
    var cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    var ctx = cv.getContext('2d');
    var img = ctx.createImageData(w, h);
    var data = img.data;
    var a = (SPECULAR_ANGLE * Math.PI) / 180;
    var sx = Math.cos(a);
    var sy = Math.sin(a);
    var rad = Math.max(0, Math.min(radius, Math.min(w, h) / 2));
    var rSq = rad * rad;
    var rp1Sq = (rad + 1) * (rad + 1);
    var rmSq = Math.max(0, rad - SPECULAR_RIM);
    rmSq *= rmSq;
    var wB = w - rad * 2;
    var hB = h - rad * 2;

    for (var y1 = 0; y1 < h; y1++) {
      for (var x1 = 0; x1 < w; x1++) {
        var x = x1 < rad ? x1 - rad : x1 >= w - rad ? x1 - rad - wB : 0;
        var y = y1 < rad ? y1 - rad : y1 >= h - rad ? y1 - rad - hB : 0;
        var dSq = x * x + y * y;
        if (dSq > rp1Sq || dSq < rmSq) continue;
        var dist = Math.sqrt(dSq);
        var op = dSq < rSq ? 1 : 1 - (dist - rad) / (Math.sqrt(rp1Sq) - rad);
        var cx = dist > 0 ? x / dist : 0;
        var cy = dist > 0 ? y / dist : 0;
        var dp = Math.abs(cx * sx + -cy * sy);
        var t = Math.max(0, Math.min(1, (rad - dist) / SPECULAR_RIM));
        var cf = dp * Math.sqrt(1 - (1 - t) * (1 - t));
        var c = Math.min(255, 255 * cf);
        var o = (y1 * w + x1) * 4;
        data[o] = c;
        data[o + 1] = c;
        data[o + 2] = c;
        data[o + 3] = Math.min(255, c * cf * op);
      }
    }
    ctx.putImageData(img, 0, 0);
    return cv.toDataURL();
  }

  /* ---------- 参考实现：滤镜链 ---------- */

  function node(name, attrs) {
    var el = document.createElementNS(NS, name);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        el.setAttribute(k, String(attrs[k]));
      });
    }
    return el;
  }

  function ensureSvg() {
    if (svg && svg.isConnected) return svg;
    svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    svg.appendChild(node('defs'));
    document.body.appendChild(svg);
    return svg;
  }

  function radiusOf(el, size) {
    var cs = getComputedStyle(el);
    var r = parseFloat(cs.borderTopLeftRadius) || 0;
    return Math.max(0, Math.min(r, Math.min(size.w, size.h) / 2));
  }

  function build(el, preset) {
    var rect = el.getBoundingClientRect();
    var w = Math.round(rect.width);
    var h = Math.round(rect.height);
    if (w < 8 || h < 8) return null;
    // 超长卡片（任务列表 1254×12000）上挂 backdrop-filter，Chromium 每帧都要把整张贴图
    // 拉伸重采样，滚动 p95 从 16.8ms 涨到 33.4ms。这类面板只保留着色与描边，
    // 折射交给短卡片与浮层——它们才是能看清边缘弯折的地方。
    if (w * h > 1100000) return null;

    var radius = radiusOf(el, { w: w, h: h });
    var scaleRatio = MAX_MAP_SIDE / Math.max(w, h);
    var size = {
      w: Math.max(16, Math.round(w * Math.min(1, scaleRatio))),
      h: Math.max(16, Math.round(h * Math.min(1, scaleRatio)))
    };
    var mapRadius = radius * Math.min(1, scaleRatio);
    var bezel = Math.max(4, preset.bezelWidth * Math.min(1, scaleRatio));
    var thickness = preset.glassThickness * Math.min(1, scaleRatio);

    var pMap = profile1D(thickness, bezel, surfaceConvex, REFRACTIVE_INDEX, SAMPLES);
    var maxDisp = 0;
    for (var i = 0; i < pMap.length; i++) maxDisp = Math.max(maxDisp, Math.abs(pMap[i]));
    if (!maxDisp) return null;

    var id = 'lg-' + seq;
    seq += 1;

    var filter = node('filter', {
      id: id, x: '-20%', y: '-20%', width: '140%', height: '140%',
      'color-interpolation-filters': 'sRGB'
    });
    filter.appendChild(node('feGaussianBlur', {
      'in': 'SourceGraphic', stdDeviation: preset.blur, result: 'lg-blurred'
    }));
    filter.appendChild(node('feImage', {
      href: map2D(size, mapRadius, bezel, pMap, maxDisp),
      x: '0', y: '0', width: String(size.w), height: String(size.h),
      preserveAspectRatio: 'none', result: 'lg-disp'
    }));
    filter.appendChild(node('feDisplacementMap', {
      'in': 'lg-blurred', in2: 'lg-disp',
      scale: 2 * bezel * preset.refractionScale,
      xChannelSelector: 'R', yChannelSelector: 'G', result: 'lg-displaced'
    }));
    filter.appendChild(node('feColorMatrix', {
      'in': 'lg-displaced', type: 'saturate', values: String(SATURATE), result: 'lg-sat'
    }));
    filter.appendChild(node('feImage', {
      href: specMap(size, mapRadius),
      x: '0', y: '0', width: String(size.w), height: String(size.h),
      preserveAspectRatio: 'none', result: 'lg-spec'
    }));
    var fade = node('feComponentTransfer', { 'in': 'lg-spec', result: 'lg-spec-faded' });
    fade.appendChild(node('feFuncA', { type: 'linear', slope: '1' }));
    filter.appendChild(fade);
    filter.appendChild(node('feBlend', {
      'in': 'lg-spec-faded', in2: 'lg-sat', mode: 'screen'
    }));

    ensureSvg().firstChild.appendChild(filter);

    // 贴图尺寸与原元素不一致时，feImage 会被拉伸，位移比例按缩放后的 bezel 计算即可
    return 'url(#' + id + ')';
  }

  function clear() {
    document.querySelectorAll('[data-lg-filter]').forEach(function (el) {
      el.style.removeProperty('backdrop-filter');
      el.style.removeProperty('-webkit-backdrop-filter');
      el.removeAttribute('data-lg-filter');
    });
    if (svg && svg.firstChild) {
      while (svg.firstChild.firstChild) svg.firstChild.removeChild(svg.firstChild.firstChild);
    }
    seq = 0;
  }

  function rebuild() {
    clear();
    TARGETS.forEach(function (target) {
      var preset = PRESETS[target.preset];
      var used = 0;
      Array.prototype.slice.call(document.querySelectorAll(target.sel)).forEach(function (el) {
        if (used >= target.limit) return;
        if (!el.isConnected || el.hasAttribute('data-lg-filter')) return;
        if (target.skip && el.closest(target.skip)) return;
        var box = el.getBoundingClientRect();
        if (box.width < 40 || box.height < 22) return;
        if (box.bottom < -80 || box.top > window.innerHeight + 80) return;
        var value = build(el, preset);
        if (!value) return;
        used += 1;
        // 参考实现只给 0.2px 模糊（它背后的画布本来就是干净的网格）；
        // 这里背后是照片，不加真正的磨砂会把云的明暗原样带到面板里，白字压上去发灰。
        var side = el.classList.contains('sidebar') || el.matches('.app-shell > .sidebar');
        var soft = side ? ' blur(18px) saturate(1.15)' : (target.preset === 'card' ? ' blur(10px) saturate(1.08)' : ' blur(20px) saturate(1.2)');
        value = value + soft;
        el.style.setProperty('-webkit-backdrop-filter', value);
        el.style.setProperty('backdrop-filter', value);
        el.setAttribute('data-lg-filter', '1');
      });
    });
  }

  function schedule() {
    if (timer) return;
    timer = window.setTimeout(function () {
      timer = 0;
      rebuild();
    }, 140);
  }

  function supported() {
    return typeof CSS !== 'undefined' && CSS.supports && CSS.supports('backdrop-filter', 'url(#x)');
  }

  function apply(mode) {
    if (mode === 'off' || !supported()) {
      clear();
      return false;
    }
    rebuild();
    window.setTimeout(rebuild, 400);
    if (!observer && window.ResizeObserver) observer = new ResizeObserver(schedule);
    if (observer) {
      document.querySelectorAll('.card, .app-shell > .sidebar').forEach(function (el) {
        if (watched.has(el)) return;
        observer.observe(el);
        watched.add(el);
      });
    }
    return true;
  }

  // 切页时原先隐藏的卡片才有尺寸，必须在显示后重建一次
  document.addEventListener('click', function (ev) {
    if (ev.target.closest && ev.target.closest('.tab[data-view]')) schedule();
  }, true);
  if (window.MutationObserver) {
    var viewObserver = new MutationObserver(schedule);
    document.addEventListener('DOMContentLoaded', function () {
      document.querySelectorAll('.view').forEach(function (v) {
        viewObserver.observe(v, { attributes: true, attributeFilter: ['class'] });
      });
    });
  }
  window.addEventListener('resize', schedule);
  document.addEventListener('shown.bs.modal', schedule);
  document.addEventListener('hidden.bs.modal', schedule);

  window.LiquidGlass = { apply: apply, clear: clear, rebuild: rebuild, supported: supported };
})();
