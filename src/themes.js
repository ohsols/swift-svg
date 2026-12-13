// Background themes for swift+: the colours of the wave background. Names follow ChillZone v2's themes.
// horizon = the far haze, wave = the wave body, crest = the highlights on the crests.
window.SWIFT_THEMES = [
  { id: 'swift',     name: 'Swift',     horizon: '#07173f', wave: '#1d4fd8', crest: '#7fb2ff' },
  { id: 'midnight',  name: 'Midnight',  horizon: '#050505', wave: '#3b3b42', crest: '#d6d6dc' },
  { id: 'nordic',    name: 'Nordic',    horizon: '#0b1b33', wave: '#2a6f97', crest: '#9bd7f5' },
  { id: 'arctic',    name: 'Arctic',    horizon: '#0a1d2b', wave: '#4fa8cf', crest: '#e6f7ff' },
  { id: 'aura',      name: 'Aura',      horizon: '#14083a', wave: '#6d3df0', crest: '#c4b0ff' },
  { id: 'dracula',   name: 'Dracula',   horizon: '#191623', wave: '#7b5fc9', crest: '#ff79c6' },
  { id: 'sakura',    name: 'Sakura',    horizon: '#2a0b1c', wave: '#d6457f', crest: '#ffc2d9' },
  { id: 'sunset',    name: 'Sunset',    horizon: '#2a0a1a', wave: '#e0486b', crest: '#ffb36b' },
  { id: 'ember',     name: 'Ember',     horizon: '#200b02', wave: '#d9541a', crest: '#ffc08a' },
  { id: 'gold',      name: 'Gold',      horizon: '#1d1403', wave: '#c9931a', crest: '#ffe08a' },
  { id: 'emerald',   name: 'Emerald',   horizon: '#03231a', wave: '#0f9d6a', crest: '#86f0c4' },
  { id: 'matrix',    name: 'Matrix',    horizon: '#00110a', wave: '#0a8f3c', crest: '#7dff9c' },
  { id: 'halloween', name: 'Halloween', horizon: '#12061f', wave: '#6b2fc9', crest: '#ff9a3c' },
  { id: 'christmas', name: 'Christmas', horizon: '#04190f', wave: '#1f7a3a', crest: '#ff5a5a' },
  { id: 'ocean',     name: 'Ocean',     horizon: '#021c22', wave: '#0e7c86', crest: '#6ff0e6' },
  { id: 'crimson',   name: 'Crimson',   horizon: '#1a0306', wave: '#b3122e', crest: '#ff7a8c' },
  { id: 'neon',      name: 'Neon',      horizon: '#0a0620', wave: '#e0217f', crest: '#3ff3ff' },
  { id: 'lavender',  name: 'Lavender',  horizon: '#1a1430', wave: '#8a74c9', crest: '#e3d8ff' },
  { id: 'mocha',     name: 'Mocha',     horizon: '#1a0f08', wave: '#8a5a36', crest: '#f0d2a8' },
];
window.swiftThemeById = (id) => window.SWIFT_THEMES.find((t) => t.id === id) || window.SWIFT_THEMES[0];

window.swiftApplyThemeVars = (theme) => {
  const t = theme || window.SWIFT_THEMES[0];
  const hexToRgb = (hex) => {
    const clean = String(hex || '').replace('#', '');
    const full = clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean.padEnd(6, '0').slice(0, 6);
    const n = parseInt(full, 16);
    if (!Number.isFinite(n)) return '7, 23, 63';
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  };
  const root = document.documentElement.style;
  // Christmas dresses the page up: Santa hat on the bird, a tree by the name, falling snow (style.css, html.xmas)
  const xmas = t.id === 'christmas';
  document.documentElement.classList.toggle('xmas', xmas);
  let snow = document.getElementById('xmas-snow');
  if (xmas && !snow) { snow = document.createElement('div'); snow.id = 'xmas-snow'; snow.setAttribute('aria-hidden', 'true'); document.body?.prepend(snow); }
  else if (!xmas) snow?.remove();
  root.setProperty('--theme-horizon', t.horizon);
  root.setProperty('--theme-wave', t.wave);
  root.setProperty('--theme-crest', t.crest);
  root.setProperty('--theme-horizon-rgb', hexToRgb(t.horizon));
  root.setProperty('--theme-wave-rgb', hexToRgb(t.wave));
  root.setProperty('--theme-crest-rgb', hexToRgb(t.crest));

  // Recolour the whole interface (panels, borders, text, accent) from the theme,
  // so a theme changes chat, admin and every page, not only the waves.
  const VARS = ['--night', '--deep', '--ridge', '--ridge-2', '--wire', '--wire-soft', '--mist', '--mist-2', '--paper', '--sky', '--sky-ink'];
  if (t.id === 'swift') { VARS.forEach((v) => root.removeProperty(v)); return; } // the stylesheet's own palette
  const rgb = (hex) => hexToRgb(hex).split(',').map(Number);
  const mix = (a, b, w) => '#' + a.map((x, i) => Math.round(x + (b[i] - x) * w).toString(16).padStart(2, '0')).join('');
  const H = rgb(t.horizon), W = rgb(t.wave), C = rgb(t.crest), K = [6, 6, 8], G = [150, 150, 156];
  const night = rgb(mix(K, H, .55));
  root.setProperty('--night', mix(night, night, 0));
  root.setProperty('--deep', mix(night, W, .09));
  root.setProperty('--ridge', mix(night, W, .17));
  root.setProperty('--ridge-2', mix(night, W, .25));
  root.setProperty('--wire', mix(night, C, .17));
  root.setProperty('--wire-soft', mix(night, C, .1));
  root.setProperty('--mist', mix(G, C, .45));
  root.setProperty('--mist-2', mix(G, night, .35));
  root.setProperty('--paper', mix([250, 250, 252], C, .08));
  root.setProperty('--sky', mix(C, [255, 255, 255], .05));
  root.setProperty('--sky-ink', mix(night, night, 0));
};

// swift's own Reduce motion switch (Settings → Appearance). The OS setting is ignored on purpose.
window.swiftReduceMotion = () => {
  try { if (document.documentElement.classList.contains('reduce-motion')) return true; return !!JSON.parse(localStorage.getItem('swift-settings') || '{}').reduceMotion; } catch { return false; }
};
