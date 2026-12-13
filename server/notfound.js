// 404 pages for the site server. Each kind of wrong address gets its own lines; some get a fake loader first
// that "almost works" and then doesn't. All are real 404s, so nothing tells a scanner a path exists.
// Websocket traffic (the proxy's wisp connections) never reaches these: it isn't a page request.

const KINDS = [
  { // people poking at the proxy's insides
    re: /^\/(wisp|bare|bare-server|bareserver|uv|ultraviolet|scramjet|controller|epoxy|baremux|bare-mux|libcurl|service|proxy|prox|unblock|unblocker|tunnel|ws|socket|websocket)(\/|\.|$)/i,
    log: ['Opening a websocket…', 'In a browser tab…', 'By typing it in…', 'Handshaking…', 'The handshake was awkward…', 'Tunnel collapsed.'],
    lines: [
      ['That’s the engine room.', 'The proxy’s pipes live here. They carry websites, not visitors. Use the browser in swift instead.'],
      ['Wisp says hi. From far away.', 'Wisp talks in websockets, not web pages. Opening it in a tab is like calling a fax machine.'],
      ['You found the tunnel.', 'It goes somewhere, just not for you. The swift browser knows the way, so let it drive.'],
      ['No peeking at the plumbing.', 'This is how the proxy works, not where it lives. Open swift and use the address bar there.'],
    ],
    button: 'Use the swift browser',
  },
  { // bots and script kiddies looking for leaked files
    re: /^\/(\.git|\.svn|\.hg|\.htaccess|\.htpasswd|\.ds_store|\.vscode|\.idea|\.aws|\.ssh|wp-config|wp-content|wp-includes|xmlrpc|shell|cmd|webshell|phpinfo|info\.php|test\.php|backup|backups|dump|cgi-bin|vendor\/phpunit|actuator|\.well-known\/security)(\/|\.|$)|\.(bak|old|orig|swp|sql|zip|tar|gz|rar|7z|log|ini|yml|yaml|conf|pem|key)$/i,
    log: ['Scanning for secrets…', 'Found: nothing…', 'Scanning harder…', 'Still nothing…', 'Checking under the couch…', 'Giving up.'],
    lines: [
      ['Nothing to leak here.', 'No backups, no keys, no passwords lying around. Your scanner can go home.'],
      ['Script kiddie detected.', 'This isn’t WordPress and there’s no secret file. Impressive dedication though.'],
      ['404: secrets not found.', 'We keep those where you can’t type your way to them.'],
      ['Nice wordlist.', 'Every one of those addresses goes here. All of them. Have fun.'],
    ],
    button: 'Go do something fun instead',
  },
  { // admin panels
    re: /^\/(admin|administrator|wp-admin|wp-login|phpmyadmin|pma|cpanel|panel|dashboard|owner|staff|mod|moderator|root|backend|manage|manager|control|controlpanel|login\.php|admin\.php|\.env|config|server|secret|secrets|private|db|database|sudo|superuser|god|op)(\/|\.|$)/i,
    log: ['Loading admin panel…', 'Checking your credentials…', 'Checking them again because wow…', 'Asking the owner…', 'Owner said “who?”', 'Unlocking everything…'],
    lines: [
      ['Nice try.', 'You typed /admin into the address bar like it was going to work. Respect the confidence.'],
      ['Access denied (obviously).', 'The admin panel isn’t a page you visit. It’s a page that visits you, if you’re staff. You’re not.'],
      ['Bro really thought.', 'There’s no secret admin page. There’s just this one, and it’s laughing at you.'],
      ['Hacker voice: I’m out.', 'We checked your permissions. All zero of them.'],
    ],
    button: 'Go back to being a normal user',
  },
  { // the API's own address in a tab
    re: /^\/(api|graphql|v1|v2|rest|rpc)(\/|$)/i,
    lines: [
      ['This is the API’s door.', 'It only talks to swift, in JSON, and it doesn’t do small talk.'],
      ['Wrong side of the counter.', 'The API serves swift, not browsers. Order through the app.'],
      ['Beep boop. 404.', 'You reached a robot that only speaks to other robots.'],
    ],
    button: 'Back to swift',
  },
  { // sign-in pages that don't exist on their own
    re: /^\/(login|log-in|signin|sign-in|signup|sign-up|register|join|logout|auth|account|forgot|reset|password)(\/|\.|$)/i,
    lines: [
      ['Sign in lives inside swift.', 'There’s no separate login page. Open swift, go to Chat, and sign in or make an account there.'],
      ['No door here.', 'Your account is in the Chat tab. Forgot your password? Use “Forgot password?” with your recovery code.'],
    ],
    button: 'Open swift',
  },
  { // swift's own pages typed as website paths
    re: /^\/(home|games|game|movies|movie|music|chat|ai|settings|plus|swift\+|roblox|rbx|browse|browser|profile|shop|store|wallet|friends|messages|dm)(\/|$)/i,
    lines: [
      ['Close, but it’s swift://.', 'swift’s pages open inside the app. Go to swift and use the dial or type swift://games, swift://chat and so on.'],
      ['Right page, wrong door.', 'That lives inside swift, not at its own address. Open swift and you’ll find it in the dial.'],
      ['Everything’s inside.', 'swift is one page with everything in it. Head home and pick it from the dial.'],
    ],
    button: 'Open swift',
  },
];
const DEFAULT = {
  lines: [
    ['This page flew away.', 'Whatever was here took off and isn’t coming back.'],
    ['Nothing here.', 'You found the one empty corner of swift. Congrats, I guess.'],
    ['Wrong turn.', 'This link goes nowhere. The bird checked twice.'],
    ['Lost in the sky.', 'This page doesn’t exist, or it never did.'],
    ['404, but make it pretty.', 'The page is gone, but at least the error looks good.'],
    ['Not even the bird knows.', 'We looked everywhere. This page isn’t real.'],
  ],
  button: 'Back to swift',
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const kindOf = (path) => KINDS.find((k) => k.re.test(path)) || DEFAULT;

function page(path) {
  const k = kindOf(path);
  const [title, line] = pick(k.lines);
  const end = `<h1>${esc(title)}</h1><p>${esc(line)}</p><a class="btn" href="/">${esc(k.button)}</a>`;
  const body = k.log ? `
    <div class="fake" id="fake">
      <div class="bar"><i id="fill"></i></div>
      <p class="log" id="log">${esc(k.log[0])}</p>
    </div>
    <div class="reveal" id="reveal" hidden>${end}</div>
    <script>
      (() => {
        const steps = ${JSON.stringify(k.log)}; const fill = document.getElementById('fill'), log = document.getElementById('log');
        let i = 0; const t = setInterval(() => {
          i++; fill.style.width = Math.min(99, Math.round(i / steps.length * 99)) + '%';
          if (i < steps.length) { log.textContent = steps[i]; return; }
          clearInterval(t); log.textContent = '99%… lol no.';
          setTimeout(() => { document.getElementById('fake').hidden = true; document.getElementById('reveal').hidden = false; document.body.classList.add('shake'); }, 900);
        }, 650);
      })();
    </script>` : end;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>404 · swift</title>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;800&display=swap" rel="stylesheet">
<style>
  *{box-sizing:border-box;margin:0}
  body{min-height:100vh;display:grid;place-items:center;padding:24px;font-family:Inter,system-ui,sans-serif;color:#eef0fa;
    background:radial-gradient(1200px 700px at 20% 110%,#1d4fd8 0%,transparent 60%),radial-gradient(900px 600px at 90% -10%,#7fb2ff33 0%,transparent 60%),#0c1022;overflow:hidden}
  .card{position:relative;width:min(520px,100%);padding:40px 36px;border-radius:22px;text-align:center;
    background:rgba(18,23,51,.55);border:1px solid rgba(255,255,255,.09);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);
    box-shadow:0 30px 80px rgba(0,0,0,.45)}
  .code{font-size:clamp(84px,22vw,132px);font-weight:800;letter-spacing:-.04em;line-height:1;
    background:linear-gradient(90deg,#8fa8ff,#eef0fa,#7fb2ff,#8fa8ff);background-size:300% 100%;-webkit-background-clip:text;background-clip:text;color:transparent;
    animation:flow 6s linear infinite}
  @keyframes flow{to{background-position:-300% 0}}
  h1{margin-top:14px;font-size:24px;font-weight:800}
  p{margin-top:10px;color:#9aa3c7;font-size:15px;line-height:1.55}
  .btn{display:inline-block;margin-top:26px;padding:11px 20px;border-radius:999px;background:#8fa8ff;color:#0c1022;font-weight:600;text-decoration:none;transition:transform .15s}
  .btn:hover{transform:translateY(-1px)}
  .path{margin-top:18px;font:12px ui-monospace,Menlo,Consolas,monospace;color:#6d759b;word-break:break-all}
  .fake{margin-top:22px}
  .bar{height:10px;border-radius:99px;background:rgba(255,255,255,.08);overflow:hidden}
  .bar i{display:block;height:100%;width:0;background:linear-gradient(90deg,#8fa8ff,#6fd39a);transition:width .6s}
  .log{margin-top:12px;font:13px ui-monospace,Menlo,Consolas,monospace;color:#9aa3c7}
  .shake .card{animation:shake .5s}
  @keyframes shake{20%,60%{transform:translateX(-8px)}40%,80%{transform:translateX(8px)}}
  @media (prefers-reduced-motion:reduce){.code{animation:none}.shake .card{animation:none}}
</style></head>
<body><main class="card">
  <div class="code">404</div>${body}
  <p class="path">${esc(path.slice(0, 120))}</p>
</main></body></html>`;
}

module.exports = (req, res) => {
  res.status(404);
  if (req.method === 'GET' && (req.accepts(['html', 'json']) === 'html')) return res.type('html').send(page(req.path));
  res.end();
};
module.exports.kindOf = kindOf;
