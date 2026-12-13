// Movies view: loads https://shuttletv.pk/ inside swift+'s Scramjet proxy frame.
// Leaving the view tears the frame down so video/audio doesn't keep playing behind another page.

(() => {
  const MOVIES_URL = window.SWIFT_CONFIG?.movies?.url || 'https://shuttletv.pk/';

  const addressEl = document.querySelector('.urlbar input');
  const stageEl = document.getElementById('movies-stage');
  const noteEl = document.getElementById('movies-note');
  const noteTextEl = document.getElementById('movies-note-text');
  const retryBtn = document.getElementById('movies-retry');
  const reloadBtn = document.getElementById('nav-reload');
  const fullBtn = document.getElementById('movies-full');
  const exitFullBtn = document.getElementById('movies-exit-full');

  if (!stageEl) return;

  let frameEl = null;
  let proxyFrame = null;
  let revealTimer = null;
  let sessionId = 0;

  function say(text, showRetry = false) {
    if (noteTextEl) noteTextEl.textContent = text;
    if (retryBtn) retryBtn.hidden = !showRetry;
    if (noteEl) noteEl.hidden = !text;
  }

  function reveal() {
    clearTimeout(revealTimer);
    frameEl?.classList.add('ready');
    say('');
  }

  function destroyFrame() {
    clearTimeout(revealTimer);
    if (frameEl) {
      frameEl.src = 'about:blank';
      frameEl.remove();
      frameEl = null;
    }
    proxyFrame = null;
  }

  // ---------- what they're watching (for their profile) ----------
  // The movie site runs in a proxied frame on swift's own origin, so its page title and address can be read.
  // Watch pages are /watch/<id> (movies) and /watch/<id>?s=1&e=2 (shows); their titles are
  // "Avengers: Doomsday - ShuttleTV" and "Signal S1E1 - ShuttleTV".
  let actTimer = 0, lastAct = '';
  function realUrl(href) {
    const at = href.indexOf('/~/sj/');
    if (at < 0) return '';
    try { return (decodeURIComponent(href.slice(at + 6)).match(/https?:\/\/.*/i) || [''])[0]; } catch { return ''; }
  }
  function tellActivity(a) {
    const key = `${a.name}|${a.details}`;
    if (key === lastAct) return;
    lastAct = key;
    window.dispatchEvent(new CustomEvent('swift:activity', { detail: { kind: 'watching', ...a } }));
  }
  function checkActivity() {
    let doc, url;
    try { doc = frameEl?.contentDocument; url = new URL(realUrl(frameEl.contentWindow.location.href)); } catch { return; }
    if (!doc || !url) return;
    const title = (doc.title || '').replace(/\s*[-–|]\s*ShuttleTV\s*$/i, '').trim();
    if (!url.pathname.startsWith('/watch/')) {
      tellActivity({ name: 'Movies', details: 'Browsing movies' });
      return;
    }
    if (!title || /^(loading\b|shuttletv)/i.test(title)) return; // the watch page is still loading its title
    const ep = title.match(/^(.*?)\s+S(\d+)\s*E(\d+)$/i);
    if (ep) tellActivity({ name: ep[1], details: `Season ${ep[2]}, Episode ${ep[3]}` });
    else tellActivity({ name: title, details: 'Movie' });
  }

  async function start() {
    const mySession = ++sessionId;
    lastAct = '';
    tellActivity({ name: 'Movies', details: 'Browsing movies' });
    clearInterval(actTimer); actTimer = setInterval(() => { if (mySession === sessionId) checkActivity(); }, 4000);
    if (addressEl) addressEl.value = 'swift://movies';

    destroyFrame();
    say('Connecting…', false);

    const frame = document.createElement('iframe');
    frame.className = 'movies-frame';
    frame.title = 'Movies';
    frame.allowFullscreen = true;
    frame.setAttribute('allow', 'fullscreen *; autoplay; clipboard-write; encrypted-media; picture-in-picture');
    frame.setAttribute(
      'sandbox',
      'allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-downloads allow-presentation'
    );
    frame.addEventListener('load', () => {
      if (mySession === sessionId && frame.src && frame.src !== 'about:blank') {
        reveal();
      }
    });

    stageEl.prepend(frame);
    frameEl = frame;

    try {
      if (typeof window.swiftCreateProxyFrame !== 'function') {
        throw new Error('Browser proxy is unavailable.');
      }
      const pf = await window.swiftCreateProxyFrame(frame);
      if (mySession !== sessionId) return;
      if (!pf || typeof pf.go !== 'function') {
        throw new Error('Could not initialize proxy frame.');
      }
      proxyFrame = pf;
      revealTimer = setTimeout(() => {
        if (mySession === sessionId) reveal();
      }, 9000);
      pf.go(MOVIES_URL);
    } catch (err) {
      if (mySession !== sessionId) return;
      console.error('[movies]', err);
      destroyFrame();
      say(`Couldn't load Movies: ${err.message || 'Connection failed'}`, true);
    }
  }

  function stop() {
    sessionId++;
    clearInterval(actTimer);
    exitFullscreen();
    destroyFrame();
    say('');
  }

  function syncFullscreenUi() {
    const nativeFull = !!stageEl && document.fullscreenElement === stageEl;
    const cssFull = document.body.classList.contains('movies-fullscreen');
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
    document.body.classList.add('movies-fullscreen');
    syncFullscreenUi();
  }

  async function exitFullscreen() {
    if (document.fullscreenElement === stageEl) {
      try { await document.exitFullscreen(); } catch {}
    }
    document.body.classList.remove('movies-fullscreen');
    syncFullscreenUi();
  }

  const nav = (label, fn) =>
    document.querySelector(`.pill-btn[aria-label="${label}"]`)?.addEventListener('click', () => {
      if (document.body.dataset.view === 'movies' && proxyFrame) fn();
    });
  nav('Back', () => proxyFrame.back?.());
  nav('Forward', () => proxyFrame.forward?.());

  retryBtn?.addEventListener('click', start);
  reloadBtn?.addEventListener('click', () => {
    if (document.body.dataset.view !== 'movies') return;
    if (proxyFrame?.reload) {
      say('Reloading…', false);
      clearTimeout(revealTimer);
      revealTimer = setTimeout(reveal, 7000);
      proxyFrame.reload();
    } else {
      start();
    }
  });

  fullBtn?.addEventListener('click', () => {
    if (document.body.dataset.view !== 'movies') return;
    if (document.fullscreenElement === stageEl || document.body.classList.contains('movies-fullscreen')) {
      exitFullscreen();
    } else {
      enterFullscreen();
    }
  });
  exitFullBtn?.addEventListener('click', exitFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreenUi);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('movies-fullscreen')) {
      exitFullscreen();
    }
  });

  document.addEventListener('viewchange', (e) => (e.detail === 'movies' ? start() : stop()));
})();
