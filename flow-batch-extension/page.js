/*
 * Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) · MIT License
 * Runs inside the Flow page itself, before Flow starts.
 *
 * Flow loads the list of a project's images once, when the project opens. This
 * script reads along and keeps what the downloader needs: which prompt made
 * which image, its real size in pixels, and where its picture is. Nothing is
 * changed, nothing is stored and nothing leaves the page.
 *
 * It answers questions from panel.js / flow.js, and only for those: opens an
 * image's page, and holds back Flow's own compressed copy of a 2K/4K picture
 * that Flow Batch is already saving under its proper name.
 */
(function (root) {
  'use strict';

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const isId = (v) => typeof v === 'string' && UUID.test(v);
  const plain = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

  const media = new Map(); // media id -> { id, project, flow, at, w, h, bytes, text, tokens, type, from }
  const flows = new Map(); // workflow id -> { id, project, title, current }; one tile in the grid
  const upscales = new Map(); // media id -> ids of its 2K/4K versions
  const orders = new Map(); // media id -> ids of everything Flow makes from it, also what isn't ready yet

  // ------------------------------------------------------ reading Flow's data

  const token = (url) => (typeof url === 'string' && (url.match(/\/asb\/([\w-]{20,})/) || [])[1]) || '';

  function readMedia(m) {
    const meta = m[5];
    const gen = Array.isArray(m[6]) ? m[6] : [];
    const made = Array.isArray(gen[0]) ? gen[0] : [];
    const size = Array.isArray(gen[2]) ? gen[2] : [];
    const old = media.get(m[0]) || {};
    const tokens = [meta[10], made[13], meta[5], gen[5] && gen[5][0]].map(token).filter(Boolean);
    // an upscaled picture says how far it was upscaled, and which picture it came from
    const sources = JSON.stringify(meta[6] || '').match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g) || [];
    const from = Array.isArray(made[16]) ? sources[0] : '';
    for (const id of sources) orders.set(id, (orders.get(id) || new Set()).add(m[0]));
    const last = meta[meta.length - 1];
    const e = {
      id: m[0],
      project: m[1],
      flow: m[2],
      at: meta[0][0],
      w: size[0] || old.w || 0,
      h: size[1] || old.h || 0,
      bytes: (typeof last === 'number' && last > 1000 && last) || old.bytes || 0,
      text: (typeof made[7] === 'string' && made[7]) || old.text || '',
      tokens: [...new Set([...tokens, ...(old.tokens || [])])],
      type: made[18] || old.type || '',
      from: from || old.from || '',
    };
    media.set(e.id, e);
    if (e.from) upscales.set(e.from, new Set([...(upscales.get(e.from) || []), e.id]));
  }

  function readFlow(w) {
    const info = w[3];
    const old = flows.get(w[0]) || {};
    flows.set(w[0], { id: w[0], project: w[4], title: info[0] || old.title || '', current: (isId(info[4]) && info[4]) || old.current || '' });
  }

  /** Finds images and tiles anywhere in an answer from Flow's server. */
  function collect(v, depth) {
    if (!Array.isArray(v)) return;
    if (isId(v[0]) && isId(v[1]) && isId(v[2]) && Array.isArray(v[5]) && Array.isArray(v[5][0]) && typeof v[5][0][0] === 'number') return readMedia(v);
    if (isId(v[0]) && Array.isArray(v[3]) && typeof v[3][0] === 'string' && isId(v[4])) return readFlow(v);
    if (depth < 4) for (const x of v) collect(x, depth + 1);
  }

  function readAnswer(text) {
    for (const line of text.split('\n')) {
      if (!line.startsWith('[[') || !line.includes('wrb.fr')) continue;
      try {
        for (const part of JSON.parse(line)) if (part[0] === 'wrb.fr' && typeof part[2] === 'string' && part[2].length > 80) collect(JSON.parse(part[2]), 0);
      } catch (e) {}
    }
  }

  // ------------------------------------------------------ prompt -> images

  /**
   * prompts: [{ key, parts: [chip name or text, …], texts: [text, …], media: [ids] }].
   * Returns a function that says which prompt a tile belongs to (its key, or null).
   */
  function matcher(prompts) {
    const byAll = new Map();
    const byEnd = new Map();
    const byMedia = new Map();
    const END = 40;
    const put = (map, k, p) => k && (map.has(k) ? map.get(k).push(p) : map.set(k, [p]));
    for (const p of prompts) {
      const q = { key: p.key, all: plain(p.parts.join(' ')), texts: p.texts.map(plain).filter(Boolean) };
      q.long = q.texts.join('').length >= END;
      if (!byAll.has(q.all)) byAll.set(q.all, q);
      for (const end of new Set([q.all.slice(-END), (q.texts[q.texts.length - 1] || '').slice(-END)])) if (q.long && end.length === END) put(byEnd, end, q);
      for (const id of p.media || []) byMedia.set(id, q);
    }
    return (images) => {
      for (const m of images) if (byMedia.has(m.id)) return byMedia.get(m.id).key;
      for (const m of images) {
        if (!m.text) continue;
        const t = m.plain || (m.plain = plain(m.text));
        const same = byAll.get(t);
        if (same) return same.key;
        // same text, but the characters were written differently or the agent added a line
        const near = (byEnd.get(t.slice(-END)) || []).filter((q) => t.length <= q.all.length + 400 && q.texts.every((x) => t.includes(x)));
        if (near.length) return near.sort((a, b) => b.all.length - a.all.length)[0].key;
      }
      return null;
    };
  }

  const isImage = (m) => !!m && m.w > 0 && m.tokens.length > 0 && (!m.type || /^image\//.test(m.type));
  const forPanel = (m) => ({ id: m.id, flow: m.flow, at: m.at, w: m.w, h: m.h, bytes: m.bytes, tokens: m.tokens });

  /** The image a tile shows, with its 2K/4K versions. */
  function describe(m) {
    const ups = [...(upscales.get(m.id) || [])].map((id) => media.get(id)).filter(isImage).map(forPanel);
    return { ...forPanel(m), ups };
  }

  const commands = {
    hello: () => ({ media: media.size, flows: flows.size }),

    /** All images of a project, each with the key of the prompt that made it. onlyMatched leaves out the others. */
    images({ project, prompts, onlyMatched }) {
      const which = matcher(prompts || []);
      const tiles = new Map();
      for (const m of media.values()) if (m.project === project && !m.from) (tiles.get(m.flow) || tiles.set(m.flow, []).get(m.flow)).push(m);
      const out = [];
      let total = 0;
      for (const [id, list] of tiles) {
        const tile = flows.get(id) || {};
        list.sort((a, b) => b.at - a.at);
        const shown = list.find((m) => m.id === tile.current && isImage(m)) || list.find(isImage);
        if (!shown) continue;
        total++;
        const key = which(list);
        if (key != null || !onlyMatched) out.push({ ...describe(shown), title: tile.title || '', key });
      }
      return { total, images: out.sort((a, b) => b.at - a.at) };
    },

    /** orders goes up as soon as Flow has taken the order for a 2K/4K version. */
    image: ({ id }) => (media.has(id) ? { ...describe(media.get(id)), orders: (orders.get(id) || new Set()).size } : null),

    /** Flow's own links work like this too: the address changes and Flow shows that page, without loading again. */
    go({ path }) {
      if (!/\/project\//.test(path)) throw new Error('not a project page');
      history.pushState({}, '', path);
      root.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
      return true;
    },

    /** Media ids whose 2K/4K file Flow should not save by itself for the next ms, because Flow Batch does. */
    hold({ ids, ms }) {
      for (const id of ids) held.set(id.slice(0, 8), Date.now() + ms);
      return true;
    },
  };
  const held = new Map(); // first part of a media id (it is in Flow's file names) -> until when

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { readAnswer, commands };
    return;
  }
  if (root.__flowBatchPage) return;
  Object.defineProperty(root, '__flowBatchPage', { value: true });

  const realFetch = root.fetch;
  root.fetch = function (input) {
    const answer = realFetch.apply(this, arguments);
    try {
      if (String((input && input.url) || input).includes('/batchexecute'))
        answer
          .then((r) => r.clone().text())
          // the list of a big project is tens of MB: let Flow draw its page first
          .then((text) => (text.length > 3e6 ? setTimeout(readAnswer, 1500, text) : readAnswer(text)))
          .catch(() => {});
    } catch (e) {}
    return answer;
  };

  const realClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.download) for (const [id, until] of held) if (Date.now() < until && this.download.includes(id)) return;
    return realClick.apply(this, arguments);
  };

  document.addEventListener('flow-batch:ask', (e) => {
    let answer;
    try {
      const { cmd, args } = JSON.parse(e.detail);
      answer = { data: commands[cmd](args) };
    } catch (err) {
      answer = { error: String((err && err.message) || err) };
    }
    document.dispatchEvent(new CustomEvent('flow-batch:answer', { detail: JSON.stringify(answer) }));
  });
})(globalThis);
