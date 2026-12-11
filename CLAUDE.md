# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A client-only web app (Vite + React 19 + TypeScript + Zustand) for drawing the cabling of a single data-center rack. It has auto-cabling for Pure Storage **FlashArray** and **FlashBlade**: pick from dropdowns in Quick build and get a cabled rack, then edit it. Customers use it, so changes must be production quality. There is no backend: `npm run build` produces a static `dist/` (`base: './'`, so it can be hosted from any path).

## Commands

```bash
npm run dev            # Vite dev server
npm run build          # tsc -b && vite build
npm run typecheck      # tsc -b
npm run lint           # eslint .
npm test               # vitest run (unit tests, jsdom)
npx vitest run src/cabling/autocable.test.ts -t "breakout"   # single file / single test
npm run test:e2e       # Playwright (builds + previews on :4173; reuses a running server locally)
npx playwright test -g "share link"                          # single e2e test
npm run fixtures:update  # refresh src/test/fixtures/*.json from the live purerackdiagram API
npm run format         # prettier (printWidth 160, single quotes)
```

Unit tests and e2e tests never hit the network. Unit tests build Pure devices from `src/test/fixtures` (`src/test/helpers.ts`). The e2e suite mocks the purerackdiagram API with the same fixtures (`e2e/fixtures.ts`), and the `errors` fixture fails any test that logs a console error.

## purerackdiagram integration (verified behaviour, `src/pure/`)

- The "share URL" from purerackdiagram is the API URL itself: `https://61fuj0h54e.execute-api.us-east-1.amazonaws.com/default/rackdiagram?model=...`. Override the endpoint with `VITE_PRD_API`. CORS is open.
- Append `&json=True` to get `{image (base64 PNG, or an S3 link when image_type === 'link'), image_size, config, ports}`. `json_only=True` skips the image.
- **Ports are only returned for `face=back`.** URLs are normalized to back for ports; the front image is fetched separately (best effort).
- Port `loc` is in image pixels: about 260 px per RU and 2625 px wide for rear images. Front images are wider. The diagram's world units match this (`RU_HEIGHT=260`, `RACK_WIDTH=2625`).
- Gotchas handled in `normalize.ts`:
  - Port names repeat across shelves and across FlashBlade XFMs/FIOMs. They're disambiguated as `shelf1.ct0.eth0` and `xfm0.eth20`.
  - The speed field is spelled both `port_sfp_speed` and `port_sfp_speeds`.
  - FlashBlade configs lack `model_str`.
- Never hard-code Pure port layouts; they come from the API. Images are cached in IndexedDB (`prd:v1:` keys). Projects store only the URL plus normalized ports.

## Architecture

Data flows one way: **Project (model) → auto-cabling/validation (pure functions) → scene (geometry + routes) → SVG rendering**. The 3D view is a second, parallel scene: **Project → `layout3d/model3d` (mm geometry, 3D routes, cable lengths) → three.js**.

- `src/model/`: types (`Project`, `Device`, `PortDef`, `Connection`, `Endpoint`), factories, and rack-placement helpers. `physical.ts` has rack sizes (W × D presets, rail depth, side space for cable managers), default device depths and mounting rails. A `Connection` is the single source of truth for the diagram, port map, BOM and issues. It records cable, category, fabric, `auto` flag and per-end optic/lane.
- `src/catalog/`:
  - Switch and patch-panel models. Their faceplate port layouts are generated procedurally by `layoutCatalogModel` (dense faceplates switch to compact spacing); there are no bitmap images.
  - Models are generic port layouts grouped by `family` with a `variant` sub-option (speed / cage / port count). `examples` names real Arista / Cisco / Brocade models with that layout (verified against vendor datasheets); `hidden` models stay loadable but aren't offered. Never rename or remove a model id: saved projects and share links reference them. Ports tagged `AUX_SERVICE` (e.g. spine 2× 10G SFP+) are skipped by auto-cabling.
  - `catalogMatrix.test.ts` auto-cables every data / FC model against every Pure fixture and media option and expects zero validation errors; add new models there implicitly by adding them to the catalog.
  - Optic and cable catalog, plus fit rules: cage ↔ optic ↔ cable end.
  - Cable categories, with their colors.
- `src/cabling/`:
  - `autocable.ts` maps project + `AutoCableOptions` to connections. Connections with `auto: false` are user-owned: they are kept and their ports reserved on re-run.
  - `validate.ts` produces the errors and warnings shown in the Issues tab.
  - `media.ts` picks default optics and cables (incl. 10GBASE-T, OSFP 400G/800G, and 100G breakouts off 400G/800G ports).
  - `lengths.ts`: standard orderable lengths per cable kind and rounding up.
- `src/layout/`:
  - `geometry.ts` places devices in the rack. Gaps between devices become cable channels sized from lane counts, so `computeScene` runs routing twice. Empty runs of 3U or more collapse into breaks.
  - `router.ts` assigns lanes and builds paths for the styles orthogonal, rounded, curvy and straight. Cables whose other end is on the opposite rack face render as pass-through stubs.
  - By default devices sit flush at true RU scale (`view.cableChannels` off, migrated via `view.rev`); cables fan over device edges.
- `src/layout3d/model3d.ts`: physical model in mm (x across from the front, y up, z front rail → rear). Rear-face ports are mirrored in x. Routes go port → out of the faceplate → sideways to the nearer vertical cable manager → up/down (and along the side between faces) → in; short same-face hops go direct. Length = path + `rack.cableSlackM`, rounded up to a standard length (or the user's `connection.lengthM`). Used by the port map, BOM (cables grouped by length), Issues (too long for the cable type) and the 3D view.
- `src/state/`:
  - `store.ts`: Zustand store with undo/redo. `commit` is the only way to change the project. `setView` changes are not in history.
  - `operations.ts`: pure project edits (create, move endpoint with swap, delete).
  - `persistence.ts`: autosave to localStorage, project files, `parseProject` (validation/upgrades) and the legacy `#p=` lz-string links (no Pure ports; re-fetched on load). Legacy links must keep opening.
  - `share.ts`: full-state share links, `#s=2z.<payload>` (edit a copy) or `#view&s=…` (view only). Format 2 is a packed JSON (port rows against a key table, device indexes, view/auto-options diffed against frozen v2 bases, unknown fields kept in `x`). It's compressed with deflate-raw via CompressionStream and base64url (`2l.` = lz-string fallback). Pure ports are included, so links open without the API. Catalog ports regenerate from the model. Links over 32 KB aren't offered; the Share dialog offers the project file instead.
  - `session.ts`: boot (share link or autosave) and debounced autosave. View-only links set `readOnly` in the store, which refuses `commit`/undo/auto-cable and never reads or writes the autosave. "Make an editable copy" backs up the autosave first.
  - `quickBuild.ts`: the dropdown wizard → project.
- `src/export/`: port map and BOM (with CSV), and SVG/PNG image export (strips `.no-export` elements).
- `src/ui/`: panels (Quick build, Devices, Layers, Inspector), table views, top bar. `ui/diagram/` holds the SVG canvas: pan/zoom, device drag, endpoint-handle port moves, connect tool, hover emphasis. `ModelPicker` is the family + option picker used everywhere a catalog model is chosen. `Modal` portals to `<body>`.
- `src/ui/three/`: the 3D tab, lazy-loaded so three.js (~220 KB gzip) stays out of the main bundle. `scene.ts` builds the cabinet, devices (faces textured with purerackdiagram images or the catalog `Faceplate` SVG) and tube cables; `Rack3DView.tsx` handles camera presets, hover/click on cables (synced with the store selection), length summary, PNG and .glb export. e2e runs Chromium with SwiftShader for WebGL.

## Conventions

- Keep auto-cabling, validation and routing free of React and the DOM, so they stay unit-testable.
- Device names are user-facing and flow into exports. Port display names come from `portDisplayName`.
- When the purerackdiagram response format matters, check it against the live API (`npm run fixtures:update`, then inspect). Don't guess.
