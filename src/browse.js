// Browser view: the URL bar sends pages through Scramjet, over a wisp relay.
//
//   URL bar → Controller → service worker (/sw.js) → Epoxy transport → our wisp relay (config.js)
//
// The engine (~2 MB with the transport) is only fetched the first time someone browses.
// Note the trailing slash on the wisp address: the relay answers 404 without it.

(() => {
  // both come from Settings (settings.js), with the same defaults used if it isn't there
  const wispUrl = () => window.swiftWispUrl?.() || window.SWIFT_CONFIG?.wisp || 'wss://zodiac.icu/wisp/';
  const searchUrl = () => window.swiftSearchUrl?.() || 'https://html.duckduckgo.com/html/?q='; // DuckDuckGo's no-JavaScript page: the full site's scripts break inside a proxy
  const SCRIPTS = ['/scramjet/scramjet.js', '/controller/controller.api.js', '/vendor/epoxy-transport.js'];

  const input = document.querySelector('.urlbar input');
  const stageEl = document.querySelector('.browse-stage');
  const firstFrameEl = document.getElementById('browse-frame');
  let frameEl = firstFrameEl;
  const noteEl = document.getElementById('browse-note');
  const reloadBtn = document.getElementById('nav-reload');
  const fullBtn = document.getElementById('browse-full');
  const exitFullBtn = document.getElementById('browse-exit-full');

  let booting = null;
  let controller = null;
  let frame = null;

  const loadScript = (src) =>
    new Promise((resolve, reject) => {
      const s = document.createElement('script'); // classic scripts: the engine hangs its API off the global object
      s.src = src;
      s.onload = resolve;
      s.onerror = () => reject(new Error(`Couldn't load ${src}`));
      document.head.append(s);
    });

  const DEFAULT_FALLBACKS = [];

  function expandWispUrl(raw) {
    let u = String(raw || '').trim();
    if (!u) return [];
    if (/^https?:\/\//i.test(u)) u = u.replace(/^http/i, 'ws');
    try {
      const parsed = new URL(u);
      if (parsed.pathname === '/' || parsed.pathname === '') {
        return [`${parsed.origin}/wisp/`, u];
      }
      if (!parsed.pathname.endsWith('/')) {
        return [`${parsed.origin}${parsed.pathname}/`, u];
      }
      return [u];
    } catch {
      return [u];
    }
  }

  function wispCandidates() {
    const raw = [
      wispUrl(),
      ...(window.SWIFT_CONFIG?.wispFallbacks || DEFAULT_FALLBACKS),
      'wss://zodiac.icu/wisp/',
    ];
    const seen = new Set();
    const out = [];
    for (const entry of raw) {
      for (const candidate of expandWispUrl(entry)) {
        if (candidate && !seen.has(candidate)) {
          seen.add(candidate);
          out.push(candidate);
        }
      }
    }
    return out;
  }

  function probeWisp(url, timeoutMs = 4000) {
    return new Promise((resolve) => {
      let settled = false;
      let ws;
      const done = (ok) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearTimeout(settleTimer);
        try { ws?.close(); } catch {}
        resolve(ok);
      };
      const timer = setTimeout(() => done(false), timeoutMs);
      let settleTimer = null;
      try {
        ws = new WebSocket(url);
        ws.binaryType = 'arraybuffer';
        ws.onopen = () => {
          // Wait briefly for either an initial Wisp frame or stable open state
          settleTimer = setTimeout(() => done(true), 250);
        };
        ws.onmessage = () => done(true);
        ws.onerror = () => done(false);
        ws.onclose = () => done(false);
      } catch {
        done(false);
      }
    });
  }

  async function pickWisp(exclude = new Set()) {
    const all = wispCandidates();
    const list = all.filter((u) => !exclude.has(u));
    const candidates = list.length ? list : all;
    for (const url of candidates) {
      if (await probeWisp(url)) return url;
    }
    throw new Error('Could not connect to any Wisp server.');
  }

  function isWispTransportError(err) {
    const msg = String(err?.message || err || '');
    return /wisp|websocket|closure invoked|failed to connect|did not open/i.test(msg);
  }

  function isTransientHyperError(err) {
    const msg = String(err?.message || err || '');
    return /hyper client|tls handshake eof|unexpectedeof|connection reset/i.test(msg);
  }

  // Proxy AdBlocker & Tracker Shield for Scramjet
  const AD_HOST_EXACT = new Set([
    'doubleclick.net', 'googleadservices.com', 'googlesyndication.com', 'pagead2.googlesyndication.com',
    'adservice.google.com', 'tpc.googlesyndication.com', 'google-analytics.com', 'analytics.google.com',
    'adnxs.com', 'adnxs-simple.com', 'ib.adnxs.com', 'criteo.com', 'criteo.net', 'static.criteo.net',
    'taboola.com', 'trc.taboola.com', 'outbrain.com', 'widgets.outbrain.com', 'mgid.com',
    'zergnet.com', 'bidvertiser.com', 'infolinks.com', 'resources.infolinks.com',
    'pubmatic.com', 'ads.pubmatic.com', 'rubiconproject.com', 'fastlane.rubiconproject.com',
    'openx.net', 'casalemedia.com', 'smartadserver.com', 'yieldmo.com', 'sonobi.com',
    'sovrn.com', 'sharethrough.com', 'media.net', 'contextual.media.net', 'moatads.com',
    'scorecardresearch.com', 'quantserve.com', 'hotjar.com', 'clarity.ms', 'crazyegg.com',
    'zedo.com', 'revcontent.com', 'trends.revcontent.com', 'adcash.com', 'adcolony.com',
    'adform.net', 'adition.com', 'adroll.com', 'adsafeprotected.com', 'advertising.com',
    'amazon-adsystem.com', 'aax.amazon-adsystem.com', 'adsterra.com', 'propellerads.com',
    'popads.net', 'popcash.net', 'exoclick.com', 'clickadu.com', 'monetag.com',
    'hilltopads.net', 'hilltopads.com', 'juicyads.com', 'trafficjunky.com', 'trafficstars.com',
    'ad-maven.com', 'admaven.com', 'yllix.com', 'clksite.com', 'clarium.io', 'deloton.com',
    'realsrv.com', 'tsyndicate.com', 'clickaine.com', 'runative.com', 'runative-syndicate.com',
    'directrev.com', 'adsco.re', 'adspyglass.com', 'adtng.com', 'adservetx.com',
    'onclickbright.com', 'onclickperformance.com', 'onclickalgo.com', 'onclicksuper.com',
    'servedbyadbutler.com', 'adbutler.com', 'adtrue.com', 'adyoulike.com', 'adtarget.me',
    'adkernel.com', 'adpone.com', 'adspirit.de', 'adspirit.com', 'adxcore.com', 'affec.tv',
    'adtelligent.com', 'adunity.com', 'advangelists.com', 'adverticum.net', 'admixer.net',
    'admatic.com', 'adnuntius.com', 'adserver.org', 'adstir.com', 'adup-tech.com',
    'advombat.ru', 'a-ads.com', 'trafficfactory.biz', 'plugrush.com', 'ero-advertising.com',
    'pro-market.net', 'al5smv.com', 'al3smv.com', 'bidgear.com', 'adbull.me',
    'springserve.com', 'spotx.com', 'spotx.tv', 'spotxchange.com', 'videoamp.com',
    'beachfront.com', 'aniview.com', 'contextweb.com', 'stickyadstv.com', 'teads.tv',
    'teads.com', 'vidazoo.com', 'playwire.com', 'tremorhub.com', 'undertone.com',
    'innovid.com', 'flashtalking.com', 'sizmek.com', 'connatix.com', 'nativo.com',
    'triplelift.com', 'ezoic.com', 'ezoic.net', 'adpushup.com', 'adblade.com',
    'adsupply.com', 'exponential.com', 'freestar.com', 'pub.network', 'snigel.com',
    'shemedia.com', 'monumetric.com', 'nitropay.com', 'venatus.com', 'ramp.pub',
    'proper.io', 'kixer.com', 'neworfree.com', 'newor.media', 'mediavine.com',
    'raptive.com', 'adthrive.com', 'dianomi.com', 'engageya.com', 'content.ad',
    'kevel.co', 'adzerk.net', 'applovin.com', 'vungle.com', 'chartboost.com',
    'ironsrc.com', 'fyber.com', 'inmobi.com', 'mintegral.com', 'pangle.io',
    'liftoff.io', 'smaato.net', 'coinhive.com', 'coin-hive.com', 'crypto-loot.com',
  ]);

  const AD_HOST_KEYWORDS = [
    'adsterra', 'propeller', 'popads', 'popcash', 'exoclick', 'clickadu', 'monetag',
    'hilltopads', 'admaven', 'doubleclick', 'googlesyndication', 'trafficjunky',
    'trafficstars', 'juicyads', 'onclick', 'adserver', 'adservice', 'adsystem',
    'adsupply', 'adblade', 'adzerk', 'adnxs', 'criteo', 'outbrain', 'taboola',
    'revcontent', 'zergnet', 'infolinks', 'bidvertiser', 'pubmatic', 'rubiconproject',
    'smartadserver', 'yieldmo', 'sharethrough', 'moatads', 'adcash', 'adroll',
    'springserve', 'spotx', 'aniview', 'stickyadstv', 'vidazoo', 'flashtalking',
    'connatix', 'ezoic', 'nitropay', 'venatus', 'playwire', 'monumetric',
    'mediavine', 'raptive', 'adthrive', 'applovin', 'vungle', 'ironsrc', 'smaato',
    'coinhive', 'crypto-loot'
  ];

  const AD_PATH_REGEX = /\/(ads?(\.min)?\.js|prebid(\.min)?\.js|pop(under)?(\.min)?\.js|adsbygoogle\.js|show_ads\.js|pagead\/|gpt\/pubads_impl|tag\/js\/gpt\.js|ima3\.js|vast(\.xml|\/|$)|vpaid(\.xml|\.js|\/|$)|ad_status\.js|fuckadblock|blockadblock|antiadblock|adblock-detector|videoads\/)/i;

  function isAdUrl(remote) {
    if (!remote) return false;
    let url;
    try {
      url = remote instanceof URL ? remote : new URL(String(remote));
    } catch {
      return false;
    }
    const host = url.hostname.toLowerCase();

    // 1. Exact or subdomain match
    if (AD_HOST_EXACT.has(host)) return true;
    for (const d of AD_HOST_EXACT) {
      if (host.endsWith('.' + d)) return true;
    }

    // 2. Keyword match in domain
    for (const part of AD_HOST_KEYWORDS) {
      if (host.includes(part)) return true;
    }

    // 3. Path & query patterns
    if (AD_PATH_REGEX.test(url.pathname)) return true;
    if (url.search && (url.search.includes('vast_url=') || url.search.includes('preroll=') || url.search.includes('ad_type='))) {
      return true;
    }

    return false;
  }

  function getBlockedResponse(remote, headers) {
    const urlStr = (remote?.href || String(remote)).toLowerCase();
    const acceptHeader = headers?.find?.(([k]) => k.toLowerCase() === 'accept')?.[1]?.toLowerCase() || '';

    // VAST video ads: Return empty valid VAST XML so video players immediately start main movie without stalling
    if (urlStr.includes('vast') || urlStr.includes('vpaid') || acceptHeader.includes('xml')) {
      const xml = '<?xml version="1.0" encoding="UTF-8"?><VAST version="3.0"></VAST>';
      const buf = new TextEncoder().encode(xml).buffer;
      return {
        body: buf,
        headers: [
          ['content-type', 'application/xml; charset=utf-8'],
          ['access-control-allow-origin', '*'],
        ],
        status: 200,
        statusText: 'OK',
      };
    }

    // JS scripts: Return safe anti-adblock defusers
    if (urlStr.endsWith('.js') || urlStr.includes('.js?') || acceptHeader.includes('javascript') || acceptHeader.includes('*/*')) {
      const js = `/* Blocked by Swift+ AdBlocker */
window.canRunAds = true;
window.isAdBlockActive = false;
window.adBlockDetected = false;
window.adblock = false;
window.adsbygoogle = window.adsbygoogle || [];
window.adsbygoogle.loaded = true;
window.google_ad_client = true;
window.preroll_ad = null;
window.vast_ad = null;
if (typeof window.onAdBlockDetected === 'function') {}
`;
      const buf = new TextEncoder().encode(js).buffer;
      return {
        body: buf,
        headers: [
          ['content-type', 'application/javascript; charset=utf-8'],
          ['access-control-allow-origin', '*'],
        ],
        status: 200,
        statusText: 'OK',
      };
    }

    // JSON ad payloads
    if (urlStr.includes('.json') || acceptHeader.includes('json')) {
      const json = '{"status":"ok","ads":[],"placements":[],"tags":[]}';
      const buf = new TextEncoder().encode(json).buffer;
      return {
        body: buf,
        headers: [
          ['content-type', 'application/json; charset=utf-8'],
          ['access-control-allow-origin', '*'],
        ],
        status: 200,
        statusText: 'OK',
      };
    }

    // Images: Return 1x1 transparent gif
    if (urlStr.match(/\.(png|gif|jpe?g|webp|svg)($|\?)/i) || acceptHeader.includes('image')) {
      const gifBase64 = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
      const binary = atob(gifBase64);
      const buf = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) buf[i] = binary.charCodeAt(i);
      return {
        body: buf.buffer,
        headers: [
          ['content-type', 'image/gif'],
          ['access-control-allow-origin', '*'],
        ],
        status: 200,
        statusText: 'OK',
      };
    }

    return {
      body: new ArrayBuffer(0),
      headers: [
        ['content-type', 'text/plain; charset=utf-8'],
        ['access-control-allow-origin', '*'],
      ],
      status: 200,
      statusText: 'OK',
    };
  }

  function createResilientTransport(Epoxy) {
    const failed = new Set();
    let activeWisp = '';
    let active = null;
    let switching = null;

    async function connectNext(failedUrl, { permanent = true } = {}) {
      if (failedUrl && failedUrl !== activeWisp) return;
      if (!switching) {
        switching = (async () => {
          if (failedUrl && permanent) failed.add(failedUrl);
          const exclude = permanent ? failed : new Set(failedUrl ? [failedUrl] : []);
          const nextWisp = await pickWisp(exclude);
          if (!permanent && failed.size >= wispCandidates().length) failed.clear();
          const next = new Epoxy({ wisp: nextWisp });
          await next.init();
          activeWisp = nextWisp;
          active = next;
        })().finally(() => { switching = null; });
      }
      await switching;
    }

    return {
      get ready() { return !!active?.ready; },
      async init() {
        await connectNext(null);
      },
      async meta() {
        return active?.meta?.();
      },
      async request(remote, method, body, headers, signal) {
        if (isAdUrl(remote)) {
          return getBlockedResponse(remote, headers);
        }
        const usedWisp = activeWisp;
        try {
          return await active.request(remote, method, body, headers, signal);
        } catch (err) {
          if (isWispTransportError(err)) {
            try {
              await connectNext(usedWisp, { permanent: true });
            } catch {
              throw err;
            }
            return await active.request(remote, method, body, headers, signal);
          }
          if (isTransientHyperError(err)) {
            try {
              await connectNext(usedWisp, { permanent: false });
              return await active.request(remote, method, body, headers, signal);
            } catch (err2) {
              // sw.js turns this into a swift error page for pages, using the real reason after the marker
              return {
                body: new TextEncoder().encode('swift-proxy-error: ' + String(err2?.message || err?.message || err2 || err)).buffer,
                headers: [['content-type', 'text/plain; charset=utf-8']],
                status: 502,
                statusText: 'Bad Gateway',
              };
            }
          }
          throw err;
        }
      },
      connect(url, protocols, requestHeaders, onopen, onmessage, onclose, onerror) {
        if (isAdUrl(url)) {
          setTimeout(() => {
            onerror?.('Blocked ad websocket');
            onclose?.(1000, 'Blocked by Swift+ AdBlocker');
          }, 0);
          return [() => {}, () => {}];
        }
        return active.connect(url, protocols, requestHeaders, onopen, onmessage, onclose, onerror);
      },
    };
  }

  async function boot() {
    if (!('serviceWorker' in navigator)) throw new Error('This browser has no service worker support.');
    for (const src of SCRIPTS) await loadScript(src); // in order: the controller needs scramjet.js first
    await navigator.serviceWorker.register('/sw.js');
    const reg = await navigator.serviceWorker.ready;
    const serviceworker = navigator.serviceWorker.controller ?? reg.active;

    const Epoxy = self.EpoxyTransport.default;
    const transport = createResilientTransport(Epoxy);
    await transport.init();

    controller = new $scramjetController.Controller({
      serviceworker,
      transport,
      scramjetConfig: $scramjet.defaultConfig,
    });
    await controller.wait();
    for (const f of frames.values()) if (!f.frame) f.frame = controller.createFrame(f.el);
    frame = frames.get(currentTab)?.frame || null;
  }

  // One page frame per tab (tabs.js), so switching tabs keeps each site loaded.
  const frames = new Map();   // tab id -> { el, frame }
  let currentTab = 'default';
  frames.set(currentTab, { el: firstFrameEl, frame: null });
  firstFrameEl.addEventListener('load', () => { if (frameEl === firstFrameEl && frame && frameEl.src) say(''); });
  function useTab(id) {
    if (!frames.has(id)) {
      const spare = [...frames.entries()].find(([k, f]) => !f.used && k === 'default');
      if (spare) { frames.delete('default'); frames.set(id, spare[1]); }
      else {
        const el = firstFrameEl.cloneNode(false); el.removeAttribute('id'); el.removeAttribute('src');
        el.addEventListener('load', () => { if (frameEl === el && frame && el.src) say(''); });
        firstFrameEl.parentNode.insertBefore(el, firstFrameEl.nextSibling);
        frames.set(id, { el, frame: controller ? controller.createFrame(el) : null });
      }
    }
    currentTab = id;
    const f = frames.get(id); f.used = true;
    for (const x of frames.values()) x.el.hidden = x !== f;
    frameEl = f.el; frame = f.frame;
    say('');
    return !!(f.el.src);
  }
  function dropTab(id) {
    const f = frames.get(id); if (!f) return;
    frames.delete(id);
    if (f.el === firstFrameEl) { f.el.removeAttribute('src'); try { f.el.src = 'about:blank'; } catch {} frames.set('default', { el: firstFrameEl, frame: f.frame }); }
    else f.el.remove();
  }
  window.swiftBrowseTabs = { use: useTab, drop: dropTab };

  const ensure = () => (booting ??= boot().catch((err) => { booting = null; throw err; }));

  window.swiftCreateProxyFrame = async (el) => {
    await ensure();
    return controller ? controller.createFrame(el) : null;
  };

  // What the bar's text means: an address, or a search.
  const hasScheme = (v) => /^[a-z][a-z0-9+.-]*:\/\//i.test(v);
  const looksLikeAddress = (v) =>
    hasScheme(v) || /^(localhost|[^\s/:]+\.[a-z]{2,})(:\d+)?([/?#]\S*)?$/i.test(v);

  function say(text) {
    noteEl.textContent = text;
    noteEl.hidden = !text;
  }

  // The browser couldn't start: say why in plain words, with a Try again button.
  function sayFailed(err, url) {
    const m = String(err?.message || err || '');
    const why = /wisp/i.test(m) ? "swift couldn't reach its proxy server, so websites can't load right now. Give it a minute, or pick a different server in Settings."
      : /service worker/i.test(m) ? "This browser can't run the swift browser. Private/incognito mode often blocks it, so try a normal window or Chrome."
      : /couldn't load \//i.test(m) ? "The browser engine didn't download. Check your connection and try again."
      : "Something went wrong starting the browser. Try again in a moment.";
    noteEl.replaceChildren();
    const t = document.createElement('b'); t.textContent = /wisp/i.test(m) ? 'The proxy server is down' : "The browser didn't start";
    const p = document.createElement('span'); p.textContent = why;
    const again = document.createElement('button'); again.type = 'button'; again.className = 'btn-primary'; again.textContent = 'Try again';
    again.addEventListener('click', () => open(url));
    const d = document.createElement('small'); d.textContent = m.slice(0, 200); d.style.opacity = '.6';
    noteEl.append(t, p, again, d); noteEl.hidden = false;
  }

  async function open(raw) {
    const text = raw.trim();
    if (!text) return;

    // swift://games, swift://chat, ...: the bar also moves between swift+'s own pages.
    const internal = /^swift:\/\/(\w+)(?:\/([\w-]+))?\/?$/i.exec(text);
    if (internal) {
      const page = internal[1].toLowerCase();
      if (page === 'account') { window.swiftAccount?.open(); return; }
      if (page === 'admin' && !window.swiftChat?.isStaff?.()) { window.swiftNotFound?.(text, true); return; }
      const view = { browse: 'home', roblox: 'rbx', movie: 'movies' }[page] || page;
      if (view === 'notfound' || !document.querySelector(`.view[data-view="${view}"]`)) { window.swiftNotFound?.(text, false); return; }
      if (page === 'settings' && internal[2]) window.swiftSettingsOpen?.(internal[2].toLowerCase());
      showView(view);
      return;
    }

    const url = looksLikeAddress(text) ? (hasScheme(text) ? text : `https://${text}`) : searchUrl() + encodeURIComponent(text);
    // a website opens in the tab you're on, in that tab's own frame
    const tab = window.swiftTabs?.active?.() || currentTab;
    if (tab !== currentTab || !frames.has(tab)) useTab(tab);
    showView('browse');
    input.value = url;
    try { localStorage.setItem('swift-last-url', url); } catch { /* storage blocked */ }
    say('Connecting…');
    try {
      await ensure();
      const f = frames.get(tab); if (!f) return;   // closed while connecting
      if (!f.frame) f.frame = controller.createFrame(f.el);
      if (tab === currentTab) frame = f.frame;
      f.used = true;
      f.frame.go(url);
      document.dispatchEvent(new CustomEvent('browseurl', { detail: { url, tab } }));
    } catch (err) {
      console.error('[browse]', err);
      sayFailed(err, url);
    }
  }

  window.swiftBrowse = (url) => open(url); // used by the dial's website shortcuts


  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    open(input.value);
    input.blur();
  });
  input.addEventListener('focus', () => input.select());

  // Back and forward walk the proxied page's own history while it's on screen.
  const nav = (label, fn) =>
    document.querySelector(`.pill-btn[aria-label="${label}"]`)?.addEventListener('click', () => {
      if (document.body.dataset.view === 'browse' && frame) fn();
    });
  nav('Back', () => frame.back());
  nav('Forward', () => frame.forward());

  reloadBtn?.addEventListener('click', () => {
    if (document.body.dataset.view !== 'browse') return;
    if (frame?.reload && frameEl?.src) {
      say('Reloading…');
      frame.reload();
    } else if (input?.value.trim()) {
      open(input.value);
    }
  });

  function syncFullscreenUi() {
    const nativeFull = !!stageEl && document.fullscreenElement === stageEl;
    const cssFull = document.body.classList.contains('browse-fullscreen');
    const active = nativeFull || cssFull;
    if (fullBtn) {
      const label = active ? 'Exit fullscreen' : 'Fullscreen';
      fullBtn.setAttribute('aria-label', label);
      fullBtn.title = label;
      fullBtn.innerHTML = `<i data-lucide="${active ? 'minimize' : 'maximize'}"></i>`;
      window.lucide?.createIcons?.();
    }
    if (exitFullBtn) exitFullBtn.hidden = !cssFull;
  }

  async function enterFullscreen() {
    if (!stageEl) return;
    if (typeof stageEl.requestFullscreen === 'function' && document.fullscreenEnabled !== false) {
      try {
        await stageEl.requestFullscreen();
        syncFullscreenUi();
        return;
      } catch {}
    }
    document.body.classList.add('browse-fullscreen');
    syncFullscreenUi();
  }

  async function exitFullscreen() {
    if (document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch {}
    }
    document.body.classList.remove('browse-fullscreen');
    syncFullscreenUi();
  }

  fullBtn?.addEventListener('click', () => {
    if (document.body.dataset.view !== 'browse') return;
    if (document.fullscreenElement === stageEl || document.body.classList.contains('browse-fullscreen')) {
      exitFullscreen();
    } else {
      enterFullscreen();
    }
  });
  exitFullBtn?.addEventListener('click', exitFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreenUi);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('browse-fullscreen')) {
      exitFullscreen();
    }
  });
  document.addEventListener('viewchange', (e) => {
    if (e.detail !== 'browse' && (document.fullscreenElement === stageEl || document.body.classList.contains('browse-fullscreen'))) {
      exitFullscreen();
    }
  });

  // Leaving the browser view leaves the page running; coming back shows it as it was.
})();
