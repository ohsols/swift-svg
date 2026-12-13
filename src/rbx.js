// Roblox view: the Roblox web player, framed.
//
// Roblox runs on the api.* hosts (config.js lists them). Each host serves, on ONE origin:
//   /_rbx/ping    answers 204 when the host is up
//   /_jar         a hidden bridge: "is anyone signed in here?" (yes/no only, never who)
//   /_rbx/signin  Roblox's sign-in, run through the host's own proxy
//   /_rbx/app/    the Roblox UI; Play runs the game engine in that same frame
// The visitor's Roblox login is kept by that host's origin in THEIR browser (its IndexedDB) and used
// only by its service worker, so nothing here, and no server, ever holds it. The pages are framed
// with `allow="cross-origin-isolated"` because the engine needs SharedArrayBuffer; the hosts send
// `document-isolation-policy` themselves, so this page doesn't have to be isolated.
//
// (File and view names avoid the word "roblox": filter extensions block on it in URLs.)

(() => {
  const HOSTS = (window.SWIFT_CONFIG?.rbx?.hosts || []).map((h) => { try { return new URL(h).origin; } catch { return ''; } }).filter(Boolean);
  const PICK_KEY = 'swift-rbx-host';
  const NOTICE_KEY = 'swift-rbx-notice';
  const SIGNED_KEY = 'swift-rbx-signed';   // hosts this browser has a Roblox login on (JSON list)
  const ALLOW = 'cross-origin-isolated; clipboard-write; fullscreen; autoplay; gamepad';

  const stage = document.getElementById('rbx-stage');
  const addressEl = document.querySelector('.urlbar input');
  const reloadBtn = document.getElementById('nav-reload');
  const fullBtn = document.getElementById('rbx-full');
  const exitFullBtn = document.getElementById('rbx-exit-full');

  const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };
  const signedHosts = () => { try { const l = JSON.parse(lsGet(SIGNED_KEY) || '[]'); return Array.isArray(l) ? l.filter((h) => HOSTS.includes(h)) : []; } catch { return []; } };
  const markSigned = (origin, yes) => {
    const l = signedHosts().filter((h) => h !== origin);
    if (yes) l.unshift(origin);
    lsSet(SIGNED_KEY, JSON.stringify(l));
  };

  let host = '';          // the host in use
  let shown = '';         // which screen is up: 'app' | 'signin' | 'down' | ''
  let timer = null;
  let busy = false;
  let bridge = null;      // hidden /_jar iframe
  let bridgeReady = null;
  let searched = false;   // looked for a login on the other hosts during this visit

  // ---------- picking a host ----------

  function ping(origin, ms = 5000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    return fetch(`${origin}/_rbx/ping`, { cache: 'no-store', credentials: 'omit', signal: ctl.signal })
      .then((r) => r.ok).catch(() => false).finally(() => clearTimeout(t));
  }

  // The remembered host while it answers (given extra time and a second try, because the login
  // lives there), else a host this browser is signed in on, else the first in list order that answers.
  async function pickHost({ fresh = false, exclude = '' } = {}) {
    const list = exclude ? HOSTS.filter((h) => h !== exclude) : HOSTS;
    const remembered = lsGet(PICK_KEY);
    let best = '';
    if (!fresh && remembered && list.includes(remembered) && (await ping(remembered, 8000) || await ping(remembered, 8000))) best = remembered;
    if (!best && list.length) {
      const ok = await Promise.all(list.map((o) => ping(o)));
      const up = list.filter((_, i) => ok[i]);
      best = signedHosts().find((h) => up.includes(h)) || up[0] || '';
    }
    if (best) setHost(best);
    else host = '';
    return best;
  }

  function setHost(origin) {
    lsSet(PICK_KEY, origin);
    if (origin !== host) { bridge?.remove(); bridge = null; bridgeReady = null; }
    host = origin;
  }

  // Ask one host's jar (in its own short-lived hidden frame) whether this browser is signed in there.
  function signedInAt(origin, ms = 10000) {
    return new Promise((resolve) => {
      const f = document.createElement('iframe');
      f.style.display = 'none';
      f.src = `${origin}/_jar`;
      const id = Math.random().toString(36).slice(2);
      const done = (v) => { clearTimeout(t); removeEventListener('message', h); f.remove(); resolve(v); };
      const t = setTimeout(() => done(false), ms);
      function h(e) {
        if (e.origin !== origin) return;
        if (e.data?.type === 'jar:ready') f.contentWindow?.postMessage({ type: 'jar:status', id }, origin);
        else if (e.data?.type === 'jar:reply' && e.data.id === id) done(!!(e.data.ok && e.data.signedIn));
      }
      addEventListener('message', h);
      document.body.append(f);
    });
  }

  // Not signed in on the host in use: look for a login on the others before asking to sign in again.
  // Hosts known to hold a login are asked first, then every other host that answers.
  async function findSignedInHost() {
    const others = HOSTS.filter((h) => h !== host);
    const known = signedHosts().filter((h) => others.includes(h));
    for (const h of known) {
      if (await ping(h) && await signedInAt(h)) return h;
      markSigned(h, false);
    }
    const rest = others.filter((h) => !known.includes(h));
    const ok = await Promise.all(rest.map((o) => ping(o)));
    const up = rest.filter((_, i) => ok[i]);
    const found = await Promise.all(up.map((o) => signedInAt(o)));
    return up.find((_, i) => found[i]) || '';
  }

  // ---------- asking the host's jar ----------

  function ask(msg, timeoutMs = 20000) {
    if (!bridgeReady) {
      bridge = document.createElement('iframe');
      bridge.style.display = 'none';
      bridge.src = `${host}/_jar`;
      const origin = host;
      bridgeReady = new Promise((resolve, reject) => {
        const t = setTimeout(() => { bridgeReady = null; bridge?.remove(); reject(new Error('no answer')); }, timeoutMs);
        window.addEventListener('message', function h(e) {
          if (e.origin === origin && e.data?.type === 'jar:ready') { clearTimeout(t); removeEventListener('message', h); resolve(); }
        });
      });
      document.body.append(bridge);
    }
    const origin = host;
    return bridgeReady.then(() => new Promise((resolve, reject) => {
      const id = Math.random().toString(36).slice(2);
      const t = setTimeout(() => reject(new Error('no answer')), timeoutMs);
      window.addEventListener('message', function h(e) {
        if (e.origin === origin && e.data?.type === 'jar:reply' && e.data.id === id) { clearTimeout(t); removeEventListener('message', h); resolve(e.data); }
      });
      bridge.contentWindow.postMessage({ ...msg, id }, origin);
    }));
  }

  // ---------- screens ----------

  function frame(path, title) {
    const f = document.createElement('iframe');
    f.className = 'rbx-frame';
    f.title = title;
    f.allowFullscreen = true;
    f.setAttribute('allow', ALLOW);
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-pointer-lock');
    f.src = `${host}${path}`;
    return f;
  }

  function showApp() {
    if (shown === 'app') return;
    shown = 'app';
    clearInterval(timer);
    stage.dataset.mode = 'app';
    stage.replaceChildren(frame(window.SWIFT_CONFIG?.rbx?.appPath || '/_rbx/app/', 'Play'));
  }

  function showSignIn() {
    if (shown === 'signin') return;
    shown = 'signin';
    const parts = [];
    if (lsGet(NOTICE_KEY) !== '1') {
      const note = document.createElement('div');
      note.className = 'rbx-note';
      const text = document.createElement('p');
      text.innerHTML = '<strong>Signing in:</strong> choose <em>Email Me a One-Time Code</em>. If a puzzle appears, use the audio option. Your login stays in this browser only; on a shared computer, sign out after.';
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.textContent = 'Got it';
      ok.addEventListener('click', () => { lsSet(NOTICE_KEY, '1'); note.remove(); });
      note.append(text, ok);
      parts.push(note);
    }
    parts.push(frame('/_rbx/signin', 'Sign in'));
    stage.dataset.mode = 'signin';
    stage.replaceChildren(...parts);
  }

  function showDown() {
    if (shown === 'down') return;
    shown = 'down';
    const card = document.createElement('div');
    card.className = 'rbx-down';
    const h = document.createElement('h2');
    h.textContent = HOSTS.length ? "Roblox isn't available right now" : 'No Roblox host is set up';
    const p = document.createElement('p');
    p.textContent = HOSTS.length ? "Couldn't reach any of the Roblox servers. This page keeps trying." : 'Add hosts to config.js (rbx.hosts).';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn-primary';
    b.textContent = 'Try again';
    b.addEventListener('click', () => { shown = ''; check({ fresh: true }); });
    card.append(h, p);
    if (HOSTS.length) card.append(b);
    stage.dataset.mode = 'down';
    stage.replaceChildren(card);
  }

  // ---------- flow ----------

  // Pick a host, then: signed in there? -> the app; otherwise -> Roblox's own sign-in,
  // which saves the session into that host's jar by itself and tells us.
  async function check({ fresh = false } = {}) {
    if (busy || shown === 'app') return;
    busy = true;
    try {
      if ((!host || fresh) && !(await pickHost({ fresh }))) return showDown();
      let status;
      try { status = await ask({ type: 'jar:status' }); } catch {
        const failed = host;
        await pickHost({ fresh: true, exclude: failed }); // that host stopped answering: try another one
        return showDown();
      }
      if (status.ok && status.signedIn) { markSigned(host, true); return showApp(); }
      markSigned(host, false);
      if (!searched) {
        searched = true;
        const other = await findSignedInHost();
        if (other) { setHost(other); markSigned(other, true); return showApp(); }
      }
      showSignIn();
    } finally {
      busy = false;
    }
  }

  // ---------- playing a game: inside this page, not a new tab ----------
  // The host's Roblox app asks its parent to open the engine (webblox:play). We answer "ok" and show the
  // engine in a player layer over the stage, with a bar to go back or go fullscreen.
  let player = null;
  function openPlayer(url, title) {
    let target;
    try { target = new URL(url, host); } catch { return false; }
    if (target.origin !== host || !/^https?:$/.test(target.protocol)) return false;   // only the host in use
    closePlayer();
    const wrap = document.createElement('div');
    wrap.className = 'rbx-player';
    const bar = document.createElement('div');
    bar.className = 'rbx-player-bar';
    const back = document.createElement('button');
    back.type = 'button'; back.className = 'rbx-player-back';
    back.innerHTML = '<i data-lucide="arrow-left"></i><span>Back to Roblox</span>';
    back.addEventListener('click', closePlayer);
    const name = document.createElement('b');
    name.textContent = String(title || 'Playing').slice(0, 80);
    const reload = document.createElement('button');
    reload.type = 'button'; reload.className = 'rbx-player-btn'; reload.title = 'Refresh'; reload.setAttribute('aria-label', 'Refresh');
    reload.innerHTML = '<i data-lucide="rotate-cw"></i>';
    const full = document.createElement('button');
    full.type = 'button'; full.className = 'rbx-player-btn'; full.title = 'Fullscreen'; full.setAttribute('aria-label', 'Fullscreen');
    full.innerHTML = '<i data-lucide="maximize"></i>';
    full.addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else wrap.requestFullscreen?.().catch(() => {}); });
    bar.append(back, name, reload, full);
    const f = document.createElement('iframe');
    f.className = 'rbx-player-frame'; f.title = name.textContent; f.allowFullscreen = true;
    f.setAttribute('allow', ALLOW);
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-pointer-lock');
    f.src = target.href;
    reload.addEventListener('click', () => { f.src = target.href; });
    wrap.append(bar, f);
    stage.append(wrap);
    player = wrap;
    window.lucide?.createIcons?.();
    return true;
  }
  function closePlayer() {
    if (!player) return;
    if (document.fullscreenElement === player) document.exitFullscreen?.().catch(() => {});
    player.remove(); player = null;
  }

  // Messages from the host's own pages (and only the host in use).
  window.addEventListener('message', (e) => {
    if (!host || e.origin !== host) return;
    if (e.data?.type === 'webblox:play') {
      if (openPlayer(e.data.url, e.data.title)) e.source?.postMessage({ type: 'webblox:play:ok' }, e.origin);
      return;
    }
    if (e.data?.type === 'webblox:signed-in') { markSigned(host, true); shown = ''; check(); }
    if (e.data?.type === 'webblox:signed-out') {
      markSigned(host, false);
      searched = true;   // signed out on purpose: don't pull in a login from another host
      shown = '';
      clearInterval(timer);
      timer = setInterval(check, 2500);
      check();
    }
  });

  function start() {
    shown = '';
    searched = false;
    if (addressEl) addressEl.value = 'swift://roblox';
    stage.replaceChildren();
    check();
    clearInterval(timer);
    timer = setInterval(check, 2500); // stops itself once the app is showing
  }

  function syncFullscreenUi() {
    const nativeFull = !!stage && document.fullscreenElement === stage;
    const cssFull = document.body.classList.contains('rbx-fullscreen');
    const active = nativeFull || cssFull;
    if (fullBtn) {
      const label = active ? 'Exit fullscreen' : 'Fullscreen';
      fullBtn.setAttribute('aria-label', label);
      fullBtn.title = label;
      fullBtn.innerHTML = `<i data-lucide="${active ? 'minimize' : 'maximize'}"></i>`;
      window.lucide?.createIcons?.();
    }
    if (exitFullBtn) exitFullBtn.hidden = !cssFull;
  }

  async function enterFullscreen() {
    if (!stage) return;
    if (typeof stage.requestFullscreen === 'function' && document.fullscreenEnabled !== false) {
      try {
        await stage.requestFullscreen();
        syncFullscreenUi();
        return;
      } catch {}
    }
    document.body.classList.add('rbx-fullscreen');
    syncFullscreenUi();
  }

  async function exitFullscreen() {
    if (document.fullscreenElement === stage) {
      try { await document.exitFullscreen(); } catch {}
    }
    document.body.classList.remove('rbx-fullscreen');
    syncFullscreenUi();
  }

  reloadBtn?.addEventListener('click', () => {
    if (document.body.dataset.view !== 'rbx') return;
    if (player) {
      const pf = player.querySelector('iframe');
      if (pf) { pf.src = pf.src; return; }
    }
    if (!busy) start();
  });

  fullBtn?.addEventListener('click', () => {
    if (document.body.dataset.view !== 'rbx') return;
    if (document.fullscreenElement === stage || document.body.classList.contains('rbx-fullscreen')) {
      exitFullscreen();
    } else {
      enterFullscreen();
    }
  });
  exitFullBtn?.addEventListener('click', exitFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreenUi);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('rbx-fullscreen')) {
      exitFullscreen();
    }
  });

  // Leaving the view tears the frame down, so a game doesn't keep playing audio behind another page.
  function stop() {
    closePlayer();
    exitFullscreen();
    clearInterval(timer);
    shown = '';
    stage.replaceChildren();
  }

  document.addEventListener('viewchange', (e) => (e.detail === 'rbx' ? start() : stop()));
})();
