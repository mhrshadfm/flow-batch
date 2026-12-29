// Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) - MIT License
// Background worker.
// Two jobs that a page script can't do itself, both through Chrome's debugger API:
//  - a real mouse click on Generate (Flow ignores clicks made by scripts);
//  - keeping the Flow tab awake while a run is going. Chrome slows down timers,
//    stops drawing and never delivers clicks in a minimized window or a tab in
//    the background. "Focus emulation" makes Chrome treat the tab as visible.
// While a run is going, Chrome shows a "Flow Batch started debugging this
// browser" bar. Pressing Cancel on it stops the run.
//
// A third job only for the optional Gemini mode: sending the requests to Google's
// Gemini API with the user's own key, so that the key never gets near the Flow page.

importScripts('key-store.js');

const FLOW_URL = 'https://flow.google.com/';
const FLOW_TABS = ['https://flow.google.com/*', 'https://labs.google/fx/*'];
const attached = new Set();

const cmd = (tabId, method, params) => chrome.debugger.sendCommand({ tabId }, method, params || {});

async function attach(tabId) {
  if (attached.has(tabId)) return;
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (e) {
    // Still attached from before this worker restarted? Then it's fine.
    try {
      await cmd(tabId, 'Runtime.evaluate', { expression: '1' });
    } catch (_) {
      throw new Error(
        "Couldn't control the Flow tab (" + ((e && e.message) || e) +
          '). Close DevTools and other automation extensions on this tab, then try again.'
      );
    }
  }
  attached.add(tabId);
  try {
    await cmd(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: true });
  } catch (e) {
    await detach(tabId); // the run doesn't start, so nobody else would
    throw e;
  }
}

async function detach(tabId) {
  attached.delete(tabId);
  // two separate steps, so a problem with the first never leaves the tab attached
  await cmd(tabId, 'Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => {});
  await chrome.debugger.detach({ tabId }).catch(() => {}); // fails only if already detached
}

async function click(tabId, x, y) {
  await attach(tabId);
  const steps = async () => {
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
    await cmd(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
  };
  let timer;
  const tooLong = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Chrome didn't deliver the click on Generate.")), 10000);
  });
  try {
    await Promise.race([steps(), tooLong]);
  } finally {
    clearTimeout(timer);
  }
}

async function badge(tabId, text) {
  await chrome.action.setBadgeBackgroundColor({ tabId, color: '#1a73e8' });
  await chrome.action.setBadgeText({ tabId, text: String(text || '').slice(0, 4) });
}

async function handle(msg, tabId) {
  switch (msg.type) {
    case 'fb-attach':
      return attach(tabId);
    case 'fb-detach':
      return detach(tabId);
    case 'fb-click':
      if (!Number.isFinite(msg.x) || !Number.isFinite(msg.y)) throw new Error('bad click position');
      return click(tabId, msg.x, msg.y);
    case 'fb-badge':
      return badge(tabId, msg.text);
    case 'fb-key-page':
      return chrome.runtime.openOptionsPage();
    default:
      throw new Error('unknown command ' + msg.type);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const tabId = sender.tab && sender.tab.id;
  if (!msg || typeof msg.type !== 'string' || !msg.type.startsWith('fb-') || tabId == null) return;
  handle(msg, tabId).then(
    () => sendResponse({ ok: true }),
    (e) => sendResponse({ ok: false, error: String((e && e.message) || e) })
  );
  return true; // answer later
});

// The panel holds this line open from its first run on. It ends with the page: after F5, or when the
// tab goes to another website, nobody is left to finish the run. Then the tab is let go here.
chrome.runtime.onConnect.addListener((port) => {
  const tabId = port.sender && port.sender.tab && port.sender.tab.id;
  if (port.name !== 'fb-control' || tabId == null) return;
  port.onDisconnect.addListener(() => attached.has(tabId) && detach(tabId));
});

// ---------------------------------------------------------------- Gemini mode

const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const PART = 16 * 1024 * 1024; // Chrome passes on at most 64 MB at once, and a 4K PNG can come close
let asking = 0;
let awake = null;

/** Chrome stops this worker after 30 quiet seconds, and a 4K image can take minutes. Any call to Chrome counts as life. */
function stayAwake(change) {
  asking += change;
  if (asking && !awake) awake = setInterval(() => chrome.runtime.getPlatformInfo(), 20000);
  if (!asking && awake) awake = clearInterval(awake) || null;
}

async function askGemini(body) {
  const key = await FlowBatchKey.get();
  if (!key) return { status: 0, code: 'no_key' };
  const start = Date.now();
  let r;
  try {
    r = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key, 'api-revision': '2026-05-20' },
      body: JSON.stringify(body),
      credentials: 'omit',
      signal: AbortSignal.timeout(10 * 60 * 1000), // Google: 4K "can take several minutes"
    });
    const text = (await r.text()).replaceAll(key, '(your key)'); // some of Google's errors repeat the key, and the panel shows them
    return { status: r.status, retryAfter: Number(r.headers.get('retry-after')) || 0, json: JSON.parse(text) };
  } catch (e) {
    const code = e.name === 'TimeoutError' ? 'timeout' : r && e.name === 'SyntaxError' ? 'not_json' : 'offline';
    return { status: r ? r.status : 0, code, after: Date.now() - start };
  }
}

// The panel opens a line for its requests: { id, body } goes in; the answer comes
// back as { id, image, part } pieces and then { id, status, code, json }.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'fb-gemini' || !port.sender || port.sender.id !== chrome.runtime.id) return;
  let open = true;
  port.onDisconnect.addListener(() => (open = false));
  const say = (m) => open && port.postMessage(m);
  port.onMessage.addListener(async ({ id, body }) => {
    stayAwake(+1);
    try {
      const answer = await askGemini(body);
      let image = 0;
      for (const step of (answer.json && answer.json.steps) || [])
        for (const c of step.content || []) {
          if (c.type !== 'image' || typeof c.data !== 'string') continue;
          const data = c.data;
          c.data = image++;
          if (step.type !== 'model_output') continue; // a sketch from its thinking
          for (let at = 0; at < data.length; at += PART) say({ id, image: c.data, part: data.slice(at, at + PART) });
        }
      say({ id, ...answer });
    } catch (e) {
      say({ id, status: 0, code: 'broken', json: { error: { message: String((e && e.message) || e) } } });
    } finally {
      stayAwake(-1);
    }
  });
});

// Cancel pressed on Chrome's debugging bar, or the tab closed.
chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId == null || !attached.has(source.tabId)) return;
  attached.delete(source.tabId);
  chrome.tabs.sendMessage(source.tabId, { type: 'fb-detached', reason }).catch(() => {});
});

// The toolbar button. On a Flow tab it opens or closes the panel; anywhere else
// it goes to Flow (a tab that is already open, or a new one) and opens it there.
chrome.action.onClicked.addListener(async (tab) => {
  const flowTabs = await chrome.tabs.query({ url: FLOW_TABS });
  const here = flowTabs.find((t) => t.id === tab.id);
  const target = here || flowTabs[0];
  if (!target) {
    await chrome.storage.local.set({ 'flowBatch.openNext': true });
    await chrome.tabs.create({ url: FLOW_URL });
    return;
  }
  if (!here) {
    await chrome.tabs.update(target.id, { active: true });
    const win = await chrome.windows.get(target.windowId);
    await chrome.windows.update(target.windowId, win.state === 'minimized' ? { state: 'normal', focused: true } : { focused: true });
  }
  try {
    await chrome.tabs.sendMessage(target.id, { type: here ? 'fb-toggle' : 'fb-open' });
  } catch (_) {
    // The page was open before Flow Batch was installed or updated: load it again.
    await chrome.storage.local.set({ 'flowBatch.openNext': true });
    await chrome.tabs.reload(target.id);
  }
});
