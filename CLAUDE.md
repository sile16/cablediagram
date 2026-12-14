# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A client-only web app (Vite + React 19 + TypeScript + Zustand) for drawing the cabling of data-center racks: one or more racks, placed on a floor plan with overhead cable trays. It has auto-cabling for Pure Storage **FlashArray** and **FlashBlade**: the system is designed in purerackdiagram's UI (we don't duplicate its builder), arrives by its "Cable this rack" link or a pasted link, and Quick build adds the switches and cables it; then edit it. It is meant for customers, so changes must be production quality. There is no backend: `npm run build` produces a static `dist/` (`base: './'`, so it can be hosted from any path).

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
npm run cli -- build "<prd link>" --format summary   # the built command-line tool (after npm run build)
```

Unit tests and e2e tests never hit the network. Unit tests build Pure devices from `src/test/fixtures` (`src/test/helpers.ts`). The e2e suite mocks the purerackdiagram API with the same fixtures (`e2e/fixtures.ts`), and the `errors` fixture fails any test that logs a console error.

## purerackdiagram integration (verified behaviour, `src/pure/`)

- The "share URL" from purerackdiagram is the API URL itself: `https://61fuj0h54e.execute-api.us-east-1.amazonaws.com/default/rackdiagram?model=...`. Override the endpoint with `VITE_PRD_API` and the UI link with `VITE_PRD_UI`. CORS is open.
- Append `&json=True` to get `{image (base64 PNG, or an S3 link when image_type === 'link'), image_size, config, ports}`. `json_only=True` skips the image.
- **Ports are only returned for `face=back`.** URLs are normalized to back for ports; the front image is fetched separately (best effort).
- Port `loc` is in image pixels: about 260 px per RU and 2625 px wide for rear images. Front images are wider. The diagram's world units match this (`RU_HEIGHT=260`, `RACK_WIDTH=2625`).
- Gotchas handled in `normalize.ts`:
  - Port names repeat across shelves, FlashBlade XFMs and (multi-chassis) FIOMs. They're disambiguated as `shelf1.ct0.eth0`, `xfm0.eth20` and `ch2.fm0.eth1` (chassis numbered top to bottom; a single chassis keeps `fm0.eth1`).
  - `config.ru` undercounts multi-chassis FlashBlades; `pureRu` uses the image height (~260 px/RU) when they disagree.
  - XFM ports are 0-based (`eth0` is the install guide's ETH1): `eth0`–`eth19` chassis ports, `eth20`–`eth27` uplinks (ETH21–28), `eth30`/`eth31` ISLs. FIOM→XFM cabling follows the fixed 1–5 chassis layout in `xfmPortFor` (autocable.ts).
  - The speed field is spelled both `port_sfp_speed` and `port_sfp_speeds`.
  - FlashBlade configs lack `model_str`.
- Never hard-code Pure port layouts; they come from the API. Images are cached in IndexedDB (`prd:v1:` keys). Projects store only the URL plus normalized ports.

## Architecture

Data flows one way: **Project (model) → auto-cabling/validation (pure functions) → scene (geometry + routes) → SVG rendering**. The 3D view is a second, parallel scene: **Project → `layout3d/model3d` (mm geometry, 3D routes, cable lengths) → three.js**.

**Versioning, no migrations.** `Project.version` is `PROJECT_VERSION` (2), the autosave key carries it, and share links carry their own format number (`3z.`). Nothing is in real use yet, so when the shape changes, bump the number and refuse other versions with a clear message; don't write upgrade code.

- `src/model/`: types (`Project`, `Rack`, `CableTray`, `Device`, `PortDef`, `Connection`, `Endpoint`), factories, and rack-placement helpers. A project has `racks[]` (each with a floor position in mm and a rotation; rotation 0 = front faces down the plan) and `trays[]` (polylines in mm at a height). Each device has a `rackId`; `racks.ts` has `rackOf`, `devicesInRack`, footprints and default placement. `rack.ts` helpers (`isRangeFree`, `findFreeRu`, `autoArrange`) take one rack's devices. `physical.ts` has rack sizes (W × D presets, rail depth, side space for cable managers), default device depths (Pure chassis depths from their technical specifications in `PURE_DEPTH_MM`) and mounting rails. `depthSections` splits a FlashBlade drawn with its XFMs into an XFM-deep band (658 mm, flush with the chassis at the rear, gap at the front) over the chassis (813 mm); the 3D box, port positions and 3D view follow the sections. A `Connection` is the single source of truth for the diagram, port map, BOM and issues. It records cable, category, fabric, `auto` flag and per-end optic/lane.
- `src/catalog/`:
  - Switch, patch-panel, generic server (role `server`, front-mounted via the model's `mount`) and horizontal cable manager models (`hcm-1u`/`hcm-2u`: role `other`, no ports, `cableManager: true`; their fingers stand out from the rails of their port face). Their faceplate port layouts are generated procedurally by `layoutCatalogModel` (dense faceplates switch to compact spacing); there are no bitmap images.
  - Models are generic port layouts grouped by `family` with a `variant` sub-option (speed / cage / port count). `examples` names real Arista / Cisco / Brocade models with that layout (verified against vendor datasheets); `hidden` models stay loadable but aren't offered. Never rename or remove a model id: saved projects and share links reference them. Ports tagged `AUX_SERVICE` (e.g. spine 2× 10G SFP+) are skipped by auto-cabling.
  - `catalogMatrix.test.ts` auto-cables every data / FC model against every Pure fixture and media option and expects zero validation errors; add new models there implicitly by adding them to the catalog.
  - Rack cabinet models (`racks.ts`): APC, Vertiv, Eaton, CPI, Rittal, Panduit, with outer size, rail-depth range / factory position, front setback and side space, each taken from the cited datasheet. Fields a datasheet doesn't state are left out and `rackDims` (model/physical.ts) falls back to estimates; resolution order is rack override → cabinet model → generic default. Same id rule as switch models.
  - Optic and cable catalog, plus fit rules: cage ↔ optic ↔ cable end. Each optic has a `phy` (both ends must match; breakout lanes match the trunk's `breakoutPeer`) and `reachM` per cable grade from IEEE 802.3 / FC-PI (sources in `OPTIC_SPECS`); each fiber / twisted-pair cable has a `grade` (OM2–OM5, OS2, Cat6/6A), DAC/AOC a `maxLengthM`. Validation errors on a missing grade or MMF/SMF mix and warns when the estimated length exceeds the reach (`BASE_T_REACH_M` between RJ45 ports).
  - Cable categories, with their colors.
- `src/cabling/`:
  - `autocable.ts` maps project + `AutoCableOptions` to connections. Connections with `auto: false` are user-owned: they are kept and their ports reserved on re-run.
  - `validate.ts` produces the errors and warnings shown in the Issues tab.
  - `fit.ts`: which cables and optics can join two ports (cage, protocol, port speed (a breakout trunk may run below it), connector, fiber/grade, PHY agreement), for the Inspector's pickers, and `changeCable` / `changeOptic`, which keep the rest of the link working (other optic, cable, lane, breakout legs; a straight cable removes the other legs). `fit.test.ts` checks every auto-cabled choice counts as fitting.
  - `media.ts` picks default optics and cables (incl. 10GBASE-T, OSFP 400G/800G, and 100G breakouts off 400G/800G ports).
  - `lengths.ts`: standard orderable lengths per cable kind and rounding up.
- `src/layout/`:
  - `geometry.ts` places devices in the rack. Gaps between devices become cable channels sized from lane counts, so `computeScene` runs routing twice. Empty runs of 3U or more collapse into breaks.
  - `router.ts` assigns lanes and builds paths for the styles rounded (right-angle lanes with rounded corners, the default) and curvy. Cables whose other end is on the opposite rack face render as pass-through stubs. Jumpers within one device (FIOM → XFM, chassis → shelf) run sideways from the port to the gutter ("side" routes) unless they are a short hop at the device's edge, like the XFM ISLs. Each rack is routed on its own and the racks are laid out left to right (mirrored in the rear view); a cable to another rack goes up the gutter facing that rack, across an overhead lane, and down. `Scene` has `racks[]` (geometry with an x offset `ox`), `rackOfDevice` and merged `boxes`.
  - By default devices sit flush at true RU scale (`view.cableChannels` off, migrated via `view.rev`); cables fan over device edges.
- `src/layout3d/model3d.ts`: physical model in mm. Device boxes are rack-local (x across from the front, y up, z front rail → rear); ports and routes are in world coordinates (x, z = floor plan x, y; y up) via `rackToWorld`. Rear-face ports are mirrored in x. Routes go port → out of the faceplate → sideways (inside a horizontal cable manager directly above/below the device on its port face, if any) → to the vertical manager beside the nearer post (`postZ`, lanes stacking toward the door) → up/down (and along the side between faces) → in; short same-face jumpers within one device (XFM ISLs, shelf cables) go direct; links between devices always go via the side managers unless both ends share a horizontal manager. Between racks: up the manager and out of the roof, along the tray network (Dijkstra over tray vertices, crossings, and ends within 600 mm of another tray), down into the other rack; with no connected tray it runs straight over the top and Issues warns. Trays have a level (`level: 'underfloor'` means `heightMm` is the depth below the tiles); only trays of the project's `cableRoute` level carry cables (`trayInUse`), so under the floor cables go down the manager to `floorY` and along the under-floor trays (loose under the floor, and flagged, when none links the racks). Trays carry every cable kind for now; limiting a tray to power / management / fiber is planned. `trayJoins` gives the pieces drawn in 3D where trays of one level meet (gap bridges, drops between crossings at different heights). `trayWalls.ts` draws the tray side walls only along the outside of the joined floors at each height (no walls across a T, a crossing or the inside of a bend; curved outside of bends). Length = path + `project.cableSlackM` + 0.9 m per end on a device that `slidesOut` (servers by default, `device.serviceLoop` overrides), rounded up to a standard length (or the user's `connection.lengthM`). Used by the port map, BOM (cables grouped by length), Issues (too long for the cable type) and the 3D view.
- `src/state/`:
  - `store.ts`: Zustand store with undo/redo. `commit` is the only way to change the project. `setView` changes are not in history.
  - `operations.ts`: pure project edits (create, move endpoint with swap, delete).
  - `persistence.ts`: autosave of the open project to localStorage, project files and `parseProject` (validation; refuses other versions).
  - `library.ts` / `projects.ts`: the other projects kept in this browser (one localStorage entry each plus an index; File → Projects, `ProjectsDialog`). Opening another project (new, from the list, a file, an edit/share link, "Make an editable copy", purerackdiagram's New project) stores the open one in the list first; blank projects aren't kept, and an incoming project whose id is already listed gets a new id. Delete project opens the most recently edited one.
  - `share.ts`: full-state share links, `#s=3z.<payload>` (edit a copy) or `#view&s=…` (view only). Format 3 is a packed JSON (racks and trays as rows, port rows against a key table, rack/device indexes, view/auto-options diffed against frozen bases, unknown fields kept in `x`). It's compressed with deflate-raw via CompressionStream and base64url (`3l.` = lz-string fallback). Pure ports are included, so links open without the API. Catalog ports regenerate from the model. Links over 32 KB aren't offered; the Share dialog offers the project file instead.
  - `session.ts`: boot (share link or autosave) and debounced autosave. View-only links set `readOnly` in the store, which refuses `commit`/undo/auto-cable and never reads or writes the autosave. "Make an editable copy" keeps the local project in the Projects list first.
  - `quickBuild.ts`: purerackdiagram link + network choices → cabled project (optionally a cable manager under each switch, kept attached by `autoArrange`). Storage `none` builds just the network (`networkOnly` form defaults: no SAN, switch management ports cabled); `quickBuildPrefs.ts` holds the saved form and network defaults per storage kind.
  - `incoming.ts`: `#prd=<purerackdiagram API URL>` links (purerackdiagram's "Cable this rack" button). Only the configured API host is accepted. With no local project it builds one; otherwise `IncomingDialog` asks: add to a rack (or a new rack) of the current project, optionally auto-cabled, or start a new project (current one kept in the Projects list).
    Link hashes may add build options (`&dataModel=…`, see `api/options.ts`, applied over the saved Quick build settings) and `&new=1` (new project without the dialog).
- `src/export/`: port map and BOM (with CSV), and SVG/PNG image export (strips `.no-export` elements).
- `src/api/`: headless use, for AI agents and scripts. `options.ts` is the one table of named build options (link hash, CLI flags, page API); `PROJECT_FILE_OPTIONS` are the cabling-only ones allowed on an existing project. `headless.ts` builds a project from a link + options and produces the JSON `Report` (bump `REPORT_FORMAT` when its shape changes). `guide.ts` generates the agent guide, built to `dist/llms.txt`. `browser.ts` installs `window.cableDiagram` after start-up. `src/pure/headless.ts` fetches ports without images (`json_only`).
- `src/cli/`: the command-line tool. `main.ts` (`run(argv, io)`, unit-tested; exit 0 / 1 bad input / 2 validation errors) and `bin.ts` (Node wiring, its own `tsconfig.cli.json`). `vite.cli.config.ts` bundles it to the single file `dist/cablediagram.mjs`, hosted with the app.
- `src/ui/`: panels (Quick build, Devices, Layers, Inspector), table views, top bar. `ui/diagram/` holds the SVG canvas: pan/zoom, device drag, endpoint-handle port moves, connect tool, hover emphasis. `ModelPicker` is the family + option picker used everywhere a catalog model is chosen. `Modal` portals to `<body>`.
- `src/ui/floor/FloorPlan.tsx`: the Floor plan tab (SVG in mm), showing each rack's posts, rails and vertical-manager side space: drag racks (snapping to the 50 mm grid and to neighbouring racks), rotate them, draw and edit trays, and see cables between racks along their 3D route. The Inspector edits racks (`{type:'rack'}` selection) and trays (`{type:'tray'}`).
- `src/ui/three/`: the 3D tab, lazy-loaded so three.js (~220 KB gzip) stays out of the main bundle. `scene.ts` builds each rack as a group placed and rotated on the floor; cables that share a line are packed side by side by `layout3d/bundle.ts` (display only, lengths come from the unbundled routes) (cabinet, devices (faces textured with purerackdiagram images or the catalog `Faceplate` SVG) ), trays and tube cables in world coordinates; `Rack3DView.tsx` handles camera presets, hover/click on cables (synced with the store selection), length summary, PNG and .glb export. e2e runs Chromium with SwiftShader for WebGL.

## Conventions

- Keep auto-cabling, validation and routing free of React and the DOM, so they stay unit-testable.
- Device names are user-facing and flow into exports. Port display names come from `portDisplayName`.
- When the purerackdiagram response format matters, check it against the live API (`npm run fixtures:update`, then inspect). Don't guess.
