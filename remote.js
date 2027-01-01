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
