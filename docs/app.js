'use strict';
const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
};
const programs = [...IDC_PROGRAMS, ...Object.entries(IDC_EXAMPLES).map(([name, text]) => ({ id: name, name, text, original: true }))];
const program = id => programs.find(p => p.id === id).text;
const plural = (n, one, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;

// ---- showing code ----
// Colors come from idc's own lexer. `mark` highlights a stretch of the text; `upto` fades what hasn't been read yet.
function ink(pre, run, { from = 0, to = run.text.length, mark, upto } = {}) {
  const { text, tokens } = run, out = [];
  let at = from;
  const put = (a, b, cls) => {
    // Split at the edges of the highlight so it can cross lexemes.
    const cuts = [a, ...(mark ? [mark.start, mark.end] : []), ...(upto !== undefined ? [upto] : [])].filter(c => c >= a && c < b).sort((x, y) => x - y);
    cuts.forEach((c, i) => {
      const end = cuts[i + 1] ?? b; if (end <= c) return;
      const s = el('span', { className: cls + (upto !== undefined && c >= upto ? ' dim' : ''), textContent: text.slice(c, end) });
      const lit = mark && c >= mark.start && c < mark.end;
      const last = out.at(-1);
      if (lit) { if (last && last.tagName === 'MARK') last.append(s); else out.push(el('mark', {}, s)); } else out.push(s);
    });
  };
  for (const t of tokens) { if (t.end <= from || t.start >= to) continue; if (t.start > at) put(at, t.start, 'k-note'); put(t.start, t.end, 'k-' + t.kind); at = t.end; }
  if (at < to) put(at, to, 'k-note');
  pre.replaceChildren(...out);
}
// Scroll inside a box only, never the page.
function keepInView(box, target) {
  if (!target) return;
  const b = box.getBoundingClientRect(), t = target.getBoundingClientRect();
  if (t.top < b.top + 20 || t.bottom > b.bottom - 20) box.scrollTop += t.top - b.top - b.height / 3;
  if (t.left < b.left || t.right > b.right) box.scrollLeft += t.left - b.left - 30;
}
function report(r) { // what the program printed, plus a plain note when it stopped early
  const text = r.output.replace(/\n+$/, '');
  const why = { memory: 'It ran out of memory. idc never gives any back, and this page stops it at 256 MB.', stack: 'Too many calls were waiting on each other, and the browser stopped it.', crash: 'idc crashed here, without a message.' }[r.status];
  const kids = [];
  if (r.status === 'error') {
    // The message is the end of the output; anything before it was printed by the program.
    const i = r.output.search(/(synta\w+ error|reference '|no argument supplied|too many arguments|tried calling|fatal: |can't |cannot |don't know|nothing stored|index \d+ too big|string not)[^]*$/);
    if (i > 0) kids.push(r.output.slice(0, i));
    kids.push(el('span', { className: 'err', textContent: r.output.slice(Math.max(i, 0)).replace(/\n+$/, '') }));
  } else kids.push(text || (why ? '' : '(nothing)'));
  if (why) kids.push(el('span', { className: 'err', textContent: (text ? '\n' : '') + why }));
  return kids;
}

// ---- trees ----
function drawTree(node, onPick, extra) {
  const li = n => {
    const face = onPick ? el('button', { type: 'button', className: 'k-' + n.kind, textContent: n.label }) : el('span', { className: 'k-' + n.kind, textContent: n.label });
    if (onPick) face.onclick = () => onPick(n, face);
    n.face = face;
    return el('li', {}, face, extra && extra(n), n.children.length ? el('ul', {}, n.children.map(li)) : null);
  };
  return el('ul', { className: 'tree' }, li(node));
}

// ---- stepping through a run ----
function describe(s, r) {
  const E = id => r.envNames[id], c = t => el('code', { textContent: t });
  const fn = v => v.type === 'function' ? ['a function'] : [c(v.text)];
  const again = s.twice && s.node.children.some(k => /^evaluate /.test(k.label)) ? ' (idc worked this value out twice and kept the second one. See “Surprises” below.)' : '';
  switch (s.kind) {
    case 'start': return ['idc starts with one empty environment, called Global. Press Next.'];
    case 'declare': return ['Store ', ...fn(s.value), ' in ', c(E(s.env)), ' under the name ', c(s.name), '.', again];
    case 'lookup': {
      const [first, ...rest] = s.path;
      if (!rest.length) return ['Look up ', c(s.name), ' in ', c(E(first)), '. It’s ', ...fn(s.value), '.'];
      return ['Look up ', c(s.name), '. It isn’t in ', c(E(first)), ', so try the parent', rest.length > 1 ? `, ${rest.length} levels up` : '', ': ', c(E(rest.at(-1))), '. It’s ', ...fn(s.value), '.'];
    }
    case 'call': return ['Call ', c(s.name), '. Make a new environment for it', ...(s.params.length ? [' with ', ...s.params.flatMap((p, i) => [i ? ', ' : '', c(`${p} = ${s.args[i] ? s.args[i].text : '?'}`)])] : []), '. Its parent is ', c(E(s.home)), ', where the function was made.'];
    case 'math': return ['Work out ', c(`${s.a.text} ${s.sign} ${s.b.text}`), '. That’s ', c(s.value.text), '.'];
    case 'compare': {
      const q = { '=': 'equal to', '<': 'less than', '>': 'greater than' }[s.sign];
      return ['Is ', c(s.a.text), ` ${q} `, c(s.b.text), s.more ? ', counting the rest of the test? ' : '? ', s.value.text === 'yes' ? 'Yes.' : 'No.'];
    }
    case 'function': return ['Make a function. It remembers it was made in ', c(E(s.value.home)), '.'];
    case 'return': return s.value.type === 'nothing' || s.value.type === 'other' ? [c(s.name), ' is finished.'] : [c(s.name), ' is finished. It hands back ', ...fn(s.value), '.'];
    case 'display': return ['Print ', s.value ? c(s.value.text) : 'nothing', '.'];
    case 'change': return ['Change ', c(s.name), ' to ', ...fn(s.value), '. The nearest ', c(s.name), ' is in ', c(E(s.path.at(-1))), '.', again];
    case 'set': return ['Put ', ...fn(s.value), ' in slot ', c(s.index.text), ' of ', c(s.name), '.'];
    case 'item': return ['Read slot ', c(s.index.text), ' of ', c(s.name), '. It holds ', ...fn(s.value), '.'];
    case 'stop': return [{ error: 'Something is wrong here, so idc prints an error and stops.', crash: 'idc needs a value here, but there isn’t one. It crashes.', memory: 'No memory left. idc stops.', stack: 'Too many calls are waiting. The browser stops it.' }[s.status]];
  }
  return [''];
}

function stepper(root, { pick } = {}) {
  let r, steps = [], at = 0, timer, lastEnvs = new Set();
  const back = el('button', { type: 'button', textContent: 'Back' }), next = el('button', { type: 'button', textContent: 'Next', className: 'go' }), play = el('button', { type: 'button', textContent: 'Play' });
  const slide = el('input', { type: 'range', min: 0, value: 0 }); slide.setAttribute('aria-label', 'Step');
  const count = el('span', { className: 'count' }), say = el('p', { className: 'say' }); say.setAttribute('aria-live', 'polite');
  const src = el('pre', { className: 'code', tabIndex: 0 }), envs = el('div', { className: 'envs' }), out = el('pre');
  src.setAttribute('aria-label', 'Program');
  const box = el('input', { type: 'checkbox' }), hidden = el('span'), more = el('label', { hidden: true }, box, ' ', hidden);
  if (pick) root.append(el('div', { className: 'bar' }, el('label', {}, 'Program ', pick)));
  root.append(el('div', { className: 'controls', style: pick ? 'margin-top:1rem' : '' }, back, next, play, slide, count), say,
    el('div', { className: 'split' }, el('div', {}, src, el('div', { className: 'out' }, el('span', { className: 'tag', textContent: 'Printed so far' }), out)), envs), more);

  function draw() {
    const s = steps[at];
    if (!s) return;
    ink(src, r, { mark: s.node }); keepInView(src, $('mark', src));
    say.replaceChildren(...describe(s, r), ...(at === steps.length - 1 && s.kind !== 'stop' ? [r.truncated ? ' (This page records only the first 3,000 steps.)' : ' That was the last step.'] : []));
    out.textContent = r.out.slice(0, s.out).map(o => o.text).join('');
    if (s.kind === 'stop') out.replaceChildren(...report(r));
    out.scrollTop = out.scrollHeight;
    count.textContent = `Step ${at + 1} of ${steps.length}`; slide.value = at;
    back.disabled = at === 0; next.disabled = at === steps.length - 1;
    // environments
    const live = IDC.reachable(s), cards = [];
    [...live].sort((a, b) => a - b).forEach(id => {
      const e = s.envs[id], now = id === s.env, step = (s.kind === 'lookup' || s.kind === 'change') && s.path ? s.path.indexOf(id) : -1;
      const found = step >= 0 && step === s.path.length - 1;
      const state = now ? 'in use now' : s.calls.includes(id) ? 'waiting' : id === 0 ? '' : 'kept for a function';
      const target = ['declare', 'lookup', 'change', 'set', 'item'].includes(s.kind) ? s.name : null;
      const rows = e.rows.filter(b => !b.old).concat(e.rows.filter(b => b.old).slice(0, 3)), extra = e.rows.length - rows.length;
      const holds = s.path ? found : ['set', 'item'].includes(s.kind) ? e.rows.some(b => b.name === target) && (now || !s.envs[s.env].rows.some(b => b.name === target)) : now;
      cards.push(el('div', { className: 'env' + (now ? ' now' : '') + (!lastEnvs.has(id) && lastEnvs.size ? ' fresh' : '') },
        el('header', {}, r.envNames[id], el('small', { textContent: state })),
        step >= 0 && s.path.length > 1 ? el('span', { className: 'look', textContent: found ? `${step + 1}. Found ${s.name} here` : `${step + 1}. No ${s.name} here` }) : null,
        rows.length ? el('table', {}, el('tbody', {}, rows.map(b => el('tr', { className: (b.old ? 'old' : '') + (!b.old && holds && b.name === target ? ' hit' : '') },
          el('td', { textContent: b.name }), el('td', {}, b.value.text, b.value.type === 'function' && b.value.home != null ? el('small', { textContent: `  made in ${r.envNames[b.value.home]}` }) : null))),
          extra ? el('tr', { className: 'old' }, el('td', { textContent: '…' }), el('td', { textContent: `${extra} older` })) : null)) : el('p', { className: 'up', textContent: 'Empty' }),
        e.parent != null ? el('p', { className: 'up', textContent: `Parent: ${r.envNames[e.parent]}` }) : null));
    });
    const gone = s.envs.length - live.size;
    if (gone) cards.push(el('p', { className: 'leftover', textContent: `Plus ${plural(gone, 'finished environment')} the program can’t reach anymore. idc never cleans ${gone === 1 ? 'it' : 'them'} up.` }));
    envs.replaceChildren(...cards); lastEnvs = live;
    keepInView(envs, $('.now', envs));
  }
  const go = n => { at = Math.max(0, Math.min(steps.length - 1, n)); draw(); if (at === steps.length - 1) stop(); };
  const stop = () => { clearInterval(timer); timer = null; play.textContent = 'Play'; };
  back.onclick = () => { stop(); go(at - 1); }; next.onclick = () => { stop(); go(at + 1); };
  slide.oninput = () => { stop(); go(+slide.value); };
  play.onclick = () => { if (timer) return stop(); if (at === steps.length - 1) go(0); play.textContent = 'Pause'; timer = setInterval(() => go(at + 1), 1300); };
  function filter(keep) {
    steps = r.steps.filter(s => box.checked || !s.repeat); slide.max = Math.max(0, steps.length - 1);
    at = keep ? Math.max(0, steps.findLastIndex(s => r.steps.indexOf(s) <= r.steps.indexOf(keep))) : 0; draw();
  }
  box.onchange = () => { stop(); filter(steps[at]); };
  return {
    show(run, from = 0) {
      stop(); r = run; box.checked = false; lastEnvs = new Set();
      const ok = r.steps.length > 0; [back, next, play, slide].forEach(b => { b.disabled = !ok; });
      more.hidden = !r.repeats; hidden.textContent = `Show ${plural(r.repeats, 'step')} that idc does twice (hidden to keep this short)`;
      if (!ok) {
        ink(src, r); count.textContent = ''; envs.replaceChildren(); out.replaceChildren(...report(r));
        say.textContent = 'This program has a syntax error, so idc never starts running it.'; return;
      }
      filter(); if (from) go(from);
    },
  };
}

// ---- the page ----
IDC.ready().then(() => {
  const source = $('#source'), output = $('#output');
  const picks = () => $$('[data-programs]');
  const fill = s => {
    const add = (label, list) => s.append(el('optgroup', { label }, list.map(p => el('option', { value: p.id, textContent: p.name }))));
    add('Start here', programs.filter(p => !p.original)); add('Original examples', programs.filter(p => p.original));
    s.append(el('option', { value: 'mine', textContent: 'Your own version', hidden: true, disabled: true }));
    s.onchange = () => load(s.value);
  };
  const mainPick = el('select'); mainPick.dataset.programs = '';
  const main = stepper($('#mainStepper'), { pick: mainPick });
  picks().forEach(fill);
  let current;

  // editor
  function dress(r) {
    ink($('#editorInk'), r); $('#editorInk').append('\n');
    $('#editorLines').textContent = r.text.split('\n').map((_, i) => i + 1).join('\n');
  }
  function load(id) { source.value = program(id); picks().forEach(s => { s.value = id; }); update(); }
  function update() {
    current = IDC.run(source.value, { trace: true });
    dress(current); output.textContent = 'Press Run.'; output.className = 'stale';
    lexer(); parser(); main.show(current);
  }
  let wait;
  source.oninput = () => {
    picks().forEach(s => { s.value = 'mine'; });
    dress(IDC.run(source.value, { parseOnly: true })); followCursor(); output.textContent = 'Press Run.'; output.className = 'stale';
    clearTimeout(wait); wait = setTimeout(() => { wait = null; update(); }, 500);
  };
  // Keep the cursor in sight when a line runs past the edge.
  function followCursor() {
    const line = source.value.slice(0, source.selectionStart).split('\n').at(-1).length, sheet = $('.sheet');
    const letter = el('span', { textContent: '0'.repeat(20), style: 'position:absolute;visibility:hidden' }); $('#editorInk').append(letter);
    const x = $('.typing').offsetLeft - sheet.offsetLeft + line * letter.getBoundingClientRect().width / 20; letter.remove();
    if (x > sheet.scrollLeft + sheet.clientWidth - 24) sheet.scrollLeft = x - sheet.clientWidth + 48;
    else if (x < sheet.scrollLeft + 48) sheet.scrollLeft = Math.max(0, x - 96);
    else return;
    // iPhones keep drawing the cursor where it was before the scroll until it is set again.
    const { selectionStart: a, selectionEnd: b } = source;
    requestAnimationFrame(() => { if (source.selectionStart === a && source.selectionEnd === b) { source.setSelectionRange(0, 0); source.setSelectionRange(a, b); } });
  }
  source.onkeydown = e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('#run').click(); } };
  $('#run').onclick = () => {
    if (wait) { clearTimeout(wait); wait = null; update(); }
    output.className = ''; output.replaceChildren(...report(current));
  };

  // lexing
  let reading;
  function lexer(upto) {
    clearInterval(reading); const { tokens, text } = current, chips = $('#chips'), max = 400;
    const pre = $('#lexSource');
    const pickChip = (t, b) => { $$('.on', chips).forEach(c => c.classList.remove('on')); b.classList.add('on'); ink(pre, current, { mark: t }); keepInView(pre, $('mark', pre)); };
    const chip = t => { const b = el('button', { type: 'button', className: `chip-l k-${t.kind}` }, t.text, el('small', { textContent: t.type })); b.onclick = () => { clearInterval(reading); $('#lexPlay').textContent = 'Watch it read'; pickChip(t, b); }; return b; };
    const summary = () => {
      const failed = !current.parsed;
      $('#lexNote').textContent = failed ? `idc stopped after ${plural(tokens.length, 'lexeme')}, because something didn’t fit. The next section shows why.`
        : `${plural(text.length, 'character')} became ${plural(tokens.length, 'lexeme')}. The small labels are the names idc’s code uses.` + (tokens.length > max ? ` Showing the first ${max}.` : '');
    };
    const play = $('#lexPlay');
    if (!upto) { ink(pre, current); chips.replaceChildren(...tokens.slice(0, max).map(chip)); summary(); play.textContent = 'Watch it read'; return; }
    let i = 0; chips.replaceChildren(); play.textContent = 'Skip to the end';
    const tick = () => {
      if (i >= tokens.length || i >= max) return lexer();
      const t = tokens[i++], b = chip(t); b.classList.add('fresh', 'on'); $$('.on', chips).forEach(c => c.classList.remove('on')); chips.append(b);
      ink(pre, current, { mark: t, upto: t.end }); keepInView(pre, $('mark', pre)); chips.scrollTop = chips.scrollHeight;
    };
    ink(pre, current, { upto: 0 }); tick(); reading = setInterval(tick, tokens.length > 80 ? 130 : 380);
  }
  $('#lexPlay').onclick = e => lexer(e.target.textContent === 'Watch it read');

  // parsing
  function parser() {
    const ok = current.parsed, body = $('#parseBody'), err = $('#parseError');
    body.hidden = !ok; err.hidden = ok;
    if (!ok) { err.replaceChildren('This program breaks a rule, so there is no tree to show. idc says:', el('pre', { className: 'err', style: 'margin-top:.5rem;white-space:pre-wrap' }, current.output.trim())); return; }
    const all = current.tree.children, tabs = $('#statements');
    const show = i => {
      const n = all[i]; if (!n) { $('#tree').textContent = 'No statements.'; $('#parseSource').textContent = ''; return; }
      $$('button', tabs).forEach((b, k) => b.setAttribute('aria-pressed', k === i));
      const span = { from: n.start, to: Math.min(n.end + 1, current.text.length) };
      ink($('#parseSource'), current, span);
      $('#tree').replaceChildren(drawTree(n, (m, face) => { $$('.on', $('#tree')).forEach(f => f.classList.remove('on')); face.classList.add('on'); ink($('#parseSource'), current, { ...span, mark: m }); keepInView($('#parseSource'), $('#parseSource mark')); }));
      const t = $('#tree'); t.scrollLeft = (t.scrollWidth - t.clientWidth) / 2;
    };
    tabs.replaceChildren(...all.slice(0, 60).map((n, i) => { const b = el('button', { type: 'button', textContent: n.label }); b.onclick = () => show(i); return b; }));
    let pick = all.findIndex(n => /^(declare \S+|if|while)$/.test(n.label) && JSON.stringify(n.children, ['label', 'children']).length > 60); show(pick < 0 ? 0 : pick);
    // idc prints the rebuilt source, a blank line, then the tree.
    const raw = $('#rawTree'); raw.textContent = '';
    raw.closest('details').ontoggle = e => { if (e.target.open && !raw.textContent) fillRaw(); };
    const fillRaw = () => { const o = debugTree(current.text); raw.textContent = o.length > 60000 ? o.slice(0, 60000) + '\n…' : o; };
    if (raw.closest('details').open) fillRaw();
  }
  const debugTree = text => { const o = IDC.run(text, { debug: true, parseOnly: true }).output; return o.slice(o.indexOf('\nPROGRAM\n') + 1).trimEnd(); };

  // small fixed demos, all run for real
  const demo = (text, note) => { const r = IDC.run(text), pre = el('pre'); ink(pre, r); return el('div', {}, pre, el('div', { className: 'says' }, el('span', { className: 'tag', textContent: 'idc prints' }), el('pre', {}, report(r))), note && el('p', { textContent: note })); };
  $('#minus').append(demo('displayln (5 - 2).'), demo('displayln (5 -2).'));

  const minus = IDC.run('displayln (10 - 4 - 3).', { trace: true });
  const kids = (label, ...children) => ({ label: String(label), kind: children.length ? 'sign' : 'value', children });
  const own = minus.tree.children[0].children[0];
  const worth = n => n.children.length ? worth(n.children[0]) - worth(n.children[1]) : +n.label;
  const answer = n => n.children.length ? el('em', { textContent: '= ' + worth(n) }) : null;
  $('#shapes').append(
    el('div', {}, el('h4', { textContent: `idc: ${minus.output.trim()}` }), el('div', { className: 'treebox' }, drawTree(own, null, answer))),
    el('div', {}, el('h4', { textContent: 'Most languages: 3' }), el('div', { className: 'treebox' }, drawTree(kids('-', kids('-', kids(10), kids(4)), kids(3)), null, answer))));
  $('#precedence').textContent = IDC.run('displayln (2 * 3 + 4).').output.trim();
  $('#trioTree').append(drawTree(kids('*', { label: '+', kind: 'sign', children: [{ label: 'a', kind: 'name', children: [] }, { label: 'b', kind: 'name', children: [] }] }, kids(2)), null));

  const breaks = [['As written', 'declare age as 30.\ndisplayln age.'], ['Drop the period', 'declare age as 30\ndisplayln age.'], ['Swap two words', 'declare as age 30.\ndisplayln age.'], ['Start a name with a digit', 'declare 2nd as 30.\ndisplayln 2nd.']];
  const breakOut = el('div', { className: 'pair', style: 'margin:1rem 0 0' });
  const breakTabs = el('div', { className: 'tabs', style: 'margin-top:0' }, breaks.map(([name, text], i) => { const b = el('button', { type: 'button', textContent: name, style: 'font-family:var(--head)' }); b.onclick = () => showBreak(i); return b; }));
  const showBreak = i => {
    $$('button', breakTabs).forEach((b, k) => b.setAttribute('aria-pressed', k === i));
    const r = IDC.run(breaks[i][1]), pre = el('pre'); ink(pre, r, { mark: r.parsed ? null : r.tokens.at(-1) });
    breakOut.replaceChildren(el('div', {}, pre), el('div', {}, el('span', { className: 'tag', textContent: 'idc prints' }), el('pre', {}, report(r))));
  };
  $('#breaker').append(breakTabs, breakOut); showBreak(1);

  $$('.stepper[data-program]').forEach(box => stepper(box).show(IDC.run(program(box.dataset.program), { trace: true })));

  // surprises
  const cards = [
    ['It does some work twice', `declare noisy as function() {\n    displayln "working".\n    5.\n}.\ndeclare x as evaluate noisy().\ndisplayln x.`,
      'You’d expect “working” once. To handle <code>declare</code>, the C code works out the value to check whether it’s a function. If it isn’t, the code works the value out again to store it.',
      'With plain numbers nobody would notice. When working out the value also prints something, or charges a card, twice is a bug.'],
    ['Functions in arrays forget where they came from', `declare word as "outer".\ndeclare make as function() {\n    declare word as "inner".\n    function() { word. }.\n}.\ndeclare f as evaluate make().\ndisplayln evaluate f().\n\ndeclare box as array of_size 1.\nset index 0 of box as f.\ndeclare g as index 0 of box.\ndisplayln evaluate g().`,
      'An <b>array</b> is a row of numbered slots that hold values. Here the same function gives two answers. Reading it from the array makes idc treat it as brand new, so it remembers the place it was read, not the place it was made.',
      'Early Lisp, one of the first languages, looked names up from wherever a function was <em>called</em>. Most languages since then have settled on where it was <em>written</em>.'],
    ['“And” and “or” group from the right too', `if 1 is = 2 and 1 is = 1 or 1 is = 1 then {\n    displayln "yes".\n} else then {\n    displayln "no".\n}.`,
      'Most languages handle “and” before “or”, so this would be <em>(false and true) or true</em>, which is yes. idc reads it as <em>false and (true or true)</em>, which is no.',
      'It’s the same choice as <code>10 - 4 - 3</code>, but harder to spot, since the answer is only ever yes or no.'],
    ['An “if” with no “else” can hand back nothing at all', `declare check as function(n) {\n    if n is > 10 then { "big". }.\n}.\ndisplayln evaluate check(3).`,
      'The test is false and there’s no other branch, so the function has no answer. The C code tries to use one anyway, and the whole interpreter crashes.',
      'Tony Hoare, who put the empty reference into a language in 1965, later called it his “billion-dollar mistake”. Newer languages like Rust and Swift make you say what happens when there’s nothing there.'],
  ];
  $('#cards').append(...cards.map(([title, text, why, so]) => {
    const r = IDC.run(text), pre = el('pre', { className: 'code', tabIndex: 0 }); ink(pre, r); pre.setAttribute('aria-label', 'Example program');
    return el('article', { className: 'card' }, pre, el('div', {}, el('h3', { textContent: title }),
      el('div', { className: 'says' }, el('span', { className: 'tag', textContent: 'idc prints' }), el('pre', {}, report(r))), el('p', { innerHTML: why }), el('p', { innerHTML: so })));
  }));

  // other languages
  const typeText = 'displayln "Sending your order...".\nif 3 is < "three" then {\n    displayln "small".\n}.';
  { const d = demo(typeText); d.className = 'pair'; d.style.margin = 0; const box = $('#typeDemo'); box.append(d); $('.says', d).style.cssText = 'border:0;margin:0;padding:0'; }

  const fibText = n => `declare fib as function(x) {\n    if x is < 3 then { 1. } else then {\n        (evaluate fib((x - 1)) + evaluate fib((x - 2))).\n    }.\n}.\ndisplayln evaluate fib(${n}).`;
  const plain = { noTree: true };
  const ms = n => n >= 1 ? `${n.toFixed(1)} ms` : `${n.toFixed(2)} ms`;
  $('#raceGo').onclick = () => {
    function fib(x) { return x < 3 ? 1 : fib(x - 1) + fib(x - 2); }
    const text = fibText(22), note = $('#race .say');
    let t = performance.now(); const runs = 3; let result; for (let i = 0; i < runs; i++) result = IDC.run(text, plain); const slow = (performance.now() - t) / runs;
    // Browser clocks are coarse, so repeat the quick one many times and divide.
    let times = 0, sum = 0; for (let i = 0; i < 20; i++) sum += fib(22);
    t = performance.now(); while (performance.now() - t < 120) { sum += fib(22); times++; } const fast = (performance.now() - t) / times;
    if (!sum || result.output.trim() !== String(fib(22))) return;
    $('#race .lanes').hidden = false;
    const [a, b] = $$('#race .lanes > div'), most = Math.max(slow, fast);
    [[a, slow], [b, fast]].forEach(([row, v]) => { const bar = $('b', row); bar.style.width = '0'; bar.offsetWidth; bar.style.width = v / most * 100 + '%'; $('output', row).textContent = ms(v); });
    note.textContent = `Both got ${fib(22).toLocaleString()}. On this device, JavaScript was about ${Math.round(slow / fast).toLocaleString()} times faster.`;
    $('#raceGo').textContent = 'Race again';
  };

  const size = b => b < 1e6 ? `${Math.round(b / 1e3).toLocaleString()} KB` : `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`;
  const memory = () => {
    const n = +$('#fibN').value, r = IDC.run(fibText(n), plain); $('#fibLabel').textContent = n;
    $('#memSteps').textContent = r.evaluations.toLocaleString(); $('#memBytes').textContent = size(r.bytes);
    $('#memNote').textContent = `The answer, ${(+r.output).toLocaleString()}, needs 4 bytes.`;
  };
  $('#fibN').oninput = memory; memory();

  load('discount');
  // The demos above have just changed the page's height, so go back to the section the link asked for.
  const asked = location.hash.length > 1 && document.getElementById(location.hash.slice(1));
  if (asked) asked.scrollIntoView({ behavior: 'instant' });
});

// ---- one line, start to finish ----
(function () {
  const stage = $('#stage'), svg = $('svg', stage), text = 'displayln (4 * (2 + 3)).';
  const parts = [['displayln', 'DISPLAYLN', 'key'], ['(', 'OPAREN', 'punct'], ['4', 'INTEGER', 'value'], ['*', 'TIMES', 'sign'], ['(', 'OPAREN', 'punct'], ['2', 'INTEGER', 'value'], ['+', 'PLUS', 'sign'], ['3', 'INTEGER', 'value'], [')', 'CPAREN', 'punct'], [')', 'CPAREN', 'punct'], ['.', 'PERIOD', 'punct']];
  let from = 0;
  const toks = parts.map(([t, type, kind]) => { const start = text.indexOf(t, from); from = start + t.length; const e = el('span', { className: `tok k-${kind}` }, el('span', { textContent: t }), el('small', { textContent: type })); stage.append(e); return { e, t, start }; });
  $('#codes').textContent = [...text].map(c => c.charCodeAt(0)).join(' ');
  // where each piece sits in the tree: x and y as shares of the stage
  const seat = { 0: [.5, .13], 3: [.5, .36], 2: [.3, .59], 6: [.68, .59], 5: [.54, .82], 7: [.82, .82] }, links = [[0, 3], [3, 2], [3, 6], [6, 5], [6, 7]];
  const lines = links.map(() => { const l = document.createElementNS('http://www.w3.org/2000/svg', 'line'); svg.append(l); return l; });
  let at = -1;
  function place(n) {
    const W = stage.clientWidth, H = stage.clientHeight; if (!W) return;
    at = n; stage.dataset.at = n;
    toks.forEach((k, i) => { k.e.firstChild.textContent = n >= 4 && i === 3 ? '20' : n >= 3 && i === 6 ? '5' : k.t; });
    toks.forEach(k => { k.e.className = k.e.className.replace(/ (chip|named|hot|solved)/g, '') + (n ? ' chip' : '') + (n === 1 ? ' named' : ''); k.e.style.opacity = 1; });
    const ch = parseFloat(getComputedStyle(toks[0].e).fontSize) * .602;
    const move = (k, x, y, s = 1) => { k.e.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) scale(${s})`; };
    if (n === 0) { const s = Math.min(1.7, W * .88 / (text.length * ch)), left = (W - text.length * ch * s) / 2; toks.forEach(k => move(k, left + (k.start + k.t.length / 2) * ch * s, H * .32, s)); }
    if (n === 1) {
      const gap = 14, wide = k => Math.max(k.t.length * ch + 1.1 * ch / .602, 64), rows = [[]]; let sum = 0;
      toks.forEach(k => { if (sum + wide(k) > W * .92 && rows.at(-1).length) { rows.push([]); sum = 0; } rows.at(-1).push(k); sum += wide(k) + gap; });
      const rowH = Math.min(84, H / (rows.length + .3));
      rows.forEach((row, r) => { let x = (W - row.reduce((a, k) => a + wide(k) + gap, -gap)) / 2; row.forEach(k => { move(k, x + wide(k) / 2, H / 2 + (r - (rows.length - 1) / 2) * rowH - 8); x += wide(k) + gap; }); });
    }
    const seatNow = i => n >= 4 && [2, 6].includes(i) ? seat[3] : n >= 3 && [5, 7].includes(i) ? seat[6] : seat[i];
    if (n >= 2) toks.forEach((k, i) => {
      const s = seat[i] ? seatNow(i) : [.5, .5]; move(k, s[0] * W, s[1] * H, i === 0 || seat[i] ? 1.1 : .5);
      if (!seat[i] || (n >= 3 && [5, 7].includes(i)) || (n >= 4 && [2, 5, 6, 7].includes(i))) k.e.style.opacity = 0;
      if ((n === 3 && i === 6) || (n === 4 && i === 3) || (n === 5 && i === 0)) k.e.classList.add('hot');
    });
    if (n >= 3) toks[6].e.classList.add('solved'); if (n >= 4) toks[3].e.classList.add('solved');
    lines.forEach((l, i) => {
      const [a, b] = links[i].map(j => seat[j]); l.setAttribute('x1', a[0] * W); l.setAttribute('y1', a[1] * H); l.setAttribute('x2', b[0] * W); l.setAttribute('y2', b[1] * H);
      l.style.opacity = n < 2 || (n >= 3 && i >= 3) || (n >= 4 && i >= 1) ? 0 : 1;
    });
  }
  const caps = $$('#captions li');
  function follow() {
    const box = stage.getBoundingClientRect(), narrow = innerWidth <= 832;
    const aim = narrow ? (box.bottom + innerHeight) / 2 : innerHeight * .5;
    let best = 0, dist = Infinity;
    caps.forEach((c, i) => { const b = c.getBoundingClientRect(), d = Math.abs((b.top + b.bottom) / 2 - aim); if (d < dist) { dist = d; best = i; } });
    if (best !== at) place(best);
  }
  // Which section are we in?
  const links2 = $$('nav div a'), spots = links2.map(a => $(a.getAttribute('href')));
  function whereAmI() {
    let on = -1; spots.forEach((s, i) => { if (s.getBoundingClientRect().top < innerHeight * .4) on = i; });
    links2.forEach((a, i) => { const was = a.classList.contains('on'); a.classList.toggle('on', i === on); if (i === on && !was) a.parentNode.scrollLeft = a.offsetLeft - a.parentNode.offsetLeft - 40; });
  }
  let due = false;
  const tick = () => { due = false; follow(); whereAmI(); };
  addEventListener('scroll', () => { if (!due) { due = true; requestAnimationFrame(tick); } }, { passive: true });
  addEventListener('resize', () => { at = -1; tick(); });
  tick();
})();
