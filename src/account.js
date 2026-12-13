// Account → Profile: Achroma's account page in swift colours. Banner + profile picture (upload, colour, remove),
// profile fields, Customization, Connections (Roblox verified by code, others by handle), activity privacy and
// the sidebar style. Shares the admin page shell (the Profile | Admin switch). Text is set with textContent only.

(() => {
  const C = () => window.swiftChat;
  const H = () => window.swiftHub;
  const $ = (id) => document.getElementById(id);
  const el = (t, c, x) => C().el(t, c, x);
  const icon = (n) => C().icon(n);
  const api = (...a) => C().api(...a);
  const fmt = (n) => Number(n || 0).toLocaleString();
  const pane = $('ap-pane');
  const btn = (label, cls, fn, ic) => { const b = el('button', 'ap-btn ' + (cls || '')); b.type = 'button'; if (ic) b.append(icon(ic)); if (label) b.append(el('span', '', label)); b.addEventListener('click', fn); return b; };
  const card = (title) => { const c = el('div', 'ap-card ac-card'); if (title) c.append(el('p', 'ac-h', title)); return c; };
  const row = (title, sub, control) => { const r = el('div', 'ac-row'); const t = el('div', 'ac-row-t'); t.append(el('b', '', title)); if (sub) t.append(el('small', '', sub)); r.append(t); if (control) r.append(control); return r; };
  const toggle = (on, fn) => { const t = el('button', 'ap-toggle' + (on ? ' on' : '')); t.type = 'button'; t.setAttribute('role', 'switch'); t.setAttribute('aria-checked', String(on)); t.append(el('i')); t.addEventListener('click', fn); return t; };

  // Read a picked file, shrink it with a canvas (GIFs stay as they are so they keep moving), return a data: URL.
  function readImage(file, maxW, maxH, crop) {
    return new Promise((resolve, reject) => {
      if (!/^image\/(png|jpe?g|gif|webp)$/.test(file.type)) return reject(new Error('Pick a PNG, JPG, GIF or WebP image.'));
      const fr = new FileReader();
      fr.onerror = () => reject(new Error("That file couldn't be read."));
      fr.onload = () => {
        if (file.type === 'image/gif') { if (file.size > 4 * 1048576) reject(new Error('GIFs can be 4 MB at most.')); else resolve(fr.result); return; }
        const img = new Image();
        img.onerror = () => reject(new Error("That image couldn't be opened."));
        img.onload = () => {
          let sx = 0, sy = 0, sw = img.width, sh = img.height;
          if (crop) { const r = maxW / maxH; if (sw / sh > r) { const w = sh * r; sx = (sw - w) / 2; sw = w; } else { const hh = sw / r; sy = (sh - hh) / 2; sh = hh; } }
          const scale = Math.min(1, maxW / sw, maxH / sh);
          const cv = document.createElement('canvas'); cv.width = Math.round(sw * scale); cv.height = Math.round(sh * scale);
          cv.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
          resolve(cv.toDataURL(file.type === 'image/png' ? 'image/png' : 'image/jpeg', 0.9));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }
  function pickFile(cb) { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/png,image/jpeg,image/gif,image/webp'; i.addEventListener('change', () => i.files[0] && cb(i.files[0])); i.click(); }

  // ---------- hero: banner + avatar ----------
  function hero(me) {
    const c = el('div', 'ap-card ac-hero');
    const banner = el('div', 'ac-banner');
    if (me.banner_image) { const im = el('img', 'ac-banner-img'); im.src = C().imgUrl(me.banner_image); im.alt = ''; banner.append(im); }
    else if (me.banner_color) banner.style.background = me.banner_color;
    else banner.style.background = '#000';
    const tools = el('div', 'ac-banner-tools');
    const save = async (path, body, ok) => { try { await api(path, { method: 'POST', body }); await C().reloadMe(); C().flash(ok); render(); } catch (e) { C().flash(e.message); } };
    tools.append(btn('Upload banner', 'ac-tool', () => pickFile(async (f) => { try { C().flash('Uploading…'); await save('/me/banner', { image: await readImage(f, 1500, 500, true) }, 'Banner updated.'); } catch (e) { C().flash(e.message); } }), 'image'));
    const colorTool = el('label', 'ap-btn ac-tool'); colorTool.append(icon('palette'), el('span', '', 'Colour'));
    const ci = el('input'); ci.type = 'color'; ci.value = me.banner_color || '#334466';
    ci.addEventListener('change', () => save('/me/banner', { color: ci.value, image: null }, 'Banner colour set.'));
    colorTool.append(ci); tools.append(colorTool);
    if (me.banner_image || me.banner_color) tools.append(btn('Remove', 'ac-tool', () => save('/me/banner', { image: null, color: null }, 'Banner removed.'), 'x'));
    // profile card colour: what everyone sees behind your profile card
    const cardTool = el('label', 'ap-btn ac-tool'); cardTool.title = 'The colour of your profile card';
    const sw = el('i', 'ac-card-sw'); sw.style.background = me.card_color || 'transparent'; cardTool.append(sw, el('span', '', 'Card colour'));
    const cc = el('input'); cc.type = 'color'; cc.value = me.card_color || '#2a3350';
    cc.addEventListener('input', () => { sw.style.background = cc.value; });
    cc.addEventListener('change', () => save('/me/card', { color: cc.value }, 'Card colour set.'));
    cardTool.append(cc); tools.append(cardTool);
    if (me.card_color) tools.append(btn('Default card', 'ac-tool', () => save('/me/card', { color: null }, 'Card colour reset.'), 'rotate-ccw'));
    banner.append(tools);
    const body = el('div', 'ac-hero-body');
    const avb = el('button', 'ac-avatar'); avb.type = 'button'; avb.title = 'Change profile picture';
    avb.append(C().avatar(me, 84)); const hint = el('span', 'ac-av-hint'); hint.append(icon('camera')); avb.append(hint);
    avb.addEventListener('click', () => pickFile(async (f) => { try { C().flash('Uploading…'); await save('/me/avatar', { image: await readImage(f, 256, 256, true) }, 'Profile picture updated.'); } catch (e) { C().flash(e.message); } }));
    const t = el('div', 'ac-hero-t');
    const nm = el('p', 'ac-name', C().nameOf(me)); if (me.name_color) nm.style.color = me.name_color;
    t.append(nm, el('p', 'ac-meta', `@${me.username} · joined ${new Date(me.created_at).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' })} · ${fmt(me.message_count)} messages`));
    if (me.avatar_image) { const rm = el('button', 'ac-remove', 'Remove photo'); rm.type = 'button'; rm.addEventListener('click', () => save('/me/avatar', { image: null }, 'Profile picture removed.')); t.append(rm); }
    if (me.bio) t.append(el('p', 'ac-bio', me.bio));
    body.append(avb, t);
    c.append(banner, body);
    return c;
  }

  // ---------- profile fields ----------
  function profileCard(me) {
    const c = card('Profile');
    const f = (v, ph, max) => { const l = el('label', 'ap-search ac-field'); const i = el('input'); i.value = v || ''; i.placeholder = ph; i.maxLength = max; l.append(i); return [l, i]; };
    const [dnL, dn] = f(me.display_name, me.username, 32);
    const bioL = el('label', 'ap-search ac-field ac-area'); const bio = el('textarea'); bio.value = me.bio || ''; bio.maxLength = 200; bio.rows = 3; bio.placeholder = 'Tell people about you'; bioL.append(bio);
    const st = el('select', 'ap-select ac-select'); for (const [v, t] of [['online', 'Online'], ['away', 'Away'], ['dnd', 'Do not disturb'], ['invisible', 'Invisible']]) st.append(Object.assign(el('option', '', t), { value: v })); st.value = me.presence || 'online';
    const [sttL, stt] = f(me.status_text, 'What are you up to?', 80);
    c.append(row('Display name', 'Shown instead of your username.', dnL), row('Bio', 'Up to 200 characters.', bioL), row('Status', null, st), row('Status message', 'Shows under your name in the member list.', sttL));
    const acts = el('div', 'ac-actions'); const msg = el('span', 'ac-msg');
    acts.append(msg, btn('Save', 'primary', async () => {
      msg.textContent = '';
      try { await api('/me', { method: 'PATCH', body: { display_name: dn.value, bio: bio.value, status: st.value, status_text: stt.value } }); await C().reloadMe(); msg.textContent = 'Saved.'; msg.className = 'ac-msg ok'; }
      catch (e) { msg.textContent = e.message; msg.className = 'ac-msg bad'; }
    }));
    c.append(acts); return c;
  }

  // ---------- connections ----------
  let addingKind = null, rbxOpen = false;
  async function connectionsCard() {
    const c = card('Connections');
    let d; try { d = await api('/me/connections'); } catch (e) { c.append(el('p', 'ac-msg bad', e.message)); return c; }
    const have = Object.fromEntries(d.connections.map((x) => [x.kind, x]));
    for (const [kind, label] of Object.entries(d.kinds)) {
      const cn = have[kind];
      const r = el('div', 'ac-row ac-conn');
      const t = el('div', 'ac-row-t'); const tt = el('span', 'ac-conn-title'); tt.append(C().connIcon(kind), el('b', '', label));
      if (cn?.verified) { const v = icon('badge-check'); v.classList.add('ac-verified'); tt.append(v); }
      t.append(tt);
      if (cn) { const url = C().connUrl(cn); const hd = el(url ? 'a' : 'span', 'ac-conn-handle', (kind === 'roblox' ? '' : '@') + cn.handle); if (url) { hd.href = url; hd.target = '_blank'; hd.rel = 'noopener noreferrer'; } t.append(hd); }
      else t.append(el('small', '', kind === 'roblox' ? 'Verify your Roblox account with a code.' : 'Show it on your profile card.'));
      r.append(t);
      const refresh = () => { render(); };
      if (cn) r.append(btn(kind === 'roblox' ? 'Disconnect' : 'Remove', 'glass', async () => { try { await api(`/me/connections/${kind}`, { method: 'DELETE' }); await C().reloadMe(); refresh(); } catch (e) { C().flash(e.message); } }));
      else if (kind === 'roblox') r.append(btn(rbxOpen ? 'Close' : 'Connect', rbxOpen ? 'glass' : 'primary', () => { rbxOpen = !rbxOpen; refresh(); }));
      else if (addingKind === kind) {
        const form = el('form', 'ac-conn-form'); const l = el('label', 'ap-search ac-field ac-conn-field'); const i = el('input'); i.placeholder = `${label} username`; i.maxLength = 40; i.autocapitalize = 'none'; i.spellcheck = false; l.append(i);
        form.append(l, btn('Save', 'primary', () => form.requestSubmit()), btn('', 'glass icon', () => { addingKind = null; refresh(); }, 'x'));
        form.addEventListener('submit', async (e) => { e.preventDefault(); try { await api(`/me/connections/${kind}`, { method: 'POST', body: { handle: i.value } }); addingKind = null; await C().reloadMe(); refresh(); } catch (er) { C().flash(er.message); } });
        r.append(form); setTimeout(() => i.focus(), 0);
      } else r.append(btn('Add', 'glass', () => { addingKind = kind; refresh(); }));
      c.append(r);
      if (kind === 'roblox' && !cn && rbxOpen) c.append(robloxSteps(refresh));
    }
    return c;
  }
  function robloxSteps(refresh) {
    const w = el('div', 'ac-rbx');
    const ol = el('ol', 'ac-rbx-steps');
    const s1 = el('li'); s1.append(el('b', '', 'Copy your code.'), el('span', '', ' Put it anywhere in the About section of your Roblox profile.'));
    const codeRow = el('div', 'ac-rbx-code'); const code = el('code', '', 'Getting a code…'); const cp = btn('Copy', 'glass', () => navigator.clipboard?.writeText(code.textContent).then(() => C().flash('Copied.')), 'copy');
    codeRow.append(code, cp); s1.append(codeRow);
    api('/me/connections/roblox/code', { method: 'POST' }).then((d) => { code.textContent = d.code; }).catch((e) => { code.textContent = e.message; });
    const s2 = el('li'); s2.append(el('b', '', 'Save your Roblox profile.'), el('span', '', ' Open roblox.com → your profile → About → paste → Save.'));
    const s3 = el('li'); s3.append(el('b', '', 'Type your Roblox username and verify.'));
    const form = el('form', 'ac-conn-form'); const l = el('label', 'ap-search ac-field'); const i = el('input'); i.placeholder = 'Roblox username'; i.maxLength = 20; i.autocapitalize = 'none'; i.spellcheck = false; l.append(i);
    const msg = el('p', 'ac-msg');
    form.append(l, btn('Verify', 'primary', () => form.requestSubmit(), 'badge-check'));
    form.addEventListener('submit', async (e) => { e.preventDefault(); msg.textContent = 'Checking Roblox…'; msg.className = 'ac-msg'; try { await api('/me/connections/roblox/verify', { method: 'POST', body: { username: i.value } }); rbxOpen = false; await C().reloadMe(); C().flash('Roblox verified.'); refresh(); } catch (er) { msg.textContent = er.message; msg.className = 'ac-msg bad'; } });
    s3.append(form, msg);
    ol.append(s1, s2, s3); w.append(ol, el('p', 'ac-note', 'You can take the code out of your About again once it says verified.'));
    return w;
  }

  // ---------- privacy + look ----------
  function settingsCard(me) {
    const c = card('Activity and look');
    const on = me.show_activity !== false;
    c.append(row('Show my activity', "Shows what you're listening to, playing or watching on swift, on your profile and in the member list.", toggle(on, async () => {
      try { const d = await api('/me/privacy', { method: 'POST', body: { show_activity: !on } }); C().setShowActivity(d.show_activity); await C().reloadMe(); render(); } catch (e) { C().flash(e.message); }
    })));
    const mode = window.swiftSidebar?.mode() || 'custom';
    const sg = el('div', 'ap-seg');
    for (const [k, l] of [['compact', 'Compact'], ['custom', 'Custom']]) { const b = btn(l, mode === k ? 'on' : '', () => { window.swiftSidebar?.set(k); render(); }); sg.append(b); }
    c.append(row('Sidebar', 'Compact is a list of pages down the left. Custom is swift’s round menu.', sg));
    return c;
  }

  // ---------- recovery code (like Achroma): one code, shown once, resets a forgotten password ----------
  const LATER = 'swift-recovery-later';
  function showCode(box, code) {
    const shown = el('code', 'ac-code', code);
    const copy = btn('Copy', 'glass', async () => { try { await navigator.clipboard.writeText(code); copy.lastChild.textContent = 'Copied'; } catch { C().flash('Copy it by hand.'); } }, 'copy');
    const save = btn('Download', 'glass', () => {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`swift recovery code for @${C().me.username}\n\n${code}\n\nUse it on the sign-in page under "Forgot password?". It works once.\n`], { type: 'text/plain' }));
      a.download = 'swift-recovery-code.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }, 'download');
    const done = btn('I saved it', 'primary', () => render());
    const acts = el('div', 'ac-code-acts'); acts.append(copy, save, done);
    box.replaceChildren(el('b', '', 'Your recovery code'), el('small', 'ac-code-note', "Save it somewhere safe, like a password manager. You won't see it again, and it works once."), shown, acts);
    C().refreshIcons();
  }
  async function newCode(box) {
    try { const d = await api('/me/recovery', { method: 'POST' }); C().me.has_recovery = true; localStorage.removeItem(LATER); showCode(box, d.code); }
    catch (e) { C().flash(e.message); }
  }
  function recoveryBanner(me) {
    if (me.has_recovery || localStorage.getItem(LATER)) return null;
    const c = el('div', 'ap-card ac-recovery'); const t = el('div', 'ac-row-t');
    t.append(el('b', '', 'Save a recovery code'), el('small', '', 'If you forget your password, it’s how you get back into your account.'));
    const acts = el('div', 'ac-code-acts');
    acts.append(btn('Get my code', 'primary', () => newCode(c)), btn('Not now', 'glass', () => { localStorage.setItem(LATER, '1'); c.remove(); }));
    c.append(t, acts); return c;
  }
  function securityCard(me) {
    const c = card('Security');
    const box = el('div', 'ac-recovery-box');
    c.append(row('Recovery code', me.has_recovery ? 'You have one saved. Making a new one stops the old one working.' : "You don't have one yet. Without it, a forgotten password can't be reset.",
      btn(me.has_recovery ? 'Make a new code' : 'Get my code', me.has_recovery ? 'glass' : 'primary', async () => {
        if (me.has_recovery && !(await window.swiftAsk.confirm({ title: 'Make a new recovery code?', text: 'Your old code will stop working.', ok: 'Make a new one' }))) return;
        newCode(box);
      })), box);
    return c;
  }

  let seq = 0;
  async function render() {
    const me = C()?.me; if (!me) { window.showView?.('chat'); return; }
    const my = ++seq;
    const parts = [recoveryBanner(me), hero(me), profileCard(me)].filter(Boolean);
    const [cz, cn] = await Promise.all([H().customization(render).catch(() => el('p', 'ac-msg bad', "Customization couldn't load.")), connectionsCard()]);
    if (my !== seq) return;
    cz.classList.add('ap-card'); parts.push(cz, cn, settingsCard(me), securityCard(me));
    pane.replaceChildren(...parts); C().refreshIcons();
  }
  function open() {
    if (!C()?.me) { C()?.flash('Sign in first.'); return; }
    document.body.classList.add('ap-profile-mode'); window.swiftAdmin?.setSwitch('profile');
    $('ap-cards').replaceChildren(); $('ap-nav').replaceChildren();
    window.showView?.('admin');
    const addr = document.querySelector('.urlbar input'); if (addr) addr.value = 'swift://account'; // it shares the admin view, but it's your account
    pane.replaceChildren(el('p', 'ap-empty', 'Loading…'));
    render();
  }
  window.swiftAccount = { open };
  const wait = setInterval(() => {
    if (!window.swiftChat || !window.swiftHub) return; clearInterval(wait);
    $('chat-me')?.addEventListener('click', open);
  }, 50);
})();
