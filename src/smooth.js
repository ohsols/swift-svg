// Smooth scrolling for mouse wheels. A wheel moves in steps (100px a notch); this glides each notch with an
// easing instead, in whatever box is under the pointer (pages, chat, lists, menus). Trackpads and touch
// already scroll smoothly and are left alone, as are zoom (Ctrl+wheel), sideways scrolling, text boxes,
// and anything another script already handles. "Reduce motion" in Settings turns it off.

(() => {
  const EASE = 0.16;          // share of the remaining distance covered per 60Hz frame
  const LINE = 40;            // px per "line" when the wheel reports lines (Firefox)
  const anim = new Map();     // element -> { to, from, last, raf }

  const off = () => document.documentElement.classList.contains('reduce-motion');
  // a mouse wheel: whole notches (lines or pages), or big round pixel steps; trackpads send small fractional ones
  const isWheel = (e) => e.deltaMode !== 0 || (Number.isInteger(e.deltaY) && Math.abs(e.deltaY) >= 60);
  const root = () => document.scrollingElement || document.documentElement;

  function canScroll(el, dy) {
    const max = el.scrollHeight - el.clientHeight;
    if (max < 1) return false;
    const cur = anim.get(el)?.to ?? el.scrollTop;
    return dy > 0 ? cur < max - 0.5 : cur > 0.5;
  }
  function scrollable(el) {
    if (el === root()) return true;
    const oy = getComputedStyle(el).overflowY;
    return (oy === 'auto' || oy === 'scroll' || oy === 'overlay') && el.scrollHeight > el.clientHeight + 1;
  }
  // the box this wheel turn would move, or null to let the browser do it
  function target(start, dy) {
    for (let el = start; el && el.nodeType === 1; el = el.parentElement) {
      if (el.matches('textarea, select, input, iframe, [contenteditable=""], [contenteditable=true], [data-no-smooth], .leaflet-container, canvas')) return null;
      if (!scrollable(el)) continue;
      if (canScroll(el, dy)) return el;
      // at its end: the browser hands the scroll to the box around it, unless this one keeps it
      if (getComputedStyle(el).overscrollBehaviorY !== 'auto') return null;
    }
    const r = root();
    return canScroll(r, dy) ? r : null;
  }

  function step(el) {
    const a = anim.get(el); if (!a) return;
    const now = performance.now(), dt = Math.min(64, now - a.last); a.last = now;
    // something else moved it (scrollbar, keys, a "jump to message"): stop and let that win
    if (Math.abs(el.scrollTop - a.at) > 3) { anim.delete(el); return; }
    const k = 1 - Math.pow(1 - EASE, dt / 16.67);
    const left = a.to - el.scrollTop;
    if (Math.abs(left) < 0.6) { el.scrollTop = a.to; anim.delete(el); return; }
    // at least a whole pixel each frame: boxes round to whole pixels, so smaller steps would stall short of the end
    let move = left * k; if (Math.abs(move) < 1) move = Math.sign(left) * Math.min(1, Math.abs(left));
    const before = el.scrollTop;
    el.scrollTop = before + move;
    a.at = el.scrollTop;
    // the box couldn't move (it reached its end): stop
    if (Math.abs(a.at - before) < 0.01) { anim.delete(el); return; }
    a.raf = requestAnimationFrame(() => step(el));
  }

  addEventListener('wheel', (e) => {
    if (e.defaultPrevented || e.ctrlKey || off() || !isWheel(e) || Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) return;
    const dy = e.deltaY * (e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? innerHeight * 0.9 : 1);
    const el = target(e.target, dy); if (!el) return;
    e.preventDefault();
    const max = el.scrollHeight - el.clientHeight;
    const a = anim.get(el);
    const base = a ? a.to : el.scrollTop;
    const to = Math.max(0, Math.min(max, base + dy));
    if (a) { a.to = to; return; }
    const st = { to, at: el.scrollTop, last: performance.now(), raf: 0 };
    anim.set(el, st);
    st.raf = requestAnimationFrame(() => step(el));
  }, { passive: false });

  // anything that jumps a box on purpose (scrollTo, scrollIntoView) cancels the glide there
  addEventListener('keydown', () => anim.clear(), true);
  addEventListener('pointerdown', () => anim.clear(), true);
})();
