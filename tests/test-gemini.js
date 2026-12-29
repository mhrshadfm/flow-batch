// Flow Batch by @mhrshadfm · MIT License
// Checks for the optional Gemini mode. Run: node tests/test-gemini.js
// Nothing is sent to Google: these are only the parts that need no internet.
const G = require('../flow-batch-extension/gemini.js');
const P = require('../flow-batch-extension/parser.js');

let failed = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `\n     got  ${JSON.stringify(got)}\n     want ${JSON.stringify(want)}`}`);
}

const file = (path) => ({ name: path.split('/').pop(), folder: path.split('/').slice(-2, -1)[0] || '' });
const names = (list) => list.map((f) => (f.folder ? f.folder + '/' : '') + f.name);
const who = (name) => ({ t: 'm', name });
const image = (name) => ({ t: 'm', name, ref: true });
const table = P.parseCharacterTable('Luna = moon, لونا\nMax = maxi');

// ---- finding the pictures
{
  const files = ['Luna.png', 'Lunatic.png', 'luna-2.jpg', 'Luna (3).webp', 'Luna2.png', 'Max/side.png', 'Max/front.png', 'Kitchen.PNG', 'props/red car.jpg', 'لونا.png'].map(file);
  check('a character: its own file, then the numbered ones', names(G.picturesFor(who('Luna'), files, table)).sort(), ['Luna (3).webp', 'Luna.png', 'luna-2.jpg', 'لونا.png'].sort());
  check('Lunatic and Luna2 are not Luna', names(G.picturesFor(who('Luna'), files, [])).filter((n) => /Lunatic|Luna2/.test(n)), []);
  check('a character with its own folder', names(G.picturesFor(who('Max'), files, table)), ['Max/front.png', 'Max/side.png']);
  check('found by one of its other names', names(G.picturesFor(who('Luna'), [file('moon.png')], table)), ['moon.png']);
  check('a reference by its file name, in any letters', names(G.picturesFor(image('kitchen.png'), files, table)), ['Kitchen.PNG']);
  check('the same name with another ending', names(G.picturesFor(image('red car.png'), files, table)), ['props/red car.jpg']);
  check('a character that has no picture', names(G.picturesFor(who('Zoe'), files, table)), []);
  check('at most 4 pictures of one character', G.picturesFor(who('Max'), [1, 2, 3, 4, 5, 6].map((n) => file(`Max/${n}.png`)), table).length, 4);
}
{
  const files = ['Luna.png', 'Luna-2.png', 'kitchen.png'].map(file);
  const r = G.lookUp([who('Luna'), who('Zoe'), { t: 'x', text: 'in ' }, image('kitchen.png'), who('Luna'), image('gone.jpg')], files, table);
  check('everything a prompt needs, each once', [r.pictures.map((p) => p.file.name), r.missing, r.tooMany], [['Luna.png', 'Luna-2.png', 'kitchen.png'], ['@Zoe', 'gone.jpg'], 0]);
  const five = ['A', 'B', 'C', 'D', 'E'];
  const many = G.lookUp(five.map(who), five.flatMap((c) => [1, 2, 3, 4].map((n) => file(`${c}/${n}.png`))), []);
  check('never more than 14 pictures, and everybody gets a share', [many.pictures.length, many.tooMany, five.map((c) => many.pictures.filter((p) => p.chip.name === c).length)], [14, 6, [3, 3, 3, 3, 2]]);
}

// ---- the text that is sent
const text = (md) => {
  const p = P.parseFile(md, 'paragraphs').prompts[0];
  return G.promptText(P.buildSegments(p, table, true, true), P.joinWords);
};
check('a sentence that begins with a character', text('@Luna sits on a bench with @Max, looking up.'), 'Luna sits on a bench with Max, looking up.');
check('a list of characters above the text', text('@Luna @Max\nA quiet garden in the morning.'), 'With Luna and Max: A quiet garden in the morning.');
check('a reference image keeps its place in the sentence', text('An empty room like the one in `kitchen.png`, seen from the door.'), 'An empty room like the one in kitchen.png, seen from the door.');
check('a prompt without names is not changed', text('A red paper boat on calm water.'), 'A red paper boat on calm water.');

// ---- the request
{
  const { pictures } = G.lookUp([who('Luna'), image('kitchen.png')], ['Luna.png', 'kitchen.png'].map(file), table);
  const loaded = [{ mime: 'image/png', data: 'AAA' }, { mime: 'image/jpeg', data: 'BBB' }];
  const body = G.buildBody({ model: 'gemini-nano-banana-3', size: '4K', ratio: '9:16', type: 'jpg' }, 'Hello', pictures, loaded);
  check('the request', body, {
    model: 'gemini-nano-banana-3',
    store: false,
    input: [
      { type: 'text', text: 'This is the character Luna, always keep this look:' },
      { type: 'image', mime_type: 'image/png', data: 'AAA' },
      { type: 'text', text: 'This is kitchen.png, a reference image:' },
      { type: 'image', mime_type: 'image/jpeg', data: 'BBB' },
      { type: 'text', text: 'Hello' },
    ],
    response_format: { type: 'image', mime_type: 'image/jpeg', image_size: '4K', aspect_ratio: '9:16' },
  });
  const free = G.buildBody({ model: 'x', size: '1K', ratio: '', type: 'png' }, 'Hi', [], []).response_format;
  check('automatic shape is left to the model', free, { type: 'image', mime_type: 'image/png', image_size: '1K' });
}

// ---- the answer
{
  const err = (status, code, message) => ({ status, json: { error: { code, message } } });
  const what = (a) => G.judge(a).what;
  check('an image', what({ status: 200, json: { steps: [] }, images: [{}] }), 'ok');
  check('too many requests: wait', what(err(429, 'rate_limit_exceeded', 'Slow down')), 'wait');
  check('overloaded: wait', what(err(503, 'service_unavailable', 'Overloaded')), 'wait');
  check("Google's own trouble: try again", what(err(500, 'api_error', '')), 'again');
  check('the limit of the day: stop', what(err(429, 'quota_exceeded', 'Daily')), 'stop');
  check('no billing: stop', what(err(429, 'RESOURCE_EXHAUSTED', 'Quota exceeded for metric free_tier_requests, limit: 0')), 'stop');
  check('no credit left: stop', what(err(402, 'payment_required', '')), 'stop');
  check('wrong key: stop', what(err(401, 'authentication', '')), 'stop');
  check('wrong key, old kind of error: stop', what({ status: 400, json: [{ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', status: 'INVALID_ARGUMENT' } }] }), 'stop');
  check('no key: stop', what({ status: 0, code: 'no_key' }), 'stop');
  check('blocked by the safety rules: only this prompt', [what(err(400, 'image_safety', 'x')), /safety rules/.test(G.judge(err(400, 'image_safety', 'x')).text)], ['prompt', true]);
  check('blocked, reported inside a normal answer', what({ status: 200, json: { status: 'failed', errors: [{ code: 'prohibited_content', message: 'x' }], steps: [] }, images: [] }), 'prompt');
  check('only words, no image', G.judge({ status: 200, images: [], json: { steps: [{ type: 'model_output', content: [{ type: 'text', text: 'I cannot draw that.' }] }] } }).text, 'Gemini made no image. It said: “I cannot draw that.”');
  check('a broken connection is not asked again by itself, because it may be charged', what({ status: 0, code: 'offline', after: 60000 }), 'prompt');
}

// ---- the key stays in background.js, also when Google repeats it in an error
async function keyIsHidden() {
  const KEY = 'made-up-key-for-this-test';
  const event = () => ({ addListener(f) { this.call = f; } });
  const chrome = {
    runtime: { id: 'me', onMessage: event(), onConnect: event(), getPlatformInfo() {} },
    debugger: { onDetach: event() },
    action: { onClicked: event() },
  };
  const said = `Permission denied: Consumer 'api_key:${KEY}' has been suspended.`;
  const fetch = async () => new Response(JSON.stringify({ error: { code: 403, message: said } }), { status: 403 });
  const world = { chrome, fetch, AbortSignal, setInterval, clearInterval, importScripts() {}, FlowBatchKey: { get: async () => KEY } };
  const source = require('fs').readFileSync(require('path').join(__dirname, '../flow-batch-extension/background.js'), 'utf8');
  require('vm').runInNewContext(source, world);
  const answer = await new Promise((resolve) => {
    const port = { name: 'fb-gemini', sender: { id: 'me' }, onDisconnect: event(), onMessage: event(), postMessage: resolve };
    chrome.runtime.onConnect.call(port);
    port.onMessage.call({ id: 1, body: {} });
  });
  check('an error from Google arrives without the key', [answer.status, answer.json.error.message], [403, "Permission denied: Consumer 'api_key:(your key)' has been suspended."]);
}

// ---- prices
check('prices are shown exactly', [0.0336, 0.0504, 0.113, 0.24, 2.264, 0.2].map(G.dollars), ['$0.0336', '$0.0504', '$0.113', '$0.24', '$2.26', '$0.20']);
check('every model has a 1K price and shapes', Object.values(G.MODELS).every((m) => m.price['1K'] > 0 && m.ratios.length >= 10), true);

keyIsHidden().then(() => {
  console.log(failed ? `\n${failed} check(s) FAILED.` : '\nAll checks passed.');
  process.exit(failed ? 1 : 0);
});
