/**
 * The guide for AI agents and scripts, served as llms.txt and printed by the
 * command-line tool's `guide` command. Generated from the option and model
 * catalogs so it never drifts from what the app accepts.
 */

import { BUILD_OPTIONS } from './options';
import { catalogList, REPORT_FORMAT } from './headless';
import type { DeviceRole } from '../model/types';
import { PRD_API, PRD_UI } from '../pure/url';

export const DEFAULT_APP_URL = 'https://sile16.github.io/cablediagram/';

const ROLE_TITLE: Record<string, string> = {
  mgmt: 'Management switches (mgmtModel)',
  data: 'Ethernet data switches (dataModel)',
  fc: 'FC switches (fcModel)',
  patch: 'Patch panels (patchModel)',
  server: 'Servers (added in the app, not by build options)',
  other: 'Horizontal cable managers (cableManagers=true adds hcm-1u)',
};

export function agentGuide(appUrl: string = DEFAULT_APP_URL): string {
  const base = appUrl.endsWith('/') ? appUrl : `${appUrl}/`;
  const example = `${PRD_API}?model=fa-x70r4&protocol=fc&datapacks=63`;
  const options = BUILD_OPTIONS.map((o) => `| ${o.name} | ${o.values} | ${o.default} | ${o.description} |`).join('\n');
  const models = (['mgmt', 'data', 'fc', 'patch', 'server', 'other'] as DeviceRole[])
    .map((role) => {
      const rows = catalogList(role).map((m) => `- ${m.id}: ${m.label}${m.examples ? ` (e.g. ${m.examples})` : ''}`);
      return `### ${ROLE_TITLE[role]}\n\n${rows.join('\n')}`;
    })
    .join('\n\n');

  return `# Cable Diagram

> Cable Diagram (${base}) designs the cabling of data-center racks around Pure Storage FlashArray and FlashBlade systems. Give it a purerackdiagram link for the storage system and choose the network; it places the switches, auto-cables every port, picks optics and cables, routes the cables in 3D to estimate lengths, and produces a port map, a bill of materials and a list of issues. It runs entirely in the browser; there is no server API. Everything below works without the app's forms.

The storage system always comes from purerackdiagram (${PRD_UI}): design the system there, then use its "Cable this rack" button or the API URL shown under its diagram. That URL looks like:

    ${example}

Cable Diagram only accepts links to that purerackdiagram API host.

## 1. Command-line tool (no browser; best for agents and scripts)

A single-file Node.js (18 or later) program, hosted with the app:

    curl -fsSLO ${base}cablediagram.mjs
    node cablediagram.mjs build "${example}" --dataModel eth-32x100g --san patch
    node cablediagram.mjs build "<link>" --format portmap > portmap.csv
    node cablediagram.mjs build none --data 2 --mgmt 2         # just the top-of-rack network, no storage
    node cablediagram.mjs build "<link>" --format link      # a link that opens the result in the app
    node cablediagram.mjs report project.cablediagram.json   # report on a saved project file
    node cablediagram.mjs models --role data                 # model ids for the options
    node cablediagram.mjs options                            # every build option
    node cablediagram.mjs guide                              # this guide

Formats (--format): json (default: the report below plus edit/view links), summary (text), portmap (CSV), bom (CSV), issues (JSON), project (the project file, which the app opens with File → Open project file), link (edit link).
Write to a file with --out <path>. Options are the same names as in the table below, e.g. --dataModel eth-32x100g or --data-model eth-32x100g. --autocable re-runs auto-cabling on a project file before reporting; with a project file only the cabling options apply. Exit codes: 0 done, 1 bad input or failure (message on stderr), 2 done but the result has validation errors (the output is still written; see issues).

## 2. Links that open the app with the rack built

    ${base}#prd=<URL-encoded purerackdiagram link>&dataModel=eth-32x100g&san=patch&new=1

The app builds the cabled rack on load. Options go after the link as &name=value. With new=1 it always starts a new project (the open one is kept in File → Projects); without it, if a project is already open, the app asks whether to add the system to it or start a new one. In a fresh browser profile no project is open, so it builds straight away. Encode the purerackdiagram link with encodeURIComponent.

Share links (${base}#s=3z.…, or #view&s=… for view-only) hold a whole project; the command-line tool's --format link makes one.

## 3. Page API (when driving the app in a browser)

The page exposes window.cableDiagram once it has loaded (wait for it to be defined):

- await cableDiagram.build(link, { dataModel: 'eth-32x100g', san: 'patch' }) → report. Pass 'none' as the link for just the network equipment (no storage; SAN defaults to none and the switches' management ports are cabled). Opens the result as a new project (the open one is kept in File → Projects).
- cableDiagram.report() → report of the open project.
- cableDiagram.project() → the open project (the project-file JSON).
- cableDiagram.open(projectJson) → report. Opens a project file's contents as a new project.
- cableDiagram.autoCable(options?) → report. Re-runs auto-cabling on the open project, optionally with the cabling options (mgmtPerController, fcPorts, ethPorts, dataMedia, fiber, copper, replication, shelf, switchMgmt, dataSwitchMgmt, cableRoute, slack).
- await cableDiagram.shareLink('edit' | 'view') → link to the open project.
- cableDiagram.models(role?), cableDiagram.options(), cableDiagram.guide() → the lists and this text.

Every method returns plain JSON. Errors are thrown as Error with a readable message.

## Build options

Defaults marked "follows the storage" change with the link: FlashBlade gets eth-32x100g data switches and no SAN; a FlashArray link with protocol=eth gets no SAN.

| Option | Values | Default | Meaning |
| --- | --- | --- | --- |
${options}

## Report (reportFormat ${REPORT_FORMAT})

- name, summary: { racks, devices, cables, errors, warnings }
- devices: [{ name, role, model, description, rack, ru (bottom U), heightRu, ports }]
- portMap: [{ cableId, category, fabric, aDevice, aRu, aPort, aPortType, aOptic, bDevice, bRu, bPort, bPortType, bOptic, lane, cable, lengthM, notes }]
- bom: [{ kind: Device | Optic | Cable, item, detail, qty }]
- issues: [{ severity: error | warning, message }]
- notes: build notes (e.g. when the equipment doesn't fit the rack height)

Cable lengths are estimates from 3D routing (path + slack, rounded up to standard lengths).

## Models

${models}
`;
}
