// Scramjet service worker (swift+ browser). Must sit at the site root so its scope covers the whole app.
// The controller routes proxied requests; everything else (games, chat, AI, assets) passes straight through.
importScripts("/controller/controller.sw.js");

addEventListener("fetch", (e) => {
  if ($scramjetController.shouldRoute(e)) {
    e.respondWith(routeWithErrors(e));
    return;
  }
  const leaked = leakedRequest(e);
  if (leaked) e.respondWith(routeLeaked(e, leaked));
});

// A page inside the proxy (a game, a site) sometimes asks for another site's file directly, past Scramjet's
// rewriting: an image, a script, an API call. Send those back through the proxy too, so nothing inside the
// proxy ever loads from another site's address. Pages outside the proxy (swift itself) are left alone.
const clientBases = new Map();   // clientId -> "/~/sj/<frame>/" for proxied pages, null for everything else
function proxyBaseOf(url) {
  try {
    const u = new URL(url);
    if (u.origin !== location.origin || !u.pathname.startsWith(PROXY_PREFIX)) return null;
    return u.pathname.slice(0, u.pathname.lastIndexOf("/") + 1);
  } catch { return null; }
}
function leakedRequest(e) {
  const req = e.request;
  if (!e.clientId || req.mode === "navigate" || (req.method !== "GET" && req.method !== "HEAD")) return null;
  if (clientBases.get(e.clientId) === null) return null;
  let u;
  try { u = new URL(req.url); } catch { return null; }
  if (u.origin === location.origin || (u.protocol !== "http:" && u.protocol !== "https:")) return null;
  return u;
}
async function routeLeaked(e, url) {
  let base = clientBases.get(e.clientId);
  if (base === undefined) {
    const client = await clients.get(e.clientId);
    base = client ? proxyBaseOf(client.url) : null;
    if (clientBases.size > 500) clientBases.clear();
    clientBases.set(e.clientId, base);
  }
  if (!base) return fetch(e.request);
  const req = e.request;
  return $scramjetController.route({
    request: {
      url: location.origin + base + encodeURIComponent(url.href),
      referrer: req.referrer, destination: req.destination, mode: req.mode, method: req.method,
      headers: req.headers, body: null, cache: req.cache,
    },
    clientId: e.clientId,
    resultingClientId: e.resultingClientId,
  });
}

// When a page in the swift browser can't load, the proxy answers with plain text ("Internal Service Worker
// Error: ...") or an empty 502, which shows as raw text or a blank page. For pages (not images, scripts...)
// swap that for a swift error page that says what went wrong in plain words, with Try again / Search / Back.
async function routeWithErrors(e) {
  const req = e.request;
  const isPage = req.mode === "navigate" || req.destination === "document" || req.destination === "iframe";
  let res;
  try {
    res = await $scramjetController.route(e);
  } catch (err) {
    if (!isPage) throw err;
    return errorPage(req.url, String(err && err.message || err));
  }
  if (!isPage) return res;
  if (res.status === 500) {
    const text = await res.clone().text().catch(() => "");
    if (text.startsWith("Internal Service Worker Error")) return errorPage(req.url, text.replace(/^Internal Service Worker Error:\s*/, ""));
  }
  if (res.status === 502) {
    const text = await res.clone().text().catch(() => "x");
    if (!text) return errorPage(req.url, "bad gateway: the connection dropped");
    if (text.startsWith("swift-proxy-error: ")) return errorPage(req.url, text.slice(19));
  }
  return res;
}

const PROXY_PREFIX = "/~/sj/";
function realUrl(proxied) {
  try {
    const u = new URL(proxied);
    const at = u.pathname.indexOf(PROXY_PREFIX);
    if (at < 0) return "";
    // the proxied address can have id segments before the real one: /~/sj/<id>/<id>/https%3A%2F%2F...
    const rest = decodeURIComponent(u.pathname.slice(at + PROXY_PREFIX.length) + u.search);
    const m = rest.match(/(?:https?|wss?):\/\/.*/i);
    return m ? m[0] : "";
  } catch { return ""; }
}

// Plain-words reason for each kind of failure. Order matters: the first match wins.
const REASONS = [
  [/could not connect to any wisp|wisp|websocket|did not open|closure invoked/i, "The proxy server is down",
    "swift couldn't reach its proxy server, so no site can load right now. Give it a minute and try again, or pick a different server in Settings."],
  [/dns|resolve|lookup|name not|no such host|enotfound|nxdomain|invalid domain|failed to look/i, "That site doesn't exist",
    "There's no website at this address. Check the spelling, or search for it instead."],
  [/expired|notvalidyet|not_after/i, "This site's certificate has expired",
    "Its security certificate is out of date, so the connection isn't safe. The site needs to fix this on their end."],
  [/invalidcertificate|certificate|unknownissuer|badsignature/i, "This site's certificate is broken",
    "Its security certificate isn't valid, so the connection isn't safe. Try a different site."],
  [/handshake eof|unexpectedeof/i, "Couldn't reach that site",
    "It might not exist (check the spelling), it might be down, or it might block proxies."],
  [/tls|ssl|handshake/i, "Secure connection failed",
    "The site's security check didn't go through. It might be down, misconfigured, or blocking proxies."],
  [/timed? ?out|timeout|deadline/i, "The site took too long",
    "It didn't answer in time. It might be slow or down right now."],
  [/refused|reset|eof|closed|broken pipe|aborted|bad gateway|unreachable|connect/i, "The site hung up",
    "The connection dropped before the page arrived. That's usually the site being down or blocking the proxy."],
  [/blocked|forbidden|denied|403/i, "The site blocked the proxy",
    "This site doesn't let proxies in. Try a different site."],
];

function errorPage(proxiedUrl, raw) {
  const site = realUrl(proxiedUrl);
  let host = "";
  try { host = new URL(site).hostname; } catch {}
  const [, title, why] = REASONS.find(([re]) => re.test(raw)) || [null, "Couldn't load this page", "Something went wrong between swift and the site. Try again in a moment."];
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  *{box-sizing:border-box;margin:0}
  body{min-height:100vh;display:grid;place-items:center;padding:24px;font-family:Inter,-apple-system,"Segoe UI",system-ui,sans-serif;color:#eef0fa;
    background:radial-gradient(1000px 600px at 15% 115%,#1d4fd8 0%,transparent 60%),#0c1022}
  .card{width:min(520px,100%);padding:34px 32px;border-radius:20px;text-align:center;background:rgba(18,23,51,.6);border:1px solid rgba(255,255,255,.09);box-shadow:0 30px 80px rgba(0,0,0,.45)}
  .ic{width:54px;height:54px;margin:0 auto 14px;display:grid;place-items:center;border-radius:16px;background:rgba(255,139,139,.12);color:#ff8b8b;font-size:26px;font-weight:800}
  h1{font-size:22px;font-weight:800}
  .host{margin-top:6px;font:13px ui-monospace,Menlo,Consolas,monospace;color:#8fa8ff;word-break:break-all}
  p{margin-top:12px;color:#9aa3c7;font-size:14.5px;line-height:1.55}
  .btns{display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:22px}
  button{padding:10px 18px;border-radius:999px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.07);color:#eef0fa;font-family:inherit;font-weight:600;font-size:13.5px;cursor:pointer}
  button.main{background:#8fa8ff;border-color:#8fa8ff;color:#0c1022}
  button:hover{filter:brightness(1.1)}
  details{margin-top:20px;text-align:left;color:#6d759b;font-size:12px}
  summary{cursor:pointer;text-align:center}
  code{display:block;margin-top:8px;padding:10px 12px;border-radius:10px;background:rgba(0,0,0,.3);font:12px ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;word-break:break-all;color:#9aa3c7}
</style></head><body><main class="card">
  <div class="ic">!</div>
  <h1>${esc(title)}</h1>
  ${host ? `<div class="host">${esc(host)}</div>` : ""}
  <p>${esc(why)}</p>
  <div class="btns">
    <button class="main" id="again">Try again</button>
    ${host ? `<button id="search">Search for it</button>` : ""}
    <button id="back">Go back</button>
  </div>
  <details><summary>Details</summary><code>${esc(raw.slice(0, 600))}${site ? "\n\n" + esc(site.slice(0, 300)) : ""}</code></details>
</main>
<script>
  document.getElementById("again").onclick = () => location.reload();
  document.getElementById("back").onclick = () => history.length > 1 ? history.back() : (parent.showView && parent.showView("home"));
  const s = document.getElementById("search");
  if (s) s.onclick = () => { try { const q = ${JSON.stringify(host.replace(/^www\./, ""))}; parent.swiftBrowse((parent.swiftSearchUrl ? parent.swiftSearchUrl() : "https://html.duckduckgo.com/html/?q=") + encodeURIComponent(q)); } catch (e) {} };
</script></body></html>`;
  return new Response(html, { status: 502, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
}
