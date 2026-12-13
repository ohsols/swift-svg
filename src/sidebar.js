// Sidebar style: "custom" is swift's round dial menu; "compact" is a list of pages down the left like Achroma's.
// The first visit asks which one you want; Account → Activity and look can switch it any time.

(() => {
  const KEY = 'swift-sidebar';
  const dial = document.getElementById('dial');
  const items = [...dial.querySelectorAll('.dial-item')];
  const get = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  let nav = null;
  // with the island on, the island is the menu: no rail, no round menu, no bottom bar (island.js sets body.isl-only)
  const islOnly = () => document.body.classList.contains('isl-only');

  function build() {
    nav = document.createElement('nav'); nav.className = 'sb'; nav.setAttribute('aria-label', 'Pages');
    const head = document.createElement('div'); head.className = 'sb-head';
    const mark = document.querySelector('#menu-btn svg')?.cloneNode(true); if (mark) head.append(mark);
    const nm = document.createElement('b'); nm.textContent = 'swift'; head.append(nm);
    nav.append(head);
    const pages = document.createElement('div'); pages.className = 'sb-list';
    const sites = document.createElement('div'); sites.className = 'sb-sites';
    for (const it of items) {
      const b = document.createElement(it.tagName === 'A' ? 'a' : 'button'); b.className = 'sb-item';
      if (it.tagName === 'A') { b.href = it.href; b.addEventListener('click', (e) => { e.preventDefault(); window.activate?.(it); }); }
      else { b.type = 'button'; b.addEventListener('click', () => window.activate?.(it)); }
      b.dataset.view = it.dataset.view || it.dataset.name.toLowerCase();
      const ic = it.querySelector('svg, i')?.cloneNode(true); if (ic) b.append(ic);
      const t = document.createElement('span'); t.textContent = it.dataset.name; b.append(t);
      (it.tagName === 'A' ? sites : pages).append(b);
    }
    const sh = document.createElement('p'); sh.className = 'sb-h'; sh.textContent = 'Sites';
    nav.append(pages, sh, sites);
    document.body.append(nav);
    mark?.closest('.sb-head')?.addEventListener('click', () => window.activate?.(items[0]));
    window.lucide?.createIcons?.();
    sync(document.body.dataset.view || 'home');
  }
  function sync(view) { nav?.querySelectorAll('.sb-item').forEach((b) => b.classList.toggle('on', b.dataset.view === view)); }
  function set(mode) {
    try { localStorage.setItem(KEY, mode); } catch {}
    document.body.classList.toggle('sb-compact', mode === 'compact' && !islOnly());
    if (mode === 'compact' && !islOnly() && !nav) build();
  }
  document.addEventListener('viewchange', (e) => sync(e.detail));

  // Phones: the pages sit in a tab bar along the bottom, like an app, whichever sidebar was picked
  // (the round dial and the left rail both eat too much of a narrow screen).
  const phone = window.matchMedia('(max-width: 640px)');
  function fitPhone() {
    const bar = phone.matches && !islOnly();
    document.body.classList.toggle('sb-bottom', bar);
    if (bar && !nav) build();
    if (phone.matches) nav?.querySelector('.sb-item.on')?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }
  phone.addEventListener?.('change', fitPhone);
  fitPhone();
  document.addEventListener('viewchange', () => { if (phone.matches) nav?.querySelector('.sb-item.on')?.scrollIntoView?.({ block: 'nearest', inline: 'center', behavior: 'smooth' }); });

  function ask() {
    const scrim = document.createElement('div'); scrim.className = 'pf-scrim';
    const c = document.createElement('div'); c.className = 'dc-modal sb-ask'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-modal', 'true');
    const h = document.createElement('h3'); h.textContent = 'Pick your sidebar';
    const p = document.createElement('p'); p.textContent = 'You can change this later in Settings → Appearance.';
    const opts = document.createElement('div'); opts.className = 'sb-opts';
    const opt = (mode, title, sub) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'sb-opt';
      const pv = document.createElement('span'); pv.className = 'sb-pv ' + mode; for (let i = 0; i < 5; i++) pv.append(document.createElement('i'));
      const t = document.createElement('b'); t.textContent = title; const s = document.createElement('small'); s.textContent = sub;
      b.append(pv, t, s); b.addEventListener('click', () => { set(mode); scrim.remove(); setTimeout(askMotion, 400); });
      return b;
    };
    opts.append(opt('compact', 'Compact', 'Your pages listed down the left side.'), opt('custom', 'Custom', "swift's round menu that spins out from the logo."));
    c.append(h, p, opts); scrim.append(c); document.body.append(scrim);
  }

  // Second first-visit question: animations on or off (with a warning that they can lag slower computers).
  const MKEY = 'swift-motion-asked';
  function askMotion() {
    try { if (localStorage.getItem(MKEY)) return; } catch { return; }
    const scrim = document.createElement('div'); scrim.className = 'pf-scrim';
    const c = document.createElement('div'); c.className = 'dc-modal sb-ask'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-modal', 'true');
    const h = document.createElement('h3'); h.textContent = 'Animations on or off?';
    const p = document.createElement('p'); p.textContent = 'Moving waves, the written name, animated decorations and transitions. You can change this later in Settings → Appearance.';
    const warn = document.createElement('p'); warn.className = 'sb-warn'; warn.textContent = '⚠ Caution: animations may cause lag on slower computers and Chromebooks.';
    const opts = document.createElement('div'); opts.className = 'sb-opts';
    const opt = (on, title, sub) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'sb-opt';
      const t = document.createElement('b'); t.textContent = title; const sm = document.createElement('small'); sm.textContent = sub;
      b.append(t, sm);
      b.addEventListener('click', () => { try { localStorage.setItem(MKEY, '1'); } catch {} window.swiftSettings?.set('reduceMotion', !on); scrim.remove(); setTimeout(askNotify, 700); });
      return b;
    };
    opts.append(opt(true, 'On', 'Everything moves. Looks best.'), opt(false, 'Off', 'Still and smooth. Best for slower computers.'));
    c.append(h, p, warn, opts); scrim.append(c); document.body.append(scrim);
  }

  // Third first-visit question: real desktop notifications (the browser asks again to confirm).
  const NKEY = 'swift-notify-asked';
  function askNotify() {
    try { if (localStorage.getItem(NKEY)) return; } catch { return; }
    if (!('Notification' in window) || Notification.permission !== 'default') { try { localStorage.setItem(NKEY, '1'); } catch {} return; }
    const scrim = document.createElement('div'); scrim.className = 'pf-scrim';
    const c = document.createElement('div'); c.className = 'dc-modal sb-ask'; c.setAttribute('role', 'dialog'); c.setAttribute('aria-modal', 'true');
    const h = document.createElement('h3'); h.textContent = 'Want notifications?';
    const p = document.createElement('p'); p.textContent = 'Get a pop-up on your computer for messages, friend requests and calls, even when swift is in another tab. You can change this later in Settings → Notifications.';
    const opts = document.createElement('div'); opts.className = 'sb-opts';
    const opt = (yes, title, sub) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'sb-opt';
      const t = document.createElement('b'); t.textContent = title; const sm = document.createElement('small'); sm.textContent = sub;
      b.append(t, sm);
      b.addEventListener('click', async () => {
        try { localStorage.setItem(NKEY, '1'); } catch {}
        scrim.remove();
        if (!yes) return;
        const perm = await Notification.requestPermission().catch(() => 'denied');
        window.swiftSettings?.set('desktopNotify', perm === 'granted');
        if (perm === 'granted') { try { new Notification('swift', { body: "Notifications are on. You'll see messages and calls here.", silent: true }); } catch {} }
      });
      return b;
    };
    opts.append(opt(true, 'Yes, notify me', 'Your browser will ask you to allow it.'), opt(false, 'Not now', 'You can turn them on in Settings.'));
    c.append(h, p, opts); scrim.append(c); document.body.append(scrim);
  }

  window.swiftSidebar = { set, mode: () => get() || 'custom', phone: () => phone.matches, refresh() { set(get() || 'custom'); fitPhone(); } };
  const saved = get();
  if (saved) set(saved);
  else setTimeout(function wait() {
    // Wait for the intro animation and the guided tour to finish first.
    const tour = document.getElementById('tour');
    let toured = false; try { toured = !!localStorage.getItem('swift-tour'); } catch { toured = true; }
    if (get() || document.body.classList.contains('home-intro') || !toured || (tour && !tour.hidden)) return get() ? null : setTimeout(wait, 800);
    if (phone.matches) { set('custom'); askMotion(); return; } // phones always get the bottom bar, so don't ask
    if (islOnly()) { set('custom'); askMotion(); return; } // the island is the menu, so there's no sidebar to pick
    ask();
  }, 1500);
  if (saved) setTimeout(function waitM() { const tour = document.getElementById('tour'); let toured = false; try { toured = !!localStorage.getItem('swift-tour'); } catch {} if (document.body.classList.contains('home-intro') || !toured || (tour && !tour.hidden)) return setTimeout(waitM, 800); if (localStorage.getItem(MKEY)) askNotify(); else askMotion(); }, 1500);
})();
