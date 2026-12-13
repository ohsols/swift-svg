// Extras: live config + the swift+ check (swift-api), the home Discord widget, the 15-minute sponsor
// page for non-members, the guided tour and the changelog.
//
// swift+ is true for staff (Owner/Admin roles), anyone holding a "swift+" role, or anyone
// granted it on the swift API. Until you sign in to chat the site calls itself "swift", not "swift+".

(() => {
  const CFG = window.SWIFT_CONFIG || {};
  const API = (localStorage.getItem('swift-api-base') || CFG.api?.base || '').replace(/\/+$/, '');
  const $ = (id) => document.getElementById(id);
  const state = { plus: false, staff: false, reason: null, conf: {} };
  window.swiftPlus = state;

  // ---------- swift+ check ----------
  function paint() {
    const word = document.querySelector('.wordmark');
    if (word) word.textContent = state.plus ? 'swift+' : 'swift';
    document.title = state.plus ? 'swift+' : 'swift';
    const lab = document.querySelector('.dial-item[data-view="plus"] .label');
    if (lab) lab.textContent = state.plus ? 'swift+' : 'Upgrade';
    document.body.classList.toggle('is-plus', state.plus);
    document.dispatchEvent(new CustomEvent('swift:plus', { detail: state }));
  }
  async function check() {
    const token = window.swiftChat?.token;
    state.plus = state.staff = false; state.reason = null;
    if (token && API) {
      try {
        const r = await fetch(API + '/plus/me', { headers: { 'X-Swift-Session': token }, signal: AbortSignal.timeout(8000) });
        if (r.ok) Object.assign(state, await r.json());
      } catch { /* API unreachable: treated as not a member */ }
    }
    paint(); sponsorTimer();
  }
  paint();
  const waitChat = setInterval(() => {
    if (!window.swiftChat) return;
    clearInterval(waitChat);
    window.swiftChat.onMe((me) => { check(); });
  }, 60);

  // ---------- live config ----------
  async function loadConf() {
    if (!API) return;
    try { state.conf = await (await fetch(API + '/config', { signal: AbortSignal.timeout(8000) })).json(); } catch { return; }
    const d = state.conf.discord?.invite;
    if (d && /^https:\/\/(discord\.gg|discord\.com\/invite)\//.test(d)) { const w = $('discord-widget'); w.href = d; w.hidden = false; }
    sponsorTimer();
  }
  { const w = $('discord-widget'); if (w) w.hidden = false; } // default invite is in the markup
  loadConf();

  // ---------- sponsor page every N minutes (non-members only) ----------
  let adT = null;
  function sponsorTimer() {
    clearInterval(adT);
    const ads = state.conf.ads;
    if (state.plus || !ads?.enabled || !/^https:\/\//.test(ads.smartlink || '')) return;
    const every = Math.max(5, Number(ads.everyMinutes) || 15) * 60000;
    adT = setInterval(() => {
      if (document.hidden || state.plus || !$('ad-gate').hidden || !$('tour').hidden) return;
      const last = Number(localStorage.getItem('swift-ad-last') || 0);
      if (Date.now() - last < every) return;
      $('ad-open').href = ads.smartlink; $('ad-gate').hidden = false;
    }, 30000);
    if (!localStorage.getItem('swift-ad-last')) localStorage.setItem('swift-ad-last', String(Date.now()));
  }
  $('ad-open')?.addEventListener('click', () => { localStorage.setItem('swift-ad-last', String(Date.now())); $('ad-gate').hidden = true; });
  $('ad-plus')?.addEventListener('click', (e) => { e.preventDefault(); $('ad-gate').hidden = true; window.showView?.('plus'); });

  // ---------- tour: walks you round the real site, one page at a time ----------
  // view = the page to open for this step; spot = what to light up (the rest dims);
  // place 'corner' = no spotlight, the card waits bottom-right so the page is in full view.
  // the dial buttons themselves are 0×0 (the icon inside carries the size), so light up the icons
  const dialItems = () => [...document.querySelectorAll('#dial .dial-item')].filter((el) => el.style.visibility !== 'hidden' && Number(el.style.opacity) > 0.3).map((el) => el.querySelector('svg') || el);
  const STEPS = [
    { title: 'Welcome to swift', text: 'A fast browser, your games, Roblox, chat and an AI assistant in one place. Let\'s take a quick look around.', view: 'home', dim: true },
    { title: 'Pick your theme', text: 'What theme would you like? Tap one and the whole site recolours behind this card. You can change it any time in Settings.', view: 'home', themes: true },
    { title: 'The menu', text: 'This bird opens the menu. The icons fan out on a dial: scroll (or swipe) to spin it, tap one to open it.', view: 'home', dial: true, spot: () => [$('menu-btn'), ...dialItems()],
      // phones have a tab bar along the bottom instead of the dial
      phone: { text: 'Your pages live in this bar along the bottom. Swipe it sideways for more, tap one to open it.', dial: false, spot: () => [document.querySelector('.sb')] } },
    { title: 'Browse anything', text: 'Type a site or a search here. Pages load through the proxy, so they work where they usually don\'t.', view: 'home', spot: () => [document.querySelector('.urlbar')] },
    { title: 'Games', text: 'Every game plays right here in the page. Search, or just pick one.', view: 'games', place: 'corner' },
    { title: 'Music', text: 'Search any song, build a queue and sing along with synced lyrics.', view: 'music', place: 'corner' },
    { title: 'Movies', text: 'Movies and shows, streamed straight through swift.', view: 'movies', place: 'corner' },
    { title: 'Roblox', text: 'Sign in once, find experiences and friends, and press Play.', view: 'rbx', place: 'corner' },
    { title: 'Chat', text: 'Channels, DMs, friends and voice calls. Chat and play to earn coins, keep a daily streak, and spend coins in the Shop.', view: 'chat', place: 'corner' },
    { title: 'AI', text: 'Ask questions, get code, rewrite text.', view: 'ai', place: 'corner' },
    { title: 'Settings', text: 'Themes, tab cloak, panic key, your profile and what\'s new. You can replay this tour from Settings > About.', view: 'settings', place: 'corner' },
  ];
  let step = 0, placeT = null;

  function themeTiles() {
    const S = window.swiftSettings; const box = $('tour-themes');
    if (!S || !window.SWIFT_THEMES) { box.hidden = true; return; }
    const paint = () => [...box.children].forEach((b) => { const on = b.dataset.id === S.get('theme'); b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
    box.replaceChildren(...window.SWIFT_THEMES.map((t) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'set-theme'; b.dataset.id = t.id;
      b.setAttribute('role', 'radio'); b.setAttribute('aria-label', t.name);
      const art = document.createElement('span'); art.className = 'set-theme-art';
      art.style.background = `radial-gradient(120% 90% at 15% 115%, ${t.wave} 0%, transparent 62%), radial-gradient(90% 70% at 90% 125%, ${t.crest} 0%, transparent 58%), ${t.horizon}`;
      const name = document.createElement('span'); name.className = 'set-theme-name'; name.textContent = t.name;
      b.append(art, name);
      b.addEventListener('click', () => { S.set('theme', t.id); paint(); });
      return b;
    }));
    paint(); box.hidden = false;
  }

  // put the spotlight round the step's elements and the card beside them
  function place() {
    const s = cur(), card = $('tour-card'), spot = $('tour-spot'), M = 16;
    const els = s.spot ? s.spot().filter(Boolean) : [];
    const rects = els.map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height);
    $('tour').classList.toggle('dim', !!s.dim); // the theme step stays undimmed so you can see the colours change
    if (!rects.length) {
      spot.hidden = true;
      if (s.place === 'corner') {
        card.classList.add('placed');
        card.style.left = `${Math.max(M, innerWidth - card.offsetWidth - 24)}px`;
        const gap = window.swiftSidebar?.phone?.() ? 80 : 24; // stay above the phone tab bar
        card.style.top = `${Math.max(M, innerHeight - card.offsetHeight - gap)}px`;
        // narrow screens: no room beside anything, so the card sits along the bottom
        if (innerWidth < 600) card.style.left = `${M}px`;
      } else { card.classList.remove('placed'); card.style.left = ''; card.style.top = ''; }
      return;
    }
    const pad = 8;
    const r = { left: Math.min(...rects.map((x) => x.left)) - pad, top: Math.min(...rects.map((x) => x.top)) - pad, right: Math.max(...rects.map((x) => x.right)) + pad, bottom: Math.max(...rects.map((x) => x.bottom)) + pad };
    Object.assign(spot.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.right - r.left}px`, height: `${r.bottom - r.top}px` });
    spot.hidden = false;
    const w = card.offsetWidth, h = card.offsetHeight;
    let x, y;
    if (r.right + M + w <= innerWidth - M) { x = r.right + M; y = r.top; }            // to the right
    else if (r.bottom + M + h <= innerHeight - M) { x = r.left; y = r.bottom + M; }   // below
    else { x = r.left; y = r.top - M - h; }                                           // above
    card.classList.add('placed');
    card.style.left = `${Math.max(M, Math.min(x, innerWidth - w - M))}px`;
    card.style.top = `${Math.max(M, Math.min(y, innerHeight - h - M))}px`;
  }

  // a step can carry a `phone` override, used while the bottom tab bar is showing
  const cur = () => { const s = STEPS[step]; return s.phone && window.swiftSidebar?.phone?.() ? { ...s, ...s.phone } : s; };
  function tour() {
    const s = cur();
    if (s.view && document.body.dataset.view !== s.view) window.showView?.(s.view);
    if (s.dial) window.swiftDial?.open(); else if (window.swiftDial?.isOpen()) window.swiftDial.close();
    $('tour-step').textContent = `${step + 1} of ${STEPS.length}`;
    $('tour-title').textContent = s.title; $('tour-text').textContent = s.text;
    if (s.themes) themeTiles(); else $('tour-themes').hidden = true;
    $('tour-next').textContent = step === STEPS.length - 1 ? 'Done' : 'Next';
    const dots = $('tour-dots'); dots.replaceChildren(...STEPS.map((_, i) => { const d = document.createElement('i'); if (i === step) d.className = 'on'; return d; }));
    place();
    clearTimeout(placeT); placeT = setTimeout(place, s.dial ? 600 : 250); // again once the dial / page has settled
    $('tour-next').focus();
  }
  function startTour() { step = 0; $('tour').hidden = false; tour(); }
  function endTour() {
    $('tour').hidden = true; clearTimeout(placeT);
    window.swiftDial?.close();
    window.showView?.('home');
    localStorage.setItem('swift-tour', '1');
  }
  $('tour-next').addEventListener('click', () => { if (step >= STEPS.length - 1) endTour(); else { step++; tour(); } });
  // Skip means skip everything: the tour and every first-visit question after it (sidebar, animations,
  // notifications, recovery-code reminder). All of them can still be changed in Settings.
  function skipAll() {
    endTour();
    for (const k of ['swift-motion-asked', 'swift-notify-asked', 'swift-recovery-later']) { try { localStorage.setItem(k, '1'); } catch {} }
    try { if (!localStorage.getItem('swift-sidebar')) window.swiftSidebar?.set('custom'); } catch {}
    document.querySelectorAll('.sb-ask').forEach((m) => m.closest('.pf-scrim')?.remove());
  }
  $('tour-skip').addEventListener('click', skipAll);
  $('tour').addEventListener('click', (e) => e.stopPropagation()); // or the page's "click outside closes the dial" shuts the dial the tour just opened
  addEventListener('resize', () => { if (!$('tour').hidden) place(); });
  document.addEventListener('keydown', (e) => { if (!$('tour').hidden && e.key === 'Escape') { e.stopPropagation(); endTour(); } }, true);
  window.swiftTour = { start: startTour };
  if (!localStorage.getItem('swift-tour')) setTimeout(startTour, 2800);

  // ---------- touch: tap a chat message to show its tools (there's no hover on a phone or iPad) ----------
  const noHover = window.matchMedia('(hover: none)');
  document.addEventListener('click', (e) => {
    if (!noHover.matches) return;
    const m = e.target.closest?.('.dc-msg');
    document.querySelectorAll('.dc-msg.touch-on').forEach((x) => { if (x !== m) x.classList.remove('touch-on'); });
    if (m && !e.target.closest('button, a, input, textarea, img, video')) m.classList.toggle('touch-on');
  });

  // ---------- Redacted text (the owners' IPs in the admin panel): symbols that never stop changing ----------
const SCRAMBLE = '!@#$%^&*<>?/\|=+~0123456789ABCDEFabcdef';
const redactedEls = document.getElementsByClassName('redacted');
let scrambleTimer = null;
function scrambleOne(e) { let t = ''; for (let i = 0; i < +e.dataset.len; i++) t += SCRAMBLE[(Math.random() * SCRAMBLE.length) | 0]; e.textContent = t; }
window.swiftRedacted = (tag = 'span', cls = '', len = 13) => {
  const e = document.createElement(tag);
  e.className = (cls + ' redacted').trim(); e.dataset.len = len; e.title = 'Redacted'; e.setAttribute('aria-label', 'Redacted');
  scrambleOne(e);
  if (!scrambleTimer) scrambleTimer = setInterval(() => { if (!redactedEls.length) { clearInterval(scrambleTimer); scrambleTimer = null; return; } for (const x of redactedEls) scrambleOne(x); }, 70);
  return e;
};
window.swiftIsRedacted = (v) => v === '[redacted]';

// ---------- Shop on the dial: the shop sheet lives in Chat (it needs your account) ----------
  document.querySelector('.dial-item[data-name="Shop"]')?.addEventListener('click', () => {
    window.showView('chat');
    const open = () => window.swiftChat?.signedIn ? window.swiftHub?.open('shop') : null;
    if (!open()) window.swiftChat?.onMe?.((me) => { if (me && document.body.dataset.view === 'chat' && !window.__shopOpened) { window.__shopOpened = true; window.swiftHub?.open('shop'); } });
  });

  // ---------- changelog (Settings > What's new) ----------
  window.SWIFT_CHANGELOG = [
    ['December 2026', 'The big update', [
      'Chat rebuilt: channels, direct messages, friends and voice rooms, all on your swift account.',
      'Wallet, coin shop, daily streaks and a profile editor. Staff get an admin panel.',
      'New intro, a guided tour, and a Discord widget on the home page.',
      'swift+ check: the site says swift+ only for members and staff; members never see sponsor pages.',
    ]],
    ['November 2026', 'Settings and browsing', [
      'Settings page with themes, tab cloak and a panic key.',
      'Browser moved to the Scramjet engine with a configurable relay.',
    ]],
  ];
})();
