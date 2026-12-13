lucide.createIcons();

const btn = document.getElementById('menu-btn');
const dial = document.getElementById('dial');
const items = [...dial.querySelectorAll('.dial-item')];
const N = items.length;

// Icons ride a circle centred on the Swift button. The one at 3 o'clock is the front.
const CX = 44;           // circle centre x = button centre
const R = 100;           // radius
const STEP = 33;         // degrees between icons
const HALF = (N * STEP) / 2;     // past this they wrap round, so it spins forever
const SHOW = 60, FADE = 22;      // fully visible within ±SHOW°, gone by ±(SHOW+FADE)°

// ---- springs: `rot` chases `target` (spin), `spread` chases `want` (open/close) ----
let rot = 0, vel = 0, target = 0;
let spread = 0, sVel = 0, want = 0;
let raf = null, last = 0;
const K = 170, C = 20, SK = 260, SC = 24;

const wrap = (a) => ((((a + HALF) % (2 * HALF)) + 2 * HALF) % (2 * HALF)) - HALF;
const snap = (a) => Math.round(a / STEP) * STEP;
const frontIndex = () => ((Math.round(-target / STEP) % N) + N) % N;

function render() {
  const ft = frontIndex();
  const open01 = Math.max(0, Math.min(1, spread));
  items.forEach((el, i) => {
    const a = wrap(i * STEP + rot) * Math.min(1, 0.4 + 0.6 * spread); // fans out from the button
    const ad = Math.abs(a);
    const r = (a * Math.PI) / 180;
    const x = CX + R * spread * Math.cos(r);
    const y = R * spread * Math.sin(r);
    const t = Math.max(0, 1 - ad / STEP);
    const s = 1 + 0.55 * t * t * (3 - 2 * t);
    const o = Math.max(0, Math.min(1, 1 - (ad - SHOW) / FADE)) * open01;
    el.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) rotate(${a.toFixed(2)}deg)`; // tilts with the dial, like marks on a real one
    el.style.setProperty('--s', s.toFixed(3));
    el.style.opacity = o.toFixed(3);
    el.style.visibility = o > 0.3 ? '' : 'hidden'; // faded ones can't be clicked
    el.tabIndex = -1;
    el.classList.toggle('sel', i === ft);
  });
}

function tick(now) {
  const dt = Math.min((now - last) / 1000 || 0.016, 0.034);
  last = now;
  vel += (-K * (rot - target) - C * vel) * dt;   rot += vel * dt;
  sVel += (-SK * (spread - want) - SC * sVel) * dt; spread += sVel * dt;
  render();
  const still = Math.abs(rot - target) < 0.01 && Math.abs(vel) < 0.05 && Math.abs(spread - want) < 0.001 && Math.abs(sVel) < 0.01;
  if (still) { rot = target; vel = 0; spread = want; sVel = 0; render(); raf = null; }
  else raf = requestAnimationFrame(tick);
}
function wake() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } }

let open = false;
function setOpen(v) {
  open = v;
  want = v ? 1 : 0;
  dial.classList.toggle('open', v);
  document.body.classList.toggle('dial-open', v);
  dial.setAttribute('aria-hidden', String(!v));
  btn.setAttribute('aria-expanded', String(v));
  wake();
}
window.swiftDial = { open: () => setOpen(true), close: () => setOpen(false), isOpen: () => open };

// ---- views: a nav entry with a matching section swaps it into main ----
const views = Object.fromEntries(
  [...document.querySelectorAll('.view')].map((v) => [v.dataset.view, v]),
);
const address = document.querySelector('.urlbar input');
const ADDRESS = { admin: 'swift://admin', home: '', games: 'swift://games', movies: 'swift://movies', chat: 'swift://chat', ai: 'swift://ai', rbx: 'swift://roblox', plus: 'swift://plus', settings: 'swift://settings', music: 'swift://music' };

function showView(name) {
  const view = views[name];
  if (!view) return;
  for (const [n, v] of Object.entries(views)) v.hidden = n !== name;
  document.body.dataset.view = name;
  if (address) address.value = ADDRESS[name] ?? '';
  dial.querySelector('.dial-item.active')?.classList.remove('active');
  items.find((el) => (el.dataset.view || el.dataset.name.toLowerCase()) === name)?.classList.add('active');
  if (name !== 'notfound') try { localStorage.setItem(LAST_VIEW_KEY, name); } catch { /* storage blocked */ }
  document.dispatchEvent(new CustomEvent('viewchange', { detail: name }));
}

// ---- reopen the page you were on last time (and, in the browser, the site you had open) ----
const LAST_VIEW_KEY = 'swift-last-view';
const LAST_URL_KEY = 'swift-last-url';
window.addEventListener('DOMContentLoaded', () => {
  if (location.hash === '#dial') return;
  let name = null, url = null;
  try { name = localStorage.getItem(LAST_VIEW_KEY); url = localStorage.getItem(LAST_URL_KEY); } catch { return; }
  if (!name || name === 'home' || !views[name]) return;
  if (name === 'browse') { if (url && window.swiftBrowse) window.swiftBrowse(url); return; }
  showView(name);
});

function activate(el) {
  // Website shortcuts open inside swift+'s own browser (the proxy), not in a new tab.
  if (el.tagName === 'A') { if (window.swiftBrowse) window.swiftBrowse(el.href); else window.open(el.href, '_blank', 'noopener'); }
  else {
    const name = el.dataset.view || el.dataset.name.toLowerCase();
    if (views[name]) { // entries without a page yet (Settings) just close the dial
      dial.querySelector('.dial-item.active')?.classList.remove('active');
      el.classList.add('active');
      showView(name);
    }
  }
  setTimeout(() => setOpen(false), 260); // let it spin to the front first
}

// Spin to item i the short way round.
function spinTo(i) {
  let d = i - frontIndex();
  if (d > N / 2) d -= N;
  if (d < -N / 2) d += N;
  nudge(d);
}

function nudge(n) { target = snap(target) - n * STEP; wake(); }

btn.addEventListener('click', (e) => { e.stopPropagation(); setOpen(!open); });

// ---- scroll spins it a notch per wheel click (trackpads spin freely, then settle) ----
let snapTimer = null;
function onWheel(e) {
  if (!open) return;
  e.preventDefault();
  if (Math.abs(e.deltaY) >= 50) nudge(Math.sign(e.deltaY));
  else {
    target -= e.deltaY * 0.25;
    clearTimeout(snapTimer);
    snapTimer = setTimeout(() => { target = snap(target); wake(); }, 90);
    wake();
  }
}
dial.addEventListener('wheel', onWheel, { passive: false });
btn.addEventListener('wheel', onWheel, { passive: false });

// ---- touch (iPad, phones in landscape): drag up/down on the open dial to spin it ----
let drag = null, dragged = false;
dial.addEventListener('pointerdown', (e) => {
  if (!open || e.pointerType === 'mouse') return;
  drag = { y: e.clientY, t: target }; dragged = false;
});
dial.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const dy = e.clientY - drag.y;
  if (Math.abs(dy) > 8) dragged = true;
  if (dragged) { target = drag.t + dy * 0.45; wake(); } // icons follow the finger (a positive angle sits lower)
});
const endDrag = () => { if (!drag) return; drag = null; if (dragged) { target = snap(target); wake(); } };
dial.addEventListener('pointerup', endDrag);
dial.addEventListener('pointercancel', endDrag);
// a drag that ends on an icon is a spin, not a tap
dial.addEventListener('click', (e) => { if (dragged) { e.stopPropagation(); e.preventDefault(); dragged = false; } }, true);

// ---- clicking an icon opens it; clicking empty space closes the dial ----
items.forEach((el) => el.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  if (!open) return;
  spinTo(items.indexOf(el));
  activate(el);
}));
dial.addEventListener('click', () => { if (open) setOpen(false); });

document.addEventListener('keydown', (e) => {
  if (!open) return;
  if (e.key === 'Escape') { setOpen(false); btn.focus(); }
  if (e.key === 'ArrowDown') { e.preventDefault(); nudge(1); }
  if (e.key === 'ArrowUp') { e.preventDefault(); nudge(-1); }
  if (e.key === 'Enter') { e.preventDefault(); activate(items[frontIndex()]); }
});
document.addEventListener('click', (e) => { if (open && !dial.contains(e.target) && !btn.contains(e.target)) setOpen(false); });

// Dev deep-link for screenshots: /#dial
if (location.hash === '#dial') setOpen(true);
render();

// ---- in-app 404: swift://<something that isn't a page>, and swift://admin for people who aren't staff ----
// The admin one is a joke: a fake admin panel loads to 99%, says "lol no", then the card shakes.
window.swiftNotFound = (() => {
  const NORMAL = [
    ['This page flew away.', 'Whatever was here took off and isn\u2019t coming back.'],
    ['Nothing here.', 'You found the one empty corner of swift. Congrats, I guess.'],
    ['Wrong turn.', 'This address goes nowhere. The bird checked twice.'],
    ['Not even the bird knows.', 'We looked everywhere. This page isn\u2019t real.'],
  ];
  // other kinds of wrong swift:// address: the proxy's insides, and sign-in pages that don't exist on their own
  const PROXY_RE = /^swift:\/\/(wisp|bare|uv|ultraviolet|scramjet|controller|epoxy|baremux|proxy|tunnel|ws|socket|websocket)\b/i;
  const PROXY = [
    ['That\u2019s the engine room.', 'The proxy\u2019s pipes carry websites, not visitors. Type a website in this bar instead.'],
    ['Wisp says hi. From far away.', 'Wisp talks in websockets, not pages. Type a website here and it does its thing for you.'],
    ['No peeking at the plumbing.', 'This is how the browser works, not a place to go. Try a real website.'],
  ];
  const PROXY_LOG = ['Opening a websocket\u2026', 'In the address bar\u2026', 'Handshaking\u2026', 'The handshake was awkward\u2026', 'Tunnel collapsed.'];
  const LOGIN_RE = /^swift:\/\/(login|signin|signup|register|logout|auth|password|forgot|reset)\b/i;
  const LOGIN = [['Sign in lives in Chat.', 'Open Chat to sign in or make an account. Forgot your password? Use \u201cForgot password?\u201d with your recovery code.']];
  const ADMIN = [
    ['Nice try.', 'You typed swift://admin like it was going to work. Respect the confidence.'],
    ['Access denied (obviously).', 'The admin panel isn\u2019t a page you visit. It\u2019s a page that visits you, if you\u2019re staff. You\u2019re not.'],
    ['Bro really thought.', 'There\u2019s no secret admin page. There\u2019s just this one, and it\u2019s laughing at you.'],
    ['Hacker voice: I\u2019m out.', 'We checked your permissions. All zero of them.'],
  ];
  const ADMIN_LOG = ['Loading admin panel\u2026', 'Checking your credentials\u2026', 'Checking them again because wow\u2026', 'Asking the owner\u2026', 'Owner said \u201cwho?\u201d', 'Unlocking everything\u2026'];
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  let timer = null;
  return (addr, joke) => {
    const view = document.getElementById('view-notfound'); if (!view) return;
    clearInterval(timer); clearTimeout(timer);
    const card = mk('div', 'nf-card'); card.append(mk('div', 'nf-code', '404'));
    const kind = joke ? 'admin' : PROXY_RE.test(addr) ? 'proxy' : LOGIN_RE.test(addr) ? 'login' : 'normal';
    const LOG = kind === 'proxy' ? PROXY_LOG : ADMIN_LOG;
    const [title, line] = pick({ admin: ADMIN, proxy: PROXY, login: LOGIN, normal: NORMAL }[kind]);
    const label = { admin: 'Go back to being a normal user', proxy: 'Open the browser', login: 'Open Chat', normal: 'Back to swift' }[kind];
    const end = mk('div', 'nf-end'); const home = mk('button', 'nf-btn', label); home.type = 'button';
    home.addEventListener('click', () => showView({ admin: 'chat', proxy: 'browse', login: 'chat', normal: 'home' }[kind]));
    end.append(mk('h2', 'nf-title', title), mk('p', 'nf-line', line), home);
    if (kind === 'admin' || kind === 'proxy') {
      const fake = mk('div', 'nf-fake'), bar = mk('div', 'nf-bar'), fill = mk('i'), log = mk('p', 'nf-log', LOG[0]);
      bar.append(fill); fake.append(bar, log); end.hidden = true; card.append(fake, end);
      let i = 0;
      timer = setInterval(() => {
        i++; fill.style.width = Math.min(99, Math.round(i / LOG.length * 99)) + '%';
        if (i < LOG.length) { log.textContent = LOG[i]; return; }
        clearInterval(timer); log.textContent = '99%\u2026 lol no.';
        timer = setTimeout(() => { fake.hidden = true; end.hidden = false; card.classList.add('nf-shake'); }, 900);
      }, 650);
    } else card.append(end);
    card.append(mk('p', 'nf-path', addr));
    view.replaceChildren(card);
    showView('notfound');
    if (address) address.value = addr;
  };
})();

// ---- swift's own dialogs, used instead of the browser's confirm() / prompt() pop-ups ----
// swiftAsk.form({ title, text, fields: [{ key, label, value, placeholder, type, multiline, required, hint }], ok, danger })
//   type 'check' is a tick box (gives true/false; `checked` sets it); type 'heading' is just a small title.
//   resolves to { key: value, ... } or null if cancelled. confirm() and prompt() are shortcuts.
window.swiftAsk = (() => {
  const mk = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  function form({ title, text, fields = [], ok = 'OK', cancel = 'Cancel', danger = false } = {}) {
    return new Promise((resolve) => {
      const scrim = mk('div', 'pf-scrim sd-scrim');
      const box = mk('form', 'dc-modal sd-box'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.noValidate = true;
      const head = mk('div', 'dc-modal-h'); head.append(mk('h3', '', title || 'Are you sure?'));
      const body = mk('div', 'dc-modal-b');
      if (text) body.append(mk('p', 'sd-text', text));
      const inputs = {};
      for (const f of fields) {
        if (f.type === 'heading') { body.append(mk('p', 'sd-head', f.label)); continue; }
        if (f.type === 'check') {
          const lab = mk('label', 'sd-check'); const inp = mk('input'); inp.type = 'checkbox'; inp.checked = !!f.checked;
          const txt = mk('span'); txt.append(mk('b', '', f.label)); if (f.hint) txt.append(mk('small', '', f.hint));
          lab.append(inp, txt); body.append(lab); inputs[f.key] = [inp, f]; continue;
        }
        const lab = mk('label', 'dc-mfield'); if (f.label) lab.append(mk('span', 'dc-mlabel', f.label));
        const inp = f.multiline ? mk('textarea', 'pm-input') : mk('input', 'pm-input');
        if (f.multiline) inp.rows = 3; else inp.type = f.type || 'text';
        if (f.type === 'number') { inp.inputMode = 'numeric'; if (f.min != null) inp.min = f.min; if (f.max != null) inp.max = f.max; }
        inp.value = f.value ?? ''; inp.placeholder = f.placeholder || ''; inp.maxLength = f.maxLength || 500; inp.spellcheck = false;
        lab.append(inp); if (f.hint) lab.append(mk('small', '', f.hint));
        body.append(lab); inputs[f.key] = [inp, f];
      }
      const err = mk('p', 'form-error sd-err'); err.hidden = true;
      const acts = mk('div', 'sd-acts');
      const no = mk('button', 'pf-btn glass', cancel); no.type = 'button';
      const yes = mk('button', 'pf-btn ' + (danger ? 'sd-danger' : 'primary'), ok); yes.type = 'submit';
      acts.append(no, yes); body.append(err, acts); box.append(head, body); scrim.append(box);
      const done = (v) => { window.removeEventListener('keydown', esc, true); scrim.remove(); resolve(v); };
      const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); done(null); } };
      window.addEventListener('keydown', esc, true);
      no.addEventListener('click', () => done(null));
      scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) done(null); });
      box.addEventListener('submit', (e) => {
        e.preventDefault(); const out = {};
        for (const [k, [inp, f]] of Object.entries(inputs)) {
          if (f.type === 'check') { out[k] = inp.checked; continue; }
          const v = inp.value.trim();
          if (f.required && !v) { err.textContent = `${f.label || 'This'} is needed.`; err.hidden = false; inp.focus(); return; }
          if (f.type === 'number' && v && !Number.isFinite(Number(v))) { err.textContent = `${f.label || 'That'} has to be a number.`; err.hidden = false; inp.focus(); return; }
          out[k] = v;
        }
        done(out);
      });
      document.body.append(scrim);
      (body.querySelector('input:not([type=checkbox]), textarea') || yes).focus();
      body.querySelector('input')?.select?.();
    });
  }
  return {
    form,
    confirm: (o) => form(typeof o === 'string' ? { text: o } : o).then((r) => r !== null),
    prompt: (o) => form({ ...o, fields: [{ key: 'v', label: o.label, value: o.value, placeholder: o.placeholder, type: o.type, multiline: o.multiline, required: o.required, hint: o.hint, min: o.min, max: o.max }] }).then((r) => (r ? r.v : null)),
  };
})();
