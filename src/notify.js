// Notifications: mentions, replies, DMs, friend requests, gifts, trades, giveaway wins and warnings.
// The swift server keeps them (GET /notifications); this file polls for new ones, shows each as a
// pop-up card in the top right (click to open it, hover to keep it), keeps the bell's unread count,
// and adds the Inbox tab to the hub. Sound and desktop notifications: Settings → Notifications.
// Text is set with textContent only.

(() => {
  const C = () => window.swiftChat;
  const PREFS_KEY = 'swift-notify-prefs';
  const SEEN_KEY = 'swift-notify-seen';
  const SHOW_MS = 7000;
  const KINDS = {
    mention: ['at-sign', 'Mention'], reply: ['reply', 'Reply'], dm: ['message-circle', 'Direct message'],
    friend: ['user-plus', 'Friends'], gift: ['gift', 'Gift'], trade: ['repeat', 'Trade'],
    giveaway: ['party-popper', 'Giveaway'], warning: ['shield-alert', 'Staff'],
    call: ['phone-missed', 'Missed call'],
  };

  const prefs = (() => { try { return { popups: true, desktop: false, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { return { popups: true, desktop: false }; } })();
  const savePrefs = () => { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch {} };
  let seen = Number(localStorage.getItem(SEEN_KEY) || 0);
  const desktopOn = () => !!window.swiftSettings?.get('desktopNotify');
  if (prefs.desktop) { window.swiftSettings?.set('desktopNotify', true); delete prefs.desktop; savePrefs(); }   // moved to Settings
  const setSeen = (id) => { if (id > seen) { seen = id; try { localStorage.setItem(SEEN_KEY, String(id)); } catch {} } };

  const badge = document.getElementById('chat-inbox-n');
  const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };
  const icon = (name) => { const i = document.createElement('i'); i.setAttribute('data-lucide', name); return i; };
  const ago = (ms) => { const s = Math.round((Date.now() - ms) / 1000); return s < 45 ? 'now' : s < 3600 ? `${Math.round(s / 60)}m` : s < 86400 ? `${Math.round(s / 3600)}h` : `${Math.round(s / 86400)}d`; };

  function setUnread(n) {
    if (!badge) return;
    badge.hidden = !n; badge.textContent = n > 99 ? '99+' : String(n);
  }

  // Go wherever the notification points: a message, a hub page, or someone's profile.
  function follow(n) {
    const l = n.link || {};
    markRead([n.id]);
    if (l.channel) return C()?.openAt(l);
    if (l.page === 'friends') { if (C()?.openFriends) C().openFriends(); else window.showView?.('chat'); return; }
    if (l.page) return window.swiftHub?.open(l.page);
    if (l.user) { window.showView?.('chat'); setTimeout(() => C()?.showProfile(l.user), 300); }
  }

  // ---------- pop-up cards ----------
  let stack = null;
  function card(n) {
    if (!stack) { stack = el('div', 'nt-stack'); stack.setAttribute('aria-live', 'polite'); document.body.append(stack); }
    const [ic, label] = KINDS[n.kind] || ['bell', 'swift'];
    const c = el('div', 'nt-card'); c.setAttribute('role', 'status'); c.style.setProperty('--nt-ms', SHOW_MS + 'ms');
    const src = el('div', 'nt-src'); src.append(icon(ic), el('span', 'nt-label', `${label} · ${ago(n.at)}`));
    const x = el('button', 'nt-close'); x.type = 'button'; x.setAttribute('aria-label', 'Dismiss'); x.append(icon('x'));
    src.append(x);
    const main = el('div', 'nt-main');
    const media = el('div', 'nt-media');
    if (n.actor && C()?.avatar) media.append(C().avatar(n.actor, 34)); else { media.classList.add('icon'); media.append(icon(ic)); }
    const text = el('div', 'nt-text'); text.append(el('div', 'nt-title', n.title)); if (n.body) text.append(el('div', 'nt-body', n.body));
    main.append(media, text);
    const bar = el('div', 'nt-bar');
    c.append(src, main, bar);
    let left = SHOW_MS, started = Date.now(), timer = null;
    const leave = () => { clearTimeout(timer); c.classList.add('leaving'); setTimeout(() => c.remove(), 200); };
    const run = () => { started = Date.now(); timer = setTimeout(leave, left); };
    c.addEventListener('mouseenter', () => { clearTimeout(timer); left -= Date.now() - started; });
    c.addEventListener('mouseleave', run);
    x.addEventListener('click', (e) => { e.stopPropagation(); leave(); });
    if (n.link) { c.classList.add('clickable'); c.addEventListener('click', () => { follow(n); leave(); }); }
    stack.prepend(c);
    while (stack.children.length > 4) stack.lastElementChild.remove();
    window.lucide?.createIcons?.();
    run();
  }

  function desktop(n) {
    if (!desktopOn() || !('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
    try { const d = new Notification(n.title, { body: n.body || '', tag: 'swift-' + n.id, silent: true }); d.onclick = () => { window.focus(); follow(n); d.close(); }; } catch {}
  }

  // Don't pop up something the person is already looking at (a message in the open channel).
  const lookingAt = (n) => !document.hidden && document.body.dataset.view === 'chat' && n.link?.channel && document.querySelector(`.dc-msg[data-id="${n.link.message}"]`);

  // ---------- polling ----------
  let busy = false, first = true;
  async function poll() {
    if (busy || !C()?.signedIn) return;
    busy = true;
    try {
      const d = await C().api(`/notifications?since=${first ? 0 : seen}`);
      setUnread(d.unread);
      const fresh = d.notifications.filter((n) => n.id > seen && !n.read).reverse();
      if (!first || seen) {   // the very first visit only sets the mark; nothing pops up for old news
        let sounded = false;
        if (fresh.some((n) => n.kind === 'friend')) C()?.reloadFriends?.();   // a request or an accept: the lists change now, not on the next visit
        for (const n of fresh) {
          if (lookingAt(n)) { markRead([n.id]); continue; }
          if (prefs.popups && !window.swiftIsland?.ping({ ...n, follow: () => follow(n) })) card(n);
          desktop(n);
          if (!sounded) { window.swiftSounds?.notify(); sounded = true; }
        }
      }
      if (d.notifications.length) setSeen(d.notifications[0].id);
      first = false;
      if (inboxOpen) drawInbox(false);
    } catch {} finally { busy = false; }
  }
  async function markRead(ids) { try { const d = await C().api('/notifications/read', { method: 'POST', body: { ids } }); setUnread(d.unread); } catch {} }

  // ---------- Inbox tab in the hub ----------
  let inboxOpen = false, inboxBody = null;
  async function inbox() {
    inboxOpen = true;
    inboxBody = document.getElementById('hub-body');
    await drawInbox(true);
  }
  async function drawInbox(full) {
    if (!inboxBody || !document.querySelector('.hub-tab.on[data-k="inbox"]')) { inboxOpen = false; return; }
    const d = await C().api('/notifications');
    setUnread(d.unread);
    const wrap = el('div', 'adm-pane');
    const tools = el('div', 'nt-tools');
    const all = el('button', 'btn-ghost sm', 'Mark all read'); all.type = 'button'; all.addEventListener('click', async () => { await markRead([]); drawInbox(true); });
    const clr = el('button', 'btn-ghost sm', 'Clear'); clr.type = 'button'; clr.addEventListener('click', async () => { if (!(await window.swiftAsk.confirm({ title: 'Clear all notifications?', ok: 'Clear', danger: true }))) return; await C().api('/notifications', { method: 'DELETE' }); setUnread(0); drawInbox(true); });
    tools.append(all, clr); wrap.append(tools);
    const list = el('div', 'hub-users');
    for (const n of d.notifications) {
      const [ic, label] = KINDS[n.kind] || ['bell', 'swift'];
      const row = el('button', 'hub-urow nt-row' + (n.read ? '' : ' unread')); row.type = 'button';
      const media = el('div', 'nt-media'); if (n.actor) media.append(C().avatar(n.actor, 34)); else { media.classList.add('icon'); media.append(icon(ic)); }
      const t = el('div', 'hub-uinfo'); t.append(el('b', '', n.title)); if (n.body) t.append(el('small', '', n.body)); t.append(el('small', 'ip', `${label} · ${ago(n.at)}`));
      row.append(media, t);
      row.addEventListener('click', () => { window.swiftHub?.close(); follow(n); });
      list.append(row);
    }
    if (!d.notifications.length) list.append(el('p', 'cx-empty', "You're all caught up."));
    wrap.append(list);
    if (full) {
      wrap.append(el('p', 'adm-h', 'Settings'));
      const opt = (key, label, onOn) => {
        const l = el('label', 'adm-bit'); const c = el('input'); c.type = 'checkbox'; c.checked = !!prefs[key];
        c.addEventListener('change', async () => { prefs[key] = c.checked; if (c.checked && onOn && !(await onOn())) { prefs[key] = c.checked = false; } savePrefs(); });
        l.append(c, el('span', '', label)); wrap.append(l);
      };
      opt('popups', 'Pop-up cards in swift');
      const more = el('button', 'btn-ghost', 'Sounds & desktop notifications');
      more.type = 'button'; more.addEventListener('click', () => { window.showView?.('settings'); window.swiftSettingsOpen?.('notifications'); });
      wrap.append(more);
    }
    inboxBody.replaceChildren(wrap);
    window.lucide?.createIcons?.();
  }

  // Register the Inbox tab and the bell once the hub and chat are ready.
  const wait = setInterval(() => {
    if (!window.swiftChat || !window.swiftHub) return;
    clearInterval(wait);
    window.swiftHub.addPage?.('inbox', 'Inbox', inbox);
    document.getElementById('chat-open-inbox')?.addEventListener('click', () => window.swiftHub.open('inbox'));
    C().onMe((me) => { if (me) { first = true; poll(); } else setUnread(0); });
    setInterval(() => { if (!document.hidden) poll(); }, 6000);
    setInterval(() => { if (document.hidden && desktopOn()) poll(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  }, 50);
})();
