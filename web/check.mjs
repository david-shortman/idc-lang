// Runs every example, plus some awkward programs, in both the native build and the browser build, and compares them.
//   make && node web/check.mjs
import { readFileSync, readdirSync, writeFileSync, mkdtempSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
globalThis.window = globalThis;
const here = new URL('../', import.meta.url).pathname;
for (const f of ['idc-wasm.js', 'idc.js', 'programs.js']) (0, eval)(readFileSync(here + 'docs/' + f, 'utf8'));
await IDC.ready();
const tmp = mkdtempSync(join(tmpdir(), 'idc-'));
const fib = n => `declare fib as function(x) { if x is < 3 then { 1. } else then { (evaluate fib((x - 1)) + evaluate fib((x - 2))). }. }.\ndisplayln evaluate fib(${n}).\n`;
const cases = {
  ...Object.fromEntries(readdirSync(here + 'examples').map(f => ['examples/' + f, readFileSync(here + 'examples/' + f, 'utf8')])),
  ...Object.fromEntries(IDC_PROGRAMS.map(p => ['site: ' + p.name, p.text])),
  'fib(20)': fib(20),
  'big numbers': 'displayln 99999999999. displayln 99999999999999999999999. displayln (2147483647 + 1). displayln (-7 / 2). displayln (-7 % 3).',
  'escapes and accents': 'displayln "tab\\there \\"quoted\\" caf\u00e9 \u{1F600}".',
  'unterminated string': 'displayln "hi.\n', 'stray character': 'displayln @.', 'empty file': '', 'only a comment': '-- hi', 'no period': 'displayln 1',
  'divide by zero': 'displayln (1 / 0).', 'too many arguments': 'declare f as function(){ 1. }. evaluate f(3).', 'call a number': 'declare f as 3. evaluate f().',
  'change unknown': 'change q to_be 3.', 'set out of range': 'declare a as array of_size 2. set index 5 of a as 1.', 'empty slot': 'declare a as array of_size 2. displayln index 0 of a.',
  'print nothing (native crash)': 'declare f as function(){ if 1 is = 2 then { 3. }. }. displayln evaluate f().',
  'three string tests': 'declare a as "x". if a is = "x" and a is = "x" and a is = "x" then { displayln "yes". }. if a is = "y" or a is = "x" or a is = "z" then { displayln "yes". }.',
};
let bad = 0;
for (const [name, text] of Object.entries(cases)) {
  if (name === 'examples/recursion.idc') continue;
  const file = join(tmp, 'p.idc'); writeFileSync(file, text);
  for (const debug of [false, true]) {
    const n = spawnSync(here + 'idcInterpreter', debug ? [file, '--debug'] : [file], { timeout: 20000, maxBuffer: 1e8 });
    const crashed = n.signal === 'SIGSEGV' || n.signal === 'SIGBUS';
    const web = [IDC.run(text, { debug }), IDC.run(text, { debug, trace: true })];
    for (const w of web) {
      const only = fd => w.out.filter(o => o.fd === fd).map(o => o.text).join('');
      const same = crashed ? w.status === 'crash' : only(1) === n.stdout.toString() && only(2) === n.stderr.toString() && ((w.code + 256) & 255) === n.status;
      if (!same) { bad++; console.log('DIFFERENT', name, { debug, native: [n.status, n.signal, n.stdout.toString().slice(0, 300)], web: [w.code, w.status, w.output.slice(0, 300)] }); }
    }
    if (!debug) console.log(web[0].status.padEnd(7), name, `| ${web[1].tokens.length} lexemes, ${web[1].steps.length}${web[1].truncated ? '+' : ''} steps`);
  }
}
const slow = IDC.run(cases['examples/recursion.idc']);
console.log(`examples/recursion.idc (fib of 40) never finished natively here; in the browser: "${slow.output.trim()}" -> ${slow.status} after ${slow.evaluations.toLocaleString()} evaluations`);
if (slow.status !== 'memory') bad++;
console.log(bad ? `${bad} differences` : 'native and browser builds agree');
process.exit(bad ? 1 : 0);
