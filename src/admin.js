// Admin: its own page, laid out like Achroma's account → Admin screen: a Profile | Admin switch, stat cards,
// pill tabs (Members, Reports, Roles, Analytics, Activity, Channels, Messages, Warnings, Bans).
// Text is set with textContent only.

(() => {
  const C = () => window.swiftChat;
  const H = () => window.swiftHub;
  const $ = (id) => document.getElementById(id);
  const el = (t, c, x) => C().el(t, c, x);
  const ipEl = (tag, cls, ip) => (window.swiftIsRedacted?.(ip) ? window.swiftRedacted(tag, cls) : el(tag, cls, ip));
  const icon = (n) => C().icon(n);
  const api = (...a) => C().api(...a);
  const fmt = (n) => Number(n || 0).toLocaleString();
  const when = (ms) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const ago = (ms) => { const s = (Date.now() - ms) / 1000; return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`; };
  const empty = (t) => el('p', 'ap-empty', t);
  const btn = (label, cls, fn, ic) => { const b = el('button', 'ap-btn ' + (cls || '')); b.type = 'button'; if (ic) b.append(icon(ic)); if (label) b.append(el('span', '', label)); b.addEventListener('click', fn); return b; };
  const pane = $('ap-pane'), nav = $('ap-nav'), cardsEl = $('ap-cards');
  let current = 'members', stats = null, activityUser = null;

  const can = () => {
    const r = C()?.me?.perms?.raw || 0;
    return { roles: !!(r & 2), bans: !!(r & 8), channels: !!(r & 16), moderate: !!(r & 32), msgs: !!(r & 1), any: !!(r & (2 | 8 | 16 | 32)) };
  };
  const run = (fn) => async () => { try { const r = await fn(); if (r === null) return; await go(current, true); } catch (e) { C().flash(e.message); } };
  const userChip = (u, extra) => {
    const b = el('button', 'ap-user'); b.type = 'button';
    b.append(C().avatar(u || {}, 30));
    const t = el('span', 'ap-user-t'); t.append(el('b', '', u ? C().nameOf(u) : 'Deleted account'), el('small', '', u ? `@${u.username}${extra ? ' · ' + extra : ''}` : ''));
    b.append(t); if (u) b.addEventListener('click', (e) => { e.stopPropagation(); C().showProfile(u.id, b); });
    return b;
  };
  const section = (title, right) => { const card = el('div', 'ap-card'); const h = el('div', 'ap-sec-h'); h.append(el('p', 'ap-h', title)); if (right) h.append(...[].concat(right)); card.append(h); return card; };
  const seg = (opts, val, onPick) => { const s = el('div', 'ap-seg'); for (const [k, l] of opts) s.append(btn(l, k === val ? 'on' : '', () => onPick(k))); return s; };
  const search = (ph, val, onInput) => { const w = el('label', 'ap-search'); w.append(icon('search')); const i = el('input'); i.placeholder = ph; i.value = val || ''; i.addEventListener('input', () => onInput(i.value)); w.append(i); return w; };
  const toggle = (on, fn) => { const t = el('button', 'ap-toggle' + (on ? ' on' : '')); t.type = 'button'; t.setAttribute('role', 'switch'); t.setAttribute('aria-checked', String(on)); t.append(el('i')); t.addEventListener('click', fn); return t; };

  // ---------- stat cards across the top ----------
  async function loadStats() {
    try { stats = await api('/admin/stats'); } catch { stats = null; }
    cardsEl.replaceChildren();
    if (!stats) return;
    const card = (n, label, cls, k) => { const c = el(k ? 'button' : 'div', 'ap-sc ' + (cls || '')); if (k) { c.type = 'button'; c.addEventListener('click', () => go(k)); } c.append(el('b', '', fmt(n)), el('small', '', label)); cardsEl.append(c); };
    card(stats.users, `Members · ${fmt(stats.online)} online`, '', 'members');
    card(stats.messages_today, 'Messages today', '', 'analytics');
    card(stats.signins_24h, 'Sign-ins (24h)', '', 'activity');
    card(stats.failed_24h, 'Failed sign-ins (24h)', stats.failed_24h ? 'bad' : '', 'activity');
    card(stats.possible_alts, 'Possible alts', stats.possible_alts ? 'warn' : '', can().bans ? 'members' : null);
    drawNav();
  }

  // ---------- members ----------
  let mFilter = 'all', mQuery = '', mLimit = 50, myRoles = [];
  async function members() {
    const [d, r] = await Promise.all([api('/admin/users'), can().roles ? api('/admin/roles').catch(() => ({ roles: [] })) : { roles: [] }]);
    const myPos = Math.max(0, ...(C().me.roles || []).filter((x) => x.permissions).map((x) => x.position || 0));  // staff rank: perk roles don't count
    myRoles = (r.roles || []).filter((x) => x.position > 0 && x.position < myPos).sort((a, b) => b.position - a.position);
    const card = section('Members', [
      seg([['all', 'All'], ['online', 'Online'], ['banned', 'Banned'], ...(can().bans ? [['alts', 'Alts']] : [])], mFilter, (k) => { mFilter = k; mLimit = 50; go('members', true); }),
      search(can().bans ? 'Name, IP or device' : 'Name or device', mQuery, (v) => { mQuery = v; draw(); }),
    ]);
    const list = el('div', 'ap-mlist'); card.append(list);
    function draw() {
      const qq = mQuery.trim().toLowerCase();
      let rows = d.users.filter((u) => mFilter === 'all' || (mFilter === 'online' && u.online) || (mFilter === 'banned' && u.banned) || (mFilter === 'alts' && u.ip_share > 1));
      if (qq) rows = rows.filter((u) => [u.username, u.display_name, u.last_ip, u.join_ip, u.last_device, u.join_device].some((x) => (x || '').toLowerCase().includes(qq)));
      list.replaceChildren();
      for (const u of rows.slice(0, mLimit)) list.append(memberRow(u));
      if (!rows.length) list.append(empty('No one matches.'));
      if (rows.length > mLimit) list.append(btn(`Show more (${fmt(rows.length - mLimit)} left)`, 'glass ap-more', () => { mLimit += 100; draw(); }));
      C().refreshIcons();
    }
    draw();
    pane.replaceChildren(card);
  }
  function memberRow(u) {
    const r = el('div', 'ap-mrow' + (u.banned ? ' banned' : ''));
    const av = el('button', 'ap-mav'); av.type = 'button'; av.append(C().avatar(u, 40)); if (u.online) av.append(el('span', 'ap-on'));
    av.addEventListener('click', (e) => { e.stopPropagation(); C().showProfile(u.id, av); });
    const who = el('div', 'ap-mcol ap-mwho');
    const nm = el('div', 'ap-mname'); const b = el('button', 'ap-link-name', C().nameOf(u)); b.type = 'button'; b.addEventListener('click', (e) => { e.stopPropagation(); C().showProfile(u.id, b); });
    C().paintUserName(b, u);
    nm.append(b, el('span', 'ap-rpill', u.role?.name || 'Member'));
    if (u.banned) nm.append(el('span', 'ap-tag bad', u.banned_ip ? 'Banned (network)' : 'Banned'));
    if (u.timeout_until > Date.now()) nm.append(el('span', 'ap-tag warnc', 'Timed out'));
    who.append(nm, el('small', '', `@${u.username} · ${fmt(u.message_count)} msgs${u.warnings ? ` · ${u.warnings} warning${u.warnings > 1 ? 's' : ''}` : ''}`), el('small', '', u.last_device || u.join_device || ''));
    if (u.ip_share > 1 && can().bans) who.append(el('small', 'ap-warn-t', `Shares IP with ${u.ip_share - 1} other account${u.ip_share > 2 ? 's' : ''}`));
    const joined = el('div', 'ap-mcol'); joined.append(el('b', '', `Joined ${new Date(u.created_at).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}`));
    if (u.join_ip) joined.append(ipEl('small', 'ap-mono', u.join_ip)); if (u.join_device) joined.append(el('small', '', u.join_device));
    const seen = el('div', 'ap-mcol'); seen.append(el('b', '', u.online ? 'Online now' : u.last_seen ? `Active ${ago(u.last_seen * 1000)}` : 'Never'));
    if (u.last_ip) seen.append(ipEl('small', 'ap-mono', u.last_ip)); if (u.last_device) seen.append(el('small', '', u.last_device));
    const acts = el('div', 'ap-macts');
    if (can().roles && u.manageable) {
      const sel = el('select', 'ap-select');
      sel.append(Object.assign(el('option', '', 'Members'), { value: '' }));
      for (const ro of myRoles) sel.append(Object.assign(el('option', '', ro.name), { value: String(ro.id) }));
      const has = myRoles.find((ro) => (u.roles || []).some((x) => x.id === ro.id)); sel.value = has ? String(has.id) : '';
      sel.addEventListener('change', async () => {
        try {
          for (const ro of myRoles) if ((u.roles || []).some((x) => x.id === ro.id) && String(ro.id) !== sel.value) await api(`/users/${u.id}/roles/${ro.id}`, { method: 'DELETE' });
          if (sel.value && !(u.roles || []).some((x) => String(x.id) === sel.value)) await api(`/users/${u.id}/roles`, { method: 'POST', body: { role_id: Number(sel.value) } });
          C().flash('Role updated.'); go('members', true);
        } catch (e) { C().flash(e.message); }
      });
      acts.append(sel);
    } else acts.append(el('span', 'ap-select ghost', u.role?.name || 'Members'));
    acts.append(btn('Activity', 'link', () => { activityUser = u; aFilter = 'all'; go('activity'); }));
    if (can().bans && u.manageable && !u.banned) acts.append(btn('Ban', 'outline-bad', run(async () => ((await window.swiftBan?.(u)) ? undefined : null), 'Banned.')));
    else if (u.banned && can().bans) acts.append(btn('Unban', 'glass', run(async () => {
      await api('/admin/unban', { method: 'POST', body: { user_id: u.id } });
      if (u.banned_ip) for (const ip of new Set([u.last_ip, u.join_ip].filter(Boolean))) await api('/admin/unban', { method: 'POST', body: { ip } }).catch(() => {});
    }, 'Unbanned.')));
    r.append(av, who, joined, seen, acts);
    return r;
  }

  // ---------- reports (with chat controls on top, like Achroma) ----------
  let reportFilter = 'open';
  async function reports() {
    const out = [];
    if (can().moderate) {
      const st = stats || await api('/admin/stats');
      const cc = section('Chat controls');
      const ctl = (title, sub, key, on) => {
        const r = el('div', 'ap-ctl'); const t = el('div'); t.append(el('b', '', title), el('small', '', sub));
        r.append(t, toggle(on, run(async () => { await api('/admin/settings', { method: 'POST', body: { [key]: !on } }); await loadStats(); }, `${title} ${on ? 'off' : 'on'}.`)));
        cc.append(r);
      };
      ctl('Raid mode', 'Stops brand-new accounts (under a day old) posting in channels during a raid.', 'raid_mode', !!st.raid_mode);
      ctl('GIFs for Members', st.gifs_members ? 'On: everyone can send GIFs.' : "Off: Members can't send GIFs. Roles above Members still can.", 'gifs_members', !!st.gifs_members);
      ctl('Swear filter', st.word_filter !== false ? 'On: swearing shows as f**k. Slurs are always blocked.' : 'Off: swearing is posted as typed. Slurs are always blocked.', 'word_filter', st.word_filter !== false);
      ctl('Block links', st.block_links !== false ? 'On: links can\'t be sent in chat (GIFs still work, staff can still post links).' : 'Off: anyone can send links.', 'block_links', st.block_links !== false);
      out.push(cc);
    }
    // Hidden IPs (owners only): matching IPs show as [redacted] everywhere in this panel, like owners' own IPs.
    if ((C().me.roles || []).some((r) => r.position >= 100)) {
      const hs = section('Hidden IPs');
      try {
        const hi = await api('/admin/hidden-ips');
        const note = el('small', 'ap-hint', `One per line: an exact IP, a range like 73.12.0.0/16, or a start like 73.12.*. ${hi.matches} IP${hi.matches === 1 ? '' : 's'} seen so far match. Only owners can see this list.`);
        const ta = el('textarea', 'ap-textarea'); ta.rows = 4; ta.value = hi.list || ''; ta.placeholder = '73.12.*'; ta.spellcheck = false;
        const save = btn('Save', 'primary', run(async () => { const r = await api('/admin/hidden-ips', { method: 'POST', body: { list: ta.value } }); ta.value = r.list; note.textContent = note.textContent.replace(/\d+ IPs? seen/, `${r.matches} IP${r.matches === 1 ? '' : 's'} seen`); }, 'Hidden IPs saved.'));
        const row = el('div', 'ap-hidden-ips'); row.append(note, ta, save); hs.append(row);
      } catch (e) { hs.append(el('p', 'form-error', e.message)); }
      out.push(hs);
    }
    const d = await api(`/admin/reports?status=${reportFilter}`);
    const q = el('div', 'ap-queue');
    const qh = el('div', 'ap-sec-h'); qh.append(el('p', 'ap-h', 'Queue'), seg([['open', 'Open'], ['resolved', 'Resolved'], ['dismissed', 'Dismissed']], reportFilter, (k) => { reportFilter = k; go('reports', true); }));
    q.append(qh);
    for (const r of d.reports) {
      const card = el('div', 'ap-card ap-report ' + r.status);
      const head = el('div', 'ap-report-h'); head.append(el('b', '', r.reason.split(':')[0]), el('time', '', `${r.by ? '@' + r.by.username : 'Auto-mod'} · ${ago(r.at)}`));
      const sub = el('div', 'ap-report-sub');
      const tn = el('button', 'ap-link-name'); tn.type = 'button'; tn.textContent = r.target ? `${C().nameOf(r.target)} ` : 'Deleted account'; if (r.target) { tn.append(el('small', '', '@' + r.target.username)); tn.addEventListener('click', (e) => { e.stopPropagation(); C().showProfile(r.target.id, tn); }); }
      sub.append(tn, el('span', 'ap-chip', `${r.target_warnings} warnings`), el('span', 'ap-chip', `${r.target_past_reports} past reports`));
      card.append(head, sub);
      if (r.reason.includes(':')) card.append(el('p', 'ap-reason', r.reason.slice(r.reason.indexOf(':') + 1).trim()));
      if (r.message) { const qt = el('div', 'ap-quote'); qt.append(el('small', '', `#${r.message.channel} · ${when(r.message.created_at)}${r.message.deleted ? ' · deleted' : ''}`), el('p', '', r.message.body)); card.append(qt); }
      const acts = el('div', 'ap-acts');
      if (r.status === 'open') {
        if (r.message && !r.message.deleted && (can().msgs || can().moderate)) acts.append(btn('Delete message', 'danger', run(() => api(`/messages/${r.message.id}`, { method: 'DELETE' }), 'Message deleted.'), 'trash-2'));
        if (can().moderate && r.target) {
          acts.append(btn('Timeout 1h', 'warn', run(() => api(`/users/${r.target.id}/timeout`, { method: 'POST', body: { duration: 3600, reason: 'Report: ' + r.reason } }), 'Timed out.'), 'clock'));
          acts.append(btn('Warn', 'warn', run(() => api(`/users/${r.target.id}/warn`, { method: 'POST', body: { reason: r.reason } }), 'Warned.'), 'triangle-alert'));
        }
        if (can().bans && r.target) acts.append(btn('Ban', 'danger', run(async () => { if (!(await window.swiftAsk.confirm({ title: `Ban @${r.target.username}?`, text: `They're banned by IP. The reason logged is the report: "${r.reason}". Their messages are hidden and their coins and cosmetics are taken away. Unbanning gives it all back.`, ok: 'Ban', danger: true }))) return null; await api(`/users/${r.target.id}/ban`, { method: 'POST', body: { reason: 'Report: ' + r.reason } }); await api(`/admin/reports/${r.id}`, { method: 'POST', body: { action: 'resolved' } }); }, 'Banned.'), 'ban'));
        acts.append(el('span', 'ap-flex'), btn('Dismiss', 'glass', run(() => api(`/admin/reports/${r.id}`, { method: 'POST', body: { action: 'dismissed' } }), 'Dismissed.')), btn('Resolve', 'primary', run(() => api(`/admin/reports/${r.id}`, { method: 'POST', body: { action: 'resolved' } }), 'Resolved.'), 'check'));
      } else {
        acts.append(el('small', 'ap-muted', `${r.status === 'resolved' ? 'Resolved' : 'Dismissed'}${r.handled_by_name ? ' by @' + r.handled_by_name : ''}${r.handled_at ? ' · ' + ago(r.handled_at) : ''}`), el('span', 'ap-flex'),
          btn('Reopen', 'glass', run(() => api(`/admin/reports/${r.id}`, { method: 'POST', body: { action: 'open' } }), 'Reopened.')));
      }
      card.append(acts); q.append(card);
    }
    if (!d.reports.length) q.append(empty(reportFilter === 'open' ? 'No open reports. Nice and quiet.' : 'Nothing here.'));
    pane.replaceChildren(...out, q);
  }

  // ---------- activity (sign-ins, failures, automod, staff actions) ----------
  let aFilter = 'all', aQuery = '', aTimer = 0;
  const KIND = {
    signin: ['Signed in', 'blue'], signup: ['Signed up', 'green'], signout: ['Signed out', ''], signin_failed: ['Failed sign-in', 'amber'], banned_signin: ['Banned sign-in', 'red'], recovered: ['Reset password', 'blue'], recover_failed: ['Wrong recovery code', 'amber'],
    automod_block: ['automod_block', ''], ban: ['ban', 'red'], unban: ['unban', 'green'], timeout: ['timeout', 'amber'], warn: ['warn', 'amber'],
  };
  async function activity() {
    const qs = new URLSearchParams({ kind: aFilter, q: aQuery }); if (activityUser) qs.set('user', activityUser.id);
    const d = await api('/admin/activity?' + qs);
    const card = section('Activity', [
      seg([['all', 'All'], ['accounts', 'Accounts'], ['moderation', 'Moderation']], aFilter, (k) => { aFilter = k; go('activity', true); }),
      search('Name, IP, device…', aQuery, (v) => { aQuery = v; clearTimeout(aTimer); aTimer = setTimeout(() => go('activity', true).then(() => { const i = pane.querySelector('.ap-search input'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }), 350); }),
    ]);
    if (activityUser) { const f = el('div', 'ap-filter'); f.append(el('span', '', `Only @${activityUser.username}`), btn('', 'icon', () => { activityUser = null; go('activity', true); }, 'x')); card.append(f); }
    const list = el('div', 'ap-alist');
    for (const e of d.events) {
      const r = el('div', 'ap-arow');
      const [label, tone] = KIND[e.kind] || [e.kind, e.kind.endsWith('_on') ? 'amber' : ''];
      r.append(el('time', '', clock(e.at)), el('span', 'ap-kind ' + tone, label));
      const main = el('div', 'ap-amain');
      const l1 = el('div', 'ap-aline');
      l1.append(el('b', e.username ? '' : 'ap-muted', e.username || 'Not signed in'));
      if (e.target) l1.append(el('span', 'ap-muted', '→ ' + e.target));
      if (e.ip) l1.append(ipEl('span', 'ap-mono', e.ip));
      if (e.device) l1.append(el('span', 'ap-muted', e.device));
      main.append(l1);
      if (e.details) main.append(el('small', '', e.details));
      r.append(main); list.append(r);
    }
    if (!d.events.length) list.append(empty('Nothing logged yet.'));
    card.append(list);
    pane.replaceChildren(card);
  }

  // ---------- analytics ----------
  function chart(title, data) {
    const total = data.reduce((a, x) => a + x.count, 0);
    const card = el('div', 'ap-card ap-chart');
    const h = el('div', 'ap-chart-h'); h.append(el('b', '', title), el('span', '', `${fmt(total)} in 14 days`)); card.append(h);
    const max = Math.max(1, ...data.map((d) => d.count));
    const bars = el('div', 'ap-bars');
    data.forEach((d, i) => {
      const col = el('div', 'ap-bar-col'); col.title = `${d.day}: ${fmt(d.count)}`;
      const bar = el('div', 'ap-bar'); bar.style.height = Math.max(3, (d.count / max) * 100) + '%'; if (i === data.length - 1) bar.classList.add('today');
      col.append(el('span', 'ap-bar-n', d.count ? fmt(d.count) : ''), bar, el('small', '', i % 2 ? '' : d.day.split(' ')[1]));
      bars.append(col);
    });
    card.append(bars); return card;
  }
  async function analytics() {
    const d = stats || await api('/admin/stats');
    const mini = el('div', 'ap-stats');
    const stat = (n, label) => { const c = el('div', 'ap-stat'); c.append(el('b', '', fmt(n)), el('small', '', label)); mini.append(c); };
    stat(d.messages, 'Messages ever'); stat(d.signups_today, 'New today'); stat(d.reports_open, 'Open reports'); stat(d.timeouts, 'Timed out now'); stat(d.bans, 'Banned IPs'); stat(d.coins, 'Coins in circulation');
    const charts = el('div', 'ap-grid2'); charts.append(chart('Messages', d.messages_chart), chart('Sign-ups', d.signups_chart));
    const top = section('Most active this week');
    if (!d.top_chatters.length) top.append(empty('Nobody has chatted this week.'));
    d.top_chatters.forEach((u, i) => { const r = el('div', 'ap-rank'); r.append(el('span', 'ap-rank-n', `#${i + 1}`), userChip(u), el('span', 'ap-pill', `${fmt(u.count)} msgs`)); top.append(r); });
    pane.replaceChildren(mini, charts, top);
  }

  // ---------- channels ----------
  let drawingChannels = false;
  async function channels() {
    drawingChannels = true; let L; try { L = await C().layout(); } finally { drawingChannels = false; }
    const LV = (p) => p ? (({ 10: 'swift+', 30: 'Mods', 50: 'Admins', 100: 'Owner' })[p] || `rank ${p}`) + '+' : null;
    const out = [];
    const top = el('div', 'ap-acts'); top.append(btn('New channel', 'primary', () => C().channelModal(null), 'plus'), btn('New category', 'glass', () => C().categoryModal(null), 'folder-plus'));
    out.push(top);
    const cats = [...L.categories].sort((a, b) => a.position - b.position);
    for (const cat of [...cats, { id: null, name: 'No category' }]) {
      const chs = L.channels.filter((c) => (c.category_id ?? null) === cat.id).sort((a, b) => a.position - b.position);
      if (!chs.length && cat.id == null) continue;
      const card = section(cat.name, cat.id != null ? [btn('', 'glass icon', () => C().categoryModal(cat), 'settings-2'), btn('', 'glass icon', () => C().channelModal(null, cat.id), 'plus')] : null);
      for (const c of chs) {
        const r = el('div', 'ap-chan');
        r.append(icon(c.kind === 'voice' ? 'volume-2' : c.post_position >= 50 ? 'megaphone' : 'hash'), el('b', '', c.name));
        const tags = el('span', 'ap-chan-tags');
        if (c.read_position) tags.append(el('span', 'ap-tag acct', `Private: ${LV(c.read_position)}`));
        if (c.post_position) tags.append(el('span', 'ap-tag', `Post: ${LV(c.post_position)}`));
        if (c.slowmode) tags.append(el('span', 'ap-tag msg', `Slow ${c.slowmode >= 60 ? c.slowmode / 60 + 'm' : c.slowmode + 's'}`));
        r.append(tags, el('small', 'ap-muted ap-chan-topic', c.topic || ''), btn('Edit', 'glass', () => C().channelModal(c), 'settings'));
        card.append(r);
      }
      if (!chs.length) card.append(empty('Empty category.'));
      out.push(card);
    }
    pane.replaceChildren(...out);
  }

  // ---------- roles: Achroma's two-pane editor (list on the left, editor on the right) ----------
  const PERMS = [
    [1, 'Manage messages', "Delete and pin anyone's messages."],
    [32, 'Moderate', 'Timeout and warn members, handle reports, turn on raid mode.'],
    [4, 'Announcements', 'Ping @everyone, @here and roles, and host giveaways.'],
    [16, 'Manage channels', 'Create, edit, lock, reorder and delete channels and categories.'],
    [2, 'Manage roles', 'Create and edit roles below their own, and give or take them.'],
    [8, 'Ban members', 'Ban by IP, see IP addresses and alts, give or take coins.'],
  ];
  const SWATCHES = ['#f87171', '#fb923c', '#fbbf24', '#a3e635', '#4ade80', '#2dd4bf', '#38bdf8', '#60a5fa', '#818cf8', '#a78bfa', '#e879f9', '#f472b6', '#ffffff', '#94a3b8'];
  let roleSel = null, roleQuery = '', roleTab = 'display';
  async function roles() {
    const d = await api('/admin/roles');
    const myPos = Math.max(0, ...(C().me.roles || []).filter((x) => x.permissions).map((x) => x.position || 0));  // staff rank: perk roles don't count
    const myBits = C().me.perms?.raw || 0;
    const layout = el('div', 'ap-card ar-layout');
    const side = el('div', 'ar-side'); const main = el('div', 'ar-main');
    const head = el('div', 'ar-side-head');
    head.append(search('Search roles', roleQuery, (v) => { roleQuery = v; drawList(); }), btn('New role', 'glass ar-add', () => { roleSel = 'new'; roleTab = 'display'; drawList(); drawEditor(); }, 'plus'));
    const list = el('div', 'ar-list');
    side.append(head, list, el('p', 'ar-note', 'Higher in the list outranks lower. You can only edit and give roles below your own, and only ones whose permissions you have. Roles with no permissions are perks: they show your colour but give no staff powers.'));
    layout.append(side, main);
    function drawList() {
      list.replaceChildren();
      for (const r of d.roles.filter((x) => x.name.toLowerCase().includes(roleQuery.toLowerCase()))) {
        const b = el('button', 'ar-entry' + (roleSel === r.id ? ' selected' : '') + (r.position >= myPos || r.position === 0 ? ' locked' : '')); b.type = 'button';
        const dot = C().paintFill(el('span', 'ar-dot'), r.color, r.color2, '#ffffff59');
        b.append(dot, C().paintName(el('span', 'ar-entry-name', r.name), r.color, r.color2), el('span', 'ar-count', fmt(r.members)));
        b.addEventListener('click', () => { roleSel = r.id; drawList(); drawEditor(); });
        list.append(b);
      }
    }
    function drawEditor() {
      const r = roleSel === 'new' ? null : d.roles.find((x) => x.id === roleSel);
      if (roleSel !== 'new' && !r) { main.replaceChildren(empty('Pick a role on the left, or make a new one.')); return; }
      const locked = r && (r.position >= myPos || r.position === 0);
      const st = { name: r?.name || 'New role', color: r?.color || null, color2: r?.color2 || null, position: r?.position ?? Math.max(1, myPos - 1), permissions: r?.permissions || 0 };
      const h = el('div', 'ar-head'); const tt = el('div', 'ar-title');
      let syncGrad = () => {};
      const preview = el('span', 'ar-preview-name', st.name); const paint = () => { preview.textContent = st.name || 'Role'; C().paintName(preview, st.color || '#fff', st.color && st.color2); syncGrad(); };
      const h3 = el('h3', '', r ? 'Edit role ' : 'New role'); if (r) h3.append(C().paintName(el('span', '', r.name), r.color, r.color2));
      tt.append(h3, Object.assign(el('p', 'ar-meta'), { textContent: r ? `${fmt(r.members)} member${r.members === 1 ? '' : 's'} · rank ${r.position}` : 'Not saved yet' }));
      h.append(tt); main.replaceChildren(h);
      if (locked) {
        main.append(el('p', 'ar-locked', r.position === 0 ? 'Members is everyone’s base role. It has no permissions and can’t be changed.' : 'This role is ranked at or above yours, so you can only look at it.'));
      }
      const tabs = seg([['display', 'Display'], ['permissions', `Permissions (${PERMS.filter(([b]) => st.permissions & b).length})`]], roleTab, (k) => { roleTab = k; drawEditor(); }); tabs.classList.add('ar-tabs'); main.append(tabs);
      const body = el('div', 'ar-body');
      const row = (title, sub, control) => { const r_ = el('div', 'ar-row'); const t = el('div', 'ar-row-text'); t.append(el('b', '', title)); if (sub) t.append(el('small', '', sub)); r_.append(t, control); body.append(r_); };
      if (roleTab === 'display') {
        const nameF = el('label', 'ap-search ar-field'); const ni = el('input'); ni.value = st.name; ni.maxLength = 32; ni.disabled = locked; ni.addEventListener('input', () => { st.name = ni.value; paint(); }); nameF.append(ni);
        row('Name', 'Shown on the member list and next to names.', nameF);
        const cols = el('div', 'ar-colors');
        const none = el('button', 'ar-swatch none' + (!st.color ? ' selected' : '')); none.type = 'button'; none.title = 'No colour'; none.disabled = locked;
        none.addEventListener('click', () => { st.color = null; st.color2 = null; cols.querySelectorAll('.ar-swatch').forEach((x) => x.classList.toggle('selected', x === none)); paint(); });
        cols.append(none);
        for (const c of SWATCHES) {
          const sw = el('button', 'ar-swatch' + (st.color?.toLowerCase() === c ? ' selected' : '')); sw.type = 'button'; sw.style.background = c; sw.title = c; sw.disabled = locked;
          sw.addEventListener('click', () => { st.color = c; cols.querySelectorAll('.ar-swatch').forEach((x) => x.classList.toggle('selected', x === sw)); custom.value = c; paint(); });
          cols.append(sw);
        }
        const cl = el('label', 'ar-custom'); const custom = el('input'); custom.type = 'color'; custom.value = st.color || '#ffffff'; custom.disabled = locked;
        custom.addEventListener('input', () => { st.color = custom.value; cols.querySelectorAll('.ar-swatch').forEach((x) => x.classList.remove('selected')); paint(); });
        cl.append(custom, el('span', '', 'Custom')); cols.append(cl);
        row('Colour', 'Names with this as their top role show in this colour.', cols);
        // Gradient, like Achroma: fade the name into a second colour
        const gt = el('button', 'set-toggle'); gt.type = 'button'; gt.setAttribute('role', 'switch'); gt.setAttribute('aria-label', 'Gradient'); gt.append(el('span', 'set-toggle-thumb')); gt.disabled = locked;
        gt.addEventListener('click', () => { st.color2 = st.color2 ? null : SWATCHES.find((c) => c !== st.color?.toLowerCase()) || '#ffffff'; c2i.value = st.color2 || '#ffffff'; mark2(); paint(); });
        row('Gradient', 'Fade the name into a second colour.', gt); const gradRow = body.lastChild;
        const cols2 = el('div', 'ar-colors');
        const mark2 = () => cols2.querySelectorAll('.ar-swatch').forEach((x) => x.classList.toggle('selected', x.title === st.color2?.toLowerCase()));
        for (const c of SWATCHES) {
          const sw = el('button', 'ar-swatch'); sw.type = 'button'; sw.style.background = c; sw.title = c; sw.disabled = locked;
          sw.addEventListener('click', () => { st.color2 = c; c2i.value = c; mark2(); paint(); });
          cols2.append(sw);
        }
        const c2l = el('label', 'ar-custom'); const c2i = el('input'); c2i.type = 'color'; c2i.value = st.color2 || '#ffffff'; c2i.disabled = locked;
        c2i.addEventListener('input', () => { st.color2 = c2i.value; mark2(); paint(); });
        c2l.append(c2i, el('span', '', 'Custom')); cols2.append(c2l); mark2();
        row('Second colour', null, cols2); const col2Row = body.lastChild;
        syncGrad = () => { gradRow.style.display = st.color ? '' : 'none'; col2Row.style.display = st.color && st.color2 ? '' : 'none'; gt.classList.toggle('on', !!st.color2); gt.setAttribute('aria-checked', String(!!st.color2)); };
        const pos = el('label', 'ap-search ar-field ar-pos'); const pi = el('input'); pi.type = 'number'; pi.min = 1; pi.max = Math.max(1, myPos - 1); pi.value = st.position; pi.disabled = locked;
        pi.addEventListener('input', () => { st.position = Number(pi.value); }); pos.append(pi);
        row('Rank', `1 to ${Math.max(1, myPos - 1)}. Higher ranks can manage lower ones.`, pos);
        const pv = el('p', 'ar-preview'); pv.append('Preview: ', preview); paint();
        row('Preview', null, pv);
      } else {
        const tools = el('div', 'ar-perm-tools'); const n = PERMS.filter(([b]) => st.permissions & b).length;
        tools.append(el('span', '', `${n} of ${PERMS.length} on`));
        if (!locked) { const g = el('span', 'ar-perm-btns'); g.append(btn('Turn all on', 'link', () => { st.permissions |= PERMS.reduce((a, [b]) => a | (myBits & b), 0); drawPerms(); }), btn('Clear all', 'link', () => { st.permissions = 0; drawPerms(); })); tools.append(g); }
        body.append(el('p', 'ar-note', 'You can only give permissions you have yourself.'));
        body.append(tools);
        const perms = el('div', 'ar-perms'); body.append(perms);
        const count = () => { const n = PERMS.filter(([b]) => st.permissions & b).length; tools.firstChild.textContent = `${n} of ${PERMS.length} on`; const t = tabs.children[1]; if (t) t.textContent = `Permissions (${n})`; };
        const drawPerms = () => {
          perms.replaceChildren(); count();
          for (const [bit, name, desc] of PERMS) {
            const mine = !!(myBits & bit);
            const l = el('label', 'ar-perm' + (locked || !mine ? ' locked' : ''));
            const cb = el('input'); cb.type = 'checkbox'; cb.checked = !!(st.permissions & bit); cb.disabled = locked || !mine;
            cb.addEventListener('change', () => { st.permissions = cb.checked ? st.permissions | bit : st.permissions & ~bit; count(); });
            const t = el('span'); t.append(el('span', 'ar-perm-name', name), el('span', 'ar-perm-desc', mine ? desc : desc + " (you don't have this one, so you can't give it)"));
            l.append(cb, t); perms.append(l);
          }
        };
        drawPerms();
      }
      main.append(body);
      if (!locked) {
        const acts = el('div', 'ar-actions');
        const errP = el('span', 'ar-error'); acts.append(errP);
        if (r && r.id > 5) acts.append(btn('Delete', 'outline-bad', async () => {
          if (!(await window.swiftAsk.confirm({ title: `Delete ${r.name}?`, text: `${r.members} member${r.members === 1 ? '' : 's'} will lose it.`, ok: 'Delete', danger: true }))) return;
          try { await api(`/admin/roles/${r.id}`, { method: 'DELETE' }); roleSel = null; C().flash('Role deleted.'); await go('roles', true); } catch (e) { errP.textContent = e.message; }
        }));
        acts.append(btn(r ? 'Save changes' : 'Create role', 'primary ar-save', async () => {
          try {
            const res = await api(r ? `/admin/roles/${r.id}` : '/admin/roles', { method: r ? 'PATCH' : 'POST', body: { name: st.name, color: st.color, color2: st.color ? st.color2 : null, position: st.position, permissions: st.permissions } });
            C().flash(r ? 'Saved.' : 'Role created.');
            if (!r) roleSel = res.role?.id ?? res.id ?? null;
            await go('roles', true); window.swiftChat?.reloadMe?.();
          } catch (e) { errP.textContent = e.message; }
        }));
        h.append(acts);   // top right, next to the role's name, so Save / Create is always in view
      }
      C().refreshIcons();
    }
    if (roleSel !== 'new' && !d.roles.some((x) => x.id === roleSel)) roleSel = d.roles.find((x) => x.position > 0 && x.position < myPos)?.id ?? d.roles[0]?.id ?? null;
    drawList(); drawEditor();
    pane.replaceChildren(layout);
  }

  // ---------- AI log: every AI message, from the site's AI server (staff only) ----------
  let aiDay = '', aiQuery = '', aiTimer = 0, aiRows = [], aiMore = null;
  const aiBase = () => (window.SWIFT_CONFIG?.ai?.baseUrl || '/api/ai').replace(/\/+$/, '');
  async function aiFetch(before) {
    const t = await window.swiftAuthToken?.();
    const qs = new URLSearchParams({ limit: '60' }); if (aiDay) qs.set('day', aiDay); if (aiQuery) qs.set('q', aiQuery); if (before) qs.set('before', before);
    const r = await fetch(`${aiBase()}/logs?${qs}`, { headers: t ? { 'X-Swift-Auth': t } : {}, cache: 'no-store' });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d?.error?.message || `The AI log didn't load (${r.status}).`);
    return d;
  }
  const STATUS = { ok: ['Answered', ''], stopped: ['Stopped', 'amber'], error: ['Failed', 'red'], limit: ['Hit limit', 'amber'] };
  function aiEntry(e) {
    const r = el('details', 'ai-log-row');
    const sum = el('summary', 'ai-log-sum');
    sum.append(el('time', '', clock(e.at)));
    const who = el('div', 'ai-log-who');
    who.append(el('b', e.user ? '' : 'ap-muted', e.user ? (e.user.username ? '@' + e.user.username : e.user.kind === 'supabase' ? 'Supabase account' : 'Account ' + e.user.id) : 'Not signed in'));
    who.append(ipEl('span', 'ap-mono', e.ip || '—'));
    sum.append(who);
    const mid = el('div', 'ai-log-mid'); mid.append(el('p', 'ai-log-prompt', e.prompt || '(no text)'));
    const meta = el('small', 'ap-muted');
    meta.textContent = [e.model || e.asked, e.model && e.asked && e.model !== e.asked ? `asked ${e.asked}` : '', e.tokens ? `${fmt((e.tokens.prompt || 0) + (e.tokens.completion || 0))} tokens` : '', e.turns > 1 ? `message ${e.turns} of the chat` : ''].filter(Boolean).join(' · ');
    mid.append(meta); sum.append(mid);
    const [label, tone] = STATUS[e.status] || [e.status, ''];
    sum.append(el('span', 'ap-kind ' + tone, label));
    r.append(sum);
    const body = el('div', 'ai-log-body');
    const block = (title, text, cls) => { const b = el('div', 'ai-log-block ' + (cls || '')); b.append(el('p', 'ai-log-k', title), el('pre', '', text)); return b; };
    body.append(block('They said', e.prompt || '(no text)', 'you'));
    if (e.reply) body.append(block(`${e.model || 'AI'} replied`, e.reply, 'bot'));
    if (e.error) body.append(block('Error', e.error, 'err'));
    if (e.system) body.append(block('Instructions sent with it', e.system, 'sys'));
    const foot = el('div', 'ai-log-foot');
    foot.append(el('span', 'ap-muted', `${new Date(e.at).toLocaleString()}${e.ms != null ? ` · ${(e.ms / 1000).toFixed(1)}s` : ''}${e.tokens?.estimated ? ' · tokens estimated' : ''}`));
    if (e.user?.kind === 'swift' && e.user.id) foot.append(btn('Profile', 'sm', () => C().showProfile(+e.user.id, foot), 'user'));
    if (e.ip && !window.swiftIsRedacted?.(e.ip)) foot.append(btn('Same IP', 'sm', () => { aiQuery = e.ip; go('ailog', true); }, 'search'));
    body.append(foot); r.append(body);
    return r;
  }
  async function aiLog() {
    const d = await aiFetch(); aiRows = d.entries; aiMore = d.more;
    const days = d.days.length ? d.days : [d.day];
    const pick = el('select', 'ap-select'); for (const x of days) { const o = el('option', '', x === new Date().toISOString().slice(0, 10) ? `Today (${x})` : x); o.value = x; pick.append(o); }
    pick.value = d.day; pick.addEventListener('change', () => { aiDay = pick.value; go('ailog', true); });
    const card = section('AI log', [
      pick,
      search('Name, IP, model or words…', aiQuery, (v) => { aiQuery = v; clearTimeout(aiTimer); aiTimer = setTimeout(() => go('ailog', true).then(() => { const i = pane.querySelector('.ap-search input'); i?.focus(); i?.setSelectionRange(i.value.length, i.value.length); }), 300); }),
    ]);
    card.append(el('p', 'ai-log-note', `${fmt(d.total)} message${d.total === 1 ? '' : 's'}${aiQuery ? ' found' : ''} on ${d.day}. Click one to read the whole exchange. Kept for 30 days.${d.enabled ? '' : ' Logging is turned off on the server (AI_LOG=off).'}`));
    const list = el('div', 'ai-log-list');
    for (const e of aiRows) list.append(aiEntry(e));
    if (!aiRows.length) list.append(empty(aiQuery ? 'Nothing matches that.' : 'No AI messages logged this day.'));
    card.append(list);
    if (aiMore) {
      const more = btn('Load more', '', async () => {
        more.disabled = true;
        try { const n = await aiFetch(aiMore); aiMore = n.more; for (const e of n.entries) list.append(aiEntry(e)); C().refreshIcons(); if (!aiMore) more.remove(); else more.disabled = false; } catch (er) { C().flash(er.message); more.disabled = false; }
      }, 'chevron-down');
      card.append(more);
    }
    pane.replaceChildren(card);
  }

  // ---------- sections that already exist in hub.js ----------
  const legacy = (k) => async (arg) => {
    const wrap = el('div', 'ap-card ap-legacy'); pane.replaceChildren(wrap);
    const show = H().adminSections(wrap, (kk, a) => go(kk, false, a));
    H().setReload(() => show[k](arg));
    await show[k](arg);
  };

  const SECTIONS = [
    ['members', 'Members', (c) => c.any, members],
    ['reports', 'Reports', (c) => c.moderate || c.bans, reports],
    ['roles', 'Roles', (c) => c.roles, roles],
    ['analytics', 'Analytics', (c) => c.any, analytics],
    ['activity', 'Activity', (c) => c.moderate || c.bans, activity],
    ['ailog', 'AI log', (c) => c.roles && c.bans, aiLog],
    ['warnings', 'Warnings', (c) => c.moderate, legacy('warnings')],
    ['bans', 'Bans', (c) => c.bans, legacy('bans')],
  ];
  function drawNav() {
    nav.replaceChildren();
    const c = can();
    for (const [k, label, ok] of SECTIONS) {
      if (!ok(c)) continue;
      const n = k === 'reports' ? stats?.reports_open : k === 'bans' ? stats?.bans : null;
      const b = btn(n ? `${label} (${fmt(n)})` : label, 'ap-tab' + (k === current ? ' on' : ''), () => go(k));
      nav.append(b);
    }
  }
  async function go(k, keepScroll, arg) {
    const s = SECTIONS.find((x) => x[0] === k) || SECTIONS[0];
    if (!s[2](can())) { if (k !== 'members') return go('members'); pane.replaceChildren(empty('Nothing here for your role.')); return; }
    if (s[0] !== 'activity') activityUser = activityUser && k === 'activity' ? activityUser : null;
    current = s[0]; try { localStorage.setItem('swift-admin-tab', current); } catch {}
    drawNav();
    const y = window.scrollY, ys = $('view-admin').scrollTop;
    if (!keepScroll) pane.replaceChildren(empty('Loading…'));
    try { await s[3](arg); } catch (e) { pane.replaceChildren(el('p', 'form-error', e.message)); }
    if (keepScroll) { window.scrollTo(0, y); $('view-admin').scrollTop = ys; }
    C().refreshIcons();
  }

  function open(tab) {
    if (!C()?.isStaff()) { C()?.flash('Only staff can open the admin panel.'); return; }
    document.body.classList.remove('ap-profile-mode'); setSwitch('admin');
    window.showView?.('admin');
    loadStats(); go(tab || current);
  }
  function setSwitch(k) { const [p, a] = document.querySelectorAll('.ap-switch .ap-btn'); p.classList.toggle('on', k === 'profile'); a.classList.toggle('on', k === 'admin'); }
  window.swiftAdmin = { open, setSwitch, isProfile: () => document.body.classList.contains('ap-profile-mode') };
  $('ap-admin').addEventListener('click', () => open());
  document.addEventListener('swift:layout', () => { if (current === 'channels' && !drawingChannels && document.body.dataset.view === 'admin') { drawingChannels = true; channels().finally(() => { drawingChannels = false; C().refreshIcons(); }); } });
  $('ap-back').addEventListener('click', () => window.showView?.('chat'));
  $('ap-profile').addEventListener('click', () => window.swiftAccount?.open());
  $('ap-refresh').addEventListener('click', () => { if (document.body.classList.contains('ap-profile-mode')) { window.swiftAccount?.open(); return; } loadStats(); go(current, true); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.dataset.view === 'admin' && !document.querySelector('.pf-scrim, .dc-profile')) window.showView?.('chat'); });
  document.addEventListener('viewchange', (e) => {
    if (e.detail !== 'admin' || document.body.classList.contains('ap-profile-mode')) return;
    if (!C()?.me) return;   // not signed in yet: onMe below decides
    if (!C().isStaff()) { window.swiftNotFound?.('swift://admin', true); return; }
    if (!pane.children.length) { loadStats(); go(current); }
  });

  const wait = setInterval(() => {
    if (!window.swiftChat || !window.swiftHub) return; clearInterval(wait);
    try { current = localStorage.getItem('swift-admin-tab') || 'members'; } catch {}
    $('chat-admin-btn')?.addEventListener('click', () => open());
    C().onMe((me) => {
      const staff = !!me && C().isStaff();
      $('chat-admin-btn').hidden = !staff; $('ap-admin').hidden = !staff;
      const prof = document.body.classList.contains('ap-profile-mode');
      if (staff && !prof && document.body.dataset.view === 'admin') { loadStats(); go(current); }
      if (!staff && !prof && document.body.dataset.view === 'admin') window.swiftNotFound?.('swift://admin', true);
    });
  }, 50);
})();
