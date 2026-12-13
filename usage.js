// AI token meter: counts prompt + completion tokens per user per UTC day, stored in data/ai-usage.json.
//
// Who is "a user": the browser sends its Supabase access token in X-Swift-Auth; we ask Supabase who
// it belongs to (cached for a minute), so a name can't be faked. No token = counted against the IP.
// Token numbers come from the model's own `usage` block; if the provider sends none we estimate
// (about 4 characters per token) and mark the count as estimated.

const fs = require('fs');
const path = require('path');

const FILE = process.env.AI_USAGE_FILE || path.join(__dirname, 'data', 'ai-usage.json');
const KEEP_DAYS = 35;
const SWIFT_API = (process.env.SWIFT_API || 'https://api.nicherealty.org/api').replace(/\/+$/, '');
const SUPABASE_URL = (process.env.SUPABASE_URL || 'https://lmaaybzwpkwvylshxhqb.supabase.co').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_ANON_KEY || 'sb_publishable_dSV4Uk8EEkiVqkIIYOsD-g_B39tP3hy';
// Daily caps per person (reset 00:00 UTC). swift+ members have none unless set. 0 = no cap.
const envNum = (name, dflt) => (process.env[name] === undefined || process.env[name] === '' ? dflt : Number(process.env[name]) || 0);
const LIMITS = {
  free: { tokens: envNum('AI_DAILY_TOKEN_LIMIT', 100000), requests: envNum('AI_DAILY_REQUEST_LIMIT', 40) },
  plus: { tokens: envNum('AI_PLUS_TOKEN_LIMIT', 0), requests: envNum('AI_PLUS_REQUEST_LIMIT', 0) }, // swift+ is sold as unlimited AI
};

let data = {};
try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { data = {}; }
let dirty = false;

const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);

function flush() {
  if (!dirty) return;
  dirty = false;
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, FILE);
  } catch (e) { console.error('[usage] could not save:', e.message); dirty = true; }
}
setInterval(flush, 5000).unref();
process.on('exit', flush);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { flush(); process.exit(0); });

function prune() {
  const cutoff = dayKey(new Date(Date.now() - KEEP_DAYS * 864e5));
  for (const d of Object.keys(data)) if (d < cutoff) delete data[d];
}

// The swift API on this machine forwards AI requests from the static links and says who the visitor is.
function clientIp(req) {
  const peer = req.socket?.remoteAddress || '';
  const fwd = String(req.get('x-swift-client-ip') || '').trim();
  if (fwd && /^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/.test(peer)) return fwd;
  return req.ip || peer || 'unknown';
}
const authCache = new Map(); // token -> { at, id }
const names = new Map();     // 'a:<id>' -> swift username, for the AI log
async function userKey(req) {
  const token = String(req.get('x-swift-auth') || '').trim();
  if (/^[a-f0-9]{64}$/.test(token)) { // a swift account session
    const hit = authCache.get(token);
    if (hit && Date.now() - hit.at < 60000) return hit.id;
    try {
      const r = await fetch(`${SWIFT_API}/me`, { headers: { 'X-Swift-Session': token }, signal: AbortSignal.timeout(6000) });
      if (r.ok) {
        const me = (await r.json())?.user; const id = me?.id;
        if (id) { if (authCache.size > 2000) authCache.clear(); authCache.set(token, { at: Date.now(), id: `a:${id}` }); names.set(`a:${id}`, me.username || ''); return `a:${id}`; }
      }
    } catch { /* unreachable: fall back to the IP */ }
  } else if (token) {
    const hit = authCache.get(token);
    if (hit && Date.now() - hit.at < 60000) return hit.id;
    try {
      const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(6000),
      });
      if (r.ok) {
        const u = await r.json();
        if (u?.id) {
          if (authCache.size > 2000) authCache.clear();
          authCache.set(token, { at: Date.now(), id: `u:${u.id}` });
          return `u:${u.id}`;
        }
      }
    } catch { /* Supabase unreachable: fall back to the IP */ }
  }
  return `ip:${clientIp(req)}`;
}

// Who sent this, for the AI log: their IP always, and their account when signed in.
async function who(req) {
  const key = await userKey(req);
  const ip = clientIp(req);
  if (key.startsWith('ip:')) return { ip, user: null };
  return { ip, user: { key, id: key.slice(2), username: names.get(key) || null, kind: key.startsWith('a:') ? 'swift' : 'supabase' } };
}

// Staff (Admin and above): only they can read the AI log. Asked of the swift API, cached for a minute.
const staffCache = new Map();
async function isStaff(req) {
  const token = String(req.get('x-swift-auth') || req.get('x-swift-session') || '').trim();
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const hit = staffCache.get(token);
  if (hit && Date.now() - hit.at < 60000) return hit.staff;
  try {
    const r = await fetch(`${SWIFT_API}/plus/me`, { headers: { 'X-Swift-Session': token }, signal: AbortSignal.timeout(6000) });
    const staff = r.ok && !!(await r.json())?.staff;
    if (staffCache.size > 500) staffCache.clear();
    staffCache.set(token, { at: Date.now(), staff });
    return staff;
  } catch { return false; }
}

// swift+ (VIP): the swift+ role, a swift+ grant, or staff. Asked of the swift API with the account
// session token, cached for a minute. Supabase logins and guests are never VIP.
const plusCache = new Map(); // token -> { at, plus }
async function isPlus(req) {
  const token = String(req.get('x-swift-auth') || '').trim();
  if (!/^[a-f0-9]{64}$/.test(token)) return false;
  const hit = plusCache.get(token);
  if (hit && Date.now() - hit.at < 60000) return hit.plus;
  try {
    const r = await fetch(`${SWIFT_API}/plus/me`, { headers: { 'X-Swift-Session': token }, signal: AbortSignal.timeout(6000) });
    if (!r.ok) return false;
    const plus = !!(await r.json())?.plus;
    if (plusCache.size > 2000) plusCache.clear();
    plusCache.set(token, { at: Date.now(), plus });
    return plus;
  } catch { return false; }
}

function entry(day, key) {
  if (!data[day]) { data[day] = {}; prune(); }
  return (data[day][key] ||= { prompt: 0, completion: 0, requests: 0, estimated: 0 });
}

function record(key, { prompt = 0, completion = 0, estimated = false }) {
  const e = entry(dayKey(), key);
  e.prompt += prompt; e.completion += completion; e.requests += 1;
  if (estimated) e.estimated += 1;
  dirty = true;
}

function summary(key, plus = false) {
  const today = data[dayKey()]?.[key] || { prompt: 0, completion: 0, requests: 0, estimated: 0 };
  const month = dayKey().slice(0, 7);
  let m = 0;
  for (const [d, users] of Object.entries(data)) if (d.startsWith(month) && users[key]) m += users[key].prompt + users[key].completion;
  const L = plus ? LIMITS.plus : LIMITS.free;
  const total = today.prompt + today.completion;
  return {
    today: { prompt: today.prompt, completion: today.completion, total, requests: today.requests, estimated: today.estimated > 0 },
    month: m,
    plus: !!plus,
    limit: L.tokens || null,
    requestLimit: L.requests || null,
    remaining: L.tokens ? Math.max(0, L.tokens - total) : null,
    requestsLeft: L.requests ? Math.max(0, L.requests - today.requests) : null,
  };
}

// null when they can still ask; otherwise which cap they hit.
function overLimit(key, plus = false) {
  const u = summary(key, plus);
  if (u.requestLimit && u.today.requests >= u.requestLimit) return 'requests';
  if (u.limit && u.today.total >= u.limit) return 'tokens';
  return null;
}
const estimate = (text) => Math.ceil(String(text || '').length / 4);
const promptEstimate = (messages) => estimate(JSON.stringify(messages)) ;

// Reads SSE bytes as they pass through and keeps the usage block plus the reply text.
function sseTap() {
  let buf = '', usage = null, text = '';
  return {
    push(chunk) {
      buf += chunk.toString('utf8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim(); buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue;
        const p = line.slice(5).trim(); if (!p || p === '[DONE]') continue;
        try {
          const f = JSON.parse(p);
          if (f.usage && (f.usage.total_tokens || f.usage.prompt_tokens)) usage = f.usage;
          const piece = f.choices?.[0]?.delta?.content; if (typeof piece === 'string') text += piece;
        } catch { /* partial or non-JSON frame */ }
      }
    },
    text: () => text,
    result(messages) {
      if (usage) return { prompt: usage.prompt_tokens || 0, completion: usage.completion_tokens || Math.max(0, (usage.total_tokens || 0) - (usage.prompt_tokens || 0)), estimated: false };
      return { prompt: promptEstimate(messages), completion: estimate(text), estimated: true };
    },
  };
}

module.exports = { userKey, who, isStaff, clientIp, isPlus, record, summary, overLimit, sseTap, estimate, promptEstimate, flush };
