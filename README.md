# Cable Diagram

Build a cabled diagram of a data-center rack in a few clicks. Pure Storage FlashArray and FlashBlade systems are pulled from purerackdiagram (image, port locations and specs) and auto-cabled to management switches, FC switches or patch panels, and Ethernet data switches.

**Live app:** https://sile16.github.io/cablediagram/

## Features

- **From purerackdiagram**: design the FlashArray or FlashBlade in [purerackdiagram](https://sile16.github.io/purerackdiagram/ui/) and click _Cable this rack_ (or paste its link). With no project the rack is built straight away; otherwise you choose to add it to a rack of the current project or start a new one.
- **Quick build**: choose switch counts and models, and media, around the purerackdiagram system, or for the network alone (no storage yet). The app builds the rack and cables it. Management ports are cabled by default with 1 or 2 cables per controller.
- **Paste a purerackdiagram link** to use any configuration it supports.
- **Edit**:
  - Drag devices to new U positions.
  - Drag a cable's A/B handle onto another port to move it.
  - Draw new cables with the Connect tool.
  - Set the optic for each end, the cable, breakout lane, label and length.
- **Re-run auto-cabling** at any time. Cables you edited or drew are kept.
- **View**:
  - Rear and front of the rack.
  - Rounded or curvy routing.
  - Show or hide each cable type.
  - Hovering over a cable highlights it.
- **Switch catalog**: generic port layouts covering Arista and Cisco switches shipped since 2022 (1G management, 10GBASE-T, 25G/100G leaf, 100G/400G/800G QSFP28, QSFP-DD and OSFP spine), Cisco MDS / Brocade FC, and LC, MPO and RJ45 patch panels. Pick a layout, then its speed or size; example vendor models are shown.
- **Multiple racks and a floor plan**: add racks, move devices between them, and place, rotate and line up the racks on a top-down floor plan. Draw overhead cable trays; cables between racks are routed up and out of the rack, along the trays and down into the other rack, and Issues warns about cables between racks with no tray. Or set the project to run cables between racks under a raised floor, along under-floor trays. Trays that meet are joined into one run. The floor plan shows each rack's posts and rails.
- **Rack cabinets**: pick a generic size, a custom width × depth, or a vendor cabinet (APC NetShelter SX, Vertiv VR, Eaton SmartRack / RA, Chatsworth TeraFrame, Rittal TS IT, Panduit FlexFusion) with its outer size and factory rail positions taken from the datasheet. Rail depth and front setback can be adjusted per rack, and Issues warns when a chassis is too deep for the cabinet or a tray runs through the top of a rack.
- **3D model**: generate a 3D view of the finished racks and trays in a chosen cabinet, with cables routed through horizontal cable managers next to the switches and down the vertical managers beside the rack posts. Every cable gets an estimated length, rounded up to a standard length, which flows into the port map and bill of materials. Export a PNG or a .glb 3D model.
- **Servers and cable managers**: generic 1U / 2U servers (front rails, ports at the rear; their cables get a 0.9 m / 3 ft service loop so they can slide out while cabled, settable per device) and 1U / 2U horizontal cable managers, added above or below any device or under each switch by Quick build.
- **Issues**: optic/cage/cable mismatches, speed and protocol conflicts, double-booked ports, breakout inconsistencies, device and rack overlaps, cables too long for their type, cables between racks without a tray.
- **Export**:
  - Port map (CSV or print/PDF) using your device names.
  - Bill of materials.
  - PNG or SVG of the diagram.
  - Project file.
  - Share link: the whole rack is compressed into the link (nothing is uploaded), as an editable copy or view only.

Everything runs in the browser. Projects autosave locally as you edit, and File → Projects lists every project kept in this browser (open, download, upload, delete). Nothing is uploaded except requests to purerackdiagram.

## For AI agents and scripts

[llms.txt](https://sile16.github.io/cablediagram/llms.txt) is the full guide (generated from the option and model catalogs). In short:

- **Command-line tool**, no browser: `curl -fsSLO https://sile16.github.io/cablediagram/cablediagram.mjs`, then `node cablediagram.mjs build "<purerackdiagram link>" --dataModel eth-32x100g --format summary`. Formats: JSON report (with edit/view links), summary, port map and BOM CSV, issues, project file, link. `report <project file>` reports on a saved project.
- **Links**: `#prd=<encoded purerackdiagram link>&dataModel=…&san=patch&new=1` opens the app with the rack built using those options.
- **Page API**: `window.cableDiagram.build(link, options)`, `report()`, `project()`, `open(json)`, `autoCable(options)`, `shareLink()`.

## Development

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # unit tests
npx playwright install chromium   # once
npm run test:e2e     # browser tests
npm run build        # static site in dist/, with dist/cablediagram.mjs and dist/llms.txt
npm run cli -- build "<link>" --format summary   # run the built command-line tool
```

Set `VITE_PRD_API` to point at a different purerackdiagram endpoint.
