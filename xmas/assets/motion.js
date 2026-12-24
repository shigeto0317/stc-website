/*!
 * motion.js  Ver1.2
 * Webの動き部品。HTMLに data-km="…" を付けるだけで動く。
 * 依存なし・ビルドなし・外部の読み込み（CDN・Webフォント）なし。motion.css とセットで使う。
 * Ver1.1：最初の画面の動き2つ（settle＝写真がゆっくり戻る・lines＝文字が1行ずつせり上がる）を追加。
 * Ver1.2：expand（窓の中の写真が、スクロールで画面いっぱいに広がり、短い見出しが章ごとに入れ替わる）を追加。
 *
 * 公開する道具（window.KM）
 *   KM.init(root)   … root の中の data-km を動かす（読み込み時に自動で document 全体に1回）
 *   KM.refresh()    … 後から足した要素を動かし、大きさを測り直す
 *   KM.replay(el)   … el の中の入場・モザイク・数え上げ・粒子・写真の戻り・行のせり上がりをもう一度
 *   KM.status()     … 効果ごとの数と「動いた」数（検査用）
 */
(function (window, document) {
  'use strict';
  if (window.KM && window.KM.version) { return; } // 二重に読み込まれても1回だけ動く

  var KM = { version: '1.2' };
  window.KM = KM;
  var html = document.documentElement;
  html.classList.add('km-js'); // CSS側で「JSが動く時だけ最初に隠す」ための目印

  /* =====================================================================
     小さな道具
     ===================================================================== */
  function mq(q) { return window.matchMedia ? window.matchMedia(q) : { matches: false }; }
  var mqReduce = mq('(prefers-reduced-motion: reduce)');
  var mqHover = mq('(hover: hover) and (pointer: fine)');
  function reduced() { return !!mqReduce.matches; }      // 「動きを減らす」設定
  function canHover() { return !!mqHover.matches; }      // マウスで乗せられる画面か（スマホは false）
  var isChromium = !!navigator.userAgentData;            // Chromium系（Chrome・Edge）だけが持つ
  var uid = 0;

  function attr(el, name, def) {
    var v = el.getAttribute('data-km-' + name);
    return (v === null || v === '') ? def : v;
  }
  function num(el, name, def) {
    var v = parseFloat(attr(el, name, ''));
    return isFinite(v) ? v : def;
  }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function make(tag, cls, parent) {
    var e = document.createElement(tag);
    if (cls) { e.className = cls; }
    if (parent) { parent.appendChild(e); }
    return e;
  }
  function dprOf() { return Math.min(2, window.devicePixelRatio || 1); }
  function shuffle(a) {
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)), t = a[i];
      a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  var colorCtx = null;
  function normColor(c) { // どんな書き方の色でも #rrggbb（または rgba(...)）にそろえる
    if (!colorCtx) { colorCtx = document.createElement('canvas').getContext('2d'); }
    colorCtx.fillStyle = '#000000';
    colorCtx.fillStyle = String(c).trim();
    return colorCtx.fillStyle;
  }
  function rgb01(c) { // WebGL用に 0〜1 の3つの数へ
    c = normColor(c);
    if (c.charAt(0) === '#') {
      return [parseInt(c.substr(1, 2), 16) / 255, parseInt(c.substr(3, 2), 16) / 255, parseInt(c.substr(5, 2), 16) / 255];
    }
    var m = c.match(/[\d.]+/g) || [0, 0, 0];
    return [m[0] / 255, m[1] / 255, m[2] / 255];
  }
  function colorList(s) { // "#1C3461,#B6A069" → 配列（色は # の16進で書く）
    return String(s || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function onResize(el, fn) {
    if ('ResizeObserver' in window) { new ResizeObserver(function () { fn(); }).observe(el); }
    else { window.addEventListener('resize', fn, { passive: true }); }
  }

  /* =====================================================================
     画面に入ったかを見る係（軽くするため、同じ条件の見張りは1つを使い回す）
     ===================================================================== */
  var hasIO = 'IntersectionObserver' in window;
  var seenIOs = {};
  var pendingSeen = [];

  // 画面に入ったら1回だけ fn を呼ぶ（入場系）。すでに上へ通り過ぎた物もすぐ呼ぶ。
  function whenSeen(el, fn, margin) {
    margin = margin || '0px 0px -8% 0px';
    if (!hasIO) { fn(); return; }
    var io = seenIOs[margin];
    if (!io) {
      io = seenIOs[margin] = new IntersectionObserver(function (list) {
        list.forEach(function (e) {
          if (e.isIntersecting || e.boundingClientRect.bottom < 0) { fireSeen(e.target, io); }
        });
      }, { rootMargin: margin, threshold: 0 });
      io.fns = new Map();
    }
    var arr = io.fns.get(el);
    if (!arr) { arr = []; io.fns.set(el, arr); }
    arr.push(fn);
    io.observe(el);
    pendingSeen.push({ el: el, io: io });
  }
  function fireSeen(el, io) {
    var arr = io.fns.get(el);
    if (!arr) { return; }
    io.fns.delete(el);
    io.unobserve(el);
    arr.forEach(function (f) { f(); });
  }
  // ページの一番下まで来たのに、短くて出そびれた物を出す
  function rescueBottom() {
    if (!pendingSeen.length) { return; }
    var doc = document.scrollingElement || html;
    if (window.innerHeight + window.pageYOffset < doc.scrollHeight - 4) { return; }
    var rest = [];
    pendingSeen.forEach(function (p) {
      if (!p.io.fns.has(p.el)) { return; }
      if (p.el.getBoundingClientRect().top < window.innerHeight) { fireSeen(p.el, p.io); }
      else { rest.push(p); }
    });
    pendingSeen = rest;
  }

  // 見えている間だけ動かす物（canvas・WebGL）のための見張り。fn(true/false)
  var visIO = null, visFns = new Map(), visState = new Map();
  function watchVisible(el, fn) {
    if (!hasIO) { fn(true); return; }
    if (!visIO) {
      visIO = new IntersectionObserver(function (list) {
        list.forEach(function (e) {
          visState.set(e.target, e.isIntersecting);
          (visFns.get(e.target) || []).forEach(function (f) { f(e.isIntersecting); });
        });
      }, { rootMargin: '150px 0px' });
    }
    var arr = visFns.get(el);
    if (!arr) { arr = []; visFns.set(el, arr); }
    arr.push(fn);
    if (visState.has(el)) { fn(visState.get(el)); }
    visIO.observe(el);
  }

  /* =====================================================================
     スクロールの係（1フレームに1回だけまとめて計算する）
     ===================================================================== */
  var scrollJobs = [], scrollQueued = false;
  function runScroll() {
    scrollQueued = false;
    for (var i = 0; i < scrollJobs.length; i++) { scrollJobs[i](); }
  }
  function requestScroll() {
    if (!scrollQueued) { scrollQueued = true; window.requestAnimationFrame(runScroll); }
  }
  window.addEventListener('scroll', requestScroll, { passive: true });
  window.addEventListener('resize', requestScroll, { passive: true });
  scrollJobs.push(rescueBottom);

  /* =====================================================================
     台帳（どの要素にどの効果を付けたか・動いたか）
     ===================================================================== */
  var effects = {};
  var registry = [];
  function played(entry) { if (entry.state !== 'error') { entry.state = 'played'; } }

  // ローダー（幕）が出ている間は、最初の画面の settle・lines を待たせる（幕の裏で動き終わらないように）
  var loaderBusy = false, afterLoader = [];
  function whenLoaderLifted(fn) { if (loaderBusy) { afterLoader.push(fn); } else { fn(); } }
  function loaderLifted() {
    loaderBusy = false;
    var list = afterLoader;
    afterLoader = [];
    list.forEach(function (f) { f(); });
  }

  // 読み込んだ時点で、本当に画面に見えているか（overflow で隠れている所・display:none は「見えていない」）
  function inFirstView(el) {
    var r = el.getBoundingClientRect();
    var top = r.top, bottom = r.bottom, left = r.left, right = r.right;
    for (var p = el.parentElement; p && p !== document.body && p !== html; p = p.parentElement) {
      var cs = window.getComputedStyle(p);
      if (cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
        var q = p.getBoundingClientRect();
        top = Math.max(top, q.top); bottom = Math.min(bottom, q.bottom);
        left = Math.max(left, q.left); right = Math.min(right, q.right);
      }
    }
    return bottom > top && right > left && top < window.innerHeight && bottom > 0 && left < window.innerWidth && right > 0;
  }
  // 最初の画面の物は読み込み時（ローダーがあれば幕が上がってから）、下の物は見えた時に fn を1回
  function startWhenReady(el, fn, first) {
    if (first === undefined) { first = inFirstView(el); }
    if (first) { whenLoaderLifted(function () { whenSeen(el, fn, '0px'); }); }
    else { whenSeen(el, fn); }
  }
  // 「もう一度」用：動きを切って最初の形に戻し、見えていれば少し置いてから fn（show）。
  // 見えていない物（下の見出しなど）は、もう一度「見えた時」まで待たせる
  function restart(el, fn) {
    el.classList.add('km-reset');
    el.classList.remove('km-in');
    void el.offsetWidth;
    el.classList.remove('km-reset');
    if (inFirstView(el)) { setTimeout(fn, 40); } else { whenSeen(el, fn); }
  }

  // 親の data-km-stagger="80" → 子を順番に reveal する
  function prepareStagger(scope) {
    var list = [];
    if (scope.nodeType === 1 && scope.hasAttribute('data-km-stagger')) { list.push(scope); }
    each(scope.querySelectorAll('[data-km-stagger]'), function (p) { list.push(p); });
    list.forEach(function (p) {
      // lines（1行ずつせり上がる）の data-km-stagger は「行のずれ」なので、子を reveal にしない
      if (p.__kmStagger || /(^|\s)lines(\s|$)/.test(p.getAttribute('data-km') || '')) { return; }
      p.__kmStagger = true;
      var step = parseFloat(p.getAttribute('data-km-stagger')) || 80;
      var from = p.getAttribute('data-km-from');
      var i = 0;
      each(p.children, function (c) {
        if (!c.hasAttribute('data-km')) { c.setAttribute('data-km', 'reveal'); }
        if (from && !c.hasAttribute('data-km-from')) { c.setAttribute('data-km-from', from); }
        if (!c.hasAttribute('data-km-delay')) { c.setAttribute('data-km-delay', String(i * step)); }
        i++;
      });
    });
  }

  KM.init = function (scope) {
    scope = scope || document;
    prepareStagger(scope);
    var els = [];
    if (scope.nodeType === 1 && scope.hasAttribute('data-km')) { els.push(scope); }
    each(scope.querySelectorAll('[data-km]'), function (el) { els.push(el); });
    els.forEach(function (el) {
      var types = (el.getAttribute('data-km') || '').split(/\s+/);
      el.__km = el.__km || {};
      types.forEach(function (t) {
        if (!t || el.__km[t] || !effects[t]) { return; }
        var entry = { el: el, type: t, state: 'ready', mode: '' };
        el.__km[t] = entry;
        registry.push(entry);
        try { effects[t](el, entry); }
        catch (err) {
          // 1つの効果が壊れても、ページ全体は止めない（中身はそのまま見える）
          entry.state = 'error';
          entry.error = String((err && err.message) || err);
          if (window.console && console.warn) { console.warn('[motion] ' + t + ' を止めました: ' + entry.error); }
        }
        el.classList.add('km-ready');
      });
    });
    requestScroll();
    return KM;
  };

  KM.refresh = function () {
    KM.init(document);
    registry.forEach(function (e) { if (e.refresh) { try { e.refresh(); } catch (err) { /* 測り直しの失敗は無視 */ } } });
    requestScroll();
    return KM;
  };

  KM.replay = function (scope) {
    scope = scope || document;
    registry.forEach(function (e) {
      if (e.replay && (scope === document || scope === e.el || (scope.contains && scope.contains(e.el)))) { e.replay(); }
    });
    return KM;
  };

  KM.status = function () {
    var out = { version: KM.version, reduced: reduced(), hover: canHover(), types: {} };
    registry.forEach(function (e) {
      var t = out.types[e.type] || (out.types[e.type] = { count: 0, ready: 0, played: 0, error: 0, modes: {}, errors: [] });
      t.count++;
      if (e.state === 'played') { t.played++; } else if (e.state === 'error') { t.error++; t.errors.push(e.error); } else { t.ready++; }
      if (e.mode) { t.modes[e.mode] = (t.modes[e.mode] || 0) + 1; }
    });
    return out;
  };

  /* =====================================================================
     reveal ＝ 入場のふわっと
     data-km-from="up|left|right|blur|scale"・data-km-delay(ms)・親に data-km-stagger
     ===================================================================== */
  effects.reveal = function (el, entry) {
    var d = num(el, 'delay', 0);
    if (d) { el.style.setProperty('--km-delay', d + 'ms'); }
    function show() { el.classList.add('km-in'); played(entry); }
    entry.replay = function () {
      el.style.transition = 'none';
      el.classList.remove('km-in');
      void el.offsetWidth;
      el.style.transition = '';
      setTimeout(show, 40);
    };
    if (reduced()) { show(); return; }
    if (attr(el, 'from', 'up') === 'right') {
      fitRight(el);
      entry.refresh = function () { if (!el.classList.contains('km-in')) { fitRight(el); } };
    }
    whenSeen(el, show);
  };
  // 右から入る物が画面の右端をはみ出し、横スクロールを出さないよう、ずらす幅を縮める
  function fitRight(el) {
    var cur = parseFloat(el.style.getPropertyValue('--km-shift'));
    if (!isFinite(cur)) { cur = 36; }
    var room = html.clientWidth - (el.getBoundingClientRect().right - cur) - 1;
    el.style.setProperty('--km-shift', clamp(Math.floor(room), 0, 36) + 'px');
  }

  /* =====================================================================
     pixel ＝ 升目のモザイクが散らばるように消えて中身が現れる
     data-km-cell="24"（升の大きさpx）・data-km-color（升の色）・data-km-duration(ms)
     ===================================================================== */
  effects.pixel = function (el, entry) {
    if (reduced()) { played(entry); return; }
    var host = el;
    if (/^(img|video|canvas|picture|svg)$/i.test(el.tagName)) {
      // 画像そのものに付けた時は、包む箱を作ってそこに升を載せる
      host = document.createElement('span');
      host.className = 'km-pixel-host';
      el.parentNode.insertBefore(host, el);
      host.appendChild(el);
    }
    var cell = Math.max(4, num(el, 'cell', 24));
    var color = normColor(attr(el, 'color', '#1C3461'));
    var dur = clamp(num(el, 'duration', 1100), 200, 4000);
    var cv = null, ctx = null, cells = [], W = 0, H = 0, raf = 0, p = 0, t0 = 0, state = 'wait';

    function build() {
      if (!cv) {
        cv = make('canvas', 'km-pixel-canvas', host);
        cv.setAttribute('aria-hidden', 'true');
        ctx = cv.getContext('2d');
      }
      var r = host.getBoundingClientRect();
      W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
      var dpr = dprOf();
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var cols = Math.ceil(W / cell), rows = Math.ceil(H / cell), ox = Math.random(), oy = Math.random();
      cells = [];
      for (var y = 0; y < rows; y++) {
        for (var x = 0; x < cols; x++) {
          // ほぼでたらめな順番＋どこか1点から広がる気配（散らばるように消える）
          var dist = Math.sqrt(Math.pow(x / cols - ox, 2) + Math.pow(y / rows - oy, 2)) / 1.42;
          cells.push({ x: x * cell, y: y * cell, t: 0.6 * Math.random() + 0.25 * dist, s: Math.random() });
        }
      }
      draw();
    }
    function draw() {
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < cells.length; i++) {
        var c = cells[i], k = (p - c.t) / 0.15;
        if (k >= 1) { continue; }
        var a = k <= 0 ? 1 : 1 - k;
        var sz = k <= 0 ? cell + 0.6 : cell * (1 - 0.65 * k);
        var off = k <= 0 ? 0 : (cell - sz) / 2;
        ctx.globalAlpha = a; ctx.fillStyle = color;
        ctx.fillRect(c.x + off, c.y + off, sz, sz);
        ctx.globalAlpha = a * 0.14 * c.s; ctx.fillStyle = c.s > 0.5 ? '#ffffff' : '#000000';
        ctx.fillRect(c.x + off, c.y + off, sz, sz);
      }
      ctx.globalAlpha = 1;
    }
    function tick(now) {
      if (!t0) { t0 = now; }
      p = clamp((now - t0) / dur, 0, 1);
      draw();
      if (p < 1) { raf = requestAnimationFrame(tick); return; }
      raf = 0; state = 'done';
      if (cv) { cv.parentNode.removeChild(cv); cv = null; }
      played(entry);
    }
    function start() {
      if (state !== 'wait') { return; }
      state = 'run'; t0 = 0;
      raf = requestAnimationFrame(tick);
    }
    build();
    onResize(host, function () { if (state === 'wait') { build(); } });
    whenSeen(host, start, '0px 0px -25% 0px');
    entry.replay = function () {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      state = 'wait'; p = 0;
      build();
      setTimeout(start, 80);
    };
  };

  /* =====================================================================
     parallax ＝ スクロールで奥行き
     data-km-speed="0.3"（大きいほどゆっくり動く＝奥に見える。マイナスで逆向き）
     ===================================================================== */
  var parallaxItems = [];
  effects.parallax = function (el, entry) {
    if (reduced()) { played(entry); return; }
    var it = { el: el, entry: entry, speed: num(el, 'speed', 0.3), y: 0, on: false };
    parallaxItems.push(it);
    watchVisible(el, function (v) { it.on = v; if (v) { requestScroll(); } });
  };
  scrollJobs.push(function () {
    var vh = window.innerHeight;
    for (var i = 0; i < parallaxItems.length; i++) {
      var it = parallaxItems[i];
      if (!it.on) { continue; }
      var r = it.el.getBoundingClientRect();
      var center = r.top - it.y + r.height / 2;      // ずらす前の本来の位置
      var y = (vh / 2 - center) * it.speed;
      if (Math.abs(y - it.y) < 0.2) { continue; }
      it.y = y;
      it.el.style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)';
      if (Math.abs(y) > 1) { played(it.entry); }
    }
  });

  /* =====================================================================
     fan ＝ 重ねたカードがホバー（スマホはタップ）で扇形に開く
     data-km-spread="9"（1枚ごとの角度）。開いた幅は親の幅に収まるよう自動で縮める
     ===================================================================== */
  effects.fan = function (el, entry) {
    var cards = [];
    each(el.children, function (c) { cards.push(c); });
    var n = cards.length, mid = (n - 1) / 2;
    function layout() {
      var cw = el.clientWidth, w = 0, h = 0;
      cards.forEach(function (c) { w = Math.max(w, c.offsetWidth); h = Math.max(h, c.offsetHeight); });
      var spread = num(el, 'spread', 9), off = 0;
      if (n > 1) {
        for (var k = 0; k < 8; k++) {
          var th = mid * spread * Math.PI / 180;
          off = (cw / 2 - (w / 2) * Math.cos(th) - h * Math.sin(th) - 4) / mid;
          if (off >= w * 0.18 || spread <= 2) { break; }
          spread *= 0.75;
        }
        off = clamp(off, 0, w * 0.6);
      }
      cards.forEach(function (c, i) {
        var d = i - mid;
        c.style.setProperty('--km-r0', (d * 1.8).toFixed(2) + 'deg');
        c.style.setProperty('--km-r', (d * spread).toFixed(2) + 'deg');
        c.style.setProperty('--km-x', (d * off).toFixed(1) + 'px');
        c.style.setProperty('--km-y', (d * d * 5).toFixed(1) + 'px');
      });
    }
    function open(v) {
      el.classList.toggle('km-open', v);
      if (v) { played(entry); }
    }
    layout();
    onResize(el, layout);
    entry.refresh = layout;
    if (reduced()) { open(true); return; }
    el.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') { open(true); } });
    el.addEventListener('pointerleave', function (e) { if (e.pointerType === 'mouse') { open(false); } });
    el.addEventListener('click', function () { if (!canHover()) { open(!el.classList.contains('km-open')); } });
    el.addEventListener('focusin', function () { open(true); });
    el.addEventListener('focusout', function (e) { if (!el.contains(e.relatedTarget)) { open(false); } });
  };

  /* =====================================================================
     tilt ＝ カーソルの方へ3Dに傾く＋光の反射（スマホはタップで小さく揺れる）
     data-km-max="10"（最大の角度）
     ===================================================================== */
  effects.tilt = function (el, entry) {
    var glare = make('span', 'km-glare', el);
    glare.setAttribute('aria-hidden', 'true');
    if (reduced()) { played(entry); return; }
    var max = num(el, 'max', 10), px = 0.5, py = 0.5, raf = 0;
    function apply() {
      raf = 0;
      var rx = (0.5 - py) * 2 * max, ry = (px - 0.5) * 2 * max;
      el.style.transform = 'perspective(900px) rotateX(' + rx.toFixed(2) + 'deg) rotateY(' + ry.toFixed(2) + 'deg)';
      el.style.setProperty('--km-gx', (px * 100).toFixed(1) + '%');
      el.style.setProperty('--km-gy', (py * 100).toFixed(1) + '%');
      played(entry);
    }
    el.addEventListener('pointermove', function (e) {
      if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') { return; }
      // 傾いても中心はほぼ動かないので、中心と本来の幅・高さで位置を出す（揺れ戻りを防ぐ）
      var r = el.getBoundingClientRect();
      px = clamp((e.clientX - (r.left + r.width / 2)) / (el.offsetWidth || 1) + 0.5, 0, 1);
      py = clamp((e.clientY - (r.top + r.height / 2)) / (el.offsetHeight || 1) + 0.5, 0, 1);
      el.classList.add('km-tilting');
      if (!raf) { raf = requestAnimationFrame(apply); }
    }, { passive: true });
    el.addEventListener('pointerleave', function () {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      el.classList.remove('km-tilting');
      el.style.transform = '';
    });
    el.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse') { return; }
      el.classList.remove('km-wobble');
      void el.offsetWidth;
      el.classList.add('km-wobble');
      played(entry);
    }, { passive: true });
    el.addEventListener('animationend', function (e) {
      if (e.animationName === 'km-wobble') { el.classList.remove('km-wobble'); }
    });
  };

  /* =====================================================================
     loader ＝ 0→100 の数字と文字が出て、幕が上へ抜ける
     data-km-text="ST CONSULTING"・data-km-once="session"（同じタブでは2回目から出さない）
     最長1.6秒。読み込み完了は待たない（待ちすぎない）
     ===================================================================== */
  effects.loader = function (el, entry) {
    el.setAttribute('aria-hidden', 'true');
    function gone() { el.classList.add('km-gone'); played(entry); }
    var once = attr(el, 'once', ''), seen = false;
    try { seen = once === 'session' && window.sessionStorage.getItem('km-loader-seen') === '1'; } catch (e) { seen = false; }
    if (reduced() || seen) { gone(); return; }
    try { if (once === 'session') { window.sessionStorage.setItem('km-loader-seen', '1'); } } catch (e) { /* 保存できなくても続ける */ }
    loaderBusy = true;                 // 最初の画面の settle・lines は幕が上がるまで待つ
    setTimeout(loaderLifted, 3200);    // 万一止まっても、CSSの安全装置と同じ3.2秒で待つのをやめる
    var numEl = make('div', 'km-loader-num', el);
    numEl.textContent = '0';
    var bar = make('div', 'km-loader-bar', el), fill = make('i', '', bar);
    var text = attr(el, 'text', '');
    if (text) {
      var t = make('div', 'km-loader-text', el);
      Array.from(text).forEach(function (ch, i) {
        var s = make('span', '', t);
        s.textContent = ch === ' ' ? ' ' : ch;
        s.style.setProperty('--i', String(i));
      });
    }
    var dur = clamp(num(el, 'duration', 1000), 400, 1100), t0 = 0;
    requestAnimationFrame(function () { el.classList.add('km-run'); });
    function tick(now) {
      if (!t0) { t0 = now; }
      var p = clamp((now - t0) / dur, 0, 1), e = 1 - Math.pow(1 - p, 2.4);
      numEl.textContent = String(Math.round(e * 100));
      fill.style.transform = 'scaleX(' + e.toFixed(3) + ')';
      if (p < 1) { requestAnimationFrame(tick); return; }
      setTimeout(lift, 90);
    }
    function lift() { el.classList.add('km-lift'); loaderLifted(); setTimeout(gone, 480); }
    requestAnimationFrame(tick);
    entry.replay = function () { // 「もう一度」用（幕を下ろしてもう1回）
      el.style.transition = 'none';
      el.style.animation = 'none';     // 3.2秒の安全装置を外す（もう一度見せるため）
      el.classList.remove('km-gone', 'km-lift', 'km-run');
      numEl.textContent = '0';
      fill.style.transform = 'scaleX(0)';
      t0 = 0;
      void el.offsetWidth;
      el.style.transition = '';
      requestAnimationFrame(function () { el.classList.add('km-run'); requestAnimationFrame(tick); });
    };
  };

  /* =====================================================================
     magnet ＝ ボタンが少し吸い寄せられる（マウスの時だけ。スマホは静止）
     data-km-strength="0.35"・data-km-max="14"（最大のずれpx）
     ===================================================================== */
  var magnets = [], mpos = null, mraf = 0;
  effects.magnet = function (el, entry) {
    if (reduced() || !canHover()) { return; }
    var it = { el: el, entry: entry, s: num(el, 'strength', 0.35), max: num(el, 'max', 14), x: 0, y: 0, on: false };
    magnets.push(it);
    watchVisible(el, function (v) { it.on = v; });
  };
  function magnetFrame() {
    mraf = 0;
    magnets.forEach(function (m) {
      if (!m.on) { return; }
      var r = m.el.getBoundingClientRect();
      var cx = r.left - m.x + r.width / 2, cy = r.top - m.y + r.height / 2, tx = 0, ty = 0;
      if (mpos) {
        var dx = mpos.x - cx, dy = mpos.y - cy, dist = Math.sqrt(dx * dx + dy * dy);
        var range = Math.max(r.width, r.height) * 0.7 + 36;
        if (dist < range) {
          tx = dx * m.s; ty = dy * m.s;
          var len = Math.sqrt(tx * tx + ty * ty);
          if (len > m.max) { tx *= m.max / len; ty *= m.max / len; }
        }
      }
      if (Math.abs(tx - m.x) < 0.05 && Math.abs(ty - m.y) < 0.05) { return; }
      m.x = tx; m.y = ty;
      var pulling = tx !== 0 || ty !== 0;
      m.el.classList.toggle('km-pull', pulling);
      m.el.style.transform = pulling ? 'translate3d(' + tx.toFixed(2) + 'px,' + ty.toFixed(2) + 'px,0)' : '';
      if (pulling) { played(m.entry); }
    });
  }
  document.addEventListener('pointermove', function (e) {
    if (e.pointerType !== 'mouse' || !magnets.length) { return; }
    mpos = { x: e.clientX, y: e.clientY };
    if (!mraf) { mraf = requestAnimationFrame(magnetFrame); }
  }, { passive: true });
  document.addEventListener('mouseout', function (e) {
    if (!e.relatedTarget && magnets.length) { mpos = null; if (!mraf) { mraf = requestAnimationFrame(magnetFrame); } }
  }, { passive: true });

  /* =====================================================================
     count ＝ 見えたら数え上げ（桁区切りつき）
     data-km-to="235"・data-km-suffix="本"・data-km-prefix・data-km-decimals・data-km-duration
     中身は数字の文字だけにする（JSが無い時はその文字がそのまま見える）
     ===================================================================== */
  effects.count = function (el, entry) {
    var toRaw = attr(el, 'to', '');
    var to = parseFloat(String(toRaw).replace(/,/g, ''));
    if (!isFinite(to)) { to = parseFloat((el.textContent || '').replace(/[^\d.\-]/g, '')) || 0; }
    var dec = Math.max(0, Math.round(num(el, 'decimals', (String(toRaw).split('.')[1] || '').length)));
    var pre = attr(el, 'prefix', ''), suf = attr(el, 'suffix', '');
    var dur = clamp(num(el, 'duration', 1600), 200, 6000);
    function fmt(v) {
      return pre + v.toLocaleString('ja-JP', { minimumFractionDigits: dec, maximumFractionDigits: dec }) + suf;
    }
    var fin = fmt(to);
    if (reduced()) { el.textContent = fin; played(entry); return; }
    el.textContent = fmt(0);
    var raf = 0;
    function run() {
      var t0 = 0;
      if (raf) { cancelAnimationFrame(raf); }
      raf = requestAnimationFrame(function f(now) {
        if (!t0) { t0 = now; }
        var p = clamp((now - t0) / dur, 0, 1), e = 1 - Math.pow(1 - p, 3);
        el.textContent = p < 1 ? fmt(to * e) : fin;
        if (p < 1) { raf = requestAnimationFrame(f); } else { raf = 0; played(entry); }
      });
    }
    entry.replay = function () { el.textContent = fmt(0); setTimeout(run, 60); };
    whenSeen(el, run, '0px 0px -12% 0px');
  };

  /* =====================================================================
     ripple ＝ 押した所から波紋（スマホでも効く）
     data-km-color（波の色。省略時は文字色）
     ===================================================================== */
  effects.ripple = function (el, entry) {
    if (reduced()) { played(entry); return; }
    var color = attr(el, 'color', '');
    function spawn(x, y) {
      var r = el.getBoundingClientRect();
      var lx = x - r.left - el.clientLeft, ly = y - r.top - el.clientTop;
      var R = Math.sqrt(Math.pow(Math.max(lx, r.width - lx), 2) + Math.pow(Math.max(ly, r.height - ly), 2));
      var dot = make('span', 'km-ripple-dot', el);
      dot.setAttribute('aria-hidden', 'true');
      dot.style.width = dot.style.height = (R * 2).toFixed(1) + 'px';
      dot.style.left = (lx - R).toFixed(1) + 'px';
      dot.style.top = (ly - R).toFixed(1) + 'px';
      if (color) { dot.style.background = color; }
      function rm() { if (dot.parentNode) { dot.parentNode.removeChild(dot); } }
      dot.addEventListener('animationend', rm);
      setTimeout(rm, 1200);
      played(entry);
    }
    el.addEventListener('pointerdown', function (e) {
      if (e.button) { return; }
      spawn(e.clientX, e.clientY);
    }, { passive: true });
    el.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') { return; }
      var r = el.getBoundingClientRect();
      spawn(r.left + r.width / 2, r.top + r.height / 2);
    });
  };

  /* =====================================================================
     scrub ＝ スクロール連動の物語
     子の <figure data-km-step>（絵＋見出し＋一言）がクロスフェード＋わずかなズームで切り替わる。
     コマ送り型：data-km-frames="img/%03d.jpg" data-km-count="60"（data-km-first="1"）
                 または中に <img data-km-frame src="…"> を並べる。data-km-fit="cover|contain"
     絵と説明を並べる型：data-km-layout="split"
     ===================================================================== */
  var scrubs = [];
  function fmtFrame(pattern, i) {
    return pattern.replace(/%(0?)(\d*)d/, function (m, z, w) {
      var s = String(i), width = parseInt(w, 10) || 0;
      while (s.length < width) { s = '0' + s; }
      return s;
    });
  }
  effects.scrub = function (el, entry) {
    var steps = [], frameImgs = [];
    each(el.querySelectorAll('[data-km-step]'), function (s) { steps.push(s); });
    each(el.querySelectorAll('img[data-km-frame]'), function (f) { frameImgs.push(f); });
    var pattern = attr(el, 'frames', '');
    var hasFrames = !!pattern || frameImgs.length > 0;
    var fit = attr(el, 'fit', 'cover');
    entry.mode = hasFrames ? 'frames' : 'steps';
    if (reduced()) {
      // 動かさず：最後の絵を1枚と、全部の説明をふつうに並べる
      if (hasFrames) {
        if (frameImgs.length) { frameImgs[frameImgs.length - 1].classList.add('km-frame-show'); }
        else {
          var last = make('img', 'km-frame-show');
          last.alt = '';
          last.src = fmtFrame(pattern, Math.round(num(el, 'first', 1)) + Math.max(1, Math.round(num(el, 'count', 1))) - 1);
          el.insertBefore(last, el.firstChild);
        }
      }
      played(entry);
      return;
    }
    var stage = make('div', 'km-stage');
    while (el.firstChild) { stage.appendChild(el.firstChild); }
    el.appendChild(stage);
    el.classList.add('km-scrub-live');
    if (fit === 'contain') { el.classList.add('km-fit-contain'); }
    el.style.setProperty('--km-n', String(steps.length || 4));
    steps.forEach(function (s) {
      each(s.children, function (c) {
        if (c.tagName.toLowerCase() === 'svg' && !c.hasAttribute('preserveAspectRatio')) {
          c.setAttribute('preserveAspectRatio', fit === 'contain' ? 'xMidYMid meet' : 'xMidYMid slice');
        }
      });
    });
    var bar = make('div', 'km-scrub-bar', stage);
    make('i', '', bar);
    bar.setAttribute('aria-hidden', 'true');
    var it = { el: el, stage: stage, steps: steps, bar: bar.firstChild, entry: entry, on: false, top: 0, sh: 0, frames: null };
    if (hasFrames) { setupFrames(it, frameImgs, pattern, fit); }
    function measure() {
      it.top = parseFloat(window.getComputedStyle(stage).top) || 0;
      it.sh = stage.offsetHeight || window.innerHeight;
      if (it.frames) { sizeCanvas(it); }
      requestScroll();
    }
    measure();
    onResize(stage, measure);
    entry.refresh = measure;
    scrubs.push(it);
    watchVisible(el, function (v) {
      it.on = v;
      if (v) { if (it.frames) { preloadAll(it); } requestScroll(); }
    });
  };
  scrollJobs.push(function () {
    for (var i = 0; i < scrubs.length; i++) {
      var it = scrubs[i];
      if (!it.on) { continue; }
      var r = it.el.getBoundingClientRect();
      var travel = r.height - it.sh;
      var p = travel > 0 ? clamp((it.top - r.top) / travel, 0, 1) : 0;
      it.bar.style.transform = 'scaleX(' + p.toFixed(4) + ')';
      it.el.style.setProperty('--km-p', p.toFixed(4));
      var n = it.steps.length;
      if (n) {
        var s = p * (n - 1);
        for (var j = 0; j < n; j++) {
          var st = it.steps[j], d = s - j;
          var a = clamp(1 - (Math.abs(d) - 0.28) / 0.44, 0, 1);  // しばらく止まって、間でクロスフェード
          st.style.opacity = a.toFixed(3);
          st.style.visibility = a < 0.002 ? 'hidden' : 'visible';
          st.style.setProperty('--km-z', (1 + 0.05 * clamp((d + 1) / 2, 0, 1)).toFixed(4)); // わずかなズーム
          st.style.setProperty('--km-cy', (clamp(-d, -1, 1) * 22).toFixed(1) + 'px');
          // 見出しは絵より早く消えて遅く出る＝前後の文字が重ならない（切り替えの真ん中は文字なし）
          st.style.setProperty('--km-ca', clamp((0.45 - Math.abs(d)) / 0.15, 0, 1).toFixed(3));
          st.classList.toggle('km-active', Math.abs(d) < 0.5);
        }
        if (s > 0.6) { played(it.entry); }
      }
      if (it.frames) { drawFrame(it, Math.round(p * (it.frames.length - 1))); }
    }
  });
  function setupFrames(it, imgs, pattern, fit) {
    var list = [];
    if (imgs.length) {
      imgs.forEach(function (im) { list.push({ img: im, src: im.currentSrc || im.src }); });
    } else {
      var count = Math.max(1, Math.round(num(it.el, 'count', 1))), first = Math.round(num(it.el, 'first', 1));
      for (var i = 0; i < count; i++) { list.push({ img: null, src: fmtFrame(pattern, first + i) }); }
    }
    it.frames = list; it.fit = fit; it.want = 0; it.shown = null; it.dirty = true; it.loading = false;
    it.canvas = make('canvas', 'km-scrub-canvas');
    it.canvas.setAttribute('aria-hidden', 'true');
    it.stage.insertBefore(it.canvas, it.stage.firstChild);
    it.ctx = it.canvas.getContext('2d');
    loadFrame(it, 0);
  }
  function frameReady(f) { return !!(f && f.img && f.img.complete && f.img.naturalWidth > 0); }
  function loadFrame(it, i) {
    var f = it.frames[i];
    if (!f) { return; }
    if (!f.img) { f.img = new Image(); f.img.decoding = 'async'; f.img.src = f.src; }
    if (!frameReady(f) && !f.hooked) {
      f.hooked = true;
      f.img.addEventListener('load', function () {
        if (!it.shown || Math.abs(i - it.want) <= 2) { it.dirty = true; drawFrame(it, it.want); }
      });
    }
  }
  function preloadAll(it) {
    if (it.loading) { return; }
    it.loading = true;
    var i = 0;
    (function next() { // 少しずつ読む（一気に読んで重くしない）
      var end = Math.min(it.frames.length, i + 6);
      for (; i < end; i++) { loadFrame(it, i); }
      if (i < it.frames.length) { setTimeout(next, 60); }
    })();
  }
  function sizeCanvas(it) {
    var dpr = dprOf();
    var w = Math.max(1, Math.round(it.stage.clientWidth * dpr)), h = Math.max(1, Math.round(it.stage.clientHeight * dpr));
    if (it.canvas.width !== w || it.canvas.height !== h) {
      it.canvas.width = w; it.canvas.height = h; it.dirty = true;
      drawFrame(it, it.want);
    }
  }
  function drawFrame(it, idx) {
    it.want = idx;
    var f = null, at = -1, L = it.frames.length;
    for (var d = 0; d < L; d++) { // 読み込み済みでいちばん近いコマ
      if (frameReady(it.frames[idx - d])) { f = it.frames[idx - d]; at = idx - d; break; }
      if (frameReady(it.frames[idx + d])) { f = it.frames[idx + d]; at = idx + d; break; }
    }
    if (!f) { loadFrame(it, idx); return; }
    if (f === it.shown && !it.dirty) { return; }
    var cw = it.canvas.width, ch = it.canvas.height, iw = f.img.naturalWidth, ih = f.img.naturalHeight;
    var s = it.fit === 'contain' ? Math.min(cw / iw, ch / ih) : Math.max(cw / iw, ch / ih);
    var dw = iw * s, dh = ih * s;
    it.ctx.clearRect(0, 0, cw, ch);
    it.ctx.drawImage(f.img, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
    it.shown = f; it.dirty = false;
    if (at > 0) { played(it.entry); }
  }

  /* =====================================================================
     gradient ＝ WebGLの動くグラデーション背景（ノイズでゆっくり混ざる）
     data-km-colors="#1C3461,#B6A069,#F8F5EE"（2〜4色）・data-km-speed="1"
     WebGLが無い時はCSSのグラデーションアニメに切り替える
     ===================================================================== */
  var VERT = 'attribute vec2 aPos;varying vec2 vUv;void main(){vUv=aPos*0.5+0.5;gl_Position=vec4(aPos,0.0,1.0);}';
  var FRAG = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'uniform vec2 uRes;uniform float uTime;uniform vec3 uC0;uniform vec3 uC1;uniform vec3 uC2;uniform vec3 uC3;',
    'varying vec2 vUv;',
    // でたらめな数（格子ごと）→ なめらかなノイズ → 何層か重ねたノイズ
    'float rnd(vec2 p){return fract(sin(dot(p,vec2(27.619,57.583)))*43758.5453);}',
    'float vnoise(vec2 p){vec2 i=floor(p);vec2 f=fract(p);vec2 u=f*f*(3.0-2.0*f);',
    ' return mix(mix(rnd(i),rnd(i+vec2(1.0,0.0)),u.x),mix(rnd(i+vec2(0.0,1.0)),rnd(i+vec2(1.0,1.0)),u.x),u.y);}',
    'float layers(vec2 p){float v=0.0;float a=0.5;for(int k=0;k<4;k++){v+=a*vnoise(p);p=p*2.02+vec2(3.1,1.7);a*=0.5;}return v;}',
    'void main(){',
    ' vec2 p=vec2(vUv.x*uRes.x/uRes.y,vUv.y)*1.4;',
    ' float t=uTime*0.05;',
    // ノイズで座標そのものを曲げて、絵の具が流れるように混ぜる
    ' vec2 q=vec2(layers(p+vec2(0.0,t)),layers(p+vec2(4.3,-0.7*t)));',
    ' float a=layers(p+1.7*q+vec2(0.5*t,2.1));',
    ' float b=layers(0.8*p-1.3*q+vec2(6.2,-0.4*t));',
    ' vec3 c=mix(uC0,uC1,smoothstep(0.28,0.78,a));',
    ' c=mix(c,uC2,smoothstep(0.42,0.86,b));',
    ' c=mix(c,uC3,0.35*smoothstep(0.5,0.9,q.y));',
    ' c+=(rnd(gl_FragCoord.xy)-0.5)*0.02;', // ごく薄い粒（紙のような質感）
    ' gl_FragColor=vec4(c,1.0);',
    '}'
  ].join('\n');
  function glProgram(gl) {
    function sh(type, src) {
      var s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    }
    var v = sh(gl.VERTEX_SHADER, VERT), f = sh(gl.FRAGMENT_SHADER, FRAG);
    if (!v || !f) { return null; }
    var p = gl.createProgram();
    gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
  }
  effects.gradient = function (el, entry) {
    var cols = colorList(attr(el, 'colors', '#1C3461,#B6A069,#F8F5EE'));
    if (!cols.length) { cols = ['#1C3461', '#B6A069', '#F8F5EE']; }
    while (cols.length < 3) { cols.push(cols[cols.length - 1]); }
    var c4 = cols.slice(0, 4);
    if (c4.length < 4) { c4.push(cols[1]); }
    var speed = num(el, 'speed', 1);
    c4.forEach(function (c, i) { el.style.setProperty('--km-c' + i, normColor(c)); });
    function useCss() {
      entry.mode = 'css';
      el.classList.add('km-gradient-css');
      el.style.setProperty('--km-gdur', (18 / Math.max(0.1, speed)).toFixed(1) + 's');
      played(entry);
    }
    var cv = document.createElement('canvas'), gl = null;
    try {
      gl = cv.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'low-power' }) ||
        cv.getContext('experimental-webgl');
    } catch (e) { gl = null; }
    var prog = gl ? glProgram(gl) : null;
    if (!prog) { useCss(); return; }
    entry.mode = 'webgl';
    cv.className = 'km-bg-canvas';
    cv.setAttribute('aria-hidden', 'true');
    el.insertBefore(cv, el.firstChild);
    gl.useProgram(prog);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); // 画面を覆う大きな三角1枚
    var loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    var uRes = gl.getUniformLocation(prog, 'uRes'), uTime = gl.getUniformLocation(prog, 'uTime');
    c4.forEach(function (c, i) { var v = rgb01(c); gl.uniform3f(gl.getUniformLocation(prog, 'uC' + i), v[0], v[1], v[2]); });
    var on = false, raf = 0, last = 0, t0 = performance.now(), lost = false, offset = Math.random() * 40;
    function size() { // なめらかな絵なので半分の解像度で十分（軽い）
      var w = Math.max(2, Math.round(el.clientWidth * 0.5)), h = Math.max(2, Math.round(el.clientHeight * 0.5));
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
    }
    function render(t) {
      if (lost) { return; }
      size();
      gl.uniform2f(uRes, cv.width, cv.height);
      gl.uniform1f(uTime, t);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      played(entry);
    }
    function now() { return offset + (performance.now() - t0) / 1000 * speed; }
    function frame(ts) {
      raf = 0;
      if (!on || document.hidden || lost) { return; }
      if (ts - last >= 33) { last = ts; render(now()); }  // 1秒に約30回で十分
      raf = requestAnimationFrame(frame);
    }
    function start() { if (!raf && on && !lost && !document.hidden) { raf = requestAnimationFrame(frame); } }
    cv.addEventListener('webglcontextlost', function (e) {
      e.preventDefault(); lost = true;
      if (cv.parentNode) { cv.parentNode.removeChild(cv); }
      useCss();
    });
    render(offset);
    if (reduced()) { onResize(el, function () { render(offset); }); return; }
    watchVisible(el, function (v) { on = v; start(); });
    document.addEventListener('visibilitychange', start);
    onResize(el, function () { if (!on) { render(now()); } });
  };

  /* =====================================================================
     SVGの効果（ガラスの屈折・金属の揺らぎ）を1回だけページに置く
     ===================================================================== */
  var defsMade = false;
  function ensureDefs() {
    if (defsMade || !document.body) { return; }
    defsMade = true;
    var box = document.createElement('div');
    box.innerHTML =
      '<svg class="km-defs" xmlns="http://www.w3.org/2000/svg" width="0" height="0" aria-hidden="true" focusable="false" style="position:absolute;width:0;height:0;overflow:hidden">' +
      '<filter id="km-glass-refract" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">' +
      '<feTurbulence type="fractalNoise" baseFrequency="0.009 0.013" numOctaves="2" seed="11" result="n"/>' +
      '<feGaussianBlur in="n" stdDeviation="1.5" result="nb"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="nb" scale="22" xChannelSelector="R" yChannelSelector="G"/>' +
      '</filter>' +
      '<filter id="km-metal-wobble" x="-5%" y="-10%" width="110%" height="120%">' +
      '<feTurbulence id="km-metal-turb" type="fractalNoise" baseFrequency="0.011 0.032" numOctaves="1" seed="4" result="t"/>' +
      '<feDisplacementMap in="SourceGraphic" in2="t" scale="3.2" xChannelSelector="R" yChannelSelector="G"/>' +
      '</filter>' +
      '</svg>';
    document.body.appendChild(box.firstChild);
  }

  /* =====================================================================
     glass ＝ 液体ガラスの板（ぼかし＋彩度＋縁の光）
     Chromium系は SVG の屈折も重ねる（data-km-refract="off" で切る）。他のブラウザはぼかしだけ
     ===================================================================== */
  effects.glass = function (el, entry) {
    var edge = make('span', 'km-glass-edge', el);
    edge.setAttribute('aria-hidden', 'true');
    if (isChromium && attr(el, 'refract', 'on') !== 'off') {
      ensureDefs();
      el.classList.add('km-refract');
      entry.mode = 'refract';
    } else {
      entry.mode = 'blur';
    }
    played(entry);
    if (reduced()) { return; }
    var raf = 0, gx = 22, gy = 0;
    el.addEventListener('pointermove', function (e) { // 縁の光がカーソルを追う
      if (e.pointerType !== 'mouse') { return; }
      var r = el.getBoundingClientRect();
      gx = (e.clientX - r.left) / (r.width || 1) * 100;
      gy = (e.clientY - r.top) / (r.height || 1) * 100;
      if (!raf) {
        raf = requestAnimationFrame(function () {
          raf = 0;
          el.style.setProperty('--km-gx', gx.toFixed(1) + '%');
          el.style.setProperty('--km-gy', gy.toFixed(1) + '%');
        });
      }
    }, { passive: true });
  };

  /* =====================================================================
     particles ＝ 粒子が集まって文字やロゴの形になり、カーソル/タップで散ってまた戻る
     data-km-text="STC" か data-km-image="logo.png"（同じ場所の画像か data URI）
     data-km-color / data-km-colors（粒の色。画像の時は省略すると画像の色）・data-km-gap（粒の間隔px）
     ===================================================================== */
  effects.particles = function (el, entry) {
    var text = attr(el, 'text', ''), src = attr(el, 'image', '');
    if (!text && !src) { text = (el.textContent || '').trim().slice(0, 12) || 'STC'; }
    if (!el.hasAttribute('role')) { el.setAttribute('role', 'img'); }
    if (!el.hasAttribute('aria-label')) { el.setAttribute('aria-label', text || 'ロゴ'); }
    var userColors = attr(el, 'colors', '') || attr(el, 'color', '');
    var palette = (userColors ? colorList(userColors) : ['#C9A84E', '#E6D29A', '#B6A069']).map(normColor);
    var cv = make('canvas', 'km-particles-canvas', el);
    cv.setAttribute('aria-hidden', 'true');
    var ctx = cv.getContext('2d');
    var W = 0, H = 0, pts = [], size = 2, running = false, visible = false, frames = 0, calm = 0;
    var pointer = { x: 0, y: 0, on: false };
    var small = !canHover() || window.innerWidth < 600;
    var MAX = num(el, 'max', small ? 1100 : 2200);
    entry.mode = src ? 'image' : 'text';

    function resize(force) {
      var r = el.getBoundingClientRect(), w = Math.round(r.width), h = Math.round(r.height);
      if (w < 2 || h < 2 || (!force && w === W && h === H)) { return; }
      W = w; H = h;
      var dpr = dprOf();
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      shape(function (targets) { assign(targets); if (reduced()) { snap(); draw(); played(entry); } else { kick(); } });
    }
    function shape(done) { // 形（文字・ロゴ）を見えない紙に描いて、点の位置を拾う
      var off = document.createElement('canvas');
      off.width = W; off.height = H;
      var o = off.getContext('2d', { willReadFrequently: true }) || off.getContext('2d');
      function fromText() {
        o.clearRect(0, 0, W, H);
        var fs = H * 0.66;
        function font() { return '800 ' + fs.toFixed(1) + 'px Montserrat, "BIZ UDPGothic", "Yu Gothic", sans-serif'; }
        o.font = font();
        var tw = o.measureText(text).width;
        if (tw > W * 0.88) { fs *= W * 0.88 / tw; o.font = font(); }
        o.textAlign = 'center'; o.textBaseline = 'middle'; o.fillStyle = '#000';
        o.fillText(text, W / 2, H / 2);
        read(false);
      }
      function read(useColor) {
        var data;
        try { data = o.getImageData(0, 0, W, H).data; }
        catch (e) { // 他所の画像で読めない時は文字に切り替える
          if (useColor || src) { src = ''; entry.mode = 'text'; if (!text) { text = 'STC'; } fromText(); return; }
          done([]); return;
        }
        var gap = num(el, 'gap', 0) || Math.max(3, Math.round(Math.sqrt(W * H * 0.35 / MAX)));
        size = Math.max(1.6, gap * 0.62);
        var out = [];
        for (var y = Math.floor(gap / 2); y < H; y += gap) {
          for (var x = Math.floor(gap / 2); x < W; x += gap) {
            var i = (y * W + x) * 4;
            if (data[i + 3] > 128) {
              out.push({ x: x, y: y, c: useColor ? quant(data[i], data[i + 1], data[i + 2]) : null });
            }
          }
        }
        if (out.length > MAX) { shuffle(out); out.length = MAX; }
        done(out);
      }
      if (src) {
        var img = new Image();
        img.onload = function () {
          var pad = 0.1, s = Math.min(W * (1 - pad * 2) / img.naturalWidth, H * (1 - pad * 2) / img.naturalHeight);
          var dw = img.naturalWidth * s, dh = img.naturalHeight * s;
          o.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
          read(!userColors);
        };
        img.onerror = function () { src = ''; entry.mode = 'text'; if (!text) { text = 'STC'; } fromText(); };
        img.src = src;
      } else {
        fromText();
      }
    }
    function quant(r, g, b) { // 色を少しまとめる（同じ色をまとめて描くと速い）
      function q(v) { return Math.min(255, Math.round(v / 24) * 24); }
      return 'rgb(' + q(r) + ',' + q(g) + ',' + q(b) + ')';
    }
    function assign(targets) {
      shuffle(targets);
      for (var i = 0; i < targets.length; i++) {
        var p = pts[i];
        if (!p) {
          p = pts[i] = { x: (Math.random() * 1.4 - 0.2) * W, y: (Math.random() * 1.4 - 0.2) * H, vx: 0, vy: 0 };
        }
        p.tx = targets[i].x; p.ty = targets[i].y;
        p.c = targets[i].c || palette[i % palette.length];
      }
      pts.length = targets.length;
      pts.sort(function (a, b) { return a.c < b.c ? -1 : (a.c > b.c ? 1 : 0); });
    }
    function snap() { pts.forEach(function (p) { p.x = p.tx; p.y = p.ty; p.vx = p.vy = 0; }); }
    function step() {
      var R = Math.max(50, Math.min(W, H) * 0.22), R2 = R * R, moving = 0;
      for (var i = 0; i < pts.length; i++) {
        var p = pts[i];
        var ax = (p.tx - p.x) * 0.045, ay = (p.ty - p.y) * 0.045;   // ばねで元の場所へ
        if (pointer.on) {
          var dx = p.x - pointer.x, dy = p.y - pointer.y, d2 = dx * dx + dy * dy;
          if (d2 < R2 && d2 > 0.01) { var d = Math.sqrt(d2), f = (1 - d / R) * 4.2; ax += dx / d * f; ay += dy / d * f; }
        }
        p.vx = (p.vx + ax) * 0.84; p.vy = (p.vy + ay) * 0.84;
        p.x += p.vx; p.y += p.vy;
        if (Math.abs(p.vx) + Math.abs(p.vy) > 0.06 || Math.abs(p.tx - p.x) + Math.abs(p.ty - p.y) > 0.4) { moving++; }
      }
      return moving;
    }
    function draw() {
      ctx.clearRect(0, 0, W, H);
      var cur = '';
      for (var i = 0; i < pts.length; i++) {
        var p = pts[i];
        if (p.c !== cur) { cur = p.c; ctx.fillStyle = cur; }
        ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size);
      }
    }
    function loop() {
      if (!visible) { running = false; return; }
      var m = step();
      draw();
      frames++;
      if (frames > 50) { played(entry); }
      if (m === 0 && !pointer.on) {
        calm++;
        if (calm > 10) { running = false; played(entry); return; }   // 止まったら休む（電池にやさしい）
      } else { calm = 0; }
      requestAnimationFrame(loop);
    }
    function kick() {
      if (reduced()) { return; }
      if (!running && visible && pts.length) { running = true; calm = 0; requestAnimationFrame(loop); }
    }
    function burst(x, y) { // 押した所から散らす
      var R = Math.max(W, H) * 0.6;
      pts.forEach(function (p) {
        var dx = p.x - x, dy = p.y - y, d = Math.sqrt(dx * dx + dy * dy) || 1;
        if (d < R) { var f = (1 - d / R) * 26 + Math.random() * 4; p.vx += dx / d * f; p.vy += dy / d * f; }
      });
    }
    function local(e) { var r = cv.getBoundingClientRect(); pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top; }
    if (!reduced()) {
      el.addEventListener('pointermove', function (e) {
        if (e.pointerType !== 'mouse') { return; }
        local(e); pointer.on = true; kick();
      }, { passive: true });
      el.addEventListener('pointerleave', function () { pointer.on = false; kick(); }, { passive: true });
      el.addEventListener('pointerdown', function (e) { local(e); burst(pointer.x, pointer.y); kick(); }, { passive: true });
    }
    entry.replay = function () {
      pts.forEach(function (p) { p.x = (Math.random() * 1.4 - 0.2) * W; p.y = (Math.random() * 1.4 - 0.2) * H; p.vx = p.vy = 0; });
      kick();
    };
    watchVisible(el, function (v) { visible = v; if (v) { kick(); } });
    onResize(el, function () { resize(false); });
    resize(false);
    if (document.fonts && document.fonts.ready && !src) {
      document.fonts.ready.then(function () { if (W) { resize(true); } });
    }
  };

  /* =====================================================================
     metal ＝ 文字やロゴが液体金属のように光が流れる（控えめ）
     文字：中身の文字に金属のグラデーション。<svg> を入れた時：その図形に金属のグラデーション
     data-km-colors="暗,中,光,影"（4色。省略時は金）・data-km-wobble="off"（揺らぎを切る）
     図形の一部をそのままの色にしたい時は、その図形に data-km-keep
     ===================================================================== */
  var metalItems = [], metalRaf = 0, metalLast = 0, metalT0 = 0;
  effects.metal = function (el, entry) {
    var cols = colorList(attr(el, 'colors', '')).map(normColor), def = ['#5E4A1F', '#B6A069', '#FBF1D2', '#8C7436'];
    for (var i = 0; i < 4; i++) { cols[i] = cols[i] || def[i]; }
    var svg = el.tagName.toLowerCase() === 'svg' ? el : el.querySelector('svg');
    var it = { el: el, entry: entry, on: false, grad: null, period: 0, w: 0, wobble: false };
    if (svg) {
      setupMetalSvg(it, svg, cols);
      entry.mode = 'svg';
    } else {
      cols.forEach(function (c, k) { el.style.setProperty('--km-m' + k, c); });
      el.classList.add('km-metal-text');
      entry.mode = 'text';
      it.w = el.offsetWidth;
      onResize(el, function () { it.w = el.offsetWidth; });
    }
    if (isChromium && !reduced() && attr(el, 'wobble', 'on') !== 'off') {
      ensureDefs();
      el.classList.add('km-metal-wobble');
      it.wobble = true;
    }
    if (reduced()) { played(entry); return; }
    metalItems.push(it);
    watchVisible(el, function (v) { it.on = v; if (v) { played(entry); startMetal(); } });
  };
  function setupMetalSvg(it, svg, cols) {
    var NS = 'http://www.w3.org/2000/svg', vb = svg.viewBox && svg.viewBox.baseVal;
    var box = (vb && vb.width) ? vb : { x: 0, y: 0, width: svg.clientWidth || 100, height: svg.clientHeight || 100 };
    var id = 'km-metal-' + (++uid);
    var defs = svg.querySelector('defs');
    if (!defs) { defs = document.createElementNS(NS, 'defs'); svg.insertBefore(defs, svg.firstChild); }
    var g = document.createElementNS(NS, 'linearGradient');
    g.setAttribute('id', id);
    g.setAttribute('gradientUnits', 'userSpaceOnUse');
    g.setAttribute('spreadMethod', 'reflect');   // 端で折り返して、どこまで動かしても途切れない
    var span = box.width * 0.6;
    g.setAttribute('x1', String(box.x)); g.setAttribute('y1', String(box.y));
    g.setAttribute('x2', String(box.x + span)); g.setAttribute('y2', String(box.y + box.height * 0.3));
    [[0, cols[0]], [0.3, cols[1]], [0.5, cols[2]], [0.64, cols[1]], [1, cols[3]]].forEach(function (s) {
      var st = document.createElementNS(NS, 'stop');
      st.setAttribute('offset', String(s[0]));
      st.setAttribute('stop-color', s[1]);
      g.appendChild(st);
    });
    defs.appendChild(g);
    each(svg.querySelectorAll('path,rect,circle,ellipse,polygon,polyline,text,use'), function (s) {
      if (s.closest('defs') || s.closest('[data-km-keep]')) { return; }
      if (s.getAttribute('fill') === 'none') { return; }
      s.style.fill = 'url(#' + id + ')';
    });
    it.grad = g;
    it.period = span * 2;
  }
  function startMetal() { if (!metalRaf) { metalRaf = requestAnimationFrame(metalFrame); } }
  function metalFrame(ts) {
    metalRaf = 0;
    if (!metalT0) { metalT0 = ts; }
    var any = false, wob = false;
    metalItems.forEach(function (it) { if (it.on) { any = true; if (it.wobble) { wob = true; } } });
    if (!any || document.hidden) { return; }
    if (ts - metalLast >= 40) { // 1秒に約25回
      metalLast = ts;
      var t = (ts - metalT0) / 1000;
      metalItems.forEach(function (it) {
        if (!it.on) { return; }
        if (it.grad) {
          it.grad.setAttribute('gradientTransform', 'translate(' + (t * it.period * 0.12).toFixed(2) + ' 0)');
        } else if (it.w) {
          var P = it.w * 2;   // 背景の幅（200%）＝1周
          it.el.style.backgroundPosition = (-((t * P * 0.12) % P)).toFixed(1) + 'px 50%';
        }
      });
      if (wob) {
        var turb = document.getElementById('km-metal-turb');
        if (turb) {
          turb.setAttribute('baseFrequency', (0.011 + 0.003 * Math.sin(t * 0.9)).toFixed(4) + ' ' + (0.032 + 0.008 * Math.sin(t * 0.6 + 1)).toFixed(4));
        }
      }
    }
    metalRaf = requestAnimationFrame(metalFrame);
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { startMetal(); } });

  /* =====================================================================
     settle ＝ 写真が少し寄った所から、ゆっくり元の大きさへ戻る（最初の画面の写真に）
     data-km-scale="1.12"（始めの倍率）・data-km-dur="2400"(ms)・data-km-delay(ms・省略時0)
     img・video・背景の箱のどれにも付けられる。外側の箱に overflow:hidden（または clip）を付ける
     最初の画面にあれば読み込み時（ローダーがあれば幕が上がってから）、下にあれば見えた時
     ===================================================================== */
  effects.settle = function (el, entry) {
    entry.mode = /^(img|picture|video|svg|canvas)$/i.test(el.tagName) ? 'img' : 'box';
    function show() { el.classList.add('km-in'); played(entry); }
    if (reduced()) { show(); return; }
    el.style.setProperty('--km-s0', String(clamp(num(el, 'scale', 1.12), 1, 2)));
    el.style.setProperty('--km-sdur', clamp(num(el, 'dur', 2400), 200, 8000) + 'ms');
    el.style.setProperty('--km-sdelay', Math.max(0, num(el, 'delay', 0)) + 'ms'); // 親から遅れを受け継がないよう必ず書く
    entry.replay = function () { restart(el, show); };
    startWhenReady(el, show);
  };

  /* =====================================================================
     lines ＝ 文字が1行ずつ、行の枠の下に隠れた所から せり上がる（最初の画面の見出しに）
     行の分け方：<br> で区切る／子のブロック要素（p・div・span[display:block] など）を1行ずつ／
                 どちらでもなければ全体で1行
     data-km-dur="900"(ms)・data-km-stagger="120"(1行ごとのずれms)・
     data-km-delay（省略時＝最初の画面は600・下にある物は0）
     「まとめて遅れてゆっくり」出すと待たされている感じになるので、1行目は0.6秒以内に出す
     ===================================================================== */
  effects.lines = function (el, entry) {
    function show() { el.classList.add('km-in'); played(entry); }
    if (reduced()) { entry.mode = 'still'; show(); return; }
    var first = inFirstView(el);
    var delay = Math.max(0, attr(el, 'delay', '') !== '' ? num(el, 'delay', 0) : (first ? 600 : 0));
    var step = Math.max(0, num(el, 'stagger', 120));
    el.style.setProperty('--km-ldur', clamp(num(el, 'dur', 900), 100, 6000) + 'ms');
    wrapLines(el, entry).forEach(function (s, i) { s.style.setProperty('--km-ld', (delay + i * step) + 'ms'); });
    entry.replay = function () { restart(el, show); };
    startWhenReady(el, show, first);
  };
  function isBr(n) { return n.nodeType === 1 && n.tagName === 'BR'; }
  function hasText(n) { return n.nodeType !== 3 || /\S/.test(n.nodeValue); }
  // 行ごとに「隠す枠（.km-line）＞動く中身（.km-line-in）」で包み、動く中身の一覧を返す
  function wrapLines(el, entry) {
    var nodes = Array.prototype.slice.call(el.childNodes);
    if (nodes.some(isBr)) {
      entry.mode = 'br';
      var groups = [], cur = [];
      nodes.forEach(function (n) {
        if (isBr(n)) { groups.push(cur); cur = []; el.removeChild(n); }
        else { cur.push(n); }
      });
      groups.push(cur);
      return groups.filter(function (g) { return g.some(hasText); })
        .map(function (g) { return wrapGroup(el, g, g[0]); });
    }
    var kids = Array.prototype.filter.call(el.children, function (c) { return window.getComputedStyle(c).display !== 'none'; });
    var looseText = nodes.some(function (n) { return n.nodeType === 3 && /\S/.test(n.nodeValue); });
    var blocky = kids.length > 0 && !looseText &&
      kids.every(function (c) { return !/^inline/.test(window.getComputedStyle(c).display); });
    if (blocky) {
      entry.mode = 'block';
      return kids.map(function (c) { return wrapGroup(c, Array.prototype.slice.call(c.childNodes), null); });
    }
    entry.mode = 'one';
    return [wrapGroup(el, nodes, null)];
  }
  function wrapGroup(parent, list, before) {
    var line = document.createElement('span');
    line.className = 'km-line';
    var inner = make('span', 'km-line-in', line);
    if (before) { parent.insertBefore(line, before); } else { parent.appendChild(line); }
    list.forEach(function (n) { inner.appendChild(n); });
    return inner;
  }

  /* =====================================================================
     expand ＝ 額縁（窓）の中の写真が、スクロールで画面いっぱいに広がる（Ver1.2）
     背の高い区画の中で舞台が止まり（sticky）、写真の見える範囲（clip-path: inset(… round …)）を
     スクロール量に合わせて「窓→全面」へ広げる。写真そのものは 1.08倍→1倍へ わずかに縮む。
     子の [data-km-say]（短い言い切りの見出し）を、スクロール量で1つずつ入れ替える。
     前の文字が消えきってから次が出る（2つが同時に見えることはない）。章ごとに暗い・明るいが交互。
       data-km-from="12% 18% 12% 18%"（最初の窓の余白。上・右・下・左。CSSと同じく1〜4個で書ける）
       data-km-radius="24"（窓の角丸px。全面の時は0）
       data-km-dir="out"（窓→全面・既定）| "in"（全面→窓）| "both"（窓→全面→窓）
       data-km-to="…"（in・both の最後の窓の余白。省略時＝from と同じ。
                      [data-km-end] がある時は、右に場所を空けた "14% 48% 14% 6%"）
       data-km-to-narrow="…"（舞台の幅が720px以下の時の最後の窓。[data-km-end] がある時の省略時＝下を空けた "8% 6% 46% 6%"）
     写真＝ data-km-media を付けた物か、直下の最初の img・picture・video
     [data-km-end]＝最後に、窓の横（狭い画面は下）に出る本文とボタン（in・both）。out の時は最後の見出しとして出す
     [data-km-say]・[data-km-end] に data-km-tone="dark|light"（省略時＝見出しは 暗・明・暗… の交互、最後の箱は明）
     1章ぶんのスクロール量は CSS変数 --km-unit-len（既定70vh）。舞台の高さ・位置は --km-stage-h・--km-stage-top
     「動きを減らす」設定・JSなしの時は、全面の写真と見出しをふつうに並べる（CSS）
     ===================================================================== */
  var expands = [];
  var X_GROW_A = 0.12, X_GROW_B = 1.0; // 窓→全面：1章目の 0.12〜1.0 の間で広がる
  var X_SHRINK = 0.8;                  // 全面→窓：最後の見出しのあと 0.8章ぶんで縮む
  var X_ZOOM = 0.08;                   // 写真のわずかな縮み（1.08→1）
  var X_NARROW = 720;                  // 舞台の幅がこれ以下なら「狭い画面」（最後の箱を下に置く）
  function sstep(a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  // "12% 18% 12% 18%" → [上, 右, 下, 左]（数と単位）。読めない書き方なら null
  function parseBox(s) {
    var parts = String(s || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length || parts.length > 4) { return null; }
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var m = /^(-?\d*\.?\d+)(px|%|vh|vw|svh|svw|dvh|dvw|em|rem)?$/i.exec(parts[i]);
      if (!m) { return null; }
      out.push({ v: parseFloat(m[1]), u: (m[2] || 'px').toLowerCase() });
    }
    var t = out[0], r = out[1] || t, b = out[2] || t, l = out[3] || r;
    return [t, r, b, l];
  }
  // 余白を k 倍（1＝窓・0＝全面）した clip-path の値
  function insetOf(box, k, rad) {
    var v = box.map(function (x) { return (Math.round(x.v * k * 1000) / 1000) + x.u; });
    return 'inset(' + v.join(' ') + ' round ' + (Math.round(rad * k * 100) / 100) + 'px)';
  }
  effects.expand = function (el, entry) {
    var dir = attr(el, 'dir', 'out');
    if (dir !== 'in' && dir !== 'both') { dir = 'out'; }
    var media = el.querySelector('[data-km-media]');
    for (var c = el.firstElementChild; !media && c; c = c.nextElementSibling) {
      if (/^(img|picture|video)$/i.test(c.tagName)) { media = c; }
    }
    if (!media) { throw new Error('写真（直下の img・picture・video か、data-km-media を付けた箱）が見つかりません'); }
    var says = [];
    each(el.querySelectorAll('[data-km-say]'), function (s) { says.push(s); });
    var end = el.querySelector('[data-km-end]');
    entry.mode = dir;
    // 動かさず：全面の写真と見出しを、ふつうに並べる（並べ方はCSSの「ふつうの並び」）
    if (reduced()) { entry.mode = 'still'; played(entry); return; }
    if (end && dir === 'out') { says.push(end); end = null; } // out には「最後の窓」が無いので、最後の見出しとして出す
    var from = parseBox(attr(el, 'from', '')) || parseBox('12% 18% 12% 18%');
    var to = parseBox(attr(el, 'to', '')) || (end ? parseBox('14% 48% 14% 6%') : from);
    var toN = parseBox(attr(el, 'to-narrow', '')) || (end ? parseBox('8% 6% 46% 6%') : to);
    var tones = says.map(function (s, i) {
      var t = attr(s, 'tone', '');
      return (t === 'dark' || t === 'light') ? t : (i % 2 ? 'light' : 'dark');
    });
    var endTone = end && attr(end, 'tone', '') === 'dark' ? 'dark' : 'light';
    var n = Math.max(1, says.length);
    var units = n + (dir === 'out' ? 0 : 1); // in・both は最後に「縮む」1章ぶんを足す

    // 舞台を組む：写真の窓（clip）→ 見出しの層 → そのほかの子 → 最後の箱 → 進み具合の線
    var stage = make('div', 'km-xstage');
    var frame = make('div', 'km-xmedia', stage);
    var sayBox = make('div', 'km-xsays', stage);
    frame.appendChild(media);
    media.classList.add('km-xphoto');
    says.forEach(function (s) { sayBox.appendChild(s); });
    while (el.firstChild) { stage.appendChild(el.firstChild); } // 残りの子（飾りの文字など）も舞台の中へ
    if (end) { end.classList.add('km-xend'); stage.appendChild(end); }
    var bar = make('div', 'km-xbar', stage);
    make('i', '', bar);
    bar.setAttribute('aria-hidden', 'true');
    var tone0 = tones[0] || 'dark';
    el.classList.add('km-tone-' + tone0); // 最初の色は舞台を入れる前に付ける（色の切り替えの動きを出さない）
    el.style.setProperty('--km-units', String(units));
    el.classList.add('km-expand-live');
    el.appendChild(stage);

    var it = {
      el: el, entry: entry, stage: stage, frame: frame, media: media, says: says, end: end,
      bar: bar.firstChild, tones: tones, endTone: endTone, n: n, units: units,
      grow: dir !== 'in', shrink: dir !== 'out', from: from, to: to, toN: toN,
      rad: clamp(num(el, 'radius', 24), 0, 400), narrow: false, tone: tone0, ending: false, on: false, top: 0, sh: 0
    };
    function measure() {
      it.top = parseFloat(window.getComputedStyle(stage).top) || 0;
      it.sh = stage.offsetHeight || window.innerHeight;
      it.narrow = stage.clientWidth <= X_NARROW;
      el.classList.toggle('km-narrow', it.narrow);
      expandFrame(it);
      requestScroll();
    }
    measure();
    onResize(stage, measure);
    entry.refresh = measure;
    expands.push(it);
    watchVisible(el, function (v) { it.on = v; if (v) { requestScroll(); } });
  };
  // スクロール量から、窓の広さ・写真の倍率・見出し・色・線を決める
  function expandFrame(it) {
    var r = it.el.getBoundingClientRect();
    var travel = r.height - it.sh;
    var p = travel > 0 ? clamp((it.top - r.top) / travel, 0, 1) : 0;
    var u = p * it.units, n = it.n, i;
    // 写真の窓：k＝窓の閉じ具合（1＝窓・0＝全面）
    var k = 0, box = it.from;
    if (it.shrink && u > n) { k = sstep(n, n + X_SHRINK, u); box = it.narrow ? it.toN : it.to; }
    else if (it.grow) { k = 1 - sstep(X_GROW_A, X_GROW_B, u); }
    var clip = insetOf(box, k, it.rad);
    it.frame.style.webkitClipPath = clip;
    it.frame.style.clipPath = clip;
    it.media.style.setProperty('--km-xz', (1 + X_ZOOM * k).toFixed(4));
    // 見出し：i 番目は u が i〜i+1 の間。0.08〜0.24 で出て、0.76〜0.92 で消える（境目の前後は文字なし）
    var last = it.says.length - 1;
    for (i = 0; i <= last; i++) {
      var s = it.says[i], t = u - i;
      var aIn = i === 0 ? 1 : sstep(0.08, 0.24, t);
      var aOut = i < last ? 1 - sstep(0.76, 0.92, t) : (it.end ? 1 - sstep(1.0, 1.2, t) : 1);
      var a = Math.min(aIn, aOut);
      s.style.opacity = a.toFixed(3);
      s.style.visibility = a < 0.002 ? 'hidden' : 'visible';
      s.style.setProperty('--km-sy', ((1 - aIn) * 26 - (1 - aOut) * 26).toFixed(1) + 'px');
    }
    // 最後の箱（本文とボタン）：最後の見出しが消えてから、窓が縮むのに合わせて出る
    if (it.end) {
      var ae = sstep(n + 0.4, n + 0.85, u);
      it.end.style.opacity = ae.toFixed(3);
      it.end.style.visibility = ae < 0.002 ? 'hidden' : 'visible';
      it.end.style.setProperty('--km-ey', ((1 - ae) * 22).toFixed(1) + 'px');
    }
    // 章の色（暗・明）。切り替えは文字が消えている境目で。最後の箱の間は、写真の上の膜を外す（文字が写真に載らないため）
    var ending = !!it.end && u >= n + 0.2;
    if (ending !== it.ending) { it.el.classList.toggle('km-x-ending', ending); it.ending = ending; }
    var tone = ending ? it.endTone : (it.tones[clamp(Math.floor(u), 0, n - 1)] || 'dark');
    if (tone !== it.tone) {
      it.el.classList.remove('km-tone-' + it.tone);
      it.el.classList.add('km-tone-' + tone);
      it.tone = tone;
    }
    it.bar.style.transform = 'scaleX(' + p.toFixed(4) + ')';
    it.el.style.setProperty('--km-p', p.toFixed(4));
    if (u >= 1 || p > 0.999) { played(it.entry); }
  }
  scrollJobs.push(function () {
    for (var i = 0; i < expands.length; i++) { if (expands[i].on) { expandFrame(expands[i]); } }
  });

  /* =====================================================================
     起動
     ===================================================================== */
  function boot() { KM.init(document); }
  if (document.readyState === 'loading') { document.addEventListener('DOMContentLoaded', boot); }
  else { boot(); }
  // 画像などが全部そろったら、大きさを測り直す
  window.addEventListener('load', function () { KM.refresh(); });
})(window, document);
