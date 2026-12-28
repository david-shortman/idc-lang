// Copies examples/*.idc into docs/examples.js so the page can offer them.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
const dir = new URL('../examples/', import.meta.url);
const all = Object.fromEntries(readdirSync(dir).filter(f => f.endsWith('.idc')).sort().map(f => [f, readFileSync(new URL(f, dir), 'utf8')]));
writeFileSync(new URL('../docs/examples.js', import.meta.url), `// Built by web/build.sh from examples/*.idc. Do not edit.\nwindow.IDC_EXAMPLES = ${JSON.stringify(all, null, 1)};\n`);
