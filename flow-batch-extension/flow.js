/*
 * Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) · MIT License
 * Drives the Google Flow page.
 *
 * Every step here was checked by hand on flow.google.com (December 2026):
 *  - the prompt box is a ProseMirror editor;
 *  - typing "@" opens an asset picker with a "Search assets" box and tabs
 *    (All, Images, Videos, Voices, Characters, Uploads);
 *  - clicking a result inserts a chip (<span class="mention-chip">);
 *  - pasted text goes in after the chips;
 *  - "Settings trigger" opens Image/Video, model and x1–x4, and shows the
 *    credit cost; "Flow agent" is the agent on/off switch;
 *  - "Start generation" sends the prompt, but only for a real (trusted) click:
 *    a script's button.click() is ignored, so the click goes through the
 *    background worker (chrome.debugger);
 *  - after a send the prompt box empties at once and one <flow-pending-tile>
 *    per image appears at the top of the grid, counting up 0–100 %;
 *  - after a chip is added Flow rebuilds the prompt box, so we wait for it to
 *    settle and always look the editor up again;
 *  - with the Flow agent on, the same prompt box talks to the agent. The arrow
 *    becomes a "Stop" button while the agent works, so it takes one prompt at a
 *    time. Its size and number of images are in "Agent settings" > "Image defaults";
 *  - uploaded files keep their file name as title, and the @ picker finds them by it;
 *  - /project/<id>/edit/<workflow id> shows one image; its "Download media" menu
 *    has "2K Upscaled" and "4K Upscaled". The upscaled picture becomes a new
 *    entry in the project's data, which page.js reads.
 */
(function (root) {
  'use strict';

  const HOST_ID = 'flow-batch-host';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const lastWord = (s) => clean(s).split(' ').pop();
  const norm = (s) => clean(s).replace(/^@/, '').normalize('NFC').toLowerCase();

  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function byLabel(label, scope) {
    return [...(scope || document).querySelectorAll(`[aria-label="${label}"]`)].find(visible) || null;
  }

  async function waitFor(fn, timeout, step) {
    const end = Date.now() + (timeout || 5000);
    for (;;) {
      const v = fn();
      if (v) return v;
      if (Date.now() > end) return null;
      await sleep(step || 100);
    }
  }

  // ------------------------------------------------------------ prompt box

  function editor() {
    return (
      [...document.querySelectorAll('.ProseMirror[contenteditable="true"]')].find(
        (e) => visible(e) && !e.closest('#' + HOST_ID)
      ) || null
    );
  }

  function chipCount() {
    const ed = editor();
    return ed ? ed.querySelectorAll('.mention-chip').length : 0;
  }

  function editorIsEmpty() {
    const ed = editor();
    return !!ed && !ed.innerText.trim() && !ed.querySelector('.mention-chip');
  }

  function onProjectPage() {
    return /\/project\//.test(location.pathname) && !/\/edit\//.test(location.pathname) && !!editor();
  }

  async function caretToEnd() {
    const ed = editor();
    if (!ed) return null;
    ed.focus();
    const sel = getSelection();
    sel.selectAllChildren(ed);
    sel.collapseToEnd();
    await sleep(60); // let ProseMirror pick up the new selection
    return ed;
  }

  /**
   * How many pictures are attached above the text. They stay there when the
   * text is deleted by hand, and would go along with the next prompt.
   */
  function attachedPictures() {
    const btn = byLabel('Clear prompt');
    let box = editor();
    if (!btn) return 0;
    while (box && !box.contains(btn)) box = box.parentElement;
    return box ? [...box.querySelectorAll('[aria-label="Ingredient"]')].filter(visible).length : 0;
  }

  async function clearPrompt() {
    if (!editor()) return false;
    const empty = () => editorIsEmpty() && !attachedPictures();
    if (empty()) return true;
    const btn = byLabel('Clear prompt');
    if (btn) {
      btn.click();
      await waitFor(empty, 1500);
    }
    if (!editorIsEmpty()) {
      const ed = editor();
      ed.focus();
      document.execCommand('selectAll');
      document.execCommand('delete');
      await waitFor(editorIsEmpty, 1500);
    }
    await settle(200, 2000);
    return empty();
  }

  /**
   * Waits until no @ picker is open and the prompt box has been the same
   * element for `quiet` ms. Flow swaps the editor out after a chip is added;
   * typing before that lands in the old, detached one and is lost.
   */
  async function settle(quiet, timeout) {
    quiet = quiet || 300;
    const end = Date.now() + (timeout || 4000);
    let last = editor();
    let since = Date.now();
    while (Date.now() < end) {
      await sleep(50);
      const cur = editor();
      if (cur !== last || pickerInput()) {
        last = cur;
        since = Date.now();
      } else if (cur && Date.now() - since >= quiet) return cur;
    }
    return editor();
  }

  /** The start and end of a piece of text, to check it really is in the box. */
  function textMarks(text) {
    const t = clean(text);
    return t ? [t.slice(0, 40), t.slice(-40)] : [];
  }

  function boxHasText(text) {
    const box = clean(editor()?.innerText);
    return textMarks(text).every((m) => box.includes(m));
  }

  async function insertText(text) {
    if (!clean(text)) return true;
    for (let attempt = 1; attempt <= 2; attempt++) {
      await settle();
      const ed = await caretToEnd();
      if (!ed) return false;
      const before = clean(ed.innerText).length;
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      if (await waitFor(() => boxHasText(text), 1500, 50)) return true;
      // Something went in but not the right thing: let the caller start over.
      if (clean(editor()?.innerText).length > before) return false;
    }
    // Pasting does nothing: type it instead.
    await settle();
    await caretToEnd();
    document.execCommand('insertText', false, text);
    return !!(await waitFor(() => boxHasText(text), 2000, 50));
  }

  /** The names on the chips in the prompt box, in order. */
  function chipNames() {
    const ed = editor();
    return ed ? [...ed.querySelectorAll('.mention-chip')].map((c) => norm(c.innerText || c.textContent)) : [];
  }

  const chipIs = (chipText, name) => {
    const n = norm(name);
    return chipText === n || chipText.endsWith(' ' + n) || chipText.startsWith(n + ' ') || shortened(chipText, n) || shortened(n, chipText);
  };

  /** Flow writes long file names as "Characters_presenting…_4K.jpg". */
  function shortened(short, full) {
    const [a, b, more] = short.split('…');
    return b != null && more == null && a.length + b.length >= 8 && full.length >= a.length + b.length && full.startsWith(a) && full.endsWith(b);
  }

  const stem = (name) => norm(name).replace(/\.(png|jpe?g|webp|gif|heic|heif|avif|bmp)$/, '');

  /**
   * Checks the whole prompt box before sending: exactly these chips, in this
   * order, and every piece of text.
   */
  function checkPrompt(names, texts) {
    const chips = chipNames();
    if (chips.length !== names.length)
      return { ok: false, reason: `expected ${names.length} chip(s) in Flow's box, found ${chips.length}` };
    const bad = names.findIndex((n, i) => !chipIs(chips[i], n));
    if (bad >= 0) return { ok: false, reason: `chip ${bad + 1} should be @${names[bad]} but is "${chips[bad]}"` };
    const lost = texts.find((t) => !boxHasText(t));
    if (lost != null) return { ok: false, reason: `part of the text didn't arrive ("${clean(lost).slice(0, 40)}…")` };
    return { ok: true };
  }

  // ------------------------------------------------------------ @ picker

  function pickerInput() {
    return [...document.querySelectorAll('input[aria-label="Search assets"]')].find(visible) || null;
  }

  async function closePicker() {
    const inp = pickerInput();
    if (!inp) return;
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true, cancelable: true }));
    if (await waitFor(() => !pickerInput(), 1000)) return;
    const backdrop = [...document.querySelectorAll('.cdk-overlay-backdrop')].pop();
    if (backdrop) backdrop.click();
    await waitFor(() => !pickerInput(), 1000);
  }

  async function removeTrailingAt() {
    const ed = editor();
    if (!ed) return;
    if (ed.innerText.replace(/\s+$/, '').endsWith('@')) {
      await caretToEnd();
      document.execCommand('delete');
      await sleep(100);
    }
  }

  /**
   * Adds a chip at the end of the prompt and says which one: { ok, kind, title, many }.
   *
   * A character: looks in the Characters tab for an exact name match (so
   * "Gordolak" never picks an image called "Gordol and Gordolak waving"). With
   * allowOther it then tries an exact title match in All (images, uploads…).
   *
   * A reference image (ref): looks in Uploads for that file name, then in All,
   * then for the same name with another ending (kitchen.png / kitchen.jpg).
   */
  async function addMention(name, opts) {
    opts = opts || {};
    await settle();
    const ed = await caretToEnd();
    if (!ed) return { ok: false, reason: 'prompt box not found' };
    const before = chipCount();
    const txt = ed.innerText.replace(/\n$/, '');
    if (txt && !/\s$/.test(txt)) {
      document.execCommand('insertText', false, ' ');
      await sleep(60);
    }
    document.execCommand('insertText', false, '@');
    const inp = await waitFor(pickerInput, 3000);
    if (!inp) {
      await removeTrailingAt();
      return { ok: false, reason: 'the @ picker did not open' };
    }
    const pane = inp.closest('.cdk-overlay-pane') || document;
    const titleOf = (b) => clean((b.querySelector('.asset-title') || b).innerText);
    const exact = (t) => norm(t) === norm(name) || shortened(norm(t), norm(name));
    const sameStem = (t) => stem(t) === stem(name);
    const found = (fits) => {
      const all = [...pane.querySelectorAll('button.asset-item, [role="option"]')].filter((b) => visible(b) && fits(titleOf(b)));
      return all.length ? all : null;
    };
    const openTab = async (label) => {
      const t = [...pane.querySelectorAll('[role="tab"]')].find((x) => lastWord(x.innerText) === label);
      if (!t) return false;
      t.click();
      await sleep(350);
      return true;
    };
    const search = async (text) => {
      if (norm(inp.value) === norm(text)) return;
      inp.focus();
      inp.select();
      document.execCommand('insertText', false, text);
      await sleep(50);
    };
    const look = async (label, text, fits, ms) => {
      await openTab(label);
      await search(text);
      return waitFor(() => found(fits), ms, 150);
    };

    let kind = 'character';
    let items = null;
    if (opts.ref) {
      kind = 'reference';
      items =
        (await look('Uploads', name, exact, 3000)) ||
        (await look('All', name, exact, 3000)) ||
        (await look('All', stem(name), sameStem, 2500));
    } else {
      items = await look('Characters', name, exact, 4000);
      if (!items && opts.allowOther) {
        kind = 'asset';
        items = await look('All', name, (t) => exact(t) || sameStem(t), 4000);
      }
    }
    if (!items) {
      await closePicker();
      await removeTrailingAt();
      return {
        ok: false,
        notThere: true,
        reason: opts.ref ? `no image called "${name}" in this Flow project (upload it there first)` : `no character called "${name}" in Flow`,
      };
    }
    const item = items.find((b) => exact(titleOf(b))) || items[0];
    const title = titleOf(item);
    item.click();
    let added = await waitFor(() => chipCount() > before, 2000);
    if (!added) {
      const addBtn = [...pane.querySelectorAll('button')].find((b) => /add to prompt/i.test(b.innerText));
      if (addBtn) addBtn.click();
      added = await waitFor(() => chipCount() > before, 2000);
    }
    // Flow closes the picker by itself. Pressing Escape here makes Flow
    // rebuild the prompt box, so only do it if the picker is stuck open.
    if (!(await waitFor(() => !pickerInput(), 1500))) await closePicker();
    await settle();
    if (!added) {
      await removeTrailingAt();
      return { ok: false, reason: `couldn't add "${name}"` };
    }
    return { ok: true, kind, title, many: items.length };
  }

  // ------------------------------------------------------------ mode & settings

  const agentSwitch = () => byLabel('Flow agent');
  const agentPanel = () => document.querySelector('flow-agent-panel');
  const agentPanelClose = () => agentPanel() && byLabel('Close', agentPanel());
  const switchIsOn = (sw) => (sw.getAttribute('aria-pressed') || sw.getAttribute('aria-checked')) === 'true';

  /** Is the prompt box talking to the Flow agent? (switch on, or its side panel open) */
  function agentOn() {
    const sw = agentSwitch();
    return sw ? switchIsOn(sw) : !!agentPanelClose();
  }

  /**
   * Turns the Flow agent on or off, or leaves it alone ('keep').
   * Returns whether it is on now, and what was changed.
   */
  async function setAgent(want) {
    if (!agentSwitch() && !agentPanelClose())
      throw new Error("Couldn't find Flow's prompt bar. Open a project and close any open image.");
    if (want === 'keep' || agentOn() === (want === 'on')) return { on: agentOn(), msg: '' };
    if (!agentSwitch()) {
      agentPanelClose().click(); // the switch is hidden while the side panel is open
      await waitFor(agentSwitch, 3000);
    }
    const on = want === 'on';
    const sw = agentSwitch();
    if (sw && switchIsOn(sw) !== on) sw.click();
    if (!(await waitFor(() => agentSwitch() && switchIsOn(agentSwitch()) === on && editor(), 4000)))
      throw new Error(`Couldn't turn the Flow agent ${want}. Do it yourself (the sparkle switch) and try again.`);
    await settle();
    return { on, msg: `turned the Flow agent ${want}` };
  }

  const settingsTrigger = () => byLabel('Settings trigger');
  const settingsPane = () =>
    [...document.querySelectorAll('.cdk-overlay-pane')].find((p) => /Generating will use/i.test(p.innerText)) || null;

  async function openSettings() {
    if (settingsPane()) return settingsPane();
    const t = settingsTrigger();
    if (!t) return null;
    t.click();
    return waitFor(settingsPane, 3000);
  }

  async function closeSettings() {
    if (!settingsPane()) return true;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    if (await waitFor(() => !settingsPane(), 1500)) return true;
    const backdrop = [...document.querySelectorAll('.cdk-overlay-backdrop')].pop();
    if (backdrop) backdrop.click();
    else settingsTrigger()?.click();
    return !!(await waitFor(() => !settingsPane(), 1500));
  }

  const radio = (box, label) => [...box.querySelectorAll('[role="radio"]')].find((r) => lastWord(r.innerText) === label) || null;
  // Long, because a minimized Chrome redraws only about once a second and the
  // agent's settings show the old value again for a moment while Flow saves.
  const CHOICE_WAIT = 7000;
  const isChosen = (el) => !!el && el.getAttribute('aria-checked') === 'true';

  /** Picks a button like "x4", "2k" or "Image". getBox is called again because Flow may redraw it. */
  async function pickRadio(getBox, label) {
    const r = radio(getBox(), label);
    if (!r) return false;
    if (isChosen(r)) return true;
    r.click();
    return !!(await waitFor(() => getBox() && isChosen(radio(getBox(), label)), CHOICE_WAIT));
  }

  /** Picks a size like "9:16" from Flow's "Aspect ratio" menu. */
  async function pickRatio(getBox, ratio) {
    const button = () => getBox() && [...getBox().querySelectorAll('button[aria-label^="Aspect ratio"]')].find(visible);
    const current = () => clean(button()?.getAttribute('aria-label')).replace(/^Aspect ratio:?\s*/i, '');
    if (!button()) return false;
    if (current() === ratio) return true;
    button().click();
    const item = await waitFor(
      () => [...document.querySelectorAll('[role="menuitemradio"]')].find((m) => visible(m) && clean(m.innerText).split(' ').includes(ratio)),
      2500
    );
    if (!item) {
      [...document.querySelectorAll('.cdk-overlay-backdrop')].pop()?.click();
      return false;
    }
    item.click();
    return !!(await waitFor(() => current() === ratio, CHOICE_WAIT));
  }

  /** Sets size, resolution and number of images; the same controls exist in both of Flow's settings. */
  async function applyChoices(getBox, opts) {
    if (opts.ratio && !(await pickRatio(getBox, opts.ratio))) throw new Error(`Couldn't set the size ${opts.ratio} in Flow.`);
    const warnings = [];
    if (opts.resolution && !(await pickRadio(getBox, opts.resolution)))
      warnings.push(`the model chosen in Flow has no ${opts.resolution} option, so its normal resolution is used`);
    if (opts.count && !(await pickRadio(getBox, 'x' + opts.count))) throw new Error(`Couldn't set x${opts.count} in Flow.`);
    return warnings;
  }

  function readPane(pane) {
    const count = [1, 2, 3, 4].find((n) => isChosen(radio(pane, 'x' + n)));
    const credits = Number((pane.innerText.match(/Generating will use\s+(\d+)\s+credit/i) || [])[1]);
    return {
      mode: isChosen(radio(pane, 'Image')) ? 'Image' : isChosen(radio(pane, 'Video')) ? 'Video' : '?',
      perPrompt: count || 1,
      credits: Number.isFinite(credits) ? credits : null,
    };
  }

  /**
   * Agent off: opens Flow's settings, makes the choices in opts
   * ({ imageMode, ratio, resolution, count }), reads back the mode, the number
   * of images and the credit cost, and closes the menu again.
   */
  async function configure(opts) {
    opts = opts || {};
    const pane = await openSettings();
    if (!pane) throw new Error("Couldn't open Flow's settings menu.");
    const box = () => settingsPane();
    try {
      if (opts.imageMode && !(await pickRadio(box, 'Image'))) throw new Error("Couldn't switch Flow to Image mode.");
      const warnings = await applyChoices(box, opts);
      await sleep(300);
      const info = readPane(settingsPane() || pane);
      const ratio = clean(document.querySelector('.cdk-overlay-pane button[aria-label^="Aspect ratio"]')?.getAttribute('aria-label')).split(' ').pop();
      const model = clean(settingsTrigger()?.innerText).replace(/\b([a-z]+_\w+)\b/g, '').replace(/\bx\d\b/, '').replace(/\s+/g, ' ').trim();
      info.summary = [model, ratio, 'x' + info.perPrompt].filter(Boolean).join(' · ');
      info.warnings = warnings;
      return info;
    } finally {
      await closeSettings();
    }
  }

  const imageDefaultsRow = () =>
    agentPanel() && [...agentPanel().querySelectorAll('button')].find((b) => visible(b) && /Image defaults/i.test(b.innerText));

  /** What the "Image defaults" button says now, for example "Nano Banana 3, 16:9, 2 outputs". */
  function agentDefaults() {
    const text = clean(imageDefaultsRow()?.innerText).replace(/^.*Image defaults\s*/i, '').replace(/\s*arrow_\w+$/, '');
    return { text, ratio: (text.match(/\b\d+:\d+\b/) || [''])[0], count: Number((text.match(/(\d+)\s+output/i) || [])[1]) || 0 };
  }

  /**
   * Agent on: the same choices, in "Agent settings" > "Image defaults".
   * After a change Flow shows the new value, falls back to the old one for a
   * second or two while it saves, and then shows the new one for good. So a
   * change only counts once it has stayed for a while.
   */
  async function configureAgent(opts) {
    opts = opts || {};
    const back = () => agentPanel() && byLabel('Back', agentPanel())?.click();
    const asWanted = () => {
      const now = agentDefaults();
      return now.text && (!opts.ratio || now.ratio === opts.ratio) && (!opts.count || now.count === opts.count);
    };
    const open = byLabel('Agent settings');
    if (!open) throw new Error("Couldn't find the Flow agent's settings button.");
    open.click();
    if (!(await waitFor(imageDefaultsRow, 4000))) throw new Error("Couldn't open the Flow agent's settings.");
    let warnings = [];
    let now;
    try {
      await sleep(300);
      if (opts.resolution || !asWanted()) {
        imageDefaultsRow().click();
        if (!(await waitFor(() => agentPanel() && radio(agentPanel(), 'x1'), 4000))) throw new Error("Couldn't open the agent's image defaults.");
        try {
          warnings = await applyChoices(agentPanel, opts);
          await sleep(300);
        } finally {
          back();
          await waitFor(imageDefaultsRow, 3000);
        }
        let since = 0;
        const kept = await waitFor(() => {
          if (!asWanted()) since = 0;
          else if (!since) since = Date.now();
          return since && Date.now() - since > 2000;
        }, 12000);
        if (!kept) throw new Error("Flow didn't keep the agent's new image settings. Try again.");
      }
      now = agentDefaults();
    } finally {
      back();
      // the panel takes over a second to slide away, and its buttons still react until then
      await waitFor(() => editor() && (!agentPanel() || agentPanelClose()), 5000);
      await settle();
    }
    return { mode: 'Image', perPrompt: now.count || 1, credits: null, summary: now.text, warnings };
  }

  // ------------------------------------------------------------ sending

  function generateButton() {
    const b = byLabel('Start generation');
    return b && !b.disabled && b.getAttribute('aria-disabled') !== 'true' ? b : null;
  }

  /** Talks to background.js, which does the real clicks. */
  function bg(msg) {
    return new Promise((resolve, reject) => {
      const gone = () =>
        reject(new Error('Flow Batch was updated or reloaded. Reload this Flow page (F5) and try again.'));
      try {
        if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) return gone();
        chrome.runtime.sendMessage(msg, (res) => {
          const err = chrome.runtime.lastError;
          if (err) return /context invalidated|receiving end/i.test(err.message) ? gone() : reject(new Error(err.message));
          if (!res || !res.ok) return reject(new Error((res && res.error) || 'no answer from the extension'));
          resolve(res);
        });
      } catch (e) {
        if (/context invalidated/i.test(e.message)) gone();
        else reject(e);
      }
    });
  }

  let line = null; // tells background.js when this page is gone
  async function startControl() {
    await bg({ type: 'fb-attach' });
    if (line) return;
    line = chrome.runtime.connect({ name: 'fb-control' });
    line.onDisconnect.addListener(() => (line = null)); // Chrome stops an idle worker; the next run opens a new line
  }
  const stopControl = () => bg({ type: 'fb-detach' }).catch(() => {});

  /** Real mouse click on Flow's arrow button (a script click is ignored). */
  async function clickGenerate() {
    const b = await waitFor(generateButton, 15000, 200);
    if (!b) throw new Error('The generate button stayed greyed out.');
    b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    await sleep(50);
    const r = b.getBoundingClientRect();
    const x = Math.round(r.left + r.width / 2);
    const y = Math.round(r.top + r.height / 2);
    const host = document.getElementById(HOST_ID);
    let top = document.elementFromPoint(x, y);
    let hidden = false;
    if (host && top === host) {
      // our own panel is over the button: hide it for the click
      host.style.visibility = 'hidden';
      hidden = true;
      top = document.elementFromPoint(x, y);
    }
    try {
      if (!top || !(top === b || b.contains(top)))
        throw new Error("Something is covering Flow's generate button. Close any open menu or image and try again.");
      await bg({ type: 'fb-click', x, y });
      await sleep(80);
    } finally {
      if (hidden) host.style.visibility = '';
    }
  }

  /** One per image being made; they sit at the top of the grid while they run. */
  function pendingTiles() {
    const n = document.querySelectorAll('flow-pending-tile').length;
    if (n) return n;
    // fallback: tiles that show a "37%" label
    const tiles = new Set();
    document.querySelectorAll('flow-tile-container *').forEach((el) => {
      if (el.childElementCount === 0 && /^\d{1,3}\s?%$/.test((el.textContent || '').trim()))
        tiles.add(el.closest('flow-tile-container'));
    });
    return tiles.size;
  }

  /** After a click: did Flow take the prompt? (The box empties, new tiles appear.) */
  async function waitForSent(pendingBefore, timeout) {
    return !!(await waitFor(() => editorIsEmpty() || pendingTiles() > pendingBefore, timeout || 8000, 100));
  }

  /** The arrow is a "Stop" button while the agent is working. */
  const agentBusy = () => !!byLabel('Stop');

  /** The agent's latest answer, as far as the page shows it. */
  function agentReply() {
    const card = [...document.querySelectorAll('flow-agent-response-header')].find(visible);
    if (card) return clean(card.innerText).replace(/^spark\s+/, '').replace(/\s+(right_panel_\w+|Use side panel).*$/, '').slice(0, 220);
    // side panel: every answer ends with a row of buttons that starts with thumb_up
    const parts = clean(agentPanel()?.innerText).split('thumb_up');
    return parts.length > 1 ? clean(parts[parts.length - 2]).slice(-220) : '';
  }

  const imageTiles = () => document.querySelectorAll('flow-tile-container').length;

  /**
   * After a send with the agent on: waits until the agent is free again.
   * before = { pending, tiles } from just before the send.
   */
  async function waitForAgent(before, timeout, stopped) {
    const end = Date.now() + timeout;
    let made = false;
    let freeSince = 0;
    await waitFor(agentBusy, 4000);
    while (Date.now() < end) {
      if (pendingTiles() > before.pending || imageTiles() > before.tiles) made = true;
      if (agentBusy()) freeSince = 0;
      else if (!freeSince) freeSince = Date.now();
      else if (Date.now() - freeSince > 1200) return { done: true, made, reply: agentReply() };
      if (stopped()) return { done: false, made, stopped: true, reply: '' };
      await sleep(250);
    }
    return { done: false, made, reply: '' };
  }

  // ------------------------------------------------------------ images: Flow's data and its 2K/4K menu

  /** Asks page.js, which runs in the page itself. The answer comes back at once; null = page.js isn't there. */
  function page(cmd, args) {
    let answer = null;
    const got = (e) => (answer = JSON.parse(e.detail));
    document.addEventListener('flow-batch:answer', got, { once: true });
    document.dispatchEvent(new CustomEvent('flow-batch:ask', { detail: JSON.stringify({ cmd, args: args || {} }) }));
    document.removeEventListener('flow-batch:answer', got);
    if (answer && answer.error) throw new Error(answer.error);
    return answer && answer.data;
  }

  const projectPath = () => (location.pathname.match(/^.*\/project\/[^/]+/) || [''])[0];
  const projectId = () => projectPath().split('/').pop();

  /** The media ids of the images in the grid, as far as Flow has drawn it. */
  const tileIds = () => [...document.querySelectorAll('flow-tile-container [data-media-id]')].map((i) => i.dataset.mediaId);

  /** Opens one image on its own page, by Flow's own address for it. */
  async function openImage(image) {
    const path = `${projectPath()}/edit/${image.flow}`;
    if (location.pathname !== path) page('go', { path });
    const shown = () =>
      [...document.querySelectorAll('img')].some((i) => i.getBoundingClientRect().width > 150 && image.tokens.some((t) => i.src.includes(t)));
    if (!(await waitFor(() => location.pathname === path && byLabel('Download media'), 12000))) throw new Error("couldn't open the image in Flow");
    if (!(await waitFor(shown, 5000))) await sleep(1500); // Flow draws it differently: just give it time
    await sleep(300);
  }

  /** Back to the grid of the project. */
  async function closeImage() {
    if (!/\/edit\//.test(location.pathname)) return;
    page('go', { path: projectPath() });
    await waitFor(onProjectPage, 8000);
  }

  const menuItems = () => [...document.querySelectorAll('[role="menuitem"]')].filter(visible);

  async function closeMenu() {
    if (!menuItems().length) return;
    const backdrop = [...document.querySelectorAll('.cdk-overlay-backdrop')].pop();
    if (backdrop) backdrop.click();
    else document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    await waitFor(() => !menuItems().length, 1500);
  }

  /**
   * On an image's page: "Download media" > "4K Upscaled". okToPay is asked
   * first if Flow shows a price in credits there.
   */
  async function askUpscale(size, okToPay) {
    const label = size.toUpperCase(); // '2K' | '4K'
    await closeMenu();
    byLabel('Download media').click();
    const item = await waitFor(() => menuItems().find((m) => clean(m.innerText).startsWith(label)), 3000);
    if (!item) {
      await closeMenu();
      throw new Error(`Flow has no ${label} choice for this image`);
    }
    if (item.disabled || item.getAttribute('aria-disabled') === 'true') {
      await closeMenu();
      throw new Error(`Flow doesn't allow ${label} for this image on your plan`);
    }
    const credits = Number((clean(item.innerText).match(/(\d+)\s*credit/i) || [])[1]) || 0;
    if (credits && !(await okToPay(credits))) {
      await closeMenu();
      return false;
    }
    item.click();
    await waitFor(() => !menuItems().length, 1500);
    return true;
  }

  // ------------------------------------------------------------ Flow's own messages

  const TOAST_SEL = 'mat-snack-bar-container, .mat-mdc-snack-bar-container, [role="alert"], .mdc-snackbar, [class*="snackbar"], [class*="toast"]';
  const toasts = [];
  let toastTimer = null;
  const seenToasts = new WeakMap(); // element -> its message

  function scanToasts(onToast) {
    document.querySelectorAll(TOAST_SEL).forEach((el) => {
      if (seenToasts.has(el) || !visible(el)) return;
      const text = clean(el.innerText).replace(/\s*\bDismiss$/, '');
      if (!text) return;
      // a message is made of several boxes in each other: count it once
      const outer = seenToasts.get(el.parentElement.closest(TOAST_SEL));
      if (outer && Date.now() - outer.at < 3000 && outer.text.includes(text)) return void seenToasts.set(el, outer);
      // say = without the name of the icon in front
      const t = { at: Date.now(), text, say: text.replace(/^(error|warning|info|check_circle|check|cancel)\s+(?=\S)/, '') };
      seenToasts.set(el, t);
      toasts.push(t);
      if (toasts.length > 200) toasts.shift();
      if (onToast) onToast(t);
    });
  }

  function watchToasts(onToast) {
    const hasToast = (n) => n.nodeType === 1 && (n.matches(TOAST_SEL) || !!n.querySelector(TOAST_SEL));
    const scan = () => {
      toastTimer = null;
      scanToasts(onToast);
    };
    const obs = new MutationObserver((changes) => {
      // a new message soon takes the place of the last one, so read it right away
      if (changes.some((c) => [...c.addedNodes].some(hasToast))) {
        clearTimeout(toastTimer);
        toastTimer = setTimeout(scan, 30);
      } else if (!toastTimer) toastTimer = setTimeout(scan, 400);
    });
    obs.observe(document.body, { childList: true, subtree: true });
    return obs;
  }

  const toastsSince = (t) => toasts.filter((x) => x.at >= t);

  // "We noticed some unusual activity. Note that browser extensions that modify the page may cause issues."
  const isRefusal = (text) => /unusual activity|extensions that modify|suspicious/i.test(text);

  /** Flow's refusal since a moment, from a message or from one of the newest tiles, or ''. */
  function refusalSince(t, newTiles) {
    const toast = toastsSince(t).find((x) => isRefusal(x.text));
    if (toast) return toast.say;
    const tiles = [...document.querySelectorAll('flow-tile-container')].slice(0, newTiles || 0);
    return clean((tiles.map((x) => x.querySelector('flow-error-tile')).find((x) => x && isRefusal(x.innerText)) || {}).innerText || '');
  }

  root.FlowDriver = {
    HOST_ID,
    sleep,
    waitFor,
    editor,
    onProjectPage,
    clearPrompt,
    insertText,
    addMention,
    chipCount,
    checkPrompt,
    setAgent,
    configure,
    configureAgent,
    agentBusy,
    waitForAgent,
    imageTiles,
    tileIds,
    page,
    projectId,
    openImage,
    closeImage,
    askUpscale,
    bg,
    startControl,
    stopControl,
    clickGenerate,
    waitForSent,
    pendingTiles,
    watchToasts,
    toastsSince,
    isRefusal,
    refusalSince,
  };
})(globalThis);
