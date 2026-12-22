const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const express = require('express');
const usage = require('./usage');
const ailog = require('./ailog');
const spotify = require('./spotify');
const notFound = require('./server/notfound');
const aifilter = require('./server/aifilter');

const SERVER_TRUST_PROXY = process.env.TRUST_PROXY;

// Load local .env into process.env without overriding existing environment vars.
(() => {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const rawLine of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
})();

const app = express();
if (SERVER_TRUST_PROXY) app.set('trust proxy', SERVER_TRUST_PROXY === 'true' ? true : (Number(SERVER_TRUST_PROXY) || SERVER_TRUST_PROXY));
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

const EMIS_BASE_URL = (process.env.EMIS_BASE_URL || 'https://emis.zxs-is-very.cool/v1').replace(/\/+$/, '');
const EMIS_API_KEY = process.env.EMIS_API_KEY || '';
const EMIS_DEFAULT_MODEL = process.env.EMIS_MODEL || 'gpt-oss-20b';
// Everyone gets this model; every other model is swift+ (VIP) only.
const FREE_MODEL = process.env.AI_FREE_MODEL || 'gpt-oss-20b';
// If a model fails (gone, down, erroring, timing out), the reply comes from the next GPT model that works.
// These go first; after them, every other GPT model the providers list right now.
const isGpt = (id) => /(^|[-_])(chat)?gpt([-_.]|$)/i.test(String(id).split('/').pop().split(':')[0]) && !/image|audio|realtime|transcribe|tts|codex/i.test(id);
const BACKUP_MODELS = (process.env.AI_BACKUP_MODELS || 'gpt-oss-120b,gpt-5.4-mini,gpt-6-luna,oai-gpt-4o-mini,oai-gpt-4.1-mini')
  .split(',').map((m) => m.trim()).filter((m) => m && isGpt(m));
const deadUntil = new Map(); // model -> time it's worth trying again after failing
let lastGood = '';           // the GPT model that answered most recently: the first one to switch to
const AI_TRY_MS = 15000;     // how long one model gets to start answering
const AI_TOTAL_MS = 75000;   // how long to keep switching before giving up (Cloudflare cuts off at 100s)

// AI providers (OpenAI-compatible). Keys live only in .env on the server (swift-setkey sets them).
// A provider without a key is skipped. Models are routed to the provider that listed them; a model
// both list shows as "phoenix/<id>" for Phoenix Grove.
const AI_PROVIDERS = [
  { id: 'emis', name: 'Emis AI', base: EMIS_BASE_URL, key: EMIS_API_KEY, fallbackModels: [] },
  {
    id: 'phoenix', name: 'Phoenix Grove',
    base: (process.env.PHOENIX_BASE_URL || 'https://api.pgsgrove.com/v1').replace(/\/+$/, ''),
    key: process.env.PHOENIX_API_KEY || '',
    fallbackModels: ['deepseek-v4-flash-0731', 'glm-5.3-flash'], // if its /models can't be read
  },
].filter((p) => p.key);
// Models that can't hold a chat (embeddings, OCR, speech/translate-only) or are made to dodge safety rules.
const SKIP_MODEL = /voyage-|riva-translate|glm-ocr|embed|whisper|tts|jailbreak|uncensored|psychotic/i;
const modelRoute = new Map(); // model id shown to the page -> { provider, upstreamId }
let routesAt = 0;             // when the lists were last read
function providerFor(model) {
  const m = typeof model === 'string' ? model.trim() : '';
  if (m && modelRoute.has(m)) return modelRoute.get(m);
  for (const p of AI_PROVIDERS) if (m.startsWith(p.id + '/')) return { provider: p, upstreamId: m.slice(p.id.length + 1) };
  const p = AI_PROVIDERS[0];
  return p ? { provider: p, upstreamId: m || (p.id === 'emis' ? EMIS_DEFAULT_MODEL : p.fallbackModels[0]) } : null;
}
// Ask every provider for its models and remember which one each belongs to.
async function refreshRoutes() {
  const lists = await Promise.all(AI_PROVIDERS.map(listModels));
  const seen = new Set(); const data = [];
  if (!lists.some((l) => l.ids.length)) return { data, lists }; // couldn't read any list: keep the routes we had
  routesAt = Date.now();
  modelRoute.clear();
  AI_PROVIDERS.forEach((p, i) => {
    for (const id of lists[i].ids) {
      const shown = seen.has(id) ? `${p.id}/${id}` : id;
      seen.add(shown);
      modelRoute.set(shown, { provider: p, upstreamId: id });
      data.push({ id: shown, object: 'model', owned_by: p.name });
    }
  });
  return { data, lists };
}
async function listModels(p) {
  try {
    const r = await fetch(`${p.base}/models`, { headers: { Authorization: `Bearer ${p.key}`, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    const text = await r.text();
    if (isHtmlPayload(r.headers.get('content-type'), text)) throw new Error(`${p.name} is down for maintenance`);
    if (!r.ok) throw new Error(`${p.name} answered ${r.status}`);
    const d = JSON.parse(text);
    const ids = (Array.isArray(d) ? d : d.data || []).map((m) => (typeof m === 'string' ? m : m?.id)).filter((id) => id && !SKIP_MODEL.test(id));
    if (!ids.length) throw new Error(`${p.name} listed no models`);
    return { ids, ok: true };
  } catch (err) {
    return p.fallbackModels.length ? { ids: p.fallbackModels, ok: true } : { ids: [], ok: false, error: err?.message || String(err) };
  }
}

function isHtmlPayload(contentType, snippet) {
  const ct = String(contentType || '').toLowerCase();
  const text = String(snippet || '').trimStart().toLowerCase();
  return ct.includes('text/html') || text.startsWith('<!doctype') || text.startsWith('<html');
}

app.use((req, res, next) => {
  if (
    req.path === '/server.js' ||
    req.path === '/package.json' ||
    req.path === '/package-lock.json' ||
    req.path === '/usage.js' ||
    req.path === '/ailog.js' ||
    req.path === '/spotify.js' ||
    req.path.startsWith('/src/') ||
    req.path.startsWith('/build/') ||
    req.path.startsWith('/data/') ||
    req.path.startsWith('/.git') ||
    req.path.startsWith('/.env') ||
    req.path.startsWith('/server/') ||
    req.path.endsWith('.sql') ||
    req.path === '/bun.lock'
  ) {
    return notFound(req, res);
  }
  if (req.path === '/sw.js') {
    res.setHeader('Service-Worker-Allowed', '/');
  }
  next();
});

// Music import: the songs of a public Spotify playlist or album. ?url=<spotify link>
app.get('/api/spotify', async (req, res) => {
  try {
    const d = await spotify.read(req.query.url);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ...d, full: !!(process.env.SPOTIFY_ID && process.env.SPOTIFY_SECRET) });
  } catch (e) {
    res.status(e.status || 500).json({ error: { message: e.status ? e.message : 'Couldn\'t read that playlist.' } });
  }
});

app.post('/api/spotify/songs', express.json({ limit: '64kb' }), async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  if (!ids.length || ids.length > 100) return res.status(400).json({ error: { message: 'Send 1 to 100 song ids.' } });
  res.json({ tracks: await spotify.songs(ids) });
});

app.get('/api/ai/models', async (req, res) => {
  if (!AI_PROVIDERS.length) {
    return res.status(503).json({ error: { message: 'AI API key is not configured on the server.' } });
  }
  const { data, lists } = await refreshRoutes();
  if (!data.length) {
    return res.status(503).json({ error: { message: lists.map((l) => l.error).filter(Boolean).join(' / ') || 'AI is unavailable.' }, defaultModel: EMIS_DEFAULT_MODEL });
  }
  const plus = await usage.isPlus(req);
  const defaultModel = !plus ? FREE_MODEL : modelRoute.has(EMIS_DEFAULT_MODEL) ? EMIS_DEFAULT_MODEL : data[0].id;
  res.setHeader('Cache-Control', 'no-store');
  return res.json({ object: 'list', data: data.map((m) => ({ ...m, locked: !plus && m.id !== FREE_MODEL })), defaultModel, plus, freeModel: FREE_MODEL });
});

app.get('/api/ai/usage', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const [key, plus] = await Promise.all([usage.userKey(req), usage.isPlus(req)]);
  res.json(usage.summary(key, plus));
});

// The AI log, for staff (Admin and above) only: ?day=YYYY-MM-DD&q=search&limit=100&before=<id>
app.get('/api/ai/logs', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!(await usage.isStaff(req))) return res.status(403).json({ error: { message: 'Only staff can read the AI log.' } });
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.day || '')) ? String(req.query.day) : undefined;
  res.json({ enabled: ailog.enabled, ...ailog.read({ day, q: req.query.q, limit: req.query.limit, before: req.query.before }) });
});

app.post('/api/ai/chat/completions', express.json({ limit: '1mb' }), async (req, res) => {
  if (!AI_PROVIDERS.length) {
    return res.status(503).json({ error: { message: 'AI API key is not configured on the server.' } });
  }
  const { messages, model, stream } = req.body || {};
  if (!Array.isArray(messages) || messages.length === 0) {
    return res.status(400).json({ error: { message: 'messages array is required.' } });
  }

  const wanted = typeof model === 'string' && model.trim() ? model.trim() : FREE_MODEL;
  const plus = await usage.isPlus(req);
  if (wanted !== FREE_MODEL && !plus) {
    return res.status(403).json({ error: { message: `${wanted} is for swift+ members. Everyone can use ${FREE_MODEL}.`, code: 'plus_only' }, freeModel: FREE_MODEL });
  }
  const meterKey = await usage.userKey(req);
  const sender = await usage.who(req);   // for the AI log
  const started = Date.now();
  const logIt = (x) => ailog.write({ ...sender, asked: wanted, messages, ms: Date.now() - started, ...x });
  const hit = usage.overLimit(meterKey, plus);
  if (hit) {
    const what = hit === 'requests' ? 'messages' : 'tokens';
    const more = plus ? '' : ' swift+ members have no limit.';
    logIt({ status: 'limit', error: `daily ${what} limit` });
    return res.status(429).json({ error: { message: `You've used today's AI ${what}. They reset at 00:00 UTC.${more}`, code: 'token_limit' }, usage: usage.summary(meterKey, plus) });
  }
  const flagged = aifilter.check(messages);
  if (flagged) {
    logIt({ status: 'blocked', error: `filter: ${flagged.cat}` });
    return res.status(400).json({ error: { message: aifilter.MESSAGE[flagged.cat], code: 'blocked' } });
  }
  let counted = false, usedModel = '', replyText = () => '', stopped = false;
  const count = (r) => {
    if (counted) return; counted = true; usage.record(meterKey, r);
    logIt({ model: usedModel, reply: replyText(), tokens: { prompt: r.prompt, completion: r.completion, estimated: !!r.estimated }, status: stopped ? 'stopped' : 'ok' });
  };

  const controller = new AbortController();
  let timeout = null;
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', onClose);

  // Know what the providers have right now: wait for it after a restart, otherwise refresh in the background.
  if (!modelRoute.size) await refreshRoutes().catch(() => {});
  else if (Date.now() - routesAt > 600000) { routesAt = Date.now(); refreshRoutes().catch(() => {}); }
  // The model asked for first, then GPT models until one answers; ones that failed lately go last.
  const now = Date.now();
  const known = (m) => !modelRoute.size || modelRoute.has(m);
  const order = [...new Set([wanted, lastGood, FREE_MODEL, ...BACKUP_MODELS, ...[...modelRoute.keys()].filter(isGpt)])].filter((m) => m && known(m));
  if (!order.length) order.push(wanted);
  const tries = [...order.filter((m) => !(deadUntil.get(m) > now)), ...order.filter((m) => deadUntil.get(m) > now)];
  let route = providerFor(wanted);
  let P = route.provider;
  try {
    let upstream, reader, ct, firstBytes, lastErr = null, theirs = false;
    for (const m of tries) {
      if (controller.signal.aborted || Date.now() - now > AI_TOTAL_MS) break;
      route = providerFor(m); P = route.provider;
      const one = new AbortController();
      const stop = () => one.abort();
      controller.signal.addEventListener('abort', stop, { once: true });
      clearTimeout(timeout); timeout = setTimeout(stop, stream === false ? AI_TRY_MS * 3 : AI_TRY_MS); // not streamed: the whole reply has to finish in time
      try {
        const up = await fetch(`${P.base}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${P.key}` },
          body: JSON.stringify({
            model: route.upstreamId,
            messages: [{ role: 'system', content: aifilter.SYSTEM }, ...messages],
            stream: stream !== false,
            ...(stream !== false ? { stream_options: { include_usage: true } } : {}),
          }),
          signal: one.signal,
        });
        const c = up.headers.get('content-type') || '';
        if (!up.body) throw Object.assign(new Error(`Empty response from ${P.name}.`), { status: up.status || 502 });
        // Read until real words arrive, so maintenance pages, errors sent mid-stream and empty replies
        // are caught (and another model tried) even when the status says 200.
        const rd = up.body.getReader();
        const got = []; let first = { done: false }, seen = '';
        while (!first.done && seen.length < 262144) {
          first = await rd.read();
          if (first.value) { got.push(Buffer.from(first.value)); seen += got[got.length - 1].toString('utf8'); }
          if (!up.ok || stream === false) continue;
          if (/"(content|reasoning_content|reasoning|refusal)"\s*:\s*"[^"]/.test(seen) || /"error"\s*:\s*["{]/.test(seen) || isHtmlPayload(c, seen)) break;
        }
        const fb = Buffer.concat(got);
        const head = seen;
        const words = /"(content|reasoning_content|reasoning|refusal)"\s*:\s*("[^"]|\[)/.test(head) || /content_filter/.test(head);
        if (isHtmlPayload(c, head)) { rd.cancel().catch(() => {}); throw Object.assign(new Error(`${P.name} is currently down for maintenance. Please try again later.`), { status: 503 }); }
        if (!up.ok || (first.done && !fb.length) || (!words && first.done) || (!words && /"error"\s*:\s*["{]/.test(head))) {
          const rest = [fb];
          if (!first.done) while (true) { const { value, done } = await rd.read(); if (done) break; if (value) rest.push(Buffer.from(value)); }
          const text = Buffer.concat(rest).toString('utf8');
          let body = null; for (const line of [text, ...text.split('\n')]) { try { const j = JSON.parse(line.replace(/^data:\s*/, '')); if (j?.error) { body = j; break; } } catch {} }
          throw Object.assign(new Error(body?.error?.message || (up.ok ? 'Empty reply.' : text.slice(0, 300)) || `AI service answered ${up.status}.`), { status: up.ok ? 502 : up.status, body });
        }
        deadUntil.delete(m); usedModel = m; if (isGpt(m)) lastGood = m;
        upstream = up; reader = rd; ct = c; firstBytes = fb;
        controller.signal.removeEventListener('abort', stop);
        break;
      } catch (err) {
        controller.signal.removeEventListener('abort', stop);
        if (controller.signal.aborted) throw err; // the person left or pressed Stop
        if (err?.status === 400 && m === wanted && tries.length > 1 && /context|too long|token/i.test(err.message)) { lastErr = err; theirs = true; break; } // their message is the problem, not the model
        if (/content.?filter|content.?policy|moderation|flagged/i.test(err?.message || '')) { lastErr = err; theirs = true; break; } // blocked for what it says: don't shop it around
        one.abort(); // let go of the failed connection
        lastErr = err;
        // a model that's gone stays gone for a while; anything else may be back in a couple of minutes
        deadUntil.set(m, Date.now() + (err?.status === 404 || /not found|does not exist|no such model|unknown model|not available/i.test(err?.message || '') ? 1800000 : 120000));
        if (lastGood === m) lastGood = '';
        console.warn(`[ai] ${m} failed (${err?.name === 'AbortError' ? 'timed out' : err?.message}); trying the next model`);
      }
    }
    clearTimeout(timeout);
    if (!upstream) {
      if (controller.signal.aborted) { logIt({ status: 'stopped', error: 'left before an answer' }); if (!res.writableEnded) res.end(); return; }
      logIt({ status: 'error', error: lastErr?.name === 'AbortError' ? 'timed out' : lastErr?.message || 'unavailable' });
      if (theirs) return res.status(400).json({ error: { message: lastErr.message } });
      return res.status(503).json({ error: { message: 'The AI is down right now.', code: 'all_down' } });
    }
    res.setHeader('X-Swift-Model', usedModel);

    res.status(upstream.status);
    res.setHeader('Content-Type', ct || (stream !== false ? 'text/event-stream; charset=utf-8' : 'application/json'));
    if ((ct || '').includes('text/event-stream') || stream !== false) {
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-Accel-Buffering', 'no');
    }

    async function* chunks() {
      if (firstBytes.length) yield firstBytes;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value) yield Buffer.from(value);
      }
    }

    const isSse = (ct || '').includes('text/event-stream') || stream !== false;
    const tap = usage.sseTap();
    const raw = [];
    replyText = () => {
      if (isSse) return tap.text();
      try { return ailog.textOf(JSON.parse(Buffer.concat(raw).toString('utf8')).choices?.[0]?.message?.content); } catch { return ''; }
    };
    async function* metered() {
      for await (const b of chunks()) {
        if (isSse) tap.push(b); else raw.push(b);
        yield b;
      }
    }
    const nodeStream = Readable.from(metered());
    nodeStream.on('error', () => {
      count(tap.result(messages));
      if (!res.headersSent) res.status(502).end();
      else res.end();
    });
    nodeStream.on('end', () => {
      if (isSse) return count(tap.result(messages));
      try {
        const j = JSON.parse(Buffer.concat(raw).toString('utf8'));
        const u = j.usage;
        if (u) return count({ prompt: u.prompt_tokens || 0, completion: u.completion_tokens || 0, estimated: false });
        count({ prompt: usage.promptEstimate(messages), completion: usage.estimate(j.choices?.[0]?.message?.content), estimated: true });
      } catch { count({ prompt: usage.promptEstimate(messages), completion: 0, estimated: true }); }
    });
    // The user pressed Stop: the model still produced tokens up to there, so count what passed.
    res.on('close', () => { if (isSse && !res.writableFinished) { stopped = true; count(tap.result(messages)); } });
    nodeStream.pipe(res);
  } catch (err) {
    if (err?.name === 'AbortError') {
      if (!res.headersSent && !res.writableEnded) {
        return res.status(504).json({ error: { message: 'AI request timed out.' } });
      }
      if (!res.writableEnded) res.end();
      return;
    }
    if (!res.headersSent) {
      return res.status(502).json({ error: { message: err?.message || `Failed to reach ${P.name}.` } });
    }
    res.end();
  } finally {
    clearTimeout(timeout);
    res.off('close', onClose);
  }
});

// Game lists, fetched here so the browser only talks to swift (like Achroma's /games/v1/providers/<name>).
// The page reads X-Games-Base to turn the list's relative image and game links into full addresses.
const GAMES_UPSTREAMS = (process.env.GAMES_UPSTREAMS || 'https://bikesense.org,https://wisp.chillz0ne.dev')
  .split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean);
const gamesCache = new Map(); // provider -> { at, base, body }
const GAMES_CACHE_MS = 10 * 60 * 1000;
app.get('/games/v1/providers/:name', async (req, res) => {
  const name = String(req.params.name || '');
  if (!/^[a-z0-9_-]{1,40}$/i.test(name)) return res.status(400).json({ error: 'Bad provider name.' });
  const send = (hit) => {
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('X-Games-Base', hit.base);
    res.type('application/json').send(hit.body);
  };
  const cached = gamesCache.get(name);
  if (cached && Date.now() - cached.at < GAMES_CACHE_MS) return send(cached);
  for (const base of GAMES_UPSTREAMS) {
    try {
      const r = await fetch(`${base}/games/v1/providers/${name}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) continue;
      const body = await r.text();
      JSON.parse(body); // only pass on a real list
      const hit = { at: Date.now(), base, body };
      if (gamesCache.size > 100) gamesCache.clear();
      gamesCache.set(name, hit);
      return send(hit);
    } catch { /* try the next one */ }
  }
  if (cached) return send(cached); // stale beats nothing
  res.status(502).json({ error: "Couldn't reach the games server." });
});

app.use(express.static(path.join(__dirname), {
  extensions: ['html'],
}));

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// Anything else: a 404 page (the admin-looking paths get the joke one).
app.use(notFound);

app.listen(PORT, HOST, () => {
  console.log(`swift listening on http://${HOST}:${PORT}`);
});
