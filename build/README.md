# Client build (obfuscation)

The client JS that `index.html` loads is **obfuscated**. The readable, editable
source lives in [`../src/`](../src). The files in the repo root (`chat.js`,
`music.js`, …) are generated output — do not edit them by hand.

## Workflow

1. Edit the readable source in `src/<file>.js`.
2. Rebuild:
   ```bash
   npm run obfuscate            # all files
   node build/obfuscate.mjs chat music   # just these
   ```
3. (optional) Check nothing broke:
   ```bash
   node --experimental-vm-modules build/smoke.mjs
   ```
4. Commit both `src/<file>.js` and the regenerated root `<file>.js`.

Deploy is unchanged: the VPS serves the committed (obfuscated) root files, so a
plain `git pull` picks them up. The obfuscator is a dev dependency and is only
needed where you run the build (not on the server).

## How it's configured

`build/obfuscate.mjs` uses `javascript-obfuscator` with deliberately
conservative, behaviour-preserving options:

- `renameGlobals: false` — every `window.swift*` global and top-level name is
  kept, so the files still wire together and the inline module in `index.html`
  can `import { mountGradientWaves }`.
- `renameProperties: false`, `transformObjectKeys: false` — property and payload
  key names are never touched (API bodies stay correct).
- a unique `identifiersPrefix` per file — the string-array decoder injected into
  each file can't collide with another file's in the shared global scope.
- no `controlFlowFlattening` / `deadCodeInjection` / `debugProtection` /
  `selfDefending` — those add heavy runtime cost; swift stays fast.

The readable `src/` and this `build/` directory are blocked from being served by
the `/src/` and `/build/` guards in `server.js`.
