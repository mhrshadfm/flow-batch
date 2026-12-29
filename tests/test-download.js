// Run:  node tests/test-download.js
// Checks the parts of the downloader that need no browser: which image belongs
// to which prompt, what counts as a real 2K or 4K, and the file names.
const assert = require('assert');
const D = require('../flow-batch-extension/download.js');
const P = require('../flow-batch-extension/parser.js');
const { readAnswer, commands } = require('../flow-batch-extension/page.js');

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

// ---- answers in the shape Flow's server sends them (December 2026)
const PROJECT = '11111111-1111-4111-8111-111111111111';
const id = (n) => `${String(n).padStart(8, '0')}-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
const url = (n) => `https://lh3.googleusercontent.com/asb/TOKEN-${String(n).padStart(20, '0')}`;
const media = ({ n, flow, w, h, text, from, type }) => [
  id(n), PROJECT, id(flow), null, null,
  [[1797000000 + n, 5], null, null, null, null, url(n), [null, null, null, from ? [[[null, null, id(from)]]] : null, 1], null, [3], 1, url(n), null, null, 432060],
  [[null, 7, null, null, null, null, null, text, 36, '', null, '', null, url(n), 1, null, from ? [null, 2] : null, null, type || 'image/jpeg'], null, [w, h], null, null, [url(n)]],
];
const tile = (flow, title, current) => [id(flow), null, null, [title, [1797000000, 1], null, null, id(current), id(999999)], PROJECT];
const answer = (d) => `)]}'\n\n107\n${JSON.stringify([['wrb.fr', 'Zzl0ze', JSON.stringify(d), null, null, null, 'generic'], ['di', 5]])}\n25\n[["e",4,null,null,143]]\n`;

const MD = `### S01
**IMAGE PROMPT · S01**
\`\`\`
@Luna
Luna plants a tree in a sunny garden, soft morning light, gentle colours everywhere.
\`\`\`
**IMAGE PROMPT · S02-END** (attach \`S02-START.jpg\` as a reference)
\`\`\`
@Luna
@Max
They land on both feet in the same garden, dust around the shoes, late afternoon.
\`\`\`
**IMAGE PROMPT · S03**
\`\`\`
A cup.
\`\`\`
`;
const table = P.parseCharacterTable('Luna\nMax');
const asked = P.parseFile(MD).prompts.map((p) => {
  const segs = P.buildSegments(p, table, true, true);
  return { key: p.id, parts: segs.map((s) => s.name || s.text), texts: segs.filter((s) => s.t === 'x').map((s) => s.text), media: p.id === 'S03' ? [id(8)] : [] };
});
const S01 = 'Luna \nLuna plants a tree in a sunny garden, soft morning light, gentle colours everywhere.';
readAnswer(
  answer([
    [],
    [tile(101, 'Planting', 1), tile(102, 'Landing', 3), tile(103, 'Edited', 5), tile(104, 'Mountain', 6), tile(105, 'A clip', 7), tile(106, 'By the agent', 8)],
    [
      media({ n: 1, flow: 101, w: 768, h: 1376, text: S01 }),
      media({ n: 2, flow: 101, w: 3072, h: 5504, text: S01, from: 1 }),
      media({ n: 3, flow: 102, w: 1024, h: 1024, text: 'Make 1 image from exactly this prompt: Luna Max S02-START.jpg They land on both feet in the same garden, dust around the shoes, late afternoon.' }),
      media({ n: 4, flow: 103, w: 768, h: 1376, text: S01 }),
      media({ n: 5, flow: 103, w: 768, h: 1376, text: 'make the sky pink' }),
      media({ n: 6, flow: 104, w: 1530, h: 2720, text: 'A mountain that nobody asked for in the file, seen from far away' }),
      media({ n: 7, flow: 105, w: 1280, h: 720, text: S01, type: 'video/mp4' }),
      media({ n: 8, flow: 106, w: 1024, h: 1024, text: 'Something the agent wrote by itself' }),
    ],
  ])
);
const found = commands.images({ project: PROJECT, prompts: asked, onlyMatched: true });
const of = (key) => found.images.filter((i) => i.key === key).map((i) => Number(i.id.slice(0, 8)));

console.log('Which image belongs to which prompt');
check('found by its text; an edited one counts for the prompt it came from; videos are left out', () => assert.deepStrictEqual(of('S01'), [5, 1]));
check('found when the agent put a line in front and the chips are in the text', () => assert.deepStrictEqual(of('S02-END'), [3]));
check('found by its id when the agent reworded the prompt', () => assert.deepStrictEqual(of('S03'), [8]));
check('others are left out, or listed without a prompt', () => {
  assert.strictEqual(found.images.length, 4);
  assert.strictEqual(found.total, 5);
  assert.strictEqual(commands.images({ project: PROJECT, prompts: asked }).images.find((i) => i.title === 'Mountain').key, null);
});
check('a 4K version belongs to its image and is not listed by itself', () => {
  const i = commands.image({ id: id(1) });
  assert.deepStrictEqual(i.ups.map((u) => [u.w, u.h]), [[3072, 5504]]);
  assert.strictEqual(D.readyVersion(i, '4k').id, id(2));
  assert.strictEqual(D.readyVersion(i, '2k'), null);
  assert.strictEqual(D.readyVersion(i, '4k', new Set([id(2)])), null);
});
check('an image made in 2K needs no upscaling to be 2K', () => {
  const i = commands.image({ id: id(6) });
  assert.strictEqual(D.readyVersion(i, '2k').id, id(6));
  assert.strictEqual(D.readyVersion(i, '4k'), null);
});
check('a big project (7,500 images, 100 prompts) is matched quickly', () => {
  const lock = ' LOCK: '.concat('one character, soft light, matte skin, plain studio, no text. '.repeat(20));
  const text = (n) => `Luna \nShot number ${n} of the reel, ${'abcdefghij'[n % 10]} long description. ${lock}`;
  const many = [];
  for (let n = 0; n < 7500; n++) many.push(media({ n: 10000 + n, flow: 50000 + n, w: 768, h: 1376, text: text(n) }));
  readAnswer(answer([[], many.map((m, n) => tile(50000 + n, 'x', 10000 + n)), many]));
  const prompts = [...Array(100)].map((_, n) => ({ key: String(n), parts: [text(n)], texts: [text(n).slice(5)] }));
  const t = Date.now();
  const r = commands.images({ project: PROJECT, prompts, onlyMatched: true });
  const ms = Date.now() - t;
  assert.strictEqual(r.images.filter((i) => /^\d+$/.test(i.key)).length, 100);
  assert.ok(ms < 3000, `took ${ms} ms`);
  console.log(`       (${ms} ms)`);
});

console.log('What counts as the right size');
const img = { w: 768, h: 1376 };
const size = (w, h, s, i) => D.sizeProblem({ w, h }, i || img, s);
check('real sizes from Flow are accepted', () => {
  for (const [w, h, s, i] of [[3072, 5504, '4k'], [2944, 5376, '4k'], [4096, 4096, '4k', { w: 1024, h: 1024 }], [5376, 3024, '4k', { w: 1344, h: 756 }], [6120, 10880, '4k', { w: 1530, h: 2720 }],
    [1536, 2752, '2k'], [2048, 2048, '2k', { w: 1024, h: 1024 }], [1530, 2720, '2k', { w: 1530, h: 2720 }], [768, 1376, 'original']]) assert.strictEqual(size(w, h, s, i), '', `${w}×${h} as ${s}`);
});
check('a "4K" file that is smaller is refused', () => {
  assert.match(size(768, 1376, '4k'), /really 768×1376, which is not 4K/);
  assert.match(size(1536, 2752, '4k'), /not 4K/);
  assert.match(size(768, 1376, '2k'), /not 2K/);
  assert.match(size(286, 512, 'original'), /the original is 768×1376/);
  assert.match(size(4096, 4096, '4k'), /shape/);
});

console.log('File names');
check('several images with one name get a number, the first keeps the exact name', () => assert.deepStrictEqual(D.numberNames(['S01', 'S01', 's01', 'S01-2', 'S26-END']), ['S01', 'S01-3', 's01-4', 'S01-2', 'S26-END']));

check('a second try keeps the names of the first one', () => {
  // S01 was saved, S01-2 and S02 were not
  assert.deepStrictEqual(D.numberNames(['S01', 'S02'], ['S01-2', 'S02']), ['S01-2', 'S02']);
  // images that are added to the second try go around those names
  assert.deepStrictEqual(D.numberNames(['S01', 'S01', 'S01'], [undefined, 'S01-2', undefined]), ['S01', 'S01-2', 'S01-3']);
  assert.deepStrictEqual(D.numberNames(['S01', 'S01'], [undefined, 'S01']), ['S01-2', 'S01']);
});

check('an order for a 4K version is noticed before the picture is ready', () => {
  const orders = () => commands.image({ id: id(8001) }).orders;
  readAnswer(answer([media({ n: 8001, flow: 8101, w: 1024, h: 1024, text: 'A paper crane' })]));
  assert.strictEqual(orders(), 0);
  readAnswer(answer([[id(8002), PROJECT, id(8101), null, null, [[1797000001, 5], null, null, null, null, null, [null, null, null, [[[null, null, id(8001)]]], 1], null, [6]], [[null, 7]]]]));
  assert.strictEqual(orders(), 1);
  assert.strictEqual(D.readyVersion(commands.image({ id: id(8001) }), '4k'), null);
  readAnswer(answer([media({ n: 8002, flow: 8101, w: 4096, h: 4096, text: 'A paper crane', from: 8001 })]));
  assert.strictEqual(orders(), 1);
  assert.strictEqual(D.readyVersion(commands.image({ id: id(8001) }), '4k').id, id(8002));
});

console.log(failures ? `\n${failures} FAILED` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
