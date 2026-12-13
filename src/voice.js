// Voice channels and DM calls: a WebRTC mesh signalled through the swift server's /voice API.
// Join -> peers + ICE servers; /voice/events (server-sent events, read with fetch so the
// session header can ride along) delivers `state` (who is where, who is being rung) and
// `signal` (offer/answer/ICE). Everyone in a call connects directly to everyone else.
//
// The event stream stays open whenever you're signed in, so a friend's call rings anywhere on
// swift: a card in the bottom right (Decline / Accept). Inside the DM the call shows as a stage
// above the messages, laid out like Achroma's: round avatar tiles that light up green while that
// person talks, a red badge when they're muted, a timer, and round mute / deafen / leave controls.
// Incoming DM calls play a ringtone while ringing (with a special ringtone when an admin calls);
// while your own call rings you hear a soft two-note ringback.

(() => {
  const C = () => window.swiftChat;
  const $ = (id) => document.getElementById(id);
  const panel = $('cx-voice');
  const roster = $('cx-voice-people');
  const joinBtn = $('cx-voice-join');
  const muteBtn = $('cx-voice-mute');
  const deafBtn = $('cx-voice-deaf');
  const status = $('cx-voice-status');
  const callBtn = $('cx-call-btn');
  const clientId = (localStorage.getItem('swift-voice-client') || (() => { const c = crypto.randomUUID().replace(/-/g, '').slice(0, 20); localStorage.setItem('swift-voice-client', c); return c; })());
  const RING_MS = 45000;
  const RING_SRC = '/public/assets/aistudio/discord_christmas_2022_fa3c2cd8.mp3';
  const ADMIN_RING_SRC = '/public/assets/aistudio/discord_secret_9833a134.mp3';

  let shown = null, dmShown = null, dmMeta = null, joined = null, stream = null, ice = [], muted = false, deafened = false;
  let abort = null, state = { calls: [] }, skew = 0, collapsed = false, joining = false;
  const dismissed = new Set();   // "channel:started" rings you declined or closed in this tab
  const peers = new Map();       // user id -> { pc, audio, client }

  const ringAudio = new Audio(RING_SRC);
  ringAudio.loop = true;
  ringAudio.preload = 'auto';
  ringAudio.volume = 0.7;
  let ringActive = false, ringPendingPlay = false, ringSrc = RING_SRC;

  function isAdminUser(u) {
    if (!u) return false;
    const roles = [...(u.roles || []), ...(u.role ? [u.role] : [])];
    return roles.some((r) => {
      const name = String(r?.name || '').toLowerCase();
      return name === 'admin' || name === 'owner' || Number(r?.position || 0) >= 50 || (Number(r?.permissions || 0) & (2 | 8 | 16)) !== 0;
    });
  }
  function callerOf(c) {
    if (!c?.people?.length) return null;
    return (c.people.find((p) => p.user?.id === c.caller) || c.people[0])?.user || null;
  }
  function desiredRingSrc() {
    const incoming = state.calls.filter(ringsMe);
    if (!incoming.length) return null;
    const pick = window.swiftSettings?.get('ringtone') || 'christmas';   // Settings → Notifications
    if (pick === 'none') return null;
    if (incoming.some((c) => isAdminUser(callerOf(c)))) return ADMIN_RING_SRC;
    return pick === 'christmas' ? RING_SRC : 'synth:' + pick;
  }
  function tryPlayRing() {
    if (!ringActive) return;
    ringPendingPlay = false;
    const p = ringAudio.play();
    if (p && typeof p.catch === 'function') {
      p.catch(() => { if (ringActive) ringPendingPlay = true; });
    }
  }
  let synthRinging = false;
  function syncRing() {
    syncCallNote();
    const want = desiredRingSrc();
    if (want && want.startsWith('synth:')) {   // a Web Audio ringtone from sounds.js instead of the MP3
      if (ringActive) { ringActive = false; ringPendingPlay = false; ringAudio.pause(); }
      synthRinging = true; window.swiftSounds?.loop(want.slice(6)); return;
    }
    if (synthRinging) { synthRinging = false; window.swiftSounds?.stopLoop(); }
    const targetSrc = want;
    const on = !!targetSrc;
    if (on && targetSrc !== ringSrc) {
      ringAudio.pause();
      ringSrc = targetSrc;
      ringAudio.src = targetSrc;
      try { ringAudio.load?.(); } catch {}
      try { ringAudio.currentTime = 0; } catch {}
      ringPendingPlay = false;
      ringActive = true;
      tryPlayRing();
      return;
    }
    if (on === ringActive) {
      if (on && ringAudio.paused && !ringPendingPlay) tryPlayRing();
      return;
    }
    ringActive = on;
    if (on) {
      try { ringAudio.currentTime = 0; } catch {}
      tryPlayRing();
    } else {
      ringPendingPlay = false;
      ringAudio.pause();
      try { ringAudio.currentTime = 0; } catch {}
    }
  }
  let ringUnlocked = false;
  const unlockRing = () => {
    if (!ringActive && !ringUnlocked) {
      ringUnlocked = true;
      const prevMuted = ringAudio.muted;
      ringAudio.muted = true;
      const p = ringAudio.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (!ringActive) {
            ringAudio.pause();
            try { ringAudio.currentTime = 0; } catch {}
          }
          ringAudio.muted = prevMuted;
        }).catch(() => {
          ringAudio.muted = prevMuted;
          ringUnlocked = false;
        });
      } else {
        ringAudio.muted = prevMuted;
      }
    }
    if (ringActive && (ringPendingPlay || ringAudio.paused)) tryPlayRing();
  };
  document.addEventListener('pointerdown', unlockRing, true);
  document.addEventListener('keydown', unlockRing, true);

  const post = (path, body) => C().api(path, { method: 'POST', body: { client: clientId, ...body } });
  const meId = () => C()?.me?.id;
  const now = () => Date.now() + skew;
  const callOf = (ch) => state.calls.find((c) => c.channel === ch);
  const inCall = (c, uid = meId()) => !!c?.people.some((p) => p.user.id === uid);
  const otherOf = (ch) => { const m = /^dm-(\d+)-(\d+)$/.exec(ch || ''); if (!m) return null; return Number(m[1]) === meId() ? Number(m[2]) : Number(m[1]); };
  const ringKey = (c) => `${c.channel}:${c.started}`;
  const ringsMe = (c) => !!c?.dm && !c.answered && c.ringing?.includes(meId()) && !inCall(c) && now() - c.started < RING_MS && !dismissed.has(ringKey(c));
  const mmss = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
  const el = (...a) => C().el(...a);
  const ic = (n) => C().icon(n);
  const btn = (cls, icon, title, onClick, text) => {
    const b = el('button', cls); b.type = 'button'; if (title) { b.title = title; b.setAttribute('aria-label', title); }
    b.append(ic(icon)); if (text) b.append(el('span', '', text));
    b.addEventListener('click', onClick); return b;
  };

  // ---------- event stream ----------
  async function openEvents() {
    abort?.abort(); abort = new AbortController();
    const my = abort;
    try {
      const res = await fetch(`${C().base}/voice/events?client=${clientId}`, { headers: { 'X-Swift-Session': C().token }, signal: my.signal });
      if (res.status === 401) { abort = null; return; }
      const reader = res.body.getReader(), dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.indexOf('\n\n')) >= 0) { const chunk = buf.slice(0, i); buf = buf.slice(i + 2); handle(chunk); }
      }
    } catch { /* aborted or dropped */ }
    if (!my.signal.aborted && C()?.signedIn) setTimeout(() => { if (abort === my) openEvents(); }, 3000);
  }
  function handle(chunk) {
    let ev = 'message', data = '';
    for (const l of chunk.split('\n')) { if (l.startsWith('event:')) ev = l.slice(6).trim(); else if (l.startsWith('data:')) data += l.slice(5).trim(); }
    if (!data) return;
    let j; try { j = JSON.parse(data); } catch { return; }
    if (ev === 'state') { state = j; if (j.now) skew = j.now - Date.now(); onState(); } else if (ev === 'signal') onSignal(j);
  }
  // Keep the stream open while signed in (so calls can ring on any page), closed otherwise.
  setInterval(() => {
    const on = !!C()?.signedIn;
    if (on && !abort) openEvents();
    if (!on && abort) { abort.abort(); abort = null; if (joined) leave(); state = { calls: [] }; onState(); }
  }, 2000);

  // ---------- ringback (your own call is ringing) ----------
  // Two soft bells every 3s, made with Web Audio (no files). Incoming calls use the ringtone above.
  let backCtx = null, backTimer = null;
  function bell(ctx, freq, at, vol, len = 0.9) {
    const out = ctx.createGain(); out.gain.setValueAtTime(0.0001, at);
    out.gain.exponentialRampToValueAtTime(vol, at + 0.008); out.gain.exponentialRampToValueAtTime(0.0001, at + len);
    out.connect(ctx.destination);
    for (const [ratio, amp] of [[1, 1], [2.76, 0.32], [5.4, 0.12]]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = 'sine'; o.frequency.value = freq * ratio; g.gain.value = amp;
      o.connect(g).connect(out); o.start(at); o.stop(at + len + 0.05);
    }
  }
  function ringback() {
    try { backCtx = backCtx || new (window.AudioContext || window.webkitAudioContext)(); } catch { return; }
    if (backCtx.state === 'suspended') backCtx.resume().catch(() => {});
    const t = backCtx.currentTime + 0.05;
    bell(backCtx, 784, t, 0.035); bell(backCtx, 988, t + 0.22, 0.035);
  }
  function syncRingback() {
    const mine = joined && callOf(joined);
    const on = !!(mine?.dm && !mine.answered && mine.caller === meId() && now() - mine.started < RING_MS && !mine.declined?.includes(otherOf(joined)));
    if (on && !backTimer) { ringback(); backTimer = setInterval(ringback, 3000); }
    else if (!on && backTimer) { clearInterval(backTimer); backTimer = null; }
  }

  // Desktop notification for an incoming call while swift is in another tab or window.
  let callNote = null, callNoteKey = '';
  function syncCallNote() {
    const c = state.calls.find(ringsMe), key = c ? ringKey(c) : '';
    if (key !== callNoteKey) { callNote?.close(); callNote = null; callNoteKey = key; }
    if (!c || callNote || !document.hidden || !window.swiftSettings?.get('desktopNotify') || !('Notification' in window) || Notification.permission !== 'granted') return;
    const u = callerOf(c);
    try {
      callNote = new Notification(`${u ? C().nameOf(u) : 'Someone'} is calling you`, { body: 'Click to answer on swift.', tag: 'swift-call', requireInteraction: true, silent: true });
      callNote.onclick = () => { window.focus(); C().openAt({ channel: c.channel }); callNote?.close(); };
    } catch { /* notifications blocked */ }
  }

  function onState() {
    draw(); drawStage(); drawIncoming(); drawCallBtn(); checkMyCall(); syncRing(); syncRingback(); drawDock();
    document.dispatchEvent(new CustomEvent('swift:voice-state'));
  }

  // ---------- voice channel panel ----------
  function draw() {
    if (!shown) return;
    const call = callOf(shown.name);
    roster.replaceChildren();
    for (const p of call?.people || []) {
      const r = el('div', 'cx-vp'); r.dataset.user = p.user.id;
      r.append(C().avatar(p.user, 40), el('span', '', C().nameOf(p.user)));
      if (p.muted) r.append(ic('mic-off')); if (p.deafened) r.append(ic('headphone-off'));
      roster.append(r);
    }
    if (!call?.people?.length) roster.append(el('p', 'cx-empty center', 'Nobody is in here.'));
    const here = joined === shown.name;
    joinBtn.textContent = here ? 'Leave' : 'Join voice';
    muteBtn.hidden = deafBtn.hidden = !here;
    muteBtn.classList.toggle('on', muted); deafBtn.classList.toggle('on', deafened);
    C().refreshIcons();
  }

  // ---------- DM call stage ----------
  const stage = el('section', 'call-stage'); stage.id = 'cx-call'; stage.hidden = true;
  $('chat-messages')?.before(stage);

  function tile(user, { you, muted: m, deafened: d, waiting, ringing } = {}) {
    const t = el('div', 'call-tile' + (waiting ? ' waiting' : '') + (ringing ? ' ringing' : '')); t.dataset.user = user.id;
    const a = el('div', 'call-tile-avatar'); a.append(C().avatar(user, 84));
    if (m || d) { const b = el('span', 'call-tile-badge'); b.title = d ? 'Deafened' : 'Muted'; b.append(ic(d ? 'headphone-off' : 'mic-off')); a.append(b); }
    const n = el('div', 'call-tile-name'); n.append(el('span', '', C().nameOf(user))); if (you) n.append(el('span', 'call-tile-you', '(you)'));
    t.append(a, n);
    t.addEventListener('click', () => C().showProfile?.(user.id, t));
    return t;
  }
  function drawStage() {
    const ch = dmShown, c = ch && callOf(ch);
    if (!ch || !c || !c.people.length) { stage.hidden = true; stage.replaceChildren(); return; }
    stage.hidden = false; stage.classList.toggle('collapsed', collapsed);
    const mine = inCall(c);
    const head = el('div', 'call-stage-head');
    const title = el('div', 'call-stage-title'); title.append(el('span', 'call-live-dot'), el('span', '', c.answered ? 'In a call' : mine ? 'Calling…' : 'Incoming call'));
    const time = el('span', 'call-stage-time'); time.dataset.started = c.started || '';
    time.dataset.answered = c.answered ? '1' : '';
    const col = btn('call-stage-collapse', 'chevron-up', collapsed ? 'Show call' : 'Hide call', () => { collapsed = !collapsed; drawStage(); });
    head.append(title, time, col);

    const tiles = el('div', 'call-tiles');
    for (const p of c.people) tiles.append(tile(p.user, { you: p.user.id === meId(), muted: p.muted, deafened: p.deafened }));
    const other = otherOf(ch);
    if (!c.people.some((p) => p.user.id === other) && dmMeta?.user) {
      const ringing = c.ringing?.includes(other) && now() - c.started < RING_MS;
      tiles.append(tile(dmMeta.user, { waiting: true, ringing }));
    }

    stage.replaceChildren(head, tiles);
    if (mine) {
      const ctl = el('div', 'call-controls');
      ctl.append(
        btn('call-ctl' + (muted ? ' off' : ''), muted ? 'mic-off' : 'mic', muted ? 'Unmute' : 'Mute', toggleMute),
        btn('call-ctl' + (deafened ? ' off' : ''), deafened ? 'headphone-off' : 'headphones', deafened ? 'Undeafen' : 'Deafen', toggleDeaf),
        btn('call-ctl call-ctl-leave', 'phone-off', 'Leave call', () => leave()),
      );
      stage.append(ctl);
    } else if (ringsMe(c)) {
      const j = el('div', 'call-join call-join-ringing');
      const t = el('span', 'call-join-text'); t.append(el('strong', '', C().nameOf(c.people[0].user)), document.createTextNode(' is calling you'));
      j.append(t, btn('call-pill call-pill-decline', 'phone-off', 'Decline', () => decline(c), 'Decline'), btn('call-pill call-pill-accept', 'phone', 'Join', () => join(ch), 'Join'));
      stage.append(j);
    } else {
      const j = el('div', 'call-join'); j.append(btn('call-join-btn', 'phone', 'Join call', () => join(ch), 'Join call')); stage.append(j);
    }
    tickTime(); C().refreshIcons();
  }
  function tickTime() {
    const t = stage.querySelector('.call-stage-time'); if (!t) return;
    const c = callOf(dmShown);
    t.textContent = !c ? '' : c.answered ? mmss(now() - (c.answered_at || c.started)) : inCall(c) ? 'Ringing…' : '';
  }

  // ---------- incoming call card (any page) ----------
  const card = el('div', 'call-incoming'); card.hidden = true; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', 'Incoming call');
  document.body.append(card);
  let cardFor = '';
  function drawIncoming() {
    const viewingDM = (c) => dmShown === c.channel && document.body.dataset.view === 'chat';
    const c = state.calls.find((x) => ringsMe(x) && !viewingDM(x));
    if (!c) { card.hidden = true; cardFor = ''; return; }
    if (cardFor === ringKey(c) && !card.hidden) return;
    cardFor = ringKey(c);
    const caller = c.people[0].user;
    const av = el('div', 'call-incoming-avatar'); av.append(C().avatar(caller, 76));
    const tx = el('div', 'call-incoming-text'); tx.append(el('span', 'call-incoming-name', C().nameOf(caller)), el('span', 'call-incoming-sub', 'is calling you'));
    const acts = el('div', 'call-incoming-actions');
    acts.append(
      btn('call-round call-round-decline', 'phone-off', 'Decline', () => decline(c)),
      btn('call-round call-round-accept', 'phone', 'Accept', async () => { card.hidden = true; await C().openAt({ channel: c.channel }); join(c.channel); }),
    );
    card.replaceChildren(av, tx, acts); card.hidden = false; C().refreshIcons();
  }
  function decline(c) {
    dismissed.add(ringKey(c)); card.hidden = true;
    syncRing();
    post('/voice/decline', { channel: c.channel }).catch(() => {});
    drawStage(); drawIncoming();
  }

  // ---------- header call button ----------
  function drawCallBtn() {
    if (!callBtn) return;
    callBtn.hidden = !dmShown;
    if (!dmShown) return;
    const c = callOf(dmShown), here = joined === dmShown;
    callBtn.classList.toggle('joined', here);
    callBtn.classList.toggle('live', !here && !!c?.people.length);
    callBtn.title = here ? "You're in this call" : c?.people.length ? 'Join call' : 'Start a call';
  }
  callBtn?.addEventListener('click', () => { if (dmShown && joined !== dmShown) join(dmShown); });

  // Your own DM call: give up after 45s without an answer, stop when they decline or hang up.
  function checkMyCall() {
    const c = joined && callOf(joined);
    if (!c?.dm) return;
    const other = otherOf(joined), name = dmMeta?.user && otherOf(dmShown) === other ? C().nameOf(dmMeta.user) : 'They';
    if (!c.answered && c.declined?.includes(other)) { leave(); C().flash(`${name} declined the call.`); }
    else if (!c.answered && c.caller === meId() && now() - c.started > RING_MS) { leave(); C().flash('No answer.'); }
    else if (c.answered && c.people.length === 1) { leave(); C().flash('Call ended.'); }
  }
  setInterval(() => {
    if (!state.calls.length) { syncRing(); syncRingback(); return; }
    tickTime(); checkMyCall();
    if (!card.hidden || state.calls.some(ringsMe)) drawIncoming();
    const c = dmShown && callOf(dmShown);
    if (c && !c.answered) drawStage();   // ring animation / expiry
    syncRing(); syncRingback();
  }, 1000);

  // ---------- WebRTC ----------
  let actx = null, speakTimer = null;
  const meters = new Map(); // user id -> { an, buf }
  function meter(uid, ms) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const an = actx.createAnalyser(); an.fftSize = 512;
      actx.createMediaStreamSource(ms).connect(an);
      meters.set(uid, { an, buf: new Uint8Array(an.fftSize) });
    } catch { /* no Web Audio: no speaking rings */ }
  }
  function startSpeaking() {
    clearInterval(speakTimer);
    speakTimer = setInterval(() => {
      for (const [uid, m] of meters) {
        m.an.getByteTimeDomainData(m.buf);
        let sum = 0; for (const v of m.buf) { const x = (v - 128) / 128; sum += x * x; }
        const on = Math.sqrt(sum / m.buf.length) > 0.04 && !(uid === meId() && muted);
        document.querySelectorAll(`.call-tile[data-user="${uid}"], .cx-vp[data-user="${uid}"]`).forEach((t) => t.classList.toggle('speaking', on));
      }
    }, 150);
  }

  function makePeer(uid, theirClient, initiator) {
    peers.get(uid)?.pc.close();
    const pc = new RTCPeerConnection({ iceServers: ice });
    const audio = new Audio(); audio.autoplay = true; audio.muted = deafened;
    const p = { pc, audio, client: theirClient };
    peers.set(uid, p);
    stream?.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (e) => { audio.srcObject = e.streams[0]; audio.play().catch(() => {}); meter(uid, e.streams[0]); };
    pc.onicecandidate = (e) => { if (e.candidate) post('/voice/signal', { to: uid, data: { candidate: e.candidate } }).catch(() => {}); };
    pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) { audio.srcObject = null; meters.delete(uid); } };
    if (initiator) (async () => { const o = await pc.createOffer(); await pc.setLocalDescription(o); post('/voice/signal', { to: uid, data: { sdp: pc.localDescription } }).catch(() => {}); })();
    return p;
  }
  async function onSignal({ from, client, data }) {
    if (!joined) return;
    let p = peers.get(from);
    try {
      if (data.sdp) {
        if (data.sdp.type === 'offer') {
          p = makePeer(from, client, false);
          await p.pc.setRemoteDescription(data.sdp);
          const a = await p.pc.createAnswer(); await p.pc.setLocalDescription(a);
          await post('/voice/signal', { to: from, data: { sdp: p.pc.localDescription } });
        } else if (p) await p.pc.setRemoteDescription(data.sdp);
      } else if (data.candidate && p) await p.pc.addIceCandidate(data.candidate);
    } catch { /* stale signal */ }
  }

  async function join(ch) {
    if (!ch || joining) return;
    if (joined === ch) return;
    const existing = callOf(ch);
    if (existing && ringsMe(existing)) { dismissed.add(ringKey(existing)); syncRing(); }
    joining = true;
    const say = (t) => { if (shown?.name === ch) status.textContent = t; else if (t && t !== 'Connecting…') C().flash(t); };
    say('Connecting…');
    try {
      if (joined) await leave();
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch { say('Allow the microphone to join the call.'); return; }
      try {
        const d = await post('/voice/join', { channel: ch, muted, deafened });
        joined = ch; ice = d.ice || [];
        stream.getAudioTracks().forEach((t) => (t.enabled = !muted));
        meter(meId(), stream); startSpeaking();
        for (const p of d.peers || []) makePeer(p.id, p.client, true);   // newcomer offers to everyone already there
        if (shown?.name === ch) status.textContent = 'Connected';
        for (const c of state.calls) if (c.channel === ch) dismissed.add(ringKey(c));
        onState();
      } catch (e) { stream?.getTracks().forEach((t) => t.stop()); stream = null; say(e.message); }
    } finally { joining = false; }
  }
  async function leave() {
    if (!joined) return;
    const ch = joined; joined = null;
    peers.forEach((p) => { p.pc.close(); p.audio.srcObject = null; }); peers.clear();
    stream?.getTracks().forEach((t) => t.stop()); stream = null;
    clearInterval(speakTimer); meters.clear();
    document.querySelectorAll('.call-tile.speaking, .cx-vp.speaking').forEach((t) => t.classList.remove('speaking'));
    try { await post('/voice/leave', {}); } catch {}
    status.textContent = ''; onState(); return ch;
  }
  // ---------- the dock above your name: mute, deafen and leave while you're in a call ----------
  const dock = document.createElement('div'); dock.className = 'vc-dock'; dock.hidden = true;
  const dockBtn = (label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'vc-dock-btn'; b.setAttribute('aria-label', label); b.title = label; b.addEventListener('click', fn); dock.append(b); return b; };
  const dMic = dockBtn('Mute', () => toggleMute()), dDeaf = dockBtn('Deafen', () => toggleDeaf()), dLeave = dockBtn('Leave call', () => leave());
  dLeave.classList.add('leave');
  document.querySelector('.dc-user')?.before(dock);
  function drawDock() {
    dock.hidden = !joined; if (!joined) return;
    const set = (b, ic, on, label) => { b.replaceChildren(C().icon(ic)); b.classList.toggle('off', on); b.title = label; b.setAttribute('aria-label', label); b.setAttribute('aria-pressed', String(on)); };
    set(dMic, muted ? 'mic-off' : 'mic', muted, muted ? 'Unmute' : 'Mute');
    set(dDeaf, deafened ? 'headphone-off' : 'headphones', deafened, deafened ? 'Undeafen' : 'Deafen');
    dLeave.replaceChildren(C().icon('phone-off'));
    C().refreshIcons();
  }
  function toggleMute() { muted = !muted; stream?.getAudioTracks().forEach((t) => (t.enabled = !muted)); post('/voice/state', { muted, deafened }).catch(() => {}); draw(); drawStage(); drawDock(); }
  function toggleDeaf() { deafened = !deafened; peers.forEach((p) => (p.audio.muted = deafened)); post('/voice/state', { muted, deafened }).catch(() => {}); draw(); drawStage(); syncRing(); drawDock(); }

  joinBtn.addEventListener('click', () => (joined === shown?.name ? leave() : join(shown?.name)));
  muteBtn.addEventListener('click', toggleMute);
  deafBtn.addEventListener('click', toggleDeaf);
  document.addEventListener('swift:chat-signout', () => { if (joined) leave(); abort?.abort(); abort = null; state = { calls: [] }; onState(); });

  window.swiftVoice = {
    show(name, meta) { shown = { name, meta }; panel.hidden = false; $('cx-voice-name').textContent = meta?.name || name; if (!abort) openEvents(); draw(); },
    hide() { shown = null; panel.hidden = true; },
    // The DM on screen (or null): its call shows as the stage above the messages.
    dm(name, meta) { dmShown = name || null; dmMeta = name ? meta : null; collapsed = false; drawStage(); drawCallBtn(); drawIncoming(); },
    call: (ch) => join(ch),
    live: (ch) => !!callOf(ch)?.people.length,
    people: (ch) => callOf(ch)?.people || [],
    joinedIn: () => joined,
    leave,
  };
})();
