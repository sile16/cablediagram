# Cable Diagram

Build a cabled diagram of a data-center rack in a few clicks. Pure Storage FlashArray and FlashBlade systems are pulled from purerackdiagram (image, port locations and specs) and auto-cabled to management switches, FC switches or patch panels, and Ethernet data switches.

**Live app:** https://sile16.github.io/cablediagram/

## Features

- **Quick build**: choose the array, switch counts and models, and media. The app builds the rack and cables it. Management ports are cabled by default with 1 or 2 cables per controller.
- **Paste a purerackdiagram link** to use any configuration it supports.
- **Edit**:
  - Drag devices to new U positions.
  - Drag a cable's A/B handle onto another port to move it.
  - Draw new cables with the Connect tool.
  - Set the optic for each end, the cable, breakout lane, label and length.
- **Re-run auto-cabling** at any time. Cables you edited or drew are kept.
- **View**:
  - Rear and front of the rack.
  - Square, rounded, curvy or straight routing.
  - Show or hide each cable type.
  - Hovering over a cable highlights it.
- **Issues**: optic/cage/cable mismatches, speed and protocol conflicts, double-booked ports, breakout inconsistencies, rack overlaps.
- **Export**:
  - Port map (CSV or print/PDF) using your device names.
  - Bill of materials.
  - PNG or SVG of the diagram.
  - Project file.
  - Share link.

Everything runs in the browser. Projects autosave locally, and nothing is uploaded except requests to purerackdiagram.

## Development

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # unit tests
npx playwright install chromium   # once
npm run test:e2e     # browser tests
npm run build        # static site in dist/
```

Set `VITE_PRD_API` to point at a different purerackdiagram endpoint.
