// The island: the address bar is the island. It sits beside back / forward / refresh, holds the search,
// and changes shape for what's going on: the song playing, "AI is thinking", a ping, an incoming call.
// Clicking into it drops down a player (when music is on) and page shortcuts.
// Settings → Appearance → "Island" turns the extras off (the music mini player and call card come back).

(() => {
  const S = () => window.swiftSettings;
  const on = () => S()?.get('island') !== false;
  const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };
  const ico = (name) => { const i = document.createElement('i'); i.setAttribute('data-lucide', name); return i; };
  const icons = () => window.lucide?.createIcons?.();
  const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const M = () => window.swiftMusic;
  const go = (name) => { const it = [...document.querySelectorAll('.dial-item')].find((d) => d.dataset.name === name); if (it) window.activate?.(it); };

  const url = document.querySelector('.topbar .urlbar');
  if (!url) return;
  const wrap = el('div', 'isl-wrap');
  const isl = el('div', 'isl'); isl.dataset.state = 'idle';
  wrap.append(isl); url.after(wrap);

  const layer = (k) => { const l = el('div', 'isl-l isl-' + k); isl.append(l); return l; };
  const row = (...kids) => { const r = el('div', 'isl-row'); r.append(...kids); return r; };
  const sp = () => el('span', 'isl-sp');
  const art = () => { const i = el('span', 'isl-art'); const im = el('img'); im.alt = ''; im.onerror = () => im.removeAttribute('src'); i.append(im); return i; };
  const setArt = (box, src) => { const im = box.querySelector('img'); if ((im.getAttribute('src') || '') !== (src || '')) { if (src) im.src = src; else im.removeAttribute('src'); } };

  // top row: the address bar itself, then the time / the song / AI at the end
  const top = el('div', 'isl-top');
  const clock = el('span', 'isl-t isl-clock');
  const tick = () => { const d = new Date(); clock.textContent = `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')}`; };
  tick(); setInterval(tick, 15000);
  const mArt = art(); const mName = el('span', 'isl-t isl-song');
  const bars = el('span', 'isl-bars'); for (let i = 0; i < 4; i++) bars.append(el('i'));
  const musicChip = el('button', 'isl-chip-btn isl-musicchip'); musicChip.type = 'button'; musicChip.title = 'Now playing'; musicChip.append(mArt, mName, bars);
  const aiSpark = el('span', 'isl-spark'); aiSpark.append(ico('sparkles'));
  const typing = el('span', 'isl-typing'); typing.append(el('i'), el('i'), el('i'));
  const aiChip = el('button', 'isl-chip-btn isl-aichip'); aiChip.type = 'button'; aiChip.title = 'AI is thinking'; aiChip.append(aiSpark, el('span', 'isl-t', 'AI is thinking'), typing);
  // a plain menu button, so people can tell the bar is also where every page lives
  const menuBtn = el('button', 'isl-menu-btn'); menuBtn.type = 'button'; menuBtn.title = 'All pages'; menuBtn.setAttribute('aria-label', 'All pages'); menuBtn.append(ico('layout-grid'));
  menuBtn.addEventListener('click', (e) => { e.stopPropagation(); opened ? close() : openUp(); });
  const ends = el('div', 'isl-ends'); ends.append(menuBtn, clock, musicChip, aiChip);
  // back / forward / refresh go in the island too, and the page's own buttons (fullscreen) sit at the end
  const pills = [...document.querySelectorAll('.topbar > .nav-pill')];
  top.append(...pills.slice(0, 1), url, ...pills.slice(1), ends);
  isl.append(top);

  // ping
  const pAv = el('span', 'isl-av'); const pWho = el('b'); const pWhere = el('span', 'isl-chip'); const pText = el('span', 'isl-sub'); const pAgo = el('span', 'isl-dim', 'now');
  const pT = el('span', 'isl-txt'); const pHead = el('span', 'isl-head'); pHead.append(pWho, pWhere); pT.append(pHead, pText);
  layer('ping').append(row(pAv, pT, sp(), pAgo));

  // call
  const cAv = el('span', 'isl-av isl-ring'); const cName = el('b'); const cT = el('span', 'isl-txt'); cT.append(cName, el('span', 'isl-sub', 'is calling you'));
  const cNo = el('button', 'isl-round no'); cNo.type = 'button'; cNo.setAttribute('aria-label', 'Decline'); cNo.append(ico('phone-off'));
  const cYes = el('button', 'isl-round yes'); cYes.type = 'button'; cYes.setAttribute('aria-label', 'Accept'); cYes.append(ico('phone'));
  layer('call').append(row(cAv, cT, sp(), cNo, cYes));

  // open
  const open = el('div', 'isl-panel'); isl.append(open);
  const np = el('div', 'isl-np'); const oArt = art(); const oT = el('span', 'isl-txt'); const oName = el('b'); const oBy = el('span', 'isl-sub'); oT.append(oName, oBy);
  const oMusic = el('button', 'isl-ic-btn'); oMusic.type = 'button'; oMusic.title = 'Open Music'; oMusic.append(ico('external-link'));
  const prog = el('div', 'isl-prog'); const fill = el('i'); prog.append(fill);
  const times = el('div', 'isl-times'); const tCur = el('span'); const tDur = el('span'); times.append(tCur, prog, tDur);
  const cb = (icn, label, fn, cls = 'isl-ic-btn') => { const b = el('button', cls); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label; b.append(ico(icn)); b.addEventListener('click', (e) => { e.stopPropagation(); fn(); }); return b; };
  const oPlay = cb('pause', 'Play or pause', () => { const m = M(); if (m?.toggle) m.toggle(); else if (m?.audio) m.audio.paused ? m.audio.play().catch(() => {}) : m.audio.pause(); }, 'isl-play');
  const ctrls = el('div', 'isl-ctrls');
  ctrls.append(cb('skip-back', 'Previous', () => M()?.prev?.()), oPlay, cb('skip-forward', 'Next', () => M()?.next?.()));
  // one card: cover on the left; title, artist and the progress line in the middle; controls on the right
  const head = el('div', 'isl-np-head'); head.append(oT, oMusic, cb('x', 'Stop and close', () => { M()?.stop?.(); close(); }));
  const mid = el('div', 'isl-np-mid'); mid.append(head, times);
  np.append(oArt, mid, ctrls);
  const player = el('div', 'isl-player'); player.append(np);
  const scH = el('div', 'isl-sc-h', 'Go to');
  const sc = el('div', 'isl-sc');
  // every page and site the sidebar had: with the island on, this is the menu
  for (const src of document.querySelectorAll('.dial-item')) {
    const name = src.dataset.name;
    const b = el('button'); b.type = 'button'; b.dataset.name = name; b.dataset.view = src.dataset.view || name.toLowerCase();
    const ic = el('span', 'isl-sc-ic'); const g = src.querySelector('svg, i'); if (g) ic.append(g.cloneNode(true));
    b.append(ic, el('span', '', name));
    b.addEventListener('click', (e) => { e.stopPropagation(); go(name); close(); });
    sc.append(b);
  }
  // phones: arrows at the ends of the row (it scrolls sideways); each hides when there's nothing more that way
  const scWrap = el('div', 'isl-sc-wrap');
  const arrow = (dir) => { const b = el('button', 'isl-sc-arrow ' + dir); b.type = 'button'; b.setAttribute('aria-label', dir === 'next' ? 'More pages' : 'Back'); b.append(ico(dir === 'next' ? 'chevron-right' : 'chevron-left'));
    b.addEventListener('click', (e) => { e.stopPropagation(); sc.scrollBy({ left: (dir === 'next' ? 1 : -1) * sc.clientWidth * 0.8, behavior: 'smooth' }); }); return b; };
  const scPrev = arrow('prev'), scNext = arrow('next');
  const syncArrows = () => { const max = sc.scrollWidth - sc.clientWidth - 2; scPrev.hidden = sc.scrollLeft <= 2; scNext.hidden = sc.scrollLeft >= max; scWrap.classList.toggle('at-end', sc.scrollLeft >= max); scWrap.classList.toggle('at-start', sc.scrollLeft <= 2); };
  sc.addEventListener('scroll', syncArrows, { passive: true });
  scWrap.append(scPrev, sc, scNext);
  open.append(player, scH, scWrap);
  sc.addEventListener('wheel', (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && sc.scrollWidth > sc.clientWidth) { e.preventDefault(); sc.scrollLeft += e.deltaY; } }, { passive: false });
  // bring the page you're on into view when the island opens
  const showOn = () => sc.querySelector('button.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  prog.addEventListener('click', (e) => { e.stopPropagation(); const a = M()?.audio; if (!a?.duration) return; const r = prog.getBoundingClientRect(); a.currentTime = ((e.clientX - r.left) / r.width) * a.duration; });
  oMusic.addEventListener('click', (e) => { e.stopPropagation(); go('Music'); close(); });

  // ---------- state ----------
  let flash = null, flashT = 0, aiBusy = false, call = null, opened = false;
  const input = url.querySelector('input');
  const track = () => { const m = M(); const t = m?.current?.(); return t && m.audio?.src && !m.hidden?.() ? t : null; };
  function resting() {
    if (aiBusy && document.body.dataset.view !== 'ai') return 'ai';
    return track() ? 'music' : 'clock';
  }
  function draw() {
    const live = on();
    document.documentElement.classList.toggle('has-island', live);
    if (document.body.classList.contains('isl-only') !== live) { document.body.classList.toggle('isl-only', live); window.swiftSidebar?.refresh?.(); }
    isl.classList.toggle('isl-plain', !live);
    const t = track();
    const st = !live ? (opened ? 'open' : 'idle') : call ? 'call' : flash ? 'ping' : opened ? 'open' : 'idle';
    isl.dataset.state = st; isl.dataset.rest = live ? resting() : 'clock';
    isl.classList.toggle('paused', !!M()?.audio?.paused);
    player.hidden = !t || !live;
    menuBtn.hidden = !live; menuBtn.setAttribute('aria-expanded', String(st === 'open'));
    input.placeholder = !live ? 'Search or enter address' : matchMedia('(max-width: 760px)').matches ? 'Search or open pages' : 'Search, or click here for all pages';
    // open: as tall as what's inside (the page list wraps to more rows on a phone)
    isl.style.height = st === 'open' ? `${40 + open.scrollHeight}px` : '';

    const view = document.body.dataset.view || 'home';
    sc.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
    if (t) {
      mName.textContent = t.title; oName.textContent = t.title; oBy.textContent = t.artist || '';
      setArt(mArt, t.thumb); setArt(oArt, t.thumb);
      oPlay.replaceChildren(ico(M().audio.paused ? 'play' : 'pause')); icons();
    }
  }
  addEventListener('resize', () => draw());
  function openUp() { if (opened) return; opened = true; draw(); showOn(); requestAnimationFrame(syncArrows); }
  function close() { if (!opened) return; opened = false; draw(); }
  // typing in the address bar opens the island underneath it (shortcuts, and the player when music is on)
  input.addEventListener('focus', openUp);
  input.addEventListener('input', openUp); // focused before the island was ready (the home page focuses it on load)
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') setTimeout(close, 0); });
  musicChip.addEventListener('click', (e) => { e.stopPropagation(); opened ? close() : openUp(); });
  aiChip.addEventListener('click', (e) => { e.stopPropagation(); go('AI'); });
  clock.addEventListener('click', () => input.focus());
  isl.addEventListener('click', (e) => {
    if (isl.dataset.state === 'ping' && flash) { const f = flash; flash = null; clearTimeout(flashT); f.onClick?.(); draw(); setTimeout(showNext, 450); }
  });
  document.addEventListener('pointerdown', (e) => { if (opened && !wrap.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (opened && e.key === 'Escape') { close(); input.blur(); } });

  // music progress
  const tickMusic = () => {
    const a = M()?.audio; if (!a || !opened) return;
    const d = isFinite(a.duration) && a.duration > 0 ? a.duration : (track()?.duration || 0);
    fill.style.width = d ? `${(a.currentTime / d) * 100}%` : '0'; tCur.textContent = fmt(a.currentTime); tDur.textContent = fmt(d);
  };
  const hookMusic = () => {
    const a = M()?.audio; if (!a) return setTimeout(hookMusic, 500);
    ['play', 'pause', 'loadstart', 'ended', 'emptied'].forEach((ev) => a.addEventListener(ev, () => { draw(); tickMusic(); }));
    a.addEventListener('timeupdate', tickMusic);
  };
  hookMusic();
  isl.addEventListener('transitionend', tickMusic);

  // ---------- pings (from notify.js) ----------
  // Returns true when the island showed it, so the corner card isn't shown as well.
  // Every notification shows here (one after another if several arrive at once).
  const KIND = {
    mention: ['at-sign', 'pinged you'], reply: ['reply', 'replied'], dm: ['message-circle', 'message'],
    friend: ['user-plus', 'friends'], gift: ['gift', 'gift'], trade: ['repeat', 'trade'],
    giveaway: ['party-popper', 'giveaway'], warning: ['shield-alert', 'staff'], call: ['phone-missed', 'missed call'], ai: ['sparkles', 'replied'], music: ['play', 'tap to play'],
  };
  const queue = [];
  function showNext() {
    if (flash || !queue.length) return;
    const n = queue.shift(); const [ic, label] = KIND[n.kind] || ['bell', 'swift'];
    const name = n.actor ? (window.swiftChat?.nameOf?.(n.actor) || n.actor.display_name || n.actor.username) : '';
    pWho.textContent = name || n.title; pWhere.textContent = label;
    pText.textContent = name ? (n.body || n.title) : (n.body || '');
    pAv.replaceChildren();
    if (n.actor && window.swiftChat?.avatar) pAv.append(window.swiftChat.avatar(n.actor, 34));
    else if (n.art) { const im = el('img', 'isl-ping-art'); im.src = n.art; im.alt = ''; im.onerror = () => im.replaceWith(ico(ic)); pAv.append(im); }
    else pAv.append(ico(ic));
    icons();
    flash = { onClick: n.follow };
    clearTimeout(flashT); flashT = setTimeout(() => { flash = null; draw(); setTimeout(showNext, 450); }, 3000);
    draw();
  }
  function ping(n) {
    if (!on()) return false;
    queue.push(n); if (queue.length > 5) queue.shift();
    showNext(); return true;
  }

  // ---------- incoming calls: mirror voice.js's card and press its buttons ----------
  function watchCall() {
    const card = document.querySelector('.call-incoming'); if (!card) return setTimeout(watchCall, 800);
    const sync = () => {
      if (card.hidden || !on()) { if (call) { call = null; draw(); } return; }
      cName.textContent = card.querySelector('.call-incoming-name')?.textContent || 'Someone';
      cAv.replaceChildren(); const a = card.querySelector('.call-incoming-avatar')?.firstElementChild; if (a) cAv.append(a.cloneNode(true));
      call = card; draw();
    };
    new MutationObserver(sync).observe(card, { attributes: true, attributeFilter: ['hidden'], childList: true });
    sync();
  }
  cNo.addEventListener('click', (e) => { e.stopPropagation(); call?.querySelector('.call-round-decline')?.click(); });
  cYes.addEventListener('click', (e) => { e.stopPropagation(); call?.querySelector('.call-round-accept')?.click(); });
  watchCall();

  // ---------- AI replies (from ai.js) ----------
  addEventListener('swift:ai', (e) => {
    const was = aiBusy; aiBusy = !!e.detail?.busy;
    if (was && !aiBusy && document.body.dataset.view !== 'ai' && on()) ping({ kind: 'ai', title: 'AI', body: 'Your answer is ready.', follow: () => go('AI') });
    draw();
  });

  document.addEventListener('viewchange', () => setTimeout(draw, 0));
  addEventListener('swift:setting', (e) => { if (!e.detail?.key || e.detail.key === 'island') draw(); });
  icons(); draw();
  window.swiftIsland = { ping, draw };
})();
