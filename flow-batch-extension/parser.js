/*
 * Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) · MIT License
 * Prompt file reader.
 *
 * Turns a .md / .txt file into a list of prompts. Each prompt is a list of
 * segments: { t: 'm', name } for a character chip, { t: 'x', text } for text.
 * Works in the browser (window.FlowBatchParser) and in Node (module.exports).
 */
(function (root) {
  'use strict';

  const NAME = '[\\p{L}\\p{N}_][\\p{L}\\p{N}_\\-]*';
  const MENTION_AT_START = new RegExp('^@(' + NAME + ')', 'u');
  const LINE_STARTS_WITH_MENTION = new RegExp('^\\s*@' + '[\\p{L}\\p{N}_]', 'u');
  const NEXT_MENTION = new RegExp('\\s@[\\p{L}\\p{N}_]', 'u');
  const CODE_LANGS_TO_SKIP = /^(json|js|javascript|ts|python|py|bash|sh|powershell|ps1|html|css|yaml|yml|xml|csv)$/i;

  // ---------------------------------------------------------------- helpers

  function normalizeNewlines(s) {
    return String(s || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  }

  function mergeText(segs) {
    const out = [];
    for (const s of segs) {
      const last = out[out.length - 1];
      if (s.t === 'x' && last && last.t === 'x') last.text += s.text;
      else out.push({ ...s });
    }
    return out;
  }

  /** Tidy segments: no empty text, no whitespace-only text next to chips,
   *  and text right after a chip starts either directly or on a new line. */
  function tidy(segs) {
    let out = mergeText(segs).filter((s) => s.t === 'm' || s.text !== '');
    out = out.filter((s, i) => {
      if (s.t !== 'x' || s.text.trim() !== '') return true;
      const prev = out[i - 1];
      const next = out[i + 1];
      return !((prev && prev.t === 'm') || (next && next.t === 'm'));
    });
    out = mergeText(out);
    for (let i = 0; i < out.length; i++) {
      const s = out[i];
      if (s.t !== 'x') continue;
      if (i > 0 && out[i - 1].t === 'm') {
        const lead = s.text.match(/^\s*/)[0];
        s.text = (lead.includes('\n') ? '\n' : '') + s.text.slice(lead.length);
      }
      s.text = s.text.replace(/\n{3,}/g, '\n\n');
      if (i === out.length - 1) s.text = s.text.replace(/\s+$/, '');
      if (i === 0) s.text = s.text.replace(/^\s+/, '');
    }
    return out.filter((s) => s.t === 'm' || s.text !== '');
  }

  /**
   * Reads the "@Name" lines at the top of a prompt.
   *   "@Gordol (attached ingredient)"  -> chip Gordol, the note in brackets is dropped
   *   "@gordol @A a man running"       -> chip gordol, chip A, text "a man running"
   * Everything after those lines is kept as plain text (an @Name further down
   * stays plain text, so lock lines like "If the @Gordolak ingredient is
   * attached" never add a character by accident).
   */
  function parsePromptText(raw) {
    const lines = normalizeNewlines(raw).split('\n');
    let i = 0;
    while (i < lines.length && !lines[i].trim()) i++;
    const segs = [];
    while (i < lines.length && LINE_STARTS_WITH_MENTION.test(lines[i])) {
      const line = lines[i].trim();
      let pos = 0;
      while (pos < line.length) {
        const rest = line.slice(pos);
        const m = rest.match(MENTION_AT_START);
        if (m) {
          segs.push({ t: 'm', name: m[1] });
          pos += m[0].length;
          const note = line.slice(pos).match(/^\s*\([^)]*\)/);
          if (note) pos += note[0].length;
          continue;
        }
        const nx = rest.search(NEXT_MENTION);
        const chunk = nx === -1 ? rest : rest.slice(0, nx + 1);
        segs.push({ t: 'x', text: chunk });
        pos += chunk.length;
      }
      segs.push({ t: 'x', text: '\n' });
      i++;
    }
    segs.push({ t: 'x', text: lines.slice(i).join('\n') });
    return tidy(segs);
  }

  // ------------------------------------------------------- splitting a file

  function lastHeadingBefore(text, index) {
    const before = text.slice(0, index);
    const re = /^#{1,6}\s+(.+?)\s*#*\s*$/gm;
    let m;
    let last = '';
    while ((m = re.exec(before))) last = m[1];
    return last;
  }

  function splitImagePromptBlocks(text) {
    // **IMAGE PROMPT · SG01**   or   **Image prompt A (first frame)**
    // followed by a fenced block
    const re = /\*\*\s*IMAGE PROMPT\b([^*\n]*)\*\*[^\n]*\n\s*(```|~~~)[^\n]*\n([\s\S]*?)\n\s*\2/gi;
    const out = [];
    let m;
    while ((m = re.exec(text))) {
      const label = m[1].replace(/^[\s·:\-–—]+/, '').trim();
      const title = lastHeadingBefore(text, m.index);
      let id = '';
      if (/^[A-Z]{1,4}[-_]?\d/i.test(label)) id = label.split(/\s+/)[0];
      else {
        const shot = (title.match(/^([A-Z]{1,4}[-_]?\d+[A-Z0-9-]*)/i) || [])[1] || '';
        const letter = (label.match(/^([A-Z])\b/) || [])[1] || '';
        id = [shot, letter].filter(Boolean).join('-');
      }
      out.push({ id, title, body: m[3] });
    }
    return out;
  }

  function splitCodeBlocks(text) {
    const re = /^(```|~~~)([^\n]*)\n([\s\S]*?)\n\1[ \t]*$/gm;
    const out = [];
    let m;
    while ((m = re.exec(text))) {
      const lang = m[2].trim();
      if (lang && CODE_LANGS_TO_SKIP.test(lang)) continue;
      const before = text.slice(Math.max(0, m.index - 300), m.index).split('\n').filter((l) => l.trim()).slice(-2).join(' ');
      if (/VIDEO\s+PROMPT|image-to-video/i.test(before)) continue;
      out.push({ id: '', title: lastHeadingBefore(text, m.index), body: m[3] });
    }
    return out;
  }

  const LIST_MARKER = /^\s*(?:[-*•+]\s+|(?:prompt\s*)?\d+\s*[.):\-]\s+)/i;

  function cleanLines(text) {
    return text
      .split('\n')
      .filter((l) => !/^\s*#{1,6}\s/.test(l)) // headings
      .filter((l) => !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l)) // rules
      .filter((l) => !/^\s*\|.*\|\s*$/.test(l)); // table rows
  }

  function splitParagraphs(text) {
    const out = [];
    const paras = cleanLines(text).join('\n').split(/\n\s*\n/);
    for (const p of paras) {
      const lines = p.split('\n').filter((l) => l.trim());
      if (!lines.length) continue;
      if (lines.length > 1 && lines.every((l) => LIST_MARKER.test(l))) {
        for (const l of lines) out.push({ id: '', title: '', body: l.replace(LIST_MARKER, '') });
      } else {
        out.push({ id: '', title: '', body: lines.join('\n').replace(LIST_MARKER, '') });
      }
    }
    return out;
  }

  function splitLines(text) {
    return cleanLines(text)
      .filter((l) => l.trim())
      .map((l) => ({ id: '', title: '', body: l.replace(LIST_MARKER, '') }));
  }

  /**
   * mode: 'auto' | 'image-blocks' | 'code' | 'paragraphs' | 'lines'
   * returns { mode, prompts: [{ id, title, segs, chars }] }
   */
  function parseFile(content, mode) {
    const text = normalizeNewlines(content);
    let used = mode || 'auto';
    let blocks;
    if (used === 'auto') {
      blocks = splitImagePromptBlocks(text);
      used = 'image-blocks';
      if (!blocks.length) {
        blocks = splitCodeBlocks(text);
        used = 'code';
      }
      if (!blocks.length) {
        blocks = splitParagraphs(text);
        used = 'paragraphs';
      }
    } else if (used === 'image-blocks') blocks = splitImagePromptBlocks(text);
    else if (used === 'code') blocks = splitCodeBlocks(text);
    else if (used === 'lines') blocks = splitLines(text);
    else blocks = splitParagraphs(text);

    const seen = new Map();
    const prompts = [];
    blocks.forEach((b, n) => {
      const segs = parsePromptText(b.body);
      if (!segs.some((s) => s.t === 'x' && s.text.trim())) return; // nothing to say
      let id = b.id || String(n + 1).padStart(3, '0');
      const count = (seen.get(id) || 0) + 1;
      seen.set(id, count);
      if (count > 1) id += '-' + count;
      prompts.push({ id, title: b.title || '', segs });
    });
    return { mode: used, prompts };
  }

  // ------------------------------------------------------ character table

  /**
   * One character per line:   FlowName = other name, other name
   *   Gordol = gordol, گردول
   *   Gordolak = gordolak, گردولک
   */
  function parseCharacterTable(text) {
    const list = [];
    for (const raw of normalizeNewlines(text).split('\n')) {
      const line = raw.trim();
      if (!line || line.startsWith('//')) continue;
      const eq = line.indexOf('=');
      const left = (eq === -1 ? line : line.slice(0, eq)).trim().replace(/^@/, '');
      const right = eq === -1 ? '' : line.slice(eq + 1);
      if (!left) continue;
      const aliases = [left, ...right.split(',').map((s) => s.trim().replace(/^@/, '')).filter(Boolean)];
      list.push({ flowName: left, aliases });
    }
    return list;
  }

  function resolveName(name, table) {
    const n = String(name).toLowerCase();
    for (const c of table) if (c.aliases.some((a) => a.toLowerCase() === n)) return c.flowName;
    return name;
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** Characters whose name (or another name) appears in the text, in order. */
  function findNamesInText(text, table) {
    const hits = [];
    for (const c of table) {
      let best = -1;
      for (const a of c.aliases) {
        const re = new RegExp('(?<![\\p{L}\\p{N}_])' + escapeRe(a) + '(?![\\p{L}\\p{N}_])', 'iu');
        const m = re.exec(text);
        if (m && (best === -1 || m.index < best)) best = m.index;
      }
      if (best !== -1) hits.push({ name: c.flowName, at: best });
    }
    return hits.sort((a, b) => a.at - b.at).map((h) => h.name);
  }

  /**
   * The final segments sent to Flow: @names mapped to Flow character names,
   * and (if the prompt has no @names) characters found by name in the text.
   */
  function buildSegments(prompt, table, detectNames) {
    let segs = prompt.segs.map((s) => (s.t === 'm' ? { t: 'm', name: resolveName(s.name, table) } : { ...s }));
    if (!segs.some((s) => s.t === 'm') && detectNames) {
      const body = segs.map((s) => s.text).join('');
      const names = findNamesInText(body, table);
      if (names.length) segs = [...names.map((name) => ({ t: 'm', name })), { t: 'x', text: body }];
    }
    // never add the same character twice in a row of chips at the start
    const out = [];
    const seenStart = new Set();
    let inStart = true;
    for (const s of segs) {
      if (s.t === 'm' && inStart) {
        const k = s.name.toLowerCase();
        if (seenStart.has(k)) continue;
        seenStart.add(k);
      } else if (s.t === 'x') inStart = false;
      out.push(s);
    }
    return out;
  }

  function promptPreview(segs, max) {
    const t = segs.filter((s) => s.t === 'x').map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim();
    return t.length > (max || 90) ? t.slice(0, max || 90) + '…' : t;
  }

  const api = { parseFile, parsePromptText, parseCharacterTable, resolveName, findNamesInText, buildSegments, promptPreview };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FlowBatchParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
