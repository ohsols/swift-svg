// Chat: a Discord-style client for the swift server.
// swift accounts carry friends, roles, coins and streaks. Layout: channel/DM sidebar with your
// account panel at the bottom, message column, member list on the right. Voice rooms are voice.js, the
// wallet / shop / profile / admin sheet is hub.js; both use window.swiftChat.
// Message text is only ever shown with textContent, never as HTML.

(() => {
  const CFG = window.SWIFT_CONFIG?.chat || {};
  const BASE = (localStorage.getItem('swift-chat-base') || CFG.base || 'https://api.nicherealty.org/api').replace(/\/+$/, '');
  const ORIGIN = new URL(BASE).origin;
  const TOKEN_KEY = 'swift-chat-token';
  const POLL_MS = 3000;
  const GROUP_MS = 7 * 60 * 1000;

  const $ = (id) => document.getElementById(id);
  const authEl = $('chat-auth'), authForm = $('chat-auth-form'), authErr = $('chat-auth-error');
  const authSwap = $('chat-auth-swap'), authTitle = $('chat-auth-title'), authSubmit = $('chat-auth-submit');
  const appEl = $('chat-app'), listEl = $('chat-messages'), form = $('chat-form'), box = $('chat-text'), errEl = $('chat-error');
  const sideTabs = $('cx-tabs'), sideList = $('cx-list'), barTitle = $('cx-title'), barSub = $('cx-sub');
  const membersEl = $('dc-members');

  let token = localStorage.getItem(TOKEN_KEY) || '';
  let me = null;
  let layout = { categories: [], channels: [] }, blocked = new Set(), slowmode = 0;
  let friends = { friends: [], incoming: [], outgoing: [], conversations: [] };
  let roleList = [], members = [], onlineIds = new Set(), membersAt = 0;
  let tab = 'channels', channel = null, channelMeta = null;
  let lastSync = 0;   // server time of the last poll, so edits, reactions and votes on shown messages come through
  let lastId = 0, lastMsg = null, lastDay = '', pollTimer = null, loading = 0, creating = false, replyTo = null;
  const listeners = [];

  // ---------- api ----------
  async function api(path, { method = 'GET', body, keepalive = false } = {}) {
    const headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (token) headers['X-Swift-Session'] = token;
    let res;
    try { res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined, keepalive, signal: keepalive ? undefined : AbortSignal.timeout(20000) }); }
    catch { throw Object.assign(new Error("Can't reach the chat server."), { status: 0 }); }
    const t = res.headers.get('X-Swift-Session');
    if (t) setToken(t);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status, data });
    return data;
  }
  function setToken(t) { token = t || ''; token ? localStorage.setItem(TOKEN_KEY, token) : localStorage.removeItem(TOKEN_KEY); }

  // ---------- helpers ----------
  const hue = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const nameOf = (u) => u.display_name || u.username;
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  const icon = (name) => { const i = el('i'); i.dataset.lucide = name; return i; };
  const refreshIcons = () => { try { window.lucide?.createIcons(); } catch {} };
  const imgUrl = (p) => (!p ? null : /^https?:/.test(p) ? p : ORIGIN + (p.startsWith('/') ? p : '/' + p));
  const flash = (msg) => { errEl.textContent = msg; errEl.hidden = !msg; if (msg) setTimeout(() => { if (errEl.textContent === msg) errEl.hidden = true; }, 5000); };
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const dayKey = (ms) => new Date(ms).toDateString();
  function dayLabel(ms) {
    const d = new Date(ms), now = new Date();
    if (d.toDateString() === now.toDateString()) return 'Today';
    if (d.toDateString() === new Date(now - 864e5).toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
  }
  // Discord decorations and effects (catalog in cosmetics-catalog.js, images from Discord's CDN).
  const COS = window.SWIFT_COSMETICS || { decorations: [], effects: [] };
  const decoUrl = (asset, size) => `https://cdn.discordapp.com/avatar-decoration-presets/${asset}.png?size=${[64, 128, 256].find((v) => v >= size * 1.2 * (window.devicePixelRatio || 1)) || 256}&passthrough=true`;
  const findEffect = (v) => { const id = String(v || '').replace(/^x:/, ''); const e = COS.effects.find((x) => x[0] === id); return e ? { id: e[0], title: e[1], thumb: e[2], loop: e[3] || e[4], still: e[4] || e[2] } : null; };
  const findDeco = (v) => { const a = String(v || '').replace(/^d:/, ''); const d = COS.decorations.find((x) => x[0] === a); return d ? { asset: d[0], label: d[1] } : null; };
  const reduceMotion = () => !!window.swiftReduceMotion?.();
  function avatar(u, size = 36) {
    const a = el('span', 'dc-av'); a.style.setProperty('--sz', size + 'px');
    const src = imgUrl(u.avatar_image);
    if (src) { const im = el('img'); im.src = src; im.alt = ''; im.loading = 'lazy'; a.append(im); }
    else { a.textContent = (nameOf(u)[0] || '?').toUpperCase(); a.style.background = `hsl(${hue(u.username)} 32% 30%)`; }
    if (u.decoration && u.decoration.startsWith('d:')) {
      const asset = u.decoration.slice(2);
      if (/^(a_)?[0-9a-f]{32}$/.test(asset)) { const d = el('img', 'dc-ddeco'); d.src = decoUrl(asset, size); d.alt = ''; d.loading = 'lazy'; d.onerror = () => d.remove(); a.classList.add('has-ddeco'); a.append(d); }
    }
    return a;
  }
  function streakEl(n) { const s = el('span', 'dc-streak'); s.title = `${n}-day streak`; s.append(icon('flame'), el('b', '', String(n))); return s; }
  function stamp(ms) {
    const d = new Date(ms), l = dayLabel(ms);
    return (l === 'Today' ? '' : l === 'Yesterday' ? 'Yesterday at ' : d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ') + clock(ms);
  }
  // Role colours can be a gradient (color -> color2), like Achroma: names fade left to right,
  // dots and pills get a diagonal fill.
  function paintName(n, c, c2) {
    Object.assign(n.style, { backgroundImage: '', webkitBackgroundClip: '', backgroundClip: '', webkitTextFillColor: '', color: '' });
    n.classList.remove('grad-name');
    if (!c) return n;
    n.style.color = c;
    // c → c2 → c, twice as wide as the name, slid along by the grad-name animation: a seamless moving loop.
    if (c2) { Object.assign(n.style, { backgroundImage: `linear-gradient(90deg, ${c}, ${c2}, ${c})`, webkitBackgroundClip: 'text', backgroundClip: 'text', webkitTextFillColor: 'transparent' }); n.classList.add('grad-name'); }
    return n;
  }
  function paintFill(n, c, c2, fallback = 'var(--mist-2)') { n.style.background = c ? (c2 ? `linear-gradient(135deg, ${c}, ${c2}, ${c})` : c) : fallback; n.classList.toggle('grad-fill', !!(c && c2)); return n; }
  // A shop name colour beats the role colour.
  function paintUserName(n, u, role) { const r = role || u.role; return u.name_color ? paintName(n, u.name_color) : paintName(n, r?.color, r?.color2); }
  function nameEl(u, role) { return paintUserName(el('span', 'dc-name', nameOf(u)), u, role); }

  // ---------- profile card: click a name or avatar ----------
  let card = null;
  function closeCard() { card?.closest('.pf-scrim')?.remove(); card?.remove(); card = null; }
  document.addEventListener('pointerdown', (e) => { if (card && !card.contains(e.target) && !e.target.closest?.('.dc-gift-pop, .dc-emoji-pop, .pf-rolemenu')) closeCard(); }, true); // the role menu sits outside the card
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCard(); });
  function clickable(node, uid) {
    node.classList.add('dc-clickable'); node.tabIndex = 0; node.setAttribute('role', 'button');
    const go = (e) => { e.stopPropagation(); showProfile(uid, node); };
    node.addEventListener('click', go);
    node.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } });
    onRightClick(node, uid);
    return node;
  }

  // ---------- friends: one place for every friend action, with a pop-up saying what happened ----------
  // fold a fresh /users/{id} answer into the friends lists, so every button agrees with the server
  function syncRel(u) {
    if (!u?.friend || u.friend === 'self') return;
    const was = relOf(u.id);
    for (const k of ['friends', 'incoming', 'outgoing']) friends[k] = friends[k].filter((f) => f.id !== u.id);
    if (u.friend in friends) friends[u.friend].push(u);
    if (was !== u.friend) { if (tab === 'friends') drawSide(); else drawTabs(); }
  }
  const relOf = (id) => (friends.friends.some((f) => f.id === id) ? 'friends' : friends.incoming.some((f) => f.id === id) ? 'incoming' : friends.outgoing.some((f) => f.id === id) ? 'outgoing' : 'none');
  // a short note in the island (or a toast when the island is off)
  function toast(text, u) {
    if (window.swiftIsland?.ping({ kind: 'friend', actor: u || null, title: text, body: text })) return;
    const t = el('div', 'sw-toast'); t.setAttribute('role', 'status'); if (u) t.append(avatar(u, 24)); t.append(el('span', '', u ? `${nameOf(u)}: ${text}` : text));
    document.body.append(t); setTimeout(() => t.classList.add('out'), 2600); setTimeout(() => t.remove(), 3000);
  }
  async function friendAct(u, act) {
    try {
      if (act === 'remove' && !(await window.swiftAsk.confirm({ title: 'Remove friend?', text: `${nameOf(u)} will be removed from your friends. You can add them again later.`, ok: 'Remove friend', danger: true }))) return false;
      const path = act === 'remove' ? `/users/${u.id}/friend` : `/users/${u.id}/friend-request`;
      const d = await api(path, { method: act === 'add' || act === 'accept' ? 'POST' : 'DELETE' });
      toast({ add: d.status === 'friends' ? "You're now friends" : 'Friend request sent', accept: "You're now friends", decline: 'Request declined', cancel: 'Request cancelled', remove: 'Removed from friends' }[act], u);
    } catch (e) { toast(e.message); return false; }
    await loadFriends();
    if (tab === 'friends' || tab === 'dms') drawSide(); else drawTabs();
    if (card?.isConnected && card.dataset.uid === String(u.id)) showProfile(u.id, null, true);
    return true;
  }
  // the friend buttons for someone, by where you stand with them
  function friendButtons(u, btn) {
    const rel = relOf(u.id);
    if (rel === 'friends') {
      const b = btn('Friends', 'user-check', 'glass pf-friends', () => friendAct(u, 'remove')); b.title = 'Remove friend';
      b.addEventListener('mouseenter', () => { b.lastChild.textContent = 'Remove friend'; }); b.addEventListener('mouseleave', () => { b.lastChild.textContent = 'Friends'; });
      return [b];
    }
    if (rel === 'outgoing') {
      const b = btn('Pending', 'clock', 'glass pf-pending', () => friendAct(u, 'cancel')); b.title = 'Cancel request';
      b.addEventListener('mouseenter', () => { b.lastChild.textContent = 'Cancel request'; }); b.addEventListener('mouseleave', () => { b.lastChild.textContent = 'Pending'; });
      return [b];
    }
    if (rel === 'incoming') {
      const pair = el('div', 'pf-pair'); const no = btn('', 'x', 'glass icon pf-decline', () => friendAct(u, 'decline')); no.title = 'Decline request'; no.setAttribute('aria-label', 'Decline request');
      pair.append(btn('Accept', 'check', 'primary', () => friendAct(u, 'accept')), no); return [pair];
    }
    return [btn('Add friend', 'user-plus', 'primary', () => friendAct(u, 'add'))];
  }

  // ---------- right-click on a person: their menu ----------
  const userCache = new Map();
  async function userFor(uid) {
    const hit = userCache.get(uid) || members.find((m) => m.id === uid) || [...friends.friends, ...friends.incoming, ...friends.outgoing].find((m) => m.id === uid);
    if (hit) return hit;
    try { const u = await api(`/users/${uid}`); userCache.set(uid, u); return u; } catch { return null; }
  }
  function onRightClick(node, uid) {
    node.addEventListener('contextmenu', async (e) => {
      e.preventDefault(); e.stopPropagation();
      let u = await userFor(uid); if (!u) return;
      // ask the server where you stand right now (they may have accepted or removed you since)
      try { const f = await api(`/users/${uid}`); userCache.set(uid, f); syncRel(f); u = f; } catch {}
      userMenu(u, e.clientX, e.clientY);
    });
  }
  let menuEl = null;
  function closeMenu() { menuEl?.remove(); menuEl = null; }
  document.addEventListener('pointerdown', (e) => { if (menuEl && !menuEl.contains(e.target)) closeMenu(); }, true);
  document.addEventListener('keydown', (e) => { if (menuEl && e.key === 'Escape') closeMenu(); });
  addEventListener('blur', closeMenu); addEventListener('resize', closeMenu);
  function userMenu(u, x, y) {
    closeMenu();
    const mn = el('div', 'dc-ctx'); mn.setAttribute('role', 'menu'); menuEl = mn;
    const head = el('div', 'dc-ctx-head'); head.append(avatar(u, 28), el('b', '', nameOf(u)), el('small', '', '@' + u.username)); mn.append(head);
    const item = (label, ic, fn, cls = '') => { const b = el('button', 'dc-ctx-i ' + cls); b.type = 'button'; b.setAttribute('role', 'menuitem'); b.append(icon(ic), el('span', '', label)); b.addEventListener('click', () => { closeMenu(); fn(); }); mn.append(b); return b; };
    const sep = () => mn.append(el('hr', 'dc-ctx-sep'));
    const self = u.id === me?.id;
    item('View profile', 'user', () => showProfile(u.id, document.body));
    if (!self) {
      item('Message', 'message-circle', () => openDM(u));
      sep();
      const rel = relOf(u.id);
      if (rel === 'friends') item('Remove friend', 'user-minus', () => friendAct(u, 'remove'), 'bad');
      else if (rel === 'outgoing') item('Cancel friend request', 'user-x', () => friendAct(u, 'cancel'));
      else if (rel === 'incoming') { item('Accept friend request', 'user-check', () => friendAct(u, 'accept')); item('Decline friend request', 'user-x', () => friendAct(u, 'decline')); }
      else item('Add friend', 'user-plus', () => friendAct(u, 'add'));
    }
    sep();
    if (channel && channelMeta?.kind !== 'voice') item('Mention', 'at-sign', () => { window.showView?.('chat'); box.value += (box.value && !box.value.endsWith(' ') ? ' ' : '') + '@' + u.username + ' '; box.focus(); });
    item('Copy username', 'copy', () => { navigator.clipboard?.writeText(u.username); toast('Username copied'); });
    if (!self) {
      sep();
      item(blocked.has(u.id) ? 'Unblock' : 'Block', 'ban', () => toggleBlock(u), 'bad');
      item('Report', 'flag', () => reportFlow(`/users/${u.id}/report`, 'account'), 'bad');
    }
    document.body.append(mn); refreshIcons();
    // keep it on screen
    const r = mn.getBoundingClientRect();
    mn.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
    mn.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
    mn.querySelector('.dc-ctx-i')?.focus();
    mn.addEventListener('keydown', (e) => {
      const its = [...mn.querySelectorAll('.dc-ctx-i')]; const i = its.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); its[(i + 1) % its.length].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); its[(i - 1 + its.length) % its.length].focus(); }
    });
  }
  // A centred glass card like Achroma's: banner, big avatar, name + role pill, bio, action grid, joined line;
  // staff get a second column with moderation tools.
  // refresh: redraw the card that's already open (after a role change) instead of closing and reopening it
  const myRank = () => Math.max(0, ...(me?.roles || []).filter((x) => x.permissions).map((x) => x.position || 0)); // you can only give/take roles below this
  function rolesChanged(uid) { showProfile(uid, null, true); if (uid === me?.id) window.swiftChat?.reloadMe(); }
  async function showProfile(uid, anchor, refresh = false) {
    let c;
    if (refresh && card?.isConnected) c = card;
    else {
      closeCard();
      const scrim = el('div', 'pf-scrim');
      c = el('div', 'dc-profile pf'); c.setAttribute('role', 'dialog'); c.setAttribute('aria-modal', 'true');
      const sk = el('div', 'pf-skel'); sk.append(el('div', 'pf-banner'), el('div', 'pf-skel-av'), el('div', 'pf-skel-line'), el('div', 'pf-skel-line short'));
      c.append(sk); scrim.append(c); document.body.append(scrim); card = c;
    }
    let u;
    try { u = await api(`/users/${uid}`); } catch (e) { if (card === c) c.replaceChildren(el('p', 'dc-profile-load', e.message)); return; }
    if (card !== c) return;
    c.querySelectorAll('.dc-fx').forEach((f) => f.remove()); // a refresh draws the effect again
    c.dataset.uid = String(u.id);
    const h = hue(u.username); c.style.setProperty('--h', h);
    const color = u.name_color || u.role?.color; if (color) c.style.setProperty('--accent', color);
    // their own card colour, if they picked one (otherwise it follows the viewer's theme)
    c.classList.toggle('has-card', !!u.card_color); if (u.card_color) c.style.setProperty('--card', u.card_color); else c.style.removeProperty('--card');
    const main = el('div', 'pf-main');
    // a card with a Discord effect is tall and narrow (the effects are drawn for 450x880), so the whole effect shows
    // ...but staff see their tools under it, which make it too tall for a portrait: they get the two-column card
    // straight away, so it doesn't jump from one layout to the other once the tools load.
    const staffView = u.friend !== 'self' && !!(me.perms?.staff || me.perms?.moderate || me.perms?.manage_roles);
    c.classList.toggle('pf-fxcard', !staffView && !!(u.effect && u.effect.startsWith('x:') && findEffect(u.effect)));
    if (u.effect && u.effect.startsWith('x:')) { const e = findEffect(u.effect); if (e) { const fx = el('img', 'dc-fx dc-dfx'); fx.src = reduceMotion() ? e.still : e.loop; fx.alt = ''; fx.setAttribute('aria-hidden', 'true'); fx.onerror = () => fx.remove(); c.append(fx); } }
    const x = el('button', 'pf-close'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.append(icon('x')); x.addEventListener('click', closeCard);
    const banner = el('div', 'pf-banner');
    if (u.banner_image) { banner.classList.add('has-img'); const bi = el('img', 'pf-banner-img'); bi.src = imgUrl(u.banner_image); bi.alt = ''; banner.append(bi); }
    else if (u.banner_color) { banner.classList.add('has-color'); banner.style.background = u.banner_color; }
    else banner.classList.add('plain');   // no banner set: plain black
    const avw = el('div', 'pf-avwrap'); const av = avatar(u, 84); avw.append(av);
    // Presence like Achroma: a dot on the avatar (green online, yellow idle, red do not disturb, grey offline).
    const pres = !u.online ? 'offline' : u.status === 'away' ? 'away' : u.status === 'dnd' ? 'dnd' : 'online';
    const dot = el('span', 'pf-dot', ''); dot.dataset.status = pres; dot.title = { online: 'Online', away: 'Idle', dnd: 'Do not disturb', offline: 'Offline' }[pres]; avw.append(dot);
    banner.append(avw);
    // Custom status as a speech bubble on the banner, beside the avatar.
    if (u.status_text) { const b = el('span', 'pf-bubble', u.status_text); b.title = u.status_text; banner.append(b); }
    if (u.streak) { const st = el('span', 'pf-streak'); st.append(icon('flame'), el('span', '', String(u.streak))); st.title = `${u.streak}-day streak`; banner.append(st); }
    const ct = el('div', 'pf-content');
    // Achroma layout: left column has who they are and their roles; right column has activity, connections and staff tools.
    const right = el('div', 'pf-right');
    const nmRow = el('div', 'pf-nmrow'); const nm = nameEl(u); nm.classList.add('pf-name'); nmRow.append(nm);
    if (u.title) nmRow.append(el('span', 'pf-tag', u.title));
    ct.append(nmRow, el('p', 'pf-user', '@' + u.username));
    if (u.bio) ct.append(el('p', 'pf-bio', u.bio));
    const roles = (u.roles || []).filter((r) => r.position > 0);
    const canRoles = u.friend !== 'self' ? !!me.perms?.manage_roles : !!me.perms?.manage_roles;
    if (roles.length || canRoles) {
      ct.append(el('hr', 'pf-hr'), el('p', 'pf-sec', 'Roles'));
      const pills = el('div', 'pf-pills');
      for (const r of roles) {
        const p = el('span', 'pf-pill'); const d = paintFill(el('i', 'adm-dot'), r.color, r.color2); p.append(d, el('span', '', r.name));
        if (canRoles && r.position < myRank()) { const x = el('button', 'pf-pill-x'); x.type = 'button'; x.setAttribute('aria-label', `Remove ${r.name}`); x.textContent = '×';
          x.addEventListener('click', async () => { try { await api(`/users/${u.id}/roles/${r.id}`, { method: 'DELETE' }); rolesChanged(u.id); } catch (e) { flash(e.message); } }); p.append(x); }
        pills.append(p);
      }
      if (canRoles) {
        const add = el('button', 'pf-pill-add'); add.type = 'button'; add.setAttribute('aria-label', 'Add role'); add.title = 'Add role'; add.append(icon('plus'));
        add.addEventListener('click', async () => {
          const old = document.querySelector('.pf-rolemenu'); if (old) { old.remove(); return; }
          let all = roleList; if (!all.length) { try { all = (await api('/roles')).roles || []; roleList = all; } catch {} }
          const have = new Set(roles.map((r) => r.id));
          // Like Achroma's role menu: 230px popup, search box on top, short scrolling list.
          const mn = el('div', 'pf-rolemenu');
          const myPos = Math.max(0, ...(me.roles || []).filter((x) => x.permissions).map((x) => x.position || 0));
          const opts = all.filter((r) => r.position > 0 && r.position < myPos && !have.has(r.id));
          const find = el('input', 'pf-rolemenu-find'); find.type = 'search'; find.placeholder = 'Search roles'; find.setAttribute('aria-label', 'Search roles');
          const list = el('div', 'pf-rolemenu-list');
          const draw = () => {
            const qv = find.value.trim().toLowerCase(); list.replaceChildren();
            const shown = opts.filter((r) => !qv || r.name.toLowerCase().includes(qv));
            if (!shown.length) list.append(el('p', 'pf-menu-empty', opts.length ? 'No match.' : 'No other roles.'));
            for (const r of shown) {
              const b = el('button', 'pf-rolemenu-i'); b.type = 'button'; const d = paintFill(el('i', 'pf-rolemenu-dot'), r.color, r.color2); b.append(d, el('span', '', r.name));
              b.addEventListener('click', async () => { mn.remove(); try { await api(`/users/${u.id}/roles`, { method: 'POST', body: { role_id: r.id } }); rolesChanged(u.id); } catch (e) { flash(e.message); } });
              list.append(b);
            }
          };
          find.addEventListener('input', draw);
          find.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); mn.remove(); } else if (e.key === 'Enter') list.querySelector('button')?.click(); });
          mn.append(find, list); draw(); setTimeout(() => find.focus(), 0);
          document.body.append(mn);
          const r = add.getBoundingClientRect(); // already in screen pixels, zoom included
          mn.style.position = 'fixed'; mn.style.zIndex = '400';
          mn.style.left = Math.max(8, Math.min(r.left, innerWidth - 240)) + 'px';
          const below = innerHeight - r.bottom;
          if (below > 180) mn.style.top = (r.bottom + 6) + 'px'; else mn.style.bottom = (innerHeight - r.top + 6) + 'px';
          const shut = (e) => { if (!mn.contains(e.target) && e.target !== add && !add.contains(e.target)) { mn.remove(); document.removeEventListener('pointerdown', shut, true); } };
          document.addEventListener('pointerdown', shut, true);
          const obs = new MutationObserver(() => { if (!c.isConnected) { mn.remove(); obs.disconnect(); } }); obs.observe(document.body, { childList: true });
        });
        pills.append(add);
      }
      ct.append(pills);
    }
    for (const a of actsOf(u)) right.append(activityCard(a, u)); // e.g. playing a game and listening to a song
    if (u.connections?.length) {
      right.append(el('p', 'pf-sec', 'Connections'));
      const cs = el('div', 'pf-conns');
      for (const cn of u.connections) {
        const url = connUrl(cn);
        const b = el('div', 'pf-conn');
        const tx = el('div', 'pf-conn-t'); tx.append(el('b', '', cn.handle), el('small', '', { roblox: 'Roblox', discord: 'Discord', youtube: 'YouTube', twitch: 'Twitch', tiktok: 'TikTok', instagram: 'Instagram', x: 'X', github: 'GitHub', spotify: 'Spotify', steam: 'Steam' }[cn.kind] || cn.kind));
        b.append(connIcon(cn.kind), tx);
        if (cn.verified) { const v = icon('badge-check'); v.classList.add('pf-verified'); tx.firstChild.append(v); b.title = 'Verified'; }
        const go = el(url ? 'a' : 'button', 'pf-conn-go');
        if (url) { go.href = url; go.target = '_blank'; go.rel = 'noopener noreferrer nofollow'; go.setAttribute('aria-label', `Open ${cn.handle}`); go.append(icon('arrow-up-right')); }
        else { go.type = 'button'; go.setAttribute('aria-label', `Copy ${cn.handle}`); go.append(icon('copy')); go.addEventListener('click', () => { navigator.clipboard?.writeText(cn.handle); flash('Copied.'); }); }
        b.append(go); cs.append(b);
      }
      right.append(cs);
    }
    if (u.friend !== 'self') {
      const acts = el('div', 'pf-acts');
      const btn = (label, ic, cls, fn) => { const b = el('button', 'pf-btn ' + cls); b.type = 'button'; if (ic) b.append(icon(ic)); if (label) b.append(el('span', '', label)); b.addEventListener('click', fn); return b; };
      // the card's own answer is freshest: fold it into the friends lists before drawing the buttons
      syncRel(u);
      const fbs = friendButtons(u, btn);
      const mb = btn('Message', 'message-circle', 'glass', () => { closeCard(); openDM(u); });
      const more = btn('', 'ellipsis', 'glass icon', () => {
        const old = c.querySelector('.pf-menu'); if (old) { old.remove(); return; }
        const mn = el('div', 'pf-menu');
        const it = (label, ic, fn, cls = '') => { const b = el('button', 'pf-menu-i ' + cls); b.type = 'button'; b.append(icon(ic), el('span', '', label)); b.addEventListener('click', () => { mn.remove(); fn(); }); mn.append(b); };
        it('Copy @username', 'copy', () => { navigator.clipboard?.writeText('@' + u.username); flash('Copied.'); });
        if (relOf(u.id) === 'friends') it('Remove friend', 'user-minus', () => friendAct(u, 'remove'), 'bad');
        it('Mention in chat', 'at-sign', () => { closeCard(); box.value += (box.value && !box.value.endsWith(' ') ? ' ' : '') + '@' + u.username + ' '; box.focus(); });
        it('Report', 'flag', () => reportFlow(`/users/${u.id}/report`, 'account'), 'bad');
        it(blocked.has(u.id) ? 'Unblock' : 'Block', 'ban', () => { closeCard(); toggleBlock(u); }, 'bad');
        acts.append(mn); refreshIcons();
      }); more.title = 'More';
      const gb = btn('Gift', 'gift', 'glass', () => giftTo(u, gb));
      const tb = btn('Trade', 'arrow-left-right', 'glass', () => { closeCard(); window.swiftHub?.open('trades', u); });
      acts.append(...fbs, mb, more, gb, tb); ct.append(acts);
    }
    const facts = el('p', 'pf-facts');
    const fact = (ic, ...parts) => { const t = el('span'); t.append(icon(ic), ...parts); facts.append(t); };
    const n = u.message_count || 0;
    fact('message-square', el('b', '', n.toLocaleString()), n === 1 ? ' message' : ' messages');
    if (u.streak) fact('flame', el('b', '', String(u.streak)), ' day streak');
    fact('calendar', 'Joined ', el('b', '', new Date(u.created_at > 1e12 ? u.created_at : u.created_at * 1000).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })));
    ct.append(facts);
    const cols = el('div', 'pf-cols'); cols.append(ct, right);
    main.append(banner, cols);
    c.replaceChildren(...c.querySelectorAll('.dc-fx'), x, main);
    c.classList.add('wide');
    if (u.friend !== 'self' && (me.perms?.staff || me.perms?.moderate || me.perms?.manage_roles)) modSection(u, right, c);
    fitCard(c);
    // nothing for the right column (no activity, connections or staff tools): one narrow column instead of an empty half
    c.classList.toggle('pf-solo', !right.childNodes.length && !(u.friend !== 'self' && (me.perms?.staff || me.perms?.moderate || me.perms?.manage_roles)));
    refreshIcons();
  }

  // Fit a card to the window. A profile card keeps full-size text and scrolls inside its columns;
  // a small dialog shrinks a little instead.
  function fitCard(c) {
    if (c.classList.contains('pf')) { c.classList.add('pf-split'); return; }
    const fit = () => {
      if (!c.isConnected) return removeEventListener('resize', fit);
      c.style.zoom = ''; c.classList.add('pf-fit');
      const z = Math.max(0.5, Math.min(1, (innerHeight - 24) / c.scrollHeight, (innerWidth - 24) / c.scrollWidth));
      if (z < 1) c.style.zoom = z.toFixed(3);
    };
    requestAnimationFrame(fit);
    addEventListener('resize', fit);
  }

  // ---------- staff tools on a profile card (like Achroma's): timeout, warn, roles, coins, alts, ban ----------
  async function modSection(u, body, cardEl) {
    let d; try { d = await api(`/admin/users/${u.id}/mod`); } catch { return; }
    if (card !== cardEl) return;
    const box = el('div', 'pm');
    box.append(el('p', 'dc-profile-h', 'Moderation'));
    const again = () => { box.remove(); modSection(u, body, cardEl); };
    const run = (fn) => async () => { try { if ((await fn()) === null) return; again(); } catch (e) { flash(e.message); } };
    const mbtn = (label, ic, cls, fn) => { const b = el('button', 'pm-btn ' + (cls || '')); b.type = 'button'; if (ic) b.append(icon(ic)); b.append(el('span', '', label)); b.addEventListener('click', fn); return b; };
    if (!d.manageable) { box.append(el('p', 'pm-note', 'They rank at or above you, so you can only look.')); }

    if (d.timeout_until) {
      const st = el('div', 'pm-status'); st.append(icon('clock'), el('span', '', `Timed out until ${new Date(d.timeout_until).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`));
      if (d.manageable && d.can.moderate) { const lift = el('button', 'pm-link', 'Lift'); lift.type = 'button'; lift.addEventListener('click', run(() => api(`/users/${u.id}/timeout`, { method: 'DELETE' }), 'Timeout lifted.')); st.append(lift); }
      box.append(st);
    }
    if (d.banned) { const st = el('div', 'pm-status bad'); st.append(icon('ban'), el('span', '', 'Banned (their IP is on the ban list)')); box.append(st); }

    if (d.can.roles) {
      const pills = el('div', 'adm-pills');
      for (const r of d.roles.filter((x) => x.position > 0)) {
        const p = el('span', 'adm-pill'); const dot = paintFill(el('i', 'adm-dot'), r.color, r.color2); p.append(dot, el('span', '', r.name));
        if (d.manageable && d.all_roles.some((x) => x.id === r.id)) { const x = el('button', 'adm-pill-x', '×'); x.type = 'button'; x.title = `Remove ${r.name}`; x.addEventListener('click', run(() => api(`/users/${u.id}/roles/${r.id}`, { method: 'DELETE' }).then(() => rolesChanged(u.id)))); p.append(x); p.classList.add('rm'); }
        pills.append(p);
      }
      box.append(pills);
      const free = d.all_roles.filter((r) => !d.roles.some((x) => x.id === r.id));
      if (d.manageable && free.length) {
        const row = el('div', 'pm-row'); const sel = el('select', 'pm-input');
        sel.append(Object.assign(el('option', '', 'Give a role…'), { value: '' }));
        for (const r of free) sel.append(Object.assign(el('option', '', r.name), { value: r.id }));
        sel.addEventListener('change', () => { if (sel.value) run(() => api(`/users/${u.id}/roles`, { method: 'POST', body: { role_id: Number(sel.value) } }).then(() => rolesChanged(u.id)))(); });
        row.append(sel); box.append(row);
      }
    }

    if (d.manageable && d.can.moderate) {
      const reason = el('input', 'pm-input'); reason.placeholder = 'Reason (shown in the log)'; reason.maxLength = 200;
      const len = el('select', 'pm-input pm-len');
      for (const [v, l] of [[60, '1 minute'], [300, '5 minutes'], [600, '10 minutes'], [3600, '1 hour'], [86400, '1 day'], [604800, '1 week']]) len.append(Object.assign(el('option', '', l), { value: v }));
      len.value = '600';
      const row = el('div', 'pm-row');
      row.append(len, mbtn('Timeout', 'clock', 'warn', run(() => api(`/users/${u.id}/timeout`, { method: 'POST', body: { duration: Number(len.value), reason: reason.value } }), 'Timed out.')));
      const row2 = el('div', 'pm-row');
      row2.append(mbtn('Warn', 'triangle-alert', 'warn wide', run(async () => { if (!reason.value.trim()) throw new Error('Write a reason to warn them.'); await api(`/users/${u.id}/warn`, { method: 'POST', body: { reason: reason.value } }); }, 'Warned.')));
      box.append(reason, row, row2);
      const wl = el('p', 'pm-sub', d.warning_count ? `${d.warning_count} warning${d.warning_count > 1 ? 's' : ''}` + (d.warnings[0] ? ` · latest: “${d.warnings[0].reason}”` : '') : 'No warnings.');
      box.append(wl);
    }

    if (d.manageable && d.can.bans && d.coins != null) {
      box.append(el('p', 'pm-sub', ''), Object.assign(el('p', 'pm-coins'), { innerText: '' }));
      const bal = box.lastChild; bal.append('Balance ', el('strong', '', d.coins.toLocaleString()), ' coins');
      const amt = el('input', 'pm-input'); amt.type = 'number'; amt.min = 1; amt.placeholder = 'Amount';
      const give = (sign) => run(async () => { const n = Math.abs(Number(amt.value)); if (!n) throw new Error('Type an amount.'); await api('/admin/coins', { method: 'POST', body: { user_id: u.id, delta: sign * n, note: 'From staff' } }); }, sign > 0 ? 'Coins given.' : 'Coins taken.');
      const row = el('div', 'pm-row'); row.append(amt, mbtn('Give', null, 'give', give(1)), mbtn('Take', null, 'take', give(-1)));
      box.append(row);
    }

    if (d.alts.length) {
      box.append(el('p', 'dc-profile-h', `Same IP · ${d.alts.length}`));
      const list = el('div', 'pm-alts');
      for (const a of d.alts) {
        const r = el('button', 'pm-alt' + (a.banned ? ' banned' : '')); r.type = 'button';
        r.append(avatar(a, 28));
        const t = el('span', 'pm-alt-t'); t.append(el('b', '', nameOf(a)), el('small', '', `@${a.username} · joined ${new Date(a.created_at).toLocaleDateString()}`));
        r.append(t);
        if (a.banned) r.append(el('span', 'pm-chip bad', 'Banned')); else if (a.same_last) r.append(el('span', 'pm-chip', 'Same IP now'));
        r.addEventListener('click', (e) => { e.stopPropagation(); showProfile(a.id, r); });
        list.append(r);
      }
      box.append(list);
    }

    if (d.manageable && d.can.bans && !d.banned) {
      box.append(mbtn('Ban', 'ban', 'ban wide', run(async () => {
        const typed = card?.querySelector('input[placeholder^="Reason"]')?.value.trim() || '';
        return (await banDialog(u, typed, d)) ? undefined : null;
      }, 'Banned.')));
    }
    body.append(box); refreshIcons();
  }
  // Ban one account; the other accounts on the same network are listed as tick boxes (all off), and banning
  // the network itself is a separate box. Resolves true if someone was banned.
  async function banDialog(u, reason = '', mod = null) {
    const d = mod || await api(`/admin/users/${u.id}/mod`).catch(() => ({ alts: [] }));
    const alts = (d.alts || []).filter((a) => !a.banned);
    const fields = [{ key: 'reason', label: 'Reason', value: reason, placeholder: 'Shown in the log', maxLength: 200 }];
    if (alts.length) {
      fields.push({ type: 'heading', label: `Also ban (${alts.length} other account${alts.length > 1 ? 's' : ''} on their network)` });
      for (const a of alts) fields.push({ key: 'alt' + a.id, type: 'check', label: `@${a.username}`, hint: a.same_last ? 'On the same IP right now' : 'Used the same IP before' });
    }
    fields.push({ type: 'heading', label: 'Network' }, { key: 'network', type: 'check', label: 'Ban their whole network (IP)', hint: 'Blocks every account on it, new ones too. At a school that locks out everyone there.' });
    const f = await window.swiftAsk.form({ title: `Ban ${nameOf(u)}?`, text: 'Only the accounts you tick are banned. Their messages are hidden and their coins and cosmetics are taken away. Unbanning gives it all back.', fields, ok: 'Ban', danger: true });
    if (!f) return false;
    const also = alts.filter((a) => f['alt' + a.id]).map((a) => a.id);
    await api(`/users/${u.id}/ban`, { method: 'POST', body: { reason: f.reason, also, network: !!f.network } });
    return true;
  }
  window.swiftBan = banDialog;

  async function giftTo(u, anchor) {
    const menuEl = el('div', 'dc-gift');
    const coinsBtn = el('button', 'btn-ghost sm', 'Send coins'); coinsBtn.type = 'button';
    const itemBtn = el('button', 'btn-ghost sm', 'Gift a shop item'); itemBtn.type = 'button';
    menuEl.append(coinsBtn, itemBtn); anchor.after(menuEl); anchor.remove();
    coinsBtn.addEventListener('click', async () => {
      const f = await window.swiftAsk.form({ title: `Send coins to ${nameOf(u)}`, fields: [{ key: 'n', label: 'Coins', type: 'number', value: '100', min: 1, required: true }, { key: 'note', label: 'Note (optional)', placeholder: 'Say something nice', maxLength: 120 }], ok: 'Send' }); if (!f) return;
      const n = Number(f.n); if (!n) return; const note = f.note;
      try { const d = await api(`/users/${u.id}/gift`, { method: 'POST', body: { coins: n, note } }); flash(`Sent ${d.gave}.`); window.swiftHub?.refreshChips(); closeCard(); } catch (e) { flash(e.message); }
    });
    itemBtn.addEventListener('click', async () => {
      let d; try { d = await api('/shop'); } catch (e) { return flash(e.message); }
      const list = el('div', 'dc-gift-list');
      for (const it of d.items.filter((i) => i.id !== 'freeze')) {
        const b = el('button', 'dc-gift-item'); b.type = 'button'; b.append(el('span', '', it.name), el('small', '', `${it.price.toLocaleString()} coins`));
        b.addEventListener('click', async () => { if (!(await window.swiftAsk.confirm({ title: `Gift ${it.name}?`, text: `You'll buy it for ${nameOf(u)} for ${it.price} coins.`, ok: 'Buy and gift' }))) return; try { const r = await api(`/users/${u.id}/gift`, { method: 'POST', body: { item_id: it.id } }); flash(`Gifted ${r.gave}.`); window.swiftHub?.refreshChips(); closeCard(); } catch (e) { flash(e.message); } });
        list.append(b);
      }
      menuEl.replaceWith(list);
    });
  }

  // ---------- auth ----------
  function showAuth() {
    stopPoll(); window.swiftVoice?.leave?.();
    me = null; authEl.hidden = false; appEl.hidden = true;
    document.body.classList.remove('chat-in'); fire();
  }
  // Forgot password: the same card swaps to username + recovery code + new password.
  let recovering = false;
  const authForgot = $('chat-auth-forgot'), authSub = $('chat-sub'), subText = authSub.textContent;
  const codeIn = Object.assign(el('input'), { name: 'code', type: 'text', placeholder: 'Recovery code', autocomplete: 'one-time-code', spellcheck: false, hidden: true });
  codeIn.setAttribute('autocapitalize', 'characters'); authForm.username.after(codeIn);
  function authMode(mode) {
    creating = mode === 'signup'; recovering = mode === 'recover';
    authTitle.textContent = recovering ? 'Reset your password' : creating ? 'Create an account' : 'Sign in';
    authSub.textContent = recovering ? 'Use the recovery code you saved. It works once, then you can make a new one.' : subText;
    authSubmit.textContent = recovering ? 'Reset password' : creating ? 'Create account' : 'Sign in';
    authSwap.textContent = recovering ? 'Back to sign in' : creating ? 'I already have an account' : 'Create an account';
    authForm.password.placeholder = recovering ? 'New password' : 'Password';
    authForm.password.autocomplete = creating || recovering ? 'new-password' : 'current-password';
    codeIn.hidden = !recovering; codeIn.required = recovering; authForgot.hidden = recovering || creating;
    authErr.hidden = true;
  }
  authSwap.addEventListener('click', () => authMode(recovering || creating ? 'signin' : 'signup'));
  authForgot.addEventListener('click', () => authMode('recover'));
  authForm.addEventListener('submit', async (e) => {
    e.preventDefault(); authErr.hidden = true; authSubmit.disabled = true;
    try {
      const body = { username: authForm.username.value.trim(), password: authForm.password.value };
      if (creating) body.fingerprint = localStorage.getItem('swift-fp') || (() => { const f = crypto.randomUUID().replace(/-/g, ''); localStorage.setItem('swift-fp', f); return f; })();
      if (recovering) body.code = codeIn.value;
      await api(recovering ? '/recover' : creating ? '/signup' : '/signin', { method: 'POST', body });
      if (creating) authMode('signin');   // so signing out later shows Sign in, not Create account
      if (recovering) { codeIn.value = ''; authMode('signin'); setTimeout(() => flash('Password reset. Make a new recovery code in your profile, the old one is used up.'), 800); }
      authForm.password.value = '';
      await start();
    } catch (err) { authErr.textContent = err.message; authErr.hidden = false; }
    finally { authSubmit.disabled = false; }
  });
  $('chat-signout').addEventListener('click', async () => {
    try { await api('/signout', { method: 'POST' }); } catch {}
    setToken(''); document.dispatchEvent(new CustomEvent('swift:chat-signout')); showAuth();
  });

  // ---------- sidebar ----------
  const MODES = [['channels', 'Channels'], ['dms', 'Messages'], ['friends', 'Friends']];
  function drawTabs() {
    sideTabs.replaceChildren();
    const req = friends.incoming.length, unread = friends.conversations.reduce((n, c) => n + (c.unread || 0), 0);
    for (const [id, label] of MODES) {
      const b = el('button', 'dc-mode' + (tab === id ? ' on' : '')); b.type = 'button'; b.append(el('span', '', label));
      const n = id === 'friends' ? req : id === 'dms' ? unread : 0;
      if (n) b.append(el('span', 'dc-badge', n > 99 ? '99+' : String(n)));
      b.addEventListener('click', () => { tab = id; drawSide(); if (id === 'friends' || id === 'dms') loadFriends().then(() => { if (tab === id) drawSide(); }); });
      sideTabs.append(b);
    }
  }
  function drawSide() {
    drawTabs(); sideList.replaceChildren();
    if (tab === 'channels') drawChannels(); else if (tab === 'dms') drawDMs(); else drawFriends();
    refreshIcons();
  }
  function row(label, ic, on, click) {
    const b = el('button', 'dc-row' + (on ? ' on' : '')); b.type = 'button'; b.append(icon(ic), el('span', 'dc-row-t', label));
    b.addEventListener('click', click); return b;
  }
  function drawChannels() {
    const cats = [...layout.categories].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    const by = new Map();
    for (const c of layout.channels) { const k = c.category_id ?? 0; if (!by.has(k)) by.set(k, []); by.get(k).push(c); }
    for (const [name, chs] of [...cats.map((c) => [c.name, by.get(c.id) || []]), ['', by.get(0) || []]]) {
      if (!chs.length) continue;
      const cat = cats.find((c) => c.name === name);
      if (name) {
        const h = el('p', 'dc-cat'); h.append(el('span', '', name));
        if (me?.perms?.manage_channels && cat) {
          const add = el('button', 'dc-cat-btn'); add.type = 'button'; add.title = `Create a channel in ${name}`; add.append(icon('plus'));
          add.addEventListener('click', () => channelModal(null, cat.id));
          const ed = el('button', 'dc-cat-btn'); ed.type = 'button'; ed.title = 'Edit category'; ed.append(icon('settings-2'));
          ed.addEventListener('click', () => categoryModal(cat));
          h.append(ed, add);
        }
        sideList.append(h);
      }
      for (const c of chs) {
        const r = row(c.name, c.kind === 'voice' ? 'volume-2' : c.kind === 'forum' ? 'messages-square' : c.kind === 'announcement' || c.post_position ? 'megaphone' : 'hash', channel === c.name, () => { c.unread = c.pings = 0; openChannel(c.name, c); });
        if (c.read_position) r.append(Object.assign(icon('lock'), { className: 'dc-lock' }));
        if (me?.perms?.manage_channels) { const g = el('span', 'dc-row-gear'); g.title = 'Edit channel'; g.append(icon('settings')); g.addEventListener('click', (e) => { e.stopPropagation(); channelModal(c); }); r.append(g); }
        // new messages just make the channel bold; only pings (mentions, replies to you) get the red number
        if ((c.unread || c.pings) && channel !== c.name) r.classList.add('unread');
        if (c.pings && channel !== c.name) r.append(el('span', 'dc-badge', c.pings > 99 ? '99+' : String(c.pings)));
        sideList.append(r);
        // who's in a voice channel, listed under it
        if (c.kind === 'voice') for (const p of window.swiftVoice?.people?.(c.name) || []) {
          const v = el('button', 'dc-vc-person'); v.type = 'button'; v.append(avatar(p.user, 22), el('span', 'dc-vc-name', nameOf(p.user)));
          if (p.deafened) v.append(Object.assign(icon('headphone-off'), { className: 'dc-vc-st' })); else if (p.muted) v.append(Object.assign(icon('mic-off'), { className: 'dc-vc-st' }));
          v.addEventListener('click', (e) => { e.stopPropagation(); showProfile(p.user.id, v); }); onRightClick(v, p.user.id);
          sideList.append(v);
        }
      }
    }
    if (!sideList.children.length) sideList.append(el('p', 'dc-empty', 'No channels.'));
    if (me?.perms?.manage_channels) {
      const nb = el('div', 'dc-chan-new');
      const a = el('button', 'dc-row'); a.type = 'button'; a.append(icon('plus'), el('span', 'dc-row-t', 'Create channel')); a.addEventListener('click', () => channelModal(null));
      const b = el('button', 'dc-row'); b.type = 'button'; b.append(icon('folder-plus'), el('span', 'dc-row-t', 'Create category')); b.addEventListener('click', () => categoryModal(null));
      nb.append(a, b); sideList.append(nb);
    }
  }
  function drawDMs() {
    const convs = friends.conversations.filter((c) => !c.hidden);
    if (/^dm-\d+-\d+$/.test(channel || '') && !convs.some((c) => c.channel === channel) && channelMeta?.user) convs.unshift({ channel, user: channelMeta.user });
    for (const c of convs) {
      const b = el('button', 'dc-row dc-dm' + (channel === c.channel ? ' on' : '')); b.type = 'button';
      if (c.user) b.append(avatar(c.user, 28)); else b.append(icon('users'));
      const t = el('span', 'dc-row-t'); t.append(el('b', '', c.user ? nameOf(c.user) : c.name || 'Group'));
      if (c.last) t.append(el('small', '', c.last.body));
      b.append(t);
      const meta = { name: c.user ? nameOf(c.user) : c.name || 'Group', kind: 'dm', user: c.user };
      if (window.swiftVoice?.live?.(c.channel)) { const live = el('span', 'channel-call-icon'); live.title = 'In a call'; live.append(icon('phone')); b.append(live); }
      else if (c.unread) b.append(el('span', 'dc-badge', String(c.unread)));
      if (c.user) {
        const call = el('span', 'dm-call'); call.title = `Call ${meta.name}`; call.setAttribute('role', 'button'); call.append(icon('phone'));
        call.addEventListener('click', async (e) => { e.stopPropagation(); await openChannel(c.channel, meta); window.swiftVoice?.call?.(c.channel); });
        b.append(call);
      }
      b.addEventListener('click', () => openChannel(c.channel, meta));
      sideList.append(b);
    }
    if (!convs.length) sideList.append(el('p', 'dc-empty', 'No conversations yet. Message a friend from the Friends tab.'));
  }
  const dmChannel = (a, b) => `dm-${Math.min(a, b)}-${Math.max(a, b)}`;
  const openDM = (u) => { tab = 'dms'; openChannel(dmChannel(me.id, u.id), { name: nameOf(u), kind: 'dm', user: u }); };
  function personRow(u, actions, note) {
    const r = el('div', 'dc-person dc-frow' + (u.online ? ' online' : ''));
    const who = el('button', 'dc-frow-who'); who.type = 'button'; who.title = 'View profile';
    const t = el('span', 'dc-person-t'); t.append(el('span', 'dc-row-t', nameOf(u)), el('small', '', note || (u.online ? (u.status_text || 'Online') : 'Offline')));
    who.append(avatar(u, 32), t); who.addEventListener('click', () => showProfile(u.id, who));
    r.append(who);
    const a = el('span', 'dc-acts dc-acts-on');
    for (const [ic, label, fn, cls] of actions) {
      const b = el('button', 'dc-ic ' + (cls || '')); b.type = 'button'; b.title = label; b.setAttribute('aria-label', `${label}: ${nameOf(u)}`); b.append(icon(ic));
      b.addEventListener('click', (e) => { e.stopPropagation(); fn(u, b); });
      a.append(b);
    }
    r.append(a); onRightClick(r, u.id); return r;
  }
  function drawFriends() {
    const add = el('form', 'dc-add'); const inp = el('input'); inp.placeholder = 'Add friend by username'; inp.autocomplete = 'off'; inp.spellcheck = false;
    const go = el('button', 'dc-ic'); go.type = 'submit'; go.title = 'Send request'; go.append(icon('user-plus')); add.append(inp, go);
    add.addEventListener('submit', async (e) => {
      e.preventDefault(); const name = inp.value.trim().toLowerCase(); if (!name) return;
      try {
        await ensureMembers(true);
        const m = members.find((x) => x.username.toLowerCase() === name); if (!m) throw new Error('No one with that username.');
        if (m.id === me.id) throw new Error("You can't add yourself.");
        if (await friendAct(m, 'add')) inp.value = '';
      } catch (er) { toast(er.message); }
    });
    sideList.append(add);
    if (friends.incoming.length) {
      { const h = el('p', 'dc-cat', 'Requests '); h.append(el('span', 'dc-count', String(friends.incoming.length))); sideList.append(h); }
      for (const u of friends.incoming) sideList.append(personRow(u, [['check', 'Accept', (x) => friendAct(x, 'accept'), 'ok'], ['x', 'Decline', (x) => friendAct(x, 'decline')]], 'Friend request'));
    }
    if (friends.outgoing.length) { { const h = el('p', 'dc-cat', 'Pending '); h.append(el('span', 'dc-count', String(friends.outgoing.length))); sideList.append(h); } for (const u of friends.outgoing) sideList.append(personRow(u, [['x', 'Cancel request', (x) => friendAct(x, 'cancel')]], 'Request sent')); }
    const sorted = [...friends.friends].sort((a, b) => (b.online ? 1 : 0) - (a.online ? 1 : 0) || nameOf(a).localeCompare(nameOf(b)));
    { const h = el('p', 'dc-cat', 'Friends '); h.append(el('span', 'dc-count', String(sorted.length))); sideList.append(h); }
    for (const u of sorted) sideList.append(personRow(u, [['message-circle', 'Message', (x) => openDM(x)], ['ellipsis-vertical', 'More', (x, b) => { const r = b.getBoundingClientRect(); userMenu(x, r.left, r.bottom + 4); }]]));
    if (!sorted.length) sideList.append(el('p', 'dc-empty', 'No friends yet. Add someone by username above, or from their profile.'));
  }

  // ---------- member list ----------
  async function ensureMembers(force) {
    if (!force && Date.now() - membersAt < 30000) return;
    try { api('/roles').then((r) => { roleList = r.roles || []; }).catch(() => {}); const d = await api('/members'); members = d.members || []; syncMe(members.find((m) => m.id === me?.id)); onlineIds = new Set(members.filter((m) => m.online).map((m) => m.id)); membersAt = Date.now(); } catch {}
  }
  async function drawMembers() {
    const run = (drawMembers.run = (drawMembers.run || 0) + 1);
    if (channelMeta?.kind === 'dm') { membersEl.replaceChildren(); return; }
    await ensureMembers();
    if (run !== drawMembers.run) return; // a newer draw started while we waited
    membersEl.replaceChildren();
    const on = members.filter((m) => m.online).sort((a, b) => (b.role?.position ?? 0) - (a.role?.position ?? 0) || nameOf(a).localeCompare(nameOf(b)));
    const off = members.filter((m) => !m.online).length;
    const groups = new Map();
    for (const m of on) { const k = m.role?.name || 'Online'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(m); }
    membersEl.append(el('p', 'dc-members-title', `Members — ${members.length.toLocaleString()}`));
    for (const [name, list] of groups) {
      { const h = el('p', 'dc-cat', name); membersEl.append(h); }
      for (const m of list.slice(0, 80)) {
        const r = el('button', 'dc-person online'); r.type = 'button';
        const av = avatar(m, 32); av.dataset.st = m.status || 'online'; r.append(av);
        const t = el('span', 'dc-person-t'); const l1 = el('span', 'dc-person-l1'); l1.append(nameEl(m)); if (m.streak) l1.append(streakEl(m.streak)); t.append(l1);
        if (actsOf(m).length) { const acts = actsOf(m); { const a = el('small', 'dc-act-line'); a.append(icon(ACT_ICON[acts[0].kind] || 'activity'), el('span', '', acts.map((x) => actText(x, true)).join(' · '))); a.title = acts.map((x) => actText(x)).join(', '); t.append(a); } }
        else if (m.status_text) t.append(el('small', '', m.status_text));
        r.append(t);
        if (m.title) r.append(el('span', 'dc-title', m.title));
        r.addEventListener('click', (e) => { e.stopPropagation(); showProfile(m.id, r); }); onRightClick(r, m.id);
        membersEl.append(r);
      }
    }
    if (off) membersEl.append(el('p', 'dc-empty', `${off.toLocaleString()} offline`));
  }
  $('cx-members-btn').addEventListener('click', () => { document.body.classList.toggle('dc-no-members'); });

  async function loadFriends() { try { friends = { friends: [], incoming: [], outgoing: [], conversations: [], ...(await api('/friends')) }; } catch (e) { if (e.status === 401) showAuth(); else setTimeout(() => loadFriends().then(() => { if (tab === 'dms') drawSide(); else drawTabs(); }), 5000); } }
  async function loadBlocks() { try { blocked = new Set(((await api('/blocks')).blocked || []).map((u) => u.id)); } catch {} }
  async function loadLayout() { loadBlocks(); try { layout = await api('/channels'); document.dispatchEvent(new Event('swift:layout')); } catch (e) { if (e.status === 401) showAuth(); } }

  // ---------- rich text: **bold**, *italic*, ~~strike~~, `code`, @mentions, links, GIF/image links ----------
  // Built from DOM nodes, never innerHTML, so nothing in a message can run.
  const MEDIA_HOSTS = /^(?:media\d*\.giphy\.com|i\.giphy\.com|media\.tenor\.com|c\.tenor\.com|i\.imgur\.com|cdn\.discordapp\.com|media\.discordapp\.net)$/i;
  function mediaUrl(text) {
    if (!/^https:\/\/\S+$/.test(text)) return null;
    try { const u = new URL(text); return MEDIA_HOSTS.test(u.hostname) && /\.(gif|png|jpe?g|webp)$/i.test(u.pathname) ? u.href : null; } catch { return null; }
  }
  const TOKEN = /(\|\|[^|\n]+\|\||\*\*[^*\n]+\*\*|~~[^~\n]+~~|`[^`\n]+`|\*[^*\n]+\*|@(?:everyone|here)\b|@[A-Za-z0-9_]{2,32}|https?:\/\/[^\s<]+)/g;
  function richText(text, into) {
    let at = 0, mentioned = false;
    for (const mt of text.matchAll(TOKEN)) {
      if (mt.index > at) into.append(text.slice(at, mt.index));
      const t = mt[0];
      if (t.startsWith('||')) { const sp = el('span', 'dc-spoiler', t.slice(2, -2)); sp.title = 'Spoiler: click to show'; sp.addEventListener('click', () => sp.classList.add('shown')); into.append(sp); }
      else if (t.startsWith('**')) into.append(el('strong', '', t.slice(2, -2)));
      else if (t.startsWith('~~')) into.append(el('s', '', t.slice(2, -2)));
      else if (t.startsWith('`')) into.append(el('code', 'dc-code', t.slice(1, -1)));
      else if (t.startsWith('*')) into.append(el('em', '', t.slice(1, -1)));
      else if (t === '@everyone' || t === '@here') { mentioned = true; into.append(el('span', 'dc-mention everyone', t)); }
      else if (t.startsWith('@') && roleList.some((r) => r.name.toLowerCase().replace(/ /g, '') === t.slice(1).toLowerCase())) {
        const r = roleList.find((x) => x.name.toLowerCase().replace(/ /g, '') === t.slice(1).toLowerCase());
        if ((me?.roles || []).some((x) => x.id === r.id)) mentioned = true;
        const s = el('span', 'dc-mention role', '@' + r.name);
        if (r.color) { s.style.color = r.color; s.style.background = `color-mix(in srgb, ${r.color} 18%, transparent)`; }
        into.append(s);
      }
      else if (t.startsWith('@')) {
        const who = t.slice(1).toLowerCase(); const mine = me && who === me.username.toLowerCase();
        mentioned ||= mine;
        const s = el('span', 'dc-mention' + (mine ? ' me' : ''), t);
        const u = members.find((x) => x.username.toLowerCase() === who);
        if (u) clickable(s, u.id);
        into.append(s);
      } else {
        let href = null; try { const u = new URL(t); if (u.protocol === 'https:' || u.protocol === 'http:') href = u.href; } catch {}
        if (href) { const a = el('a', 'dc-link', t); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow'; into.append(a); } else into.append(t);
      }
      at = mt.index + t.length;
    }
    if (at < text.length) into.append(text.slice(at));
    return mentioned;
  }

  // ---------- emoji ----------
  const EMOJI = ['👍', '👎', '😂', '❤️', '🔥', '😭', '😮', '😡', '🎉', '💀', '👀', '🙏', '😎', '🤔', '😅', '🥺', '💯', '✅', '❌', '⭐', '🤣', '😊', '😍', '🥳', '😴', '🤯', '😬', '🙄', '👋', '👏', '💪', '🫡', '🤝', '🍕', '🎮', '🏆', '⚡', '🌙', '💜', '💙'];
  // :name: codes, the same names Discord uses (:sob: :skull: :fire: ...)
  const EMOJI_CODES = new Map(`sob:😭 joy:😂 rofl:🤣 skull:💀 skull_crossbones:☠️ heart:❤️ fire:🔥 thumbsup:👍 +1:👍 thumbsdown:👎 -1:👎 smile:😄 grin:😁 grinning:😀 smiley:😃 laughing:😆 sweat_smile:😅 slight_smile:🙂 upside_down:🙃 wink:😉 blush:😊 innocent:😇 heart_eyes:😍 star_struck:🤩 kissing_heart:😘 yum:😋 stuck_out_tongue:😛 stuck_out_tongue_winking_eye:😜 zany_face:🤪 money_mouth:🤑 hugging:🤗 hand_over_mouth:🤭 shushing_face:🤫 thinking:🤔 zipper_mouth:🤐 raised_eyebrow:🤨 neutral_face:😐 expressionless:😑 no_mouth:😶 smirk:😏 unamused:😒 rolling_eyes:🙄 grimacing:😬 lying_face:🤥 relieved:😌 pensive:😔 sleepy:😪 drooling_face:🤤 sleeping:😴 mask:😷 thermometer_face:🤒 nauseated_face:🤢 vomiting_face:🤮 sneezing_face:🤧 hot_face:🥵 cold_face:🥶 woozy_face:🥴 dizzy_face:😵 exploding_head:🤯 cowboy:🤠 partying_face:🥳 disguised_face:🥸 sunglasses:😎 nerd:🤓 monocle:🧐 confused:😕 worried:😟 frowning:🙁 open_mouth:😮 hushed:😯 astonished:😲 flushed:😳 pleading_face:🥺 face_holding_back_tears:🥹 fearful:😨 cold_sweat:😰 cry:😢 scream:😱 confounded:😖 persevere:😣 disappointed:😞 sweat:😓 weary:😩 tired_face:😫 yawning_face:🥱 triumph:😤 rage:😡 angry:😠 cursing:🤬 smiling_imp:😈 imp:👿 poop:💩 clown:🤡 ogre:👹 ghost:👻 alien:👽 space_invader:👾 robot:🤖 smiley_cat:😺 joy_cat:😹 heart_eyes_cat:😻 scream_cat:🙀 crying_cat_face:😿 see_no_evil:🙈 hear_no_evil:🙉 speak_no_evil:🙊 melting_face:🫠 saluting_face:🫡 face_with_peeking_eye:🫣 dotted_line_face:🫥 shaking_face:🫨 kiss:💋 love_letter:💌 sparkling_heart:💖 two_hearts:💕 broken_heart:💔 heart_on_fire:❤️‍🔥 orange_heart:🧡 yellow_heart:💛 green_heart:💚 blue_heart:💙 purple_heart:💜 black_heart:🖤 white_heart:🤍 brown_heart:🤎 pink_heart:🩷 100:💯 anger:💢 boom:💥 dizzy:💫 sweat_drops:💦 dash:💨 speech_balloon:💬 zzz:💤 wave:👋 raised_hand:✋ ok_hand:👌 pinched_fingers:🤌 v:✌️ crossed_fingers:🤞 love_you_gesture:🤟 metal:🤘 call_me:🤙 point_left:👈 point_right:👉 point_up:☝️ point_down:👇 middle_finger:🖕 fist:✊ punch:👊 clap:👏 raised_hands:🙌 open_hands:👐 handshake:🤝 pray:🙏 nail_care:💅 selfie:🤳 muscle:💪 brain:🧠 eyes:👀 eye:👁️ tongue:👅 lips:👄 baby:👶 person_shrugging:🤷 shrug:🤷 facepalm:🤦 person_facepalming:🤦 man_dancing:🕺 dancer:💃 goat:🐐 dog:🐶 cat:🐱 mouse:🐭 rabbit:🐰 fox:🦊 bear:🐻 panda:🐼 koala:🐨 tiger:🐯 lion:🦁 cow:🐮 pig:🐷 frog:🐸 monkey:🐒 monkey_face:🐵 chicken:🐔 penguin:🐧 bird:🐦 eagle:🦅 owl:🦉 bat:🦇 wolf:🐺 horse:🐴 unicorn:🦄 bee:🐝 bug:🐛 butterfly:🦋 snail:🐌 turtle:🐢 snake:🐍 dragon:🐉 shark:🦈 whale:🐳 dolphin:🐬 fish:🐟 octopus:🐙 crab:🦀 sunflower:🌻 rose:🌹 cherry_blossom:🌸 tulip:🌷 four_leaf_clover:🍀 cactus:🌵 evergreen_tree:🌲 palm_tree:🌴 mushroom:🍄 apple:🍎 banana:🍌 watermelon:🍉 grapes:🍇 strawberry:🍓 cherries:🍒 peach:🍑 eggplant:🍆 avocado:🥑 pizza:🍕 hamburger:🍔 fries:🍟 hotdog:🌭 taco:🌮 burrito:🌯 popcorn:🍿 cookie:🍪 cake:🍰 birthday:🎂 doughnut:🍩 icecream:🍦 chocolate_bar:🍫 candy:🍬 coffee:☕ tea:🍵 beer:🍺 cup_with_straw:🥤 bubble_tea:🧋 sun:☀️ sunny:☀️ moon:🌙 crescent_moon:🌙 star:⭐ star2:🌟 sparkles:✨ zap:⚡ cloud:☁️ rainbow:🌈 snowflake:❄️ snowman:⛄ droplet:💧 ocean:🌊 earth_americas:🌎 rocket:🚀 airplane:✈️ car:🚗 red_car:🚗 bike:🚲 tada:🎉 confetti_ball:🎊 balloon:🎈 gift:🎁 christmas_tree:🎄 jack_o_lantern:🎃 trophy:🏆 medal:🏅 first_place:🥇 crown:👑 gem:💎 moneybag:💰 dollar:💵 money_with_wings:💸 soccer:⚽ basketball:🏀 football:🏈 baseball:⚾ tennis:🎾 video_game:🎮 joystick:🕹️ game_die:🎲 dart:🎯 bowling:🎳 musical_note:🎵 notes:🎶 headphones:🎧 microphone:🎤 guitar:🎸 tv:📺 movie_camera:🎥 clapper:🎬 camera:📷 iphone:📱 computer:💻 keyboard:⌨️ bulb:💡 book:📖 books:📚 pencil:✏️ memo:📝 calendar:📅 pushpin:📌 paperclip:📎 lock:🔒 key:🔑 hammer:🔨 wrench:🔧 gear:⚙️ bomb:💣 gun:🔫 knife:🔪 shield:🛡️ pill:💊 bell:🔔 mega:📣 loudspeaker:📢 hourglass:⌛ alarm_clock:⏰ stopwatch:⏱️ white_check_mark:✅ check:✔️ heavy_check_mark:✔️ x:❌ negative_squared_cross_mark:❎ warning:⚠️ no_entry:⛔ question:❓ exclamation:❗ bangbang:‼️ interrobang:⁉️ heavy_plus_sign:➕ heavy_minus_sign:➖ arrow_up:⬆️ arrow_down:⬇️ arrow_left:⬅️ arrow_right:➡️ recycle:♻️ infinity:♾️ red_circle:🔴 green_circle:🟢 blue_circle:🔵 yellow_circle:🟡 purple_circle:🟣 black_circle:⚫ white_circle:⚪ flag_us:🇺🇸 checkered_flag:🏁 rainbow_flag:🏳️‍🌈 nerd_face:🤓 cool:🆒 new:🆕 free:🆓 sos:🆘 ok:🆗 up:🆙 vs:🆚`.split(' ').map((p) => { const i = p.indexOf(':'); return [p.slice(0, i), p.slice(i + 1)]; }));
  const EMOJI_NAME = new Map(); for (const [n, e] of EMOJI_CODES) if (!EMOJI_NAME.has(e)) EMOJI_NAME.set(e, n);
  // turn every finished :name: in a message into its emoji (unknown names stay as typed)
  const shortcodes = (t) => String(t).replace(/:([a-z0-9_+-]{1,40}):/gi, (m, n) => EMOJI_CODES.get(n.toLowerCase()) || m);
  function emojiMatches(w, max) {
    const lw = w.toLowerCase(), starts = [], has = [];
    for (const [n, e] of EMOJI_CODES) { if (n.startsWith(lw)) starts.push([n, e]); else if (n.includes(lw)) has.push([n, e]); }
    const seen = new Set(); return [...starts, ...has].filter(([, e]) => !seen.has(e) && seen.add(e)).slice(0, max);
  }
  function emojiPicker(anchor, onPick) {
    document.querySelector('.dc-emoji-pop')?.remove();
    const pop = el('div', 'dc-emoji-pop');
    const find = el('input', 'dc-emoji-find'); find.type = 'search'; find.placeholder = 'Search emoji (sob, skull, fire…)'; find.autocomplete = 'off'; find.spellcheck = false;
    const grid = el('div', 'dc-emoji-grid');
    const draw = () => {
      const w = find.value.trim().replace(/:/g, '');
      const list = w ? emojiMatches(w, 64).map(([, e]) => e) : EMOJI;
      grid.replaceChildren(...list.map((e) => { const b = el('button', 'dc-emoji', e); b.type = 'button'; b.title = EMOJI_NAME.has(e) ? `:${EMOJI_NAME.get(e)}:` : e; b.addEventListener('click', () => { pop.remove(); onPick(e); }); return b; }));
      if (!list.length) grid.append(el('p', 'dc-emoji-none', 'No emoji found'));
    };
    find.addEventListener('input', draw);
    find.addEventListener('keydown', (e) => { if (e.key === 'Escape') pop.remove(); else if (e.key === 'Enter') { e.preventDefault(); grid.querySelector('.dc-emoji')?.click(); } });
    draw(); pop.append(find, grid);
    document.body.append(pop);
    setTimeout(() => find.focus({ preventScroll: true }), 0);
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.right - pop.offsetWidth, innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = (r.top - pop.offsetHeight - 6 > 8 ? r.top - pop.offsetHeight - 6 : r.bottom + 6) + 'px';
    setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener('pointerdown', off); } }), 0);
  }
  async function react(m, emoji) {
    try { const d = await api(`/messages/${m.id}/react`, { method: 'POST', body: { emoji } }); m.reactions = d.reactions; refreshMsg(m); } catch (e) { flash(e.message); }
  }
  function reactionRow(m) {
    const row = el('div', 'dc-reacts');
    for (const r of m.reactions || []) {
      const b = el('button', 'dc-react' + (r.mine ? ' mine' : '')); b.type = 'button';
      const faces = el('span', 'dc-react-faces'); for (const u of r.users || []) faces.append(avatar(u, 18));
      b.append(el('span', 'dc-react-e', r.emoji), faces, el('b', '', String(r.count)));
      b.title = (r.users || []).map((u) => nameOf(u)).join(', ') + (r.count > (r.users || []).length ? ` and ${r.count - r.users.length} more` : '');
      b.addEventListener('click', () => react(m, r.emoji)); row.append(b);
    }
    if (m.reactions?.length) { const add = el('button', 'dc-react dc-react-add'); add.type = 'button'; add.title = 'Add reaction'; add.append(icon('smile-plus')); add.addEventListener('click', () => emojiPicker(add, (e) => react(m, e))); row.append(add); }
    return row;
  }

  // ---------- polls ----------
  function pollBlock(m) {
    const p = m.poll, box = el('div', 'dc-poll');
    const total = p.options.reduce((a, o) => a + o.votes, 0);
    p.options.forEach((o, i) => {
      const b = el('button', 'dc-poll-opt' + (p.mine.includes(i) ? ' mine' : '')); b.type = 'button';
      const pct = total ? Math.round((o.votes / total) * 100) : 0;
      b.style.setProperty('--pct', pct + '%');
      b.append(el('span', 'dc-poll-t', o.text), el('span', 'dc-poll-n', `${pct}% · ${o.votes}`));
      b.addEventListener('click', async () => { try { const d = await api(`/messages/${m.id}/vote`, { method: 'POST', body: { option: i } }); m.poll = d.poll; refreshMsg(m); } catch (e) { flash(e.message); } });
      box.append(b);
    });
    box.append(el('p', 'dc-poll-foot', `${p.voters} ${p.voters === 1 ? 'vote' : 'votes'}${p.multi ? ' · pick any' : ''}`));
    return box;
  }
  function pollForm() {
    document.querySelector('.dc-poll-form')?.remove();
    const f = el('form', 'dc-poll-form');
    const q = el('input'); q.placeholder = 'Ask a question'; q.maxLength = 300; q.required = true;
    const opts = el('div', 'dc-poll-opts');
    const addOpt = (v = '') => { if (opts.children.length >= 10) return; const i = el('input'); i.placeholder = `Option ${opts.children.length + 1}`; i.maxLength = 80; i.value = v; opts.append(i); };
    addOpt(); addOpt();
    const multi = el('label', 'dc-poll-multi'); const mc = el('input'); mc.type = 'checkbox'; multi.append(mc, el('span', '', 'Let people pick more than one'));
    const more = el('button', 'btn-ghost sm', 'Add option'); more.type = 'button'; more.addEventListener('click', () => addOpt());
    const send = el('button', 'btn-primary sm', 'Post poll'); send.type = 'submit';
    const cancel = el('button', 'btn-ghost sm', 'Cancel'); cancel.type = 'button'; cancel.addEventListener('click', () => f.remove());
    const foot = el('div', 'dc-poll-formfoot'); foot.append(more, multi, cancel, send);
    f.append(q, opts, foot);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const options = [...opts.querySelectorAll('input')].map((i) => i.value.trim()).filter(Boolean);
      try {
        const d = await api('/messages', { method: 'POST', body: { channel, poll: { question: q.value, options, multi: mc.checked } } });
        f.remove(); listEl.querySelector('.dc-start')?.remove(); if (d.message) addMessages([d.message]); listEl.scrollTop = listEl.scrollHeight;
      } catch (er) { flash(er.message); }
    });
    form.before(f); q.focus();
  }

  // ---------- giveaways ----------
  function giveawayBlock(m) {
    const g = m.giveaway, box = el('div', 'dc-give' + (g.ended ? ' ended' : ''));
    const head = el('div', 'dc-give-head'); head.append(icon('gift'), el('b', '', g.prize));
    box.append(head);
    if (g.coins) box.append(el('p', 'dc-give-line', `${g.coins.toLocaleString()} coins${g.winners > 1 ? ' each' : ''} · ${g.winners} winner${g.winners > 1 ? 's' : ''}`));
    if (g.ended) {
      box.append(el('p', 'dc-give-line', g.winner_list.length ? `Won by ${g.winner_list.map((w) => '@' + w.username).join(', ')}` : 'Ended with no entries.'));
    } else {
      const left = el('p', 'dc-give-line dc-give-time'); left.dataset.ends = g.ends_at; box.append(left);
      const b = el('button', g.entered ? 'btn-ghost sm' : 'btn-primary sm', g.entered ? 'Entered · leave' : 'Enter'); b.type = 'button';
      b.addEventListener('click', async () => { try { const d = await api(`/messages/${m.id}/enter`, { method: 'POST' }); m.giveaway = d.giveaway; refreshMsg(m); } catch (e) { flash(e.message); } });
      const foot = el('div', 'dc-give-foot'); foot.append(b, el('span', '', `${g.entries} ${g.entries === 1 ? 'entry' : 'entries'}`)); box.append(foot);
    }
    tickGiveaways(box);
    return box;
  }
  function tickGiveaways(root = listEl) {
    for (const t of root.querySelectorAll('.dc-give-time')) {
      const ms = Number(t.dataset.ends) - Date.now();
      if (ms <= 0) { t.textContent = 'Drawing…'; continue; }
      const m = Math.floor(ms / 60000), h = Math.floor(m / 60), d = Math.floor(h / 24);
      t.textContent = 'Ends in ' + (d ? `${d}d ${h % 24}h` : h ? `${h}h ${m % 60}m` : m ? `${m}m` : `${Math.ceil(ms / 1000)}s`);
    }
  }
  setInterval(() => { if (document.body.dataset.view === 'chat') tickGiveaways(); }, 1000);
  function giveawayForm() {
    document.querySelector('.dc-poll-form')?.remove();
    const f = el('form', 'dc-poll-form');
    const prize = el('input'); prize.placeholder = 'Prize (what people win)'; prize.maxLength = 120; prize.required = true;
    const row = el('div', 'dc-give-row');
    const mk = (ph, v, min, max) => { const i = el('input'); i.type = 'number'; i.placeholder = ph; i.value = v; i.min = min; i.max = max; i.title = ph; const l = el('label', 'dc-give-field'); l.append(el('span', '', ph), i); row.append(l); return i; };
    const coins = mk('Coins each', 500, 0, 100000), mins = mk('Minutes', 60, 1, 10080), wins = mk('Winners', 1, 1, 20);
    const send = el('button', 'btn-primary sm', 'Start giveaway'); send.type = 'submit';
    const cancel = el('button', 'btn-ghost sm', 'Cancel'); cancel.type = 'button'; cancel.addEventListener('click', () => f.remove());
    const foot = el('div', 'dc-poll-formfoot'); foot.append(el('span', 'dc-poll-multi', 'Winners are drawn at random when it ends.'), cancel, send);
    f.append(prize, row, foot);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const d = await api('/messages', { method: 'POST', body: { channel, giveaway: { prize: prize.value, coins: Number(coins.value), minutes: Number(mins.value), winners: Number(wins.value) } } });
        f.remove(); listEl.querySelector('.dc-start')?.remove(); if (d.message) addMessages([d.message]); listEl.scrollTop = listEl.scrollHeight;
      } catch (er) { flash(er.message); }
    });
    form.before(f); prize.focus();
  }

  // ---------- editing ----------
  function startEdit(m, w) {
    const p = w.querySelector('.dc-text'); if (!p) return;
    const ta = el('textarea', 'dc-edit'); ta.value = m.body; ta.maxLength = 2000; ta.rows = 1;
    const hint = el('p', 'dc-edit-hint', 'Enter to save · Escape to cancel');
    p.replaceWith(ta); ta.after(hint); ta.focus(); ta.style.height = ta.scrollHeight + 'px';
    const done = () => refreshMsg(m);
    ta.addEventListener('keydown', async (e) => {
      if (e.key === 'Escape') { e.preventDefault(); done(); }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault(); const text = shortcodes(ta.value.trim());
        if (!text || text === m.body) return done();
        try { const d = await api(`/messages/${m.id}`, { method: 'PATCH', body: { text } }); Object.assign(m, d.message); done(); } catch (er) { flash(er.message); }
      }
    });
  }
  function refreshMsg(m) {
    const old = listEl.querySelector(`.dc-msg[data-id="${m.id}"]`); if (!old) return;
    const node = renderMessage(m, old.classList.contains('grouped')); old.replaceWith(node); refreshIcons();
  }

  // ---------- call notes (DM calls): "<name> started a call that lasted 38 minutes." ----------
  function lasted(ms) {
    const s = Math.round(ms / 1000);
    if (s < 45) return 'a few seconds';
    const min = Math.round(s / 60); if (min < 60) return min === 1 ? 'a minute' : `${min} minutes`;
    const h = Math.floor(min / 60), rm = min % 60;
    return (h === 1 ? 'an hour' : `${h} hours`) + (rm ? ` and ${rm === 1 ? 'a minute' : rm + ' minutes'}` : '');
  }
  function callNote(m) {
    const c = m.call || {}; const mine = m.user_id === me?.id;
    const missed = c.state === 'ended' && !c.answered;
    const w = el('div', 'dc-msg dc-callnote' + (missed ? ' missed' : c.state === 'ended' ? '' : ' live')); w.dataset.id = m.id; w.dataset.uid = m.user_id; w.dataset.at = m.created_at;
    const ic = el('span', 'dc-callnote-ic'); ic.append(icon(missed ? 'phone-missed' : 'phone')); w.append(ic);
    const t = el('p', 'dc-callnote-t');
    const who = clickable(el('b', '', nameOf(m)), m.user_id);
    if (missed && !mine) t.append('You missed a call from ', who, '.');
    else if (c.state === 'ended' && c.answered) t.append(who, ` started a call that lasted ${lasted(c.duration || 0)}.`);
    else if (missed) t.append(who, ' started a call. No answer.');
    else t.append(who, c.state === 'live' ? ' started a call. It\'s going on now.' : ' started a call.');
    t.append(' ', el('time', 'dc-callnote-at', stamp(m.created_at)));
    w.append(t); return w;
  }

  // ---------- messages ----------
  function renderMessage(m, grouped) {
    if (m.kind === 'call') return callNote(m);
    const w = el('div', 'dc-msg' + (grouped ? ' grouped' : '') + (m.user_id === me?.id ? ' mine' : '')); w.dataset.id = m.id; w.dataset.uid = m.user_id; w.dataset.at = m.created_at;
    if (grouped) { const t = el('time', 'dc-gutter', clock(m.created_at)); w.append(t); }
    else w.append(clickable(avatar(m, 40), m.user_id));
    const body = el('div', 'dc-body');
    if (!grouped) {
      const head = el('div', 'dc-head2'); head.append(clickable(nameEl(m, m.role), m.user_id));
      if (m.streak) head.append(streakEl(m.streak));
      if (m.title) head.append(el('span', 'dc-title', m.title));
      // no role tag next to names in messages (roles show on the profile card and in the member list)
      head.append(el('time', '', stamp(m.created_at)));
      body.append(head);
    }
    if (m.reply) { const qd = el('div', 'dc-quote'); if (m.reply.deleted) qd.textContent = 'Original message was deleted'; else qd.append(el('b', '', '@' + (m.reply.display_name || m.reply.username)), el('span', '', ' ' + (m.reply.body || ''))); body.append(qd); }
    if (m.giveaway) body.append(giveawayBlock(m));
    else if (m.poll) { const h = el('p', 'dc-poll-q', m.body); body.append(h, pollBlock(m)); }
    else if (m.body) {
      const media = mediaUrl(m.body.trim());
      if (media) { const im = el('img', 'dc-img'); im.src = media; im.loading = 'lazy'; im.alt = ''; im.referrerPolicy = 'no-referrer'; body.append(im); }
      else { const p = el('p', 'dc-text'); if (richText(m.body, p)) w.classList.add('mentioned'); if (m.edited_at) p.append(el('small', 'dc-edited', ' (edited)')); body.append(p); }
    }
    const at = m.attachment;
    if (at?.url && /^https?:\/\//.test(at.url) && (at.type === 'gif' || at.type === 'image')) { const im = el('img', 'dc-img'); im.src = at.url; im.loading = 'lazy'; im.alt = ''; body.append(im); }
    else if (at && !at.url) body.append(el('p', 'dc-att', `[${at.type || 'attachment'}]`));
    if (m.reactions?.length) body.append(reactionRow(m));
    if (m.pinned) { const pb = el('span', 'dc-pinned'); pb.append(icon('pin'), el('span', '', 'Pinned')); body.prepend(pb); }
    if (blocked.has(m.user_id)) {
      w.classList.add('blocked'); const hid = el('button', 'dc-blocked', 'Blocked message: click to show'); hid.type = 'button';
      body.hidden = true; hid.addEventListener('click', () => { body.hidden = false; hid.remove(); }); w.append(hid);
    }
    w.append(body);
    const acts = el('span', 'dc-tools');
    const eb = el('button', 'dc-ic'); eb.type = 'button'; eb.title = 'React'; eb.append(icon('smile-plus'));
    eb.addEventListener('click', () => emojiPicker(eb, (e) => react(m, e)));
    acts.append(eb);
    const rb = el('button', 'dc-ic'); rb.type = 'button'; rb.title = 'Reply'; rb.append(icon('reply'));
    rb.addEventListener('click', () => { replyTo = m; showReply(); box.focus(); });
    acts.append(rb);
    if (m.user_id === me.id && !m.poll && !m.giveaway) {
      const ed = el('button', 'dc-ic'); ed.type = 'button'; ed.title = 'Edit'; ed.append(icon('pencil'));
      ed.addEventListener('click', () => startEdit(m, w)); acts.append(ed);
    }
    const hasRole = (me.roles || []).some((r) => r.position > 0);
    if (hasRole && (channel.startsWith('dm-') || me.perms?.manage_messages || me.perms?.moderate)) {
      const pn = el('button', 'dc-ic'); pn.type = 'button'; pn.title = m.pinned ? 'Unpin' : 'Pin'; pn.append(icon(m.pinned ? 'pin-off' : 'pin'));
      pn.addEventListener('click', async () => { try { const d = await api(`/messages/${m.id}/pin`, { method: 'POST' }); flash(d.pinned ? 'Pinned.' : 'Unpinned.'); } catch (e) { flash(e.message); } });
      acts.append(pn);
    }
    if (m.user_id !== me.id) {
      const rp = el('button', 'dc-ic'); rp.type = 'button'; rp.title = 'Report'; rp.append(icon('flag'));
      rp.addEventListener('click', () => reportFlow(`/messages/${m.id}/report`, `message from ${nameOf(m)}`));
      acts.append(rp);
    }
    if (m.user_id === me.id || me.perms?.manage_messages) {
      const db = el('button', 'dc-ic'); db.type = 'button'; db.title = 'Delete'; db.append(icon('trash-2'));
      db.addEventListener('click', async () => { try { await api(`/messages/${m.id}`, { method: 'DELETE' }); w.remove(); } catch (e) { flash(e.message); } });
      acts.append(db);
    }
    w.append(acts);
    return w;
  }
  function showReply() { const bar = $('chat-replybar'); bar.hidden = !replyTo; if (replyTo) $('chat-replytext').textContent = `Replying to ${nameOf(replyTo)}`; }
  $('chat-replyx').addEventListener('click', () => { replyTo = null; showReply(); });
  const nearBottom = () => listEl.scrollHeight - listEl.scrollTop - listEl.clientHeight < 90;
  function addMessages(list) {
    if (!list.length) return;
    const stick = nearBottom();
    const live = lastId > 0; // only messages that arrive after the first load animate in
    for (const m of list) {
      if (listEl.querySelector(`[data-id="${m.id}"]`)) continue;
      const d = dayKey(m.created_at);
      if (d !== lastDay) { const dv = el('div', 'dc-day'); dv.append(el('span', '', dayLabel(m.created_at))); listEl.append(dv); lastDay = d; lastMsg = null; }
      const grouped = !!lastMsg && lastMsg.user_id === m.user_id && m.created_at - lastMsg.created_at < GROUP_MS && !m.reply;
      const node = renderMessage(m, grouped); if (live) node.classList.add('is-new');
      listEl.append(node);
      lastMsg = m.kind === 'call' ? null : m; lastId = Math.max(lastId, m.id);
    }
    refreshIcons();
    if (stick) listEl.scrollTop = listEl.scrollHeight;
  }

  // the top of every channel / DM: a big icon, its name and what it's for
  function welcome(dm, meta, name) {
    const w = el('div', 'dc-welcome');
    const badge = el('div', 'dc-welcome-ic');
    if (dm && meta?.user) badge.append(avatar(meta.user, 68)); else badge.append(icon(dm ? 'at-sign' : 'hash'));
    w.append(badge, el('h2', 'script', dm ? meta?.name || 'Direct message' : meta?.name || name),
      el('p', '', dm ? `This is the start of your conversation with ${meta?.name || 'them'}.` : `This is the start of #${meta?.name || name}.${meta?.topic ? ' ' + meta.topic : ''}`));
    return w;
  }
  async function openChannel(name, meta) {
    const dmm = /^dm-(\d+)-(\d+)$/.exec(name || '');
    if (dmm && meta?.kind !== 'dm') {   // opened from a notification, link, etc.: treat it as the DM it is
      const other = Number(dmm[1]) === me?.id ? Number(dmm[2]) : Number(dmm[1]);
      const u = meta?.user || friends.conversations.find((c) => c.channel === name)?.user || friends.friends.find((f) => f.id === other);
      meta = { ...(meta || {}), kind: 'dm', user: u, name: u ? nameOf(u) : meta?.name || 'Direct message' };
    }
    channel = name; channelMeta = meta || null; lastId = 0; lastSync = 0; lastMsg = null; lastDay = ''; replyTo = null; showReply();
    const my = ++loading;
    stopPoll(); listEl.replaceChildren();
    const dm = meta?.kind === 'dm';
    barTitle.textContent = dm ? meta.name : meta?.name || name;
    barSub.textContent = meta?.topic || meta?.description || '';
    $('cx-icon')?.replaceWith(Object.assign(icon(dm ? 'at-sign' : meta?.kind === 'voice' ? 'volume-2' : 'hash'), { id: 'cx-icon' }));   // look it up each time: the old node is gone after the first swap
    const voice = meta?.kind === 'voice';
    $('cx-voice').hidden = !voice; listEl.hidden = voice;
    // a channel only some ranks can post in: a note in place of the message box
    const locked = !voice && meta?.can_post === false;
    form.hidden = voice || meta?.kind === 'forum' || locked;
    lockEl.hidden = !locked;
    if (locked) { lockEl.replaceChildren(icon('lock'), el('span', '', `Only ${meta.post_role || 'staff'} and above can post in this channel.`)); refreshIcons(); }
    slowmode = meta?.slowmode || 0; setPlaceholder(); showTyping([]);
    $('cx-chan-btn').hidden = dm || !me?.perms?.manage_channels;
    document.body.classList.add('cx-open'); document.body.classList.toggle('dc-dm-view', dm);
    drawSide(); drawMembers();
    window.swiftVoice?.dm?.(dm ? name : null, meta);
    if (voice) { window.swiftVoice?.show?.(name, meta); return; }
    window.swiftVoice?.hide?.();
    try {
      const d = await api(`/messages?channel=${encodeURIComponent(name)}`);
      if (my !== loading) return;
      lastSync = d.now || 0; slowmode = d.slowmode || 0; setPlaceholder();
      listEl.append(welcome(dm, meta, name));
      addMessages(d.messages || []); listEl.scrollTop = listEl.scrollHeight;
      api('/read', { method: 'POST', body: { channel: name, last_id: lastId } }).catch(() => {});
    } catch (e) { if (my === loading) flash(e.message); }
    startPoll();
  }
  $('cx-back').addEventListener('click', () => document.body.classList.remove('cx-open'));
  function startPoll() { stopPoll(); pollTimer = setInterval(poll, POLL_MS); }
  function stopPoll() { clearInterval(pollTimer); pollTimer = null; }
  let polling = false, tick = 0;
  async function poll() {
    if (polling || document.hidden || document.body.dataset.view !== 'chat' || !channel) return;
    polling = true; const my = loading;
    try {
      const d = await api(`/messages?channel=${encodeURIComponent(channel)}&since=${lastId}&changed=${lastSync}`);
      if (my !== loading) return;
      if (d.now) lastSync = d.now;
      showTyping(d.typing || []); slowmode = d.slowmode || 0; setPlaceholder();
      for (const m of d.changed || []) if (!listEl.querySelector('.dc-edit')) refreshMsg(m);
      for (const id of d.removed || []) listEl.querySelector(`.dc-msg[data-id="${id}"]`)?.remove();
      if (d.messages?.length) { listEl.querySelector('.dc-start')?.remove(); addMessages(d.messages); api('/read', { method: 'POST', body: { channel, last_id: lastId } }).catch(() => {}); }
      if (++tick % 5 === 0) { await loadFriends(); if (tab === 'dms') drawSide(); else drawTabs(); drawMembers(); }
    } catch (e) { if (e.status === 401) showAuth(); } finally { polling = false; }
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = shortcodes(box.value.trim()); if (!text || !channel) return;
    box.value = ''; box.style.height = '';
    try {
      const d = await api('/messages', { method: 'POST', body: { channel, text, reply_to: replyTo?.id, cid: crypto.randomUUID().replace(/-/g, '').slice(0, 24) } });
      replyTo = null; showReply(); listEl.querySelector('.dc-start')?.remove();
      if (d.message) addMessages([d.message]);
      listEl.scrollTop = listEl.scrollHeight;
      document.dispatchEvent(new CustomEvent('swift:chat-sent'));
      if (channel.startsWith('dm-')) loadFriends().then(() => { if (tab === 'dms') drawSide(); else drawTabs(); });
    } catch (er) { box.value = text; flash(er.message); }
  });
  $('chat-emoji').addEventListener('click', (e) => emojiPicker(e.currentTarget, (em) => {
    const at = box.selectionStart ?? box.value.length; box.value = box.value.slice(0, at) + em + box.value.slice(box.selectionEnd ?? at); box.focus(); box.selectionStart = box.selectionEnd = at + em.length;
  }));
  $('chat-gif').addEventListener('click', async () => {
    const url = await window.swiftAsk.prompt({ title: 'Add a GIF link', label: 'Link', placeholder: 'https://media.giphy.com/…/giphy.gif', hint: 'From Giphy or Tenor: copy the image address, ending in .gif', ok: 'Add' });
    if (!url) return;
    if (!mediaUrl(url.trim())) return flash('That link isn\'t a Giphy, Tenor or Imgur image.');
    box.value = url.trim(); form.requestSubmit();
  });
  $('chat-giveaway').addEventListener('click', () => { if (channelMeta?.kind === 'dm') return flash('Giveaways are for channels.'); giveawayForm(); });
  $('chat-poll').addEventListener('click', () => { if (channelMeta?.kind === 'dm') return flash('Polls are for channels.'); pollForm(); });
  box.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
  box.addEventListener('input', () => { box.style.height = 'auto'; box.style.height = Math.min(box.scrollHeight, 160) + 'px'; });

  // ---------- your status menu (the bar at the bottom of the sidebar) ----------
  const STATUS = { online: 'Online', away: 'Away', dnd: 'Do not disturb', invisible: 'Invisible' };
  $('chat-me-menu').addEventListener('click', (e) => {
    e.stopPropagation();
    document.querySelector('.dc-me-pop')?.remove();
    const pop = el('div', 'dc-me-pop'); pop.setAttribute('role', 'menu');
    const head = el('div', 'dc-me-pop-head'); head.append(avatar(me, 44));
    const ht = el('div'); ht.append(el('b', '', nameOf(me)), el('small', '', '@' + me.username)); head.append(ht); pop.append(head);
    const setStatus = async (body) => { try { const d = await api('/me', { method: 'PATCH', body }); Object.assign(me, d.user); if (body.status) me.presence = body.status; paintMe(); } catch (er) { flash(er.message); } pop.remove(); };
    for (const [k, label] of Object.entries(STATUS)) {
      const b = el('button', 'dc-me-item' + ((me.presence || 'online') === k ? ' on' : '')); b.type = 'button';
      const dot = el('i', 'dc-st-dot'); dot.dataset.st = k; b.append(dot, el('span', '', label));
      b.addEventListener('click', () => setStatus({ status: k })); pop.append(b);
    }
    const custom = el('button', 'dc-me-item dc-me-custom', me.status_text ? `“${me.status_text}”` : 'Set a custom status'); custom.type = 'button';
    custom.addEventListener('click', async () => { const t = await window.swiftAsk.prompt({ title: 'Custom status', label: 'Status', value: me.status_text || '', placeholder: 'What are you up to?', hint: 'Leave it empty to clear it.', maxLength: 80, ok: 'Save' }); if (t != null) setStatus({ status_text: t }); });
    pop.append(custom, el('hr', 'dc-me-sep'));
    const item = (ic, label, fn, cls = '') => { const b = el('button', 'dc-me-item ' + cls); b.type = 'button'; b.append(icon(ic), el('span', '', label)); b.addEventListener('click', () => { pop.remove(); fn(); }); pop.append(b); };
    item('user', 'View profile', () => showProfile(me.id, $('chat-me-menu')));
    item('wallet', 'Wallet', () => window.swiftHub?.open('wallet'));
    item('shopping-bag', 'Shop', () => window.swiftHub?.open('shop'));
    if (me.perms?.staff) item('shield', 'Admin', () => window.swiftHub?.open('admin'));
    item('log-out', 'Sign out', () => $('chat-signout').click(), 'danger');
    $('chat-me-menu').closest('.dc-user').append(pop); refreshIcons();
    setTimeout(() => document.addEventListener('pointerdown', function off(ev) { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('pointerdown', off); } }), 0);
  });

  // ---------- start ----------
  const fire = () => listeners.forEach((f) => f(me));
  // Keep my own role, roles and name colour in step with the server (an admin may have changed them).
  function syncMe(m) {
    if (!m || !me) return;
    const was = JSON.stringify([me.role, me.name_color, me.display_name]);
    for (const k of ['role', 'roles', 'name_color', 'display_name', 'avatar_image', 'decoration']) if (k in m) me[k] = m[k];
    if (JSON.stringify([me.role, me.name_color, me.display_name]) !== was) { me.perms = permsOf(me); paintMe(); fire(); }
  }
  // Your own panel shows what everyone else sees: your role colour or gradient, and Idle when you've gone idle.
  let idleNow = false;
  function paintMe() {
    if (!me) return;
    const chosen = me.presence || 'online', st = chosen === 'online' && idleNow ? 'away' : chosen;
    const slot = $('chat-me-av'); const av = avatar(me, 32); av.dataset.st = st; slot.replaceChildren(av);
    const nm = $('chat-me-name'); nm.textContent = nameOf(me); paintUserName(nm, me);
    $('chat-me-status').textContent = me.status_text || (st === 'away' && chosen === 'online' ? 'Idle' : STATUS[st]);
  }
  // ---------- activity status (what you're listening to, playing or watching on swift) ----------
  const ACT_ICON = { listening: 'music', playing: 'gamepad-2', watching: 'tv' };
  const ACT_VERB = { listening: 'Listening to', playing: 'Playing', watching: 'Watching' };
  const actsOf = (u) => (u?.activities?.length ? u.activities : u?.activity ? [u.activity] : []); // older servers send one
  const actText = (a, short) => `${a.paused ? 'Paused:' : ACT_VERB[a.kind] || ''} ${a.name}${!short && a.details ? '' : ''}`.trim();
  const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  // Where the song is now: the last reported position, plus the time since, unless it's paused.
  const actPos = (a) => a.position == null ? null : Math.min(a.duration || Infinity, a.position + (a.paused ? 0 : Math.max(0, Date.now() - (a.at || Date.now())) / 1000));
  const since = (ms) => { const m = Math.max(0, Math.floor((Date.now() - ms) / 60000)); return m < 1 ? 'just started' : m < 60 ? `for ${m} min` : `for ${Math.floor(m / 60)}h ${m % 60}m`; };
  // ---------- listen along: follow someone's song, position and pauses until you stop ----------
  let listenAlong = null; // { uid, name, timer }
  function followOnce(a) {
    if (!a || a.kind !== 'listening' || !a.track_id) return false;
    window.swiftMusic?.playTrack({ id: a.track_id, title: a.name, artist: a.details || '', thumb: a.image || '', duration: a.duration || null }, actPos(a) || 0, !!a.paused);
    return true;
  }
  function startListenAlong(u, a) {
    stopListenAlong(true);
    listenAlong = { uid: u.id, name: nameOf(u) };
    followOnce(a); flash(`Listening along with ${nameOf(u)}.`);
    listenAlong.timer = setInterval(async () => {
      try {
        const d = await api(`/users/${listenAlong.uid}`);
        if (!followOnce(actsOf(d).find((x) => x.kind === 'listening'))) { const n = listenAlong.name; stopListenAlong(true); window.swiftMusic?.audio?.pause(); flash(`${n} stopped listening.`); }
      } catch {}
    }, 5000);
    document.body.classList.add('listening-along');
  }
  function stopListenAlong(quiet) {
    if (!listenAlong) return;
    clearInterval(listenAlong.timer); if (!quiet) flash(`Stopped listening along with ${listenAlong.name}.`);
    listenAlong = null; document.body.classList.remove('listening-along');
  }
  function activityCard(a, who) {
    const c = el('div', 'pf-act ' + a.kind);
    c.append(el('p', 'pf-sec', a.kind === 'listening' ? 'Listening on swift' : a.kind === 'playing' ? 'Playing a game' : 'Watching'));
    const row = el('div', 'pf-act-row'); const ic = el('span', 'pf-act-ic');
    if (a.image) { const im = el('img', 'pf-act-img'); im.referrerPolicy = 'no-referrer'; im.src = a.image; im.alt = ''; im.onerror = () => { im.remove(); ic.append(icon(ACT_ICON[a.kind] || 'activity')); window.lucide?.createIcons?.(); }; ic.classList.add('has-img'); ic.append(im); }
    else ic.append(icon(ACT_ICON[a.kind] || 'activity'));
    const t = el('div', 'pf-act-t'); t.append(el('b', '', a.name)); if (a.details) t.append(el('small', '', (a.kind === 'listening' ? 'by ' : '') + a.details));
    row.append(ic, t); c.append(row);
    if (a.duration && a.position != null) {
      // A live progress bar with elapsed / total time, like Discord's Spotify card.
      const bar = el('div', 'pf-act-bar'); const fill = el('i'); bar.append(fill);
      const times = el('div', 'pf-act-times'); const cur = el('span'), tot = el('span', '', mmss(a.duration)); times.append(cur, bar, tot);
      const state = el('small', 'pf-act-state');
      let seen = false;
      const tick = () => { if (c.isConnected) seen = true; else if (seen) return clearInterval(iv); const p = actPos(a); fill.style.width = `${Math.min(100, (p / a.duration) * 100)}%`; cur.textContent = mmss(p); state.textContent = a.paused ? 'Paused' : ''; state.hidden = !a.paused; };
      const iv = setInterval(tick, 1000); tick();
      t.append(state, times); c.classList.add('rich');
    } else if (a.paused) t.append(el('small', 'pf-act-state', 'Paused'));
    else if (a.since) t.append(el('small', '', since(a.since)));
    // Play / Listen along, for someone else's song
    if (a.kind === 'listening' && a.track_id && who && who.id !== me?.id && window.swiftMusic?.playTrack) {
      const row2 = el('div', 'pf-act-btns');
      const track = { id: a.track_id, title: a.name, artist: a.details || '', thumb: a.image || '', duration: a.duration || null };
      const play = el('button', 'pf-act-btn'); play.type = 'button'; play.append(el('span', '', 'Play on swift'));
      play.addEventListener('click', () => { stopListenAlong(); window.swiftMusic.playTrack(track, 0); flash(`Playing ${a.name}.`); });
      const along = el('button', 'pf-act-btn primary'); along.type = 'button';
      const paint = () => { const on = listenAlong?.uid === who.id; along.replaceChildren(el('span', '', on ? 'Stop Listening' : 'Listen Along')); along.classList.toggle('on', on); refreshIcons(); };
      along.addEventListener('click', () => { if (listenAlong?.uid === who.id) stopListenAlong(); else startListenAlong(who, a); paint(); });
      paint(); row2.append(along, play); (c.querySelector('.pf-act-t') || c).append(row2);
    }
    return c;
  }
  // The pages (music.js, games.js, movies.js) send swift:activity events; we keep the server told while it lasts.
  const acts = {}; let actSent = '', actTimer = 0;
  async function pushActivity(force) {
    const all = [acts.playing, acts.watching, acts.listening].filter(Boolean); // you can be playing and listening at once
    const key = all.map((a) => `${a.kind}|${a.name}|${a.details || ''}|${a.paused ? 1 : 0}|${a.stamp || 0}`).join('~');
    if (!force && key === actSent) return;
    // Games and music are usually started without ever opening Chat, so sign-in may not be loaded yet.
    if (!me) { try { const d = await api('/me'); me = d.user; me.perms = permsOf(me); } catch { return; } }
    if (me.show_activity === false) return;
    actSent = key;
    const one = (a) => ({ kind: a.kind, name: a.name, details: a.details || '', image: a.image || null, paused: !!a.paused, duration: a.duration ?? null,
      track_id: a.track_id || null, position: a.position == null ? null : a.position + (a.paused ? 0 : (Date.now() - a.stamp) / 1000) });
    api('/me/activity', { method: 'POST', body: all.length ? { activities: all.map(one) } : { kind: null } }).catch(() => { actSent = ''; });
  }
  window.addEventListener('swift:activity', (e) => {
    const d = e.detail || {}; if (!ACT_ICON[d.kind]) return;
    if (d.clear) delete acts[d.kind];
    else acts[d.kind] = { kind: d.kind, name: String(d.name || '').slice(0, 80), details: String(d.details || '').slice(0, 120), image: typeof d.image === 'string' ? d.image : null, track_id: typeof d.track_id === 'string' ? d.track_id : null,
      paused: !!d.paused, position: Number.isFinite(d.position) ? d.position : null, duration: Number.isFinite(d.duration) && d.duration > 0 ? d.duration : null, stamp: Date.now() };
    clearTimeout(actTimer); actTimer = setTimeout(() => pushActivity(), 600);
  });
  document.addEventListener('viewchange', (e) => { if (e.detail !== 'movies' && acts.watching) { delete acts.watching; pushActivity(); } });
  // Every 15 seconds, check with the pages themselves what's really going on before telling the server.
  // The server forgets an activity 40 seconds after the last check-in, so a closed tab clears quickly.
  const PAUSE_LIMIT = 2 * 60000; // paused this long counts as stopped
  setInterval(() => {
    const live = window.swiftMusic?.state?.();
    if (live === null) delete acts.listening;
    else if (live) acts.listening = { ...acts.listening, ...live, kind: 'listening', stamp: Date.now(), pausedAt: live.paused ? (acts.listening?.pausedAt || Date.now()) : 0 };
    if (acts.listening?.paused && acts.listening.pausedAt && Date.now() - acts.listening.pausedAt > PAUSE_LIMIT) delete acts.listening;
    if (acts.playing && window.swiftGames?.current && !window.swiftGames.current()) delete acts.playing;
    if (acts.watching && document.body.dataset.view && document.body.dataset.view !== 'movies') delete acts.watching;
    if (acts.playing || acts.watching || acts.listening || actSent) pushActivity(true);
  }, 15000);
  // Closing or reloading the tab clears it straight away.
  window.addEventListener('pagehide', () => { if (actSent && me) api('/me/activity', { method: 'POST', body: { kind: null }, keepalive: true }).catch(() => {}); });

  // ---------- auto idle: no mouse or keys for 5 minutes, or the tab hidden that long, shows you as Idle ----------
  let lastInput = Date.now(), idleSent = false;
  const IDLE_AFTER = 5 * 60000;
  const setIdle = (v) => { if (v === idleSent || !me) return; idleSent = v; idleNow = v; paintMe(); api('/me/presence', { method: 'POST', body: { idle: v } }).then(() => { membersAt = 0; }).catch(() => { idleSent = !v; idleNow = !v; paintMe(); }); };
  const woke = () => { lastInput = Date.now(); if (idleSent && !document.hidden) setIdle(false); };
  ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, woke, { passive: true, capture: true }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) woke(); });
  setInterval(() => { if (!idleSent && Date.now() - lastInput > IDLE_AFTER) setIdle(true); }, 30000);

  // ---------- connections (shown on profile cards) ----------
  const CONN_URL = { discord: null, roblox: (c) => c.ext_id ? `https://www.roblox.com/users/${encodeURIComponent(c.ext_id)}/profile` : null, youtube: (c) => `https://www.youtube.com/@${encodeURIComponent(c.handle)}`,
    twitch: (c) => `https://www.twitch.tv/${encodeURIComponent(c.handle)}`, tiktok: (c) => `https://www.tiktok.com/@${encodeURIComponent(c.handle)}`, instagram: (c) => `https://www.instagram.com/${encodeURIComponent(c.handle)}`,
    x: (c) => `https://x.com/${encodeURIComponent(c.handle)}`, github: (c) => `https://github.com/${encodeURIComponent(c.handle)}`, spotify: null, steam: (c) => `https://steamcommunity.com/id/${encodeURIComponent(c.handle)}` };
  const connUrl = (c) => CONN_URL[c.kind] ? CONN_URL[c.kind](c) : null;
  const CONN_ICON = { roblox: 'square', discord: 'message-circle', youtube: 'youtube', twitch: 'twitch', tiktok: 'music-2', instagram: 'instagram', x: 'at-sign', github: 'github', spotify: 'disc-3', steam: 'gamepad' };
  // Real brand logos (paths from Simple Icons, CC0) in each brand's colour.
  const BRAND = {"discord":["M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z","#5865F2"],"roblox":["M18.926 23.998 0 18.892 5.075.002 24 5.108ZM15.348 10.09l-5.282-1.453-1.414 5.273 5.282 1.453z","#ffffff"],"youtube":["M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z","#FF0000"],"twitch":["M11.571 4.714h1.715v5.143H11.57zm4.715 0H18v5.143h-1.714zM6 0L1.714 4.286v15.428h5.143V24l4.286-4.286h3.428L22.286 12V0zm14.571 11.143l-3.428 3.428h-3.429l-3 3v-3H6.857V1.714h13.714Z","#9146FF"],"tiktok":["M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z","#ffffff"],"instagram":["M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077","#E4405F"],"x":["M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z","#ffffff"],"github":["M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12","#ffffff"],"spotify":["M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z","#1ED760"],"steam":["M11.979 0C5.678 0 .511 4.86.022 11.037l6.432 2.658c.545-.371 1.203-.59 1.912-.59.063 0 .125.004.188.006l2.861-4.142V8.91c0-2.495 2.028-4.524 4.524-4.524 2.494 0 4.524 2.031 4.524 4.527s-2.03 4.525-4.524 4.525h-.105l-4.076 2.911c0 .052.004.105.004.159 0 1.875-1.515 3.396-3.39 3.396-1.635 0-3.016-1.173-3.331-2.727L.436 15.27C1.862 20.307 6.486 24 11.979 24c6.627 0 11.999-5.373 11.999-12S18.605 0 11.979 0zM7.54 18.21l-1.473-.61c.262.543.714.999 1.314 1.25 1.297.539 2.793-.076 3.332-1.375.263-.63.264-1.319.005-1.949s-.75-1.121-1.377-1.383c-.624-.26-1.29-.249-1.878-.03l1.523.63c.956.4 1.409 1.5 1.009 2.455-.397.957-1.497 1.41-2.454 1.012H7.54zm11.415-9.303c0-1.662-1.353-3.015-3.015-3.015-1.665 0-3.015 1.353-3.015 3.015 0 1.665 1.35 3.015 3.015 3.015 1.663 0 3.015-1.35 3.015-3.015zm-5.273-.005c0-1.252 1.013-2.266 2.265-2.266 1.249 0 2.266 1.014 2.266 2.266 0 1.251-1.017 2.265-2.266 2.265-1.253 0-2.265-1.014-2.265-2.265z","#ffffff"]};
  function connIcon(kind) {
    const b = BRAND[kind];
    if (!b) { const i = icon(CONN_ICON[kind] || 'link'); i.classList.add('pf-conn-ic'); return i; }
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'pf-conn-ic brand ' + kind); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(NS, 'path'); path.setAttribute('d', b[0]); path.setAttribute('fill', b[1]); svg.append(path);
    return svg;
  }

  // ---------- glass modal ----------
  function modal(title, build) {
    const scrim = el('div', 'pf-scrim'); const c = el('div', 'dc-modal'); c.setAttribute('role', 'dialog'); c.setAttribute('aria-modal', 'true');
    const h = el('div', 'dc-modal-h'); h.append(el('h3', '', title));
    const x = el('button', 'pf-close'); x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.append(icon('x'));
    const close = () => { scrim.remove(); document.removeEventListener('keydown', esc, true); };
    const esc = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    x.addEventListener('click', close); scrim.addEventListener('pointerdown', (e) => { if (e.target === scrim) close(); });
    document.addEventListener('keydown', esc, true);
    h.append(x); const body = el('div', 'dc-modal-b'); c.append(h, body); scrim.append(c); document.body.append(scrim);
    build(body, close); refreshIcons(); body.querySelector('input, textarea, select')?.focus();
    fitCard(c); // shrink to fit the window instead of scrolling inside
    return close;
  }
  const field = (label, input, hint) => { const f = el('label', 'dc-mfield'); f.append(el('span', 'dc-mlabel', label), input); if (hint) f.append(el('small', '', hint)); return f; };
  const mInput = (v = '', ph = '') => { const i = el('input', 'pm-input'); i.value = v; i.placeholder = ph; return i; };
  const mSelect = (opts, v) => { const s = el('select', 'pm-input'); for (const [val, l] of opts) s.append(Object.assign(el('option', '', l), { value: String(val) })); s.value = String(v ?? opts[0][0]); return s; };
  const mBtn = (label, cls, fn) => { const b = el('button', 'pf-btn ' + cls, label); b.type = 'button'; b.addEventListener('click', fn); return b; };
  const LEVELS = () => [[0, 'Everyone'], ...roleList.filter((r) => r.position > 0).sort((a, b) => a.position - b.position).map((r) => [r.position, `${r.name} and up`])];

  // ---------- channel + category management (Manage channels permission) ----------
  function channelModal(c, catId) {
    modal(c ? `Edit #${c.name}` : 'Create channel', (b, close) => {
      const name = mInput(c?.name || '', 'new-channel');
      const kind = mSelect([['text', 'Text'], ['announcement', 'Announcement (staff post only)'], ['voice', 'Voice']], c ? (c.kind === 'text' && c.post_position >= 50 ? 'announcement' : c.kind) : 'text');
      const cat = mSelect([['', 'No category'], ...layout.categories.map((x) => [x.id, x.name])], c ? c.category_id ?? '' : catId ?? '');
      const topic = el('textarea', 'pm-input'); topic.rows = 2; topic.maxLength = 300; topic.value = c?.topic || ''; topic.placeholder = 'What is this channel for?';
      const post = mSelect(LEVELS(), c?.post_position || 0);
      const read = mSelect(LEVELS(), c?.read_position || 0);
      const slow = mSelect([[0, 'Off'], [5, '5 seconds'], [10, '10 seconds'], [30, '30 seconds'], [60, '1 minute'], [300, '5 minutes'], [900, '15 minutes'], [3600, '1 hour']], c?.slowmode || 0);
      b.append(field('Name', name), field('Type', kind), field('Category', cat), field('Topic', topic));
      const grid = el('div', 'dc-mgrid'); grid.append(field('Who can see it', read, 'Private channels show a lock.'), field('Who can post', post), field('Slowmode', slow, 'Staff skip it.')); b.append(grid);
      const body = () => ({ name: name.value, kind: kind.value, category_id: cat.value ? Number(cat.value) : null, topic: topic.value, post_position: Number(post.value), read_position: Number(read.value), slowmode: Number(slow.value) });
      const acts = el('div', 'dc-macts');
      if (c) {
        const sibs = layout.channels.filter((x) => (x.category_id ?? null) === (c.category_id ?? null)).sort((a, z) => a.position - z.position);
        const move = (d) => async () => {
          const i = sibs.findIndex((x) => x.name === c.name); const j = i + d; if (j < 0 || j >= sibs.length) return;
          [sibs[i], sibs[j]] = [sibs[j], sibs[i]];
          try { await api('/admin/channels/order', { method: 'POST', body: { channels: sibs.map((x, k) => ({ name: x.name, category_id: x.category_id ?? null, position: k })) } }); await loadLayout(); drawSide(); flash('Moved.'); } catch (e) { flash(e.message); }
        };
        const mv = el('div', 'dc-mmove'); mv.append(mBtn('↑ Up', 'glass', move(-1)), mBtn('↓ Down', 'glass', move(1))); b.append(field('Order', mv));
        const purge = mBtn('Clear messages', 'glass', async () => { const v = await window.swiftAsk.prompt({ title: `Clear messages in #${c.name}`, label: 'How many of the latest messages', type: 'number', value: '50', min: 1, max: 500, hint: '1 to 500. This can\'t be undone.', ok: 'Delete them', danger: true }); const n = Number(v); if (!n) return; try { const d = await api(`/admin/channels/${c.name}/purge`, { method: 'POST', body: { count: n } }); flash(`Deleted ${d.deleted} messages.`); if (channel === c.name) openChannel(c.name, c); } catch (e) { flash(e.message); } });
        const del = mBtn('Delete channel', 'danger', async () => { if (!(await window.swiftAsk.confirm({ title: `Delete #${c.name}?`, text: 'The channel and all its messages are gone for good.', ok: 'Delete', danger: true }))) return; try { await api(`/admin/channels/${c.name}`, { method: 'DELETE' }); close(); await loadLayout(); if (channel === c.name) openChannel('general', layout.channels.find((x) => x.name === 'general')); drawSide(); flash('Channel deleted.'); } catch (e) { flash(e.message); } });
        acts.append(del, purge);
      }
      acts.append(mBtn(c ? 'Save' : 'Create', 'primary', async () => {
        try {
          const d = await api(c ? `/admin/channels/${c.name}` : '/admin/channels', { method: c ? 'PATCH' : 'POST', body: body() });
          close(); await loadLayout(); drawSide(); flash(c ? 'Saved.' : `Created #${d.name}.`);
          const nc = layout.channels.find((x) => x.name === d.name); if (nc && (!c || channel === c.name)) openChannel(nc.name, nc);
        } catch (e) { flash(e.message); }
      }));
      b.append(acts);
    });
  }
  function categoryModal(cat) {
    modal(cat ? `Edit ${cat.name}` : 'Create category', (b, close) => {
      const name = mInput(cat?.name || '', 'Category name'); b.append(field('Name', name));
      const acts = el('div', 'dc-macts');
      if (cat) {
        const cats = [...layout.categories].sort((a, z) => a.position - z.position);
        const move = (d) => async () => { const i = cats.findIndex((x) => x.id === cat.id), j = i + d; if (j < 0 || j >= cats.length) return; [cats[i], cats[j]] = [cats[j], cats[i]]; try { await api('/admin/channels/order', { method: 'POST', body: { categories: cats.map((x) => x.id) } }); await loadLayout(); drawSide(); } catch (e) { flash(e.message); } };
        const mv = el('div', 'dc-mmove'); mv.append(mBtn('↑ Up', 'glass', move(-1)), mBtn('↓ Down', 'glass', move(1))); b.append(field('Order', mv));
        acts.append(mBtn('Delete', 'danger', async () => { if (!(await window.swiftAsk.confirm({ title: `Delete ${cat.name}?`, text: 'Its channels stay, just without a category.', ok: 'Delete', danger: true }))) return; try { await api(`/admin/categories/${cat.id}`, { method: 'DELETE' }); close(); await loadLayout(); drawSide(); } catch (e) { flash(e.message); } }));
      }
      acts.append(mBtn(cat ? 'Save' : 'Create', 'primary', async () => { try { await api(cat ? `/admin/categories/${cat.id}` : '/admin/categories', { method: cat ? 'PATCH' : 'POST', body: { name: name.value } }); close(); await loadLayout(); drawSide(); flash('Saved.'); } catch (e) { flash(e.message); } }));
      b.append(acts);
    });
  }
  $('cx-chan-btn')?.addEventListener('click', () => { const c = layout.channels.find((x) => x.name === channel); if (c) channelModal(c); });

  // ---------- pins ----------
  $('cx-pins-btn')?.addEventListener('click', async (e) => {
    e.stopPropagation();
    const old = document.querySelector('.dc-pins'); if (old) { old.remove(); return; }
    const pop = el('div', 'dc-pins'); pop.append(el('p', 'dc-ac-h', 'Pinned messages'));
    document.querySelector('.dc-main')?.append(pop);
    const off = (ev) => { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
    try {
      const d = await api(`/pins?channel=${encodeURIComponent(channel)}`);
      if (!d.messages.length) pop.append(el('p', 'dc-empty', 'Nothing pinned yet. Hover a message and press the pin to keep it here.'));
      for (const m of d.messages) {
        const r = el('button', 'dc-pin'); r.type = 'button';
        const top = el('div', 'dc-pin-top'); top.append(avatar(m, 22), nameEl(m, m.role), el('time', '', stamp(m.created_at)));
        const t = el('p', 'dc-text'); richText(m.body || '', t);
        r.append(top, t);
        r.addEventListener('click', () => { const n = listEl.querySelector(`.dc-msg[data-id="${m.id}"]`); if (n) { n.scrollIntoView({ block: 'center', behavior: 'smooth' }); n.classList.add('flash'); setTimeout(() => n.classList.remove('flash'), 1500); pop.remove(); } else flash('That message is further back than what is loaded.'); });
        pop.append(r);
      }
      refreshIcons();
    } catch (er) { pop.append(el('p', 'dc-empty', er.message)); }
  });

  // ---------- message search (header 🔍): this channel, or every channel for staff; "from:name" filters by person ----------
  $('cx-search-btn')?.addEventListener('click', (e) => {
    e.stopPropagation();
    const old = document.querySelector('.dc-search'); if (old) { old.remove(); return; }
    document.querySelector('.dc-pins')?.remove();
    const pop = el('div', 'dc-pins dc-search');
    const bar = el('label', 'dc-search-bar'); bar.append(icon('search')); const inp = el('input'); inp.placeholder = `Search #${channelMeta?.name || channel}  (try from:name)`; bar.append(inp);
    pop.append(bar);
    const staffAll = !channel.startsWith('dm-') && (me?.perms?.moderate || me?.perms?.manage_messages);
    let all = false;
    if (staffAll) {
      const sw = el('div', 'dc-search-scope');
      const b1 = el('button', 'on', 'This channel'), b2 = el('button', '', 'All channels (staff)'); b1.type = b2.type = 'button';
      b1.addEventListener('click', () => { all = false; b1.classList.add('on'); b2.classList.remove('on'); find(); });
      b2.addEventListener('click', () => { all = true; b2.classList.add('on'); b1.classList.remove('on'); find(); });
      sw.append(b1, b2); pop.append(sw);
    }
    const res = el('div', 'dc-search-res'); res.append(el('p', 'dc-empty', 'Type to search messages.'));
    pop.append(res);
    document.querySelector('.dc-main')?.append(pop); refreshIcons(); inp.focus();
    const off = (ev) => { if (!pop.contains(ev.target) && !ev.target.closest?.('#cx-search-btn')) { pop.remove(); document.removeEventListener('pointerdown', off, true); } };
    document.addEventListener('pointerdown', off, true);
    let t = 0, seq = 0;
    inp.addEventListener('input', () => { clearTimeout(t); t = setTimeout(find, 300); });
    inp.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') pop.remove(); });
    async function find() {
      const v = inp.value.trim(); const my = ++seq;
      if (v.length < 2) { res.replaceChildren(el('p', 'dc-empty', 'Type at least 2 letters.')); return; }
      res.replaceChildren(el('p', 'dc-empty', 'Searching…'));
      try {
        let list;
        if (all) {
          const mm = v.match(/^from:@?(\w+)\s*(.*)$/);
          const d = await api(`/admin/messages?q=${encodeURIComponent(mm ? mm[2] : v)}&user=${encodeURIComponent(mm ? mm[1] : '')}`);
          list = (d.messages || []).map((m) => ({ ...m, user_id: m.user_id ?? m.uid }));
        } else list = (await api(`/search?channel=${encodeURIComponent(channel)}&q=${encodeURIComponent(v)}`)).messages;
        if (my !== seq) return;
        res.replaceChildren(el('p', 'dc-ac-h', `${list.length}${list.length >= 40 ? '+' : ''} result${list.length === 1 ? '' : 's'}`));
        for (const m of list) {
          const r = el('button', 'dc-pin'); r.type = 'button';
          const top = el('div', 'dc-pin-top'); top.append(avatar(m, 22), nameEl(m, m.role));
          if (all && m.channel) top.append(el('span', 'dc-tag', m.channel.startsWith('dm-') ? 'DM' : '#' + m.channel));
          if (m.deleted) top.append(el('span', 'dc-tag', 'deleted'));
          top.append(el('time', '', stamp(m.created_at)));
          const tx = el('p', 'dc-text'); richText(m.body || '', tx); r.append(top, tx);
          r.addEventListener('click', () => {
            pop.remove();
            const ch = m.channel || channel;
            const jump = () => { const n = listEl.querySelector(`.dc-msg[data-id="${m.id}"]`); if (n) { n.scrollIntoView({ block: 'center', behavior: 'smooth' }); n.classList.add('flash'); setTimeout(() => n.classList.remove('flash'), 1500); } else flash('That message is further back than what is loaded.'); };
            if (ch !== channel && !ch.startsWith('dm-')) { const c = layout.channels.find((x) => x.name === ch); if (c) { openChannel(c.name, c); setTimeout(jump, 900); } } else jump();
          });
          res.append(r);
        }
        if (!list.length) res.append(el('p', 'dc-empty', 'No messages match.'));
        refreshIcons();
      } catch (er) { if (my === seq) res.replaceChildren(el('p', 'dc-empty', er.message)); }
    }
  });

  // ---------- reports + blocking ----------
  function reportFlow(path, what) {
    modal('Report', (b, close) => {
      b.append(el('p', 'pm-note', `Tell staff what is wrong with this ${what}. They see who reported it.`));
      const reasons = ['Spam', 'Harassment or bullying', 'Hate speech', 'NSFW', 'Scam or phishing', 'Other'];
      const pick = mSelect(reasons.map((r) => [r, r]), 'Spam'); const more = el('textarea', 'pm-input'); more.rows = 3; more.maxLength = 250; more.placeholder = 'More details (optional)';
      b.append(field('Reason', pick), field('Details', more));
      const acts = el('div', 'dc-macts');
      acts.append(mBtn('Send report', 'danger', async () => { try { await api(path, { method: 'POST', body: { reason: pick.value + (more.value.trim() ? ': ' + more.value.trim() : '') } }); close(); flash('Report sent. Thanks.'); } catch (e) { flash(e.message); } }));
      b.append(acts);
    });
  }
  async function toggleBlock(u) {
    const on = blocked.has(u.id);
    if (!on && !(await window.swiftAsk.confirm({ title: `Block ${nameOf(u)}?`, text: "Their messages get hidden and you can't DM each other. It also removes them as a friend.", ok: 'Block', danger: true }))) return;
    try { await api(`/users/${u.id}/block`, { method: on ? 'DELETE' : 'POST' }); if (on) blocked.delete(u.id); else blocked.add(u.id); flash(on ? 'Unblocked.' : 'Blocked.'); loadFriends().then(drawSide); if (channel) openChannel(channel, channelMeta); } catch (e) { flash(e.message); }
  }

  // ---------- typing indicator + slowmode hint ----------
  const typingEl = el('div', 'dc-typing'); form?.before(typingEl);
  function showTyping(list) {
    typingEl.replaceChildren();
    if (!list.length) { typingEl.classList.remove('on'); return; }
    const dots = el('span', 'dc-dots'); dots.append(el('i'), el('i'), el('i'));
    const names = list.map(nameOf);
    const t = names.length === 1 ? `${names[0]} is typing…` : names.length <= 3 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)} are typing…` : 'Several people are typing…';
    const s = el('span'); s.append(el('b', '', t)); typingEl.append(dots, s); typingEl.classList.add('on');
  }
  let typedAt = 0;
  box?.addEventListener('input', () => { if (!channel || !box.value.trim() || box.value.startsWith('/')) return; const n = Date.now(); if (n - typedAt > 3500) { typedAt = n; api('/typing', { method: 'POST', body: { channel } }).catch(() => {}); } });
  const lockEl = el('p', 'dc-locked'); lockEl.hidden = true; form?.after(lockEl);
  function setPlaceholder() {
    if (!box || !channelMeta) return;
    const dm = channelMeta.kind === 'dm';
    box.placeholder = (dm ? `Message @${channelMeta.name}` : `Message #${channelMeta.name || channel}`) + (slowmode ? `  ·  slowmode ${slowmode >= 60 ? slowmode / 60 + 'm' : slowmode + 's'}` : '');
  }

  // ---------- @ autocomplete in the message box: people, roles, @everyone/@here ----------
  const acBox = el('div', 'dc-ac'); acBox.hidden = true; let acItems = [], acSel = 0;
  form?.append(acBox);
  function acRender() {
    acBox.replaceChildren(el('p', 'dc-ac-h', acItems[0]?.kind === 'emoji' ? 'Emoji' : 'Mentions'));
    acItems.forEach((it, i) => {
      const r = el('button', 'dc-ac-row' + (i === acSel ? ' on' : '')); r.type = 'button';
      if (it.kind === 'emoji') { r.append(el('span', 'dc-ac-emoji', it.emoji), el('b', '', `:${it.name}:`)); }
      else if (it.kind === 'user') { r.append(avatar(it.u, 22), el('b', '', nameOf(it.u)), el('small', '', '@' + it.u.username)); }
      else { const d = el('i', 'adm-dot'); d.style.background = it.color || 'var(--sky)'; const b = el('b', '', '@' + it.label); if (it.color) b.style.color = it.color; r.append(d, b, el('small', '', it.hint)); }
      r.addEventListener('mousedown', (e) => { e.preventDefault(); acPick(i); });
      acBox.append(r);
    });
    acBox.hidden = !acItems.length;
  }
  function acWord() { const v = box.value.slice(0, box.selectionStart); const mt = v.match(/(?:^|\s)@([A-Za-z0-9_]{0,32})$/); return mt ? mt[1] : null; }
  function emoWord() { const v = box.value.slice(0, box.selectionStart); const mt = v.match(/(?:^|[\s(])(:[a-z0-9_+-]{2,40})$/i); return mt ? mt[1].slice(1) : null; }
  // Like Discord: finishing :sob: turns it into 😭 straight away
  function liveShortcode() {
    const pos = box.selectionStart, v = box.value.slice(0, pos);
    const mt = v.match(/:([a-z0-9_+-]{1,40}):$/i); const e = mt && EMOJI_CODES.get(mt[1].toLowerCase());
    if (!e) return false;
    const before = v.slice(0, -mt[0].length) + e;
    box.value = before + box.value.slice(pos); box.selectionStart = box.selectionEnd = before.length;
    return true;
  }
  function acUpdate(e) {
    if (e?.type === 'input' && e.data === ':' && liveShortcode()) { acItems = []; acBox.hidden = true; return; }
    const ew = emoWord();
    if (ew != null) {
      acItems = emojiMatches(ew, 8).map(([n, em]) => ({ kind: 'emoji', name: n, emoji: em })); acSel = 0; acRender(); return;
    }
    const w = acWord(); if (w == null) { acItems = []; acBox.hidden = true; return; }
    const lw = w.toLowerCase(); const out = [];
    const staff = me?.perms?.staff || me?.perms?.moderate || (me?.perms?.raw & 4);
    if (staff) for (const k of ['everyone', 'here']) if (k.startsWith(lw)) out.push({ kind: 'special', label: k, insert: k, hint: k === 'here' ? 'Everyone online' : 'Everyone who can see this' });
    if (staff) for (const r of roleList) if (/^\w+$/.test(r.name.replace(/ /g, '')) && r.name.toLowerCase().replace(/ /g, '').startsWith(lw)) out.push({ kind: 'role', label: r.name, insert: r.name.replace(/ /g, ''), color: r.color, hint: 'Role' });
    for (const u of members) if (u.username.toLowerCase().startsWith(lw) || nameOf(u).toLowerCase().startsWith(lw)) out.push({ kind: 'user', u, insert: u.username });
    acItems = out.slice(0, 8); acSel = 0; acRender();
  }
  function acPick(i) {
    const it = acItems[i]; if (!it) return;
    if (it.kind === 'emoji') {
      const pos = box.selectionStart; const before = box.value.slice(0, pos).replace(/:[a-z0-9_+-]*$/i, it.emoji);
      box.value = before + box.value.slice(pos); box.selectionStart = box.selectionEnd = before.length;
      acItems = []; acBox.hidden = true; box.focus(); box.dispatchEvent(new Event('input')); return;
    }
    const pos = box.selectionStart; const before = box.value.slice(0, pos).replace(/@[A-Za-z0-9_]*$/, '@' + it.insert + ' ');
    box.value = before + box.value.slice(pos); box.selectionStart = box.selectionEnd = before.length;
    acItems = []; acBox.hidden = true; box.focus(); box.dispatchEvent(new Event('input'));
  }
  box?.addEventListener('input', acUpdate);
  box?.addEventListener('click', acUpdate);
  box?.addEventListener('blur', () => setTimeout(() => { acBox.hidden = true; }, 100));
  box?.addEventListener('keydown', (e) => {
    if (acBox.hidden || !acItems.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); acSel = (acSel + (e.key === 'ArrowDown' ? 1 : acItems.length - 1)) % acItems.length; acRender(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); acPick(acSel); }
    else if (e.key === 'Escape') { acItems = []; acBox.hidden = true; }
  }, true);

  function permsOf(u) {
    const any = (u.roles || []).reduce((n, r) => n | Number(r.permissions || 0), Number(u.role?.permissions || 0));
    return { raw: any, staff: !!(any & 8), manage_messages: !!(any & 1), manage_roles: !!(any & 2), manage_channels: !!(any & 16), moderate: !!(any & 32) };
  }
  async function start() {
    try { const d = await api('/me'); me = d.user; me.perms = permsOf(me); }
    catch (e) { if (e.status === 0) { authErr.textContent = e.message; authErr.hidden = false; } return showAuth(); }
    authEl.hidden = true; appEl.hidden = false; document.body.classList.add('chat-in');
    $('chat-giveaway').hidden = !(me.perms.raw & (4 | 32));
    paintMe(); fire();
    await Promise.all([loadLayout(), loadFriends()]);
    drawSide();
    const first = layout.channels.find((c) => c.name === 'general') || layout.channels.find((c) => c.kind !== 'voice' && c.kind !== 'forum');
    if (first) openChannel(first.name, first);
  }

  document.addEventListener('swift:voice-state', () => { if (me && (tab === 'dms' || tab === 'channels')) drawSide(); });

  window.swiftChat = {
    decoUrl, findEffect, findDeco, cosmetics: COS,
    api, base: BASE, origin: ORIGIN, imgUrl, avatar, nameOf, el, icon, refreshIcons, flash, paintName, paintFill, paintUserName,
    get me() { return me; }, get token() { return token; }, get signedIn() { return !!me; },
    onMe(f) { listeners.push(f); if (me) f(me); },
    async reloadMe() { try { const d = await api('/me'); me = d.user; me.perms = permsOf(me); paintMe(); fire(); } catch {} },
    reloadFriends() { loadFriends().then(() => { if (tab === 'friends' || tab === 'dms') drawSide(); else drawTabs(); }); },
    openFriends() { window.showView?.('chat'); tab = 'friends'; loadFriends().then(drawSide); },
    openDM, showProfile, hasStaff: () => !!me?.perms?.staff,
    isStaff: () => !!(me?.perms && (me.perms.raw & (2 | 8 | 16 | 32))),
    channelModal, categoryModal, reportFlow, connIcon, connUrl, activityCard, setShowActivity(v) { if (me) me.show_activity = v; if (v) pushActivity(true); }, async layout() { await loadLayout(); drawSide(); return layout; }, showProfile: (id, anchor) => showProfile(id, anchor || document.body),
    // Open a channel or DM (from a notification) and flash the message if it's on screen.
    async openAt(link) {
      if (!link?.channel) return;
      window.showView?.('chat');
      if (!layout.channels.length) await loadLayout();
      const dm = /^dm-(\d+)-(\d+)$/.exec(link.channel);
      if (dm) {
        const otherId = Number(dm[1]) === me.id ? Number(dm[2]) : Number(dm[1]);
        let u = members.find((x) => x.id === otherId); if (!u) { await ensureMembers(); u = members.find((x) => x.id === otherId); }
        if (u) openDM(u);
      } else { const c = layout.channels.find((x) => x.name === link.channel); tab = 'channels'; await openChannel(link.channel, c); }
      if (link.message) setTimeout(() => { const n = listEl.querySelector(`.dc-msg[data-id="${link.message}"]`); if (n) { n.scrollIntoView({ block: 'center' }); n.classList.add('flash'); setTimeout(() => n.classList.remove('flash'), 1600); } }, 600);
    },
    async currentUser() { if (me) return me; if (!token) return null; try { const d = await api('/me'); return d.user; } catch { return null; } },
    async signOut() { try { await api('/signout', { method: 'POST' }); } catch {} setToken(''); document.dispatchEvent(new CustomEvent('swift:chat-signout')); showAuth(); },
  };
  // The AI page sends this so the server can count tokens per account.
  window.swiftAuthToken = async () => token;
  document.addEventListener('viewchange', (e) => { if (e.detail === 'chat') { if (!me && token) start(); else if (!token) showAuth(); else poll(); } });
  if (token) start(); else showAuth();
})();
