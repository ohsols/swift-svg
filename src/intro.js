// The home-page moment: a swallow flies in, loops once above the page and lands beside the name, which is
// then written out behind it. A thin contrail follows the bird and fades. Plays on every load
// that opens on Home; skipped with reduced motion or without CSS motion paths.

(() => {
  const mark = document.querySelector('.hero-mark');
  const home = document.querySelector('.view[data-view="home"]');
  const body = document.body;
  const done = () => body.classList.remove('home-intro');
  if (!mark || !home || home.hidden) return;
  // swift reopens the last page you were on; if that isn't Home, don't play here (wordmark.js writes the name when you get there).
  let saved = null; try { saved = localStorage.getItem('swift-last-view'); } catch {}
  if (saved && saved !== 'home' && location.hash !== '#dial') return;
  if (window.swiftReduceMotion?.()) return;
  if (!CSS.supports('offset-path', 'path("M0 0L1 1")')) return;

  body.classList.add('home-intro');

  // Wait for the name's font, so the landing spot is where the bird will really sit.
  const ready = document.fonts?.ready || Promise.resolve();
  Promise.race([ready, new Promise((r) => setTimeout(r, 1200))]).then(fly);

  function fly() {
    const r = mark.getBoundingClientRect();
    const W = innerWidth, H = innerHeight;
    if (!r.width) return done();
    const ex = r.left + r.width / 2, ey = r.top + r.height * 0.55;

    // Enter low on the left, climb past the landing spot, loop over the top, come down and level out.
    const f = (n) => n.toFixed(1);
    const d = [
      `M ${f(-0.12 * W)} ${f(ey + 0.34 * H)}`,
      `C ${f(0.06 * W)} ${f(ey + 0.36 * H)} ${f(ex - 0.02 * W)} ${f(ey + 0.12 * H)} ${f(ex + 0.05 * W)} ${f(ey - 0.16 * H)}`,
      `C ${f(ex + 0.10 * W)} ${f(ey - 0.33 * H)} ${f(ex - 0.20 * W)} ${f(ey - 0.37 * H)} ${f(ex - 0.17 * W)} ${f(ey - 0.17 * H)}`,
      `C ${f(ex - 0.15 * W)} ${f(ey - 0.01 * H)} ${f(ex - 0.09 * W)} ${f(ey + 0.03 * H)} ${f(ex)} ${f(ey)}`,
    ].join(' ');

    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'flight');
    svg.setAttribute('width', W); svg.setAttribute('height', H);
    const trails = [
      { len: 320, w: 1.5, o: 0.16 },
      { len: 170, w: 2, o: 0.32 },
      { len: 70, w: 2.5, o: 0.55 },
    ].map((t) => {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('stroke', '#c9d4ff');
      p.setAttribute('stroke-width', t.w);
      p.setAttribute('stroke-opacity', t.o);
      svg.append(p);
      return { ...t, p };
    });
    body.append(svg);
    const L = trails[0].p.getTotalLength();

    const flier = document.createElement('div');
    flier.className = 'flier';
    flier.style.offsetPath = `path("${d}")`;
    flier.style.width = `${r.width}px`;
    flier.style.height = `${r.height}px`;
    flier.innerHTML = mark.innerHTML;
    const inner = flier.querySelector('svg');
    inner.style.width = '100%'; inner.style.height = '100%';
    body.append(flier);

    const DUR = 2100;
    const EASE = 'cubic-bezier(.35, .1, .2, 1)';
    const move = flier.animate([{ offsetDistance: '0%' }, { offsetDistance: '100%' }], { duration: DUR, easing: EASE, fill: 'forwards' });
    for (const t of trails) {
      t.p.setAttribute('stroke-dasharray', `${t.len} ${L + t.len}`);
      t.p.animate([{ strokeDashoffset: t.len }, { strokeDashoffset: t.len - L }], { duration: DUR, easing: EASE, fill: 'forwards' });
    }

    setTimeout(() => flier.classList.add('glide'), DUR * 0.72);       // wings still for the last glide
    setTimeout(() => { body.classList.add('home-writing'); window.swiftWriteName?.(); }, DUR * 0.8);  // the name starts as the bird comes in
    move.finished.then(() => {
      mark.classList.add('landed');
      done();
      flier.remove();
      svg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 600, fill: 'forwards' }).finished.then(() => svg.remove());
      setTimeout(() => body.classList.remove('home-writing'), 1300);
    });
  }
})();
