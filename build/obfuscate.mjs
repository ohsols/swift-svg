// Obfuscates swift's client JS: reads readable sources from src/, writes
// obfuscated versions to the repo root (the files index.html actually loads).
//
//   node build/obfuscate.mjs            # build every file
//   node build/obfuscate.mjs chat music # build only these
//
// Safe for swift's multi-file, non-module setup:
//   - renameGlobals:false keeps every window.swift* global and top-level name,
//     so cross-file calls and the inline module in index.html keep working.
//   - each file gets a unique identifiersPrefix, so the string-array decoders
//     injected into separate files can never collide in the shared global scope.
//   - no controlFlowFlattening / deadCodeInjection / debugProtection: those add
//     heavy runtime cost, and swift already fights lag.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import JavaScriptObfuscator from 'javascript-obfuscator';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Loaded by index.html, in load order. Keep in sync with the <script> tags.
const FILES = [
  'dropdown', 'config', 'themes', 'settings', 'extras', 'wordmark', 'intro',
  'app', 'sidebar', 'games', 'endpoints', 'browse', 'movies', 'music',
  'cosmetics-catalog', 'chat', 'voice', 'hub', 'notify', 'admin', 'account',
  'rbx', 'plus', 'ai', 'smooth', 'tabs',
  // ES module (imported by name in index.html); its export binding is a global
  // name, so renameGlobals:false keeps `mountGradientWaves` intact.
  'gradient-waves',
  'sounds',
  'ads',
  'island',
];

const baseOptions = {
  compact: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  disableConsoleOutput: false,
  selfDefending: false,
  identifierNamesGenerator: 'hexadecimal',
  numbersToExpressions: false,
  renameGlobals: false,       // keep window.swift* globals + top-level names
  renameProperties: false,    // never touch property / payload key names
  simplify: true,
  splitStrings: true,
  splitStringsChunkLength: 8,
  stringArray: true,
  stringArrayCallsTransform: true,
  stringArrayEncoding: ['base64'],
  stringArrayIndexShift: true,
  stringArrayRotate: true,
  stringArrayShuffle: true,
  stringArrayWrappersChainedCalls: true,
  stringArrayWrappersCount: 2,
  stringArrayWrappersType: 'function',
  stringArrayThreshold: 1,
  transformObjectKeys: false, // keep object keys intact (API payloads, dicts)
  unicodeEscapeSequence: false,
};

// a, b, c, ... — a unique prefix per file so injected helper names are distinct
// across files that share one global scope.
// Past z (file 27+) it goes z1_, z2_, ... so earlier files keep their prefixes.
const prefixFor = (i) => (i < 26 ? String.fromCharCode(97 + i) : 'z' + (i - 25)) + '_';

const only = process.argv.slice(2).map((a) => a.replace(/\.js$/, ''));
const targets = only.length ? FILES.filter((f) => only.includes(f)) : FILES;
if (only.length && targets.length !== only.length) {
  const missing = only.filter((o) => !FILES.includes(o));
  console.error('Unknown file(s):', missing.join(', '));
  process.exit(1);
}

let totalIn = 0, totalOut = 0;
for (const name of targets) {
  const i = FILES.indexOf(name);
  const srcPath = join(ROOT, 'src', `${name}.js`);
  const outPath = join(ROOT, `${name}.js`);
  const code = readFileSync(srcPath, 'utf8');
  const result = JavaScriptObfuscator.obfuscate(code, {
    ...baseOptions,
    identifiersPrefix: prefixFor(i),
    seed: i + 1, // deterministic output so rebuilds don't churn the diff needlessly
  });
  const out = result.getObfuscatedCode();
  writeFileSync(outPath, out);
  totalIn += code.length;
  totalOut += out.length;
  console.log(
    `  ${name}.js`.padEnd(26),
    `${(code.length / 1024).toFixed(1)}kb -> ${(out.length / 1024).toFixed(1)}kb`,
  );
}
console.log(
  `\n${targets.length} file(s) obfuscated  ` +
  `${(totalIn / 1024).toFixed(0)}kb -> ${(totalOut / 1024).toFixed(0)}kb`,
);
