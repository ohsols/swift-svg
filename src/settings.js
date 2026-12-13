// Settings: the store, the things settings control (search engine, wisp relay, theme, tab cloak, panic,
// dial names), and the Settings page itself.
//
// Settings grouped by topic, one clear control per row,
// but is built in swift+'s own language, like the Games page: a big title, underlined tabs, and each
// group as a card. It has theme tiles, a live preview of the tab disguise and
// keycap shortcuts.
//
// This file loads on every page, because cloak and panic have to work everywhere; the page itself is only
// built the first time Settings is opened.

(() => {
  // ---------- store ----------

  const KEY = 'swift-settings';
  const ENGINES = [
    { id: 'ddg', name: 'DuckDuckGo', url: 'https://html.duckduckgo.com/html/?q=' }, // the no-JavaScript page: the full site breaks inside a proxy
    { id: 'bing', name: 'Bing', url: 'https://www.bing.com/search?q=' },
    { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=' },
    { id: 'brave', name: 'Brave Search', url: 'https://search.brave.com/search?q=' },
    { id: 'startpage', name: 'Startpage', url: 'https://www.startpage.com/do/search?q=' },
  ];
  const DEFAULTS = {
    engine: 'ddg',
    wisp: '',
    dialLabels: false,
    theme: 'swift',
    bgAnimated: true,
    reduceMotion: false,
    ringtone: 'christmas',
    notifySound: 'none',
    desktopNotify: false,
    cloakPreset: 'none',
    cloakTitle: '',
    cloakIcon: '',
    autoCloak: true,
    panicKey: 'Ctrl+Shift+X',
    panicUrl: 'https://www.google.com',
    panicButton: false,
    island: true,
  };

  let data = {};
  try { data = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { data = {}; }
  // the first version of this page kept its cloak and panic settings under their own keys
  for (const [old, k] of [['swift-cloak-preset', 'cloakPreset'], ['swift-cloak-title', 'cloakTitle'], ['swift-cloak-icon', 'cloakIcon'], ['swift-panic-key', 'panicKey']]) {
    const v = localStorage.getItem(old);
    if (v != null && !(k in data)) data[k] = v;
  }

  const get = (k) => (k in data ? data[k] : DEFAULTS[k]);
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* storage blocked */ } };
  const announce = (key) => window.dispatchEvent(new CustomEvent('swift:setting', { detail: { key } }));
  function set(k, v) { data[k] = v; persist(); apply(k); announce(k); }
  function reset() { data = {}; try { localStorage.removeItem(KEY); } catch { /* storage blocked */ } Object.keys(DEFAULTS).forEach(apply); announce(null); }

  const engineUrl = () => (ENGINES.find((e) => e.id === get('engine')) || ENGINES[0]).url;
  const wispUrl = () => get('wisp').trim() || window.SWIFT_CONFIG?.wisp || 'wss://zodiac.icu/wisp/';
  window.swiftSettings = { get, set, reset, ENGINES, DEFAULTS };
  window.swiftSearchUrl = engineUrl;
  window.swiftWispUrl = wispUrl;
  // Dec 20-25 everyone gets the Christmas theme; their own pick is kept and comes back on the 26th
  const xmasWeek = () => { const d = new Date(); return d.getMonth() === 11 && d.getDate() >= 20 && d.getDate() <= 25; };
  window.swiftXmasWeek = xmasWeek;
  window.swiftTheme = () => window.swiftThemeById(xmasWeek() ? 'christmas' : get('theme'));

  // ---------- what settings control ----------

  function setFavicon(href) {
    let link = document.querySelector("link[rel~='icon']");
    if (!href) { link?.remove(); return; }
    if (!link) { link = document.createElement('link'); link.rel = 'icon'; document.head.append(link); }
    link.href = new URL(href, location.href).href;
  }

  const PRESETS = [
    { id: 'none', label: 'Off (swift+)', title: 'swift+', icon: '' },
    { id: 'classlink', label: 'ClassLink', title: 'ClassLink | Identity & Access Management for Education', icon: 'classlink.svg' },
    { id: 'google', label: 'Google', title: 'Google', icon: 'https://www.google.com/favicon.ico' },
    { id: 'classroom', label: 'Google Classroom', title: 'Classes', icon: 'https://ssl.gstatic.com/classroom/favicon.png' },
    { id: 'clever', label: 'Clever', title: 'Clever | Portal', icon: 'https://clever.com/favicon.ico' },
    { id: 'canvas', label: 'Canvas', title: 'Dashboard', icon: 'https://canvas.instructure.com/favicon.ico' },
    { id: 'schoology', label: 'Schoology', title: 'Home | Schoology', icon: 'https://www.schoology.com/favicon.ico' },
    { id: 'kahoot', label: 'Kahoot!', title: 'Kahoot!', icon: 'https://kahoot.com/favicon.ico' },
    { id: 'quizlet', label: 'Quizlet', title: 'Quizlet', icon: 'https://quizlet.com/favicon.ico' },
    { id: 'desmos', label: 'Desmos', title: 'Desmos | Graphing Calculator', icon: 'https://www.desmos.com/favicon.ico' },
    { id: 'khan', label: 'Khan Academy', title: 'Khan Academy', icon: 'https://cdn.kastatic.org/images/favicon.ico' },
    { id: 'custom', label: 'Custom', title: '', icon: '' },
  ];
  const presetById = (id) => PRESETS.find((p) => p.id === id) || PRESETS[0];
  const AWAY = presetById('classlink'); // what the tab shows while you're away

  // the disguise the tab should wear right now
  function cloak() {
    const p = presetById(get('cloakPreset'));
    if (p.id === 'custom') return { title: get('cloakTitle').trim() || 'swift+', icon: get('cloakIcon').trim() };
    return { title: p.title, icon: p.icon };
  }
  const wear = (c) => { document.title = c.title || 'swift+'; setFavicon(c.icon); };
  let isAway = false; // the tab is in the background, or you clicked somewhere else
  function refreshTab() { wear(get('autoCloak') && isAway ? AWAY : cloak()); }

  function openDisguised() {
    const c = cloak();
    const win = window.open('about:blank', '_blank');
    if (!win) return false;
    const doc = win.document;
    doc.title = c.title || 'swift+';
    if (c.icon) { const l = doc.createElement('link'); l.rel = 'icon'; l.href = new URL(c.icon, location.href).href; doc.head.append(l); }
    const frame = doc.createElement('iframe');
    frame.src = location.href;
    frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;margin:0;padding:0;overflow:hidden';
    doc.body.style.cssText = 'margin:0;padding:0;overflow:hidden';
    doc.body.append(frame);
    return true;
  }

  function panic() { location.replace(get('panicUrl').trim() || DEFAULTS.panicUrl); }

  function syncPanicButton() {
    const pill = document.querySelector('.nav-pill');
    let btn = document.getElementById('panic-btn');
    if (!get('panicButton')) { btn?.remove(); return; }
    if (btn || !pill) return;
    btn = document.createElement('button');
    btn.className = 'pill-btn panic-btn';
    btn.id = 'panic-btn';
    btn.type = 'button';
    btn.title = 'Panic: leave this site';
    btn.setAttribute('aria-label', 'Panic: leave this site');
    btn.innerHTML = '<i data-lucide="shield-alert"></i>';
    btn.addEventListener('click', panic);
    pill.append(btn);
    window.lucide?.createIcons?.();
  }

  function apply(k) {
    if (k === 'dialLabels') document.body.classList.toggle('dial-labels', !!get('dialLabels'));
    else if (k === 'theme') {
      window.swiftApplyThemeVars?.(window.swiftTheme());
      window.swiftRemountBg?.();
    }
    else if (k === 'bgAnimated') window.swiftRemountBg?.();
    else if (k === 'reduceMotion') { document.documentElement.classList.toggle('reduce-motion', !!get('reduceMotion')); window.swiftRemountBg?.(); }
    else if (['cloakPreset', 'cloakTitle', 'cloakIcon', 'autoCloak'].includes(k)) refreshTab();
    else if (k === 'panicButton') syncPanicButton();
  }

  // panic shortcut, e.g. "Ctrl+Shift+X"
  function comboFrom(e) {
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return null;
    const mods = [];
    if (e.ctrlKey) mods.push('Ctrl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    if (e.metaKey) mods.push('Meta');
    let key = e.code || '';
    if (key.startsWith('Key')) key = key.slice(3);
    else if (key.startsWith('Digit')) key = key.slice(5);
    else key = e.key && e.key.length === 1 ? e.key.toUpperCase() : (e.key || key);
    return key ? [...mods, key].join('+') : null;
  }
  let capturing = false; // the shortcut box is open for a new combination
  document.addEventListener('keydown', (e) => {
    if (e.repeat || capturing) return;
    if (comboFrom(e) === get('panicKey')) { e.preventDefault(); panic(); }
  }, true);

  const setAway = (v) => { isAway = v; refreshTab(); };
  document.addEventListener('visibilitychange', () => setAway(document.hidden));
  addEventListener('blur', () => setAway(true));
  addEventListener('focus', () => setAway(false));
  window.swiftApplyThemeVars?.(window.swiftTheme());
  document.documentElement.classList.toggle('reduce-motion', !!get('reduceMotion'));
  ['dialLabels', 'cloakPreset', 'panicButton'].forEach(apply); // wear what was saved

  // ---------- the page ----------

  const view = document.getElementById('view-settings');
  if (!view) return;

  const $ = (sel, root = view) => root.querySelector(sel);
  const nav = $('#settings-nav');
  const line = $('#settings-nav-line');
  const content = $('#settings-content');
  const ADDRESS = document.querySelector('.urlbar input');

  const h = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };

  // ----- controls -----

  function toggle(key) {
    const b = h('button', 'set-toggle');
    b.type = 'button';
    b.setAttribute('role', 'switch');
    const paint = () => { b.classList.toggle('on', !!get(key)); b.setAttribute('aria-checked', String(!!get(key))); };
    b.append(h('span', 'set-toggle-thumb'));
    b.addEventListener('click', () => { set(key, !get(key)); paint(); });
    paint();
    return b;
  }

  function select(key, options, onChange) {
    const s = h('select', 'set-select');
    for (const o of options) { const op = h('option', null, o.label); op.value = o.value; s.append(op); }
    s.value = get(key);
    s.addEventListener('change', () => { set(key, s.value); onChange?.(s.value); });
    return s;
  }

  function text(key, { placeholder = '', width = 260, onCommit, validate } = {}) {
    const i = h('input', 'set-input');
    i.type = 'text';
    i.value = get(key);
    i.placeholder = placeholder;
    i.autocomplete = 'off';
    i.spellcheck = false;
    i.style.width = `${width}px`;
    i.addEventListener('change', () => {
      const v = i.value.trim();
      const problem = validate?.(v);
      if (problem) { i.value = get(key); onCommit?.(null, problem); return; } // keep what was saved
      set(key, v);
      onCommit?.(v);
    });
    return i;
  }

  function button(label, onClick, kind = '') {
    const b = h('button', `btn-ghost${kind ? ` ${kind}` : ''}`, label);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  }

  // a button that asks "Sure?" on the first click and only acts on the second
  function confirmButton(label, onConfirm, kind = '') {
    const b = button(label, () => {
      if (b.dataset.armed) { clearTimeout(b._t); delete b.dataset.armed; b.textContent = label; onConfirm(); return; }
      b.dataset.armed = '1';
      b.textContent = 'Click again to confirm';
      b._t = setTimeout(() => { delete b.dataset.armed; b.textContent = label; }, 4000);
    }, kind);
    return b;
  }

  function status() {
    const s = h('span', 'set-status');
    s.show = (msg, bad = false) => { s.textContent = msg; s.dataset.bad = String(bad); };
    return s;
  }

  function row(title, sub, ...controls) {
    const r = h('div', 'set-row');
    const t = h('div', 'set-row-text');
    t.append(h('div', 'set-row-title', title));
    if (sub) t.append(h('div', 'set-row-sub', sub));
    r.append(t);
    if (controls.length) { const c = h('div', 'set-row-control'); c.append(...controls); r.append(c); }
    return r;
  }

  // a group of rows is a card
  function group(title, desc, ...rows) {
    const c = h('section', 'set-card');
    const head = h('div', 'set-card-head');
    head.append(h('h2', 'set-card-title', title));
    if (desc) head.append(h('p', 'set-card-desc', desc));
    c.append(head, ...rows);
    return c;
  }
  const wide = (c) => { c.classList.add('wide'); return c; };

  // theme tiles: a little preview of each background
  function themeGrid() {
    const wrap = h('div', 'set-themes');
    wrap.setAttribute('role', 'radiogroup');
    wrap.setAttribute('aria-label', 'Theme');
    const tiles = window.SWIFT_THEMES.map((t) => {
      const b = h('button', 'set-theme');
      b.type = 'button';
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-label', t.name);
      const art = h('span', 'set-theme-art');
      art.style.background = `radial-gradient(120% 90% at 15% 115%, ${t.wave} 0%, transparent 62%), radial-gradient(90% 70% at 90% 125%, ${t.crest} 0%, transparent 58%), ${t.horizon}`;
      b.append(art, h('span', 'set-theme-name', t.name));
      b.addEventListener('click', () => { set('theme', t.id); paint(); });
      return b;
    });
    function paint() {
      window.SWIFT_THEMES.forEach((t, i) => {
        const on = t.id === get('theme');
        tiles[i].classList.toggle('on', on);
        tiles[i].setAttribute('aria-checked', String(on));
        tiles[i].tabIndex = on ? 0 : -1;
      });
    }
    wrap.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const i = window.SWIFT_THEMES.findIndex((t) => t.id === get('theme'));
      const n = (i + step + tiles.length) % tiles.length;
      set('theme', window.SWIFT_THEMES[n].id);
      paint();
      tiles[n].focus();
    });
    wrap.append(...tiles);
    if (xmasWeek()) wrap.append(h('p', 'set-themes-note', "It's Christmas week, so everyone gets the Christmas theme until the 26th. The theme you pick here comes back after that."));
    paint();
    return wrap;
  }

  // the panic shortcut, drawn as keycaps; click it and press the keys you want
  function keybind() {
    const b = h('button', 'set-keys');
    b.type = 'button';
    let listening = false;
    b.paint = () => {
      b.replaceChildren();
      if (listening) { b.dataset.listening = '1'; b.textContent = 'Press the keys…'; return; }
      delete b.dataset.listening;
      get('panicKey').split('+').forEach((k, i) => { if (i) b.append(h('span', 'set-plus', '+')); b.append(h('kbd', null, k)); });
    };
    b.addEventListener('click', () => { listening = true; capturing = true; b.paint(); b.focus(); });
    b.addEventListener('blur', () => { listening = false; capturing = false; b.paint(); });
    b.addEventListener('keydown', (e) => {
      if (!listening) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') { b.blur(); return; }
      const c = comboFrom(e);
      if (c) { set('panicKey', c); b.blur(); }
    });
    b.paint();
    return b;
  }

  // a mock browser tab wearing the current disguise, redrawn as the settings change
  let paintPreview = null;
  addEventListener('swift:setting', () => paintPreview?.());
  function tabPreview() {
    const box = h('div', 'set-preview');
    const tab = h('div', 'set-preview-tab');
    const icon = h('span', 'set-preview-icon');
    const label = h('span', 'set-preview-title');
    tab.append(icon, label);
    box.append(h('span', 'set-preview-cap', 'Your tab looks like this'), tab);
    paintPreview = (override) => {
      const c = { ...cloak(), ...override };
      label.textContent = c.title || 'swift+';
      icon.replaceChildren();
      if (c.icon) {
        const img = new Image();
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.onerror = () => img.remove();
        img.src = new URL(c.icon, location.href).href;
        icon.append(img);
      } else {
        icon.innerHTML = '<svg viewBox="0 2.5 24 19" fill="currentColor" aria-hidden="true"><use href="#swift-mark"/></svg>';
      }
    };
    paintPreview();
    return box;
  }

  async function chatAccount(statusEl, actionEl) {
    actionEl.replaceChildren();
    const user = await window.swiftChat?.currentUser();
    if (!user) {
      statusEl.textContent = 'Not signed in';
      actionEl.append(button('Open chat', () => window.showView?.('chat')));
      return;
    }
    statusEl.textContent = user.username;
    actionEl.append(button('Sign out', async () => {
      await window.swiftChat.signOut();
      chatAccount(statusEl, actionEl);
    }));
  }

  // ----- sections -----

  const SECTIONS = [
    { id: 'general', name: 'General', desc: 'Search and the menu.', build: () => [
      group('Search', "What the bar does with words that aren't a web address.",
        row('Search engine', null, select('engine', ENGINES.map((e) => ({ value: e.id, label: e.name }))))),
      group('Menu', 'The circle of icons on the left.',
        row('Show names', 'Label every icon, not only the one in front.', toggle('dialLabels'))),
    ] },
    { id: 'notifications', name: 'Notifications', desc: 'Sounds and alerts.', build: () => {
      const S = window.swiftSounds;
      // ▶ Preview / ■ Stop for whatever is picked in the select next to it
      const preview = (kind, key) => {
        const b = button('▶ Preview', () => {
          if (b.dataset.on) { S?.stopPreview(); return reset(); }
          const ms = S?.preview(kind, get(key)) || 0;
          if (ms) { b.dataset.on = '1'; b.textContent = '■ Stop'; clearTimeout(b._t); b._t = setTimeout(reset, ms); }
        });
        const reset = () => { delete b.dataset.on; b.textContent = '▶ Preview'; };
        return b;
      };
      const ringSel = select('ringtone', S?.RINGTONES || [], () => { S?.stopPreview(); });
      const soundSel = select('notifySound', S?.NOTIFY_SOUNDS || []);
      const st = status();
      const desk = h('button', 'set-toggle'); desk.type = 'button'; desk.setAttribute('role', 'switch'); desk.append(h('span', 'set-toggle-thumb'));
      const paintDesk = () => { const on = !!get('desktopNotify') && window.Notification?.permission === 'granted'; desk.classList.toggle('on', on); desk.setAttribute('aria-checked', String(on)); };
      desk.addEventListener('click', async () => {
        if (get('desktopNotify') && window.Notification?.permission === 'granted') { set('desktopNotify', false); return paintDesk(); }
        if (!('Notification' in window)) return st.show("This browser can't show desktop notifications.", true);
        const perm = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
        if (perm !== 'granted') { set('desktopNotify', false); paintDesk(); return st.show('Your browser blocked notifications for this site. Allow them from the lock icon in the address bar.', true); }
        set('desktopNotify', true); paintDesk(); st.show('Desktop notifications are on.');
        try { new Notification('swift', { body: "Notifications are on. You'll see messages and calls here when swift is in the background.", silent: true }); } catch {}
      });
      paintDesk();
      return [
        group('Calls', 'What plays when a friend calls you. Admin calls keep their own ringtone.',
          row('Ringtone', null, ringSel, preview('ring', 'ringtone'))),
        group('Notifications', 'Mentions, replies, DMs, friend requests, gifts and more.',
          row('Sound', 'Plays when a notification arrives.', soundSel, preview('notify', 'notifySound')),
          row('Desktop notifications', "A pop-up on your computer when swift is in another tab, including incoming calls.", desk),
          st),
      ];
    } },
    { id: 'appearance', name: 'Appearance', desc: 'Colours and motion.', build: () => [
      wide(group('Theme', 'The colours of the waves behind every page.', themeGrid())),
      group('Motion', null,
        row('Animate the background', 'Off freezes the waves, which saves battery on slow devices.', toggle('bgAnimated')),
        row('Reduce motion', "Turns off animations across swift. Your computer's own setting is ignored, so things move unless you switch this on.", toggle('reduceMotion'))),
      group('Island', 'The pill at the top of the page.',
        row('Show the island', 'Shows the time, what you\'re playing, pings, calls and AI replies at the top. Click it for the player and shortcuts. Off brings back the music mini player and the call card.', toggle('island'))),
      group('Sidebar', 'How you get between pages.',
        row('Sidebar style', 'Compact lists your pages down the left. Custom is the round menu.', (() => {
          const s = h('select', 'set-select');
          for (const [v, l] of [['custom', 'Custom'], ['compact', 'Compact']]) { const o = h('option', null, l); o.value = v; s.append(o); }
          s.value = window.swiftSidebar?.mode() || 'custom';
          s.addEventListener('change', () => window.swiftSidebar?.set(s.value));
          return s;
        })())),
    ] },
    { id: 'cloak', name: 'Cloak', desc: 'Make this tab look like something else.', build: () => {
      const note = status();
      let titleEl;
      let iconEl;
      const preset = select('cloakPreset', PRESETS.map((p) => ({ value: p.id, label: p.label })), (id) => {
        const p = presetById(id);
        if (id !== 'custom') { titleEl.value = p.id === 'none' ? '' : p.title; iconEl.value = p.icon; }
        note.show(id === 'none' ? 'Disguise off.' : `Disguised as ${p.label}.`);
      });
      // editing either field turns the disguise into a custom one, and keeps BOTH fields as shown
      const custom = () => {
        if (get('cloakPreset') === 'custom') return;
        set('cloakTitle', titleEl.value.trim());
        set('cloakIcon', iconEl.value.trim());
        set('cloakPreset', 'custom');
        preset.value = 'custom';
      };
      titleEl = text('cloakTitle', { placeholder: 'swift+', onCommit: () => custom() });
      iconEl = text('cloakIcon', { placeholder: 'https://example.com/favicon.ico', onCommit: () => custom() });
      for (const i of [titleEl, iconEl]) {
        i.addEventListener('input', () => {
          if (get('cloakPreset') !== 'custom') preset.value = 'custom';
          paintPreview?.({ title: titleEl.value.trim(), icon: iconEl.value.trim() }); // live, before it is saved
        });
      }
      const p0 = presetById(get('cloakPreset'));
      if (p0.id !== 'custom') { titleEl.value = p0.id === 'none' ? '' : p0.title; iconEl.value = p0.icon; }
      return [
        group('Tab disguise', 'The title and icon in your tab bar.',
          tabPreview(),
          row('Disguise', null, preset),
          row('Title', null, titleEl),
          row('Icon', 'An image address.', iconEl)),
        group('More ways to hide', null,
          row('Open in a disguised tab', 'swift+ inside a blank tab that wears the disguise.', button('Open', () => {
            const ok = openDisguised();
            note.show(ok ? 'Opened.' : 'Popups are blocked. Allow them for this site and try again.', !ok);
          }), note),
          row('Hide when you look away', 'Switching tabs or clicking away makes the tab look like ClassLink until you come back.', toggle('autoCloak'))),
      ];
    } },
    { id: 'panic', name: 'Panic', desc: 'Leave in one keystroke.', build: () => {
      const keys = keybind();
      return [
        group('Shortcut', 'Works anywhere in swift+. Click the keys, then press the new ones; Esc cancels.',
          row('Panic shortcut', null, keys, button('Reset', () => { set('panicKey', DEFAULTS.panicKey); keys.paint(); }))),
        group('Where it goes', null,
          row('Go to', 'The page panic takes you to.', text('panicUrl', { placeholder: DEFAULTS.panicUrl, width: 260 })),
          row('Panic button', 'A shield next to back and forward in the bar.', toggle('panicButton')),
          row('Try it', 'Leaves swift+ right now.', button('Panic now', panic, 'danger'))),
      ];
    } },
    { id: 'account', name: 'Account', desc: 'Who you are on swift.', build: () => {
      const who = h('span', 'set-value', '');
      const act = h('span', 'set-actions');
      chatAccount(who, act);
      return [
        group('Chat', 'Your swift chat account.', row('Signed in as', null, who, act)),
        group('Plan', null, row('swift+', window.swiftPlus?.plus ? (window.swiftPlus.staff ? 'Included with your staff role.' : 'You are a swift+ member.') : 'You are on the Free plan.', button(window.swiftPlus?.plus ? 'Manage' : 'See plans', () => window.showView?.('plus')))),
      ];
    } },
    { id: 'profile', name: 'Profile', desc: 'How you look in chat.', build: () => [
      group('Your profile', 'Display name, bio and status. Name colours, fonts, titles and banners come from the Shop.', row('Edit profile', null, button('Open', () => window.swiftHub ? window.swiftHub.open('profile') : window.showView?.('chat'))), row('Wallet', 'Coins and your daily streak.', button('Open', () => window.swiftHub ? window.swiftHub.open('wallet') : window.showView?.('chat'))), row('Shop', null, button('Open', () => window.swiftHub ? window.swiftHub.open('shop') : window.showView?.('chat')))),
    ] },
    { id: 'changelog', name: "What's new", desc: 'Recent changes.', build: () => (window.SWIFT_CHANGELOG || []).map(([date, title, items]) => group(`${title} · ${date}`, null, ...items.map((t) => { const p = h('p', 'cl-entry', ''); p.textContent = t; return p; }))) },
    { id: 'data', name: 'Data', desc: 'What swift+ keeps in this browser.', build: () => [
      group('Settings', null, row('Reset settings', 'Every setting on these pages goes back to its default.', confirmButton('Reset', () => { reset(); renderSection(current); }))),
      group('Saved data', null, row('Clear saved data', 'Signs you out of chat and removes everything swift+ keeps here, settings included. The page reloads.', confirmButton('Clear', async () => {
        for (const k of Object.keys(localStorage).filter((x) => x.startsWith('swift-'))) localStorage.removeItem(k);
        try { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); } catch { /* no service worker */ }
        try { for (const k of await caches.keys()) await caches.delete(k); } catch { /* no cache storage */ }
        location.reload();
      }, 'danger'))),
    ] },
    { id: 'about', name: 'About', desc: 'What swift+ is made of.', build: () => [
      group('swift+', null,
        row('Guided tour', 'Walk through what everything does.', button('Replay', () => window.swiftTour?.start())),
        row('Browser engine', null, h('span', 'set-value', 'Scramjet 2.0.67')),
        row('Built with', null, h('span', 'set-value', 'Scramjet, Epoxy, Lucide and Inter')),
        row('Themes', 'Named after the ChillZone v2 themes.', h('span', 'set-value', `${window.SWIFT_THEMES.length} available`))),
    ] },
  ];

  // ----- the page: title, underlined tabs, a grid of cards -----

  const subEl = $('#settings-sub');
  let current = 'general';
  let built = false;
  let pending = null;

  function renderNav() {
    nav.querySelectorAll('.settings-tab').forEach((n) => n.remove());
    for (const s of SECTIONS) {
      const b = h('button', 'settings-tab', s.name);
      b.type = 'button';
      b.dataset.id = s.id;
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => open(s.id));
      nav.append(b);
    }
  }

  function placeLine() {
    const item = nav.querySelector('.settings-tab.active');
    if (!item) { line.style.opacity = '0'; return; }
    line.style.opacity = '1';
    line.style.width = `${item.offsetWidth}px`;
    line.style.transform = `translateX(${item.offsetLeft}px)`;
    if (item.offsetLeft < nav.scrollLeft || item.offsetLeft + item.offsetWidth > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = Math.max(0, item.offsetLeft - 16);
  }

  function renderSection(id) {
    const s = SECTIONS.find((x) => x.id === id) || SECTIONS[0];
    current = s.id;
    paintPreview = null;
    nav.querySelectorAll('.settings-tab').forEach((b) => {
      const on = b.dataset.id === s.id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    subEl.textContent = s.desc;
    const grid = h('div', 'settings-grid');
    grid.append(...s.build());
    content.replaceChildren(grid);
    placeLine();
  }

  function open(id) {
    renderSection(id);
    try { localStorage.setItem('swift-settings-section', current); } catch { /* storage blocked */ }
    if (ADDRESS && document.body.dataset.view === 'settings') ADDRESS.value = `swift://settings/${current}`;
  }
  window.swiftSettingsOpen = (id) => { built ? open(id) : (pending = id); };

  function build() {
    renderNav();
    open(pending || localStorage.getItem('swift-settings-section') || 'general');
    pending = null;
    built = true;
    addEventListener('resize', placeLine);
    document.fonts?.ready.then(placeLine);
  }

  document.addEventListener('viewchange', (e) => {
    if (e.detail !== 'settings') return;
    if (!built) build(); else renderSection(current);
    if (ADDRESS) ADDRESS.value = `swift://settings/${current}`;
    requestAnimationFrame(placeLine);
  });
})();
