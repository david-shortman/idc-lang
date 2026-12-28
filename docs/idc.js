// Runs the real idc interpreter (C compiled to WebAssembly) and records what it does.
// Everything the page draws comes from here: the lexemes, the tree, each step, each environment.
(function (root) {
'use strict';

const TYPES = ('ENDofINPUT INTEGER STRING OPAREN CPAREN COMMA PLUS MINUS TIMES MOD DIVIDES PERIOD OBRACKET CBRACKET LESSTHAN AS ' +
  'VALUEOF GIVEBACK FUNCTION DECLARE GREATERTHAN EQUALS VARIABLE DISPLAY IF THENDOTHIS IS AND OR ARRAY OFSIZE OF ITEMATINDEX ' +
  'HOLDING INT STR WHILE CHANGE SET TOBE ELSE PROGRAM NEXT BODY PARAMS LOGIC COND CALL MATH ENV TABLE PRINTDONE TRUE FALSE DISPLAYLN NULL').split(' ');
const SIGN = { PLUS: '+', MINUS: '-', TIMES: '*', DIVIDES: '/', MOD: '%', LESSTHAN: '<', GREATERTHAN: '>', EQUALS: '=' };
const PUNCT = new Set(['OPAREN', 'CPAREN', 'COMMA', 'PERIOD', 'OBRACKET', 'CBRACKET']);
const kindOf = t => t === 'VARIABLE' ? 'name' : t === 'INTEGER' || t === 'STRING' || t === 'NULL' ? 'value' : PUNCT.has(t) ? 'punct' : SIGN[t] ? 'sign' : 'key';

let compiled;
const ready = () => compiled ||= WebAssembly.compile(Uint8Array.from(atob(root.IDC_WASM), c => c.charCodeAt(0))).then(m => (api.module = m));

class Stop extends Error {}

// options.parseOnly: stop before evaluating. options.trace: record steps. options.debug: idc's own --debug output.
function run(text, options = {}) {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const maxSteps = options.maxSteps || 3000;
  const r = { text, status: 'ok', out: [], tokens: [], tree: null, steps: [], truncated: false, repeats: 0 };
  let mem, x;
  const u32 = p => (mem.buffer.byteLength ? new DataView(mem.buffer) : null).getUint32(p, true);
  const i32 = p => new DataView(mem.buffer).getInt32(p, true);
  const str = p => { if (!p) return ''; const b = new Uint8Array(mem.buffer); let e = p; while (b[e]) e++; return dec.decode(b.subarray(p, e)); };
  const L = {
    type: p => TYPES[u32(p)], string: p => str(u32(p + 4)), integer: p => i32(p + 8), name: p => str(u32(p + 12)), line: p => i32(p + 16),
    func: p => u32(p + 24), defEnv: p => u32(p + 28), left: p => u32(p + 32), right: p => u32(p + 36), array: p => u32(p + 40), size: p => i32(p + 44),
  };

  // Byte positions from C become character positions in the text.
  const bytes = enc.encode(text);
  let toChar = i => i;
  if (bytes.length !== text.length) {
    const map = []; let c = 0;
    for (const ch of text) { const n = enc.encode(ch).length; for (let k = 0; k < n; k++) map.push(c); c += ch.length; }
    map.push(c); toChar = i => map[Math.min(i, map.length - 1)];
  }

  // ---- lexemes ----
  const tokenAt = new Map();
  function lexed(p, a, b) {
    const type = L.type(p), t = { type, kind: kindOf(type), start: toChar(a), end: toChar(b), line: L.line(p) };
    if (type === 'INTEGER') t.value = L.integer(p);
    if (type === 'STRING') t.value = L.string(p);
    if (type === 'VARIABLE') t.value = L.name(p);
    t.text = text.slice(t.start, t.end);
    if (type !== 'ENDofINPUT') { tokenAt.set(p, r.tokens.length); r.tokens.push(t); }
  }

  // ---- tree: idc's own tree, with its bookkeeping nodes folded away for drawing ----
  const nodeAt = new Map();
  function make(p, label, kind, children, extra) {
    const n = { label, kind, children: children.filter(Boolean), ...extra };
    nodeAt.set(p, n);
    let lo = Infinity, hi = -1;
    const see = i => { if (i !== undefined) { lo = Math.min(lo, i); hi = Math.max(hi, i); } };
    see(tokenAt.get(p)); (extra && extra.also || []).forEach(q => see(tokenAt.get(q)));
    n.children.forEach(c => { see(c.lo); see(c.hi); });
    if (extra && extra.before) lo = Math.max(0, lo - extra.before);
    if (extra && extra.call) hi++;                       // the "(" after the function's name
    const open = { OPAREN: 1, OBRACKET: 1, CPAREN: -1, CBRACKET: -1 };
    let depth = 0;
    for (let i = lo; i <= hi; i++) depth += open[r.tokens[i]?.type] || 0;
    while (depth > 0 && hi + 1 < r.tokens.length) depth += open[r.tokens[++hi].type] || 0;
    n.lo = lo; n.hi = hi;
    n.start = r.tokens[lo]?.start ?? 0; n.end = r.tokens[hi]?.end ?? 0; n.line = r.tokens[lo]?.line;
    delete n.also;
    return n;
  }
  function list(p) { const all = []; for (; p; p = L.right(p)) if (L.left(p)) all.push(tree(L.left(p))); return all; }
  function names(p) { const all = []; for (p = p && L.left(p); p; p = L.right(p)) all.push(L.name(L.left(p))); return all; }
  function compare(p, cmp) {
    const one = q => ({ label: 'is ' + SIGN[L.type(cmp)], kind: 'sign', children: [] });
    const kids = [tree(L.left(p)), tree(L.left(cmp))], more = L.right(cmp);
    if (!more) return make(p, 'is ' + SIGN[L.type(cmp)], 'sign', kids, { also: [cmp] });
    const first = Object.assign(one(), { children: kids, lo: kids[0].lo, hi: kids[1].hi, start: kids[0].start, end: kids[1].end, line: kids[0].line });
    return make(p, L.type(more).toLowerCase(), 'key', [first, compare(more, L.right(more))]);
  }
  const role = (n, name) => Object.assign(n, { role: name });
  const group = (label, kids) => kids.length ? { label, kind: 'group', children: kids, lo: kids[0].lo, hi: kids.at(-1).hi, start: kids[0].start, end: kids.at(-1).end, line: kids[0].line } : null;
  function tree(p) {
    const t = L.type(p), a = L.left(p), b = L.right(p);
    switch (t) {
      case 'INTEGER': return make(p, String(L.integer(p)), 'value', []);
      case 'STRING': return make(p, JSON.stringify(L.string(p)), 'value', []);
      case 'NULL': return make(p, 'null', 'value', []);
      case 'VARIABLE': return make(p, L.name(p), 'name', []);
      case 'DECLARE': return make(p, 'declare ' + L.name(a), 'key', [tree(b)], { also: [a] });
      case 'CHANGE': return make(p, 'change ' + L.name(a), 'key', [tree(b)], { also: [a] });
      case 'DISPLAY': case 'DISPLAYLN': return make(p, t.toLowerCase(), 'key', [tree(a)], { before: 1 });
      case 'FUNCTION': return make(p, `function(${names(a).join(', ')})`, 'key', list(b));
      case 'CALL': return make(p, 'evaluate ' + L.name(a), 'key', list(b), { also: [a], before: 1, call: true });
      case 'MATH': {
        if (!b) { const n = tree(a); nodeAt.set(p, n); return n; }
        return make(p, SIGN[L.type(b)], 'sign', [tree(a), tree(L.left(b))], { also: [b] });
      }
      case 'IF': return make(p, 'if', 'key', [compare(L.left(p), L.right(L.left(p))), group('then', list(L.left(b))), group('else', list(L.right(b)))]);
      case 'WHILE': return make(p, 'while', 'key', [compare(a, L.right(a)), group('then', list(L.left(b)))]);
      case 'ARRAY': return make(p, 'array of_size ' + L.integer(b), 'key', [], { also: [b] });
      case 'ITEMATINDEX': return make(p, 'index of ' + L.name(a), 'key', [tree(b)], { also: [a] });
      case 'SET': return make(p, 'set index of ' + L.name(L.right(a)), 'key', [role(tree(L.left(a)), 'index'), role(tree(b), 'value')], { also: [L.right(a)] });
      default: return make(p, t, 'key', []);
    }
  }

  // ---- values and environments ----
  function value(p) {
    if (!p) return { type: 'nothing', text: 'nothing' };
    const type = L.type(p);
    if (type === 'INTEGER') return { type: 'integer', text: String(L.integer(p)) };
    if (type === 'STRING') return { type: 'string', text: JSON.stringify(L.string(p)) };
    if (type === 'NULL') return { type: 'null', text: 'null' };
    if (type === 'FUNCTION') {
      const f = L.func(p) || p;
      return { type: 'function', text: `function(${names(L.left(f)).join(', ')})`, home: envOf(L.defEnv(f)) };
    }
    if (type === 'ARRAY') {
      const items = []; for (let i = 0, n = Math.min(L.size(p), 12); i < n; i++) { const q = u32(L.array(p) + 4 * i); items.push(q ? value(q) : { type: 'null', text: 'null' }); }
      return { type: 'array', text: `[${items.map(v => v.text).join(', ')}${L.size(p) > 12 ? ', …' : ''}]`, items };
    }
    if (type === 'TRUE' || type === 'FALSE') return { type: 'truth', text: type === 'TRUE' ? 'yes' : 'no' };
    return { type: 'other', text: type };
  }
  const envs = [], envIndex = new Map();
  function envOf(p) {
    if (!p) return null;
    if (envIndex.has(p)) return envIndex.get(p);
    const id = envs.length; envIndex.set(p, id);
    envs.push({ ptr: p, parent: null, name: 'Global' });
    envs[id].parent = envOf(L.left(p));
    return id;
  }
  function table(e) {
    const rows = [], newest = new Set();
    for (let v = L.left(L.right(e.ptr)), n = 0; v && n < 200; v = L.left(v), n++) {
      const name = L.name(v); rows.push({ name, value: value(v), old: newest.has(name) }); newest.add(name);
    }
    return rows;
  }
  let shot = null;
  const snapshot = () => shot ||= envs.map(e => ({ parent: e.parent, rows: table(e) }));

  // ---- steps ----
  const stack = [], calls = [];
  let outSoFar = 0;
  function step(kind, node, env, extra) {
    if (r.steps.length >= maxSteps) { r.truncated = true; x.trace(0); return null; }
    const before = envs.length; env = envOf(env); if (envs.length !== before) shot = null;
    const s = { kind, node, env, calls: calls.map(c => c.env), out: r.out.length, ...extra };
    s.envs = snapshot(); r.steps.push(s); return s;
  }
  function where(name, env) {
    const path = [];
    for (let e = env; e; e = L.left(e)) {
      path.push(envOf(e));
      for (let v = L.left(L.right(e)); v; v = L.left(v)) if (L.name(v) === name) return path;
    }
    return path;
  }
  function enter(p, env) {
    if (r.truncated) return;
    if (!r.tree) {
      r.tree = { label: 'program', kind: 'group', children: list(p) };
      r.treeLines = 0;
      if (options.parseOnly) throw new Stop('parsed');
      if (!options.trace) { x.trace(0); return; }
      envOf(env); step('start', null, env);
    }
    const parent = stack.at(-1), type = L.type(p);
    const f = { p, env, type, node: nodeAt.get(p), values: [], first: r.steps.length, ranges: new Map() };
    if (parent) {
      // A new environment means a call has just begun.
      if (parent.type === 'CALL' && p !== parent.arg && env !== parent.env && !parent.began) {
        parent.began = true;
        const id = envOf(env), name = L.name(L.left(parent.p)), args = parent.values.map(v => v.text);
        envs[id].name = `${name}(${args.map(a => a.length > 14 ? a.slice(0, 12) + '…' : a).join(', ')})`;
        shot = null; calls.push({ env: id }); parent.pushed = true;
        step('call', parent.node, env, { name, args: parent.values.slice(), params: table(envs[id]).map(b => b.name), home: envs[id].parent });
      }
      // idc works some things out twice and drops the first answer. Mark the dropped pass.
      if (parent.type !== 'WHILE') {
        const range = parent.ranges.get(p);
        if (range) { for (let i = range[0]; i < range[1]; i++) if (!r.steps[i].repeat) { r.steps[i].repeat = true; r.repeats++; } parent.twice = true; }
      }
    }
    stack.push(f);
  }
  function leave(p, env, result) {
    if (r.truncated) return;
    const f = stack.pop(), parent = stack.at(-1), type = f.type, v = value(result), node = f.node;
    if (f.pushed) calls.pop();
    if (type === 'VARIABLE') { const path = where(L.name(p), env); step('lookup', node, env, { name: L.name(p), value: v, path }); }
    else if (type === 'MATH' && L.right(p)) { const [a, b] = f.values.slice(-2); step('math', node, env, { sign: SIGN[L.type(L.right(p))], a, b, value: v }); }
    else if (type === 'COND' || type === 'AND' || type === 'OR') step('compare', node, env, { sign: SIGN[L.type(L.right(p))], a: f.values[0], b: f.values[1], value: v, more: !!L.right(L.right(p)) });
    else if (type === 'DECLARE') { shot = null; step('declare', node, env, { name: L.name(L.left(p)), value: v, twice: f.twice }); }
    else if (type === 'CHANGE') { shot = null; const path = where(L.name(L.left(p)), env); step('change', node, env, { name: L.name(L.left(p)), value: v, path, twice: f.twice }); }
    else if (type === 'SET') { shot = null; step('set', node, env, { name: L.name(L.right(L.left(p))), index: f.values[1], value: f.values[0] }); }
    else if (type === 'ITEMATINDEX') step('item', node, env, { name: L.name(L.left(p)), index: f.values[0], value: v });
    else if (type === 'FUNCTION' && !(parent && parent.type === 'ITEMATINDEX')) step('function', node, env, { value: v });
    else if (type === 'CALL') step('return', node, env, { name: L.name(L.left(p)), value: v });
    else if (type === 'DISPLAY' || type === 'DISPLAYLN') step('display', node, env, { value: f.values[0] });
    if (parent) { parent.values.push(v); const was = parent.ranges.get(p); parent.ranges.set(p, [was ? was[0] : f.first, r.steps.length]); }
  }

  const imports = { page: {
    write(fd, p, n) { r.out.push({ fd, text: dec.decode(new Uint8Array(mem.buffer, p, n).slice(), { stream: false }) }); },
    exit(code) { r.code = code; throw new Stop('exit'); },
    lexed, enter, leave,
  } };
  const inst = new WebAssembly.Instance(api.module, imports);
  x = inst.exports; mem = x.memory;
  const p = x.reserve(bytes.length + 1);
  new Uint8Array(mem.buffer).set(bytes, p);
  x.trace(options.trace || !options.noTree ? 1 : 0);
  const base = x.used();
  try { x.run(p, bytes.length, options.debug ? 1 : 0); r.code = 0; }
  catch (e) {
    if (e instanceof Stop) { if (e.message === 'exit') r.status = 'error'; else r.code = 0; }
    else if (e instanceof RangeError || /stack|recursion/i.test(e.message)) r.status = 'stack';
    else if (e instanceof WebAssembly.RuntimeError) r.status = 'crash';
    else throw e;
  }
  r.output = r.out.map(o => o.text).join('');
  if (/out of memory$/.test(r.output) && r.status === 'error') r.status = 'memory';
  if (r.status !== 'ok' && options.trace && !r.truncated && r.tree) {
    const at = stack.at(-1); shot = null;
    step('stop', at && at.node, at ? at.env : envs[0].ptr, { status: r.status });
  }
  // Name the environments. Calls that look alike get a number.
  const alike = {}, wasted = new Set(r.steps.filter(s => s.kind === 'call' && s.repeat).map(s => s.env));
  envs.forEach((e, i) => { if (!wasted.has(i)) (alike[e.name] ||= []).push(i); });
  r.envNames = envs.map(e => e.name);
  for (const [name, ids] of Object.entries(alike)) if (ids.length > 1) ids.forEach((id, k) => { r.envNames[id] = `${name} #${k + 1}`; });
  r.bytes = x.used() - base; r.evaluations = x.evaluations();
  r.parsed = !!r.tree;
  return r;
}

// Which environments could the program still get to? The rest are leftovers.
function reachable(step) {
  const seen = new Set(), visitValue = v => { if (v.type === 'function' && v.home != null) visit(v.home); if (v.items) v.items.forEach(visitValue); };
  const visit = id => { if (id == null || seen.has(id) || !step.envs[id]) return; seen.add(id); visit(step.envs[id].parent); step.envs[id].rows.forEach(b => b.old || visitValue(b.value)); };
  visit(0); visit(step.env); step.calls.forEach(visit); if (step.value) visitValue(step.value);
  return seen;
}

const api = { ready, run, reachable };
root.IDC = api;
})(typeof window === 'undefined' ? globalThis : window);
