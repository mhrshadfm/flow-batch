/*
 * Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) · MIT License
 * The panel inside Google Flow, the run loop and the download tab.
 */
(function () {
  'use strict';
  if (window.__flowBatchLoaded) return;
  window.__flowBatchLoaded = true;

  const P = globalThis.FlowBatchParser;
  const F = globalThis.FlowDriver;
  const DL = globalThis.FlowDownload;
  const GM = globalThis.FlowGemini;
  const sleep = F.sleep;

  const LIMIT_RE = /(limit|too many|at a time|concurrent|quota|slow down|try again later|please wait|too quickly)/i;
  const noIcon = (text) => text.replace(/^(error|warning|info)\s+(?=\S)/, '');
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
    refs: true, // attach images that a prompt names by file name
    dlFrom: 'mine', // 'mine' = images made from the prompt files, 'all' = every image in the project
    dlSize: '4k', // 'original' | '2k' | '4k'
    dlType: 'jpg', // 'jpg' | 'png'
    dlThere: 'both', // a file with that name exists: 'both' | 'skip' | 'replace'
    engine: 'flow', // who makes the images: 'flow' = this Flow page, 'gemini' = Google's paid API (gemini.js)
    gModel: Object.keys(GM.MODELS)[0],
    gSize: '1K', // '1K' | '2K' | '4K'
    gRatio: '', // '' = the model decides
    gCount: 1,
    gType: 'jpg', // 'jpg' | 'png'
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
    // media = ids of images the Flow agent made for it (others are found by their prompt text)
    files: [], // { name, mode, open, prompts: [{ id, name, title, segs, status, note, on, made, media }] }
    tab: 'make', // 'make' | 'get'
    settings: { ...DEFAULT_SETTINGS },
    collapsed: false,
    closed: false,
    pos: null, // { x, y } once the panel has been moved
    left: 0, // prompts still to do in this run, shown on the toolbar button
    notThere: new Map(), // names that Flow didn't have in this run
    running: false,
    sending: new Set(), // the files that the current run takes its prompts from
    paused: false,
    stop: false,
    hasKey: false, // is a Gemini key saved? The key itself never comes here
    pictures: null, // folder handle for Gemini mode: characters and reference images
    line: '',
    log: [],
  };

  /** The download tab. */
  const D = {
    images: [], // { id, name, file, key, title, at, w, h, tokens, ups, flow }, in the order shown
    empty: [], // [{ file, names }]: prompts without an image in this project
    total: 0,
    seen: '', // what the list was made from, to notice new images
    chosen: new Set(), // media ids
    result: new Map(), // media id -> { state, note }
    names: new Map(), // media id -> { name, file }: images that weren't saved keep their file name for the next try
    show: 0, // how many are drawn; more with a button
    dir: null, // folder handle
    running: false,
    stop: false,
    left: 0,
  };
  const PAGE = 120;

  // ------------------------------------------------------------ storage

  const KEY = 'flowBatch.v1';
  const OPEN_NEXT = 'flowBatch.openNext'; // set by background.js: open the panel when the page has loaded
  const HAS_KEY = 'flowBatch.geminiKey'; // set by key-store.js: true when a Gemini key is saved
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
  const THIS_TAB = Math.random().toString(36).slice(2);
  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const data = { by: THIS_TAB, files: S.files, settings: S.settings, collapsed: S.collapsed, closed: S.closed, pos: S.pos, tab: S.tab };
      try {
        if (hasChromeStorage()) return void (await chrome.storage.local.set({ [KEY]: data }));
      } catch (e) {}
      try {
        localStorage.setItem(KEY, JSON.stringify(data));
      } catch (e) {}
    }, 400);
  }

  /** Another Flow tab saved its list. Without taking it over, this tab would later write its old ✓ marks back. */
  function takeOver(data) {
    const files = (data.files || []).map((f) => {
      f.prompts.forEach((p) => p.status === 'running' && (p.status = ''));
      const own = S.files.find((o) => o.name === f.name);
      return own ? { ...f, open: own.open } : f;
    });
    if (S.running) {
      // the run here keeps its own files, and the others stay where they are
      for (const f of files) {
        const at = S.files.findIndex((o) => o.name === f.name);
        if (at === -1) S.files.push(f);
        else if (!S.sending.has(S.files[at])) S.files[at] = f;
      }
    } else {
      S.files = files;
      const settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
      if (JSON.stringify(settings) !== JSON.stringify(S.settings)) {
        S.settings = settings;
        renderSettings();
      }
    }
    renderFiles();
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
  .row { display: grid; grid-template-columns: 18px 16px 66px 1fr; gap: 6px; align-items: start; padding: 5px 10px; border-top: 1px solid #2a2b2d; }
  .row input { margin: 2px 0 0; accent-color: #a8c7fa; }
  .row .st { text-align: center; cursor: pointer; border-radius: 4px; }
  .row .st:hover { background: #383a3d; }
  .row .id { color: #c4c7c5; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .row .txt { color: #9aa0a6; font-size: 12px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .row .note { display: block; font-size: 11.5px; }
  .chip { display: inline-block; background: #303d52; color: #c2d7fb; border-radius: 6px; padding: 0 5px; margin-right: 3px; font-size: 11.5px; }
  .chip.unknown { background: #4a3c1d; color: #fdd663; }
  .chip.ref { background: #24402f; color: #a8dab5; }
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
  .pics .two { grid-column: span 2; }
  .pics .help, .pics .bar { grid-column: 1 / -1; color: #9aa0a6; font-size: 12px; }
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
  .tabs { flex: none; display: flex; gap: 4px; padding: 8px 14px 0; }
  .tabs button { flex: 1; border-radius: 8px; background: transparent; border-color: transparent; color: #9aa0a6; }
  .tabs button.on { background: #303d52; color: #c2d7fb; font-weight: 600; }
  .collapsed .tabs { display: none; }
  .view { display: flex; flex-direction: column; gap: 10px; }
  .bar { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .bar .grow { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .shots { max-height: 44vh; overflow: auto; display: flex; flex-direction: column; gap: 8px; }
  .ghead { position: sticky; top: 0; z-index: 1; background: #1e1f20; padding: 2px 0; display: flex; gap: 6px; align-items: center; }
  .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
  .shot { position: relative; display: block; border: 2px solid transparent; border-radius: 10px; padding: 3px; background: #252628; cursor: pointer; min-width: 0; }
  .shot.on { border-color: #a8c7fa; background: #303d52; }
  .shot img { display: block; width: 100%; aspect-ratio: 1; object-fit: cover; border-radius: 7px; background: #131314; }
  .shot input { position: absolute; top: 7px; left: 7px; margin: 0; accent-color: #a8c7fa; }
  .shot .nm { display: block; font-size: 11.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .shot .fact { display: block; font-size: 10.5px; line-height: 1.3; color: #9aa0a6; overflow-wrap: anywhere; }
  .shot .d-done { color: #81c995; } .shot .d-error { color: #f28b82; } .shot .d-skip { color: #fdd663; } .shot .d-upscale, .shot .d-save { color: #a8c7fa; }
  .hidden { display: none !important; }
</style>
<div class="bye hidden" id="bye"></div>
<div class="wrap">
  <header id="head" title="Drag to move">
    <div class="title">Flow Batch<span class="badge" id="badge"></span></div>
    <button class="icon" id="toggle" title="Make small or big">–</button>
    <button class="icon" id="close" title="Close. The Flow Batch button in Chrome's toolbar opens it again">✕</button>
  </header>
  <div class="tabs"><button id="tabMake">Make images</button><button id="tabGet">Download images</button></div>
  <div class="body">
   <div class="view" id="viewMake">
    <div class="drop" id="drop">
      Drop .md or .txt prompt files here<br>
      <button id="browse">Choose files…</button>
      <input type="file" id="file" multiple accept=".md,.markdown,.txt,text/markdown,text/plain" class="hidden">
    </div>
    <div id="files"></div>
    <div class="bar"><label for="engine">Make images with</label>
      <select id="engine" class="grow"><option value="flow">Google Flow</option><option value="gemini">Gemini API (paid)</option></select>
      <button class="small gemOnly" id="gKey" title="Opens a separate page where you save your own key from Google">Gemini key</button></div>
    <div class="pics gemOnly" id="picsGemini">
      <label class="two">Model
        <select id="gModel">${Object.entries(GM.MODELS).map(([id, m]) => `<option value="${id}">${m.label}</option>`).join('')}</select></label>
      <label>File
        <select id="gType"><option value="jpg">JPG</option><option value="png">PNG (no loss)</option></select></label>
      <label>Size
        <select id="gSize"><option>1K</option><option>2K</option><option>4K</option></select></label>
      <label>Shape
        <select id="gRatio"><option value="">automatic</option>${RATIOS.map(([r, n]) => `<option value="${r}">${r} ${n}</option>`).join('')}</select></label>
      <label>Images per prompt
        <input type="number" id="gCount" min="1" max="${MAX_IMAGES}"></label>
      <div class="bar"><button class="small" id="gPictures" title="Gordol.png is @Gordol, and kitchen.png is the image that a prompt calls kitchen.png">Pictures folder…</button><span class="grow" id="gPicturesName"></span></div>
      <div class="bar"><button class="small" id="gSave">Save into…</button><span class="grow" id="gSaveName"></span></div>
      <div class="help" id="gHelp"></div>
    </div>
    <div class="pics flowOnly">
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
          <div class="help">One per line: <b>name <span class="flowOnly">in Flow</span><span class="gemOnly">of the picture</span> = other names in your files</b>. @names in a prompt are matched to these, ignoring capital letters.</div>
        </div>
        <label><input type="checkbox" id="detect"> If a prompt has no @names, add the characters whose names appear in its text</label>
        <label><input type="checkbox" id="refs"> If a prompt names an image file (like kitchen.png), attach that image from <span class="flowOnly">your Flow uploads</span><span class="gemOnly">the pictures folder</span></label>
        <label><span class="flowOnly">If a character or image isn't in Flow:</span><span class="gemOnly">If a picture isn't in the folder:</span>
          <select id="missing"><option value="skip">skip that prompt</option><option value="continue">send it without</option></select></label>
        <label class="flowOnly"><input type="checkbox" id="imageMode"> Switch Flow to Image mode before starting</label>
        <label class="flowOnly">Resolution: <select id="resolution"><option value="">same as Flow</option><option>1k</option><option>2k</option></select> <span class="help">only some models have this</span></label>
        <label class="flowOnly">Wait <input type="number" id="gap" min="0" max="600"> seconds from one send to the next</label>
        <label class="flowOnly">At most <input type="number" id="maxBusy" min="1" max="20"> sends generating at once (agent on: always 1)</label>
        <label>Split files into prompts: <select id="split">
          <option value="auto">automatic</option><option value="image-blocks">IMAGE PROMPT blocks</option>
          <option value="code">code blocks</option><option value="paragraphs">blank line between prompts</option><option value="lines">one prompt per line</option></select></label>
        <div class="controls"><button class="small" id="forget">Clear all ✓ marks</button><button class="small" id="clearAll">Remove all files</button></div>
      </div>
    </details>
   </div>
   <div class="view hidden" id="viewGet">
    <div class="bar">
      <select id="dlFrom" class="grow" aria-label="Which images to show"><option value="mine">Images made from my prompt files</option><option value="all">All images in this project</option></select>
      <button class="small" id="dlFind" title="Look for new images">↻</button>
    </div>
    <div class="bar"><button class="small" id="dlAll">Select all</button><button class="small" id="dlNewest" title="Only the newest image of every prompt">Newest of each</button><button class="small" id="dlNone">None</button><span class="muted grow" id="dlCount"></span></div>
    <div class="shots" id="dlList"></div>
    <div class="pics">
      <label>Size
        <select id="dlSize"><option value="original">original size</option><option value="2k">2K</option><option value="4k">4K</option></select></label>
      <label>File
        <select id="dlType"><option value="jpg">JPG (best)</option><option value="png">PNG (no loss)</option></select></label>
      <label>If the file exists
        <select id="dlThere"><option value="both">keep both</option><option value="skip">skip it</option><option value="replace">replace it</option></select></label>
      <div class="help" id="dlHelp"></div>
    </div>
    <div class="bar"><button class="small" id="dlFolder">Choose folder…</button><span class="grow muted" id="dlFolderName"></span></div>
   </div>
    <div id="confirm" class="confirm hidden"><div id="confirmText"></div><div class="btns"><button id="no">Cancel</button><button class="primary" id="yes">Continue</button></div></div>
    <div class="controls hidden" id="getButtons">
      <button class="primary" id="dlStart">⬇ Download</button>
      <button id="dlStop">■ Stop</button>
    </div>
    <div class="controls" id="makeButtons">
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

  const segments = (p) => P.buildSegments(p, table(), S.settings.detect, S.settings.refs);

  const gemini = () => S.settings.engine === 'gemini';

  function rowHtml(fi, pi, p, known) {
    const f = S.files[fi];
    const segs = segments(p);
    const chips = segs
      .filter((s) => s.t === 'm')
      .map((s) => s.ref ? `<span class="chip ref" title="Reference image: the ${gemini() ? 'file with this name in your pictures folder' : 'upload with this file name in your Flow project'}">📎 ${esc(s.name)}</span>` : `<span class="chip ${known.has(s.name.toLowerCase()) ? '' : 'unknown'}" title="${known.has(s.name.toLowerCase()) ? '' : `Not in your Characters list; it will be looked up in ${gemini() ? 'your pictures folder' : 'Flow'} by this name`}">@${esc(s.name)}</span>`)
      .join('');
    const st = p.status || '';
    return `<div class="row" data-f="${fi}" data-p="${pi}">
      <input type="checkbox" data-act="tick" ${p.on ? 'checked' : ''}>
      <span class="st s-${st}" data-act="mark" title="${esc(st || 'waiting')}. Click to mark it ${st === 'sent' ? 'not sent' : 'sent'}">${ICON[st] || '○'}</span>
      <span class="id" title="${esc(p.title || p.id)}\nImage name: ${esc(P.downloadName(p, f.name))}">${esc(p.id)}</span>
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
    renderGeminiHelp();
    $('badge').textContent = all.length ? `· ${sent}/${all.length}${S.running ? (S.paused ? ' · paused' : ' · running') : ''}` : '';
    toolbarBadge(S.running ? (S.paused ? 'II' : String(S.left || '')) : D.running ? String(D.left || '') : '');
  }

  /** Text on the toolbar button, so you can follow a run with the panel closed. */
  let badgeText = '';
  function toolbarBadge(text) {
    if (text === badgeText) return;
    badgeText = text;
    F.bg({ type: 'fb-badge', text }).catch(() => {});
  }

  function renderControls() {
    $('start').disabled = S.running || D.running;
    $('test').disabled = S.running || D.running;
    $('pause').disabled = !S.running;
    $('stop').disabled = !S.running;
    $('pause').textContent = S.paused ? '▶ Resume' : '⏸ Pause';
    for (const id of ['count', 'countOther', 'ratio', 'agent', 'resolution', 'imageMode']) $(id).disabled = S.running;
    for (const id of ['dlSize', 'dlType', 'dlThere', 'dlFrom', 'dlFind', 'dlFolder', 'dlAll', 'dlNewest', 'dlNone']) $(id).disabled = D.running;
    for (const id of ['engine', 'gModel', 'gSize', 'gRatio', 'gCount', 'gType', 'gPictures', 'gSave']) $(id).disabled = S.running;
    renderDownloadButton();
    renderBadge();
  }

  /** Shows the fields of Flow or of the Gemini API. The other ones keep their values. */
  function renderEngine() {
    const s = S.settings;
    const on = gemini();
    for (const el of shadow.querySelectorAll('.flowOnly')) el.classList.toggle('hidden', on);
    for (const el of shadow.querySelectorAll('.gemOnly')) el.classList.toggle('hidden', !on);
    $('engine').value = s.engine;
    $('test').textContent = on ? 'Check' : 'Test fill';
    $('test').title = on ? 'Look for all pictures and count the cost, without sending anything' : "Put the first ticked prompt into Flow's prompt box without sending it";
    const model = GM.MODELS[s.gModel] || Object.values(GM.MODELS)[0];
    for (const op of $('gSize').options) op.disabled = !model.price[op.value];
    for (const op of $('gRatio').options) op.disabled = !!op.value && !model.ratios.includes(op.value);
    for (const id of ['gModel', 'gSize', 'gRatio', 'gCount', 'gType']) $(id).value = s[id];
    renderGeminiHelp();
  }

  const geminiPrice = () => GM.MODELS[S.settings.gModel].price[S.settings.gSize];
  /** Images still to make for the ticked prompts, and what Google charges for them. */
  function geminiPlan() {
    const list = queue();
    const images = list.reduce((n, it) => n + imagesLeft(it.p, S.settings.gCount), 0);
    return { prompts: list.length, images, cost: GM.dollars(images * geminiPrice()) };
  }

  function renderGeminiHelp() {
    if (!gemini()) return;
    const { prompts, images, cost } = geminiPlan();
    const help = [`${GM.dollars(geminiPrice())} for one image.`];
    if (images) help.push(`${prompts} ticked prompt(s) = ${images} image(s), about ${cost}.`);
    help.push('Google charges your key for this, not your Flow credits.');
    if (!S.hasKey) help.unshift('Press “Gemini key” first to save your own key.');
    $('gHelp').textContent = help.join(' ');
    $('gKey').textContent = S.hasKey ? 'Gemini key ✓' : 'Gemini key';
    $('gPicturesName').textContent = !DL.canPickFolder() ? "This browser can't open folders" : S.pictures ? `“${S.pictures.name}”: characters and reference images` : 'Characters and reference images, by file name';
    $('gSaveName').textContent = $('dlFolderName').textContent;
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
    $('refs').checked = s.refs;
    for (const id of ['dlFrom', 'dlSize', 'dlType', 'dlThere']) $(id).value = s[id];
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
    renderEngine();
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
      $('confirm').scrollIntoView({ block: 'nearest' });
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
      if (S.running && S.files.some((f) => f.name === file.name)) {
        log(`Stop the run before adding ${file.name} again.`, 'warn');
        continue;
      }
      if (!/\.(md|markdown|txt)$/i.test(file.name)) {
        log(`Skipped ${file.name}: only .md and .txt files.`, 'warn');
        continue;
      }
      const text = await file.arrayBuffer();
      const r = P.parseFile(text, S.settings.split);
      if (!r.prompts.length) {
        log(`No prompts found in ${file.name}.`, 'warn');
        continue;
      }
      const old = S.files.find((f) => f.name === file.name);
      const earlier = old ? P.findEarlier(r, old) : [];
      const prompts = r.prompts.map((p, i) => {
        const o = earlier[i] || {};
        p.media = o.media;
        const status = o.status === 'sent' ? 'sent' : '';
        return { ...p, status, note: status === 'sent' ? o.note || '' : '', on: status !== 'sent', made: o.made || 0 };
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
        const shown = s.ref ? s.name : '@' + s.name;
        const r = S.notThere.get(shown) || (await F.addMention(s.name, { allowOther: true, ref: s.ref }));
        if (!r.ok) {
          if (!r.notThere) return { ok: false, retry: true, reason: `${shown}: ${r.reason}` }; // Flow was slow or busy
          S.notThere.set(shown, r); // the next prompts of this run needn't search for it again
          missing.push(shown);
          if (S.settings.missing === 'skip') return { ok: true, missing, added, reason: r.reason };
          if (!quiet) log(`  ${shown}: ${r.reason}; sending without it.`, 'warn');
        } else {
          added.push(r.title);
          if (quiet) continue;
          if (r.kind === 'asset') log(`  ${shown}: no character with that name, so used the asset called "${r.title}".`, 'warn');
          if (r.kind === 'reference') {
            const same = r.title.toLowerCase() === s.name.toLowerCase();
            log(`  Reference image ${s.name} attached${same ? '' : ` (called "${r.title}" in Flow)`}.`);
            if (r.many > 1) log(`  Flow has ${r.many} images called ${r.title}; the first one it lists was used. Give them different names to be sure.`, 'warn');
          }
        }
      } else if (!(await F.insertText(s.text))) {
        return { ok: false, retry: true, reason: "the text didn't go into Flow's prompt box properly" };
      }
    }
    const chk = F.checkPrompt(added, segs.filter((s) => s.t === 'x').map((s) => s.text));
    if (!chk.ok) return { ok: false, retry: true, reason: chk.reason };
    return { ok: true, missing, added };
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
        setStatus(it, 'skipped', `not found in Flow: ${res.missing.join(', ')}`);
        log(`${label}: skipped, ${res.reason}.`, 'warn');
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
        res.added,
        segs.filter((s) => s.t === 'x').map((s) => s.text)
      );
      if (!again.ok) {
        if (attempt < 3) continue;
        return fail(again.reason);
      }

      S.clickedAt = Date.now();
      const before = { pending: F.pendingTiles(), tiles: F.imageTiles(), ids: F.tileIds() };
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
        if (agentRes.made) rememberImages(it.p, before.ids, S.clickedAt);
      } else await sleep(took ? 1500 : 0);

      const msgs = F.toastsSince(S.clickedAt).map((t) => t.text);
      if (agentRes && agentRes.done && !agentRes.made && agentRes.reply) msgs.push(agentRes.reply);
      const refusal = msgs.find(F.isRefusal);
      if (refusal) return fail(refusalText(noIcon(refusal)), true);
      const busyMsg = msgs.find((t) => LIMIT_RE.test(t));
      if (busyMsg && attempt < 4 && !(agentRes && agentRes.made)) {
        log(`${label}: Flow says "${noIcon(busyMsg)}". Waiting 60 s, then trying again.`, 'warn');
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
      if (errMsg) return fail(`Flow says "${noIcon(errMsg)}"`);
      if (took) return 'sent';
      if (attempt < 2) {
        log(`${label}: Flow didn't start making it. Trying once more.`, 'warn');
        continue;
      }
      return fail("Flow didn't take the prompt (the box didn't empty and no new images appeared). Stopping so you can look", true);
    }
  }

  /** Flow doesn't want more prompts now. Don't send the same thing again: stop, and let the user look. */
  const refusalText = (said) => `Flow says "${said}" The run stops here and nothing more is sent. Wait, then make one image by hand in Flow to see if it works again`;

  /** The agent may reword a prompt, so its images are remembered by id for the download tab. */
  function rememberImages(p, idsBefore, since) {
    const isNew = (id) => {
      if (idsBefore.includes(id)) return false;
      const known = F.page('image', { id });
      return !known || known.at * 1000 > since - 5000; // an old one that was only scrolled into view
    };
    const ids = F.tileIds().filter(isNew);
    if (ids.length) p.media = [...new Set([...(p.media || []), ...ids])];
  }

  const madeNote = (p) => (p.made && Number(S.settings.count) ? ` (${p.made} of ${S.settings.count} images sent)` : '');

  async function run(testOnly) {
    if (S.running || D.running) return;
    if (gemini()) return runGemini(testOnly);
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
    S.sending = new Set(items.map((it) => it.f));
    S.stop = false;
    S.paused = false;
    S.left = items.length;
    S.notThere.clear();
    renderControls();
    const { ratio, resolution, imageMode, agent: agentWish } = S.settings;
    const want = Number(S.settings.count) || 0;
    let sent = 0;
    let images = 0;
    let controlling = false;
    let badInARow = 0;
    const startedAt = Date.now();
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
        const segs = segments(it.p);
        if (agent) segs.unshift({ t: 'x', text: agentIntro(Math.min(want || 1, MAX_PER_SEND), ratio) });
        const res = await fillPrompt(segs);
        if (S.stop) setStatus(it, '', '');
        else if (!res.ok) {
          setStatus(it, 'error', res.reason);
          log(`${label}: ${res.reason}`, 'err');
        } else if (res.missing.length && S.settings.missing === 'skip') {
          await F.clearPrompt();
          setStatus(it, 'skipped', `not found in Flow: ${res.missing.join(', ')}`);
          log(`${label}: ${res.reason}.`, 'warn');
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
          const refusal = !S.stop && F.refusalSince(startedAt, images);
          if (refusal) {
            log(`${refusalText(refusal)}. Prompts sent just before this may have made no image.`, 'err');
            S.stop = true;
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
          const segs = segments(it.p);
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

  // ------------------------------------------------------------ Gemini mode

  /** The same prompts, but Google's API makes the images. Nothing is typed or clicked in Flow. checkOnly = send nothing. */
  async function runGemini(checkOnly) {
    const items = queue();
    if (!items.length) return log('Nothing to make: tick some prompts that have no ✓ yet.', 'warn');
    if (!checkOnly && !S.hasKey) return log('There is no Gemini key yet. Press “Gemini key” and save your own key from Google.', 'warn');
    // Chrome only shows its folder questions right after a click, so they come first
    if (!checkOnly && DL.canPickFolder()) {
      if (!D.dir && !(await chooseFolder())) return;
      if (!(await DL.mayWrite(D.dir).catch(() => false))) return log(`Chrome didn't allow saving into “${D.dir.name}”. Press Start again and allow it, or choose another folder.`, 'warn');
    }
    if (items.some((it) => segments(it.p).some((s) => s.t === 'm'))) {
      if (!S.pictures && S.settings.missing === 'skip')
        return log('Some prompts name characters or images. Press “Pictures folder…” and choose the folder that has them, like Gordol.png for @Gordol.', 'warn');
      if (S.pictures && !(await DL.mayWrite(S.pictures, 'read').catch(() => false)))
        return log(`Chrome hasn't allowed reading “${S.pictures.name}” yet. Press ${checkOnly ? 'Check' : 'Start'} once more and allow it.`, 'warn');
    }
    const { gModel: model, gSize: size, gRatio: ratio, gType: type, gCount: want } = S.settings;
    const price = geminiPrice();
    S.running = true;
    S.sending = new Set(items.map((it) => it.f));
    S.stop = false;
    S.paused = false;
    S.left = 0;
    renderControls();
    let result = null;
    let total = 0;
    try {
      setLine('Looking for the pictures…');
      const files = S.pictures ? await GM.readFolder(S.pictures) : [];
      const jobs = [];
      for (const it of items) {
        const label = `${it.f.name} · ${it.p.id}`;
        const left = imagesLeft(it.p, want);
        if (!left) {
          setStatus(it, 'sent', `${it.p.made} images`);
          continue;
        }
        const segs = segments(it.p);
        const { pictures, missing, tooMany } = GM.lookUp(segs, files, table());
        if (missing.length && S.settings.missing === 'skip') {
          setStatus(it, 'skipped', `no picture in the folder: ${missing.join(', ')}`);
          log(`${label}: skipped, “${S.pictures.name}” has no picture for ${missing.join(', ')}.`, 'warn');
          continue;
        }
        if (missing.length) log(`${label}: no picture for ${missing.join(', ')}; it is made without.`, 'warn');
        if (tooMany) log(`${label}: Gemini takes at most 14 pictures, so ${tooMany} are left out.`, 'warn');
        if (checkOnly) setStatus(it, 'filled', pictures.length ? `ready, with ${pictures.map((x) => x.file.name).join(', ')}` : 'ready, without pictures');
        total += left;
        jobs.push({ it, label, left, pictures, busy: 0, number: it.p.made || 0, name: P.downloadName(it.p, it.f.name), text: GM.promptText(segs, P.joinWords) });
      }
      const cost = GM.dollars(total * price);
      const how = `${GM.MODELS[model].label}, ${size}, ${ratio || 'automatic shape'}`;
      if (checkOnly) return log(`Checked: ${jobs.length} of ${items.length} prompt(s) are ready. ${total} image(s) with ${how} would cost about ${cost}. Nothing was sent.`, jobs.length === items.length ? 'ok' : 'warn');
      if (!jobs.length) return;
      if (!(await askConfirm(`${total} image(s) from ${jobs.length} prompt(s) with ${how}. Google charges your key about ${cost}, plus a little for text and reference images (list price of ${GM.PRICE_DATE}). Continue?`)))
        return log('Cancelled. Nothing was sent.', 'warn');
      log(`Starting: ${total} image(s) with ${how}${D.dir ? `, saved into “${D.dir.name}”` : ''}. You can minimize Chrome or use other tabs, but keep this tab open.`, 'ok');

      let made = 0;
      let busy = 0;
      const progress = () => setLine(`${made} of ${total} images made${busy ? ` · ${busy} being made` : ''}`);
      const count = (it) => (want > 1 ? `${it.p.made || 0} of ${want} images made` : '');
      S.left = total;
      renderBadge();
      result = await GM.run(jobs, {
        choice: { model, size, ratio, type },
        dir: D.dir,
        stopped: () => S.stop,
        paused: waitWhilePaused,
        log,
        onWait: (s) => setLine(`Google asked to slow down. Going on in ${s} s`),
        onState(job, state, info) {
          const { it, label } = job;
          if (state === 'busy') {
            busy++;
            job.busy++;
            setStatus(it, 'running', count(it));
          } else if (state === 'saved') {
            made++;
            S.left = Math.max(0, S.left - 1);
            it.p.made = (it.p.made || 0) + 1;
            const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
            if (it.p.made >= want) setStatus(it, 'sent', `${time} · ${want > 1 ? `${it.p.made} images` : info.file}`);
            else setStatus(it, job.error ? 'error' : 'running', [job.error, count(it)].filter(Boolean).join(' · '));
            log(`${label}: saved ${info.file} (${info.real.w}×${info.real.h}).`, 'ok');
            if (info.odd) log(`${label}: ${info.odd}. It was kept, because Google charged for it.`, 'warn');
          } else if (state === 'error') {
            job.error = info.text;
            setStatus(it, 'error', [info.text, count(it)].filter(Boolean).join(' · '));
            log(`${label}: ${info.text}`, 'err');
          } else {
            busy--;
            if (!--job.busy && it.p.status === 'running') setStatus(it, '', it.p.made ? count(it) : '');
          }
          progress();
        },
      });
    } catch (e) {
      log(e.message || String(e), 'err');
    } finally {
      for (const it of items) if (it.p.status === 'running') setStatus(it, '', '');
      S.running = false;
      S.paused = false;
      S.left = 0;
      renderControls();
      setLine('');
      if (result) {
        const end = `${result.images} of ${total} image(s) saved, about ${GM.dollars(result.images * price)} at Google's list price.`;
        if (result.stoppedBy) log(`The run stopped by itself: ${result.stoppedBy}`, 'err');
        log(`Finished. ${end}`, result.images === total ? 'ok' : 'warn');
        setLine(end);
        if (S.closed) toolbarBadge(result.images === total ? '✓' : '!');
      }
      save();
    }
  }

  async function choosePictures() {
    try {
      const dir = await DL.pickFolder('refs');
      if (!dir) return;
      S.pictures = dir;
      renderGeminiHelp();
      const n = (await GM.readFolder(dir)).length;
      log(`Pictures folder: “${dir.name}”, ${n} picture(s).`, n ? 'ok' : 'warn');
    } catch (e) {
      log(`Couldn't use that folder: ${e.message}`, 'err');
    }
  }

  // ------------------------------------------------------------ the download tab

  /** Reads Flow's list of images and finds the prompt behind each one. */
  function findImages() {
    const say = (t) => {
      D.images = [];
      D.empty = [];
      $('dlList').innerHTML = `<div class="help muted">${esc(t)}</div>`;
      renderDownloadButton();
    };
    const mine = S.settings.dlFrom === 'mine';
    const hello = F.page('hello');
    if (!hello) return say('Reload this Flow page once (F5), so that Flow Batch can read the list of images.');
    if (!F.projectId()) return say('Open a Flow project to see its images.');
    if (mine && !S.files.length) return say('Add your prompt file in the "Make images" tab first; the images are matched to its prompts. Or choose "All images in this project" above.');
    const prompts = S.files.flatMap((f, fi) =>
      f.prompts.map((p, pi) => {
        const segs = segments(p);
        return { key: `${fi}:${pi}`, parts: segs.map((s) => s.name || s.text), texts: segs.filter((s) => s.t === 'x').map((s) => s.text), media: p.media };
      })
    );
    const list = F.page('images', { project: F.projectId(), prompts, onlyMatched: mine });
    D.seen = seenNow();
    D.total = list.total;
    if (!list.total) return say('No images found in this project yet. A big project needs a few seconds to load; if nothing appears, press F5.');
    const order = (i) => (i.key == null ? [1e9, 0] : i.key.split(':').map(Number));
    for (const i of list.images) {
      const [fi, pi] = order(i);
      const f = S.files[fi];
      i.file = f ? f.name : '';
      i.name = f ? P.downloadName(f.prompts[pi], f.name) : P.safeFileName(P.stem(i.title.replace(/…/g, '')));
    }
    if (mine)
      list.images.sort((a, b) => {
        const [x, y] = [order(a), order(b)];
        return x[0] - y[0] || x[1] - y[1] || a.at - b.at;
      });
    D.images = list.images;
    const have = new Set(list.images.map((i) => i.key));
    D.empty = mine
      ? S.files.map((f, fi) => ({ file: f.name, names: f.prompts.filter((p, pi) => !have.has(`${fi}:${pi}`)).map((p) => P.downloadName(p, f.name)) }))
      : [];
    D.show = Math.max(D.show, PAGE);
    renderImages();
  }

  const seenNow = () => {
    const h = F.page('hello');
    return h ? `${F.projectId()} ${h.media} ${h.flows}` : '';
  };

  const STATE = { wait: 'waiting', upscale: 'Flow is making it…', save: 'saving…' };

  function shotHtml(i) {
    const r = D.result.get(i.id);
    const on = D.chosen.has(i.id);
    const date = new Date(i.at * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    return `<label class="shot ${on ? 'on' : ''}" data-id="${i.id}" title="${esc(`${i.name}\n${i.title}\n${i.w}×${i.h}, made ${date}`)}">
      <img loading="lazy" alt="" src="${DL.PICTURES}${i.tokens[0]}=s200-rw"><input type="checkbox" ${on ? 'checked' : ''} ${D.running ? 'disabled' : ''}>
      <span class="nm">${esc(i.name)}</span><span class="fact ${r ? 'd-' + r.state : ''}">${esc(r ? r.note || STATE[r.state] || '' : `${i.w}×${i.h}`)}</span></label>`;
  }

  function renderImages() {
    const html = [];
    const drawn = D.images.slice(0, D.show);
    const files = S.settings.dlFrom === 'mine' ? S.files.map((f) => f.name) : [null];
    for (const file of files) {
      const shots = file == null ? drawn : drawn.filter((i) => i.file === file);
      const empty = (D.empty.find((e) => e.file === file) || { names: [] }).names;
      if (!shots.length && !empty.length) continue;
      if (file != null) html.push(`<div class="ghead"><span class="fname">${esc(file)}</span><span class="fmeta">${D.images.filter((i) => i.file === file).length} images</span></div>`);
      html.push(`<div class="grid">${shots.map(shotHtml).join('')}</div>`);
      if (empty.length) html.push(`<div class="help muted">No image in this project for ${empty.length} prompt(s): ${esc(empty.slice(0, 30).join(', '))}${empty.length > 30 ? '…' : ''}</div>`);
    }
    if (D.images.length > D.show) html.push(`<button class="small" id="dlMore">Show ${Math.min(PAGE, D.images.length - D.show)} more (${D.images.length - D.show} left)</button>`);
    $('dlList').innerHTML = html.join('');
    renderDownloadButton();
  }

  function updateShot(id) {
    const el = $('dlList').querySelector(`.shot[data-id="${id}"]`);
    const i = D.images.find((x) => x.id === id);
    if (el && i) el.outerHTML = shotHtml(i);
  }

  const chosenImages = () => D.images.filter((i) => D.chosen.has(i.id));

  function renderDownloadButton() {
    const chosen = chosenImages();
    const size = S.settings.dlSize;
    const make = chosen.filter((i) => !DL.readyVersion(i, size)).length;
    $('dlCount').textContent = D.images.length ? `${chosen.length} of ${D.images.length} selected` : '';
    $('dlStart').textContent = `⬇ Download${chosen.length ? ` ${chosen.length} in ${DL.SIZES[size].label}` : ''}`;
    $('dlStart').disabled = !chosen.length || D.running || S.running;
    $('dlStop').disabled = !D.running;
    const help = [];
    if (make) help.push(`Flow has to make the ${DL.SIZES[size].label} version of ${make} first. It opens one image after another for that, so leave this Flow tab alone meanwhile; you can minimize it.`);
    if (S.settings.dlType === 'png' && size === '4k') help.push('4K PNG files are big: 12 MB or more each.');
    help.push('Every file is opened and its real pixels are counted before it is saved.');
    $('dlHelp').textContent = help.join(' ');
    $('dlFolderName').textContent = !DL.canPickFolder() ? "Chrome's Downloads folder" : D.dir ? `Saving into “${D.dir.name}”` : 'Asked when you press Download';
  }

  async function chooseFolder() {
    try {
      const dir = await DL.pickFolder();
      if (dir) D.dir = dir;
      renderDownloadButton();
      renderGeminiHelp();
      return dir;
    } catch (e) {
      log(`Couldn't use that folder: ${e.message}`, 'err');
      return null;
    }
  }

  async function download() {
    if (S.running || D.running) return;
    const chosen = chosenImages();
    if (!chosen.length) return;
    if (DL.canPickFolder()) {
      if (!D.dir && !(await chooseFolder())) return;
      if (!(await DL.mayWrite(D.dir).catch(() => false))) return log(`Chrome didn't allow saving into “${D.dir.name}”. Press Download again and allow it, or choose another folder.`, 'warn');
    }
    const { dlSize: size, dlType: type, dlThere: ifThere } = S.settings;
    const names = DL.numberNames(
      chosen.map((i) => i.name),
      chosen.map((i) => (D.names.get(i.id) || {}).name === i.name && D.names.get(i.id).file)
    );
    chosen.forEach((i, n) => D.names.set(i.id, { name: i.name, file: names[n] }));
    const items = chosen.map((image, n) => ({ image, name: names[n], id: image.id }));
    const label = DL.SIZES[size].label;
    D.running = true;
    D.stop = false;
    D.left = items.length;
    D.result.clear();
    renderControls();
    renderImages();
    let controlling = false;
    let count = { done: 0, skipped: 0, failed: 0 };
    const progress = () => setLine(`Downloading in ${label}: ${items.length - D.left} of ${items.length}`);
    progress();
    log(`Downloading ${items.length} image(s) in ${label}${D.dir ? ` into “${D.dir.name}”` : ''}.`, 'ok');
    try {
      if (chosen.some((i) => !DL.readyVersion(i, size))) {
        await F.startControl(); // keeps the tab awake in a minimized window
        controlling = true;
      }
      count = await DL.run(items, {
        size,
        type,
        ifThere,
        dir: D.dir,
        stopped: () => D.stop,
        okToPay: (credits, n) => askConfirm(`Flow asks ${credits} credits for every ${label} image: about ${credits * n} credits for ${n}. Continue?`),
        log,
        onState(it, state, note) {
          D.result.set(it.id, { state, note });
          if (state === 'done' || state === 'skip') (D.chosen.delete(it.id), D.names.delete(it.id)); // what stays selected still has to be downloaded
          if (state === 'done' || state === 'skip' || state === 'error') D.left--;
          updateShot(it.id);
          renderBadge();
          progress();
        },
      });
    } catch (e) {
      log(e.message || String(e), 'err');
    } finally {
      if (controlling) await F.stopControl();
      const left = items.length - count.done - count.skipped;
      for (const [id, r] of D.result) if (STATE[r.state]) D.result.delete(id);
      D.running = false;
      D.left = 0;
      renderControls();
      renderImages();
      const text = `${D.stop ? 'Stopped' : 'Download finished'}: ${count.done} of ${items.length} saved${count.done ? `, each one checked to be ${label}` : ''}${count.skipped ? `, ${count.skipped} skipped` : ''}${left ? `. ${left} not saved; they are still selected, so press Download to try them again` : ''}.`;
      log(text, left ? 'warn' : 'ok');
      setLine(text);
      if (S.closed) toolbarBadge(left ? '!' : '✓');
    }
  }

  function showTab(tab) {
    S.tab = tab;
    $('viewMake').classList.toggle('hidden', tab !== 'make');
    $('makeButtons').classList.toggle('hidden', tab !== 'make');
    $('viewGet').classList.toggle('hidden', tab !== 'get');
    $('getButtons').classList.toggle('hidden', tab !== 'get');
    $('tabMake').classList.toggle('on', tab === 'make');
    $('tabGet').classList.toggle('on', tab === 'get');
    if (!S.running && !D.running) setLine('');
    if (tab === 'get' && !D.running) findImages();
  }

  // ------------------------------------------------------------ events

  $('tabMake').onclick = () => (showTab('make'), save());
  $('tabGet').onclick = () => (showTab('get'), save());
  $('dlFind').onclick = findImages;
  $('dlFolder').onclick = chooseFolder;
  $('dlStart').onclick = download;
  $('dlStop').onclick = () => {
    D.stop = true;
    log('Stopping after the files that are being saved…', 'warn');
  };
  const choose = (images) => {
    D.chosen = new Set(images.map((i) => i.id));
    renderImages();
  };
  $('dlAll').onclick = () => choose(D.images);
  $('dlNone').onclick = () => choose([]);
  $('dlNewest').onclick = () => {
    const newest = new Map();
    for (const i of D.images) {
      const k = i.key == null ? i.id : i.key;
      if (!newest.has(k) || newest.get(k).at < i.at) newest.set(k, i);
    }
    choose([...newest.values()]);
  };
  $('dlList').addEventListener('change', (e) => {
    const el = e.target.closest('.shot');
    if (!el) return;
    if (e.target.checked) D.chosen.add(el.dataset.id);
    else D.chosen.delete(el.dataset.id);
    el.classList.toggle('on', e.target.checked);
    renderDownloadButton();
  });
  $('dlList').addEventListener('click', (e) => {
    if (e.target.id !== 'dlMore') return;
    D.show += PAGE;
    renderImages();
  });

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
      if (key === 'chars' || key === 'detect' || key === 'refs') renderFiles();
      if (key === 'dlFrom') findImages();
      if (key === 'dlSize' || key === 'dlType') renderDownloadButton();
      save();
    });
  bindSetting('chars', 'chars', (el) => el.value);
  bindSetting('detect', 'detect', (el) => el.checked);
  bindSetting('refs', 'refs', (el) => el.checked);
  for (const id of ['missing', 'dlFrom', 'dlSize', 'dlType', 'dlThere']) bindSetting(id, id, (el) => el.value);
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
  $('engine').addEventListener('change', () => {
    S.settings.engine = $('engine').value;
    renderEngine();
    renderFiles();
    if (!S.running && !D.running) setLine('');
    save();
  });
  for (const id of ['gModel', 'gSize', 'gRatio', 'gCount', 'gType'])
    $(id).addEventListener('change', () => {
      const s = S.settings;
      s[id] = id === 'gCount' ? Math.max(1, Math.min(MAX_IMAGES, Math.round(Number($(id).value)) || 1)) : $(id).value;
      const model = GM.MODELS[s.gModel];
      if (!model.price[s.gSize]) s.gSize = Object.keys(model.price)[0];
      if (s.gRatio && !model.ratios.includes(s.gRatio)) s.gRatio = '';
      renderEngine();
      save();
    });
  $('gKey').onclick = () => F.bg({ type: 'fb-key-page' }).catch((e) => log(e.message, 'err'));
  $('gPictures').onclick = choosePictures;
  $('gSave').onclick = chooseFolder;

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
    log(gemini() ? 'Stopping. Images that Google is already making are still saved, because they are charged anyway.' : 'Stopping…', 'warn');
  };

  F.watchToasts((t) => {
    if (D.running && /upscal/i.test(t.text)) return; // the download reports every image itself
    log(`Flow says: ${t.say}`, ERROR_RE.test(t.text) || LIMIT_RE.test(t.text) ? 'warn' : '');
  });

  // Cancel was pressed on Chrome's "Flow Batch started debugging this browser" bar.
  try {
    chrome.runtime.onMessage.addListener((msg) => {
      if (!msg) return;
      if (msg.type === 'fb-toggle') return setClosed(!S.closed);
      if (msg.type === 'fb-open') return setClosed(false);
      if (msg.type === 'fb-detached' && D.running) {
        D.stop = true;
        return log("Stopping the download: Chrome's debugging bar was closed.", 'warn');
      }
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
      S.tab = saved.tab === 'get' ? 'get' : 'make';
      if (!GM.MODELS[S.settings.gModel]) S.settings.gModel = DEFAULT_SETTINGS.gModel;
      if (!GM.MODELS[S.settings.gModel].price[S.settings.gSize]) S.settings.gSize = DEFAULT_SETTINGS.gSize;
      S.files.forEach((f) => f.prompts.forEach((p) => p.status === 'running' && (p.status = '')));
    }
    try {
      if ((await chrome.storage.local.get(OPEN_NEXT))[OPEN_NEXT]) {
        await chrome.storage.local.remove(OPEN_NEXT);
        S.closed = S.collapsed = false;
      }
    } catch (e) {}
    try {
      S.hasKey = !!(await chrome.storage.local.get(HAS_KEY))[HAS_KEY];
      chrome.storage.onChanged.addListener((changes) => {
        const list = changes[KEY] && changes[KEY].newValue;
        if (list && list.by !== THIS_TAB) takeOver(list);
        if (!changes[HAS_KEY]) return;
        S.hasKey = !!changes[HAS_KEY].newValue;
        renderGeminiHelp();
      });
    } catch (e) {}
    renderSettings();
    renderFiles();
    renderControls();
    const mount = () => document.body && !document.getElementById(F.HOST_ID) && document.body.appendChild(host);
    mount();
    renderWindow();
    showTab(S.tab);
    D.dir = await DL.lastFolder();
    S.pictures = await DL.lastFolder('refs');
    renderDownloadButton();
    renderGeminiHelp();
    setInterval(() => {
      mount();
      if (S.tab === 'get') {
        if (!D.running && !S.closed && !S.collapsed && D.seen !== seenNow()) findImages(); // new images arrived
        return;
      }
      if (gemini() && !S.running && !D.running) {
        const { prompts, images, cost } = geminiPlan();
        if (S.line === '' || /^(Ready:|Add a prompt|Open a Flow)/.test(S.line)) setLine(prompts ? `Ready: ${prompts} prompt(s) ticked, ${images} image(s), about ${cost}.` : 'Add a prompt file to begin.');
        return;
      }
      if (!S.running && !D.running) setLine(F.onProjectPage() ? (queue().length ? `Ready: ${queue().length} prompt(s) ticked.` : 'Add a prompt file to begin.') : 'Open a Flow project to send prompts.');
    }, 1500);
  })();
})();
