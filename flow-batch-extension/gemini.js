/*
 * Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) · MIT License
 * The optional Gemini mode: Google's paid Gemini API makes the images, with the
 * user's own key. Nothing is typed or clicked in the Flow page.
 *
 * Read in Google's documentation on 28 December 2026:
 *  - POST /v1beta/interactions, { model, input: [text and image parts], response_format };
 *  - the images come back in steps[] of the type "model_output". Images in other
 *    steps are sketches the model made while thinking;
 *  - at most 14 pictures can go along, and a request should stay under 20 MB;
 *  - store: false, or Google keeps the prompts and images.
 */
(function (root) {
  'use strict';

  const RATIOS = ['9:16', '16:9', '1:1', '4:5', '3:4', '4:3', '2:3', '3:2', '5:4', '21:9'];
  const ALL_RATIOS = [...RATIOS, '4:1', '8:1', '1:4', '1:8'];
  const PRICE_DATE = '28 December 2026';
  // price = US dollars for one image, from https://aistudio.google.com/docs/pricing
  const MODELS = {
    'gemini-nano-banana-3': { label: 'Nano Banana 3', price: { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 }, ratios: ALL_RATIOS },
    'gemini-nano-banana-2.1': { label: 'Nano Banana 2.1', price: { '1K': 0.0336, '2K': 0.0504, '4K': 0.113 }, ratios: ALL_RATIOS },
    'gemini-3-pro-image': { label: 'Nano Banana Pro', price: { '1K': 0.134, '2K': 0.134, '4K': 0.24 }, ratios: RATIOS },
    'gemini-3.1-flash-lite-image': { label: 'Nano Banana 2 Lite', price: { '1K': 0.0336 }, ratios: RATIOS },
  };
  const dollars = (n) => '$' + (n < 1 ? n.toFixed(4).replace(/0{1,2}$/, '') : n.toFixed(2));

  const MAX_PICTURES = 14;
  const PER_CHARACTER = 4; // more doesn't help, says Google
  const MB = 1024 * 1024;
  const ALL_PICTURES = 14 * MB; // becomes 19 MB in the request
  const ONE_PICTURE = 2 * MB; // bigger ones are made smaller first
  const AT_ONCE = 3;
  const WAITS = [15, 30, 60, 60, 120, 120, 120, 120]; // seconds after "too many requests"; Google's window is up to 10 minutes

  const low = (s) => String(s).normalize('NFC').toLowerCase();

  // ------------------------------------------------------------ the pictures

  const PICTURE = /\.(png|jpe?g|webp|heic|heif|gif|bmp|avif)$/i;
  const AS_IS = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' };
  const ext = (name) => (/\.([^.]+)$/.exec(name) || ['', ''])[1].toLowerCase();
  const stem = (name) => name.replace(PICTURE, '');

  /** All pictures in a folder and the folders in it: [{ name, folder, handle }]. */
  async function readFolder(dir, depth = 2, folder = '', out = []) {
    for await (const [name, handle] of dir.entries()) {
      if (out.length >= 5000) break;
      if (handle.kind === 'directory') {
        if (depth && !name.startsWith('.')) await readFolder(handle, depth - 1, name, out);
      } else if (PICTURE.test(name)) out.push({ name, folder, handle });
    }
    return out;
  }

  /** Gordol.png before Gordol-2.png before Gordol-10.png */
  const byName = (a, b) => stem(a.name).localeCompare(stem(b.name), undefined, { numeric: true, sensitivity: 'base' });

  /**
   * The pictures for one chip of a prompt.
   *  - an image named by its file name: that file (or the same name with another ending);
   *  - a character: Gordol.png, also Gordol-2.png, Gordol 3.png and Gordol (4).png,
   *    then what is in a folder called Gordol. Its other names count too.
   */
  function picturesFor(chip, files, table) {
    if (chip.ref) {
      const exact = files.filter((f) => low(f.name) === low(chip.name));
      return (exact.length ? exact : files.filter((f) => low(stem(f.name)) === low(stem(chip.name)))).slice(0, 1);
    }
    const person = (table || []).find((c) => low(c.flowName) === low(chip.name));
    const names = [chip.name, ...(person ? person.aliases : [])].map(low);
    const named = (f) => names.some((n) => low(stem(f.name)).startsWith(n) && /^(|[\s_-]+\d{1,2}|\s*\(\d{1,2}\))$/.test(low(stem(f.name)).slice(n.length)));
    const inFolder = (f) => !named(f) && names.includes(low(f.folder));
    return [...files.filter(named).sort(byName), ...files.filter(inFolder).sort(byName)].slice(0, PER_CHARACTER);
  }

  /** At most 14 pictures: the first one of everybody, then the second one, and so on. */
  function share(lists) {
    const out = [];
    const longest = Math.max(0, ...lists.map((l) => l.files.length));
    for (let n = 0; n < longest; n++) for (const l of lists) if (l.files[n] && out.length < MAX_PICTURES) out.push({ chip: l.chip, file: l.files[n], n, of: l.files.length });
    return out.sort((a, b) => lists.findIndex((l) => l.chip === a.chip) - lists.findIndex((l) => l.chip === b.chip) || a.n - b.n);
  }

  /** What a prompt needs from the folder: { pictures, missing: [names], tooMany }. */
  function lookUp(segs, files, table) {
    const lists = [];
    const missing = [];
    for (const s of segs) {
      if (s.t !== 'm' || lists.some((l) => low(l.chip.name) === low(s.name)) || missing.includes(s.ref ? s.name : '@' + s.name)) continue;
      const found = picturesFor(s, files, table);
      if (found.length) lists.push({ chip: s, files: found });
      else missing.push(s.ref ? s.name : '@' + s.name);
    }
    const pictures = share(lists);
    return { pictures, missing, tooMany: lists.reduce((n, l) => n + l.files.length, 0) - pictures.length };
  }

  const base64 = (blob) =>
    new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result.slice(r.result.indexOf(',') + 1));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });

  /** The same picture as a JPG with at most `side` pixels on its long side, on white where it was see-through. */
  async function smaller(blob, side) {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
    const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
    const x = c.getContext('2d');
    x.fillStyle = '#fff';
    x.fillRect(0, 0, c.width, c.height);
    x.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    return c.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  }

  /** Reads the files of one prompt. cache = Map, since a character is in nearly every prompt. */
  async function loadPictures(pictures, cache) {
    const load = async (p, side) => {
      const id = `${p.file.folder}/${p.file.name}/${side}`;
      if (!cache.has(id))
        cache.set(
          id,
          (async () => {
            const file = await p.file.handle.getFile();
            const type = AS_IS[ext(p.file.name)];
            let blob = file;
            let mime = type;
            if (!type || file.size > ONE_PICTURE || side < 2048)
              try {
                blob = await smaller(file, side);
                mime = 'image/jpeg';
              } catch (e) {
                if (!type || (type !== 'image/heic' && type !== 'image/heif')) throw new Error(`${p.file.name} is damaged or not a picture`);
              }
            return { mime, data: await base64(blob), bytes: blob.size };
          })()
        );
      try {
        return await cache.get(id);
      } catch (e) {
        cache.delete(id);
        throw e;
      }
    };
    for (const side of [2048, 1536, 1024]) {
      const all = await Promise.all(pictures.map((p) => load(p, side)));
      if (all.reduce((n, a) => n + a.bytes, 0) <= ALL_PICTURES) return all;
    }
    throw new Error('its pictures are too big together (over 14 MB)');
  }

  // ------------------------------------------------------------ the request

  /** The prompt as plain text, with every chip replaced by its name. */
  function promptText(segs, joinWords) {
    const first = segs.findIndex((s) => s.t === 'x');
    if (first === -1) return segs.map((s) => s.name).join(', ');
    const names = segs.slice(0, first).map((s) => s.name);
    const rest = joinWords(segs.slice(first).map((s) => ({ t: 'x', text: s.t === 'x' ? s.text : s.name })))
      .map((s) => s.text)
      .join('')
      .trim();
    if (!names.length) return rest;
    // "@Luna sits on a bench" is a sentence; "@Luna @Max" above a text is a list
    return /^\p{Ll}/u.test(rest) ? `${names.join(' and ')} ${rest}` : `With ${names.join(' and ')}: ${rest}`;
  }

  /** pictures: from lookUp(), loaded: from loadPictures(), in the same order. */
  function buildBody({ model, size, ratio, type }, text, pictures, loaded) {
    const input = [];
    pictures.forEach((p, i) => {
      const which = p.of > 1 ? ` (picture ${p.n + 1} of ${p.of})` : '';
      input.push({ type: 'text', text: p.chip.ref ? `This is ${p.chip.name}, a reference image:` : `This is the character ${p.chip.name}${which}, always keep this look:` });
      input.push({ type: 'image', mime_type: loaded[i].mime, data: loaded[i].data });
    });
    input.push({ type: 'text', text });
    const format = { type: 'image', mime_type: type === 'png' ? 'image/png' : 'image/jpeg', image_size: size };
    if (ratio) format.aspect_ratio = ratio;
    return { model, store: false, input, response_format: format };
  }

  // ------------------------------------------------------------ the answer

  /** Google's error, in the new form ("code": "safety") or the old one ("status": "INVALID_ARGUMENT"). */
  function readError(json) {
    const j = Array.isArray(json) ? json[0] : json;
    const e = (j && (j.error || (Array.isArray(j.errors) && j.errors[0]))) || {};
    const code = typeof e.code === 'string' ? e.code : e.status || '';
    return { code: String(code).toLowerCase(), message: String(e.message || '').trim() };
  }

  const BLOCKED = /^(safety|recitation|language|prohibited_content|spii|blocklist|content_blocked|image_(safety|prohibited_content|recitation|other))$/;
  const KEY_PAGE = 'Press “Gemini key”';

  /**
   * What to do with an answer. what: 'ok' | 'wait' (too fast) | 'again' (Google's own trouble)
   * | 'prompt' (this prompt can't) | 'stop' (no prompt can).
   */
  function judge(a) {
    const { code: said, message } = readError(a.json);
    const code = a.code || said;
    const quote = message ? ` Google says: “${message.slice(0, 300)}”` : '';
    if (code === 'no_key') return { what: 'stop', text: `there is no Gemini key. ${KEY_PAGE} and save one` };
    if (code === 'gone') return { what: 'stop', text: 'Flow Batch was updated or reloaded. Reload this page (F5) and start again' };
    if (code === 'offline' && a.after < 5000) return { what: 'prompt', text: "Google couldn't be reached. Is the internet connection (or VPN) on?" };
    if (code === 'lost' || code === 'offline' || code === 'timeout')
      return { what: 'prompt', text: 'the connection to Google broke off. Google may have made and charged this image, so it is not asked for again by itself' };
    if (code === 'not_json' || code === 'broken') return { what: 'prompt', text: `Google's answer couldn't be read.${quote}` };
    if (a.status === 401 || code === 'authentication' || /api.?key/i.test(message)) return { what: 'stop', text: `Google doesn't accept the key. ${KEY_PAGE} and check it.${quote}` };
    if (a.status === 402 || code === 'payment_required') return { what: 'stop', text: `your credit at Google is used up. Add credit at aistudio.google.com/billing.${quote}` };
    if (a.status === 429) {
      if (/limit: 0\b|free.?tier|billing/i.test(message)) return { what: 'stop', text: `billing isn't on for this key, and Google makes no free images through the API. Set it up at aistudio.google.com/api-keys.${quote}` };
      if (code === 'quota_exceeded' || /per.?day|daily/i.test(message)) return { what: 'stop', text: `today's limit at Google is reached. It starts again at midnight Pacific time.${quote}` };
      return { what: 'wait', text: message };
    }
    if (a.status === 403 || a.status === 404 || code === 'failed_precondition') return { what: 'stop', text: `Google doesn't allow this for your key.${quote}` };
    if (a.status === 503) return { what: 'wait', text: message };
    if (a.status >= 500) return { what: 'again', text: `Google has a problem of its own (error ${a.status}).${quote}` };
    if (BLOCKED.test(code)) return { what: 'prompt', text: `Google's safety rules blocked this one (${code}). Change the words of the prompt.${quote}` };
    if (a.status !== 200 || said) return { what: 'prompt', text: `Google refused it${code ? ` (${code})` : ''}.${quote}` };
    if ((a.images || []).length) return { what: 'ok' };
    const words = ((a.json && a.json.steps) || [])
      .filter((s) => s.type === 'model_output')
      .flatMap((s) => (s.content || []).filter((c) => c.type === 'text').map((c) => c.text))
      .join(' ')
      .trim();
    return { what: 'prompt', text: `Gemini made no image.${words ? ` It said: “${words.slice(0, 300)}”` : ''}` };
  }

  // ------------------------------------------------------------ the line to background.js

  let port = null;
  let lastId = 0;
  const waiting = new Map(); // id -> { parts, resolve }

  function connect() {
    port = chrome.runtime.connect({ name: 'fb-gemini' });
    port.onMessage.addListener((m) => {
      const w = waiting.get(m.id);
      if (!w) return;
      if (m.part != null) return void (w.parts[m.image] = w.parts[m.image] || []).push(m.part);
      waiting.delete(m.id);
      const kinds = [];
      for (const s of (m.json && m.json.steps) || []) for (const c of s.content || []) if (c.type === 'image' && typeof c.data === 'number') kinds[c.data] = c.mime_type;
      w.resolve({ ...m, images: Object.keys(w.parts).map((n) => ({ mime: kinds[n] || 'image/jpeg', data: w.parts[n].join('') })) });
    });
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      port = null;
      for (const w of waiting.values()) w.resolve({ status: 0, code: 'lost' });
      waiting.clear();
    });
  }

  function ask(body) {
    return new Promise((resolve) => {
      const id = ++lastId;
      try {
        if (!port) connect();
        waiting.set(id, { parts: {}, resolve });
        port.postMessage({ id, body });
      } catch (e) {
        waiting.delete(id);
        resolve({ status: 0, code: 'gone' });
      }
    });
  }

  const toBlob = (image) => fetch(`data:${image.mime};base64,${image.data}`).then((r) => r.blob());

  // ------------------------------------------------------------ the whole job

  /**
   * items: [{ name, text, pictures, left, number }]: left = images to make, number = images it already has.
   * choice: { model, size, ratio, type }.
   * opts: { choice, dir, stopped(), paused() waits while paused, onState(item, state, info), onWait(seconds), log(text, cls) }.
   * state: 'busy' = an image of it is being made, 'idle' = that is over, 'saved' | 'error' = how it went.
   * Returns { images, stoppedBy }.
   */
  async function run(items, opts) {
    const DL = root.FlowDownload;
    const { choice, dir } = opts;
    const jobs = items.flatMap((item) => Array.from({ length: item.left }, () => item));
    const cache = new Map();
    const failed = new Set();
    const total = { images: 0, stoppedBy: '' };
    let next = 0;
    let bad = 0;
    let quietUntil = 0;
    let saving = Promise.resolve();
    const over = () => opts.stopped() || !!total.stoppedBy;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

    async function quiet() {
      while (!over() && Date.now() < quietUntil) {
        opts.onWait(Math.ceil((quietUntil - Date.now()) / 1000));
        await sleep(Math.min(500, Math.max(1, quietUntil - Date.now())));
      }
    }

    /** The image is paid for by now, so it is kept whatever is odd about it. */
    async function keep(item, image) {
      const blob = await toBlob(image);
      const real = await DL.realSize(blob);
      const [w, h] = (choice.ratio || '0:1').split(':').map(Number);
      const odd = DL.sizeProblem(real, { w, h }, choice.size.toLowerCase());
      const n = ++item.number;
      const name = n === 1 ? item.name : `${item.name}-${n}`;
      let file;
      try {
        file = await DL.saveFile(dir, name, blob, 'both');
      } catch (e) {
        if (!dir) throw e;
        file = await DL.saveFile(null, name, blob, 'both');
        total.stoppedBy = `${file} couldn't be saved in “${dir.name}” (${e.message}). It went to Chrome's Downloads folder instead`;
      }
      total.images++;
      opts.onState(item, 'saved', { file, real, odd });
    }

    async function make(item) {
      const fail = (text, stop) => {
        failed.add(item);
        opts.onState(item, 'error', { text });
        if (stop) total.stoppedBy = total.stoppedBy || text;
        else if (++bad >= 3) total.stoppedBy = total.stoppedBy || 'three prompts in a row failed';
      };
      let body;
      try {
        body = buildBody(choice, item.text, item.pictures, await loadPictures(item.pictures, cache));
      } catch (e) {
        return fail(`${e.message}. Nothing was sent`);
      }
      for (let waits = 0, tries = 0; ; ) {
        if (over()) return;
        const answer = await ask(body);
        const { what, text } = judge(answer);
        if (what === 'ok') {
          bad = 0;
          for (const image of answer.images) {
            const mine = saving.then(() => keep(item, image)); // one after another, so that two files never get the same name
            saving = mine.catch(() => {});
            try {
              await mine;
            } catch (e) {
              return fail(`the image arrived but couldn't be saved: ${e.message}`);
            }
          }
          return;
        }
        if (what === 'wait' && waits < WAITS.length) {
          const seconds = Math.max(answer.retryAfter || 0, WAITS[waits++] * api.waitScale);
          if (Date.now() >= quietUntil) opts.log(`Google asks to slow down. Waiting ${Math.ceil(seconds)} s, then going on.`, 'warn');
          quietUntil = Math.max(quietUntil, Date.now() + seconds * 1000);
          await quiet();
          continue;
        }
        if (what === 'again' && tries++ < 2) {
          await sleep(5000 * api.waitScale);
          continue;
        }
        if (what === 'wait') return fail(`Google was still too busy after ${WAITS.length} tries.${text ? ` It says: “${text.slice(0, 300)}”` : ''}`, true);
        return fail(text, what === 'stop');
      }
    }

    async function worker() {
      for (;;) {
        await opts.paused();
        await quiet();
        if (over()) return;
        const item = jobs[next++];
        if (!item) return;
        if (failed.has(item)) continue;
        opts.onState(item, 'busy');
        await make(item);
        opts.onState(item, 'idle');
      }
    }
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, jobs.length) }, worker));
    return total;
  }

  const api = { MODELS, PRICE_DATE, dollars, readFolder, picturesFor, lookUp, promptText, buildBody, readError, judge, run, waitScale: 1 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FlowGemini = api;
})(globalThis);
