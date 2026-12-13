// Music: the same backend as the ChillZone (czone v2) player. YouTube Music search, home shelves,
// lyrics and audio come from bikesense.org (retried once if a request fails).
// Player: queue, shuffle, repeat, seek, volume, synced lyrics, media keys, and a Liked list kept in this browser.

(() => {
  const BASES = (window.SWIFT_CONFIG?.music?.bases || ['https://bikesense.org']).map((b) => b.replace(/\/+$/, ''));
  let preferred = null;
  const bases = () => (preferred ? [preferred, ...BASES.filter((b) => b !== preferred)] : BASES);
  // GET path on each server in turn; network errors, 5xx and 4xx other than 404 move on to the next one.
  async function failover(path, accept = 'application/json', timeout = 15000) {
    // one server now, so a failed request is tried a second time before giving up
    for (const base of [...bases(), ...bases()]) {
      try {
        const r = await fetch(base + path, { headers: { Accept: accept }, signal: AbortSignal.timeout(timeout) });
        if (r.ok) { preferred = base; return r; }
        if (r.status === 404) return r;
      } catch {}
    }
    throw new Error('music unavailable');
  }
  const toTrack = (t) => ({ source: t.source || 'ytm', id: String(t.id || ''), title: t.title || 'Unknown Title', artist: t.artist || 'Unknown Artist', album: t.album || '', duration: typeof t.duration === 'number' ? t.duration : null, thumb: t.thumb || t.albumArt || '' });
  // The search and home endpoints answer as server-sent events: one JSON object per "data:" line.
  async function sse(path) {
    const r = await failover(path, 'text/event-stream', 20000);
    const frames = [];
    for (const line of (await r.text()).split('\n')) {
      if (!line.startsWith('data:')) continue;
      const d = line.slice(5).trim(); if (!d || d === '[DONE]') continue;
      try { frames.push(JSON.parse(d)); } catch {}
    }
    return frames;
  }
  async function searchTracks(q, limit = 40) {
    const seen = new Set(), out = [];
    for (const f of await sse(`/api/music/ytm/search?q=${encodeURIComponent(q)}&limit=${Math.min(50, limit)}`)) {
      const t = toTrack(f); if (!t.id || seen.has(t.id.toLowerCase())) continue; seen.add(t.id.toLowerCase()); out.push(t);
    }
    return out;
  }
  async function homeShelves() {
    return (await sse('/api/music/ytm/home')).filter((f) => f && f.section && Array.isArray(f.tracks)).map((f) => [f.section, f.tracks.map(toTrack).filter((t) => t.id)]);
  }
  // Ordered audio sources for a track: each server's audio endpoint.
  const streamCandidates = (t) => (/^[A-Za-z0-9_-]{6,20}$/.test(t.id || '') ? bases().map((b) => `${b}/api/sp/audio/${t.id}`) : []);
  async function fetchLyrics(t) {
    try {
      const r = await failover(`/api/music/lyrics?track=${encodeURIComponent(t.title)}&artist=${encodeURIComponent(t.artist)}`);
      if (r.ok) { const d = await r.json(); if (d?.syncedLyrics || d?.plainLyrics) return d; }
    } catch {}
    const r = await fetch(`https://lrclib.net/api/get?track_name=${encodeURIComponent(t.title)}&artist_name=${encodeURIComponent((t.artist || '').split(',')[0])}`);
    return r.ok ? r.json() : {};
  }
  const $ = (id) => document.getElementById(id);
  const root = $('view-music'); if (!root) return;
  const audio = new Audio(); audio.preload = 'auto';
  // Tell Chat what's on: song, artist, cover, where it is and whether it's paused. Pausing keeps it shown as "Paused".
  let actCleared = true;
  const tellActivity = (clear) => {
    const t = queue?.[idx];
    if (clear === true || !t) { if (!actCleared) window.dispatchEvent(new CustomEvent('swift:activity', { detail: { kind: 'listening', clear: true } })); actCleared = true; return; }
    if (audio.paused && actCleared) return; // never started
    actCleared = false;
    window.dispatchEvent(new CustomEvent('swift:activity', { detail: { kind: 'listening', name: t.title, details: t.artist || '', image: t.thumb || null, paused: audio.paused, track_id: t.id,
      position: audio.currentTime || 0, duration: isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (t.duration || null) } }));
  };
  ['play', 'playing', 'pause', 'seeked', 'loadedmetadata'].forEach((ev) => audio.addEventListener(ev, () => tellActivity()));
  audio.addEventListener('ended', () => setTimeout(() => { if (audio.paused) tellActivity(true); }, 1500));
  const el = (t, c, x) => { const n = document.createElement(t); if (c) n.className = c; if (x != null) n.textContent = x; return n; };
  const ico = (n) => { const i = el('i'); i.dataset.lucide = n; return i; };
  const big = (u) => (u || '').replace(/=w\d+-h\d+/, '=w544-h544').replace(/\/w\d+-h\d+-/, '/w544-h544-');
  const fmt = (s) => (isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');
  const store = (k, d) => { try { return JSON.parse(localStorage.getItem('swift-music-' + k)) ?? d; } catch { return d; } };
  const save = (k, v) => localStorage.setItem('swift-music-' + k, JSON.stringify(v));

  let queue = [], idx = -1, shuffle = false, repeat = 0, liked = store('liked', []).filter((t) => t.source === 'ytm'), lyrics = null, tab = 'home';
  audio.volume = store('vol', 0.8);

  // ---- ui skeleton ----
  const body = $('music-body'), bar = $('music-bar');
  const nowT = $('mb-title'), nowA = $('mb-artist'), nowC = $('mb-cover'), seek = $('mb-seek'), tcur = $('mb-cur'), tdur = $('mb-dur'), vol = $('mb-vol');
  const bPlay = $('mb-play');
  vol.value = audio.volume;
  // The player is always on screen; until a song is picked it says so.
  bar.hidden = false; bar.classList.add('idle'); nowT.textContent = 'Nothing playing'; nowA.textContent = 'Pick a song, or start with what\'s popular.'; nowC.removeAttribute('src');
  // the empty state: a cover-shaped placeholder and one button that starts the charts
  const ph = el('div', 'mu-ph'); ph.setAttribute('aria-hidden', 'true'); ph.append(ico('disc-3'));
  nowC.before(ph);
  const start = el('button', 'mu-start'); start.type = 'button'; start.append(ico('play'), el('span', '', 'Play top songs'));
  bar.querySelector('.mu-ctl').before(start);
  let topSongs = null;   // the home page's chart, kept by showHome
  start.addEventListener('click', async () => {
    start.disabled = true; start.lastChild.textContent = 'Loading…';
    try { if (!topSongs?.length) { const sh = await homeShelves(); topSongs = (sh.find(([n]) => /popular|top|chart|trending|hits/i.test(n)) || sh[0] || [])[1]; } } catch {}
    start.disabled = false; start.lastChild.textContent = 'Play top songs';
    if (topSongs?.length) play(topSongs, 0); else nowA.textContent = "Music couldn't load right now.";
  });

  function trackCard(t, list, i) {
    const c = el('button', 'mu-card'); c.type = 'button';
    const im = el('img'); im.src = t.thumb || ''; im.alt = ''; im.loading = 'lazy'; im.onerror = () => im.removeAttribute('src'); c.append(im);
    c.append(el('b', '', t.title), el('small', '', t.artist || ''));
    c.addEventListener('click', () => play(list, i)); return c;
  }
  function trackRow(t, list, i) {
    const r = el('div', 'mu-row' + (queue[idx]?.id === t.id ? ' on' : ''));
    const im = el('img'); im.src = t.thumb || ''; im.alt = ''; im.loading = 'lazy'; im.onerror = () => im.removeAttribute('src');
    const m = el('div', 'mu-meta'); m.append(el('b', '', t.title));
    const sub = el('small', '', t.artist || '');
    if (t.album && t.album.toLowerCase() !== t.title.toLowerCase()) {
      const al = el('a', 'mu-al', t.album); al.href = '#'; al.title = 'Open album';
      al.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openAlbum({ name: t.album, artist: t.artist, thumb: t.thumb, tracks: [t] }); });
      sub.append(' · ', al);
    }
    m.append(sub);
    const lk = el('button', 'mu-ic' + (isLiked(t) ? ' on' : '')); lk.type = 'button'; lk.title = 'Like'; lk.append(ico('heart'));
    lk.addEventListener('click', (e) => { e.stopPropagation(); toggleLike(t); lk.classList.toggle('on', isLiked(t)); });
    r.append(im, m, el('span', 'mu-time', t.duration ? fmt(t.duration) : ''), lk);
    r.addEventListener('click', () => play(list, i)); return r;
  }
  const isLiked = (t) => liked.some((x) => x.id === t.id);
  function toggleLike(t) { liked = isLiked(t) ? liked.filter((x) => x.id !== t.id) : [t, ...liked]; save('liked', liked); syncLikeBtn(); }
  const syncLikeBtn = () => $('mb-like').classList.toggle('on', !!queue[idx] && isLiked(queue[idx]));

  async function showHome() {
    body.replaceChildren(el('p', 'mu-empty', 'Loading…'));
    let results = []; try { results = await homeShelves(); } catch {}
    body.replaceChildren();
    for (const [title, tracks] of results) {
      if (!tracks.length) continue;
      const sec = el('section', 'mu-sec'); sec.append(el('h3', '', title));
      if (!body.querySelector('.mu-chart') && /popular|top|chart|trending|hits/i.test(title)) {
        // a ranking: the numbers are its order, so show it as a numbered list
        const chart = el('ol', 'mu-chart'); const top = tracks.slice(0, 10); topSongs = tracks;
        top.forEach((t, i) => { const li = el('li'); const r = trackRow(t, top, i); r.prepend(el('span', 'mu-rank', String(i + 1))); li.append(r); chart.append(li); });
        sec.append(chart); body.append(sec); continue;
      }
      const rail = el('div', 'mu-rail'); tracks.forEach((t, i) => rail.append(trackCard(t, tracks, i))); sec.append(rail); body.append(sec);
    }
    if (!body.children.length) body.append(el('p', 'mu-empty', "Music couldn't load. Check your connection and open Music again."));
    window.lucide?.createIcons();
  }
  async function showSearch(q) {
    body.replaceChildren(el('p', 'mu-empty', 'Searching…'));
    let list = [];
    try { list = await searchTracks(q, 40); } catch {}
    body.replaceChildren();
    if (!list.length) return body.append(el('p', 'mu-empty', `No songs found for “${q}”.`));
    const albums = albumsFrom(list);
    if (albums.length) {
      const sec = el('section', 'mu-sec'); sec.append(el('h3', '', 'Albums'));
      const rail = el('div', 'mu-rail'); albums.forEach((a) => rail.append(albumCard(a))); sec.append(rail); body.append(sec);
    }
    const songs = el('section', 'mu-sec'); songs.append(el('h3', '', 'Songs')); body.append(songs);
    list.forEach((t, i) => songs.append(trackRow(t, list, i)));
    window.lucide?.createIcons();
  }
  function showLiked() {
    body.replaceChildren();
    if (!liked.length) return body.append(el('p', 'mu-empty', 'Tap the heart on a song to keep it here.'));
    liked.forEach((t, i) => body.append(trackRow(t, liked, i))); window.lucide?.createIcons();
  }
  function showQueue() {
    body.replaceChildren(); if (!queue.length) return body.append(el('p', 'mu-empty', 'Nothing queued.'));
    queue.forEach((t, i) => body.append(trackRow(t, queue, i))); window.lucide?.createIcons();
  }
  async function showLyrics() {
    body.replaceChildren(); const t = queue[idx];
    if (!t) return body.append(el('p', 'mu-empty', 'Play something to see its lyrics.'));
    const box = el('div', 'mu-lyrics'); body.append(box); box.append(el('p', 'mu-empty', 'Loading lyrics…'));
    try {
      const d = await fetchLyrics(t);
      box.replaceChildren(); lyrics = null;
      if (d.syncedLyrics) {
        lyrics = d.syncedLyrics.split('\n').map((l) => { const m = l.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/); return m ? { t: +m[1] * 60 + +m[2], el: el('p', 'mu-ly', m[3] || '♪') } : null; }).filter(Boolean);
        lyrics.forEach((l) => { l.el.addEventListener('click', () => { audio.currentTime = l.t; }); box.append(l.el); });
      } else if (d.plainLyrics) d.plainLyrics.split('\n').forEach((l) => box.append(el('p', 'mu-ly plain', l)));
      else box.append(el('p', 'mu-empty', 'No lyrics found.'));
    } catch { box.replaceChildren(el('p', 'mu-empty', "Couldn't load lyrics.")); }
  }
  // ---- albums ----
  // The music servers search songs only, and every song names its album. An album is the songs that share
  // that name; opening one asks a few searches in parallel and keeps the songs from that album.
  const ALBUM_MAX = 20;
  const albKey = (n) => (n || '').trim().toLowerCase();
  function albumsFrom(tracks, max = ALBUM_MAX) {
    const map = new Map();
    for (const t of tracks) {
      const k = albKey(t.album); if (!k) continue;
      if (!map.has(k)) map.set(k, { name: t.album, artist: (t.artist || '').split(',')[0].trim(), thumb: t.thumb, tracks: [] });
      const a = map.get(k); if (!a.tracks.some((x) => x.id === t.id)) a.tracks.push(t);
    }
    // real albums (more than one song, or not just named after the song) first
    return [...map.values()].sort((x, y) => (y.tracks.length > 1) - (x.tracks.length > 1)).slice(0, max);
  }
  function albumCard(a) {
    const c = el('button', 'mu-card mu-album'); c.type = 'button';
    const im = el('img'); im.src = big(a.thumb) || ''; im.alt = ''; im.loading = 'lazy'; im.onerror = () => im.removeAttribute('src'); c.append(im);
    c.append(el('b', '', a.name), el('small', '', ['Album', a.artist].filter(Boolean).join(' · ')));
    c.addEventListener('click', () => openAlbum(a)); return c;
  }
  const albumCache = new Map();
  async function albumTracks(a) {
    const k = albKey(a.name) + '|' + albKey(a.artist);
    if (albumCache.has(k)) return albumCache.get(k);
    // the short name too: "Ctrl (Deluxe)" -> "Ctrl", "KPop Demon Hunters (Soundtrack from the Netflix Film)" -> "KPop Demon Hunters"
    const short = a.name.replace(/\s*[([][^)\]]*[)\]]/g, '').trim() || a.name;
    const qs = [...new Set([`${a.name} ${a.artist}`, `${a.artist} ${short}`, `${short} album ${a.artist}`, `${short} full album`, `${short} songs`, a.artist, `${a.artist} songs`, short])].filter((q) => q.trim());
    const lists = await Promise.all(qs.map((q) => searchTracks(q, 50).catch(() => [])));
    const out = [], titles = new Set();
    for (const t of [...a.tracks, ...lists.flat()]) {
      if (albKey(t.album) !== albKey(a.name)) continue;
      const tk = t.title.toLowerCase(); if (titles.has(tk)) continue; titles.add(tk); out.push(t);
    }
    albumCache.set(k, out); return out;
  }
  let albumBack = null;
  async function openAlbum(a) {
    // remember what was on screen, so Back returns to it
    const was = [...body.childNodes], wasScroll = body.scrollTop;
    albumBack = () => { body.replaceChildren(...was); body.scrollTop = wasScroll; albumBack = null; };
    const head = el('header', 'mu-alh');
    const back = el('button', 'mu-back'); back.type = 'button'; back.append(ico('arrow-left'), el('span', '', 'Back')); back.addEventListener('click', () => albumBack?.());
    const cov = el('img', 'mu-alh-cover'); cov.src = big(a.thumb) || ''; cov.alt = ''; cov.onerror = () => cov.removeAttribute('src');
    const info = el('div', 'mu-alh-info');
    const sum = el('p', 'mu-alh-sum', 'Finding songs…');
    info.append(el('small', 'mu-alh-kind', 'Album'), el('h2', '', a.name), el('p', 'mu-alh-by', a.artist || ''), sum);
    const acts = el('div', 'mu-alh-acts');
    const pl = el('button', 'mu-btn primary'); pl.type = 'button'; pl.append(ico('play'), el('span', '', 'Play')); pl.disabled = true;
    const sh = el('button', 'mu-btn'); sh.type = 'button'; sh.append(ico('shuffle'), el('span', '', 'Shuffle')); sh.disabled = true;
    acts.append(pl, sh); info.append(acts);
    head.append(cov, info); head.style.setProperty('--cover', a.thumb ? `url("${big(a.thumb)}")` : 'none');
    const list = el('ol', 'mu-altracks'); list.append(el('p', 'mu-empty', 'Loading the album…'));
    body.replaceChildren(back, head, list); body.scrollTop = 0; window.lucide?.createIcons();
    let tracks = [];
    try { tracks = await albumTracks(a); } catch {}
    if (!list.isConnected) return; // moved on meanwhile
    list.replaceChildren();
    if (!tracks.length) { sum.textContent = ''; return list.append(el('p', 'mu-empty', "Couldn't find this album's songs.")); }
    const secs = tracks.reduce((n, t) => n + (t.duration || 0), 0);
    sum.textContent = `${tracks.length} song${tracks.length === 1 ? '' : 's'}` + (secs ? ` · ${Math.round(secs / 60)} min` : '');
    tracks.forEach((t, i) => { const li = el('li'); const r = trackRow(t, tracks, i); r.prepend(el('span', 'mu-rank', String(i + 1))); li.append(r); list.append(li); });
    pl.disabled = sh.disabled = false;
    pl.addEventListener('click', () => play(tracks, 0));
    sh.addEventListener('click', () => { const s = tracks.slice().sort(() => Math.random() - 0.5); play(s, 0); });
    window.lucide?.createIcons();
  }
  async function showAlbums() {
    body.replaceChildren(el('p', 'mu-empty', 'Loading albums…'));
    let shelves = []; try { shelves = await homeShelves(); } catch {}
    if (tab !== 'albums') return;
    // your albums first (liked and queued songs), then what's on the home shelves
    const albums = albumsFrom([...liked, ...queue, ...shelves.flatMap(([, t]) => t)]);
    body.replaceChildren();
    if (!albums.length) return body.append(el('p', 'mu-empty', "Albums couldn't load. Search for an artist to find theirs."));
    const sec = el('section', 'mu-sec'); const h = el('h3', '', 'Albums'); h.append(el('small', 'mu-count', `${albums.length}`)); sec.append(h);
    const grid = el('div', 'mu-agrid'); albums.forEach((a) => grid.append(albumCard(a))); sec.append(grid); body.append(sec);
  }

  // ---- playlists (kept in this browser), with import from Spotify ----
  // Paste one or more Spotify playlist or album links: the server reads their song lists, each song is looked
  // up on the music servers, and everything is merged into one playlist with duplicates removed.
  let playlists = store('playlists', []);
  const savePl = () => { try { save('playlists', playlists); return true; } catch { return false; } };
  const norm = (s) => (s || '').toLowerCase().replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+-\s+.*$/, '').replace(/[^a-z0-9À-￿]+/g, ' ').trim();
  async function matchSong(s) {
    const a1 = (s.artist || '').split(',')[0].trim();
    let list = [];
    try { list = await searchTracks(`${s.title} ${a1}`, 8); } catch { try { list = await searchTracks(`${s.title} ${a1}`, 8); } catch {} }
    const nt = norm(s.title), na = norm(a1);
    const score = (t) => { const tt = norm(t.title), ta = norm(t.artist); return (tt === nt ? 4 : tt.includes(nt) || nt.includes(tt) ? 2 : 0) + (na && ta.includes(na) ? 3 : 0) + (s.duration && t.duration && Math.abs(s.duration - t.duration) < 8 ? 1 : 0); };
    let best = null, bs = 0;
    for (const t of list) { const sc = score(t); if (sc > bs) { best = t; bs = sc; } }
    return bs >= 3 ? best : null;
  }
  async function importLinks(links, ui) {
    // song links (what Ctrl+A, Ctrl+C on a playlist in the Spotify app copies) and playlist or album links
    const songIds = [...new Set(links.map((l) => (l.match(/(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/|spotify:track:)([A-Za-z0-9]{10,40})/) || [])[1]).filter(Boolean))];
    links = links.filter((l) => !/track[/:]/.test(l));
    const lists = [];
    if (songIds.length) {
      const got = [];
      for (let i = 0; i < songIds.length; i += 100) {
        ui.status(`Reading songs ${Math.min(i + 100, songIds.length)} of ${songIds.length}…`);
        const r = await fetch('/api/spotify/songs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: songIds.slice(i, i + 100) }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error((d.error && d.error.message) || "Couldn't read those songs.");
        got.push(...d.tracks);
      }
      if (!got.length) throw new Error("Couldn't read any of those songs.");
      lists.push({ name: 'Imported playlist', cover: '', tracks: got, complete: true, full: true });
    }
    if (links.length) ui.status('Reading ' + (links.length > 1 ? `${links.length} playlists` : 'the playlist') + '…');
    for (const l of links) {
      const r = await fetch('/api/spotify?url=' + encodeURIComponent(l));
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((d.error && d.error.message) || "Couldn't read " + l);
      lists.push(d);
    }
    const seen = new Set(), songs = [];
    for (const d of lists) for (const t of d.tracks) { const k = norm(t.title) + '|' + norm((t.artist || '').split(',')[0]); if (seen.has(k)) continue; seen.add(k); songs.push(t); }
    const found = new Array(songs.length).fill(null); let done = 0, next = 0;
    ui.progress(0, songs.length);
    const worker = async () => { while (next < songs.length) { const i = next++; found[i] = await matchSong(songs[i]); ui.progress(++done, songs.length); } };
    await Promise.all(Array.from({ length: Math.min(8, songs.length) }, worker));
    const ids = new Set(), tracks = [], missing = [];
    found.forEach((t, i) => { if (!t) missing.push({ title: songs[i].title, artist: songs[i].artist }); else if (!ids.has(t.id)) { ids.add(t.id); tracks.push(t); } });
    const pl = {
      id: 'pl' + Date.now().toString(36), name: lists.length > 1 ? `${lists[0].name} + ${lists.length - 1} more` : lists[0].name,
      cover: lists.find((d) => d.cover)?.cover || tracks[0]?.thumb || '', tracks, missing, from: links, at: Date.now(),
      partial: lists.some((d) => !d.full && !d.complete),
    };
    playlists = [pl, ...playlists];
    if (!savePl()) { playlists = playlists.slice(1); throw new Error('This browser is out of room for playlists. Delete one and try again.'); }
    return pl;
  }
  function playlistCard(p) {
    const c = el('button', 'mu-card mu-album'); c.type = 'button';
    const im = el('img'); im.src = p.cover || ''; im.alt = ''; im.loading = 'lazy'; im.onerror = () => im.removeAttribute('src'); c.append(im);
    c.append(el('b', '', p.name), el('small', '', `Playlist · ${p.tracks.length} song${p.tracks.length === 1 ? '' : 's'}`));
    c.addEventListener('click', () => openPlaylist(p)); return c;
  }
  function showPlaylists() {
    body.replaceChildren();
    const box = el('section', 'mu-import');
    const h = el('div', 'mu-import-h'); h.append(ico('list-music'), el('b', '', 'Import from Spotify'));
    const ta = el('textarea'); ta.rows = 3; ta.placeholder = 'Paste Spotify playlist or album links (several merge into one). For playlists over 100 songs: in the Spotify app open it, press Ctrl+A then Ctrl+C, and paste.'; ta.spellcheck = false;
    const row = el('div', 'mu-import-row');
    const go = el('button', 'mu-btn primary'); go.type = 'button'; go.append(ico('download'), el('span', '', 'Import'));
    const msg = el('small', 'mu-import-msg');
    const prog = el('div', 'mu-prog'); prog.hidden = true; const fill = el('i'); prog.append(fill);
    row.append(go, msg); box.append(h, ta, row, prog); body.append(box);
    go.addEventListener('click', async () => {
      const links = [...new Set(ta.value.split(/[\s,]+/).filter((x) => /spotify/.test(x)))];
      if (!links.length) { msg.textContent = 'Paste a Spotify playlist link first.'; msg.className = 'mu-import-msg err'; return; }
      go.disabled = ta.disabled = true; msg.className = 'mu-import-msg'; prog.hidden = false; fill.style.width = '0%';
      const ui = { status: (t) => { msg.textContent = t; }, progress: (n, of) => { msg.textContent = `Finding songs ${n} of ${of}…`; fill.style.width = (of ? (n / of) * 100 : 100) + '%'; } };
      try { const p = await importLinks(links, ui); ta.value = ''; if (tab === 'playlists') openPlaylist(p, true); }
      catch (e) { msg.textContent = e.message || 'Import failed.'; msg.className = 'mu-import-msg err'; prog.hidden = true; }
      go.disabled = ta.disabled = false;
    });
    const sec = el('section', 'mu-sec'); const hh = el('h3', '', 'Your playlists'); if (playlists.length) hh.append(el('small', 'mu-count', `${playlists.length}`)); sec.append(hh);
    if (!playlists.length) sec.append(el('p', 'mu-empty', 'Playlists you import show up here.'));
    else { const grid = el('div', 'mu-agrid'); playlists.forEach((p) => grid.append(playlistCard(p))); sec.append(grid); }
    body.append(sec); window.lucide?.createIcons();
  }
  function openPlaylist(p, fresh) {
    const head = el('header', 'mu-alh');
    const back = el('button', 'mu-back'); back.type = 'button'; back.append(ico('arrow-left'), el('span', '', 'Playlists')); back.addEventListener('click', showPlaylists);
    const cov = el('img', 'mu-alh-cover'); cov.src = p.cover || ''; cov.alt = ''; cov.onerror = () => cov.removeAttribute('src');
    const info = el('div', 'mu-alh-info');
    const title = el('h2', '', p.name);
    const secs = p.tracks.reduce((n, t) => n + (t.duration || 0), 0);
    const sum = el('p', 'mu-alh-sum', `${p.tracks.length} song${p.tracks.length === 1 ? '' : 's'}` + (secs ? ` · ${Math.round(secs / 60)} min` : '') + (p.missing.length ? ` · ${p.missing.length} not found` : ''));
    info.append(el('small', 'mu-alh-kind', 'Playlist'), title, sum);
    if (p.partial) info.append(el('p', 'mu-alh-by', 'Spotify only shares the first 100 songs of a playlist link. To get every song: in the Spotify app open the playlist, press Ctrl+A then Ctrl+C, and paste here.'));
    const acts = el('div', 'mu-alh-acts');
    const btn = (icn, label, cls, fn) => { const b = el('button', 'mu-btn' + (cls ? ' ' + cls : '')); b.type = 'button'; b.append(ico(icn), el('span', '', label)); b.addEventListener('click', fn); return b; };
    acts.append(
      btn('play', 'Play', 'primary', () => p.tracks.length && play(p.tracks, 0)),
      btn('shuffle', 'Shuffle', '', () => p.tracks.length && play(p.tracks.slice().sort(() => Math.random() - 0.5), 0)),
      btn('pencil', 'Rename', '', async () => {
        const r = window.swiftAsk?.form ? await window.swiftAsk.form({ title: 'Rename playlist', fields: [{ key: 'name', label: 'Name', value: p.name, required: true }], ok: 'Save' }) : { name: prompt('Playlist name', p.name) };
        const n = (r && r.name || '').trim(); if (!n) return;
        p.name = n.slice(0, 100); title.textContent = p.name; savePl();
      }),
      btn('trash-2', 'Delete', 'danger', async () => {
        const ok = window.swiftAsk?.confirm ? await window.swiftAsk.confirm({ title: 'Delete playlist?', text: `“${p.name}” will be removed from this browser.`, ok: 'Delete', danger: true }) : confirm(`Delete “${p.name}”?`);
        if (!ok) return; playlists = playlists.filter((x) => x.id !== p.id); savePl(); showPlaylists();
      }),
    );
    info.append(acts);
    head.append(cov, info); head.style.setProperty('--cover', p.cover ? `url("${p.cover}")` : 'none');
    const list = el('ol', 'mu-altracks');
    p.tracks.forEach((t, i) => { const li = el('li'); const r = trackRow(t, p.tracks, i); r.prepend(el('span', 'mu-rank', String(i + 1))); li.append(r); list.append(li); });
    body.replaceChildren(back, head, list);
    if (fresh) head.after(el('p', 'mu-import-done', `Imported ${p.tracks.length} song${p.tracks.length === 1 ? '' : 's'}.` + (p.missing.length ? ` ${p.missing.length} couldn't be found.` : '')));
    if (p.missing.length) {
      const d = el('details', 'mu-missing'); d.append(el('summary', '', `Not found (${p.missing.length})`));
      const ul = el('ul'); p.missing.forEach((m) => ul.append(el('li', '', `${m.title} · ${m.artist}`))); d.append(ul); body.append(d);
    }
    body.scrollTop = 0; window.lucide?.createIcons();
  }
  const TABS = { home: showHome, albums: showAlbums, playlists: showPlaylists, liked: showLiked, queue: showQueue, lyrics: showLyrics };
  function setTab(t) {
    tab = t; document.querySelectorAll('.mu-tab').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
    $('music-search').value = ''; lyrics = t === 'lyrics' ? lyrics : null; TABS[t]();
  }
  document.querySelectorAll('.mu-tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.t)));
  $('music-form').addEventListener('submit', (e) => { e.preventDefault(); const q = $('music-search').value.trim(); if (q) { document.querySelectorAll('.mu-tab').forEach((b) => b.classList.remove('on')); showSearch(q); } });

  // ---- playback ----
  // Try each audio source in order until one plays, as the czone player does.
  let loadSeq = 0;
  async function playFrom(urls, t) {
    const seq = ++loadSeq;
    for (const url of urls) {
      if (seq !== loadSeq) return;
      try { audio.src = url; audio.load(); await audio.play(); return; } catch (e) { if (e?.name === 'NotAllowedError') return; }
    }
    if (seq === loadSeq) { nowA.textContent = `${t.artist || ''} · couldn't play this one`; }
  }
  function play(list, i) { queue = list.slice(); idx = i; load(); }
  function load() {
    const t = queue[idx]; if (!t) return;
    playFrom(streamCandidates(t), t);
    bar.hidden = false; bar.classList.remove('idle'); nowT.textContent = t.title; nowA.textContent = t.artist || ''; nowC.src = big(t.thumb); tdur.textContent = fmt(t.duration);
    // the stage's backdrop is the cover itself, blurred (style.css)
    bar.style.setProperty('--cover', t.thumb ? `url("${big(t.thumb).replace(/"/g, '%22')}")` : 'none');
    syncLikeBtn(); lyrics = null;
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist, album: t.album, artwork: t.thumb ? [{ src: t.thumb, sizes: '226x226' }] : [] });
    if (tab === 'queue') showQueue(); else if (tab === 'lyrics') showLyrics();
  }
  function next(auto) {
    if (!queue.length) return;
    if (auto && repeat === 2) { audio.currentTime = 0; return audio.play(); }
    if (shuffle) idx = Math.floor(Math.random() * queue.length);
    else if (idx + 1 < queue.length) idx++;
    else if (repeat === 1 || !auto) idx = 0; else return;
    load();
  }
  function prev() { if (audio.currentTime > 3) audio.currentTime = 0; else { idx = (idx - 1 + queue.length) % queue.length; load(); } }
  audio.addEventListener('ended', () => next(true));
  audio.addEventListener('play', () => { bPlay.replaceChildren(ico('pause')); window.lucide?.createIcons(); });
  audio.addEventListener('pause', () => { bPlay.replaceChildren(ico('play')); window.lucide?.createIcons(); });
  audio.addEventListener('error', () => { if (queue[idx]) next(true); });
  audio.addEventListener('timeupdate', () => {
    if (!seeking) { seek.max = audio.duration || queue[idx]?.duration || 0; seek.value = audio.currentTime; }
    tcur.textContent = fmt(audio.currentTime); if (isFinite(audio.duration)) tdur.textContent = fmt(audio.duration);
    if (lyrics) { let a = -1; lyrics.forEach((l, i) => { if (l.t <= audio.currentTime) a = i; }); lyrics.forEach((l, i) => l.el.classList.toggle('on', i === a)); const cur = lyrics[a]?.el; if (cur && tab === 'lyrics' && !cur.classList.contains('seen')) { cur.scrollIntoView({ block: 'center', behavior: 'smooth' }); } }
  });
  let seeking = false;
  seek.addEventListener('input', () => { seeking = true; tcur.textContent = fmt(+seek.value); });
  seek.addEventListener('change', () => { audio.currentTime = +seek.value; seeking = false; });
  vol.addEventListener('input', () => { audio.volume = +vol.value; save('vol', audio.volume); });
  bPlay.addEventListener('click', () => toggle());
  $('mb-next').addEventListener('click', () => next(false)); $('mb-prev').addEventListener('click', prev);
  $('mb-shuffle').addEventListener('click', (e) => { shuffle = !shuffle; e.currentTarget.classList.toggle('on', shuffle); });
  $('mb-repeat').addEventListener('click', (e) => { repeat = (repeat + 1) % 3; e.currentTarget.classList.toggle('on', repeat > 0); e.currentTarget.title = ['Repeat off', 'Repeat all', 'Repeat one'][repeat]; });
  $('mb-like').addEventListener('click', () => { if (queue[idx]) toggleLike(queue[idx]); });
  if ('mediaSession' in navigator) { navigator.mediaSession.setActionHandler('nexttrack', () => next(false)); navigator.mediaSession.setActionHandler('previoustrack', prev); }

  let loaded = false;
  document.addEventListener('viewchange', (e) => { if (e.detail === 'music' && !loaded) { loaded = true; showHome(); } });

  // ---- mini player: keeps playing music in view while you're on another page ----
  const mini = el('div', 'mu-mini'); mini.hidden = true; mini.setAttribute('role', 'region'); mini.setAttribute('aria-label', 'Now playing');
  const mCover = el('img'); mCover.alt = ''; mCover.onerror = () => mCover.removeAttribute('src');
  const mMeta = el('button', 'mu-mini-meta'); mMeta.type = 'button'; mMeta.title = 'Open Music';
  const mT = el('b'), mA = el('small'); mMeta.append(mT, mA);
  const mBtn = (icn, label, fn) => { const b = el('button', 'mu-mini-btn'); b.type = 'button'; b.setAttribute('aria-label', label); b.title = label; b.append(ico(icn)); b.addEventListener('click', fn); return b; };
  const mPlay = mBtn('pause', 'Play or pause', () => (audio.paused ? audio.play() : audio.pause()));
  const mClose = mBtn('x', 'Stop and close', () => { audio.pause(); hideMini = true; syncMini(); tellActivity(true); });
  const mProg = el('i', 'mu-mini-prog');
  mini.append(mCover, mMeta, mBtn('skip-back', 'Previous', prev), mPlay, mBtn('skip-forward', 'Next', () => next(false)), mClose, mProg);
  document.body.append(mini);
  let hideMini = false;
  const onMusic = () => !root.hidden;
  function syncMini() {
    const t = queue[idx];
    mini.hidden = !t || onMusic() || hideMini;
    if (!t) return;
    mT.textContent = t.title; mA.textContent = t.artist || ''; if (mCover.dataset.src !== t.thumb) { mCover.dataset.src = t.thumb || ''; mCover.src = t.thumb || ''; }
    mPlay.replaceChildren(ico(audio.paused ? 'play' : 'pause')); window.lucide?.createIcons();
  }
  mMeta.addEventListener('click', () => { const it = document.querySelector('.dial-item[data-view="music"]'); if (it) window.activate?.(it); });
  audio.addEventListener('play', () => { hideMini = false; syncMini(); });
  audio.addEventListener('pause', syncMini);
  audio.addEventListener('loadstart', syncMini);
  audio.addEventListener('timeupdate', () => { if (!mini.hidden && audio.duration) mProg.style.width = `${(audio.currentTime / audio.duration) * 100}%`; });
  document.addEventListener('viewchange', () => setTimeout(syncMini, 0));

  // What's really playing right now, checked by Chat's activity heartbeat. null = nothing loaded.
  // Play a song someone else is listening to (Play / Listen along on profile cards).
  // at = seconds to start from; paused = match their paused state.
  function playTrack(t, at = 0, paused = false) {
    if (!t?.id) return;
    const cur = queue[idx];
    if (cur?.id === t.id && audio.src) {
      if (Math.abs((audio.currentTime || 0) - at) > 3) audio.currentTime = at;
      if (paused && !audio.paused) audio.pause(); else if (!paused && audio.paused) audio.play().catch(() => {});
      return;
    }
    queue = [{ source: 'ytm', id: t.id, title: t.title || 'Unknown', artist: t.artist || '', album: '', duration: t.duration || null, thumb: t.thumb || '' }]; idx = 0;
    load();
    if (at > 1 || paused) audio.addEventListener('loadedmetadata', () => { if (at > 1) audio.currentTime = Math.min(at, (audio.duration || at + 1) - 1); if (paused) audio.pause(); }, { once: true });
  }
  // Load a song at a spot without playing it (for "continue listening"): the island and the player show it
  // paused; the first press of play starts it for real (trying each server) from that spot.
  let cued = null;
  function cueTrack(t, at = 0) {
    if (!t?.id) return;
    queue = [{ source: 'ytm', id: t.id, title: t.title || 'Unknown', artist: t.artist || '', album: '', duration: t.duration || null, thumb: t.thumb || '' }]; idx = 0;
    cued = { at }; ++loadSeq;
    bar.hidden = false; bar.classList.remove('idle'); nowT.textContent = t.title; nowA.textContent = t.artist || ''; nowC.src = big(t.thumb);
    tdur.textContent = fmt(t.duration); tcur.textContent = fmt(at); if (t.duration) seek.value = at / t.duration * (+seek.max || 100);
    bar.style.setProperty('--cover', t.thumb ? `url("${big(t.thumb).replace(/"/g, '%22')}")` : 'none'); syncLikeBtn();
    audio.preload = 'none'; audio.src = streamCandidates(t)[0] || '';
  }
  // play/pause for every play button (player, island, media keys)
  function toggle() {
    if (cued && queue[idx]) { const { at } = cued; cued = null; load(); if (at > 1) audio.addEventListener('loadedmetadata', () => { audio.currentTime = Math.min(at, (audio.duration || at + 1) - 1); }, { once: true }); return; }
    audio.paused ? audio.play().catch(() => {}) : audio.pause();
  }
  window.swiftMusic = { audio, playTrack, cueTrack, toggle, prev, next: () => next(false), stop: () => mClose.click(), hidden: () => hideMini, current: () => queue[idx] || null, state: () => {
    const t = queue[idx]; if (!t || !audio.src || actCleared) return null;
    return { name: t.title, details: t.artist || '', image: t.thumb || null, track_id: t.id, paused: audio.paused || audio.ended, position: audio.currentTime || 0,
      duration: isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (t.duration || null) };
  } };

  // ---- resume: remember what you were playing, and offer to pick it back up after a refresh ----
  const RKEY = 'swift-music-resume';
  let lastSave = 0;
  const saveResume = () => {
    const t = queue[idx]; if (!t || !audio.src) return;
    try { localStorage.setItem(RKEY, JSON.stringify({ t: { id: t.id, title: t.title, artist: t.artist, thumb: t.thumb, duration: t.duration }, at: audio.currentTime || 0, ts: Date.now() })); } catch {}
  };
  audio.addEventListener('timeupdate', () => { if (Date.now() - lastSave > 3000) { lastSave = Date.now(); saveResume(); } });
  audio.addEventListener('pause', saveResume);
  addEventListener('pagehide', saveResume);
  audio.addEventListener('ended', () => { if (idx + 1 >= queue.length) { try { localStorage.removeItem(RKEY); } catch {} } });

  (function offerResume() {
    let r = null; try { r = JSON.parse(localStorage.getItem(RKEY) || 'null'); } catch {}
    if (!r?.t?.id || Date.now() - r.ts > 7 * 864e5) return;           // only within a week
    if (r.t.duration && r.at > r.t.duration - 5) return;               // it had basically finished
    const box = el('div', 'mu-resume'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', 'Continue listening');
    const im = el('img'); im.src = r.t.thumb || ''; im.alt = ''; im.onerror = () => im.removeAttribute('src');
    const meta = el('div', 'mu-resume-t');
    meta.append(el('small', '', 'Continue listening?'), el('b', '', r.t.title), el('span', '', `${r.t.artist || ''}${r.at > 5 ? ` · from ${fmt(r.at)}` : ''}`));
    const go = el('button', 'mu-resume-go'); go.type = 'button'; go.append(ico('play'), el('span', '', 'Continue'));
    const no = el('button', 'mu-resume-x'); no.type = 'button'; no.setAttribute('aria-label', 'No thanks'); no.append(ico('x'));
    const done = () => { box.classList.add('out'); setTimeout(() => box.remove(), 200); };
    go.addEventListener('click', () => { done(); window.swiftMusic.playTrack(r.t, r.at || 0); });
    no.addEventListener('click', () => { done(); try { localStorage.removeItem(RKEY); } catch {} });
    box.append(im, meta, go, no);
    // wait for the intro and first-visit questions so it doesn't pile on top of them
    const show = () => {
      if (document.body.classList.contains('home-intro') || document.querySelector('.sb-ask')) return setTimeout(show, 800);
      // with the island on, the song simply waits in the island, paused where you left off
      if (window.swiftIsland && document.body.classList.contains('isl-only')) {
        window.swiftMusic.cueTrack(r.t, r.at || 0); window.swiftIsland.draw();
        window.swiftIsland.ping({ kind: 'music', art: r.t.thumb || '', title: 'Continue listening?', body: `${r.t.title}${r.at > 5 ? ` · from ${fmt(r.at)}` : ''}`, follow: () => toggle() });
        return;
      }
      document.body.append(box); window.lucide?.createIcons();
    };
    setTimeout(show, 1200);
  })();
})();
