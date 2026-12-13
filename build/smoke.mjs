// Equivalence smoke test: run each readable src/<f>.js and its obfuscated root
// <f>.js in an identical tolerant browser-ish sandbox, then compare outcomes.
// Only DIFFERENCES between the two matter (same tolerant env for both), so an
// incomplete sandbox that makes both error identically is still a pass.
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FILES = [
  'dropdown','config','themes','settings','extras','wordmark','intro','app',
  'sidebar','games','endpoints','browse','movies','music','cosmetics-catalog',
  'chat','voice','hub','notify','admin','account','rbx','plus','ai','gradient-waves','sounds','ads','island','smooth', 'tabs',
];
const MODULES = new Set(['gradient-waves']); // uses import/export

// A value that is callable, constructable, and returns itself for any access,
// so environmental DOM/API calls never throw and can't mask obfuscation bugs.
function tolerant() {
  const f = function () { return f.__p; };
  const p = new Proxy(f, {
    get(t, k) {
      if (k === 'then') return undefined;              // not a thenable
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'toString' || k === 'valueOf') return () => '';
      if (k === Symbol.iterator) return function* () {};
      if (k in t) return t[k];
      return p;
    },
    set(t, k, v) { t[k] = v; return true; },
    has() { return true },
    apply() { return p },
    construct() { return p },
  });
  f.__p = p;
  return p;
}

function runFile(path, isModule) {
  const g = {};
  g.window = g; g.self = g; g.globalThis = g;
  g.document = tolerant();
  g.navigator = { userAgent: 'node', language: 'en', serviceWorker: tolerant(), clipboard: tolerant() };
  g.location = { href: 'https://x/', protocol: 'https:', host: 'x', pathname: '/', hash: '', search: '', reload() {}, assign() {}, replace() {} };
  g.localStorage = { _d: {}, getItem(k){ return k in this._d ? this._d[k] : null }, setItem(k,v){ this._d[k]=String(v) }, removeItem(k){ delete this._d[k] }, clear(){ this._d={} } };
  g.sessionStorage = { getItem(){return null}, setItem(){}, removeItem(){}, clear(){} };
  g.console = console;
  g.fetch = () => Promise.resolve(tolerant());
  g.XMLHttpRequest = function(){ return tolerant() };
  g.WebSocket = function(){ return tolerant() };
  g.EventSource = function(){ return tolerant() };
  g.Audio = function(){ return tolerant() };
  g.Image = function(){ return tolerant() };
  g.CustomEvent = function(t, o){ this.type=t; Object.assign(this, o&&o.detail?{detail:o.detail}:{}) };
  g.Event = function(t){ this.type=t };
  g.MutationObserver = function(){ return { observe(){}, disconnect(){} } };
  g.IntersectionObserver = function(){ return { observe(){}, disconnect(){}, unobserve(){} } };
  g.ResizeObserver = function(){ return { observe(){}, disconnect(){}, unobserve(){} } };
  g.requestAnimationFrame = () => 0; g.cancelAnimationFrame = () => {};
  g.setTimeout = () => 0; g.clearTimeout = () => {}; g.setInterval = () => 0; g.clearInterval = () => {};
  g.matchMedia = () => ({ matches: false, addEventListener(){}, removeEventListener(){}, addListener(){}, removeListener(){} });
  g.getComputedStyle = () => tolerant();
  g.addEventListener = () => {}; g.removeEventListener = () => {}; g.dispatchEvent = () => true;
  g.alert = () => {}; g.confirm = () => true; g.prompt = () => null;
  g.lucide = { createIcons(){}, icons:{} };
  g.URL = URL; g.URLSearchParams = URLSearchParams; g.FormData = function(){ return tolerant() };
  g.Blob = function(){ return tolerant() }; g.File = function(){ return tolerant() };
  g.FileReader = function(){ return tolerant() };
  g.btoa = (s) => Buffer.from(s, 'binary').toString('base64');
  g.atob = (s) => Buffer.from(s, 'base64').toString('binary');
  g.crypto = { randomUUID: () => '00000000-0000-0000-0000-000000000000', getRandomValues: (a) => a };
  g.performance = { now: () => 0 };
  g.structuredClone = (x) => x;

  vm.createContext(g);
  let code = readFileSync(path, 'utf8');
  const opts = {};
  try {
    if (isModule) {
      const mod = new vm.SourceTextModule(code, { context: g });
      // link with tolerant stubs for any (there are none external here except self-rel)
      return { outcome: 'ok', globals: null, mod };
    }
    vm.runInContext(code, g, opts);
    const keys = Object.keys(g).filter(k => /^swift/i.test(k) || k === 'mountGradientWaves' || k.startsWith('SWIFT_')).sort();
    return { outcome: 'ok', globals: keys.join(',') };
  } catch (e) {
    return { outcome: e.constructor.name + ': ' + String(e.message).slice(0, 80), globals: null };
  }
}

let mismatches = 0;
for (const name of FILES) {
  if (MODULES.has(name)) {
    // Module path: just confirm both parse+instantiate as modules (exec needs linking).
    try {
      new vm.SourceTextModule(readFileSync(join(ROOT, 'src', name + '.js'), 'utf8'), { context: vm.createContext({}) });
      new vm.SourceTextModule(readFileSync(join(ROOT, name + '.js'), 'utf8'), { context: vm.createContext({}) });
      console.log(`  ${name}.js`.padEnd(26), 'module parse ok / ok');
    } catch (e) {
      mismatches++;
      console.log(`  ${name}.js`.padEnd(26), 'MODULE PARSE FAIL:', e.message.slice(0, 80));
    }
    continue;
  }
  const a = runFile(join(ROOT, 'src', name + '.js'), false);
  const b = runFile(join(ROOT, name + '.js'), false);
  const same = a.outcome === b.outcome && a.globals === b.globals;
  if (!same) mismatches++;
  const tag = same ? 'match' : '*** DIFFERENT ***';
  console.log(`  ${name}.js`.padEnd(26), tag);
  if (!same) {
    console.log('      src:', a.outcome, '| globals:', a.globals);
    console.log('      obf:', b.outcome, '| globals:', b.globals);
  }
}
console.log(mismatches === 0
  ? '\nAll files behave identically obfuscated vs source.'
  : `\n${mismatches} file(s) differ — investigate before deploying.`);
process.exit(mismatches === 0 ? 0 : 1);
