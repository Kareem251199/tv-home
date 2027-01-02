/* todfix.js, version 3: lets the official TOD TV page run in an old Chrome 47 TV browser.
   It adds standard web features that Chrome 47 does not have, then lets TOD's own scripts run from TOD's own address.
   It also keeps a small log on the TV (localStorage, nothing is sent) to find out why playback stops, and shows a short text when the picture stops.
   It does not touch sign-in, subscription, country, device, stream limit or DRM checks, and it contains none of TOD's code.
   Contains: core-js 3.52.0 (MIT, Denis Pushkarev), abortcontroller-polyfill 1.7.8 (MIT), resize-observer-polyfill 1.5.1 (MIT, small change),
   intersection-observer 0.12.2 (W3C Software License / Apache-2.0). Made smaller with uglify-js. */
(function todfix() {
if (window.__todfix) { if (document.currentScript && /todlog/i.test(document.currentScript.src) && window.__todfix.box) { window.__todfix.box.open(); } return; }
window.__todfix = { version: 3, mode: '' };

/* ---- Black box recorder and gentle recovery -----------------------------------------------------
   Keeps a short log in localStorage of this page, on the TV only. Nothing is sent anywhere.
   A line every 15 s: time, memory, number of page parts, video time, state, readyState, seconds in the buffer, dropped frames, flags.
   Plus a line when something happens (error, TOD message, stop, new load). No addresses, titles, names or account data.
   Two logs are kept, this session and the last interesting one, together about 20 KB at most.
   Log screen: "todlog" in the address of the page or of this script, or the digit 0 pressed three times quickly.
   Runs in plain Chrome 47 without the other parts, because the outer page does not load them. */
function blackbox(W, D, app, canReload, wantLog) {
  var NOW = 'todfix_log_now', OLD = 'todfix_log_old', LAST = 'todfix_log_reload', MAX = 4600, TICK = 5000;
  var t0 = W.performance.now(), cur, old = null, stored = true, ticks = 0, lastTick = 0, lag = 0, loads = 0;
  var lastVideo = null, lastTime = -1, still = 0, moved = 0, hadRoot = 0, emptyFor = 0, gone = 0, lastState = '', hold = false, reloadAt = 0, lastFront = '', black = 0, lostFor = 0;
  var note = null, screenBox = null, zeros = [], lastSave = 0, memReload = 0, lastError = '', sameError = 0, api;

  /* some TV browsers always say offline or hidden: believe that only when it was not already so at the start */
  var netWorks = W.navigator.onLine !== false, showWorks = !D.hidden;
  function offline() { return netWorks && W.navigator.onLine === false; }
  function hidden() { return showWorks && !!D.hidden; }
  function up() { return Math.round((W.performance.now() - t0) / 1000); }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function clock(ms) { var d = new Date(ms); return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); }
  function span(s) { return Math.floor(s / 60) + ':' + two(s % 60); }
  function read(k) { try { return W.localStorage.getItem(k); } catch (e) { return null; } }
  function write(k, v) { try { W.localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function parse(k) { var o = null; try { o = JSON.parse(read(k)); } catch (e) {} return o && o.l && o.l.length !== undefined && o.s ? o : null; }

  /* error texts without addresses, mail addresses, long codes or long numbers */
  function clean(s) {
    return String(s).replace(/(?:https?:|blob:|data:|wss?:|\/\/)[^\s'")]*/g, function (u) { u = u.split(/[?#]/)[0].split('/').pop(); return /^[\w.\-]{1,40}\.(js|css|html)$/.test(u) ? u : '(address)'; })
      .replace(/[^\s@]+@[^\s@]+/g, '*').replace(/[A-Za-z0-9_\-+\/=%.]{28,}/g, '*').replace(/\d{7,}/g, '#').replace(/[|\s"\\]+/g, ' ').slice(0, 90);
  }

  /* ---- the log ---- */
  function thin() { // the last 10 minutes in full, one line a minute before that
    var l = cur.l, from = l.length - 40, out = [], minute = -1, i, t;
    for (i = 0; i < l.length; i++) {
      t = Math.floor(parseInt(l[i], 10) / 60);
      if (i >= from || l[i].indexOf('|!') !== -1 || t !== minute) { out.push(l[i]); minute = t; }
    }
    while (out.length > 4 && out.join('').length + out.length * 3 > MAX - 200) { out.splice(0, 1); }
    cur.l = out;
  }
  function save() { cur.b = up(); thin(); lastSave = W.performance.now(); stored = write(NOW, JSON.stringify(cur)); }
  function add(line) { cur.l.push(line); }
  function event(text) { // repeated events only raise a counter
    var last = cur.l[cur.l.length - 1], at = last ? last.indexOf('|!') : -1, n;
    text = String(text).slice(0, 110);
    if (at !== -1 && last.slice(at + 2).replace(/ x\d+$/, '') === text) { n = / x(\d+)$/.exec(last); cur.l[cur.l.length - 1] = last.replace(/ x\d+$/, '') + ' x' + ((n ? +n[1] : 1) + 1); } else { add(up() + '|!' + text); }
    if (W.performance.now() - lastSave > 2000) { save(); }
  }
  function worth(o) { return (!o.e && o.b > 60) || o.p > 60; }

  /* ---- what is going on in the app ---- */
  function video(d) {
    var v = d.getElementsByTagName('video'), i, best = null;
    for (i = 0; i < v.length; i++) { if (v[i].currentTime > 0 || v[i].readyState > 0) { if (!best || (best.paused && !v[i].paused)) { best = v[i]; } } }
    return best || v[0] || null;
  }
  function ahead(v) {
    var b = v.buffered, t = v.currentTime, i;
    for (i = 0; i < b.length; i++) { if (t >= b.start(i) - 0.3 && t <= b.end(i) + 0.1) { return Math.max(0, Math.round((b.end(i) - t) * 10) / 10); } }
    return 0;
  }
  /* What is in front of everything: 'blank' (nothing to read), 'text', or a known TOD message. Only the kind is kept, never the text. */
  function front(w) {
    var d = w.document, seen = [], text = '', x, y, e, c, i, j, m;
    try {
      for (y = 0.5; y < 27; y++) { for (x = 0.5; x < 12; x++) {
        e = d.elementFromPoint(w.innerWidth * x / 12, w.innerHeight * y / 27);
        if (e && e.tagName !== 'VIDEO' && e.tagName !== 'HTML' && seen.indexOf(e) === -1) { seen.push(e); }
      } }
      for (i = 0; i < seen.length; i++) { c = seen[i].childNodes; for (j = 0; j < c.length; j++) { if (c[j].nodeType === 3) { text += c[j].nodeValue + ' '; } } }
    } catch (err) { return '?'; }
    if (!/\S/.test(text)) { return 'blank'; }
    if (/still watching|\u0632\u0644\u062a \u062a\u0634\u0627\u0647\u062f|\u062a\u0632\u0627\u0644 \u062a\u0634\u0627\u0647\u062f|toujours (?:l\u00e0|en train)/i.test(text)) { return 'still-watching question'; }
    if (/another browser|same session/i.test(text)) { return 'other device message'; }
    m = /(?:ERROR CODE|CODE D.ERREUR|\u0631\u0645\u0632 \u0627\u0644\u062e\u0637\u0623)\D{0,8}(\d{2,6})/i.exec(text); if (m) { return 'error code ' + m[1]; }
    if (/no internet/i.test(text)) { return 'no internet message'; }
    if (/be played at the moment|technical difficult|error occurred/i.test(text)) { return 'error message'; }
    return 'text';
  }
  function known(f) { return !!f && f !== 'blank' && f !== 'text' && f !== '?'; }

  function look() {
    var w = app(), f = { w: w, st: '-', t: -1, r: 0, b: 0, drop: 0, n: 0, heap: 0, should: false }, d, v, m, q;
    if (!w) { f.st = 'AWAY'; return f; }
    try {
      d = w.document; f.n = d.getElementsByTagName('*').length; f.root = d.getElementById('root');
      m = w.performance && w.performance.memory; f.heap = m ? Math.round(m.usedJSHeapSize / 1048576) : 0;
      v = f.v = video(d);
      if (v) {
        f.t = Math.round(v.currentTime * 10) / 10; f.r = v.readyState; f.b = ahead(v);
        q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().droppedVideoFrames : v.webkitDroppedFrameCount; f.drop = q || 0;
        m = v.getBoundingClientRect(); f.big = m.width > w.innerWidth * 0.8 && m.height > w.innerHeight * 0.8; /* not the small teasers */
        f.should = f.big && !v.paused && !v.ended;
        f.st = v.error ? 'VERR' + v.error.code : v.ended ? 'END' : v.paused ? 'PAUSE' : 'PLAY';
      }
    } catch (e) { f.st = 'AWAY'; f.w = null; }
    return f;
  }
  function sampleLine(f, extra) {
    var flags = [];
    if (hidden()) { flags.push('HIDDEN'); }
    if (offline()) { flags.push('OFFLINE'); }
    if (lag) { flags.push('late' + lag); lag = 0; }
    if (extra) { flags.push(extra); }
    add([up(), f.st, f.t, f.r, f.b, f.drop, f.heap, f.n, flags.join(' ')].join('|'));
  }

  /* ---- small text at the bottom ---- */
  function say(text, seconds) {
    if (!text) { if (note && note.parentNode) { note.parentNode.removeChild(note); } note = null; return; }
    if (!note) {
      note = D.createElement('div');
      note.style.cssText = 'position:fixed;left:3%;right:3%;bottom:6%;padding:.5em .8em;background:rgba(0,0,0,.82);color:#fff;border-left:.3em solid #fc0;font:1.5vw/1.4 Arial,sans-serif;direction:ltr;text-align:left;z-index:2147483647;pointer-events:none';
    }
    (D.body || D.documentElement).appendChild(note); note.textContent = text;
    if (note.timer) { W.clearTimeout(note.timer); } note.timer = seconds ? W.setTimeout(function () { say(''); }, seconds * 1000) : 0;
  }

  /* ---- recovery: one new load in 10 minutes at most, only for an empty app or an empty buffer, never over a message ---- */
  function mayReload() { return canReload && !hold && !offline() && !hidden() && Date.now() - Math.max(memReload, +read(LAST) || 0) > 600000; }
  function problem(code, text) { if (cur.q !== code) { cur.q = code; event('STOP ' + code + ' ' + text); } }
  function clear() { event('video runs again'); cur.q = ''; hold = false; reloadAt = 0; say(''); }
  function plan(code, text, wait) { // show the text, and load again after the wait when that is allowed
    var left;
    if (mayReload()) {
      if (!reloadAt) { reloadAt = up() + wait; }
      left = reloadAt - up();
      if (left <= 0) { reloadAt = 0; hold = true; tryReload(code); return; }
      text += ' The page loads again in ' + left + ' s. Any button stops that.';
    } else { reloadAt = 0; }
    say('Code ' + code + '  ' + clock(Date.now()) + '  ' + text);
  }
  function tryReload(code) { // first ask whether the official page answers at all
    var x = new W.XMLHttpRequest(), done = false;
    function end(ok) {
      var w = app(); if (done) { return; } done = true;
      if (!ok || !w) { problem('N0', 'official page does not answer'); say('Code N0  ' + clock(Date.now()) + '  No connection to TOD. The page was not loaded again.'); return; }
      memReload = Date.now(); write(LAST, String(memReload)); event('LOAD AGAIN by helper, code ' + code); save();
      say('Code ' + code + '  ' + clock(memReload) + '  TOD was loaded again. Please open the match again.', 40);
      w.location.reload();
    }
    try { x.open('GET', W.location.pathname + '?t=' + Date.now()); x.timeout = 10000; x.onload = function () { end(x.status >= 200 && x.status < 400); }; x.onerror = x.ontimeout = function () { end(false); }; x.send(); } catch (e) { end(false); }
  }

  function tick() {
    var now = W.performance.now(), f = look(), late = lastTick ? now - lastTick - TICK : 0, fr = '', line = ++ticks % 3 === 0, v = f.v, code;
    lastTick = now; if (late > 2500) { lag = Math.max(lag, Math.round(late / 1000)); }
    if (hidden()) { still = emptyFor = black = 0; }

    if (!f.w) { lostFor += TICK; if (lostFor === 30000) { problem('X1', 'page not reachable'); say('Code X1  ' + clock(Date.now()) + '  TOD did not load. Please start the page again.'); } }
    else if (lostFor) { lostFor = 0; if (cur.q === 'X1') { say(''); } }

    /* the whole app vanished from the page */
    if (f.root && f.root.firstElementChild) { hadRoot = loads; if (emptyFor >= 10000 && Date.now() - memReload > 60000) { say(''); } emptyFor = 0; }
    else if (f.w && hadRoot && hadRoot === loads && !hidden()) {
      emptyFor += TICK;
      if (emptyFor >= 10000) { problem('A1', 'app screen is empty. ' + lastError); plan('A1', 'The TOD app stopped with an error' + (lastError ? ': ' + lastError : '') + '.', 15); }
    }

    /* a video that should move */
    if (v && v === lastVideo && f.should && !hidden()) {
      if (Math.abs(f.t - lastTime) > 0.05) { moved += TICK / 1000; cur.p = Math.round((cur.p || 0) + TICK / 1000); if (cur.q || still >= 30000) { clear(); } still = black = 0; }
      else if (moved) { still += TICK; }
    } else if (v !== lastVideo || !f.should) { if (still >= 30000) { say(''); reloadAt = 0; } still = 0; if (v !== lastVideo) { moved = v ? 0 : moved; } }
    lastVideo = v; lastTime = f.t;

    if (still || (cur.p && !(v && f.should) && (line || black))) { fr = f.w ? front(f.w) : ''; }
    if (known(fr)) {
      if (cur.q !== 'T ' + fr) { cur.q = 'T ' + fr; event('TOD ' + fr); }
      say(''); reloadAt = 0; black = 0;
    } else if (still >= 30000) {
      code = offline() ? 'N0' : v.error ? 'V' + v.error.code : f.b < 1 ? 'N1' : 'P2';
      problem(code, 'video stands still, buffer ' + f.b + ' s, readyState ' + f.r + ', front ' + fr);
      if (code === 'N1' && fr === 'blank') { plan(code, 'The picture stopped. No new video arrives from the service.', 30); }
      else {
        reloadAt = 0;
        say('Code ' + code + '  ' + clock(Date.now()) + '  ' + (code === 'N0' ? 'The picture stopped. The TV has no network.' : code === 'N1' ? 'The picture stopped. No new video arrives from the service.' :
          code.charAt(0) === 'V' ? 'The video part of the browser reported error ' + v.error.code + '. Press Back and open the match again.' :
          'The picture stopped although video is loaded (' + Math.round(f.b) + ' s). Press Back and open the match again.'));
      }
    } else if (cur.p > 30 && !v && fr === 'blank' && f.w && !emptyFor && !hidden()) { // no video, no text: plain black
      black += TICK; if (black === 30000) { problem('K0', 'no video and nothing to read on the screen'); say('Code K0  ' + clock(Date.now()) + '  TOD shows an empty screen. Press Back, or start the page again.'); }
    } else if (fr && black) { black = 0; if (cur.q === 'K0') { say(''); } }

    if (line || f.st !== lastState || (fr && fr !== lastFront)) { sampleLine(f, fr && fr !== 'text' ? 'front:' + fr : ''); save(); }
    lastState = f.st; if (fr) { lastFront = fr; }
    if (screenBox && line) { draw(); }
  }

  /* ---- log screen ---- */
  function verdict(o, live) {
    var l = o.l, i, a, q = o.q || '', last = null, away = false;
    for (i = l.length - 1; i >= 0 && !last; i--) { a = l[i].split('|'); if (a.length > 5) { last = a; away = /HIDDEN/.test(a[8]); } }
    if (live) { return q ? 'Problem now: ' + q : 'Running.'; }
    if (q.charAt(0) === 'T') { return 'PLAYER STOP BY TOD. TOD showed: ' + q.slice(2) + '. ' + (o.e ? 'Then the page was closed.' : 'Then the log was cut off.'); }
    if (q === 'A1') { return 'TOD APP ERROR. The app removed its own screen. See the line with ! below.'; }
    if (q === 'N0') { return 'NETWORK LOST on the TV. The page itself was alive.'; }
    if (q === 'N1') { return 'STREAM STOPPED. No new video arrived (buffer empty). The page itself was alive.'; }
    if (q === 'P2') { return 'PICTURE STOPPED with video in the buffer: decoder or licence. The page itself was alive.'; }
    if (q.charAt(0) === 'V') { return 'VIDEO ERROR ' + q.slice(1) + ' in the browser (3 = decoding, 2 = network, 4 = not supported). The page itself was alive.'; }
    if (q === 'K0') { return 'EMPTY TOD SCREEN without text. The page itself was alive.'; }
    if (q === 'X1') { return 'TOD PAGE DID NOT LOAD again.'; }
    if (away) { return 'The TV had put the page in the background.'; }
    if (!o.e) { return last && last[1] === 'PLAY' ? 'The video was running well until the end. The browser was ended from outside the page (crash, memory, or the TV was switched off).' : 'The video was not running at the end.'; }
    return 'Closed in the normal way.' + (last && last[1] === 'PLAY' ? ' The video was still running. If the screen was black then, the black came from the TV, not from the page.' : '');
  }
  function row(o, s) {
    var a = s.split('|'), at = clock(o.s + a[0] * 1000) + ' ' + span(+a[0]);
    if (a[1].charAt(0) === '!') { return at + ' ' + a.slice(1).join(' ').slice(0, 92); }
    return at + ' ' + a[1] + (a[2] === '-1' ? '' : ' t' + Math.round(a[2]) + ' r' + a[3] + ' buf' + Math.round(a[4]) + ' drop' + a[5]) + ' mem' + a[6] + ' n' + a[7] + (a[8] ? ' ' + a[8] : '');
  }
  function part(title, o, live, max) {
    var box = D.createElement('div'), h = D.createElement('div'), s = D.createElement('div'), p = D.createElement('div'), i, rows = [];
    box.style.cssText = 'position:absolute;top:0;bottom:12%;width:49%;overflow:hidden;' + (live ? 'right:0' : 'left:0');
    h.style.cssText = 'color:#fc0;font-weight:bold;font-size:1.25em'; s.style.cssText = 'color:#8f8;margin:.3em 0;white-space:normal'; p.style.cssText = 'white-space:pre-wrap;word-wrap:break-word';
    h.textContent = title; box.appendChild(h);
    if (!o) { s.textContent = 'No log of an earlier session.'; box.appendChild(s); return box; }
    s.textContent = clock(o.s) + ' to ' + clock(o.s + o.b * 1000) + ', ran ' + span(o.b) + ' min, video ran ' + span(o.p || 0) + ', loads ' + o.n + ', end: ' + (live ? 'still open' : o.e || 'CUT OFF without a goodbye') + '. ' + verdict(o, live) + ' [' + o.i + ']';
    for (i = o.l.length - 1; i >= 0 && rows.length < max; i--) { rows.push(row(o, o.l[i])); }
    p.textContent = rows.join('\n'); box.appendChild(s); box.appendChild(p); return box;
  }
  function draw() {
    var foot = D.createElement('div');
    while (screenBox.firstChild) { screenBox.removeChild(screenBox.firstChild); }
    screenBox.appendChild(part('LAST SESSION (newest line first)', old, false, 22));
    screenBox.appendChild(part('THIS SESSION' + (stored ? '' : ' (not saved: storage is off)'), cur, true, 22));
    foot.style.cssText = 'position:absolute;left:0;right:0;bottom:0;color:#aaa;font-size:.8em;line-height:1.25;white-space:normal';
    foot.textContent = 'Helper 3, ' + new Date().toString().slice(0, 21) + '. t = video second, r = readyState (4 good, 2 waits), buf = seconds loaded, drop = lost frames, mem = MB (the TV may round it), n = page parts, late = seconds the page hung. After a hard end up to the last minute can be missing. Close: 0 three times, OK or Back.';
    screenBox.appendChild(foot);
  }
  function open() {
    if (screenBox) { return; }
    screenBox = D.createElement('div'); screenBox.id = 'todfix-log';
    screenBox.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;background:#000;color:#fff;font:1.32vw/1.32 Consolas,"Courier New",monospace;direction:ltr;text-align:left;padding:0;border:2.4vw solid #000;z-index:2147483647;overflow:hidden';
    screenBox.addEventListener('click', close);
    (D.body || D.documentElement).appendChild(screenBox); draw();
  }
  function close() { if (screenBox && screenBox.parentNode) { screenBox.parentNode.removeChild(screenBox); } screenBox = null; }

  /* ---- keys and errors of one window (the app in its frame, or the outer page) ---- */
  function press(e) {
    var now;
    if (!e.isTrusted) { return; }
    if (reloadAt) { reloadAt = 0; hold = true; say(''); event('owner pressed a button, no new load'); }
    if (e.type !== 'keydown') { return; }
    if (e.keyCode === 48 || e.keyCode === 96) {
      now = Date.now(); zeros = zeros.filter(function (t) { return now - t < 1500; }); zeros.push(now);
      if (zeros.length >= 3) { zeros = []; if (screenBox) { close(); } else { open(); } }
    } else if (screenBox && (e.keyCode === 13 || e.keyCode === 8 || e.keyCode === 27 || e.keyCode === 461)) { close(); e.preventDefault(); e.stopImmediatePropagation(); }
  }
  function where(stack) { var m = /([\w.\-]+)\.(?:chunk\.)?js[^\s:]*:(\d+):(\d+)/.exec(stack || ''); return m ? ' @' + m[1] + ':' + m[2] + ':' + m[3] : ''; }
  function failed(kind, x, e) {
    var s, hasStack = x && typeof x === 'object' && x.message !== undefined;
    s = hasStack ? (x.name || 'Error') + ': ' + x.message : x && typeof x === 'object' ? 'object' + (x.code !== undefined ? ' code ' + x.code : '') + (x.status !== undefined ? ' status ' + x.status : '') : x;
    s = clean(s === undefined ? '' : s) + (hasStack ? where(x.stack) : e && e.filename ? where(e.filename + ':' + e.lineno + ':' + e.colno) : '');
    if (s === lastError && ++sameError > 20) { return; } if (s !== lastError) { sameError = 0; }
    lastError = s; event(kind + ' ' + s);
  }
  function attach(w) {
    w.addEventListener('error', function (e) {
      var t = e.target;
      if (t && t.tagName === 'VIDEO') { event('VIDEO ERROR ' + (t.error ? t.error.code : '?')); return; }
      if (t && t.tagName) { if (t.tagName === 'SCRIPT') { event('NOT LOADED ' + clean(t.src)); } return; }
      failed('ERROR', e.error || e.message, e);
    }, true);
    w.addEventListener('unhandledrejection', function (e) { failed('REJECTED', e.reason); });
    w.addEventListener('offline', function () { event('OFFLINE'); }); w.addEventListener('online', function () { event('ONLINE'); });
    ['keydown', 'mousedown', 'click', 'mousemove'].forEach(function (n) { w.addEventListener(n, press, true); });
  }
  function bye(why) { return function () { if (!cur.e) { cur.e = why; add(up() + '|!' + why); save(); } }; }

  /* ---- start ---- */
  (function () {
    var prev = parse(NOW), m = W.performance.memory, n = W.navigator;
    old = parse(OLD);
    if (prev && (!old || worth(prev) || !worth(old))) { old = prev; write(OLD, JSON.stringify(old)); } else { prev = prev && !prev.e ? prev : null; }
    cur = { v: 3, s: Date.now(), b: 0, e: '', p: 0, n: 0, q: '', i: 'heap limit ' + (m ? Math.round(m.jsHeapSizeLimit / 1048576) : '?') + ' MB, cores ' + (n.hardwareConcurrency || '?') + ', ' + W.innerWidth + 'x' + W.innerHeight, l: [] };
    save();
    W.addEventListener('pagehide', bye('page closed')); W.addEventListener('unload', bye('page closed'));
    /* a page that comes back alive goes on recording */
    W.addEventListener('pageshow', function () { if (cur.e) { cur.e = ''; } });
    D.addEventListener('visibilitychange', function () { event(hidden() ? 'HIDDEN by the TV' : 'VISIBLE again'); });
    W.setInterval(function () { try { tick(); } catch (e) { lastError = 'helper: ' + clean(e && e.message); } }, TICK);
    function first() {
      if (wantLog) { open(); }
      else if (prev && !prev.e && prev.p > 60) { say('Last time TOD was cut off after ' + span(prev.b) + ' min (' + clock(prev.s + prev.b * 1000) + '). Log: press 0 three times, or start with ?todlog.', 25); }
    }
    if (D.body) { first(); } else { D.addEventListener('DOMContentLoaded', first); }
  }());

  api = {
    attach: function (w) { cur.n = ++loads; lastVideo = null; still = emptyFor = black = reloadAt = 0; hold = false; event('app loaded, number ' + loads); attach(w); },
    keys: function (w) { ['keydown', 'mousedown'].forEach(function (n) { w.addEventListener(n, press, true); }); },
    open: open, close: close, tick: tick, log: function () { return { now: cur, old: old }; }
  };
  return api;
}

/* ---- Start -------------------------------------------------------------------------------------
   Early: the page is still loading. The other parts of this file are added at once and TOD starts by itself.
   Late: the page has loaded and its own scripts have crashed (empty #root). Two ways to start again:
   a) default: show the same official address in a full screen frame inside this page, and add this file to that frame each time it loads.
      The app reloads itself (at the first start, after a language change, after sign-out), and a plain restart would lose this file then.
      The outer page needs none of the other parts, so they are not loaded there, and the crashed page is emptied to free its memory.
   b) inside that frame, or with window.TODFIX_NO_FRAME = true: clear #root and webpack's list, then add TOD's own script tags again in order. */
var W = window, D = document, state = W.__todfix, FRAME = 'todfix-frame', box = null;
var mySrc = (D.currentScript && D.currentScript.src) || '';
var wantLog = /todlog/i.test(mySrc) || /todlog/i.test(W.location.href);
if (/[?&]keepua\b/.test(mySrc)) { W.TODFIX_KEEP_UA = true; }

function official() {
  return Array.prototype.filter.call(D.getElementsByTagName('script'), function (s) {
    return s.src.indexOf(W.location.protocol + '//' + W.location.host + '/') === 0 && /\/static\/js\/[^\/?#]+\.js([?#].*)?$/.test(s.src);
  });
}
function started() { var r = D.getElementById('root'); return !!(r && r.firstElementChild); }
function inFrame() { try { return W.parent !== W && W.frameElement && W.frameElement.id === FRAME; } catch (e) { return false; } }

function restart(list) {
  var root = D.getElementById('root'), parent = D.body || D.documentElement, srcs = [], i;
  state.restarts = (state.restarts || 0) + 1;
  Object.keys(W).forEach(function (n) { if (n.indexOf('webpackJsonp') === 0) { try { delete W[n]; } catch (e) { W[n] = undefined; } } });
  while (root && root.firstChild) { root.removeChild(root.firstChild); }
  for (i = 0; i < list.length; i++) {
    /* only the four scripts of the page itself; webpack adds its later parts again by itself */
    if (D.body.contains(list[i]) && srcs.indexOf(list[i].src) === -1) { srcs.push(list[i].src); }
    list[i].parentNode.removeChild(list[i]);
  }
  srcs.forEach(function (src) { var s = D.createElement('script'); s.async = false; s.src = src; parent.appendChild(s); });
}

/* The crashed page is of no use any more. Stop its timers, remove its parts and its style files, and forget the names that TOD's crashed
   scripts and its privacy window script added. Measured in Chrome 47: this frees less than 1 MB, so the crashed page is not a big memory user.
   Names that the TV itself may have added are left alone. */
function release() {
  var top, i, n, head = D.head;
  try { top = W.setTimeout(function () {}, 0); for (i = Math.max(1, top - 20000); i <= top; i++) { W.clearTimeout(i); W.clearInterval(i); } } catch (e) {}
  while (D.body.firstChild) { D.body.removeChild(D.body.firstChild); }
  if (head) { n = head.querySelectorAll('script, link, style, noscript'); for (i = 0; i < n.length; i++) { n[i].parentNode.removeChild(n[i]); } }
  Object.getOwnPropertyNames(W).forEach(function (name) {
    if (/^(webpackJsonp|webpackChunk|didomi|Didomi|__tcfapi|__core-js_shared__|regeneratorRuntime$|__react_navigation|REACT_NAVIGATION|dataLayer$)/.test(name)) { try { delete W[name]; } catch (e) { W[name] = undefined; } }
  });
}

/* a fault in the recorder must never keep TOD from starting */
function safeBox(app, canReload) {
  try { return blackbox(W, D, app, canReload, wantLog); } catch (e) { state.error = 'recorder: ' + e; return { attach: function () {}, keys: function () {}, open: function () {} }; }
}

function shell() {
  var me = '(' + todfix + '())', keep = W.TODFIX_KEEP_UA, body, frame, timer, backAt = 0, fastUntil = 0;
  var NAMES = { 8: 'Backspace', 13: 'Enter', 27: 'Escape', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' };
  state.mode = 'shell';
  try { release(); } catch (e0) { state.error = String(e0); }
  body = D.body; frame = D.createElement('iframe');
  D.documentElement.style.background = '#000';
  body.style.cssText = 'margin:0;background:#000;overflow:hidden;cursor:none';
  frame.id = FRAME;
  frame.setAttribute('allowfullscreen', ''); frame.setAttribute('allow', 'autoplay; encrypted-media; fullscreen');
  frame.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;border:0;background:#000;z-index:2147483000';
  box = safeBox(function () { var w; try { w = frame.contentWindow; return w && w.document && w.location.href !== 'about:blank' && w.document.documentElement ? w : null; } catch (e) { return null; } }, true);
  state.box = box;
  /* fast while a new page is coming (our file has to be there before TOD's own scripts), then only a rare safety look */
  function fast() { fastUntil = Date.now() + 30000; watch(4); }
  function watch(ms) { W.clearInterval(timer); timer = W.setInterval(look, ms); }
  function look() {
    var w;
    try {
      if (fastUntil && Date.now() > fastUntil) { fastUntil = 0; watch(100); }
      w = frame.contentWindow;
      if (!w || !w.document || w.location.href === 'about:blank' || w.__todfix) { return; }
      if (keep) { w.TODFIX_KEEP_UA = true; }
      box.attach(w); /* first, so that it also sees clicks that the pointer part keeps for itself */
      w.eval(me);
      state.loads = (state.loads || 0) + 1;
      w.close = function () { W.close(); };
      w.addEventListener('unload', fast);
      w.addEventListener('keydown', function (e) { if (e.keyCode === 8 || e.keyCode === 461) { backAt = Date.now(); } }, true);
      fastUntil = 0; watch(3000);
      w.focus();
    } catch (e) { state.error = String(e && e.stack || e); }
  }
  frame.onload = function () { look(); try { frame.focus(); frame.contentWindow.focus(); } catch (e) {} };
  /* remote keys that reach this outer page go on to the app */
  function send(type, code, from) {
    var w = frame.contentWindow, x = w.document.createEvent('Event'), name = (from && from.key) || NAMES[code] || (code >= 48 && code <= 57 ? String(code - 48) : 'Unidentified');
    var values = { keyCode: code, which: code, key: name, code: (from && from.code) || name, repeat: !!(from && from.repeat) }, n;
    x.initEvent(type, true, true);
    for (n in values) { Object.defineProperty(x, n, { value: values[n] }); }
    (w.document.activeElement || w.document.body).dispatchEvent(x);
    return x.defaultPrevented;
  }
  box.keys(W);
  ['keydown', 'keyup'].forEach(function (type) {
    W.addEventListener(type, function (e) {
      try { if (e.keyCode === 8) { backAt = Date.now(); } if (send(type, e.keyCode, e) || e.keyCode === 8) { e.preventDefault(); } frame.focus(); frame.contentWindow.focus(); } catch (err) {}
    }, true);
  });
  /* a TV browser may turn the Back key into "previous page": give that to the app as its Back key and stay here */
  try {
    W.history.pushState({ todfix: 1 }, '', W.location.href);
    W.addEventListener('popstate', function () {
      W.history.pushState({ todfix: 1 }, '', W.location.href);
      if (Date.now() - backAt < 800) { return; }
      backAt = Date.now();
      try { send('keydown', 8); send('keyup', 8); } catch (e) {}
    });
  } catch (e) {}
  frame.src = W.location.href;
  body.appendChild(frame);
  fast();
}

function check() {
  var list = official();
  if (started() || !list.length) { state.mode = state.mode || 'idle'; return; }
  if (inFrame() || W.TODFIX_NO_FRAME) { state.mode = 'late'; restart(list); } else { shell(); }
}

/* the outer page of a late start needs only the frame and the recorder: stop here */
if (D.readyState !== 'loading' && !inFrame() && !W.TODFIX_NO_FRAME && !started() && official().length) { shell(); return; }

/* ---- Keep the browser's own fast functions -----------------------------------------------------
   TOD's files contain two copies of core-js. In Chrome 47 they replace everyday functions such as "text".replace, [].map or JSON.stringify,
   because the old browser lacks a few rare details (named groups, sticky expressions, Symbol.species, raw JSON).
   Measured inside TOD's page on a PC: one text replacement took 1.08 ms instead of 0.0015 ms. A TV is many times slower than a PC.
   TOD's files do not use those details (searched), so the browser's own functions are put back after each script has loaded.
   Left alone on purpose: sort (Chrome 47 sorts equal entries in another order), Promise, RegExp itself, the byte arrays. */
(function (W, D) {
  var v = /Chrome\/(\d+)/.exec(W.navigator.userAgent), saved = [];
  var LIST = [
    [W.Array.prototype, 'concat every filter find findIndex forEach indexOf join lastIndexOf map push reduce reduceRight reverse slice some splice unshift'],
    [W.String.prototype, 'endsWith includes match repeat replace search split startsWith trim'],
    [W.RegExp.prototype, 'exec test'], [W.JSON, 'parse stringify'], [W.Object, 'assign keys']];
  if (!v || +v[1] < 45 || +v[1] >= 64 || W.TODFIX_KEEP_SLOW) { return; }
  LIST.forEach(function (x) { x[1].split(' ').forEach(function (k) { if (typeof x[0][k] === 'function' && /\[native code\]/.test(Function.prototype.toString.call(x[0][k]))) { saved.push({ o: x[0], k: k, f: x[0][k] }); } }); });
  function back() {
    var i, s;
    for (i = 0; i < saved.length; i++) {
      s = saved[i];
      if (s.o[s.k] !== s.f) { Object.defineProperty(s.o, s.k, { configurable: true, writable: true, enumerable: false, value: s.f }); state.kept = (state.kept || 0) + 1; }
    }
  }
  D.addEventListener('load', back, true); /* "load" of every script, seen on its way down */
  W.addEventListener('load', back);
}(window, document));

(function () {
(function (list, start) {
var made = {}, i;
function get(id) { var m = made[id]; if (!m) { m = made[id] = { exports: {} }; list[id].call(m.exports, m, m.exports, get); } return m.exports; }
for (i = 0; i < start.length; i++) { get(start[i]); }
}.call(window, {
0: function (module, exports, require) {
// `Symbol.prototype.description` getter
// https://tc39.es/ecma262/#sec-symbol.prototype.description
'use strict';
var $ = require(1);
var DESCRIPTORS = require(4);
var globalThis = require(2);
var call = require(6);
var uncurryThis = require(17);
var hasOwn = require(23);
var isCallable = require(13);
var isPrototypeOf = require(24);
var toString = require(69);
var defineBuiltIn = require(46);
var defineBuiltInAccessor = require(70);
var copyConstructorProperties = require(54);

var NativeSymbol = globalThis.Symbol;
var SymbolPrototype = NativeSymbol && NativeSymbol.prototype;

if (DESCRIPTORS && isCallable(NativeSymbol) && (!('description' in SymbolPrototype) ||
  // Safari 12 bug
  NativeSymbol().description !== undefined
)) {
  var EmptyStringDescriptionStore = {};
  // wrap Symbol constructor for correct work with undefined description
  var SymbolWrapper = function Symbol() {
    var description = arguments.length < 1 || arguments[0] === undefined ? undefined : toString(arguments[0]);
    var result = isPrototypeOf(SymbolPrototype, this)
      // eslint-disable-next-line sonarjs/inconsistent-function-call -- ok
      ? new NativeSymbol(description)
      // in Edge 13, String(Symbol(undefined)) === 'Symbol(undefined)'
      : description === undefined ? NativeSymbol() : NativeSymbol(description);
    if (description === '') EmptyStringDescriptionStore[result] = true;
    return result;
  };

  copyConstructorProperties(SymbolWrapper, NativeSymbol);
  // wrap Symbol.for for correct handling of empty string descriptions
  var nativeFor = SymbolWrapper['for'];
  defineBuiltIn(SymbolWrapper, 'for', function (key) {
    var stringKey = toString(key);
    var symbol = call(nativeFor, this, stringKey);
    if (stringKey === '') EmptyStringDescriptionStore[symbol] = true;
    return symbol;
  });
  SymbolWrapper.prototype = SymbolPrototype;
  SymbolPrototype.constructor = SymbolWrapper;

  var NATIVE_SYMBOL = String(NativeSymbol('description detection')) === 'Symbol(description detection)';
  var thisSymbolValue = uncurryThis(SymbolPrototype.valueOf);
  var symbolDescriptiveString = uncurryThis(SymbolPrototype.toString);
  var regexp = /^Symbol\((.*)\)[^)]+$/;
  var replace = uncurryThis(''.replace);
  var stringSlice = uncurryThis(''.slice);

  defineBuiltInAccessor(SymbolPrototype, 'description', {
    configurable: true,
    get: function description() {
      var symbol = thisSymbolValue(this);
      if (hasOwn(EmptyStringDescriptionStore, symbol)) return '';
      var string = symbolDescriptiveString(symbol);
      var desc = NATIVE_SYMBOL ? stringSlice(string, 7, -1) : replace(string, regexp, '$1');
      return desc === '' ? undefined : desc;
    }
  });

  $({ global: true, constructor: true, forced: true }, {
    Symbol: SymbolWrapper
  });
}

},
1: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var getOwnPropertyDescriptor = require(3).f;
var createNonEnumerableProperty = require(42);
var defineBuiltIn = require(46);
var defineGlobalProperty = require(27);
var copyConstructorProperties = require(54);
var isForced = require(68);
var isObject = require(12);

/*
  options.target          - name of the target object
  options.global          - target is the global object
  options.stat            - export as static methods of target
  options.proto           - export as prototype methods of target
  options.real            - real prototype method for the `pure` version
  options.forced          - export even if the native feature is available
  options.bind            - bind methods to the target, required for the `pure` version
  options.wrap            - wrap constructors to preventing global pollution, required for the `pure` version
  options.constructor     - the export is a constructor with a non-writable .prototype, otherwise .prototype is set to undefined
  options.unsafe          - use the simple assignment of property instead of defineProperty
  options.sham            - add a flag to not completely full polyfills
  options.enumerable      - export as enumerable property
  options.nonConfigurable - export as non-configurable property
  options.nonWritable     - export as non-writable property
  options.dontCallGetSet  - prevent calling a getter on target
  options.name            - the .name of the function if it does not match the key
  options.arity           - the .length of the function if it does not match its parameters
*/
module.exports = function (options, source) {
  var TARGET = options.target;
  var GLOBAL = options.global;
  var STATIC = options.stat;
  var FORCED, target, key, targetProperty, sourceProperty, descriptor;
  if (GLOBAL) {
    target = globalThis;
  } else if (STATIC) {
    target = globalThis[TARGET] || defineGlobalProperty(TARGET, {});
  } else {
    target = globalThis[TARGET] && globalThis[TARGET].prototype;
  }
  if (target) for (key in source) {
    sourceProperty = source[key];
    if (options.dontCallGetSet) {
      descriptor = getOwnPropertyDescriptor(target, key);
      targetProperty = descriptor && descriptor.value;
    } else targetProperty = target[key];
    FORCED = isForced(GLOBAL ? key : TARGET + (STATIC ? '.' : '#') + key, options.forced);
    // contained in target
    if (!FORCED && targetProperty !== undefined) {
      if (typeof sourceProperty == typeof targetProperty) continue;
      if (isObject(sourceProperty) && isObject(targetProperty)) copyConstructorProperties(sourceProperty, targetProperty);
    }
    // add a flag to not completely full polyfills
    if (options.sham || (targetProperty && targetProperty.sham)) {
      createNonEnumerableProperty(sourceProperty, 'sham', true);
    }
    defineBuiltIn(target, key, sourceProperty, options);
  }
};

},
2: function (module, exports, require) {
'use strict';
var check = function (it) {
  return it && it.Math === Math && it;
};

// https://github.com/zloirock/core-js/issues/86#issuecomment-115759028
module.exports =
  // eslint-disable-next-line es/no-global-this -- safe
  check(typeof globalThis == 'object' && globalThis) ||
  check(typeof window == 'object' && window) ||
  // eslint-disable-next-line no-restricted-globals -- safe
  check(typeof self == 'object' && self) ||
  check(typeof global == 'object' && global) ||
  check(typeof this == 'object' && this) ||
  // eslint-disable-next-line no-new-func -- fallback
  (function () { return this; })() || Function('return this')();

},
3: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var call = require(6);
var propertyIsEnumerableModule = require(8);
var createPropertyDescriptor = require(9);
var toIndexedObject = require(10);
var toPropertyKey = require(19);
var hasOwn = require(23);
var IE8_DOM_DEFINE = require(40);

// eslint-disable-next-line es/no-object-getownpropertydescriptor -- safe
var $getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;

// `Object.getOwnPropertyDescriptor` method
// https://tc39.es/ecma262/#sec-object.getownpropertydescriptor
exports.f = DESCRIPTORS ? $getOwnPropertyDescriptor : function getOwnPropertyDescriptor(O, P) {
  O = toIndexedObject(O);
  P = toPropertyKey(P);
  if (IE8_DOM_DEFINE) try {
    return $getOwnPropertyDescriptor(O, P);
  } catch (error) { /* empty */ }
  if (hasOwn(O, P)) return createPropertyDescriptor(!call(propertyIsEnumerableModule.f, O, P), O[P]);
};

},
4: function (module, exports, require) {
'use strict';
var fails = require(5);

// Detect IE8's incomplete defineProperty implementation
module.exports = !fails(function () {
  // eslint-disable-next-line es/no-object-defineproperty -- required for testing
  return Object.defineProperty({}, 1, { get: function () { return 7; } })[1] !== 7;
});

},
5: function (module, exports, require) {
'use strict';
module.exports = function (exec) {
  try {
    return !!exec();
  } catch (error) {
    return true;
  }
};

},
6: function (module, exports, require) {
'use strict';
var NATIVE_BIND = require(7);

var call = Function.prototype.call;
// eslint-disable-next-line es/no-function-prototype-bind -- safe
module.exports = NATIVE_BIND ? call.bind(call) : function () {
  return call.apply(call, arguments);
};

},
7: function (module, exports, require) {
'use strict';
var fails = require(5);

module.exports = !fails(function () {
  // eslint-disable-next-line es/no-function-prototype-bind -- safe
  var test = function () { /* empty */ }.bind();
  // eslint-disable-next-line no-prototype-builtins -- safe
  return typeof test != 'function' || test.hasOwnProperty('prototype');
});

},
8: function (module, exports, require) {
'use strict';
var $propertyIsEnumerable = {}.propertyIsEnumerable;
// eslint-disable-next-line es/no-object-getownpropertydescriptor -- safe
var getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;

// Nashorn ~ JDK8 bug
var NASHORN_BUG = getOwnPropertyDescriptor && !$propertyIsEnumerable.call({ 1: 2 }, 1);

// `Object.prototype.propertyIsEnumerable` method implementation
// https://tc39.es/ecma262/#sec-object.prototype.propertyisenumerable
exports.f = NASHORN_BUG ? function propertyIsEnumerable(V) {
  var descriptor = getOwnPropertyDescriptor(this, V);
  return !!descriptor && descriptor.enumerable;
} : $propertyIsEnumerable;

},
9: function (module, exports, require) {
'use strict';
module.exports = function (bitmap, value) {
  return {
    enumerable: !(bitmap & 1),
    configurable: !(bitmap & 2),
    writable: !(bitmap & 4),
    value: value
  };
};

},
10: function (module, exports, require) {
'use strict';
var toObject = require(11);
var IndexedObject = require(16);
var requireObjectCoercible = require(14);

// Reuse ToObject unless string indices need the legacy fallback.
// IndexedObject itself must still accept nullish sources in Object.assign.
module.exports = IndexedObject === Object ? toObject : function (it) {
  return IndexedObject(requireObjectCoercible(it));
};

},
11: function (module, exports, require) {
'use strict';
var isObject = require(12);
var requireObjectCoercible = require(14);

var $Object = Object;

// `ToObject` abstract operation
// https://tc39.es/ecma262/#sec-toobject
module.exports = function (argument) {
  // Rhino can report `typeof this === 'object'` even when `this === undefined`.
  requireObjectCoercible(argument);
  // In Rhino < 1.9, `Object(x)` replaces a null prototype with `Object.prototype`.
  return isObject(argument) ? argument : $Object(argument);
};

},
12: function (module, exports, require) {
'use strict';
var isCallable = require(13);

// eslint-disable-next-line unicorn/consistent-function-style -- Babel reads the typeof directive on declarations
function isObject(it) {
  '@babel/helpers - typeof';
  return typeof it == 'object' ? it !== null : isCallable(it);
}

module.exports = isObject;

},
13: function (module, exports, require) {
'use strict';
// https://tc39.es/ecma262/#sec-IsHTMLDDA-internal-slot
var documentAll = typeof document == 'object' && document.all;

// `IsCallable` abstract operation
// https://tc39.es/ecma262/#sec-iscallable
// eslint-disable-next-line unicorn/no-typeof-undefined -- required for testing
module.exports = typeof documentAll == 'undefined' && documentAll !== undefined ? function (argument) {
  return typeof argument == 'function' || argument === documentAll;
} : function (argument) {
  return typeof argument == 'function';
};

},
14: function (module, exports, require) {
'use strict';
var isNullOrUndefined = require(15);

var $TypeError = TypeError;

// `RequireObjectCoercible` abstract operation
// https://tc39.es/ecma262/#sec-requireobjectcoercible
module.exports = function (it) {
  // Rhino 1.7.13 throws a Java exception when coercing an undefined receiver to a string
  if (isNullOrUndefined(it)) throw new $TypeError("Can't call method on " + (it === null ? 'null' : 'undefined'));
  return it;
};

},
15: function (module, exports, require) {
'use strict';
// we can't use just `it == null` since of `document.all` special case
// https://tc39.es/ecma262/#sec-islooselyequal
module.exports = function (it) {
  return it === null || it === undefined;
};

},
16: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var fails = require(5);
var classof = require(18);

var $Object = Object;
var split = uncurryThis(''.split);

// fallback for non-array-like ES3 and non-enumerable old V8 strings
module.exports = fails(function () {
  // throws an error in rhino, see https://github.com/mozilla/rhino/issues/346
  // eslint-disable-next-line no-prototype-builtins -- safe
  return !$Object('z').propertyIsEnumerable(0);
}) ? function (it) {
  return classof(it) === 'String' ? split(it, '') : $Object(it);
} : $Object;

},
17: function (module, exports, require) {
'use strict';
var NATIVE_BIND = require(7);

var FunctionPrototype = Function.prototype;
var call = FunctionPrototype.call;
// eslint-disable-next-line es/no-function-prototype-bind -- safe
var uncurryThisWithBind = NATIVE_BIND && FunctionPrototype.bind.bind(call);

module.exports = NATIVE_BIND ? uncurryThisWithBind : function (fn) {
  return function () {
    return call.apply(fn, arguments);
  };
};

},
18: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);

var toString = uncurryThis({}.toString);
var stringSlice = uncurryThis(''.slice);

module.exports = function (it) {
  return stringSlice(toString(it), 8, -1);
};

},
19: function (module, exports, require) {
'use strict';
var toPrimitive = require(20);
var isSymbol = require(21);

var $String = String;

// `ToPropertyKey` abstract operation
// https://tc39.es/ecma262/#sec-topropertykey
module.exports = function (argument) {
  var key = toPrimitive(argument, 'string');
  // Rhino 1.7.14 - 1.9.2 can treat a concatenated array index as a named property in Object.defineProperty.
  // https://github.com/mozilla/rhino/issues/2600
  return isSymbol(key) ? key : $String(key);
};

},
20: function (module, exports, require) {
'use strict';
var call = require(6);
var isObject = require(12);
var isSymbol = require(21);
var getMethod = require(33);
var ordinaryToPrimitive = require(36);
var wellKnownSymbol = require(37);

var $TypeError = TypeError;
var TO_PRIMITIVE = wellKnownSymbol('toPrimitive');

// `ToPrimitive` abstract operation
// https://tc39.es/ecma262/#sec-toprimitive
module.exports = function (input, pref) {
  if (!isObject(input) || isSymbol(input)) return input;
  var exoticToPrim = getMethod(input, TO_PRIMITIVE);
  var result;
  if (exoticToPrim !== undefined) {
    if (pref === undefined) pref = 'default';
    result = call(exoticToPrim, input, pref);
    if (!isObject(result) || isSymbol(result)) return result;
    throw new $TypeError("Can't convert object to primitive value");
  }
  if (pref === undefined) pref = 'number';
  return ordinaryToPrimitive(input, pref);
};

},
21: function (module, exports, require) {
'use strict';
var getBuiltIn = require(22);
var hasOwn = require(23);
var isObject = require(12);
var isPrototypeOf = require(24);
var shared = require(25);
var NATIVE_SYMBOL = require(28);
var USE_SYMBOL_AS_UID = require(32);

// eslint-disable-next-line unicorn/consistent-function-style -- Babel reads the typeof directive on declarations
function isNativeSymbol(it) {
  '@babel/helpers - typeof';
  return typeof it == 'symbol';
}

module.exports = USE_SYMBOL_AS_UID ? isNativeSymbol : function (it) {
  // Standalone well-known symbol entries can expose their string keys before Symbol is installed.
  if (typeof it === 'string') {
    var wks = shared.wks;
    for (var name in wks) {
      if (hasOwn(wks, name) && wks[name] === it) return true;
    }
    return false;
  }
  if (!isObject(it)) return false;
  if (shared.symbols) {
    // Requiring internal-state here would introduce a cycle through to-property-key.
    var state = shared.state && shared.state.get(it);
    var key = shared.keys && shared.keys.state;
    if (!state && key && hasOwn(it, key)) state = it[key];
    return !!state && state.type === 'Symbol' && state.facade === it;
  }
  // An external Symbol shim can have its own objects and no core-js registry.
  var $Symbol = NATIVE_SYMBOL && getBuiltIn('Symbol');
  return !!$Symbol && isPrototypeOf($Symbol.prototype, it);
};

},
22: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var isCallable = require(13);

var aFunction = function (argument) {
  return isCallable(argument) ? argument : undefined;
};

module.exports = function (namespace, method) {
  return arguments.length < 2 ? aFunction(globalThis[namespace]) : globalThis[namespace] && globalThis[namespace][method];
};

},
23: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var requireObjectCoercible = require(14);

// Rhino 1.7.15-1.9.3 `Object.hasOwn` rejects primitives.
// Use `hasOwnProperty` to avoid feature detection in this widely used helper.
var hasOwnProperty = uncurryThis({}.hasOwnProperty);

// `HasOwnProperty` abstract operation
// https://tc39.es/ecma262/#sec-hasownproperty
module.exports = function hasOwn(it, key) {
  // `hasOwnProperty` boxes primitives but can convert the key before checking `this`.
  return hasOwnProperty(requireObjectCoercible(it), key);
};

},
24: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);

module.exports = uncurryThis({}.isPrototypeOf);

},
25: function (module, exports, require) {
'use strict';
var IS_PURE = require(26);
var globalThis = require(2);
var defineGlobalProperty = require(27);

var SHARED = '__core-js_shared__';
var store = module.exports = globalThis[SHARED] || defineGlobalProperty(SHARED, {});

(store.versions || (store.versions = [])).push({
  version: '3.52.0',
  mode: IS_PURE ? 'pure' : 'global',
  // eslint-disable-next-line no-restricted-syntax -- the copyright stays readable in the sources
  copyright: '\u00a9 2013\u20132025 Denis Pushkarev (zloirock.ru), 2025\u20132026 CoreJS Company (core-js.io). All rights reserved.',
  license: 'https://github.com/zloirock/core-js/blob/v3.52.0/LICENSE',
  source: 'https://github.com/zloirock/core-js'
});

},
26: function (module, exports, require) {
'use strict';
module.exports = false;

},
27: function (module, exports, require) {
'use strict';
var globalThis = require(2);

// eslint-disable-next-line es/no-object-defineproperty -- safe
var defineProperty = Object.defineProperty;

module.exports = function (key, value) {
  try {
    defineProperty(globalThis, key, { value: value, configurable: true, writable: true });
  } catch (error) {
    globalThis[key] = value;
  } return value;
};

},
28: function (module, exports, require) {
'use strict';
/* eslint-disable es/no-symbol -- required for testing */
var V8_VERSION = require(29);
var fails = require(5);
var globalThis = require(2);

var $String = globalThis.String;

// eslint-disable-next-line es/no-object-getownpropertysymbols -- required for testing
module.exports = !!Object.getOwnPropertySymbols && !fails(function () {
  var symbol = Symbol('symbol detection');
  // Chrome 38 Symbol has incorrect toString conversion
  // `get-own-property-symbols` polyfill symbols converted to object are not Symbol instances
  // nb: Do not call `String` directly to avoid this being optimized out to `symbol+''` which will,
  // of course, fail.
  return !$String(symbol) || !(Object(symbol) instanceof Symbol) ||
    // Chrome 38-40 symbols are not inherited from DOM collections prototypes to instances
    !Symbol.sham && V8_VERSION && V8_VERSION < 41;
});

},
29: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var userAgent = require(30);
var ENVIRONMENT = require(31);

var process = globalThis.process;
var Deno = globalThis.Deno;
var versions = process && process.versions || Deno && Deno.version;
// Bun is based on JavaScriptCore, but reports a V8 version for compatibility with NodeJS
var v8 = versions && ENVIRONMENT !== 'BUN' && versions.v8;
var match, version;

if (v8) {
  match = v8.split('.');
  // in old Chrome, versions of V8 isn't V8 = Chrome / 10
  // but their correct versions are not interesting for us
  version = match[0] > 0 && match[0] < 4 ? 1 : +(match[0] + match[1]);
}

// BrowserFS NodeJS `process` polyfill incorrectly set `.v8` to `0.0`
// so check `userAgent` even if `.v8` exists, but 0
if (!version && userAgent && !/Ladybird\//.test(userAgent)) {
  match = userAgent.match(/Edge\/(\d+)/);
  if (!match || match[1] >= 74) {
    match = userAgent.match(/Chrome\/(\d+)/);
    if (match) version = +match[1];
  }
}

module.exports = version;

},
30: function (module, exports, require) {
'use strict';
var globalThis = require(2);

var navigator = globalThis.navigator;
var userAgent = navigator && navigator.userAgent;

module.exports = userAgent ? String(userAgent) : '';

},
31: function (module, exports, require) {
'use strict';
/* global Bun, Deno -- detection */
var globalThis = require(2);
var userAgent = require(30);
var classof = require(18);

var userAgentStartsWith = function (string) {
  return userAgent.slice(0, string.length) === string;
};

module.exports = (function () {
  if (userAgentStartsWith('Bun/')) return 'BUN';
  if (userAgentStartsWith('Cloudflare-Workers')) return 'CLOUDFLARE';
  if (userAgentStartsWith('Deno/')) return 'DENO';
  if (userAgentStartsWith('Node.js/')) return 'NODE';
  if (globalThis.Bun && typeof Bun.version == 'string') return 'BUN';
  if (globalThis.Deno && typeof Deno.version == 'object') return 'DENO';
  if (classof(globalThis.process) === 'process') return 'NODE';
  if (globalThis.window && globalThis.document) return 'BROWSER';
  if ('ScriptApp' in globalThis && 'Utilities' in globalThis) return 'GAS';
  return 'REST';
})();

},
32: function (module, exports, require) {
'use strict';
/* eslint-disable es/no-symbol -- required for testing */
var NATIVE_SYMBOL = require(28);

// eslint-disable-next-line unicorn/consistent-function-style -- Babel reads the typeof directive on declarations
function canUseSymbol() {
  '@babel/helpers - typeof';
  return !Symbol.sham && typeof Symbol.iterator == 'symbol';
}

module.exports = NATIVE_SYMBOL && canUseSymbol();

},
33: function (module, exports, require) {
'use strict';
var aCallable = require(34);
var isNullOrUndefined = require(15);

// `GetMethod` abstract operation
// https://tc39.es/ecma262/#sec-getmethod
module.exports = function (V, P) {
  var func = V[P];
  return isNullOrUndefined(func) ? undefined : aCallable(func);
};

},
34: function (module, exports, require) {
'use strict';
var isCallable = require(13);
var tryToString = require(35);

var $TypeError = TypeError;

// `Assert: IsCallable(argument) is true`
module.exports = function (argument) {
  if (isCallable(argument)) return argument;
  throw new $TypeError(tryToString(argument) + ' is not a function');
};

},
35: function (module, exports, require) {
'use strict';
var $String = String;

module.exports = function (argument) {
  try {
    return $String(argument);
  } catch (error) {
    return 'Object';
  }
};

},
36: function (module, exports, require) {
'use strict';
var call = require(6);
var isCallable = require(13);
var isObject = require(12);

var $TypeError = TypeError;

// `OrdinaryToPrimitive` abstract operation
// https://tc39.es/ecma262/#sec-ordinarytoprimitive
module.exports = function (input, pref) {
  var fn, val;
  if (pref === 'string' && isCallable(fn = input.toString) && !isObject(val = call(fn, input))) return val;
  if (isCallable(fn = input.valueOf) && !isObject(val = call(fn, input))) return val;
  if (pref !== 'string' && isCallable(fn = input.toString) && !isObject(val = call(fn, input))) return val;
  throw new $TypeError("Can't convert object to primitive value");
};

},
37: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var shared = require(38);
var hasOwn = require(23);
var uid = require(39);
var NATIVE_SYMBOL = require(28);
var USE_SYMBOL_AS_UID = require(32);

var Symbol = globalThis.Symbol;
var WellKnownSymbolsStore = shared('wks');
var createWellKnownSymbol = USE_SYMBOL_AS_UID ? Symbol['for'] || Symbol : Symbol && Symbol.withoutSetter || uid;

module.exports = function (name) {
  if (!hasOwn(WellKnownSymbolsStore, name)) {
    WellKnownSymbolsStore[name] = NATIVE_SYMBOL && hasOwn(Symbol, name)
      ? Symbol[name]
      : createWellKnownSymbol('Symbol.' + name);
  } return WellKnownSymbolsStore[name];
};

},
38: function (module, exports, require) {
'use strict';
var store = require(25);
// eslint-disable-next-line es/no-object-create -- safe
var create = Object.create || Object;

module.exports = function (key, value) {
  return store[key] || (store[key] = value || create(null));
};

},
39: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);

var id = 0;
var postfix = Math.random();
var toString = uncurryThis(1.1.toString);

module.exports = function (key) {
  return 'Symbol(' + (key === undefined ? '' : key) + ')_' + toString(++id + postfix, 36);
};

},
40: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var fails = require(5);
var createElement = require(41);

// Thanks to IE8 for its funny defineProperty
module.exports = !DESCRIPTORS && !fails(function () {
  // eslint-disable-next-line es/no-object-defineproperty -- required for testing
  return Object.defineProperty(createElement('div'), 'a', {
    get: function () { return 7; }
  }).a !== 7;
});

},
41: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var isObject = require(12);

var document = globalThis.document;
// typeof document.createElement is 'object' in old IE
var EXISTS = isObject(document) && isObject(document.createElement);

module.exports = function (it) {
  return EXISTS ? document.createElement(it) : {};
};

},
42: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var definePropertyModule = require(43);
var createPropertyDescriptor = require(9);

module.exports = DESCRIPTORS ? function (object, key, value) {
  return definePropertyModule.f(object, key, createPropertyDescriptor(1, value));
} : function (object, key, value) {
  object[key] = value;
  return object;
};

},
43: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var IE8_DOM_DEFINE = require(40);
var V8_PROTOTYPE_DEFINE_BUG = require(44);
var anObject = require(45);
var toPropertyKey = require(19);

var $TypeError = TypeError;
// eslint-disable-next-line es/no-object-defineproperty -- safe
var $defineProperty = Object.defineProperty;
// eslint-disable-next-line es/no-object-getownpropertydescriptor -- safe
var $getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
var ENUMERABLE = 'enumerable';
var CONFIGURABLE = 'configurable';
var WRITABLE = 'writable';

// `Object.defineProperty` method
// https://tc39.es/ecma262/#sec-object.defineproperty
exports.f = DESCRIPTORS ? V8_PROTOTYPE_DEFINE_BUG ? function defineProperty(O, P, Attributes) {
  anObject(O);
  P = toPropertyKey(P);
  anObject(Attributes);
  if (typeof O === 'function' && P === 'prototype' && 'value' in Attributes && WRITABLE in Attributes && !Attributes[WRITABLE]) {
    var current = $getOwnPropertyDescriptor(O, P);
    if (current && current[WRITABLE]) {
      O[P] = Attributes.value;
      Attributes = {
        configurable: CONFIGURABLE in Attributes ? Attributes[CONFIGURABLE] : current[CONFIGURABLE],
        enumerable: ENUMERABLE in Attributes ? Attributes[ENUMERABLE] : current[ENUMERABLE],
        writable: false
      };
    }
  } return $defineProperty(O, P, Attributes);
} : $defineProperty : function defineProperty(O, P, Attributes) {
  anObject(O);
  P = toPropertyKey(P);
  anObject(Attributes);
  if (IE8_DOM_DEFINE) try {
    return $defineProperty(O, P, Attributes);
  } catch (error) { /* empty */ }
  if ('get' in Attributes || 'set' in Attributes) throw new $TypeError('Accessors not supported');
  if ('value' in Attributes) O[P] = Attributes.value;
  return O;
};

},
44: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var fails = require(5);

// V8 ~ Chrome 36-
// https://issues.chromium.org/issues/41480541
module.exports = DESCRIPTORS && fails(function () {
  // eslint-disable-next-line es/no-object-defineproperty -- required for testing
  return Object.defineProperty(function () { /* empty */ }, 'prototype', {
    value: 42,
    writable: false
  }).prototype !== 42;
});

},
45: function (module, exports, require) {
'use strict';
var isObject = require(12);

var $String = String;
var $TypeError = TypeError;

// `Assert: Type(argument) is Object`
module.exports = function (argument) {
  if (isObject(argument)) return argument;
  throw new $TypeError($String(argument) + ' is not an object');
};

},
46: function (module, exports, require) {
'use strict';
var isCallable = require(13);
var definePropertyModule = require(43);
var makeBuiltIn = require(47);
var defineGlobalProperty = require(27);

module.exports = function (O, key, value, options) {
  if (!options) options = {};
  var simple = options.enumerable;
  var name = options.name !== undefined ? options.name : key;
  if (isCallable(value)) makeBuiltIn(value, name, options);
  if (options.global) {
    if (simple) O[key] = value;
    else defineGlobalProperty(key, value);
  } else {
    try {
      if (options.unsafe) {
        if (O[key]) simple = true;
      // In IE8- assigning to an existing built-in preserves its non-enumerability.
      // In V8 `delete` switches built-ins to the slow dictionary mode.
      } else if (simple) delete O[key];
    } catch (error) { /* empty */ }
    if (simple) O[key] = value;
    else definePropertyModule.f(O, key, {
      value: value,
      enumerable: false,
      configurable: !options.nonConfigurable,
      writable: !options.nonWritable
    });
  } return O;
};

},
47: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var fails = require(5);
var isCallable = require(13);
var hasOwn = require(23);
var DESCRIPTORS = require(4);
var CONFIGURABLE_FUNCTION_NAME = require(48).CONFIGURABLE;
var inspectSource = require(49);
var InternalStateModule = require(50);

var enforceInternalState = InternalStateModule.enforce;
var getInternalState = InternalStateModule.get;
var $String = String;
// eslint-disable-next-line es/no-object-defineproperty -- safe
var defineProperty = Object.defineProperty;
var stringSlice = uncurryThis(''.slice);
var replace = uncurryThis(''.replace);
var join = uncurryThis([].join);

var CONFIGURABLE_LENGTH = DESCRIPTORS && !fails(function () {
  return defineProperty(function () { /* empty */ }, 'length', { value: 8 }).length !== 8;
});

var TEMPLATE = String(String).split('String');

var makeBuiltIn = module.exports = function (value, name, options) {
  if (stringSlice($String(name), 0, 7) === 'Symbol(') {
    name = '[' + replace($String(name), /^Symbol\(([^)]*)\).*$/, '$1') + ']';
  }
  if (options && options.getter) name = 'get ' + name;
  if (options && options.setter) name = 'set ' + name;
  if (!hasOwn(value, 'name') || (CONFIGURABLE_FUNCTION_NAME && value.name !== name)) {
    if (DESCRIPTORS) defineProperty(value, 'name', { value: name, configurable: true });
    else value.name = name;
  }
  if (CONFIGURABLE_LENGTH && options && hasOwn(options, 'arity') && value.length !== options.arity) {
    defineProperty(value, 'length', { value: options.arity });
  }
  try {
    if (options && hasOwn(options, 'constructor') && options.constructor) {
      if (DESCRIPTORS) defineProperty(value, 'prototype', { writable: false });
    // in V8 ~ Chrome 53, prototypes of some methods, like `Array.prototype.values`, are non-writable
    } else if (value.prototype) value.prototype = undefined;
  } catch (error) { /* empty */ }
  var state = enforceInternalState(value);
  if (!hasOwn(state, 'source')) {
    state.source = join(TEMPLATE, typeof name == 'string' ? name : '');
  } return value;
};

// add fake Function#toString for correct work wrapped methods / constructors with methods like LoDash isNative
// eslint-disable-next-line no-extend-native -- required
Function.prototype.toString = makeBuiltIn(function toString() {
  return isCallable(this) && getInternalState(this).source || inspectSource(this);
}, 'toString');

},
48: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var hasOwn = require(23);

var FunctionPrototype = Function.prototype;
// eslint-disable-next-line es/no-object-getownpropertydescriptor -- safe
var getDescriptor = DESCRIPTORS && Object.getOwnPropertyDescriptor;

var EXISTS = hasOwn(FunctionPrototype, 'name');
// additional protection from minified / mangled / dropped function names
var PROPER = EXISTS && function something() { /* empty */ }.name === 'something';
var CONFIGURABLE = EXISTS && (!DESCRIPTORS || (DESCRIPTORS && getDescriptor(FunctionPrototype, 'name').configurable));

module.exports = {
  EXISTS: EXISTS,
  PROPER: PROPER,
  CONFIGURABLE: CONFIGURABLE
};

},
49: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var isCallable = require(13);
var store = require(25);

var functionToString = uncurryThis(Function.toString);

// this helper broken in `core-js@3.4.1-3.4.4`, so we can't use `shared` helper
if (!isCallable(store.inspectSource)) {
  store.inspectSource = function (it) {
    return functionToString(it);
  };
}

module.exports = store.inspectSource;

},
50: function (module, exports, require) {
'use strict';
var NATIVE_WEAK_MAP = require(51);
var globalThis = require(2);
var isObject = require(12);
var createNonEnumerableProperty = require(42);
var hasOwn = require(23);
var shared = require(25);
var sharedKey = require(52);
var hiddenKeys = require(53);

var OBJECT_ALREADY_INITIALIZED = 'Object already initialized';
var TypeError = globalThis.TypeError;
var WeakMap = globalThis.WeakMap;
var set, get, has;

var enforce = function (it) {
  return has(it) ? get(it) : set(it, {});
};

var getterFor = function (TYPE) {
  return function (it) {
    var state;
    if (!isObject(it) || (state = get(it)).type !== TYPE) {
      throw new TypeError('Incompatible receiver, ' + TYPE + ' required');
    } return state;
  };
};

if (NATIVE_WEAK_MAP || shared.state) {
  var store = shared.state || (shared.state = new WeakMap());
  /* eslint-disable no-self-assign -- prototype methods protection */
  store.get = store.get;
  store.has = store.has;
  store.set = store.set;
  /* eslint-enable no-self-assign -- prototype methods protection */
  set = function (it, metadata) {
    if (store.has(it)) throw new TypeError(OBJECT_ALREADY_INITIALIZED);
    metadata.facade = it;
    store.set(it, metadata);
    return metadata;
  };
  get = function (it) {
    return store.get(it) || {};
  };
  has = function (it) {
    return store.has(it);
  };
} else {
  var STATE = sharedKey('state');
  hiddenKeys[STATE] = true;
  set = function (it, metadata) {
    if (hasOwn(it, STATE)) throw new TypeError(OBJECT_ALREADY_INITIALIZED);
    metadata.facade = it;
    createNonEnumerableProperty(it, STATE, metadata);
    return metadata;
  };
  get = function (it) {
    return hasOwn(it, STATE) ? it[STATE] : {};
  };
  has = function (it) {
    return hasOwn(it, STATE);
  };
}

module.exports = {
  set: set,
  get: get,
  has: has,
  enforce: enforce,
  getterFor: getterFor
};

},
51: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var isCallable = require(13);

var WeakMap = globalThis.WeakMap;

module.exports = isCallable(WeakMap) && /native code/.test(String(WeakMap));

},
52: function (module, exports, require) {
'use strict';
var shared = require(38);
var uid = require(39);

var keys = shared('keys');

module.exports = function (key) {
  return keys[key] || (keys[key] = uid(key));
};

},
53: function (module, exports, require) {
'use strict';
// TODO: Remove the fallback in `core-js@4`
module.exports = Object.create ? Object.create(null) : {};

},
54: function (module, exports, require) {
'use strict';
var hasOwn = require(23);
var ownKeys = require(55);
var getOwnPropertyDescriptorModule = require(3);
var definePropertyModule = require(43);

module.exports = function (target, source, exceptions) {
  var keys = ownKeys(source);
  var defineProperty = definePropertyModule.f;
  var getOwnPropertyDescriptor = getOwnPropertyDescriptorModule.f;
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    if (!hasOwn(target, key) && !(exceptions && hasOwn(exceptions, key))) {
      defineProperty(target, key, getOwnPropertyDescriptor(source, key));
    }
  }
};

},
55: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var uncurryThis = require(17);
var V8_NAMES_ORDER_BUG = require(56);
var getOwnPropertyNamesModule = require(57);
var getOwnPropertySymbolsModule = require(67);
var anObject = require(45);

var result = globalThis.Reflect && globalThis.Reflect.ownKeys;

if (!result) {
  var $String = String;
  var concat = uncurryThis([].concat);
  // eslint-disable-next-line es/no-object-keys -- safe
  var nativeObjectKeys = Object.keys;
  // eslint-disable-next-line es/no-object-create -- safe
  var nativeObjectCreate = Object.create;

  // True when `names` already matches `Object.keys` order (or has <= 1 non-index key) without migrating `it`.
  var hasOrderedNames = function (it, names) {
    var length = names.length;
    if (length < 2) return true;
    var key = names[length - 2];
    var number = key >>> 0;
    if ($String(number) === key && number !== 0xFFFFFFFF) return true;
    var keys = nativeObjectKeys(it);
    if (keys.length !== length) return false;
    for (var index = 0; index < length; index++) {
      if (names[index] !== keys[index]) return false;
    }
    return true;
  };

  // all object keys, includes non-enumerable and symbols
  result = function ownKeys(it) {
    anObject(it);
    var names = getOwnPropertyNamesModule.f(it);
    var getOwnPropertySymbols = getOwnPropertySymbolsModule.f;
    var symbols = getOwnPropertySymbols ? getOwnPropertySymbols(it) : null;
    if (V8_NAMES_ORDER_BUG && it !== globalThis) {
      var namesOrdered = hasOrderedNames(it, names);
      var symbolsUnordered = symbols && symbols.length > 1;
      if (!namesOrdered || symbolsUnordered) {
        // Using `it` as a prototype triggers V8 `MigrateSlowToFast`, restoring exact creation order
        // for strings, non-enumerables, and symbols up to V8's fast-property limit (~1022 properties).
        nativeObjectCreate(it);
        if (!namesOrdered) names = getOwnPropertyNamesModule.f(it);
        if (symbolsUnordered) symbols = getOwnPropertySymbols(it);
      }
    }
    return symbols && symbols.length ? concat(names, symbols) : names;
  };
}

module.exports = result;

},
56: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var fails = require(5);

// `Object.getOwnPropertyNames` in V8 < 4.9 (Chrome < 49, Node < 6) returns dictionary keys in hash table order.
module.exports = DESCRIPTORS && fails(function () {
  var object = { _: 0 };
  var keys = 'qwertyuiopasdfghjklz';
  var index = 0;
  while (index < keys.length) object[keys.charAt(index)] = index++;
  delete object._;
  // eslint-disable-next-line es/no-object-getownpropertynames -- required for testing
  return Object.getOwnPropertyNames(object).join('') !== keys;
});

},
57: function (module, exports, require) {
'use strict';
var fails = require(5);
var getBuiltIn = require(22);
var toIndexedObject = require(10);
var internalObjectKeys = require(58);
var enumBugKeys = require(66);

// eslint-disable-next-line es/no-object-getownpropertynames -- safe
var nativeGetOwnPropertyNames = Object.getOwnPropertyNames;
var ownKeys = getBuiltIn('Reflect', 'ownKeys');
var Proxy = getBuiltIn('Proxy');
var iterator = Proxy && getBuiltIn('Symbol', 'iterator');
var hiddenKeys = enumBugKeys.concat('length', 'prototype');

// Rhino throws if a proxy's ownKeys trap reports a symbol.
var PROXY_SYMBOL_BUG = ownKeys && typeof iterator == 'symbol' && !fails(function () {
  var proxy = new Proxy({}, { ownKeys: function () { return [iterator]; } });
  return !fails(function () { return nativeGetOwnPropertyNames(proxy).length; }) || ownKeys(proxy)[0] !== iterator;
});

// `Object.getOwnPropertyNames` method
// https://tc39.es/ecma262/#sec-object.getownpropertynames
exports.f = PROXY_SYMBOL_BUG ? function getOwnPropertyNames(O) {
  var keys = ownKeys(toIndexedObject(O));
  var length = 0;
  for (var i = 0; i < keys.length; i++) {
    if (typeof keys[i] == 'string') keys[length++] = keys[i];
  }
  keys.length = length;
  return keys;
} : nativeGetOwnPropertyNames || function getOwnPropertyNames(O) {
  return internalObjectKeys(O, hiddenKeys);
};

},
58: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var hasOwn = require(23);
var toIndexedObject = require(10);
var indexOf = require(59).indexOf;
var hiddenKeys = require(53);

var push = uncurryThis([].push);

module.exports = function (object, names) {
  var O = toIndexedObject(object);
  var i = 0;
  var result = [];
  var key;
  for (key in O) !hasOwn(hiddenKeys, key) && hasOwn(O, key) && push(result, key);
  // Don't enum bug & hidden keys
  while (names.length > i) if (hasOwn(O, key = names[i++])) {
    ~indexOf(result, key) || push(result, key);
  }
  return result;
};

},
59: function (module, exports, require) {
'use strict';
var hasIndex = require(60);
var toIndexedObject = require(10);
var toAbsoluteIndex = require(61);
var lengthOfArrayLike = require(64);

// `Array.prototype.{ indexOf, includes }` methods implementation
var createMethod = function (IS_INCLUDES) {
  return function ($this, el, fromIndex) {
    var O = toIndexedObject($this);
    var length = lengthOfArrayLike(O);
    if (length === 0) return !IS_INCLUDES && -1;
    var index = toAbsoluteIndex(fromIndex, length);
    var value;
    // Array#includes uses SameValueZero equality algorithm
    // eslint-disable-next-line no-self-compare -- NaN check
    if (IS_INCLUDES && el !== el) while (length > index) {
      value = O[index++];
      // eslint-disable-next-line no-self-compare -- NaN check
      if (value !== value) return true;
    // Array#indexOf ignores holes, Array#includes - not
    } else for (;length > index; index++) {
      if ((IS_INCLUDES || hasIndex(O, index)) && O[index] === el) return IS_INCLUDES || index || 0;
    } return !IS_INCLUDES && -1;
  };
};

module.exports = {
  // `Array.prototype.includes` method
  // https://tc39.es/ecma262/#sec-array.prototype.includes
  includes: createMethod(true),
  // `Array.prototype.indexOf` method
  // https://tc39.es/ecma262/#sec-array.prototype.indexof
  indexOf: createMethod(false)
};

},
60: function (module, exports, require) {
'use strict';
var $String = String;

// V8 3.31 - 4.6 (Chrome 41-46, io.js 1-3, Node 4-5) skips inherited indices
// beyond the length of a packed array when the key is a number.
// Introduced by the splice optimization in https://issues.chromium.org/42207024#comment5
// Removed from `in` in V8 4.7 by https://github.com/v8/v8/commit/3dc9b122fa9f7d551e05f5b9d7415bcfdcac92db
// V8 fixed the same check in its array methods separately in https://github.com/v8/v8/commit/01d228f3cd0125250bb94f1330f9c697568a4768
var NEEDS_STRING = true;
try {
  var array = [];
  var prototype = { 0: 1 };
  // eslint-disable-next-line es/no-object-setprototypeof -- detection
  var setPrototypeOf = Object.setPrototypeOf;
  if (setPrototypeOf) setPrototypeOf(array, prototype);
  // eslint-disable-next-line no-proto -- fallback for engines without Object.setPrototypeOf
  else array.__proto__ = prototype;
  // With both setters missing, the literal still inherits in V8. IE <= 10 treats __proto__ as an own key.
  NEEDS_STRING = '0' in array ? !(0 in array) : '0' in { __proto__: prototype };
} catch (error) { /* empty */ }

module.exports = function (object, index) {
  return (NEEDS_STRING ? $String(index) : index) in object;
};

},
61: function (module, exports, require) {
'use strict';
var toIntegerOrInfinity = require(62);

var max = Math.max;
var min = Math.min;

// Helper for a popular repeating case of the spec:
// Let integer be ? ToInteger(index).
// If integer < 0, let result be max((length + integer), 0); else let result be min(integer, length).
module.exports = function (index, length) {
  var integer = toIntegerOrInfinity(index);
  return integer < 0 ? max(integer + length, 0) : min(integer, length);
};

},
62: function (module, exports, require) {
'use strict';
var trunc = require(63);

// `ToIntegerOrInfinity` abstract operation
// https://tc39.es/ecma262/#sec-tointegerorinfinity
module.exports = function (argument) {
  var number = +argument;
  // eslint-disable-next-line no-self-compare -- NaN check
  return number !== number || number === 0 ? 0 : trunc(number);
};

},
63: function (module, exports, require) {
'use strict';
var ceil = Math.ceil;
var floor = Math.floor;

// `Math.trunc` method
// https://tc39.es/ecma262/#sec-math.trunc
// eslint-disable-next-line es/no-math-trunc -- safe
module.exports = Math.trunc || function trunc(x) {
  var n = +x;
  return (n > 0 ? floor : ceil)(n);
};

},
64: function (module, exports, require) {
'use strict';
var toLength = require(65);

// `LengthOfArrayLike` abstract operation
// https://tc39.es/ecma262/#sec-lengthofarraylike
module.exports = function (obj) {
  return toLength(obj.length);
};

},
65: function (module, exports, require) {
'use strict';
var toIntegerOrInfinity = require(62);

var min = Math.min;

// `ToLength` abstract operation
// https://tc39.es/ecma262/#sec-tolength
module.exports = function (argument) {
  var len = toIntegerOrInfinity(argument);
  return len > 0 ? min(len, 0x1FFFFFFFFFFFFF) : 0; // 2 ** 53 - 1 == 9007199254740991
};

},
66: function (module, exports, require) {
'use strict';
// IE8- don't enum bug keys
module.exports = [
  'constructor',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'toString',
  'valueOf'
];

},
67: function (module, exports, require) {
'use strict';
// eslint-disable-next-line es/no-object-getownpropertysymbols -- safe
exports.f = Object.getOwnPropertySymbols;

},
68: function (module, exports, require) {
'use strict';
var fails = require(5);
var isCallable = require(13);

var replacement = /#|\.prototype\./;

var isForced = function (feature, detection) {
  var value = data[normalize(feature)];
  return value === POLYFILL ? true
    : value === NATIVE ? false
    : isCallable(detection) ? fails(detection)
    : !!detection;
};

var normalize = isForced.normalize = function (string) {
  return String(string).replace(replacement, '.').toLowerCase();
};

var data = isForced.data = {};
var NATIVE = isForced.NATIVE = 'N';
var POLYFILL = isForced.POLYFILL = 'P';

module.exports = isForced;

},
69: function (module, exports, require) {
'use strict';
var fails = require(5);
var isObject = require(12);
var isSymbol = require(21);
var toPrimitive = require(20);
var USE_SYMBOL_AS_UID = require(32);

var $Object = Object;
var $String = String;
var $TypeError = TypeError;

// ChakraCore converts `Object(Symbol())` via `String()` without calling `ToPrimitive`
var BROKEN_BOXED_SYMBOL = USE_SYMBOL_AS_UID && !fails(function () {
  // eslint-disable-next-line es/no-symbol -- guarded by USE_SYMBOL_AS_UID
  $String($Object(Symbol('toString detection')));
});

module.exports = function (argument) {
  if (typeof argument == 'string') return argument;
  if (BROKEN_BOXED_SYMBOL && isObject(argument)) argument = toPrimitive(argument, 'string');
  if (isSymbol(argument)) throw new $TypeError('Cannot convert a Symbol value to a string');
  return $String(argument);
};

},
70: function (module, exports, require) {
'use strict';
var makeBuiltIn = require(47);
var defineProperty = require(43);

module.exports = function (target, name, descriptor) {
  if (descriptor.get) makeBuiltIn(descriptor.get, name, { getter: true });
  if (descriptor.set) makeBuiltIn(descriptor.set, name, { setter: true });
  return defineProperty.f(target, name, descriptor);
};

},
71: function (module, exports, require) {
'use strict';
var defineWellKnownSymbol = require(72);

// `Symbol.asyncIterator` well-known symbol
// https://tc39.es/ecma262/#sec-symbol.asynciterator
defineWellKnownSymbol('asyncIterator');

},
72: function (module, exports, require) {
'use strict';
var path = require(73);
var hasOwn = require(23);
var wrappedWellKnownSymbolModule = require(74);
var defineProperty = require(43).f;

module.exports = function (NAME) {
  var Symbol = path.Symbol || (path.Symbol = {});
  if (!hasOwn(Symbol, NAME)) defineProperty(Symbol, NAME, {
    value: wrappedWellKnownSymbolModule.f(NAME)
  });
};

},
73: function (module, exports, require) {
'use strict';
var globalThis = require(2);

module.exports = globalThis;

},
74: function (module, exports, require) {
'use strict';
var wellKnownSymbol = require(37);

exports.f = wellKnownSymbol;

},
75: function (module, exports, require) {
'use strict';
var defineWellKnownSymbol = require(72);

// `Symbol.hasInstance` well-known symbol
// https://tc39.es/ecma262/#sec-symbol.hasinstance
defineWellKnownSymbol('hasInstance');

},
76: function (module, exports, require) {
'use strict';
var defineWellKnownSymbol = require(72);

// `Symbol.isConcatSpreadable` well-known symbol
// https://tc39.es/ecma262/#sec-symbol.isconcatspreadable
defineWellKnownSymbol('isConcatSpreadable');

},
77: function (module, exports, require) {
'use strict';
var defineWellKnownSymbol = require(72);

// `Symbol.match` well-known symbol
// https://tc39.es/ecma262/#sec-symbol.match
defineWellKnownSymbol('match');

},
78: function (module, exports, require) {
'use strict';
var defineWellKnownSymbol = require(72);

// `Symbol.matchAll` well-known symbol
// https://tc39.es/ecma262/#sec-symbol.matchall
defineWellKnownSymbol('matchAll');

},
79: function (module, exports, require) {
'use strict';
var defineWellKnownSymbol = require(72);

// `Symbol.replace` well-known symbol
// https://tc39.es/ecma262/#sec-symbol.replace
defineWellKnownSymbol('replace');

},
80: function (module, exports, require) {
'use strict';
var defineWellKnownSymbol = require(72);

// `Symbol.search` well-known symbol
// https://tc39.es/ecma262/#sec-symbol.search
defineWellKnownSymbol('search');

},
81: function (module, exports, require) {
'use strict';
var defineWellKnownSymbol = require(72);

// `Symbol.species` well-known symbol
// https://tc39.es/ecma262/#sec-symbol.species
defineWellKnownSymbol('species');

},
82: function (module, exports, require) {
'use strict';
var defineWellKnownSymbol = require(72);

// `Symbol.split` well-known symbol
// https://tc39.es/ecma262/#sec-symbol.split
defineWellKnownSymbol('split');

},
83: function (module, exports, require) {
'use strict';
var getBuiltIn = require(22);
var defineWellKnownSymbol = require(72);
var setToStringTag = require(84);

// `Symbol.toStringTag` well-known symbol
// https://tc39.es/ecma262/#sec-symbol.tostringtag
defineWellKnownSymbol('toStringTag');

// `Symbol.prototype[@@toStringTag]` property
// https://tc39.es/ecma262/#sec-symbol.prototype-%symbol.tostringtag%
setToStringTag(getBuiltIn('Symbol'), 'Symbol');

},
84: function (module, exports, require) {
'use strict';
var defineProperty = require(43).f;
var hasOwn = require(23);
var wellKnownSymbol = require(37);

var TO_STRING_TAG = wellKnownSymbol('toStringTag');

module.exports = function (target, TAG, STATIC) {
  if (target && !STATIC) target = target.prototype;
  if (target && !hasOwn(target, TO_STRING_TAG)) {
    defineProperty(target, TO_STRING_TAG, { configurable: true, value: TAG });
  }
};

},
85: function (module, exports, require) {
'use strict';
/* eslint-disable no-unused-vars -- required for functions `.length` */
var $ = require(1);
var globalThis = require(2);
var apply = require(86);
var wrapErrorConstructorWithCause = require(87);

var WEB_ASSEMBLY = 'WebAssembly';
var WebAssembly = globalThis[WEB_ASSEMBLY];

// eslint-disable-next-line es/no-error-cause -- feature detection
var FORCED = new Error('e', { cause: 7 }).cause !== 7;

var exportGlobalErrorCauseWrapper = function (ERROR_NAME, wrapper) {
  var O = {};
  // eslint-disable-next-line unicorn/no-immediate-mutation -- ES3 syntax limitation
  O[ERROR_NAME] = wrapErrorConstructorWithCause(ERROR_NAME, wrapper, FORCED);
  $({ global: true, constructor: true, arity: 1, forced: FORCED }, O);
};

var exportWebAssemblyErrorCauseWrapper = function (ERROR_NAME, wrapper) {
  if (WebAssembly && WebAssembly[ERROR_NAME]) {
    var O = {};
    // eslint-disable-next-line unicorn/no-immediate-mutation -- ES3 syntax limitation
    O[ERROR_NAME] = wrapErrorConstructorWithCause(WEB_ASSEMBLY + '.' + ERROR_NAME, wrapper, FORCED);
    $({ target: WEB_ASSEMBLY, stat: true, constructor: true, arity: 1, forced: FORCED }, O);
  }
};

// https://tc39.es/ecma262/#sec-nativeerror
exportGlobalErrorCauseWrapper('Error', function (init) {
  return function Error(message) { return apply(init, this, arguments); };
});
exportGlobalErrorCauseWrapper('EvalError', function (init) {
  return function EvalError(message) { return apply(init, this, arguments); };
});
exportGlobalErrorCauseWrapper('RangeError', function (init) {
  return function RangeError(message) { return apply(init, this, arguments); };
});
exportGlobalErrorCauseWrapper('ReferenceError', function (init) {
  return function ReferenceError(message) { return apply(init, this, arguments); };
});
exportGlobalErrorCauseWrapper('SyntaxError', function (init) {
  return function SyntaxError(message) { return apply(init, this, arguments); };
});
exportGlobalErrorCauseWrapper('TypeError', function (init) {
  return function TypeError(message) { return apply(init, this, arguments); };
});
exportGlobalErrorCauseWrapper('URIError', function (init) {
  return function URIError(message) { return apply(init, this, arguments); };
});
exportWebAssemblyErrorCauseWrapper('CompileError', function (init) {
  return function CompileError(message) { return apply(init, this, arguments); };
});
exportWebAssemblyErrorCauseWrapper('LinkError', function (init) {
  return function LinkError(message) { return apply(init, this, arguments); };
});
exportWebAssemblyErrorCauseWrapper('RuntimeError', function (init) {
  return function RuntimeError(message) { return apply(init, this, arguments); };
});

},
86: function (module, exports, require) {
'use strict';
var NATIVE_BIND = require(7);

var FunctionPrototype = Function.prototype;
var apply = FunctionPrototype.apply;
var call = FunctionPrototype.call;

// eslint-disable-next-line es/no-function-prototype-bind, es/no-reflect -- safe
module.exports = typeof Reflect == 'object' && Reflect.apply || (NATIVE_BIND ? call.bind(apply) : function () {
  return call.apply(apply, arguments);
});

},
87: function (module, exports, require) {
'use strict';
var getBuiltIn = require(22);
var hasOwn = require(23);
var createNonEnumerableProperty = require(42);
var isPrototypeOf = require(24);
var setPrototypeOf = require(88);
var copyConstructorProperties = require(54);
var proxyAccessor = require(92);
var inheritIfRequired = require(93);
var normalizeStringArgument = require(94);
var installErrorCause = require(95);
var installErrorStack = require(96);
var DESCRIPTORS = require(4);
var IS_PURE = require(26);

module.exports = function (FULL_NAME, wrapper, FORCED, IS_AGGREGATE_ERROR) {
  var STACK_TRACE_LIMIT = 'stackTraceLimit';
  var OPTIONS_POSITION = IS_AGGREGATE_ERROR ? 2 : 1;
  var path = FULL_NAME.split('.');
  var ERROR_NAME = path[path.length - 1];
  var OriginalError = getBuiltIn.apply(null, path);

  if (!OriginalError) return;

  var OriginalErrorPrototype = OriginalError.prototype;

  // V8 9.3- bug https://issues.chromium.org/issues/42201981
  if (!IS_PURE && hasOwn(OriginalErrorPrototype, 'cause')) delete OriginalErrorPrototype.cause;

  if (!FORCED) return OriginalError;

  var BaseError = getBuiltIn('Error');

  var WrappedError = wrapper(function (a, b) {
    var message = normalizeStringArgument(IS_AGGREGATE_ERROR ? b : a, undefined);
    var result = IS_AGGREGATE_ERROR ? new OriginalError(a) : new OriginalError();
    if (message !== undefined) createNonEnumerableProperty(result, 'message', message);
    installErrorStack(result, WrappedError, 2);
    if (this && isPrototypeOf(OriginalErrorPrototype, this)) inheritIfRequired(result, this, WrappedError);
    if (arguments.length > OPTIONS_POSITION) installErrorCause(result, arguments[OPTIONS_POSITION]);
    return result;
  });

  WrappedError.prototype = OriginalErrorPrototype;

  if (ERROR_NAME !== 'Error') {
    if (setPrototypeOf) setPrototypeOf(WrappedError, BaseError);
    else copyConstructorProperties(WrappedError, BaseError, { name: true });
  } else if (DESCRIPTORS && STACK_TRACE_LIMIT in OriginalError) {
    proxyAccessor(WrappedError, OriginalError, STACK_TRACE_LIMIT);
    proxyAccessor(WrappedError, OriginalError, 'prepareStackTrace');
  }

  copyConstructorProperties(WrappedError, OriginalError);

  if (!IS_PURE) try {
    // Safari 13- bug: WebAssembly errors does not have a proper `.name`
    if (OriginalErrorPrototype.name !== ERROR_NAME) {
      createNonEnumerableProperty(OriginalErrorPrototype, 'name', ERROR_NAME);
    }
    OriginalErrorPrototype.constructor = WrappedError;
  } catch (error) { /* empty */ }

  return WrappedError;
};

},
88: function (module, exports, require) {
'use strict';
/* eslint-disable no-proto -- safe */
var uncurryThisAccessor = require(89);
var isObject = require(12);
var requireObjectCoercible = require(14);
var aPossiblePrototype = require(90);

// `Object.setPrototypeOf` method
// https://tc39.es/ecma262/#sec-object.setprototypeof
// Works with __proto__ only. Old v8 can't work with null proto objects.
// eslint-disable-next-line es/no-object-setprototypeof -- safe
module.exports = Object.setPrototypeOf || ('__proto__' in {} ? function () {
  var CORRECT_SETTER = false;
  var test = {};
  var setter;
  try {
    setter = uncurryThisAccessor(Object.prototype, '__proto__', 'set');
    setter(test, []);
    CORRECT_SETTER = test instanceof Array;
  } catch (error) { /* empty */ }
  return function setPrototypeOf(O, proto) {
    requireObjectCoercible(O);
    aPossiblePrototype(proto);
    if (!isObject(O)) return O;
    if (CORRECT_SETTER) setter(O, proto);
    else O.__proto__ = proto;
    return O;
  };
}() : undefined);

},
89: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var aCallable = require(34);

module.exports = function (object, key, method) {
  try {
    // eslint-disable-next-line es/no-object-getownpropertydescriptor -- safe
    return uncurryThis(aCallable(Object.getOwnPropertyDescriptor(object, key)[method]));
  } catch (error) { /* empty */ }
};

},
90: function (module, exports, require) {
'use strict';
var isPossiblePrototype = require(91);

var $String = String;
var $TypeError = TypeError;

module.exports = function (argument) {
  if (isPossiblePrototype(argument)) return argument;
  throw new $TypeError("Can't set " + $String(argument) + ' as a prototype');
};

},
91: function (module, exports, require) {
'use strict';
var isObject = require(12);

module.exports = function (argument) {
  return isObject(argument) || argument === null;
};

},
92: function (module, exports, require) {
'use strict';
var defineProperty = require(43).f;

module.exports = function (Target, Source, key) {
  key in Target || defineProperty(Target, key, {
    configurable: true,
    get: function () { return Source[key]; },
    set: function (it) { Source[key] = it; }
  });
};

},
93: function (module, exports, require) {
'use strict';
var isCallable = require(13);
var isObject = require(12);
var setPrototypeOf = require(88);

// makes subclassing work correct for wrapped built-ins
module.exports = function ($this, dummy, Wrapper) {
  var NewTarget, NewTargetPrototype;
  if (
    // it can work only with native `setPrototypeOf`
    setPrototypeOf &&
    // we haven't completely correct pre-ES6 way for getting `new.target`, so use this
    isCallable(NewTarget = dummy.constructor) &&
    NewTarget !== Wrapper &&
    isObject(NewTargetPrototype = NewTarget.prototype) &&
    NewTargetPrototype !== Wrapper.prototype
  ) setPrototypeOf($this, NewTargetPrototype);
  return $this;
};

},
94: function (module, exports, require) {
'use strict';
var toString = require(69);

module.exports = function (argument, $default) {
  return argument === undefined ? arguments.length < 2 ? '' : $default : toString(argument);
};

},
95: function (module, exports, require) {
'use strict';
var isObject = require(12);
var createNonEnumerableProperty = require(42);

// `InstallErrorCause` abstract operation
// https://tc39.es/ecma262/#sec-installerrorcause
module.exports = function (O, options) {
  if (isObject(options) && 'cause' in options) {
    createNonEnumerableProperty(O, 'cause', options.cause);
  }
};

},
96: function (module, exports, require) {
'use strict';
var createNonEnumerableProperty = require(42);
var clearErrorStack = require(97);
var ERROR_STACK_INSTALLABLE = require(98);

// non-standard V8
// eslint-disable-next-line es/no-nonstandard-error-properties -- safe
var captureStackTrace = Error.captureStackTrace;

module.exports = function (error, C, dropEntries) {
  if (ERROR_STACK_INSTALLABLE) {
    if (captureStackTrace) captureStackTrace(error, C);
    else createNonEnumerableProperty(error, 'stack', clearErrorStack(error.stack, dropEntries));
  }
};

},
97: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);

var $Error = Error;
var indexOf = uncurryThis(''.indexOf);
var replace = uncurryThis(''.replace);
var stringSlice = uncurryThis(''.slice);

var TEST = (function (arg) { return String(new $Error(arg).stack); })('zxcasd');
// eslint-disable-next-line redos/no-vulnerable -- safe
var V8_OR_CHAKRA_STACK_ENTRY = /\n\s*at [^:]*:[^\n]*/;
var IS_V8_OR_CHAKRA_STACK = V8_OR_CHAKRA_STACK_ENTRY.test(TEST);
// Rhino has similar stack frames but no header.
var HAS_STACK_HEADER = indexOf(TEST, 'zxcasd') !== -1;

module.exports = function (stack, dropEntries, header) {
  if (IS_V8_OR_CHAKRA_STACK && typeof stack == 'string' && !$Error.prepareStackTrace) {
    // Lines in the exception name or message can look like stack frames.
    var index = -1;
    var start = 0;
    if (header && HAS_STACK_HEADER) while ((index = indexOf(header, '\n', index + 1)) !== -1) {
      start = indexOf(stack, '\n', start) + 1;
      if (!start) return stack;
    }
    var frames = start ? stringSlice(stack, start) : stack;
    while (dropEntries--) frames = replace(frames, V8_OR_CHAKRA_STACK_ENTRY, '');
    return start ? stringSlice(stack, 0, start) + frames : frames;
  } return stack;
};

// Without captureStackTrace the cause wrapper formats the stack before DOMException can set the name.
module.exports.UnwrappedError = $Error.captureStackTrace ? undefined : $Error;

},
98: function (module, exports, require) {
'use strict';
var fails = require(5);
var createPropertyDescriptor = require(9);

module.exports = !fails(function () {
  var error = new Error('a');
  if (!('stack' in error)) return true;
  // eslint-disable-next-line es/no-object-defineproperty -- safe
  Object.defineProperty(error, 'stack', createPropertyDescriptor(1, 7));
  return error.stack !== 7;
});

},
99: function (module, exports, require) {
'use strict';
// TODO: Remove this module from `core-js@4` since it's replaced to module below
require(100);

},
100: function (module, exports, require) {
'use strict';
var $ = require(1);
var isPrototypeOf = require(24);
var getPrototypeOf = require(101);
var setPrototypeOf = require(88);
var copyConstructorProperties = require(54);
var create = require(103);
var createNonEnumerableProperty = require(42);
var createPropertyDescriptor = require(9);
var installErrorCause = require(95);
var installErrorStack = require(96);
var iterate = require(107);
var normalizeStringArgument = require(94);
var wellKnownSymbol = require(37);

var TO_STRING_TAG = wellKnownSymbol('toStringTag');
var $Error = Error;
var push = [].push;

var $AggregateError = function AggregateError(errors, message /* , options */) {
  var isInstance = isPrototypeOf(AggregateErrorPrototype, this);
  var that;
  if (setPrototypeOf) {
    that = setPrototypeOf(new $Error(), isInstance ? getPrototypeOf(this) : AggregateErrorPrototype);
  } else {
    that = isInstance ? this : create(AggregateErrorPrototype);
    createNonEnumerableProperty(that, TO_STRING_TAG, 'Error');
  }
  if (message !== undefined) createNonEnumerableProperty(that, 'message', normalizeStringArgument(message));
  installErrorStack(that, $AggregateError, 1);
  if (arguments.length > 2) installErrorCause(that, arguments[2]);
  var errorsArray = [];
  iterate(errors, push, { that: errorsArray });
  createNonEnumerableProperty(that, 'errors', errorsArray);
  return that;
};

if (setPrototypeOf) setPrototypeOf($AggregateError, $Error);
else copyConstructorProperties($AggregateError, $Error, { name: true });

var AggregateErrorPrototype = $AggregateError.prototype = create($Error.prototype, {
  constructor: createPropertyDescriptor(1, $AggregateError),
  message: createPropertyDescriptor(1, ''),
  name: createPropertyDescriptor(1, 'AggregateError')
});

// `AggregateError` constructor
// https://tc39.es/ecma262/#sec-aggregate-error-constructor
$({ global: true, constructor: true, arity: 2 }, {
  AggregateError: $AggregateError
});

},
101: function (module, exports, require) {
'use strict';
var hasOwn = require(23);
var isCallable = require(13);
var toObject = require(11);
var sharedKey = require(52);
var CORRECT_PROTOTYPE_GETTER = require(102);

var IE_PROTO = sharedKey('IE_PROTO');
var $Object = Object;
var ObjectPrototype = $Object.prototype;

// `Object.getPrototypeOf` method
// https://tc39.es/ecma262/#sec-object.getprototypeof
// eslint-disable-next-line es/no-object-getprototypeof -- safe
module.exports = CORRECT_PROTOTYPE_GETTER ? $Object.getPrototypeOf : function (O) {
  var object = toObject(O);
  if (hasOwn(object, IE_PROTO)) return object[IE_PROTO];
  var constructor = object.constructor;
  if (isCallable(constructor) && object instanceof constructor) {
    return constructor.prototype;
  } return object instanceof $Object ? ObjectPrototype : null;
};

},
102: function (module, exports, require) {
'use strict';
var fails = require(5);

module.exports = !fails(function () {
  var F = function () { /* empty */ };
  F.prototype.constructor = null;
  // eslint-disable-next-line es/no-object-getprototypeof -- required for testing
  return Object.getPrototypeOf(new F()) !== F.prototype;
});

},
103: function (module, exports, require) {
'use strict';
/* global ActiveXObject -- old IE, WSH */
var anObject = require(45);
var definePropertiesModule = require(104);
var enumBugKeys = require(66);
var hiddenKeys = require(53);
var html = require(106);
var documentCreateElement = require(41);
var sharedKey = require(52);

var GT = '>';
var LT = '<';
var PROTOTYPE = 'prototype';
var SCRIPT = 'script';
var IE_PROTO = sharedKey('IE_PROTO');

var EmptyConstructor = function () { /* empty */ };

var scriptTag = function (content) {
  return LT + SCRIPT + GT + content + LT + '/' + SCRIPT + GT;
};

// Create object with fake `null` prototype: use ActiveX Object with cleared prototype
var NullProtoObjectViaActiveX = function (activeXDocument) {
  activeXDocument.write(scriptTag(''));
  activeXDocument.close();
  var temp = activeXDocument.parentWindow.Object;
  // eslint-disable-next-line no-useless-assignment -- avoid memory leak
  activeXDocument = null;
  return temp;
};

// Create object with fake `null` prototype: use iframe Object with cleared prototype
var NullProtoObjectViaIFrame = function () {
  // Thrash, waste and sodomy: IE GC bug
  var iframe = documentCreateElement('iframe');
  var JS = 'java' + SCRIPT + ':';
  var iframeDocument;
  iframe.style.display = 'none';
  html.appendChild(iframe);
  // https://github.com/zloirock/core-js/issues/475
  iframe.src = String(JS);
  iframeDocument = iframe.contentWindow.document;
  iframeDocument.open();
  iframeDocument.write(scriptTag('document.F=Object'));
  iframeDocument.close();
  return iframeDocument.F;
};

// Check for document.domain and active x support
// No need to use active x approach when document.domain is not set
// see https://github.com/es-shims/es5-shim/issues/150
// variation of https://github.com/es-shims/es5-shim/commit/4f738ac066346
// avoid IE GC bug
var activeXDocument;
var NullProtoObject = function () {
  try {
    activeXDocument = new ActiveXObject('htmlfile');
  } catch (error) { /* ignore */ }
  NullProtoObject = typeof document == 'undefined' || document.domain && activeXDocument
    ? NullProtoObjectViaActiveX(activeXDocument) // old IE, WSH
    : NullProtoObjectViaIFrame();
  var length = enumBugKeys.length;
  while (length--) delete NullProtoObject[PROTOTYPE][enumBugKeys[length]];
  return NullProtoObject();
};

hiddenKeys[IE_PROTO] = true;

// `Object.create` method
// https://tc39.es/ecma262/#sec-object.create
// eslint-disable-next-line es/no-object-create -- safe
module.exports = Object.create || function create(O, Properties) {
  var result;
  if (O !== null) {
    EmptyConstructor[PROTOTYPE] = anObject(O);
    result = new EmptyConstructor();
    EmptyConstructor[PROTOTYPE] = null;
    // add "__proto__" for Object.getPrototypeOf polyfill
    result[IE_PROTO] = O;
  } else result = NullProtoObject();
  return Properties === undefined ? result : definePropertiesModule.f(result, Properties);
};

},
104: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var V8_PROTOTYPE_DEFINE_BUG = require(44);
var definePropertyModule = require(43);
var anObject = require(45);
var toIndexedObject = require(10);
var objectKeys = require(105);

// `Object.defineProperties` method
// https://tc39.es/ecma262/#sec-object.defineproperties
// eslint-disable-next-line es/no-object-defineproperties -- safe
exports.f = DESCRIPTORS && !V8_PROTOTYPE_DEFINE_BUG ? Object.defineProperties : function defineProperties(O, Properties) {
  anObject(O);
  var props = toIndexedObject(Properties);
  var keys = objectKeys(Properties);
  var length = keys.length;
  var index = 0;
  var key;
  while (length > index) definePropertyModule.f(O, key = keys[index++], props[key]);
  return O;
};

},
105: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var internalObjectKeys = require(58);
var enumBugKeys = require(66);

// `Object.keys` method
// https://tc39.es/ecma262/#sec-object.keys
// Without descriptors, hidden metadata keys are enumerable, so do not reuse a pre-existing
// `Object.keys` (for example from another `core-js` copy or a third-party shim) that cannot hide ours.
// eslint-disable-next-line es/no-object-keys -- safe
module.exports = (DESCRIPTORS && Object.keys) || function keys(O) {
  return internalObjectKeys(O, enumBugKeys);
};

},
106: function (module, exports, require) {
'use strict';
var getBuiltIn = require(22);

module.exports = getBuiltIn('document', 'documentElement');

},
107: function (module, exports, require) {
'use strict';
var bind = require(108);
var call = require(6);
var anObject = require(45);
var tryToString = require(35);
var isArrayIteratorMethod = require(110);
var lengthOfArrayLike = require(64);
var isPrototypeOf = require(24);
var getIterator = require(112);
var getIteratorMethod = require(113);
var iteratorClose = require(114);

var $TypeError = TypeError;

var Result = function (stopped, result) {
  this.stopped = stopped;
  this.result = result;
};

var ResultPrototype = Result.prototype;

module.exports = function (iterable, unboundFunction, options) {
  var that = options && options.that;
  var AS_ENTRIES = !!(options && options.AS_ENTRIES);
  var IS_RECORD = !!(options && options.IS_RECORD);
  var IS_ITERATOR = !!(options && options.IS_ITERATOR);
  var INTERRUPTED = !!(options && options.INTERRUPTED);
  var fn = bind(unboundFunction, that);
  var iterator, iterFn, index, result, next, step;

  var stop = function (condition) {
    var $iterator = iterator;
    iterator = undefined;
    if ($iterator) iteratorClose($iterator, 'normal');
    return new Result(true, condition);
  };

  var callFn = function (value) {
    if (AS_ENTRIES) {
      anObject(value);
      return INTERRUPTED ? fn(value[0], value[1], stop) : fn(value[0], value[1]);
    } return INTERRUPTED ? fn(value, stop) : fn(value);
  };

  if (IS_RECORD) {
    iterator = iterable.iterator;
  } else if (IS_ITERATOR) {
    iterator = iterable;
  } else {
    iterFn = getIteratorMethod(iterable);
    if (iterFn === undefined) throw new $TypeError(tryToString(iterable) + ' is not iterable');
    // optimisation for array iterators
    if (isArrayIteratorMethod(iterFn)) {
      for (index = 0; lengthOfArrayLike(iterable) > index; index++) {
        result = callFn(iterable[index]);
        if (result && isPrototypeOf(ResultPrototype, result)) return result;
      } return new Result(false);
    }
    iterator = getIterator(iterable, iterFn);
  }

  next = IS_RECORD ? iterable.next : iterator.next;
  while (!(step = anObject(call(next, iterator))).done) {
    // `IteratorValue` errors should propagate without closing the iterator
    var value = step.value;
    try {
      result = callFn(value);
    } catch (error) {
      if (iterator) iteratorClose(iterator, 'throw', error);
      else throw error;
    }
    if (typeof result == 'object' && result && isPrototypeOf(ResultPrototype, result)) return result;
  } return new Result(false);
};

},
108: function (module, exports, require) {
'use strict';
var uncurryThis = require(109);
var aCallable = require(34);
var NATIVE_BIND = require(7);

var bind = uncurryThis(uncurryThis.bind);

// optional / simple context binding
module.exports = function (fn, that) {
  aCallable(fn);
  return that === undefined ? fn : NATIVE_BIND ? bind(fn, that) : function (/* ...args */) {
    return fn.apply(that, arguments);
  };
};

},
109: function (module, exports, require) {
'use strict';
var classofRaw = require(18);
var uncurryThis = require(17);

module.exports = function (fn) {
  // Nashorn bug:
  //   https://github.com/zloirock/core-js/issues/1128
  //   https://github.com/zloirock/core-js/issues/1130
  if (classofRaw(fn) === 'Function') return uncurryThis(fn);
};

},
110: function (module, exports, require) {
'use strict';
var wellKnownSymbol = require(37);
var Iterators = require(111);

var ITERATOR = wellKnownSymbol('iterator');
var ArrayPrototype = Array.prototype;

// check on default Array iterator
module.exports = function (it) {
  return it !== undefined && (Iterators.Array === it || ArrayPrototype[ITERATOR] === it);
};

},
111: function (module, exports, require) {
'use strict';
module.exports = Object.create ? Object.create(null) : {};

},
112: function (module, exports, require) {
'use strict';
var call = require(6);
var isCallable = require(13);
var anObject = require(45);
var tryToString = require(35);
var getIteratorMethod = require(113);

var $TypeError = TypeError;

module.exports = function (argument, usingIterator) {
  var iteratorMethod = arguments.length < 2 ? getIteratorMethod(argument) : usingIterator;
  if (isCallable(iteratorMethod)) return anObject(call(iteratorMethod, argument));
  throw new $TypeError(tryToString(argument) + ' is not iterable');
};

},
113: function (module, exports, require) {
'use strict';
var classof = require(18);
var isNullOrUndefined = require(15);
var getMethod = require(33);
var wellKnownSymbol = require(37);
var USE_SYMBOL_AS_UID = require(32);

var ITERATOR = wellKnownSymbol('iterator');
var ArrayPrototype = Array.prototype;

module.exports = function (it) {
  if (!isNullOrUndefined(it)) {
    var method = getMethod(it, ITERATOR);
    if (method !== undefined) return method;
    // the string key replaces the symbol only in engines without native symbols
    if (!USE_SYMBOL_AS_UID) method = getMethod(it, '@@iterator');
    return method !== undefined ? method : (classof(it) === 'Arguments' ? ArrayPrototype[ITERATOR] : undefined);
  }
};

},
114: function (module, exports, require) {
'use strict';
var call = require(6);
var anObject = require(45);
var getMethod = require(33);

module.exports = function (iterator, kind, value) {
  var innerResult, innerError;
  anObject(iterator);
  try {
    innerResult = getMethod(iterator, 'return');
    if (innerResult === undefined) {
      if (kind === 'throw') throw value;
      return value;
    }
    innerResult = call(innerResult, iterator);
  } catch (error) {
    innerError = true;
    innerResult = error;
  }
  if (kind === 'throw') throw value;
  if (innerError) throw innerResult;
  anObject(innerResult);
  return value;
};

},
115: function (module, exports, require) {
'use strict';
var $ = require(1);
var getBuiltIn = require(22);
var apply = require(86);
var fails = require(5);
var wrapErrorConstructorWithCause = require(87);

var AGGREGATE_ERROR = 'AggregateError';
var $AggregateError = getBuiltIn(AGGREGATE_ERROR);

var FORCED = !fails(function () {
  return $AggregateError([1]).errors[0] !== 1;
}) && fails(function () {
  return $AggregateError([1], AGGREGATE_ERROR, { cause: 7 }).cause !== 7;
});

// https://tc39.es/ecma262/#sec-aggregate-error
$({ global: true, constructor: true, arity: 2, forced: FORCED }, {
  AggregateError: wrapErrorConstructorWithCause(AGGREGATE_ERROR, function (init) {
    // eslint-disable-next-line no-unused-vars -- required for functions `.length`
    return function AggregateError(errors, message) { return apply(init, this, arguments); };
  }, FORCED, true)
});

},
116: function (module, exports, require) {
'use strict';
var $ = require(1);
var toObject = require(11);
var lengthOfArrayLike = require(64);
var toIntegerOrInfinity = require(62);
var addToUnscopables = require(117);

// `Array.prototype.at` method
// https://tc39.es/ecma262/#sec-array.prototype.at
$({ target: 'Array', proto: true }, {
  at: function at(index) {
    var O = toObject(this);
    var len = lengthOfArrayLike(O);
    var relativeIndex = toIntegerOrInfinity(index);
    var k = relativeIndex >= 0 ? relativeIndex : len + relativeIndex;
    return (k < 0 || k >= len) ? undefined : O[k];
  }
});

addToUnscopables('at');

},
117: function (module, exports, require) {
'use strict';
var wellKnownSymbol = require(37);
var create = require(103);
var defineProperty = require(43).f;

var UNSCOPABLES = wellKnownSymbol('unscopables');
var ArrayPrototype = Array.prototype;

var UNSCOPABLE = {
  configurable: true,
  enumerable: true,
  writable: true,
  value: true
};

// Array.prototype[@@unscopables]
// https://tc39.es/ecma262/#sec-array.prototype-%symbol.unscopables%
if (ArrayPrototype[UNSCOPABLES] === undefined) {
  defineProperty(ArrayPrototype, UNSCOPABLES, {
    configurable: true,
    value: create(null)
  });
}

// add a key to Array.prototype[@@unscopables]
// defineProperty keeps it in V8 fast properties mode across repeated keyed writes
module.exports = function (key) {
  defineProperty(ArrayPrototype[UNSCOPABLES], key, UNSCOPABLE);
};

},
118: function (module, exports, require) {
'use strict';
var $ = require(1);
var $findLast = require(119).findLast;
var addToUnscopables = require(117);

// `Array.prototype.findLast` method
// https://tc39.es/ecma262/#sec-array.prototype.findlast
$({ target: 'Array', proto: true }, {
  findLast: function findLast(callbackfn /* , that = undefined */) {
    return $findLast(this, callbackfn, arguments.length > 1 ? arguments[1] : undefined);
  }
});

addToUnscopables('findLast');

},
119: function (module, exports, require) {
'use strict';
var bind = require(108);
var IndexedObject = require(16);
var toObject = require(11);
var lengthOfArrayLike = require(64);

// `Array.prototype.{ findLast, findLastIndex }` methods implementation
var createMethod = function (TYPE) {
  var IS_FIND_LAST_INDEX = TYPE === 1;
  return function ($this, callbackfn, that) {
    var O = toObject($this);
    var self = IndexedObject(O);
    var index = lengthOfArrayLike(self);
    var boundFunction = bind(callbackfn, that);
    var value, result;
    while (index-- > 0) {
      value = self[index];
      result = boundFunction(value, index, O);
      if (result) switch (TYPE) {
        case 0: return value; // findLast
        case 1: return index; // findLastIndex
      }
    }
    return IS_FIND_LAST_INDEX ? -1 : undefined;
  };
};

module.exports = {
  // `Array.prototype.findLast` method
  // https://tc39.es/ecma262/#sec-array.prototype.findlast
  findLast: createMethod(0),
  // `Array.prototype.findLastIndex` method
  // https://tc39.es/ecma262/#sec-array.prototype.findlastindex
  findLastIndex: createMethod(1)
};

},
120: function (module, exports, require) {
'use strict';
var $ = require(1);
var $findLastIndex = require(119).findLastIndex;
var addToUnscopables = require(117);

// `Array.prototype.findLastIndex` method
// https://tc39.es/ecma262/#sec-array.prototype.findlastindex
$({ target: 'Array', proto: true }, {
  findLastIndex: function findLastIndex(callbackfn /* , that = undefined */) {
    return $findLastIndex(this, callbackfn, arguments.length > 1 ? arguments[1] : undefined);
  }
});

addToUnscopables('findLastIndex');

},
121: function (module, exports, require) {
'use strict';
var $ = require(1);
var flattenIntoArray = require(122);
var toObject = require(11);
var lengthOfArrayLike = require(64);
var toIntegerOrInfinity = require(62);
var arraySpeciesCreate = require(126);
var arrayMethodHasSpeciesSupport = require(131);

var HAS_SPECIES_SUPPORT = arrayMethodHasSpeciesSupport('flat');

// `Array.prototype.flat` method
// https://tc39.es/ecma262/#sec-array.prototype.flat
// with adding support of @@species
$({ target: 'Array', proto: true, forced: !HAS_SPECIES_SUPPORT }, {
  flat: function flat(/* depthArg = 1 */) {
    var depthArg = arguments.length ? arguments[0] : undefined;
    var O = toObject(this);
    var sourceLen = lengthOfArrayLike(O);
    var depthNum = depthArg === undefined ? 1 : toIntegerOrInfinity(depthArg);
    var A = arraySpeciesCreate(O, 0);
    flattenIntoArray(A, O, sourceLen, 0, depthNum);
    return A;
  }
});

},
122: function (module, exports, require) {
'use strict';
var hasIndex = require(60);
var isArray = require(123);
var lengthOfArrayLike = require(64);
var doesNotExceedSafeInteger = require(124);
var bind = require(108);
var createProperty = require(125);

var CYCLE_CHECK_STRIDE = 256;

// `FlattenIntoArray` abstract operation
// https://tc39.es/ecma262/#sec-flattenintoarray
module.exports = function (target, source, sourceLen, start, depth, mapper, thisArg) {
  var mapFn = mapper && bind(mapper, thisArg);
  var frame = { source: source, length: sourceLen, index: 0, level: 0, parent: null };
  var ancestors = depth === Infinity && [source];

  var walk = function (stop, period) {
    while (frame !== stop) {
      var parent = frame;
      if (parent.index === parent.length) {
        if (ancestors) ancestors[parent.level] = undefined;
        frame = parent.parent;
        continue;
      }
      var index = parent.index++;
      if (!hasIndex(parent.source, index)) continue;
      var element = parent.source[index];
      if (mapFn && !parent.level) element = mapFn(element, index, source);
      if (parent.level < depth && isArray(element)) {
        var level = parent.level + 1;
        frame = { source: element, length: lengthOfArrayLike(element), index: 0, level: level, parent: parent };
        if (ancestors) {
          // Full scans catch long rings shortly after the first repeat.
          // Between scans, a recurring array must eventually revisit a depth with the same remainder.
          var step = level % CYCLE_CHECK_STRIDE ? CYCLE_CHECK_STRIDE : 1;
          var earlier = ancestors[level - period] === element ? level - period : level - step;
          while (earlier >= 0 && ancestors[earlier] !== element) earlier -= step;
          createProperty(ancestors, level, element);
          // Follow the matching period on the call stack so a getter can still end the cycle.
          if (earlier >= 0) walk(parent, level - earlier);
        } else if (parent.index === parent.length) frame.parent = parent.parent;
      } else {
        doesNotExceedSafeInteger(start + 1);
        createProperty(target, start++, element);
      }
    }
  };
  walk(null, 1);
  return start;
};

},
123: function (module, exports, require) {
'use strict';
var classof = require(18);

// `IsArray` abstract operation
// https://tc39.es/ecma262/#sec-isarray
// eslint-disable-next-line es/no-array-isarray -- safe
module.exports = Array.isArray || function isArray(argument) {
  return classof(argument) === 'Array';
};

},
124: function (module, exports, require) {
'use strict';
var $TypeError = TypeError;
var MAX_SAFE_INTEGER = 0x1FFFFFFFFFFFFF; // 2 ** 53 - 1 == 9007199254740991

module.exports = function (it) {
  if (it > MAX_SAFE_INTEGER) throw new $TypeError('Maximum allowed index exceeded');
  return it;
};

},
125: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var definePropertyModule = require(43);
var createPropertyDescriptor = require(9);

module.exports = function (object, key, value) {
  if (DESCRIPTORS) definePropertyModule.f(object, key, createPropertyDescriptor(0, value));
  else object[key] = value;
};

},
126: function (module, exports, require) {
'use strict';
var arraySpeciesConstructor = require(127);

// `ArraySpeciesCreate` abstract operation
// https://tc39.es/ecma262/#sec-arrayspeciescreate
module.exports = function (originalArray, length) {
  return new (arraySpeciesConstructor(originalArray))(length);
};

},
127: function (module, exports, require) {
'use strict';
var isArray = require(123);
var isConstructor = require(128);
var isObject = require(12);
var isPrototypeOf = require(24);
var wellKnownSymbol = require(37);

var SPECIES = wellKnownSymbol('species');
var $Array = Array;
var ArrayPrototype = $Array.prototype;

// `%Array%` of another realm: its `.prototype` is an array of that realm with `.constructor` pointing back
var isForeignArrayConstructor = function (C) {
  var prototype = C.prototype;
  return isArray(prototype) && prototype.constructor === C && !isPrototypeOf(ArrayPrototype, prototype);
};

// a part of `ArraySpeciesCreate` abstract operation
// https://tc39.es/ecma262/#sec-arrayspeciescreate
module.exports = function (originalArray) {
  var C;
  if (isArray(originalArray)) {
    C = originalArray.constructor;
    if (C !== $Array && isConstructor(C) && isForeignArrayConstructor(C)) C = undefined;
    else if (isObject(C)) {
      C = C[SPECIES];
      if (C === null) C = undefined;
    }
  } return C === undefined ? $Array : C;
};

},
128: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var fails = require(5);
var isCallable = require(13);
var classof = require(129);
var getBuiltIn = require(22);
var inspectSource = require(49);

var noop = function () { /* empty */ };
var constructTarget = noop;
var construct = getBuiltIn('Reflect', 'construct');
var constructorRegExp = /^\s*(?:class|function)\b/;
var exec = uncurryThis(constructorRegExp.exec);
var INCORRECT_TO_STRING = !constructorRegExp.test(noop);

var isConstructorModern = function isConstructor(argument) {
  if (!isCallable(argument)) return false;
  try {
    construct(constructTarget, [], argument);
    return true;
  } catch (error) {
    return false;
  }
};

var isConstructorLegacy = function isConstructor(argument) {
  if (!isCallable(argument)) return false;
  switch (classof(argument)) {
    case 'AsyncFunction':
    case 'GeneratorFunction':
    case 'AsyncGeneratorFunction': return false;
  }
  try {
    // we can't check .prototype since constructors produced by .bind haven't it
    // `Function#toString` throws on some built-it function in some legacy engines
    // (for example, `DOMQuad` and similar in FF41-)
    return INCORRECT_TO_STRING || !!exec(constructorRegExp, inspectSource(argument));
  } catch (error) {
    return true;
  }
};

isConstructorLegacy.sham = true;

// `IsConstructor` abstract operation
// https://tc39.es/ecma262/#sec-isconstructor
module.exports = !construct || fails(function () {
  var called;
  var Proxy = getBuiltIn('Proxy');
  // a construct trap avoids reading the new target's .prototype
  if (Proxy) constructTarget = new Proxy(noop, { construct: function () { return {}; } });
  return isConstructorModern(isConstructorModern.call)
    || !isConstructorModern(Object)
    || !isConstructorModern(function () { called = true; })
    || called;
}) ? isConstructorLegacy : isConstructorModern;

},
129: function (module, exports, require) {
'use strict';
var TO_STRING_TAG_SUPPORT = require(130);
var isCallable = require(13);
var classofRaw = require(18);
var wellKnownSymbol = require(37);

var TO_STRING_TAG = wellKnownSymbol('toStringTag');
var $Object = Object;

// ES3 wrong here
var CORRECT_ARGUMENTS = classofRaw(function () { return arguments; }()) === 'Arguments';

// fallback for IE11 Script Access Denied error
var tryGet = function (it, key) {
  try {
    return it[key];
  } catch (error) { /* empty */ }
};

// getting tag from ES6+ `Object.prototype.toString`
module.exports = TO_STRING_TAG_SUPPORT ? classofRaw : function (it) {
  var O, tag, result;
  return it === undefined ? 'Undefined' : it === null ? 'Null'
    // @@toStringTag case
    : typeof (tag = tryGet(O = $Object(it), TO_STRING_TAG)) == 'string' ? tag
    // builtinTag case
    : CORRECT_ARGUMENTS ? classofRaw(O)
    // ES3 arguments fallback
    : (result = classofRaw(O)) === 'Object' && isCallable(O.callee) ? 'Arguments' : result;
};

},
130: function (module, exports, require) {
'use strict';
var wellKnownSymbol = require(37);

var TO_STRING_TAG = wellKnownSymbol('toStringTag');
var test = {};
// eslint-disable-next-line unicorn/no-immediate-mutation -- ES3 syntax limitation
test[TO_STRING_TAG] = 'z';

module.exports = String(test) === '[object z]';

},
131: function (module, exports, require) {
'use strict';
var fails = require(5);
var wellKnownSymbol = require(37);
var IS_CLOUDFLARE_OR_GAS = require(132);
var V8_VERSION = require(29);

var SPECIES = wellKnownSymbol('species');

module.exports = function (METHOD_NAME) {
  // We can't use this feature detection in V8 since it causes
  // deoptimization and serious performance degradation
  // https://github.com/zloirock/core-js/issues/677
  return (V8_VERSION ? V8_VERSION >= 51 : IS_CLOUDFLARE_OR_GAS) || !fails(function () {
    var array = [1];
    var constructor = array.constructor = {};
    constructor[SPECIES] = function (length) {
      // Rhino 1.9.0 - 1.9.2 passes 0 to the species constructor even when slice copies or splice deletes elements.
      // https://github.com/mozilla/rhino/blob/ae05f8160ee90d23e67e38fb5d4005771a2ace3f/rhino/src/main/java/org/mozilla/javascript/NativeArray.java#L1317-L1335
      // https://github.com/mozilla/rhino/blob/ae05f8160ee90d23e67e38fb5d4005771a2ace3f/rhino/src/main/java/org/mozilla/javascript/NativeArray.java#L1560
      // With no arguments, splice also discards the species result.
      // https://github.com/mozilla/rhino/issues/2589
      return { foo: METHOD_NAME === 'slice' || METHOD_NAME === 'splice' ? length : 1 };
    };
    return array[METHOD_NAME](Boolean).foo !== 1;
  });
};

},
132: function (module, exports, require) {
'use strict';
var ENVIRONMENT = require(31);

module.exports = ENVIRONMENT === 'CLOUDFLARE' || ENVIRONMENT === 'GAS';

},
133: function (module, exports, require) {
'use strict';
var $ = require(1);
var flattenIntoArray = require(122);
var aCallable = require(34);
var toObject = require(11);
var lengthOfArrayLike = require(64);
var arraySpeciesCreate = require(126);
var arrayMethodHasSpeciesSupport = require(131);
var fails = require(5);

var HAS_SPECIES_SUPPORT = arrayMethodHasSpeciesSupport('flatMap');

// Rhino bug - holes of arrays returned by the callback are kept
// https://github.com/mozilla/rhino/issues/2588
var BROKEN_ON_SPARSE_RESULT = fails(function () {
  // eslint-disable-next-line no-sparse-arrays, es/no-array-prototype-flat -- detection
  return [1].flatMap(function () { return [, 1]; }).length !== 1;
});

// `Array.prototype.flatMap` method
// https://tc39.es/ecma262/#sec-array.prototype.flatmap
// with adding support of @@species
$({ target: 'Array', proto: true, forced: !HAS_SPECIES_SUPPORT || BROKEN_ON_SPARSE_RESULT }, {
  flatMap: function flatMap(callbackfn /* , thisArg */) {
    var O = toObject(this);
    var sourceLen = lengthOfArrayLike(O);
    var A;
    aCallable(callbackfn);
    A = arraySpeciesCreate(O, 0);
    flattenIntoArray(A, O, sourceLen, 0, 1, callbackfn, arguments.length > 1 ? arguments[1] : undefined);
    return A;
  }
});

},
134: function (module, exports, require) {
'use strict';
var $ = require(1);
var from = require(135);
var checkCorrectnessOfIteration = require(138);
var ITERATOR_RESULT_WEBKIT_BUG = require(139);
var fails = require(5);
var wellKnownSymbol = require(37);

var ITERATOR = wellKnownSymbol('iterator');
var STOP = {};

// V8 ~ Chrome < 66 and Firefox < 77 lose an error of the callback when the iterator `return` is not callable.
// It also covers V8 calling `@@iterator` of a primitive with its wrapper object: a direct check of that needs
// a temporary method on a built-in prototype, which deoptimizes the prototype
var LOSES_CALLBACK_ERROR = fails(function () {
  var iterable = {};
  // eslint-disable-next-line unicorn/no-immediate-mutation -- ES3 syntax limitation
  iterable[ITERATOR] = function () {
    return { next: function () { return { done: false, value: 1 }; }, 'return': 1 };
  };
  try {
    // eslint-disable-next-line es/no-array-from -- required for testing
    Array.from(iterable, function () { throw STOP; });
  } catch (error) {
    if (error !== STOP) throw error;
  }
});

var INCORRECT_ITERATION = ITERATOR_RESULT_WEBKIT_BUG || LOSES_CALLBACK_ERROR || !checkCorrectnessOfIteration(function (iterable) {
  // eslint-disable-next-line es/no-array-from -- required for testing
  Array.from(iterable);
});

// `Array.from` method
// https://tc39.es/ecma262/#sec-array.from
$({ target: 'Array', stat: true, forced: INCORRECT_ITERATION }, {
  from: from
});

},
135: function (module, exports, require) {
'use strict';
var bind = require(108);
var call = require(6);
var anObject = require(45);
var toObject = require(11);
var callWithSafeIterationClosing = require(136);
var isArrayIteratorMethod = require(110);
var isConstructor = require(128);
var lengthOfArrayLike = require(64);
var createProperty = require(125);
var setArrayLength = require(137);
var getIterator = require(112);
var getIteratorMethod = require(113);
var iteratorClose = require(114);
var doesNotExceedSafeInteger = require(124);

var $Array = Array;

// `Array.from` method implementation
// https://tc39.es/ecma262/#sec-array.from
module.exports = function from(arrayLike /* , mapfn = undefined, thisArg = undefined */) {
  var IS_CONSTRUCTOR = isConstructor(this);
  var argumentsLength = arguments.length;
  var mapfn = argumentsLength > 1 ? arguments[1] : undefined;
  var mapping = mapfn !== undefined;
  if (mapping) mapfn = bind(mapfn, argumentsLength > 2 ? arguments[2] : undefined);
  var O = toObject(arrayLike);
  var iteratorMethod = getIteratorMethod(arrayLike);
  var index = 0;
  var length, result, step, iterator, next, value;
  // if the target is not iterable or it's an array with the default iterator - use a simple case
  if (iteratorMethod !== undefined && !(this === $Array && isArrayIteratorMethod(iteratorMethod))) {
    result = IS_CONSTRUCTOR ? new this() : [];
    iterator = getIterator(arrayLike, iteratorMethod);
    next = iterator.next;
    while (!(step = anObject(call(next, iterator))).done) {
      value = mapping ? callWithSafeIterationClosing(iterator, mapfn, [step.value, index], true) : step.value;
      try {
        createProperty(result, index++, value);
        // the index of the next value should be checked before requesting it
        doesNotExceedSafeInteger(index + 1);
      } catch (error) {
        iteratorClose(iterator, 'throw', error);
      }
    }
  } else {
    length = lengthOfArrayLike(O);
    result = IS_CONSTRUCTOR ? new this(length) : $Array(length);
    for (;length > index; index++) {
      value = mapping ? mapfn(O[index], index) : O[index];
      createProperty(result, index, value);
      // array iterators check the length on each step
      if (iteratorMethod !== undefined) length = lengthOfArrayLike(O);
    }
  }
  setArrayLength(result, index);
  return result;
};

},
136: function (module, exports, require) {
'use strict';
var anObject = require(45);
var iteratorClose = require(114);

// call something on iterator step with safe closing on error
module.exports = function (iterator, fn, value, ENTRIES) {
  try {
    return ENTRIES ? fn(anObject(value)[0], value[1]) : fn(value);
  } catch (error) {
    iteratorClose(iterator, 'throw', error);
  }
};

},
137: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var isArray = require(123);

var $TypeError = TypeError;
// eslint-disable-next-line es/no-object-getownpropertydescriptor -- safe
var getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;

// Safari < 13 does not throw an error in this case
var SILENT_ON_NON_WRITABLE_LENGTH_SET = DESCRIPTORS && !function () {
  // makes no sense without proper strict mode support
  if (this !== undefined) return true;
  try {
    // eslint-disable-next-line es/no-object-defineproperty -- safe
    Object.defineProperty([], 'length', { writable: false }).length = 1;
  } catch (error) {
    return error instanceof TypeError;
  }
}();

module.exports = SILENT_ON_NON_WRITABLE_LENGTH_SET ? function (O, length) {
  if (isArray(O) && !getOwnPropertyDescriptor(O, 'length').writable) {
    throw new $TypeError('Cannot set read only .length');
  } return O.length = length;
} : function (O, length) {
  return O.length = length;
};

},
138: function (module, exports, require) {
'use strict';
var defineProperty = require(43).f;
var wellKnownSymbol = require(37);

var ITERATOR = wellKnownSymbol('iterator');
var SAFE_CLOSING = false;

try {
  var called = 0;
  var iteratorWithReturn = {
    next: function () {
      return { done: !!called++ };
    },
    'return': function () {
      SAFE_CLOSING = true;
    }
  };
  // eslint-disable-next-line unicorn/no-immediate-mutation -- ES3 syntax limitation
  iteratorWithReturn[ITERATOR] = function () {
    return this;
  };
  // eslint-disable-next-line es/no-array-from, no-throw-literal -- required for testing
  Array.from(iteratorWithReturn, function () { throw 2; });
} catch (error) { /* empty */ }

module.exports = function (exec, SKIP_CLOSING) {
  try {
    if (!SKIP_CLOSING && !SAFE_CLOSING) return false;
  } catch (error) { return false; } // workaround of old WebKit + `eval` bug
  var ITERATION_SUPPORT = false;
  var NEXT_REREAD = false;
  var STEP_ERRORS_CLOSING = false;
  var object = {};
  // V8 ~ Chrome < 65, Firefox < 60, Safari < 11 and ChakraCore read `next` on each step instead of once.
  // It also covers ChakraCore and Firefox < 45 calling `@@iterator` of a primitive with its wrapper object:
  // a direct check of that needs a temporary method on a built-in prototype, which deoptimizes the prototype
  try {
    object[ITERATOR] = function () {
      var iterator = {
        next: function () {
          var done = ITERATION_SUPPORT;
          ITERATION_SUPPORT = true;
          iterator.next = function () {
            NEXT_REREAD = true;
            return { done: true };
          };
          return { done: done, value: [{}, {}] };
        }
      };
      return iterator;
    };
    exec(object);
  } catch (error) { /* empty */ }
  // V8 ~ Chrome 51-53 and Rhino, and for some consumers modern V8 and Hermes,
  // incorrectly close the iterator on errors from IteratorStepValue
  // https://github.com/mozilla/rhino/issues/2627
  if (ITERATION_SUPPORT) try {
    object[ITERATOR] = function () {
      return {
        next: function () {
          // eslint-disable-next-line no-throw-literal -- required for testing
          return defineProperty({}, 'value', { get: function () { throw 1; } });
        },
        'return': function () {
          STEP_ERRORS_CLOSING = true;
        }
      };
    };
    exec(object);
  } catch (error) { /* empty */ }
  return ITERATION_SUPPORT && !NEXT_REREAD && !STEP_ERRORS_CLOSING;
};

},
139: function (module, exports, require) {
'use strict';
var fails = require(5);
var getOwnPropertyDescriptor = require(3).f;
var WEBKIT_VERSION = require(140);

// Safari 14 / iOS 14 JSC can accept primitive iterator results after warming up.
// Both Array.from and %TypedArray%.from use the affected for-of implementation.
// Exclude Blink's frozen AppleWebKit/537.36 UA, then detect the older JSC
// generation by its shared throwing caller / arguments accessor.
// Safari 15+ and Bun have separate accessors. Read descriptors without invoking them.
module.exports = WEBKIT_VERSION > 537 && !fails(function () {
  var prototype = Function.prototype;
  var caller = getOwnPropertyDescriptor(prototype, 'caller');
  var args = getOwnPropertyDescriptor(prototype, 'arguments');
  return !caller || !args || typeof caller.get != 'function' || caller.get !== args.get;
});

},
140: function (module, exports, require) {
'use strict';
var userAgent = require(30);

var webkit = !/Ladybird\//.test(userAgent) && userAgent.match(/AppleWebKit\/(\d+)\./);

module.exports = !!webkit && +webkit[1];

},
141: function (module, exports, require) {
'use strict';
var $ = require(1);
var $includes = require(59).includes;
var fails = require(5);
var addToUnscopables = require(117);

var FORCED = fails(function () {
  // FF99-101 bug
  // eslint-disable-next-line no-useless-call -- keep SWC from rewriting `Array(1)` to `[,]`, which hides the Firefox bug
  return !Array.call(null, 1).includes()
    // Safari 26.4- bug
    // eslint-disable-next-line no-sparse-arrays, es/no-array-prototype-includes -- detection
    || [, 1].includes(undefined, 1)
    // Third-party shims (e.g. `array-includes`) convert `fromIndex` on an empty array
    // eslint-disable-next-line no-throw-literal, es/no-array-prototype-includes, unicorn/no-unnecessary-boolean-comparison -- expect false
    || [].includes(0, { valueOf: function () { throw 1; } }) !== false;
});

// `Array.prototype.includes` method
// https://tc39.es/ecma262/#sec-array.prototype.includes
$({ target: 'Array', proto: true, forced: FORCED }, {
  includes: function includes(el /* , fromIndex = 0 */) {
    return $includes(this, el, arguments.length > 1 ? arguments[1] : undefined);
  }
});

// https://tc39.es/ecma262/#sec-array.prototype-%symbol.unscopables%
addToUnscopables('includes');

},
142: function (module, exports, require) {
'use strict';
var toIndexedObject = require(10);
var lengthOfArrayLike = require(64);
var addToUnscopables = require(117);
var Iterators = require(111);
var InternalStateModule = require(50);
var defineProperty = require(43).f;
var defineIterator = require(143);
var createIterResultObject = require(146);
var IS_PURE = require(26);
var DESCRIPTORS = require(4);

var ARRAY_ITERATOR = 'Array Iterator';
var setInternalState = InternalStateModule.set;
var getInternalState = InternalStateModule.getterFor(ARRAY_ITERATOR);

// `Array.prototype.entries` method
// https://tc39.es/ecma262/#sec-array.prototype.entries
// `Array.prototype.keys` method
// https://tc39.es/ecma262/#sec-array.prototype.keys
// `Array.prototype.values` method
// https://tc39.es/ecma262/#sec-array.prototype.values
// `Array.prototype[@@iterator]` method
// https://tc39.es/ecma262/#sec-array.prototype-%symbol.iterator%
// `CreateArrayIterator` internal method
// https://tc39.es/ecma262/#sec-createarrayiterator
module.exports = defineIterator(Array, 'Array', function (iterated, kind) {
  setInternalState(this, {
    type: ARRAY_ITERATOR,
    target: toIndexedObject(iterated), // target
    index: 0,                          // next index
    kind: kind                         // kind
  });
// `%ArrayIteratorPrototype%.next` method
// https://tc39.es/ecma262/#sec-%arrayiteratorprototype%.next
}, function next() {
  var state = getInternalState(this);
  var target = state.target;
  var index = state.index;
  if (!target || index >= lengthOfArrayLike(target)) {
    state.target = null;
    return createIterResultObject(undefined, true);
  }
  state.index = index + 1;
  switch (state.kind) {
    case 'keys': return createIterResultObject(index, false);
    case 'values': return createIterResultObject(target[index], false);
  } return createIterResultObject([index, target[index]], false);
}, 'values');

var values = Iterators.Array;

// https://tc39.es/ecma262/#sec-array.prototype-%symbol.unscopables%
addToUnscopables('keys');
addToUnscopables('values');
addToUnscopables('entries');

// V8 ~ Chrome 45- bug
if (!IS_PURE && DESCRIPTORS && values.name !== 'values') try {
  defineProperty(values, 'name', { value: 'values' });
} catch (error) { /* empty */ }

},
143: function (module, exports, require) {
'use strict';
var $ = require(1);
var call = require(6);
var IS_PURE = require(26);
var FunctionName = require(48);
var isCallable = require(13);
var createIteratorConstructor = require(144);
var getPrototypeOf = require(101);
var setPrototypeOf = require(88);
var setToStringTag = require(84);
var defineProperty = require(43).f;
var defineBuiltIn = require(46);
var wellKnownSymbol = require(37);
var Iterators = require(111);
var IteratorsCore = require(145);

var PROPER_FUNCTION_NAME = FunctionName.PROPER;
var CONFIGURABLE_FUNCTION_NAME = FunctionName.CONFIGURABLE;
var IteratorPrototype = IteratorsCore.IteratorPrototype;
var BUGGY_SAFARI_ITERATORS = IteratorsCore.BUGGY_SAFARI_ITERATORS;
var ITERATOR = wellKnownSymbol('iterator');
var KEYS = 'keys';
var VALUES = 'values';
var ENTRIES = 'entries';

var returnThis = function () { return this; };

module.exports = function (Iterable, NAME, IteratorConstructor, next, DEFAULT, IS_SET, FORCED) {
  createIteratorConstructor(IteratorConstructor, NAME, next);

  var getIterationMethod = function (KIND) {
    if (KIND === DEFAULT && defaultIterator) return defaultIterator;
    if (!BUGGY_SAFARI_ITERATORS && KIND && KIND in IterablePrototype) return IterablePrototype[KIND];

    switch (KIND) {
      case KEYS: return function keys() { return new IteratorConstructor(this, KIND); };
      case VALUES: return function values() { return new IteratorConstructor(this, KIND); };
      case ENTRIES: return function entries() { return new IteratorConstructor(this, KIND); };
    }

    return function () { return new IteratorConstructor(this); };
  };

  var TO_STRING_TAG = NAME + ' Iterator';
  var INCORRECT_VALUES_NAME = false;
  var IterablePrototype = Iterable.prototype;
  var nativeIterator = IterablePrototype[ITERATOR]
    || IterablePrototype['@@iterator']
    || DEFAULT && IterablePrototype[DEFAULT];
  var defaultIterator = !BUGGY_SAFARI_ITERATORS && nativeIterator || getIterationMethod(DEFAULT);
  var anyNativeIterator = NAME === 'Array' ? IterablePrototype.entries || nativeIterator : nativeIterator;
  var CurrentIteratorPrototype, methods, KEY;

  // fix native
  if (anyNativeIterator) {
    CurrentIteratorPrototype = getPrototypeOf(anyNativeIterator.call(new Iterable()));
    if (CurrentIteratorPrototype !== Object.prototype && CurrentIteratorPrototype.next) {
      if (!IS_PURE && getPrototypeOf(CurrentIteratorPrototype) !== IteratorPrototype) {
        if (setPrototypeOf) {
          setPrototypeOf(CurrentIteratorPrototype, IteratorPrototype);
        } else if (!isCallable(CurrentIteratorPrototype[ITERATOR])) {
          defineBuiltIn(CurrentIteratorPrototype, ITERATOR, returnThis);
        }
      }
      // Set @@toStringTag to native iterators
      setToStringTag(CurrentIteratorPrototype, TO_STRING_TAG, true, true);
      if (IS_PURE) Iterators[TO_STRING_TAG] = returnThis;
    }
  }

  // fix Array.prototype.{ values, @@iterator }.name in V8 / FF
  if (PROPER_FUNCTION_NAME && DEFAULT === VALUES && nativeIterator && nativeIterator.name !== VALUES) {
    if (!IS_PURE && CONFIGURABLE_FUNCTION_NAME) {
      try {
        defineProperty(nativeIterator, 'name', { value: VALUES });
      } catch (error) { /* empty */ }
    }
    if (IS_PURE || nativeIterator.name !== VALUES) {
      INCORRECT_VALUES_NAME = true;
      defaultIterator = function values() { return call(nativeIterator, this); };
    }
  }

  // export additional methods
  if (DEFAULT) {
    methods = {
      values: getIterationMethod(VALUES),
      keys: IS_SET ? defaultIterator : getIterationMethod(KEYS),
      entries: getIterationMethod(ENTRIES)
    };
    if (FORCED) for (KEY in methods) {
      if (BUGGY_SAFARI_ITERATORS || INCORRECT_VALUES_NAME || !(KEY in IterablePrototype)) {
        defineBuiltIn(IterablePrototype, KEY, methods[KEY]);
      }
    } else $({ target: NAME, proto: true, forced: BUGGY_SAFARI_ITERATORS || INCORRECT_VALUES_NAME }, methods);
  }

  // define iterator
  if ((!IS_PURE || FORCED) && IterablePrototype[ITERATOR] !== defaultIterator) {
    defineBuiltIn(IterablePrototype, ITERATOR, defaultIterator, { name: DEFAULT });
  }
  Iterators[NAME] = defaultIterator;

  return methods;
};

},
144: function (module, exports, require) {
'use strict';
var IteratorPrototype = require(145).IteratorPrototype;
var create = require(103);
var createPropertyDescriptor = require(9);
var makeBuiltIn = require(47);
var setToStringTag = require(84);
var Iterators = require(111);

var returnThis = function () { return this; };

module.exports = function (IteratorConstructor, NAME, next, ENUMERABLE_NEXT, TO_STRING_TAG) {
  TO_STRING_TAG = TO_STRING_TAG || NAME + ' Iterator';
  IteratorConstructor.prototype = create(IteratorPrototype, {
    next: createPropertyDescriptor(+!ENUMERABLE_NEXT, makeBuiltIn(next, 'next'))
  });
  setToStringTag(IteratorConstructor, TO_STRING_TAG, false, true);
  Iterators[TO_STRING_TAG] = returnThis;
  return IteratorConstructor;
};

},
145: function (module, exports, require) {
'use strict';
var fails = require(5);
var isCallable = require(13);
var isObject = require(12);
var create = require(103);
var getPrototypeOf = require(101);
var defineBuiltIn = require(46);
var wellKnownSymbol = require(37);
var IS_PURE = require(26);

var ITERATOR = wellKnownSymbol('iterator');
var BUGGY_SAFARI_ITERATORS = false;

// `%IteratorPrototype%` object
// https://tc39.es/ecma262/#sec-%iterator.prototype%-object
var IteratorPrototype, PrototypeOfArrayIteratorPrototype, arrayIterator;

/* eslint-disable es/no-array-prototype-keys -- safe */
if ([].keys) {
  arrayIterator = [].keys();
  // Safari 8 has buggy iterators w/o `next`
  if (!('next' in arrayIterator)) BUGGY_SAFARI_ITERATORS = true;
  else {
    PrototypeOfArrayIteratorPrototype = getPrototypeOf(getPrototypeOf(arrayIterator));
    if (PrototypeOfArrayIteratorPrototype !== Object.prototype) IteratorPrototype = PrototypeOfArrayIteratorPrototype;
  }
}

var NEW_ITERATOR_PROTOTYPE = !isObject(IteratorPrototype) || fails(function () {
  var test = {};
  // FF44- legacy iterators case
  return IteratorPrototype[ITERATOR].call(test) !== test;
});

if (NEW_ITERATOR_PROTOTYPE) IteratorPrototype = {};
else if (IS_PURE) IteratorPrototype = create(IteratorPrototype);

// `%IteratorPrototype%[@@iterator]()` method
// https://tc39.es/ecma262/#sec-iterator.prototype-%symbol.iterator%
if (!isCallable(IteratorPrototype[ITERATOR])) {
  defineBuiltIn(IteratorPrototype, ITERATOR, function () {
    return this;
  });
}

module.exports = {
  IteratorPrototype: IteratorPrototype,
  BUGGY_SAFARI_ITERATORS: BUGGY_SAFARI_ITERATORS
};

},
146: function (module, exports, require) {
'use strict';
// `CreateIterResultObject` abstract operation
// https://tc39.es/ecma262/#sec-createiterresultobject
module.exports = function (value, done) {
  return { value: value, done: done };
};

},
147: function (module, exports, require) {
'use strict';
var $ = require(1);
var hasIndex = require(60);
var createProperty = require(125);
var isArray = require(123);
var uncurryThis = require(17);
var aCallable = require(34);
var toObject = require(11);
var lengthOfArrayLike = require(64);
var deletePropertyOrThrow = require(148);
var toString = require(69);
var fails = require(5);
var DESCRIPTORS = require(4);
var internalSort = require(149);
var arrayMethodIsStrict = require(151);
var FF = require(152);
var IE_OR_EDGE = require(153);
var V8 = require(29);
var WEBKIT = require(140);

// eslint-disable-next-line es/no-object-defineproperty -- safe
var defineProperty = Object.defineProperty;
var test = [];
var nativeSort = uncurryThis(test.sort);

// IE8-
var FAILS_ON_UNDEFINED = fails(function () {
  test.sort(undefined);
});
// V8 bug
var FAILS_ON_NULL = fails(function () {
  test.sort(null);
});
// Old WebKit
var STRICT_METHOD = arrayMethodIsStrict('sort');

var STABLE_SORT = !fails(function () {
  // feature detection can be too slow, so check engines versions
  if (V8) return V8 < 70;
  if (FF && FF > 3) return;
  if (IE_OR_EDGE) return true;
  if (WEBKIT) return WEBKIT < 603;

  var result = '';
  var code, chr, value, index;

  // generate an array with more 512 elements (Chakra and old V8 fails only in this case)
  for (code = 65; code < 76; code++) {
    chr = String.fromCharCode(code);

    switch (code) {
      case 66: case 69: case 70: case 72: value = 3; break;
      case 68: case 71: value = 4; break;
      default: value = 2;
    }

    for (index = 0; index < 47; index++) {
      test.push({ k: chr + index, v: value });
    }
  }

  test.sort(function (a, b) { return b.v - a.v; });

  for (index = 0; index < test.length; index++) {
    chr = test[index].k.charAt(0);
    if (result.charAt(result.length - 1) !== chr) result += chr;
  }

  return result !== 'DGBEFHACIJK';
});

// https://github.com/tc39/ecma262/pull/4103
// Firefox < 52 (in 46 - 51 with a non-numeric comparator; in 15 unconditionally),
// Ladybird < 2026.48.0, Hermes and Rhino access index 0 for length 1
var ACCESSES_SINGLE_ELEMENT = STABLE_SORT && DESCRIPTORS && fails(function () {
  var noop = function () { return 0; };
  // eslint-disable-next-line no-throw-literal -- needed for testing
  var descriptor = { get: function () { throw 1; } };
  var array = defineProperty([0], 0, descriptor);
  var object = defineProperty({ length: 1 }, 0, descriptor);
  nativeSort(array);
  nativeSort(array, noop);
  nativeSort(object);
  nativeSort(object, noop);
});

var FORCED = FAILS_ON_UNDEFINED || !FAILS_ON_NULL || !STRICT_METHOD || !STABLE_SORT || ACCESSES_SINGLE_ELEMENT;

var getSortCompare = function (comparefn) {
  return function (x, y) {
    if (y === undefined) return -1;
    if (x === undefined) return 1;
    if (comparefn !== undefined) return +comparefn(x, y) || 0;
    var xString = toString(x);
    var yString = toString(y);
    return xString === yString ? 0 : xString > yString ? 1 : -1;
  };
};

// `Array.prototype.sort` method
// https://tc39.es/ecma262/#sec-array.prototype.sort
$({ target: 'Array', proto: true, forced: FORCED }, {
  sort: function sort(comparefn) {
    if (comparefn !== undefined) aCallable(comparefn);

    var array = toObject(this);

    var arrayLength;
    if (!STABLE_SORT || ACCESSES_SINGLE_ELEMENT) {
      arrayLength = lengthOfArrayLike(array);
      // https://github.com/tc39/ecma262/pull/4103
      if (arrayLength < 2) return array;
    }

    if (STABLE_SORT && (!ACCESSES_SINGLE_ELEMENT || isArray(array))) {
      return comparefn === undefined ? nativeSort(array) : nativeSort(array, comparefn);
    }

    var items = [];
    var itemsLength = 0;
    var index, element;

    for (index = 0; index < arrayLength; index++) {
      if (hasIndex(array, index)) {
        element = array[index];
        // avoid prototype index accessors on the scratch array while keeping packed writes in the common case
        if (hasIndex(items, itemsLength)) createProperty(items, itemsLength, element);
        else items[itemsLength] = element;
        itemsLength++;
      }
    }

    // Safari 5.1 does not update array `length` on `Object.defineProperty`
    items.length = itemsLength;

    internalSort(items, getSortCompare(comparefn));

    index = 0;

    while (index < itemsLength) array[index] = items[index++];
    while (index < arrayLength) deletePropertyOrThrow(array, index++);

    return array;
  }
});

},
148: function (module, exports, require) {
'use strict';
var tryToString = require(35);

var $TypeError = TypeError;

module.exports = function (O, P) {
  if (!delete O[P]) throw new $TypeError('Cannot delete property ' + tryToString(P) + ' of ' + tryToString(O));
};

},
149: function (module, exports, require) {
'use strict';
var arraySlice = require(150);

var floor = Math.floor;

// Keep increments out of subscripting to avoid a Safari 5.1 DFG JIT bug.
var sortRange = function (array, comparefn, buffer, start, end) {
  var length = end - start;
  var i, j, element, middle;
  if (length < 8) {
    // insertion sort
    for (i = start + 1; i < end; i++) {
      element = array[i];
      j = i;
      while (j > start && comparefn(array[j - 1], element) > 0) {
        array[j] = array[j - 1];
        j--;
      }
      if (j !== i) array[j] = element;
    }
  } else {
    // merge sort
    length = floor(length / 2);
    middle = start + length;
    sortRange(array, comparefn, buffer, start, middle);
    sortRange(array, comparefn, buffer, middle, end);

    // Only the left half needs a copy. Once it is exhausted the rest is already in place.
    for (i = 0; i < length; i++) buffer[i] = array[start + i];
    i = 0;
    j = middle;
    while (i < length) {
      if (j === end || comparefn(buffer[i], array[j]) <= 0) {
        array[start] = buffer[i];
        i++;
      } else {
        array[start] = array[j];
        j++;
      }
      start++;
    }
  }
};

// Both the private list and the reusable buffer must have own elements before the first comparison.
module.exports = function (array, comparefn) {
  var length = array.length;
  var buffer = length < 8 ? undefined : arraySlice(array, 0, floor(length / 2));
  sortRange(array, comparefn, buffer, 0, length);
  return array;
};

},
150: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var createPropertyDescriptor = require(9);

var $Array = Array;
// eslint-disable-next-line es/no-object-defineproperty -- guarded by DESCRIPTORS
var defineProperty = Object.defineProperty;

// Dense internal lists with normalized bounds. Avoid Array species and inherited index setters.
module.exports = function (list, start, end) {
  var k = start || 0;
  var fin = end === undefined ? list.length : end;
  var result = new $Array(fin > k ? fin - k : 0);
  for (var n = 0; k < fin; k++, n++) {
    var value = list[k];
    if (DESCRIPTORS && n in result) defineProperty(result, n, createPropertyDescriptor(0, value));
    else result[n] = value;
  }
  return result;
};

},
151: function (module, exports, require) {
'use strict';
var fails = require(5);

module.exports = function (METHOD_NAME, argument) {
  var method = [][METHOD_NAME];
  return !!method && fails(function () {
    // eslint-disable-next-line no-useless-call -- required for testing
    method.call(null, argument || function () { return 1; }, 1);
  });
};

},
152: function (module, exports, require) {
'use strict';
var userAgent = require(30);

var firefox = userAgent.match(/firefox\/(\d+)/i);

module.exports = !!firefox && +firefox[1];

},
153: function (module, exports, require) {
'use strict';
var UA = require(30);

module.exports = /MSIE|Trident/.test(UA);

},
154: function (module, exports, require) {
'use strict';
var $ = require(1);
var lengthOfArrayLike = require(64);
var toIndexedObject = require(10);
var createProperty = require(125);
var addToUnscopables = require(117);

var $Array = Array;

// `Array.prototype.toReversed` method
// https://tc39.es/ecma262/#sec-array.prototype.toreversed
$({ target: 'Array', proto: true }, {
  toReversed: function toReversed() {
    var O = toIndexedObject(this);
    var len = lengthOfArrayLike(O);
    var A = new $Array(len);
    var k = 0;
    for (; k < len; k++) createProperty(A, k, O[len - k - 1]);
    return A;
  }
});

addToUnscopables('toReversed');

},
155: function (module, exports, require) {
'use strict';
var $ = require(1);
var call = require(6);
var aCallable = require(34);
var isArray = require(123);
var isCallable = require(13);
var toIndexedObject = require(10);
var lengthOfArrayLike = require(64);
var createProperty = require(125);
var getBuiltInPrototypeMethod = require(156);
var addToUnscopables = require(117);
var IS_CLOUDFLARE_OR_GAS = require(132);
var V8_VERSION = require(29);

var $Array = Array;
// eslint-disable-next-line es/no-array-prototype-tosorted -- safe
var nativeToSorted = $Array.prototype.toSorted;
var sort = getBuiltInPrototypeMethod('Array', 'sort');
// V8 >= 10.6 uses `SetProperty` instead of `CreateDataPropertyOrThrow` for length 1 (and lengths above `kMaxFastArrayLength`).
// Probing with an indexed accessor on `Array.prototype` or `Object.prototype` invalidates V8's `NoElements` protector.
// https://issues.chromium.org/issues/572892457
var FORCED = (V8_VERSION ? V8_VERSION >= 106 : IS_CLOUDFLARE_OR_GAS) && isCallable(nativeToSorted);

// `Array.prototype.toSorted` method
// https://tc39.es/ecma262/#sec-array.prototype.tosorted
$({ target: 'Array', proto: true, forced: FORCED }, {
  toSorted: function toSorted(compareFn) {
    if (compareFn !== undefined) aCallable(compareFn);
    var O = toIndexedObject(this);
    var length = lengthOfArrayLike(O);
    if (length === 0) return [];
    if (length === 1) return [O[0]];
    if (FORCED && isArray(O)) return call(nativeToSorted, O, compareFn);
    var A = new $Array(length);
    var index = 0;
    for (; index < length; index++) createProperty(A, index, O[index]);
    return call(sort, A, compareFn);
  }
});

addToUnscopables('toSorted');

},
156: function (module, exports, require) {
'use strict';
var globalThis = require(2);

module.exports = function (CONSTRUCTOR, METHOD) {
  var Constructor = globalThis[CONSTRUCTOR];
  var Prototype = Constructor && Constructor.prototype;
  return Prototype && Prototype[METHOD];
};

},
157: function (module, exports, require) {
'use strict';
var $ = require(1);
var apply = require(86);
var addToUnscopables = require(117);
var doesNotExceedSafeInteger = require(124);
var hasOwn = require(23);
var isArray = require(123);
var lengthOfArrayLike = require(64);
var toAbsoluteIndex = require(61);
var toIndexedObject = require(10);
var toIntegerOrInfinity = require(62);
var createProperty = require(125);
var createSpliceTestObject = require(158);

var $Array = Array;
var max = Math.max;
var min = Math.min;
var nativeToSpliced;
var NATIVE_WITH_FEW_ITEMS;

var throwsOn = function (O, args, ErrorConstructor) {
  try {
    apply(nativeToSpliced, O, args);
  } catch (error) { return error instanceof ErrorConstructor; }
};

// V8 since Chrome 110 and Hermes < 260318099.0.0 round the new length.
// Safari 16 - 18.6 and Bun < 1.2.12 also round source indices.
// https://issues.chromium.org/issues/587994321
// https://github.com/meta/hermes/commit/b915c736ce7b873c8312f5eb2679e5cf6acf19c1
// https://github.com/WebKit/WebKit/commit/c52c8eeff4dce2712b1420f2b1f6d83a7183aa69
var FORCED = function () {
  // eslint-disable-next-line es/no-array-prototype-tospliced -- feature detection
  var method = [].toSpliced;
  if (typeof method != 'function') return true;
  var O = createSpliceTestObject(method, 0);
  // eslint-disable-next-line no-sparse-arrays -- Hermes 0.13 repeats the preceding element for a hole
  var sparse = [1, , 2];
  // eslint-disable-next-line es/no-object-setprototypeof -- keep an inherited index from masking the hole
  if (1 in sparse) Object.setPrototypeOf(sparse, null);
  var copy = method.call(sparse);
  if (!hasOwn(copy, 1) || copy[1] !== undefined) return true;
  nativeToSpliced = method;
  var from = O.length - 2;
  O[from] = 1;
  O[from + 1] = 2;
  var result = method.call(O, 0, from, 0, 0, 0, 0);
  // At exactly the limit ArrayCreate throws RangeError. Safari < 27.3 and Bun < 1.4.3 throw TypeError.
  // https://bugs.webkit.org/show_bug.cgi?id=320830
  NATIVE_WITH_FEW_ITEMS = result[4] === 1 && result[5] === 2 && throwsOn(O, [], RangeError) && throwsOn(O, [-1, 0, 0], TypeError);
  return !NATIVE_WITH_FEW_ITEMS || result.length !== 6 || !throwsOn(O, [-1, 1, 0, 0], TypeError);
};

// `Array.prototype.toSpliced` method
// https://tc39.es/ecma262/#sec-array.prototype.tospliced
$({ target: 'Array', proto: true, forced: FORCED }, {
  toSpliced: function toSpliced(start, deleteCount /* , ...items */) {
    // An array proxy can still report a length above 2^32 - 1.
    if (NATIVE_WITH_FEW_ITEMS && (arguments.length < 4 || deleteCount === 0) || nativeToSpliced && isArray(this)) {
      return apply(nativeToSpliced, this, arguments);
    }
    var O = toIndexedObject(this);
    var len = lengthOfArrayLike(O);
    var actualStart = toAbsoluteIndex(start, len);
    var argumentsLength = arguments.length;
    var k = 0;
    var insertCount, actualDeleteCount, newLen, A;
    if (argumentsLength === 0) {
      insertCount = actualDeleteCount = 0;
    } else if (argumentsLength === 1) {
      insertCount = 0;
      actualDeleteCount = len - actualStart;
    } else {
      insertCount = argumentsLength - 2;
      actualDeleteCount = min(max(toIntegerOrInfinity(deleteCount), 0), len - actualStart);
    }
    // Subtract first to keep the length and the source indices exact.
    newLen = doesNotExceedSafeInteger(len - actualDeleteCount + insertCount);
    A = $Array(newLen);

    for (; k < actualStart; k++) createProperty(A, k, O[k]);
    for (; k < actualStart + insertCount; k++) createProperty(A, k, arguments[k - actualStart + 2]);
    for (; k < newLen; k++) createProperty(A, k, O[k - insertCount + actualDeleteCount]);

    return A;
  }
});

addToUnscopables('toSpliced');

},
158: function (module, exports, require) {
'use strict';
var call = require(6);
var defineProperty = require(43).f;

var stop = function () { throw new Error('Unexpected index access'); };
var guard = { get: stop, set: stop };

module.exports = function (method, start) {
  // Reject shims that copy skipped indices before trying a large length.
  var O = {};
  var length = 2;
  var reads = 0;
  O[1] = O;
  defineProperty(O, 'length', {
    get: function () { reads++; return length; },
    set: function (value) { length = value; }
  });
  defineProperty(O, 0, guard);
  var result = call(method, O, start, 1);
  if (reads !== 1 || length !== 2 - start || result.length !== 1 || result[0] !== O) stop();
  length = 0x1FFFFFFFFFFFFF;
  return defineProperty(O, length - 3, guard);
};

},
159: function (module, exports, require) {
'use strict';
// this method was added to unscopables after implementation
// in popular engines, so it's moved to a separate module
var addToUnscopables = require(117);

// https://tc39.es/ecma262/#sec-array.prototype-%symbol.unscopables%
addToUnscopables('flat');

},
160: function (module, exports, require) {
'use strict';
// this method was added to unscopables after implementation
// in popular engines, so it's moved to a separate module
var addToUnscopables = require(117);

// https://tc39.es/ecma262/#sec-array.prototype-%symbol.unscopables%
addToUnscopables('flatMap');

},
161: function (module, exports, require) {
'use strict';
var $ = require(1);
var lengthOfArrayLike = require(64);
var toIntegerOrInfinity = require(62);
var toIndexedObject = require(10);
var createProperty = require(125);

var $Array = Array;
var $RangeError = RangeError;

// Firefox bug
var INCORRECT_EXCEPTION_ON_COERCION_FAIL = (function () {
  try {
    // eslint-disable-next-line es/no-array-prototype-with, no-throw-literal, unicorn/no-unused-builtin-method-return -- needed for testing
    []['with']({ valueOf: function () { throw 4; } }, null);
  } catch (error) {
    return error !== 4;
  }
})();

// `Array.prototype.with` method
// https://tc39.es/ecma262/#sec-array.prototype.with
$({ target: 'Array', proto: true, forced: INCORRECT_EXCEPTION_ON_COERCION_FAIL }, {
  'with': function (index, value) {
    var O = toIndexedObject(this);
    var len = lengthOfArrayLike(O);
    var relativeIndex = toIntegerOrInfinity(index);
    var actualIndex = relativeIndex < 0 ? len + relativeIndex : relativeIndex;
    if (actualIndex >= len || actualIndex < 0) throw new $RangeError('Incorrect index');
    var A = new $Array(len);
    var k = 0;
    for (; k < len; k++) createProperty(A, k, k === actualIndex ? value : O[k]);
    return A;
  }
});

},
162: function (module, exports, require) {
'use strict';
var isCallable = require(13);
var isObject = require(12);
var definePropertyModule = require(43);
var isPrototypeOf = require(24);
var wellKnownSymbol = require(37);
var makeBuiltIn = require(47);

var HAS_INSTANCE = wellKnownSymbol('hasInstance');
var FunctionPrototype = Function.prototype;

// `Function.prototype[@@hasInstance]` method
// https://tc39.es/ecma262/#sec-function.prototype-%symbol.hasinstance%
if (!(HAS_INSTANCE in FunctionPrototype)) {
  definePropertyModule.f(FunctionPrototype, HAS_INSTANCE, { value: makeBuiltIn(function (O) {
    if (!isCallable(this) || !isObject(O)) return false;
    var P = this.prototype;
    return isObject(P) ? isPrototypeOf(P, O) : O instanceof this;
  }, HAS_INSTANCE) });
}

},
163: function (module, exports, require) {
'use strict';
var $ = require(1);
var globalThis = require(2);

// `globalThis` object
// https://tc39.es/ecma262/#sec-globalthis
$({ global: true, forced: globalThis.globalThis !== globalThis }, {
  globalThis: globalThis
});

},
164: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var setToStringTag = require(84);

// JSON[@@toStringTag] property
// https://tc39.es/ecma262/#sec-json-%symbol.tostringtag%
setToStringTag(globalThis.JSON, 'JSON', true);

},
165: function (module, exports, require) {
'use strict';
var setToStringTag = require(84);

// Math[@@toStringTag] property
// https://tc39.es/ecma262/#sec-math-%symbol.tostringtag%
setToStringTag(Math, 'Math', true);

},
166: function (module, exports, require) {
'use strict';
var $ = require(1);
var $entries = require(167).entries;
var objectEnumerationBug = require(169);

// `Object.entries` method
// https://tc39.es/ecma262/#sec-object.entries
$({ target: 'Object', stat: true, forced: objectEnumerationBug('entries') }, {
  entries: function entries(O) {
    return $entries(O);
  }
});

},
167: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var V8_NAMES_ORDER_BUG = require(56);
var IE_NULL_PROTOTYPE_BUG = require(168);
var uncurryThis = require(17);
var getOwnPropertyDescriptorModule = require(3);
var getOwnPropertyNamesModule = require(57);
var objectKeys = require(105);
var objectGetPrototypeOf = require(101);
var toIndexedObject = require(10);

var push = uncurryThis([].push);

// `Object.{ entries, values }` methods implementation
var createMethod = function (TO_ENTRIES) {
  return function (it) {
    var O = toIndexedObject(it);
    var IE_WORKAROUND = IE_NULL_PROTOTYPE_BUG && objectGetPrototypeOf(O) === null;
    var keys = DESCRIPTORS && !V8_NAMES_ORDER_BUG ? getOwnPropertyNamesModule.f(O) : objectKeys(O);
    var length = keys.length;
    var i = 0;
    var result = [];
    var key, descriptor;
    while (length > i) {
      key = keys[i++];
      descriptor = DESCRIPTORS && getOwnPropertyDescriptorModule.f(O, key);
      if (!DESCRIPTORS || (descriptor ? descriptor.enumerable : IE_WORKAROUND && key in O)) {
        push(result, TO_ENTRIES ? [key, O[key]] : O[key]);
      }
    }
    return result;
  };
};

module.exports = {
  // `Object.entries` method
  // https://tc39.es/ecma262/#sec-object.entries
  entries: createMethod(true),
  // `Object.values` method
  // https://tc39.es/ecma262/#sec-object.values
  values: createMethod(false)
};

},
168: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var fails = require(5);

// TODO: remove in core-js@4
// IE10 cannot get descriptors of integer keys on some null-prototype objects.
module.exports = DESCRIPTORS && fails(function () {
  // eslint-disable-next-line es/no-object-create -- required for testing
  var object = Object.create(null);
  object[2] = 2;
  // eslint-disable-next-line es/no-object-getownpropertydescriptor -- required for testing
  return !Object.getOwnPropertyDescriptor(object, 2);
});

},
169: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var fails = require(5);

// eslint-disable-next-line es/no-object-defineproperty -- required for testing
var defineProperty = Object.defineProperty;

// Rhino skips keys that become enumerable, and Edge can copy keys that become non-enumerable.
module.exports = function (METHOD_NAME) {
  var method = Object[METHOD_NAME];
  return !method || DESCRIPTORS && fails(function () {
    var read = '';
    var source = { a: 1, b: 2, c: 3 };
    defineProperty(source, 'b', { enumerable: false });
    defineProperty(source, 'a', { get: function () {
      defineProperty(source, 'b', { enumerable: true, get: function () { read += 'b'; } });
      defineProperty(source, 'c', { enumerable: false, get: function () { read += 'c'; } });
    } });
    if (METHOD_NAME === 'assign') method({}, source);
    else method(source);
    return read !== 'b';
  });
};

},
170: function (module, exports, require) {
'use strict';
var $ = require(1);
var iterate = require(107);
var createProperty = require(125);
var checkCorrectnessOfIteration = require(138);

// V8 and Rhino incorrectly close the iterator on errors from IteratorStepValue.
// https://issues.chromium.org/issues/585348296
// https://github.com/mozilla/rhino/issues/2627
var INCORRECT_ITERATION = !checkCorrectnessOfIteration(function (iterable) {
  // eslint-disable-next-line es/no-object-fromentries -- required for testing
  Object.fromEntries(iterable);
}, true);

// `Object.fromEntries` method
// https://tc39.es/ecma262/#sec-object.fromentries
$({ target: 'Object', stat: true, forced: INCORRECT_ITERATION }, {
  fromEntries: function fromEntries(iterable) {
    var obj = {};
    iterate(iterable, function (k, v) {
      createProperty(obj, k, v);
    }, { AS_ENTRIES: true });
    return obj;
  }
});

},
171: function (module, exports, require) {
'use strict';
var $ = require(1);
var DESCRIPTORS = require(4);
var ownKeys = require(55);
var toIndexedObject = require(10);
var getOwnPropertyDescriptorModule = require(3);
var createProperty = require(125);

// `Object.getOwnPropertyDescriptors` method
// https://tc39.es/ecma262/#sec-object.getownpropertydescriptors
$({ target: 'Object', stat: true, sham: !DESCRIPTORS }, {
  getOwnPropertyDescriptors: function getOwnPropertyDescriptors(object) {
    var O = toIndexedObject(object);
    var getOwnPropertyDescriptor = getOwnPropertyDescriptorModule.f;
    var keys = ownKeys(O);
    var result = {};
    var index = 0;
    var key, descriptor;
    while (keys.length > index) {
      descriptor = getOwnPropertyDescriptor(O, key = keys[index++]);
      if (descriptor !== undefined) createProperty(result, key, descriptor);
    }
    return result;
  }
});

},
172: function (module, exports, require) {
'use strict';
var $ = require(1);
var hasOwn = require(23);
var fails = require(5);

// Rhino 1.7.15-1.9.3 rejects primitive receivers
var FORCED = fails(function () {
  // eslint-disable-next-line es/no-object-hasown -- required for testing
  return !Object.hasOwn('a', 0);
});

// `Object.hasOwn` method
// https://tc39.es/ecma262/#sec-object.hasown
$({ target: 'Object', stat: true, forced: FORCED }, {
  hasOwn: hasOwn
});

},
173: function (module, exports, require) {
'use strict';
var TO_STRING_TAG_SUPPORT = require(130);
var defineBuiltIn = require(46);
var toString = require(174);

// `Object.prototype.toString` method
// https://tc39.es/ecma262/#sec-object.prototype.tostring
if (!TO_STRING_TAG_SUPPORT) {
  defineBuiltIn(Object.prototype, 'toString', toString, { unsafe: true });
}

},
174: function (module, exports, require) {
'use strict';
var TO_STRING_TAG_SUPPORT = require(130);
var classof = require(129);

// `Object.prototype.toString` method implementation
// https://tc39.es/ecma262/#sec-object.prototype.tostring
module.exports = TO_STRING_TAG_SUPPORT ? {}.toString : function toString() {
  return '[object ' + classof(this) + ']';
};

},
175: function (module, exports, require) {
'use strict';
var $ = require(1);
var $values = require(167).values;
var objectEnumerationBug = require(169);

// `Object.values` method
// https://tc39.es/ecma262/#sec-object.values
$({ target: 'Object', stat: true, forced: objectEnumerationBug('values') }, {
  values: function values(O) {
    return $values(O);
  }
});

},
176: function (module, exports, require) {
'use strict';
// TODO: Remove this module from `core-js@4` since it's split to modules listed below
require(177);
require(195);
require(197);
require(198);
require(199);
require(200);

},
177: function (module, exports, require) {
'use strict';
var $ = require(1);
var IS_PURE = require(26);
var IS_NODE = require(178);
var globalThis = require(2);
var path = require(73);
var call = require(6);
var defineBuiltIn = require(46);
var setPrototypeOf = require(88);
var setToStringTag = require(84);
var setSpecies = require(179);
var aCallable = require(34);
var isCallable = require(13);
var isObject = require(12);
var anInstance = require(180);
var speciesConstructor = require(181);
var task = require(183).set;
var microtask = require(186).enqueue;
var hostReportErrors = require(190);
var perform = require(191);
var Queue = require(187);
var InternalStateModule = require(50);
var NativePromiseConstructor = require(192);
var PromiseConstructorDetection = require(193);
var newPromiseCapabilityModule = require(194);

var PROMISE = 'Promise';
var FORCED_PROMISE_CONSTRUCTOR = PromiseConstructorDetection.CONSTRUCTOR;
var NATIVE_PROMISE_REJECTION_EVENT = PromiseConstructorDetection.REJECTION_EVENT;
var NATIVE_PROMISE_SUBCLASSING = PromiseConstructorDetection.SUBCLASSING;
var getInternalPromiseState = InternalStateModule.getterFor(PROMISE);
var setInternalState = InternalStateModule.set;
var NativePromisePrototype = NativePromiseConstructor && NativePromiseConstructor.prototype;
var PromiseConstructor = NativePromiseConstructor;
var PromisePrototype = NativePromisePrototype;
var TypeError = globalThis.TypeError;
var document = globalThis.document;
// A context can have `navigator` of NodeJS without its `process`, like a `vm` context
// or with its copy without the inherited `emit`
var process = IS_NODE && globalThis.process;
var NODE_EVENTS = process && isCallable(process.emit);
var newPromiseCapability = newPromiseCapabilityModule.f;
var newGenericPromiseCapability = newPromiseCapability;

var DISPATCH_EVENT = !!(document && document.createEvent && globalThis.dispatchEvent);
var UNHANDLED_REJECTION = 'unhandledrejection';
var REJECTION_HANDLED = 'rejectionhandled';
var PENDING = 0;
var FULFILLED = 1;
var REJECTED = 2;
var HANDLED = 1;
var UNHANDLED = 2;

var Internal, OwnPromiseCapability, PromiseWrapper, nativeThen;

// helpers
var isThenable = function (it) {
  var then;
  return isObject(it) && isCallable(then = it.then) ? then : false;
};

var callReaction = function (reaction, state) {
  var value = state.value;
  var ok = state.state === FULFILLED;
  var handler = ok ? reaction.ok : reaction.fail;
  var resolve = reaction.resolve;
  var reject = reaction.reject;
  var domain = reaction.domain;
  var result, then, exited;
  try {
    if (handler) {
      if (!ok) {
        if (state.rejection === UNHANDLED) onHandleUnhandled(state);
        state.rejection = HANDLED;
      }
      if (handler === true) result = value;
      else {
        if (domain) domain.enter();
        result = handler(value); // can throw
        if (domain) {
          domain.exit();
          exited = true;
        }
      }
      if (result === reaction.promise) {
        reject(new TypeError('Promise-chain cycle'));
      } else if (then = isThenable(result)) {
        call(then, result, resolve, reject);
      } else resolve(result);
    } else reject(value);
  } catch (error) {
    if (domain && !exited) domain.exit();
    reject(error);
  }
};

var notify = function (state, isReject) {
  if (state.notified) return;
  state.notified = true;
  microtask(function () {
    var reactions = state.reactions;
    var reaction;
    while (reaction = reactions.get()) {
      callReaction(reaction, state);
    }
    state.notified = false;
    if (isReject && !state.rejection) onUnhandled(state);
  });
};

var dispatchEvent = function (name, promise, reason) {
  var event, handler;
  if (DISPATCH_EVENT) {
    event = document.createEvent('Event');
    event.promise = promise;
    event.reason = reason;
    event.initEvent(name, false, true);
    globalThis.dispatchEvent(event);
  } else event = { promise: promise, reason: reason };
  if (!NATIVE_PROMISE_REJECTION_EVENT && (handler = globalThis['on' + name])) handler(event);
  else if (name === UNHANDLED_REJECTION) hostReportErrors('Unhandled promise rejection', reason);
};

var onUnhandled = function (state) {
  call(task, globalThis, function () {
    var promise = state.facade;
    var value = state.value;
    var IS_UNHANDLED = isUnhandled(state);
    var result;
    if (IS_UNHANDLED) {
      result = perform(function () {
        if (NODE_EVENTS) {
          process.emit('unhandledRejection', value, promise);
        } else dispatchEvent(UNHANDLED_REJECTION, promise, value);
      });
      // Browsers should not trigger `rejectionHandled` event if it was handled here, NodeJS - should
      state.rejection = NODE_EVENTS || isUnhandled(state) ? UNHANDLED : HANDLED;
      if (result.error) throw result.value;
    }
  });
};

var isUnhandled = function (state) {
  return state.rejection !== HANDLED && !state.parent;
};

var onHandleUnhandled = function (state) {
  call(task, globalThis, function () {
    var promise = state.facade;
    if (NODE_EVENTS) {
      process.emit('rejectionHandled', promise);
    } else dispatchEvent(REJECTION_HANDLED, promise, state.value);
  });
};

var bind = function (fn, state, unwrap) {
  return function (value) {
    fn(state, value, unwrap);
  };
};

var internalReject = function (state, value, unwrap) {
  if (state.done) return;
  state.done = true;
  if (unwrap) state = unwrap;
  state.value = value;
  state.state = REJECTED;
  notify(state, true);
};

var internalResolve = function (state, value, unwrap) {
  if (state.done) return;
  state.done = true;
  if (unwrap) state = unwrap;
  try {
    if (state.facade === value) throw new TypeError("Promise can't be resolved itself");
    var then = isThenable(value);
    if (then) {
      microtask(function () {
        var wrapper = { done: false };
        try {
          call(
            then,
            value,
            bind(internalResolve, wrapper, state),
            bind(internalReject, wrapper, state)
          );
        } catch (error) {
          internalReject(wrapper, error, state);
        }
      });
    } else {
      state.value = value;
      state.state = FULFILLED;
      notify(state, false);
    }
  } catch (error) {
    internalReject({ done: false }, error, state);
  }
};

// constructor polyfill
if (FORCED_PROMISE_CONSTRUCTOR) {
  // 25.4.3.1 Promise(executor)
  PromiseConstructor = function Promise(executor) {
    anInstance(this, PromisePrototype);
    aCallable(executor);
    call(Internal, this);
    var state = getInternalPromiseState(this);
    try {
      executor(bind(internalResolve, state), bind(internalReject, state));
    } catch (error) {
      internalReject(state, error);
    }
  };

  PromisePrototype = PromiseConstructor.prototype;

  // eslint-disable-next-line no-unused-vars -- required for `.length`
  Internal = function Promise(executor) {
    setInternalState(this, {
      type: PROMISE,
      done: false,
      notified: false,
      parent: false,
      reactions: new Queue(),
      rejection: false,
      state: PENDING,
      value: null
    });
  };

  // `Promise.prototype.then` method
  // https://tc39.es/ecma262/#sec-promise.prototype.then
  Internal.prototype = defineBuiltIn(PromisePrototype, 'then', function then(onFulfilled, onRejected) {
    var state = getInternalPromiseState(this);
    var reaction = newPromiseCapability(speciesConstructor(this, PromiseConstructor));
    state.parent = true;
    reaction.ok = isCallable(onFulfilled) ? onFulfilled : true;
    reaction.fail = isCallable(onRejected) && onRejected;
    reaction.domain = process ? process.domain : undefined;
    if (state.state === PENDING) state.reactions.add(reaction);
    else microtask(function () {
      callReaction(reaction, state);
    });
    return reaction.promise;
  });

  OwnPromiseCapability = function () {
    var promise = new Internal();
    var state = getInternalPromiseState(promise);
    this.promise = promise;
    this.resolve = bind(internalResolve, state);
    this.reject = bind(internalReject, state);
  };

  newPromiseCapabilityModule.f = newPromiseCapability = function (C) {
    return C === PromiseConstructor || C === PromiseWrapper
      ? new OwnPromiseCapability()
      : newGenericPromiseCapability(C);
  };

  if (!IS_PURE && isCallable(NativePromiseConstructor) && NativePromisePrototype !== Object.prototype) {
    nativeThen = NativePromisePrototype.then;

    if (!NATIVE_PROMISE_SUBCLASSING) {
      // make `Promise#then` return a polyfilled `Promise` for native promise-based APIs
      defineBuiltIn(NativePromisePrototype, 'then', function then(onFulfilled, onRejected) {
        var that = this;
        return new PromiseConstructor(function (resolve, reject) {
          call(nativeThen, that, resolve, reject);
        }).then(onFulfilled, onRejected);
      // https://github.com/zloirock/core-js/issues/640
      }, { unsafe: true });
    }

    // make `.constructor === Promise` work for native promise-based APIs
    try {
      delete NativePromisePrototype.constructor;
    } catch (error) { /* empty */ }

    // make `instanceof Promise` work for native promise-based APIs
    if (setPrototypeOf) {
      setPrototypeOf(NativePromisePrototype, PromisePrototype);
    }
  }
}

// `Promise` constructor
// https://tc39.es/ecma262/#sec-promise-executor
$({ global: true, constructor: true, wrap: true, forced: FORCED_PROMISE_CONSTRUCTOR }, {
  Promise: PromiseConstructor
});

PromiseWrapper = path.Promise;

setToStringTag(PromiseConstructor, PROMISE, false, true);
setSpecies(PROMISE);

},
178: function (module, exports, require) {
'use strict';
var ENVIRONMENT = require(31);

module.exports = ENVIRONMENT === 'NODE';

},
179: function (module, exports, require) {
'use strict';
var getBuiltIn = require(22);
var defineBuiltInAccessor = require(70);
var wellKnownSymbol = require(37);
var DESCRIPTORS = require(4);

var SPECIES = wellKnownSymbol('species');

module.exports = function (CONSTRUCTOR_NAME) {
  var Constructor = getBuiltIn(CONSTRUCTOR_NAME);

  if (DESCRIPTORS && Constructor && !Constructor[SPECIES]) {
    defineBuiltInAccessor(Constructor, SPECIES, {
      configurable: true,
      get: function () { return this; }
    });
  }
};

},
180: function (module, exports, require) {
'use strict';
var isPrototypeOf = require(24);

var $TypeError = TypeError;

module.exports = function (it, Prototype) {
  if (isPrototypeOf(Prototype, it)) return it;
  throw new $TypeError('Incorrect invocation');
};

},
181: function (module, exports, require) {
'use strict';
var anObject = require(45);
var aConstructor = require(182);
var isNullOrUndefined = require(15);
var wellKnownSymbol = require(37);

var SPECIES = wellKnownSymbol('species');

// `SpeciesConstructor` abstract operation
// https://tc39.es/ecma262/#sec-speciesconstructor
module.exports = function (O, defaultConstructor) {
  var C = anObject(O).constructor;
  var S;
  return C === undefined || isNullOrUndefined(S = anObject(C)[SPECIES]) ? defaultConstructor : aConstructor(S);
};

},
182: function (module, exports, require) {
'use strict';
var isConstructor = require(128);
var tryToString = require(35);

var $TypeError = TypeError;

// `Assert: IsConstructor(argument) is true`
module.exports = function (argument) {
  if (isConstructor(argument)) return argument;
  throw new $TypeError(tryToString(argument) + ' is not a constructor');
};

},
183: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var apply = require(86);
var bind = require(108);
var isCallable = require(13);
var hasOwn = require(23);
var fails = require(5);
var html = require(106);
var arraySlice = require(150);
var createElement = require(41);
var validateArgumentsLength = require(184);
var IS_IOS = require(185);
var IS_NODE = require(178);

var set = globalThis.setImmediate;
var clear = globalThis.clearImmediate;
// A context can have `navigator` of NodeJS without its `process`, like a `vm` context
var process = IS_NODE && globalThis.process;
var Dispatch = globalThis.Dispatch;
var Function = globalThis.Function;
var MessageChannel = globalThis.MessageChannel;
var String = globalThis.String;
var counter = 0;
var queue = {};
var ONREADYSTATECHANGE = 'onreadystatechange';
var $location, defer, channel, port;

fails(function () {
  // Deno throws a ReferenceError on `location` access without `--location` flag
  $location = globalThis.location;
});

var run = function (id) {
  if (hasOwn(queue, id)) {
    var fn = queue[id];
    delete queue[id];
    fn();
  }
};

var runner = function (id) {
  return function () {
    run(id);
  };
};

var eventListener = function (event) {
  run(event.data);
};

var globalPostMessageDefer = function (id) {
  // old engines have not location.origin
  globalThis.postMessage(String(id), $location.protocol + '//' + $location.host);
};

// Node.js 0.9+ & IE10+ has setImmediate, otherwise:
if (!set || !clear) {
  set = function setImmediate(handler) {
    validateArgumentsLength(arguments.length, 1);
    var fn = isCallable(handler) ? handler : Function(handler);
    var args = arraySlice(arguments, 1);
    queue[++counter] = function () {
      apply(fn, undefined, args);
    };
    defer(counter);
    return counter;
  };
  clear = function clearImmediate(id) {
    delete queue[id];
  };
  // Node.js 0.8-
  if (process && isCallable(process.nextTick)) {
    defer = function (id) {
      process.nextTick(runner(id));
    };
  // Sphere (JS game engine) Dispatch API
  } else if (Dispatch && Dispatch.now) {
    defer = function (id) {
      Dispatch.now(runner(id));
    };
  // Browsers with MessageChannel, includes WebWorkers
  // except iOS - https://github.com/zloirock/core-js/issues/624
  // and NodeJS, where an active port keeps the process alive
  } else if (MessageChannel && !IS_IOS && !IS_NODE) {
    channel = new MessageChannel();
    port = channel.port2;
    channel.port1.onmessage = eventListener;
    defer = bind(port.postMessage, port);
  // Browsers with postMessage, skip WebWorkers
  // IE8 has postMessage, but it's sync & typeof its postMessage is 'object'
  } else if (
    globalThis.addEventListener &&
    isCallable(globalThis.postMessage) &&
    !globalThis.importScripts &&
    $location && $location.protocol !== 'file:' &&
    !fails(globalPostMessageDefer)
  ) {
    defer = globalPostMessageDefer;
    globalThis.addEventListener('message', eventListener, false);
  // IE8-
  } else if (ONREADYSTATECHANGE in createElement('script')) {
    defer = function (id) {
      html.appendChild(createElement('script'))[ONREADYSTATECHANGE] = function () {
        html.removeChild(this);
        run(id);
      };
    };
  // Rest old browsers
  } else {
    defer = function (id) {
      // eslint-disable-next-line no-restricted-globals -- use the host timer as a last resort
      setTimeout(runner(id), 0);
    };
  }
}

module.exports = {
  set: set,
  clear: clear
};

},
184: function (module, exports, require) {
'use strict';
var $TypeError = TypeError;

module.exports = function (passed, required) {
  if (passed < required) throw new $TypeError('Not enough arguments');
  return passed;
};

},
185: function (module, exports, require) {
'use strict';
var userAgent = require(30);

module.exports = /ipad|iphone|ipod/i.test(userAgent) && /applewebkit/i.test(userAgent);

},
186: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var getOwnPropertyDescriptor = require(3).f;
var call = require(6);
var bind = require(108);
var isCallable = require(13);
var macrotask = require(183).set;
var Queue = require(187);
var DESCRIPTORS = require(4);
var IS_PURE = require(26);
var IS_IOS = require(185);
var IS_IOS_PEBBLE = require(188);
var IS_WEBOS_WEBKIT = require(189);
var IS_NODE = require(178);

var MutationObserver = globalThis.MutationObserver || globalThis.WebKitMutationObserver;
var document = globalThis.document;
var navigator = globalThis.navigator;
// A context can have `navigator` of NodeJS without its `process`, like a `vm` context
var process = IS_NODE && globalThis.process;
var Promise = globalThis.Promise;
var microtask, notify, toggle, node, promise, then, $setTimeout;

// React Native installs the native queue lazily. Reading its legacy JS shim
// would expose it to older copies of core-js that use it to schedule Promise reactions.
var RN_NATIVE_QUEUE = !IS_NODE && (globalThis.RN$Bridgeless === true || globalThis.RN$enableMicrotasksInReact === true);
var IS_REACT_NATIVE = RN_NATIVE_QUEUE || !IS_NODE && navigator && navigator.product === 'ReactNative';

if (DESCRIPTORS && !RN_NATIVE_QUEUE) {
  // Workers inherit `queueMicrotask`. Stop at accessors to avoid the Node.js 11 warning.
  // eslint-disable-next-line es/no-object-getprototypeof -- safe
  var getPrototypeOf = Object.getPrototypeOf;
  var object = globalThis;
  var descriptor;
  while (object && object !== Object.prototype) {
    descriptor = getOwnPropertyDescriptor(object, 'queueMicrotask');
    if (descriptor || !getPrototypeOf) break;
    object = getPrototypeOf(object);
  }
  microtask = descriptor && descriptor.value;
} else microtask = globalThis.queueMicrotask;

var nativeQueueMicrotask = microtask;

// React Native's JS shim has a prototype and would recurse if we replaced the global Promise.
if (typeof microtask != 'function' || !IS_PURE && IS_REACT_NATIVE && 'prototype' in microtask) {
  var queue = new Queue();

  var flush = function () {
    var parent;
    if (process && (parent = process.domain)) parent.exit();
    while (queue.head) try {
      queue.get()();
    } catch (error) {
      if (queue.head) notify();
      // Throwing from `flush` would reject the promise returned by `then`.
      // In React Native, `setImmediate` can put the throw back on this queue.
      if (typeof $setTimeout != 'function') throw error;
      call($setTimeout, globalThis, function () { throw error; }, 0);
      break;
    }
    if (parent) parent.enter();
  };

  // browsers with MutationObserver, except iOS - https://github.com/zloirock/core-js/issues/339
  // also except WebOS Webkit https://github.com/zloirock/core-js/issues/898
  if (!IS_IOS && !IS_NODE && !IS_WEBOS_WEBKIT && MutationObserver && document) {
    toggle = true;
    node = document.createTextNode('');
    new MutationObserver(flush).observe(node, { characterData: true });
    notify = function () {
      node.data = toggle = !toggle;
    };
  // environments with maybe non-completely correct, but existent Promise
  } else if (!IS_IOS_PEBBLE && Promise && Promise.resolve) {
    $setTimeout = globalThis.setTimeout;
    // Promise.resolve without an argument throws an error in LG WebOS 2
    promise = Promise.resolve(undefined);
    // workaround of WebKit ~ iOS Safari 10.1 bug
    promise.constructor = Promise;
    then = bind(promise.then, promise);
    notify = function () {
      then(flush);
    };
  // Node.js without promises
  } else if (process && isCallable(process.nextTick)) {
    notify = function () {
      process.nextTick(flush);
    };
  // for other environments - macrotask based on:
  // - setImmediate
  // - MessageChannel
  // - window.postMessage
  // - onreadystatechange
  // - setTimeout
  } else {
    // `webpack` dev server bug on IE global methods - use bind(fn, global)
    macrotask = bind(macrotask, globalThis);
    notify = function () {
      macrotask(flush);
    };
  }

  microtask = function (fn) {
    if (!queue.head) notify();
    queue.add(fn);
  };
}

module.exports = {
  enqueue: microtask,
  // Bun < 1.4.0 bug
  // https://github.com/oven-sh/bun/issues/9249
  forced: nativeQueueMicrotask !== microtask || nativeQueueMicrotask.length !== 1
};

},
187: function (module, exports, require) {
'use strict';
var Queue = function () {
  this.head = null;
  this.tail = null;
};

Queue.prototype = {
  add: function (item) {
    var entry = { item: item, next: null };
    var tail = this.tail;
    if (tail) tail.next = entry;
    else this.head = entry;
    this.tail = entry;
  },
  get: function () {
    var entry = this.head;
    if (entry) {
      var next = this.head = entry.next;
      if (next === null) this.tail = null;
      return entry.item;
    }
  }
};

module.exports = Queue;

},
188: function (module, exports, require) {
'use strict';
var userAgent = require(30);

module.exports = /ipad|iphone|ipod/i.test(userAgent) && typeof Pebble != 'undefined';

},
189: function (module, exports, require) {
'use strict';
var userAgent = require(30);

module.exports = /web0s(?!.*chrome)/i.test(userAgent);

},
190: function (module, exports, require) {
'use strict';
module.exports = function (a, b) {
  try {
    // eslint-disable-next-line no-console -- safe
    arguments.length === 1 ? console.error(a) : console.error(a, b);
  } catch (error) { /* empty */ }
};

},
191: function (module, exports, require) {
'use strict';
module.exports = function (exec) {
  try {
    return { error: false, value: exec() };
  } catch (error) {
    return { error: true, value: error };
  }
};

},
192: function (module, exports, require) {
'use strict';
var globalThis = require(2);

module.exports = globalThis.Promise;

},
193: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var NativePromiseConstructor = require(192);
var isCallable = require(13);
var isForced = require(68);
var inspectSource = require(49);
var wellKnownSymbol = require(37);
var ENVIRONMENT = require(31);
var IS_PURE = require(26);
var IS_CLOUDFLARE_OR_GAS = require(132);
var V8_VERSION = require(29);

var NativePromisePrototype = NativePromiseConstructor && NativePromiseConstructor.prototype;
var SPECIES = wellKnownSymbol('species');
var SUBCLASSING = false;
var NATIVE_PROMISE_REJECTION_EVENT = isCallable(globalThis.PromiseRejectionEvent);

var FORCED_PROMISE_CONSTRUCTOR = !isCallable(NativePromiseConstructor) || isForced('Promise', function () {
  var PROMISE_CONSTRUCTOR_SOURCE = inspectSource(NativePromiseConstructor);
  var GLOBAL_CORE_JS_PROMISE = PROMISE_CONSTRUCTOR_SOURCE !== String(NativePromiseConstructor);
  // V8 6.6 (Node 10 and Chrome 66) have a bug with resolving custom thenables
  // https://issues.chromium.org/issues/41381789
  // We can't detect it synchronously, so just check versions
  if (!GLOBAL_CORE_JS_PROMISE && V8_VERSION === 66) return true;
  // We need Promise#{ catch, finally } in the pure version for preventing prototype pollution
  if (IS_PURE && !(NativePromisePrototype['catch'] && NativePromisePrototype['finally'])) return true;
  // We can't use @@species feature detection in V8 since it causes
  // deoptimization and performance degradation
  // https://github.com/zloirock/core-js/issues/679
  if ((V8_VERSION ? V8_VERSION < 51 : !IS_CLOUDFLARE_OR_GAS) || !/native code/.test(PROMISE_CONSTRUCTOR_SOURCE)) {
    // Detect correctness of subclassing with @@species support
    var promise = new NativePromiseConstructor(function (resolve) { resolve(1); });
    var FakePromise = function (exec) {
      exec(function () { /* empty */ }, function () { /* empty */ });
    };
    var constructor = promise.constructor = {};
    constructor[SPECIES] = FakePromise;
    SUBCLASSING = promise.then(function () { /* empty */ }) instanceof FakePromise;
    if (!SUBCLASSING) return true;
  }
  // Unhandled rejections tracking support, NodeJS Promise without it fails @@species test.
  // Old Deno host APIs mix the global Promise with captured native methods.
  // Replacing the constructor breaks Web Streams; only the pure version is safe.
  return !GLOBAL_CORE_JS_PROMISE && (ENVIRONMENT === 'BROWSER' || IS_PURE && ENVIRONMENT === 'DENO') && !NATIVE_PROMISE_REJECTION_EVENT;
});

module.exports = {
  CONSTRUCTOR: FORCED_PROMISE_CONSTRUCTOR,
  REJECTION_EVENT: NATIVE_PROMISE_REJECTION_EVENT,
  SUBCLASSING: SUBCLASSING
};

},
194: function (module, exports, require) {
'use strict';
var aCallable = require(34);

var $TypeError = TypeError;

var PromiseCapability = function (C) {
  var resolve, reject;
  this.promise = new C(function ($$resolve, $$reject) {
    if (resolve !== undefined || reject !== undefined) throw new $TypeError('Bad Promise constructor');
    resolve = $$resolve;
    reject = $$reject;
  });
  this.resolve = aCallable(resolve);
  this.reject = aCallable(reject);
};

// `NewPromiseCapability` abstract operation
// https://tc39.es/ecma262/#sec-newpromisecapability
module.exports.f = function (C) {
  return new PromiseCapability(C);
};

},
195: function (module, exports, require) {
'use strict';
var $ = require(1);
var call = require(6);
var aCallable = require(34);
var newPromiseCapabilityModule = require(194);
var perform = require(191);
var iterate = require(107);
var PROMISE_STATICS_INCORRECT_ITERATION = require(196);

// `Promise.all` method
// https://tc39.es/ecma262/#sec-promise.all
$({ target: 'Promise', stat: true, forced: PROMISE_STATICS_INCORRECT_ITERATION }, {
  all: function all(iterable) {
    var C = this;
    var capability = newPromiseCapabilityModule.f(C);
    var resolve = capability.resolve;
    var reject = capability.reject;
    var result = perform(function () {
      var $promiseResolve = aCallable(C.resolve);
      var values = [];
      var counter = 0;
      var remaining = 1;
      iterate(iterable, function (promise) {
        var index = counter++;
        var alreadyCalled = false;
        remaining++;
        call($promiseResolve, C, promise).then(function (value) {
          if (alreadyCalled) return;
          alreadyCalled = true;
          values[index] = value;
          --remaining || resolve(values);
        }, reject);
      });
      --remaining || resolve(values);
    });
    if (result.error) reject(result.value);
    return capability.promise;
  }
});

},
196: function (module, exports, require) {
'use strict';
var NativePromiseConstructor = require(192);
var checkCorrectnessOfIteration = require(138);
var FORCED_PROMISE_CONSTRUCTOR = require(193).CONSTRUCTOR;

module.exports = FORCED_PROMISE_CONSTRUCTOR || !checkCorrectnessOfIteration(function (iterable) {
  NativePromiseConstructor.all(iterable).then(undefined, function () { /* empty */ });
});

},
197: function (module, exports, require) {
'use strict';
var $ = require(1);
var IS_PURE = require(26);
var FORCED_PROMISE_CONSTRUCTOR = require(193).CONSTRUCTOR;
var NativePromiseConstructor = require(192);
var getBuiltIn = require(22);
var isCallable = require(13);
var defineBuiltIn = require(46);

var NativePromisePrototype = NativePromiseConstructor && NativePromiseConstructor.prototype;

// `Promise.prototype.catch` method
// https://tc39.es/ecma262/#sec-promise.prototype.catch
$({ target: 'Promise', proto: true, forced: FORCED_PROMISE_CONSTRUCTOR, real: true }, {
  'catch': function (onRejected) {
    return this.then(undefined, onRejected);
  }
});

// makes sure that native promise-based APIs `Promise#catch` properly works with patched `Promise#then`
if (!IS_PURE && isCallable(NativePromiseConstructor)) {
  var method = getBuiltIn('Promise').prototype['catch'];
  if (NativePromisePrototype['catch'] !== method) {
    defineBuiltIn(NativePromisePrototype, 'catch', method, { unsafe: true });
  }
}

},
198: function (module, exports, require) {
'use strict';
var $ = require(1);
var call = require(6);
var aCallable = require(34);
var newPromiseCapabilityModule = require(194);
var perform = require(191);
var iterate = require(107);
var PROMISE_STATICS_INCORRECT_ITERATION = require(196);

// `Promise.race` method
// https://tc39.es/ecma262/#sec-promise.race
$({ target: 'Promise', stat: true, forced: PROMISE_STATICS_INCORRECT_ITERATION }, {
  race: function race(iterable) {
    var C = this;
    var capability = newPromiseCapabilityModule.f(C);
    var reject = capability.reject;
    var result = perform(function () {
      var $promiseResolve = aCallable(C.resolve);
      iterate(iterable, function (promise) {
        call($promiseResolve, C, promise).then(capability.resolve, reject);
      });
    });
    if (result.error) reject(result.value);
    return capability.promise;
  }
});

},
199: function (module, exports, require) {
'use strict';
var $ = require(1);
var newPromiseCapabilityModule = require(194);
var FORCED_PROMISE_CONSTRUCTOR = require(193).CONSTRUCTOR;

// `Promise.reject` method
// https://tc39.es/ecma262/#sec-promise.reject
$({ target: 'Promise', stat: true, forced: FORCED_PROMISE_CONSTRUCTOR }, {
  reject: function reject(r) {
    var capability = newPromiseCapabilityModule.f(this);
    var capabilityReject = capability.reject;
    capabilityReject(r);
    return capability.promise;
  }
});

},
200: function (module, exports, require) {
'use strict';
var $ = require(1);
var getBuiltIn = require(22);
var IS_PURE = require(26);
var NativePromiseConstructor = require(192);
var FORCED_PROMISE_CONSTRUCTOR = require(193).CONSTRUCTOR;
var promiseResolve = require(201);

var PromiseConstructorWrapper = getBuiltIn('Promise');
var CHECK_WRAPPER = IS_PURE && !FORCED_PROMISE_CONSTRUCTOR;

// `Promise.resolve` method
// https://tc39.es/ecma262/#sec-promise.resolve
$({ target: 'Promise', stat: true, forced: IS_PURE || FORCED_PROMISE_CONSTRUCTOR }, {
  resolve: function resolve(x) {
    return promiseResolve(CHECK_WRAPPER && this === PromiseConstructorWrapper ? NativePromiseConstructor : this, x);
  }
});

},
201: function (module, exports, require) {
'use strict';
var anObject = require(45);
var isObject = require(12);
var newPromiseCapability = require(194);

module.exports = function (C, x) {
  anObject(C);
  if (isObject(x) && x.constructor === C) return x;
  var promiseCapability = newPromiseCapability.f(C);
  var resolve = promiseCapability.resolve;
  resolve(x);
  return promiseCapability.promise;
};

},
202: function (module, exports, require) {
'use strict';
var $ = require(1);
var call = require(6);
var aCallable = require(34);
var newPromiseCapabilityModule = require(194);
var perform = require(191);
var iterate = require(107);
var PROMISE_STATICS_INCORRECT_ITERATION = require(196);

// `Promise.allSettled` method
// https://tc39.es/ecma262/#sec-promise.allsettled
$({ target: 'Promise', stat: true, forced: PROMISE_STATICS_INCORRECT_ITERATION }, {
  allSettled: function allSettled(iterable) {
    var C = this;
    var capability = newPromiseCapabilityModule.f(C);
    var resolve = capability.resolve;
    var reject = capability.reject;
    var result = perform(function () {
      var promiseResolve = aCallable(C.resolve);
      var values = [];
      var counter = 0;
      var remaining = 1;
      iterate(iterable, function (promise) {
        var index = counter++;
        var alreadyCalled = false;
        remaining++;
        call(promiseResolve, C, promise).then(function (value) {
          if (alreadyCalled) return;
          alreadyCalled = true;
          values[index] = { status: 'fulfilled', value: value };
          --remaining || resolve(values);
        }, function (error) {
          if (alreadyCalled) return;
          alreadyCalled = true;
          values[index] = { status: 'rejected', reason: error };
          --remaining || resolve(values);
        });
      });
      --remaining || resolve(values);
    });
    if (result.error) reject(result.value);
    return capability.promise;
  }
});

},
203: function (module, exports, require) {
'use strict';
var $ = require(1);
var call = require(6);
var aCallable = require(34);
var getBuiltIn = require(22);
var newPromiseCapabilityModule = require(194);
var perform = require(191);
var iterate = require(107);
var PROMISE_STATICS_INCORRECT_ITERATION = require(196);

var PROMISE_ANY_ERROR = 'No one promise resolved';

// `Promise.any` method
// https://tc39.es/ecma262/#sec-promise.any
$({ target: 'Promise', stat: true, forced: PROMISE_STATICS_INCORRECT_ITERATION }, {
  any: function any(iterable) {
    var C = this;
    var AggregateError = getBuiltIn('AggregateError');
    var capability = newPromiseCapabilityModule.f(C);
    var resolve = capability.resolve;
    var reject = capability.reject;
    var result = perform(function () {
      var promiseResolve = aCallable(C.resolve);
      var errors = [];
      var counter = 0;
      var remaining = 1;
      var alreadyResolved = false;
      iterate(iterable, function (promise) {
        var index = counter++;
        var alreadyRejected = false;
        remaining++;
        call(promiseResolve, C, promise).then(function (value) {
          if (alreadyRejected || alreadyResolved) return;
          alreadyResolved = true;
          resolve(value);
        }, function (error) {
          if (alreadyRejected || alreadyResolved) return;
          alreadyRejected = true;
          errors[index] = error;
          --remaining || reject(new AggregateError(errors, PROMISE_ANY_ERROR));
        });
      });
      --remaining || reject(new AggregateError(errors, PROMISE_ANY_ERROR));
    });
    if (result.error) reject(result.value);
    return capability.promise;
  }
});

},
204: function (module, exports, require) {
'use strict';
var $ = require(1);
var IS_PURE = require(26);
var NativePromiseConstructor = require(192);
var fails = require(5);
var getBuiltIn = require(22);
var isCallable = require(13);
var speciesConstructor = require(181);
var promiseResolve = require(201);
var defineBuiltIn = require(46);

var NativePromisePrototype = NativePromiseConstructor && NativePromiseConstructor.prototype;

// Safari bug https://bugs.webkit.org/show_bug.cgi?id=200829
var NON_GENERIC = !!NativePromiseConstructor && fails(function () {
  // eslint-disable-next-line unicorn/no-thenable -- required for testing
  NativePromisePrototype['finally'].call({ then: function () { /* empty */ } }, function () { /* empty */ });
});

// `Promise.prototype.finally` method
// https://tc39.es/ecma262/#sec-promise.prototype.finally
$({ target: 'Promise', proto: true, real: true, forced: NON_GENERIC }, {
  'finally': function (onFinally) {
    var C = speciesConstructor(this, getBuiltIn('Promise'));
    var isFunction = isCallable(onFinally);
    return this.then(
      isFunction ? function (x) {
        return promiseResolve(C, onFinally()).then(function () { return x; });
      } : onFinally,
      isFunction ? function (e) {
        return promiseResolve(C, onFinally()).then(function () { throw e; });
      } : onFinally
    );
  }
});

// makes sure that native promise-based APIs `Promise#finally` properly works with patched `Promise#then`
if (!IS_PURE && isCallable(NativePromiseConstructor)) {
  var method = getBuiltIn('Promise').prototype['finally'];
  if (NativePromisePrototype['finally'] !== method) {
    defineBuiltIn(NativePromisePrototype, 'finally', method, { unsafe: true });
  }
}

},
205: function (module, exports, require) {
'use strict';
var $ = require(1);
var newPromiseCapabilityModule = require(194);

// `Promise.withResolvers` method
// https://tc39.es/ecma262/#sec-promise.withResolvers
$({ target: 'Promise', stat: true }, {
  withResolvers: function withResolvers() {
    var promiseCapability = newPromiseCapabilityModule.f(this);
    return {
      promise: promiseCapability.promise,
      resolve: promiseCapability.resolve,
      reject: promiseCapability.reject
    };
  }
});

},
206: function (module, exports, require) {
'use strict';
var $ = require(1);
var functionApply = require(86);
var aCallable = require(34);
var anObject = require(45);
var fails = require(5);

// MS Edge argumentsList argument is optional
var OPTIONAL_ARGUMENTS_LIST = !fails(function () {
  // eslint-disable-next-line es/no-reflect, unicorn/no-invalid-argument-count -- required for testing
  Reflect.apply(function () { /* empty */ });
});

// `Reflect.apply` method
// https://tc39.es/ecma262/#sec-reflect.apply
$({ target: 'Reflect', stat: true, forced: OPTIONAL_ARGUMENTS_LIST }, {
  apply: function apply(target, thisArgument, argumentsList) {
    return functionApply(aCallable(target), thisArgument, anObject(argumentsList));
  }
});

},
207: function (module, exports, require) {
'use strict';
var $ = require(1);
var getBuiltIn = require(22);
var apply = require(86);
var bind = require(208);
var arrayFromConstructorAndList = require(210);
var lengthOfArrayLike = require(64);
var aConstructor = require(182);
var anObject = require(45);
var isObject = require(12);
var create = require(103);
var fails = require(5);

var nativeConstruct = getBuiltIn('Reflect', 'construct');
var $Array = Array;
var ObjectPrototype = Object.prototype;
var push = [].push;

// `Reflect.construct` method
// https://tc39.es/ecma262/#sec-reflect.construct
// MS Edge supports only 2 arguments and argumentsList argument is optional
// FF Nightly sets third argument as `new.target`, but does not create `this` from it
// Firefox < 45 ignores `newTarget` for built-in constructors
// https://bugzilla.mozilla.org/show_bug.cgi?id=1055472
// `Boolean` is checked only where `Object` fails, like in Rhino 1.9, where `Object` ignores `newTarget`:
// in V8, the check on a constructor of a primitive wrapper switches its prototype to the slow dictionary mode
var NEW_TARGET_BUG = fails(function () {
  var F = function () { /* empty */ };
  return !(nativeConstruct(function () { /* empty */ }, [], F) instanceof F)
    || !(nativeConstruct(Object, [], F) instanceof F || nativeConstruct(Boolean, [], F) instanceof F);
});

var ARGS_BUG = !fails(function () {
  nativeConstruct(function () { /* empty */ });
});

var FORCED = NEW_TARGET_BUG || ARGS_BUG;

$({ target: 'Reflect', stat: true, forced: FORCED, sham: FORCED }, {
  construct: function construct(Target, args /* , newTarget */) {
    aConstructor(Target);
    var newTarget = arguments.length < 3 ? Target : aConstructor(arguments[2]);
    anObject(args);
    if (ARGS_BUG && !NEW_TARGET_BUG) return nativeConstruct(Target, args, newTarget);
    var length = lengthOfArrayLike(args);
    if (Target === newTarget) {
      // w/o altered newTarget, optimization for 0-4 arguments
      switch (length) {
        case 0: return new Target();
        case 1: return new Target(args[0]);
        case 2: return new Target(args[0], args[1]);
        case 3: return new Target(args[0], args[1], args[2]);
        case 4: return new Target(args[0], args[1], args[2], args[3]);
      }
      // w/o altered newTarget, lot of arguments case
      args = arrayFromConstructorAndList($Array, args, length);
      var $args = [null];
      apply(push, $args, args);
      return new (apply(bind, Target, $args))();
    }
    // with altered newTarget, not support built-in constructors
    args = arrayFromConstructorAndList($Array, args, length);
    var proto = newTarget.prototype;
    var instance = create(isObject(proto) ? proto : ObjectPrototype);
    var result = apply(Target, instance, args);
    return isObject(result) ? result : instance;
  }
});

},
208: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var aCallable = require(34);
var isObject = require(12);
var hasOwn = require(23);
var arraySlice = require(209);
var NATIVE_BIND = require(7);

var $Function = Function;
var concat = uncurryThis([].concat);
var join = uncurryThis([].join);
var factories = {};

var construct = function (C, argsLength, args) {
  if (!hasOwn(factories, argsLength)) {
    var list = [];
    var i = 0;
    for (; i < argsLength; i++) list[i] = 'a[' + i + ']';
    factories[argsLength] = $Function('C,a', 'return new C(' + join(list, ',') + ')');
  } return factories[argsLength](C, args);
};

// `Function.prototype.bind` method implementation
// https://tc39.es/ecma262/#sec-function.prototype.bind
// eslint-disable-next-line es/no-function-prototype-bind -- detection
module.exports = NATIVE_BIND ? $Function.bind : function bind(that /* , ...args */) {
  var F = aCallable(this);
  var Prototype = F.prototype;
  var partArgs = arraySlice(arguments, 1);
  var boundFunction = function bound(/* args... */) {
    var args = concat(partArgs, arraySlice(arguments));
    return this instanceof boundFunction ? construct(F, args.length, args) : F.apply(that, args);
  };
  if (isObject(Prototype)) boundFunction.prototype = Prototype;
  return boundFunction;
};

},
209: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);

module.exports = uncurryThis([].slice);

},
210: function (module, exports, require) {
'use strict';
var lengthOfArrayLike = require(64);

module.exports = function (Constructor, list, $length) {
  var index = 0;
  var length = arguments.length > 2 ? $length : lengthOfArrayLike(list);
  var result = new Constructor(length);
  while (length > index) result[index] = list[index++];
  return result;
};

},
211: function (module, exports, require) {
'use strict';
var $ = require(1);
var DESCRIPTORS = require(4);
var anObject = require(45);
var toPropertyKey = require(19);
var definePropertyModule = require(43);
var isCallable = require(13);
var fails = require(5);

var $TypeError = TypeError;

// MS Edge has broken Reflect.defineProperty - throwing instead of returning false
var ERROR_INSTEAD_OF_FALSE = fails(function () {
  // eslint-disable-next-line es/no-reflect -- required for testing
  Reflect.defineProperty(definePropertyModule.f({}, 1, { value: 1 }), 1, { value: 2 });
});

// `Reflect.defineProperty` method
// https://tc39.es/ecma262/#sec-reflect.defineproperty
$({ target: 'Reflect', stat: true, forced: ERROR_INSTEAD_OF_FALSE, sham: !DESCRIPTORS }, {
  defineProperty: function defineProperty(target, propertyKey, attributes) {
    anObject(target);
    var key = toPropertyKey(propertyKey);
    var get, set;
    anObject(attributes);
    // propagate `ToPropertyDescriptor` errors instead of catching them
    if (('get' in attributes || 'set' in attributes) && (
      ('get' in attributes && !isCallable(get = attributes.get) && get !== undefined) ||
      ('set' in attributes && !isCallable(set = attributes.set) && set !== undefined) ||
      ('value' in attributes || 'writable' in attributes)
    )) throw new $TypeError('Invalid property descriptor');
    try {
      definePropertyModule.f(target, key, attributes);
      return true;
    } catch (error) {
      return false;
    }
  }
});

},
212: function (module, exports, require) {
'use strict';
var $ = require(1);
var anObject = require(45);
var getOwnPropertyDescriptor = require(3).f;
var toPropertyKey = require(19);

// `Reflect.deleteProperty` method
// https://tc39.es/ecma262/#sec-reflect.deleteproperty
$({ target: 'Reflect', stat: true }, {
  deleteProperty: function deleteProperty(target, propertyKey) {
    anObject(target);
    var key = toPropertyKey(propertyKey);
    var descriptor = getOwnPropertyDescriptor(target, key);
    return descriptor && !descriptor.configurable ? false : delete target[key];
  }
});

},
213: function (module, exports, require) {
'use strict';
var $ = require(1);
var call = require(6);
var isObject = require(12);
var anObject = require(45);
var isDataDescriptor = require(214);
var getOwnPropertyDescriptorModule = require(3);
var getPrototypeOf = require(101);
var toPropertyKey = require(19);

// `Reflect.get` method
// https://tc39.es/ecma262/#sec-reflect.get
var $get = function (target, propertyKey, receiver) {
  if (anObject(target) === receiver) return target[propertyKey];
  var descriptor = getOwnPropertyDescriptorModule.f(target, propertyKey);
  if (descriptor) return isDataDescriptor(descriptor)
    ? descriptor.value
    : descriptor.get === undefined ? undefined : call(descriptor.get, receiver);
  var prototype = getPrototypeOf(target);
  if (isObject(prototype)) return $get(prototype, propertyKey, receiver);
};

$({ target: 'Reflect', stat: true }, {
  get: function get(target, propertyKey /* , receiver */) {
    return $get(anObject(target), toPropertyKey(propertyKey), arguments.length < 3 ? target : arguments[2]);
  }
});

},
214: function (module, exports, require) {
'use strict';
var hasOwn = require(23);

module.exports = function (descriptor) {
  return descriptor !== undefined && (hasOwn(descriptor, 'value') || hasOwn(descriptor, 'writable'));
};

},
215: function (module, exports, require) {
'use strict';
var $ = require(1);
var DESCRIPTORS = require(4);
var anObject = require(45);
var getOwnPropertyDescriptorModule = require(3);

// `Reflect.getOwnPropertyDescriptor` method
// https://tc39.es/ecma262/#sec-reflect.getownpropertydescriptor
$({ target: 'Reflect', stat: true, sham: !DESCRIPTORS }, {
  getOwnPropertyDescriptor: function getOwnPropertyDescriptor(target, propertyKey) {
    return getOwnPropertyDescriptorModule.f(anObject(target), propertyKey);
  }
});

},
216: function (module, exports, require) {
'use strict';
var $ = require(1);
var anObject = require(45);
var objectGetPrototypeOf = require(101);
var CORRECT_PROTOTYPE_GETTER = require(102);

// `Reflect.getPrototypeOf` method
// https://tc39.es/ecma262/#sec-reflect.getprototypeof
$({ target: 'Reflect', stat: true, sham: !CORRECT_PROTOTYPE_GETTER }, {
  getPrototypeOf: function getPrototypeOf(target) {
    return objectGetPrototypeOf(anObject(target));
  }
});

},
217: function (module, exports, require) {
'use strict';
var $ = require(1);
var anObject = require(45);
var fails = require(5);
var toPropertyKey = require(19);

// Rhino 1.8.0 - 1.9.2 misses indexed properties, even when the target owns them.
// https://github.com/mozilla/rhino/issues/2599
var INCORRECT_INDEX = fails(function () {
  // eslint-disable-next-line es/no-reflect -- required for testing
  return !Reflect.has([1], 0);
});

// `Reflect.has` method
// https://tc39.es/ecma262/#sec-reflect.has
$({ target: 'Reflect', stat: true, forced: INCORRECT_INDEX }, {
  has: function has(target, propertyKey) {
    anObject(target);
    // V8 3.31 - 4.6 misses inherited array indices with a numeric left operand of `in`.
    return toPropertyKey(propertyKey) in target;
  }
});

},
218: function (module, exports, require) {
'use strict';
var $ = require(1);
var anObject = require(45);
var $isExtensible = require(219);

// `Reflect.isExtensible` method
// https://tc39.es/ecma262/#sec-reflect.isextensible
$({ target: 'Reflect', stat: true }, {
  isExtensible: function isExtensible(target) {
    anObject(target);
    return $isExtensible(target);
  }
});

},
219: function (module, exports, require) {
'use strict';
var fails = require(5);
var isObject = require(12);
var classof = require(18);
var ARRAY_BUFFER_NON_EXTENSIBLE = require(220);

// eslint-disable-next-line es/no-object-isextensible -- safe
var $isExtensible = Object.isExtensible;
var FAILS_ON_PRIMITIVES = fails(function () { $isExtensible(1); });

// `Object.isExtensible` method
// https://tc39.es/ecma262/#sec-object.isextensible
module.exports = (FAILS_ON_PRIMITIVES || ARRAY_BUFFER_NON_EXTENSIBLE) ? function isExtensible(it) {
  if (!isObject(it)) return false;
  if (ARRAY_BUFFER_NON_EXTENSIBLE && classof(it) === 'ArrayBuffer') return false;
  return $isExtensible ? $isExtensible(it) : true;
} : $isExtensible;

},
220: function (module, exports, require) {
'use strict';
// FF26- bug: ArrayBuffers are non-extensible, but Object.isExtensible does not report it
var fails = require(5);

module.exports = fails(function () {
  if (typeof ArrayBuffer == 'function') {
    var buffer = new ArrayBuffer(8);
    // eslint-disable-next-line es/no-object-isextensible, es/no-object-defineproperty -- safe
    if (Object.isExtensible(buffer)) Object.defineProperty(buffer, 'a', { value: 8 });
  }
});

},
221: function (module, exports, require) {
'use strict';
var $ = require(1);
var ownKeys = require(55);

// `Reflect.ownKeys` method
// https://tc39.es/ecma262/#sec-reflect.ownkeys
$({ target: 'Reflect', stat: true }, {
  ownKeys: ownKeys
});

},
222: function (module, exports, require) {
'use strict';
var $ = require(1);
var getBuiltIn = require(22);
var anObject = require(45);
var FREEZING = require(223);

// `Reflect.preventExtensions` method
// https://tc39.es/ecma262/#sec-reflect.preventextensions
$({ target: 'Reflect', stat: true, sham: !FREEZING }, {
  preventExtensions: function preventExtensions(target) {
    anObject(target);
    try {
      var objectPreventExtensions = getBuiltIn('Object', 'preventExtensions');
      if (objectPreventExtensions) objectPreventExtensions(target);
      return true;
    } catch (error) {
      return false;
    }
  }
});

},
223: function (module, exports, require) {
'use strict';
var fails = require(5);

module.exports = !fails(function () {
  // eslint-disable-next-line es/no-object-isextensible, es/no-object-preventextensions -- required for testing
  return Object.isExtensible(Object.preventExtensions({}));
});

},
224: function (module, exports, require) {
'use strict';
var $ = require(1);
var call = require(6);
var anObject = require(45);
var isObject = require(12);
var isDataDescriptor = require(214);
var fails = require(5);
var definePropertyModule = require(43);
var getOwnPropertyDescriptorModule = require(3);
var getPrototypeOf = require(101);
var createPropertyDescriptor = require(9);
var toPropertyKey = require(19);

// `Reflect.set` method
// https://tc39.es/ecma262/#sec-reflect.set
var $set = function (target, propertyKey, V, receiver) {
  var ownDescriptor = getOwnPropertyDescriptorModule.f(anObject(target), propertyKey);
  var existingDescriptor, prototype, setter;
  if (!ownDescriptor) {
    if (isObject(prototype = getPrototypeOf(target))) {
      return $set(prototype, propertyKey, V, receiver);
    }
    ownDescriptor = createPropertyDescriptor(0);
  }
  if (isDataDescriptor(ownDescriptor)) {
    if (ownDescriptor.writable === false || !isObject(receiver)) return false;
    if (existingDescriptor = getOwnPropertyDescriptorModule.f(receiver, propertyKey)) {
      if (!isDataDescriptor(existingDescriptor) || existingDescriptor.writable === false) return false;
      definePropertyModule.f(receiver, propertyKey, { value: V });
    } else try {
      definePropertyModule.f(receiver, propertyKey, createPropertyDescriptor(0, V));
    } catch (error) {
      return false;
    }
  } else {
    setter = ownDescriptor.set;
    if (setter === undefined) return false;
    call(setter, receiver, V);
  } return true;
};

// MS Edge 17-18 Reflect.set allows setting the property to object
// with non-writable property on the prototype
var MS_EDGE_BUG = fails(function () {
  var Constructor = function () { /* empty */ };
  var object = definePropertyModule.f(new Constructor(), 'a', { configurable: true });
  // eslint-disable-next-line es/no-reflect, unicorn/no-unnecessary-boolean-comparison -- require exactly false
  return Reflect.set(Constructor.prototype, 'a', 1, object) !== false;
});

$({ target: 'Reflect', stat: true, forced: MS_EDGE_BUG }, {
  set: function set(target, propertyKey, V /* , receiver */) {
    return $set(anObject(target), toPropertyKey(propertyKey), V, arguments.length < 4 ? target : arguments[3]);
  }
});

},
225: function (module, exports, require) {
'use strict';
var $ = require(1);
var anObject = require(45);
var aPossiblePrototype = require(90);
var objectSetPrototypeOf = require(88);

// `Reflect.setPrototypeOf` method
// https://tc39.es/ecma262/#sec-reflect.setprototypeof
if (objectSetPrototypeOf) $({ target: 'Reflect', stat: true }, {
  setPrototypeOf: function setPrototypeOf(target, proto) {
    anObject(target);
    aPossiblePrototype(proto);
    try {
      objectSetPrototypeOf(target, proto);
      return true;
    } catch (error) {
      return false;
    }
  }
});

},
226: function (module, exports, require) {
'use strict';
var $ = require(1);
var globalThis = require(2);
var setToStringTag = require(84);

$({ global: true }, { Reflect: {} });

// Reflect[@@toStringTag] property
// https://tc39.es/ecma262/#sec-reflect-%symbol.tostringtag%
setToStringTag(globalThis.Reflect, 'Reflect', true);

},
227: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var defineBuiltInAccessor = require(70);
var regExpFlagsDetection = require(228);
var regExpFlagsGetterImplementation = require(229);

// `RegExp.prototype.flags` getter
// https://tc39.es/ecma262/#sec-get-regexp.prototype.flags
if (DESCRIPTORS && !regExpFlagsDetection.correct) {
  defineBuiltInAccessor(RegExp.prototype, 'flags', {
    configurable: true,
    get: regExpFlagsGetterImplementation
  });

  regExpFlagsDetection.correct = true;
}

},
228: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var fails = require(5);

// babel-minify and Closure Compiler transpiles RegExp('.', 'd') -> /./d and it causes SyntaxError
var RegExp = globalThis.RegExp;

var FLAGS_GETTER_IS_CORRECT = !fails(function () {
  var INDICES_SUPPORT = true;
  try {
    RegExp('.', 'd');
  } catch (error) {
    INDICES_SUPPORT = false;
  }

  var O = {};
  // modern V8 bug
  var calls = '';
  var expected = INDICES_SUPPORT ? 'dgimsy' : 'gimsy';

  var addGetter = function (key, chr) {
    // eslint-disable-next-line es/no-object-defineproperty -- safe
    Object.defineProperty(O, key, { get: function () {
      calls += chr;
      return true;
    } });
  };

  var pairs = {
    dotAll: 's',
    global: 'g',
    ignoreCase: 'i',
    multiline: 'm',
    sticky: 'y'
  };

  if (INDICES_SUPPORT) pairs.hasIndices = 'd';

  for (var key in pairs) addGetter(key, pairs[key]);

  // eslint-disable-next-line es/no-object-getownpropertydescriptor -- safe
  var result = Object.getOwnPropertyDescriptor(RegExp.prototype, 'flags').get.call(O);

  return result !== expected || calls !== expected;
});

module.exports = { correct: FLAGS_GETTER_IS_CORRECT };

},
229: function (module, exports, require) {
'use strict';
var anObject = require(45);

// `RegExp.prototype.flags` getter implementation
// https://tc39.es/ecma262/#sec-get-regexp.prototype.flags
module.exports = function () {
  var that = anObject(this);
  var result = '';
  if (that.hasIndices) result += 'd';
  if (that.global) result += 'g';
  if (that.ignoreCase) result += 'i';
  if (that.multiline) result += 'm';
  if (that.dotAll) result += 's';
  if (that.unicode) result += 'u';
  if (that.unicodeSets) result += 'v';
  if (that.sticky) result += 'y';
  return result;
};

},
230: function (module, exports, require) {
'use strict';
var $ = require(1);
var uncurryThis = require(17);
var requireObjectCoercible = require(14);
var toIntegerOrInfinity = require(62);
var toString = require(69);
var fails = require(5);

var charAt = uncurryThis(''.charAt);

var FORCED = fails(function () {
  // eslint-disable-next-line es/no-string-prototype-at -- safe
  return '\uD842\uDFB7'.at(-2) !== '\uD842';
});

// `String.prototype.at` method
// https://tc39.es/ecma262/#sec-string.prototype.at
$({ target: 'String', proto: true, forced: FORCED }, {
  at: function at(index) {
    var S = toString(requireObjectCoercible(this));
    var len = S.length;
    var relativeIndex = toIntegerOrInfinity(index);
    var k = relativeIndex >= 0 ? relativeIndex : len + relativeIndex;
    return (k < 0 || k >= len) ? undefined : charAt(S, k);
  }
});

},
231: function (module, exports, require) {
'use strict';
var charAt = require(232).charAt;
var toString = require(69);
var requireObjectCoercible = require(14);
var InternalStateModule = require(50);
var defineIterator = require(143);
var createIterResultObject = require(146);

var STRING_ITERATOR = 'String Iterator';
var setInternalState = InternalStateModule.set;
var getInternalState = InternalStateModule.getterFor(STRING_ITERATOR);

// `String.prototype[@@iterator]` method
// https://tc39.es/ecma262/#sec-string.prototype-%symbol.iterator%
defineIterator(String, 'String', function (iterated) {
  setInternalState(this, {
    type: STRING_ITERATOR,
    string: toString(requireObjectCoercible(iterated)),
    index: 0
  });
// `%StringIteratorPrototype%.next` method
// https://tc39.es/ecma262/#sec-%stringiteratorprototype%.next
}, function next() {
  var state = getInternalState(this);
  var string = state.string;
  var index = state.index;
  var point;
  if (index >= string.length) {
    // don't keep the source string in memory
    state.string = '';
    return createIterResultObject(undefined, true);
  }
  point = charAt(string, index);
  state.index += point.length;
  return createIterResultObject(point, false);
});

},
232: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var toIntegerOrInfinity = require(62);
var toString = require(69);
var requireObjectCoercible = require(14);

var charAt = uncurryThis(''.charAt);
var charCodeAt = uncurryThis(''.charCodeAt);
var stringSlice = uncurryThis(''.slice);

var createMethod = function (CONVERT_TO_STRING) {
  return function ($this, pos) {
    var S = toString(requireObjectCoercible($this));
    var position = toIntegerOrInfinity(pos);
    var size = S.length;
    var first, second;
    if (position < 0 || position >= size) return CONVERT_TO_STRING ? '' : undefined;
    first = charCodeAt(S, position);
    return first < 0xD800 || first > 0xDBFF || position + 1 === size
      || (second = charCodeAt(S, position + 1)) < 0xDC00 || second > 0xDFFF
        ? CONVERT_TO_STRING
          ? charAt(S, position)
          : first
        : CONVERT_TO_STRING
          ? stringSlice(S, position, position + 2)
          : (first - 0xD800 << 10) + (second - 0xDC00) + 0x10000;
  };
};

module.exports = {
  // `String.prototype.codePointAt` method
  // https://tc39.es/ecma262/#sec-string.prototype.codepointat
  codeAt: createMethod(false),
  // `String.prototype.at` method
  // https://github.com/mathiasbynens/String.prototype.at
  charAt: createMethod(true)
};

},
233: function (module, exports, require) {
'use strict';
/* eslint-disable es/no-string-prototype-matchall -- safe */
var $ = require(1);
var call = require(6);
var uncurryThis = require(109);
var createIteratorConstructor = require(144);
var createIterResultObject = require(146);
var requireObjectCoercible = require(14);
var toLength = require(65);
var toString = require(69);
var normalizeStringArgument = require(94);
var anObject = require(45);
var isObject = require(12);
var classof = require(18);
var isRegExp = require(234);
var getRegExpFlags = require(235);
var getRegExpSource = require(236);
var getMethod = require(33);
var defineBuiltIn = require(46);
var fails = require(5);
var wellKnownSymbol = require(37);
var speciesConstructor = require(181);
var advanceStringIndex = require(238);
var regExpExec = require(239);
var InternalStateModule = require(50);
var IS_PURE = require(26);

var MATCH = wellKnownSymbol('match');
var MATCH_ALL = wellKnownSymbol('matchAll');
var SPECIES = wellKnownSymbol('species');
var REGEXP_STRING = 'RegExp String';
var REGEXP_STRING_ITERATOR = REGEXP_STRING + ' Iterator';
var setInternalState = InternalStateModule.set;
var getInternalState = InternalStateModule.getterFor(REGEXP_STRING_ITERATOR);
var RegExpPrototype = RegExp.prototype;
var $TypeError = TypeError;
var stringIndexOf = uncurryThis(''.indexOf);
var nativeMatchAll = uncurryThis(''.matchAll);
var nativeRegExpMatchAll = RegExpPrototype[MATCH_ALL];

// Hermes clones the native matcher directly, losing emulated groups and ignoring species.
// core-js < 3.49 repeats an empty Unicode match at the end of the string.
// Pass the Unicode flag via the receiver so the species can return an ES3 regexp.
var BROKEN_REGEXP_MATCH_ALL = nativeRegExpMatchAll && fails(function () {
  var receiver = { flags: 'gu', constructor: {} };
  var called = false;
  receiver.constructor[SPECIES] = function () {
    called = true;
    return /^/g;
  };
  var iterator = call(nativeRegExpMatchAll, receiver, '');
  return !called || iterator.next().done || !iterator.next().done;
});

// ES5 constructors reject flags when the pattern is a RegExp.
// ChakraCore (EdgeHTML) stringifies the RegExp when `@@match` is false.
var ES5RegExp = fails(function () {
  var re = /a/;
  re[MATCH] = false;
  return String(new RegExp(re, 'i')) !== '/a/i';
}) && RegExp;

// core-js 2 or a later wrapper around it can ignore @@matchAll and repeat empty matches.
var DELEGATES_TO_MATCH_ALL = !!nativeMatchAll && !fails(function () {
  var matcher = {};
  // eslint-disable-next-line unicorn/no-immediate-mutation -- ES3 syntax limitation
  matcher[MATCH_ALL] = function () { return 1; };
  return nativeMatchAll('', matcher) !== 1;
});

var WORKS_WITH_NON_GLOBAL_REGEX = DELEGATES_TO_MATCH_ALL && !fails(function () {
  nativeMatchAll('a', /./);
});
var USE_NATIVE = WORKS_WITH_NON_GLOBAL_REGEX && !(IS_PURE && BROKEN_REGEXP_MATCH_ALL);

// Rhino 1.8.0-1.8.1 ignores `Symbol.match` on ordinary objects.
var IGNORES_REGEX_LIKE = DELEGATES_TO_MATCH_ALL && !WORKS_WITH_NON_GLOBAL_REGEX && !fails(function () {
  var regExpLike = { flags: 'i' };
  // eslint-disable-next-line unicorn/no-immediate-mutation -- ES3 syntax limitation
  regExpLike[MATCH] = true;
  nativeMatchAll('a', regExpLike);
});

var $RegExpStringIterator = createIteratorConstructor(function RegExpStringIterator(regexp, string, $global, fullUnicode) {
  setInternalState(this, {
    type: REGEXP_STRING_ITERATOR,
    regexp: regexp,
    string: string,
    global: $global,
    unicode: fullUnicode
  });
}, REGEXP_STRING, function next() {
  var state = getInternalState(this);
  var R = state.regexp;
  var S = state.string;
  if (R === null) return createIterResultObject(undefined, true);
  var match = regExpExec(R, S);
  if (match === null) {
    state.regexp = state.string = null;
    return createIterResultObject(undefined, true);
  }
  if (state.global) {
    if (toString(match[0]) === '') R.lastIndex = advanceStringIndex(S, toLength(R.lastIndex), state.unicode);
    return createIterResultObject(match, false);
  }
  state.regexp = state.string = null;
  return createIterResultObject(match, false);
});

var $matchAll = function (string) {
  var R = anObject(this);
  var S = toString(string);
  var C = speciesConstructor(R, RegExp);
  var flags = toString(getRegExpFlags(R));
  var matcher = new C(
    C === ES5RegExp ? normalizeStringArgument(isRegExp(R) || classof(R) === 'RegExp' ? getRegExpSource(R) : R) : R,
    flags
  );
  var $global = !!~stringIndexOf(flags, 'g');
  var fullUnicode = !!~stringIndexOf(flags, 'u') || !!~stringIndexOf(flags, 'v');
  matcher.lastIndex = toLength(R.lastIndex);
  return new $RegExpStringIterator(matcher, S, $global, fullUnicode);
};

var FORCED = !DELEGATES_TO_MATCH_ALL || WORKS_WITH_NON_GLOBAL_REGEX || IGNORES_REGEX_LIKE || IS_PURE && BROKEN_REGEXP_MATCH_ALL;

// `String.prototype.matchAll` method
// https://tc39.es/ecma262/#sec-string.prototype.matchall
$({ target: 'String', proto: true, forced: FORCED }, {
  matchAll: function matchAll(regexp) {
    var O = requireObjectCoercible(this);
    var flags, S, matcher, rx;
    if (isObject(regexp)) {
      if (isRegExp(regexp)) {
        flags = toString(requireObjectCoercible(getRegExpFlags(regexp)));
        if (!~stringIndexOf(flags, 'g')) throw new $TypeError('`.matchAll` does not allow non-global regexes');
      }
      if (USE_NATIVE) return nativeMatchAll(O, regexp);
      matcher = getMethod(regexp, MATCH_ALL);
      // Pure does not install `@@matchAll`. Only supply it if the key is absent.
      if (IS_PURE && (matcher === undefined && classof(regexp) === 'RegExp' && !(MATCH_ALL in regexp)
        || BROKEN_REGEXP_MATCH_ALL && matcher === nativeRegExpMatchAll)) matcher = $matchAll;
      if (matcher !== undefined) return call(matcher, regexp, O);
    } else if (USE_NATIVE) return nativeMatchAll(O, regexp);
    S = toString(O);
    rx = new RegExp(normalizeStringArgument(regexp), 'g');
    return IS_PURE ? call($matchAll, rx, S) : rx[MATCH_ALL](S);
  }
});

if (!IS_PURE && (!nativeRegExpMatchAll || BROKEN_REGEXP_MATCH_ALL)) defineBuiltIn(RegExpPrototype, MATCH_ALL, $matchAll);

},
234: function (module, exports, require) {
'use strict';
var isObject = require(12);
var classof = require(18);
var wellKnownSymbol = require(37);

var MATCH = wellKnownSymbol('match');

// `IsRegExp` abstract operation
// https://tc39.es/ecma262/#sec-isregexp
module.exports = function (it) {
  var isRegExp;
  return isObject(it) && ((isRegExp = it[MATCH]) !== undefined ? !!isRegExp : classof(it) === 'RegExp');
};

},
235: function (module, exports, require) {
'use strict';
var call = require(6);
var hasOwn = require(23);
var isPrototypeOf = require(24);
var regExpFlagsDetection = require(228);
var regExpFlagsGetterImplementation = require(229);

var RegExpPrototype = RegExp.prototype;

module.exports = regExpFlagsDetection.correct ? function (it) {
  return it.flags;
} : function (it) {
  return (!regExpFlagsDetection.correct && isPrototypeOf(RegExpPrototype, it) && !hasOwn(it, 'flags'))
    ? call(regExpFlagsGetterImplementation, it)
    : it.flags;
};

},
236: function (module, exports, require) {
'use strict';
var getInternalState = require(50).get;
var nativeSource = require(237);

var RegExpPrototype = RegExp.prototype;

// The native matcher only knows the translated pattern when named groups are emulated.
module.exports = function (it) {
  var rawSource = getInternalState(it).rawSource;
  if (rawSource) return rawSource;
  if (nativeSource && it !== RegExpPrototype) try {
    return nativeSource(it);
  } catch (error) { /* RegExp-like object */ }
  return it.source;
};

},
237: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var defineProperty = require(43).f;
var fails = require(5);
var uncurryThis = require(17);
var uncurryThisAccessor = require(89);

var RegExpPrototype = RegExp.prototype;
var getSource = uncurryThisAccessor(RegExpPrototype, 'source', 'get');
var toSource;

// Rhino accepts an own getter, and its native toSource still reads the current matcher after compile.
if (!getSource && DESCRIPTORS && !fails(function () {
  var re = /a/;
  defineProperty(re, 'source', { configurable: true, get: function () { return 'b'; } });
  // eslint-disable-next-line es/no-nonstandard-regexp-prototype-properties -- Rhino's native matcher
  toSource = uncurryThis(RegExpPrototype.toSource);
  return re.source !== 'b' || toSource(re) !== '/a/';
})) {
  var slice = uncurryThis(''.slice);
  var lastIndexOf = uncurryThis(''.lastIndexOf);
  getSource = function (re) {
    var literal = toSource(re);
    return slice(literal, 1, lastIndexOf(literal, '/'));
  };
}

module.exports = getSource;

},
238: function (module, exports, require) {
'use strict';
var charAt = require(232).charAt;

// `AdvanceStringIndex` abstract operation
// https://tc39.es/ecma262/#sec-advancestringindex
module.exports = function (S, index, unicode) {
  return index + (unicode ? charAt(S, index).length || 1 : 1);
};

},
239: function (module, exports, require) {
'use strict';
var call = require(6);
var uncurryThis = require(17);
var anObject = require(45);
var isCallable = require(13);
var hasOwn = require(23);
var classof = require(18);
var getOwnPropertyDescriptor = require(3).f;
var getInternalState = require(50).get;
var regexpExec = require(240);

var $TypeError = TypeError;
var RegExpPrototype = RegExp.prototype;
var IS_PATCHED = !!getInternalState(regexpExec).patchedRegExpExec;
var indexOf = uncurryThis(''.indexOf);

var isSharedLegacyExec = function (exec, state) {
  if (!IS_PATCHED || !isCallable(exec)) return false;
  state = state || getInternalState(exec);
  return !state.patchedRegExpExec &&
    typeof state.source == 'string' &&
    indexOf(state.source, 'function exec(') !== -1 &&
    (getOwnPropertyDescriptor(RegExpPrototype, 'exec') || {}).value === exec;
};

// `RegExpExec` abstract operation
// https://tc39.es/ecma262/#sec-regexpexec
// when `stopOnGlobalNull` is truthy, returns `false` if our built-in `exec` exhausted a non-sticky search
var regExpExec = module.exports = function (R, S, stopOnGlobalNull) {
  var exec = R.exec;
  if (!isCallable(exec)) {
    if (classof(R) !== 'RegExp') throw new $TypeError('RegExp#exec called on incompatible receiver');
    exec = regexpExec;
  } else if (exec !== regexpExec && isSharedLegacyExec(exec) && !hasOwn(R, 'exec')) {
    // if an older core-js copy (>= 3.7.0, or without WeakMap) replaced `RegExp.prototype.exec`, run ours instead
    exec = regexpExec;
  }
  var internal = stopOnGlobalNull && getInternalState(exec).patchedRegExpExec;
  if (isCallable(internal)) return internal(R, S);
  var result = call(exec, R, S);
  if (result !== null) anObject(result);
  return result;
};

regExpExec.isSharedLegacyExec = isSharedLegacyExec;

},
240: function (module, exports, require) {
'use strict';
/* eslint-disable regexp/no-empty-capturing-group, regexp/no-empty-group, regexp/no-lazy-ends -- testing */
/* eslint-disable regexp/no-useless-quantifier -- testing */
var globalThis = require(2);
var call = require(6);
var uncurryThis = require(17);
var classof = require(18);
var fails = require(5);
var toLength = require(65);
var toString = require(69);
var regexpFlags = require(229);
var getRegExpSource = require(236);
var stickyHelpers = require(241);
var shared = require(38);
var create = require(103);
var createProperty = require(125);
var getOwnPropertyDescriptorModule = require(3);
var InternalStateModule = require(50);
var UNSUPPORTED_DOT_ALL = require(242);
var UNSUPPORTED_NCG = require(243);

var enforceInternalState = InternalStateModule.enforce;
var getInternalState = InternalStateModule.get;
var nativeReplace = shared('native-string-replace', String.prototype.replace);
var nativeExec = RegExp.prototype.exec;
var patchedExec = nativeExec;
var charAt = uncurryThis(''.charAt);
var indexOf = uncurryThis(''.indexOf);
var replace = uncurryThis(''.replace);
var stringSlice = uncurryThis(''.slice);

var UPDATES_LAST_INDEX_WRONG = (function () {
  var re1 = /a/;
  var re2 = /b*/g;
  call(nativeExec, re1, 'a');
  call(nativeExec, re2, 'a');
  return re1.lastIndex !== 0 || re2.lastIndex !== 0;
})();

var UNSUPPORTED_Y = stickyHelpers.BROKEN_CARET;

// nonparticipating capturing group, copied from es5-shim's String#split patch.
var NPCG_INCLUDED = /()??/.exec('')[1] !== undefined;

var PATCH = UPDATES_LAST_INDEX_WRONG || NPCG_INCLUDED || UNSUPPORTED_Y || UNSUPPORTED_DOT_ALL || UNSUPPORTED_NCG;

var setGroups = function (re, groups) {
  var object = re.groups = create(null);
  for (var i = 0; i < groups.length; i++) {
    var group = groups[i];
    var name = group[0];
    // Assignment to `__proto__` loses the capture in Safari <= 5.1, Chrome < 28 and NodeJS 0.10.
    // Chrome 25-27 also forbids redefining `__proto__`, so the capture is still lost there.
    if (name !== '__proto__' || !getOwnPropertyDescriptorModule.f(object, name)) {
      createProperty(object, name, re[group[1]]);
    }
  }
};

var nativeExecState = getInternalState(nativeExec);

// reuse an already-installed compatible core-js wrapper; upgrade an older core-js wrapper even if feature probes pass
if ((PATCH || nativeExecState.source) && !nativeExecState.patchedRegExpExec) {
  // V8 4.9-5.6 and Rhino 1.7.15-1.8.1 can skip ahead with `$`, Safari 10-11.0 with alternatives of different lengths.
  var BROKEN_STICKY_POSITION = !UNSUPPORTED_Y && fails(function () {
    var $RegExp = globalThis.RegExp;
    return call(nativeExec, $RegExp('$', 'y'), 'ab') !== null ||
      call(nativeExec, $RegExp('a|bc', 'y'), 'xa') !== null;
  });

  // Keep the original RegExp receiver check across copies of core-js.
  shared('native-regexp-exec', nativeExec);
  // returns `false` (instead of `null`) when an unanchored search exhausted the remainder of the string
  var execInternal = function (re, string) {
    var state = getInternalState(re);
    var str = toString(string);
    var raw = state.raw;
    var result, reCopy, lastIndex, source, prev;

    if (raw) {
      raw.lastIndex = re.lastIndex;
      result = execInternal(raw, str);
      // only a global or sticky regexp writes `lastIndex`, so a frozen one without these flags keeps working
      // the state covers UC Browser, where a working native `y` flag is not observable via `.sticky`
      if (raw.global || raw.sticky || state.sticky) re.lastIndex = raw.lastIndex;

      if (result && state.groups) setGroups(result, state.groups);

      return result;
    }

    var sticky = UNSUPPORTED_Y && re.sticky;
    var flags = call(regexpFlags, re);
    var strCopy = str;

    if (sticky || NPCG_INCLUDED) source = getRegExpSource(re);
    if (sticky) {
      if (re.lastIndex > str.length) {
        re.lastIndex = 0;
        return null;
      }
      flags = replace(flags, 'y', '');
      if (indexOf(flags, 'g') === -1) {
        flags += 'g';
      }

      strCopy = stringSlice(str, re.lastIndex);
      // the previous character keeps the left context of the position for `^`, `\b` and `\B`
      if (re.lastIndex > 0) {
        prev = charAt(str, re.lastIndex - 1);
        source = '[\\s\\S](?:' + source + ')';
        // replace a leading surrogate so it does not pair with a trailing one at `lastIndex` under the `u` flag
        strCopy = (prev >= '\uD800' && prev <= '\uDBFF' ? ' ' : prev) + strCopy;
      }
      // ^(? + rx + ) is needed, in combination with some str slicing, to
      // simulate the 'y' flag.
      reCopy = new RegExp('^(?:' + source + ')', flags);
    }

    if (NPCG_INCLUDED) {
      reCopy = new RegExp('^' + source + '$(?!\\s)', flags);
    }
    var checkPosition = BROKEN_STICKY_POSITION && indexOf(flags, 'y') !== -1;
    if (checkPosition) {
      // Convert an object only once, before the native exec reads lastIndex.
      var rawLastIndex = re.lastIndex;
      lastIndex = toLength(rawLastIndex);
      if (lastIndex !== rawLastIndex && classof(re) === 'RegExp') re.lastIndex = lastIndex;
    } else if (UPDATES_LAST_INDEX_WRONG) lastIndex = re.lastIndex;

    var match = call(nativeExec, sticky ? reCopy : re, strCopy);

    // Under `u`, a match can start before lastIndex if it points into a surrogate pair.
    if (checkPosition && match && match.index > lastIndex) {
      re.lastIndex = 0;
      return null;
    }
    if (sticky) {
      // with the `m` flag, the leading `^` matches also at the start of later lines
      if (match && match.index > 0) match = null;
      if (match) {
        match.input = str;
        match[0] = stringSlice(match[0], prev ? 1 : 0);
        match.index = re.lastIndex;
        re.lastIndex += match[0].length;
      } else re.lastIndex = 0;
    } else if (UPDATES_LAST_INDEX_WRONG && match) {
      re.lastIndex = re.global ? match.index + match[0].length : lastIndex;
    }
    if (NPCG_INCLUDED && match && match.length > 1) {
      // Fix browsers whose `exec` methods don't consistently return `undefined`
      // for NPCG, like IE8. NOTE: This doesn't work for /(.?)?/
      call(nativeReplace, match[0], reCopy, function () {
        for (var i = 1; i < arguments.length - 2; i++) {
          if (arguments[i] === undefined) match[i] = undefined;
        }
      });
    }

    if (match && state.groups) setGroups(match, state.groups);

    return match || (UNSUPPORTED_Y && !sticky ? false : null);
  };
  patchedExec = function exec(string) {
    return execInternal(this, string) || null;
  };
  var execState = enforceInternalState(patchedExec);
  execState.patchedRegExpExec = execInternal;
  execState.skipsLastIndex = BROKEN_STICKY_POSITION;
}

module.exports = patchedExec;

},
241: function (module, exports, require) {
'use strict';
var fails = require(5);
var globalThis = require(2);

// babel-minify and Closure Compiler transpiles RegExp('a', 'y') -> /a/y and it causes SyntaxError
var $RegExp = globalThis.RegExp;

var UNSUPPORTED_Y = fails(function () {
  var re = $RegExp('a', 'y');
  re.lastIndex = 2;
  return re.exec('abcd') !== null;
});

// UC Browser bug
// https://github.com/zloirock/core-js/issues/1008
var MISSED_STICKY = UNSUPPORTED_Y || fails(function () {
  return !$RegExp('a', 'y').sticky;
});

var BROKEN_CARET = UNSUPPORTED_Y || fails(function () {
  // https://bugzilla.mozilla.org/show_bug.cgi?id=773687
  var re = $RegExp('^r', 'gy');
  re.lastIndex = 2;
  if (re.exec('str') !== null) return true;
  // older core-js sticky emulation matched empty patterns past the end of the string
  re = $RegExp('(?:)', 'gy');
  re.lastIndex = 2;
  return re.exec('a') !== null;
});

module.exports = {
  BROKEN_CARET: BROKEN_CARET,
  MISSED_STICKY: MISSED_STICKY,
  UNSUPPORTED_Y: UNSUPPORTED_Y
};

},
242: function (module, exports, require) {
'use strict';
var fails = require(5);
var globalThis = require(2);

// babel-minify and Closure Compiler transpiles RegExp('.', 's') -> /./s and it causes SyntaxError
var $RegExp = globalThis.RegExp;

module.exports = fails(function () {
  var re = $RegExp('.', 's');
  return !(re.dotAll && re.test('\n') && re.flags === 's');
});

},
243: function (module, exports, require) {
'use strict';
var fails = require(5);
var globalThis = require(2);

// babel-minify and Closure Compiler transpiles RegExp('(?<a>b)', 'g') -> /(?<a>b)/g and it causes SyntaxError
var $RegExp = globalThis.RegExp;

module.exports = fails(function () {
  var re = $RegExp('(?<a>b)', 'g');
  return re.exec('b').groups.a !== 'b' ||
    'b'.replace(re, '$<a>c') !== 'bc';
});

},
244: function (module, exports, require) {
'use strict';
var $ = require(1);
var $padEnd = require(245).end;
var FORCED = require(247);

// `String.prototype.padEnd` method
// https://tc39.es/ecma262/#sec-string.prototype.padend
$({ target: 'String', proto: true, forced: FORCED }, {
  padEnd: function padEnd(maxLength /* , fillString = ' ' */) {
    return $padEnd(this, maxLength, arguments.length > 1 ? arguments[1] : undefined);
  }
});

},
245: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var toLength = require(65);
var toString = require(69);
var $repeat = require(246);
var requireObjectCoercible = require(14);

var repeat = uncurryThis($repeat);
var stringSlice = uncurryThis(''.slice);
var floor = Math.floor;

// `String.prototype.{ padStart, padEnd }` methods implementation
var createMethod = function (IS_END) {
  return function ($this, maxLength, fillString) {
    var S = toString(requireObjectCoercible($this));
    var intMaxLength = toLength(maxLength);
    var stringLength = S.length;
    if (intMaxLength <= stringLength) return S;
    var fillStr = fillString === undefined ? ' ' : toString(fillString);
    var fillLen, stringFiller;
    if (fillStr === '') return S;
    fillLen = intMaxLength - stringLength;
    // without an extra copy of the filler since it could exceed the maximum string length
    stringFiller = repeat(fillStr, floor(fillLen / fillStr.length)) + stringSlice(fillStr, 0, fillLen % fillStr.length);
    return IS_END ? S + stringFiller : stringFiller + S;
  };
};

module.exports = {
  // `String.prototype.padStart` method
  // https://tc39.es/ecma262/#sec-string.prototype.padstart
  start: createMethod(false),
  // `String.prototype.padEnd` method
  // https://tc39.es/ecma262/#sec-string.prototype.padend
  end: createMethod(true)
};

},
246: function (module, exports, require) {
'use strict';
var toIntegerOrInfinity = require(62);
var toString = require(69);
var requireObjectCoercible = require(14);

var $RangeError = RangeError;
var floor = Math.floor;

// `String.prototype.repeat` method implementation
// https://tc39.es/ecma262/#sec-string.prototype.repeat
module.exports = function repeat(count) {
  var str = toString(requireObjectCoercible(this));
  var result = '';
  var n = toIntegerOrInfinity(count);
  if (n < 0 || n === Infinity) throw new $RangeError('Wrong number of repetitions');
  for (;n > 0; (n = floor(n / 2)) && (str += str)) if (n % 2) result += str;
  return result;
};

},
247: function (module, exports, require) {
'use strict';
var V8_VERSION = require(29);
var WEBKIT = require(140);

// Safari 10.0 and all browsers on iOS 10.0-10.2 can return a wrong result
// https://github.com/zloirock/core-js/issues/280
// https://bugs.webkit.org/show_bug.cgi?id=161944
var WEBKIT_BUG = WEBKIT === 602;

// V8 ~ Chrome 57-63 returns a short string instead of throwing an error if the length is too big
// V8 ~ Chrome 64-69 throws this error even with an empty filler
// detected by the version since a probe of the first bug crashes Rhino with an out of memory error
var V8_BUG = V8_VERSION && V8_VERSION < 70;

module.exports = WEBKIT_BUG || V8_BUG;

},
248: function (module, exports, require) {
'use strict';
var $ = require(1);
var $padStart = require(245).start;
var FORCED = require(247);

// `String.prototype.padStart` method
// https://tc39.es/ecma262/#sec-string.prototype.padstart
$({ target: 'String', proto: true, forced: FORCED }, {
  padStart: function padStart(maxLength /* , fillString = ' ' */) {
    return $padStart(this, maxLength, arguments.length > 1 ? arguments[1] : undefined);
  }
});

},
249: function (module, exports, require) {
'use strict';
/* eslint-disable es/no-string-prototype-replaceall -- safe */
var $ = require(1);
var globalThis = require(2);
var call = require(6);
var uncurryThis = require(17);
var requireObjectCoercible = require(14);
var isCallable = require(13);
var isObject = require(12);
var classof = require(18);
var isRegExp = require(234);
var toString = require(69);
var getMethod = require(33);
var getRegExpFlags = require(235);
var getSubstitution = require(250);
var fails = require(5);
var wellKnownSymbol = require(37);
var IS_PURE = require(26);

var MATCH = wellKnownSymbol('match');
var REPLACE = wellKnownSymbol('replace');
// babel-minify and Closure Compiler can turn RegExp('(?=.)', 'gu') into /(?=.)/gu, a SyntaxError in engines without `u`.
var $RegExp = globalThis.RegExp;
var $TypeError = TypeError;
var indexOf = uncurryThis(''.indexOf);
var replace = uncurryThis(''.replace);
var stringSlice = uncurryThis(''.slice);
var max = Math.max;

// Safari 13.1 calls a null `@@replace`. Rhino 1.7.15-1.8.1 ignores it.
// es-shims string.prototype.replaceall 1.0.6 checks the global flag even when `@@match` is false.
// Some polyfills delegate to `String#replace`, replacing only the first literal match.
var FORCED = !!''.replaceAll && fails(function () {
  var re = /a/;
  re[MATCH] = false;
  re[REPLACE] = null;
  // eslint-disable-next-line regexp/no-missing-g-flag -- `@@match` is false
  if ('a/a//a/'.replaceAll(re, '') !== 'a') return true;
  // JSC before Safari 16.5 / Bun 0.7.1 splits surrogate pairs after empty Unicode matches.
  // https://commits.webkit.org/264365@main
  // This probe misses empty replacements in Safari 16.5-17.6 and Bun 0.7.1-1.1.0 (WebKit 276031@main).
  // Avoid an empty match at the end of the string. Older core-js polyfills can loop there.
  var unicodeRe;
  try {
    unicodeRe = $RegExp('(?=.)', 'gu');
  } catch (error) { return false; }
  return '\uD83D\uDE00'.replaceAll(unicodeRe, '-') !== '-\uD83D\uDE00';
});

// `String.prototype.replaceAll` method
// https://tc39.es/ecma262/#sec-string.prototype.replaceall
$({ target: 'String', proto: true, forced: FORCED }, {
  replaceAll: function replaceAll(searchValue, replaceValue) {
    var O = requireObjectCoercible(this);
    var flags, replacer, string, searchString, functionalReplace, searchLength, advanceBy, position, replacement;
    var endOfLastMatch = 0;
    var result = '';
    if (isObject(searchValue)) {
      if (isRegExp(searchValue)) {
        flags = toString(requireObjectCoercible(getRegExpFlags(searchValue)));
        if (!~indexOf(flags, 'g')) throw new $TypeError('`.replaceAll` does not allow non-global regexes');
      }
      replacer = getMethod(searchValue, REPLACE);
      if (replacer !== undefined) return call(replacer, searchValue, O, replaceValue);
      // In pure mode or another realm, RegExp.prototype can lack `@@replace`.
      if (IS_PURE && classof(searchValue) === 'RegExp' && !(REPLACE in searchValue)) {
        return replace(toString(O), searchValue, replaceValue);
      }
    }
    string = toString(O);
    searchString = toString(searchValue);
    functionalReplace = isCallable(replaceValue);
    if (!functionalReplace) replaceValue = toString(replaceValue);
    searchLength = searchString.length;
    advanceBy = max(1, searchLength);
    position = indexOf(string, searchString);
    while (position !== -1) {
      replacement = functionalReplace
        ? toString(replaceValue(searchString, position, string))
        : getSubstitution(searchString, string, position, [], undefined, replaceValue);
      result += stringSlice(string, endOfLastMatch, position) + replacement;
      endOfLastMatch = position + searchLength;
      position = position + advanceBy > string.length ? -1 : indexOf(string, searchString, position + advanceBy);
    }
    if (endOfLastMatch < string.length) {
      result += stringSlice(string, endOfLastMatch);
    }
    return result;
  }
});

},
250: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var toObject = require(11);
var toString = require(69);

var charAt = uncurryThis(''.charAt);
var indexOf = uncurryThis(''.indexOf);
var stringSlice = uncurryThis(''.slice);

// `GetSubstitution` abstract operation
// https://tc39.es/ecma262/#sec-getsubstitution
// the template is parsed without a regexp - it would be observable via a patched `RegExp.prototype.exec`
// and the legacy static `RegExp` properties
module.exports = function (matched, str, position, captures, namedCaptures, replacement) {
  var m = captures.length;
  var result = '';
  var index = 0;
  var start, ch, next, n, end, capture;
  if (namedCaptures !== undefined) namedCaptures = toObject(namedCaptures);
  while ((start = indexOf(replacement, '$', index)) !== -1) {
    if (start > index) result += stringSlice(replacement, index, start);
    ch = charAt(replacement, start + 1);
    index = start + 2;
    if (ch === '$') result += '$';
    else if (ch === '&') result += matched;
    else if (ch === '`') result += stringSlice(str, 0, position);
    else if (ch === "'") result += stringSlice(str, position + matched.length);
    else if (ch === '<' && namedCaptures !== undefined) {
      end = indexOf(replacement, '>', index);
      if (end === -1) {
        // without a closing bracket, the rest of the template has no named references
        namedCaptures = undefined;
        result += '$<';
      } else {
        capture = namedCaptures[stringSlice(replacement, index, end)];
        index = end + 1;
        if (capture !== undefined) result += toString(capture);
      }
    } else if (ch >= '0' && ch <= '9') {
      n = +ch;
      // two digits exceeding the number of captures are one digit followed by a literal digit
      if (n * 10 <= m) {
        next = charAt(replacement, index);
        if (next >= '0' && next <= '9' && n * 10 + +next <= m) {
          n = n * 10 + +next;
          ch += next;
          index++;
        }
      }
      if (n === 0 || n > m) result += '$' + ch;
      else if (captures[n - 1] !== undefined) result += captures[n - 1];
    } else {
      result += '$';
      index = start + 1;
    }
  }
  if (index < replacement.length) result += index ? stringSlice(replacement, index) : replacement;
  return result;
};

},
251: function (module, exports, require) {
'use strict';
// TODO: Remove this line from `core-js@4`
require(252);
var $ = require(1);
var trimEnd = require(253);

// `String.prototype.trimEnd` method
// https://tc39.es/ecma262/#sec-string.prototype.trimend
// eslint-disable-next-line es/no-string-prototype-trimstart-trimend -- safe
$({ target: 'String', proto: true, name: 'trimEnd', forced: ''.trimEnd !== trimEnd }, {
  trimEnd: trimEnd
});

},
252: function (module, exports, require) {
'use strict';
var $ = require(1);
var trimEnd = require(253);

// `String.prototype.trimRight` method
// https://tc39.es/ecma262/#sec-string.prototype.trimend
// eslint-disable-next-line es/no-string-prototype-trimleft-trimright -- safe
$({ target: 'String', proto: true, name: 'trimEnd', forced: ''.trimRight !== trimEnd }, {
  trimRight: trimEnd
});

},
253: function (module, exports, require) {
'use strict';
var $trimEnd = require(254).end;
var forcedStringTrimMethod = require(256);

// `String.prototype.{ trimEnd, trimRight }` method
// https://tc39.es/ecma262/#sec-string.prototype.trimend
// https://tc39.es/ecma262/#String.prototype.trimright
module.exports = forcedStringTrimMethod('trimEnd') ? function trimEnd() {
  return $trimEnd(this);
// eslint-disable-next-line es/no-string-prototype-trimstart-trimend -- safe
} : ''.trimEnd;

},
254: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var requireObjectCoercible = require(14);
var toString = require(69);
var whitespaces = require(255);

var charAt = uncurryThis(''.charAt);
var indexOf = uncurryThis(''.indexOf);
var stringSlice = uncurryThis(''.slice);

// `String.prototype.{ trim, trimStart, trimEnd, trimLeft, trimRight }` methods implementation
var createMethod = function (TYPE) {
  return function ($this) {
    var string = toString(requireObjectCoercible($this));
    var start = 0;
    var end = string.length;
    // without regular expressions since they change legacy static properties like `RegExp.$1`
    if (TYPE & 1) while (start < end && indexOf(whitespaces, charAt(string, start)) !== -1) start++;
    if (TYPE & 2) while (start < end && indexOf(whitespaces, charAt(string, end - 1)) !== -1) end--;
    return stringSlice(string, start, end);
  };
};

module.exports = {
  // `String.prototype.{ trimLeft, trimStart }` methods
  // https://tc39.es/ecma262/#sec-string.prototype.trimstart
  start: createMethod(1),
  // `String.prototype.{ trimRight, trimEnd }` methods
  // https://tc39.es/ecma262/#sec-string.prototype.trimend
  end: createMethod(2),
  // `String.prototype.trim` method
  // https://tc39.es/ecma262/#sec-string.prototype.trim
  trim: createMethod(3)
};

},
255: function (module, exports, require) {
'use strict';
// a string of all valid unicode whitespaces
module.exports = '\u0009\u000A\u000B\u000C\u000D\u0020\u00A0\u1680\u2000\u2001\u2002' +
  '\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u202F\u205F\u3000\u2028\u2029\uFEFF';

},
256: function (module, exports, require) {
'use strict';
var PROPER_FUNCTION_NAME = require(48).PROPER;
var fails = require(5);
var whitespaces = require(255);

var non = '\u200B\u0085\u180E';

// check that a method works with the correct list
// of whitespaces and has a correct name
module.exports = function (METHOD_NAME) {
  return fails(function () {
    return !!whitespaces[METHOD_NAME]()
      || non[METHOD_NAME]() !== non
      // Safari 12.0 `trimStart` removes U+180E, but `non` does not start with it
      || !'\u180E'[METHOD_NAME]()
      || (PROPER_FUNCTION_NAME && whitespaces[METHOD_NAME].name !== METHOD_NAME);
  });
};

},
257: function (module, exports, require) {
'use strict';
// TODO: Remove this line from `core-js@4`
require(258);
var $ = require(1);
var trimStart = require(259);

// `String.prototype.trimStart` method
// https://tc39.es/ecma262/#sec-string.prototype.trimstart
// eslint-disable-next-line es/no-string-prototype-trimstart-trimend -- safe
$({ target: 'String', proto: true, name: 'trimStart', forced: ''.trimStart !== trimStart }, {
  trimStart: trimStart
});

},
258: function (module, exports, require) {
'use strict';
var $ = require(1);
var trimStart = require(259);

// `String.prototype.trimLeft` method
// https://tc39.es/ecma262/#String.prototype.trimleft
// eslint-disable-next-line es/no-string-prototype-trimleft-trimright -- safe
$({ target: 'String', proto: true, name: 'trimStart', forced: ''.trimLeft !== trimStart }, {
  trimLeft: trimStart
});

},
259: function (module, exports, require) {
'use strict';
var $trimStart = require(254).start;
var forcedStringTrimMethod = require(256);

// `String.prototype.{ trimStart, trimLeft }` method
// https://tc39.es/ecma262/#sec-string.prototype.trimstart
// https://tc39.es/ecma262/#String.prototype.trimleft
module.exports = forcedStringTrimMethod('trimStart') ? function trimStart() {
  return $trimStart(this);
// eslint-disable-next-line es/no-string-prototype-trimstart-trimend -- safe
} : ''.trimStart;

},
260: function (module, exports, require) {
'use strict';
var ArrayBufferViewCore = require(261);
var lengthOfArrayLike = require(64);
var toIntegerOrInfinity = require(62);

var aTypedArray = ArrayBufferViewCore.aTypedArray;
var exportTypedArrayMethod = ArrayBufferViewCore.exportTypedArrayMethod;

// `%TypedArray%.prototype.at` method
// https://tc39.es/ecma262/#sec-%typedarray%.prototype.at
exportTypedArrayMethod('at', function at(index) {
  var O = aTypedArray(this);
  var len = lengthOfArrayLike(O);
  var relativeIndex = toIntegerOrInfinity(index);
  var k = relativeIndex >= 0 ? relativeIndex : len + relativeIndex;
  return (k < 0 || k >= len) ? undefined : O[k];
});

},
261: function (module, exports, require) {
'use strict';
var NATIVE_ARRAY_BUFFER = require(262);
var DESCRIPTORS = require(4);
var globalThis = require(2);
var isCallable = require(13);
var isObject = require(12);
var hasOwn = require(23);
var classof = require(129);
var tryToString = require(35);
var createNonEnumerableProperty = require(42);
var defineBuiltIn = require(46);
var defineBuiltInAccessor = require(70);
var isPrototypeOf = require(24);
var getPrototypeOf = require(101);
var setPrototypeOf = require(88);
var wellKnownSymbol = require(37);
var uid = require(39);
var InternalStateModule = require(50);

var enforceInternalState = InternalStateModule.enforce;
var getInternalState = InternalStateModule.get;
var Int8Array = globalThis.Int8Array;
var Int8ArrayPrototype = Int8Array && Int8Array.prototype;
var Uint8ClampedArray = globalThis.Uint8ClampedArray;
var Uint8ClampedArrayPrototype = Uint8ClampedArray && Uint8ClampedArray.prototype;
var TypedArray = Int8Array && getPrototypeOf(Int8Array);
var TypedArrayPrototype = Int8ArrayPrototype && getPrototypeOf(Int8ArrayPrototype);
var ObjectPrototype = Object.prototype;
var TypeError = globalThis.TypeError;

var TO_STRING_TAG = wellKnownSymbol('toStringTag');
var TYPED_ARRAY_TAG = uid('TYPED_ARRAY_TAG');
var TYPED_ARRAY_CONSTRUCTOR = 'TypedArrayConstructor';
// Fixing native typed arrays in Opera Presto crashes the browser, see #595
var NATIVE_ARRAY_BUFFER_VIEWS = NATIVE_ARRAY_BUFFER && !!setPrototypeOf && classof(globalThis.opera) !== 'Opera';
var TYPED_ARRAY_TAG_REQUIRED = false;
var NAME, Constructor, Prototype;

var TypedArrayConstructorsList = {
  Int8Array: 1,
  Uint8Array: 1,
  Uint8ClampedArray: 1,
  Int16Array: 2,
  Uint16Array: 2,
  Int32Array: 4,
  Uint32Array: 4,
  Float32Array: 4,
  Float64Array: 8
};

var OptionalTypedArrayConstructorsList = {
  Float16Array: 2,
  BigInt64Array: 8,
  BigUint64Array: 8
};

var isView = function isView(it) {
  if (!isObject(it)) return false;
  var klass = classof(it);
  return klass === 'DataView'
    || hasOwn(TypedArrayConstructorsList, klass)
    || hasOwn(OptionalTypedArrayConstructorsList, klass);
};

var getTypedArrayConstructor = function (it) {
  var proto = getPrototypeOf(it);
  if (!isObject(proto)) return;
  var state = getInternalState(proto);
  return (state && hasOwn(state, TYPED_ARRAY_CONSTRUCTOR)) ? state[TYPED_ARRAY_CONSTRUCTOR] : getTypedArrayConstructor(proto);
};

var isTypedArray = function (it) {
  if (!isObject(it)) return false;
  var klass = classof(it);
  return hasOwn(TypedArrayConstructorsList, klass)
    || hasOwn(OptionalTypedArrayConstructorsList, klass);
};

var aTypedArray = function (it) {
  if (isTypedArray(it)) return it;
  throw new TypeError('Target is not a typed array');
};

var aTypedArrayConstructor = function (C) {
  if (isCallable(C) && (!setPrototypeOf || isPrototypeOf(TypedArray, C))) return C;
  throw new TypeError(tryToString(C) + ' is not a typed array constructor');
};

var exportTypedArrayMethod = function (KEY, property, forced, options) {
  if (!DESCRIPTORS) return;
  if (forced) for (var ARRAY in TypedArrayConstructorsList) {
    var TypedArrayConstructor = globalThis[ARRAY];
    if (TypedArrayConstructor && hasOwn(TypedArrayConstructor.prototype, KEY)) try {
      delete TypedArrayConstructor.prototype[KEY];
    } catch (error) {
      // old WebKit bug - some methods are non-configurable
      try {
        TypedArrayConstructor.prototype[KEY] = property;
      } catch (error2) { /* empty */ }
    }
  }
  if (!TypedArrayPrototype[KEY] || forced) {
    defineBuiltIn(TypedArrayPrototype, KEY, forced ? property
      : NATIVE_ARRAY_BUFFER_VIEWS && Int8ArrayPrototype[KEY] || property, options);
  }
};

var exportTypedArrayStaticMethod = function (KEY, property, forced) {
  var ARRAY, TypedArrayConstructor;
  if (!DESCRIPTORS) return;
  if (setPrototypeOf) {
    if (forced) for (ARRAY in TypedArrayConstructorsList) {
      TypedArrayConstructor = globalThis[ARRAY];
      if (TypedArrayConstructor && hasOwn(TypedArrayConstructor, KEY)) try {
        delete TypedArrayConstructor[KEY];
      } catch (error) { /* empty */ }
    }
    if (!TypedArray[KEY] || forced) {
      // V8 ~ Chrome 49-50 `%TypedArray%` methods are non-writable non-configurable
      try {
        return defineBuiltIn(TypedArray, KEY, forced ? property : NATIVE_ARRAY_BUFFER_VIEWS && TypedArray[KEY] || property);
      } catch (error) { /* empty */ }
    } else return;
  }
  for (ARRAY in TypedArrayConstructorsList) {
    TypedArrayConstructor = globalThis[ARRAY];
    if (TypedArrayConstructor && (!TypedArrayConstructor[KEY] || forced)) {
      defineBuiltIn(TypedArrayConstructor, KEY, property);
    }
  }
};

for (NAME in TypedArrayConstructorsList) {
  Constructor = globalThis[NAME];
  Prototype = Constructor && Constructor.prototype;
  if (Prototype) enforceInternalState(Prototype)[TYPED_ARRAY_CONSTRUCTOR] = Constructor;
  else NATIVE_ARRAY_BUFFER_VIEWS = false;
}

for (NAME in OptionalTypedArrayConstructorsList) {
  Constructor = globalThis[NAME];
  Prototype = Constructor && Constructor.prototype;
  if (Prototype) enforceInternalState(Prototype)[TYPED_ARRAY_CONSTRUCTOR] = Constructor;
}

// WebKit bug - typed arrays constructors prototype is Object.prototype
if (!NATIVE_ARRAY_BUFFER_VIEWS || !isCallable(TypedArray) || TypedArray === Function.prototype) {
  // eslint-disable-next-line no-shadow -- safe
  TypedArray = function TypedArray() {
    throw new TypeError('Incorrect invocation');
  };
  if (NATIVE_ARRAY_BUFFER_VIEWS) for (NAME in TypedArrayConstructorsList) {
    if (globalThis[NAME]) setPrototypeOf(globalThis[NAME], TypedArray);
  }
}

if (!NATIVE_ARRAY_BUFFER_VIEWS || !TypedArrayPrototype || TypedArrayPrototype === ObjectPrototype) {
  TypedArrayPrototype = TypedArray.prototype;
  if (NATIVE_ARRAY_BUFFER_VIEWS) for (NAME in TypedArrayConstructorsList) {
    if (globalThis[NAME]) setPrototypeOf(globalThis[NAME].prototype, TypedArrayPrototype);
  }
}

// WebKit bug - one more object in Uint8ClampedArray prototype chain
if (NATIVE_ARRAY_BUFFER_VIEWS && getPrototypeOf(Uint8ClampedArrayPrototype) !== TypedArrayPrototype) {
  setPrototypeOf(Uint8ClampedArrayPrototype, TypedArrayPrototype);
}

if (DESCRIPTORS && !hasOwn(TypedArrayPrototype, TO_STRING_TAG)) {
  TYPED_ARRAY_TAG_REQUIRED = true;
  defineBuiltInAccessor(TypedArrayPrototype, TO_STRING_TAG, {
    configurable: true,
    get: function () {
      return isObject(this) ? this[TYPED_ARRAY_TAG] : undefined;
    }
  });
  for (NAME in TypedArrayConstructorsList) if (globalThis[NAME]) {
    createNonEnumerableProperty(globalThis[NAME].prototype, TYPED_ARRAY_TAG, NAME);
  }
}

module.exports = {
  NATIVE_ARRAY_BUFFER_VIEWS: NATIVE_ARRAY_BUFFER_VIEWS,
  TYPED_ARRAY_TAG: TYPED_ARRAY_TAG_REQUIRED && TYPED_ARRAY_TAG,
  aTypedArray: aTypedArray,
  aTypedArrayConstructor: aTypedArrayConstructor,
  exportTypedArrayMethod: exportTypedArrayMethod,
  exportTypedArrayStaticMethod: exportTypedArrayStaticMethod,
  getTypedArrayConstructor: getTypedArrayConstructor,
  isView: isView,
  isTypedArray: isTypedArray,
  TypedArray: TypedArray,
  TypedArrayPrototype: TypedArrayPrototype
};

},
262: function (module, exports, require) {
'use strict';
// eslint-disable-next-line es/no-typed-arrays -- safe
module.exports = typeof ArrayBuffer != 'undefined' && typeof DataView != 'undefined';

},
263: function (module, exports, require) {
'use strict';
var ArrayBufferViewCore = require(261);
var $findLast = require(119).findLast;

var aTypedArray = ArrayBufferViewCore.aTypedArray;
var exportTypedArrayMethod = ArrayBufferViewCore.exportTypedArrayMethod;

// `%TypedArray%.prototype.findLast` method
// https://tc39.es/ecma262/#sec-%typedarray%.prototype.findlast
exportTypedArrayMethod('findLast', function findLast(predicate /* , thisArg */) {
  return $findLast(aTypedArray(this), predicate, arguments.length > 1 ? arguments[1] : undefined);
});

},
264: function (module, exports, require) {
'use strict';
var ArrayBufferViewCore = require(261);
var $findLastIndex = require(119).findLastIndex;

var aTypedArray = ArrayBufferViewCore.aTypedArray;
var exportTypedArrayMethod = ArrayBufferViewCore.exportTypedArrayMethod;

// `%TypedArray%.prototype.findLastIndex` method
// https://tc39.es/ecma262/#sec-%typedarray%.prototype.findlastindex
exportTypedArrayMethod('findLastIndex', function findLastIndex(predicate /* , thisArg */) {
  return $findLastIndex(aTypedArray(this), predicate, arguments.length > 1 ? arguments[1] : undefined);
});

},
265: function (module, exports, require) {
'use strict';
var Int8Array = require(2).Int8Array;
var ArrayBufferViewCore = require(261);
var $includes = require(59).includes;
var fails = require(5);

var aTypedArray = ArrayBufferViewCore.aTypedArray;
var exportTypedArrayMethod = ArrayBufferViewCore.exportTypedArrayMethod;

// Hermes skips converting `fromIndex` when `searchElement` is not numeric
var FORCED = !!Int8Array && fails(function () {
  var single = new Int8Array(1);
  // eslint-disable-next-line no-throw-literal -- required for testing
  var thrower = { valueOf: function () { throw 1; } };
  // eslint-disable-next-line unicorn/no-unnecessary-boolean-comparison -- require exactly false
  return new Int8Array(0).includes(0, thrower) !== false
    || single.includes() !== false
    || !fails(function () { single.includes('x', thrower); });
});

// `%TypedArray%.prototype.includes` method
// https://tc39.es/ecma262/#sec-%typedarray%.prototype.includes
exportTypedArrayMethod('includes', function includes(searchElement /* , fromIndex */) {
  return $includes(aTypedArray(this), searchElement, arguments.length > 1 ? arguments[1] : undefined);
}, FORCED);

},
266: function (module, exports, require) {
'use strict';
var lengthOfArrayLike = require(64);
var ArrayBufferViewCore = require(261);

var aTypedArray = ArrayBufferViewCore.aTypedArray;
var exportTypedArrayMethod = ArrayBufferViewCore.exportTypedArrayMethod;
var getTypedArrayConstructor = ArrayBufferViewCore.getTypedArrayConstructor;

// `%TypedArray%.prototype.toReversed` method
// https://tc39.es/ecma262/#sec-%typedarray%.prototype.toreversed
exportTypedArrayMethod('toReversed', function toReversed() {
  var O = aTypedArray(this);
  var len = lengthOfArrayLike(O);
  var A = new (getTypedArrayConstructor(O))(len);
  var k = 0;
  for (; k < len; k++) A[k] = O[len - k - 1];
  return A;
});

},
267: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var ArrayBufferViewCore = require(261);
var uncurryThis = require(17);
var aCallable = require(34);
var arrayFromConstructorAndList = require(210);
var fails = require(5);

var aTypedArray = ArrayBufferViewCore.aTypedArray;
var getTypedArrayConstructor = ArrayBufferViewCore.getTypedArrayConstructor;
var exportTypedArrayMethod = ArrayBufferViewCore.exportTypedArrayMethod;
var sort = uncurryThis(ArrayBufferViewCore.TypedArrayPrototype.sort);
var Float16Array = globalThis.Float16Array;

// V8 12.4 - 13.4 with `Float16Array` enabled (Deno 1.43 - 2.2.4) sorts its values by bits without a comparator
var FLOAT16_SORT_BY_BITS = !!Float16Array && fails(function () {
  return new Float16Array([1, -1]).toSorted()[0] !== -1;
});

// `%TypedArray%.prototype.toSorted` method
// https://tc39.es/ecma262/#sec-%typedarray%.prototype.tosorted
exportTypedArrayMethod('toSorted', function toSorted(compareFn) {
  if (compareFn !== undefined) aCallable(compareFn);
  var O = aTypedArray(this);
  var A = arrayFromConstructorAndList(getTypedArrayConstructor(O), O);
  return sort(A, compareFn);
}, FLOAT16_SORT_BY_BITS);

},
268: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var ArrayBufferViewCore = require(261);
var isBigIntArray = require(269);
var lengthOfArrayLike = require(64);
var toIntegerOrInfinity = require(62);
var toBigInt = require(270);

var aTypedArray = ArrayBufferViewCore.aTypedArray;
var getTypedArrayConstructor = ArrayBufferViewCore.getTypedArrayConstructor;
var exportTypedArrayMethod = ArrayBufferViewCore.exportTypedArrayMethod;

var $RangeError = RangeError;
var BigInt64Array = globalThis.BigInt64Array;

var PROPER_ORDER = function () {
  try {
    // eslint-disable-next-line no-throw-literal, es/no-typed-arrays, es/no-array-prototype-with -- required for testing
    new Int8Array(1)['with'](2, { valueOf: function () { throw 8; } });
  } catch (error) {
    // some early implementations, like WebKit, does not follow the final semantic
    // https://github.com/tc39/proposal-change-array-by-copy/pull/86
    return error === 8;
  }
}();

var THROW_ON_VALID_ARGUMENTS = PROPER_ORDER && function () {
  try {
    // Bug in WebKit. It should truncate a negative fractional index to zero, but instead throws an error
    // eslint-disable-next-line es/no-typed-arrays, es/no-array-prototype-with -- required for testing
    new Int8Array(1)['with'](-0.5, 1);
    // Bug in Rhino 1.9. It converts the value with ToNumber instead of ToBigInt on BigInt arrays
    // https://github.com/mozilla/rhino/pull/2467
    // eslint-disable-next-line es/no-bigint -- required for testing
    if (BigInt64Array) new BigInt64Array(1)['with'](0, BigInt(1));
  } catch (error) {
    return true;
  }
}();

// `%TypedArray%.prototype.with` method
// https://tc39.es/ecma262/#sec-%typedarray%.prototype.with
exportTypedArrayMethod('with', { 'with': function (index, value) {
  var O = aTypedArray(this);
  var len = lengthOfArrayLike(O);
  var relativeIndex = toIntegerOrInfinity(index);
  var actualIndex = relativeIndex < 0 ? len + relativeIndex : relativeIndex;
  var numericValue = isBigIntArray(O) ? toBigInt(value) : +value;
  if (actualIndex >= len || actualIndex < 0) throw new $RangeError('Incorrect index');
  var A = new (getTypedArrayConstructor(O))(len);
  var k = 0;
  for (; k < len; k++) A[k] = k === actualIndex ? numericValue : O[k];
  return A;
} }['with'], !PROPER_ORDER || THROW_ON_VALID_ARGUMENTS);

},
269: function (module, exports, require) {
'use strict';
var classof = require(129);

module.exports = function (it) {
  var klass = classof(it);
  return klass === 'BigInt64Array' || klass === 'BigUint64Array';
};

},
270: function (module, exports, require) {
'use strict';
var toPrimitive = require(20);

var $TypeError = TypeError;

// `ToBigInt` abstract operation
// https://tc39.es/ecma262/#sec-tobigint
module.exports = function (argument) {
  var prim = toPrimitive(argument, 'number');
  if (typeof prim == 'number') throw new $TypeError("Can't convert number to bigint");
  // eslint-disable-next-line es/no-bigint -- safe
  return BigInt(prim);
};

},
271: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var DOMIterables = require(272);
var DOMTokenListPrototype = require(273);
var forEach = require(274);
var createNonEnumerableProperty = require(42);

var handlePrototype = function (CollectionPrototype) {
  // some Chrome versions have non-configurable methods on DOMTokenList
  if (CollectionPrototype && CollectionPrototype.forEach !== forEach) try {
    createNonEnumerableProperty(CollectionPrototype, 'forEach', forEach);
  } catch (error) {
    CollectionPrototype.forEach = forEach;
  }
};

for (var COLLECTION_NAME in DOMIterables) {
  if (DOMIterables[COLLECTION_NAME]) {
    handlePrototype(globalThis[COLLECTION_NAME] && globalThis[COLLECTION_NAME].prototype);
  }
}

handlePrototype(DOMTokenListPrototype);

},
272: function (module, exports, require) {
'use strict';
// iterable DOM collections
// flag - `iterable` interface - 'entries', 'keys', 'values', 'forEach' methods
module.exports = {
  AudioTrackList: 0,
  CSSRuleList: 0,
  CSSStyleDeclaration: 0,
  CSSValueList: 0,
  ClientRectList: 0,
  DOMRectList: 0,
  DOMStringList: 0,
  DOMTokenList: 1,
  DataTransferItemList: 0,
  FileList: 0,
  HTMLAllCollection: 0,
  HTMLCollection: 0,
  HTMLFormElement: 0,
  HTMLSelectElement: 0,
  MediaList: 0,
  MimeTypeArray: 0,
  NamedNodeMap: 0,
  NodeList: 1,
  PaintRequestList: 0,
  Plugin: 0,
  PluginArray: 0,
  SVGLengthList: 0,
  SVGNumberList: 0,
  SVGPathSegList: 0,
  SVGPointList: 0,
  SVGStringList: 0,
  SVGTransformList: 0,
  SourceBufferList: 0,
  StyleSheetList: 0,
  TextTrackCueList: 0,
  TextTrackList: 0,
  TouchList: 0,
  VideoTrackList: 0
};

},
273: function (module, exports, require) {
'use strict';
// in old WebKit versions, `element.classList` is not an instance of global `DOMTokenList`
var documentCreateElement = require(41);

var classList = documentCreateElement('span').classList;
var DOMTokenListPrototype = classList && classList.constructor && classList.constructor.prototype;

module.exports = DOMTokenListPrototype === Object.prototype ? undefined : DOMTokenListPrototype;

},
274: function (module, exports, require) {
'use strict';
var $forEach = require(275).forEach;
var arrayMethodIsStrict = require(151);

var STRICT_METHOD = arrayMethodIsStrict('forEach');

// `Array.prototype.forEach` method implementation
// https://tc39.es/ecma262/#sec-array.prototype.foreach
module.exports = !STRICT_METHOD ? function forEach(callbackfn /* , thisArg */) {
  return $forEach(this, callbackfn, arguments.length > 1 ? arguments[1] : undefined);
// eslint-disable-next-line es/no-array-prototype-foreach -- safe
} : [].forEach;

},
275: function (module, exports, require) {
'use strict';
var hasIndex = require(60);
var bind = require(108);
var IndexedObject = require(16);
var toObject = require(11);
var lengthOfArrayLike = require(64);
var arraySpeciesCreate = require(126);
var createProperty = require(125);

// `Array.prototype.{ forEach, map, filter, some, every, find, findIndex, filterReject }` methods implementation
var createMethod = function (TYPE) {
  var IS_MAP = TYPE === 1;
  var IS_FILTER = TYPE === 2;
  var IS_SOME = TYPE === 3;
  var IS_EVERY = TYPE === 4;
  var IS_FIND_INDEX = TYPE === 6;
  var IS_FILTER_REJECT = TYPE === 7;
  var NO_HOLES = TYPE === 5 || IS_FIND_INDEX;
  return function ($this, callbackfn, that) {
    var O = toObject($this);
    var self = IndexedObject(O);
    var length = lengthOfArrayLike(self);
    var boundFunction = bind(callbackfn, that);
    var index = 0;
    var resIndex = 0;
    var target = IS_MAP ? arraySpeciesCreate($this, length) : IS_FILTER || IS_FILTER_REJECT ? arraySpeciesCreate($this, 0) : undefined;
    var value, result;
    for (;length > index; index++) if (NO_HOLES || hasIndex(self, index)) {
      value = self[index];
      result = boundFunction(value, index, O);
      if (TYPE) {
        if (IS_MAP) createProperty(target, index, result);    // map
        else if (result) switch (TYPE) {
          case 3: return true;                                // some
          case 5: return value;                               // find
          case 6: return index;                               // findIndex
          case 2: createProperty(target, resIndex++, value);  // filter
        } else switch (TYPE) {
          case 4: return false;                               // every
          case 7: createProperty(target, resIndex++, value);  // filterReject
        }
      }
    }
    return IS_FIND_INDEX ? -1 : IS_SOME || IS_EVERY ? IS_EVERY : target;
  };
};

module.exports = {
  // `Array.prototype.forEach` method
  // https://tc39.es/ecma262/#sec-array.prototype.foreach
  forEach: createMethod(0),
  // `Array.prototype.map` method
  // https://tc39.es/ecma262/#sec-array.prototype.map
  map: createMethod(1),
  // `Array.prototype.filter` method
  // https://tc39.es/ecma262/#sec-array.prototype.filter
  filter: createMethod(2),
  // `Array.prototype.some` method
  // https://tc39.es/ecma262/#sec-array.prototype.some
  some: createMethod(3),
  // `Array.prototype.every` method
  // https://tc39.es/ecma262/#sec-array.prototype.every
  every: createMethod(4),
  // `Array.prototype.find` method
  // https://tc39.es/ecma262/#sec-array.prototype.find
  find: createMethod(5),
  // `Array.prototype.findIndex` method
  // https://tc39.es/ecma262/#sec-array.prototype.findindex
  findIndex: createMethod(6),
  // `Array.prototype.filterReject` method
  // https://github.com/tc39/proposal-array-filtering
  filterReject: createMethod(7)
};

},
276: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var DOMIterables = require(272);
var DOMTokenListPrototype = require(273);
var ArrayIteratorMethods = require(142);
var createNonEnumerableProperty = require(42);
var setToStringTag = require(84);
var wellKnownSymbol = require(37);

var ITERATOR = wellKnownSymbol('iterator');
var ArrayValues = ArrayIteratorMethods.values;

var handlePrototype = function (CollectionPrototype, COLLECTION_NAME) {
  if (CollectionPrototype) {
    // some Chrome versions have non-configurable methods on DOMTokenList
    if (CollectionPrototype[ITERATOR] !== ArrayValues) try {
      createNonEnumerableProperty(CollectionPrototype, ITERATOR, ArrayValues);
    } catch (error) {
      CollectionPrototype[ITERATOR] = ArrayValues;
    }
    setToStringTag(CollectionPrototype, COLLECTION_NAME, true);
    if (DOMIterables[COLLECTION_NAME]) for (var METHOD_NAME in ArrayIteratorMethods) {
      // some Chrome versions have non-configurable methods on DOMTokenList
      if (CollectionPrototype[METHOD_NAME] !== ArrayIteratorMethods[METHOD_NAME]) try {
        createNonEnumerableProperty(CollectionPrototype, METHOD_NAME, ArrayIteratorMethods[METHOD_NAME]);
      } catch (error) {
        CollectionPrototype[METHOD_NAME] = ArrayIteratorMethods[METHOD_NAME];
      }
    }
  }
};

for (var COLLECTION_NAME in DOMIterables) {
  handlePrototype(globalThis[COLLECTION_NAME] && globalThis[COLLECTION_NAME].prototype, COLLECTION_NAME);
}

handlePrototype(DOMTokenListPrototype, 'DOMTokenList');

},
277: function (module, exports, require) {
'use strict';
var $ = require(1);
var globalThis = require(2);
var getBuiltIn = require(22);
var createPropertyDescriptor = require(9);
var defineProperty = require(43).f;
var hasOwn = require(23);
var anInstance = require(180);
var inheritIfRequired = require(93);
var normalizeStringArgument = require(94);
var DOMExceptionConstants = require(278);
var clearErrorStack = require(97);
var DESCRIPTORS = require(4);
var IS_PURE = require(26);

var DOM_EXCEPTION = 'DOMException';
var Error = clearErrorStack.UnwrappedError || getBuiltIn('Error');
var NativeDOMException = getBuiltIn(DOM_EXCEPTION);

var $DOMException = function DOMException() {
  anInstance(this, DOMExceptionPrototype);
  var argumentsLength = arguments.length;
  var message = normalizeStringArgument(argumentsLength < 1 ? undefined : arguments[0]);
  var name = normalizeStringArgument(argumentsLength < 2 ? undefined : arguments[1], 'Error');
  var that = new NativeDOMException(message, name);
  var error = new Error(message);
  error.name = name;
  defineProperty(that, 'stack', createPropertyDescriptor(1, clearErrorStack(error.stack, 1, name + message)));
  inheritIfRequired(that, this, $DOMException);
  return that;
};

var DOMExceptionPrototype = $DOMException.prototype = NativeDOMException.prototype;

var ERROR_HAS_STACK = 'stack' in new Error(DOM_EXCEPTION);
var DOM_EXCEPTION_HAS_STACK = 'stack' in new NativeDOMException(1, 2);

// eslint-disable-next-line es/no-object-getownpropertydescriptor -- safe
var descriptor = DESCRIPTORS && Object.getOwnPropertyDescriptor(globalThis, DOM_EXCEPTION);

// Bun ~ 0.1.1 DOMException have incorrect descriptor and we can't redefine it
// https://github.com/oven-sh/bun/issues/399
var BUGGY_DESCRIPTOR = !!descriptor && !(descriptor.writable && descriptor.configurable);

var FORCED_CONSTRUCTOR = ERROR_HAS_STACK && !BUGGY_DESCRIPTOR && !DOM_EXCEPTION_HAS_STACK;
// not read back from the global after the export: Safari 26 can still return the replaced native there
var PolyfilledDOMException = FORCED_CONSTRUCTOR ? $DOMException : NativeDOMException;

// `DOMException` constructor patch for `.stack` where it's required
// https://webidl.spec.whatwg.org/#es-DOMException-specialness
$({ global: true, constructor: true, forced: IS_PURE || FORCED_CONSTRUCTOR }, { // TODO: fix export logic
  DOMException: PolyfilledDOMException
});

var PolyfilledDOMExceptionPrototype = PolyfilledDOMException.prototype;

if (PolyfilledDOMExceptionPrototype.constructor !== PolyfilledDOMException) {
  if (!IS_PURE) {
    defineProperty(PolyfilledDOMExceptionPrototype, 'constructor', createPropertyDescriptor(1, PolyfilledDOMException));
  }

  for (var key in DOMExceptionConstants) if (hasOwn(DOMExceptionConstants, key)) {
    var constant = DOMExceptionConstants[key];
    var constantName = constant.s;
    if (!hasOwn(PolyfilledDOMException, constantName)) {
      defineProperty(PolyfilledDOMException, constantName, createPropertyDescriptor(6, constant.c));
    }
  }
}

},
278: function (module, exports, require) {
'use strict';
module.exports = {
  IndexSizeError: { s: 'INDEX_SIZE_ERR', c: 1, m: 1 },
  DOMStringSizeError: { s: 'DOMSTRING_SIZE_ERR', c: 2, m: 0 },
  HierarchyRequestError: { s: 'HIERARCHY_REQUEST_ERR', c: 3, m: 1 },
  WrongDocumentError: { s: 'WRONG_DOCUMENT_ERR', c: 4, m: 1 },
  InvalidCharacterError: { s: 'INVALID_CHARACTER_ERR', c: 5, m: 1 },
  NoDataAllowedError: { s: 'NO_DATA_ALLOWED_ERR', c: 6, m: 0 },
  NoModificationAllowedError: { s: 'NO_MODIFICATION_ALLOWED_ERR', c: 7, m: 1 },
  NotFoundError: { s: 'NOT_FOUND_ERR', c: 8, m: 1 },
  NotSupportedError: { s: 'NOT_SUPPORTED_ERR', c: 9, m: 1 },
  InUseAttributeError: { s: 'INUSE_ATTRIBUTE_ERR', c: 10, m: 1 },
  InvalidStateError: { s: 'INVALID_STATE_ERR', c: 11, m: 1 },
  SyntaxError: { s: 'SYNTAX_ERR', c: 12, m: 1 },
  InvalidModificationError: { s: 'INVALID_MODIFICATION_ERR', c: 13, m: 1 },
  NamespaceError: { s: 'NAMESPACE_ERR', c: 14, m: 1 },
  InvalidAccessError: { s: 'INVALID_ACCESS_ERR', c: 15, m: 1 },
  ValidationError: { s: 'VALIDATION_ERR', c: 16, m: 0 },
  TypeMismatchError: { s: 'TYPE_MISMATCH_ERR', c: 17, m: 1 },
  SecurityError: { s: 'SECURITY_ERR', c: 18, m: 1 },
  NetworkError: { s: 'NETWORK_ERR', c: 19, m: 1 },
  AbortError: { s: 'ABORT_ERR', c: 20, m: 1 },
  URLMismatchError: { s: 'URL_MISMATCH_ERR', c: 21, m: 1 },
  QuotaExceededError: { s: 'QUOTA_EXCEEDED_ERR', c: 22, m: 1 },
  TimeoutError: { s: 'TIMEOUT_ERR', c: 23, m: 1 },
  InvalidNodeTypeError: { s: 'INVALID_NODE_TYPE_ERR', c: 24, m: 1 },
  DataCloneError: { s: 'DATA_CLONE_ERR', c: 25, m: 1 }
};

},
279: function (module, exports, require) {
'use strict';
var getBuiltIn = require(22);
var setToStringTag = require(84);

var DOM_EXCEPTION = 'DOMException';

// `DOMException.prototype[@@toStringTag]` property
setToStringTag(getBuiltIn(DOM_EXCEPTION), DOM_EXCEPTION);

},
280: function (module, exports, require) {
'use strict';
// TODO: Remove this module from `core-js@4` since it's split to modules listed below
require(281);
require(282);

},
281: function (module, exports, require) {
'use strict';
var $ = require(1);
var globalThis = require(2);
var clearImmediate = require(183).clear;

// `clearImmediate` method
// http://w3c.github.io/setImmediate/#si-clearImmediate
$({ global: true, bind: true, enumerable: true, forced: globalThis.clearImmediate !== clearImmediate }, {
  clearImmediate: clearImmediate
});

},
282: function (module, exports, require) {
'use strict';
var $ = require(1);
var globalThis = require(2);
var setTask = require(183).set;
var schedulersFix = require(283);

// https://github.com/oven-sh/bun/issues/1633
var setImmediate = globalThis.setImmediate ? schedulersFix(setTask, false) : setTask;

// `setImmediate` method
// http://w3c.github.io/setImmediate/#si-setImmediate
$({ global: true, bind: true, enumerable: true, forced: globalThis.setImmediate !== setImmediate }, {
  setImmediate: setImmediate
});

},
283: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var apply = require(86);
var isCallable = require(13);
var ENVIRONMENT = require(31);
var USER_AGENT = require(30);
var arraySlice = require(209);
var validateArgumentsLength = require(184);

var Function = globalThis.Function;
// dirty IE9- and Bun 0.3.0- checks
// The environment can be detected by a user agent in a context without the global of this runtime, like a `vm` context
var Bun = ENVIRONMENT === 'BUN' && globalThis.Bun;
var bunVersion = Bun && Bun.version;
var WRAP = /MSIE .\./.test(USER_AGENT) || typeof bunVersion == 'string' && (function () {
  var version = bunVersion.split('.');
  return version.length < 3 || version[0] === '0' && (version[1] < 3 || version[1] === '3' && version[2] === '0');
})();

// IE9- / Bun 0.3.0- setTimeout / setInterval / setImmediate additional parameters fix
// https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#timers
// https://github.com/oven-sh/bun/issues/1633
module.exports = function (scheduler, hasTimeArg) {
  var firstParamIndex = hasTimeArg ? 2 : 1;
  return WRAP ? function (handler, timeout /* , ...arguments */) {
    var boundArgs = validateArgumentsLength(arguments.length, 1) > firstParamIndex;
    var fn = isCallable(handler) ? handler : Function(handler);
    var params = boundArgs ? arraySlice(arguments, firstParamIndex) : [];
    var callback = boundArgs ? function () {
      apply(fn, this, params);
    } : fn;
    return hasTimeArg ? scheduler(callback, timeout) : scheduler(callback);
  } : scheduler;
};

},
284: function (module, exports, require) {
'use strict';
var $ = require(1);
var microtaskModule = require(186);
var aCallable = require(34);
var validateArgumentsLength = require(184);

var microtask = microtaskModule.enqueue;

// `queueMicrotask` method
// https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#dom-queuemicrotask
$({ global: true, enumerable: true, dontCallGetSet: true, forced: microtaskModule.forced }, {
  queueMicrotask: function queueMicrotask(fn) {
    validateArgumentsLength(arguments.length, 1);
    microtask(aCallable(fn));
  }
});

},
285: function (module, exports, require) {
'use strict';
var $ = require(1);
var globalThis = require(2);
var call = require(6);
var defineBuiltInAccessor = require(70);
var DESCRIPTORS = require(4);
var fails = require(5);

var $TypeError = TypeError;
// eslint-disable-next-line es/no-object-defineproperty -- safe
var defineProperty = Object.defineProperty;
var INCORRECT_VALUE = globalThis.self !== globalThis;
var selfGlobalReceiver;

var validateReceiver = function (receiver) {
  if (receiver === undefined || receiver === null || receiver === selfGlobalReceiver) return globalThis;
  // approximate foreign globals by their Math
  if (receiver === globalThis || typeof receiver.Math == 'object') return receiver;
  throw new $TypeError('Illegal invocation');
};

// `self` getter
// https://html.spec.whatwg.org/multipage/nav-history-apis.html#dom-self
try {
  if (DESCRIPTORS) {
    // eslint-disable-next-line es/no-object-getownpropertydescriptor -- safe
    var descriptor = Object.getOwnPropertyDescriptor(globalThis, 'self');
    // some engines have `self`, but with incorrect descriptor or receiver checks
    // https://github.com/denoland/deno/issues/15765
    if (INCORRECT_VALUE || !descriptor || !descriptor.get || !descriptor.enumerable || !fails(function () {
      // Bun and Deno getters accept invalid receivers
      // https://github.com/oven-sh/bun/issues/47793
      // https://github.com/denoland/deno/issues/37119
      call(descriptor.get, {});
    })) {
      defineBuiltInAccessor(globalThis, 'self', {
        get: function self() {
          if (selfGlobalReceiver === undefined) selfGlobalReceiver = this;
          return validateReceiver(this);
        },
        set: function self(value) {
          var target = validateReceiver(this);
          // FF < 12 overwrites the property replaced in its own setter with the setter result, unless the setter deletes it
          delete target.self;
          defineProperty(target, 'self', {
            value: value,
            writable: true,
            configurable: true,
            enumerable: true
          });
        },
        configurable: true,
        enumerable: true
      });
      // Node vm contexts may pass a different receiver; capture it during initialization
      // the assignment preserves the read when minifying
      selfGlobalReceiver = globalThis.self && selfGlobalReceiver;
    }
  } else $({ global: true, enumerable: true, forced: INCORRECT_VALUE }, {
    self: globalThis
  });
} catch (error) { /* empty */ }

},
286: function (module, exports, require) {
'use strict';
var IS_PURE = require(26);
var $ = require(1);
var globalThis = require(2);
var getBuiltIn = require(22);
var getBuiltInPrototypeMethod = require(156);
var call = require(6);
var uncurryThis = require(109);
var uncurryThisAccessor = require(89);
var getPrototypeOf = require(101);
var getOwnPropertyDescriptor = require(3).f;
var fails = require(5);
var uid = require(39);
var isCallable = require(13);
var isConstructor = require(128);
var isNullOrUndefined = require(15);
var isObject = require(12);
var isRawJSON = require(287);
var isSymbol = require(21);
var getIteratorRecord = require(289);
var iterateSimple = require(291);
var anObject = require(45);
var classof = require(129);
var InternalStateModule = require(50);
var hasOwn = require(23);
var createProperty = require(125);
var createNonEnumerableProperty = require(42);
var defineProperty = require(43).f;
var lengthOfArrayLike = require(64);
var validateArgumentsLength = require(184);
var getRegExpFlags = require(235);
var getRegExpSource = require(236);
var MapHelpers = require(292);
var SetHelpers = require(293);
var mapIterate = require(294);
var setIterate = require(295);
var detachTransferable = require(296);
var isDetached = require(299);
var arrayBufferByteLength = require(297);
var copyBytes = require(303);
var ENVIRONMENT = require(31);
var ERROR_STACK_INSTALLABLE = require(98);
var PROPER_STRUCTURED_CLONE_TRANSFER = require(302);

var Object = globalThis.Object;
var Array = globalThis.Array;
var Date = globalThis.Date;
var Error = globalThis.Error;
var TypeError = globalThis.TypeError;
var PerformanceMark = globalThis.PerformanceMark;
var DOMException = getBuiltIn('DOMException');
var Map = MapHelpers.Map;
var mapHas = MapHelpers.has;
var mapGet = MapHelpers.get;
var mapSet = MapHelpers.set;
var mapRemove = MapHelpers.remove;
var Set = SetHelpers.Set;
var setAdd = SetHelpers.add;
var setHas = SetHelpers.has;
var setRemove = SetHelpers.remove;
var objectKeys = getBuiltIn('Object', 'keys');
var push = uncurryThis([].push);
var thisBooleanValue = uncurryThis(true.valueOf);
var thisNumberValue = uncurryThis(1.1.valueOf);
var thisStringValue = uncurryThis(''.valueOf);
var thisTimeValue = uncurryThis(Date.prototype.getTime);
var PERFORMANCE_MARK = uid('structuredClone');
var DATA_CLONE_ERROR = 'DataCloneError';
var TRANSFERRING = 'Transferring';
var TRANSFER_BUFFERS = {};
var SHARED_OBJECTS = {};
// Native validation finishes before serialization reaches this getter, without transferring anything.
var transferCheck = PROPER_STRUCTURED_CLONE_TRANSFER && defineProperty({}, 'value', {
  enumerable: true,
  get: function () { throw transferCheck; }
});

var checkBasicSemantic = function (structuredCloneImplementation) {
  return !fails(function () {
    var set1 = new globalThis.Set([7]);
    var set2 = structuredCloneImplementation(set1);
    var number = structuredCloneImplementation(Object(7));
    return set2 === set1 || !set2.has(7) || !isObject(number) || +number !== 7;
  }) && structuredCloneImplementation;
};

var checkErrorsCloning = function (structuredCloneImplementation, $Error) {
  return !fails(function () {
    var error = new $Error();
    var test = structuredCloneImplementation({ a: error, b: error });
    return !(test && test.a === test.b && test.a instanceof $Error && test.a.stack === error.stack);
  });
};

// https://github.com/whatwg/html/pull/5749
var checkNewErrorsCloningSemantic = function (structuredCloneImplementation) {
  return !fails(function () {
    var test = structuredCloneImplementation(new globalThis.AggregateError([1], PERFORMANCE_MARK, { cause: 3 }));
    return test.name !== 'AggregateError' || test.errors[0] !== 1 || test.message !== PERFORMANCE_MARK || test.cause !== 3;
  });
};

// FF94+, Safari 15.4+, Chrome 98+, NodeJS 17.0+, Deno 1.13+
// FF<103 and Safari implementations can't clone errors
// https://bugzilla.mozilla.org/show_bug.cgi?id=1556604
// FF103 can clone errors, but `.stack` of clone is an empty string
// https://bugzilla.mozilla.org/show_bug.cgi?id=1778762
// FF104+ fixed it on usual errors, but not on DOMExceptions
// https://bugzilla.mozilla.org/show_bug.cgi?id=1777321
// Chrome <102 returns `null` if cloned object contains multiple references to one error
// https://issues.chromium.org/issues/42202488
// NodeJS implementation can't clone DOMExceptions
// https://github.com/nodejs/node/issues/41038
// only FF103+ supports new (html/5749) error cloning semantic
var nativeStructuredClone = globalThis.structuredClone;
var nativeRestrictedStructuredClone = checkBasicSemantic(nativeStructuredClone);
// modern engines trust any `structuredClone` with transfers, but not one that fails basic cloning
var PROPER_TRANSFER = PROPER_STRUCTURED_CLONE_TRANSFER && !!nativeRestrictedStructuredClone;
// Deno 1.13 can transfer MessagePorts even though ArrayBuffer transfer is unavailable.
// https://github.com/denoland/deno/pull/11840
var NATIVE_TRANSFER = PROPER_TRANSFER || ENVIRONMENT === 'DENO' && !!nativeRestrictedStructuredClone;
// Native preflight relies on transfer-list validation preceding serialization.
// Deno validates non-buffer entries after serialization, so the sentinel getter
// hides invalid entries; newer Deno also detaches ArrayBuffers before the getter.
// Deno 1.13 additionally wraps getter exceptions in DataCloneError, losing the sentinel.
// Probe with a harmless invalid entry and record getter access without throwing.
// If serialization starts, skip native preflight and use the type checks below.
var PROPER_TRANSFER_VALIDATION = PROPER_TRANSFER && !fails(function () {
  var serialized = false;
  var value = defineProperty({}, 'value', { enumerable: true, get: function () { serialized = true; } });
  try {
    nativeStructuredClone(value, { transfer: [{}] });
  } catch (error) { /* empty */ }
  return serialized;
});

var FORCED_REPLACEMENT = IS_PURE
  // Cloudflare Workers cannot clone files and accept duplicate buffers in the transfer list.
  // A direct test with a duplicate buffer detaches it and can invalidate a V8 protector.
  || ENVIRONMENT === 'CLOUDFLARE'
  || !nativeRestrictedStructuredClone
  || !checkErrorsCloning(nativeStructuredClone, Error)
  || !checkErrorsCloning(nativeStructuredClone, DOMException)
  || !checkNewErrorsCloningSemantic(nativeStructuredClone);

// Chrome 82+, Safari 14.1+, Deno 1.11+
// Chrome 78-81 implementation swaps `.name` and `.message` of cloned `DOMException`
// Chrome returns `null` if cloned object contains multiple references to one error
// Safari 14.1 implementation doesn't clone some `RegExp` flags, so requires a workaround
// Safari implementation can't clone errors
// Deno 1.2-1.10 implementations too naive
// NodeJS 16.0+ does not have `PerformanceMark` constructor
// NodeJS <17.2 structured cloning implementation from `performance.mark` is too naive
// and can't clone, for example, `RegExp` or some boxed primitives
// https://github.com/nodejs/node/issues/40840
// no one of those implementations supports new (html/5749) error cloning semantic
var structuredCloneFromMark = !nativeStructuredClone && checkBasicSemantic(function (value) {
  return new PerformanceMark(PERFORMANCE_MARK, { detail: value }).detail;
});

nativeRestrictedStructuredClone = nativeRestrictedStructuredClone || structuredCloneFromMark;

// before Deno 2.8.2 ImageData has no toStringTag
// https://github.com/denoland/deno/pull/33777
var getUntaggedImageDataWidth = ENVIRONMENT === 'DENO' && typeof ImageData == 'function'
  && classof(ImageData.prototype) === 'Object' && uncurryThisAccessor(ImageData.prototype, 'width', 'get');

var throwUncloneable = function (type) {
  throw new DOMException('Uncloneable type: ' + type, DATA_CLONE_ERROR);
};

var throwUnpolyfillable = function (type, action) {
  throw new DOMException((action || 'Cloning') + ' of ' + type + ' cannot be properly polyfilled in this engine', DATA_CLONE_ERROR);
};

var tryNativeRestrictedStructuredClone = function (value, type) {
  if (!nativeRestrictedStructuredClone) throwUnpolyfillable(type);
  return nativeRestrictedStructuredClone(value);
};

var createDataTransfer = function () {
  var dataTransfer;
  try {
    dataTransfer = new globalThis.DataTransfer();
  } catch (error) {
    try {
      dataTransfer = new globalThis.ClipboardEvent('').clipboardData;
    } catch (error2) { /* empty */ }
  }
  return dataTransfer && dataTransfer.items && dataTransfer.files ? dataTransfer : null;
};

// look up getters at call time, including those inherited from `%TypedArray%.prototype`
var getBufferGetter = function (prototype, key) {
  while (prototype && !hasOwn(prototype, key)) prototype = getPrototypeOf(prototype);
  return prototype && uncurryThisAccessor(prototype, key, 'get');
};

var getBufferOption = function (prototype, key, buffer) {
  var get = getBufferGetter(prototype, key);
  return get ? get(buffer) : prototype && prototype[key];
};

// ES2027 `DataView#byteLength` returns 0 on out-of-bounds views, while `getUint8` throws `TypeError`
// (and `RangeError`, possibly from another realm, for an in-bounds empty view)
var isOutOfBoundsDataView = function (prototype, view) {
  try {
    call(prototype.getUint8, view, 0);
    return false;
  } catch (error) {
    return !(error && error.name === 'RangeError');
  }
};

// In Safari 7.1 - 9.1 views of a new or sliced ArrayBuffer expose a different wrapper for the same memory.
// Keep both wrappers distinct while sharing a single copy of the bytes.
// https://bugs.webkit.org/show_bug.cgi?id=154982
var INCORRECT_VIEW_BUFFER = FORCED_REPLACEMENT && !fails(function () {
  var buffer = new globalThis.ArrayBuffer(1);
  return new globalThis.DataView(buffer).buffer === buffer;
});

var cloneBuffer = function (value, map, $type) {
  if (mapHas(map, value)) return mapGet(map, value);

  var type = $type || classof(value);
  var clone, source, target, exposed;

  if (type === 'SharedArrayBuffer') {
    if (nativeRestrictedStructuredClone) try {
      clone = nativeRestrictedStructuredClone(value);
    } catch (error) {
      // browsers reject it without cross-origin isolation, the `PerformanceMark` fallback of Deno 1.11 - always
      if (ENVIRONMENT !== 'DENO') throw error;
    }
    // SharedArrayBuffer should use shared memory, we can't polyfill it, so return the original
    if (!clone || classof(clone) !== 'SharedArrayBuffer') clone = value;
  } else {
    // detached buffers throw in `DataView` and `.slice`, but not in every engine
    if (isDetached(value)) {
      var buffers = mapGet(map, TRANSFER_BUFFERS);
      // A listed buffer will throw during transfer, after the rest of the graph has been serialized.
      if (buffers && setHas(buffers, value)) return null;
      throw new DOMException('ArrayBuffer is detached', DATA_CLONE_ERROR);
    }
    var ArrayBuffer = globalThis.ArrayBuffer;
    if (!ArrayBuffer) throwUnpolyfillable(type);
    var prototype = ArrayBuffer.prototype;
    var resizable = getBufferOption(prototype, 'resizable', value);
    if (INCORRECT_VIEW_BUFFER) {
      // cloneView already passes the buffer exposed by a view.
      if ($type) source = new globalThis.DataView(value);
      exposed = source ? source.buffer : value;
      if (exposed !== value && mapHas(map, exposed)) {
        clone = mapGet(map, mapGet(map, exposed));
        if (clone !== exposed && classof(clone) === type) return clone;
        exposed = null;
      }
    }
    // Allocate directly since `ArrayBuffer#slice` can invoke a user-defined @@species constructor.
    var getByteLength = getBufferGetter(prototype, 'byteLength');
    var length = getByteLength ? getByteLength(value) : arrayBufferByteLength(value);
    var options = resizable ? { maxByteLength: getBufferOption(prototype, 'maxByteLength', value) } : undefined;
    clone = new ArrayBuffer(length, options);
    if (length && fails(function () {
      // Avoid per-index descriptors in polyfilled views and missing prototype methods in old NodeJS.
      var Uint8Array = globalThis.Uint8Array;
      if (!Uint8Array || Uint8Array.sham || !Uint8Array.prototype.set) return true;
      // Older V8 allows fixed buffers larger than a single typed array.
      copyBytes(value, clone, length);
    })) {
      // NodeJS < 0.11.4 rejects empty buffers and defines the methods on each `DataView` instance.
      var DataView = globalThis.DataView;
      if (!DataView) throwUnpolyfillable(type);
      if (!source) source = new DataView(value);
      target = new DataView(clone);
      for (var i = 0; i < length; i++) target.setUint8(i, source.getUint8(i));
    }
    if (exposed) {
      var viewBuffer = (target || new globalThis.DataView(clone)).buffer;
      if (exposed !== value) mapSet(map, exposed, viewBuffer);
      else {
        // The view was cloned first. Keep the original wrapper of the copy for a later buffer reference.
        mapSet(map, viewBuffer, clone);
        clone = viewBuffer;
      }
    }
  }

  mapSet(map, value, clone);

  return clone;
};

var cloneView = function (value, type, map) {
  var C = globalThis[type];
  // in some old engines like Safari 9, typeof C is 'object'
  // on Uint8ClampedArray or some other constructors
  if (!isObject(C)) throwUnpolyfillable(type);
  var prototype = C.prototype;
  var isDataView = type === 'DataView';
  var getViewProperty = function (key) {
    var get = getBufferGetter(prototype, key);
    if (get) return get(value);
    if (isDataView && hasOwn(value, key) && prototype && key in prototype) {
      // Rhino < 1.8 defines data properties on both the view and its prototype.
      // In FF15 an own property shadows the native field and prototype descriptor lookup throws.
      // https://bugzilla.mozilla.org/show_bug.cgi?id=734215
      var descriptor = getOwnPropertyDescriptor(value, key);
      if (!hasOwn(descriptor, 'value') || fails(function () {
        return !hasOwn(getOwnPropertyDescriptor(prototype, key), 'value');
      })) throwUnpolyfillable(type);
      return descriptor.value;
    }
    // these are own properties on `DataView` instances in IE10 and on typed arrays in IE10-11
    return value[key];
  };
  var buffer = getViewProperty('buffer');
  // Old WebKit can return null for the buffer of a detached view.
  // Validate the view even if its buffer has already been cloned.
  if (!buffer || isDetached(buffer)) throw new DOMException('ArrayBuffer is detached', DATA_CLONE_ERROR);
  var bufferType = classof(buffer);
  var isShared = bufferType === 'SharedArrayBuffer';
  var resizable = getBufferOption(getBuiltIn(bufferType, 'prototype'), isShared ? 'growable' : 'resizable', buffer);
  var size = isDataView ? 'byteLength' : 'length';
  var offset, length, cloned, clonedBuffer, byteLength, shared, sharedClone;

  if (nativeRestrictedStructuredClone && resizable) {
    // native cloning validates the view and preserves its length-tracking mode
    cloned = nativeRestrictedStructuredClone(value);
    clonedBuffer = cloned.buffer;
    // older WebKit clones a growable `SharedArrayBuffer` as a resizable `ArrayBuffer` with separate storage
    // https://bugs.webkit.org/show_bug.cgi?id=312016
    sharedClone = isShared && clonedBuffer.growable;
    if (sharedClone) {
      shared = mapGet(map, SHARED_OBJECTS);
      if (!shared) mapSet(map, SHARED_OBJECTS, shared = []);
      push(shared, value);
      push(shared, buffer);
    }
    if ((!isShared || sharedClone) && !mapHas(map, buffer)) {
      mapSet(map, buffer, clonedBuffer);
      return cloned;
    }
    if (sharedClone) return cloned;
    offset = cloned.byteOffset;
    length = cloned[size];
    // probe a temporary copy, never the source or the buffer shared by cloned views
    // nonempty fixed views become out of bounds; empty tracking views grow by one element
    // a copy that cannot be resized hides the mode, like without native cloning the view becomes fixed-length
    byteLength = offset + (length ? 0 : C.BYTES_PER_ELEMENT || 1);
    if (clonedBuffer.resizable && byteLength <= clonedBuffer.maxByteLength) {
      call(getBuiltInPrototypeMethod('ArrayBuffer', 'resize'), clonedBuffer, byteLength);
      if (!fails(function () {
        // polyfilled typed array methods may accept out-of-bounds views
        if (isDataView) {
          if (isOutOfBoundsDataView(prototype, cloned)) return true;
        } else nativeRestrictedStructuredClone(cloned);
        return cloned.byteLength === 0 && length === 0;
      })) length = undefined;
    }
  } else {
    // like native cloning, reject out-of-bounds views: the probe above relies on it when pure core-js uses this polyfill
    // out-of-bounds data views throw `TypeError` on `getUint8`, out-of-bounds typed arrays - on copying
    if (!isShared && resizable && fails(function () {
      if (isDataView) return isOutOfBoundsDataView(prototype, value);
      // eslint-disable-next-line no-new -- thrower
      new C(value);
    })) throw new DOMException(type + ' is out of bounds', DATA_CLONE_ERROR);
    // without native cloning, length-tracking views are cloned as fixed-length views
    offset = getViewProperty('byteOffset');
    length = getViewProperty(size);
  }

  return new C(cloneBuffer(buffer, map), offset, length);
};

var structuredCloneInternal = function (value, map) {
  if (isSymbol(value)) throwUncloneable('Symbol');
  if (!isObject(value)) return value;
  // effectively preserves circular references
  if (mapHas(map, value)) return mapGet(map, value);

  var type = classof(value);
  var C, name, cloned, dataTransfer, i, length, keys, key, entries;

  if (getUntaggedImageDataWidth && type === 'Object') try {
    if (value instanceof ImageData) {
      getUntaggedImageDataWidth(value);
      type = 'ImageData';
    }
  } catch (error) { /* empty */ }

  switch (type) {
    case 'WeakMap':
    case 'WeakSet':
    case 'MessagePort':
    case 'URL':
    case 'URLSearchParams':
      throwUncloneable(type);
      break;
    case 'Array':
      cloned = Array(lengthOfArrayLike(value));
      break;
    case 'Object':
      // raw JSON objects have no tag, so they reach this branch, but their `[[IsRawJSON]]` internal slot makes them
      // not serializable
      if (isRawJSON(value)) throwUncloneable('RawJSON');
      // the global object has `[object Object]` tag in Bun, NodeJS `vm` contexts, IE8- and Safari <= 4
      // eslint-disable-next-line eqeqeq -- IE7-8 `window` and `self` / `globalThis` proxies differ under `===`
      if (value == globalThis) throwUncloneable('global');
      cloned = {};
      break;
    case 'Map':
      cloned = new Map();
      break;
    case 'Set':
      cloned = new Set();
      break;
    case 'RegExp':
      // in this block because of a Safari 14.1 bug
      // old FF does not clone regexes passed to the constructor, so get the source and flags directly
      cloned = new RegExp(getRegExpSource(value), getRegExpFlags(value));
      break;
    case 'Error':
      name = value.name;
      switch (name) {
        case 'AggregateError':
          cloned = new (getBuiltIn(name))([]);
          break;
        case 'EvalError':
        case 'RangeError':
        case 'ReferenceError':
        case 'SuppressedError':
        case 'SyntaxError':
        case 'TypeError':
        case 'URIError':
          cloned = new (getBuiltIn(name))();
          break;
        case 'CompileError':
        case 'LinkError':
        case 'RuntimeError':
          cloned = new (getBuiltIn('WebAssembly', name))();
          break;
        default:
          cloned = new Error();
      }
      break;
    case 'DOMException':
      cloned = new DOMException(value.message, value.name);
      break;
    case 'ArrayBuffer':
    case 'SharedArrayBuffer':
      cloned = cloneBuffer(value, map, type);
      break;
    case 'DataView':
    case 'Int8Array':
    case 'Uint8Array':
    case 'Uint8ClampedArray':
    case 'Int16Array':
    case 'Uint16Array':
    case 'Int32Array':
    case 'Uint32Array':
    case 'Float16Array':
    case 'Float32Array':
    case 'Float64Array':
    case 'BigInt64Array':
    case 'BigUint64Array':
      cloned = cloneView(value, type, map);
      break;
    case 'DOMPoint':
    case 'DOMPointReadOnly':
      try {
        // in Deno 2.8-2.9 native cloning returns plain objects for DOM points
        // https://github.com/denoland/deno/issues/37106
        C = globalThis[type];
        var point = C.prototype.toJSON ? call(C.prototype.toJSON, value) : value;
        cloned = C.fromPoint
          ? C.fromPoint(point)
          : new C(point.x, point.y, point.z, point.w);
      } catch (error) {
        cloned = tryNativeRestrictedStructuredClone(value, type);
      } break;
    case 'DOMQuad':
      try {
        cloned = new DOMQuad(
          structuredCloneInternal(value.p1, map),
          structuredCloneInternal(value.p2, map),
          structuredCloneInternal(value.p3, map),
          structuredCloneInternal(value.p4, map)
        );
      } catch (error) {
        cloned = tryNativeRestrictedStructuredClone(value, type);
      }
      break;
    case 'File':
      if (nativeRestrictedStructuredClone) try {
        cloned = nativeRestrictedStructuredClone(value);
        // NodeJS 20.0.0 bug, https://github.com/nodejs/node/issues/47612
        if (classof(cloned) !== type) cloned = undefined;
      } catch (error) { /* empty */ }
      if (!cloned) try {
        cloned = new File([value], value.name, value);
      } catch (error) { /* empty */ }
      if (!cloned) throwUnpolyfillable(type);
      break;
    case 'FileList':
      // Ladybird `DataTransfer#files` resets `File#lastModified` to the current time
      // https://github.com/LadybirdBrowser/ladybird/issues/16837
      if (nativeRestrictedStructuredClone) try {
        cloned = nativeRestrictedStructuredClone(value);
        if (classof(cloned) === type) break;
      } catch (error) {
        cloned = undefined;
      }
      dataTransfer = createDataTransfer();
      if (dataTransfer) {
        for (i = 0, length = lengthOfArrayLike(value); i < length; i++) {
          dataTransfer.items.add(structuredCloneInternal(value[i], map));
        }
        cloned = dataTransfer.files;
      } else if (!cloned) throwUnpolyfillable(type);
      break;
    case 'ImageData':
      // detached pixel data must throw before the native fallback
      var data = structuredCloneInternal(value.data, map);
      // in Safari 9 ImageData is a constructor, but typeof ImageData is 'object'
      try {
        // the source supplies both colorSpace and pixelFormat
        cloned = new ImageData(data, value.width, value.height, value);
      } catch (error) {
        cloned = tryNativeRestrictedStructuredClone(value, type);
      } break;
    default:
      // native cloning sees objects with polyfilled internal slots as ordinary objects
      if (nativeRestrictedStructuredClone && !(InternalStateModule.has(value) && InternalStateModule.get(value).type)) {
        cloned = nativeRestrictedStructuredClone(value);
      } else switch (type) {
        case 'BigInt':
          // can be a 3rd party polyfill
          cloned = Object(value.valueOf());
          break;
        case 'Boolean':
          cloned = Object(thisBooleanValue(value));
          break;
        case 'Number':
          cloned = Object(thisNumberValue(value));
          break;
        case 'String':
          cloned = Object(thisStringValue(value));
          break;
        case 'Date':
          cloned = new Date(thisTimeValue(value));
          break;
        case 'Blob':
          try {
            cloned = value.slice(0, value.size, value.type);
          } catch (error) {
            throwUnpolyfillable(type);
          } break;
        case 'DOMRect':
        case 'DOMRectReadOnly':
          C = globalThis[type];
          try {
            cloned = C.fromRect
              ? C.fromRect(value)
              : new C(value.x, value.y, value.width, value.height);
          } catch (error) {
            throwUnpolyfillable(type);
          } break;
        case 'DOMMatrix':
        case 'DOMMatrixReadOnly':
          C = globalThis[type];
          try {
            cloned = C.fromMatrix
              ? C.fromMatrix(value)
              : new C(value);
          } catch (error) {
            throwUnpolyfillable(type);
          } break;
        case 'AudioData':
        case 'VideoFrame':
          if (!isCallable(value.clone)) throwUnpolyfillable(type);
          try {
            cloned = value.clone();
          } catch (error) {
            throwUncloneable(type);
          } break;
        case 'CropTarget':
        case 'CryptoKey':
        case 'FileSystemDirectoryHandle':
        case 'FileSystemFileHandle':
        case 'FileSystemHandle':
        case 'GPUCompilationInfo':
        case 'GPUCompilationMessage':
        case 'ImageBitmap':
        case 'RTCCertificate':
        case 'WebAssembly.Module':
          throwUnpolyfillable(type);
          // break omitted
        default:
          throwUncloneable(type);
      }
  }

  mapSet(map, value, cloned);

  switch (type) {
    case 'Array':
    case 'Object':
      keys = objectKeys(value);
      for (i = 0, length = lengthOfArrayLike(keys); i < length; i++) {
        key = keys[i];
        if (hasOwn(value, key)) createProperty(cloned, key, structuredCloneInternal(value[key], map));
      } break;
    case 'Map':
      entries = [];
      value.forEach(function (v, k) {
        push(entries, [k, v]);
      });
      for (i = 0; i < entries.length; i++) {
        mapSet(cloned, structuredCloneInternal(entries[i][0], map), structuredCloneInternal(entries[i][1], map));
      } break;
    case 'Set':
      entries = [];
      value.forEach(function (v) {
        push(entries, v);
      });
      for (i = 0; i < entries.length; i++) {
        setAdd(cloned, structuredCloneInternal(entries[i], map));
      } break;
    case 'Error':
      // in old FF, an own property check is needed to resolve a lazy Error#message
      hasOwn(value, 'message');
      createNonEnumerableProperty(cloned, 'message', structuredCloneInternal(value.message, map));
      if (hasOwn(value, 'cause')) {
        createNonEnumerableProperty(cloned, 'cause', structuredCloneInternal(value.cause, map));
      }
      if (name === 'AggregateError') {
        cloned.errors = structuredCloneInternal(value.errors, map);
      } else if (name === 'SuppressedError') {
        cloned.error = structuredCloneInternal(value.error, map);
        cloned.suppressed = structuredCloneInternal(value.suppressed, map);
      } // break omitted
    case 'DOMException':
      if (ERROR_STACK_INSTALLABLE) {
        createNonEnumerableProperty(cloned, 'stack', structuredCloneInternal(value.stack, map));
      }
  }

  return cloned;
};

// only references in our completed clones are updated; source getters are not revisited
var replaceReferences = function (map, replacements, clone) {
  var replace = function (value) {
    return mapHas(replacements, value) ? mapGet(replacements, value) : value;
  };
  mapIterate(map, function (cloned, original) {
    if (original === SHARED_OBJECTS || original === TRANSFER_BUFFERS) return;
    var type = classof(cloned);
    var entries, keys, key, value, j;
    if (type === 'Map') {
      entries = [];
      mapIterate(cloned, function (v, k) {
        push(entries, [replace(k), replace(v)]);
        mapRemove(cloned, k);
      });
      for (j = 0; j < entries.length; j++) mapSet(cloned, entries[j][0], entries[j][1]);
    } else if (type === 'Set') {
      entries = [];
      setIterate(cloned, function (v) {
        push(entries, replace(v));
        setRemove(cloned, v);
      });
      for (j = 0; j < entries.length; j++) setAdd(cloned, entries[j]);
    } else {
      if (type === 'Array' || type === 'Object') keys = objectKeys(cloned);
      else if (type === 'Error' || type === 'DOMException') keys = ['message', 'cause', 'errors', 'error', 'suppressed', 'stack'];
      if (keys) for (j = 0; j < keys.length; j++) {
        key = keys[j];
        if (hasOwn(cloned, key)) {
          value = cloned[key];
          if (mapHas(replacements, value)) cloned[key] = mapGet(replacements, value);
        }
      }
    }
  });
  return replace(clone);
};

// shared memory has no byte snapshot to take before visiting later properties
var resolveSharedClones = function (map, replacements) {
  var shared = mapGet(map, SHARED_OBJECTS);
  var copies = nativeRestrictedStructuredClone(shared);
  for (var i = 0; i < copies.length; i++) mapSet(replacements, mapGet(map, shared[i]), copies[i]);
};

var prepareTransfer = function (rawTransfer, map) {
  if (!isObject(rawTransfer)) throw new TypeError('Transfer option cannot be converted to a sequence');

  var transfer = [];

  // Web IDL sequence conversion leaves the iterator open if an element cannot be converted.
  iterateSimple(getIteratorRecord(rawTransfer), function (value) {
    push(transfer, anObject(value));
  });

  var i = 0;
  var length = lengthOfArrayLike(transfer);
  var buffers = new Set();
  var nativeTransfer = [];
  var hasObjects = false;
  var value, type, isMedia;

  while (i < length) {
    value = transfer[i++];
    type = classof(value);

    if (type === 'ArrayBuffer' ? setHas(buffers, value) : mapHas(map, value)) {
      throw new DOMException('Duplicate transferable', DATA_CLONE_ERROR);
    }

    if (type === 'ArrayBuffer') {
      if (!(detachTransferable && detachTransferable.isSupported()) && !isCallable(getBuiltInPrototypeMethod('ArrayBuffer', 'transfer'))) {
        throwUnpolyfillable(type, TRANSFERRING);
      }
      setAdd(buffers, value);
      // Keep attached host buffers in mixed-list validation, e.g. Node's untransferable buffer pool.
      if (PROPER_TRANSFER_VALIDATION && length > 1 && !isDetached(value)) push(nativeTransfer, value);
      continue;
    }

    // Native buffer transfer does not imply support for AudioData / VideoFrame transfer.
    isMedia = type === 'AudioData' || type === 'VideoFrame';
    // Deno validates transferables after serialization; WebKit does so for shared buffers.
    if (isMedia || !PROPER_TRANSFER_VALIDATION || type === 'SharedArrayBuffer') switch (type) {
      case 'ImageBitmap':
        if (NATIVE_TRANSFER) break;
        if (!isConstructor(globalThis.OffscreenCanvas)) throwUnpolyfillable(type, TRANSFERRING);
        break;
      case 'AudioData':
      case 'VideoFrame':
        if (!isCallable(value.clone) || !isCallable(value.close)) throwUnpolyfillable(type, TRANSFERRING);
        break;
      case 'MediaSourceHandle':
      case 'MessagePort':
      case 'MIDIAccess':
      case 'OffscreenCanvas':
      case 'ReadableStream':
      case 'RTCDataChannel':
      case 'TransformStream':
      case 'WebTransportReceiveStream':
      case 'WebTransportSendStream':
      case 'WritableStream':
        if (NATIVE_TRANSFER) break;
        throwUnpolyfillable(type, TRANSFERRING);
        // break omitted
      default:
        throw new DOMException('This object cannot be transferred: ' + type, DATA_CLONE_ERROR);
    }

    if (PROPER_TRANSFER_VALIDATION && !isMedia) push(nativeTransfer, value);
    hasObjects = true;
    mapSet(map, value, { type: type });
  }

  if (hasObjects && nativeTransfer.length) {
    try {
      nativeStructuredClone(transferCheck, { transfer: nativeTransfer });
    } catch (error) {
      if (error !== transferCheck) throw error;
    }
  }

  return { list: transfer, buffers: buffers, hasObjects: hasObjects };
};

// Keep the transfer-list order, including buffers, if a later transfer fails.
var performTransfer = function (transfer, map, replacements) {
  var list = transfer.list;
  var value, placeholder, type, transferred, C, canvas, context;
  for (var i = 0; i < list.length; i++) {
    value = list[i];
    if (setHas(transfer.buffers, value)) {
      detachBuffer(value);
      continue;
    }
    placeholder = mapGet(map, value);
    type = placeholder.type;
    transferred = undefined;
    if (NATIVE_TRANSFER && type !== 'AudioData' && type !== 'VideoFrame') {
      transferred = nativeStructuredClone(value, { transfer: [value] });
    } else {
      switch (type) {
        case 'ImageBitmap':
          C = globalThis.OffscreenCanvas;
          try {
            canvas = new C(value.width, value.height);
            context = canvas.getContext('bitmaprenderer');
            context.transferFromImageBitmap(value);
            transferred = canvas.transferToImageBitmap();
          } catch (error) { /* empty */ }
          break;
        case 'AudioData':
        case 'VideoFrame':
          try {
            transferred = value.clone();
            value.close();
          } catch (error) { /* empty */ }
      }
    }
    if (transferred === undefined) throw new DOMException('This object cannot be transferred: ' + type, DATA_CLONE_ERROR);
    mapSet(replacements, placeholder, transferred);
  }
};

var detachBuffer = function (buffer) {
  if (isDetached(buffer)) throw new DOMException('ArrayBuffer is detached', DATA_CLONE_ERROR);
  if (detachTransferable && detachTransferable.isSupported()) {
    detachTransferable(buffer);
  } else {
    var transfer = getBuiltInPrototypeMethod('ArrayBuffer', 'transfer');
    if (!isCallable(transfer)) throwUnpolyfillable('ArrayBuffer', TRANSFERRING);
    call(transfer, buffer);
  }
  if (!isDetached(buffer)) throw new TypeError('ArrayBuffer is not detachable');
};

// `structuredClone` method
// https://html.spec.whatwg.org/multipage/structured-data.html#dom-structuredclone
$({ global: true, enumerable: true, sham: !PROPER_TRANSFER, forced: FORCED_REPLACEMENT }, {
  structuredClone: function structuredClone(value /* , { transfer } */) {
    var options = validateArgumentsLength(arguments.length, 1) > 1 && !isNullOrUndefined(arguments[1]) ? anObject(arguments[1]) : undefined;
    var transfer = options ? options.transfer : undefined;
    var map = isObject(value) ? new Map() : undefined;
    var transfers, replacements;

    if (transfer !== undefined) {
      if (!map) map = new Map();
      transfers = prepareTransfer(transfer, map);
      mapSet(map, TRANSFER_BUFFERS, transfers.buffers);
    }

    var clone = structuredCloneInternal(value, map);
    if (map && mapHas(map, SHARED_OBJECTS)) {
      replacements = new Map();
      resolveSharedClones(map, replacements);
    }

    // Transfer after cloning so views of transferred buffers can be cloned.
    // https://github.com/zloirock/core-js/issues/1265
    if (transfers) {
      if (transfers.hasObjects && !replacements) replacements = new Map();
      performTransfer(transfers, map, replacements);
    }

    return replacements ? replaceReferences(map, replacements, clone) : clone;
  }
});

},
287: function (module, exports, require) {
'use strict';
var getBuiltIn = require(22);
var isObject = require(12);
var getInternalState = require(50).get;
var NATIVE_RAW_JSON = require(288);

// only a native `JSON.isRawJSON` sees the internal slot of native raw JSON objects
module.exports = NATIVE_RAW_JSON ? getBuiltIn('JSON', 'isRawJSON') : function isRawJSON(O) {
  if (!isObject(O)) return false;
  var state = getInternalState(O);
  return !!state && state.type === 'RawJSON';
};

},
288: function (module, exports, require) {
'use strict';
/* eslint-disable es/no-json -- safe */
var fails = require(5);
var enforceInternalState = require(50).enforce;

module.exports = !fails(function () {
  var unsafeInt = '9007199254740993';
  // eslint-disable-next-line es/no-json-rawjson -- feature detection
  var raw = JSON.rawJSON(unsafeInt);
  // eslint-disable-next-line es/no-json-israwjson -- feature detection
  if (!JSON.isRawJSON(raw) || JSON.stringify(raw) !== unsafeInt) return true;
  // JavaScriptCore in Bun 1.1.43 - 1.2.2 frees the structure of raw JSON objects on a GC that finds no such object alive,
  // the next raw JSON object is broken or crashes the engine, https://bugs.webkit.org/show_bug.cgi?id=286154
  // so the checked object stays alive in the state of `JSON`
  enforceInternalState(JSON).raw = raw;
});

},
289: function (module, exports, require) {
'use strict';
var getIterator = require(112);
var getIteratorDirect = require(290);

module.exports = function (argument) {
  return getIteratorDirect(getIterator(argument));
};

},
290: function (module, exports, require) {
'use strict';
// `GetIteratorDirect(obj)` abstract operation
// https://tc39.es/ecma262/#sec-getiteratordirect
module.exports = function (obj) {
  return {
    iterator: obj,
    next: obj.next,
    done: false
  };
};

},
291: function (module, exports, require) {
'use strict';
var call = require(6);
var anObject = require(45);

module.exports = function (record, fn, ITERATOR_INSTEAD_OF_RECORD) {
  var iterator = ITERATOR_INSTEAD_OF_RECORD ? record : record.iterator;
  var next = record.next;
  var step, result;
  while (!(step = anObject(call(next, iterator))).done) {
    result = fn(step.value);
    if (result !== undefined) return result;
  }
};

},
292: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);

// eslint-disable-next-line es/no-map -- safe
var MapPrototype = Map.prototype;

module.exports = {
  // eslint-disable-next-line es/no-map -- safe
  Map: Map,
  set: uncurryThis(MapPrototype.set),
  get: uncurryThis(MapPrototype.get),
  has: uncurryThis(MapPrototype.has),
  remove: uncurryThis(MapPrototype['delete']),
  proto: MapPrototype
};

},
293: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);

// eslint-disable-next-line es/no-set -- safe
var SetPrototype = Set.prototype;

module.exports = {
  // eslint-disable-next-line es/no-set -- safe
  Set: Set,
  add: uncurryThis(SetPrototype.add),
  has: uncurryThis(SetPrototype.has),
  remove: uncurryThis(SetPrototype['delete']),
  proto: SetPrototype
};

},
294: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var iterateSimple = require(291);
var MapHelpers = require(292);

var Map = MapHelpers.Map;
var MapPrototype = MapHelpers.proto;
var forEach = uncurryThis(MapPrototype.forEach);
var entries = uncurryThis(MapPrototype.entries);
var next = entries(new Map()).next;

module.exports = function (map, fn, interruptible) {
  return interruptible ? iterateSimple({ iterator: entries(map), next: next }, function (entry) {
    return fn(entry[1], entry[0]);
  }) : forEach(map, fn);
};

},
295: function (module, exports, require) {
'use strict';
var uncurryThis = require(17);
var iterateSimple = require(291);
var SetHelpers = require(293);

var Set = SetHelpers.Set;
var SetPrototype = SetHelpers.proto;
var forEach = uncurryThis(SetPrototype.forEach);
var keys = uncurryThis(SetPrototype.keys);
var next = keys(new Set()).next;

module.exports = function (set, fn, interruptible) {
  return interruptible ? iterateSimple({ iterator: keys(set), next: next }, fn) : forEach(set, fn);
};

},
296: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var uncurryThis = require(109);
var arrayBufferByteLength = require(297);
var isDetached = require(299);
var enforceInternalState = require(50).enforce;
var postMessage = require(300);
var PROPER_STRUCTURED_CLONE_TRANSFER = require(302);

var structuredClone = globalThis.structuredClone;
var TypeError = globalThis.TypeError;
var supported, nativeTransfer, markDetached;

var isSupported = function () {
  if (supported !== undefined) return supported;
  var ArrayBuffer = globalThis.ArrayBuffer;
  if (!ArrayBuffer) return PROPER_STRUCTURED_CLONE_TRANSFER;
  supported = PROPER_STRUCTURED_CLONE_TRANSFER;
  try {
    // Capture the fallback before installing the transfer polyfill.
    if (supported) nativeTransfer = !postMessage && uncurryThis(ArrayBuffer.prototype.transfer);
    else {
      var buffer = new ArrayBuffer(2);
      if (buffer.byteLength !== 2) return false;
      postMessage(null, [buffer]);
      if (buffer.byteLength !== 0) return false;
      // Firefox 41-44 accepts detached buffers in view constructors and structured cloning.
      markDetached = !isDetached(buffer);
      supported = true;
    }
  } catch (error) { /* empty */ }
  return supported;
};

var detach = function (transferable) {
  if (!isSupported()) throw new TypeError('ArrayBuffer is not detachable');
  if (PROPER_STRUCTURED_CLONE_TRANSFER) {
    structuredClone(transferable, { transfer: [transferable] });
    // A non-native structuredClone can leave the buffer attached.
    if (isDetached(transferable)) return;
  }
  if (postMessage) {
    postMessage(null, [transferable]);
    if (markDetached && arrayBufferByteLength(transferable) === 0) enforceInternalState(transferable).detached = true;
  } else if (nativeTransfer) try {
    nativeTransfer(transferable);
  } catch (error) { /* empty */ }
};

detach.isSupported = isSupported;
// Defer the probe if ArrayBuffer is not installed yet.
module.exports = (PROPER_STRUCTURED_CLONE_TRANSFER || !!postMessage) && (!globalThis.ArrayBuffer || isSupported()) && detach;

},
297: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var getNativePrototype = require(298);
var getOwnPropertyDescriptor = require(3).f;
var uncurryThisAccessor = require(89);
var getInternalState = require(50).get;
var classof = require(18);
var isPrototypeOf = require(24);
var USE_SYMBOL_AS_UID = require(32);

var ArrayBuffer = globalThis.ArrayBuffer;
var DataView = globalThis.DataView;
var TypeError = globalThis.TypeError;
var POLYFILLED_ARRAY_BUFFER = !ArrayBuffer || getInternalState(new ArrayBuffer(0)).type === 'ArrayBuffer';
var byteLength = !POLYFILLED_ARRAY_BUFFER && uncurryThisAccessor(ArrayBuffer.prototype, 'byteLength', 'get');

// Safari 10 supports native @@toStringTag but has no byteLength getter.
// A previous copy of core-js can emulate tags in old NodeJS, where DataView rejects empty buffers.
var CHECK_WITH_VIEW = !POLYFILLED_ARRAY_BUFFER && USE_SYMBOL_AS_UID && DataView && !('byteLength' in ArrayBuffer.prototype);

// Includes
// - Perform ? RequireInternalSlot(O, [[ArrayBufferData]]).
// - If IsSharedArrayBuffer(O) is true, throw a TypeError exception.
module.exports = function (O) {
  // native buffers can outlive a full constructor replacement
  var state = getInternalState(O);
  if (state.type === 'ArrayBuffer') return state.byteLength;
  if (byteLength) return byteLength(O);
  var prototype = POLYFILLED_ARRAY_BUFFER && getNativePrototype(O);
  var getByteLength = prototype && uncurryThisAccessor(prototype, 'byteLength', 'get');
  if (getByteLength) return getByteLength(O);
  // A subclass can override the tag. DataView checks the internal slot but also accepts shared buffers.
  if (!(CHECK_WITH_VIEW && isPrototypeOf(ArrayBuffer.prototype, O)) && classof(O) !== 'ArrayBuffer') {
    throw new TypeError('ArrayBuffer expected');
  }
  if (CHECK_WITH_VIEW) return new DataView(O).byteLength;
  var descriptor = getOwnPropertyDescriptor(O, 'byteLength');
  if (POLYFILLED_ARRAY_BUFFER) {
    // IE10-11 and old Firefox expose byteLength as a non-configurable own data property.
    if (!descriptor || descriptor.configurable || !('value' in descriptor)) throw new TypeError('ArrayBuffer expected');
    return descriptor.value;
  }
  // Rhino 1.7.13-1.7.15.1 allow replacing the non-configurable own `byteLength` with an accessor.
  if (DataView && descriptor && !('value' in descriptor)) return new DataView(O).byteLength;
  return O.byteLength;
};

},
298: function (module, exports, require) {
'use strict';
var getPrototypeOf = require(101);
var classof = require(18);

// The original prototype survives full constructor replacement and subclassing.
module.exports = function (O, allowShared) {
  var result, type;
  while (O = getPrototypeOf(O)) {
    type = classof(O);
    if (type === 'ArrayBuffer' || type === 'ArrayBufferPrototype'
      || allowShared && type === 'SharedArrayBuffer') result = O;
  }
  return result;
};

},
299: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var call = require(6);
var arrayBufferByteLength = require(297);
var getNativePrototype = require(298);
var getInternalState = require(50).get;
var isPrototypeOf = require(24);
var classof = require(18);
var fails = require(5);
var postMessage = require(300);
var PROPER_STRUCTURED_CLONE_TRANSFER = require(302);

var Uint8Array = globalThis.Uint8Array;
var ArrayBufferPrototype = globalThis.ArrayBuffer && globalThis.ArrayBuffer.prototype;
var nativeSlice = ArrayBufferPrototype && ArrayBufferPrototype.slice;
var NATIVE_UINT8_ARRAY = Uint8Array && !Uint8Array.sham;
var CHECK_BY_CLONING = PROPER_STRUCTURED_CLONE_TRANSFER ? false : undefined;
var STOP = { valueOf: function () { throw STOP; } };

var throwsOnDetached = function (O, slice) {
  try {
    if (NATIVE_UINT8_ARRAY) {
      // a buffer can be larger than the maximum typed array length
      // eslint-disable-next-line no-new -- thrower
      new Uint8Array(O, 0, 0);
    }
    // Without MessageChannel, old V8 needs slice to recognize detached WebAssembly buffers.
    // https://issues.chromium.org/issues/42209506
    if (slice && (!NATIVE_UINT8_ARRAY || !postMessage)) {
      // Stop slice before species lookup and allocation.
      call(slice, O, STOP);
    }
    return false;
  } catch (error) {
    return error !== STOP;
  }
};

module.exports = function (O) {
  var state = getInternalState(O);
  if (state.detached) return true;
  // a full polyfill never has a detachable backing store
  if (state.type === 'ArrayBuffer') return false;
  if (NATIVE_UINT8_ARRAY && CHECK_BY_CLONING === false) return throwsOnDetached(O);
  var prototype = NATIVE_UINT8_ARRAY && ArrayBufferPrototype && isPrototypeOf(ArrayBufferPrototype, O)
    ? ArrayBufferPrototype
    : getNativePrototype(O, true);
  if (prototype && prototype !== ArrayBufferPrototype && classof(prototype) === 'SharedArrayBuffer') return false;
  // a polyfill of `slice` installed on this prototype later checks the detachment itself
  var slice = NATIVE_UINT8_ARRAY || prototype === ArrayBufferPrototype ? nativeSlice : prototype && prototype.slice;
  if (CHECK_BY_CLONING === undefined && postMessage) {
    // old WebKit accepts detached buffers in both view constructors and slice
    // The probe must actually detach: Deno 1.13 rejects ArrayBuffer transfer.
    CHECK_BY_CLONING = !fails(function () {
      var Constructor = prototype && prototype.constructor;
      var buffer = NATIVE_UINT8_ARRAY ? new Uint8Array(1).buffer : new Constructor(1);
      postMessage(null, [buffer]);
      return arrayBufferByteLength(buffer) !== 0 || throwsOnDetached(buffer, slice);
    });
  }
  return throwsOnDetached(O, slice) || !!CHECK_BY_CLONING && arrayBufferByteLength(O) === 0 && fails(function () {
    postMessage(O);
  });
};

},
300: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var getBuiltInNodeModule = require(301);

var $MessageChannel = globalThis.MessageChannel;
var WorkerThreads;

// Node < 15 has it only in `worker_threads`
if (!$MessageChannel) {
  WorkerThreads = getBuiltInNodeModule('worker_threads');
  if (WorkerThreads) $MessageChannel = WorkerThreads.MessageChannel;
}

// a message nobody receives is held with its channel until the ports are closed,
// so each message goes through a fresh channel, closed right after it
module.exports = $MessageChannel && function (message, transfer) {
  var channel = new $MessageChannel();
  try {
    if (transfer) channel.port1.postMessage(message, transfer);
    else channel.port1.postMessage(message);
  } finally {
    channel.port1.close();
    channel.port2.close();
  }
};

},
301: function (module, exports, require) {
'use strict';
/* global __webpack_require__ -- webpack */
var globalThis = require(2);
var call = require(6);
var IS_NODE = require(178);

module.exports = function (name) {
  if (IS_NODE) {
    try {
      return globalThis.process.getBuiltinModule(name);
    } catch (error) { /* empty */ }
    try {
      return globalThis.process.mainModule.require(name);
    } catch (error) { /* empty */ }
    try {
      // a CommonJS module imported from ESM has no `process.mainModule`
      // Referencing module here makes webpack 4 install accessors that IE8- cannot define.
      if (typeof __webpack_require__ != 'function') return call(module.require, module, name);
    } catch (error) { /* empty */ }
    try {
      // old Node REPL and `node -e` have global `require`, but no `mainModule`
      // eslint-disable-next-line no-new-func -- safe
      return Function('return require("' + name + '")')();
    } catch (error) { /* empty */ }
  }
};

},
302: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var fails = require(5);
var V8 = require(29);
var ENVIRONMENT = require(31);

var structuredClone = globalThis.structuredClone;

module.exports = !!structuredClone && !fails(function () {
  // prevent V8 ArrayBufferDetaching protector cell invalidation and performance degradation
  // https://github.com/zloirock/core-js/issues/679
  if (!V8 && ENVIRONMENT === 'CLOUDFLARE') return false;
  // Deno 1.13 (V8 9.3) supports MessagePort transfer, but not ArrayBuffer transfer.
  // https://github.com/denoland/deno/pull/11840
  if ((ENVIRONMENT === 'DENO' && V8 > 93) || (ENVIRONMENT === 'NODE' && V8 > 94) || V8 > 97) return false;
  var buffer = new ArrayBuffer(8);
  var clone = structuredClone(buffer, { transfer: [buffer] });
  return buffer.byteLength !== 0 || clone.byteLength !== 8;
});

},
303: function (module, exports, require) {
'use strict';
var globalThis = require(2);
var call = require(6);

module.exports = function (source, target, length) {
  // the `Uint8Array` and `set` polyfills can load after `structuredClone` or `transfer`
  var Uint8Array = globalThis.Uint8Array;
  var bytes = new Uint8Array(source, 0, length);
  call(Uint8Array.prototype.set, new Uint8Array(target, 0, length), bytes);
};

},
304: function (module, exports, require) {
'use strict';
// TODO: Remove this module from `core-js@4` since it's replaced to module below
require(305);

},
305: function (module, exports, require) {
'use strict';
var $ = require(1);
var DESCRIPTORS = require(4);
var fails = require(5);
var USE_NATIVE_URL = require(306);
var ENVIRONMENT = require(31);
var globalThis = require(2);
var bind = require(108);
var uncurryThis = require(17);
var uncurryThisAccessor = require(89);
var defineBuiltIn = require(46);
var defineBuiltInAccessor = require(70);
var anInstance = require(180);
var hasOwn = require(23);
var assign = require(307);
var getPrototypeOf = require(101);
var setPrototypeOf = require(88);
var arraySlice = require(150);
var multibyte = require(232);
var domainToASCII = require(308);
var percentCoding = require(311);
var $toString = require(69);
var toUSVString = require(313);
var setToStringTag = require(84);
var validateArgumentsLength = require(184);
var URLSearchParamsState = require(315);
var InternalStateModule = require(50);

var setInternalState = InternalStateModule.set;
var hasInternalState = InternalStateModule.has;
var getInternalURLState = InternalStateModule.getterFor('URL');
var percentDecode = percentCoding.decode;
var percentEncode = percentCoding.encode;
var codeAt = multibyte.codeAt;
var charAtMultibyte = multibyte.charAt;

var NativeURL = globalThis.URL;
var NativeURLPrototype = NativeURL && NativeURL.prototype;
var TypeError = globalThis.TypeError;
var parseInt = globalThis.parseInt;
var floor = Math.floor;
var pow = Math.pow;
var charAt = uncurryThis(''.charAt);
var exec = uncurryThis(/./.exec);
var join = uncurryThis([].join);
var numberToString = uncurryThis(1.1.toString);
var pop = uncurryThis([].pop);
var push = uncurryThis([].push);
var replace = uncurryThis(''.replace);
var split = uncurryThis(''.split);
var stringSlice = uncurryThis(''.slice);
var toLowerCase = uncurryThis(''.toLowerCase);
var unshift = uncurryThis([].unshift);

var INVALID_AUTHORITY = 'Invalid authority';
var INVALID_SCHEME = 'Invalid scheme';
var INVALID_HOST = 'Invalid host';
var INVALID_PORT = 'Invalid port';

var ALPHA = /[a-z]/i;
var ALPHANUMERIC_PLUS_MINUS_DOT = /[\d+\-.a-z]/i;
var DIGIT = /\d/;
var HEX_START = /^0x/i;
var OCT = /^[0-7]+$/;
var DEC = /^\d+$/;
var HEX = /^[\da-f]+$/i;
/* eslint-disable regexp/no-control-character -- safe */
// https://url.spec.whatwg.org/#forbidden-domain-code-point
var FORBIDDEN_DOMAIN_CODE_POINT = /[\u0000-\u0020#%/:<>?@[\\\]^|\u007F]/;
// https://url.spec.whatwg.org/#forbidden-host-code-point
var FORBIDDEN_HOST_CODE_POINT = /[\0\t\n\r #/:<>?@[\\\]^|]/;
var LEADING_C0_CONTROL_OR_SPACE = /^[\u0000-\u0020]+/;
var TRAILING_C0_CONTROL_OR_SPACE = /(^|[^\u0000-\u0020])[\u0000-\u0020]+$/;
var TAB_AND_NEW_LINE = /[\t\n\r]/g;
/* eslint-enable regexp/no-control-character -- safe */
// eslint-disable-next-line no-unassigned-vars -- expected `undefined` value
var EOF;

// the state of the native object for a URL that the native parser rejects
var NATIVE_FALLBACK = 'about:blank';
// Deno, Bun and Node take only native `URL` objects in their APIs: some of them look for the native prototype
// in the prototype chain of an object, some read the internal state of a native object. There, an instance is
// a native object that inherits from the polyfill and whose internal state follows the state of the polyfill.
// Browsers have no APIs that tell a native `URL` object from any other one.
var nativeSetHref = setPrototypeOf && (ENVIRONMENT === 'DENO' || ENVIRONMENT === 'BUN' || ENVIRONMENT === 'NODE') && !fails(function () {
  // an object with an internal state is an instance of the polyfill of another copy of core-js
  return hasInternalState(new NativeURL(NATIVE_FALLBACK));
}) && uncurryThisAccessor(NativeURLPrototype, 'href', 'set');

var stringToCodePoints = function (string) {
  var result = [];
  var index = 0;
  var chr;
  while (index < string.length) {
    chr = charAtMultibyte(string, index);
    push(result, chr);
    index += chr.length;
  }
  return result;
};

// https://url.spec.whatwg.org/#ends-in-a-number-checker
var endsInNumber = function (input) {
  var parts = split(input, '.');
  var last, hexPart;
  if (parts[parts.length - 1] === '') {
    if (parts.length === 1) return false;
    parts.length--;
  }
  last = parts[parts.length - 1];
  if (exec(DEC, last)) return true;
  if (exec(HEX_START, last)) {
    hexPart = stringSlice(last, 2);
    return hexPart === '' || !!exec(HEX, hexPart);
  }
  return false;
};

// https://url.spec.whatwg.org/#concept-ipv4-parser
var parseIPv4 = function (input) {
  var parts = split(input, '.');
  var partsLength, numbers, index, part, radix, number, ipv4;
  if (parts.length && parts[parts.length - 1] === '') {
    parts.length--;
  }
  partsLength = parts.length;
  if (partsLength > 4) return null;
  numbers = [];
  for (index = 0; index < partsLength; index++) {
    part = parts[index];
    if (part === '') return null;
    radix = 10;
    if (part.length > 1 && charAt(part, 0) === '0') {
      radix = exec(HEX_START, part) ? 16 : 8;
      part = stringSlice(part, radix === 8 ? 1 : 2);
    }
    if (part === '') {
      number = 0;
    } else {
      if (!exec(radix === 10 ? DEC : radix === 8 ? OCT : HEX, part)) return null;
      number = parseInt(part, radix);
    }
    push(numbers, number);
  }
  for (index = 0; index < partsLength; index++) {
    number = numbers[index];
    if (index === partsLength - 1) {
      if (number >= pow(256, 5 - partsLength)) return null;
    } else if (number > 255) return null;
  }
  ipv4 = pop(numbers);
  for (index = 0; index < numbers.length; index++) {
    ipv4 += numbers[index] * pow(256, 3 - index);
  }
  return ipv4;
};

// https://url.spec.whatwg.org/#concept-ipv6-parser
// eslint-disable-next-line max-statements -- TODO
var parseIPv6 = function (input) {
  var address = [0, 0, 0, 0, 0, 0, 0, 0];
  var pieceIndex = 0;
  var compress = null;
  var pointer = 0;
  var value, length, numbersSeen, ipv4Piece, number, swaps, swap;

  var chr = function () {
    return charAt(input, pointer);
  };

  if (chr() === ':') {
    if (charAt(input, 1) !== ':') return;
    pointer += 2;
    pieceIndex++;
    compress = pieceIndex;
  }
  while (chr()) {
    if (pieceIndex === 8) return;
    if (chr() === ':') {
      if (compress !== null) return;
      pointer++;
      pieceIndex++;
      compress = pieceIndex;
      continue;
    }
    value = length = 0;
    while (length < 4 && exec(HEX, chr())) {
      value = value * 16 + parseInt(chr(), 16);
      pointer++;
      length++;
    }
    if (chr() === '.') {
      if (length === 0) return;
      pointer -= length;
      if (pieceIndex > 6) return;
      numbersSeen = 0;
      while (chr()) {
        ipv4Piece = null;
        if (numbersSeen > 0) {
          if (chr() === '.' && numbersSeen < 4) pointer++;
          else return;
        }
        if (!exec(DIGIT, chr())) return;
        while (exec(DIGIT, chr())) {
          number = parseInt(chr(), 10);
          if (ipv4Piece === null) ipv4Piece = number;
          else if (ipv4Piece === 0) return;
          else ipv4Piece = ipv4Piece * 10 + number;
          if (ipv4Piece > 255) return;
          pointer++;
        }
        address[pieceIndex] = address[pieceIndex] * 256 + ipv4Piece;
        numbersSeen++;
        if (numbersSeen === 2 || numbersSeen === 4) pieceIndex++;
      }
      if (numbersSeen !== 4) return;
      break;
    }
    if (chr() === ':') {
      pointer++;
      if (!chr()) return;
    } else if (chr()) return;
    address[pieceIndex++] = value;
  }
  if (compress !== null) {
    swaps = pieceIndex - compress;
    pieceIndex = 7;
    while (pieceIndex !== 0 && swaps > 0) {
      swap = address[pieceIndex];
      address[pieceIndex--] = address[compress + swaps - 1];
      address[compress + --swaps] = swap;
    }
  } else if (pieceIndex !== 8) return;
  return address;
};

var findLongestZeroSequence = function (ipv6) {
  var maxIndex = null;
  var maxLength = 1;
  var currStart = null;
  var currLength = 0;
  var index = 0;
  for (; index < 8; index++) {
    if (ipv6[index] !== 0) {
      if (currLength > maxLength) {
        maxIndex = currStart;
        maxLength = currLength;
      }
      currStart = null;
      currLength = 0;
    } else {
      if (currStart === null) currStart = index;
      ++currLength;
    }
  }
  return currLength > maxLength ? currStart : maxIndex;
};

// https://url.spec.whatwg.org/#host-serializing
var serializeHost = function (host) {
  var result, index, compress, ignore0;

  // ipv4
  if (typeof host == 'number') {
    result = [];
    for (index = 0; index < 4; index++) {
      unshift(result, host % 256);
      host = floor(host / 256);
    }
    return join(result, '.');
  }

  // ipv6
  if (typeof host == 'object') {
    result = '';
    compress = findLongestZeroSequence(host);
    for (index = 0; index < 8; index++) {
      if (ignore0 && host[index] === 0) continue;
      if (ignore0) ignore0 = false;
      if (compress === index) {
        result += index ? ':' : '::';
        ignore0 = true;
      } else {
        result += numberToString(host[index], 16);
        if (index < 7) result += ':';
      }
    }
    return '[' + result + ']';
  }

  return host;
};

// https://url.spec.whatwg.org/#c0-control-percent-encode-set
// empty because the set is the code points outside U+0020..U+007E, which the range
// check below already covers; the sets extending it only add code points inside it
var C0ControlPercentEncodeSet = {};
var queryPercentEncodeSet = assign({}, C0ControlPercentEncodeSet, { ' ': 1, '"': 1, '#': 1, '<': 1, '>': 1 });
var specialQueryPercentEncodeSet = assign({}, queryPercentEncodeSet, { "'": 1 });
var fragmentPercentEncodeSet = assign({}, C0ControlPercentEncodeSet, { ' ': 1, '"': 1, '<': 1, '>': 1, '`': 1 });
var pathPercentEncodeSet = assign({}, fragmentPercentEncodeSet, { '#': 1, '?': 1, '{': 1, '}': 1, '^': 1 });
var userinfoPercentEncodeSet = assign(
  {},
  pathPercentEncodeSet,
  { '/': 1, ':': 1, ';': 1, '=': 1, '@': 1, '[': 1, '\\': 1, ']': 1, '^': 1, '|': 1 }
);

// https://url.spec.whatwg.org/#string-utf-8-percent-encode
var utf8PercentEncode = function (chr, set) {
  var code = codeAt(chr, 0);
  // percent-encoding leaves ' alone, but it belongs to the special-query percent-encode set
  return code >= 0x20 && code < 0x7F && !hasOwn(set, chr) ? chr : chr === "'" && hasOwn(set, chr) ? '%27' : percentEncode(chr);
};

// https://url.spec.whatwg.org/#special-scheme
var specialSchemes = {
  ftp: 21,
  file: null,
  http: 80,
  https: 443,
  ws: 80,
  wss: 443
};

// https://url.spec.whatwg.org/#windows-drive-letter
var isWindowsDriveLetter = function (string, normalized) {
  var second;
  return string.length === 2 && exec(ALPHA, charAt(string, 0))
    && ((second = charAt(string, 1)) === ':' || (!normalized && second === '|'));
};

// https://url.spec.whatwg.org/#start-with-a-windows-drive-letter
var startsWithWindowsDriveLetter = function (string) {
  var third;
  return string.length > 1 && isWindowsDriveLetter(stringSlice(string, 0, 2)) && (
    string.length === 2 ||
    ((third = charAt(string, 2)) === '/' || third === '\\' || third === '?' || third === '#')
  );
};

// https://url.spec.whatwg.org/#single-dot-path-segment
var isSingleDot = function (segment) {
  return segment === '.' || toLowerCase(segment) === '%2e';
};

// https://url.spec.whatwg.org/#double-dot-path-segment
var isDoubleDot = function (segment) {
  segment = toLowerCase(segment);
  return segment === '..' || segment === '%2e.' || segment === '.%2e' || segment === '%2e%2e';
};

// States:
var SCHEME_START = {};
var SCHEME = {};
var NO_SCHEME = {};
var SPECIAL_RELATIVE_OR_AUTHORITY = {};
var PATH_OR_AUTHORITY = {};
var RELATIVE = {};
var RELATIVE_SLASH = {};
var SPECIAL_AUTHORITY_SLASHES = {};
var SPECIAL_AUTHORITY_IGNORE_SLASHES = {};
var AUTHORITY = {};
var HOST = {};
var HOSTNAME = {};
var PORT = {};
var FILE = {};
var FILE_SLASH = {};
var FILE_HOST = {};
var PATH_START = {};
var PATH = {};
var CANNOT_BE_A_BASE_URL_PATH = {};
var QUERY = {};
var FRAGMENT = {};

var URLState = function (url, parseOnly, base) {
  var urlString = $toString(url);
  var baseState, failure, searchParams;
  if (parseOnly) {
    failure = this.parse(urlString);
    if (failure) throw new TypeError(failure);
    this.searchParams = null;
  } else {
    if (base !== undefined) baseState = new URLState(base, true);
    failure = this.parse(urlString, null, baseState);
    if (failure) throw new TypeError(failure);
    searchParams = new URLSearchParamsState();
    searchParams.bindURL(this);
    this.searchParams = searchParams;
  }
};

URLState.prototype = {
  type: 'URL',
  // https://url.spec.whatwg.org/#url-parsing
  // eslint-disable-next-line max-statements -- TODO
  parse: function (input, stateOverride, base) {
    var url = this;
    var state = stateOverride || SCHEME_START;
    var pointer = 0;
    var buffer = '';
    var seenAt = false;
    var seenBracket = false;
    var seenPasswordToken = false;
    var codePoints, chr, bufferCodePoints, failure;

    // Normalize lone surrogates before removing tabs and newlines can join them.
    input = toUSVString(input);

    if (!stateOverride) {
      url.scheme = '';
      url.username = '';
      url.password = '';
      url.host = null;
      url.port = null;
      url.path = [];
      url.query = null;
      url.fragment = null;
      url.cannotBeABaseURL = false;
      input = replace(input, LEADING_C0_CONTROL_OR_SPACE, '');
      input = replace(input, TRAILING_C0_CONTROL_OR_SPACE, '$1');
    }

    input = replace(input, TAB_AND_NEW_LINE, '');

    codePoints = stringToCodePoints(input);

    while (pointer <= codePoints.length) {
      chr = codePoints[pointer];
      switch (state) {
        case SCHEME_START:
          if (chr && exec(ALPHA, chr)) {
            buffer += toLowerCase(chr);
            state = SCHEME;
          } else if (!stateOverride) {
            state = NO_SCHEME;
            continue;
          } else return INVALID_SCHEME;
          break;

        case SCHEME:
          if (chr && exec(ALPHANUMERIC_PLUS_MINUS_DOT, chr)) {
            buffer += toLowerCase(chr);
          } else if (chr === ':') {
            if (stateOverride && (
              (url.isSpecial() !== hasOwn(specialSchemes, buffer)) ||
              (buffer === 'file' && (url.includesCredentials() || url.port !== null)) ||
              (url.scheme === 'file' && url.host === '')
            )) return;
            url.scheme = buffer;
            if (stateOverride) {
              if (url.isSpecial() && specialSchemes[url.scheme] === url.port) url.port = null;
              return;
            }
            buffer = '';
            if (url.scheme === 'file') {
              state = FILE;
            } else if (url.isSpecial() && base && base.scheme === url.scheme) {
              state = SPECIAL_RELATIVE_OR_AUTHORITY;
            } else if (url.isSpecial()) {
              state = SPECIAL_AUTHORITY_SLASHES;
            } else if (codePoints[pointer + 1] === '/') {
              state = PATH_OR_AUTHORITY;
              pointer++;
            } else {
              url.cannotBeABaseURL = true;
              push(url.path, '');
              state = CANNOT_BE_A_BASE_URL_PATH;
            }
          } else if (!stateOverride) {
            buffer = '';
            state = NO_SCHEME;
            pointer = 0;
            continue;
          } else return INVALID_SCHEME;
          break;

        case NO_SCHEME:
          if (!base || (base.cannotBeABaseURL && chr !== '#')) return INVALID_SCHEME;
          if (base.cannotBeABaseURL && chr === '#') {
            url.scheme = base.scheme;
            url.path = arraySlice(base.path);
            url.query = base.query;
            url.fragment = '';
            url.cannotBeABaseURL = true;
            state = FRAGMENT;
            break;
          }
          state = base.scheme === 'file' ? FILE : RELATIVE;
          continue;

        case SPECIAL_RELATIVE_OR_AUTHORITY:
          if (chr === '/' && codePoints[pointer + 1] === '/') {
            state = SPECIAL_AUTHORITY_IGNORE_SLASHES;
            pointer++;
          } else {
            state = RELATIVE;
            continue;
          } break;

        case PATH_OR_AUTHORITY:
          if (chr === '/') {
            state = AUTHORITY;
            break;
          }
          state = PATH;
          continue;

        case RELATIVE:
          url.scheme = base.scheme;
          if (chr === EOF) {
            url.username = base.username;
            url.password = base.password;
            url.host = base.host;
            url.port = base.port;
            url.path = arraySlice(base.path);
            url.query = base.query;
          } else if (chr === '/' || (chr === '\\' && url.isSpecial())) {
            state = RELATIVE_SLASH;
          } else if (chr === '?') {
            url.username = base.username;
            url.password = base.password;
            url.host = base.host;
            url.port = base.port;
            url.path = arraySlice(base.path);
            url.query = '';
            state = QUERY;
          } else if (chr === '#') {
            url.username = base.username;
            url.password = base.password;
            url.host = base.host;
            url.port = base.port;
            url.path = arraySlice(base.path);
            url.query = base.query;
            url.fragment = '';
            state = FRAGMENT;
          } else {
            url.username = base.username;
            url.password = base.password;
            url.host = base.host;
            url.port = base.port;
            url.path = arraySlice(base.path);
            if (url.path.length) url.path.length--;
            state = PATH;
            continue;
          } break;

        case RELATIVE_SLASH:
          if (url.isSpecial() && (chr === '/' || chr === '\\')) {
            state = SPECIAL_AUTHORITY_IGNORE_SLASHES;
          } else if (chr === '/') {
            state = AUTHORITY;
          } else {
            url.username = base.username;
            url.password = base.password;
            url.host = base.host;
            url.port = base.port;
            state = PATH;
            continue;
          } break;

        case SPECIAL_AUTHORITY_SLASHES:
          state = SPECIAL_AUTHORITY_IGNORE_SLASHES;
          if (chr !== '/' || codePoints[pointer + 1] !== '/') continue;
          pointer++;
          break;

        case SPECIAL_AUTHORITY_IGNORE_SLASHES:
          if (chr !== '/' && chr !== '\\') {
            state = AUTHORITY;
            continue;
          } break;

        case AUTHORITY:
          if (chr === '@') {
            if (seenAt) buffer = '%40' + buffer;
            seenAt = true;
            bufferCodePoints = stringToCodePoints(buffer);
            for (var i = 0; i < bufferCodePoints.length; i++) {
              var codePoint = bufferCodePoints[i];
              if (codePoint === ':' && !seenPasswordToken) {
                seenPasswordToken = true;
                continue;
              }
              var encodedCodePoints = utf8PercentEncode(codePoint, userinfoPercentEncodeSet);
              if (seenPasswordToken) url.password += encodedCodePoints;
              else url.username += encodedCodePoints;
            }
            buffer = '';
          } else if (
            chr === EOF || chr === '/' || chr === '?' || chr === '#' ||
            (chr === '\\' && url.isSpecial())
          ) {
            if (seenAt && buffer === '') return INVALID_AUTHORITY;
            pointer -= stringToCodePoints(buffer).length + 1;
            buffer = '';
            state = HOST;
          } else buffer += chr;
          break;

        case HOST:
        case HOSTNAME:
          if (stateOverride && url.scheme === 'file') {
            state = FILE_HOST;
            continue;
          }
          if (chr === ':' && !seenBracket) {
            if (buffer === '') return INVALID_HOST;
            if (stateOverride === HOSTNAME) return;
            failure = url.parseHost(buffer);
            if (failure) return failure;
            buffer = '';
            state = PORT;
          } else if (
            chr === EOF || chr === '/' || chr === '?' || chr === '#' ||
            (chr === '\\' && url.isSpecial())
          ) {
            if (url.isSpecial() && buffer === '') return INVALID_HOST;
            if (stateOverride && buffer === '' && (url.includesCredentials() || url.port !== null)) return;
            failure = url.parseHost(buffer);
            if (failure) return failure;
            buffer = '';
            state = PATH_START;
            if (stateOverride) return;
            continue;
          } else {
            if (chr === '[') seenBracket = true;
            else if (chr === ']') seenBracket = false;
            buffer += chr;
          } break;

        case PORT:
          if (exec(DIGIT, chr)) {
            buffer += chr;
          } else if (
            chr === EOF || chr === '/' || chr === '?' || chr === '#' ||
            (chr === '\\' && url.isSpecial()) ||
            stateOverride
          ) {
            if (buffer !== '') {
              var port = parseInt(buffer, 10);
              if (port > 0xFFFF) return INVALID_PORT;
              url.port = (url.isSpecial() && port === specialSchemes[url.scheme]) ? null : port;
              buffer = '';
            }
            if (stateOverride) return;
            state = PATH_START;
            continue;
          } else return INVALID_PORT;
          break;

        case FILE:
          url.scheme = 'file';
          url.host = '';
          if (chr === '/' || chr === '\\') state = FILE_SLASH;
          else if (base && base.scheme === 'file') {
            switch (chr) {
              case EOF:
                url.host = base.host;
                url.path = arraySlice(base.path);
                url.query = base.query;
                break;
              case '?':
                url.host = base.host;
                url.path = arraySlice(base.path);
                url.query = '';
                state = QUERY;
                break;
              case '#':
                url.host = base.host;
                url.path = arraySlice(base.path);
                url.query = base.query;
                url.fragment = '';
                state = FRAGMENT;
                break;
              default:
                url.host = base.host;
                if (!startsWithWindowsDriveLetter(join(arraySlice(codePoints, pointer), ''))) {
                  url.path = arraySlice(base.path);
                  url.shortenPath();
                }
                state = PATH;
                continue;
            }
          } else {
            state = PATH;
            continue;
          } break;

        case FILE_SLASH:
          if (chr === '/' || chr === '\\') {
            state = FILE_HOST;
            break;
          }
          if (base && base.scheme === 'file') {
            url.host = base.host;
            if (!startsWithWindowsDriveLetter(join(arraySlice(codePoints, pointer), ''))
              && isWindowsDriveLetter(base.path[0], true)) push(url.path, base.path[0]);
          }
          state = PATH;
          continue;

        case FILE_HOST:
          if (chr === EOF || chr === '/' || chr === '\\' || chr === '?' || chr === '#') {
            if (!stateOverride && isWindowsDriveLetter(buffer)) {
              state = PATH;
            } else if (buffer === '') {
              url.host = '';
              if (stateOverride) return;
              state = PATH_START;
            } else {
              failure = url.parseHost(buffer);
              if (failure) return failure;
              if (url.host === 'localhost') url.host = '';
              if (stateOverride) return;
              buffer = '';
              state = PATH_START;
            } continue;
          }
          buffer += chr;
          break;

        case PATH_START:
          if (url.isSpecial()) {
            state = PATH;
            if (chr !== '/' && chr !== '\\') continue;
          } else if (!stateOverride && chr === '?') {
            url.query = '';
            state = QUERY;
          } else if (!stateOverride && chr === '#') {
            url.fragment = '';
            state = FRAGMENT;
          } else if (chr !== EOF) {
            state = PATH;
            if (chr !== '/') continue;
          } else if (stateOverride && url.host === null) {
            push(url.path, '');
          } break;

        case PATH:
          if (
            chr === EOF || chr === '/' ||
            (chr === '\\' && url.isSpecial()) ||
            (!stateOverride && (chr === '?' || chr === '#'))
          ) {
            if (isDoubleDot(buffer)) {
              url.shortenPath();
              if (chr !== '/' && !(chr === '\\' && url.isSpecial())) {
                push(url.path, '');
              }
            } else if (isSingleDot(buffer)) {
              if (chr !== '/' && !(chr === '\\' && url.isSpecial())) {
                push(url.path, '');
              }
            } else {
              if (url.scheme === 'file' && !url.path.length && isWindowsDriveLetter(buffer)) {
                buffer = charAt(buffer, 0) + ':'; // normalize windows drive letter
              }
              push(url.path, buffer);
            }
            buffer = '';
            if (chr === '?') {
              url.query = '';
              state = QUERY;
            } else if (chr === '#') {
              url.fragment = '';
              state = FRAGMENT;
            }
          } else {
            buffer += utf8PercentEncode(chr, pathPercentEncodeSet);
          } break;

        case CANNOT_BE_A_BASE_URL_PATH:
          if (chr === '?') {
            url.query = '';
            state = QUERY;
          } else if (chr === '#') {
            url.fragment = '';
            state = FRAGMENT;
          } else if (chr !== EOF) {
            if (chr === ' ') {
              url.path[0] += codePoints[pointer + 1] === '?' || codePoints[pointer + 1] === '#' ? '%20' : ' ';
            } else {
              url.path[0] += utf8PercentEncode(chr, C0ControlPercentEncodeSet);
            }
          } break;

        case QUERY:
          if (!stateOverride && chr === '#') {
            url.fragment = '';
            state = FRAGMENT;
          } else if (chr !== EOF) {
            url.query += utf8PercentEncode(chr, url.isSpecial() ? specialQueryPercentEncodeSet : queryPercentEncodeSet);
          } break;

        case FRAGMENT:
          if (chr !== EOF) url.fragment += utf8PercentEncode(chr, fragmentPercentEncodeSet);
          break;
      }

      pointer++;
    }
  },
  // https://url.spec.whatwg.org/#host-parsing
  parseHost: function (input) {
    var result, codePoints, index;
    if (charAt(input, 0) === '[') {
      if (charAt(input, input.length - 1) !== ']') return INVALID_HOST;
      result = parseIPv6(stringSlice(input, 1, -1));
      if (!result) return INVALID_HOST;
      this.host = result;
    // opaque host
    } else if (!this.isSpecial()) {
      if (exec(FORBIDDEN_HOST_CODE_POINT, input)) return INVALID_HOST;
      result = '';
      codePoints = stringToCodePoints(input);
      for (index = 0; index < codePoints.length; index++) {
        result += utf8PercentEncode(codePoints[index], C0ControlPercentEncodeSet);
      }
      this.host = result;
    } else {
      input = domainToASCII(percentDecode(input));
      if (input === null || exec(FORBIDDEN_DOMAIN_CODE_POINT, input)) return INVALID_HOST;
      if (endsInNumber(input)) {
        result = parseIPv4(input);
        if (result === null) return INVALID_HOST;
        this.host = result;
      } else {
        this.host = input;
      }
    }
  },
  // https://url.spec.whatwg.org/#cannot-have-a-username-password-port
  cannotHaveUsernamePasswordPort: function () {
    return this.host === null || this.host === '' || this.cannotBeABaseURL || this.scheme === 'file';
  },
  // https://url.spec.whatwg.org/#include-credentials
  includesCredentials: function () {
    return this.username !== '' || this.password !== '';
  },
  // https://url.spec.whatwg.org/#is-special
  isSpecial: function () {
    return hasOwn(specialSchemes, this.scheme);
  },
  // https://url.spec.whatwg.org/#shorten-a-urls-path
  shortenPath: function () {
    var path = this.path;
    var pathSize = path.length;
    if (pathSize && (this.scheme !== 'file' || pathSize !== 1 || !isWindowsDriveLetter(path[0], true))) {
      path.length--;
    }
  },
  // https://url.spec.whatwg.org/#concept-url-serializer
  serialize: function () {
    var url = this;
    var scheme = url.scheme;
    var username = url.username;
    var password = url.password;
    var host = url.host;
    var port = url.port;
    var path = url.path;
    var query = url.query;
    var fragment = url.fragment;
    var output = scheme + ':';
    if (host !== null) {
      output += '//';
      if (url.includesCredentials()) {
        output += username + (password ? ':' + password : '') + '@';
      }
      output += serializeHost(host);
      if (port !== null) output += ':' + port;
    }
    if (host === null && !url.cannotBeABaseURL && path.length > 1 && path[0] === '') output += '/.';
    output += url.cannotBeABaseURL ? path[0] : path.length ? '/' + join(path, '/') : '';
    if (query !== null) output += '?' + query;
    if (fragment !== null) output += '#' + fragment;
    return output;
  },
  // https://url.spec.whatwg.org/#dom-url-href
  setHref: function (href) {
    var state = new URLState(href, true);
    state.searchParams = this.searchParams;
    assign(this, state);
    this.searchParams.update();
  },
  // https://url.spec.whatwg.org/#dom-url-origin
  getOrigin: function () {
    var scheme = this.scheme;
    var port = this.port;
    if (scheme === 'blob') try {
      var pathURL = new URLState(this.getPathname(), true);
      var $scheme = pathURL.scheme;
      return $scheme === 'http' || $scheme === 'https' || $scheme === 'file'
        ? pathURL.getOrigin() : 'null';
    } catch (error) {
      return 'null';
    }
    if (scheme === 'file' || !this.isSpecial()) return 'null';
    return scheme + '://' + serializeHost(this.host) + (port !== null ? ':' + port : '');
  },
  // https://url.spec.whatwg.org/#dom-url-protocol
  getProtocol: function () {
    return this.scheme + ':';
  },
  setProtocol: function (protocol) {
    this.parse($toString(protocol) + ':', SCHEME_START);
  },
  // https://url.spec.whatwg.org/#dom-url-username
  getUsername: function () {
    return this.username;
  },
  setUsername: function (username) {
    var codePoints = stringToCodePoints($toString(username));
    if (this.cannotHaveUsernamePasswordPort()) return;
    this.username = '';
    for (var i = 0; i < codePoints.length; i++) {
      this.username += utf8PercentEncode(codePoints[i], userinfoPercentEncodeSet);
    }
  },
  // https://url.spec.whatwg.org/#dom-url-password
  getPassword: function () {
    return this.password;
  },
  setPassword: function (password) {
    var codePoints = stringToCodePoints($toString(password));
    if (this.cannotHaveUsernamePasswordPort()) return;
    this.password = '';
    for (var i = 0; i < codePoints.length; i++) {
      this.password += utf8PercentEncode(codePoints[i], userinfoPercentEncodeSet);
    }
  },
  // https://url.spec.whatwg.org/#dom-url-host
  getHost: function () {
    var host = this.host;
    var port = this.port;
    return host === null ? ''
      : port === null ? serializeHost(host)
      : serializeHost(host) + ':' + port;
  },
  setHost: function (host) {
    if (this.cannotBeABaseURL) return;
    this.parse(host, HOST);
  },
  // https://url.spec.whatwg.org/#dom-url-hostname
  getHostname: function () {
    var host = this.host;
    return host === null ? '' : serializeHost(host);
  },
  setHostname: function (hostname) {
    if (this.cannotBeABaseURL) return;
    this.parse(hostname, HOSTNAME);
  },
  // https://url.spec.whatwg.org/#dom-url-port
  getPort: function () {
    var port = this.port;
    return port === null ? '' : $toString(port);
  },
  setPort: function (port) {
    if (this.cannotHaveUsernamePasswordPort()) return;
    port = $toString(port);
    if (port === '') this.port = null;
    else this.parse(port, PORT);
  },
  // https://url.spec.whatwg.org/#dom-url-pathname
  getPathname: function () {
    var path = this.path;
    return this.cannotBeABaseURL ? path[0] : path.length ? '/' + join(path, '/') : '';
  },
  setPathname: function (pathname) {
    if (this.cannotBeABaseURL) return;
    this.path = [];
    this.parse(pathname, PATH_START);
  },
  // https://url.spec.whatwg.org/#dom-url-search
  getSearch: function () {
    var query = this.query;
    return query ? '?' + query : '';
  },
  setSearch: function (search) {
    search = $toString(search);
    if (search === '') {
      this.query = null;
    } else {
      if (charAt(search, 0) === '?') search = stringSlice(search, 1);
      this.query = '';
      this.parse(search, QUERY);
    }
    this.searchParams.update();
  },
  // https://url.spec.whatwg.org/#dom-url-searchparams
  getSearchParams: function () {
    return this.searchParams.getFacade();
  },
  // https://url.spec.whatwg.org/#dom-url-hash
  getHash: function () {
    var fragment = this.fragment;
    return fragment ? '#' + fragment : '';
  },
  setHash: function (hash) {
    hash = $toString(hash);
    if (hash === '') {
      this.fragment = null;
      return;
    }
    if (charAt(hash, 0) === '#') hash = stringSlice(hash, 1);
    this.fragment = '';
    this.parse(hash, FRAGMENT);
  },
  update: function () {
    this.query = this.searchParams.serialize() || null;
    this.sync();
    if (!DESCRIPTORS) {
      this.facade.href = this.serialize();
      this.facade.search = this.getSearch();
    }
  },
  // writes the state to the native object of the instance
  sync: function () {
    if (nativeSetHref) try {
      nativeSetHref(this.facade, this.serialize());
    } catch (error) {
      nativeSetHref(this.facade, NATIVE_FALLBACK);
    }
  }
};

// `URL` constructor
// https://url.spec.whatwg.org/#url-class
var URLConstructor = function URL(url /* , base */) {
  var that = anInstance(this, URLPrototype);
  var base = validateArgumentsLength(arguments.length, 1) > 1 ? arguments[1] : undefined;
  var state = new URLState(url, false, base);
  // the prototype of the created object is kept for subclasses
  if (nativeSetHref) that = setPrototypeOf(new NativeURL(NATIVE_FALLBACK), getPrototypeOf(that));
  setInternalState(that, state);
  state.sync();
  if (!DESCRIPTORS) {
    that.href = state.serialize();
    that.origin = state.getOrigin();
    that.protocol = state.getProtocol();
    that.username = state.getUsername();
    that.password = state.getPassword();
    that.host = state.getHost();
    that.hostname = state.getHostname();
    that.port = state.getPort();
    that.pathname = state.getPathname();
    that.search = state.getSearch();
    that.searchParams = state.getSearchParams();
    that.hash = state.getHash();
  }
  return that;
};

var URLPrototype = URLConstructor.prototype;

if (nativeSetHref) setPrototypeOf(URLPrototype, NativeURLPrototype);

var accessorDescriptor = function (getter, setter) {
  return {
    get: function () {
      return getInternalURLState(this)[getter]();
    },
    set: setter && function (value) {
      var state = getInternalURLState(this);
      state[setter]($toString(value));
      state.sync();
    },
    configurable: true,
    enumerable: true
  };
};

if (DESCRIPTORS) {
  // `URL.prototype.href` accessors pair
  // https://url.spec.whatwg.org/#dom-url-href
  defineBuiltInAccessor(URLPrototype, 'href', accessorDescriptor('serialize', 'setHref'));
  // `URL.prototype.origin` getter
  // https://url.spec.whatwg.org/#dom-url-origin
  defineBuiltInAccessor(URLPrototype, 'origin', accessorDescriptor('getOrigin'));
  // `URL.prototype.protocol` accessors pair
  // https://url.spec.whatwg.org/#dom-url-protocol
  defineBuiltInAccessor(URLPrototype, 'protocol', accessorDescriptor('getProtocol', 'setProtocol'));
  // `URL.prototype.username` accessors pair
  // https://url.spec.whatwg.org/#dom-url-username
  defineBuiltInAccessor(URLPrototype, 'username', accessorDescriptor('getUsername', 'setUsername'));
  // `URL.prototype.password` accessors pair
  // https://url.spec.whatwg.org/#dom-url-password
  defineBuiltInAccessor(URLPrototype, 'password', accessorDescriptor('getPassword', 'setPassword'));
  // `URL.prototype.host` accessors pair
  // https://url.spec.whatwg.org/#dom-url-host
  defineBuiltInAccessor(URLPrototype, 'host', accessorDescriptor('getHost', 'setHost'));
  // `URL.prototype.hostname` accessors pair
  // https://url.spec.whatwg.org/#dom-url-hostname
  defineBuiltInAccessor(URLPrototype, 'hostname', accessorDescriptor('getHostname', 'setHostname'));
  // `URL.prototype.port` accessors pair
  // https://url.spec.whatwg.org/#dom-url-port
  defineBuiltInAccessor(URLPrototype, 'port', accessorDescriptor('getPort', 'setPort'));
  // `URL.prototype.pathname` accessors pair
  // https://url.spec.whatwg.org/#dom-url-pathname
  defineBuiltInAccessor(URLPrototype, 'pathname', accessorDescriptor('getPathname', 'setPathname'));
  // `URL.prototype.search` accessors pair
  // https://url.spec.whatwg.org/#dom-url-search
  defineBuiltInAccessor(URLPrototype, 'search', accessorDescriptor('getSearch', 'setSearch'));
  // `URL.prototype.searchParams` getter
  // https://url.spec.whatwg.org/#dom-url-searchparams
  defineBuiltInAccessor(URLPrototype, 'searchParams', accessorDescriptor('getSearchParams'));
  // `URL.prototype.hash` accessors pair
  // https://url.spec.whatwg.org/#dom-url-hash
  defineBuiltInAccessor(URLPrototype, 'hash', accessorDescriptor('getHash', 'setHash'));
}

// `URL.prototype.toJSON` method
// https://url.spec.whatwg.org/#dom-url-tojson
defineBuiltIn(URLPrototype, 'toJSON', function toJSON() {
  return getInternalURLState(this).serialize();
}, { enumerable: true });

// `URL.prototype.toString` method
// https://url.spec.whatwg.org/#URL-stringification-behavior
defineBuiltIn(URLPrototype, 'toString', function toString() {
  return getInternalURLState(this).serialize();
}, { enumerable: true });

if (NativeURL) {
  var nativeCreateObjectURL = NativeURL.createObjectURL;
  var nativeRevokeObjectURL = NativeURL.revokeObjectURL;
  // `URL.createObjectURL` method
  // https://developer.mozilla.org/en-US/docs/Web/API/URL/createObjectURL_static
  if (nativeCreateObjectURL) defineBuiltIn(URLConstructor, 'createObjectURL', bind(nativeCreateObjectURL, NativeURL), { enumerable: true });
  // `URL.revokeObjectURL` method
  // https://developer.mozilla.org/en-US/docs/Web/API/URL/revokeObjectURL_static
  if (nativeRevokeObjectURL) defineBuiltIn(URLConstructor, 'revokeObjectURL', bind(nativeRevokeObjectURL, NativeURL), { enumerable: true });
}

setToStringTag(URLConstructor, 'URL');

// The pure version needs its own constructor when replacing static methods like `parse`.
$({ global: true, constructor: true, wrap: true, arity: 1, forced: !USE_NATIVE_URL, sham: !DESCRIPTORS }, {
  URL: URLConstructor
});

},
306: function (module, exports, require) {
'use strict';
var getBuiltIn = require(22);
var fails = require(5);
var wellKnownSymbol = require(37);
var DESCRIPTORS = require(4);
var ENVIRONMENT = require(31);
var IS_PURE = require(26);

var denoVersion = getBuiltIn('Deno', 'version');
var ITERATOR = wellKnownSymbol('iterator');

// an invalid URL that the native constructor does not reject
var accepts = function (input) {
  try {
    // eslint-disable-next-line no-restricted-globals -- required for testing
    return !!new URL(input);
  } catch (error) { /* empty */ }
};

module.exports = !fails(function () {
  /* eslint-disable no-restricted-globals -- required for testing */
  // Deno 1.25-1.43 drops the `__proto__` record key once the accessor is installed,
  // even if polyfill is loaded after this check
  if (denoVersion && /^1\.(?:2[5-9]|3\d|4[0-3])\./.test(denoVersion.deno)) return true;
  // eslint-disable-next-line unicorn/relative-url-style -- required for testing
  var url = new URL('b?a=1&b=2&c=3', 'https://a');
  var params = url.searchParams;
  var params2 = new URLSearchParams('a=1&a=2&b=3');
  var result = '';
  url.pathname = 'c%20d';
  params.forEach(function (value, key) {
    params['delete']('b');
    result += key + value;
  });
  params2['delete']('a', 2);
  // `undefined` case is a Chromium 117 bug
  // https://issues.chromium.org/issues/40278437
  params2['delete']('b', undefined);
  return (IS_PURE && (!url.toJSON || !params2.has('a', 1) || params2.has('a', 2) || !params2.has('a', undefined) || params2.has('b')))
    || (!params.size && (IS_PURE || !DESCRIPTORS))
    || !params.sort
    || url.href !== 'https://a/c%20d?a=1&c=3'
    || params.get('c') !== '3'
    || String(new URLSearchParams('?a=1')) !== 'a=1'
    || !params[ITERATOR]
    // throws in Edge
    || new URL('https://a@b').username !== 'a'
    || new URLSearchParams(new URLSearchParams('a=b')).get('a') !== 'b'
    // not punycoded in Edge
    || new URL('https://\u0442\u0435\u0441\u0442').host !== 'xn--e1aybc'
    // not escaped in Chrome 62-
    || new URL('https://a#\u0431').hash !== '#%D0%B1'
    // fails in Chrome 66-
    || result !== 'a1c3'
    // throws in Safari 14.0-: https://bugs.webkit.org/show_bug.cgi?id=215734
    || new URL('https://x', undefined).host !== 'x'
    // forbidden host code points are accepted in Safari 15.3-, NodeJS 18.5- and Deno 1.25.1-
    || accepts('http://a\u0001b')
    // hosts ending in an invalid number are accepted there, in Chrome 94- and Firefox 118-
    || accepts('http://foo.09')
    // non-special URLs have no host in Chrome 129- and Firefox 132-
    // eslint-disable-next-line unicorn/relative-url-style -- required for testing
    || new URL('i', 'sc://ho/pa').host !== 'ho'
    // and accept forbidden host code points there
    || accepts('sc://a<b')
    // hosts that are IPv4 addresses only after percent-decoding break URLs
    // in NodeJS 18.17 - 18.19, 20.0 - 20.11 and 21.0 - 21.6
    || new URL('http://127.0.0.%31').host !== '127.0.0.1'
    // Bun 0.2.0-1.0.3 gets the origin of blob URLs wrong. Earlier Bun cannot safely replace both constructors.
    // https://github.com/oven-sh/bun/pull/5825
    || (ENVIRONMENT === 'BUN' && new URL('blob:https://a/b').origin !== 'https://a')
    // record keys that shadow `Object.prototype` are dropped in NodeJS 16.17 - 18.16 and 19
    || String(new URLSearchParams({ constructor: 1 })) !== 'constructor=1';
  /* eslint-enable no-restricted-globals -- required for testing */
});

},
307: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var V8_NAMES_ORDER_BUG = require(56);
var IE_NULL_PROTOTYPE_BUG = require(168);
var uncurryThis = require(17);
var fails = require(5);
var objectEnumerationBug = require(169);
var objectKeys = require(105);
var objectGetPrototypeOf = require(101);
var ownKeys = require(55);
var getOwnPropertyDescriptorModule = require(3);
var getOwnPropertySymbolsModule = require(67);
var toObject = require(11);
var IndexedObject = require(16);

// eslint-disable-next-line es/no-object-assign -- safe
var $assign = Object.assign;
var concat = uncurryThis([].concat);

// `Object.assign` method
// https://tc39.es/ecma262/#sec-object.assign
module.exports = objectEnumerationBug('assign') || fails(function () {
  // should work with symbols and should have deterministic property order (V8 bug)
  var A = {};
  var B = {};
  // eslint-disable-next-line es/no-symbol -- safe
  var symbol = Symbol('assign detection');
  var alphabet = 'abcdefghijklmnopqrst';
  A[symbol] = 7;
  // eslint-disable-next-line es/no-array-prototype-foreach -- safe
  alphabet.split('').forEach(function (chr) { B[chr] = chr; });
  return $assign({}, A)[symbol] !== 7 || objectKeys($assign({}, B)).join('') !== alphabet;
}) ? function assign(target, source) { // eslint-disable-line no-unused-vars -- required for `.length`
  var T = toObject(target);
  var argumentsLength = arguments.length;
  var index = 1;
  var getOwnPropertySymbols = getOwnPropertySymbolsModule.f;
  var getOwnPropertyDescriptor = getOwnPropertyDescriptorModule.f;
  while (argumentsLength > index) {
    var S = IndexedObject(arguments[index++]);
    var IE_WORKAROUND = IE_NULL_PROTOTYPE_BUG && objectGetPrototypeOf(S) === null;
    var keys = DESCRIPTORS && !V8_NAMES_ORDER_BUG ? ownKeys(S) : objectKeys(S);
    if ((!DESCRIPTORS || V8_NAMES_ORDER_BUG) && getOwnPropertySymbols) keys = concat(keys, getOwnPropertySymbols(S));
    var length = keys.length;
    var j = 0;
    var key, descriptor;
    while (length > j) {
      key = keys[j++];
      descriptor = DESCRIPTORS && getOwnPropertyDescriptor(S, key);
      if (!DESCRIPTORS || (descriptor ? descriptor.enumerable : IE_WORKAROUND && key in S)) T[key] = S[key];
    }
  } return T;
} : $assign;

},
308: function (module, exports, require) {
'use strict';
var uncurryThis = require(109);
var punycode = require(309);
var data = require(310);

var fromCharCode = String.fromCharCode;
var fromCodePoint = punycode.ucs2encode;
var toCodePoints = punycode.ucs2decode;
// captured on load, checked by behavior on the first use
// eslint-disable-next-line es/no-string-prototype-normalize -- safe
var normalize = uncurryThis(''.normalize);
var charAt = uncurryThis(''.charAt);
var charCodeAt = uncurryThis(''.charCodeAt);
var exec = uncurryThis(/./.exec);
var join = uncurryThis([].join);
var push = uncurryThis([].push);
var split = uncurryThis(''.split);
var stringIndexOf = uncurryThis(''.indexOf);
var stringSlice = uncurryThis(''.slice);
var toLowerCase = uncurryThis(''.toLowerCase);

// eslint-disable-next-line regexp/no-control-character -- safe
var NON_ASCII = /[^\u0000-\u007F]/;
var SEPARATORS = /[.\u3002\uFF0E\uFF61]/;
// Mathematical Latin letters encoded in Letterlike Symbols, with their UTS#46 mappings.
var MATH_LATIN_CHARACTERS = '\u2102\u2107\u210A\u210B\u210C\u210D\u210E\u210F\u2110\u2111\u2112\u2113\u2115'
  + '\u2119\u211A\u211B\u211C\u211D\u2124\u2128\u212C\u212D\u212F\u2130\u2131'
  + '\u2133\u2134\u2139\u2145\u2146\u2147\u2148\u2149';
var MATH_LATIN_MAPPING = 'c\u025Bghhhh\u0127iillnpqrrrzzbceefmoiddeij';
var CYRILLIC_MAPPING = '\u0432\u0434\u043E\u0441\u0442\u0442\u044A\u0463\uA64B';
// Supplementary capitals that older engines do not lowercase: the first one, the last one, the distance.
var SUPPLEMENTARY_CAPITALS = [
  [0x10400, 0x10427, 0x28], // Deseret
  [0x104B0, 0x104D3, 0x28], // Osage
  [0x10C80, 0x10CB2, 0x40], // Old Hungarian
  [0x118A0, 0x118BF, 0x20], // Warang Citi
  [0x1E900, 0x1E921, 0x22] // Adlam
];
// Bidi classes: R holds R and AL, NEUTRAL holds ES, CS, ET, ON and BN
var L = 0;
var R = 1;
var AN = 2;
var EN = 3;
var NSM = 4;
var NEUTRAL = 5;

var tables = {};
// tables of normalization-sensitive code points newer than the native normalization
var untrusted = [];
var NFC_SUPPORT = false;
var NFKC_SUPPORT = false;
var initialized = false;

// the format is described in the data module
var unpack = function (packed) {
  var result = [];
  var value = 0;
  var code = 0;
  var index = 0;
  var digit;
  for (; index < packed.length; index++) {
    digit = charCodeAt(packed, index);
    if (digit > 96) value = value * 26 + digit - 97;
    else {
      push(result, code += value * 26 + digit - 65);
      value = 0;
    }
  }
  return result;
};

var inTable = function (table, code) {
  var low = 0;
  var high = table.length;
  var middle;
  while (low < high) {
    middle = low + high >> 1;
    if (table[middle] > code) high = middle;
    else low = middle + 1;
  }
  return low % 2 === 1;
};

var has = function (name, code) {
  return inTable(tables[name] || (tables[name] = unpack(data[name])), code);
};

var initialize = function () {
  var index = 0;
  initialized = true;
  // a stub returns its argument, so the forms are checked separately and by the result
  if (!normalize) return;
  NFC_SUPPORT = normalize('A\u030A', 'NFC') === '\u00C5';
  NFKC_SUPPORT = normalize('\uFB03', 'NFKC') === 'ffi';
  if (NFC_SUPPORT) for (; index < data.sentinels.length; index++) {
    // a combining mark known to the normalization is reordered with the marks around it
    if (charAt(normalize('\u0301' + data.sentinels[index] + '\u0316', 'NFC'), 0) === '\u0301') {
      push(untrusted, unpack(data.sensitive[index]));
    }
  }
};

// IDNA status valid or deviation, https://www.unicode.org/reports/tr46/#IDNA_Mapping_Table
var isValid = function (code) {
  return code < 0x80 ? code < 0x41 || code > 0x5A : has('valid', code);
};

var isIgnored = function (code) {
  return code === 0xAD || code === 0x34F || code === 0x200B || code === 0x3164
    || code === 0xFEFF || code === 0xFFA0
    || (code >= 0x115F && code <= 0x1160)
    || (code >= 0x17B4 && code <= 0x17B5)
    || (code >= 0x180B && code <= 0x180F)
    || (code >= 0x2060 && code <= 0x2064) || (code >= 0x206A && code <= 0x206F)
    || (code >= 0xFE00 && code <= 0xFE0F)
    || (code >= 0x1BCA0 && code <= 0x1BCA3)
    || (code >= 0x1D173 && code <= 0x1D17A)
    || (code >= 0xE0100 && code <= 0xE01EF);
};

// Unassigned positions of the mathematical Latin alphabets, which the mapping below would turn into letters.
var isUnassignedMathematical = function (code) {
  switch (code) {
    case 0x1D455: case 0x1D49D: case 0x1D4A0: case 0x1D4A1:
    case 0x1D4A3: case 0x1D4A4: case 0x1D4A7: case 0x1D4A8:
    case 0x1D4AD: case 0x1D4BA: case 0x1D4BC: case 0x1D4C4:
    case 0x1D506: case 0x1D50B: case 0x1D50C: case 0x1D515:
    case 0x1D51D: case 0x1D53A: case 0x1D53F: case 0x1D545:
    case 0x1D547: case 0x1D548: case 0x1D549: case 0x1D551:
      return true;
  } return false;
};

// The mapping of a code point that is neither valid nor ignored. It covers what the native normalization
// and case mapping miss or do not know yet; a result that is still not valid is rejected by the validation.
var mapCodePoint = function (code, character) {
  var index, range;
  // Mathematical Latin alphabets repeat A-Z / a-z.
  if (code >= 0x1D400 && code <= 0x1D6A3) return fromCharCode(0x61 + (code - 0x1D400) % 26);
  // Mathematical bold, double-struck, sans-serif, sans-serif bold, and monospace digits.
  if (code >= 0x1D7CE && code <= 0x1D7FF) return fromCharCode(0x30 + (code - 0x1D7CE) % 10);
  // Additional mathematical Latin letters, including the missing alphabet positions.
  if (code >= 0x2102 && code <= 0x2149) {
    index = stringIndexOf(MATH_LATIN_CHARACTERS, character);
    if (index !== -1) return charAt(MATH_LATIN_MAPPING, index);
  }
  // full-width forms
  if (code >= 0xFF01 && code <= 0xFF5E) return toLowerCase(fromCharCode(code - 0xFEE0));
  // Cherokee case folding uses capitals, unlike lowercasing
  if (code >= 0x13F8 && code <= 0x13FD) return fromCharCode(code - 8);
  if (code >= 0xAB70 && code <= 0xABBF) return fromCharCode(code - 0x97D0);
  // Georgian capitals, which some engines lowercase to Mkhedruli instead of Nuskhuri
  if (code >= 0x10A0 && code <= 0x10CD) return fromCharCode(code + 0x1C60);
  // historic Cyrillic letters
  if (code >= 0x1C80 && code <= 0x1C88) return charAt(CYRILLIC_MAPPING, code - 0x1C80);
  // Greek ypogegrammeni / prosgegrammeni expands to a separate iota
  if (code >= 0x1F80 && code <= 0x1FAF) {
    return fromCharCode((code & 7) + (code < 0x1F90 ? 0x1F00 : code < 0x1FA0 ? 0x1F20 : 0x1F60)) + '\u03B9';
  }
  if (code > 0xFFFF) for (index = 0; index < SUPPLEMENTARY_CAPITALS.length; index++) {
    range = SUPPLEMENTARY_CAPITALS[index];
    if (code >= range[0] && code <= range[1]) return fromCodePoint(code + range[2]);
  }
  switch (code) {
    // Mathematical italic dotless i / j and the Unicode 18 long s ligature.
    case 0x1D6A4: return '\u0131';
    case 0x1D6A5: return '\u0237';
    case 0x1D6A6: return 'ss';
    case 0x345: return '\u03B9';
    // some engines lowercase these two capitals to other letters
    case 0x130: return 'i\u0307';
    case 0x18E: return '\u01DD';
    // old V8 lowercases even an isolated capital sigma to final sigma
    case 0x3A3: return '\u03C3';
    case 0x1FB2: return '\u1F70\u03B9';
    case 0x1FB3: case 0x1FBC: return '\u03B1\u03B9';
    case 0x1FB4: return '\u03AC\u03B9';
    case 0x1FB7: return '\u1FB6\u03B9';
    case 0x1FC2: return '\u1F74\u03B9';
    case 0x1FC3: case 0x1FCC: return '\u03B7\u03B9';
    case 0x1FC4: return '\u03AE\u03B9';
    case 0x1FC7: return '\u1FC6\u03B9';
    case 0x1FF2: return '\u1F7C\u03B9';
    case 0x1FF3: case 0x1FFC: return '\u03C9\u03B9';
    case 0x1FF4: return '\u03CE\u03B9';
    case 0x1FF7: return '\u1FF6\u03B9';
  }
  // Lowercase each code point independently, without the Final_Sigma context.
  return toLowerCase(character);
};

// https://www.unicode.org/reports/tr46/#ProcessingStepMap
// `null` for a code point that must not be mapped: an unassigned position of the mathematical alphabets
// or a compatibility character that brings a label separator
var mapDomain = function (domain) {
  var codePoints = toCodePoints(domain);
  var result = '';
  var index = 0;
  var code, character, compatible, pieces, pieceIndex, piece;
  for (; index < codePoints.length; index++) {
    code = codePoints[index];
    character = fromCodePoint(code);
    if (code < 0x80) result += toLowerCase(character);
    // valid code points and deviations stay as they are, whatever the engine knows about them
    else if (has('valid', code)) result += character;
    else if (isIgnored(code)) continue;
    else if (code === 0x3002 || code === 0xFF0E || code === 0xFF61) result += '.';
    else if (isUnassignedMathematical(code)) return null;
    else {
      // old JavaScriptCore returns a Latin-1 string as it is, so such a code point is normalized with a wider one
      compatible = !NFKC_SUPPORT ? character
        : code < 0x100 ? stringSlice(normalize(character + '\u4E00', 'NFKC'), 0, -1)
        : normalize(character, 'NFKC');
      if (compatible === character) result += mapCodePoint(code, character);
      else {
        if (exec(SEPARATORS, compatible)) return null;
        pieces = toCodePoints(compatible);
        for (pieceIndex = 0; pieceIndex < pieces.length; pieceIndex++) {
          piece = pieces[pieceIndex];
          // a final sigma that is not in the input is a compatibility variant of sigma
          result += piece === 0x3C2 ? '\u03C3' : isValid(piece) ? fromCodePoint(piece) : mapCodePoint(piece, fromCodePoint(piece));
        }
      }
    }
  }
  return result;
};

var isTransparent = function (code) {
  return has('bidiNSM', code) || has('transparent', code);
};

// https://www.rfc-editor.org/rfc/rfc5892.html#appendix-A.1
// https://www.rfc-editor.org/rfc/rfc5892.html#appendix-A.2
var checkJoiners = function (codePoints) {
  var length = codePoints.length;
  var index = 0;
  var code, cursor;
  for (; index < length; index++) {
    code = codePoints[index];
    if (code !== 0x200C && code !== 0x200D) continue;
    if (index && has('virama', codePoints[index - 1])) continue;
    if (code === 0x200D) return false;
    for (cursor = index - 1; cursor >= 0 && isTransparent(codePoints[cursor]);) cursor--;
    if (cursor < 0 || !(has('joiningL', codePoints[cursor]) || has('joiningD', codePoints[cursor]))) return false;
    for (cursor = index + 1; cursor < length && isTransparent(codePoints[cursor]);) cursor++;
    if (cursor === length || !(has('joiningR', codePoints[cursor]) || has('joiningD', codePoints[cursor]))) return false;
  }
  return true;
};

// https://www.unicode.org/reports/tr46/#Validity_Criteria
// with the URL Standard parameters, without the Bidi rule, which needs the whole domain
var isValidLabel = function (codePoints) {
  var length = codePoints.length;
  var index = 0;
  var code, guard;
  for (; index < length; index++) {
    code = codePoints[index];
    if (!isValid(code)) return false;
    for (guard = 0; guard < untrusted.length; guard++) {
      if (inTable(untrusted[guard], code)) return false;
    }
  }
  code = codePoints[0];
  // General_Category=Mark
  return !(code > 0x2FF && (has('bidiNSM', code) || has('mark', code))) && checkJoiners(codePoints);
};

var bidiClass = function (code) {
  if (code < 0x80) return code > 0x60 && code < 0x7B ? L : code > 0x2F && code < 0x3A ? EN : NEUTRAL;
  return has('bidiR', code) ? R
    : has('bidiAN', code) ? AN
    : has('bidiEN', code) ? EN
    : has('bidiNSM', code) ? NSM
    : has('bidiNeutral', code) ? NEUTRAL
    : L;
};

// https://www.rfc-editor.org/rfc/rfc5893.html#section-2
var checkBidi = function (codePoints) {
  var first = bidiClass(codePoints[0]);
  var rtl = first === R;
  var last = first;
  var hasEN = false;
  var hasAN = false;
  var index = 0;
  var type;
  if (!rtl && first !== L) return false;
  for (; index < codePoints.length; index++) {
    type = bidiClass(codePoints[index]);
    if (type === NSM) continue;
    if (type === EN) hasEN = true;
    else if (type === AN) hasAN = true;
    if (rtl ? type === L : type === R || type === AN) return false;
    last = type;
  }
  return rtl ? (last === R || last === EN || last === AN) && !(hasEN && hasAN) : last === L || last === EN;
};

// https://url.spec.whatwg.org/#concept-domain-to-ascii
// UTS#46 processing with the URL Standard parameters over the native normalization and case mapping.
// The mapping and normalization tables are too large to ship, so what the engine does not provide
// is rejected rather than converted to another host. Code points, marks, joiners and the Bidi rule
// are validated against Unicode tables shipped with the polyfill.
// Not covered:
// - in engines without `String.prototype.normalize`, domains are not normalized and compatibility
//   characters outside the mapping above are rejected;
// - code points newer than the Unicode version of the engine are rejected if they are
//   normalization-sensitive or need a mapping outside the mapping above.
module.exports = function (domain) {
  var labels, validated, index, label, codePoints, bidi, cursor, code, encoded;
  // an ASCII domain only needs lowercasing, whatever its Punycode labels hold
  if (!exec(NON_ASCII, domain)) return domain === '' ? null : toLowerCase(domain);
  if (!initialized) initialize();
  domain = mapDomain(domain);
  if (domain === null) return null;
  if (NFC_SUPPORT) domain = normalize(domain, 'NFC');
  labels = split(domain, '.');
  validated = [];
  bidi = false;
  for (index = 0; index < labels.length; index++) {
    label = labels[index];
    if (stringSlice(label, 0, 4) === 'xn--') {
      if (exec(NON_ASCII, label)) return null;
      label = punycode.decode(stringSlice(label, 4));
      if (label === null || !exec(NON_ASCII, label) || stringSlice(label, 0, 4) === 'xn--') return null;
      if (NFC_SUPPORT && normalize(label, 'NFC') !== label) return null;
    }
    codePoints = toCodePoints(label);
    if (!isValidLabel(codePoints)) return null;
    for (cursor = 0; !bidi && cursor < codePoints.length; cursor++) {
      code = codePoints[cursor];
      // the first right-to-left code point is U+0590
      bidi = code > 0x58F && (has('bidiR', code) || has('bidiAN', code));
    }
    if (exec(NON_ASCII, label)) {
      encoded = punycode.encode(label);
      if (encoded === null) return null;
      label = 'xn--' + encoded;
    }
    labels[index] = label;
    push(validated, codePoints);
  }
  // a domain with a right-to-left label is a Bidi domain name, its every label follows the Bidi rule
  if (bidi) for (index = 0; index < validated.length; index++) {
    if (validated[index].length && !checkBidi(validated[index])) return null;
  }
  domain = join(labels, '.');
  return domain === '' ? null : domain;
};

},
309: function (module, exports, require) {
'use strict';
// based on https://github.com/mathiasbynens/punycode.js/blob/main/punycode.js
// TODO: in core-js@4, replace the direct /modules/ require with an implicit dependency
require(147);
var uncurryThis = require(17);
var getBuiltInPrototypeMethod = require(156);

var arraySort = uncurryThis(getBuiltInPrototypeMethod('Array', 'sort'));

var maxInt = 2147483647; // aka. 0x7FFFFFFF or 2^31-1
var base = 36;
var tMin = 1;
var tMax = 26;
var skew = 38;
var damp = 700;
var initialBias = 72;
var initialN = 128; // 0x80
var delimiter = '-'; // '\x2D'
var baseMinusTMin = base - tMin;

var floor = Math.floor;
var fromCharCode = String.fromCharCode;
var charCodeAt = uncurryThis(''.charCodeAt);
var join = uncurryThis([].join);
var lastIndexOf = uncurryThis(''.lastIndexOf);
var push = uncurryThis([].push);

/**
 * Creates an array containing the numeric code points of each Unicode
 * character in the string. While JavaScript uses UCS-2 internally,
 * this function will convert a pair of surrogate halves (each of which
 * UCS-2 exposes as separate characters) into a single code point,
 * matching UTF-16.
 */
var ucs2decode = function (string) {
  var output = [];
  var counter = 0;
  var length = string.length;
  while (counter < length) {
    var value = charCodeAt(string, counter++);
    if (value >= 0xD800 && value <= 0xDBFF && counter < length) {
      // It's a high surrogate, and there is a next character.
      var extra = charCodeAt(string, counter++);
      if ((extra & 0xFC00) === 0xDC00) { // Low surrogate.
        push(output, ((value & 0x3FF) << 10) + (extra & 0x3FF) + 0x10000);
      } else {
        // It's an unmatched surrogate; only append this code unit, in case the
        // next code unit is the high surrogate of a surrogate pair.
        push(output, value);
        counter--;
      }
    } else {
      push(output, value);
    }
  }
  return output;
};

/**
 * Creates a string of a Unicode code point, a pair of surrogate halves
 * for a code point of a supplementary plane.
 */
var ucs2encode = function (codePoint) {
  return codePoint < 0x10000
    ? fromCharCode(codePoint)
    : fromCharCode(0xD7C0 + (codePoint >> 10), 0xDC00 + (codePoint & 0x3FF));
};

/**
 * Converts a digit/integer into a basic code point.
 */
var digitToBasic = function (digit) {
  //  0..25 map to ASCII a..z
  // 26..35 map to ASCII 0..9
  return digit + 22 + 75 * (digit < 26);
};

/**
 * Bias adaptation function as per section 3.4 of RFC 3492.
 * https://datatracker.ietf.org/doc/html/rfc3492#section-3.4
 */
var adapt = function (delta, numPoints, firstTime) {
  var k = 0;
  delta = firstTime ? floor(delta / damp) : delta >> 1;
  delta += floor(delta / numPoints);
  while (delta > baseMinusTMin * tMax >> 1) {
    delta = floor(delta / baseMinusTMin);
    k += base;
  }
  return floor(k + (baseMinusTMin + 1) * delta / (delta + skew));
};

// Represent delta as a generalized variable-length integer.
var encodeDelta = function (delta, bias, output) {
  var k = base;
  while (true) {
    var t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
    if (delta < t) break;
    var deltaMinusT = delta - t;
    var baseMinusT = base - t;
    push(output, fromCharCode(digitToBasic(t + deltaMinusT % baseMinusT)));
    delta = floor(deltaMinusT / baseMinusT);
    k += base;
  }
  push(output, fromCharCode(digitToBasic(delta)));
};

// Build a Fenwick tree of handled positions in linear time.
var buildTree = function (tree) {
  var length = tree.length;
  for (var i = 1; i < length; i++) {
    var j = i + (i & -i);
    if (j < length) tree[j] += tree[i];
  }
};

var countBefore = function (tree, index) {
  var count = 0;
  for (; index > 0; index -= index & -index) count += tree[index];
  return count;
};

var addPosition = function (tree, index) {
  for (index++; index < tree.length; index += index & -index) tree[index]++;
};

/**
 * Converts a string of Unicode symbols (e.g. a domain name label) to a
 * Punycode string of ASCII-only symbols.
 * Returns `null` on overflow.
 */
var encode = function (input) {
  var output = [];
  var order = [];
  var tree = [0];

  // Convert the input in UCS-2 to an array of Unicode code points.
  input = ucs2decode(input);

  // Initialize the state.
  var n = initialN;
  var delta = 0;
  var bias = initialBias;
  var i, currentValue, count;

  // Handle the basic code points.
  for (i = 0; i < input.length; i++) {
    currentValue = input[i];
    tree[i + 1] = currentValue < 0x80 ? 1 : 0;
    if (currentValue < 0x80) {
      push(output, fromCharCode(currentValue));
    } else {
      push(order, i);
    }
  }

  // Sort positions by code point, keeping repeated code points in input order.
  arraySort(order, function (a, b) {
    return input[a] - input[b] || a - b;
  });

  buildTree(tree);

  var basicLength = output.length; // number of basic code points.
  var handledCPCount = basicLength; // number of code points that have been handled;

  // Finish the basic string with a delimiter unless it's empty.
  if (basicLength) {
    push(output, delimiter);
  }

  // Handle each distinct non-basic code point without rescanning the whole label.
  var start = 0;
  while (start < order.length) {
    var m = input[order[start]];
    var end = start;
    while (end < order.length && input[order[end]] === m) end++;

    // Increase `delta` enough to advance the decoder's <n,i> state to <m,0>, but guard against overflow.
    var handledBefore = handledCPCount;
    if (m - n > floor((maxInt - delta) / (handledBefore + 1))) {
      return null;
    }

    delta += (m - n) * (handledBefore + 1);
    n = m;

    var previousCount = 0;
    for (i = start; i < end; i++) {
      // Count handled positions before this occurrence, excluding earlier occurrences of m.
      count = countBefore(tree, order[i]);
      if (count - previousCount > maxInt - delta) return null;
      delta += count - previousCount;
      previousCount = count;

      encodeDelta(delta, bias, output);
      bias = adapt(delta, handledBefore + 1, handledCPCount === basicLength);
      delta = 0;
      handledCPCount++;
    }

    // Preserve the reference algorithm's trailing increments and overflow check.
    count = handledBefore - previousCount;
    if (count > maxInt - delta) return null;
    delta += count;

    // Equal code points become handled together, after their deltas have been emitted.
    if (end < order.length) {
      for (i = start; i < end; i++) {
        addPosition(tree, order[i]);
      }
    }

    delta++;
    n++;
    start = end;
  }
  return join(output, '');
};

/**
 * Converts a basic code point into a digit/integer.
 */
var basicToDigit = function (code) {
  return code > 0x2F && code < 0x3A ? code - 22
    : code > 0x40 && code < 0x5B ? code - 0x41
    : code > 0x60 && code < 0x7B ? code - 0x61
    : base;
};

/**
 * Converts a Punycode string of ASCII-only symbols to a string of Unicode symbols.
 * Returns `null` on malformed input, overflow, or a result that is not a sequence of scalar values.
 * https://datatracker.ietf.org/doc/html/rfc3492#section-6.2
 */
var decode = function (input) {
  var inputLength = input.length;
  var basicLength = lastIndexOf(input, delimiter);
  // Decoded code points with their positions at the moment of insertion.
  var codePoints = [];
  var positions = [];
  var output = [];
  var tree = [0];
  var n = initialN;
  var i = 0;
  var bias = initialBias;
  var index, oldi, w, k, digit, t, length, step, slot, next;

  if (basicLength < 0) basicLength = 0;
  length = basicLength;

  // Decode the generalized variable-length integers after the last delimiter, if there is one.
  for (index = basicLength ? basicLength + 1 : 0; index < inputLength;) {
    oldi = i;
    w = 1;
    for (k = base; ; k += base) {
      if (index >= inputLength) return null;
      digit = basicToDigit(charCodeAt(input, index++));
      if (digit >= base || digit > floor((maxInt - i) / w)) return null;
      i += digit * w;
      t = k <= bias ? tMin : k >= bias + tMax ? tMax : k - bias;
      if (digit < t) break;
      if (w > floor(maxInt / (base - t))) return null;
      w *= base - t;
    }
    length++;
    bias = adapt(i - oldi, length, oldi === 0);
    if (floor(i / length) > maxInt - n) return null;
    n += floor(i / length);
    i %= length;
    if (n > 0x10FFFF || (n > 0xD7FF && n < 0xE000)) return null;
    push(codePoints, n);
    push(positions, i++);
  }

  // Place the code points from the last inserted one: each takes the free slot with the number
  // of its position, so nothing is shifted. The tree counts the free slots.
  for (index = 1; index <= length; index++) tree[index] = index & -index;
  for (step = 1; step << 1 <= length;) step <<= 1;
  for (index = codePoints.length - 1; index >= 0; index--) {
    slot = 0;
    k = positions[index];
    for (w = step; w; w >>= 1) {
      next = slot + w;
      if (next <= length && tree[next] <= k) {
        slot = next;
        k -= tree[next];
      }
    }
    output[slot] = ucs2encode(codePoints[index]);
    for (slot++; slot <= length; slot += slot & -slot) tree[slot]--;
  }

  // The basic code points take the remaining slots in their order.
  for (index = 0, slot = 0; index < basicLength; slot++) {
    if (output[slot] === undefined) output[slot] = fromCharCode(charCodeAt(input, index++));
  }

  return join(output, '');
};

module.exports = {
  decode: decode,
  encode: encode,
  ucs2decode: ucs2decode,
  ucs2encode: ucs2encode
};

},
310: function (module, exports, require) {
'use strict';
// Generated by scripts/build-url-idna-data.mjs from the Unicode Character Database 18.0.0, do not edit.
// Each table holds the distances between the code points where the membership changes, as base 26 numbers:
// lowercase letters are the leading digits, an uppercase letter is the last one.
// All tables but `valid` are defined only on the code points of `valid`.
/* eslint-disable @stylistic/max-len -- generated data */
module.exports = {
  valid: 'gFHBBBCBBBCECDBDBXBHbHBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBDBBCBBBBBBDBBBBBBBCBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBCBBBBBBBCBBBCBDCEBCBDDCBCBBBBBCBBCBBCBDBBBCDBHKBBBBBBBBBBBBBBCBBBBBBBBBBBBBBBBBCEBDBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBHCBCCBBEBBBBBBBBdTJbFGCFdNCBDJBbGBBBBBBBBDDSBbBbJIBBBBBBBBBBBBBBBBBBBBBBBBBDBCBBBCCbZbWBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBJBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBCBBBBBBBBBBBBCBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBbPbUBDCDBcFGbBEGRWBdKEdWBbWCcHCdXOcHCbXCPBbCCBBLFbGHcXBeNIbKBICCCWBHBBDECJCCCEIBIECZCDBGECCWBHBBCBCCCBBFECCDDBKBJRKDBJBDBWBHBCBFCKBDBDCBPECMHHBDBICCCWBHBCBFCJCCCDFFHFCSKCBGDDBEDCBBBCDCDDDMEFDDBECBGBOVFNBDBXBQCJBDBEHCBDBCCECKHWBDBXBKBFCJBDBEHCFDBECKBDMNBDBbZBDBGEQCbABDBSDYBJBBCHDBEGBBBIGKCDMbYBHEbDbLCBBBFBYBBBMBKCFBBBHBKECbGMBcCBEBEBEBEBEBMBDECBBFHBRBEBEBEBEBEBMBDBPBNbLgEbWbSBdUCiYBECHBBBECbPBECbHBECHBBBECPBcFBECcPCbGDbAGdIKyQBbCDdLHWJYJUMNBDBCMcACbOCKGKGLFKGdLHbRFcSKbFBMEMEBDbQCFLbSEbAGLDcKCcNBbDCLGKGOCcNPcZBgKIcIDPDbZKBcBIIbRFbSDBLBSBbCNBbIbLcMBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBFCCBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBJIGKIIIIGKIIIIBBBBBBBBBBBBBbZCEBPBJDDCIDBEOBVCCBBFBMDBIDCBCEBBBIDNBHbWBQIBbCLbHTBDBLBCCFCDBBBBBBBEBLBGEFGbWDBFBCEgACBCjOCjVWLgEbyNBdZDdXBfVCfIbWbWBBDCBBBBBBEBBCBGFBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBIBBBEBBFbTBBFBCcEIBOYJHBHBHBHBHBHBHBHBeWCEbCbABEBdFkKBBbZBBDFBdICCCCBdRGbRdSCOcSKQcUIbVBoUbqqFDcDJnKVBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBTBBBBBBBBBBBBBBBBBBBBBBBBBBBBCdMIbIBBBBBBBBBBBBBDBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBIBBBBCBBBBBBBBEBBBCBBBDBBBBBBBBBBBBBBBBBBBBFBFBBBBBBBBBBBBBBBEBBBCBBBBBBBBBBBBBBBbACCbZDKGcEIcSIMGeMLbEDdABLEbHBcDJOCKCdZYbCKGCGCGJHBHBbSEJBCdGbUCKGqnSMXEbXmxMCBBBCKBBBBCCDjKBfRbHnZScMCcCIbTDbGQVCbSBpGMBbABTBCBPCObIeTFDEbTDdKBNDBbVbUfAbDDbXPbCEbKJbEFbRFbEBbLEOdEeOCKbUbKEbOIcALBbNLBPBHBCDcAMlZJWKIYBeXGCBBbSBCDBCXBcUIJbWTBCFbHDbBFbBbMcEEUCbYBCFIBDBbDCDEKHJHcMbGbNEMJcCDbDCbBFbAHEMHdCcVePbZHbUIKGQZbDICiAbFBbQBDCCQGBbMBcEIbQWbAbMbCUXJdAEbKJcKBFNZHKGcBBSIbNJdSBULSBbVcKHBBBEBPBLGcHFKGEBICCCWBHBCBFBKCCCDCBGBFHCHDFLKBBCBBbMBKBBCBBEBKBCICbDdOBFbEcUIKgKcCCbMbIcRLKGNTcGGKGUbCbBCPEXhDcIfCbZMICBCIBCBbEBCCMJKcSICbUCLbBcUIdFNcVHLdHIdKbIOKGJBbTBOKbDDbGCWBOcVHBCBbSDBBCBJIKGGBCBbLBCBGHKGbSEKGCjEZHRBbPDbDdHBPbYNbjNdYmMMlZdkZdVNbpGQWKfxRFwLkdDcGcoSvXHbFBKEdDBKGbECGKcSKKBHBVFTqQcGiWcHbGZbScXEcFHRcMFLHJkyDbKbIdReLNbjEObZlkNEBHBCBlFECJBbDDCBOFHpGdkUeDFNDJHKCEfvKiGbKDDqUGXBDIbHCbUCXJeMcIjMKdQHOIcMGfDKbYcKUMUMdJJZbsPzCPFBPdCbDbmHcMBHBBBCBDBWBBBBBBBDBBBBBBBBBBBBBDOFBBeBHBRCHBCBFdWBeIbTDOCKECmIbFRcGFBrWbQiGbREBhKbFBWICiQHBEBCBPBhPCQcXbQEKECbeFcQcYcJqSCkKbSEdWMPCPBPBbLVFbFBbGbADbJBbEcDbAdSGfYblYCRDNDiMEMEbCEcEIKGbOIbECMECOJbNnGIOCNDcTBBDSBNDMFfRBdOKBbnPclfCbGgmPBioCClbLPxYgrQhhZFmoOcgxIqtS',
  bidiR: 'ceOBBBCBCBJbLTBCBBBNbWbIDBdXPCHCKXBbEbDdLLcGJCEBDYEBJBDBHbPFbYQbQdnzSRbaMBdqAkYEiRPbMKgJGcXKsQbMGbFbHjGbQDbEOWRcSLbXEeJddvDiAdEbIHbmX',
  bidiAN: 'ckUKBCdvnFbAkSbF',
  bidiEN: 'cqIKdrkHbB',
  bidiNSM: 'bdOeIkPHkDbTBBBCBCBDcSLbWVQBdXHCGCCBEbJBbEbBdNLcGJJBYEBJBDBFbRDcHJbQcFcDBBBEIEBDHKCbDBcGBEEIBUCbAFcFBERbECDBLCcFBEIEBUCWIcGBCBBEIKLCbEBcJBMBbYBDBcDBBDFRLCbDBcGBPCUCbCCcFCEEIBUCbDBcUBHFdMBCHMIdUBCJLHcVCbBBBBBBcDOBFBCFbWJBdYEBGBCCCZCEDQENBCCGBPBbbBDbkKDbDCbECbECcPHIBCLJBgLCbIBeODECJBGDiLCCBcGBBJBBCIGNbWdGbWBBEbXJMCbGECCBDcEBBCDBBDcGICCfWDBNBHEBGBDChQcMbbSbHeoCDfLBdSbGvIEeDCbsqEEBKbGCdCCkMBDBEBZCFBfVCbASNBbMIZLbUDbWBCECCbNBcPGCCCCMBIBbVBbZBBDCCFCBBbQCIBjEBCBEBbdzSBbdPQblLBiSBfTFcmGPbOIgJCwBEcNFmFCbEFbGQcSLbXEeTBcCPbPBCCKDbXECCHBcJDbKFBIcKBMCcAJKECBdRDCBBCGBCBgBBDIVCcFCDBbLPcSGNBBBBBOCdHICDBBXBdGGBBECBCjEEGCBCbBCdHICBBCeCBBBCGBBdXBBBCEBFjZJBCjWCBBEBfOIEBbGGCCbOGCEIBJGCDbUNBChQBBDBBhTOdGWCHBCBCeSVBBcUCDBBBdKBjYCLCcAFFBBBXBhxTBGPqyYMDDdsAFcHHboIBcLEdDBbdbKCgyZcTsMCcKDRICHbEEfSDWCcxFcDEbYIBOBWVcaIfOgEHoLBcJEtOEjUCjJBCBHCFBsGHeFH',
  bidiNeutral: 'gFcDbFBrHCHOCbCBReNBeYBpNGeOCBCBBBCdMBeLBKBkIEtKCHBjLBjXIeVHrGBjQEbqOKdYBzQCmGBUbBlXGfWbIchOhDcLcWcIqMcRbABbeKBnBjWbdOiVGOHjWtXDZPBGBFDdSBdMBhObMkoGcMbguIcDmODdVBKCeYbIdYBgDEMCcGEbdACbelBwBcRCbaWBcKcZDRcvUBuRHvMBnPJoNUcgWNdoQbDbehCBbiwZbdMbcTCVcODBhEdJcxLbDczQBenOwEcJDcJBgWcbYBboQ',
  mark: 'dkTBcDBCDIEBCbYCcGDGGKBbRBcGDcOBcGDIEcBCcGBBBGGKBdYCBMKBbPDcJEcJCcGOJCbCBOCcGDFHKBbQCcXDGISCmSCcLBgPCEBGBCCZCKDCHVCCGCBKDclSBbEBeZBHIBCnIECJBGiQCcGBBBJBBCIGfPBbWBELcJBbEBECCBcIBCDBBDCbWIICgPBVBhhECbtlBCCBdKCbYQfMCbVBbWCECCDeGCCCYBbTBBBeFBCCFBjDCBCBCBBblxJBBBeXBbTDECeLBYCcHBbWDJCNBdPDDCBBgODbFCcGCBNJBKCdGDHMBBdXDICDBeCDGBBECBjDDGECBeJDICBBeFBBCGBdZBBCEBkBDJBjNJEBCBBBfMDIEEBbICbWBbDCcKBhTBDBBBhRBOCeBBHBCBiFFECBBnMCMBbWCICBByyYDfjGcDeACbkxNCGGiNDMBbGC',
  transparent: 'evNBGBfmHBBBFBdsmMCvUBczqXB',
  joiningL: 'cluOBblgKBJBvGBsEWiMB',
  joiningR: 'ciKEBBBBFEVBbODUSbMBCJBBBBCCBBYCbGBEFEBJBBBBBCBbDBLDPCEBBCDChQBFCBBKBBDOBBbALBbBDBBCCGBdtsTBBBBCDFKBDBCBKBfPBBDDBCBBCBBXEoJBpZBeIBbGBbFCcKDCCCBECFB',
  joiningD: 'ciIBFBBBBFENBHBCbJCJPSbMBCJBBBBCbODCBSDFEBJBBBBBCbFLDPCEBBCDCGcWbHdIFCBBKBBKBBECBbDBCFBBQKFCCGBPfuCBYdLObIBBccjTbYblfYFOEBFBDKEfPBBBDDBCBBCBbCCnAbHBBpZCBCeADBRMDbCECMbUBBCEBCCBCBBCBFBdehZbI',
  virama: 'dnPBeXBeXBeXBeXBeXBeXBeXBeFCQBeUBeHBeXBhTBgYCcpLCbEBgBBzDBiTBdXCcSCgqTBbukKBbLBfVBfMBeEBlXBjMBbjsRBchIBbPBOBcFBeRCfJBeMBgYBdUBeYDeJBeXBjSBeXBeOBeMBkJBjZCgFBdFBSBdDBqFBkACdDBqJCyzCB',
  // normalization-sensitive code points by the Unicode version that added them, from the oldest one
  sensitive: [
    'dkPBgsEOvYCjDPdgxLHbuGBfTFcvACcdCBjJBhLCgWCdDBBBIBDDJBOPmDBIGDCjBBIEDCeWBbgbWFcHHbevNBqtDH',
    'djNBchtABbheDChlABcaYB',
    'diYOhzTBdpgWBDBdaMBcwdKbRdlPH',
    'faHCgiREdrnMBSBdDBbaEBBC',
    'daRBiFBlMBdudPEuWLbmOBlEBblYCcaUB',
    'fpABdxeJBcxmLHqVE',
    'kdJCcboLBbmvECdzNBEBCBECEBbgvKC',
    'dgQIbQJbhPBecUBbkDObfFBdnmDEjABdbqBB',
    'dyqFDgeBCcvfGBbqYE',
    'dgPBdrwZBIBHBJBcwAFchWEFHbMBCBGIEDbdhDMFBeqDBDEbtqPC',
    'kdZPCMdolACddtVBCBHCFB',
    'ceYChzOCMFdojAFbGKcvnXClJDICCBbGC'
  ],
  // a combining mark of each of those versions
  sentinels: [
    '\u08FF',
    '\u08E3',
    '\u08D4',
    '\u0D3B',
    '\u07FD',
    '\u0EBA',
    '\u1ABF',
    '\u0898',
    '\uD803\uDEFD',
    '\u0897',
    '\u1ACF',
    '\u05C8'
  ]
};

},
311: function (module, exports, require) {
'use strict';
// TODO: in core-js@4, replace the direct /modules/ require with an implicit dependency
require(312);
var getBuiltIn = require(22);
var uncurryThis = require(17);
var toUSVString = require(313);

var fromCharCode = String.fromCharCode;
var fromCodePoint = getBuiltIn('String', 'fromCodePoint');
var $encodeURIComponent = encodeURIComponent;
var $parseInt = parseInt;
var charAt = uncurryThis(''.charAt);
var stringSlice = uncurryThis(''.slice);
var exec = uncurryThis(/./.exec);

var FALLBACK_REPLACER = '\uFFFD';
var VALID_HEX = /^[0-9a-f]+$/i;

var parseHexOctet = function (string, start) {
  var substr = stringSlice(string, start, start + 2);
  if (!exec(VALID_HEX, substr)) return NaN;

  return $parseInt(substr, 16);
};

// https://url.spec.whatwg.org/#percent-decode
/* eslint-disable max-depth -- ok */
var decode = function (input) {
  var length = input.length;
  var result = '';
  var i = 0;

  while (i < length) {
    var decodedChar = charAt(input, i);

    if (decodedChar === '%') {
      if (charAt(input, i + 1) === '%' || i + 3 > length) {
        result += '%';
        i++;
        continue;
      }

      var octet = parseHexOctet(input, i + 1);

      // eslint-disable-next-line no-self-compare -- NaN check
      if (octet !== octet) {
        result += decodedChar;
        i++;
        continue;
      }

      i += 2;

      if (octet < 0x80) {
        decodedChar = fromCharCode(octet);
      } else {
        // https://encoding.spec.whatwg.org/#utf-8-decoder - valid leading bytes
        if (octet < 0xC2 || octet > 0xF4) {
          result += FALLBACK_REPLACER;
          i++;
          continue;
        }

        var byteSequenceLength = octet < 0xE0 ? 2 : octet < 0xF0 ? 3 : 4;
        var codePoint = octet & (0x7F >> byteSequenceLength);
        var sequenceIndex = 1;

        while (sequenceIndex < byteSequenceLength) {
          i++;
          if (i + 3 > length || charAt(input, i) !== '%') break;

          var nextByte = parseHexOctet(input, i + 1);

          // eslint-disable-next-line no-self-compare -- NaN check
          if (nextByte !== nextByte || nextByte > 191 || nextByte < 128) break;

          // https://encoding.spec.whatwg.org/#utf-8-decoder - position-specific byte ranges
          // Reject overlong encodings, surrogates, and code points above U+10FFFF.
          if (sequenceIndex === 1) {
            if (octet === 0xE0 && nextByte < 0xA0) break;
            if (octet === 0xED && nextByte > 0x9F) break;
            if (octet === 0xF0 && nextByte < 0x90) break;
            if (octet === 0xF4 && nextByte > 0x8F) break;
          }

          codePoint = codePoint << 6 | nextByte & 0x3F;
          i += 2;
          sequenceIndex++;
        }

        if (sequenceIndex !== byteSequenceLength) {
          result += FALLBACK_REPLACER;
          continue;
        }

        decodedChar = fromCodePoint(codePoint);
      }
    }

    result += decodedChar;
    i++;
  }

  return result;
};
/* eslint-enable max-depth -- ok */

// https://url.spec.whatwg.org/#string-percent-encode-after-encoding
// a lone surrogate is the only input `encodeURIComponent` throws on, and the UTF-8
// encoder replaces it - so the throw selects the slow path instead of a per-call scan
var encode = function (input) {
  try {
    return $encodeURIComponent(input);
  } catch (error) {
    return $encodeURIComponent(toUSVString(input));
  }
};

module.exports = {
  decode: decode,
  encode: encode
};

},
312: function (module, exports, require) {
'use strict';
var $ = require(1);
var fails = require(5);
var uncurryThis = require(17);
var toAbsoluteIndex = require(61);

var $RangeError = RangeError;
var fromCharCode = String.fromCharCode;
// eslint-disable-next-line es/no-string-fromcodepoint -- required for testing
var $fromCodePoint = String.fromCodePoint;
var join = uncurryThis([].join);

var FORCED = fails(function () {
  var counter = 0;
  // Rhino converts each argument twice
  $fromCodePoint({ valueOf: function () { return counter++; } });
  // `.length` should be 1, but it is 0 in FF29-34
  return counter !== 1 || $fromCodePoint.length !== 1;
});

// `String.fromCodePoint` method
// https://tc39.es/ecma262/#sec-string.fromcodepoint
$({ target: 'String', stat: true, arity: 1, forced: FORCED }, {
  // eslint-disable-next-line no-unused-vars -- required for `.length`
  fromCodePoint: function fromCodePoint(x) {
    var elements = [];
    var length = arguments.length;
    var i = 0;
    var code;
    while (length > i) {
      code = +arguments[i];
      if (toAbsoluteIndex(code, 0x10FFFF) !== code) throw new $RangeError(code + ' is not a valid code point');
      elements[i++] = code < 0x10000
        ? fromCharCode(code)
        : fromCharCode(((code -= 0x10000) >> 10) + 0xD800, code % 0x400 + 0xDC00);
    } return join(elements, '');
  }
});

},
313: function (module, exports, require) {
'use strict';
// TODO: in core-js@4, replace the direct /modules/ require with an implicit dependency
require(314);
var uncurryThis = require(17);
var getBuiltInPrototypeMethod = require(156);
var toString = require(69);

var toWellFormed = uncurryThis(getBuiltInPrototypeMethod('String', 'toWellFormed'));

// Web IDL `USVString` conversion
// https://webidl.spec.whatwg.org/#es-USVString
module.exports = function (argument) {
  return toWellFormed(toString(argument));
};

},
314: function (module, exports, require) {
'use strict';
var $ = require(1);
var call = require(6);
var uncurryThis = require(17);
var requireObjectCoercible = require(14);
var toString = require(69);
var fails = require(5);

var charCodeAt = uncurryThis(''.charCodeAt);
var stringSlice = uncurryThis(''.slice);
// eslint-disable-next-line es/no-string-prototype-towellformed -- safe
var $toWellFormed = ''.toWellFormed;
var REPLACEMENT_CHARACTER = '\uFFFD';

// Safari bug
var TO_STRING_CONVERSION_BUG = $toWellFormed && fails(function () {
  return call($toWellFormed, 1) !== '1';
});

// `String.prototype.toWellFormed` method
// https://tc39.es/ecma262/#sec-string.prototype.towellformed
$({ target: 'String', proto: true, forced: TO_STRING_CONVERSION_BUG }, {
  toWellFormed: function toWellFormed() {
    var S = toString(requireObjectCoercible(this));
    if (TO_STRING_CONVERSION_BUG) return call($toWellFormed, S);
    var length = S.length;
    var result = '';
    var start = 0;
    for (var i = 0; i < length; i++) {
      var charCode = charCodeAt(S, i);
      if ((charCode & 0xF800) !== 0xD800) continue;
      if (charCode < 0xDC00 && i + 1 < length && (charCodeAt(S, i + 1) & 0xFC00) === 0xDC00) {
        i++;
      } else {
        result += stringSlice(S, start, i) + REPLACEMENT_CHARACTER;
        start = i + 1;
      }
    } return start ? result + stringSlice(S, start) : S;
  }
});

},
315: function (module, exports, require) {
'use strict';
// TODO: in core-js@4, replace the direct /modules/ requires with implicit dependencies
require(142);
require(221);
var $ = require(1);
var globalThis = require(2);
var getBuiltIn = require(22);
var call = require(6);
var uncurryThis = require(17);
var uncurryThisAccessor = require(89);
var DESCRIPTORS = require(4);
var fails = require(5);
var USE_NATIVE_URL = require(306);
var patchBody = require(316);
var percentCoding = require(311);
var defineBuiltIn = require(46);
var defineBuiltInAccessor = require(70);
var defineBuiltIns = require(317);
var setToStringTag = require(84);
var createIteratorConstructor = require(144);
var InternalStateModule = require(50);
var anInstance = require(180);
var hasOwn = require(23);
var propertyIsEnumerableModule = require(8);
var bind = require(108);
var anObject = require(45);
var isObject = require(12);
var toUSVString = require(313);
var create = require(103);
var getPrototypeOf = require(101);
var setPrototypeOf = require(88);
var getIterator = require(112);
var getIteratorMethod = require(113);
var createIterResultObject = require(146);
var validateArgumentsLength = require(184);
var wellKnownSymbol = require(37);
var arraySort = require(149);

var ITERATOR = wellKnownSymbol('iterator');
var URL_SEARCH_PARAMS = 'URLSearchParams';
var URL_SEARCH_PARAMS_ITERATOR = URL_SEARCH_PARAMS + 'Iterator';
var setInternalState = InternalStateModule.set;
var hasInternalState = InternalStateModule.has;
var getInternalParamsState = InternalStateModule.getterFor(URL_SEARCH_PARAMS);
var getInternalIteratorState = InternalStateModule.getterFor(URL_SEARCH_PARAMS_ITERATOR);
var percentDecode = percentCoding.decode;
var percentEncode = percentCoding.encode;

var ownKeys = getBuiltIn('Reflect', 'ownKeys');
var TypeError = globalThis.TypeError;
var NativeURL = globalThis.URL;
var NativeURLSearchParams = globalThis.URLSearchParams;
var NativeURLSearchParamsPrototype = NativeURLSearchParams && NativeURLSearchParams.prototype;
var charAt = uncurryThis(''.charAt);
var exec = uncurryThis(/./.exec);
var indexOf = uncurryThis(''.indexOf);
var join = uncurryThis([].join);
var push = uncurryThis([].push);
var replace = uncurryThis(''.replace);
var shift = uncurryThis([].shift);
var split = uncurryThis(''.split);
var stringSlice = uncurryThis(''.slice);

// Native APIs that take `URLSearchParams`, like `fetch`, recognize only native objects. Where the engine has
// a usable native `URLSearchParams`, an instance is a native object that inherits from the polyfill and whose
// internal list follows the list of the polyfill.
var nativeAppend, nativeDelete, nativeSet, nativeSort, NATIVE_DELETE_BY_VALUE;
var NATIVE_CARRIER = !!setPrototypeOf && !fails(function () {
  var params = new NativeURLSearchParams();
  nativeAppend = uncurryThis(NativeURLSearchParamsPrototype.append);
  nativeDelete = uncurryThis(NativeURLSearchParamsPrototype['delete']);
  nativeSet = uncurryThis(NativeURLSearchParamsPrototype.set);
  nativeAppend(params, 'a', '1');
  nativeAppend(params, 'b', ' +');
  nativeAppend(params, 'a', '2');
  // `set` of Firefox 29-34 leaves the other entries of the name
  nativeSet(params, 'a', '3');
  // an object with an internal state is an instance of the polyfill of another copy of core-js
  if (hasInternalState(params) || String(params) !== 'a=3&b=+%2B') return true;
  // optional native methods: without them the native list is rewritten
  nativeAppend(params, 'b', '4');
  nativeDelete(params, 'b', '4');
  NATIVE_DELETE_BY_VALUE = String(params) === 'a=3&b=+%2B';
  if (NativeURLSearchParamsPrototype.sort) nativeSort = uncurryThis(NativeURLSearchParamsPrototype.sort);
});

// `searchParams` of a URL can be replaced as a whole, and a native list can be emptied only entry by entry.
// Where a native `URL` keeps its `searchParams` in line with its query, the instance is `searchParams` of
// an own native `URL`, and the native `search` setter can replace its list in one operation.
var NATIVE_URL = 'http://a';
var nativeGetSearchParams, nativeSetSearch, stringifyBrokenCarrier;
var NATIVE_URL_CARRIER = NATIVE_CARRIER && !fails(function () {
  var url = new NativeURL(NATIVE_URL);
  nativeGetSearchParams = uncurryThisAccessor(NativeURL.prototype, 'searchParams', 'get');
  nativeSetSearch = uncurryThisAccessor(NativeURL.prototype, 'search', 'set');
  var params = nativeGetSearchParams(url);
  nativeSetSearch(url, 'b=1&a=+%2B');
  if (hasInternalState(params) || String(params) !== 'b=1&a=+%2B') return true;
  if (!USE_NATIVE_URL) {
    // Chromium before 116 corrupts percent-encoded Unicode noncharacters while it parses a query, so a native list
    // written by the `search` setter differs from the list of the polyfill, and native consumers of the instance,
    // like `fetch`, send the corrupted entries. Native mutators keep those characters, and the native
    // serializer shows the list that the consumers read.
    // https://issues.chromium.org/issues/40256685
    nativeSetSearch(url, 'c=%EF%BF%BF');
    if (String(params) !== 'c=%EF%BF%BF') stringifyBrokenCarrier = uncurryThis(NativeURLSearchParamsPrototype.toString);
  }
  nativeSetSearch(url, '');
  return String(params) !== '';
});

var plus = /\+/g;
// Unicode noncharacters in a serialized list: U+FDD0-FDEF and the last two code points of each plane.
var encodedNoncharacter = /%EF%B7%[9A][0-9A-F]|(?:%EF|%F[0-4]%[89AB]F)%BF%B[EF]/;

// https://url.spec.whatwg.org/#urlencoded-parsing - `+` decodes to a space
var decodeQueryComponent = function (input) {
  return percentDecode(replace(input, plus, ' '));
};

var find = /[!'()~]|%20/g;

var replacements = {
  '!': '%21',
  "'": '%27',
  '(': '%28',
  ')': '%29',
  '~': '%7E',
  '%20': '+'
};

var replacer = function (match) {
  return replacements[match];
};

var serialize = function (it) {
  return replace(percentEncode(it), find, replacer);
};

var URLSearchParamsIterator = createIteratorConstructor(function Iterator(params, kind) {
  setInternalState(this, {
    type: URL_SEARCH_PARAMS_ITERATOR,
    target: getInternalParamsState(params).entries,
    index: 0,
    kind: kind
  });
}, URL_SEARCH_PARAMS, function next() {
  var state = getInternalIteratorState(this);
  var target = state.target;
  var index = state.index;
  // Web IDL iterators can yield new entries after returning done.
  if (index >= target.length) return createIterResultObject(undefined, true);
  state.index++;
  var entry = target[index];
  switch (state.kind) {
    case 'keys': return createIterResultObject(entry.key, false);
    case 'values': return createIterResultObject(entry.value, false);
  } return createIterResultObject([entry.key, entry.value], false);
}, true);

var URLSearchParamsState = function (init) {
  this.entries = [];
  this.url = null;

  if (init !== undefined) {
    if (isObject(init)) this.parseObject(init);
    else {
      var query = toUSVString(init);
      this.parseQuery(charAt(query, 0) === '?' ? stringSlice(query, 1) : query);
    }
  }
};

URLSearchParamsState.prototype = {
  type: URL_SEARCH_PARAMS,
  bindURL: function (url) {
    this.url = url;
    this.update();
  },
  // `searchParams` of a URL: the instance is made at the first access to it
  getFacade: function () {
    var that = this.facade;
    if (!that) {
      that = NATIVE_URL_CARRIER
        ? setPrototypeOf(nativeGetSearchParams(this.carrier = new NativeURL(NATIVE_URL)), URLSearchParamsPrototype)
        : create(URLSearchParamsPrototype);
      setInternalState(that, this);
      this.fill();
      if (!DESCRIPTORS) that.size = this.entries.length;
    } return that;
  },
  parseObject: function (object) {
    var entries = this.entries;
    var iteratorMethod = getIteratorMethod(object);
    var index = 0;
    var iterator, next, step, entryIterator, entryNext, pair;

    if (iteratorMethod !== undefined) {
      var sequence = [];
      iterator = getIterator(object, iteratorMethod);
      next = iterator.next;
      while (!(step = anObject(call(next, iterator))).done) {
        pair = [];
        entryIterator = getIterator(anObject(step.value));
        entryNext = entryIterator.next;
        while (!(step = anObject(call(entryNext, entryIterator))).done) {
          push(pair, toUSVString(step.value));
        }
        push(sequence, pair);
      }
      // Web IDL converts the entire sequence before URLSearchParams checks pair lengths.
      while (index < sequence.length) {
        pair = sequence[index++];
        if (pair.length !== 2) throw new TypeError('Expected sequence with length 2');
        push(entries, { key: pair[0], value: pair[1] });
      }
    } else {
      var keys = ownKeys(object);
      // prefix keys since Safari <= 5.1 has a special own `__proto__` property even on `create(null)`
      var record = create(null);
      var key, value, stringKey, recordKey;
      while (keys.length > index) {
        key = keys[index++];
        if (call(propertyIsEnumerableModule.f, object, key)) {
          stringKey = toUSVString(key);
          value = toUSVString(object[key]);
          recordKey = '$' + stringKey;
          // different property keys can become the same USVString
          if (hasOwn(record, recordKey)) record[recordKey].value = value;
          else push(entries, record[recordKey] = { key: stringKey, value: value });
        }
      }
    }
  },
  parseQuery: function (query) {
    if (query) {
      var entries = this.entries;
      var attributes = split(query, '&');
      var index = 0;
      var attribute, entry;
      while (index < attributes.length) {
        attribute = attributes[index++];
        if (attribute.length) {
          entry = split(attribute, '=');
          push(entries, {
            key: decodeQueryComponent(shift(entry)),
            value: decodeQueryComponent(join(entry, '='))
          });
        }
      }
    }
  },
  serialize: function () {
    var entries = this.entries;
    var result = [];
    var index = 0;
    var entry;
    while (index < entries.length) {
      entry = entries[index++];
      push(result, serialize(entry.key) + '=' + serialize(entry.value));
    } return join(result, '&');
  },
  update: function () {
    this.entries.length = 0;
    this.parseQuery(this.url.query);
    if (!DESCRIPTORS && this.facade) this.facade.size = this.entries.length;
    this.fill();
  },
  // writes a change of the list to the native object of the instance and to the URL: a native `method`
  // repeats the change on the native list, without it the native list is rewritten
  commit: function (method, key, value) {
    // the list of a native `URL` with the broken parser takes the change by the native `method` as well,
    // which keeps noncharacters and costs less than a repair of the rewritten list
    if (this.listed || (this.carrier && stringifyBrokenCarrier && method)) {
      // a native method could take an explicit `undefined` value for a string
      if (method === nativeDelete && value === undefined) method(this.facade, key);
      else if (method) method(this.facade, key, value);
      else {
        // after a removal by value, the native list still has the removed entries of `key`
        if (key !== undefined) nativeDelete(this.facade, key);
        this.clear();
        this.fill();
      }
    }
    this.updateURL();
  },
  // a list that a mutator left as it was still updates its URL
  updateURL: function () {
    if (this.url) {
      this.url.update();
      if (this.carrier) {
        // the query of the URL is the serialized list
        var query = this.url.query || '';
        // With the broken parser, the native list is rewritten only when it differs from the list: a native
        // method repeated the change in another way or is absent, or a native mutator was called on the instance
        // directly, without the polyfill.
        if (!stringifyBrokenCarrier || stringifyBrokenCarrier(this.facade) !== query) this.fill(query);
      }
    }
  },
  // empties the native list kept by its methods, it has the keys of the entries
  clear: function () {
    var entries = this.entries;
    var index = 0;
    while (index < entries.length) nativeDelete(this.facade, entries[index++].key);
  },
  // writes the entries to the native list: emptied, or of a native `URL`
  fill: function (query) {
    var entries = this.entries;
    var index = 0;
    var entry, i;
    if (this.carrier) {
      if (query === undefined) query = this.serialize();
      // the setter writes the whole list at once, and only the broken parser corrupts noncharacters in it
      if (!stringifyBrokenCarrier || !exec(encodedNoncharacter, query)) return nativeSetSearch(this.carrier, query);
      var fields = split(query, '&');
      var repeated = create(null);
      var fixes = [];
      for (i = 0; i < entries.length; i++) {
        var key = entries[i].key;
        repeated[key] = hasOwn(repeated, key);
      }
      // Only the parser puts an entry in the middle of a native list, so the setter still writes the entries
      // up to the first one that cannot be repaired afterwards. A native `set` repairs the value of a unique name
      // in place. It cannot rename an entry or address one of the entries of a repeated name: from such an entry
      // on, the rest of the list is appended in order. Each native mutator of the list of a URL serializes
      // the whole list, so a long rest is slow.
      for (; index < entries.length; index++) {
        var match = exec(encodedNoncharacter, fields[index]);
        if (!match) continue;
        entry = entries[index];
        if (match.index < indexOf(fields[index], '=') || repeated[entry.key]) break;
        push(fixes, entry);
      }
      fields.length = index;
      nativeSetSearch(this.carrier, index === entries.length ? query : join(fields, '&'));
      for (i = 0; i < fixes.length; i++) {
        entry = fixes[i];
        nativeSet(this.facade, entry.key, entry.value);
      }
    } else if (!this.listed) return;
    while (index < entries.length) {
      entry = entries[index++];
      nativeAppend(this.facade, entry.key, entry.value);
    }
  }
};

// `URLSearchParams` constructor
// https://url.spec.whatwg.org/#interface-urlsearchparams
var URLSearchParamsConstructor = function URLSearchParams(/* init */) {
  var that = anInstance(this, URLSearchParamsPrototype);
  var init = arguments.length > 0 ? arguments[0] : undefined;
  var state = new URLSearchParamsState(init);
  // the prototype of the created object is kept for subclasses
  if (NATIVE_CARRIER) that = setPrototypeOf(new NativeURLSearchParams(), getPrototypeOf(that));
  setInternalState(that, state);
  state.listed = NATIVE_CARRIER;
  state.fill();
  if (!DESCRIPTORS) that.size = state.entries.length;
  return that;
};

var URLSearchParamsPrototype = URLSearchParamsConstructor.prototype;
// some engines look for the native prototype in the prototype chain of an object
if (NATIVE_CARRIER) setPrototypeOf(URLSearchParamsPrototype, NativeURLSearchParamsPrototype);

defineBuiltIns(URLSearchParamsPrototype, {
  // `URLSearchParams.prototype.append` method
  // https://url.spec.whatwg.org/#dom-urlsearchparams-append
  append: function append(name, value) {
    var state = getInternalParamsState(this);
    validateArgumentsLength(arguments.length, 2);
    var key = toUSVString(name);
    var val = toUSVString(value);
    push(state.entries, { key: key, value: val });
    if (!DESCRIPTORS) this.size = state.entries.length;
    state.commit(nativeAppend, key, val);
  },
  // `URLSearchParams.prototype.delete` method
  // https://url.spec.whatwg.org/#dom-urlsearchparams-delete
  'delete': function (name /* , value */) {
    var state = getInternalParamsState(this);
    var length = validateArgumentsLength(arguments.length, 1);
    var entries = state.entries;
    var key = toUSVString(name);
    var $value = length < 2 ? undefined : arguments[1];
    var value = $value === undefined ? $value : toUSVString($value);
    var index = 0;
    var writeIndex = 0;
    var remains = false;
    while (index < entries.length) {
      var entry = entries[index++];
      if (entry.key !== key || (value !== undefined && entry.value !== value)) {
        entries[writeIndex++] = entry;
        if (entry.key === key) remains = true;
      }
    }
    var changed = writeIndex < entries.length;
    entries.length = writeIndex;
    if (!DESCRIPTORS) this.size = entries.length;
    if (!changed) state.updateURL();
    // a removal by value that leaves no entry of the key is a removal by name
    else state.commit(!remains || NATIVE_DELETE_BY_VALUE ? nativeDelete : undefined, key, remains ? value : undefined);
  },
  // `URLSearchParams.prototype.get` method
  // https://url.spec.whatwg.org/#dom-urlsearchparams-get
  get: function get(name) {
    var entries = getInternalParamsState(this).entries;
    validateArgumentsLength(arguments.length, 1);
    var key = toUSVString(name);
    var index = 0;
    for (; index < entries.length; index++) {
      if (entries[index].key === key) return entries[index].value;
    }
    return null;
  },
  // `URLSearchParams.prototype.getAll` method
  // https://url.spec.whatwg.org/#dom-urlsearchparams-getall
  getAll: function getAll(name) {
    var entries = getInternalParamsState(this).entries;
    validateArgumentsLength(arguments.length, 1);
    var key = toUSVString(name);
    var result = [];
    var index = 0;
    for (; index < entries.length; index++) {
      if (entries[index].key === key) push(result, entries[index].value);
    }
    return result;
  },
  // `URLSearchParams.prototype.has` method
  // https://url.spec.whatwg.org/#dom-urlsearchparams-has
  has: function has(name /* , value */) {
    var entries = getInternalParamsState(this).entries;
    var length = validateArgumentsLength(arguments.length, 1);
    var key = toUSVString(name);
    var $value = length < 2 ? undefined : arguments[1];
    var value = $value === undefined ? $value : toUSVString($value);
    var index = 0;
    while (index < entries.length) {
      var entry = entries[index++];
      if (entry.key === key && (value === undefined || entry.value === value)) return true;
    }
    return false;
  },
  // `URLSearchParams.prototype.set` method
  // https://url.spec.whatwg.org/#dom-urlsearchparams-set
  set: function set(name, value) {
    var state = getInternalParamsState(this);
    validateArgumentsLength(arguments.length, 2);
    var entries = state.entries;
    var found = false;
    var key = toUSVString(name);
    var val = toUSVString(value);
    var index = 0;
    var writeIndex = 0;
    var entry;
    for (; index < entries.length; index++) {
      entry = entries[index];
      if (entry.key === key) {
        if (found) continue;
        found = true;
        entry.value = val;
      }
      entries[writeIndex++] = entry;
    }
    entries.length = writeIndex;
    if (!found) push(entries, { key: key, value: val });
    if (!DESCRIPTORS) this.size = entries.length;
    state.commit(nativeSet, key, val);
  },
  // `URLSearchParams.prototype.sort` method
  // https://url.spec.whatwg.org/#dom-urlsearchparams-sort
  sort: function sort() {
    var state = getInternalParamsState(this);
    var entries = state.entries;
    var index = 1;
    // the sort is stable: it leaves a list that is already in order as it is
    while (index < entries.length && entries[index - 1].key <= entries[index].key) index++;
    if (index >= entries.length) return state.updateURL();
    arraySort(entries, function (a, b) {
      return a.key > b.key ? 1 : -1;
    });
    state.commit(nativeSort);
  },
  // `URLSearchParams.prototype.forEach` method
  forEach: function forEach(callback /* , thisArg */) {
    var entries = getInternalParamsState(this).entries;
    var boundFunction = bind(callback, arguments.length > 1 ? arguments[1] : undefined);
    var index = 0;
    var entry;
    while (index < entries.length) {
      entry = entries[index++];
      boundFunction(entry.value, entry.key, this);
    }
  },
  // `URLSearchParams.prototype.keys` method
  keys: function keys() {
    return new URLSearchParamsIterator(this, 'keys');
  },
  // `URLSearchParams.prototype.values` method
  values: function values() {
    return new URLSearchParamsIterator(this, 'values');
  },
  // `URLSearchParams.prototype.entries` method
  entries: function entries() {
    return new URLSearchParamsIterator(this, 'entries');
  }
}, { enumerable: true });

// `URLSearchParams.prototype[@@iterator]` method
defineBuiltIn(URLSearchParamsPrototype, ITERATOR, URLSearchParamsPrototype.entries, { name: 'entries' });

// `URLSearchParams.prototype.toString` method
// https://url.spec.whatwg.org/#urlsearchparams-stringification-behavior
defineBuiltIn(URLSearchParamsPrototype, 'toString', function toString() {
  return getInternalParamsState(this).serialize();
}, { enumerable: true });

// `URLSearchParams.prototype.size` getter
// https://url.spec.whatwg.org/#dom-urlsearchparams-size
if (DESCRIPTORS) defineBuiltInAccessor(URLSearchParamsPrototype, 'size', {
  get: function size() {
    return getInternalParamsState(this).entries.length;
  },
  configurable: true,
  enumerable: true
});

setToStringTag(URLSearchParamsConstructor, URL_SEARCH_PARAMS);

// Initialize lazy native BodyInit consumers before replacing the constructor they use for brand checks.
if (!USE_NATIVE_URL) patchBody(NATIVE_URL_CARRIER);

$({ global: true, constructor: true, forced: !USE_NATIVE_URL }, {
  URLSearchParams: URLSearchParamsConstructor
});

// the state of `searchParams` of the `URL` polyfill
module.exports = URLSearchParamsState;

},
316: function (module, exports, require) {
'use strict';
var $ = require(1);
var getBuiltIn = require(22);
var fails = require(5);
var call = require(6);
var apply = require(86);
var bind = require(108);
var uncurryThis = require(17);
var InternalStateModule = require(50);
var anInstance = require(180);
var inheritIfRequired = require(93);
var copyConstructorProperties = require(54);
var isCallable = require(13);
var isForced = require(68);
var isPrototypeOf = require(24);
var ownKeys = require(55);
var hasOwn = require(23);
var getPrototypeOf = require(101);
var getOwnPropertyDescriptor = require(3).f;
var defineProperty = require(43).f;
var DESCRIPTORS = require(4);
var classof = require(129);
var isObject = require(12);
var $toString = require(69);
var toUSVString = require(313);
var create = require(103);
var createPropertyDescriptor = require(9);
var uncurryThisAccessor = require(89);
var validateArgumentsLength = require(184);

var NativeURLSearchParams = getBuiltIn('URLSearchParams');
var nativeParamsToString = isCallable(NativeURLSearchParams) && uncurryThis(NativeURLSearchParams.prototype.toString);

var URL_SEARCH_PARAMS = 'URLSearchParams';
var push = uncurryThis([].push);
var getState = InternalStateModule.get;

var serializeBody = function (body) {
  var state = getState(body);
  if (state.type === URL_SEARCH_PARAMS) return state.serialize();
  if (nativeParamsToString) {
    try { return nativeParamsToString(body); } catch (error) { /* empty */ }
  }
  return $toString(body);
};

var FORM_CONTENT_TYPE = 'application/x-www-form-urlencoded;charset=UTF-8';

var hasFormType = function (body) {
  return body.headers.get('content-type') === FORM_CONTENT_TYPE;
};

var patchFetch = function (NATIVE_INSTANCES) {
  var Headers = getBuiltIn('Headers');
  var NativeRequest = getBuiltIn('Request');
  var NativeResponse = getBuiltIn('Response');
  // native instances need no wrappers where the fetch API takes a native `URLSearchParams`
  if (NATIVE_INSTANCES && !fails(function () {
    var params = new NativeURLSearchParams('a=1');
    return !hasFormType(new NativeRequest('http://a', { method: 'POST', body: params })) || !hasFormType(new NativeResponse(params));
  })) return;
  if (isCallable(Headers)) {
    var ArrayBuffer = getBuiltIn('ArrayBuffer');
    var nativeFetch = getBuiltIn('fetch');
    var RequestPrototype = NativeRequest && NativeRequest.prototype;
    var HeadersPrototype = Headers.prototype;
    var headersHas = uncurryThis(HeadersPrototype.has);
    var headersSet = uncurryThis(HeadersPrototype.set);
    var ResponsePrototype = NativeResponse && NativeResponse.prototype;

    var wrapHeaders = function (init) {
      // old Chromium rejects an explicit `undefined`
      var headers = init === undefined ? new Headers() : new Headers(init);
      if (!headersHas(headers, 'content-type')) headersSet(headers, 'content-type', FORM_CONTENT_TYPE);
      return headers;
    };

    var requestHeaders = uncurryThisAccessor(RequestPrototype, 'headers', 'get');
    var requestMode = uncurryThisAccessor(RequestPrototype, 'mode', 'get');

    var getHeaders = function (request) {
      return requestHeaders ? requestHeaders(request) : request.headers;
    };

    var isRequest = function (it) {
      return !!RequestPrototype && isPrototypeOf(RequestPrototype, it)
        // an object that only inherits from the prototype is not a Request
        && !fails(function () { if (requestHeaders) requestHeaders(it); });
    };

    var requestWithOptions = function (input, init, fetch) {
      var options = init;
      var owner = DESCRIPTORS ? init : null;
      var descriptor;
      while (owner !== null && !(descriptor = getOwnPropertyDescriptor(owner, 'body'))) owner = getPrototypeOf(owner);
      var body = init.body;
      if (classof(body) === URL_SEARCH_PARAMS) {
        var headers = init.headers;
        var mode = init.mode;
        // Options without headers or mode keep those of the input Request.
        if (headers === undefined && isRequest(input)) headers = getHeaders(input);
        if (mode === undefined && (requestMode || isRequest(input))) {
          try { mode = requestMode ? requestMode(input) : input.mode; } catch (error) { /* empty */ }
        }
        // Drop an author type that is not allowed in this mode before adding the form type.
        if (mode === 'no-cors' && isCallable(NativeRequest) && isObject(headers)) {
          headers = getHeaders(new NativeRequest('http://a', { mode: mode, headers: headers }));
        }
        options = create(init, {
          body: createPropertyDescriptor(0, serializeBody(body)),
          headers: createPropertyDescriptor(0, wrapHeaders(headers))
        });
        // Early Deno ignores options when fetching a Request and drops its replacement headers.
        if (!fetch || isRequest(input)) {
          input = new NativeRequest(input, options);
          headers = getHeaders(input);
          if (!headersHas(headers, 'content-type')) headersSet(headers, 'content-type', FORM_CONTENT_TYPE);
          if (!fetch) return input;
        }
      } else if (DESCRIPTORS && (descriptor ? hasOwn(descriptor, 'get') : body !== undefined)) {
        // Cache the first body and forward existing options to the original dictionary.
        options = create(init, { body: createPropertyDescriptor(owner === init && descriptor.enumerable ? 0 : 1, body) });
        var forward = function (source, key) {
          if (hasOwn(options, key)) return;
          var property = getOwnPropertyDescriptor(source, key);
          if (property) defineProperty(options, key, {
            configurable: property.configurable,
            enumerable: source === init && property.enumerable,
            get: function () { return init[key]; },
            set: property.writable || property.set ? function (value) { init[key] = value; } : undefined
          });
        };
        for (var source = init; source !== null && source !== Object.prototype; source = getPrototypeOf(source)) {
          var keys = ownKeys(source);
          for (var i = 0; i < keys.length; i++) forward(source, keys[i]);
        }
      }
      return fetch ? fetch(input, options) : new NativeRequest(input, options);
    };

    if (isCallable(nativeFetch)) {
      var Promise = getBuiltIn('Promise');
      var promiseReject = Promise.reject;
      $({ global: true, enumerable: true, dontCallGetSet: true, forced: true }, {
        fetch: function fetch(input /* , init */) {
          try {
            validateArgumentsLength(arguments.length, 1);
            var init = arguments[1];
            if (!isObject(init)) return apply(nativeFetch, this, arguments);
            return requestWithOptions(input, init, bind(nativeFetch, this));
          } catch (error) {
            return call(promiseReject, Promise, error);
          }
        }
      });
    }

    // `useNative` must also keep the constructors of the native prototypes
    if (isCallable(NativeRequest) && isForced('Request', true)) {
      var RequestConstructor = function Request(input /* , init */) {
        anInstance(this, RequestPrototype);
        validateArgumentsLength(arguments.length, 1);
        var init = arguments[1];
        var request = isObject(init) ? requestWithOptions(input, init)
          : init === undefined ? new NativeRequest(input) : new NativeRequest(input, init);
        return inheritIfRequired(request, this, RequestConstructor);
      };

      RequestPrototype.constructor = RequestConstructor;
      RequestConstructor.prototype = RequestPrototype;
      copyConstructorProperties(RequestConstructor, NativeRequest);

      $({ global: true, constructor: true, dontCallGetSet: true, forced: true }, {
        Request: RequestConstructor
      });
    }

    if (isCallable(NativeResponse) && isForced('Response', true)) {
      var responseHeaders = uncurryThisAccessor(ResponsePrototype, 'headers', 'get');
      var responseStatus = uncurryThisAccessor(ResponsePrototype, 'status', 'get');
      var responseStatusText = uncurryThisAccessor(ResponsePrototype, 'statusText', 'get');
      var ResponseConstructor = function Response(/* body, init */) {
        anInstance(this, ResponsePrototype);
        var body = arguments[0];
        var init = arguments[1];
        // Let the native constructor reject invalid dictionaries.
        if (classof(body) === URL_SEARCH_PARAMS && (init === undefined || init === null || isObject(init))) {
          // Let the native constructor convert and validate the dictionary before extracting the body.
          // Old Chromium sets the string type for an `undefined` body.
          var response = new NativeResponse(new ArrayBuffer(0), init);
          init = {
            headers: wrapHeaders(responseHeaders ? responseHeaders(response) : response.headers),
            status: responseStatus ? responseStatus(response) : response.status,
            statusText: responseStatusText ? responseStatusText(response) : response.statusText
          };
          body = serializeBody(body);
        }
        return inheritIfRequired(arguments.length ? new NativeResponse(body, init) : new NativeResponse(), this, ResponseConstructor);
      };

      ResponsePrototype.constructor = ResponseConstructor;
      ResponseConstructor.prototype = ResponsePrototype;
      copyConstructorProperties(ResponseConstructor, NativeResponse);

      $({ global: true, constructor: true, dontCallGetSet: true, forced: true }, {
        Response: ResponseConstructor
      });
    }
  }
};

var patchXMLHttpRequest = function () {
  var XMLHttpRequest = getBuiltIn('XMLHttpRequest');
  var XHRPrototype = XMLHttpRequest && XMLHttpRequest.prototype;
  var toLowerCase = uncurryThis(''.toLowerCase);

  if (XHRPrototype && isCallable(XHRPrototype.send)) {
    var nativeOpen = XHRPrototype.open;
    var nativeSetRequestHeader = XHRPrototype.setRequestHeader;
    var nativeSend = XHRPrototype.send;
    var enforceState = InternalStateModule.enforce;

    $({ target: 'XMLHttpRequest', proto: true, enumerable: true, forced: true }, {
      open: function open(method, url) {
        var state = enforceState(this);
        var previous;
        var xhr = {};
        var args = arguments.length > 1 ? [method, url] : arguments.length ? [method] : [];
        for (var i = 2; i < arguments.length; i++) push(args, arguments[i]);
        if (args.length) args[0] = {
          toString: function () {
            var string = $toString(method);
            xhr.method = toLowerCase(string);
            return string;
          }
        };
        if (args.length > 1) {
          var index = args.length > 4 && args[4] !== undefined && args[4] !== null ? 4
            : args.length > 3 && args[3] !== undefined && args[3] !== null ? 3 : 1;
          var value = args[index];
          args[index] = {
            toString: function () {
              var string = toUSVString(value);
              // Argument conversions can still access the previous request.
              previous = state.xhr;
              state.xhr = xhr;
              return string;
            }
          };
        }
        // `open` can synchronously dispatch readystatechange, including author header changes.
        try {
          return apply(nativeOpen, this, args);
        } catch (error) {
          if (state.xhr === xhr) state.xhr = previous;
          throw error;
        }
      },
      setRequestHeader: function setRequestHeader(name, value) {
        if (arguments.length < 2) return apply(nativeSetRequestHeader, this, arguments);
        var header;
        // Convert the name once, at the native method's normal Web IDL conversion step.
        var result = call(nativeSetRequestHeader, this, {
          toString: function () { return header = $toString(name); }
        }, value);
        if (toLowerCase(header) === 'content-type') {
          var state = enforceState(this);
          (state.xhr || (state.xhr = {})).contentType = true;
        }
        return result;
      },
      send: function send(/* body */) {
        var body = arguments[0];
        if (classof(body) === URL_SEARCH_PARAMS) {
          body = serializeBody(body);
          var xhr = enforceState(this).xhr || {};
          if (!xhr.contentType && xhr.method !== 'get' && xhr.method !== 'head') {
            call(nativeSetRequestHeader, this, 'Content-Type', FORM_CONTENT_TYPE);
            xhr.contentType = true;
          }
        }
        return call(nativeSend, this, body);
      }
    });
  }
};

var patchSendBeacon = function () {
  var Navigator = getBuiltIn('Navigator');
  var NavigatorPrototype = Navigator && Navigator.prototype;
  var Blob = getBuiltIn('Blob');
  if (NavigatorPrototype && isCallable(NavigatorPrototype.sendBeacon) && isCallable(Blob)) {
    var nativeSendBeacon = NavigatorPrototype.sendBeacon;
    var getUserAgent = uncurryThisAccessor(NavigatorPrototype, 'userAgent', 'get');
    $({ target: 'Navigator', proto: true, enumerable: true, forced: true }, {
      sendBeacon: function sendBeacon(url /* , data */) {
        // Validate the native receiver before observable argument conversions.
        if (getUserAgent) getUserAgent(this);
        validateArgumentsLength(arguments.length, 1);
        url = toUSVString(url);
        var data = arguments.length > 1 ? arguments[1] : null;
        if (classof(data) === URL_SEARCH_PARAMS) data = new Blob([serializeBody(data)], { type: FORM_CONTENT_TYPE });
        return call(nativeSendBeacon, this, url, data);
      }
    });
  }
};

// Adapt native BodyInit consumers to polyfilled URLSearchParams. The pure build uses an empty override.
// `NATIVE_INSTANCES` - every instance of the polyfill is a native object.
module.exports = function (NATIVE_INSTANCES) {
  patchFetch(NATIVE_INSTANCES);
  patchXMLHttpRequest();
  patchSendBeacon();
};

},
317: function (module, exports, require) {
'use strict';
var defineBuiltIn = require(46);

module.exports = function (target, src, options) {
  for (var key in src) defineBuiltIn(target, key, src[key], options);
  return target;
};

},
318: function (module, exports, require) {
'use strict';
var $ = require(1);
var getBuiltIn = require(22);
var fails = require(5);
var validateArgumentsLength = require(184);
var toString = require(69);
var USE_NATIVE_URL = require(306);

var URL = getBuiltIn('URL');

// https://github.com/nodejs/node/issues/47505
// https://github.com/denoland/deno/issues/18893
var THROWS_WITHOUT_ARGUMENTS = USE_NATIVE_URL && fails(function () {
  URL.canParse();
});

// Bun ~ 1.0.30 bug
// https://github.com/oven-sh/bun/issues/9250
var WRONG_ARITY = fails(function () {
  return URL.canParse.length !== 1;
});

// Deno 1.33 - 1.37.1 defines it as non-enumerable
// eslint-disable-next-line no-prototype-builtins -- safe
var NON_ENUMERABLE = USE_NATIVE_URL && !URL.propertyIsEnumerable('canParse');

// `URL.canParse` method
// https://url.spec.whatwg.org/#dom-url-canparse
$({ target: 'URL', stat: true, enumerable: true, forced: !THROWS_WITHOUT_ARGUMENTS || WRONG_ARITY || NON_ENUMERABLE }, {
  canParse: function canParse(url) {
    var length = validateArgumentsLength(arguments.length, 1);
    var urlString = toString(url);
    var base = length < 2 || arguments[1] === undefined ? undefined : toString(arguments[1]);
    try {
      return !!new URL(urlString, base);
    } catch (error) {
      return false;
    }
  }
});

},
319: function (module, exports, require) {
'use strict';
var $ = require(1);
var getBuiltIn = require(22);
var fails = require(5);
var validateArgumentsLength = require(184);
var toString = require(69);
var USE_NATIVE_URL = require(306);

var URL = getBuiltIn('URL');
var nativeParse = getBuiltIn('URL', 'parse');

// Deno 2.9.8 still uses `new this(...)` and throws when `parse` is detached.
// https://github.com/denoland/deno/issues/37104
// NodeJS 22.1 - 22.4 defines it as non-enumerable
// eslint-disable-next-line no-prototype-builtins -- safe
var FORCED = !USE_NATIVE_URL || !URL.propertyIsEnumerable('parse') || fails(function () {
  return nativeParse('https://example.com/').href !== 'https://example.com/';
});

// `URL.parse` method
// https://url.spec.whatwg.org/#dom-url-parse
$({ target: 'URL', stat: true, enumerable: true, forced: FORCED }, {
  parse: function parse(url) {
    var length = validateArgumentsLength(arguments.length, 1);
    var urlString = toString(url);
    var base = length < 2 || arguments[1] === undefined ? undefined : toString(arguments[1]);
    try {
      return new URL(urlString, base);
    } catch (error) {
      return null;
    }
  }
});

},
320: function (module, exports, require) {
'use strict';
// TODO: Remove this module from `core-js@4`: every engine that passes the `URL` constructor detection
// has the native method, and the polyfill of the constructor defines its own
var $ = require(1);
var call = require(6);
var getBuiltInPrototypeMethod = require(156);

var toString = getBuiltInPrototypeMethod('URL', 'toString');

// `URL.prototype.toJSON` method
// https://url.spec.whatwg.org/#dom-url-tojson
$({ target: 'URL', proto: true, enumerable: true }, {
  toJSON: function toJSON() {
    return call(toString, this);
  }
});

},
321: function (module, exports, require) {
'use strict';
// TODO: Remove this module from `core-js@4` since it's replaced to module below
require(315);

},
322: function (module, exports, require) {
'use strict';
var defineBuiltIn = require(46);
var uncurryThis = require(17);
var create = require(103);
var hasOwn = require(23);
var toUSVString = require(313);
var validateArgumentsLength = require(184);
var ENVIRONMENT = require(31);

// eslint-disable-next-line no-restricted-globals -- the entry point loads the constructor first
var $URLSearchParams = URLSearchParams;
var URLSearchParamsPrototype = $URLSearchParams.prototype;
var append = uncurryThis(URLSearchParamsPrototype.append);
var $delete = uncurryThis(URLSearchParamsPrototype['delete']);
var forEach = uncurryThis(URLSearchParamsPrototype.forEach);
var has = uncurryThis(URLSearchParamsPrototype.has);
var set = uncurryThis(URLSearchParamsPrototype.set);
var push = uncurryThis([].push);
var params = new $URLSearchParams('a=1&a=2&b=3');

params['delete']('a', 1);
// `undefined` case is a Chromium 117 bug
// https://issues.chromium.org/issues/40278437
params['delete']('b', undefined);

if (params + '' !== 'a=2') {
  defineBuiltIn(URLSearchParamsPrototype, 'delete', function (name /* , value */) {
    var length = arguments.length;
    var value = length < 2 ? undefined : arguments[1];
    // Check the receiver before converting user arguments.
    if (typeof name != 'string' || (value !== undefined && typeof value != 'string')) has(this, '');
    validateArgumentsLength(length, 1);
    var key = toUSVString(name);
    if (value === undefined) {
      // Bun 1.0.4-1.0.30 skips the URL update steps unless a pair is removed.
      if (ENVIRONMENT === 'BUN' && !has(this, key)) append(this, key, '');
      return $delete(this, key);
    }
    value = toUSVString(value);
    var entries = [];
    var firstIndexes = create(null);
    var start;
    var matched = false;
    forEach(this, function (v, k) {
      if (k === key) {
        if (start === undefined) start = entries.length;
        if (v === value) {
          matched = true;
          return;
        }
      }
      if (!hasOwn(firstIndexes, k)) firstIndexes[k] = entries.length;
      push(entries, { key: k, value: v });
    });
    if (!matched) {
      // Even without a match, deleting must run the URL update steps.
      while (hasOwn(firstIndexes, key)) key += '\0';
      if (ENVIRONMENT === 'BUN') append(this, key, '');
      return $delete(this, key);
    }
    if (!hasOwn(firstIndexes, key)) return $delete(this, key);
    // Keep the prefix, extending the tail back over keys shared with it.
    var entriesLength = entries.length;
    var index = entriesLength;
    var entry;
    while (index > start) {
      entry = entries[--index];
      if (firstIndexes[entry.key] < start) start = firstIndexes[entry.key];
    }
    // Keep the first surviving entry in place so a bound URL never loses its query.
    entry = entries[start];
    set(this, entry.key, entry.value);
    index = start + 1;
    while (index < entriesLength) {
      entry = entries[index];
      if (firstIndexes[entry.key] === index++) $delete(this, entry.key);
    }
    index = start + 1;
    while (index < entriesLength) {
      entry = entries[index++];
      append(this, entry.key, entry.value);
    }
  }, { enumerable: true, unsafe: true });
}

},
323: function (module, exports, require) {
'use strict';
var defineBuiltIn = require(46);
var uncurryThis = require(17);
var toUSVString = require(313);
var validateArgumentsLength = require(184);

// eslint-disable-next-line no-restricted-globals -- the entry point loads the constructor first
var $URLSearchParams = URLSearchParams;
var URLSearchParamsPrototype = $URLSearchParams.prototype;
var getAll = uncurryThis(URLSearchParamsPrototype.getAll);
var $has = uncurryThis(URLSearchParamsPrototype.has);
var params = new $URLSearchParams('a=1');

// `undefined` case is a Chromium 117 bug
// https://issues.chromium.org/issues/40278437
if (params.has('a', 2) || !params.has('a', undefined)) {
  defineBuiltIn(URLSearchParamsPrototype, 'has', function has(name /* , value */) {
    var length = arguments.length;
    var value = length < 2 ? undefined : arguments[1];
    // Check the receiver before converting user arguments.
    if (typeof name != 'string' || (value !== undefined && typeof value != 'string')) $has(this, '');
    validateArgumentsLength(length, 1);
    var key = toUSVString(name);
    if (value === undefined) return $has(this, key);
    value = toUSVString(value);
    var values = getAll(this, key);
    var index = 0;
    while (index < values.length) {
      if (values[index++] === value) return true;
    } return false;
  }, { enumerable: true, unsafe: true });
}

},
324: function (module, exports, require) {
'use strict';
var DESCRIPTORS = require(4);
var uncurryThis = require(17);
var defineBuiltInAccessor = require(70);

// eslint-disable-next-line no-restricted-globals -- the entry point loads the constructor first
var URLSearchParamsPrototype = URLSearchParams.prototype;
var forEach = uncurryThis(URLSearchParamsPrototype.forEach);

// `URLSearchParams.prototype.size` getter
// https://github.com/whatwg/url/pull/734
if (DESCRIPTORS && !('size' in URLSearchParamsPrototype)) {
  defineBuiltInAccessor(URLSearchParamsPrototype, 'size', {
    get: function size() {
      var count = 0;
      forEach(this, function () { count++; });
      return count;
    },
    configurable: true,
    enumerable: true
  });
}

}
}, [0,71,75,76,77,78,79,80,81,82,83,85,99,115,116,118,120,121,133,134,141,142,147,154,155,157,159,160,161,162,163,164,165,166,170,171,172,173,175,176,202,203,204,205,206,207,211,212,213,215,216,217,218,221,222,224,225,226,227,230,231,233,244,248,249,251,257,260,263,264,265,266,267,268,271,276,277,279,280,284,285,286,304,318,319,320,321,322,323,324]));
}());

/* ---- Proxy imitation ------------------------------------------------------------------------
   A real Proxy cannot be built from older JavaScript. This one covers what the page needs:
   - objects: every member found on the target (and its parents) becomes a getter/setter that calls the traps,
     plus a list of member names that exist only through the get trap (idb style database wrappers)
   - functions: a wrapper that calls the apply/construct/get traps, plus HTML tag names for component factories
   - arrays: a copied view is not possible, so the target itself is returned when there are no get/set traps */
(function (W) {
  if (typeof W.Proxy === 'function') { return; }
  var IDB = ['get', 'getKey', 'getAll', 'getAllKeys', 'count', 'put', 'add', 'delete', 'clear',
    'getFromIndex', 'getKeyFromIndex', 'getAllFromIndex', 'getAllKeysFromIndex', 'countFromIndex',
    'store', 'done', 'objectStoreNames', 'objectStore', 'transaction', 'continue', 'advance', 'continuePrimaryKey', 'iterate'];
  var TAGS = ('a abbr address article aside audio b blockquote body br button canvas caption cite code col colgroup data datalist dd del ' +
    'details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hr html i iframe img input ' +
    'ins kbd label legend li link main map mark menu meta meter nav object ol optgroup option output p param picture pre progress q s samp ' +
    'script section select small source span strong style sub summary sup table tbody td textarea tfoot th thead time title tr track u ul ' +
    'var video svg circle clipPath defs ellipse g image line linearGradient mask path pattern polygon polyline radialGradient rect stop ' +
    'text tspan use Text View Image ScrollView FlatList SectionList create custom').split(' ');
  var SKIP = { __proto__: 1, constructor: 1, prototype: 1, arguments: 1, caller: 1, length: 1, name: 1 };
  var gopd = Object.getOwnPropertyDescriptor;

  function members(target, isFn) {
    var seen = Object.create(null), list = [], o = target, own, i;
    while (o && o !== Object.prototype && o !== Function.prototype) {
      own = Object.getOwnPropertyNames(o);
      if (Object.getOwnPropertySymbols) { own = own.concat(Object.getOwnPropertySymbols(o)); }
      for (i = 0; i < own.length; i++) {
        if (typeof own[i] === 'string') {
          if (seen[own[i]] || (isFn && SKIP[own[i]] === 1) || own[i] === '__proto__') { continue; }
          seen[own[i]] = true;
        } else if (list.indexOf(own[i]) !== -1) { continue; }
        list.push(own[i]);
      }
      o = Object.getPrototypeOf(o);
    }
    return list;
  }

  function define(fake, target, handler, name, hidden) {
    var old = gopd(fake, name), src = gopd(target, name);
    if (old && !old.configurable) { return; }
    try {
      Object.defineProperty(fake, name, {
        configurable: true,
        enumerable: hidden ? false : !src || src.enumerable,
        get: function () { return handler.get ? handler.get.call(handler, target, name, fake) : target[name]; },
        set: function (v) {
          if (handler.set) { handler.set.call(handler, target, name, v, fake); } else { target[name] = v; }
          if (!gopd(fake, name)) { define(fake, target, handler, name, false); }
        }
      });
    } catch (e) { /* a member that cannot be redefined keeps its own value */ }
  }

  function isIdb(t) {
    return (W.IDBDatabase && t instanceof W.IDBDatabase) || (W.IDBTransaction && t instanceof W.IDBTransaction) ||
      (W.IDBObjectStore && t instanceof W.IDBObjectStore) || (W.IDBIndex && t instanceof W.IDBIndex) ||
      (W.IDBCursor && t instanceof W.IDBCursor);
  }

  function FakeProxy(target, handler) {
    var type = typeof target, isFn = type === 'function', fake, names, extra, i;
    if (!(this instanceof FakeProxy)) { throw new TypeError("Constructor Proxy requires 'new'"); }
    if ((type !== 'object' && !isFn) || target === null || handler === null || typeof handler !== 'object') {
      throw new TypeError('Cannot create proxy with a non-object as target or handler');
    }
    if (isFn) {
      fake = function () {
        var args = Array.prototype.slice.call(arguments);
        if (this instanceof fake && fake.prototype) {
          return handler.construct ? handler.construct.call(handler, target, args, fake) : new (Function.prototype.bind.apply(target, [null].concat(args)))();
        }
        return handler.apply ? handler.apply.call(handler, target, this, args) : target.apply(this, args);
      };
      try { fake.prototype = target.prototype; } catch (e) {}
      try { Object.setPrototypeOf(fake, Object.getPrototypeOf(target)); } catch (e2) {}
      extra = handler.get ? TAGS : [];
    } else if (Array.isArray(target)) {
      if (!handler.get && !handler.set) { return target; }
      fake = []; fake.length = target.length;
      extra = [];
    } else {
      fake = Object.create(Object.getPrototypeOf(target));
      extra = handler.get && isIdb(target) ? IDB.concat(W.Symbol && W.Symbol.iterator ? [W.Symbol.iterator] : [],
        W.Symbol && W.Symbol.asyncIterator ? [W.Symbol.asyncIterator] : []) : [];
    }
    names = members(target, isFn);
    for (i = 0; i < names.length; i++) { define(fake, target, handler, names[i], false); }
    for (i = 0; i < extra.length; i++) { if (!(extra[i] in target) || isIdb(target)) { define(fake, target, handler, extra[i], !(extra[i] in target)); } }
    return fake;
  }
  FakeProxy.prototype = undefined;
  FakeProxy.prototype = {};
  FakeProxy.revocable = function (t, h) { return { proxy: new FakeProxy(t, h), revoke: function () {} }; };
  FakeProxy.__imitation = true;
  Object.defineProperty(W, 'Proxy', { configurable: true, writable: true, value: FakeProxy });
}(window));

/* ---- Browser features newer than Chrome 47 (only added when missing) ------------------------- */
(function (W, D) {
  function def(o, name, value) { if (o && !(name in o)) { Object.defineProperty(o, name, { configurable: true, writable: true, enumerable: false, value: value }); } }
  function getter(o, name, fn) { if (o && !(name in o)) { Object.defineProperty(o, name, { configurable: true, enumerable: true, get: fn }); } }
  var EP = W.Element.prototype, NP = W.Node.prototype, slice = Array.prototype.slice;

  /* addEventListener with an options object: Chrome 47 reads any object as "capture".
     The notes about waiting listeners hang on the element itself, so they go away together with it (before, they hung on the function and kept removed elements alive). */
  (function () {
    var works = false;
    try { W.addEventListener('todfix-test', null, Object.defineProperty({}, 'passive', { get: function () { works = true; return false; } })); } catch (e) {}
    if (works || !W.EventTarget) { return; }
    var P = W.EventTarget.prototype, add = P.addEventListener, rem = P.removeEventListener, store = new WeakMap();
    function cap(o) { return o !== null && typeof o === 'object' ? !!o.capture : !!o; }
    function find(list, key, fn) { for (var i = 0; list && i < list.length; i++) { if (list[i].f === fn && list[i].k === key) { return i; } } return -1; }
    P.addEventListener = function (type, fn, o) {
      var c = cap(o), self = this || W, list, key, wrap, item;
      if (o !== null && typeof o === 'object' && fn && (o.once || o.signal)) {
        if (o.signal && o.signal.aborted) { return; }
        key = type + '|' + c;
        list = store.get(self); if (!list) { list = []; store.set(self, list); }
        if (find(list, key, fn) !== -1) { return; }
        wrap = function (e) {
          if (o.once) { self.removeEventListener(type, fn, c); }
          return typeof fn === 'function' ? fn.call(this, e) : fn.handleEvent(e);
        };
        item = { f: fn, k: key, w: wrap };
        list.push(item);
        if (o.signal) { item.s = o.signal; item.a = function () { self.removeEventListener(type, fn, c); }; o.signal.addEventListener('abort', item.a); }
        return add.call(self, type, wrap, c);
      }
      return add.call(self, type, fn, c);
    };
    P.removeEventListener = function (type, fn, o) {
      var c = cap(o), self = this || W, list = fn ? store.get(self) : null, i = list ? find(list, type + '|' + c, fn) : -1, item;
      if (i !== -1) {
        item = list[i]; list.splice(i, 1); rem.call(self, type, item.w, c);
        if (item.s) { item.s.removeEventListener('abort', item.a); }
      }
      return rem.call(self, type, fn, c);
    };
  }());

  /* KeyboardEvent.key */
  (function () {
    if (!W.KeyboardEvent || 'key' in W.KeyboardEvent.prototype) { return; }
    var K = { 8: 'Backspace', 9: 'Tab', 12: 'Clear', 13: 'Enter', 16: 'Shift', 17: 'Control', 18: 'Alt', 19: 'Pause', 20: 'CapsLock', 27: 'Escape', 32: ' ',
      33: 'PageUp', 34: 'PageDown', 35: 'End', 36: 'Home', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown', 45: 'Insert', 46: 'Delete',
      186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'",
      403: 'ColorF0Red', 404: 'ColorF1Green', 405: 'ColorF2Yellow', 406: 'ColorF3Blue', 412: 'MediaRewind', 413: 'MediaStop', 415: 'MediaPlay', 417: 'MediaFastForward', 19e3: 'MediaPause' };
    Object.defineProperty(W.KeyboardEvent.prototype, 'key', { configurable: true, enumerable: true, get: function () {
      var c = this.keyCode, ch;
      if (this.type === 'keypress') { ch = this.charCode || c; return ch === 13 ? 'Enter' : String.fromCharCode(ch); }
      if (K[c]) { return K[c]; }
      if (c >= 112 && c <= 123) { return 'F' + (c - 111); }
      if (c >= 96 && c <= 105) { return String(c - 96); }
      if (c >= 48 && c <= 57) { return String.fromCharCode(c); }
      if (c >= 65 && c <= 90) { ch = String.fromCharCode(c); return this.shiftKey ? ch : ch.toLowerCase(); }
      return 'Unidentified';
    } });
  }());

  /* Chrome before 52 leaves the page when Backspace (the Back key of many remotes) is pressed outside a text field */
  (function () {
    var v = /Chrome\/(\d+)/.exec(W.navigator.userAgent);
    if (!v || +v[1] >= 52) { return; }
    W.addEventListener('keydown', function (e) {
      var t = e.target, text = t && (t.isContentEditable || t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && !t.readOnly));
      if (e.keyCode === 8 && !text) { e.preventDefault(); }
    }, true);
  }());

  /* small DOM helpers */
  getter(NP, 'isConnected', function () { return (this.ownerDocument || this).contains(this); });
  def(NP, 'getRootNode', function () { var n = this; while (n.parentNode) { n = n.parentNode; } return n; });
  def(W.Event.prototype, 'composedPath', function () {
    var p = [], n = this.target; if (this.path) { return slice.call(this.path); }
    while (n) { p.push(n); n = n.parentNode; } if (p[p.length - 1] === D) { p.push(W); } return p;
  });
  function frag(list) {
    var f = D.createDocumentFragment(), i;
    for (i = 0; i < list.length; i++) { f.appendChild(list[i] instanceof W.Node ? list[i] : D.createTextNode(String(list[i]))); }
    return f;
  }
  [EP, W.Document.prototype, W.DocumentFragment.prototype].forEach(function (P) {
    def(P, 'append', function () { this.appendChild(frag(arguments)); });
    def(P, 'prepend', function () { this.insertBefore(frag(arguments), this.firstChild); });
    def(P, 'replaceChildren', function () { while (this.firstChild) { this.removeChild(this.firstChild); } this.appendChild(frag(arguments)); });
  });
  [EP, W.CharacterData.prototype].forEach(function (P) {
    def(P, 'before', function () { if (this.parentNode) { this.parentNode.insertBefore(frag(arguments), this); } });
    def(P, 'after', function () { if (this.parentNode) { this.parentNode.insertBefore(frag(arguments), this.nextSibling); } });
    def(P, 'replaceWith', function () { if (this.parentNode) { this.parentNode.replaceChild(frag(arguments), this); } });
  });
  def(EP, 'getAttributeNames', function () { return slice.call(this.attributes).map(function (a) { return a.name; }); });
  def(EP, 'toggleAttribute', function (n, force) {
    if (this.hasAttribute(n)) { if (force) { return true; } this.removeAttribute(n); return false; }
    if (force === false) { return false; } this.setAttribute(n, ''); return true;
  });

  /* scrollTo({left, top, behavior}) on elements and window, without animation for "auto" */
  (function () {
    function glide(get, set, x, y, smooth) {
      var x0 = get()[0], y0 = get()[1], t0, D_ = 250;
      if (!smooth) { set(x, y); return; }
      (function step(t) { if (!t0) { t0 = t; } var k = Math.min(1, (t - t0) / D_), e = k * (2 - k); set(x0 + (x - x0) * e, y0 + (y - y0) * e); if (k < 1) { W.requestAnimationFrame(step); } }(W.performance.now()));
    }
    function make(get, set, rel, native_) {
      return function (a, b) {
        var c = get.call(this), self = this, x, y;
        if (a !== null && typeof a === 'object') {
          x = a.left === undefined ? (rel ? 0 : c[0]) : +a.left; y = a.top === undefined ? (rel ? 0 : c[1]) : +a.top;
        } else if (native_) { return native_.apply(this, arguments); } else { x = +a || 0; y = +b || 0; }
        if (rel) { x += c[0]; y += c[1]; }
        glide(function () { return get.call(self); }, function (l, t) { set.call(self, l, t); }, x, y, a && a.behavior === 'smooth');
      };
    }
    function eg() { return [this.scrollLeft, this.scrollTop]; } function es(l, t) { this.scrollLeft = l; this.scrollTop = t; }
    if (!('scrollTo' in EP)) {
      def(EP, 'scrollTo', make(eg, es, false)); def(EP, 'scroll', make(eg, es, false)); def(EP, 'scrollBy', make(eg, es, true));
      var nt = W.scrollTo, nb = W.scrollBy;
      function wg() { return [W.pageXOffset, W.pageYOffset]; } function ws(l, t) { nt.call(W, l, t); }
      W.scrollTo = W.scroll = make(wg, ws, false, nt); W.scrollBy = make(wg, ws, true, nb);
    }
  }());

  /* fetch with an abort signal, and a URLSearchParams body */
  (function () {
    var nf = W.fetch, NR = W.Request;
    if (!nf || (NR && 'signal' in NR.prototype)) { return; }
    function abortError() { try { return new W.DOMException('The operation was aborted.', 'AbortError'); } catch (e) { var x = new Error('The operation was aborted.'); x.name = 'AbortError'; return x; } }
    W.fetch = function (input, init) {
      var o = init, k, h, sig = (init && init.signal) || (input && input.signal);
      if (init) {
        o = {}; for (k in init) { if (k !== 'signal') { o[k] = init[k]; } }
        if (W.URLSearchParams && o.body instanceof W.URLSearchParams) {
          h = new W.Headers(o.headers || {}); if (!h.has('content-type')) { h.set('content-type', 'application/x-www-form-urlencoded;charset=UTF-8'); }
          o.headers = h; o.body = o.body.toString();
        }
      }
      if (input && typeof input === 'object' && !(NR && input instanceof NR)) { input = String(input); }
      if (!sig) { return nf.call(W, input, o); }
      if (sig.aborted) { return W.Promise.reject(abortError()); }
      return new W.Promise(function (ok, no) {
        function stop() { no(abortError()); }
        sig.addEventListener('abort', stop);
        nf.call(W, input, o).then(function (r) { sig.removeEventListener('abort', stop); ok(r); }, function (e) { sig.removeEventListener('abort', stop); no(e); });
      });
    };
  }());

  /* an honest empty PerformanceObserver: it reports that no entry type is supported */
  if (!W.PerformanceObserver) {
    W.PerformanceObserver = function PerformanceObserver(cb) { this._cb = cb; };
    W.PerformanceObserver.prototype = { constructor: W.PerformanceObserver, observe: function () {}, disconnect: function () {}, takeRecords: function () { return []; } };
    W.PerformanceObserver.supportedEntryTypes = [];
  }
  def(W.performance, 'timeOrigin', W.performance.timing ? W.performance.timing.navigationStart : Date.now());
  ['mark', 'measure', 'clearMarks', 'clearMeasures'].forEach(function (n) { def(W.performance, n, function () {}); });
  def(W.navigator, 'sendBeacon', function () { return false; });
  if (W.crypto && !W.crypto.randomUUID) {
    def(W.crypto, 'randomUUID', function () {
      var b = W.crypto.getRandomValues(new Uint8Array(16)), h = [], i; b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
      for (i = 0; i < 16; i++) { h.push((b[i] + 256).toString(16).slice(1)); }
      return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') + '-' + h.slice(8, 10).join('') + '-' + h.slice(10).join('');
    });
  }
}(window, document));

(function () {
var exports, module, define;
(function (factory) {
  typeof define === 'function' && define.amd ? define(factory) :
  factory();
})((function () { 'use strict';

  function _arrayLikeToArray(r, a) {
    (null == a || a > r.length) && (a = r.length);
    for (var e = 0, n = Array(a); e < a; e++) n[e] = r[e];
    return n;
  }
  function _assertThisInitialized(e) {
    if (void 0 === e) throw new ReferenceError("this hasn't been initialised - super() hasn't been called");
    return e;
  }
  function _callSuper(t, o, e) {
    return o = _getPrototypeOf(o), _possibleConstructorReturn(t, _isNativeReflectConstruct() ? Reflect.construct(o, e || [], _getPrototypeOf(t).constructor) : o.apply(t, e));
  }
  function _classCallCheck(a, n) {
    if (!(a instanceof n)) throw new TypeError("Cannot call a class as a function");
  }
  function _defineProperties(e, r) {
    for (var t = 0; t < r.length; t++) {
      var o = r[t];
      o.enumerable = o.enumerable || !1, o.configurable = !0, "value" in o && (o.writable = !0), Object.defineProperty(e, _toPropertyKey(o.key), o);
    }
  }
  function _createClass(e, r, t) {
    return r && _defineProperties(e.prototype, r), t && _defineProperties(e, t), Object.defineProperty(e, "prototype", {
      writable: !1
    }), e;
  }
  function _createForOfIteratorHelper(r, e) {
    var t = "undefined" != typeof Symbol && r[Symbol.iterator] || r["@@iterator"];
    if (!t) {
      if (Array.isArray(r) || (t = _unsupportedIterableToArray(r)) || e && r && "number" == typeof r.length) {
        t && (r = t);
        var n = 0,
          F = function () {};
        return {
          s: F,
          n: function () {
            return n >= r.length ? {
              done: !0
            } : {
              done: !1,
              value: r[n++]
            };
          },
          e: function (r) {
            throw r;
          },
          f: F
        };
      }
      throw new TypeError("Invalid attempt to iterate non-iterable instance.\nIn order to be iterable, non-array objects must have a [Symbol.iterator]() method.");
    }
    var o,
      a = !0,
      u = !1;
    return {
      s: function () {
        t = t.call(r);
      },
      n: function () {
        var r = t.next();
        return a = r.done, r;
      },
      e: function (r) {
        u = !0, o = r;
      },
      f: function () {
        try {
          a || null == t.return || t.return();
        } finally {
          if (u) throw o;
        }
      }
    };
  }
  function _get() {
    return _get = "undefined" != typeof Reflect && Reflect.get ? Reflect.get.bind() : function (e, t, r) {
      var p = _superPropBase(e, t);
      if (p) {
        var n = Object.getOwnPropertyDescriptor(p, t);
        return n.get ? n.get.call(arguments.length < 3 ? e : r) : n.value;
      }
    }, _get.apply(null, arguments);
  }
  function _getPrototypeOf(t) {
    return _getPrototypeOf = Object.setPrototypeOf ? Object.getPrototypeOf.bind() : function (t) {
      return t.__proto__ || Object.getPrototypeOf(t);
    }, _getPrototypeOf(t);
  }
  function _inherits(t, e) {
    if ("function" != typeof e && null !== e) throw new TypeError("Super expression must either be null or a function");
    t.prototype = Object.create(e && e.prototype, {
      constructor: {
        value: t,
        writable: !0,
        configurable: !0
      }
    }), Object.defineProperty(t, "prototype", {
      writable: !1
    }), e && _setPrototypeOf(t, e);
  }
  function _isNativeReflectConstruct() {
    try {
      var t = !Boolean.prototype.valueOf.call(Reflect.construct(Boolean, [], function () {}));
    } catch (t) {}
    return (_isNativeReflectConstruct = function () {
      return !!t;
    })();
  }
  function _possibleConstructorReturn(t, e) {
    if (e && ("object" == typeof e || "function" == typeof e)) return e;
    if (void 0 !== e) throw new TypeError("Derived constructors may only return object or undefined");
    return _assertThisInitialized(t);
  }
  function _setPrototypeOf(t, e) {
    return _setPrototypeOf = Object.setPrototypeOf ? Object.setPrototypeOf.bind() : function (t, e) {
      return t.__proto__ = e, t;
    }, _setPrototypeOf(t, e);
  }
  function _superPropBase(t, o) {
    for (; !{}.hasOwnProperty.call(t, o) && null !== (t = _getPrototypeOf(t)););
    return t;
  }
  function _superPropGet(t, o, e, r) {
    var p = _get(_getPrototypeOf(1 & r ? t.prototype : t), o, e);
    return 2 & r && "function" == typeof p ? function (t) {
      return p.apply(e, t);
    } : p;
  }
  function _toPrimitive(t, r) {
    if ("object" != typeof t || !t) return t;
    var e = t[Symbol.toPrimitive];
    if (void 0 !== e) {
      var i = e.call(t, r || "default");
      if ("object" != typeof i) return i;
      throw new TypeError("@@toPrimitive must return a primitive value.");
    }
    return ("string" === r ? String : Number)(t);
  }
  function _toPropertyKey(t) {
    var i = _toPrimitive(t, "string");
    return "symbol" == typeof i ? i : i + "";
  }
  function _unsupportedIterableToArray(r, a) {
    if (r) {
      if ("string" == typeof r) return _arrayLikeToArray(r, a);
      var t = {}.toString.call(r).slice(8, -1);
      return "Object" === t && r.constructor && (t = r.constructor.name), "Map" === t || "Set" === t ? Array.from(r) : "Arguments" === t || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(t) ? _arrayLikeToArray(r, a) : void 0;
    }
  }

  (function (self) {
      return {
        NativeAbortSignal: self.AbortSignal,
        NativeAbortController: self.AbortController
      };
    })(typeof self !== 'undefined' ? self : global);

  /**
   * @param {any} reason abort reason
   */
  function createAbortEvent(reason) {
    var event;
    try {
      event = new Event('abort');
    } catch (e) {
      if (typeof document !== 'undefined') {
        if (!document.createEvent) {
          // For Internet Explorer 8:
          event = document.createEventObject();
          event.type = 'abort';
        } else {
          // For Internet Explorer 11:
          event = document.createEvent('Event');
          event.initEvent('abort', false, false);
        }
      } else {
        // Fallback where document isn't available:
        event = {
          type: 'abort',
          bubbles: false,
          cancelable: false
        };
      }
    }
    event.reason = reason;
    return event;
  }

  /**
   * @param {any} reason abort reason
   */
  function normalizeAbortReason(reason) {
    if (reason === undefined) {
      if (typeof document === 'undefined') {
        reason = new Error('This operation was aborted');
        reason.name = 'AbortError';
      } else {
        try {
          reason = new DOMException('signal is aborted without reason');
          // The DOMException does not support setting the name property directly.
          Object.defineProperty(reason, 'name', {
            value: 'AbortError'
          });
        } catch (err) {
          // IE 11 does not support calling the DOMException constructor, use a
          // regular error object on it instead.
          reason = new Error('This operation was aborted');
          reason.name = 'AbortError';
        }
      }
    }
    return reason;
  }

  var Emitter = /*#__PURE__*/function () {
    function Emitter() {
      _classCallCheck(this, Emitter);
      Object.defineProperty(this, 'listeners', {
        value: {},
        writable: true,
        configurable: true
      });
    }
    return _createClass(Emitter, [{
      key: "addEventListener",
      value: function addEventListener(type, callback, options) {
        if (!(type in this.listeners)) {
          this.listeners[type] = [];
        }
        this.listeners[type].push({
          callback: callback,
          options: options
        });
      }
    }, {
      key: "removeEventListener",
      value: function removeEventListener(type, callback) {
        if (!(type in this.listeners)) {
          return;
        }
        var stack = this.listeners[type];
        for (var i = 0, l = stack.length; i < l; i++) {
          if (stack[i].callback === callback) {
            stack.splice(i, 1);
            return;
          }
        }
      }
    }, {
      key: "dispatchEvent",
      value: function dispatchEvent(event) {
        var _this = this;
        if (!(event.type in this.listeners)) {
          return;
        }
        var stack = this.listeners[event.type];
        var stackToCall = stack.slice();
        var _loop = function _loop() {
          var listener = stackToCall[i];
          try {
            listener.callback.call(_this, event);
          } catch (e) {
            Promise.resolve().then(function () {
              throw e;
            });
          }
          if (listener.options && listener.options.once) {
            _this.removeEventListener(event.type, listener.callback);
          }
        };
        for (var i = 0, l = stackToCall.length; i < l; i++) {
          _loop();
        }
        return !event.defaultPrevented;
      }
    }]);
  }();
  var AbortSignal = /*#__PURE__*/function (_Emitter) {
    function AbortSignal() {
      var _this2;
      _classCallCheck(this, AbortSignal);
      _this2 = _callSuper(this, AbortSignal);
      // Some versions of babel does not transpile super() correctly for IE <= 10, if the parent
      // constructor has failed to run, then "this.listeners" will still be undefined and then we call
      // the parent constructor directly instead as a workaround. For general details, see babel bug:
      // https://github.com/babel/babel/issues/3041
      // This hack was added as a fix for the issue described here:
      // https://github.com/Financial-Times/polyfill-library/pull/59#issuecomment-477558042
      if (!_this2.listeners) {
        Emitter.call(_this2);
      }

      // Compared to assignment, Object.defineProperty makes properties non-enumerable by default and
      // we want Object.keys(new AbortController().signal) to be [] for compat with the native impl
      Object.defineProperty(_this2, 'aborted', {
        value: false,
        writable: true,
        configurable: true
      });
      Object.defineProperty(_this2, 'onabort', {
        value: null,
        writable: true,
        configurable: true
      });
      Object.defineProperty(_this2, 'reason', {
        value: undefined,
        writable: true,
        configurable: true
      });
      return _this2;
    }
    _inherits(AbortSignal, _Emitter);
    return _createClass(AbortSignal, [{
      key: "toString",
      value: function toString() {
        return '[object AbortSignal]';
      }
    }, {
      key: "dispatchEvent",
      value: function dispatchEvent(event) {
        if (event.type === 'abort') {
          this.aborted = true;
          if (typeof this.onabort === 'function') {
            this.onabort.call(this, event);
          }
        }
        _superPropGet(AbortSignal, "dispatchEvent", this, 3)([event]);
      }

      /**
       * @see {@link https://developer.mozilla.org/zh-CN/docs/Web/API/AbortSignal/throwIfAborted}
       */
    }, {
      key: "throwIfAborted",
      value: function throwIfAborted() {
        var aborted = this.aborted,
          _this$reason = this.reason,
          reason = _this$reason === void 0 ? 'Aborted' : _this$reason;
        if (!aborted) return;
        throw reason;
      }

      /**
       * @see {@link https://developer.mozilla.org/zh-CN/docs/Web/API/AbortSignal/timeout_static}
       * @param {number} time The "active" time in milliseconds before the returned {@link AbortSignal} will abort.
       *                      The value must be within range of 0 and {@link Number.MAX_SAFE_INTEGER}.
       * @returns {AbortSignal} The signal will abort with its {@link AbortSignal.reason} property set to a `TimeoutError` {@link DOMException} on timeout,
       *                        or an `AbortError` {@link DOMException} if the operation was user-triggered.
       */
    }], [{
      key: "timeout",
      value: function timeout(time) {
        var controller = new AbortController();
        setTimeout(function () {
          return controller.abort(new DOMException("This signal is timeout in ".concat(time, "ms"), 'TimeoutError'));
        }, time);
        return controller.signal;
      }

      /**
       * @see {@link https://developer.mozilla.org/en-US/docs/Web/API/AbortSignal/any_static}
       * @param {Iterable<AbortSignal>} iterable An {@link Iterable} (such as an {@link Array}) of abort signals.
       * @returns {AbortSignal} - **Already aborted**, if any of the abort signals given is already aborted.
       *                          The returned {@link AbortSignal}'s reason will be already set to the `reason` of the first abort signal that was already aborted.
       *                        - **Asynchronously aborted**, when any abort signal in `iterable` aborts.
       *                          The `reason` will be set to the reason of the first abort signal that is aborted.
       */
    }, {
      key: "any",
      value: function any(iterable) {
        var controller = new AbortController();
        /**
         * @this AbortSignal
         */
        function abort() {
          controller.abort(this.reason);
          clean();
        }
        function clean() {
          var _iterator = _createForOfIteratorHelper(iterable),
            _step;
          try {
            for (_iterator.s(); !(_step = _iterator.n()).done;) {
              var signal = _step.value;
              signal.removeEventListener('abort', abort);
            }
          } catch (err) {
            _iterator.e(err);
          } finally {
            _iterator.f();
          }
        }
        var _iterator2 = _createForOfIteratorHelper(iterable),
          _step2;
        try {
          for (_iterator2.s(); !(_step2 = _iterator2.n()).done;) {
            var signal = _step2.value;
            if (signal.aborted) {
              controller.abort(signal.reason);
              break;
            } else signal.addEventListener('abort', abort);
          }
        } catch (err) {
          _iterator2.e(err);
        } finally {
          _iterator2.f();
        }
        return controller.signal;
      }
    }]);
  }(Emitter);
  var AbortController = /*#__PURE__*/function () {
    function AbortController() {
      _classCallCheck(this, AbortController);
      // Compared to assignment, Object.defineProperty makes properties non-enumerable by default and
      // we want Object.keys(new AbortController()) to be [] for compat with the native impl
      Object.defineProperty(this, 'signal', {
        value: new AbortSignal(),
        writable: true,
        configurable: true
      });
    }
    return _createClass(AbortController, [{
      key: "abort",
      value: function abort(reason) {
        var signalReason = normalizeAbortReason(reason);
        var event = createAbortEvent(signalReason);
        this.signal.reason = signalReason;
        this.signal.dispatchEvent(event);
      }
    }, {
      key: "toString",
      value: function toString() {
        return '[object AbortController]';
      }
    }]);
  }();
  if (typeof Symbol !== 'undefined' && Symbol.toStringTag) {
    // These are necessary to make sure that we get correct output for:
    // Object.prototype.toString.call(new AbortController())
    AbortController.prototype[Symbol.toStringTag] = 'AbortController';
    AbortSignal.prototype[Symbol.toStringTag] = 'AbortSignal';
  }

  function polyfillNeeded(self) {
    if (self.__FORCE_INSTALL_ABORTCONTROLLER_POLYFILL) {
      console.log('__FORCE_INSTALL_ABORTCONTROLLER_POLYFILL=true is set, will force install polyfill');
      return true;
    }

    // Note that the "unfetch" minimal fetch polyfill defines fetch() without
    // defining window.Request, and this polyfill need to work on top of unfetch
    // so the below feature detection needs the !self.AbortController part.
    // The Request.prototype check is also needed because Safari versions 11.1.2
    // up to and including 12.1.x has a window.AbortController present but still
    // does NOT correctly implement abortable fetch:
    // https://bugs.webkit.org/show_bug.cgi?id=174980#c2
    return typeof self.Request === 'function' && !self.Request.prototype.hasOwnProperty('signal') || !self.AbortController;
  }

  (function (self) {

    if (!polyfillNeeded(self)) {
      return;
    }
    self.AbortController = AbortController;
    self.AbortSignal = AbortSignal;
  })(typeof self !== 'undefined' ? self : global);

}));

}).call(window);

(function () {
var exports, module, define;
(function (global, factory) {
    typeof exports === 'object' && typeof module !== 'undefined' ? module.exports = factory() :
    typeof define === 'function' && define.amd ? define(factory) :
    (global.ResizeObserver = factory());
}(this, (function () { 'use strict';

/**
 * A collection of shims that provide minimal functionality of the ES6 collections.
 *
 * These implementations are not meant to be used outside of the ResizeObserver
 * modules as they cover only a limited range of use cases.
 */
/* eslint-disable require-jsdoc, valid-jsdoc */
var MapShim = (function () {
    if (typeof Map !== 'undefined') {
        return Map;
    }

    /**
     * Returns index in provided array that matches the specified key.
     *
     * @param {Array<Array>} arr
     * @param {*} key
     * @returns {number}
     */
    function getIndex(arr, key) {
        var result = -1;

        arr.some(function (entry, index) {
            if (entry[0] === key) {
                result = index;

                return true;
            }

            return false;
        });

        return result;
    }

    return (function () {
        function anonymous() {
            this.__entries__ = [];
        }

        var prototypeAccessors = { size: { configurable: true } };

        /**
         * @returns {boolean}
         */
        prototypeAccessors.size.get = function () {
            return this.__entries__.length;
        };

        /**
         * @param {*} key
         * @returns {*}
         */
        anonymous.prototype.get = function (key) {
            var index = getIndex(this.__entries__, key);
            var entry = this.__entries__[index];

            return entry && entry[1];
        };

        /**
         * @param {*} key
         * @param {*} value
         * @returns {void}
         */
        anonymous.prototype.set = function (key, value) {
            var index = getIndex(this.__entries__, key);

            if (~index) {
                this.__entries__[index][1] = value;
            } else {
                this.__entries__.push([key, value]);
            }
        };

        /**
         * @param {*} key
         * @returns {void}
         */
        anonymous.prototype.delete = function (key) {
            var entries = this.__entries__;
            var index = getIndex(entries, key);

            if (~index) {
                entries.splice(index, 1);
            }
        };

        /**
         * @param {*} key
         * @returns {void}
         */
        anonymous.prototype.has = function (key) {
            return !!~getIndex(this.__entries__, key);
        };

        /**
         * @returns {void}
         */
        anonymous.prototype.clear = function () {
            this.__entries__.splice(0);
        };

        /**
         * @param {Function} callback
         * @param {*} [ctx=null]
         * @returns {void}
         */
        anonymous.prototype.forEach = function (callback, ctx) {
            var this$1 = this;
            if ( ctx === void 0 ) ctx = null;

            for (var i = 0, list = this$1.__entries__; i < list.length; i += 1) {
                var entry = list[i];

                callback.call(ctx, entry[1], entry[0]);
            }
        };

        Object.defineProperties( anonymous.prototype, prototypeAccessors );

        return anonymous;
    }());
})();

/**
 * Detects whether window and document objects are available in current environment.
 */
var isBrowser = typeof window !== 'undefined' && typeof document !== 'undefined' && window.document === document;

// Returns global object of a current environment.
var global$1 = (function () {
    if (typeof global !== 'undefined' && global.Math === Math) {
        return global;
    }

    if (typeof self !== 'undefined' && self.Math === Math) {
        return self;
    }

    if (typeof window !== 'undefined' && window.Math === Math) {
        return window;
    }

    // eslint-disable-next-line no-new-func
    return Function('return this')();
})();

/**
 * A shim for the requestAnimationFrame which falls back to the setTimeout if
 * first one is not supported.
 *
 * @returns {number} Requests' identifier.
 */
var requestAnimationFrame$1 = (function () {
    if (typeof requestAnimationFrame === 'function') {
        // It's required to use a bounded function because IE sometimes throws
        // an "Invalid calling object" error if rAF is invoked without the global
        // object on the left hand side.
        return requestAnimationFrame.bind(global$1);
    }

    return function (callback) { return setTimeout(function () { return callback(Date.now()); }, 1000 / 60); };
})();

// Defines minimum timeout before adding a trailing call.
var trailingTimeout = 2;

/**
 * Creates a wrapper function which ensures that provided callback will be
 * invoked only once during the specified delay period.
 *
 * @param {Function} callback - Function to be invoked after the delay period.
 * @param {number} delay - Delay after which to invoke callback.
 * @returns {Function}
 */
var throttle = function (callback, delay) {
    var leadingCall = false,
        trailingCall = false,
        lastCallTime = 0;

    /**
     * Invokes the original callback function and schedules new invocation if
     * the "proxy" was called during current request.
     *
     * @returns {void}
     */
    function resolvePending() {
        if (leadingCall) {
            leadingCall = false;

            callback();
        }

        if (trailingCall) {
            proxy();
        }
    }

    /**
     * Callback invoked after the specified delay. It will further postpone
     * invocation of the original function delegating it to the
     * requestAnimationFrame.
     *
     * @returns {void}
     */
    function timeoutCallback() {
        requestAnimationFrame$1(resolvePending);
    }

    /**
     * Schedules invocation of the original function.
     *
     * @returns {void}
     */
    function proxy() {
        var timeStamp = Date.now();

        if (leadingCall) {
            // Reject immediately following calls.
            if (timeStamp - lastCallTime < trailingTimeout) {
                return;
            }

            // Schedule new call to be in invoked when the pending one is resolved.
            // This is important for "transitions" which never actually start
            // immediately so there is a chance that we might miss one if change
            // happens amids the pending invocation.
            trailingCall = true;
        } else {
            leadingCall = true;
            trailingCall = false;

            setTimeout(timeoutCallback, delay);
        }

        lastCallTime = timeStamp;
    }

    return proxy;
};

// Minimum delay before invoking the update of observers.
var REFRESH_DELAY = 20;

// A list of substrings of CSS properties used to find transition events that
// might affect dimensions of observed elements.
var transitionKeys = ['top', 'right', 'bottom', 'left', 'width', 'height', 'size', 'weight'];

// Check if MutationObserver is available.
var mutationObserverSupported = typeof MutationObserver !== 'undefined';

/**
 * Singleton controller class which handles updates of ResizeObserver instances.
 */
var quietChecks = 0;
function calm(check) {
    var waiting = 0, due = 0;
    function go() { waiting = 0; check(); }
    function paint() { requestAnimationFrame$1(go); }
    return function () {
        var wait = quietChecks > 10 ? 250 : REFRESH_DELAY, now = Date.now();
        if (waiting) { if (due - now <= wait) { return; } clearTimeout(waiting); }
        due = now + wait; waiting = setTimeout(paint, wait);
    };
}
var ResizeObserverController = function() {
    this.connected_ = false;
    this.mutationEventsAdded_ = false;
    this.mutationsObserver_ = null;
    this.observers_ = [];

    this.onTransitionEnd_ = this.onTransitionEnd_.bind(this);
    this.refresh = calm(this.refresh.bind(this));
};

/**
 * Adds observer to observers list.
 *
 * @param {ResizeObserverSPI} observer - Observer to be added.
 * @returns {void}
 */


/**
 * Holds reference to the controller's instance.
 *
 * @private {ResizeObserverController}
 */


/**
 * Keeps reference to the instance of MutationObserver.
 *
 * @private {MutationObserver}
 */

/**
 * Indicates whether DOM listeners have been added.
 *
 * @private {boolean}
 */
ResizeObserverController.prototype.addObserver = function (observer) {
    if (!~this.observers_.indexOf(observer)) {
        this.observers_.push(observer);
    }

    // Add listeners if they haven't been added yet.
    if (!this.connected_) {
        this.connect_();
    }
};

/**
 * Removes observer from observers list.
 *
 * @param {ResizeObserverSPI} observer - Observer to be removed.
 * @returns {void}
 */
ResizeObserverController.prototype.removeObserver = function (observer) {
    var observers = this.observers_;
    var index = observers.indexOf(observer);

    // Remove observer if it's present in registry.
    if (~index) {
        observers.splice(index, 1);
    }

    // Remove listeners if controller has no connected observers.
    if (!observers.length && this.connected_) {
        this.disconnect_();
    }
};

/**
 * Invokes the update of observers. It will continue running updates insofar
 * it detects changes.
 *
 * @returns {void}
 */
ResizeObserverController.prototype.refresh = function () {
    var changesDetected = this.updateObservers_();

    // Continue running updates if changes have been detected as there might
    // be future ones caused by CSS transitions.
    if (changesDetected) {
        this.refresh();
    }
};

/**
 * Updates every observer from observers list and notifies them of queued
 * entries.
 *
 * @private
 * @returns {boolean} Returns "true" if any observer has detected changes in
 *  dimensions of it's elements.
 */
ResizeObserverController.prototype.updateObservers_ = function () {
    // Collect observers that have active observations.
    var activeObservers = this.observers_.filter(function (observer) {
        return observer.gatherActive(), observer.hasActive();
    });

    // Deliver notifications in a separate cycle in order to avoid any
    // collisions between observers, e.g. when multiple instances of
    // ResizeObserver are tracking the same element and the callback of one
    // of them changes content dimensions of the observed target. Sometimes
    // this may result in notifications being blocked for the rest of observers.
    activeObservers.forEach(function (observer) { return observer.broadcastActive(); });

    quietChecks = activeObservers.length ? 0 : quietChecks + 1;

    return activeObservers.length > 0;
};

/**
 * Initializes DOM listeners.
 *
 * @private
 * @returns {void}
 */
ResizeObserverController.prototype.connect_ = function () {
    // Do nothing if running in a non-browser environment or if listeners
    // have been already added.
    if (!isBrowser || this.connected_) {
        return;
    }

    // Subscription to the "Transitionend" event is used as a workaround for
    // delayed transitions. This way it's possible to capture at least the
    // final state of an element.
    document.addEventListener('transitionend', this.onTransitionEnd_);

    window.addEventListener('resize', this.refresh);

    if (mutationObserverSupported) {
        this.mutationsObserver_ = new MutationObserver(this.refresh);

        this.mutationsObserver_.observe(document, {
            attributes: true,
            attributeFilter: ['class', 'style', 'data-tf', 'width', 'height', 'hidden', 'src', 'dir', 'rows', 'cols', 'open'],
            childList: true,
            characterData: true,
            subtree: true
        });
    } else {
        document.addEventListener('DOMSubtreeModified', this.refresh);

        this.mutationEventsAdded_ = true;
    }

    this.connected_ = true;
};

/**
 * Removes DOM listeners.
 *
 * @private
 * @returns {void}
 */
ResizeObserverController.prototype.disconnect_ = function () {
    // Do nothing if running in a non-browser environment or if listeners
    // have been already removed.
    if (!isBrowser || !this.connected_) {
        return;
    }

    document.removeEventListener('transitionend', this.onTransitionEnd_);
    window.removeEventListener('resize', this.refresh);

    if (this.mutationsObserver_) {
        this.mutationsObserver_.disconnect();
    }

    if (this.mutationEventsAdded_) {
        document.removeEventListener('DOMSubtreeModified', this.refresh);
    }

    this.mutationsObserver_ = null;
    this.mutationEventsAdded_ = false;
    this.connected_ = false;
};

/**
 * "Transitionend" event handler.
 *
 * @private
 * @param {TransitionEvent} event
 * @returns {void}
 */
ResizeObserverController.prototype.onTransitionEnd_ = function (ref) {
        var propertyName = ref.propertyName; if ( propertyName === void 0 ) propertyName = '';

    // Detect whether transition may affect dimensions of an element.
    var isReflowProperty = transitionKeys.some(function (key) {
        return !!~propertyName.indexOf(key);
    });

    if (isReflowProperty) {
        this.refresh();
    }
};

/**
 * Returns instance of the ResizeObserverController.
 *
 * @returns {ResizeObserverController}
 */
ResizeObserverController.getInstance = function () {
    if (!this.instance_) {
        this.instance_ = new ResizeObserverController();
    }

    return this.instance_;
};

ResizeObserverController.instance_ = null;

/**
 * Defines non-writable/enumerable properties of the provided target object.
 *
 * @param {Object} target - Object for which to define properties.
 * @param {Object} props - Properties to be defined.
 * @returns {Object} Target object.
 */
var defineConfigurable = (function (target, props) {
    for (var i = 0, list = Object.keys(props); i < list.length; i += 1) {
        var key = list[i];

        Object.defineProperty(target, key, {
            value: props[key],
            enumerable: false,
            writable: false,
            configurable: true
        });
    }

    return target;
});

/**
 * Returns the global object associated with provided element.
 *
 * @param {Object} target
 * @returns {Object}
 */
var getWindowOf = (function (target) {
    // Assume that the element is an instance of Node, which means that it
    // has the "ownerDocument" property from which we can retrieve a
    // corresponding global object.
    var ownerGlobal = target && target.ownerDocument && target.ownerDocument.defaultView;

    // Return the local global object if it's not possible extract one from
    // provided element.
    return ownerGlobal || global$1;
});

// Placeholder of an empty content rectangle.
var emptyRect = createRectInit(0, 0, 0, 0);

/**
 * Converts provided string to a number.
 *
 * @param {number|string} value
 * @returns {number}
 */
function toFloat(value) {
    return parseFloat(value) || 0;
}

/**
 * Extracts borders size from provided styles.
 *
 * @param {CSSStyleDeclaration} styles
 * @param {...string} positions - Borders positions (top, right, ...)
 * @returns {number}
 */
function getBordersSize(styles) {
    var positions = [], len = arguments.length - 1;
    while ( len-- > 0 ) positions[ len ] = arguments[ len + 1 ];

    return positions.reduce(function (size, position) {
        var value = styles['border-' + position + '-width'];

        return size + toFloat(value);
    }, 0);
}

/**
 * Extracts paddings sizes from provided styles.
 *
 * @param {CSSStyleDeclaration} styles
 * @returns {Object} Paddings box.
 */
function getPaddings(styles) {
    var positions = ['top', 'right', 'bottom', 'left'];
    var paddings = {};

    for (var i = 0, list = positions; i < list.length; i += 1) {
        var position = list[i];

        var value = styles['padding-' + position];

        paddings[position] = toFloat(value);
    }

    return paddings;
}

/**
 * Calculates content rectangle of provided SVG element.
 *
 * @param {SVGGraphicsElement} target - Element content rectangle of which needs
 *      to be calculated.
 * @returns {DOMRectInit}
 */
function getSVGContentRect(target) {
    var bbox = target.getBBox();

    return createRectInit(0, 0, bbox.width, bbox.height);
}

/**
 * Calculates content rectangle of provided HTMLElement.
 *
 * @param {HTMLElement} target - Element for which to calculate the content rectangle.
 * @returns {DOMRectInit}
 */
function getHTMLElementContentRect(target) {
    // Client width & height properties can't be
    // used exclusively as they provide rounded values.
    var clientWidth = target.clientWidth;
    var clientHeight = target.clientHeight;

    // By this condition we can catch all non-replaced inline, hidden and
    // detached elements. Though elements with width & height properties less
    // than 0.5 will be discarded as well.
    //
    // Without it we would need to implement separate methods for each of
    // those cases and it's not possible to perform a precise and performance
    // effective test for hidden elements. E.g. even jQuery's ':visible' filter
    // gives wrong results for elements with width & height less than 0.5.
    if (!clientWidth && !clientHeight) {
        return emptyRect;
    }

    var styles = getWindowOf(target).getComputedStyle(target);
    var paddings = getPaddings(styles);
    var horizPad = paddings.left + paddings.right;
    var vertPad = paddings.top + paddings.bottom;

    // Computed styles of width & height are being used because they are the
    // only dimensions available to JS that contain non-rounded values. It could
    // be possible to utilize the getBoundingClientRect if only it's data wasn't
    // affected by CSS transformations let alone paddings, borders and scroll bars.
    var width = toFloat(styles.width),
        height = toFloat(styles.height);

    // Width & height include paddings and borders when the 'border-box' box
    // model is applied (except for IE).
    if (styles.boxSizing === 'border-box') {
        // Following conditions are required to handle Internet Explorer which
        // doesn't include paddings and borders to computed CSS dimensions.
        //
        // We can say that if CSS dimensions + paddings are equal to the "client"
        // properties then it's either IE, and thus we don't need to subtract
        // anything, or an element merely doesn't have paddings/borders styles.
        if (Math.round(width + horizPad) !== clientWidth) {
            width -= getBordersSize(styles, 'left', 'right') + horizPad;
        }

        if (Math.round(height + vertPad) !== clientHeight) {
            height -= getBordersSize(styles, 'top', 'bottom') + vertPad;
        }
    }

    // Following steps can't be applied to the document's root element as its
    // client[Width/Height] properties represent viewport area of the window.
    // Besides, it's as well not necessary as the <html> itself neither has
    // rendered scroll bars nor it can be clipped.
    if (!isDocumentElement(target)) {
        // In some browsers (only in Firefox, actually) CSS width & height
        // include scroll bars size which can be removed at this step as scroll
        // bars are the only difference between rounded dimensions + paddings
        // and "client" properties, though that is not always true in Chrome.
        var vertScrollbar = Math.round(width + horizPad) - clientWidth;
        var horizScrollbar = Math.round(height + vertPad) - clientHeight;

        // Chrome has a rather weird rounding of "client" properties.
        // E.g. for an element with content width of 314.2px it sometimes gives
        // the client width of 315px and for the width of 314.7px it may give
        // 314px. And it doesn't happen all the time. So just ignore this delta
        // as a non-relevant.
        if (Math.abs(vertScrollbar) !== 1) {
            width -= vertScrollbar;
        }

        if (Math.abs(horizScrollbar) !== 1) {
            height -= horizScrollbar;
        }
    }

    return createRectInit(paddings.left, paddings.top, width, height);
}

/**
 * Checks whether provided element is an instance of the SVGGraphicsElement.
 *
 * @param {Element} target - Element to be checked.
 * @returns {boolean}
 */
var isSVGGraphicsElement = (function () {
    // Some browsers, namely IE and Edge, don't have the SVGGraphicsElement
    // interface.
    if (typeof SVGGraphicsElement !== 'undefined') {
        return function (target) { return target instanceof getWindowOf(target).SVGGraphicsElement; };
    }

    // If it's so, then check that element is at least an instance of the
    // SVGElement and that it has the "getBBox" method.
    // eslint-disable-next-line no-extra-parens
    return function (target) { return target instanceof getWindowOf(target).SVGElement && typeof target.getBBox === 'function'; };
})();

/**
 * Checks whether provided element is a document element (<html>).
 *
 * @param {Element} target - Element to be checked.
 * @returns {boolean}
 */
function isDocumentElement(target) {
    return target === getWindowOf(target).document.documentElement;
}

/**
 * Calculates an appropriate content rectangle for provided html or svg element.
 *
 * @param {Element} target - Element content rectangle of which needs to be calculated.
 * @returns {DOMRectInit}
 */
function getContentRect(target) {
    if (!isBrowser) {
        return emptyRect;
    }

    if (isSVGGraphicsElement(target)) {
        return getSVGContentRect(target);
    }

    return getHTMLElementContentRect(target);
}

/**
 * Creates rectangle with an interface of the DOMRectReadOnly.
 * Spec: https://drafts.fxtf.org/geometry/#domrectreadonly
 *
 * @param {DOMRectInit} rectInit - Object with rectangle's x/y coordinates and dimensions.
 * @returns {DOMRectReadOnly}
 */
function createReadOnlyRect(ref) {
    var x = ref.x;
    var y = ref.y;
    var width = ref.width;
    var height = ref.height;

    // If DOMRectReadOnly is available use it as a prototype for the rectangle.
    var Constr = typeof DOMRectReadOnly !== 'undefined' ? DOMRectReadOnly : Object;
    var rect = Object.create(Constr.prototype);

    // Rectangle's properties are not writable and non-enumerable.
    defineConfigurable(rect, {
        x: x, y: y, width: width, height: height,
        top: y,
        right: x + width,
        bottom: height + y,
        left: x
    });

    return rect;
}

/**
 * Creates DOMRectInit object based on the provided dimensions and the x/y coordinates.
 * Spec: https://drafts.fxtf.org/geometry/#dictdef-domrectinit
 *
 * @param {number} x - X coordinate.
 * @param {number} y - Y coordinate.
 * @param {number} width - Rectangle's width.
 * @param {number} height - Rectangle's height.
 * @returns {DOMRectInit}
 */
function createRectInit(x, y, width, height) {
    return { x: x, y: y, width: width, height: height };
}

/**
 * Class that is responsible for computations of the content rectangle of
 * provided DOM element and for keeping track of it's changes.
 */
var ResizeObservation = function(target) {
    this.broadcastWidth = 0;
    this.broadcastHeight = 0;
    this.contentRect_ = createRectInit(0, 0, 0, 0);

    this.target = target;
};

/**
 * Updates content rectangle and tells whether it's width or height properties
 * have changed since the last broadcast.
 *
 * @returns {boolean}
 */


/**
 * Reference to the last observed content rectangle.
 *
 * @private {DOMRectInit}
 */


/**
 * Broadcasted width of content rectangle.
 *
 * @type {number}
 */
ResizeObservation.prototype.isActive = function () {
    var rect = getContentRect(this.target);

    this.contentRect_ = rect;

    return rect.width !== this.broadcastWidth || rect.height !== this.broadcastHeight;
};

/**
 * Updates 'broadcastWidth' and 'broadcastHeight' properties with a data
 * from the corresponding properties of the last observed content rectangle.
 *
 * @returns {DOMRectInit} Last observed content rectangle.
 */
ResizeObservation.prototype.broadcastRect = function () {
    var rect = this.contentRect_;

    this.broadcastWidth = rect.width;
    this.broadcastHeight = rect.height;

    return rect;
};

var ResizeObserverEntry = function(target, rectInit) {
    var contentRect = createReadOnlyRect(rectInit);

    // According to the specification following properties are not writable
    // and are also not enumerable in the native implementation.
    //
    // Property accessors are not being used as they'd require to define a
    // private WeakMap storage which may cause memory leaks in browsers that
    // don't support this type of collections.
    defineConfigurable(this, { target: target, contentRect: contentRect });
};

var ResizeObserverSPI = function(callback, controller, callbackCtx) {
    this.activeObservations_ = [];
    this.observations_ = new MapShim();

    if (typeof callback !== 'function') {
        throw new TypeError('The callback provided as parameter 1 is not a function.');
    }

    this.callback_ = callback;
    this.controller_ = controller;
    this.callbackCtx_ = callbackCtx;
};

/**
 * Starts observing provided element.
 *
 * @param {Element} target - Element to be observed.
 * @returns {void}
 */


/**
 * Registry of the ResizeObservation instances.
 *
 * @private {Map<Element, ResizeObservation>}
 */


/**
 * Public ResizeObserver instance which will be passed to the callback
 * function and used as a value of it's "this" binding.
 *
 * @private {ResizeObserver}
 */

/**
 * Collection of resize observations that have detected changes in dimensions
 * of elements.
 *
 * @private {Array<ResizeObservation>}
 */
ResizeObserverSPI.prototype.observe = function (target) {
    if (!arguments.length) {
        throw new TypeError('1 argument required, but only 0 present.');
    }

    // Do nothing if current environment doesn't have the Element interface.
    if (typeof Element === 'undefined' || !(Element instanceof Object)) {
        return;
    }

    if (!(target instanceof getWindowOf(target).Element)) {
        throw new TypeError('parameter 1 is not of type "Element".');
    }

    var observations = this.observations_;

    // Do nothing if element is already being observed.
    if (observations.has(target)) {
        return;
    }

    observations.set(target, new ResizeObservation(target));

    this.controller_.addObserver(this);

    // Force the update of observations.
    quietChecks = 0;
    this.controller_.refresh();
};

/**
 * Stops observing provided element.
 *
 * @param {Element} target - Element to stop observing.
 * @returns {void}
 */
ResizeObserverSPI.prototype.unobserve = function (target) {
    if (!arguments.length) {
        throw new TypeError('1 argument required, but only 0 present.');
    }

    // Do nothing if current environment doesn't have the Element interface.
    if (typeof Element === 'undefined' || !(Element instanceof Object)) {
        return;
    }

    if (!(target instanceof getWindowOf(target).Element)) {
        throw new TypeError('parameter 1 is not of type "Element".');
    }

    var observations = this.observations_;

    // Do nothing if element is not being observed.
    if (!observations.has(target)) {
        return;
    }

    observations.delete(target);

    if (!observations.size) {
        this.controller_.removeObserver(this);
    }
};

/**
 * Stops observing all elements.
 *
 * @returns {void}
 */
ResizeObserverSPI.prototype.disconnect = function () {
    this.clearActive();
    this.observations_.clear();
    this.controller_.removeObserver(this);
};

/**
 * Collects observation instances the associated element of which has changed
 * it's content rectangle.
 *
 * @returns {void}
 */
ResizeObserverSPI.prototype.gatherActive = function () {
        var this$1 = this;

    this.clearActive();

    this.observations_.forEach(function (observation) {
        if (observation.isActive()) {
            this$1.activeObservations_.push(observation);
        }
    });
};

/**
 * Invokes initial callback function with a list of ResizeObserverEntry
 * instances collected from active resize observations.
 *
 * @returns {void}
 */
ResizeObserverSPI.prototype.broadcastActive = function () {
    // Do nothing if observer doesn't have active observations.
    if (!this.hasActive()) {
        return;
    }

    var ctx = this.callbackCtx_;

    // Create ResizeObserverEntry instance for every active observation.
    var entries = this.activeObservations_.map(function (observation) {
        return new ResizeObserverEntry(observation.target, observation.broadcastRect());
    });

    this.callback_.call(ctx, entries, ctx);
    this.clearActive();
};

/**
 * Clears the collection of active observations.
 *
 * @returns {void}
 */
ResizeObserverSPI.prototype.clearActive = function () {
    this.activeObservations_.splice(0);
};

/**
 * Tells whether observer has active observations.
 *
 * @returns {boolean}
 */
ResizeObserverSPI.prototype.hasActive = function () {
    return this.activeObservations_.length > 0;
};

// Registry of internal observers. If WeakMap is not available use current shim
// for the Map collection as it has all required methods and because WeakMap
// can't be fully polyfilled anyway.
var observers = typeof WeakMap !== 'undefined' ? new WeakMap() : new MapShim();

/**
 * ResizeObserver API. Encapsulates the ResizeObserver SPI implementation
 * exposing only those methods and properties that are defined in the spec.
 */
var ResizeObserver = function(callback) {
    if (!(this instanceof ResizeObserver)) {
        throw new TypeError('Cannot call a class as a function.');
    }
    if (!arguments.length) {
        throw new TypeError('1 argument required, but only 0 present.');
    }

    var controller = ResizeObserverController.getInstance();
    var observer = new ResizeObserverSPI(callback, controller, this);

    observers.set(this, observer);
};

// Expose public methods of ResizeObserver.
['observe', 'unobserve', 'disconnect'].forEach(function (method) {
    ResizeObserver.prototype[method] = function () {
        return (ref = observers.get(this))[method].apply(ref, arguments);
        var ref;
    };
});

var index = (function () {
    // Export existing implementation if available.
    if (typeof global$1.ResizeObserver !== 'undefined') {
        return global$1.ResizeObserver;
    }

    global$1.ResizeObserver = ResizeObserver;

    return ResizeObserver;
})();

return index;

})));

}).call(window);

/**
 * Copyright 2016 Google Inc. All Rights Reserved.
 *
 * Licensed under the W3C SOFTWARE AND DOCUMENT NOTICE AND LICENSE.
 *
 *  https://www.w3.org/Consortium/Legal/2015/copyright-software-and-document
 *
 */
(function() {
'use strict';

// Exit early if we're not running in a browser.
if (typeof window !== 'object') {
  return;
}

// Exit early if all IntersectionObserver and IntersectionObserverEntry
// features are natively supported.
if ('IntersectionObserver' in window &&
    'IntersectionObserverEntry' in window &&
    'intersectionRatio' in window.IntersectionObserverEntry.prototype) {

  // Minimal polyfill for Edge 15's lack of `isIntersecting`
  // See: https://github.com/w3c/IntersectionObserver/issues/211
  if (!('isIntersecting' in window.IntersectionObserverEntry.prototype)) {
    Object.defineProperty(window.IntersectionObserverEntry.prototype,
      'isIntersecting', {
      get: function () {
        return this.intersectionRatio > 0;
      }
    });
  }
  return;
}

/**
 * Returns the embedding frame element, if any.
 * @param {!Document} doc
 * @return {!Element}
 */
function getFrameElement(doc) {
  try {
    return doc.defaultView && doc.defaultView.frameElement || null;
  } catch (e) {
    // Ignore the error.
    return null;
  }
}

/**
 * A local reference to the root document.
 */
var document = (function(startDoc) {
  var doc = startDoc;
  var frame = getFrameElement(doc);
  while (frame) {
    doc = frame.ownerDocument;
    frame = getFrameElement(doc);
  }
  return doc;
})(window.document);

/**
 * An IntersectionObserver registry. This registry exists to hold a strong
 * reference to IntersectionObserver instances currently observing a target
 * element. Without this registry, instances without another reference may be
 * garbage collected.
 */
var registry = [];

/**
 * The signal updater for cross-origin intersection. When not null, it means
 * that the polyfill is configured to work in a cross-origin mode.
 * @type {function(DOMRect|ClientRect, DOMRect|ClientRect)}
 */
var crossOriginUpdater = null;

/**
 * The current cross-origin intersection. Only used in the cross-origin mode.
 * @type {DOMRect|ClientRect}
 */
var crossOriginRect = null;


/**
 * Creates the global IntersectionObserverEntry constructor.
 * https://w3c.github.io/IntersectionObserver/#intersection-observer-entry
 * @param {Object} entry A dictionary of instance properties.
 * @constructor
 */
function IntersectionObserverEntry(entry) {
  this.time = entry.time;
  this.target = entry.target;
  this.rootBounds = ensureDOMRect(entry.rootBounds);
  this.boundingClientRect = ensureDOMRect(entry.boundingClientRect);
  this.intersectionRect = ensureDOMRect(entry.intersectionRect || getEmptyRect());
  this.isIntersecting = !!entry.intersectionRect;

  // Calculates the intersection ratio.
  var targetRect = this.boundingClientRect;
  var targetArea = targetRect.width * targetRect.height;
  var intersectionRect = this.intersectionRect;
  var intersectionArea = intersectionRect.width * intersectionRect.height;

  // Sets intersection ratio.
  if (targetArea) {
    // Round the intersection ratio to avoid floating point math issues:
    // https://github.com/w3c/IntersectionObserver/issues/324
    this.intersectionRatio = Number((intersectionArea / targetArea).toFixed(4));
  } else {
    // If area is zero and is intersecting, sets to 1, otherwise to 0
    this.intersectionRatio = this.isIntersecting ? 1 : 0;
  }
}


/**
 * Creates the global IntersectionObserver constructor.
 * https://w3c.github.io/IntersectionObserver/#intersection-observer-interface
 * @param {Function} callback The function to be invoked after intersection
 *     changes have queued. The function is not invoked if the queue has
 *     been emptied by calling the `takeRecords` method.
 * @param {Object=} opt_options Optional configuration options.
 * @constructor
 */
function IntersectionObserver(callback, opt_options) {

  var options = opt_options || {};

  if (typeof callback != 'function') {
    throw new Error('callback must be a function');
  }

  if (
    options.root &&
    options.root.nodeType != 1 &&
    options.root.nodeType != 9
  ) {
    throw new Error('root must be a Document or Element');
  }

  // Binds and throttles `this._checkForIntersections`.
  this._checkForIntersections = throttle(
      this._checkForIntersections.bind(this), this.THROTTLE_TIMEOUT);

  // Private properties.
  this._callback = callback;
  this._observationTargets = [];
  this._queuedEntries = [];
  this._rootMarginValues = this._parseRootMargin(options.rootMargin);

  // Public properties.
  this.thresholds = this._initThresholds(options.threshold);
  this.root = options.root || null;
  this.rootMargin = this._rootMarginValues.map(function(margin) {
    return margin.value + margin.unit;
  }).join(' ');

  /** @private @const {!Array<!Document>} */
  this._monitoringDocuments = [];
  /** @private @const {!Array<function()>} */
  this._monitoringUnsubscribes = [];
}


/**
 * The minimum interval within which the document will be checked for
 * intersection changes.
 */
IntersectionObserver.prototype.THROTTLE_TIMEOUT = 250;


/**
 * The frequency in which the polyfill polls for intersection changes.
 * this can be updated on a per instance basis and must be set prior to
 * calling `observe` on the first target.
 */
IntersectionObserver.prototype.POLL_INTERVAL = null;

/**
 * Use a mutation observer on the root element
 * to detect intersection changes.
 */
IntersectionObserver.prototype.USE_MUTATION_OBSERVER = true;


/**
 * Sets up the polyfill in the cross-origin mode. The result is the
 * updater function that accepts two arguments: `boundingClientRect` and
 * `intersectionRect` - just as these fields would be available to the
 * parent via `IntersectionObserverEntry`. This function should be called
 * each time the iframe receives intersection information from the parent
 * window, e.g. via messaging.
 * @return {function(DOMRect|ClientRect, DOMRect|ClientRect)}
 */
IntersectionObserver._setupCrossOriginUpdater = function() {
  if (!crossOriginUpdater) {
    /**
     * @param {DOMRect|ClientRect} boundingClientRect
     * @param {DOMRect|ClientRect} intersectionRect
     */
    crossOriginUpdater = function(boundingClientRect, intersectionRect) {
      if (!boundingClientRect || !intersectionRect) {
        crossOriginRect = getEmptyRect();
      } else {
        crossOriginRect = convertFromParentRect(boundingClientRect, intersectionRect);
      }
      registry.forEach(function(observer) {
        observer._checkForIntersections();
      });
    };
  }
  return crossOriginUpdater;
};


/**
 * Resets the cross-origin mode.
 */
IntersectionObserver._resetCrossOriginUpdater = function() {
  crossOriginUpdater = null;
  crossOriginRect = null;
};


/**
 * Starts observing a target element for intersection changes based on
 * the thresholds values.
 * @param {Element} target The DOM element to observe.
 */
IntersectionObserver.prototype.observe = function(target) {
  var isTargetAlreadyObserved = this._observationTargets.some(function(item) {
    return item.element == target;
  });

  if (isTargetAlreadyObserved) {
    return;
  }

  if (!(target && target.nodeType == 1)) {
    throw new Error('target must be an Element');
  }

  this._registerInstance();
  this._observationTargets.push({element: target, entry: null});
  this._monitorIntersections(target.ownerDocument);
  this._checkForIntersections();
};


/**
 * Stops observing a target element for intersection changes.
 * @param {Element} target The DOM element to observe.
 */
IntersectionObserver.prototype.unobserve = function(target) {
  this._observationTargets =
      this._observationTargets.filter(function(item) {
        return item.element != target;
      });
  this._unmonitorIntersections(target.ownerDocument);
  if (this._observationTargets.length == 0) {
    this._unregisterInstance();
  }
};


/**
 * Stops observing all target elements for intersection changes.
 */
IntersectionObserver.prototype.disconnect = function() {
  this._observationTargets = [];
  this._unmonitorAllIntersections();
  this._unregisterInstance();
};


/**
 * Returns any queue entries that have not yet been reported to the
 * callback and clears the queue. This can be used in conjunction with the
 * callback to obtain the absolute most up-to-date intersection information.
 * @return {Array} The currently queued entries.
 */
IntersectionObserver.prototype.takeRecords = function() {
  var records = this._queuedEntries.slice();
  this._queuedEntries = [];
  return records;
};


/**
 * Accepts the threshold value from the user configuration object and
 * returns a sorted array of unique threshold values. If a value is not
 * between 0 and 1 and error is thrown.
 * @private
 * @param {Array|number=} opt_threshold An optional threshold value or
 *     a list of threshold values, defaulting to [0].
 * @return {Array} A sorted list of unique and valid threshold values.
 */
IntersectionObserver.prototype._initThresholds = function(opt_threshold) {
  var threshold = opt_threshold || [0];
  if (!Array.isArray(threshold)) threshold = [threshold];

  return threshold.sort().filter(function(t, i, a) {
    if (typeof t != 'number' || isNaN(t) || t < 0 || t > 1) {
      throw new Error('threshold must be a number between 0 and 1 inclusively');
    }
    return t !== a[i - 1];
  });
};


/**
 * Accepts the rootMargin value from the user configuration object
 * and returns an array of the four margin values as an object containing
 * the value and unit properties. If any of the values are not properly
 * formatted or use a unit other than px or %, and error is thrown.
 * @private
 * @param {string=} opt_rootMargin An optional rootMargin value,
 *     defaulting to '0px'.
 * @return {Array<Object>} An array of margin objects with the keys
 *     value and unit.
 */
IntersectionObserver.prototype._parseRootMargin = function(opt_rootMargin) {
  var marginString = opt_rootMargin || '0px';
  var margins = marginString.split(/\s+/).map(function(margin) {
    var parts = /^(-?\d*\.?\d+)(px|%)$/.exec(margin);
    if (!parts) {
      throw new Error('rootMargin must be specified in pixels or percent');
    }
    return {value: parseFloat(parts[1]), unit: parts[2]};
  });

  // Handles shorthand.
  margins[1] = margins[1] || margins[0];
  margins[2] = margins[2] || margins[0];
  margins[3] = margins[3] || margins[1];

  return margins;
};


/**
 * Starts polling for intersection changes if the polling is not already
 * happening, and if the page's visibility state is visible.
 * @param {!Document} doc
 * @private
 */
IntersectionObserver.prototype._monitorIntersections = function(doc) {
  var win = doc.defaultView;
  if (!win) {
    // Already destroyed.
    return;
  }
  if (this._monitoringDocuments.indexOf(doc) != -1) {
    // Already monitoring.
    return;
  }

  // Private state for monitoring.
  var callback = this._checkForIntersections;
  var monitoringInterval = null;
  var domObserver = null;

  // If a poll interval is set, use polling instead of listening to
  // resize and scroll events or DOM mutations.
  if (this.POLL_INTERVAL) {
    monitoringInterval = win.setInterval(callback, this.POLL_INTERVAL);
  } else {
    addEvent(win, 'resize', callback, true);
    addEvent(doc, 'scroll', callback, true);
    if (this.USE_MUTATION_OBSERVER && 'MutationObserver' in win) {
      domObserver = new win.MutationObserver(callback);
      domObserver.observe(doc, {
        attributes: true,
        childList: true,
        characterData: true,
        subtree: true
      });
    }
  }

  this._monitoringDocuments.push(doc);
  this._monitoringUnsubscribes.push(function() {
    // Get the window object again. When a friendly iframe is destroyed, it
    // will be null.
    var win = doc.defaultView;

    if (win) {
      if (monitoringInterval) {
        win.clearInterval(monitoringInterval);
      }
      removeEvent(win, 'resize', callback, true);
    }

    removeEvent(doc, 'scroll', callback, true);
    if (domObserver) {
      domObserver.disconnect();
    }
  });

  // Also monitor the parent.
  var rootDoc =
    (this.root && (this.root.ownerDocument || this.root)) || document;
  if (doc != rootDoc) {
    var frame = getFrameElement(doc);
    if (frame) {
      this._monitorIntersections(frame.ownerDocument);
    }
  }
};


/**
 * Stops polling for intersection changes.
 * @param {!Document} doc
 * @private
 */
IntersectionObserver.prototype._unmonitorIntersections = function(doc) {
  var index = this._monitoringDocuments.indexOf(doc);
  if (index == -1) {
    return;
  }

  var rootDoc =
    (this.root && (this.root.ownerDocument || this.root)) || document;

  // Check if any dependent targets are still remaining.
  var hasDependentTargets =
      this._observationTargets.some(function(item) {
        var itemDoc = item.element.ownerDocument;
        // Target is in this context.
        if (itemDoc == doc) {
          return true;
        }
        // Target is nested in this context.
        while (itemDoc && itemDoc != rootDoc) {
          var frame = getFrameElement(itemDoc);
          itemDoc = frame && frame.ownerDocument;
          if (itemDoc == doc) {
            return true;
          }
        }
        return false;
      });
  if (hasDependentTargets) {
    return;
  }

  // Unsubscribe.
  var unsubscribe = this._monitoringUnsubscribes[index];
  this._monitoringDocuments.splice(index, 1);
  this._monitoringUnsubscribes.splice(index, 1);
  unsubscribe();

  // Also unmonitor the parent.
  if (doc != rootDoc) {
    var frame = getFrameElement(doc);
    if (frame) {
      this._unmonitorIntersections(frame.ownerDocument);
    }
  }
};


/**
 * Stops polling for intersection changes.
 * @param {!Document} doc
 * @private
 */
IntersectionObserver.prototype._unmonitorAllIntersections = function() {
  var unsubscribes = this._monitoringUnsubscribes.slice(0);
  this._monitoringDocuments.length = 0;
  this._monitoringUnsubscribes.length = 0;
  for (var i = 0; i < unsubscribes.length; i++) {
    unsubscribes[i]();
  }
};


/**
 * Scans each observation target for intersection changes and adds them
 * to the internal entries queue. If new entries are found, it
 * schedules the callback to be invoked.
 * @private
 */
IntersectionObserver.prototype._checkForIntersections = function() {
  if (!this.root && crossOriginUpdater && !crossOriginRect) {
    // Cross origin monitoring, but no initial data available yet.
    return;
  }

  var rootIsInDom = this._rootIsInDom();
  var rootRect = rootIsInDom ? this._getRootRect() : getEmptyRect();

  this._observationTargets.forEach(function(item) {
    var target = item.element;
    var targetRect = getBoundingClientRect(target);
    var rootContainsTarget = this._rootContainsTarget(target);
    var oldEntry = item.entry;
    var intersectionRect = rootIsInDom && rootContainsTarget &&
        this._computeTargetAndRootIntersection(target, targetRect, rootRect);

    var rootBounds = null;
    if (!this._rootContainsTarget(target)) {
      rootBounds = getEmptyRect();
    } else if (!crossOriginUpdater || this.root) {
      rootBounds = rootRect;
    }

    var newEntry = item.entry = new IntersectionObserverEntry({
      time: now(),
      target: target,
      boundingClientRect: targetRect,
      rootBounds: rootBounds,
      intersectionRect: intersectionRect
    });

    if (!oldEntry) {
      this._queuedEntries.push(newEntry);
    } else if (rootIsInDom && rootContainsTarget) {
      // If the new entry intersection ratio has crossed any of the
      // thresholds, add a new entry.
      if (this._hasCrossedThreshold(oldEntry, newEntry)) {
        this._queuedEntries.push(newEntry);
      }
    } else {
      // If the root is not in the DOM or target is not contained within
      // root but the previous entry for this target had an intersection,
      // add a new record indicating removal.
      if (oldEntry && oldEntry.isIntersecting) {
        this._queuedEntries.push(newEntry);
      }
    }
  }, this);

  if (this._queuedEntries.length) {
    this._callback(this.takeRecords(), this);
  }
};


/**
 * Accepts a target and root rect computes the intersection between then
 * following the algorithm in the spec.
 * TODO(philipwalton): at this time clip-path is not considered.
 * https://w3c.github.io/IntersectionObserver/#calculate-intersection-rect-algo
 * @param {Element} target The target DOM element
 * @param {Object} targetRect The bounding rect of the target.
 * @param {Object} rootRect The bounding rect of the root after being
 *     expanded by the rootMargin value.
 * @return {?Object} The final intersection rect object or undefined if no
 *     intersection is found.
 * @private
 */
IntersectionObserver.prototype._computeTargetAndRootIntersection =
    function(target, targetRect, rootRect) {
  // If the element isn't displayed, an intersection can't happen.
  if (window.getComputedStyle(target).display == 'none') return;

  var intersectionRect = targetRect;
  var parent = getParentNode(target);
  var atRoot = false;

  while (!atRoot && parent) {
    var parentRect = null;
    var parentComputedStyle = parent.nodeType == 1 ?
        window.getComputedStyle(parent) : {};

    // If the parent isn't displayed, an intersection can't happen.
    if (parentComputedStyle.display == 'none') return null;

    if (parent == this.root || parent.nodeType == /* DOCUMENT */ 9) {
      atRoot = true;
      if (parent == this.root || parent == document) {
        if (crossOriginUpdater && !this.root) {
          if (!crossOriginRect ||
              crossOriginRect.width == 0 && crossOriginRect.height == 0) {
            // A 0-size cross-origin intersection means no-intersection.
            parent = null;
            parentRect = null;
            intersectionRect = null;
          } else {
            parentRect = crossOriginRect;
          }
        } else {
          parentRect = rootRect;
        }
      } else {
        // Check if there's a frame that can be navigated to.
        var frame = getParentNode(parent);
        var frameRect = frame && getBoundingClientRect(frame);
        var frameIntersect =
            frame &&
            this._computeTargetAndRootIntersection(frame, frameRect, rootRect);
        if (frameRect && frameIntersect) {
          parent = frame;
          parentRect = convertFromParentRect(frameRect, frameIntersect);
        } else {
          parent = null;
          intersectionRect = null;
        }
      }
    } else {
      // If the element has a non-visible overflow, and it's not the <body>
      // or <html> element, update the intersection rect.
      // Note: <body> and <html> cannot be clipped to a rect that's not also
      // the document rect, so no need to compute a new intersection.
      var doc = parent.ownerDocument;
      if (parent != doc.body &&
          parent != doc.documentElement &&
          parentComputedStyle.overflow != 'visible') {
        parentRect = getBoundingClientRect(parent);
      }
    }

    // If either of the above conditionals set a new parentRect,
    // calculate new intersection data.
    if (parentRect) {
      intersectionRect = computeRectIntersection(parentRect, intersectionRect);
    }
    if (!intersectionRect) break;
    parent = parent && getParentNode(parent);
  }
  return intersectionRect;
};


/**
 * Returns the root rect after being expanded by the rootMargin value.
 * @return {ClientRect} The expanded root rect.
 * @private
 */
IntersectionObserver.prototype._getRootRect = function() {
  var rootRect;
  if (this.root && !isDoc(this.root)) {
    rootRect = getBoundingClientRect(this.root);
  } else {
    // Use <html>/<body> instead of window since scroll bars affect size.
    var doc = isDoc(this.root) ? this.root : document;
    var html = doc.documentElement;
    var body = doc.body;
    rootRect = {
      top: 0,
      left: 0,
      right: html.clientWidth || body.clientWidth,
      width: html.clientWidth || body.clientWidth,
      bottom: html.clientHeight || body.clientHeight,
      height: html.clientHeight || body.clientHeight
    };
  }
  return this._expandRectByRootMargin(rootRect);
};


/**
 * Accepts a rect and expands it by the rootMargin value.
 * @param {DOMRect|ClientRect} rect The rect object to expand.
 * @return {ClientRect} The expanded rect.
 * @private
 */
IntersectionObserver.prototype._expandRectByRootMargin = function(rect) {
  var margins = this._rootMarginValues.map(function(margin, i) {
    return margin.unit == 'px' ? margin.value :
        margin.value * (i % 2 ? rect.width : rect.height) / 100;
  });
  var newRect = {
    top: rect.top - margins[0],
    right: rect.right + margins[1],
    bottom: rect.bottom + margins[2],
    left: rect.left - margins[3]
  };
  newRect.width = newRect.right - newRect.left;
  newRect.height = newRect.bottom - newRect.top;

  return newRect;
};


/**
 * Accepts an old and new entry and returns true if at least one of the
 * threshold values has been crossed.
 * @param {?IntersectionObserverEntry} oldEntry The previous entry for a
 *    particular target element or null if no previous entry exists.
 * @param {IntersectionObserverEntry} newEntry The current entry for a
 *    particular target element.
 * @return {boolean} Returns true if a any threshold has been crossed.
 * @private
 */
IntersectionObserver.prototype._hasCrossedThreshold =
    function(oldEntry, newEntry) {

  // To make comparing easier, an entry that has a ratio of 0
  // but does not actually intersect is given a value of -1
  var oldRatio = oldEntry && oldEntry.isIntersecting ?
      oldEntry.intersectionRatio || 0 : -1;
  var newRatio = newEntry.isIntersecting ?
      newEntry.intersectionRatio || 0 : -1;

  // Ignore unchanged ratios
  if (oldRatio === newRatio) return;

  for (var i = 0; i < this.thresholds.length; i++) {
    var threshold = this.thresholds[i];

    // Return true if an entry matches a threshold or if the new ratio
    // and the old ratio are on the opposite sides of a threshold.
    if (threshold == oldRatio || threshold == newRatio ||
        threshold < oldRatio !== threshold < newRatio) {
      return true;
    }
  }
};


/**
 * Returns whether or not the root element is an element and is in the DOM.
 * @return {boolean} True if the root element is an element and is in the DOM.
 * @private
 */
IntersectionObserver.prototype._rootIsInDom = function() {
  return !this.root || containsDeep(document, this.root);
};


/**
 * Returns whether or not the target element is a child of root.
 * @param {Element} target The target element to check.
 * @return {boolean} True if the target element is a child of root.
 * @private
 */
IntersectionObserver.prototype._rootContainsTarget = function(target) {
  var rootDoc =
    (this.root && (this.root.ownerDocument || this.root)) || document;
  return (
    containsDeep(rootDoc, target) &&
    (!this.root || rootDoc == target.ownerDocument)
  );
};


/**
 * Adds the instance to the global IntersectionObserver registry if it isn't
 * already present.
 * @private
 */
IntersectionObserver.prototype._registerInstance = function() {
  if (registry.indexOf(this) < 0) {
    registry.push(this);
  }
};


/**
 * Removes the instance from the global IntersectionObserver registry.
 * @private
 */
IntersectionObserver.prototype._unregisterInstance = function() {
  var index = registry.indexOf(this);
  if (index != -1) registry.splice(index, 1);
};


/**
 * Returns the result of the performance.now() method or null in browsers
 * that don't support the API.
 * @return {number} The elapsed time since the page was requested.
 */
function now() {
  return window.performance && performance.now && performance.now();
}


/**
 * Throttles a function and delays its execution, so it's only called at most
 * once within a given time period.
 * @param {Function} fn The function to throttle.
 * @param {number} timeout The amount of time that must pass before the
 *     function can be called again.
 * @return {Function} The throttled function.
 */
function throttle(fn, timeout) {
  var timer = null;
  return function () {
    if (!timer) {
      timer = setTimeout(function() {
        fn();
        timer = null;
      }, timeout);
    }
  };
}


/**
 * Adds an event handler to a DOM node ensuring cross-browser compatibility.
 * @param {Node} node The DOM node to add the event handler to.
 * @param {string} event The event name.
 * @param {Function} fn The event handler to add.
 * @param {boolean} opt_useCapture Optionally adds the even to the capture
 *     phase. Note: this only works in modern browsers.
 */
function addEvent(node, event, fn, opt_useCapture) {
  if (typeof node.addEventListener == 'function') {
    node.addEventListener(event, fn, opt_useCapture || false);
  }
  else if (typeof node.attachEvent == 'function') {
    node.attachEvent('on' + event, fn);
  }
}


/**
 * Removes a previously added event handler from a DOM node.
 * @param {Node} node The DOM node to remove the event handler from.
 * @param {string} event The event name.
 * @param {Function} fn The event handler to remove.
 * @param {boolean} opt_useCapture If the event handler was added with this
 *     flag set to true, it should be set to true here in order to remove it.
 */
function removeEvent(node, event, fn, opt_useCapture) {
  if (typeof node.removeEventListener == 'function') {
    node.removeEventListener(event, fn, opt_useCapture || false);
  }
  else if (typeof node.detachEvent == 'function') {
    node.detachEvent('on' + event, fn);
  }
}


/**
 * Returns the intersection between two rect objects.
 * @param {Object} rect1 The first rect.
 * @param {Object} rect2 The second rect.
 * @return {?Object|?ClientRect} The intersection rect or undefined if no
 *     intersection is found.
 */
function computeRectIntersection(rect1, rect2) {
  var top = Math.max(rect1.top, rect2.top);
  var bottom = Math.min(rect1.bottom, rect2.bottom);
  var left = Math.max(rect1.left, rect2.left);
  var right = Math.min(rect1.right, rect2.right);
  var width = right - left;
  var height = bottom - top;

  return (width >= 0 && height >= 0) && {
    top: top,
    bottom: bottom,
    left: left,
    right: right,
    width: width,
    height: height
  } || null;
}


/**
 * Shims the native getBoundingClientRect for compatibility with older IE.
 * @param {Element} el The element whose bounding rect to get.
 * @return {DOMRect|ClientRect} The (possibly shimmed) rect of the element.
 */
function getBoundingClientRect(el) {
  var rect;

  try {
    rect = el.getBoundingClientRect();
  } catch (err) {
    // Ignore Windows 7 IE11 "Unspecified error"
    // https://github.com/w3c/IntersectionObserver/pull/205
  }

  if (!rect) return getEmptyRect();

  // Older IE
  if (!(rect.width && rect.height)) {
    rect = {
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      left: rect.left,
      width: rect.right - rect.left,
      height: rect.bottom - rect.top
    };
  }
  return rect;
}


/**
 * Returns an empty rect object. An empty rect is returned when an element
 * is not in the DOM.
 * @return {ClientRect} The empty rect.
 */
function getEmptyRect() {
  return {
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    width: 0,
    height: 0
  };
}


/**
 * Ensure that the result has all of the necessary fields of the DOMRect.
 * Specifically this ensures that `x` and `y` fields are set.
 *
 * @param {?DOMRect|?ClientRect} rect
 * @return {?DOMRect}
 */
function ensureDOMRect(rect) {
  // A `DOMRect` object has `x` and `y` fields.
  if (!rect || 'x' in rect) {
    return rect;
  }
  // A IE's `ClientRect` type does not have `x` and `y`. The same is the case
  // for internally calculated Rect objects. For the purposes of
  // `IntersectionObserver`, it's sufficient to simply mirror `left` and `top`
  // for these fields.
  return {
    top: rect.top,
    y: rect.top,
    bottom: rect.bottom,
    left: rect.left,
    x: rect.left,
    right: rect.right,
    width: rect.width,
    height: rect.height
  };
}


/**
 * Inverts the intersection and bounding rect from the parent (frame) BCR to
 * the local BCR space.
 * @param {DOMRect|ClientRect} parentBoundingRect The parent's bound client rect.
 * @param {DOMRect|ClientRect} parentIntersectionRect The parent's own intersection rect.
 * @return {ClientRect} The local root bounding rect for the parent's children.
 */
function convertFromParentRect(parentBoundingRect, parentIntersectionRect) {
  var top = parentIntersectionRect.top - parentBoundingRect.top;
  var left = parentIntersectionRect.left - parentBoundingRect.left;
  return {
    top: top,
    left: left,
    height: parentIntersectionRect.height,
    width: parentIntersectionRect.width,
    bottom: top + parentIntersectionRect.height,
    right: left + parentIntersectionRect.width
  };
}


/**
 * Checks to see if a parent element contains a child element (including inside
 * shadow DOM).
 * @param {Node} parent The parent element.
 * @param {Node} child The child element.
 * @return {boolean} True if the parent node contains the child node.
 */
function containsDeep(parent, child) {
  var node = child;
  while (node) {
    if (node == parent) return true;

    node = getParentNode(node);
  }
  return false;
}


/**
 * Gets the parent node of an element or its host element if the parent node
 * is a shadow root.
 * @param {Node} node The node whose parent to get.
 * @return {Node|null} The parent node or null if no parent exists.
 */
function getParentNode(node) {
  var parent = node.parentNode;

  if (node.nodeType == /* DOCUMENT */ 9 && node != document) {
    // If this node is a document node, look for the embedding frame.
    return getFrameElement(node);
  }

  // If the parent has element that is assigned through shadow root slot
  if (parent && parent.assignedSlot) {
    parent = parent.assignedSlot.parentNode
  }

  if (parent && parent.nodeType == 11 && parent.host) {
    // If the parent is a shadow root, return the host element.
    return parent.host;
  }

  return parent;
}

/**
 * Returns true if `node` is a Document.
 * @param {!Node} node
 * @returns {boolean}
 */
function isDoc(node) {
  return node && node.nodeType === 9;
}


// Exposes the constructors globally.
window.IntersectionObserver = IntersectionObserver;
window.IntersectionObserverEntry = IntersectionObserverEntry;

}());

/* ---- Smaller pictures ---------------------------------------------------------------------------
   TOD asks its picture server for 3840x2160 backgrounds. One such picture needs 32 MB when drawn, too much for an old TV.
   The size is part of the address and the server offers every size, so bigger pictures are asked for at most 1280 wide (4 MB).
   Only the size in the address of a picture changes. To keep the originals, set window.TODFIX_KEEP_IMAGES = true first. */
(function (W) {
  var P = W.HTMLImageElement && W.HTMLImageElement.prototype, E = W.Element.prototype, MAX = 1280;
  var src = P && Object.getOwnPropertyDescriptor(P, 'src'), setAttribute = E.setAttribute;
  if (W.TODFIX_KEEP_IMAGES || W.__todfixImages || !src || !src.set || !src.configurable) { return; }
  W.__todfixImages = { changed: 0 };
  function small(url) {
    if (typeof url !== 'string') { return url; }
    return url.replace(/^((?:https?:)?\/\/img\.tod\.tv\/.*\/)(\d{3,5})x(\d{3,5})(\/[^\/]*)$/, function (all, before, w, h, after) {
      if (+w <= MAX) { return all; }
      W.__todfixImages.changed++;
      return before + MAX + 'x' + Math.round(h * MAX / w) + after;
    });
  }
  Object.defineProperty(P, 'src', { configurable: true, enumerable: src.enumerable,
    get: function () { return src.get.call(this); },
    set: function (v) { src.set.call(this, small(v)); } });
  E.setAttribute = function (name, value) {
    return setAttribute.call(this, name, this instanceof W.HTMLImageElement && String(name).toLowerCase() === 'src' ? small(String(value)) : value);
  };
}(window));

/* ---- Flexbox differences of Chrome before 52 ---------------------------------------------------
   The page builds its styles from one-property classes. This part reads those classes as they are added and repairs two cases:
   1. an absolutely placed box in a flex parent ignored "center" and "end" alignment, and was pushed away by the boxes before it
   2. height:100%, min-height:100% and flex-basis:0% did not work inside a stretched flex item
   3. "gap" between flex items does not exist there (Chrome 84), so it becomes a margin
   4. a contained picture kept its natural width, so it was not at the start of its line
   It marks the boxes with data-tf and adds a few rules of its own. It changes nothing in newer browsers. */
(function (W, D) {
  var ver = /Chrome\/(\d+)/.exec(W.navigator.userAgent);
  if (!ver || +ver[1] >= 52 || !W.CSSStyleSheet || !W.MutationObserver) { return; }
  var rules = Object.create(null), P = W.CSSStyleSheet.prototype, insert = P.insertRule, box = D.createElement('i'), queue = [], memo, plans;
  var CSS_TEXT =
    '[data-tf~="xc"]{left:0!important;right:0!important;margin-left:auto!important;margin-right:auto!important}' +
    '[data-tf~="xw"]{width:-webkit-fit-content!important}' +
    '[data-tf~="yc"]{top:0!important;bottom:0!important;margin-top:auto!important;margin-bottom:auto!important}' +
    '[data-tf~="yh"]{height:-webkit-fit-content!important}' +
    '[data-tf~="f0"]{-webkit-flex-basis:0px!important;flex-basis:0px!important}' +
    '[data-tf~="il"]{object-position:0 50%}[data-tf~="ir"]{object-position:100% 50%}' +
    '[data-tf~="mh"]{-webkit-flex-grow:1!important;flex-grow:1!important}' +
    '[data-tf~="ph"]{-webkit-flex:1 1 0!important;flex:1 1 0!important;height:auto!important}';
  var NEED = ['position', 'left', 'right', 'top', 'bottom', 'width', 'height', 'min-height', 'align-self', 'flex-grow', 'flex-basis', 'flex-direction', 'display', 'object-fit', 'margin-left', 'margin-right', 'margin-top', 'margin-bottom'];

  function gap(o, css) {
    var re = /(?:^|;)\s*(gap|row-gap|column-gap)\s*:\s*([\d.]+)px(?:\s+([\d.]+)px)?/g, g;
    while ((g = re.exec(css))) {
      if (g[1] !== 'column-gap') { o.rowGap = g[2]; }
      if (g[1] !== 'row-gap') { o.columnGap = g[3] || g[2]; }
    }
  }
  function gapOf(p, name) {
    var v = parseFloat(p.style[name]) || parseFloat(p.style.gap), c, i;
    if (v) { return v; }
    c = p.classList; for (i = 0; i < c.length; i++) { if (rules[c[i]] && rules[c[i]][name]) { return +rules[c[i]][name]; } }
    return 0;
  }
  P.insertRule = function (text, index) {
    var m = /^\s*\.([\w-]+)\s*\{([^{}]*)\}\s*$/.exec(text), i, v, o;
    if (m) {
      box.style.cssText = m[2]; o = rules[m[1]] || (rules[m[1]] = {});
      gap(o, m[2]);
      for (i = 0; i < NEED.length; i++) { v = box.style.getPropertyValue(NEED[i]); if (v) { o[NEED[i]] = v; } }
    }
    return insert.call(this, text, index === undefined ? 0 : index);
  };

  function val(e, prop) {
    var v = e.style.getPropertyValue(prop), c, i, r;
    if (v) { return v; }
    c = e.classList;
    for (i = c.length - 1; i >= 0; i--) { r = rules[c[i]]; if (r && r[prop] && c[i].indexOf('css-') !== 0) { return r[prop]; } }
    return '';
  }
  function auto(e, prop) { var v = val(e, prop); return !v || v === 'auto'; }
  function pick(v) { return v === 'center' || v === 'space-around' ? 'c' : v === 'flex-end' || v === 'end' ? 'e' : 's'; }
  function rule(name, css) { if (!made[name] && sheet) { made[name] = true; insert.call(sheet, '[data-tf~="' + name + '"]{' + css + '!important}', 0); } return name; }
  /* which line does each item of a wrapping row land on when the gaps are counted */
  function lines(p, ps, gx) {
    var plan = plans.get(p), x = 0, line = 0, k = p.children, i, w, room;
    if (plan) { return plan; }
    plan = new W.Map(); plans.set(p, plan); room = p.clientWidth - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight) + 0.5;
    for (i = 0; i < k.length; i++) {
      if (!k[i].style || val(k[i], 'position') === 'absolute' || val(k[i], 'display') === 'none') { continue; }
      w = k[i].offsetWidth + (parseFloat(val(k[i], 'margin-left')) || 0) + (parseFloat(val(k[i], 'margin-right')) || 0);
      if (x && x + gx + w > room) { line++; x = 0; }
      plan.set(k[i], { line: line, first: !x }); x += (x ? gx : 0) + w;
    }
    return plan;
  }
  function space(e, p, marks) {
    var gx = gapOf(p, 'columnGap'), gy = gapOf(p, 'rowGap'), ps, row, side, n, prev = e.previousElementSibling;
    if (!gx && !gy) { return; }
    ps = W.getComputedStyle(p); if (ps.display !== 'flex' && ps.display !== 'inline-flex') { return; }
    row = ps.flexDirection.indexOf('row') === 0;
    function add(where, by) { if (by) { n = Math.round(((parseFloat(val(e, 'margin-' + where)) || 0) + by) * 10) / 10; marks.push(rule('g' + where.charAt(0) + String(n).replace('.', '_').replace('-', 'n'), 'margin-' + where + ':' + n + 'px')); } }
    side = (ps.flexDirection === 'row-reverse') !== (ps.direction === 'rtl') ? 'right' : 'left';
    if (row && ps.flexWrap !== 'nowrap') { n = lines(p, ps, gx).get(e); if (n) { if (!n.first) { add(side, gx); } if (n.line) { add('top', gy); } } return; }
    while (prev && (val(prev, 'position') === 'absolute' || val(prev, 'display') === 'none')) { prev = prev.previousElementSibling; }
    if (!prev) { return; }
    side = row ? side : ps.flexDirection === 'column-reverse' ? 'bottom' : 'top';
    add(side, row ? gx : gy);
  }
  var made = {}, sheet = null;
  function place(axis, how, pad) {
    var n = Math.round(parseFloat(pad) || 0), name = axis + how + (how === 'c' ? '' : n);
    return how === 'c' ? name : rule(name, (axis === 'x' ? (how === 's' ? 'left' : 'right') : (how === 's' ? 'top' : 'bottom')) + ':' + n + 'px');
  }

  function column(p) { var d = val(p, 'flex-direction'); if (!d) { d = /(^| )css-/.test(p.className) ? 'column' : W.getComputedStyle(p).flexDirection; } return d.indexOf('column') === 0; }
  /* is the height of this box known without looking at its content, by today's rules? */
  function definite(e) {
    var known = memo.get(e), h, p = e.parentElement, pos;
    if (known !== undefined) { return known; }
    if (!p || e === D.body || e.id === 'root') { return true; }
    h = val(e, 'height'); pos = val(e, 'position');
    if (h && h !== 'auto') { known = /%$/.test(h) ? definite(p) : true; }
    else if (pos === 'absolute' || pos === 'fixed') { known = !auto(e, 'top') && !auto(e, 'bottom'); }
    else if (p.id === 'root') { known = true; }
    else if (column(p)) { known = +val(e, 'flex-grow') > 0 && definite(p); }
    else { h = val(e, 'align-self'); known = (!h || h === 'auto' || h === 'stretch') && W.getComputedStyle(p).alignItems === 'stretch' && definite(p); }
    memo.set(e, known);
    return known;
  }

  function repair(e) {
    var p = e.parentElement, marks = [], ps, row, rev, rtl, main, self, x, y, a, b, h;
    if (!p || !e.style) { return; }
    if (val(e, 'position') === 'absolute') {
      a = auto(e, 'left') && auto(e, 'right'); b = auto(e, 'top') && auto(e, 'bottom');
      if (a || b) {
        ps = W.getComputedStyle(p);
        if ((ps.display === 'flex' || ps.display === 'inline-flex') && ps.position !== 'static') {
          row = ps.flexDirection.indexOf('row') === 0; rev = ps.flexDirection.indexOf('reverse') > 0; rtl = ps.direction === 'rtl';
          self = val(e, 'align-self'); if (!self || self === 'auto') { self = ps.alignItems; }
          main = pick(ps.justifyContent); if (rev && main !== 'c') { main = main === 'e' ? 's' : 'e'; }
          x = row ? main : pick(self) === 's' ? '' : pick(self); y = row ? (pick(self) === 's' ? '' : pick(self)) : main;
          if (rtl && x && x !== 'c') { x = x === 's' ? 'e' : 's'; }
          if (a && x) { marks.push(place('x', x, x === 's' ? ps.paddingLeft : ps.paddingRight)); if (x === 'c' && auto(e, 'width')) { marks.push('xw'); } }
          if (b && y) { marks.push(place('y', y, y === 's' ? ps.paddingTop : ps.paddingBottom)); if (y === 'c' && auto(e, 'height')) { marks.push('yh'); } }
        }
      }
    } else {
      space(e, p, marks);
      if (e.tagName === 'IMG' && val(e, 'object-fit') === 'contain' && val(e, 'align-self') === 'flex-start') { marks.push(W.getComputedStyle(p).direction === 'rtl' ? 'ir' : 'il'); }
      h = val(e, 'min-height'); x = val(e, 'height');
      if (val(e, 'flex-basis') === '0%' && column(p) && definite(p)) { marks.push('f0'); }
      if ((/%$/.test(h) || /%$/.test(x)) && auto(p, 'height') && val(p, 'position') !== 'absolute' && definite(p) && column(p)) {
        if (h === '100%') { marks.push('mh'); } else if (x === '100%') { marks.push('ph'); }
      }
    }
    h = marks.join(' ');
    if (h !== (e.getAttribute('data-tf') || '')) { if (h) { e.setAttribute('data-tf', h); } else { e.removeAttribute('data-tf'); } }
  }

  function run() {
    var list = queue, i, j, all, kids; queue = []; memo = new W.WeakMap(); plans = new W.WeakMap();
    for (i = 0; i < list.length; i++) {
      if (!list[i].parentNode) { continue; }
      repair(list[i]);
      if (list[i].__tfDeep) { list[i].__tfDeep = false; all = list[i].getElementsByTagName('*'); for (j = 0; j < all.length; j++) { repair(all[j]); } }
      else { kids = list[i].children; for (j = 0; kids && j < kids.length; j++) { repair(kids[j]); } }
    }
  }
  function begin() {
    var s = D.createElement('style'); s.id = 'todfix-layout'; s.textContent = CSS_TEXT; (D.head || D.documentElement).appendChild(s); sheet = s.sheet;
    new W.MutationObserver(function (list) {
      var i, j, n;
      for (i = 0; i < list.length; i++) {
        if (list[i].type === 'childList') {
          n = list[i].target; if (n.style && n.children.length > 1 && (gapOf(n, 'rowGap') || gapOf(n, 'columnGap')) && queue.indexOf(n) === -1) { queue.push(n); }
          for (j = 0; j < list[i].addedNodes.length; j++) { n = list[i].addedNodes[j]; if (n.nodeType === 1) { n.__tfDeep = true; queue.push(n); } }
        } else if (queue.indexOf(list[i].target) === -1) { queue.push(list[i].target); }
      }
      if (queue.length) { run(); }
    }).observe(D.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  }
  if (D.documentElement && D.head) { begin(); } else {
    var w = new W.MutationObserver(function () { if (D.documentElement && D.head) { w.disconnect(); begin(); } }); w.observe(D, { childList: true, subtree: true });
  }
}(window, document));

/* ---- Platform name ----------------------------------------------------------------------------
   PLAIN STATEMENT: this changes navigator.userAgent for this page only, and only when the browser's own name does not say VIDAA.
   The TV is a Toshiba VIDAA TV, but its web browser does not say so, and the TOD page picks its VIDAA mode by that word.
   The request headers that the browser sends are not changed. To leave the name alone, set window.TODFIX_KEEP_UA = true
   before this script, or add ?keepua to the address of this script. */
(function (W) {
  var ua = W.navigator.userAgent;
  if (W.TODFIX_KEEP_UA || /vidaa/i.test(ua)) { return; }
  try { Object.defineProperty(W.navigator, 'userAgent', { configurable: true, get: function () { return ua + ' VIDAA'; } }); } catch (e) {}
}(window));

/* ---- Remote control in a TV browser that only has a mouse pointer -------------------------------
   Some TV browsers move a pointer with the arrow buttons and click with OK, and send no keys to the page.
   TOD only understands keys. So a pointer movement becomes one arrow key, a held button repeats it, and a click becomes OK.
   As soon as real arrow keys arrive (in an installed app, for example) this part switches itself off.
   To leave the mouse alone, set window.TODFIX_KEEP_MOUSE = true before this script. */
(function (W, D) {
  if (W.TODFIX_KEEP_MOUSE || W.__todfixRemote) { return; }
  var NAMES = { 13: 'Enter', 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' };
  var state = W.__todfixRemote = { keys: false, sent: 0 }, x0 = null, y0 = null, last = 0, sentAt = 0, sentThisPress = false, ax = 0, ay = 0;

  function fire(type, code) {
    var e = D.createEvent('Event'), values = { keyCode: code, which: code, key: NAMES[code], code: NAMES[code], repeat: false }, n;
    e.initEvent(type, true, true);
    for (n in values) { Object.defineProperty(e, n, { value: values[n] }); }
    (D.activeElement || D.body || D.documentElement).dispatchEvent(e);
  }
  function press(code) { state.sent++; fire('keydown', code); setTimeout(function () { fire('keyup', code); }, 40); }

  W.addEventListener('keydown', function (e) {
    if (e.isTrusted && e.keyCode >= 37 && e.keyCode <= 40) { state.keys = true; }
  }, true);

  W.addEventListener('mousemove', function (e) {
    var now = Date.now(), locked = !!D.pointerLockElement, dx, dy;
    if (!e.isTrusted || state.keys) { return; }
    if (x0 === null && !locked) { x0 = e.screenX; y0 = e.screenY; last = now; return; }
    dx = locked ? e.movementX : e.screenX - x0;
    dy = locked ? e.movementY : e.screenY - y0;
    x0 = e.screenX; y0 = e.screenY;
    if (!dx && !dy) { return; }
    if (now - last > 260) { ax = ay = 0; sentThisPress = false; }
    last = now;
    ax += dx; ay += dy;
    if (Math.abs(ax) < 3 && Math.abs(ay) < 3) { return; }
    if (sentThisPress && now - sentAt < 420) { return; }
    press(Math.abs(ax) > Math.abs(ay) ? (ax > 0 ? 39 : 37) : (ay > 0 ? 40 : 38));
    sentThisPress = true; sentAt = now; ax = ay = 0;
  }, true);

  ['mousedown', 'mouseup', 'click'].forEach(function (type) {
    W.addEventListener(type, function (e) {
      if (!e.isTrusted || state.keys) { return; }
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type !== 'click') { return; }
      press(13);
      /* hides the pointer and lets it move without reaching the screen edge, where the browser allows it */
      try { if (!D.pointerLockElement && D.documentElement.requestPointerLock) { D.documentElement.requestPointerLock(); } } catch (err) {}
    }, true);
  });

  function hide() {
    var s = D.createElement('style');
    s.textContent = '*{cursor:none !important}';
    (D.head || D.documentElement).appendChild(s);
  }
  if (D.head || D.documentElement) { hide(); } else { D.addEventListener('DOMContentLoaded', hide); }
}(window, document));

/* ---- All parts are in place: start TOD again if it had crashed, and record when there is no outer page that does it ---- */
function record() { if (!inFrame() && state.mode !== 'shell') { box = state.box = safeBox(function () { return W; }, false); box.attach(W); } }
if (D.readyState === 'loading') {
  state.mode = 'early';
  /* the last official script has already run (and crashed) although the page is still loading */
  if (W.webpackJsonpweb && official().length > 1 && W.webpackJsonpweb.length >= official().length - 1) { D.addEventListener('DOMContentLoaded', function () { check(); record(); }); } else { record(); }
} else { check(); record(); }

}());
