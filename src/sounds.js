// swift's sounds: ringtones for calls and the notification sound, with previews for Settings.
// Synth sounds are made with Web Audio (no files). The Christmas ringtone is the MP3 added in
// public/assets/aistudio. Browsers only allow sound after the person has clicked or typed on the
// page once, so every play is best-effort.

(() => {
  const CHRISTMAS = '/public/assets/aistudio/discord_christmas_2022_fa3c2cd8.mp3';
  const RINGTONES = [
    { value: 'christmas', label: 'Christmas (default)' },
    { value: 'jingle', label: 'swift jingle' },
    { value: 'classic', label: 'Classic ring' },
    { value: 'none', label: 'Silent' },
  ];
  const NOTIFY_SOUNDS = [
    { value: 'none', label: 'Off (default)' },
    { value: 'ping', label: 'Soft ping' },
    { value: 'chime', label: 'Chime' },
    { value: 'bell', label: 'Bell' },
  ];

  let ctx = null;
  const audio = () => {
    try { ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  };
  ['pointerdown', 'keydown'].forEach((e) => window.addEventListener(e, () => { if (ctx?.state === 'suspended') ctx.resume().catch(() => {}); }, { passive: true, capture: true }));

  // A bell: sine + two inharmonic partials, quick strike, long decay.
  function bell(c, freq, at, vol, len = 1.1) {
    const out = c.createGain(); out.gain.setValueAtTime(0.0001, at);
    out.gain.exponentialRampToValueAtTime(vol, at + 0.008); out.gain.exponentialRampToValueAtTime(0.0001, at + len);
    out.connect(c.destination);
    for (const [ratio, amp] of [[1, 1], [2.76, 0.32], [5.4, 0.12]]) {
      const o = c.createOscillator(), g = c.createGain();
      o.type = 'sine'; o.frequency.value = freq * ratio; g.gain.value = amp;
      o.connect(g).connect(out); o.start(at); o.stop(at + len + 0.05);
    }
  }
  // A short high sleigh-bell shake.
  function shake(c, at, vol) {
    const n = Math.floor(c.sampleRate * 0.12), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
    const src = c.createBufferSource(), hp = c.createBiquadFilter(), g = c.createGain();
    src.buffer = buf; hp.type = 'highpass'; hp.frequency.value = 6500; g.gain.value = vol;
    src.connect(hp).connect(g).connect(c.destination); src.start(at);
  }
  function tone(c, f1, f2, at, vol, len) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(f1, at); if (f2) o.frequency.exponentialRampToValueAtTime(f2, at + 0.08);
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(vol, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    o.connect(g).connect(c.destination); o.start(at); o.stop(at + len + 0.05);
  }

  // One pass of each synth ringtone; loops repeat it every `every` seconds.
  const SYNTH = {
    jingle: { every: 2.6, play(c, t) {   // original jingle-bell figure
      for (const [f, dt] of [[784, 0], [988, 0.16], [1175, 0.32], [1568, 0.48], [1319, 0.72], [1175, 0.88], [988, 1.04], [1175, 1.2]]) bell(c, f, t + dt, 0.07);
      for (const dt of [0, 0.32, 0.72, 1.04]) shake(c, t + dt, 0.05);
    } },
    classic: { every: 3, play(c, t) {    // old-phone double trill
      for (const base of [0, 0.5]) for (let i = 0; i < 8; i++) tone(c, i % 2 ? 480 : 440, 0, t + base + i * 0.05, 0.05, 0.06);
    } },
  };
  const NOTIFY = {
    ping(c, t) { tone(c, 880, 1320, t, 0.08, 0.35); },
    chime(c, t) { bell(c, 1047, t, 0.06, 0.8); bell(c, 1568, t + 0.12, 0.05, 0.9); },
    bell(c, t) { bell(c, 1319, t, 0.07, 1.2); },
  };

  // ---------- ringtone loop ----------
  let loopTimer = null, loopId = '', mp3 = null;
  function stopLoop() {
    clearInterval(loopTimer); loopTimer = null; loopId = '';
    if (mp3) { mp3.pause(); try { mp3.currentTime = 0; } catch {} }
  }
  function loop(id) {
    if (id === loopId) return;
    stopLoop(); loopId = id;
    if (id === 'christmas') {
      mp3 = mp3 || Object.assign(new Audio(CHRISTMAS), { loop: true, preload: 'auto', volume: 0.7 });
      mp3.play().catch(() => {});
      return;
    }
    const s = SYNTH[id]; if (!s) return;
    const once = () => { const c = audio(); if (c && c.state === 'running') s.play(c, c.currentTime + 0.05); };
    once(); loopTimer = setInterval(once, s.every * 1000);
  }

  function notifySound(id = window.swiftSettings?.get('notifySound') || 'none') {
    const f = NOTIFY[id]; if (!f) return;
    const c = audio(); if (c && c.state === 'running') f(c, c.currentTime + 0.03);
  }

  // ---------- previews (Settings) ----------
  let previewTimer = null;
  function preview(kind, id) {
    stopPreview();
    if (kind === 'notify') { audio(); setTimeout(() => notifySound(id), 60); return 0; }
    audio(); loop(id);
    previewTimer = setTimeout(stopPreview, 6000);
    return 6000;
  }
  function stopPreview() { clearTimeout(previewTimer); previewTimer = null; if (loopId) stopLoop(); }

  window.swiftSounds = { RINGTONES, NOTIFY_SOUNDS, loop, stopLoop, notify: notifySound, preview, stopPreview, get looping() { return loopId; } };
})();
