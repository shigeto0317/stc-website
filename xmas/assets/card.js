(function () {
'use strict';

/* ================================================================
   小さな道具
   ================================================================ */
var $ = function (id) { return document.getElementById(id); };
var app = $('app'), video = $('film'), fx = $('fx'), door = $('door'), card = $('card'),
    tap = $('tap'), flash = $('flash'), statusEl = $('status'), prepEl = $('prep'),
    bgPoster = $('bgPoster'), pin = $('pin');
var hints = { star: $('hintStar'), gift: $('hintGift') };
var reduce = !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
var clamp = function (v, a, b) { return v < a ? a : (v > b ? b : v); };
var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
var timers = [];
function later(fn, ms) { var id = setTimeout(fn, ms); timers.push(id); return id; }
function clearTimers() { timers.forEach(clearTimeout); timers = []; }
var RUN = 0;                       // 「もう一度」で古い進行を捨てるための番号
var state = 'door';                // door|opening|play1|star|play2|gift|play3|wipe|card
var filmState = 'loading';         // loading|ready|failed
var soundOn = true;

/* ================================================================
   差し込み（宛名など）＝ URL の # 以降。必ず textContent だけで入れる
   ================================================================ */
/* 差出人は URL から読まない（なりすまし防止）。コードに固定 */
var SENDER = '株式会社ST CONSULTING';
function readData() {
  var def = { t: CARD_DEFAULT_NAME, h: '', co: '', mi: 0 };
  var d;
  try {
    var m = /[#&]d=([^&]*)/.exec(location.hash);
    if (!m || !m[1] || m[1].length > CARD_LIMITS.urlMax) { return def; }
    var s = m[1].replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) { s += '='; }
    var bin = atob(s), bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) { bytes[i] = bin.charCodeAt(i); }
    d = JSON.parse(new TextDecoder('utf-8').decode(bytes));
    if (!d || typeof d !== 'object' || Array.isArray(d)) { return def; }
  } catch (e) { return def; }
  var ck = cardCheck(d.t, d.co);                 // 宛名20字・会社名40字・URL/メール/電話らしい物は既定のカードへ
  if (!ck.ok) { return def; }
  var mi = (d.mi === 1 || d.mi === 2) ? d.mi : 0;
  var h = CARD_HN.indexOf(d.h) >= 0 ? d.h : '様';
  if (!ck.t) { return { t: CARD_DEFAULT_NAME, h: '', co: ck.co, mi: mi }; }
  return { t: ck.t, h: h, co: ck.co, mi: mi };
}
var DATA = readData();
(function fill() {
  $('dNm').textContent = DATA.t; $('dHn').textContent = DATA.h;
  $('dCo').textContent = DATA.co;
  if (!DATA.co) { $('dCo').style.display = 'none'; }
  $('dSub').textContent = SENDER + ' より\nクリスマスカードが届いています';   // 2行に分けて「います」だけが落ちるのを防ぐ
  $('cCo').textContent = DATA.co;
  $('nm').textContent = DATA.t; $('hn').textContent = DATA.h;
  var body = $('cBody');
  CARD_MSGS[DATA.mi].split('\n').forEach(function (ln) {
    ln = ln.trim();
    if (!ln) { return; }
    var p = document.createElement('p');
    p.textContent = ln;
    body.appendChild(p);
  });
})();
window.addEventListener('hashchange', function () { location.reload(); });

/* 台紙・Merry の画像が無い時の代用（CSSで描く） */
(function assets() {
  var im = new Image();
  im.onload = function () { $('paper').classList.add('has-img'); };
  im.src = 'assets/card_paper.jpg';
  var mi = $('merryImg');
  function useText() {
    $('cMerry').classList.add('txt');
    var t = $('merryTxt');
    t.setAttribute('data-km', 'metal');
    if (window.KM) { KM.init(t); }
  }
  mi.addEventListener('error', useText);
  if (mi.complete && mi.naturalWidth === 0) { useText(); }
})();

/* ================================================================
   映像の読み込み（fetch→Blob URL。だめなら普通の src）
   ================================================================ */
bgPoster.style.backgroundImage = 'url(' + CONFIG.poster + ')';
video.style.objectPosition = '50% ' + CONFIG.focusY + '%';
bgPoster.style.backgroundPosition = '50% ' + CONFIG.focusY + '%';
video.setAttribute('poster', CONFIG.poster);
var filmWaiters = [], lastProgress = performance.now(), loadInFlight = false, objUrl = null, watchdog = 0;
function markProgress() { lastProgress = performance.now(); }
video.addEventListener('progress', markProgress);
function setPrep(t) {
  prepEl.textContent = t;
  if (statusEl.classList.contains('show')) { statusEl.textContent = t || '映像を準備しています'; }
}
/* loading→ready / loading→failed。いったん failed になっても、あとで届いたら ready に戻す */
function filmSettle(st) {
  if (st === 'ready') { if (filmState === 'ready') { return; } }
  else if (filmState !== 'loading') { return; }
  filmState = st;
  setPrep('');
  filmWaiters.splice(0).forEach(function (f) { f(); });
  placeHints();
}
video.addEventListener('loadedmetadata', placeHints);
function loadFilm() {
  if (loadInFlight) { return; }
  loadInFlight = true;
  if (filmState === 'failed') { filmState = 'loading'; }
  markProgress();
  if (!watchdog) {
    // 読み込みが「進まないまま」waitFilmMs たったら、映像の段を飛ばす判断にする（進みが出ている間は待つ）
    watchdog = setInterval(function () {
      if (filmState === 'loading' && performance.now() - lastProgress > CONFIG.waitFilmMs) { filmSettle('failed'); }
    }, 1000);
  }
  var t0 = performance.now(), loadedOk = false;
  function ok() { loadedOk = true; loadInFlight = false; filmSettle('ready'); }
  function bad() { loadInFlight = false; filmSettle('failed'); }
  function viaSrc() {
    video.addEventListener('loadeddata', ok, { once: true });
    video.addEventListener('canplay', ok, { once: true });
    video.addEventListener('error', bad, { once: true });
    video.src = CONFIG.film;
    video.load();
  }
  if (!window.fetch || !window.URL || !URL.createObjectURL) { viaSrc(); return; }
  fetch(CONFIG.film).then(function (res) {
    if (!res.ok) { throw new Error('http ' + res.status); }
    var total = +res.headers.get('content-length') || 0, got = 0, chunks = [];
    var type = res.headers.get('content-type') || 'video/mp4';
    if (!res.body || !res.body.getReader) { return res.blob(); }
    var rd = res.body.getReader();
    return (function pump() {
      return rd.read().then(function (r) {
        if (r.done) { return new Blob(chunks, { type: type }); }
        chunks.push(r.value); got += r.value.length; markProgress();
        if (total && performance.now() - t0 > 700 && filmState === 'loading') {
          setPrep('映像を準備しています ' + Math.min(99, Math.round(got / total * 100)) + '%');
        }
        return pump();
      });
    })();
  }).then(function (blob) {
    video.addEventListener('loadedmetadata', ok, { once: true });
    video.addEventListener('error', function () { if (!loadedOk) { viaSrc(); } }, { once: true });
    if (objUrl) { try { URL.revokeObjectURL(objUrl); } catch (e) {} }
    objUrl = URL.createObjectURL(blob);
    video.src = objUrl;
    video.load();
    // 再生するまでメタデータを読まない端末がある。全部手元に届いているので、少し待って再生できる扱いにする
    setTimeout(function () { if (!loadedOk && video.src === objUrl && !video.error) { ok(); } }, 2500);
  }).catch(function () {
    if (!loadedOk) { viaSrc(); }
  });
}
/* 映像が ready か failed になるまで待つ（時間では打ち切らない。進みが止まれば watchdog が failed にする） */
function waitFilm() {
  return new Promise(function (res) {
    if (filmState !== 'loading') { res(); return; }
    filmWaiters.push(res);
  });
}

/* ================================================================
   映像の位置 → 画面の位置（cover の切り抜きを計算）
   ================================================================ */
function filmAspect() {
  return (video.videoWidth && video.videoHeight) ? video.videoWidth / video.videoHeight : CONFIG.filmAspect;
}
function mapPos(p) {
  var r = app.getBoundingClientRect(), W = r.width, H = r.height, fa = filmAspect(), sw, sh;
  if (W / H > fa) { sw = W; sh = W / fa; } else { sh = H; sw = H * fa; }
  var fy = (CONFIG.focusY == null ? 50 : CONFIG.focusY) / 100;
  var x = (W - sw) / 2 + p.x / 100 * sw, y = (H - sh) * fy + p.y / 100 * sh;
  return { x: clamp(x, 56, W - 56), y: clamp(y, 56, H - 96) };
}
var hintPos = { star: { x: 0, y: 0 }, gift: { x: 0, y: 0 } };
function placeHints() {
  hintPos.star = mapPos(CONFIG.starPos);
  hintPos.gift = mapPos(CONFIG.giftPos);
  ['star', 'gift'].forEach(function (k) {
    hints[k].style.transform = 'translate(' + hintPos[k].x.toFixed(1) + 'px,' + hintPos[k].y.toFixed(1) + 'px)';
  });
  if (holdKind) { video.style.transformOrigin = hintPos[holdKind].x + 'px ' + hintPos[holdKind].y + 'px'; }
}

/* ================================================================
   音（WebAudio だけ。音源ファイルなし）
   オルゴール風「きよしこの夜」（1818年・著作権切れ）＋和音＋残響
   ================================================================ */
var AC = null, master = null, dryBus = null, wetBus = null, musicGain = null;
function freq(n) {
  var m = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, k = /^([A-G])(\d)$/.exec(n);
  return 440 * Math.pow(2, (m[k[1]] + (+k[2] + 1) * 12 - 69) / 12);
}
/* iPhoneはマナーモード（消音スイッチ）中、Web Audio の音を鳴らさない。
   iOS 17以降は audioSession を「再生」にすれば鳴る。無い端末は無音の音声をくり返し流して同じ扱いにしてもらう */
var keepAlive = null;
function audioSessionPlayback() {
  try { if (navigator.audioSession) { navigator.audioSession.type = 'playback'; return true; } } catch (e) {}
  return false;
}
audioSessionPlayback();
function unlockIOS() {                  // 必ず操作（クリック・タップ）の中で呼ぶ
  if (audioSessionPlayback() || !soundOn) { return; }
  try {
    if (!keepAlive) {
      keepAlive = document.createElement('audio');
      keepAlive.src = 'assets/silence.wav'; keepAlive.loop = true;
      keepAlive.setAttribute('playsinline', ''); keepAlive.setAttribute('aria-hidden', 'true');
    }
    var q = keepAlive.play(); if (q && q.catch) { q.catch(function () {}); }
  } catch (e) {}
}
function audioInit() {
  unlockIOS();
  if (AC) { return; }
  var Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) { return; }
  try {
    AC = new Ctor();
    master = AC.createGain(); master.gain.value = soundOn ? 0.9 : 0; master.connect(AC.destination);
    dryBus = AC.createGain(); dryBus.gain.value = 0.85; dryBus.connect(master);
    var conv = AC.createConvolver();
    var len = Math.floor(AC.sampleRate * 2.8), buf = AC.createBuffer(2, len, AC.sampleRate);
    for (var c = 0; c < 2; c++) {
      var ch = buf.getChannelData(c), lp = 0;
      for (var i = 0; i < len; i++) {
        lp += (Math.random() * 2 - 1 - lp) * 0.55;                         // 高い音をやわらげる
        ch[i] = lp * Math.pow(1 - i / len, 2.6);
      }
    }
    conv.buffer = buf;
    wetBus = AC.createGain(); wetBus.gain.value = 0.42;
    conv.connect(wetBus); wetBus.connect(master);
    dryBus.connect(conv);
    if (!soundOn) { AC.suspend(); }
  } catch (e) { AC = null; }
}
// オルゴールの1音（いくつかの倍音をそれぞれ違う速さで減衰させる）
function tine(out, f, t, dur, vel) {
  var P = [[1, 1, 1.0], [2, 0.32, 0.55], [3, 0.14, 0.34], [4.2, 0.08, 0.2], [6.3, 0.04, 0.12]];
  var base = Math.min(2.6, dur + 1.1);
  P.forEach(function (p) {
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = 'sine'; o.frequency.value = f * p[0];
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vel * p[1], t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + base * p[2] + 0.05);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + base * p[2] + 0.1);
  });
}
var EIGHTH = 0.3;                                   // 8分音符の長さ（秒）
var CH = { C: ['C3', 'G3', 'E4'], G: ['G2', 'D3', 'B3'], F: ['F2', 'C3', 'A3'] };
var SONG = [   // [和音, [[音, 8分の数], ...]]  6/8拍子
  ['C', [['G4', 3], ['A4', 1], ['G4', 2]]], ['C', [['E4', 6]]],
  ['C', [['G4', 3], ['A4', 1], ['G4', 2]]], ['C', [['E4', 6]]],
  ['G', [['D5', 3], ['D5', 1], ['B4', 2]]], ['C', [['C5', 3], ['C5', 1], ['G4', 2]]],
  ['F', [['A4', 3], ['C5', 1], ['B4', 1], ['A4', 1]]], ['C', [['G4', 3], ['A4', 1], ['G4', 2]]], ['C', [['E4', 6]]],
  ['F', [['A4', 3], ['C5', 1], ['B4', 1], ['A4', 1]]], ['C', [['G4', 3], ['A4', 1], ['G4', 2]]], ['C', [['E4', 6]]],
  ['G', [['D5', 3], ['F5', 1], ['D5', 1], ['B4', 1]]], ['C', [['C5', 3], ['E5', 1], ['C5', 1], ['G4', 1]]],
  ['C', [['G4', 3], ['E4', 3]]], ['G', [['G4', 3], ['F4', 1], ['D4', 2]]], ['C', [['C5', 12]]]
];
var loopTimer = 0, nextSongAt = 0;
function scheduleSong(g, t) {
  SONG.forEach(function (bar) {
    var barLen = 0;
    bar[1].forEach(function (n) { barLen += n[1]; });
    var ch = CH[bar[0]];
    [0, 2, 4].forEach(function (k, i) { tine(g, freq(ch[i]), t + k * EIGHTH, 1.2, 0.05); });  // 和音（分散）
    var pos = 0;
    bar[1].forEach(function (n) {
      tine(g, freq(n[0]), t + pos * EIGHTH, n[1] * EIGHTH, 0.15);
      pos += n[1];
    });
    t += barLen * EIGHTH;
  });
  return t;
}
function startMusic() {
  if (!AC) { return; }
  stopMusic(true);
  musicGain = AC.createGain(); musicGain.gain.value = 1; musicGain.connect(dryBus);
  var g = musicGain;
  nextSongAt = scheduleSong(g, AC.currentTime + 0.35) + 1.8;          // 曲のあとに少し間をあけて、くり返す
  loopTimer = setInterval(function () {
    if (!AC || musicGain !== g) { return; }
    if (nextSongAt - AC.currentTime < 8) { nextSongAt = scheduleSong(g, Math.max(nextSongAt, AC.currentTime + 0.1)) + 1.8; }
  }, 1500);
}
function stopMusic(quick) {
  clearInterval(loopTimer); loopTimer = 0;
  if (!musicGain || !AC) { musicGain = null; return; }
  var g = musicGain; musicGain = null;
  try { g.gain.cancelScheduledValues(AC.currentTime); g.gain.setTargetAtTime(0, AC.currentTime, quick ? 0.02 : 0.25); } catch (e) {}
  setTimeout(function () { try { g.disconnect(); } catch (e) {} }, quick ? 200 : 1800);
}
var bellN = 0;
function bell() {
  if (!AC || !soundOn) { return; }
  var f = [1318.5, 1568, 2093][bellN++ % 3], t = AC.currentTime + 0.01;
  [[1, 1, 1.5], [2.76, 0.4, 0.8], [5.4, 0.15, 0.4], [8.9, 0.06, 0.2]].forEach(function (p) {
    var o = AC.createOscillator(), g = AC.createGain();
    o.type = 'sine'; o.frequency.value = f * p[0];
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.11 * p[1], t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + p[2]);
    o.connect(g); g.connect(dryBus); o.start(t); o.stop(t + p[2] + 0.05);
  });
}
var sndBtn = $('snd');
sndBtn.addEventListener('click', function () {
  soundOn = !soundOn;
  sndBtn.setAttribute('aria-pressed', String(soundOn));
  sndBtn.setAttribute('aria-label', soundOn ? '音 オン（押すと消えます）' : '音 オフ（押すと鳴ります）');
  if (!AC) { return; }
  master.gain.cancelScheduledValues(AC.currentTime);
  if (soundOn) { unlockIOS(); AC.resume(); master.gain.setTargetAtTime(0.9, AC.currentTime, 0.05); }
  else { if (keepAlive) { try { keepAlive.pause(); } catch (e) {} } master.gain.setTargetAtTime(0, AC.currentTime, 0.03); setTimeout(function () { if (!soundOn && AC) { AC.suspend(); } }, 250); }
});

/* ================================================================
   雪・金の粒・またたき・波紋・ワイプの輪（1枚のcanvas）と、映像のゆっくりした呼吸
   ================================================================ */
var ctx = fx.getContext('2d'), W = 0, H = 0, dpr = 1;
var flakes = [], dust = [], sparks = [], bursts = [], rings = [];
var dens = 1, dustK = 0.4, holdK = 0, holdT = 0, holdKind = null, hintAlpha = 0;
var openT = 0, wipeR = -1, wipeMax = 0;
function rnd(a, b) { return a + Math.random() * (b - a); }
function initFx() {
  flakes = []; dust = []; sparks = [];
  var n = Math.round(clamp(W * H / 9500, 40, 130));
  for (var i = 0; i < n; i++) {
    flakes.push({ x: rnd(0, W), y: rnd(0, H), r: rnd(0.7, 2.5), v: rnd(16, 46), sw: rnd(6, 22), s: rnd(0.4, 1.3), p: rnd(0, 6.28), a: rnd(0.35, 0.9), k: Math.random() });
  }
  for (var j = 0; j < 56; j++) {
    dust.push({ x: rnd(0, W), y: rnd(0, H), r: rnd(0.8, 2.2), v: rnd(7, 22), p: rnd(0, 6.28), s: rnd(0.8, 2), k: Math.random() });
  }
  for (var q = 0; q < 10; q++) {
    sparks.push({ a: rnd(0, 6.28), d: rnd(10, 58), per: rnd(1.4, 2.8), ph: Math.random(), sz: rnd(4, 11), dr: rnd(-0.12, 0.12) });
  }
}
function resizeFx() {
  var r = app.getBoundingClientRect();
  W = r.width; H = r.height; dpr = Math.min(2, window.devicePixelRatio || 1);
  fx.width = Math.round(W * dpr); fx.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  initFx();
  placeHints();
  fitCard();
}
function spawnBurst(x, y) {
  if (reduce) { return; }
  for (var i = 0; i < 30; i++) {
    var a = rnd(0, 6.283), sp = rnd(70, 380);
    bursts.push({ x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, life: 0, max: rnd(0.8, 1.6), r: rnd(1.2, 3.2) });
  }
  rings.push({ x: x, y: y, life: 0, max: 0.75 });
}
function spark(x, y, s, a) {
  var g = ctx.createRadialGradient(x, y, 0, x, y, s);
  g.addColorStop(0, 'rgba(255,246,210,' + a.toFixed(3) + ')');
  g.addColorStop(0.35, 'rgba(243,217,139,' + (a * 0.45).toFixed(3) + ')');
  g.addColorStop(1, 'rgba(243,217,139,0)');
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, s, 0, 6.2832); ctx.fill();
  ctx.strokeStyle = 'rgba(255,246,210,' + (a * 0.9).toFixed(3) + ')'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x - s * 1.3, y); ctx.lineTo(x + s * 1.3, y); ctx.moveTo(x, y - s * 1.3); ctx.lineTo(x, y + s * 1.3); ctx.stroke();
}
var last = performance.now(), clock = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) { last = now; return; }
  var dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt;
  if (reduce) { ctx.clearRect(0, 0, W, H); return; }

  // 目標の濃さ（映像が流れている間は雪を薄く）
  var tD = 1, tG = 0.35;
  if (state === 'play1' || state === 'play2' || state === 'play3') { tD = 0.28; tG = 0; }
  else if (state === 'star' || state === 'gift') { tD = 0.55; tG = 0; }
  else if (state === 'wipe') { tD = 0.7; tG = 0.4; }
  else if (state === 'card') { tD = 1; tG = 1; }
  dens += (tD - dens) * Math.min(1, dt * 2.2);
  dustK += (tG - dustK) * Math.min(1, dt * 1.6);
  ctx.clearRect(0, 0, W, H);

  // 雪
  ctx.fillStyle = '#fff';
  for (var i = 0; i < flakes.length; i++) {
    var f = flakes[i];
    f.y += f.v * dt; f.x += Math.sin(clock * f.s + f.p) * f.sw * dt;
    if (f.y > H + 6) { f.y = -6; f.x = rnd(0, W); }
    if (f.x < -6) { f.x = W + 6; } else if (f.x > W + 6) { f.x = -6; }
    var vis = clamp((dens - f.k) * 4, 0, 1);
    if (vis <= 0.01) { continue; }
    ctx.globalAlpha = f.a * vis * 0.85;
    ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.2832); ctx.fill();
    if (f.r > 1.7) { ctx.globalAlpha = f.a * vis * 0.18; ctx.beginPath(); ctx.arc(f.x, f.y, f.r * 2.4, 0, 6.2832); ctx.fill(); }
  }
  // 金の粒（ゆっくり昇る）
  ctx.globalCompositeOperation = 'lighter';
  if (dustK > 0.02) {
    for (var j = 0; j < dust.length; j++) {
      var d = dust[j];
      d.y -= d.v * dt; d.x += Math.sin(clock * 0.6 + d.p) * 6 * dt;
      if (d.y < -6) { d.y = H + 6; d.x = rnd(0, W); }
      var tw = 0.35 + 0.65 * Math.pow(Math.sin(clock * d.s + d.p), 2);
      ctx.globalAlpha = tw * dustK * clamp((dustK - d.k * 0.5) * 3, 0, 1) * 0.8;
      ctx.fillStyle = '#F3D98B';
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 6.2832); ctx.fill();
    }
  }
  // 止まっている間の星・プレゼントのまたたき
  var hk = (state === 'star') ? 'star' : (state === 'gift' ? 'gift' : null);
  hintAlpha += ((hk ? 1 : 0) - hintAlpha) * Math.min(1, dt * (hk ? 1.6 : 4));
  if (hintAlpha > 0.02) {
    var hp = hintPos[hk || holdKind] || hintPos.star;
    for (var q = 0; q < sparks.length; q++) {
      var s = sparks[q], ph = ((clock / s.per) + s.ph) % 1;
      var al = Math.pow(Math.max(0, Math.sin(ph * 3.1416)), 3) * hintAlpha;
      if (al < 0.02) { continue; }
      var ang = s.a + clock * s.dr;
      ctx.globalAlpha = 1;
      spark(hp.x + Math.cos(ang) * s.d, hp.y + Math.sin(ang) * s.d * 0.8, s.sz * (0.6 + 0.6 * al), al);
    }
  }
  // 弾ける金の粒・輪
  for (var b = bursts.length - 1; b >= 0; b--) {
    var p = bursts[b]; p.life += dt;
    if (p.life > p.max) { bursts.splice(b, 1); continue; }
    p.vy += 300 * dt; p.vx *= (1 - 1.4 * dt); p.vy *= (1 - 1.1 * dt); p.x += p.vx * dt; p.y += p.vy * dt;
    var k = 1 - p.life / p.max;
    ctx.globalAlpha = k; ctx.fillStyle = k > 0.5 ? '#FFF1BF' : '#E2BC63';
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r * (0.5 + k * 0.7), 0, 6.2832); ctx.fill();
  }
  ctx.globalCompositeOperation = 'source-over';
  for (var rI = rings.length - 1; rI >= 0; rI--) {
    var rg = rings[rI]; rg.life += dt;
    if (rg.life > rg.max) { rings.splice(rI, 1); continue; }
    var rk = rg.life / rg.max, e = 1 - Math.pow(1 - rk, 3);
    ctx.globalAlpha = (1 - rk) * 0.9; ctx.strokeStyle = '#F3D98B'; ctx.lineWidth = 2.2 * (1 - rk) + 0.6;
    ctx.beginPath(); ctx.arc(rg.x, rg.y, 8 + e * 150, 0, 6.2832); ctx.stroke();
  }
  // カードへのワイプ：金の輪が中心から走る
  if (wipeR >= 0) {
    var cx = W / 2, cy = H / 2, R = wipeR, wd = Math.max(28, Math.min(W, H) * 0.08);
    var g = ctx.createRadialGradient(cx, cy, Math.max(0, R - wd), cx, cy, R + wd * 0.35);
    g.addColorStop(0, 'rgba(243,217,139,0)');
    g.addColorStop(0.72, 'rgba(255,244,196,.95)');
    g.addColorStop(0.86, 'rgba(201,164,92,.85)');
    g.addColorStop(1, 'rgba(201,164,92,0)');
    ctx.globalAlpha = clamp(1.2 - R / (wipeMax * 1.0), 0, 1);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R + wd * 0.35, 0, 6.2832); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 映像の呼吸：止まっている間だけ、札の位置を軸にごくわずかに寄る。扉が開いた直後は少し寄った所から戻る
  holdK += (((state === 'star' || state === 'gift') ? 1 : 0) - holdK) * Math.min(1, dt * 1.8);
  holdT += dt * holdK;
  var sc = 1 + 0.022 * holdK * (1 - Math.cos(holdT * 0.9)) / 2;
  if (openT) {
    var ot = clamp((performance.now() - openT) / 2600, 0, 1);
    sc *= 1 + 0.07 * Math.pow(1 - ot, 3);
  }
  video.style.transform = (sc > 1.0003) ? 'scale(' + sc.toFixed(4) + ')' : '';
}

/* ================================================================
   映像を目標の秒まで再生して止める
   ================================================================ */
function seekTo(t) {
  return new Promise(function (res) {
    var done = false;
    function fin() { if (!done) { done = true; video.removeEventListener('seeked', fin); res('done'); } }
    video.addEventListener('seeked', fin);
    try { video.currentTime = t; } catch (e) { fin(); return; }
    setTimeout(fin, 1500);
  });
}
function playTo(target, opts) {
  opts = opts || {};
  return new Promise(function (res) {
    var t0 = performance.now(), fin = false, lastT = video.currentTime, lastMove = t0, flashed = false, pausedAt = 0, lastKick = 0;
    var slow = CONFIG.slowRate, lead = CONFIG.slowLead;
    video.playbackRate = opts.rampIn ? slow : 1;           // タップ後は 0.3 から 1 へ戻す
    // 端末に再生を断られた時は「画面をタップ」を出し、タップの中で再生し直す（2回まで）
    var needTap = false, tapTries = 0;
    function denied(err) { return !!(err && err.name === 'NotAllowedError'); }
    function askTap() {
      if (fin || needTap) { return; }
      if (tapTries >= 2) { done('fail'); return; }
      needTap = true;
      showStatus('画面をタップすると映像が始まります');
      app.addEventListener('pointerdown', onTapPlay, { once: true });
    }
    function onTapPlay() {
      if (fin) { return; }
      needTap = false; tapTries++; hideStatus();
      pausedAt = 0; lastMove = performance.now();
      resumeSound();
      kick();
    }
    function kick() { var q; try { q = video.play(); } catch (e) { return; } if (q && q.catch) { q.catch(function (err) { if (denied(err)) { askTap(); } }); } }
    function done(r) {
      if (fin) { return; }
      fin = true;
      app.removeEventListener('pointerdown', onTapPlay);
      if (needTap) { needTap = false; hideStatus(); }
      video.removeEventListener('ended', onEnded);
      document.removeEventListener('visibilitychange', onVis);
      if (r === 'done' && target !== null) { video.pause(); }
      res(r);
    }
    function onEnded() { done('done'); }
    // OS・アプリの切り替えで止められて戻ってきた時は、再生し直す
    function onVis() {
      if (document.hidden || fin) { return; }
      pausedAt = 0; lastMove = performance.now();
      if (AC && soundOn && AC.state !== 'running') { AC.resume(); }
      if (video.paused) { kick(); }
    }
    video.addEventListener('ended', onEnded);
    document.addEventListener('visibilitychange', onVis);
    var p; try { p = video.play(); } catch (e) { done('fail'); return; }
    if (p && p.catch) { p.catch(function (err) { if (denied(err)) { askTap(); } else if (!(err && err.name === 'AbortError')) { done('fail'); } }); }
    (function tick() {
      if (fin) { return; }
      var now = performance.now(), t = video.currentTime, dur = video.duration;
      if (opts.flashLead && isFinite(dur) && dur > 0 && !flashed && t >= dur - opts.flashLead) { flashed = true; if (opts.onFlash) { opts.onFlash(); } }
      var rate = 1;
      if (target !== null) {
        if (t >= target - 0.035) { done('done'); return; }
        var k = clamp((target - t) / lead, 0, 1);                       // 止める手前から 1→0.3 へなめらかに落とす
        rate = slow + (1 - slow) * (k * k * (3 - 2 * k));
      }
      if (opts.rampIn) { rate = Math.min(rate, slow + (1 - slow) * clamp((now - t0) / 700, 0, 1)); }
      if (Math.abs(video.playbackRate - rate) > 0.015) { try { video.playbackRate = rate; } catch (e) {} }
      if (t !== lastT) { lastT = t; lastMove = now; }
      else if (!video.paused && now - lastMove > CONFIG.stallMs) { done('fail'); return; }
      if (needTap) { pausedAt = 0; lastMove = now; }
      else if (video.paused && !document.hidden) {
        if (!pausedAt) { pausedAt = now; }
        else {
          if (now - pausedAt > 600 && now - lastKick > 1200) { lastKick = now; kick(); }
          if (now - pausedAt > CONFIG.pausedMs) { done('fail'); return; }
        }
      } else { pausedAt = 0; }
      if (video.error) { done('fail'); return; }
      requestAnimationFrame(tick);
    })();
  });
}
function advance(target, opts) {
  if (reduce) { return seekTo(target === null ? Math.max(0, (video.duration || 0) - 0.05) : target); }
  return playTo(target, opts);
}

/* ================================================================
   タップ待ち
   ================================================================ */
var tapResolve = null, tapReady = false;
function awaitTap(kind) {
  return new Promise(function (resolve) {
    holdKind = kind;
    placeHints();
    hints[kind].classList.add('show');
    tapReady = false;
    tapResolve = function () { resolve(); };
    later(function () { tapReady = true; tap.classList.add('live'); }, 450);
  });
}
function endTap() {
  tap.classList.remove('live'); tapResolve = null; tapReady = false;
  hints.star.classList.remove('show'); hints.gift.classList.remove('show');
}
/* 操作の外の resume は iPhone で断られることがあるので、タップの中でも音を戻す */
function resumeSound() { if (AC && soundOn) { unlockIOS(); if (AC.state !== 'running') { try { AC.resume(); } catch (e) {} } } }
tap.addEventListener('pointerdown', function (e) {
  if (!tapResolve || !tapReady || (e.button && e.pointerType === 'mouse')) { return; }
  var r = tapResolve; endTap(); resumeSound();
  spawnBurst(e.clientX, e.clientY); bell();
  r();
});
['star', 'gift'].forEach(function (k) {
  hints[k].addEventListener('click', function (e) {     // キーボード（Enter/Space）で押した時
    if (e.detail !== 0 || !tapResolve || !tapReady) { return; }
    var r = tapResolve; endTap(); resumeSound();
    spawnBurst(hintPos[k].x, hintPos[k].y); bell();
    r();
  });
});

/* ================================================================
   進行：扉 → 星 → プレゼント → カード
   ================================================================ */
function showStatus(t) { statusEl.textContent = t; statusEl.classList.add('show'); }
function hideStatus() { statusEl.classList.remove('show'); }

/* 「ひらく」のクリックの中で再生の権利を取っておく（iPhone低電力・アプリ内ブラウザは、操作の外の再生を断ることがある） */
function primeVideo() {
  if (reduce || filmState === 'failed' || !video.getAttribute('src')) { return; }
  try {
    var p = video.play();
    video.pause();
    if (p && p.catch) { p.catch(function () {}); }
  } catch (e) {}
}
var pendingCleanup = null;
async function openDoor() {
  if (state !== 'door') { return; }
  if (pendingCleanup) { pendingCleanup(); }       // 「もう一度見る」の片付けが終わる前に押されても、先に片付ける
  var my = ++RUN; state = 'opening';
  primeVideo();
  video.playbackRate = 1;
  audioInit();
  if (AC && soundOn) { AC.resume(); }
  startMusic();
  door.classList.add('up');
  openT = performance.now();
  await sleep(reduce ? 500 : 800);
  if (my !== RUN) { return; }
  if (filmState === 'loading') {
    showStatus(prepEl.textContent || '映像を準備しています');
    await waitFilm();
    hideStatus();
    if (my !== RUN) { return; }
  }
  if (filmState !== 'ready') { return toCard(my); }       // 映像が来ない時は映像の段を飛ばす
  try { if (video.currentTime > 0.05) { await seekTo(0); } } catch (e) {}
  if (my !== RUN) { return; }
  var r;
  state = 'play1';
  r = await advance(CONFIG.pauseStar);
  if (my !== RUN) { return; }
  if (r === 'fail') { return toCard(my); }
  state = 'star'; await awaitTap('star');
  if (my !== RUN) { return; }
  state = 'play2';
  r = await advance(CONFIG.pauseGift, { rampIn: true });
  if (my !== RUN) { return; }
  if (r === 'fail') { return toCard(my); }
  state = 'gift'; await awaitTap('gift');
  if (my !== RUN) { return; }
  state = 'play3';
  r = await advance(null, { rampIn: true, flashLead: CONFIG.flashLead, onFlash: function () { flash.classList.add('on'); } });
  if (my !== RUN) { return; }
  toCard(my);
}

function easeIO(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
async function toCard(my) {
  endTap();
  state = 'wipe';
  holdKind = null;
  fitCardPrepare();
  if (!flash.classList.contains('on')) { flash.classList.add('on'); if (!reduce) { await sleep(620); if (my !== RUN) { return; } } }
  card.style.display = 'block';
  fitCard();
  if (reduce) {
    card.style.opacity = '0'; card.style.transition = 'opacity .9s ease';
    void card.offsetWidth; card.style.opacity = '1';
    state = 'card';
    cardSequence(my);
    later(function () { flash.classList.remove('on'); }, 350);
    return;
  }
  var rr = app.getBoundingClientRect();
  wipeMax = Math.sqrt(rr.width * rr.width + rr.height * rr.height) / 2 + 40;
  var dur = 1350, t0 = performance.now(), started = false;
  card.style.clipPath = 'circle(0px at 50% 50%)';
  await new Promise(function (res) {
    (function step(now) {
      if (my !== RUN) { res(); return; }
      var k = clamp((now - t0) / dur, 0, 1), R = easeIO(k) * wipeMax;
      wipeR = R;
      card.style.clipPath = 'circle(' + R.toFixed(1) + 'px at 50% 50%)';
      flash.style.setProperty('--wr', R.toFixed(1) + 'px');
      if (!started && k > 0.34) { started = true; state = 'card'; cardSequence(my); }
      if (k < 1) { requestAnimationFrame(step); } else { res(); }
    })(performance.now());
  });
  if (my !== RUN) { return; }
  wipeR = -1; card.style.clipPath = '';
  flash.classList.add('off');
  if (!started) { state = 'card'; cardSequence(my); }
}

/* カードの中身を順に出す */
var C = {};
['cMerry', 'cCo', 'cName', 'cRule', 'cSig', 'cLogo', 'actions', 'tilt'].forEach(function (k) { C[k] = $(k); });
function cardReset() {
  ['cMerry', 'cCo', 'cName', 'cRule', 'cSig', 'actions', 'tilt'].forEach(function (k) { C[k].classList.remove('on'); });
  C.cLogo.classList.remove('on', 'settled', 'reduced');
  C.cLogo.classList.add('c-item');
  $('cBody').classList.remove('go');
  $('cBody').style.visibility = '';
}
function cardSequence(my) {
  cardReset();
  void card.offsetWidth;
  var fast = reduce, body = $('cBody'), nLines = body.children.length || 1;
  function at(ms, fn) { later(function () { if (my === RUN) { fn(); } }, fast ? Math.min(ms, 0) + 50 : ms); }
  at(0, function () { C.tilt.classList.add('on'); });
  at(500, function () { C.cMerry.classList.add('on'); });
  at(1500, function () { C.cCo.classList.add('on'); C.cName.classList.add('on'); C.cRule.classList.add('on'); });
  at(2300, function () { body.classList.add('go'); if (window.KM) { KM.replay(body); } });
  var tSig = 2300 + nLines * 420 + 900;
  at(tSig, function () { C.cSig.classList.add('on'); });
  var tLogo = tSig + 1000;
  at(tLogo, function () {
    C.cLogo.classList.add('on');
    if (fast) { C.cLogo.classList.add('reduced'); return; }
    if (window.KM) { KM.replay($('pLogo')); }
    later(function () { if (my === RUN) { C.cLogo.classList.add('settled'); } }, 3000);   // 粒が落ち着いたらロゴ画像に差し替え
  });
  at(tLogo + (fast ? 0 : 2200), function () { C.actions.classList.add('on'); });
}

/* 文字が多い時は、カードの中身をまとめて少し小さくする */
function fitCardPrepare() { /* 表示前の準備は不要（fitCard が表示後に測る） */ }
function fitCard() {
  if (card.style.display !== 'block') { return; }
  card.style.setProperty('--fit', '1');
  pin.classList.add('measure');
  var avail = pin.clientHeight * 0.985, fit = 1, guard = 0;
  while (guard++ < 14 && fit > 0.55) {
    var kids = pin.children, h = 0, st = getComputedStyle(pin);
    for (var i = 0; i < kids.length; i++) {
      var cs = getComputedStyle(kids[i]);
      if (cs.display === 'none') { continue; }
      h += kids[i].offsetHeight + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
    }
    h += parseFloat(st.paddingTop) + parseFloat(st.paddingBottom);
    if (h <= avail) { break; }
    fit -= 0.04;
    card.style.setProperty('--fit', fit.toFixed(2));
  }
  pin.classList.remove('measure');
}

/* もう一度：扉が上から降りてくる */
function again() {
  if (state !== 'card') { return; }
  ++RUN;
  clearTimers(); endTap();
  state = 'door';
  holdKind = null;
  door.classList.remove('up');
  openT = 0;
  stopMusic();
  if (window.KM) { KM.replay($('doorText')); }
  var openBtn = $('openBtn'), tm = 0;
  openBtn.disabled = true;                        // 片付けが終わるまで「ひらく」は押せない
  function cleanup() {
    if (!pendingCleanup) { return; }
    pendingCleanup = null; clearTimeout(tm);
    card.style.display = 'none'; card.style.clipPath = ''; card.style.opacity = ''; card.style.transition = '';
    cardReset();
    flash.classList.remove('on', 'off'); flash.style.setProperty('--wr', '0px');
    wipeR = -1;
    video.pause();
    try { video.currentTime = 0; } catch (e) {}
    video.playbackRate = 1;
    video.style.transform = '';
    openBtn.disabled = false;
    if (filmState === 'failed' && !loadInFlight) { loadFilm(); }     // 届いていなければ、もう一度取りに行く
  }
  pendingCleanup = cleanup;
  tm = setTimeout(cleanup, reduce ? 700 : 1000);
}

/* ================================================================
   配線
   ================================================================ */
$('openBtn').addEventListener('click', openDoor);
$('again').addEventListener('click', again);
window.addEventListener('resize', resizeFx);
window.addEventListener('orientationchange', function () { setTimeout(resizeFx, 250); });
resizeFx();
requestAnimationFrame(frame);
loadFilm();
document.addEventListener('visibilitychange', function () { if (!document.hidden && AC && soundOn && state !== 'door' && AC.state !== 'running') { AC.resume(); } });
})();
