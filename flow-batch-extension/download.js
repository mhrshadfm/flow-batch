/*
 * Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) · MIT License
 * Saves images from Flow: in the chosen size, checked, and under the right name.
 *
 * Checked by hand on flow.google.com (December 2026):
 *  - Flow's own "4K" file has 4096×4096 real pixels but is packed so hard that
 *    it is under 1 MB; the picture on Flow's server is about 6 MB. The same
 *    address with "=d-l100" gives it in the best JPG quality, with "=s0-rp" as
 *    a PNG without any loss;
 *  - without such an ending the address gives a 512 pixel preview. So a file is
 *    only saved after its real pixels were counted;
 *  - an upscale takes 15–20 s, and several can run at once.
 */
(function (root) {
  'use strict';

  const PICTURES = 'https://flow.google.com/asb/';
  const MP = 1e6;
  // Real sizes seen: 2K = 2048×2048, 1536×2752, 1530×2720. 4K = 4096×4096, 3024×5376, 2944×5376.
  const SIZES = {
    original: { label: 'original size', min: 0, max: Infinity },
    '1k': { label: '1K', min: 0.8 * MP, max: 3.6 * MP }, // only used by Gemini mode
    '2k': { label: '2K', min: 3.6 * MP, max: 14 * MP },
    '4k': { label: '4K', min: 14 * MP, max: Infinity },
  };
  const ENDINGS = { jpg: ['=d-l100', '=s0-l100', '=d'], png: ['=s0-rp', '=d-rp'] };
  const AT_ONCE = 3; // upscales running in Flow, and files being saved

  const px = (m) => m.w * m.h;
  const mb = (bytes) => (bytes / 1048576).toFixed(bytes < 1048576 ? 2 : 1) + ' MB';
  const fits = (m, size) => px(m) >= SIZES[size].min && px(m) < SIZES[size].max;

  /** What is wrong with a file's real size, or '' if it is right. */
  function sizeProblem(real, image, size) {
    const is = `the file is really ${real.w}×${real.h}`;
    if (size === 'original') return image.w && (real.w < image.w || real.h < image.h) ? `${is}, but the original is ${image.w}×${image.h}` : '';
    if (px(real) < SIZES[size].min) return `${is}, which is not ${SIZES[size].label}`;
    const a = real.w / real.h;
    const b = image.w / image.h;
    if (image.w && Math.abs(a / b - 1) > 0.05) return `${is}: the shape doesn't match the image`;
    return '';
  }

  /**
   * The version of an image that already has the wanted size, or null if Flow
   * has to make it first. bad = ids of versions whose file turned out wrong.
   */
  function readyVersion(image, size, bad) {
    if (size === 'original') return image;
    // an image made in 2K needs no upscaling to be 2K
    if (px(image) >= SIZES[size].min) return image;
    return (image.ups || []).filter((u) => fits(u, size) && !(bad && bad.has(u.id))).sort((a, b) => b.at - a.at)[0] || null;
  }

  /**
   * Names for the chosen images: "S01", and "S01-2", "S01-3" when several have the same name.
   * fixed = the names that some of them already got in an earlier try.
   */
  function numberNames(names, fixed = []) {
    const used = new Set(names.map((n) => n.toLowerCase()));
    const seen = new Set(fixed.filter(Boolean).map((n) => n.toLowerCase()));
    return names.map((name, i) => {
      if (fixed[i]) return fixed[i];
      if (!seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        return name;
      }
      for (let n = 2; ; n++) {
        const next = `${name}-${n}`;
        if (seen.has(next.toLowerCase()) || used.has(next.toLowerCase())) continue;
        seen.add(next.toLowerCase());
        return next;
      }
    });
  }

  async function realSize(blob) {
    let bmp;
    try {
      bmp = await createImageBitmap(blob);
    } catch (e) {
      throw new Error('the file is damaged or not an image');
    }
    const s = { w: bmp.width, h: bmp.height };
    bmp.close();
    return s;
  }

  /** Gets one version of an image and only accepts it with the right number of pixels. */
  async function getFile(version, image, size, type) {
    let problem = 'Flow has no address for it';
    let wrongSize = false;
    const endings = ENDINGS[type] || ENDINGS.jpg;
    for (const ending of endings)
      for (const t of version.tokens) {
        try {
          const r = await fetch(PICTURES + t + ending);
          if (!r.ok) {
            problem = `Flow's server refused it (${r.status}). Reload the Flow page (F5) and try again`;
            continue;
          }
          const blob = await r.blob();
          const real = await realSize(blob);
          const wrong = sizeProblem(real, image, size);
          if (!wrong) return { blob, ...real, packed: ending === '=d' };
          problem = wrong;
          wrongSize = true;
        } catch (e) {
          problem = e.message;
        }
      }
    throw Object.assign(new Error(problem), { wrongSize });
  }

  const ending = (blob) => ({ 'image/png': 'png', 'image/webp': 'webp' })[blob.type] || 'jpg';

  // ------------------------------------------------------------ the folder

  const idb = (mode, fn) =>
    new Promise((resolve, reject) => {
      const open = indexedDB.open('flow-batch', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction('kv', mode);
        const req = fn(tx.objectStore('kv'));
        tx.oncomplete = () => (open.result.close(), resolve(req.result));
        tx.onerror = tx.onabort = () => (open.result.close(), reject(tx.error));
      };
    });

  const canPickFolder = () => typeof root.showDirectoryPicker === 'function';

  /**
   * Shows Chrome's folder window. Must be called right after a click. null = cancelled.
   * which: 'folder' = where images are saved, 'refs' = the pictures for Gemini mode (only read).
   */
  async function pickFolder(which = 'folder') {
    let dir;
    try {
      dir = await root.showDirectoryPicker({ id: which === 'refs' ? 'flow-batch-refs' : 'flow-batch', mode: which === 'refs' ? 'read' : 'readwrite', startIn: 'pictures' });
    } catch (e) {
      if (e.name === 'AbortError') return null;
      throw e;
    }
    await idb('readwrite', (s) => s.put(dir, which)).catch(() => {}); // only so that it is still chosen next time
    return dir;
  }

  const lastFolder = (which = 'folder') => idb('readonly', (s) => s.get(which)).then((d) => d || null, () => null);

  /** After a page reload Chrome asks once more whether files may be saved there. */
  async function mayWrite(dir, mode = 'readwrite') {
    if (!dir.queryPermission) return true;
    const how = { mode };
    return (await dir.queryPermission(how)) === 'granted' || (await dir.requestPermission(how)) === 'granted';
  }

  async function exists(dir, name) {
    try {
      await dir.getFileHandle(name);
      return true;
    } catch (e) {
      if (e.name === 'NotFoundError') return false;
      if (e.name === 'TypeMismatchError') return true; // a folder with that name
      throw e;
    }
  }

  /** Is there already an image with this name in the folder? */
  async function alreadyThere(dir, name) {
    for (const e of ['jpg', 'png', 'webp']) if (await exists(dir, `${name}.${e}`)) return `${name}.${e}`;
    return '';
  }

  /** Writes the file, then reads it back to be sure that all of it arrived. dir null = Chrome's Downloads folder. */
  async function saveFile(dir, name, blob, ifThere) {
    const e = ending(blob);
    let file = `${name}.${e}`;
    if (!dir) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      return file;
    }
    if (ifThere !== 'replace') for (let n = 2; await exists(dir, file); n++) file = `${name} (${n}).${e}`;
    const handle = await dir.getFileHandle(file, { create: true });
    const w = await handle.createWritable();
    await w.write(blob);
    await w.close();
    const saved = await handle.getFile();
    if (saved.size !== blob.size) throw new Error(`only ${mb(saved.size)} of ${mb(blob.size)} was written. Is the disk full?`);
    return file;
  }

  // ------------------------------------------------------------ the whole job

  /**
   * items: [{ image, name }]. opts: { size, type, dir, ifThere, stopped(), okToPay(credits), onState(item, state, note), log(text, cls) }.
   * state: 'wait' | 'upscale' | 'save' | 'done' | 'skip' | 'error'. Returns { done, skipped, failed }.
   */
  async function run(items, opts) {
    const F = root.FlowDriver;
    const { size, type, dir, stopped } = opts;
    const count = { done: 0, skipped: 0, failed: 0 };
    const label = SIZES[size].label;
    const running = new Set();
    const track = (p) => {
      running.add(p);
      p.finally(() => running.delete(p));
      return p;
    };
    const room = async () => {
      while (running.size >= AT_ONCE) await Promise.race(running);
    };

    const failed = (it, reason) => {
      count.failed++;
      opts.onState(it, 'error', reason);
      opts.log(`${it.name}: ${reason}.`, 'err');
    };

    const save = async (it, version) => {
      opts.onState(it, 'save');
      const f = await getFile(version, it.image, size, type).catch((e) => {
        if (e.wrongSize) it.bad.add(version.id);
        throw e;
      });
      const file = await saveFile(dir, it.name, f.blob, opts.ifThere);
      count.done++;
      const facts = `${f.w}×${f.h}, ${mb(f.blob.size)}`;
      opts.onState(it, 'done', facts);
      opts.log(`${file}: saved and checked, ${facts}${f.packed ? '. Flow only gave a strongly compressed file' : ''}.`, 'ok');
    };

    const ready = (it) => {
      const now = F.page('image', { id: it.image.id });
      const v = now && readyVersion(now, size, it.bad);
      return v && v.tokens.length ? v : null;
    };
    const orders = (it) => (F.page('image', { id: it.image.id }) || {}).orders || 0;

    // Flow's message "Upscaling failed!" doesn't say for which image. Each message counts for one.
    const begin = Date.now();
    const making = new Set();
    let ordering = false;
    let refused = '';
    const failures = (since) => F.toastsSince(since).filter((t) => !t.used && (F.isRefusal(t.text) || /fail|error|limit|couldn|unable|try again/i.test(t.text)));
    const flowSays = (t) => {
      t.used = true;
      if (F.isRefusal(t.text)) refused = t.say;
      return Object.assign(new Error(`Flow says "${t.say}"`), { said: true });
    };

    /** Waits until Flow has made the 2K/4K version of an image. */
    const upscaled = async (it) => {
      making.add(it);
      try {
        const end = Date.now() + api.patience;
        while (Date.now() < end && !stopped()) {
          const v = ready(it);
          if (v) return v;
          const bad = ordering ? [] : failures(begin);
          if (bad.length && bad.length >= making.size) throw flowSays(bad[0]);
          await F.sleep(500);
        }
        return null;
      } finally {
        making.delete(it);
      }
    };

    /** Asks for the 2K/4K version. Flow needs some seconds to take the order; opening the next image before that cancels it. */
    const order = async (it, okToPay) => {
      ordering = true;
      try {
        await F.openImage(it.image);
        const before = orders(it);
        const since = Date.now();
        if (!(await F.askUpscale(size, okToPay))) return false; // said no to the price
        const t = await F.waitFor(() => stopped() || orders(it) > before || failures(since)[0], 15000, 200);
        if (t && t.text) throw flowSays(t);
        return true;
      } finally {
        ordering = false;
      }
    };

    const direct = [];
    const upscale = [];
    for (const it of items) {
      it.bad = new Set();
      if (dir && opts.ifThere === 'skip') {
        const there = await alreadyThere(dir, it.name);
        if (there) {
          count.skipped++;
          opts.onState(it, 'skip', 'already in the folder');
          opts.log(`${there}: already in the folder, skipped.`);
          continue;
        }
      }
      it.image = F.page('image', { id: it.image.id }) || it.image; // a 2K/4K version may have been made since the list was read
      opts.onState(it, 'wait');
      (readyVersion(it.image, size) ? direct : upscale).push(it);
    }

    for (const it of direct) {
      await room();
      if (stopped()) return count;
      const version = readyVersion(it.image, size);
      track(
        save(it, version).catch((e) => {
          if (!e.wrongSize || version.id === it.image.id) return failed(it, e.message);
          opts.log(`${it.name}: ${e.message}. Flow will make the ${label} version again.`, 'warn');
          opts.onState(it, 'wait');
          upscale.push(it);
        })
      );
    }
    await Promise.all(running);

    if (upscale.length) {
      const hold = (ms) => F.page('hold', { ids: upscale.map((it) => it.image.id), ms });
      hold(12 * 60 * 60 * 1000);
      try {
        let badInARow = 0;
        let paid = false;
        const okToPay = async (credits) => paid || (paid = await opts.okToPay(credits, upscale.length));
        for (let round = 1, todo = upscale; todo.length && round <= 2; round++) {
          const again = [];
          for (const it of todo) {
            await room();
            if (stopped()) return count;
            if (refused) {
              opts.log('Flow doesn\'t want more requests now. Stopping, nothing more is asked for. Try again later.', 'err');
              return count;
            }
            if (badInARow >= 3) {
              opts.log(`Flow didn't make the last three ${label} versions. It may be busy, or you reached a limit. Stopping so you can look at Flow; try again later.`, 'err');
              return count;
            }
            const problem = (e) => {
              if (stopped()) return;
              badInARow++;
              if (round > 1 || refused) return failed(it, e.message);
              again.push(it);
              opts.onState(it, 'wait');
              opts.log(`${it.name}: ${e.message}. Trying it once more at the end.`, 'warn');
            };
            const v = ready(it); // came late, or was made by hand meanwhile
            if (v) {
              track(save(it, v).then(() => (badInARow = 0)).catch(problem));
              continue;
            }
            opts.onState(it, 'upscale');
            try {
              if (!(await order(it, okToPay))) return count;
            } catch (e) {
              problem(e);
              if (e.said && !refused) await F.waitFor(stopped, api.pause * badInARow); // give Flow a moment
              continue;
            }
            track(
              upscaled(it)
                .then((v) => {
                  if (v) return save(it, v).then(() => (badInARow = 0));
                  if (stopped()) return;
                  throw new Error(`Flow didn't make the ${label} version in time`);
                })
                .catch(problem)
            );
          }
          await Promise.all(running);
          todo = again;
        }
      } finally {
        await Promise.all(running);
        hold(20 * 1000); // Flow's own copy of the last ones may still be on its way
        await F.closeImage().catch(() => {});
      }
    }
    await Promise.all(running);
    return count;
  }

  const api = { SIZES, PICTURES, sizeProblem, readyVersion, numberNames, canPickFolder, pickFolder, lastFolder, mayWrite, saveFile, realSize, run, patience: 150 * 1000, pause: 4000 }; // patience = how long one upscale may take, pause = the wait after Flow says no
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FlowDownload = api;
})(globalThis);
