/** Process wiring for the command-line tool (see main.ts). */

import { readFile, writeFile } from 'node:fs/promises';
import { run } from './main';

const code = await run(process.argv.slice(2), {
  out: (t) => process.stdout.write(t.endsWith('\n') ? t : `${t}\n`),
  err: (t) => process.stderr.write(t.endsWith('\n') ? t : `${t}\n`),
  readFile: (p) => readFile(p, 'utf8'),
  writeFile: (p, t) => writeFile(p, t, 'utf8'),
});
process.exitCode = code;
