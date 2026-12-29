/*
 * Flow Batch by @mhrshadfm (https://github.com/mhrshadfm) · MIT License
 * Prompt file reader.
 *
 * Turns a .md / .txt file into a list of prompts. Each prompt is a list of
 * segments: { t: 'm', name } for a character chip, { t: 'm', name, ref: true }
 * for a reference image named by its file name, { t: 'x', text } for text.
 * Works in the browser (window.FlowBatchParser) and in Node (module.exports).
 */
(function (root) {
  'use strict';

  // Hindi vowels and many accents are marks, and Persian joins words with a zero-width character. Arabic vowel signs
  // and joiners only count between two letters: at the end they belong to the grammar of the sentence.
  const NAME = '[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}_\\-]|(?![\\u064b-\\u0652])\\p{M}|[\\u200c\\u200d\\u064b-\\u0652]+(?=\\p{L}))*';
  const MENTION_AT_START = new RegExp('^@(' + NAME + ')', 'u');
  const LINE_STARTS_WITH_MENTION = new RegExp('^\\s*@' + '[\\p{L}\\p{N}_]', 'u');
  const NEXT_MENTION = new RegExp('\\s@[\\p{L}\\p{N}_]', 'u');
  const STARTS_WITH_QUOTED_FILE = /^\s*@[`"“«][^`"“”«»\n]+\.\w{3,4}[`"”»]/;
  const CODE_LANGS_TO_SKIP = /^(json|js|javascript|ts|python|py|bash|sh|powershell|ps1|html|css|yaml|yml|xml|csv)$/i;

  // ---------------------------------------------------------------- helpers

  function normalizeNewlines(s) {
    return String(s || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').normalize('NFC');
  }

  /** The text of a file. Notepad's "Unicode" and ">" in Windows PowerShell save as UTF-16. */
  function decode(buffer) {
    const b = new Uint8Array(buffer);
    const code = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8';
    return new TextDecoder(code).decode(b);
  }

  /** Leaves out the settings of an Obsidian note ("properties"): names with values between two --- lines at the very top. */
  function dropProperties(text) {
    const [block, inside] = text.match(/^---[ \t]*\n([\s\S]+?)\n---[ \t]*(?:\n|$)/) || [];
    const name = /^[\p{L}\p{N}_-]+:(?:\s|$)/u;
    const lines = (inside || '').split('\n');
    return name.test(lines[0]) && lines.every((l) => name.test(l) || /^(?:\s+\S|- |#)/.test(l)) ? text.slice(block.length) : text;
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // --------------------------------------------- images named in a prompt

  const IMG_EXT = '(?:png|jpe?g|webp|gif|heic|heif|avif|bmp)';
  const QUOTES = '`"\'“”‘’«»';
  // kitchen.png, @kitchen.png, refs/kitchen.png; names with spaces only in quotes: "my kitchen.png"
  const IMAGE_FILE = new RegExp(
    '@?[`"“«]([^`"“”«»\\n]{1,150}?\\.' + IMG_EXT + ')[`"”»]' +
      '|(?<![^\\s' + QUOTES + '(\\[<,;:=*@])@?([^\\s' + QUOTES + '()<>\\[\\],;:=*|?@]+\\.' + IMG_EXT + ')(?![\\p{L}\\p{N}_])',
    'giu'
  );
  // "save it as S01.jpg", "already generated as S09.jpg": the name of the result, not of a reference
  const NAMES_THE_RESULT = /(?:\b(?:save[ds]?|saving|exported?|generated|rendered|made|created|output|delivered?)\b(?:\s+(?:it|this|image|picture|file|the\s+\w+))?\s*(?:as|to|is|file|name|:|=|→|->)*\s*)$/i;

  const stem = (name) => String(name).replace(new RegExp('\\.' + IMG_EXT + '$', 'i'), '');
  const isImageFile = (name) => new RegExp('\\.' + IMG_EXT + '$', 'i').test(String(name));

  /** Image files named in a text: [{ name, at, length }]. ownNames = the prompt's own name(s), never a reference. */
  function findImageFiles(text, ownNames) {
    const own = (ownNames || []).filter(Boolean).map((n) => n.toLowerCase());
    const out = [];
    for (const m of text.matchAll(IMAGE_FILE)) {
      const raw = (m[1] || m[2]).trim();
      if (/:\/\//.test(raw) || /https?:\S*$/i.test(text.slice(Math.max(0, m.index - 200), m.index))) continue; // a web address
      const name = raw.split(/[\\/]/).pop().trim();
      if (!stem(name) || own.includes(stem(name).toLowerCase())) continue;
      if (NAMES_THE_RESULT.test(text.slice(Math.max(0, m.index - 60), m.index))) continue;
      out.push({ name, at: m.index, length: m[0].length });
    }
    return out;
  }

  /** Puts a reference chip where an image file is named for the first time; later mentions stay text. */
  function addReferences(segs, ownNames, noteRefs) {
    const seen = new Set();
    const isNew = (name) => !seen.has(name.toLowerCase()) && !!seen.add(name.toLowerCase());
    const out = [];
    for (const s of segs) {
      if (s.t !== 'x') {
        out.push(s);
        continue;
      }
      let pos = 0;
      for (const f of findImageFiles(s.text, ownNames)) {
        if (!isNew(f.name)) continue;
        out.push({ t: 'x', text: s.text.slice(pos, f.at) }, { t: 'm', name: f.name, ref: true });
        pos = f.at + f.length;
      }
      out.push({ t: 'x', text: s.text.slice(pos) });
    }
    const extra = (noteRefs || []).filter(isNew).map((name) => ({ t: 'm', name, ref: true }));
    if (extra.length) {
      let i = 0;
      while (i < out.length && (out[i].t === 'm' || !out[i].text.trim())) i++;
      out.splice(i, 0, ...extra);
    }
    return tidy(out);
  }

  /** The line above a prompt, "(the last frame; attach `S26-START.jpg` as a reference)". */
  function referencesInNote(note, ownNames) {
    if (!/\b(attach|referenc|upload|ingredient|based on|start(ing)? from|us(e|ing)\b)/i.test(note || '')) return [];
    return findImageFiles(note, ownNames).map((f) => f.name);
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

  const NOTE = /^\s*\([^)]*\)/;
  const ABOUT_THE_FILE = /\b(attached|ingredient|reference|uploaded)\b/i;
  /** Only @names and notes in brackets, no sentence. */
  const isNameLine = (line) => !line.replace(IMAGE_FILE, '').replace(/\([^)]*\)/g, '').replace(new RegExp('@' + NAME, 'gu'), '').trim();

  /**
   * Reads the "@Name" lines at the top of a prompt.
   *   "@Gordol (attached ingredient)"  -> chip Gordol, the note in brackets is dropped
   *   "@gordol @A a man running"       -> chip gordol, chip A, text "a man running"
   *   "@gordol (in a red coat) runs"   -> chip gordol, text "(in a red coat) runs"
   * Everything after those lines is kept as plain text (an @Name further down
   * stays plain text, so lock lines like "If the @Gordolak ingredient is
   * attached" never add a character by accident).
   */
  function parsePromptText(raw) {
    const lines = normalizeNewlines(raw).split('\n');
    let i = 0;
    while (i < lines.length && !lines[i].trim()) i++;
    const segs = [];
    while (i < lines.length && (LINE_STARTS_WITH_MENTION.test(lines[i]) || STARTS_WITH_QUOTED_FILE.test(lines[i]))) {
      const line = lines[i].trim();
      const nameLine = isNameLine(line);
      const noteAt = (at) => {
        const note = (line.slice(at).match(NOTE) || [''])[0];
        return nameLine || ABOUT_THE_FILE.test(note) ? note.length : 0;
      };
      let pos = 0;
      while (pos < line.length) {
        const rest = line.slice(pos);
        const file = rest.startsWith('@') && [...rest.matchAll(IMAGE_FILE)][0];
        if (file && file.index === 0) {
          segs.push({ t: 'm', name: (file[1] || file[2]).split(/[\\/]/).pop().trim(), ref: true });
          pos += file[0].length;
          pos += noteAt(pos);
          continue;
        }
        const m = rest.match(MENTION_AT_START);
        if (m) {
          segs.push({ t: 'm', name: m[1] });
          pos += m[0].length;
          pos += noteAt(pos);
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
    // followed by a fenced block, maybe with a note in between
    const re = /\*\*\s*IMAGE PROMPT\b([^*\n]*)\*\*([^\n]*(?:\n(?!\s*(?:```|~~~|#{1,6}\s))(?![^\n]*(?:(?:IMAGE|VIDEO)\s+PROMPT|image-to-video))[^\n]*)*)\n\s*(```|~~~)[^\n]*\n(?:([\s\S]*?)\n)??\s*\3/gi;
    const out = [];
    let m;
    while ((m = re.exec(text))) {
      const label = m[1].replace(/^[\s·•:|\-–—]+/, '').replace(/`/g, '').trim();
      const plain = label.replace(/\([^)]*\)/g, '').replace(/\s*[·:|–—]\s*/g, ' ').trim();
      const title = lastHeadingBefore(text, m.index);
      let id = '';
      let name = '';
      let word = false;
      if (/^[A-Z]{1,4}[-_]?\d/i.test(label)) {
        id = label.split(/\s+/)[0];
        // "S01 · FIRST FRAME" is saved as "S01 FIRST FRAME"
        name = plain;
      } else {
        const shot = (title.match(/^([A-Z]{1,4}[-_]?\d+[A-Z0-9-]*)/i) || [])[1] || '';
        const letter = (label.match(/^([A-Z])\b/) || [])[1] || '';
        id = [shot, letter].filter(Boolean).join('-');
        // "IMAGE PROMPT · Garden at night" is a name too, "Image prompt A" is only a letter
        if (/^\s*[·•:|\-–—]/.test(m[1]) && plain.length > 1) {
          name = [shot, plain].filter(Boolean).join(' ');
          word = true;
        }
      }
      out.push({ id, name, word, title, note: m[2], body: m[4] || '' });
    }
    // Words that stand above several prompts name none of them.
    const same = (a, b) => a.name.toLowerCase() === b.name.toLowerCase();
    const repeated = out.filter((b) => b.word && out.some((o) => o !== b && same(o, b)));
    for (const b of repeated) b.name = '';
    return out;
  }

  /**
   * The fenced code blocks of a text. A fence can be indented (in a list) and longer than three
   * marks. The block ends at a fence that is at least as long, or at the end of the file.
   */
  function findFences(text) {
    const out = [];
    let index = 0;
    let open = null;
    for (const line of text.split('\n')) {
      const [, indent, marks, rest] = line.match(/^([ \t]*)(`{3,}|~{3,})([^`]*)$/) || [];
      if (open && marks && marks.startsWith(open.marks) && !rest.trim()) open = null;
      else if (open) open.lines.push(line.replace(open.indent, ''));
      else if (marks) out.push((open = { index, marks, lang: rest.trim(), lines: [], indent: new RegExp(`^[ \\t]{0,${indent.length}}`) }));
      index += line.length + 1;
    }
    return out;
  }

  function splitCodeBlocks(text) {
    const out = [];
    for (const { index, lang, lines } of findFences(text)) {
      if (lang && CODE_LANGS_TO_SKIP.test(lang)) continue;
      const before = text.slice(Math.max(0, index - 300), index).split('\n').filter((l) => l.trim()).slice(-2).join(' ');
      if (/VIDEO\s+PROMPT|image-to-video/i.test(before)) continue;
      const above = text.slice(0, index).trimEnd().split('\n').pop();
      out.push({ id: '', title: lastHeadingBefore(text, index), note: /^\s*(#|```|~~~)/.test(above) ? '' : above, body: lines.join('\n') });
    }
    return out;
  }

  const LIST_MARKER = /^\s*(?:[-*•+]\s+|(?:prompt\s*)?\p{Nd}+\s*[.):\-]\s+)/iu;

  function cleanLines(text) {
    return text
      .split('\n')
      .map((l) => (/^\s*#{1,6}\s/.test(l) ? '' : l)) // headings; the empty line keeps the prompts around them apart
      .map((l) => (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(l) ? '' : l)) // rules
      .filter((l) => !/^\s*\|.*\|\s*$/.test(l)); // table rows
  }

  /** The prompts of a list without blank lines in between, or null. A prompt can go on in the next, indented line. */
  function listItems(lines) {
    if (lines.every((l) => LIST_MARKER.test(l))) return lines.length > 1 ? lines : null;
    const depth = (l) => l.search(/\S/);
    const items = [];
    for (const l of lines) {
      if (depth(l) > depth(lines[0])) items[items.length - 1] += '\n' + l.trim();
      else if (LIST_MARKER.test(l)) items.push(l);
      else return null;
    }
    return items.length > 1 ? items : null;
  }

  function splitParagraphs(text) {
    const out = [];
    const paras = cleanLines(text).join('\n').split(/\n\s*\n/);
    for (const p of paras) {
      const lines = p.split('\n').filter((l) => l.trim());
      if (!lines.length) continue;
      const items = listItems(lines);
      if (items) {
        for (const l of items) out.push({ id: '', title: '', body: l.replace(LIST_MARKER, '') });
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
   * content: a text, or the bytes of a file (ArrayBuffer)
   * mode: 'auto' | 'image-blocks' | 'code' | 'paragraphs' | 'lines'
   * returns { mode, prompts: [{ id, name, title, segs }] }; name is set only when it is more than the id
   */
  function parseFile(content, mode) {
    const text = dropProperties(normalizeNewlines(content instanceof ArrayBuffer ? decode(content) : content));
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
      const own = [b.id, b.word ? '' : b.name, shotId(b.title)];
      const segs = addReferences(parsePromptText(b.body), own, referencesInNote(b.note, own));
      if (!segs.some((s) => s.t === 'x' && s.text.trim())) return; // nothing to say
      let id = b.id || String(n + 1).padStart(3, '0');
      const count = (seen.get(id) || 0) + 1;
      seen.set(id, count);
      if (count > 1) id += '-' + count;
      const p = { id, title: b.title || '', segs };
      if (b.name && b.name !== b.id) p.name = b.name;
      prompts.push(p);
    });
    return { mode: used, prompts };
  }

  /**
   * For a file that is added again: the earlier prompt that belongs to each new one, or undefined.
   * IMAGE PROMPT blocks have names of their own. Other prompts are only numbered, and the numbers
   * move when one is added or removed, so they are found by their text.
   */
  function findEarlier(file, before) {
    const named = file.mode === 'image-blocks';
    const key = (p) => (named ? p.id : p.segs.map((s) => s.name || s.text).join(' ').replace(/\s+/g, ' ').trim());
    const earlier = new Map();
    for (const p of before.prompts) earlier.set(key(p), [...(earlier.get(key(p)) || []), p]);
    return file.prompts.map((p) => (earlier.get(key(p)) || []).shift());
  }

  /** "S01a · Weight training" -> "S01a" */
  function shotId(title) {
    return (String(title || '').match(/^[`*]*([A-Z]{1,4}[-_]?\d+[A-Z0-9_-]*)(?![\p{L}\p{N}])/iu) || [])[1] || '';
  }

  /** The name a prompt's image is saved under, without the .jpg: its name in the file, else its heading, else "file-001". */
  function downloadName(prompt, fileName) {
    const title = String(prompt.title || '').replace(/[`*]/g, '').trim();
    let name = prompt.name;
    if (!name && !/^\d+(-\d+)?$/.test(prompt.id)) name = prompt.id;
    if (!name) name = shotId(title) || (title.length <= 60 ? title : title.slice(0, 60).replace(/\s+\S*$/, ''));
    if (!name) name = String(fileName || 'image').replace(/\.\w+$/, '') + '-' + prompt.id;
    return safeFileName(name.replace(/\.(png|jpe?g|webp)$/i, ''));
  }

  /** Leaves out what Windows doesn't allow in a file name. */
  function safeFileName(name) {
    const s = String(name).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').replace(/^[\s.-]+|[\s.-]+$/g, '').slice(0, 120).trim();
    return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s) ? s + '_' : s || 'image';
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
      const aliases = [left, ...right.split(/[,،]/).map((s) => s.trim().replace(/^@/, '')).filter(Boolean)];
      list.push({ flowName: left, aliases });
    }
    return list;
  }

  function resolveName(name, table) {
    const n = String(name).toLowerCase();
    for (const c of table) if (c.aliases.some((a) => a.toLowerCase() === n)) return c.flowName;
    return name;
  }

  const ADDRESS = /(?:https?:\/\/|www\.)\S+|[^\s@]+@[^\s@]+\.[^\s@]+/gi; // web and e-mail addresses

  /** Characters whose name (or another name) appears in the text, in order. */
  function findNamesInText(text, table) {
    const hits = [];
    for (const c of table)
      for (const a of c.aliases) {
        const re = new RegExp('(?<![\\p{L}\\p{N}_])' + escapeRe(a) + '(?![\\p{L}\\p{N}_])', 'giu');
        for (const m of text.matchAll(re)) hits.push({ name: c.flowName, at: m.index, end: m.index + m[0].length });
      }
    // "Luna 2" and "Baby Luna" are not Luna
    const inside = (a, b) => b.at <= a.at && a.end <= b.end && b.end - b.at > a.end - a.at;
    const whole = hits.filter((a) => !hits.some((b) => inside(a, b)));
    return [...new Set(whole.sort((a, b) => a.at - b.at).map((h) => h.name))];
  }

  /** "گردول‌ها" is the character گردول with a Persian ending, unless the list has the whole word as a name. */
  function splitEnding(name, table) {
    const listed = (n) => table.some((c) => c.aliases.some((a) => a.toLowerCase() === n.toLowerCase()));
    if (listed(name)) return [name, ''];
    for (let at = name.lastIndexOf('\u200c'); at > 0; at = name.lastIndexOf('\u200c', at - 1))
      if (listed(name.slice(0, at))) return [name.slice(0, at), name.slice(at)];
    return [name, ''];
  }

  /**
   * The final segments sent to Flow: @names mapped to Flow character names,
   * and (if the prompt has no @names) characters found by name in the text.
   * With references off, image file names stay plain text.
   */
  function buildSegments(prompt, table, detectNames, references) {
    let segs = [];
    let ending = ''; // goes back to the text after the name
    for (const s of prompt.segs) {
      if (s.t === 'x') segs.push({ ...s, text: ending + (ending && /^[^\s.,،;؛:!?؟)]/.test(s.text) ? ' ' : '') + s.text });
      else if (ending) segs.push({ t: 'x', text: ending + ' ' });
      ending = '';
      if (s.t !== 'm') continue;
      if (s.ref) segs.push(references === false ? { t: 'x', text: s.name } : { ...s });
      else {
        const [name, rest] = splitEnding(s.name, table);
        segs.push({ t: 'm', name: resolveName(name, table) });
        ending = rest;
      }
    }
    if (ending) segs.push({ t: 'x', text: ending });
    if (references === false) segs = joinWords(segs);
    if (!segs.some((s) => s.t === 'm' && !s.ref) && detectNames) {
      const body = segs.map((s) => (s.t === 'x' ? s.text : ' ')).join('').replace(ADDRESS, ' ').replace(IMAGE_FILE, ' '); // "Gordol.png" is not Gordol
      segs = [...findNamesInText(body, table).map((name) => ({ t: 'm', name })), ...segs];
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

  /** Joins neighbouring texts, with a space where a chip used to be. */
  function joinWords(segs) {
    const out = [];
    for (const s of segs) {
      const last = out[out.length - 1];
      if (s.t !== 'x' || !last || last.t !== 'x') out.push({ ...s });
      else last.text += (/\s$/.test(last.text) || /^[\s.,;:!?)\]]/.test(s.text) ? '' : ' ') + s.text;
    }
    return out;
  }

  function promptPreview(segs, max) {
    const start = segs.findIndex((s) => s.t === 'x'); // the chips before it are shown as chips; an image named further on is part of its sentence
    const words = segs.filter((s, i) => s.t === 'x' || (s.ref && i > start)).map((s) => s.text || s.name);
    const t = words.join(' ').replace(/\s+/g, ' ').replace(/ ([.,;:!?])/g, '$1').trim();
    return t.length > (max || 90) ? t.slice(0, max || 90) + '…' : t;
  }

  const api = { parseFile, findEarlier, parsePromptText, parseCharacterTable, resolveName, findNamesInText, buildSegments, joinWords, promptPreview, findImageFiles, isImageFile, stem, downloadName, safeFileName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FlowBatchParser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
