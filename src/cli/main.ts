/**
 * Command-line tool: build and report on cabled racks without a browser.
 * Bundled to a single file (dist/cablediagram.mjs) that is hosted with the app.
 * `run` is separate from the process wiring so it can be unit tested.
 */

import { BUILD_OPTIONS } from '../api/options';
import {
  applySettings,
  autoCableProject,
  buildProject,
  cablingOptions,
  BuildOptionsError,
  catalogList,
  projectReport,
  reportText,
  shareLinks,
  type Report,
} from '../api/headless';
import { agentGuide, DEFAULT_APP_URL } from '../api/guide';
import { bomCsv, portMapCsv } from '../export/portmap';
import type { DeviceRole, Project } from '../model/types';
import type { PureFetchResult } from '../pure/client';
import { fetchPurePorts } from '../pure/headless';
import { parseProject, serializeProject } from '../state/persistence';

export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
  readFile: (path: string) => Promise<string>;
  writeFile: (path: string, text: string) => Promise<void>;
  /** purerackdiagram fetch, replaceable in tests. */
  fetchPure?: (link: string) => Promise<PureFetchResult>;
}

const FORMATS = ['json', 'summary', 'portmap', 'bom', 'issues', 'project', 'link'] as const;
type Format = (typeof FORMATS)[number];
const ROLES: DeviceRole[] = ['mgmt', 'data', 'fc', 'patch', 'server', 'other'];

const USAGE = `Cable Diagram: cabled racks around Pure Storage systems, from the command line.

Usage:
  cablediagram build <purerackdiagram link | none> [--<option> <value> ...] [--format <f>] [--out <file>]
  cablediagram report <project file> [--autocable] [--format <f>] [--out <file>]
  cablediagram models [--role mgmt|data|fc|patch|server|other] [--json]
  cablediagram options [--json]
  cablediagram guide

Formats: json (default), summary, portmap (CSV), bom (CSV), issues, project, link.
Run "cablediagram options" for the build options, "cablediagram guide" for everything.
App: ${DEFAULT_APP_URL}`;

/** Split argv into positionals and --flags (a flag takes the next argument as its value unless that is another flag). */
function parseArgs(argv: string[]): { pos: string[]; flags: [string, string][] } {
  const pos: string[] = [];
  const flags: [string, string][] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) flags.push([a.slice(2, eq), a.slice(eq + 1)]);
      else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags.push([a.slice(2), next]);
          i++;
        } else flags.push([a.slice(2), 'true']);
      }
    } else pos.push(a);
  }
  return { pos, flags };
}

const TOOL_FLAGS = ['format', 'out', 'app-url', 'appurl', 'autocable', 'json', 'role', 'help'];

function take(flags: [string, string][], ...names: string[]): string | undefined {
  const hit = flags.filter(([k]) => names.includes(k.toLowerCase()));
  return hit.length ? hit[hit.length - 1]![1] : undefined;
}

async function render(format: Format, report: Report, project: Project, appUrl: string): Promise<string> {
  switch (format) {
    case 'summary':
      return reportText(report);
    case 'portmap':
      return portMapCsv(project);
    case 'bom':
      return bomCsv(project);
    case 'issues':
      return JSON.stringify(report.issues, null, 2);
    case 'project':
      return serializeProject(project);
    case 'link': {
      const links = await shareLinks(project, appUrl);
      if (!links) throw new Error('The project is too large for a link; use --format project and open the file in the app.');
      return links.edit;
    }
    default: {
      const links = await shareLinks(project, appUrl);
      return JSON.stringify({ ...report, ...(links ? { links } : {}) }, null, 2);
    }
  }
}

/** Run the tool. Returns the exit code: 0 ok, 1 bad input or failure, 2 the result has validation errors. */
export async function run(argv: string[], io: Io): Promise<number> {
  const { pos, flags } = parseArgs(argv);
  const cmd = pos[0];
  if (!cmd || cmd === 'help' || take(flags, 'help')) {
    io.out(USAGE);
    return cmd || take(flags, 'help') ? 0 : 1;
  }
  const appUrl = take(flags, 'app-url', 'appurl') ?? DEFAULT_APP_URL;
  try {
    if (cmd === 'guide') {
      io.out(agentGuide(appUrl));
      return 0;
    }
    if (cmd === 'options') {
      if (take(flags, 'json'))
        io.out(
          JSON.stringify(
            BUILD_OPTIONS.map(({ apply: _a, ...o }) => o),
            null,
            2,
          ),
        );
      else io.out(BUILD_OPTIONS.map((o) => `--${o.name} <${o.values}>  ${o.description} Default: ${o.default}.`).join('\n'));
      return 0;
    }
    if (cmd === 'models') {
      const role = take(flags, 'role');
      if (role && !ROLES.includes(role as DeviceRole)) throw new Error(`--role must be one of ${ROLES.join(', ')}.`);
      const list = catalogList(role as DeviceRole | undefined);
      io.out(take(flags, 'json') ? JSON.stringify(list, null, 2) : list.map((m) => `${m.id}  [${m.roles.join(', ')}]  ${m.label}`).join('\n'));
      return 0;
    }
    if (cmd !== 'build' && cmd !== 'report') throw new Error(`Unknown command "${cmd}".\n\n${USAGE}`);

    const format = (take(flags, 'format') ?? 'json').toLowerCase() as Format;
    if (!FORMATS.includes(format)) throw new Error(`--format must be one of ${FORMATS.join(', ')}.`);
    const target = pos[1];
    if (!target)
      throw new Error(
        cmd === 'build'
          ? 'Give the purerackdiagram link (or none for just the network): cablediagram build "<link>".'
          : 'Give the project file: cablediagram report <file>.',
      );
    const optionFlags = flags.filter(([k]) => !TOOL_FLAGS.includes(k.toLowerCase()));

    let project: Project;
    let notes: string[] = [];
    if (cmd === 'build') {
      const built = await buildProject(target, optionFlags, io.fetchPure ?? ((l) => fetchPurePorts(l)));
      project = built.project;
      notes = built.notes;
    } else {
      project = parseProject(JSON.parse(await io.readFile(target)));
      if (optionFlags.length) {
        // Options change the auto-cabling settings of the file; they take effect with --autocable.
        const { auto, settings } = cablingOptions(project, optionFlags);
        project.autoOptions = auto;
        applySettings(project, settings);
      }
      if (take(flags, 'autocable')) notes = autoCableProject(project);
    }
    const report = projectReport(project, notes);
    const text = await render(format, report, project, appUrl);
    const out = take(flags, 'out');
    if (out) {
      await io.writeFile(out, text.endsWith('\n') ? text : `${text}\n`);
      io.err(`Wrote ${out}. ${reportText(report).split('\n')[0]}`);
    } else io.out(text);
    return report.summary.errors > 0 ? 2 : 0;
  } catch (e) {
    io.err(e instanceof BuildOptionsError ? `Invalid options:\n  ${e.problems.join('\n  ')}` : e instanceof Error ? e.message : String(e));
    return 1;
  }
}
