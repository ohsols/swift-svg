// AI log: every AI message — when, from which IP and account, the model asked for and the model that
// answered, what they said and what the AI replied, and the tokens. One JSON line per message in
// data/ai-log/YYYY-MM-DD.jsonl (UTC days), kept for AI_LOG_DAYS days (default 30). Staff read it in Admin.

const fs = require('fs');
const path = require('path');

const DIR = process.env.AI_LOG_DIR || path.join(__dirname, 'data', 'ai-log');
const KEEP_DAYS = Number(process.env.AI_LOG_DAYS) || 30;
const MAX_TEXT = 20000; // characters kept of each prompt and reply
const OFF = process.env.AI_LOG === 'off';

const dayKey = (d = new Date()) => d.toISOString().slice(0, 10);
const fileFor = (day) => path.join(DIR, `${day}.jsonl`);
const cut = (s) => { s = String(s ?? ''); return s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + ' …[cut]' : s; };

// The text of a chat message: plain string, or the text parts of a multi-part one.
function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === 'string' ? p : p?.type === 'text' ? p.text : p?.type ? `[${p.type}]` : '')).filter(Boolean).join('\n');
  return '';
}

let pruned = '';
function prune() {
  const today = dayKey(); if (pruned === today) return; pruned = today;
  const cutoff = dayKey(new Date(Date.now() - KEEP_DAYS * 864e5));
  try { for (const f of fs.readdirSync(DIR)) if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && f.slice(0, 10) < cutoff) fs.unlinkSync(path.join(DIR, f)); } catch {}
}

let seq = 0;
// e: { ip, user: { key, id, username } | null, asked, model, messages, reply, tokens, status, error, ms }
function write(e) {
  if (OFF) return;
  const msgs = Array.isArray(e.messages) ? e.messages : [];
  const lastUser = [...msgs].reverse().find((m) => m?.role === 'user');
  const row = {
    id: `${Date.now().toString(36)}${(seq++ % 1296).toString(36).padStart(2, '0')}`,
    at: Date.now(),
    ip: e.ip || '',
    user: e.user || null,
    asked: e.asked || '',
    model: e.model || '',
    prompt: cut(textOf(lastUser?.content)),
    turns: msgs.filter((m) => m?.role === 'user').length,       // how far into the conversation this was
    system: cut(textOf(msgs.find((m) => m?.role === 'system')?.content)).slice(0, 2000),
    reply: cut(e.reply),
    tokens: e.tokens || null,
    status: e.status || 'ok',
    error: e.error ? String(e.error).slice(0, 500) : undefined,
    ms: e.ms,
  };
  try {
    fs.mkdirSync(DIR, { recursive: true }); prune();
    fs.appendFile(fileFor(dayKey()), JSON.stringify(row) + '\n', (err) => { if (err) console.error('[ai-log] could not write:', err.message); });
  } catch (err) { console.error('[ai-log] could not write:', err.message); }
}

// The days that have a log, newest first.
function days() {
  try { return fs.readdirSync(DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)).map((f) => f.slice(0, 10)).sort().reverse(); } catch { return []; }
}

// One day's entries, newest first, filtered by a search (name, IP, model or words in the prompt/reply).
function read({ day = dayKey(), q = '', limit = 100, before = '' } = {}) {
  let rows = [];
  try {
    for (const line of fs.readFileSync(fileFor(day), 'utf8').split('\n')) { if (!line) continue; try { rows.push(JSON.parse(line)); } catch {} }
  } catch {}
  rows.reverse();
  const needle = String(q || '').trim().toLowerCase();
  if (needle) rows = rows.filter((r) => [r.ip, r.user?.username, r.user?.key, r.model, r.asked, r.prompt, r.reply].some((v) => String(v || '').toLowerCase().includes(needle)));
  const total = rows.length;
  if (before) { const i = rows.findIndex((r) => r.id === before); if (i >= 0) rows = rows.slice(i + 1); }
  const lim = Math.max(1, Math.min(500, Number(limit) || 100));
  const page = rows.slice(0, lim);
  return { day, days: days(), total, entries: page, more: rows.length > lim ? page[page.length - 1].id : null };
}

module.exports = { write, read, days, textOf, enabled: !OFF };
