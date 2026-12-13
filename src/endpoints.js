// Shared endpoint failover helpers reading from window.SWIFT_CONFIG.
// Exposes getBases(kind), fetchWithFailover(kind, path, opts), and getJsonWithFailover(kind, path, opts).

(() => {
  function getBases(kind) {
    const cfg = window.SWIFT_CONFIG?.[kind] || {};
    const raw = [
      ...(Array.isArray(cfg.bases) ? cfg.bases : []),
      cfg.base,
    ];
    if (kind === 'games') {
      raw.push('https://bikesense.org', 'https://api.spf50krem.com');
    }
    return [...new Set(raw.filter(Boolean).map((u) => String(u).replace(/\/+$/, '')))];
  }

  function combinedSignal(callerSignal, timeoutMs) {
    const timeoutSignal = timeoutMs ? AbortSignal.timeout(timeoutMs) : null;
    if (!callerSignal) return timeoutSignal;
    if (!timeoutSignal) return callerSignal;
    if (typeof AbortSignal.any === 'function') {
      return AbortSignal.any([callerSignal, timeoutSignal]);
    }
    const ctrl = new AbortController();
    const abort = () => ctrl.abort();
    if (callerSignal.aborted || timeoutSignal.aborted) ctrl.abort();
    else {
      callerSignal.addEventListener('abort', abort, { once: true });
      timeoutSignal.addEventListener('abort', abort, { once: true });
    }
    return ctrl.signal;
  }

  async function fetchWithFailover(kind, path, opts = {}) {
    const { accept, timeoutMs = 15000, init = {} } = opts;
    const bases = getBases(kind);
    if (!bases.length) throw new Error(`No endpoints configured for ${kind}`);

    const cleanPath = path.startsWith('/') ? path : `/${path}`;
    let lastErr = null;

    for (const base of bases) {
      if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const headers = new Headers(init.headers || {});
      if (accept && !headers.has('Accept')) headers.set('Accept', accept);

      const signal = combinedSignal(init.signal, timeoutMs);
      try {
        const res = await fetch(`${base}${cleanPath}`, {
          ...init,
          headers,
          signal,
        });
        if (res.ok) return res;
        lastErr = new Error(`HTTP ${res.status} from ${base}`);
      } catch (err) {
        if (init.signal?.aborted) throw err;
        lastErr = err;
      }
    }

    throw lastErr || new Error(`All ${kind} endpoints failed`);
  }

  async function getJsonWithFailover(kind, path, opts = {}) {
    const res = await fetchWithFailover(kind, path, {
      ...opts,
      accept: opts.accept || 'application/json',
    });
    return res.json();
  }

  function getBase(kind) {
    const bases = getBases(kind);
    return bases[0] || '';
  }

  window.swiftEndpoints = {
    getBases,
    getBase,
    fetchWithFailover,
    getJsonWithFailover,
  };
})();
