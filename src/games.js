// Games view: Lumin SDK ("Regular") + gmshelf providers (CKV, Seraph, Truffled, UGS, ChillZone).
//
// Lumin runs as a page-level singleton with infinite scroll and search; gmshelf providers fetch
// /games/v1/providers/<name> with multi-host failover and launch inside swift+'s #player overlay.

(() => {
  const GM_PROVIDERS = {
    ckv: 'CKV',
    seraph: 'Seraph',
    truffled: 'Truffled',
    ugs: 'UGS',
    swift: 'Swift',
  };

  const PROVIDERS = [
    { val: 'lumin', label: 'Regular' },
    ...Object.entries(GM_PROVIDERS).map(([val, label]) => ({ val, label })),
  ];
  // Cloud is its own side of the page (the Local | Cloud switch), with its own library list.
  const CLOUD_PROVIDERS = []; // libraries for the Cloud side go here
  const MODE_KEY = 'swift-game-mode';

  const PROVIDER_KEY = 'swift-game-provider';
  const LUMIN_SCRIPT_ID = 'lumin-sdk-script';
  const LUMIN_SCRIPT_SRC = 'https://cdn.jsdelivr.net/gh/luminsdk/script@latest/lumin.min.js';
  const BOOT_TIMEOUT_MS = 12000;
  const PAGE_SIZE = 50;

  const gamesCfg = window.SWIFT_CONFIG?.games || {};
  const GAMES_BASES = [...new Set([
    ...(Array.isArray(gamesCfg.bases) ? gamesCfg.bases : []),
    gamesCfg.base,
    'https://bikesense.org',
    'https://wisp.chillz0ne.dev',
  ].filter(Boolean).map((u) => String(u).replace(/\/+$/, '')))];

  let activeBase = GAMES_BASES[0] || 'https://bikesense.org';

  const grid = document.getElementById('games-grid');
  const tabsEl = document.getElementById('games-tabs');
  const countEl = document.getElementById('games-count');
  const noteEl = document.getElementById('games-note');
  const searchEl = document.getElementById('games-search');
  const clearSearchEl = document.getElementById('games-search-clear');
  const sentinelEl = document.getElementById('games-sentinel');
  const gamesView = document.getElementById('view-games');
  const modeEl = document.getElementById('games-mode');

  // Lumin SDK page-level singleton state
  let luminBootPromise = null;
  let luminBooted = false;
  let luminUsable = false;

  // View state
  const savedProvider = (() => {
    try { return localStorage.getItem(PROVIDER_KEY) || ''; } catch { return ''; }
  })();
  let localProvider = PROVIDERS.some((p) => p.val === savedProvider) ? savedProvider : 'lumin';
  let mode = (() => {
    try { return localStorage.getItem(MODE_KEY) === 'cloud' || savedProvider === 'cloud' ? 'cloud' : 'local'; } catch { return 'local'; }
  })();
  let selectedProvider = mode === 'cloud' ? 'cloud' : localProvider;
  let page = 1;
  let loading = false;
  let exhausted = false;
  let query = '';
  let initialized = false;
  let loadSeq = 0; // cancels stale async renders on rapid provider/search switches
  let debounceTimer = null;
  let scrollObserver = null;
  let luminFlyoutTimer = null;

  const gmCatalog = Object.create(null); // provider -> normalized array
  let luminFallbackList = null;          // cached fallback catalog when Lumin is unavailable
  const renderedIds = new Set();

  // ---------- helpers ----------

  function withTimeout(promise, label, ms = BOOT_TIMEOUT_MS) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
    ]);
  }

  function initials(name) {
    const words = String(name || '').replace(/[^a-z0-9 ]/gi, ' ').trim().split(/\s+/).filter(Boolean);
    return (words.slice(0, 2).map((w) => w[0]).join('') || '#').toUpperCase();
  }

  function absolutize(url, base = activeBase) {
    if (!url) return '';
    if (/^(https?:|data:|blob:)/i.test(url)) return url;
    return base + (url.startsWith('/') ? '' : '/') + url;
  }

  async function fetchWithFailover(path, timeoutMs = 20000) {
    let lastErr = null;
    for (const base of GAMES_BASES) {
      try {
        const res = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) {
          lastErr = Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
          continue;
        }
        activeBase = base;
        return { res, base };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('All game servers failed');
  }

  function setNote(text, showRetry = false) {
    if (!text) {
      noteEl.hidden = true;
      noteEl.replaceChildren();
      return;
    }
    noteEl.hidden = false;
    noteEl.textContent = text;
    if (showRetry) {
      noteEl.append(' ');
      const retry = document.createElement('button');
      retry.className = 'games-retry';
      retry.type = 'button';
      retry.textContent = 'try again';
      retry.addEventListener('click', () => loadProvider(selectedProvider));
      noteEl.append(retry);
    }
  }

  function updateCount(shown, total) {
    if (selectedProvider === 'lumin' && luminUsable) {
      countEl.textContent = shown > 0
        ? `${shown.toLocaleString()} ${shown === 1 ? 'game' : 'games'}`
        : loading ? 'Loading…' : '0 games';
      return;
    }
    if (typeof total === 'number') {
      countEl.textContent = shown === total
        ? `${total.toLocaleString()} ${total === 1 ? 'game' : 'games'}`
        : `${shown.toLocaleString()} of ${total.toLocaleString()}`;
    } else {
      countEl.textContent = `${shown.toLocaleString()} ${shown === 1 ? 'game' : 'games'}`;
    }
  }

  function skeletons(n = 24) {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < n; i++) {
      const d = document.createElement('div');
      d.className = 'game is-skeleton';
      const art = document.createElement('span');
      art.className = 'game-art';
      d.append(art);
      frag.append(d);
    }
    grid.replaceChildren(frag);
  }

  function clearCards() {
    renderedIds.clear();
    grid.replaceChildren();
  }

  function buildCard(game, imgSrc, onActivate) {
    const el = document.createElement('a');
    el.className = 'game';
    el.href = game.url || '#';
    el.title = game.name;
    if (game.url) {
      el.target = '_blank';
      el.rel = 'noopener noreferrer';
    }

    const art = document.createElement('span');
    art.className = 'game-art';
    if (imgSrc) {
      const img = document.createElement('img');
      img.src = imgSrc;
      img.alt = '';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      art.append(img);
    } else {
      art.classList.add('is-fallback');
      art.dataset.initials = initials(game.name);
    }

    const name = document.createElement('span');
    name.className = 'game-name';
    name.textContent = game.name;

    el.append(art, name);
    el.addEventListener('click', (e) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      onActivate(el);
    });
    return el;
  }

  // Image errors don't bubble; replace broken covers with clean initials
  grid.addEventListener('error', (e) => {
    const img = e.target;
    if (img.tagName !== 'IMG') return;
    const art = img.parentElement;
    if (!art) return;
    art.classList.add('is-fallback');
    art.dataset.initials = initials(img.closest('.game')?.title || '');
    img.remove();
  }, true);

  // ---------- tabs ----------

  function renderTabs() {
    const frag = document.createDocumentFragment();
    for (const p of mode === 'cloud' ? CLOUD_PROVIDERS : PROVIDERS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab';
      b.dataset.provider = p.val;
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(p.val === selectedProvider));
      b.textContent = p.label;
      frag.append(b);
    }
    tabsEl.replaceChildren(frag);
    tabsEl.hidden = !tabsEl.children.length;
    for (const b of modeEl?.children || []) {
      const on = b.dataset.mode === mode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    }
  }

  modeEl?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b || b.dataset.mode === mode) return;
    mode = b.dataset.mode;
    try { localStorage.setItem(MODE_KEY, mode); } catch {}
    selectedProvider = mode === 'cloud' ? 'cloud' : localProvider;
    renderTabs();
    loadProvider(selectedProvider);
  });

  tabsEl.addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (!b) return;
    const next = b.dataset.provider;
    if (!next || next === selectedProvider) return;
    selectedProvider = next;
    if (mode === 'local') {
      localProvider = next;
      try { localStorage.setItem(PROVIDER_KEY, next); } catch {}
    }
    for (const t of tabsEl.children) {
      t.setAttribute('aria-selected', String(t === b));
    }
    loadProvider(next);
  });

  // ---------- Lumin SDK ----------

  function loadLuminScript() {
    return new Promise((resolve) => {
      const existing = document.getElementById(LUMIN_SCRIPT_ID);
      if (existing && existing.__luminLoaded) {
        resolve();
        return;
      }
      if (existing) {
        existing.addEventListener('load', () => resolve(), { once: true });
        existing.addEventListener('error', () => resolve(), { once: true });
        setTimeout(resolve, 8000);
        return;
      }
      const script = document.createElement('script');
      script.id = LUMIN_SCRIPT_ID;
      script.src = LUMIN_SCRIPT_SRC;
      script.async = true;
      script.onload = () => {
        script.__luminLoaded = true;
        resolve();
      };
      script.onerror = () => resolve();
      document.body.appendChild(script);
    });
  }

  async function ensureLuminBoot() {
    if (luminBooted && window.Lumin && typeof window.Lumin.getGames === 'function') {
      return true;
    }
    if (luminBootPromise) return luminBootPromise;

    luminBootPromise = (async () => {
      await loadLuminScript();
      if (!window.Lumin || typeof window.Lumin.init !== 'function') {
        luminBooted = false;
        return false;
      }
      try {
        await Promise.race([
          window.Lumin.init({
            headless: true,
            onReady: () => {},
            onError: (err) => console.warn('[games] lumin error:', err),
          }),
          new Promise((resolve) => setTimeout(resolve, BOOT_TIMEOUT_MS)),
        ]);
        luminBooted = !!window.Lumin && typeof window.Lumin.getGames === 'function';
      } catch (err) {
        console.warn('[games] lumin boot failed:', err);
        luminBooted = false;
      }
      return luminBooted;
    })()
      .catch(() => {
        luminBooted = false;
        return false;
      })
      .finally(() => {
        luminBootPromise = null;
      });

    return luminBootPromise;
  }

  async function refreshLuminBoot() {
    luminBooted = false;
    try {
      if (window.Lumin && typeof window.Lumin.destroy === 'function') {
        await withTimeout(Promise.resolve(window.Lumin.destroy()), 'lumin destroy', 5000);
      }
    } catch (err) {
      console.warn('[games] lumin destroy failed:', err);
    }
    luminBootPromise = null;
    return ensureLuminBoot();
  }

  function cleanupLuminOverlay() {
    clearInterval(luminFlyoutTimer);
    luminFlyoutTimer = null;
    document.getElementById('customClose')?.remove();
  }

  // the Lumin game that's open (its own close button exists while it is), for "Playing a game" on your profile
  let luminPlaying = null;
  function stopLuminActivity() { if (!luminPlaying) return; luminPlaying = null; window.dispatchEvent(new CustomEvent('swift:activity', { detail: { kind: 'playing', clear: true } })); }
  function launchLuminGame(id, name, img) {
    cleanupLuminOverlay();
    if (name) {
      luminPlaying = { name };
      window.dispatchEvent(new CustomEvent('swift:activity', { detail: { kind: 'playing', name, image: typeof img === 'string' && img.startsWith('http') ? img : null } }));
    }
    if (window.Lumin && typeof window.Lumin.loadGame === 'function') {
      try {
        window.Lumin.loadGame(id);
      } catch (err) {
        console.warn('[games] Lumin loadGame error:', err);
      }
    }

    let attempts = 0;
    luminFlyoutTimer = setInterval(() => {
      attempts += 1;
      if (attempts > 100 || document.body.dataset.view !== 'games') {
        clearInterval(luminFlyoutTimer);
        luminFlyoutTimer = null;
        return;
      }
      const flyout = document.querySelector('.lumin-player-flyout');
      if (!flyout) return;

      clearInterval(luminFlyoutTimer);
      luminFlyoutTimer = null;
      flyout.style.display = 'none';

      if (!document.getElementById('customClose')) {
        const closeBtn = document.createElement('button');
        closeBtn.id = 'customClose';
        closeBtn.type = 'button';
        closeBtn.className = 'lumin-close-btn';
        closeBtn.title = 'Close game';
        closeBtn.setAttribute('aria-label', 'Close game');
        closeBtn.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
        closeBtn.addEventListener('click', () => {
          const luminClose = document.querySelector('.lumin-player-close');
          if (luminClose) luminClose.click();
          else if (window.Lumin && typeof window.Lumin.endGame === 'function') {
            Promise.resolve(window.Lumin.endGame()).catch(() => {});
          }
          closeBtn.remove();
          stopLuminActivity();
        });
        document.body.appendChild(closeBtn);
      }
    }, 100);
  }

  function appendLuminGames(games, imgUrls) {
    const frag = document.createDocumentFragment();
    games.forEach((g, i) => {
      const id = String(g?.id ?? g?.url ?? g?.name ?? '').trim();
      if (!id || renderedIds.has(id)) return;
      renderedIds.add(id);
      const name = String(g?.name || 'Untitled').trim();
      const img = String(imgUrls[i] || g?.img || g?.image || '');
      frag.append(buildCard({ id, name, url: g?.url || '' }, img, (el) => launchLuminGame(id, name, el?.querySelector('img')?.currentSrc || img)));
    });
    grid.append(frag);
    page += 1;
    updateCount(renderedIds.size);
  }

  async function resolveLuminImages(games) {
    try {
      return await Promise.all(
        games.map((g) =>
          window.Lumin?.getImageUrl && g.image_token
            ? withTimeout(window.Lumin.getImageUrl(g.image_token), 'getImageUrl')
            : (g.img || g.image || '')
        )
      );
    } catch {
      return games.map((g) => g.img || g.image || '');
    }
  }

  async function loadLuminFallback(seq) {
    if (!luminFallbackList) {
      try {
        const { res, base } = await fetchWithFailover('/games/v1/providers/all');
        const list = await res.json();
        luminFallbackList = Array.isArray(list)
          ? list
              .filter((g) => g && g.name && (g.launch_url || g.url))
              .map((g) => ({
                id: String(g.id || g.launch_url || g.name),
                name: String(g.name).trim(),
                image: absolutize(String(g.image || ''), base),
                url: absolutize(String(g.launch_url || g.url || ''), base),
                proxy: !!g.proxy,
              }))
              .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
          : [];
      } catch {
        luminFallbackList = [];
      }
    }
    if (seq !== loadSeq || selectedProvider !== 'lumin') return;
    renderCatalogList(luminFallbackList);
  }

  async function loadMoreLumin(seq = loadSeq) {
    if (loading || exhausted || seq !== loadSeq || selectedProvider !== 'lumin') return;
    loading = true;
    grid.setAttribute('aria-busy', 'true');
    setNote('');

    if (page === 1 && renderedIds.size === 0) {
      countEl.textContent = 'Loading…';
      skeletons();
    }

    try {
      if (!window.Lumin || typeof window.Lumin.getGames !== 'function' || !luminUsable) {
        exhausted = true;
        await loadLuminFallback(seq);
        return;
      }

      const res = await withTimeout(
        window.Lumin.getGames({ page, limit: PAGE_SIZE, q: query }),
        'getGames'
      );
      if (seq !== loadSeq || selectedProvider !== 'lumin') return;

      if (!res || !Array.isArray(res.games) || res.games.length === 0) {
        exhausted = true;
        if (page === 1) {
          if (query) {
            clearCards();
            updateCount(0);
            setNote(`No games match “${query}”.`);
          } else {
            await loadLuminFallback(seq);
          }
        }
        return;
      }

      if (page === 1) clearCards();
      const imgUrls = await resolveLuminImages(res.games);
      if (seq !== loadSeq || selectedProvider !== 'lumin') return;
      appendLuminGames(res.games, imgUrls);
      if (res.games.length < PAGE_SIZE) exhausted = true;
    } catch (err) {
      console.warn('[games] Lumin getGames failed, refreshing SDK:', err);
      if (seq === loadSeq && selectedProvider === 'lumin' && !exhausted) {
        try {
          const refreshed = await refreshLuminBoot();
          if (seq !== loadSeq || selectedProvider !== 'lumin') return;
          if (refreshed) {
            const retry = await withTimeout(
              window.Lumin.getGames({ page, limit: PAGE_SIZE, q: query }),
              'getGames retry'
            );
            if (seq !== loadSeq || selectedProvider !== 'lumin') return;
            if (retry && Array.isArray(retry.games) && retry.games.length > 0) {
              if (page === 1) clearCards();
              const imgUrls = await resolveLuminImages(retry.games);
              if (seq !== loadSeq || selectedProvider !== 'lumin') return;
              appendLuminGames(retry.games, imgUrls);
              if (retry.games.length < PAGE_SIZE) exhausted = true;
              return;
            }
          }
        } catch (retryErr) {
          console.warn('[games] Lumin retry failed, falling back:', retryErr);
        }
      }
      if (seq !== loadSeq || selectedProvider !== 'lumin') return;
      exhausted = true;
      luminUsable = false;
      await loadLuminFallback(seq);
    } finally {
      if (seq === loadSeq) {
        grid.setAttribute('aria-busy', 'false');
        loading = false;
      }
    }
  }

  // ---------- gmshelf providers ----------

  function renderCatalogList(catalog) {
    clearCards();
    grid.setAttribute('aria-busy', 'false');
    const q = query.toLowerCase();
    const filtered = q
      ? catalog.filter((g) => g.name.toLowerCase().includes(q))
      : catalog;

    const frag = document.createDocumentFragment();
    for (const g of filtered) {
      if (renderedIds.has(g.id)) continue;
      renderedIds.add(g.id);
      frag.append(buildCard(g, g.image, (el) => openGame(g, el)));
    }
    grid.replaceChildren(frag);
    searchEl.placeholder = catalog.length
      ? `Search ${catalog.length.toLocaleString()} ${catalog.length === 1 ? 'game' : 'games'}`
      : 'Search games';
    updateCount(filtered.length, catalog.length);

    if (filtered.length === 0) {
      setNote(q ? `No games match “${query}”.` : 'No games found in this library.');
    } else {
      setNote('');
    }
  }

  async function loadGmProvider(provider, seq) {
    const cached = gmCatalog[provider];
    if (Array.isArray(cached) && cached.length > 0) {
      renderCatalogList(cached);
      return;
    }

    grid.setAttribute('aria-busy', 'true');
    countEl.textContent = 'Loading…';
    setNote('');
    skeletons();

    try {
      let result;
      try {
        result = await fetchWithFailover(`/games/v1/providers/${provider === 'swift' ? 'all' : provider}`, 20000);
      } catch (err) {
        // the full library: try the combined list again on the next host
        if (provider === 'swift') {
          result = await fetchWithFailover('/games/v1/providers/all', 20000);
        } else {
          throw err;
        }
      }
      const data = await result.res.json();
      if (seq !== loadSeq || selectedProvider !== provider) return;

      const list = Array.isArray(data) ? data : [];
      gmCatalog[provider] = list
        .filter((g) => g && g.name && (g.launch_url || g.url))
        .map((g, idx) => ({
          id: String(g.id || g.launch_url || g.url || `${provider}-${idx}`),
          name: String(g.name).trim(),
          image: absolutize(String(g.image || ''), result.base),
          url: absolutize(String(g.launch_url || g.url || ''), result.base),
          proxy: !!g.proxy,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

      renderCatalogList(gmCatalog[provider]);
    } catch (err) {
      console.warn('[games] provider failed:', provider, err);
      if (seq !== loadSeq || selectedProvider !== provider) return;
      grid.replaceChildren();
      grid.setAttribute('aria-busy', 'false');
      countEl.textContent = '';
      setNote("Couldn't load the game library —", true);
    }
  }

  // ---------- provider & search flow ----------

  async function loadProvider(provider) {
    const seq = ++loadSeq;
    selectedProvider = provider;
    loading = false;
    exhausted = false;
    page = 1;
    query = '';
    searchEl.value = '';
    searchEl.placeholder = 'Search games';
    if (clearSearchEl) clearSearchEl.hidden = true;
    setNote('');

    if (provider === 'lumin') {
      clearCards();
      await loadMoreLumin(seq);
      return;
    }

    if (GM_PROVIDERS[provider]) {
      await loadGmProvider(provider, seq);
    } else if (provider === 'cloud') {
      loadCloudList();
    }
  }

  // Cloud games: nothing streams yet (the next cloud service plugs in here).
  function loadCloudList() {
    clearCards();
    grid.setAttribute('aria-busy', 'false');
    countEl.textContent = 'Coming soon';
    searchEl.placeholder = 'Search games';
    setNote('Cloud games are coming soon.');
  }


  function applySearch() {
    if (debounceTimer) clearTimeout(debounceTimer);
    if (clearSearchEl) clearSearchEl.hidden = !searchEl.value;
    const nextQuery = searchEl.value.trim();

    debounceTimer = setTimeout(() => {
      query = nextQuery;
      const seq = ++loadSeq;
      if (selectedProvider === 'lumin' && luminUsable) {
        page = 1;
        loading = false;
        exhausted = false;
        clearCards();
        loadMoreLumin(seq);
      } else if (selectedProvider === 'lumin') {
        renderCatalogList(luminFallbackList || []);
      } else {
        if (selectedProvider === 'cloud' && !query) loadCloudList();
        else renderCatalogList(gmCatalog[selectedProvider] || []);
      }
    }, selectedProvider === 'lumin' && luminUsable ? 300 : 120);
  }

  searchEl.addEventListener('input', applySearch);
  searchEl.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      searchEl.value = '';
      applySearch();
    }
  });
  clearSearchEl?.addEventListener('click', () => {
    searchEl.value = '';
    applySearch();
    searchEl.focus();
  });

  // ---------- #player overlay for gmshelf games ----------

  const player = document.getElementById('player');
  const stage = document.getElementById('player-stage');
  const loadingEl = document.getElementById('player-loading');
  const titleEl = document.getElementById('player-title');
  const tabLink = document.getElementById('player-tab');
  const addressEl = document.querySelector('.urlbar input');
  const dialEl = document.getElementById('dial');

  let current = null;
  // a Lumin game counts while its close button is up (it goes when the game is closed)
  window.swiftGames = { ...(window.swiftGames || {}), current: () => current || (luminPlaying && (document.getElementById('customClose') || luminFlyoutTimer) ? luminPlaying : null) };
  let frame = null;
  let proxyFrame = null;
  let opener = null;
  let revealTimer = null;

  const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

  async function openGame(game, from) {
    closePlayer();
    current = game;
    opener = from || null;
    // the game's logo goes with it, so "Playing a game" on your profile shows it (the card's picture, else the game's own)
    const logo = [from?.querySelector?.('img')?.currentSrc, from?.querySelector?.('img')?.src, game.image, game.img].find((x) => typeof x === 'string' && x.startsWith('http')) || null;
    window.dispatchEvent(new CustomEvent('swift:activity', { detail: { kind: 'playing', name: game.name, image: logo } }));
    titleEl.textContent = game.name;
    tabLink.href = game.url;
    loadingEl.hidden = false;

    frame = document.createElement('iframe');
    frame.title = game.name;
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-same-origin allow-popups allow-forms allow-pointer-lock allow-modals allow-downloads allow-orientation-lock allow-presentation'
    );
    frame.setAttribute('allow', 'fullscreen; autoplay; gamepad; clipboard-write; accelerometer; gyroscope');
    frame.referrerPolicy = 'no-referrer';

    const reveal = () => {
      clearTimeout(revealTimer);
      frame?.classList.add('ready');
      loadingEl.hidden = true;
    };
    frame.addEventListener('load', reveal);
    revealTimer = setTimeout(reveal, 8000);
    stage.append(frame);

    gamesView.inert = true;
    player.hidden = false;
    if (addressEl) addressEl.value = `swift://games/${slug(game.name)}`;
    document.getElementById('player-back').focus({ preventScroll: true });

    // Proxied external games route through Scramjet when available; all others load directly
    if (game.proxy && typeof window.swiftCreateProxyFrame === 'function') {
      try {
        const pf = await window.swiftCreateProxyFrame(frame);
        if (pf && typeof pf.go === 'function' && current === game) {
          proxyFrame = pf;
          pf.go(game.url);
          return;
        }
      } catch (err) {
        console.warn('[games] proxy launch failed, falling back to direct:', err);
      }
    }

    if (current === game && frame) {
      frame.src = game.url;
    }
  }

  function closePlayer() {
    if (current) window.dispatchEvent(new CustomEvent('swift:activity', { detail: { kind: 'playing', clear: true } }));
    if (!current) return;
    clearTimeout(revealTimer);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    if (frame) {
      frame.src = 'about:blank';
      frame.remove();
    }
    frame = null;
    proxyFrame = null;
    current = null;
    player.hidden = true;
    gamesView.inert = false;
    if (addressEl) addressEl.value = 'swift://games';
    opener?.focus({ preventScroll: true });
    opener = null;
  }

  document.getElementById('player-back').addEventListener('click', closePlayer);
  const reloadGame = () => {
    if (!frame || !current) return;
    frame.classList.remove('ready');
    loadingEl.hidden = false;
    if (proxyFrame && typeof proxyFrame.reload === 'function') {
      proxyFrame.reload();
    } else {
      frame.src = current.url;
    }
  };
  document.getElementById('player-reload').addEventListener('click', reloadGame);
  document.getElementById('nav-reload')?.addEventListener('click', () => {
    if (document.body.dataset.view === 'games' && !player.hidden && current) reloadGame();
  });
  document.getElementById('player-full').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else stage.requestFullscreen?.();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && current && !dialEl.classList.contains('open')) closePlayer();
  });

  // ---------- lifecycle ----------

  async function init() {
    if (initialized) return;
    initialized = true;
    renderTabs();

    const seq = ++loadSeq;
    if (selectedProvider === 'lumin') {
      countEl.textContent = 'Loading…';
      skeletons();
    } else {
      loadProvider(selectedProvider);
    }

    // Boot Lumin SDK once (bounded) so Regular works immediately when selected
    if (window.Lumin && typeof window.Lumin.endGame === 'function') {
      withTimeout(Promise.resolve(window.Lumin.endGame()), 'endGame', 3000).catch(() => {});
    }

    const ok = await Promise.race([
      ensureLuminBoot(),
      new Promise((resolve) => setTimeout(() => resolve(false), BOOT_TIMEOUT_MS + 3000)),
    ]);
    luminUsable = ok;

    if (sentinelEl && !scrollObserver) {
      scrollObserver = new IntersectionObserver(
        (entries) => {
          if (entries[0]?.isIntersecting && document.body.dataset.view === 'games' && selectedProvider === 'lumin' && !loading && !exhausted) {
            loadMoreLumin();
          }
        },
        { threshold: 0.1 }
      );
      scrollObserver.observe(sentinelEl);
    }

    // Only load Regular if user is currently on Lumin
    if (selectedProvider === 'lumin' && seq === loadSeq) {
      await loadProvider('lumin');
    }
  }

  document.addEventListener('viewchange', (e) => {
    if (e.detail === 'games') {
      init();
    } else {
      closePlayer();
      cleanupLuminOverlay();
      if (window.Lumin && typeof window.Lumin.endGame === 'function') {
        withTimeout(Promise.resolve(window.Lumin.endGame()), 'endGame', 3000).catch(() => {});
      }
    }
  });
})();
