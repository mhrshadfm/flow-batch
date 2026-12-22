/*
 * Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) · MIT License
 * The panel inside Google Flow, and the run loop.
 */
(function () {
  'use strict';
  if (window.__flowBatchLoaded) return;
  window.__flowBatchLoaded = true;

  const P = globalThis.FlowBatchParser;
  const F = globalThis.FlowDriver;
  const sleep = F.sleep;

  const LIMIT_RE = /(limit|too many|at a time|concurrent|quota|slow down|try again later|please wait|unusual)/i;
  const ERROR_RE = /(fail|error|couldn.?t|could not|unable|policy|violat|blocked|not allowed|isn.?t allowed)/i;

  const DEFAULT_SETTINGS = {
    chars: '',
    detect: true,
    missing: 'skip', // 'skip' | 'continue'
    imageMode: true,
    count: '', // images per prompt: '' = keep Flow's choice, else a number (over 4 = several sends)
    ratio: '', // '' = keep Flow's choice, else '9:16' and so on
    resolution: '', // '' = keep Flow's choice, else '1k' | '2k'
    agent: 'keep', // Flow agent: 'keep' | 'off' | 'on'
    agentOk: false, // said yes once to "the agent doesn't show its cost"
    gap: 10, // seconds from one send to the next
    maxBusy: 3, // prompts generating at once
    split: 'auto',
  };

  const MAX_PER_SEND = 4; // Flow's own limit (x4)
  const MAX_IMAGES = 100; // per prompt
  const RATIOS = [
    ['9:16', 'reels'], ['16:9', 'widescreen'], ['1:1', 'square'], ['4:5', 'social'], ['3:4', 'portrait'], ['4:3', 'TV'],
    ['2:3', 'poster'], ['3:2', 'photo'], ['5:4', 'print'], ['21:9', 'cinematic'], ['4:1', 'panoramic'], ['8:1', 'wide banner'],
    ['1:4', 'tall banner'], ['1:8', 'skyscraper'],
  ];

  const S = {
    // made = images already sent for a prompt that needs several sends
    files: [], // { name, mode, open, prompts: [{ id, title, segs, status, note, on, made }] }
    settings: { ...DEFAULT_SETTINGS },
    collapsed: false,
    closed: false,
    pos: null, // { x, y } once the panel has been moved
    left: 0, // prompts still to do in this run, shown on the toolbar button
    running: false,
    paused: false,
    stop: false,
    line: '',
    log: [],
  };

  // ------------------------------------------------------------ storage

  const KEY = 'flowBatch.v1';
  const OPEN_NEXT = 'flowBatch.openNext'; // set by background.js: open the panel when the page has loaded
  const hasChromeStorage = () => typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  async function load() {
    try {
      if (hasChromeStorage()) return (await chrome.storage.local.get(KEY))[KEY] || null;
    } catch (e) {}
    try {
      return JSON.parse(localStorage.getItem(KEY) || 'null');
    } catch (e) {
      return null;
    }
  }
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const data = { files: S.files, settings: S.settings, collapsed: S.collapsed, closed: S.closed, pos: S.pos };
      try {
        if (hasChromeStorage()) return void (await chrome.storage.local.set({ [KEY]: data }));
      } catch (e) {}
      try {
        localStorage.setItem(KEY, JSON.stringify(data));
      } catch (e) {}
    }, 400);
  }

  // ------------------------------------------------------------ UI

  const host = document.createElement('div');
  host.id = F.HOST_ID;
  const shadow = host.attachShadow({ mode: 'open' });
  for (const ev of ['keydown', 'keyup', 'keypress', 'paste', 'copy', 'cut', 'drop', 'dragover', 'wheel'])
    host.addEventListener(ev, (e) => e.stopPropagation());

  shadow.innerHTML = `
<style>
  :host { all: initial; }
  * { box-sizing: border-box; }
  .wrap { color-scheme: dark; position: fixed; top: 72px; right: 16px; z-index: 2147483000; width: 392px; max-height: calc(100vh - 96px);
    display: flex; flex-direction: column; background: #1e1f20; color: #e3e3e3; border: 1px solid #3c4043; border-radius: 16px;
    box-shadow: 0 12px 40px rgba(0,0,0,.5); font: 13px/1.4 "Google Sans", Roboto, "Segoe UI", system-ui, sans-serif; overflow: hidden; }
  .wrap.collapsed { width: auto; }
  header { display: flex; align-items: center; gap: 8px; padding: 10px 12px 10px 14px; border-bottom: 1px solid #2d2f31; }
  header { cursor: grab; user-select: none; touch-action: none; }
  .dragging header { cursor: grabbing; }
  .collapsed header { border-bottom: 0; }
  header .title { font-weight: 600; font-size: 14px; flex: 1; white-space: nowrap; }
  header .badge { color: #9aa0a6; font-weight: 400; margin-left: 6px; }
  .body { overflow: auto; padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 10px; }
  .collapsed .body { display: none; }
  button { font: inherit; color: inherit; background: #2d2f31; border: 1px solid #44474a; border-radius: 999px; padding: 6px 12px; cursor: pointer; }
  button:hover:not(:disabled) { background: #383a3d; }
  button:disabled { opacity: .45; cursor: default; }
  button.primary { background: #a8c7fa; color: #062e6f; border-color: #a8c7fa; font-weight: 600; }
  button.primary:hover:not(:disabled) { background: #c2d7fb; }
  button.icon { padding: 2px 9px; border-radius: 8px; background: transparent; border-color: transparent; font-size: 16px; line-height: 1; }
  button.small { padding: 2px 8px; font-size: 12px; }
  .drop { border: 1.5px dashed #5f6368; border-radius: 12px; padding: 14px; text-align: center; color: #bdc1c6; }
  .drop.over { border-color: #a8c7fa; background: rgba(168,199,250,.08); color: #e3e3e3; }
  .drop button { margin-top: 6px; }
  .file { border: 1px solid #2d2f31; border-radius: 12px; overflow: hidden; }
  .fhead { display: flex; align-items: center; gap: 6px; padding: 8px 10px; background: #252628; cursor: pointer; }
  .fname { flex: 1; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fmeta { color: #9aa0a6; white-space: nowrap; font-size: 12px; }
  .rows { max-height: 240px; overflow: auto; }
  .row { display: grid; grid-template-columns: 18px 16px 54px 1fr; gap: 6px; align-items: start; padding: 5px 10px; border-top: 1px solid #2a2b2d; }
  .row input { margin: 2px 0 0; accent-color: #a8c7fa; }
  .row .st { text-align: center; cursor: pointer; border-radius: 4px; }
  .row .st:hover { background: #383a3d; }
  .row .id { color: #c4c7c5; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row .txt { color: #9aa0a6; font-size: 12px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .row .note { display: block; font-size: 11.5px; }
  .chip { display: inline-block; background: #303d52; color: #c2d7fb; border-radius: 6px; padding: 0 5px; margin-right: 3px; font-size: 11.5px; }
  .chip.unknown { background: #4a3c1d; color: #fdd663; }
  .s-sent { color: #81c995; } .s-skipped { color: #fdd663; } .s-error { color: #f28b82; } .s-running { color: #a8c7fa; } .s-filled { color: #a8c7fa; }
  details.settings { border: 1px solid #2d2f31; border-radius: 12px; padding: 8px 10px; }
  details.settings summary { cursor: pointer; font-weight: 600; }
  .set { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
  .set label { display: flex; gap: 8px; align-items: center; }
  .set .help { color: #9aa0a6; font-size: 12px; }
  textarea, input[type=number], select { font: inherit; color: #e3e3e3; background: #131314; border: 1px solid #44474a; border-radius: 8px; padding: 6px 8px; }
  textarea { width: 100%; min-height: 64px; resize: vertical; font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
  input[type=number] { width: 64px; }
  .pics { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 8px; }
  .pics label { display: flex; flex-direction: column; gap: 3px; font-size: 12px; color: #9aa0a6; min-width: 0; }
  .pics select, .pics input { width: 100%; font-size: 13px; }
  .pics .help { grid-column: 1 / -1; color: #9aa0a6; font-size: 12px; }
  select:disabled, input:disabled { opacity: .5; }
  .bye { position: fixed; top: 16px; right: 16px; z-index: 2147483000; max-width: 320px; background: #303134; color: #e3e3e3; border: 1px solid #5f6368;
    border-radius: 12px; padding: 10px 14px; font: 13px/1.4 "Google Sans", Roboto, "Segoe UI", system-ui, sans-serif; box-shadow: 0 8px 24px rgba(0,0,0,.5); }
  .controls { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .line { color: #c4c7c5; min-height: 18px; }
  .confirm { border: 1px solid #fdd663; background: #2b2712; border-radius: 12px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
  .confirm .btns { display: flex; gap: 6px; justify-content: flex-end; }
  .log { background: #131314; border-radius: 10px; padding: 8px; max-height: 150px; overflow: auto; font: 11.5px/1.45 ui-monospace, Consolas, monospace; white-space: pre-wrap; color: #bdc1c6; }
  .log .warn { color: #fdd663; } .log .err { color: #f28b82; } .log .ok { color: #81c995; }
  footer { flex: none; padding: 8px 14px; border-top: 1px solid #2d2f31; color: #9aa0a6; font-size: 12px; text-align: center; }
  footer a { color: #a8c7fa; font-weight: 600; text-decoration: none; }
  footer a:hover { text-decoration: underline; }
  .collapsed footer { display: none; }
  .muted { color: #9aa0a6; }
  .hidden { display: none !important; }
</style>
<div class="bye hidden" id="bye"></div>
<div class="wrap">
  <header id="head" title="Drag to move">
    <div class="title">Flow Batch<span class="badge" id="badge"></span></div>
    <button class="icon" id="toggle" title="Make small or big">–</button>
    <button class="icon" id="close" title="Close. The Flow Batch button in Chrome's toolbar opens it again">✕</button>
  </header>
  <div class="body">
    <div class="drop" id="drop">
      Drop .md or .txt prompt files here<br>
      <button id="browse">Choose files…</button>
      <input type="file" id="file" multiple accept=".md,.markdown,.txt,text/markdown,text/plain" class="hidden">
    </div>
    <div id="files"></div>
    <div class="pics">
      <label>Images per prompt
        <select id="count"><option value="">same as Flow</option><option>1</option><option>2</option><option>3</option><option>4</option><option>8</option><option>12</option><option>16</option><option value="other">other number…</option></select>
        <input type="number" id="countOther" class="hidden" min="1" max="${MAX_IMAGES}" aria-label="Number of images per prompt"></label>
      <label>Size
        <select id="ratio"><option value="">same as Flow</option>${RATIOS.map(([r, n]) => `<option value="${r}">${r} ${n}</option>`).join('')}</select></label>
      <label>Flow agent
        <select id="agent"><option value="keep">as it is now</option><option value="off">turn off (faster)</option><option value="on">turn on</option></select></label>
      <div class="help" id="picsHelp"></div>
    </div>
    <details class="settings" id="settingsBox">
      <summary>Settings</summary>
      <div class="set">
        <div>
          <div>Characters</div>
          <textarea id="chars" spellcheck="false" placeholder="Luna = luna, لونا&#10;Max = max, maxi"></textarea>
          <div class="help">One per line: <b>name in Flow = other names in your files</b>. @names in a prompt are matched to these, ignoring capital letters.</div>
        </div>
        <label><input type="checkbox" id="detect"> If a prompt has no @names, add the characters whose names appear in its text</label>
        <label>If a character isn't in Flow:
          <select id="missing"><option value="skip">skip that prompt</option><option value="continue">send it without the character</option></select></label>
        <label><input type="checkbox" id="imageMode"> Switch Flow to Image mode before starting</label>
        <label>Resolution: <select id="resolution"><option value="">same as Flow</option><option>1k</option><option>2k</option></select> <span class="help">only some models have this</span></label>
        <label>Wait <input type="number" id="gap" min="0" max="600"> seconds from one send to the next</label>
        <label>At most <input type="number" id="maxBusy" min="1" max="20"> sends generating at once (agent on: always 1)</label>
        <label>Split files into prompts: <select id="split">
          <option value="auto">automatic</option><option value="image-blocks">IMAGE PROMPT blocks</option>
          <option value="code">code blocks</option><option value="paragraphs">blank line between prompts</option><option value="lines">one prompt per line</option></select></label>
        <div class="controls"><button class="small" id="forget">Clear all ✓ marks</button><button class="small" id="clearAll">Remove all files</button></div>
      </div>
    </details>
    <div id="confirm" class="confirm hidden"><div id="confirmText"></div><div class="btns"><button id="no">Cancel</button><button class="primary" id="yes">Continue</button></div></div>
    <div class="controls">
      <button id="test" title="Put the first ticked prompt into Flow's prompt box without sending it">Test fill</button>
      <button class="primary" id="start">▶ Start</button>
      <button id="pause">⏸ Pause</button>
      <button id="stop">■ Stop</button>
    </div>
    <div class="line" id="line"></div>
    <div class="log" id="log"></div>
  </div>
  <footer>Made by <a id="author" href="https://github.com/mhrshadfm" target="_blank" rel="noopener">@mhrshadfm</a></footer>
</div>`;

  const $ = (id) => shadow.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const ICON = { '': '○', running: '◐', sent: '✓', skipped: '⚠', error: '✕', filled: '✎' };

  function table() {
    return P.parseCharacterTable(S.settings.chars);
  }

  function knownNames() {
    return new Set(table().map((c) => c.flowName.toLowerCase()));
  }

  function rowHtml(fi, pi, p, known) {
    const segs = P.buildSegments(p, table(), S.settings.detect);
    const chips = segs
      .filter((s) => s.t === 'm')
      .map((s) => `<span class="chip ${known.has(s.name.toLowerCase()) ? '' : 'unknown'}" title="${known.has(s.name.toLowerCase()) ? '' : 'Not in your Characters list; it will be looked up in Flow by this name'}">@${esc(s.name)}</span>`)
      .join('');
    const st = p.status || '';
    return `<div class="row" data-f="${fi}" data-p="${pi}">
      <input type="checkbox" data-act="tick" ${p.on ? 'checked' : ''}>
      <span class="st s-${st}" data-act="mark" title="${esc(st || 'waiting')}. Click to mark it ${st === 'sent' ? 'not sent' : 'sent'}">${ICON[st] || '○'}</span>
      <span class="id" title="${esc(p.title || p.id)}">${esc(p.id)}</span>
      <span><span class="txt">${chips}${esc(P.promptPreview(segs, 140))}</span>${p.note ? `<span class="note s-${st}">${esc(p.note)}</span>` : ''}</span>
    </div>`;
  }

  function renderFiles() {
    const known = knownNames();
    $('files').innerHTML = S.files
      .map((f, fi) => {
        const sent = f.prompts.filter((p) => p.status === 'sent').length;
        const ticked = f.prompts.filter((p) => p.on).length;
        return `<div class="file" data-f="${fi}">
        <div class="fhead" data-act="openFile">
          <span>${f.open ? '▾' : '▸'}</span>
          <span class="fname" title="${esc(f.name)}">${esc(f.name)}</span>
          <span class="fmeta">${f.prompts.length} prompts · ${ticked} ticked${sent ? ` · ✓${sent}` : ''}</span>
          <button class="small" data-act="all" title="Tick all prompts not sent yet">all</button>
          <button class="small" data-act="none">none</button>
          <button class="small" data-act="remove" title="Remove this file from the list">✕</button>
        </div>
        ${f.open ? `<div class="rows">${f.prompts.map((p, pi) => rowHtml(fi, pi, p, known)).join('')}</div>` : ''}
      </div>`;
      })
      .join('');
    renderBadge();
  }

  function updateRow(fi, pi) {
    const f = S.files[fi];
    const el = $('files').querySelector(`.row[data-f="${fi}"][data-p="${pi}"]`);
    if (el && f) el.outerHTML = rowHtml(fi, pi, f.prompts[pi], knownNames());
    const meta = $('files').querySelector(`.file[data-f="${fi}"] .fmeta`);
    if (meta && f) {
      const sent = f.prompts.filter((p) => p.status === 'sent').length;
      meta.textContent = `${f.prompts.length} prompts · ${f.prompts.filter((p) => p.on).length} ticked${sent ? ` · ✓${sent}` : ''}`;
    }
    renderBadge();
  }

  function renderBadge() {
    const all = S.files.flatMap((f) => f.prompts);
    const sent = all.filter((p) => p.status === 'sent').length;
    $('badge').textContent = all.length ? `· ${sent}/${all.length}${S.running ? (S.paused ? ' · paused' : ' · running') : ''}` : '';
    toolbarBadge(S.running ? (S.paused ? 'II' : String(S.left || '')) : '');
  }

  /** Text on the toolbar button, so you can follow a run with the panel closed. */
  let badgeText = '';
  function toolbarBadge(text) {
    if (text === badgeText) return;
    badgeText = text;
    F.bg({ type: 'fb-badge', text }).catch(() => {});
  }

  function renderControls() {
    $('start').disabled = S.running;
    $('test').disabled = S.running;
    $('pause').disabled = !S.running;
    $('stop').disabled = !S.running;
    $('pause').textContent = S.paused ? '▶ Resume' : '⏸ Pause';
    for (const id of ['count', 'countOther', 'ratio', 'agent', 'resolution', 'imageMode']) $(id).disabled = S.running;
    renderBadge();
  }

  function renderPicsHelp() {
    const n = Number(S.settings.count) || 0;
    const parts = [];
    if (n > MAX_PER_SEND) parts.push(`Flow makes at most 4 at a time, so each prompt is sent ${chunks(n).length} times (${chunks(n).join(' + ')}).`);
    if (S.settings.agent === 'on') parts.push('The agent takes one prompt at a time and may change your wording a little.');
    $('picsHelp').textContent = parts.join(' ');
  }

  function renderSettings() {
    const s = S.settings;
    $('chars').value = s.chars;
    $('detect').checked = s.detect;
    $('missing').value = s.missing;
    $('imageMode').checked = s.imageMode;
    const listed = [...$('count').options].some((op) => op.value === s.count);
    $('count').value = listed ? s.count : 'other';
    $('countOther').value = listed ? '' : s.count;
    $('countOther').classList.toggle('hidden', listed);
    $('ratio').value = s.ratio;
    $('agent').value = s.agent;
    $('resolution').value = s.resolution;
    $('gap').value = s.gap;
    $('maxBusy').value = s.maxBusy;
    $('split').value = s.split;
    renderPicsHelp();
  }

  function setLine(t) {
    S.line = t;
    $('line').textContent = t;
  }

  function log(msg, cls) {
    const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    S.log.push({ t, msg, cls: cls || '' });
    if (S.log.length > 300) S.log.shift();
    const box = $('log');
    const div = document.createElement('div');
    if (cls) div.className = cls;
    div.textContent = `${t}  ${msg}`;
    box.appendChild(div);
    while (box.childNodes.length > 300) box.removeChild(box.firstChild);
    box.scrollTop = box.scrollHeight;
  }

  function askConfirm(text) {
    return new Promise((resolve) => {
      $('confirmText').textContent = text;
      $('confirm').classList.remove('hidden');
      const done = (v) => {
        $('confirm').classList.add('hidden');
        $('yes').onclick = $('no').onclick = null;
        resolve(v);
      };
      $('yes').onclick = () => done(true);
      $('no').onclick = () => done(false);
    });
  }

  // ------------------------------------------------------------ files

  async function addFiles(fileList) {
    for (const file of fileList) {
      if (!/\.(md|markdown|txt)$/i.test(file.name)) {
        log(`Skipped ${file.name}: only .md and .txt files.`, 'warn');
        continue;
      }
      const text = await file.text();
      const r = P.parseFile(text, S.settings.split);
      if (!r.prompts.length) {
        log(`No prompts found in ${file.name}.`, 'warn');
        continue;
      }
      const old = S.files.find((f) => f.name === file.name);
      const prev = new Map((old ? old.prompts : []).map((p) => [p.id, p]));
      const prompts = r.prompts.map((p) => {
        const o = prev.get(p.id);
        const status = o && o.status === 'sent' ? 'sent' : '';
        return { ...p, status, note: status === 'sent' ? o.note || '' : '', on: status !== 'sent', made: (o && o.made) || 0 };
      });
      const entry = { name: file.name, mode: r.mode, open: S.files.length === 0 && !old, prompts };
      if (old) S.files[S.files.indexOf(old)] = { ...entry, open: old.open };
      else S.files.push(entry);
      const kept = prompts.filter((p) => p.status === 'sent').length;
      log(`Added ${file.name}: ${prompts.length} prompts (${r.mode})${kept ? `, ${kept} already sent before` : ''}.`, 'ok');
    }
    renderFiles();
    save();
  }

  // ------------------------------------------------------------ the run

  function queue() {
    const out = [];
    S.files.forEach((f, fi) => f.prompts.forEach((p, pi) => p.on && p.status !== 'sent' && out.push({ fi, pi, f, p })));
    return out;
  }

  function setStatus(it, status, note) {
    it.p.status = status;
    it.p.note = note || '';
    if (status === 'sent') it.p.on = false;
    updateRow(it.fi, it.pi);
    save();
  }

  async function sleepUnlessStopped(ms, label) {
    const end = Date.now() + ms;
    while (!S.stop && Date.now() < end) {
      if (label) setLine(`${label} ${Math.ceil((end - Date.now()) / 1000)} s`);
      await sleep(Math.min(500, end - Date.now()));
    }
  }

  async function waitWhilePaused() {
    while (S.paused && !S.stop) {
      setLine('Paused.');
      await sleep(300);
    }
  }

  /** Empties Flow's box, adds the chips and text, then checks the whole box. */
  async function fillOnce(segs, quiet) {
    if (!(await F.clearPrompt())) return { ok: false, reason: "couldn't empty Flow's prompt box" };
    const missing = [];
    const added = [];
    for (const s of segs) {
      if (S.stop) return { ok: false, reason: 'stopped' };
      if (s.t === 'm') {
        const r = await F.addMention(s.name, { allowOther: true });
        if (!r.ok) {
          missing.push(s.name);
          if (S.settings.missing === 'skip') return { ok: true, missing, reason: r.reason };
          if (!quiet) log(`  @${s.name}: ${r.reason}; sending without it.`, 'warn');
        } else {
          added.push(s.name);
          if (r.kind !== 'character' && !quiet)
            log(`  @${s.name}: no character with that name, so used the asset called "${s.name}".`, 'warn');
        }
      } else if (!(await F.insertText(s.text))) {
        return { ok: false, retry: true, reason: "the text didn't go into Flow's prompt box properly" };
      }
    }
    const chk = F.checkPrompt(added, segs.filter((s) => s.t === 'x').map((s) => s.text));
    if (!chk.ok) return { ok: false, retry: true, reason: chk.reason };
    return { ok: true, missing };
  }

  async function fillPrompt(segs) {
    let res = await fillOnce(segs);
    for (let i = 0; i < 2 && !res.ok && res.retry && !S.stop; i++) {
      log(`  ${res.reason}. Filling it again.`, 'warn');
      await sleep(800);
      res = await fillOnce(segs, true);
    }
    return res;
  }

  /** Flow shows a "Drop media" cover while something is dragged over the page; a drop on our panel leaves it stuck. */
  function resetFlowDrag() {
    document.body.dispatchEvent(new DragEvent('dragleave', { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }));
  }

  /** 10 images = sends of 4 + 4 + 2 */
  function chunks(n) {
    const out = [];
    for (; n > 0; n -= MAX_PER_SEND) out.push(Math.min(n, MAX_PER_SEND));
    return out;
  }

  /** How many images a prompt still needs; 0 = "same as Flow" (one send, whatever Flow is set to). */
  function imagesLeft(p, want) {
    return want ? Math.max(0, want - (p.made || 0)) : 0;
  }

  /** The agent is a chat, so it has to be told that this is a picture prompt. */
  const agentIntro = (n, ratio) =>
    `Make ${n} image${n === 1 ? '' : 's'}${ratio ? ` in ${ratio}` : ''} from exactly this prompt. Do not change it and do not ask questions: `;

  /**
   * One send: fills the box, waits for room, clicks Generate and checks that
   * Flow took it. Returns 'sent' | 'skipped' | 'error' | 'stopped'.
   */
  async function sendOnce(it, segs, perSend, agent, label, pos) {
    const fail = (reason, stop) => {
      setStatus(it, 'error', reason + madeNote(it.p));
      log(`${label}: ${reason}`, 'err');
      if (stop) S.stop = true;
      return 'error';
    };
    for (let attempt = 1; ; attempt++) {
      setLine(`${pos}  filling ${label}`);
      if (agent) await F.waitFor(() => S.stop || !F.agentBusy(), 10 * 60 * 1000, 500);
      const res = await fillPrompt(segs);
      if (S.stop) return 'stopped';
      if (!res.ok) return fail(res.reason);
      if (res.missing.length && S.settings.missing === 'skip') {
        await F.clearPrompt();
        setStatus(it, 'skipped', `not found in Flow: @${res.missing.join(', @')}`);
        log(`${label}: skipped, @${res.missing.join(', @')} not found in Flow.`, 'warn');
        return 'skipped';
      }

      // wait until Flow has room
      const t0 = Date.now();
      while (!S.stop && !agent) {
        const busy = Math.ceil(F.pendingTiles() / perSend);
        if (busy < S.settings.maxBusy) break;
        if (Date.now() - t0 > 10 * 60 * 1000) {
          log('Flow still looks busy after 10 minutes; sending the next one anyway.', 'warn');
          break;
        }
        setLine(`${pos}  waiting: ${busy} still generating`);
        await sleep(2000);
        await waitWhilePaused();
      }
      await waitWhilePaused();
      if (S.stop) return 'stopped';

      // the prompt box can change while we wait: check it once more
      const again = F.checkPrompt(
        segs.filter((s) => s.t === 'm' && !res.missing.includes(s.name)).map((s) => s.name),
        segs.filter((s) => s.t === 'x').map((s) => s.text)
      );
      if (!again.ok) {
        if (attempt < 3) continue;
        return fail(again.reason);
      }

      S.clickedAt = Date.now();
      const before = { pending: F.pendingTiles(), tiles: F.imageTiles() };
      try {
        await F.clickGenerate();
      } catch (e) {
        return fail(e.message, /reload/i.test(e.message));
      }
      setLine(`${pos}  sending ${label}`);
      const took = await F.waitForSent(before.pending, 8000);
      let agentRes = null;
      if (took && agent) {
        setLine(`${pos}  the agent is working on ${label}`);
        agentRes = await F.waitForAgent(before, 10 * 60 * 1000, () => S.stop);
      } else await sleep(took ? 1500 : 0);

      const msgs = F.toastsSince(S.clickedAt).map((t) => t.text);
      if (agentRes && agentRes.done && !agentRes.made && agentRes.reply) msgs.push(agentRes.reply);
      const busyMsg = msgs.find((t) => LIMIT_RE.test(t));
      if (busyMsg && attempt < 4 && !(agentRes && agentRes.made)) {
        log(`${label}: Flow says "${busyMsg}". Waiting 60 s, then trying again.`, 'warn');
        await sleepUnlessStopped(60000, 'Flow asked to slow down. Retrying in');
        if (S.stop) return 'stopped';
        continue;
      }
      if (agentRes) {
        if (agentRes.made || agentRes.stopped) return 'sent';
        if (!agentRes.done) return fail('the Flow agent was still busy after 10 minutes. Stopping so you can look', true);
        return fail(`the agent made no image. It said: "${agentRes.reply || 'nothing'}"`);
      }
      const errMsg = msgs.find((t) => ERROR_RE.test(t));
      if (errMsg) return fail(`Flow says "${errMsg}"`);
      if (took) return 'sent';
      if (attempt < 2) {
        log(`${label}: Flow didn't start making it. Trying once more.`, 'warn');
        continue;
      }
      return fail("Flow didn't take the prompt (the box didn't empty and no new images appeared). Stopping so you can look", true);
    }
  }

  const madeNote = (p) => (p.made && Number(S.settings.count) ? ` (${p.made} of ${S.settings.count} images sent)` : '');

  async function run(testOnly) {
    if (S.running) return;
    const items = queue();
    if (!items.length) {
      log('Nothing to send: tick some prompts that have no ✓ yet.', 'warn');
      return;
    }
    if (!F.onProjectPage()) {
      log('Open a Flow project first (the grid page with the prompt box at the bottom), and close any open image.', 'err');
      return;
    }
    S.running = true;
    S.stop = false;
    S.paused = false;
    S.left = items.length;
    renderControls();
    const { ratio, resolution, imageMode, agent: agentWish } = S.settings;
    const want = Number(S.settings.count) || 0;
    let sent = 0;
    let images = 0;
    let controlling = false;
    let badInARow = 0;
    try {
      if (!testOnly) {
        // first, so that everything after it also works in a minimized window
        setLine('Getting ready…');
        await F.startControl();
        controlling = true;
        await sleep(200);
        if (document.hidden) log("Chrome didn't let this tab stay awake. If the run gets stuck, keep the Flow window open.", 'warn');
      }
      const { on: agent, msg } = await F.setAgent(agentWish);
      if (msg) log(`Flow: ${msg}.`);

      if (testOnly) {
        const it = items[0];
        const label = `${it.f.name} · ${it.p.id}`;
        setStatus(it, 'running');
        setLine(`Test: filling ${label}`);
        const segs = P.buildSegments(it.p, table(), S.settings.detect);
        if (agent) segs.unshift({ t: 'x', text: agentIntro(Math.min(want || 1, MAX_PER_SEND), ratio) });
        const res = await fillPrompt(segs);
        if (S.stop) setStatus(it, '', '');
        else if (!res.ok) {
          setStatus(it, 'error', res.reason);
          log(`${label}: ${res.reason}`, 'err');
        } else if (res.missing.length && S.settings.missing === 'skip') {
          await F.clearPrompt();
          setStatus(it, 'skipped', `not found in Flow: @${res.missing.join(', @')}`);
          log(`${label}: @${res.missing.join(', @')} not found in Flow.`, 'warn');
        } else {
          setStatus(it, 'filled', 'filled into Flow and checked, not sent');
          log(`${label}: filled into Flow's prompt box and checked. Look at it, then press Start to send everything.`, 'ok');
        }
        return;
      }

      setLine('Checking Flow settings…');
      const configure = agent ? F.configureAgent : F.configure;
      let info = await configure({ imageMode, ratio, resolution, count: want ? Math.min(want, MAX_PER_SEND) : 0 });
      info.warnings.forEach((w) => log(`Flow: ${w}.`, 'warn'));
      const total = items.reduce((n, it) => n + (want ? imagesLeft(it.p, want) : info.perPrompt), 0);
      if (agent) {
        log(`The Flow agent is on, set to: ${info.summary}.`);
        if (!S.settings.agentOk) {
          if (!(await askConfirm(`The Flow agent doesn't say beforehand how many credits an image costs. It is set to: ${info.summary}. Send ${items.length} prompt(s) through it, about ${total} images? (Asked only once.)`)))
            return log('Cancelled.', 'warn');
          S.settings.agentOk = true;
          save();
        }
      } else {
        const cost = info.credits == null ? null : Math.round((info.credits / info.perPrompt) * total);
        log(`Flow is set to: ${info.mode} · ${info.summary} · ${info.credits == null ? 'unknown' : info.credits} credits per send.`);
        if (info.mode !== 'Image') {
          if (!(await askConfirm(`Flow is in ${info.mode} mode, so this would make ${info.mode.toLowerCase()}s, not images${cost ? `, for about ${cost} credits` : ''}. Continue anyway?`)))
            return log('Cancelled.', 'warn');
        } else if (cost !== 0) {
          if (!(await askConfirm(`${items.length} prompt(s), ${total} images: ${cost == null ? "Flow doesn't show the cost" : `about ${cost} credits`}. Continue?`)))
            return log('Cancelled.', 'warn');
        }
      }
      log(`Starting: ${items.length} prompt(s), about ${total} images. You can minimize Chrome or use other tabs.`, 'ok');
      let perSend = info.perPrompt;

      prompts: for (let k = 0; k < items.length; k++) {
        const it = items[k];
        const label = `${it.f.name} · ${it.p.id}`;
        S.left = items.length - k;
        if (want && !imagesLeft(it.p, want)) {
          setStatus(it, 'sent', `${it.p.made} images`);
          continue;
        }
        const parts = want ? chunks(imagesLeft(it.p, want)) : [0];
        const already = want ? (it.p.made || 0) : 0;
        let madeNow = 0;
        for (let part = 0; part < parts.length; part++) {
          await waitWhilePaused();
          while (!S.stop && !F.onProjectPage()) {
            log('Flow is not on the project page any more. Paused: go back to the project grid, then press Resume.', 'err');
            S.paused = true;
            renderControls();
            await waitWhilePaused();
          }
          if (S.stop) {
            if (it.p.status === 'running') setStatus(it, '', madeNote(it.p).trim());
            break prompts;
          }

          setStatus(it, 'running', want > MAX_PER_SEND ? `${already + madeNow} of ${want} images sent` : '');
          if (parts[part] && parts[part] !== perSend) {
            info = await configure({ count: parts[part] });
            perSend = info.perPrompt;
          }
          const segs = P.buildSegments(it.p, table(), S.settings.detect);
          if (agent) segs.unshift({ t: 'x', text: agentIntro(perSend, ratio) });
          const pos = `${k + 1}/${items.length}${parts.length > 1 ? ` (part ${part + 1}/${parts.length})` : ''}`;
          const result = await sendOnce(it, segs, perSend, agent, label, pos);
          if (result === 'stopped') {
            setStatus(it, '', madeNote(it.p).trim());
            break prompts;
          }
          if (result !== 'sent') {
            badInARow = result === 'error' ? badInARow + 1 : badInARow;
            if (badInARow >= 3 && !S.stop) {
              log('Three prompts in a row failed. Stopping so you can look at Flow.', 'err');
              S.stop = true;
            }
            break;
          }
          badInARow = 0;
          madeNow += perSend;
          images += perSend;
          it.p.made = already + madeNow;
          const last = part === parts.length - 1;
          if (last) {
            const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            setStatus(it, 'sent', want > MAX_PER_SEND ? `${time} · ${it.p.made} images` : time);
            sent++;
          } else setStatus(it, 'running', `${it.p.made} of ${want} images sent`);
          log(`${label}: sent${parts.length > 1 ? ` (${it.p.made} of ${want} images)` : ''}.`, 'ok');
          if (!S.stop && !(last && k === items.length - 1))
            await sleepUnlessStopped(Math.max(500, S.settings.gap * 1000 - (Date.now() - S.clickedAt)), `${pos}  sent. Next in`);
        }
        if (S.stop) break;
      }
    } catch (e) {
      log(e.message || String(e), 'err');
    } finally {
      for (const it of items) if (it.p.status === 'running') setStatus(it, '', madeNote(it.p).trim());
      if (controlling) await F.stopControl();
      S.running = false;
      S.paused = false;
      S.left = 0;
      renderControls();
      setLine(testOnly ? '' : `Done: ${sent} sent this run.`);
      if (!testOnly) {
        log(`Finished. ${sent} prompt(s), ${images} image(s) sent this run.`, 'ok');
        if (S.closed) toolbarBadge('✓');
      }
      save();
    }
  }

  // ------------------------------------------------------------ events

  const wrap = shadow.querySelector('.wrap');

  function renderWindow() {
    wrap.classList.toggle('hidden', S.closed);
    wrap.classList.toggle('collapsed', S.collapsed);
    $('toggle').textContent = S.collapsed ? '+' : '–';
    place();
  }

  /** Puts the panel where it was dragged to, but never outside the window. */
  function place() {
    if (!S.pos || S.closed) return;
    const fit = (v, size, room) => Math.max(8, Math.min(v, room - size - 8));
    wrap.style.right = 'auto';
    wrap.style.left = fit(S.pos.x, wrap.offsetWidth, innerWidth) + 'px';
    wrap.style.top = fit(S.pos.y, wrap.offsetHeight, innerHeight) + 'px';
  }
  addEventListener('resize', place);
  new ResizeObserver(place).observe(wrap);

  $('head').addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    const box = wrap.getBoundingClientRect();
    const dx = e.clientX - box.left;
    const dy = e.clientY - box.top;
    const head = $('head');
    head.setPointerCapture(e.pointerId);
    wrap.classList.add('dragging');
    const move = (ev) => {
      S.pos = { x: ev.clientX - dx, y: ev.clientY - dy };
      place();
    };
    const end = () => {
      head.removeEventListener('pointermove', move);
      head.removeEventListener('pointerup', end);
      head.removeEventListener('pointercancel', end);
      wrap.classList.remove('dragging');
      if (S.pos) S.pos = { x: wrap.offsetLeft, y: wrap.offsetTop };
      save();
    };
    head.addEventListener('pointermove', move);
    head.addEventListener('pointerup', end);
    head.addEventListener('pointercancel', end);
  });

  let byeTimer = null;
  function setClosed(closed) {
    S.closed = closed;
    if (!closed) S.collapsed = false;
    renderWindow();
    if (!closed && !S.running) toolbarBadge('');
    clearTimeout(byeTimer);
    $('bye').textContent = `${S.running ? 'Still sending your prompts. ' : ''}To open Flow Batch again, click its button in Chrome's toolbar (it may be inside the puzzle-piece menu).`;
    $('bye').classList.toggle('hidden', !closed);
    byeTimer = setTimeout(() => $('bye').classList.add('hidden'), 6000);
    save();
  }

  $('toggle').onclick = () => {
    S.collapsed = !S.collapsed;
    renderWindow();
    save();
  };
  $('close').onclick = () => setClosed(true);
  $('browse').onclick = () => $('file').click();
  $('file').onchange = (e) => {
    addFiles([...e.target.files]);
    e.target.value = '';
  };
  // The whole panel takes dropped files, and Flow's own "Drop media" cover is
  // switched off again afterwards.
  const drop = $('drop');
  const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  for (const ev of ['dragenter', 'dragover'])
    host.addEventListener(ev, (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      drop.classList.add('over');
    });
  host.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget || !host.contains(e.relatedTarget)) drop.classList.remove('over');
  });
  host.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    drop.classList.remove('over');
    addFiles([...e.dataTransfer.files]);
    setTimeout(resetFlowDrag, 50);
  });

  $('files').addEventListener('click', (e) => {
    const actEl = e.target.closest('[data-act]');
    if (!actEl) return;
    const act = actEl.dataset.act;
    const fileEl = e.target.closest('.file');
    const fi = fileEl ? Number(fileEl.dataset.f) : -1;
    const f = S.files[fi];
    if (!f) return;
    if (act === 'tick') {
      const row = e.target.closest('.row');
      const p = f.prompts[Number(row.dataset.p)];
      p.on = e.target.checked;
      updateRow(fi, Number(row.dataset.p));
      save();
      return;
    }
    if (act === 'mark') {
      if (S.running) return log('Stop the run before changing ✓ marks.', 'warn');
      const pi = Number(e.target.closest('.row').dataset.p);
      const p = f.prompts[pi];
      const toSent = p.status !== 'sent';
      p.status = toSent ? 'sent' : '';
      p.note = toSent ? 'marked by hand' : '';
      p.on = !toSent;
      p.made = 0;
      updateRow(fi, pi);
      save();
      return;
    }
    e.stopPropagation();
    if (act === 'openFile') f.open = !f.open;
    else if (act === 'all') f.prompts.forEach((p) => (p.on = p.status !== 'sent'));
    else if (act === 'none') f.prompts.forEach((p) => (p.on = false));
    else if (act === 'remove') {
      if (S.running) return log("Stop the run before removing files.", 'warn');
      S.files.splice(fi, 1);
    }
    renderFiles();
    save();
  });

  const bindSetting = (id, key, read) =>
    $(id).addEventListener('change', () => {
      S.settings[key] = read($(id));
      if (key === 'chars' || key === 'detect') renderFiles();
      save();
    });
  bindSetting('chars', 'chars', (el) => el.value);
  bindSetting('detect', 'detect', (el) => el.checked);
  bindSetting('missing', 'missing', (el) => el.value);
  bindSetting('imageMode', 'imageMode', (el) => el.checked);
  bindSetting('ratio', 'ratio', (el) => el.value);
  bindSetting('agent', 'agent', (el) => el.value);
  bindSetting('resolution', 'resolution', (el) => el.value);
  const countOther = () => String(Math.max(1, Math.min(MAX_IMAGES, Math.round(Number($('countOther').value)) || 5)));
  $('count').addEventListener('change', () => {
    S.settings.count = $('count').value === 'other' ? '5' : $('count').value;
    renderSettings();
    if ($('count').value === 'other') $('countOther').select();
    save();
  });
  $('countOther').addEventListener('change', () => {
    S.settings.count = countOther();
    $('countOther').value = S.settings.count;
    renderPicsHelp();
    save();
  });
  $('agent').addEventListener('change', renderPicsHelp);
  bindSetting('gap', 'gap', (el) => Math.max(0, Math.min(600, Number(el.value) || 0)));
  bindSetting('maxBusy', 'maxBusy', (el) => Math.max(1, Math.min(20, Number(el.value) || 1)));
  bindSetting('split', 'split', (el) => el.value);

  $('forget').onclick = () => {
    if (S.running) return;
    S.files.forEach((f) => f.prompts.forEach((p) => ((p.status = ''), (p.note = ''), (p.on = true), (p.made = 0))));
    renderFiles();
    save();
    log('All ✓ marks cleared; every prompt is ticked again.');
  };
  $('clearAll').onclick = () => {
    if (S.running) return;
    S.files = [];
    renderFiles();
    save();
  };
  $('start').onclick = () => run(false);
  $('test').onclick = () => run(true);
  $('pause').onclick = () => {
    S.paused = !S.paused;
    renderControls();
    log(S.paused ? 'Paused after the current step.' : 'Resumed.');
  };
  $('stop').onclick = () => {
    S.stop = true;
    S.paused = false;
    renderControls();
    log('Stopping…', 'warn');
  };

  F.watchToasts((t) => log(`Flow says: ${t.text}`, ERROR_RE.test(t.text) || LIMIT_RE.test(t.text) ? 'warn' : ''));

  // Cancel was pressed on Chrome's "Flow Batch started debugging this browser" bar.
  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.type === 'fb-toggle') return setClosed(!S.closed);
      if (msg.type === 'fb-open') return setClosed(false);
      if (msg.type !== 'fb-detached' || !S.running) return;
      S.stop = true;
      S.paused = false;
      renderControls();
      log("Stopped: Chrome's debugging bar was closed, so Flow Batch can't press Generate any more.", 'warn');
    });
  } catch (e) {}

  // ------------------------------------------------------------ start up

  (async () => {
    const saved = await load();
    if (saved) {
      S.files = saved.files || [];
      S.settings = { ...DEFAULT_SETTINGS, ...(saved.settings || {}) };
      S.collapsed = !!saved.collapsed;
      S.closed = !!saved.closed;
      S.pos = saved.pos || null;
      S.files.forEach((f) => f.prompts.forEach((p) => p.status === 'running' && (p.status = '')));
    }
    try {
      if ((await chrome.storage.local.get(OPEN_NEXT))[OPEN_NEXT]) {
        await chrome.storage.local.remove(OPEN_NEXT);
        S.closed = S.collapsed = false;
      }
    } catch (e) {}
    renderSettings();
    renderFiles();
    renderControls();
    const mount = () => document.body && !document.getElementById(F.HOST_ID) && document.body.appendChild(host);
    mount();
    renderWindow();
    setInterval(() => {
      mount();
      if (!S.running) setLine(F.onProjectPage() ? (queue().length ? `Ready: ${queue().length} prompt(s) ticked.` : 'Add a prompt file to begin.') : 'Open a Flow project to send prompts.');
    }, 1500);
  })();
})();
