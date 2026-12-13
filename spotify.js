// Reads the song list of a public Spotify playlist or album from its link, for Music's import.
// With SPOTIFY_ID and SPOTIFY_SECRET set (a free app at developer.spotify.com) it uses the Web API and reads
// every song. Without them it reads Spotify's public embed page, which lists the first 100 or so.

const MAX = 10000;   // Spotify's own cap on a playlist
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const cache = new Map();   // "kind:id" -> { at, data }
const CACHE_MS = 10 * 60 * 1000;

// "https://open.spotify.com/intl-de/playlist/37i9...?si=x", "spotify:playlist:37i9..." -> { kind, id }
function parseLink(s) {
  const m = String(s || '').trim().match(/(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?(?:embed\/)?|spotify:)(playlist|album)[/:]([A-Za-z0-9]{10,40})/);
  return m ? { kind: m[1], id: m[2] } : null;
}

let token = null;
async function apiToken() {
  const id = process.env.SPOTIFY_ID, secret = process.env.SPOTIFY_SECRET;
  if (!id || !secret) return null;
  if (token && token.until > Date.now() + 30000) return token.value;
  const r = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', signal: AbortSignal.timeout(10000),
    headers: { Authorization: 'Basic ' + Buffer.from(`${id}:${secret}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!r.ok) { console.warn('[spotify] token', r.status, (await r.text()).slice(0, 120)); return null; }
  const d = await r.json();
  token = { value: d.access_token, until: Date.now() + (d.expires_in || 3600) * 1000 };
  return token.value;
}

const fromApi = (t) => t && t.name && { title: t.name, artist: (t.artists || []).map((a) => a.name).join(', '), album: t.album?.name || '', duration: t.duration_ms ? Math.round(t.duration_ms / 1000) : null };

async function viaApi({ kind, id }, tok) {
  const get = async (u) => { const r = await fetch(u, { headers: { Authorization: 'Bearer ' + tok }, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw Object.assign(new Error('spotify ' + r.status), { status: r.status }); return r.json(); };
  const head = await get(`https://api.spotify.com/v1/${kind}s/${id}` + (kind === 'playlist' ? '?fields=name,owner(display_name),images' : ''));
  const tracks = [];
  // playlists: /items since Spotify's March 2026 change (/tracks is gone for developer apps)
  let next = kind === 'album' ? `https://api.spotify.com/v1/albums/${id}/tracks?limit=50` : `https://api.spotify.com/v1/playlists/${id}/items?limit=100`;
  while (next && tracks.length < MAX) {
    const page = await get(next);
    for (const it of page.items || []) {
      const t = fromApi(kind === 'album' ? { ...it, album: { name: head.name } } : (it.item || it.track));
      if (t) tracks.push(t);
    }
    next = page.next;
  }
  return { name: head.name || 'Spotify ' + kind, by: head.owner?.display_name || (head.artists || []).map((a) => a.name).join(', '), cover: head.images?.[0]?.url || '', tracks: tracks.slice(0, MAX), complete: true };
}

async function viaEmbed({ kind, id }) {
  const r = await fetch(`https://open.spotify.com/embed/${kind}/${id}`, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(15000) });
  if (r.status === 404) throw Object.assign(new Error('not found'), { status: 404 });
  if (!r.ok) throw Object.assign(new Error('spotify ' + r.status), { status: 502 });
  const m = (await r.text()).match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  const e = m && JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity;
  if (!e || !Array.isArray(e.trackList)) throw Object.assign(new Error('unreadable'), { status: 404 });
  const tracks = e.trackList.filter((t) => t && t.title).map((t) => ({ title: t.title, artist: (t.subtitle || '').replace(/ /g, ' '), album: kind === 'album' ? e.name : '', duration: t.duration ? Math.round(t.duration / 1000) : null }));
  const cover = (e.coverArt?.sources || []).sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || '';
  return { name: e.name || e.title || 'Spotify ' + kind, by: e.subtitle || (e.authors || []).map((a) => a.name).join(', '), cover, tracks, complete: tracks.length < 100 };
}

async function read(link) {
  const ref = parseLink(link);
  if (!ref) throw Object.assign(new Error('That isn\'t a Spotify playlist or album link.'), { status: 400 });
  const key = ref.kind + ':' + ref.id, hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  let data = null;
  const tok = await apiToken().catch(() => null);
  // Spotify keeps its own playlists (and some others) from newer apps: then the embed page still gives the first 100.
  if (tok) { try { data = await viaApi(ref, tok); } catch (e) { console.warn('[spotify] api', ref.kind, ref.id, e.message); } }
  if (!data) {
    try { data = await viaEmbed(ref); } catch (e) { throw Object.assign(new Error(e.status === 404 ? 'That playlist is private or doesn\'t exist.' : 'Spotify didn\'t answer. Try again in a moment.'), { status: e.status === 404 ? 404 : 502 }); }
  }
  data = { kind: ref.kind, id: ref.id, ...data };
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return data;
}


// Single songs, for a pasted list of song links (Ctrl+A, Ctrl+C on a playlist in the Spotify app copies one
// link per song, every song). Each is read from its public embed page, a few at a time, and remembered.
const songCache = new Map();   // track id -> { title, artist, duration } or null
async function song(id) {
  if (songCache.has(id)) return songCache.get(id);
  let t = null;
  for (let tries = 0; tries < 2 && !t; tries++) {
    try {
      const r = await fetch(`https://open.spotify.com/embed/track/${id}`, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(12000) });
      if (r.status === 404) break;
      if (!r.ok) { await new Promise((ok) => setTimeout(ok, 800)); continue; }
      const m = (await r.text()).match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
      const e = m && JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity;
      if (e && (e.name || e.title)) t = { title: e.name || e.title, artist: (e.artists || []).map((a) => a.name).join(', '), album: '', duration: e.duration ? Math.round(e.duration / 1000) : null };
    } catch {}
  }
  songCache.set(id, t);
  if (songCache.size > 50000) songCache.delete(songCache.keys().next().value);
  return t;
}
async function songs(ids) {
  ids = [...new Set((ids || []).filter((x) => /^[A-Za-z0-9]{10,40}$/.test(x)))].slice(0, 100);
  const out = new Array(ids.length).fill(null); let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, ids.length) }, async () => { while (next < ids.length) { const i = next++; out[i] = await song(ids[i]); } }));
  return out.filter(Boolean);
}

module.exports = { read, parseLink, songs };
