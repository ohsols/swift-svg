// Hub: Wallet (coins + streak), Shop, Profile and the Admin panel, one sheet opened from Chat.
// Everything goes through the swift server (window.swiftChat.api). Text is set with textContent only.

(() => {
  const C = () => window.swiftChat;
  const el = (t, c, x) => C().el(t, c, x);
  const ipText = (ip) => (window.swiftIsRedacted?.(ip) ? window.swiftRedacted() : ip); // a string, or scrambling symbols for an owner's IP
  const sheet = document.getElementById('hub');
  const tabsEl = document.getElementById('hub-tabs');
  const body = document.getElementById('hub-body');
  const coinsChip = document.getElementById('chat-coins');
  const streakChip = document.getElementById('chat-streak');
  let current = 'wallet';

  const fmt = (n) => Number(n || 0).toLocaleString();
  const api = (...a) => C().api(...a);
  const err = (e) => { const p = el('p', 'form-error', e.message || String(e)); return p; };
  const btn = (label, cls, fn) => { const b = el('button', cls || 'btn-ghost', label); b.type = 'button'; b.addEventListener('click', fn); return b; };

  async function refreshChips() {
    if (!C()?.signedIn) return;
    try {
      const [e, s] = await Promise.all([api('/economy/me'), api('/streak/me')]);
      coinsChip.textContent = e.unlimited ? '∞ coins' : `${fmt(e.balance)} coins`;
      streakChip.textContent = `${s.streak}d streak`;
      coinsChip.hidden = streakChip.hidden = false;
    } catch {}
  }

  // ---------- wallet ----------
  async function wallet() {
    const [e, s] = await Promise.all([api('/economy/me'), api('/streak/me')]);
    const w = el('div', 'hub-wallet');
    const big = el('div', 'hub-big'); big.append(el('b', '', e.unlimited ? '∞' : fmt(e.balance)), el('span', '', 'coins'));
    const st = el('div', 'hub-big'); st.append(el('b', '', String(s.streak)), el('span', '', `day streak, best ${s.best}`));
    w.append(big, st);
    const meta = el('ul', 'hub-list');
    meta.append(el('li', '', s.today_done ? 'Today\'s streak is done.' : 'Send a message or play something to keep your streak today.'));
    meta.append(el('li', '', `Next daily reward: ${s.daily_next} coins`));
    if (s.next_milestone) meta.append(el('li', '', `Next milestone: day ${s.next_milestone.days} (+${s.next_milestone.bonus} coins)`));
    if (s.freezes) meta.append(el('li', '', `${s.freezes} streak freeze${s.freezes > 1 ? 's' : ''} in your inventory`));
    for (const k of ['message', 'game', 'watch']) { const t = e.today?.[k]; if (t) meta.append(el('li', '', `Earned today from ${k === 'message' ? 'chatting' : k === 'game' ? 'games' : 'watching'}: ${t.earned} / ${t.cap}`)); }
    const hist = el('div', 'hub-hist'); hist.append(el('h4', '', 'Recent'));
    for (const h of (e.history || []).slice(0, 12)) { const r = el('div', 'hub-hrow'); r.append(el('span', '', h.note || h.reason || h.kind || 'Coins'), el('b', h.delta < 0 ? 'neg' : 'pos', (h.delta > 0 ? '+' : '') + h.delta)); hist.append(r); }
    body.replaceChildren(w, meta, hist);
  }

  // ---------- shop ----------
  async function shop() {
    const d = await api('/shop');
    const head = el('p', 'hub-line', d.unlimited ? 'You have unlimited coins.' : `You have ${fmt(d.balance)} coins.`);
    const catName = (c) => String(c).replace(/_/g, ' ').replace(/^./, (x) => x.toUpperCase());
    const cats = [...new Set(d.items.map((i) => i.category || i.type || 'Other'))];
    let cat = cats[0];
    const bar = el('div', 'hub-cats'), grid = el('div', 'hub-grid');
    const eq = d.equipped || {};
    const drawGrid = () => {
      grid.replaceChildren();
      for (const it of d.items.filter((i) => (i.category || i.type || 'Other') === cat)) {
        const card = el('div', 'hub-item shop-card');
        const me = C().me || {};
        const pv = el('div', 'shop-pv');
        if (it.preview_color) { const n = el('b', 'shop-pv-name', (me.display_name || me.username || 'S')[0].toUpperCase()); n.style.color = it.preview_color; pv.append(n, el('span', 'shop-pv-line', 'anyone up for a game?')); }
        else if (it.category === 'decoration') { const a = C().avatar({ ...me, decoration: it.style }, 48); a.classList.add('hub-deco'); pv.append(a); }
        else if (it.category === 'effect') { pv.dataset.fx = it.style; pv.append(el('span', 'dc-fx'), el('b', 'shop-pv-name', C().nameOf(me) || 'You')); }
        else if (it.category === 'title') pv.append(el('span', 'shop-pv-title', it.name));
        else if (it.id === 'freeze') { const f = document.createElement('i'); f.setAttribute('data-lucide', 'droplet'); pv.append(f); pv.classList.add('shop-pv-freeze'); }
        else if (it.preview || it.image || it.asset) { const im = el('img'); im.src = C().imgUrl(it.preview || it.image || it.asset); im.alt = ''; im.loading = 'lazy'; pv.append(im); }
        card.append(pv);
        const info = el('div', 'shop-info');
        info.append(el('b', '', it.name), el('p', '', it.id === 'freeze' && it.owned ? `You have ${it.owned}` : it.description || ''));
        card.append(info);
        const foot = el('div', 'hub-item-foot shop-foot');
        if (it.price) { const pr = el('span', 'shop-price'); pr.append(el('i', 'shop-coin'), el('span', '', fmt(it.price))); foot.append(pr); }
        if (it.owned) {
          foot.append(el('span', 'hub-owned', it.owned > 1 ? `Owned ×${it.owned}` : 'Owned'));
          const slot = { 'name colour': 'name_color', title: 'title', decoration: 'decoration', effect: 'effect' }[it.category];
          const on = slot && (it.category === 'name colour' ? eq.name_color === it.preview_color : it.category === 'title' ? eq.title === it.name : eq[slot] === it.style);
          if (on) foot.append(btn('Take off', 'btn-ghost sm', async () => { try { await api('/shop/equip', { method: 'POST', body: { slot: it.category } }); C().reloadMe(); await render('shop'); } catch (e) { C().flash(e.message); } }));
          else if (it.type !== 'consumable' && it.category) foot.append(btn('Equip', 'btn-ghost sm', async () => { try { await api('/shop/equip', { method: 'POST', body: { item_id: it.id } }); C().reloadMe(); await render('shop'); } catch (e) { C().flash(e.message); } }));
        }
        if (!it.earned && it.price && !(it.type === 'unlock' && it.owned)) {
          foot.append(btn('Buy', 'btn-primary sm', async () => { try { await api('/shop/buy', { method: 'POST', body: { item_id: it.id } }); await render('shop'); refreshChips(); } catch (e) { C().flash(e.message); } }));
        } else if (it.earned && !it.owned) foot.append(el('span', 'hub-owned', 'Earned only'));
        card.append(foot); grid.append(card);
      }
    };
    for (const c of cats) { const b = btn(catName(c), 'hub-cat' + (c === cat ? ' on' : ''), () => { cat = c; [...bar.children].forEach((x) => x.classList.toggle('on', x === b)); drawGrid(); }); bar.append(b); }
    drawGrid();
    const shopHead = el('div', 'shop-head'); shopHead.append(el('span', 'adm-h', 'Shop'), bar);
    body.replaceChildren(head, shopHead, grid);
    window.lucide?.createIcons?.();
  }

  // ---------- profile ----------
  async function profile() {
    const me = C().me;
    const f = el('form', 'hub-form');
    const row = (label, input) => { const l = el('label', 'hub-field'); l.append(el('span', '', label), input); return l; };
    const dn = el('input'); dn.value = me.display_name || ''; dn.maxLength = 32; dn.placeholder = me.username;
    const bio = el('textarea'); bio.value = me.bio || ''; bio.maxLength = 200; bio.rows = 3; bio.placeholder = 'Tell people about you';
    const st = el('select'); for (const [v, t] of [['online', 'Online'], ['away', 'Away'], ['dnd', 'Do not disturb'], ['invisible', 'Invisible']]) { const o = el('option', '', t); o.value = v; st.append(o); }
    st.value = me.presence || 'online';
    const stt = el('input'); stt.value = me.status_text || ''; stt.maxLength = 80; stt.placeholder = 'What are you up to?';
    const msg = el('span', 'hub-msg');
    const save = el('button', 'btn-primary', 'Save'); save.type = 'submit';
    f.append(row('Display name', dn), row('Bio', bio), row('Status', st), row('Status text', stt), save, msg);
    f.addEventListener('submit', async (e) => {
      e.preventDefault(); msg.textContent = '';
      try {
        await api('/me', { method: 'PATCH', body: { display_name: dn.value, bio: bio.value, status: st.value, status_text: stt.value } });
        await C().reloadMe(); msg.textContent = 'Saved.';
      } catch (er) { msg.textContent = er.message; }
    });
    const head = el('div', 'hub-me'); head.append(C().avatar(me, 56)); const t = el('div'); t.append(el('b', '', C().nameOf(me)), el('small', '', `@${me.username} · joined ${new Date(me.created_at).toLocaleDateString()} · ${fmt(me.message_count)} messages · ${me.streak ?? 0}-day streak`)); head.append(t);
    body.replaceChildren(head, await customization(), f);
  }

  // ---------- Customization (like Achroma's): avatar decoration + profile effect + name colour, each with a picker ----------
  let openPicker = null;
  async function customization(rerender = profile) {
    const card = el('div', 'cz-card'); card.append(el('p', 'cz-h', 'Customization'));
    let d; try { d = await api('/shop'); } catch (e) { card.append(err(e)); return card; }
    const me = C().me;
    const SLOTS = [
      ['decoration', 'Avatar decoration', 'A frame around your photo.', 'decoration'],
      ['effect', 'Profile effect', 'An animated overlay on your profile card in Chat.', 'effect'],
      ['name colour', 'Name colour', 'The colour of your name in Chat.', 'name_color'],
    ];
    for (const [cat, title, sub, key] of SLOTS) {
      const items = d.items.filter((i) => i.category === cat && (i.owned || d.unlimited));
      const cur = d.equipped[key];
      const curItem = d.items.find((i) => i.category === cat && (i.style === cur || i.preview_color === cur));
      const row = el('div', 'cz-row');
      const dName = cat === 'decoration' ? C().findDeco?.(cur)?.label : cat === 'effect' ? C().findEffect?.(cur)?.title : null;
      const t = el('div', 'cz-text'); t.append(el('b', '', title), el('small', '', `${sub} Current: ${curItem ? curItem.name : dName || (cur ? 'Custom' : 'None')}.`));
      const open = openPicker === cat;
      const tg = btn(open ? 'Close' : 'Change', 'cz-btn' + (open ? ' open' : ''), () => { openPicker = open ? null : cat; rerender(); });
      tg.setAttribute('aria-expanded', String(open));
      row.append(t, tg); card.append(row);
      if (!open) continue;
      const grid = el('div', 'cz-grid');
      const pick = async (item) => {
        try {
          await api('/shop/equip', { method: 'POST', body: item ? { item_id: item.id } : { slot: cat } });
          await C().reloadMe(); C().flash(item ? `Equipped ${item.name}.` : `${title} removed.`); rerender();
        } catch (e) { C().flash(e.message); }
      };
      const tile = (item) => {
        const b = el('button', 'cz-tile' + ((item ? (item.style || item.preview_color) === cur : !cur) ? ' current' : '')); b.type = 'button';
        b.title = item ? item.name : 'None'; b.setAttribute('aria-label', item ? item.name : `No ${title.toLowerCase()}`);
        const pv = el('div', 'cz-pv');
        if (cat === 'decoration') { const a = C().avatar({ ...me, decoration: item ? item.style : null }, 52); pv.append(a); }
        else if (cat === 'effect') { pv.classList.add('cz-fxpv'); if (item) { pv.dataset.fx = item.style; pv.append(el('span', 'dc-fx')); } pv.append(C().avatar({ ...me, decoration: null }, 34)); }
        else { const n = el('b', 'cz-name', C().nameOf(me)); if (item) n.style.color = item.preview_color; pv.append(n); }
        b.append(pv, el('span', 'cz-label', item ? item.name : 'None'));
        b.addEventListener('click', () => pick(item));
        return b;
      };
      grid.append(tile(null));
      if (cat === 'name colour') for (const it of items) grid.append(tile(it));
      card.append(grid);
      // Discord's decorations and effects: free for everyone, with search.
      if (cat === 'decoration' || cat === 'effect') {
        const COS = C().cosmetics || { decorations: [], effects: [] };
        const list = cat === 'decoration' ? COS.decorations.map(([asset, label]) => ({ v: 'd:' + asset, label, img: C().decoUrl(asset, 52) }))
          : COS.effects.map(([id, label, thumb, loop, still]) => ({ v: 'x:' + id, label, img: still || thumb, loop: loop || still || thumb }));
        if (list.length) {
          card.append(el('p', 'cz-sub', cat === 'decoration' ? `Discord decorations (${list.length})` : `Discord effects (${list.length})`));
          const find = el('input', 'cz-find'); find.type = 'search'; find.placeholder = 'Search…'; find.setAttribute('aria-label', `Search ${title.toLowerCase()}s`);
          const dgrid = el('div', 'cz-grid cz-dgrid' + (cat === 'effect' ? ' cz-fxgrid' : ''));
          const setD = async (it) => {
            try { await api('/me/cosmetics', { method: 'POST', body: { [cat]: it.v } }); await C().reloadMe(); C().flash(`Equipped ${it.label}.`); rerender(); }
            catch (e) { C().flash(e.message); }
          };
          // effects show whole, over a mini profile, and play while on screen (off-screen ones show the still)
          const io = cat === 'effect' && !window.swiftReduceMotion?.() && 'IntersectionObserver' in window
            ? new IntersectionObserver((es) => es.forEach((x) => { const im = x.target; const want = x.isIntersecting ? im.dataset.loop : im.dataset.still; if (im.getAttribute('src') !== want) im.src = want; }), { rootMargin: '150px' })
            : null;
          const draw = () => {
            io?.disconnect();
            const qv = find.value.trim().toLowerCase();
            dgrid.replaceChildren(...list.filter((it) => !qv || it.label.toLowerCase().includes(qv)).map((it) => {
              const b = el('button', 'cz-tile' + (it.v === cur ? ' current' : '')); b.type = 'button'; b.title = it.label; b.setAttribute('aria-label', it.label);
              const pv = el('div', 'cz-pv' + (cat === 'effect' ? ' cz-dfxpv' : ''));
              if (cat === 'decoration') pv.append(C().avatar({ ...me, decoration: it.v }, 44));
              else {
                const mock = el('div', 'cz-fxmock'); mock.append(C().avatar({ ...me, decoration: null }, 40), el('b', '', C().nameOf(me) || 'You'), el('i'), el('i'));
                const im = el('img', 'cz-fximg'); im.alt = ''; im.loading = 'lazy'; im.dataset.loop = it.loop; im.dataset.still = it.img;
                im.src = it.img; pv.append(mock, im); io?.observe(im);
              }
              b.append(pv, el('span', 'cz-label', it.label)); b.addEventListener('click', () => setD(it)); return b;
            }));
          };
          find.addEventListener('input', draw); draw();
          card.append(find, dgrid);
        }
      }
      if (!items.length && cat === 'name colour') { const p = el('p', 'cz-empty', `You don't own any yet. `); p.append(btn('Open the Shop', 'cz-link', () => render('shop'))); card.append(p); }
    }
    return card;
  }

  // ---------- admin ----------
  // Tabs: Members (roles as pills, warn / timeout / coins / ban), Roles (editor), Warnings, Bans,
  // Messages (search), Log. The server checks every permission again; the UI only hides what can't work.
  const PERM_BITS = [[1, 'Send messages'], [2, 'Manage roles'], [4, 'Announcements'], [8, 'Bans and members'], [16, 'Channels'], [32, 'Moderate (timeouts, warnings, search)']];
  const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const ask = (title, value = '', more = {}) => window.swiftAsk.prompt({ title, value, ...more });
  const empty = (t) => el('p', 'cx-empty', t);
  function rolePill(r, onRemove) {
    const p = el('span', 'adm-pill'); const dot = C().paintFill(el('i', 'adm-dot'), r.color, r.color2);
    p.append(dot, el('span', '', r.name));
    if (onRemove) { const x = el('button', 'adm-pill-x', '×'); x.type = 'button'; x.title = `Remove ${r.name}`; x.addEventListener('click', onRemove); p.append(x); p.classList.add('rm'); }
    return p;
  }
  function menu(anchor, items) {
    document.querySelector('.adm-menu')?.remove();
    const m = el('div', 'adm-menu');
    for (const [label, color, fn] of items) {
      const b = btn('', 'adm-menu-item', () => { m.remove(); fn(); });
      if (color !== undefined) { const d = el('i', 'adm-dot'); d.style.background = color || 'var(--mist-2)'; b.append(d); }
      b.append(el('span', '', label)); m.append(b);
    }
    if (!items.length) m.append(empty('Nothing to add.'));
    document.body.append(m);
    const r = anchor.getBoundingClientRect();
    m.style.left = Math.min(r.left, innerWidth - 230) + 'px'; m.style.top = Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 8) + 'px';
    setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', off); } }), 0);
  }
  const act = (fn) => async () => { try { const r = await fn(); if (r === null) return; await reload(); } catch (e) { C().flash(e.message); } };
  let reload = async () => {};

  // The admin sections render into any pane; admin.js shows them on the full Admin page.
  function adminSections(pane, go) {
    let roles = [];
    const loadRoles = async () => { roles = (await api('/admin/roles')).roles || []; };

    const show = {
      async members() {
        const [d] = await Promise.all([api('/admin/users'), loadRoles()]);
        const top = el('div', 'adm-stats');
        const stat = (n, label, cls = '') => { const c = el('div', 'adm-stat ' + cls); c.append(el('b', '', fmt(n)), el('span', '', label)); top.append(c); };
        const day = Date.now() - 864e5;
        stat(d.users.length, `Members · ${fmt(d.users.filter((u) => u.online).length)} online`);
        stat(d.users.filter((u) => u.created_at > day).length, 'New (24h)');
        stat(d.users.filter((u) => u.role).length, 'With a role');
        stat(d.users.filter((u) => u.ip_share > 1).length, 'Shared IPs', 'warn');
        stat(d.users.filter((u) => u.banned_ip).length, 'Banned');
        const q = el('input', 'hub-search'); q.type = 'search'; q.placeholder = 'Search username, role or IP';
        const list = el('div', 'hub-users');
        const draw = () => {
          const needle = q.value.trim().toLowerCase();
          list.replaceChildren();
          const rows = d.users.filter((u) => !needle || [u.username, u.display_name, u.last_ip, u.join_ip, ...u.roles.map((r) => r.name)].some((v) => v && String(v).toLowerCase().includes(needle))).slice(0, 80);
          for (const u of rows) {
            const r = el('div', 'hub-urow adm-urow');
            r.append(C().avatar(u, 34));
            const t = el('div', 'hub-uinfo');
            const n = C().paintName(el('b', '', C().nameOf(u)), u.role?.color, u.role?.color2); t.append(n);
            t.append(el('small', '', `@${u.username} · ${fmt(u.message_count)} messages · ${fmt(u.coins)} coins${u.online ? ' · online' : ''}`));
            const ipl = el('small', 'ip'); ipl.append('IP ', ipText(u.last_ip || '—'));
            if (u.join_ip && u.join_ip !== u.last_ip) ipl.append(' (joined from ', ipText(u.join_ip), ')');
            ipl.append(`${u.ip_share > 1 ? ` · shared with ${u.ip_share - 1}` : ''}${u.banned_ip ? ' · BANNED' : ''}`);
            t.append(ipl);
            const pills = el('div', 'adm-pills');
            for (const ro of u.roles.filter((x) => x.position > 0)) pills.append(rolePill(ro, u.manageable ? act(() => api(`/users/${u.id}/roles/${ro.id}`, { method: 'DELETE' }), `Removed ${ro.name}.`) : null));
            if (u.manageable) {
              const add = btn('+', 'adm-pill adm-pill-add', () => menu(add, roles.filter((ro) => ro.position > 0 && !u.roles.some((x) => x.id === ro.id)).map((ro) => [ro.name, ro.color, act(() => api(`/users/${u.id}/roles`, { method: 'POST', body: { role_id: ro.id } }), `Gave ${ro.name}.`)])));
              add.title = 'Give a role'; pills.append(add);
            }
            t.append(pills); r.append(t);
            if (u.manageable) {
              const more = btn('Actions', 'btn-ghost sm', () => menu(more, [
                ['Warn', undefined, act(async () => { const why = await ask(`Warn ${u.username}`, '', { label: 'Reason', placeholder: 'Why are they being warned?', ok: 'Warn', required: true }); if (!why) return null; const x = await api(`/users/${u.id}/warn`, { method: 'POST', body: { reason: why } }); })],
                ['Timeout', undefined, act(async () => { const f = await window.swiftAsk.form({ title: `Time out ${u.username}`, fields: [{ key: 'm', label: 'Minutes', type: 'number', value: '10', min: 0, hint: '0 = until you lift it.' }, { key: 'reason', label: 'Reason', placeholder: 'Shown in the log', maxLength: 200 }], ok: 'Time out', danger: true }); if (!f) return null; await api(`/users/${u.id}/timeout`, { method: 'POST', body: { duration: Number(f.m) * 60, reason: f.reason } }); }, 'Timed out.')],
                ['Lift timeout', undefined, act(() => api(`/users/${u.id}/timeout`, { method: 'DELETE' }), 'Timeout lifted.')],
                ['Give or take coins', undefined, act(async () => { const f = await window.swiftAsk.form({ title: `Coins for ${u.username}`, fields: [{ key: 'm', label: 'Coins', type: 'number', value: '100', hint: 'Negative to take coins away.', required: true }, { key: 'note', label: 'Why?', placeholder: 'Admin', maxLength: 120 }], ok: 'Done' }); if (!f || !Number(f.m)) return null; await api('/admin/coins', { method: 'POST', body: { user_id: u.id, delta: Number(f.m), note: f.note || 'Admin' } }); }, 'Done.')],
                ['Warnings', undefined, () => go('warnings', u)],
                ['Messages', undefined, () => go('messages', u)],
                ['Ban', undefined, act(async () => ((await window.swiftBan?.(u)) ? undefined : null), 'Banned.')],
              ]));
              r.append(more);
            }
            list.append(r);
          }
          if (!rows.length) list.append(empty('No matches.'));
        };
        q.addEventListener('input', draw); draw();
        pane.replaceChildren(top, q, list);
      },

      async roles() {
        await loadRoles();
        const list = el('div', 'hub-users');
        const editor = (r) => {
          const f = el('form', 'adm-role-form');
          const name = el('input'); name.value = r?.name || ''; name.placeholder = 'Role name'; name.maxLength = 32; name.required = true;
          const color = el('input'); color.type = 'color'; color.value = r?.color || '#8fa8ff';
          const pos = el('input'); pos.type = 'number'; pos.min = 1; pos.value = r?.position ?? 5; pos.title = 'Position: higher sits above';
          const top = el('div', 'adm-role-top'); top.append(color, name, pos);
          const bits = el('div', 'adm-bits');
          const boxes = PERM_BITS.map(([bit, label]) => { const l = el('label', 'adm-bit'); const c = el('input'); c.type = 'checkbox'; c.checked = !!((r?.permissions || 0) & bit); l.append(c, el('span', '', label)); bits.append(l); return [bit, c]; });
          const save = el('button', 'btn-primary sm', r ? 'Save' : 'Create role'); save.type = 'submit';
          const foot = el('div', 'adm-role-foot'); foot.append(save);
          if (r) foot.append(btn('Cancel', 'btn-ghost sm', () => show.roles()));
          f.append(top, bits, foot);
          f.addEventListener('submit', async (e) => {
            e.preventDefault();
            const body = { name: name.value, color: color.value, position: Number(pos.value), permissions: boxes.reduce((a, [b, c]) => a | (c.checked ? b : 0), 0) };
            try { await api(r ? `/admin/roles/${r.id}` : '/admin/roles', { method: r ? 'PATCH' : 'POST', body }); C().flash(r ? 'Saved.' : 'Role created.'); await show.roles(); } catch (er) { C().flash(er.message); }
          });
          return f;
        };
        for (const r of roles) {
          const row = el('div', 'hub-urow');
          const t = el('div', 'hub-uinfo'); t.append(rolePill(r), el('small', '', `position ${r.position} · ${PERM_BITS.filter(([b]) => r.permissions & b).map(([, l]) => l).join(', ') || 'no extra permissions'}`));
          row.append(t);
          const acts = el('div', 'hub-uacts');
          acts.append(btn('Edit', 'btn-ghost sm', () => row.replaceWith(editor(r))));
          acts.append(btn('Delete', 'btn-ghost sm danger', act(async () => { if (!(await window.swiftAsk.confirm({ title: `Delete the ${r.name} role?`, text: 'Everyone who has it loses it.', ok: 'Delete', danger: true }))) return null; await api(`/admin/roles/${r.id}`, { method: 'DELETE' }); }, 'Role deleted.')));
          row.append(acts); list.append(row);
        }
        const h = el('p', 'adm-h', 'New role');
        pane.replaceChildren(list, h, editor(null));
      },

      async warnings(u) {
        const d = await api('/admin/warnings' + (u ? `?user=${u.id}` : ''));
        const list = el('div', 'hub-users');
        if (u) list.append(el('p', 'adm-h', `Warnings for @${u.username}`));
        for (const w of d.warnings) {
          const row = el('div', 'hub-urow'); const t = el('div', 'hub-uinfo');
          t.append(el('b', '', `@${w.username}`), el('small', '', w.reason), el('small', 'ip', `${when(w.at)} · by @${w.by_name || '?'}`));
          row.append(t, btn('Remove', 'btn-ghost sm', act(() => api(`/admin/warnings/${w.id}`, { method: 'DELETE' }), 'Warning removed.')));
          list.append(row);
        }
        if (!d.warnings.length) list.append(empty('No warnings.'));
        pane.replaceChildren(list);
      },

      async bans() {
        const d = await api('/admin/bans');
        const list = el('div', 'hub-users');
        for (const b of d.bans) {
          const row = el('div', 'hub-urow'); const t = el('div', 'hub-uinfo');
          t.append(el('b', '', b.username ? `@${b.username}` : b.ip || 'Unknown account'), el('small', '', b.reason || 'No reason given'), el('small', 'ip', `${b.network ? `Network ban${b.ip ? ` · IP ${b.ip}` : ''}` : 'Account ban'} · ${when(b.at)}`));
          row.append(t, btn('Unban', 'btn-ghost sm', act(() => api('/admin/unban', { method: 'POST', body: b.ip ? { ip: b.ip } : { user_id: b.user_id } }), 'Unbanned.')));
          list.append(row);
        }
        if (!d.bans.length) list.append(empty('No one is banned.'));
        pane.replaceChildren(list);
      },

      async messages(u) {
        const f = el('form', 'adm-search');
        const q = el('input', 'hub-search'); q.type = 'search'; q.placeholder = 'Text to find';
        const who = el('input', 'hub-search'); who.placeholder = 'Username (optional)'; if (u) who.value = u.username;
        const go2 = el('button', 'btn-primary sm', 'Search'); go2.type = 'submit';
        f.append(q, who, go2);
        const list = el('div', 'hub-users');
        f.addEventListener('submit', async (e) => {
          e.preventDefault(); list.replaceChildren(empty('Searching…'));
          try {
            const d = await api(`/admin/messages?q=${encodeURIComponent(q.value)}&user=${encodeURIComponent(who.value)}`);
            list.replaceChildren();
            for (const m of d.messages) {
              const row = el('div', 'hub-urow'); const t = el('div', 'hub-uinfo');
              t.append(el('b', '', `@${m.username} in #${m.channel}`), el('small', 'adm-msg', m.body + (m.deleted ? ' (deleted)' : '')), el('small', 'ip', when(m.created_at)));
              row.append(t); list.append(row);
            }
            if (!d.messages.length) list.append(empty('No messages found.'));
          } catch (er) { list.replaceChildren(err(er)); }
        });
        pane.replaceChildren(f, list);
        if (u) f.requestSubmit();
      },

      async log() {
        const d = await api('/admin/log?limit=80');
        const list = el('div', 'hub-users');
        for (const e of d.entries || []) {
          const row = el('div', 'hub-urow'); const t = el('div', 'hub-uinfo');
          t.append(el('b', '', `${e.action.replace(/_/g, ' ')} · @${e.actor}${e.target ? ' → ' + e.target : ''}`), el('small', '', e.details || ''), (() => { const s = el('small', 'ip', when(e.at)); if (e.ip) s.append(' · ', ipText(e.ip)); return s; })());
          row.append(t); list.append(row);
        }
        if (!list.children.length) list.append(empty('Nothing logged.'));
        pane.replaceChildren(list);
      },
    };
    return show;
  }
  function setReload(fn) { reload = fn; }
  async function admin() { close(); window.swiftAdmin?.open(); }

  // ---------- trades ----------
  async function trades(withUser) {
    const d = await api('/trades');
    const wrap = el('div', 'adm-pane');
    const side = (items, coins) => [...items.map((i) => i.name), ...(coins ? [`${fmt(coins)} coins`] : [])].join(', ') || 'nothing';
    const open = d.trades.filter((t) => t.status === 'open'), past = d.trades.filter((t) => t.status !== 'open');
    const drawTrade = (t) => {
      const other = t.mine ? t.to : t.from;
      const row = el('div', 'hub-urow trade-row'); row.append(C().avatar(other || {}, 34));
      const info = el('div', 'hub-uinfo');
      info.append(el('b', '', t.mine ? `You → @${other?.username}` : `@${other?.username} → you`));
      info.append(el('small', '', `${t.mine ? 'You give' : 'They give'}: ${side(t.give_items, t.give_coins)}`));
      info.append(el('small', '', `${t.mine ? 'You get' : 'You give'}: ${side(t.get_items, t.get_coins)}`));
      if (t.status !== 'open') info.append(el('small', 'ip', { done: 'Completed', declined: 'Declined', cancelled: 'Cancelled' }[t.status] || t.status));
      row.append(info);
      if (t.status === 'open') {
        const acts = el('div', 'hub-uacts');
        const run = (a, ok) => async () => { try { await api(`/trades/${t.id}/${a}`, { method: 'POST' }); C().flash(ok); refreshChips(); await render('trades'); } catch (e) { C().flash(e.message); } };
        if (t.mine) acts.append(btn('Cancel', 'btn-ghost sm', run('cancel', 'Offer cancelled.')));
        else acts.append(btn('Accept', 'btn-primary sm', run('accept', 'Trade done.')), btn('Decline', 'btn-ghost sm', run('decline', 'Declined.')));
        row.append(acts);
      }
      return row;
    };
    wrap.append(btn('New trade', 'btn-primary sm', () => newTrade()));
    wrap.append(el('p', 'adm-h', 'Open offers'));
    if (open.length) open.forEach((t) => wrap.append(drawTrade(t))); else wrap.append(el('p', 'cx-empty', 'No open offers.'));
    if (past.length) { wrap.append(el('p', 'adm-h', 'This week')); past.forEach((t) => wrap.append(drawTrade(t))); }
    body.replaceChildren(wrap);
    if (withUser) newTrade(withUser);

    async function newTrade(u) {
      const f = el('form', 'adm-role-form trade-form');
      const who = el('input', 'hub-search'); who.placeholder = 'Trade with (username)'; who.required = true; if (u) who.value = u.username;
      const cols = el('div', 'trade-cols');
      const mine = el('div', 'trade-col'), theirs = el('div', 'trade-col');
      const gc = el('input', 'hub-search'); gc.type = 'number'; gc.min = 0; gc.placeholder = 'Coins you give';
      const rc = el('input', 'hub-search'); rc.type = 'number'; rc.min = 0; rc.placeholder = 'Coins you want';
      const pickList = (items) => { const box = el('div', 'trade-items'); for (const it of items) { const l = el('label', 'adm-bit'); const c = el('input'); c.type = 'checkbox'; c.value = it.id; l.append(c, el('span', '', `${it.name} · ${it.category}`)); box.append(l); } if (!items.length) box.append(el('p', 'cx-empty', 'No items.')); return box; };
      const myItems = (await api(`/users/${C().me.id}/items`)).items;
      mine.append(el('p', 'adm-h', 'You give'), pickList(myItems), gc);
      theirs.append(el('p', 'adm-h', 'You get'), el('p', 'cx-empty', 'Type a username to see their items.'), rc);
      cols.append(mine, theirs);
      let target = null;
      const lookup = async () => {
        const name = who.value.trim().toLowerCase(); if (!name) return;
        const members = (await api('/members')).members; target = members.find((m) => m.username.toLowerCase() === name) || null;
        const list = target ? pickList((await api(`/users/${target.id}/items`)).items) : el('p', 'cx-empty', 'No one with that username.');
        theirs.children[1].replaceWith(list);
      };
      who.addEventListener('change', lookup); if (u) await lookup();
      const send = el('button', 'btn-primary sm', 'Send offer'); send.type = 'submit';
      const foot = el('div', 'adm-role-foot'); foot.append(send, btn('Cancel', 'btn-ghost sm', () => f.remove()));
      f.append(who, cols, foot);
      f.addEventListener('submit', async (e) => {
        e.preventDefault(); if (!target) await lookup(); if (!target) return C().flash('Pick someone to trade with.');
        const ticked = (box) => [...box.querySelectorAll('input[type=checkbox]:checked')].map((c) => c.value);
        try {
          await api('/trades', { method: 'POST', body: { to: target.id, give_items: ticked(mine), give_coins: Number(gc.value) || 0, get_items: ticked(theirs), get_coins: Number(rc.value) || 0 } });
          C().flash('Offer sent.'); await render('trades');
        } catch (er) { C().flash(er.message); }
      });
      wrap.querySelector('.trade-form')?.remove(); wrap.children[0].after(f); who.focus();
    }
  }

  const PAGES = { wallet, shop, trades, profile: async () => { close(); window.swiftAccount?.open(); }, admin };
  async function render(name, arg) {
    current = name;
    [...tabsEl.children].forEach((b) => b.classList.toggle('on', b.dataset.k === name));
    body.replaceChildren(el('p', 'cx-empty', 'Loading…'));
    try { await PAGES[name](arg); } catch (e) { body.replaceChildren(err(e)); }
  }
  function open(name, arg) { sheet.hidden = false; document.body.classList.add('hub-open'); drawTabs(); render(name || current, arg); }
  function close() { sheet.hidden = true; document.body.classList.remove('hub-open'); }
  function drawTabs() {
    tabsEl.replaceChildren();
    const list = [...extraTabs, ['wallet', 'Wallet'], ['shop', 'Shop'], ['trades', 'Trades'], ['profile', 'Profile']];
    if (C().hasStaff()) list.push(['admin', 'Admin']);
    for (const [k, t] of list) { const b = btn(t, 'hub-tab' + (k === current ? ' on' : ''), () => render(k)); b.dataset.k = k; tabsEl.append(b); }
  }
  document.getElementById('hub-close').addEventListener('click', close);
  sheet.addEventListener('click', (e) => { if (e.target === sheet) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !sheet.hidden) close(); });
  for (const [id, page] of [['chat-open-wallet', 'wallet'], ['chat-open-shop', 'shop'], ]) document.getElementById(id)?.addEventListener('click', () => open(page));
  const extraTabs = [];
  // Other files add their own tabs (notify.js adds Inbox).
  function addPage(key, label, fn) { PAGES[key] = fn; if (!extraTabs.some(([k]) => k === key)) extraTabs.push([key, label]); }
  window.swiftHub = { open, close, refreshChips, addPage, adminSections, setReload, customization };

  const wait = setInterval(() => {
    if (!window.swiftChat) return; clearInterval(wait);
    C().onMe((me) => {
      document.getElementById('chat-open-admin').hidden = !(me && C().hasStaff());
      if (me) refreshChips(); else { coinsChip.hidden = streakChip.hidden = true; close(); }
    });
    document.addEventListener('swift:chat-sent', () => setTimeout(refreshChips, 1500));
    setInterval(() => { if (document.body.dataset.view === 'chat') refreshChips(); }, 60000);
  }, 50);
})();
