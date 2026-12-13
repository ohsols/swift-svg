// Writes the home-page name out by hand, the way Achroma writes its logo: a pen stroke inside an SVG mask
// reveals the solid cursive letters as it moves. Runs once on load when Home is showing (intro.js calls it as the swallow lands).

(() => {
  const PEN = {"w":0.168,"strokes":[[[0.0625,-0.0775],[0.0575,-0.0675],[0.0575,-0.045],[0.0675,-0.035],[0.1025,-0.025],[0.1375,-0.025],[0.21,-0.04],[0.26,-0.0625],[0.285,-0.0825],[0.295,-0.115],[0.295,-0.13],[0.29,-0.145],[0.2775,-0.1575],[0.21,-0.18],[0.1175,-0.2025],[0.1025,-0.2175],[0.1,-0.24],[0.1075,-0.27],[0.1425,-0.305],[0.1925,-0.3375],[0.2475,-0.3625],[0.275,-0.37],[0.3575,-0.3775]],[[0.355,-0.3775],[0.36,-0.3725],[0.3575,-0.355]],[[0.4375,-0.04],[0.4525,-0.125],[0.5075,-0.2275],[0.5225,-0.2925],[0.52,-0.2975],[0.505,-0.2975],[0.4725,-0.2875]],[[0.5225,-0.295],[0.5725,-0.355]],[[0.44,-0.0475],[0.4525,-0.045],[0.505,-0.06],[0.585,-0.14],[0.585,-0.145],[0.6125,-0.175],[0.6575,-0.19],[0.68,-0.22],[0.7475,-0.335],[0.765,-0.355],[0.775,-0.36]],[[0.66,-0.1925],[0.6625,-0.1825],[0.635,-0.155],[0.64,-0.1525]],[[0.6625,-0.1825],[0.6675,-0.17],[0.655,-0.0975],[0.6525,-0.05],[0.6625,-0.0425],[0.6775,-0.0425],[0.7275,-0.0575],[0.805,-0.13],[0.8725,-0.215],[0.9275,-0.3075],[0.94,-0.37],[0.945,-0.3775]],[[1.1175,-0.355],[1.0725,-0.2975],[1.0625,-0.25],[1.0075,-0.16],[0.9825,-0.11],[0.975,-0.0625],[0.9825,-0.0375],[0.995,-0.0275],[1.0125,-0.0225],[1.0325,-0.0225],[1.1375,-0.0425],[1.18,-0.0925],[1.1925,-0.15],[1.205,-0.17],[1.225,-0.19],[1.275,-0.2025],[1.285,-0.21],[1.2975,-0.2725],[1.315,-0.3025],[1.5325,-0.6475],[1.565,-0.69],[1.595,-0.7125]],[[1.2825,-0.2075],[1.295,-0.2025],[1.37,-0.2],[1.385,-0.2175],[1.45,-0.23],[1.485,-0.2275]],[[1.3675,-0.2],[1.375,-0.1875],[1.39,-0.1175],[1.3775,-0.06],[1.355,-0.015],[1.315,0.045],[1.2625,0.105],[1.185,0.1825],[1.1325,0.225],[1.105,0.24],[1.06,0.25],[1.0425,0.2475],[1.0375,0.235],[1.0475,0.1675],[1.0825,0.095],[1.125,0.0225],[1.1375,-0.0375]],[[1.5925,-0.465],[1.655,-0.485],[1.7325,-0.4875],[1.7425,-0.4925],[1.7725,-0.4925],[1.79,-0.4975],[1.795,-0.5025],[1.81,-0.565],[1.84,-0.605],[1.8575,-0.6125]],[[1.7925,-0.5],[1.7975,-0.495],[1.8675,-0.5],[1.9,-0.4925]],[[1.725,-0.4875],[1.7275,-0.4775],[1.7125,-0.4175],[1.6225,-0.265],[1.5675,-0.155],[1.5575,-0.125],[1.55,-0.0725],[1.5575,-0.0425],[1.5775,-0.0275],[1.6075,-0.025],[1.6425,-0.0325],[1.7175,-0.0825],[1.75,-0.1175],[1.755,-0.14]],[[1.1975,-0.49],[1.235,-0.53]]]};
  const h1 = document.querySelector('.wordmark');
  if (!h1) return;
  let ran = false;

  async function write() {
    if (ran || window.swiftReduceMotion?.()) return; ran = true;
    try { await document.fonts?.load(getComputedStyle(h1).fontSize + ' Yellowtail'); } catch {}
    const node = h1.firstChild; if (!node || node.nodeType !== 3) return;
    const range = document.createRange(); range.selectNodeContents(node);
    const box = range.getBoundingClientRect(); const host = h1.getBoundingClientRect();
    if (!box.width) return;
    const cs = getComputedStyle(h1);
    // Where the letters sit: the text box's top plus the font's ascent.
    const ctx = document.createElement('canvas').getContext('2d'); ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const m = ctx.measureText(node.data);
    const ascent = m.fontBoundingBoxAscent ?? parseFloat(cs.fontSize) * 0.9;

    // Same technique as Achroma: a pen stroke inside a mask is drawn along the letters, and the solid,
    // filled name shows through wherever the pen has been, so the ink appears in writing order.
    // Same technique as Achroma: thick pen strokes inside an SVG mask are drawn one after another along the
    // middle of each letter, and the solid name shows through wherever the pen has been.
    // PEN was traced once from the Yellowtail letters of "swift" (in em units, from the baseline).
    const NS = 'http://www.w3.org/2000/svg';
    const mk = (tag, attrs = {}) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); return n; };
    const fs = parseFloat(cs.fontSize);
    const svg = mk('svg', { class: 'wm-pen', 'aria-hidden': 'true' });
    svg.style.cssText = `position:absolute;left:${box.left - host.left}px;top:${box.top - host.top}px;width:${box.width + fs * 0.3}px;height:${box.height + fs * 0.4}px;overflow:visible;pointer-events:none`;
    const id = 'wm-mask-' + Math.random().toString(36).slice(2);
    const mask = mk('mask', { id, maskUnits: 'userSpaceOnUse', x: -fs, y: -fs, width: box.width + fs * 3, height: box.height + fs * 3 });
    const paths = PEN.strokes.map((pts) => {
      const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${(x * fs).toFixed(1)} ${(ascent + y * fs).toFixed(1)}`).join(' ');
      const p = mk('path', { d, fill: 'none', stroke: '#fff', 'stroke-width': (PEN.w * fs).toFixed(1), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
      mask.append(p); return p;
    });
    const defs = mk('defs'); defs.append(mask);
    const ink = mk('text', { x: 0, y: ascent, mask: `url(#${id})` }); ink.textContent = node.data;
    ink.style.cssText = `font:${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily};fill:${cs.color}`;
    svg.append(defs, ink);
    if (cs.position === 'static') h1.style.position = 'relative';
    h1.classList.add('wm-writing'); h1.append(svg);

    // One stroke after another at a steady pen speed, like Achroma's per-stroke delay and duration.
    const lens = paths.map((p) => p.getTotalLength() + 2);
    const total = lens.reduce((x, y) => x + y, 0), TIME = 1700;
    let t = 0;
    const anims = paths.map((p, i) => {
      const L = lens[i], dur = Math.max(40, (L / total) * TIME);
      p.style.strokeDasharray = L; p.style.strokeDashoffset = L;
      const an = p.animate([{ strokeDashoffset: L }, { strokeDashoffset: 0 }], { duration: dur, delay: t, easing: 'linear', fill: 'forwards' });
      t += dur; return an;
    });
    await Promise.all(anims.map((an) => an.finished.catch(() => {})));
    h1.classList.add('wm-fill');
    await new Promise((r) => setTimeout(r, 250));
    svg.remove(); h1.classList.remove('wm-writing', 'wm-fill');
  }
  window.swiftWriteName = write;

  // Only ever on Home. On load, wait until the page swift reopens is known; if it's another page,
  // write the name the first time you come to Home instead.
  const onHome = () => { const v = document.body.dataset.view; const home = document.querySelector('.view[data-view="home"]'); return (v ? v === 'home' : true) && home && !home.hidden; };
  addEventListener('load', () => setTimeout(() => {
    if (!document.body.classList.contains('home-intro') && onHome()) write();
  }, 350));
  document.addEventListener('viewchange', (e) => { if (e.detail === 'home' && !ran) setTimeout(() => { if (onHome()) write(); }, 250); });
})();
