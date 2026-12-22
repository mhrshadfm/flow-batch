// Run:  node tests/test-parser.js            hand-made examples
//       node tests/test-parser.js <folder>   also every .md file in that folder
//                                             that has **IMAGE PROMPT · ID** blocks
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const P = require('../flow-batch-extension/parser.js');

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log('  ok   ' + name);
  } catch (e) {
    failures++;
    console.log('  FAIL ' + name + '\n       ' + e.message.split('\n').join('\n       '));
  }
}
const show = (segs) => segs.map((s) => (s.t === 'm' ? '[@' + s.name + ']' : JSON.stringify(s.text))).join(' ');

console.log('Hand-made examples');
const table = P.parseCharacterTable('Gordol = gordol, گردول\nGordolak = gordolak, گردولک\n');

check('header lines become chips, notes in brackets dropped', () => {
  const segs = P.parsePromptText('@Gordol (attached ingredient)\n@Gordolak (attached ingredient, saved from ING-01)\n\nGordol flexes.\n\nLOCK: If the @Gordolak ingredient is attached, it wins.');
  assert.strictEqual(show(segs), '[@Gordol] [@Gordolak] "\\nGordol flexes.\\n\\nLOCK: If the @Gordolak ingredient is attached, it wins."');
});

check('inline tags at the start: "@gordol @A a man running"', () => {
  const segs = P.buildSegments({ segs: P.parsePromptText('@gordol @A a man running in a park') }, table, true);
  assert.strictEqual(show(segs), '[@Gordol] [@A] "a man running in a park"');
});

check('tags inside the first sentence stay in place', () => {
  const segs = P.parsePromptText('@Gordol and @Gordolak are dancing at a wedding');
  assert.strictEqual(show(segs), '[@Gordol] "and " [@Gordolak] "are dancing at a wedding"');
});

check('no @ at all: names found in the text are added at the start', () => {
  const segs = P.buildSegments({ segs: P.parsePromptText('Gordolak sits on Gordol\'s shoulder eating a pomegranate.') }, table, true);
  assert.strictEqual(show(segs), '[@Gordolak] [@Gordol] "Gordolak sits on Gordol\'s shoulder eating a pomegranate."');
});

check('Persian names are found too, and گردول does not match inside گردولک', () => {
  assert.deepStrictEqual(P.findNamesInText('گردولک روی شونه‌ی گردول نشسته', table), ['Gordolak', 'Gordol']);
  assert.deepStrictEqual(P.findNamesInText('فقط گردولک', table), ['Gordolak']);
});

check('detection off: nothing added', () => {
  const segs = P.buildSegments({ segs: P.parsePromptText('Gordol runs.') }, table, false);
  assert.strictEqual(show(segs), '"Gordol runs."');
});

check('@names are mapped case-insensitively to the Flow name', () => {
  assert.strictEqual(P.resolveName('GORDOLAK', table), 'Gordolak');
  assert.strictEqual(P.resolveName('Worker', table), 'Worker');
});

check('plain file: one prompt per paragraph, list markers removed', () => {
  const r = P.parseFile('# My prompts\n\n1. @gordol running\n\n2. @gordolak sleeping\non a cloud\n\n---\n\n- Gordol eats rice\n');
  assert.strictEqual(r.mode, 'paragraphs');
  assert.deepStrictEqual(r.prompts.map((p) => show(p.segs)), ['[@gordol] "running"', '[@gordolak] "sleeping\\non a cloud"', '"Gordol eats rice"']);
});

check('plain file: a numbered list without blank lines splits per line', () => {
  const r = P.parseFile('1. @gordol running\n2. @gordolak sleeping\n3. a tree');
  assert.strictEqual(r.prompts.length, 3);
});

check('code blocks: video prompts are skipped', () => {
  const r = P.parseFile('### A\n```\n@Gordol waves\n```\n\nVIDEO PROMPT\n```\nImage-to-video. He waves.\n```\n');
  assert.strictEqual(r.mode, 'code');
  assert.strictEqual(r.prompts.length, 1);
  assert.strictEqual(r.prompts[0].title, 'A');
});

const reels = process.argv[2] || '';
if (reels) console.log('\nFiles in ' + reels);
const files = [];
(function walk(d) {
  if (!d || !fs.existsSync(d)) return;
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (/\.md$/i.test(f)) files.push(p);
  }
})(reels);

let total = 0;
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  const expected = (text.match(/\*\*IMAGE PROMPT/g) || []).length;
  if (!expected) continue;
  const r = P.parseFile(text);
  total += r.prompts.length;
  const name = path.relative(reels, f);
  check(`${name}: ${r.prompts.length}/${expected} image prompts`, () => {
    assert.strictEqual(r.mode, 'image-blocks');
    assert.strictEqual(r.prompts.length, expected);
    for (const p of r.prompts) {
      const segs = P.buildSegments(p, table, true);
      const text = segs.filter((s) => s.t === 'x').map((s) => s.text).join('');
      assert.ok(!/attached ingredient|attached reference photo/.test(text.split('\n')[0]), p.id + ': note left in text');
      assert.ok(!/^Image-to-video/m.test(text), p.id + ': a video prompt slipped in');
      assert.ok(text.length > 100, p.id + ': text too short');
    }
  });
}

// Which characters do the files ask for?
const counts = {};
for (const f of files) {
  for (const p of P.parseFile(fs.readFileSync(f, 'utf8')).prompts)
    for (const s of P.buildSegments(p, table, true)) if (s.t === 'm') counts[s.name] = (counts[s.name] || 0) + 1;
}
if (reels) console.log('\n  Characters used across all files: ' + Object.entries(counts).map(([k, v]) => `${k} ×${v}`).join(', '));
console.log(`\n${reels ? total + ' image prompts read. ' : ''}${failures ? failures + ' FAILED' : 'All checks passed.'}`);
process.exit(failures ? 1 : 0);
