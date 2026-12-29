// Run:  node tests/test-background.js
// Checks that the background worker lets go of the Flow tab again. Chrome is
// played by a small stand-in: nothing is opened, clicked or sent.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const source = fs.readFileSync(path.join(__dirname, '../flow-batch-extension/background.js'), 'utf8');

function event() {
  const listeners = [];
  return { addListener: (f) => listeners.push(f), fire: (...a) => listeners.forEach((f) => f(...a)) };
}

/** background.js in a pretend Chrome. broken = a debugger command that fails. */
function start(broken) {
  const attached = new Set(); // the tabs that show "started debugging this browser"
  const need = (tabId) => {
    if (!attached.has(tabId)) throw new Error('Debugger is not attached');
  };
  const chrome = {
    runtime: { id: 'me', onMessage: event(), onConnect: event() },
    action: { onClicked: event() },
    debugger: {
      onDetach: event(),
      attach: async ({ tabId }) => void attached.add(tabId),
      detach: async ({ tabId }) => (need(tabId), void attached.delete(tabId)),
      sendCommand: async ({ tabId }, method, params) => {
        need(tabId);
        if (method === broken && params.enabled) throw new Error('not available');
      },
    },
  };
  vm.runInNewContext(source, { chrome, importScripts() {}, setTimeout, clearTimeout });
  const ask = (tabId, type) => new Promise((done) => chrome.runtime.onMessage.fire({ type }, { tab: { id: tabId } }, done));
  const openLine = (tabId) => {
    const port = { name: 'fb-control', sender: { id: 'me', tab: { id: tabId } }, onDisconnect: event(), onMessage: event() };
    chrome.runtime.onConnect.fire(port);
    return port;
  };
  return { attached, ask, openLine };
}

let failures = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log('  ok   ' + name);
  } catch (e) {
    failures++;
    console.log('  FAIL ' + name + '\n       ' + e.message.split('\n').join('\n       '));
  }
}

(async () => {
  await check('a run takes the tab and gives it back', async () => {
    const { attached, ask, openLine } = start();
    assert.strictEqual((await ask(7, 'fb-attach')).ok, true);
    openLine(7);
    assert.deepStrictEqual([...attached], [7]);
    assert.strictEqual((await ask(7, 'fb-detach')).ok, true);
    assert.deepStrictEqual([...attached], []);
  });

  await check('reloading or leaving the page during a run gives the tab back too', async () => {
    const { attached, ask, openLine } = start();
    await ask(7, 'fb-attach');
    await ask(8, 'fb-attach');
    const line = openLine(7);
    openLine(8);
    line.onDisconnect.fire(line);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepStrictEqual([...attached], [8]);
  });

  await check("a tab that can't be kept awake is given back", async () => {
    const { attached, ask } = start('Emulation.setFocusEmulationEnabled');
    assert.strictEqual((await ask(7, 'fb-attach')).ok, false);
    assert.deepStrictEqual([...attached], []);
  });

  console.log(failures ? `\n${failures} FAILED` : '\nAll checks passed.');
  process.exit(failures ? 1 : 0);
})();
