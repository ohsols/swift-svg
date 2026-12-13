// Static build for hosts that only serve files (Cloudflare Pages): copies what server.js would serve into dist/.
// The Node server isn't there, so its extras (the AI relay, the funny 404s) aren't either; everything else is.
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const out = join(root, 'dist');
const SKIP = new Set(['dist', 'node_modules', 'src', 'build', 'server', 'data', '.git', '.github', 'server.js', 'usage.js',
  'package.json', 'package-lock.json', 'bun.lock', '.gitignore', '.env', '.DS_Store']);

rmSync(out, { recursive: true, force: true });
mkdirSync(out);
let n = 0;
for (const name of readdirSync(root)) {
  if (SKIP.has(name) || name.endsWith('.sql') || name.endsWith('.md') || name.startsWith('.')) continue;
  cpSync(join(root, name), join(out, name), { recursive: true });
  n++;
}
// the service worker must be allowed to control the whole site
writeFileSync(join(out, '_headers'), '/sw.js\n  Service-Worker-Allowed: /\n  Cache-Control: no-cache\n');
console.log(`pages build: ${n} entries -> dist/`);
