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
const show = (segs) => segs.map((s) => (s.t === 'm' ? (s.ref ? '[image ' : '[@') + s.name + ']' : JSON.stringify(s.text))).join(' ');

console.log('Hand-made examples');
const table = P.parseCharacterTable('Gordol = gordol, گردول\nGordolak = gordolak, گردولک\n');

check('files saved as UTF-16, like Notepad\'s "Unicode", are read too', () => {
  const text = '\ufeff@gordol running\r\n\r\nگردول می‌خوابد\r\n';
  const le = Buffer.from(text, 'utf16le');
  const want = ['[@gordol] "running"', '"گردول می‌خوابد"'];
  for (const [name, file] of [['UTF-16 LE', le], ['UTF-16 BE', Buffer.from(le).swap16()], ['UTF-8', Buffer.from(text)], ['UTF-8 without a mark', Buffer.from(text.slice(1))]])
    assert.deepStrictEqual(P.parseFile(new Uint8Array(file).buffer).prompts.map((p) => show(p.segs)), want, name);
});

check('the properties at the top of an Obsidian note are not a prompt', () => {
  const texts = (file, mode) => P.parseFile(file, mode).prompts.map((p) => show(p.segs));
  const note = '---\ntags:\n  - reel\n  - gordol\naliases: [Beach day]\ncreated: 2026-12-28\ndone: false\n---\n';
  const want = ['[@Gordol] "on the beach"', '"a red boat"'];
  assert.deepStrictEqual(texts(note + '\n@Gordol on the beach\n\na red boat\n'), want);
  assert.deepStrictEqual(texts(note + '@Gordol on the beach\na red boat', 'lines'), want);
  assert.deepStrictEqual(texts(note.replace(/\n/g, '\r\n') + '@Gordol on the beach\r\n\r\na red boat'), want);
  // --- lines that separate prompts stay separators, and a list of settings further down stays text
  assert.deepStrictEqual(texts('---\n@Gordol on the beach\n---\na red boat\n---'), want);
  assert.deepStrictEqual(texts('---\nScene one: a red boat\n---\nScene two: a blue boat'), ['"Scene one: a red boat"', '"Scene two: a blue boat"']);
  assert.deepStrictEqual(texts('a red boat\n---\nstyle: oil\n---'), ['"a red boat"', '"style: oil"']);
});

check('header lines become chips, notes in brackets dropped', () => {
  const segs = P.parsePromptText('@Gordol (attached ingredient)\n@Gordolak (attached ingredient, saved from ING-01)\n\nGordol flexes.\n\nLOCK: If the @Gordolak ingredient is attached, it wins.');
  assert.strictEqual(show(segs), '[@Gordol] [@Gordolak] "\\nGordol flexes.\\n\\nLOCK: If the @Gordolak ingredient is attached, it wins."');
});

check('inline tags at the start: "@gordol @A a man running"', () => {
  const segs = P.buildSegments({ segs: P.parsePromptText('@gordol @A a man running in a park') }, table, true);
  assert.strictEqual(show(segs), '[@Gordol] [@A] "a man running in a park"');
});

check('text in brackets inside a sentence is kept', () => {
  assert.strictEqual(show(P.parsePromptText('@Gordol (wearing a red raincoat) dances in the park')), '[@Gordol] "(wearing a red raincoat) dances in the park"');
  assert.strictEqual(show(P.parsePromptText('@Gordol (happy) and @Gordolak (sad) dance')), '[@Gordol] "(happy) and " [@Gordolak] "(sad) dance"');
  assert.strictEqual(show(P.parsePromptText('@room.png (at night) with @Gordol')), '[image room.png] "(at night) with " [@Gordol]');
  // notes about the file itself are still dropped
  assert.strictEqual(show(P.parsePromptText('@Gordol (attached ingredient) dances')), '[@Gordol] "dances"');
  assert.strictEqual(show(P.parsePromptText('@Gordol (main character) @Gordolak\nThey dance.')), '[@Gordol] [@Gordolak] "\\nThey dance."');
});

check('tags inside the first sentence stay in place', () => {
  const segs = P.parsePromptText('@Gordol and @Gordolak are dancing at a wedding');
  assert.strictEqual(show(segs), '[@Gordol] "and " [@Gordolak] "are dancing at a wedding"');
});

check('other names can be separated with the Persian comma', () => {
  const [luna] = P.parseCharacterTable('Luna = luna، لونا, moon');
  assert.deepStrictEqual(luna.aliases, ['Luna', 'luna', 'لونا', 'moon']);
  assert.strictEqual(P.resolveName('لونا', [luna]), 'Luna');
});

check('no @ at all: names found in the text are added at the start', () => {
  const segs = P.buildSegments({ segs: P.parsePromptText('Gordolak sits on Gordol\'s shoulder eating a pomegranate.') }, table, true);
  assert.strictEqual(show(segs), '[@Gordolak] [@Gordol] "Gordolak sits on Gordol\'s shoulder eating a pomegranate."');
});

check('a name in an e-mail or web address is not a character', () => {
  const add = (text) => P.buildSegments({ segs: P.parsePromptText(text) }, table, true).filter((s) => s.t === 'm').map((s) => s.name);
  assert.deepStrictEqual(add('A laptop shows gordol@example.com in large letters'), []);
  assert.deepStrictEqual(add('A poster with www.gordol.com and https://example.com/gordolak on it'), []);
  assert.deepStrictEqual(add('Gordol reads a letter from gordolak@example.com'), ['Gordol']);
});

check('Persian names are found too, and گردول does not match inside گردولک', () => {
  assert.deepStrictEqual(P.findNamesInText('گردولک روی شونه‌ی گردول نشسته', table), ['Gordolak', 'Gordol']);
  assert.deepStrictEqual(P.findNamesInText('فقط گردولک', table), ['Gordolak']);
});

check('a name inside a longer name does not count', () => {
  const two = P.parseCharacterTable('Luna = لونا\nLuna 2\nBaby Luna = لونا کوچولو');
  const found = (text) => P.findNamesInText(text, two);
  assert.deepStrictEqual(found('Luna 2 sits on a bench'), ['Luna 2']);
  assert.deepStrictEqual(found('Baby Luna sleeps'), ['Baby Luna']);
  assert.deepStrictEqual(found('لونا کوچولو خوابیده'), ['Baby Luna']);
  assert.deepStrictEqual(found('Baby Luna waves at Luna and Luna 2'), ['Baby Luna', 'Luna', 'Luna 2']);
  assert.deepStrictEqual(found('Luna2 and Lunatic'), []);
});

check('detection off: nothing added', () => {
  const segs = P.buildSegments({ segs: P.parsePromptText('Gordol runs.') }, table, false);
  assert.strictEqual(show(segs), '"Gordol runs."');
});

check('@names in any script are read to their end', () => {
  const name = (text, chars) => show(P.buildSegments({ segs: P.parsePromptText(text) }, P.parseCharacterTable(chars || ''), true));
  assert.strictEqual(name('@राधिका dances'), '[@राधिका] "dances"'); // Hindi vowels are marks, not letters
  assert.strictEqual(name('@خرس\u200cکوچولو می‌دود'), '[@خرس\u200cکوچولو] "می‌دود"'); // written with a zero-width non-joiner
  assert.strictEqual(name('@مُحَمَّد می‌دود'), '[@مُحَمَّد] "می‌دود"');
  assert.strictEqual(name('@Rene\u0301 waves', 'Ren\u00e9 = rene'), '[@Ren\u00e9] "waves"'); // é as one letter or as two
  assert.strictEqual(name('@گردول\u0650 خوشحال', 'Gordol = گردول'), '[@Gordol] "\u0650 خوشحال"'); // a vowel sign after the name is grammar
  assert.strictEqual(name('@گردول\u200cها می‌دوند', 'Gordol = گردول'), '[@Gordol] "\u200cها می‌دوند"'); // so is an ending after a non-joiner
  assert.strictEqual(name('@گردول\u200cها می‌دوند', 'Gordol = گردول\nGang = گردول\u200cها'), '[@Gang] "می‌دوند"'); // unless that is a name
  assert.strictEqual(name('@گردول\u200cها، با هم', 'Gordol = گردول'), '[@Gordol] "\u200cها، با هم"');
  assert.strictEqual(name('@گردول\u200cها @Luna', 'Gordol = گردول'), '[@Gordol] "\u200cها " [@Luna]');
});

check('@names are mapped case-insensitively to the Flow name', () => {
  assert.strictEqual(P.resolveName('GORDOLAK', table), 'Gordolak');
  assert.strictEqual(P.resolveName('Worker', table), 'Worker');
});

check('plain file: a heading or a --- line ends a prompt, also without blank lines', () => {
  const read = (md) => P.parseFile(md).prompts.map((p) => show(p.segs));
  assert.deepStrictEqual(read('## Park\n@gordol runs\n## Pool\n@gordolak swims'), ['[@gordol] "runs"', '[@gordolak] "swims"']);
  assert.deepStrictEqual(read('@gordol runs\nin the sun\n---\n@gordolak swims'), ['[@gordol] "runs\\nin the sun"', '[@gordolak] "swims"']);
});

check('plain file: one prompt per paragraph, list markers removed', () => {
  const r = P.parseFile('# My prompts\n\n1. @gordol running\n\n2. @gordolak sleeping\non a cloud\n\n---\n\n- Gordol eats rice\n');
  assert.strictEqual(r.mode, 'paragraphs');
  assert.deepStrictEqual(r.prompts.map((p) => show(p.segs)), ['[@gordol] "running"', '[@gordolak] "sleeping\\non a cloud"', '"Gordol eats rice"']);
});

check('lists numbered with Persian or Arabic digits are split as well', () => {
  assert.deepStrictEqual(P.parseFile('۱. @گردول می‌دود\n۲- @گردولک می‌خوابد\n۱۰) یک درخت').prompts.map((p) => show(p.segs)), ['[@گردول] "می‌دود"', '[@گردولک] "می‌خوابد"', '"یک درخت"']);
  assert.deepStrictEqual(P.parseFile('١. a cat\n\n٢. a dog').prompts.map((p) => show(p.segs)), ['"a cat"', '"a dog"']);
});

check('plain file: a numbered list without blank lines splits per line', () => {
  const r = P.parseFile('1. @gordol running\n2. @gordolak sleeping\n3. a tree');
  assert.strictEqual(r.prompts.length, 3);
});

check('plain file: a list whose prompts go on in the next line', () => {
  const read = (md) => P.parseFile(md).prompts.map((p) => show(p.segs));
  assert.deepStrictEqual(read('1. @gordol runs\n   in a green park\n2. @gordolak swims\n3. a tree\n   at night'), ['[@gordol] "runs\\nin a green park"', '[@gordolak] "swims"', '"a tree\\nat night"']);
  // a list inside one prompt still belongs to it
  assert.deepStrictEqual(read('1. A page with\n   two pictures:\n   - a cat\n   - a dog\n\n2. A tree'), ['"A page with\\n   two pictures:\\n   - a cat\\n   - a dog"', '"A tree"']);
  assert.deepStrictEqual(read('A page with\n- a cat\n- a dog'), ['"A page with\\n- a cat\\n- a dog"']);
});

check('code blocks: video prompts are skipped', () => {
  const r = P.parseFile('### A\n```\n@Gordol waves\n```\n\nVIDEO PROMPT\n```\nImage-to-video. He waves.\n```\n');
  assert.strictEqual(r.mode, 'code');
  assert.strictEqual(r.prompts.length, 1);
  assert.strictEqual(r.prompts[0].title, 'A');
});

check('code blocks in a list, with longer fences, empty or never closed', () => {
  const read = (md) => {
    const r = P.parseFile(md);
    return [r.mode, ...r.prompts.map((p) => show(p.segs))];
  };
  const want = ['code', '[@gordol] "cooks\\n  slowly"', '"a tree"'];
  assert.deepStrictEqual(read('1. Kitchen\n   ```\n   @gordol cooks\n     slowly\n   ```\n\n2. Garden\n   ```text\n   a tree\n   ```\n'), want);
  assert.deepStrictEqual(read('````\n@gordol cooks\n  slowly\n````\n\n~~~~\na tree\n~~~~'), want);
  assert.deepStrictEqual(read('### A\n```\n```\n### B\n```\n@gordol cooks\n  slowly\n```\n### C\n```\na tree\n```\n'), want);
  assert.deepStrictEqual(read('```\n@gordol cooks\n  slowly\n```\n\n```\na tree\n'), want);
  assert.deepStrictEqual(read('- Code:\n  ```json\n  {}\n  ```\n\n```\na tree\n```'), ['code', '"a tree"']);
});

const first = (md, refs) => show(P.buildSegments(P.parseFile(md).prompts[0], table, true, refs));

check('an image named in the prompt becomes a reference, once, where it is named', () => {
  assert.strictEqual(first('@Gordol\nHe cooks in the room from `kitchen.png`. Keep the light of kitchen.png.'), '[@Gordol] "\\nHe cooks in the room from " [image kitchen.png] ". Keep the light of kitchen.png."');
  assert.strictEqual(first('@kitchen.png @Gordol a man running'), '[image kitchen.png] [@Gordol] "a man running"');
  assert.strictEqual(first('Same room as in "my old kitchen.webp", at night'), '"Same room as in " [image my old kitchen.webp] ", at night"');
  assert.strictEqual(first('In the style of refs/style-1.jpeg'), '"In the style of " [image style-1.jpeg]');
});

check('a reference does not stop characters from being found by name, and Gordol.png is not Gordol', () => {
  assert.strictEqual(first('Gordol sits in front of wall.jpg'), '[@Gordol] "Gordol sits in front of " [image wall.jpg]');
  assert.strictEqual(first('A cat next to Gordol.png'), '"A cat next to " [image Gordol.png]');
});

check('names of the result and web addresses are not references', () => {
  assert.strictEqual(first('A cat. Save it as cat.jpg. Seen on https://a.com/x/cat.png'), '"A cat. Save it as cat.jpg. Seen on https://a.com/x/cat.png"');
  const own = '**IMAGE PROMPT · S09** (already generated as `S09.jpg`; use this only to regenerate)\n```\n@Gordol\nHe runs.\n```\n';
  assert.strictEqual(first(own), '[@Gordol] "\\nHe runs."');
});

check('the line above an IMAGE PROMPT block can ask for a reference', () => {
  const md = '**IMAGE PROMPT · S26-END** (the last frame; attach `S26-START.jpg` as a reference)\n```text\n@Gordol (attached ingredient)\n@Gordolak (attached ingredient)\n\nHe lands.\n```\n';
  assert.strictEqual(first(md), '[@Gordol] [@Gordolak] [image S26-START.jpg] "\\nHe lands."');
});

check('a line between the label and the block, or an empty block, loses no prompt', () => {
  const read = (md) => P.parseFile(md).prompts.map((p) => `${p.id}: ${show(p.segs)}`);
  const S02 = '```\nHe runs.\n```\n';
  assert.deepStrictEqual(read('**IMAGE PROMPT · S01**\n```\nHe sits.\n```\n\n**IMAGE PROMPT · S02**\n(attach `S01.jpg` as a reference)\n' + S02), ['S01: "He sits."', 'S02: [image S01.jpg] "He runs."']);
  assert.deepStrictEqual(read('**IMAGE PROMPT · S02**\n\nFor the second scene.\n\n' + S02), ['S02: "He runs."']);
  assert.deepStrictEqual(read('**IMAGE PROMPT · S01**\n```\n```\n\n**IMAGE PROMPT · S02**\n' + S02), ['S02: "He runs."']);
  // a label without a block doesn't take the block of the next one
  assert.deepStrictEqual(read('**IMAGE PROMPT · S01**\nto do\n\n**VIDEO PROMPT · S01**\n```\nHe waves.\n```\n\n**IMAGE PROMPT · S02**\n' + S02), ['S02: "He runs."']);
  assert.deepStrictEqual(read('**IMAGE PROMPT · S01**\nto do\n### Next\n```\nHe waves.\n```\n\n**IMAGE PROMPT · S02**\n' + S02), ['S02: "He runs."']);
});

check('references switched off: plain text', () => assert.strictEqual(first('Use @wall.jpg, keep the pose', false), '"Use wall.jpg, keep the pose"'));

check('images are saved under the name the prompt has in its file', () => {
  const names = (md, file) => P.parseFile(md).prompts.map((p) => P.downloadName(p, file || 'my reel.md'));
  const block = (label) => `**IMAGE PROMPT · ${label}**\n\`\`\`\na cat\n\`\`\`\n`;
  assert.deepStrictEqual(names(block('S26-END') + block('S01 · FIRST FRAME') + block('S01 · LAST FRAME')), ['S26-END', 'S01 FIRST FRAME', 'S01 LAST FRAME']);
  assert.deepStrictEqual(names('### S01a · Weight: training\n```\na cat\n```\n### Kitchen: at night?\n```\na dog\n```\n'), ['S01a', 'Kitchen- at night']);
  assert.deepStrictEqual(names('a cat\n\na dog'), ['my reel-001', 'my reel-002']);
});

check('a file that is added again: which prompt is which', () => {
  const again = (before, after) => {
    const [a, b] = [P.parseFile(before), P.parseFile(after)];
    return P.findEarlier(b, a).map((p) => p && p.id);
  };
  // numbered prompts are found by their text, wherever they are now
  assert.deepStrictEqual(again('one\n\ntwo\n\nthree', 'zero\n\none\n\ntwo\n\nthree'), [undefined, '001', '002', '003']);
  assert.deepStrictEqual(again('one\n\ntwo\n\nthree', 'three\n\ntwo, but new'), ['003', undefined]);
  assert.deepStrictEqual(again('same\n\nsame', 'same\n\nsame\n\nsame'), ['001', '002', undefined]);
  // prompts with a name by their name, also when the text was changed
  const block = (name, text) => `**IMAGE PROMPT · ${name}**\n\`\`\`\n${text}\n\`\`\`\n\n`;
  assert.deepStrictEqual(again(block('S01', 'one') + block('S02', 'two'), block('S02', 'two, but new') + block('S03', 'one')), ['S02', undefined]);
});

check('a name in plain words after IMAGE PROMPT counts too', () => {
  const names = (md) => P.parseFile(md).prompts.map((p) => P.downloadName(p, 'my reel.md'));
  const block = (label) => `**IMAGE PROMPT${label}**\n\`\`\`\na cat\n\`\`\`\n`;
  assert.deepStrictEqual(names('### Garden\n' + block(' · TREE-HOUSE') + block(' · Pond at night') + block(': `kitchen.png`')), ['TREE-HOUSE', 'Pond at night', 'kitchen']);
  assert.deepStrictEqual(names('### S01\n' + block(' · first frame') + block(' · last frame')), ['S01 first frame', 'S01 last frame']);
  // the same words above several prompts are no name, and "Image prompt A" is only a letter
  assert.deepStrictEqual(names('### Garden\n' + block(' · Google Flow') + '### Kitchen\n' + block(' · Google Flow')), ['Garden', 'Kitchen']);
  assert.deepStrictEqual(names('### S02\n' + block(' A (first frame)') + block(' B (last frame)')), ['S02-A', 'S02-B']);
  // a prompt called "Kitchen" can still use kitchen.png
  assert.deepStrictEqual(P.parseFile('**IMAGE PROMPT · Kitchen**\n```\nLike kitchen.png, but at night.\n```\n').prompts[0].segs.filter((s) => s.ref).map((s) => s.name), ['kitchen.png']);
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
