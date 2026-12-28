/*
 * Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) · MIT License
 * The page where the user types their own Gemini API key.
 */
(function () {
  'use strict';
  const K = globalThis.FlowBatchKey;
  const G = globalThis.FlowGemini;
  const $ = (id) => document.getElementById(id);

  function say(text, cls) {
    $('say').textContent = text;
    $('say').className = cls || '';
  }

  /** Asks Google about one model. That costs nothing. Returns '' or what is wrong. */
  async function problemWith(key) {
    let r;
    try {
      r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${Object.keys(G.MODELS)[0]}`, {
        headers: { 'x-goog-api-key': key },
        credentials: 'omit',
        cache: 'no-store',
      });
    } catch (e) {
      return "Google couldn't be reached. Is the internet connection (or VPN) working?";
    }
    if (r.ok) return '';
    const answer = G.readError(await r.json().catch(() => null));
    if (r.status === 401 || /api.?key/i.test(answer.message)) return "Google doesn't accept this key. Copy it again, all of it.";
    return `Google says: ${answer.message.split(key).join('…') || 'error ' + r.status}`;
  }

  async function show() {
    const has = !!(await K.get());
    $('check').disabled = $('remove').disabled = !has;
    $('key').placeholder = has ? 'A key is saved. Paste another one to replace it' : 'Paste the key';
    return has;
  }

  async function check(key, good) {
    say('Asking Google…');
    const problem = await problemWith(key);
    if (problem) say(problem, 'err');
    else say(good, 'ok');
    return !problem;
  }
  const NEXT = 'Go back to Flow and choose “Gemini API” in the panel. Whether billing is on shows with the first image.';

  $('form').onsubmit = async (e) => {
    e.preventDefault();
    const key = $('key').value.trim();
    if (!key) return say('Paste a key first.', 'err');
    if (!/^[\x21-\x7e]{20,300}$/.test(key)) return say("That doesn't look like a key: it is one long word without spaces.", 'err');
    $('save').disabled = true;
    try {
      if (!(await check(key, `The key works and is saved. ${NEXT}`))) return void ($('say').textContent += ' The key was not saved.');
      await K.set(key);
      $('key').value = '';
    } catch (err) {
      say(`The key couldn't be saved: ${err.message}`, 'err');
    } finally {
      $('save').disabled = false;
      await show();
    }
  };
  $('check').onclick = async () => check(await K.get(), `The saved key works. ${NEXT}`);
  $('remove').onclick = async () => {
    await K.remove();
    await show();
    say('The key is deleted from this computer. To make it useless everywhere, delete it at Google too.', 'ok');
  };

  $('prices').innerHTML = Object.values(G.MODELS)
    .map((m) => `<tr><td>${m.label}</td>${['1K', '2K', '4K'].map((s) => `<td>${m.price[s] ? G.dollars(m.price[s]) : '–'}</td>`).join('')}</tr>`)
    .join('');
  $('priceDate').textContent = G.PRICE_DATE;
  show().then((has) => has && say('A key is saved.', 'ok'));
})();
