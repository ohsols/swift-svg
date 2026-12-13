// AI view: talks to the OpenAI-compatible /api/ai backend proxy (backed by Emis AI).
// Supports both SSE streaming and standard JSON chat completion responses, plus /models discovery.

(() => {
  const cfg = () => window.SWIFT_CONFIG?.ai || {};
  const baseUrl = () => (cfg().baseUrl || '/api/ai').replace(/\/+$/, '');
  const MODEL_KEY = 'swift-ai-model';

  const $ = (id) => document.getElementById(id);
  const log = $('ai-log');
  const empty = $('ai-empty');
  const form = $('ai-form');
  const box = $('ai-text');
  const sendBtn = $('ai-send');
  const stopBtn = $('ai-stop');
  const rawModelEl = $('ai-model');
  let currentModelValue = '';
  let modelOptions = [];
  let lockedModels = new Set(); // swift+ only, for someone who isn't swift+
  let freeModel = 'gpt-oss-20b';
  let changeListeners = [];
  let dropdownOpen = false;

  const triggerBtn = document.createElement('button');
  triggerBtn.type = 'button';
  triggerBtn.className = 'ai-model-trigger';

  const menuEl = document.createElement('div');
  menuEl.className = 'ai-model-menu';

  if (rawModelEl) {
    rawModelEl.className = 'ai-model-dropdown';
    rawModelEl.replaceChildren(triggerBtn, menuEl);
  }

  function makeIcon(name) {
    const i = document.createElement('i');
    i.setAttribute('data-lucide', name);
    return i;
  }

  function renderDropdown() {
    const icon1 = makeIcon('sparkles');
    const span = document.createElement('span');
    span.textContent = currentModelValue || 'Select model';
    const icon2 = makeIcon('chevron-down');
    triggerBtn.replaceChildren(icon1, span, icon2);
    try { window.lucide?.createIcons?.(); } catch {}

    renderMenu();
  }

  // 270+ models: search box on top, grouped by family, scrolls.
  const FAMILIES = [
    ['GPT', /gpt|chatgpt|\bo3\b|openai/i], ['Claude', /claude/i], ['Gemini', /gemini/i], ['DeepSeek', /deepseek|\bds\//i],
    ['Qwen', /qwen|qwq/i], ['Llama', /llama/i], ['Gemma', /gemma/i], ['GLM', /glm/i], ['Kimi', /kimi/i],
    ['Mistral', /mistral|codestral/i], ['Nemotron', /nemotron/i], ['Command', /command|aya/i], ['MiniMax', /minimax/i],
  ];
  const familyOf = (id) => (FAMILIES.find(([, re]) => re.test(id)) || ['Other'])[0];
  const findEl = document.createElement('input');
  findEl.type = 'search';
  findEl.className = 'ai-model-find';
  findEl.placeholder = 'Search models';
  findEl.autocomplete = 'off';
  findEl.spellcheck = false;
  const listEl = document.createElement('div');
  listEl.className = 'ai-model-list';
  menuEl.replaceChildren(findEl, listEl);
  menuEl.addEventListener('click', (e) => e.stopPropagation());

  function pick(id) {
    if (lockedModels.has(id)) {
      closeDropdown();
      setError(`${id} is for swift+ members \u2014 everyone can use ${freeModel}.`);
      return;
    }
    setError('');
    currentModelValue = id;
    saveModel(id);
    closeDropdown();
    renderDropdown();
    dispatchChange();
  }

  function renderMenu() {
    const q = findEl.value.trim().toLowerCase();
    const shown = q ? modelOptions.filter((id) => id.toLowerCase().includes(q)) : modelOptions;
    const open = shown.filter((id) => !lockedModels.has(id));
    let groups = new Map([...FAMILIES.map(([n]) => [n, []]), ['Other', []]]);
    const out = [];
    if (lockedModels.size && open.length) { // not swift+: what they can use goes on top
      groups = new Map([['Free', open], ...groups]);
    }
    shown.forEach((id) => { if (!(lockedModels.size && open.includes(id))) groups.get(familyOf(id)).push(id); });
    for (const [name, ids] of groups) {
      if (!ids.length) continue;
      const h = document.createElement('div');
      h.className = 'ai-model-group';
      h.textContent = `${name} · ${ids.length}`;
      out.push(h);
      for (const id of ids) {
        const btn = document.createElement('button');
        btn.type = 'button';
        const locked = lockedModels.has(id);
        btn.className = 'ai-model-option' + (id === currentModelValue ? ' selected' : '') + (locked ? ' locked' : '');
        btn.dataset.id = id;
        const labelSpan = document.createElement('span');
        labelSpan.textContent = id;
        btn.append(labelSpan);
        if (locked) {
          const tag = document.createElement('em');
          tag.className = 'ai-plus-tag';
          tag.textContent = 'swift+';
          btn.title = 'swift+ only';
          btn.append(tag);
        } else if (id === currentModelValue) btn.append(makeIcon('check'));
        btn.addEventListener('click', (e) => { e.stopPropagation(); pick(id); });
        out.push(btn);
      }
    }
    if (!out.length) {
      const none = document.createElement('div');
      none.className = 'ai-model-none';
      none.textContent = modelOptions.length ? `No models match “${findEl.value.trim()}”` : 'No models yet';
      out.push(none);
    }
    listEl.replaceChildren(...out);
    try { window.lucide?.createIcons?.(); } catch {}
  }

  findEl.addEventListener('input', renderMenu);
  findEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = listEl.querySelector('.ai-model-option:not(.locked)');
      if (first) pick(first.dataset.id);
    }
  });

  function openDropdown() {
    dropdownOpen = true;
    rawModelEl?.classList.add('open');
    findEl.value = '';
    renderMenu();
    listEl.querySelector('.selected')?.scrollIntoView({ block: 'center' });
    setTimeout(() => findEl.focus(), 0);
  }
  function closeDropdown() {
    dropdownOpen = false;
    rawModelEl?.classList.remove('open');
  }

  triggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (dropdownOpen) closeDropdown();
    else openDropdown();
  });

  document.addEventListener('click', (e) => {
    if (dropdownOpen && !rawModelEl?.contains(e.target)) {
      closeDropdown();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && dropdownOpen) closeDropdown();
  });

  function dispatchChange() {
    const ev = new Event('change');
    changeListeners.forEach(cb => cb(ev));
  }

  const modelSelect = {
    get value() { return currentModelValue; },
    set value(v) {
      currentModelValue = v;
      saveModel(v);
      renderDropdown();
    },
    addEventListener(type, cb) {
      if (type === 'change') changeListeners.push(cb);
    },
    replaceChildren(...nodes) {
      modelOptions = nodes.map(n => n.value || n.textContent).filter(Boolean);
      if (!currentModelValue || !modelOptions.includes(currentModelValue)) {
        currentModelValue = savedModel() || modelOptions[0] || '';
      }
      renderDropdown();
    }
  };

  const errEl = $('ai-error');

  let history = [];       // {role, content}
  let abort = null;       // set while a reply is streaming
  let modelsLoaded = false;

  // ---- token counter: the server meters every reply; we show today's total ----
  const fmtN = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'k' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
  async function authHeaders() {
    const t = await window.swiftAuthToken?.();
    return t ? { 'X-Swift-Auth': t } : {};
  }
  const meter = (id, text, frac) => {
    const t = $(id); if (t) t.textContent = text;
    const bar = $(id + '-bar'); if (bar) bar.style.width = `${Math.max(0, Math.min(1, frac || 0)) * 100}%`;
  };
  function resetText() {
    const now = new Date();
    const mins = Math.ceil((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1) - now) / 60000);
    return `Resets in ${Math.floor(mins / 60)}h ${mins % 60}m`;
  }
  function showUsage(u) {
    if (!u?.today) return;
    const t = u.today;
    const lim = u.limit || 0, rlim = u.requestLimit || 0;
    const K = (n) => fmtN(n).toUpperCase();
    meter('ai-m-req', rlim ? `${t.requests} / ${rlim}` : String(t.requests), rlim ? t.requests / rlim : 0);
    meter('ai-m-tok', `${t.estimated && t.total ? '~' : ''}${K(t.total)}${lim ? ' / ' + K(lim) : ''}`, lim ? t.total / lim : 0);
    const frac = Math.max(lim ? t.total / lim : 0, rlim ? t.requests / rlim : 0);
    const pct = Math.min(100, Math.round(frac * 100));
    meter('ai-m-pct', lim || rlim ? `${pct}%` : 'No limit', pct / 100);
    $('ai-meter')?.classList.toggle('is-full', pct >= 100);
    const r = $('ai-m-reset'); if (r) r.textContent = resetText();
    const m = $('ai-meter');
    if (m) m.title = `Today: ${t.prompt.toLocaleString()} in + ${t.completion.toLocaleString()} out across ${t.requests} request${t.requests === 1 ? '' : 's'}. This month: ${u.month.toLocaleString()} tokens.${t.estimated ? ' Some counts are estimates.' : ''}`;
  }
  async function loadUsage() {
    try {
      const res = await fetch(`${baseUrl()}/usage`, { headers: await authHeaders(), signal: AbortSignal.timeout(8000) });
      if (res.ok) showUsage(await res.json());
    } catch { /* counter just stays hidden */ }
  }

  function savedModel() {
    try { return localStorage.getItem(MODEL_KEY) || ''; } catch { return ''; }
  }

  function saveModel(id) {
    try { localStorage.setItem(MODEL_KEY, id); } catch { /* storage blocked */ }
  }

  function populateModels(list, preferred) {
    if (!modelSelect) return;
    const fallback = Array.isArray(cfg().models) && cfg().models.length
      ? cfg().models
      : [cfg().model || 'gpt-oss-20b'];
    const ids = [...new Set((list && list.length ? list : fallback).filter(Boolean))];
    const current = modelSelect.value || savedModel() || preferred || cfg().model || ids[0];
    modelSelect.replaceChildren(
      ...ids.map((id) => Object.assign(document.createElement('option'), { value: id, textContent: id }))
    );
    if (ids.includes(current)) modelSelect.value = current;
    else if (ids[0]) modelSelect.value = ids[0];
  }

  function selectedModel() {
    return modelSelect?.value || savedModel() || cfg().model || 'gpt-oss-20b';
  }

  async function loadModels() {
    if (!modelsLoaded) populateModels(null, cfg().model);
    try {
      const res = await fetch(`${baseUrl()}/models`, {
        headers: { ...(cfg().apiKey ? { Authorization: `Bearer ${cfg().apiKey}` } : {}), ...(await authHeaders()) },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      const rawList = Array.isArray(data)
        ? data
        : Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.models)
        ? data.models
        : [];
      const ids = rawList
        .map((m) => (typeof m === 'string' ? m : m?.id || m?.name || m?.model))
        .filter(Boolean);
      if (ids.length) {
        if (data?.freeModel) freeModel = data.freeModel;
        lockedModels = new Set(rawList.filter((m) => m && m.locked).map((m) => m.id));
        populateModels(ids, data?.defaultModel || cfg().model);
        if (lockedModels.has(currentModelValue)) modelSelect.value = ids.includes(freeModel) ? freeModel : ids.find((id) => !lockedModels.has(id)) || freeModel;
        else renderDropdown();
        modelsLoaded = true;
      }
    } catch {
      // Keep fallback models when /models is temporarily unavailable.
    }
  }

  modelSelect?.addEventListener('change', () => saveModel(modelSelect.value));

  // ---------- text → DOM (never innerHTML) ----------
  // Supports what assistants actually use: ``` code blocks, `inline code`, **bold**, paragraphs.

  function inline(text) {
    const frag = document.createDocumentFragment();
    const parts = text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g);
    for (const p of parts) {
      if (!p) continue;
      if (p.startsWith('`') && p.endsWith('`') && p.length > 2) {
        frag.append(Object.assign(document.createElement('code'), { textContent: p.slice(1, -1) }));
      } else if (p.startsWith('**') && p.endsWith('**') && p.length > 4) {
        frag.append(Object.assign(document.createElement('strong'), { textContent: p.slice(2, -2) }));
      } else frag.append(p);
    }
    return frag;
  }

  function render(el, text) {
    const frag = document.createDocumentFragment();
    text.split(/```/).forEach((chunk, i) => {
      if (i % 2 === 1) { // inside a fence; the first line may be the language
        const code = chunk.replace(/^[\w+-]*\n/, '').replace(/\n$/, '');
        const pre = document.createElement('pre');
        pre.append(Object.assign(document.createElement('code'), { textContent: code }));
        frag.append(pre);
      } else {
        for (const para of chunk.split(/\n{2,}/)) {
          if (!para.trim()) continue;
          const p = document.createElement('p');
          para.split('\n').forEach((line, n) => { if (n) p.append(document.createElement('br')); p.append(inline(line)); });
          frag.append(p);
        }
      }
    });
    el.replaceChildren(frag);
  }

  // ---------- saved chats (this browser only) ----------
  const CHATS_KEY = 'swift-ai-chats';
  const chatsEl = $('ai-chats');
  const findChatsEl = $('ai-find');
  const titleEl = $('ai-title');
  let chats = [];
  let currentId = null;
  try { chats = JSON.parse(localStorage.getItem(CHATS_KEY) || '[]'); if (!Array.isArray(chats)) chats = []; } catch { chats = []; }
  function saveChats() {
    chats.sort((a, b) => b.at - a.at);
    chats = chats.slice(0, 60);
    for (;;) { // quota: drop the oldest until it fits
      try { localStorage.setItem(CHATS_KEY, JSON.stringify(chats)); break; } catch { if (!chats.length || !chats.pop()) break; }
    }
  }
  const current = () => chats.find((c) => c.id === currentId) || null;
  function renderChats() {
    if (!chatsEl) return;
    const q = (findChatsEl?.value || '').trim().toLowerCase();
    const list = chats.filter((c) => !q || c.title.toLowerCase().includes(q) || c.messages.some((m) => String(m.content).toLowerCase().includes(q)));
    chatsEl.replaceChildren(...list.map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ai-chat' + (c.id === currentId ? ' active' : '');
      const t = document.createElement('span');
      t.textContent = c.title;
      b.append(makeIcon('message-square'), t);
      b.title = c.title;
      b.addEventListener('click', () => openChat(c.id));
      return b;
    }));
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'ai-chats-none';
      p.textContent = q ? 'No chats match.' : 'No chats yet.';
      chatsEl.append(p);
    }
    if (titleEl) titleEl.textContent = current()?.title || 'New chat';
    try { window.lucide?.createIcons?.(); } catch {}
  }
  function showHistory() {
    log.querySelectorAll('.am').forEach((n) => n.remove());
    for (const m of history) render(bubble(m.role), m.content);
    empty.hidden = history.length > 0;
    stickToEnd();
  }
  const leave = () => { if (abort) { abort.switched = true; abort.abort(); } }; // a reply in flight is dropped, not saved elsewhere
  function openChat(id) {
    leave();
    const c = chats.find((x) => x.id === id);
    if (!c) return;
    currentId = id;
    history = c.messages.map((m) => ({ ...m }));
    setError('');
    showHistory();
    renderChats();
    $('ai-shell')?.classList.remove('side-open');
    box.focus();
  }
  function newChat() {
    leave();
    currentId = null;
    history = [];
    setError('');
    showHistory();
    renderChats();
    $('ai-shell')?.classList.remove('side-open');
    box.focus();
  }
  function storeTurn() { // after each finished reply
    let c = current();
    if (!c) {
      const first = history.find((m) => m.role === 'user')?.content || 'New chat';
      c = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), title: first.replace(/\s+/g, ' ').trim().slice(0, 48) || 'New chat', at: 0, messages: [] };
      chats.unshift(c);
      currentId = c.id;
    }
    c.messages = history.map((m) => ({ role: m.role, content: m.content }));
    c.at = Date.now();
    saveChats();
    renderChats();
  }
  findChatsEl?.addEventListener('input', renderChats);
  $('ai-del')?.addEventListener('click', () => {
    if (!currentId) { newChat(); return; }
    chats = chats.filter((c) => c.id !== currentId);
    saveChats();
    newChat();
  });
  $('ai-side-toggle')?.addEventListener('click', () => $('ai-shell')?.classList.toggle('side-open'));

  // ---------- chat ----------

  function bubble(role) {
    const el = document.createElement('div');
    el.className = `am am-${role}`;
    const body = document.createElement('div');
    body.className = 'am-body';
    el.append(body);
    log.append(el);
    return body;
  }
  const stickToEnd = () => { log.scrollTop = log.scrollHeight; };
  // the plain line people see; the raw reason sits in the tooltip for whoever's fixing it
  const setError = (text, detail) => { errEl.textContent = text || ''; errEl.hidden = !text; errEl.title = detail && detail !== text ? detail : ''; };

  // Turn whatever went wrong into one short line that says what happened and what to do.
  function friendlyError(status, raw, code) {
    const m = String(raw || '').toLowerCase();
    const own = !!cfg().apiKey;
    if (code === 'token_limit' || code === 'plus_only') return raw;
    if (/not configured/.test(m)) return 'AI isn\u2019t set up on the server yet \u2014 check back later.';
    if (/failed to fetch|networkerror|load failed|network request/.test(m)) return 'Couldn\u2019t reach the AI \u2014 check your connection and try again.';
    if (status === 401 || status === 403 || /api key|apikey|unauthori[sz]ed|invalid.*key|key.*invalid|authentication|incorrect.*key/.test(m)) {
      return own ? 'Your AI key isn\u2019t working \u2014 check it in Settings.' : 'The AI key isn\u2019t working right now \u2014 try again later.';
    }
    if (status === 402 || /quota|credit|billing|insufficient|balance|payment/.test(m)) return 'The AI is out of credits \u2014 try again later.';
    if (status === 429 || /rate.?limit|too many requests/.test(m)) return 'Too many messages at once \u2014 wait a few seconds and try again.';
    if (/context.?length|too long|maximum context|too many tokens|reduce the length/.test(m) || status === 413) return 'This chat got too long \u2014 start a new one.';
    if (/content.?filter|safety|moderation|policy|flagged|refus/.test(m)) return 'The AI won\u2019t answer that \u2014 try rephrasing it.';
    if ((status === 404 || status === 405) && !m) return 'AI isn\u2019t available on this link \u2014 try it on the main swift site.';
    if (status === 404 || /model.*(not found|does not exist|unavailable|not available)|no such model|unknown model/.test(m)) return 'That model isn\u2019t available \u2014 pick a different one.';
    if (status === 504 || /timed? ?out|timeout/.test(m)) return 'The AI took too long \u2014 try again.';
    if (status === 503 || /maintenance|overloaded|unavailable|capacity/.test(m)) return 'The AI is down right now \u2014 try again in a bit.';
    if (/empty reply|no content/.test(m)) return 'No response \u2014 try rephrasing that.';
    if (/stopped early|interrupted|cut off/.test(m)) return 'The reply got cut off \u2014 try again.';
    if (status >= 500) return 'The AI ran into a problem \u2014 try again.';
    if (status === 400) return 'The AI couldn\u2019t read that message \u2014 try rephrasing it.';
    return 'Something went wrong \u2014 try again.';
  }
  function aiError(status, raw, code) {
    const e = new Error(raw || `status ${status}`);
    e.friendly = friendlyError(status, raw, code);
    e.detail = raw ? `${status ? status + ': ' : ''}${raw}` : (status ? `status ${status}` : '');
    return e;
  }

  function setBusy(on) { sendBtn.hidden = on; stopBtn.hidden = !on; window.dispatchEvent(new CustomEvent('swift:ai', { detail: { busy: on } })); }

  const sync = () => {};

  async function send(text) {
    setError('');
    empty.hidden = true;
    history.push({ role: 'user', content: text });
    const mine = bubble('user');
    render(mine, text);
    const out = bubble('assistant');
    out.classList.add('is-waiting');
    stickToEnd();

    abort = new AbortController();
    const ctrl = abort;
    setBusy(true);
    let reply = '';
    try {
      const c = cfg();
      const messages = (c.system ? [{ role: 'system', content: c.system }] : []).concat(history);
      const headers = { 'Content-Type': 'application/json' };
      if (c.apiKey) headers.Authorization = `Bearer ${c.apiKey}`;
      Object.assign(headers, await authHeaders());
      const res = await fetch(`${baseUrl()}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: selectedModel(), messages, stream: true }),
        signal: abort.signal,
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        if (data.usage) showUsage(data.usage);
        throw aiError(res.status, data.error?.message || data.message || '', data.error?.code || '');
      }

      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('application/json')) {
        const data = await res.json();
        if (data.error) throw aiError(0, data.error.message || '', data.error.code || '');
        reply = data.choices?.[0]?.message?.content || '';
        if (reply) {
          out.classList.remove('is-waiting');
          render(out, reply);
          stickToEnd();
        }
      } else {
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          let nl;
          while ((nl = buf.indexOf('\n')) >= 0) {
            const line = buf.slice(0, nl).trim();
            buf = buf.slice(nl + 1);
            if (!line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') continue;
            let frame;
            try { frame = JSON.parse(payload); } catch { continue; }
            if (frame.error) throw aiError(0, frame.error.message || 'stopped early', frame.error.code || '');
            const piece = frame.choices?.[0]?.delta?.content;
            if (piece) {
              reply += piece;
              out.classList.remove('is-waiting');
              render(out, reply);
              stickToEnd();
            }
          }
        }
      }
      if (reply) {
        history.push({ role: 'assistant', content: reply });
        storeTurn();
        if (!modelsLoaded) loadModels();
      }
      else throw aiError(0, 'empty reply');
    } catch (err) {
      if (err.name === 'AbortError') {
        if (reply && !ctrl.switched) { history.push({ role: 'assistant', content: reply }); storeTurn(); } // keep the part they saw
      } else {
        setError(err.friendly || friendlyError(0, err.message), err.detail ?? err.message);
        if (!reply) { out.parentElement.remove(); mine.parentElement.remove(); history.pop(); box.value = text; } // let them resend
        sync();
      }
    } finally {
      out.classList.remove('is-waiting');
      abort = null;
      setBusy(false);
      setTimeout(loadUsage, 600); // the server records the count as the reply finishes
      box.focus();
    }
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = box.value.trim();
    if (!text || abort) return;
    box.value = '';
    box.style.height = '';
    send(text);
  });
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); }
  });
  box.addEventListener('input', () => {
    box.style.height = 'auto';
    box.style.height = Math.min(box.scrollHeight, 160) + 'px';
  });
  stopBtn.addEventListener('click', () => abort?.abort());

  $('ai-new').addEventListener('click', newChat);

  populateModels(null, cfg().model);
  renderChats();

  document.addEventListener('viewchange', (e) => {
    if (e.detail !== 'ai') return;
    sync();
    loadModels();
    loadUsage();
    setTimeout(() => box.focus(), 50);
  });
})();
