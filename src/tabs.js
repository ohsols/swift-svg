// Tabs: every page or website you open lives in a tab inside the address bar. Switching tabs never reloads:
// swift's pages stay as they were, and each website keeps its own page frame (browse.js).
// The tab you're on shows its name; the others show their icon. The Music tab shows what's playing.
// Keys: Alt+T new tab, Alt+W close tab, Alt+1..9 jump to a tab (browsers keep Ctrl+T / Ctrl+W for themselves).

(() => {
  const KEY = 'swift-tabs';
  const VIEW = {
    home: ['house', 'Home'], games: ['gamepad-2', 'Games'], movies: ['film', 'Movies'], rbx: ['square', 'Roblox'], music: ['music', 'Music'],
    chat: ['message-circle', 'Chat'], shop: ['shopping-bag', 'Shop'], ai: ['sparkles', 'AI'], plus: ['gem', 'swift+'], settings: ['settings', 'Settings'],
    admin: ['shield', 'Admin'], notfound: ['circle-help', 'Not found'],
  };
  const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };
  const ico = (n) => { const i = el('i'); i.dataset.lucide = n; return i; };
  const brand = (n) => document.querySelector(`.url-sc a[data-name="${n}"] svg`)?.cloneNode(true);
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u || 'Website'; } };
  const BRANDS = { 'youtube.com': 'YouTube', 'instagram.com': 'Instagram', 'discord.com': 'Discord' };
  const siteName = (u) => { const h = host(u); return BRANDS[h] || (/duckduckgo\.com$/.test(h) ? 'Search' : h); };

  let tabs = [], active = null, seq = 0, switching = false;
  const newId = () => 't' + Date.now().toString(36) + (seq++);
  const cur = () => tabs.find((t) => t.id === active);
  try { const d = JSON.parse(localStorage.getItem(KEY)); if (Array.isArray(d?.tabs) && d.tabs.length) { tabs = d.tabs.filter((t) => t && t.id && (t.view in VIEW || t.view === 'browse')).slice(0, 30); active = tabs.some((t) => t.id === d.active) ? d.active : tabs[0]?.id; } } catch {}
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify({ tabs: tabs.map(({ id, view, url }) => ({ id, view, url })), active })); } catch {} };

  // ---- the strip, inside the address bar right after back / forward / refresh ----
  const bar = el('div', 'tabs'); bar.setAttribute('role', 'tablist'); bar.setAttribute('aria-label', 'Tabs');
  const list = el('div', 'tabs-list');
  const plus = el('button', 'tabs-new'); plus.type = 'button'; plus.title = 'New tab (Alt+T)'; plus.setAttribute('aria-label', 'New tab'); plus.append(ico('plus'));
  plus.addEventListener('click', () => newTab());
  bar.append(list, plus);
  const place = () => { const pill = document.querySelector('.isl-top > .nav-pill'); if (pill && bar.parentNode !== pill.parentNode) pill.after(bar); return !!pill; };

  function music() { try { return window.swiftMusic?.state?.() || null; } catch { return null; } }
  function draw() {
    const m = music(), musicTab = tabs.find((t) => t.view === 'music');
    document.body.classList.add('tabs-on');
    const items = tabs.map((t, i) => {
      const on = t.id === active, playing = !!(m && t === musicTab);
      const b = el('button', 'tab' + (on ? ' on' : '') + (playing ? ' playing' : '')); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(on));
      let icon, name;
      if (t.view === 'browse') { name = siteName(t.url); icon = brand(BRANDS[host(t.url)]) || ico('globe'); }
      else [icon, name] = [(t.view === 'rbx' && document.querySelector('.dial-item[data-view="rbx"] svg')?.cloneNode(true)) || ico(VIEW[t.view][0]), VIEW[t.view][1]];
      if (playing) {
        name = m.name || 'Music';
        if (m.image) { icon = el('img', 'tab-art'); icon.src = m.image; icon.alt = ''; icon.onerror = () => icon.replaceWith(ico('music')); }
      }
      b.title = (playing ? `Music · ${m.name}` : name) + (i < 9 ? `  (Alt+${i + 1})` : '');
      b.append(icon, el('span', 'tab-t', name));
      if (playing) { const bars = el('span', 'tab-bars' + (m.paused ? ' paused' : '')); for (let k = 0; k < 4; k++) bars.append(el('i')); b.append(bars); }
      const x = el('span', 'tab-x'); x.title = 'Close tab (Alt+W)'; x.append(ico('x')); b.append(x);
      x.addEventListener('click', (e) => { e.stopPropagation(); closeTab(t.id); });
      b.addEventListener('click', () => switchTo(t.id));
      b.addEventListener('auxclick', (e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.id); } });
      return b;
    });
    // music playing with no Music tab open: a small now-playing tab, which opens Music
    if (m && !musicTab) {
      const b = el('button', 'tab playing np'); b.type = 'button'; b.title = `Now playing · ${m.name} (click to open Music)`;
      if (m.image) { const im = el('img', 'tab-art'); im.src = m.image; im.alt = ''; im.onerror = () => im.replaceWith(ico('music')); b.append(im); } else b.append(ico('music'));
      const bars = el('span', 'tab-bars' + (m.paused ? ' paused' : '')); for (let k = 0; k < 4; k++) bars.append(el('i')); b.append(bars);
      b.addEventListener('click', () => newTab('music'));
      items.unshift(b);
    }
    list.replaceChildren(...items);
    window.lucide?.createIcons();
    list.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ---- what a tab shows ----
  function show(t) {
    switching = true;
    try {
      if (t.view === 'browse' && t.url) {
        const loaded = window.swiftBrowseTabs?.use(t.id);
        if (loaded) { window.showView('browse'); const inp = document.querySelector('.urlbar input'); if (inp) inp.value = t.url; }
        else window.swiftBrowse?.(t.url);
      } else window.showView(t.view === 'browse' ? 'home' : t.view);
    } finally { switching = false; }
  }
  function switchTo(id) { const t = tabs.find((x) => x.id === id); if (!t) return; active = id; show(t); persist(); draw(); }
  function newTab(view = 'home', url = null) {
    const t = { id: newId(), view: url ? 'browse' : view, url };
    const i = tabs.findIndex((x) => x.id === active);
    tabs.splice(i + 1, 0, t); active = t.id;
    if (url) window.swiftBrowse?.(url); else show(t);
    persist(); draw(); return t;
  }
  function closeTab(id) {
    const i = tabs.findIndex((t) => t.id === id); if (i < 0) return;
    const [t] = tabs.splice(i, 1);
    if (t.view === 'browse') window.swiftBrowseTabs?.drop(t.id);
    if (!tabs.length) { newTab('home'); return; }
    if (active === id) { active = (tabs[i] || tabs[i - 1]).id; show(cur()); }
    persist(); draw();
  }

  // Moving around inside a tab (the dial, the address bar, links) changes what that tab shows.
  document.addEventListener('viewchange', (e) => {
    const t = cur(); if (!t || switching) return;
    const v = e.detail;
    if (v === 'browse') return;   // the address it went to comes with 'browseurl'
    if (!(v in VIEW)) return;
    t.view = v; t.url = null; persist(); draw();
  });
  document.addEventListener('browseurl', (e) => {
    const t = tabs.find((x) => x.id === e.detail.tab) || cur(); if (!t) return;
    t.view = 'browse'; t.url = e.detail.url; persist(); draw();
  });

  // ---- the shortcuts in the address bar: this tab, or a new one with Ctrl/⌘-click or the middle button ----
  document.querySelectorAll('.url-sc a').forEach((a) => {
    const go = (e, fresh) => { e.preventDefault(); e.stopPropagation(); if (fresh) newTab('browse', a.href); else { const t = cur(); if (t) { t.view = 'browse'; t.url = a.href; } window.swiftBrowse?.(a.href); persist(); draw(); } };
    a.addEventListener('click', (e) => go(e, e.ctrlKey || e.metaKey || e.shiftKey));
    a.addEventListener('auxclick', (e) => { if (e.button === 1) go(e, true); });
  });

  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key.toLowerCase();
    if (k === 't') { e.preventDefault(); newTab(); }
    else if (k === 'w') { e.preventDefault(); closeTab(active); }
    else if (/^[1-9]$/.test(e.code.replace('Digit', ''))) { const t = tabs[+e.code.replace('Digit', '') - 1]; if (t) { e.preventDefault(); switchTo(t.id); } }
  });

  // music: the Music tab follows the player
  const a = window.swiftMusic?.audio;
  if (a) for (const ev of ['play', 'pause', 'ended', 'loadstart', 'emptied']) a.addEventListener(ev, () => setTimeout(draw, 50));

  // start: the tabs you had last time, or one tab for the page that's open
  function start() {
    if (!place()) return setTimeout(start, 100);
    if (!tabs.length) { const v = document.body.dataset.view || 'home'; tabs = [{ id: newId(), view: v in VIEW ? v : 'home', url: null }]; active = tabs[0].id; persist(); }
    else { const t = cur(); if (t.view === 'browse') window.swiftBrowseTabs?.use(t.id); show(t); }
    draw();
  }
  if (document.readyState === 'loading') window.addEventListener('DOMContentLoaded', () => setTimeout(start, 0)); else setTimeout(start, 0);
  window.swiftTabs = { open: newTab, close: (id) => closeTab(id ?? active), switchTo, list: () => tabs.slice(), active: () => active };
})();
