'use strict';
// 本地解析 + 客户端分片入库
const fs = require('node:fs');
const { parseEpub } = require('./epub');
const { parseMobi } = require('./mobi');
const { parsePdf } = require('./pdf');
const { parseTxt } = require('./text');
const { mdToChapters } = require('../markdown');
const { nbToMarkdown } = require('./nb');
const { splitTxtChapters } = require('../txtrule');
const { clean } = require('./html');
const store = require('./store');

const SCHEMA = 'fnreader.ebook.v1';

/** 读取配置里的正整数上限；0 或非法 = 不限制 */
function cfgLimit(key, dflt) {
  try {
    const root = require('../store');
    const v = Number(root.config && root.config[key]);
    if (!Number.isFinite(v) || v < 0) return dflt;
    return v;
  } catch {
    return dflt;
  }
}

function maxChapters() {
  const n = cfgLimit('ebookMaxChapters', 0);
  return n > 0 ? Math.floor(n) : 0;
}

function maxPartChapters() {
  const n = cfgLimit('ebookPartMaxChapters', 200);
  return n > 0 ? Math.floor(n) : 0;
}

function fail(code, message) {
  const err = new Error(message || code);
  err.code = code;
  return err;
}

function parseByFormat(buf, format, name, file, opts = {}) {
  if (format === 'epub') return parseEpub(buf, { name, maxChapters: opts.maxChapters || 0 });
  if (format === 'mobi') return parseMobi(buf, { name });
  if (format === 'pdf') return parsePdf(buf, { name, file });
  if (format === 'txt') {
    const r = splitTxtChapters(buf.toString('utf8'), name);
    if (r.chapters && r.chapters.length > 1) {
      return {
        meta: { title: name, author: '' },
        chapters: r.chapters,
        chars: r.chapters.reduce((n, c) => n + c.paragraphs.reduce((m, p) => m + (p.t || '').length, 0), 0),
        rule: r.rule,
      };
    }
  }
  if (format === 'nb') {
    const md = nbToMarkdown(buf).markdown;
    const chapters = mdToChapters(md, name);
    return { meta: { title: name, author: '' }, chapters, chars: chapters.reduce((n, c) => n + c.paragraphs.reduce((m, p) => m + (p.t || '').length, 0), 0) };
  }
  if (format === 'md') {
    const chapters = mdToChapters(buf.toString('utf8'), name);
    return { meta: { title: name, author: '' }, chapters, chars: chapters.reduce((n, c) => n + c.paragraphs.reduce((m, p) => m + (p.t || '').length, 0), 0) };
  }
  return parseTxt(buf, { name });
}

function buildToc(chapters) {
  return chapters.map((ch, index) => ({
    id: 'ch' + String(index + 1).padStart(4, '0'),
    title: String(ch.title || `第 ${index + 1} 章`).replace(/^#+\s*/, ''),
    level: ch.level || 1,
    index,
  }));
}

/** 服务端本机解析一本，直接落盘 */
function parseLocal(dataDir, entry) {
  const file = entry.file;
  if (!fs.existsSync(file)) throw fail('missing', '原文件不存在');
  const buf = fs.readFileSync(file);
  const cap = maxChapters();
  const parsed = parseByFormat(buf, entry.format, entry.name, entry.file, { maxChapters: cap });
  if (!parsed.chapters || !parsed.chapters.length) throw fail('corrupt', '解析不出任何章节');
  if (cap > 0 && parsed.chapters.length > cap) throw fail('too-large', `章节数超过 ${cap}：${parsed.chapters.length}`);

  const toc = buildToc(parsed.chapters);
  const stats = {
    chapters: parsed.chapters.length,
    chars: parsed.chars || 0,
  };
  const book = {
    schema: SCHEMA,
    sha1: entry.sha1,
    format: entry.format,
    name: entry.name,
    meta: { ...parsed.meta, title: clean(parsed.meta.title || entry.name) },
    toc,
    stats,
    source: 'server',
    status: 'complete',
    updatedAt: Date.now(),
  };

  store.resetChapters(dataDir, entry.sha1);
  store.writeBook(dataDir, entry.sha1, book);
  parsed.chapters.forEach((ch, index) => {
    store.writeChapter(dataDir, entry.sha1, {
      schema: SCHEMA,
      sha1: entry.sha1,
      index,
      id: toc[index].id,
      title: toc[index].title,
      paragraphs: ch.paragraphs,
    });
  });
  store.upsertEntry(dataDir, {
    sha1: entry.sha1,
    status: 'complete',
    source: 'server',
    chapters: toc.length,
    parts: 1,
    totalParts: 1,
    error: '',
  });
  return { chapters: toc.length, chars: stats.chars, meta: book.meta, toc };
}

/** 校验客户端上传的分片并写盘 */
/** TRE 解析端（FnParse）：直接回传整本/分片 Markdown，服务端落盘后按目录拆章 */
function acceptMdPart(dataDir, entry, seq, total, payload) {
  const schema = String(payload.schema || SCHEMA);
  if (schema !== SCHEMA) throw fail('schema', 'schema 不匹配');
  if (!payload.sha1 || String(payload.sha1).toLowerCase() !== entry.sha1) throw fail('sha1', 'sha1 不一致');
  if (!Number.isInteger(total) || total < 1 || total > 10000) throw fail('total', 'total 不合法');
  if (!Number.isInteger(seq) || seq < 0 || seq >= total) throw fail('seq', 'seq 不合法');
  const md = typeof payload.md === 'string' ? payload.md : '';
  if (!md && seq !== 0) throw fail('md', '分片缺少 md');
  if (md.length > 4 * 1024 * 1024) throw fail('too-large', '单片 Markdown 超过 4MB');

  const dir = require('node:path').join(require('./store').bookDir(dataDir, entry.sha1), 'md');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(require('node:path').join(dir, String(seq).padStart(4, '0') + '.md'), md, 'utf8');

  if (seq === 0) {
    let tocIn = Array.isArray(payload.toc) ? payload.toc : [];
    if (!tocIn.length) {
      // 整本 md 未带 toc：按最小级别的 # 标题推导目录；没有标题就单章
      const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
      const heads = [];
      let fence = false;
      for (const line of lines) {
        if (/^\s*```/.test(line)) { fence = !fence; continue; }
        if (fence) continue;
        const m = line.match(/^(#{1,6})\s+(.+)$/);
        if (m) heads.push({ level: m[1].length, title: m[2].trim() });
      }
      // 选“有至少 2 个标题的最小级别”，避免把整本 md 的 # 书名当成唯一章节
      const byLevel = new Map();
      for (const h of heads) byLevel.set(h.level, (byLevel.get(h.level) || 0) + 1);
      let pickLevel = 0;
      for (const lv of [...byLevel.keys()].sort((a, b) => a - b)) {
        if (byLevel.get(lv) >= 2) { pickLevel = lv; break; }
      }
      if (!pickLevel && heads.length) pickLevel = Math.min(...heads.map((h) => h.level));
      const picked = heads.filter((h) => h.level === pickLevel);
      tocIn = picked.length
        ? picked.map((h, i) => ({ id: 'ch' + String(i + 1).padStart(4, '0'), title: h.title, level: h.level }))
        : [{ id: 'ch0001', title: '正文', level: 1 }];
    }
    const toc = tocIn.map((t, i) => ({
      id: String(t.id || 'ch' + String(i + 1).padStart(4, '0')),
      title: String(t.title || `第 ${i + 1} 章`).replace(/^#+\s*/, ''),
      level: Math.max(1, Math.min(6, Number(t.level) || 1)),
      index: i,
    }));
    store.writeBook(dataDir, entry.sha1, {
      schema: SCHEMA,
      sha1: entry.sha1,
      format: entry.format,
      name: entry.name,
      meta: payload.meta || { title: entry.name },
      toc,
      stats: { chapters: toc.length, parts: total, chars: 0 },
      source: 'tre',
      output: 'md',
      status: 'partial',
      updatedAt: Date.now(),
    });
    store.markPart(dataDir, entry.sha1, 0);
    store.upsertEntry(dataDir, { sha1: entry.sha1, status: 'partial', source: 'tre', chapters: toc.length, totalParts: total, error: '' });
    return { mdBytes: md.length, total, toc: toc.length };
  }

  store.markPart(dataDir, entry.sha1, seq);
  const received = store.receivedParts(dataDir, entry.sha1);
  store.upsertEntry(dataDir, { sha1: entry.sha1, parts: received.length, totalParts: total, source: 'tre' });
  return { mdBytes: md.length, total, received: received.length };
}

/** 所有分片到齐后：拼接 Markdown，按目录标题拆章并落盘 */
function finalizeMdBook(dataDir, entry) {
  const book = store.readBook(dataDir, entry.sha1);
  if (!book || !book.toc) throw fail('no-toc', '没有目录');
  const dir = require('node:path').join(store.bookDir(dataDir, entry.sha1), 'md');
  const files = fs.readdirSync(dir).filter((f) => /\.md$/.test(f)).sort();
  const md = files.map((f) => fs.readFileSync(require('node:path').join(dir, f), 'utf8')).join('');
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const titleOf = (line) => String(line || '').replace(/^#+\s*/, '').trim();
  // 按目录标题直接归章（整本 md 前面可能有 # 书名 / > 元信息，不属于任何章节）
  const tocIndex = new Map();
  book.toc.forEach((t, i) => tocIndex.set(String(t.title || '').trim(), i));
  const chapters = book.toc.map((_, i) => ({ index: i, lines: [] }));
  let cur = -1;
  for (const line of lines) {
    const t = titleOf(line);
    const isHead = /^#{1,6}\s+/.test(line);
    if (isHead) {
      if (tocIndex.has(t)) { cur = tocIndex.get(t); continue; }
      if (cur < 0) continue; // 首个章标题之前的书名/元信息直接忽略
      chapters[cur].lines.push(line);
      continue;
    }
    if (cur >= 0) chapters[cur].lines.push(line);
  }
  const outToc = book.toc.map((t, i) => ({ ...t, index: i }));
  for (let i = 0; i < outToc.length; i++) {
    const ch = chapters[i] || { lines: [] };
    const paragraphs = ch.lines
      .map((x) => String(x).trimEnd())
      .filter((x) => x.trim())
      .map((t) => ({ k: 'p', t }));
    const chapterMd = paragraphs.map((p) => p.t).join('\n\n');
    store.writeChapter(dataDir, entry.sha1, {
      schema: SCHEMA,
      sha1: entry.sha1,
      index: i,
      id: outToc[i].id,
      title: outToc[i].title,
      paragraphs,
      markdown: chapterMd,
    });
  }
  book.status = 'complete';
  book.stats = { chapters: outToc.length, parts: book.stats && book.stats.parts, chars: md.length, mdBytes: Buffer.byteLength(md) };
  book.updatedAt = Date.now();
  store.writeBook(dataDir, entry.sha1, book);
  store.upsertEntry(dataDir, { sha1: entry.sha1, status: 'complete', source: 'tre', chapters: outToc.length, chars: md.length, parts: book.stats.parts || 0, error: '' });
  return { chapters: outToc.length, chars: md.length, mdBytes: Buffer.byteLength(md) };
}

function acceptPart(dataDir, entry, seq, total, payload) {
  if (payload && (payload.output === 'md' || typeof payload.md === 'string')) {
    const r = acceptMdPart(dataDir, entry, seq, total, payload);
    const received = store.receivedParts(dataDir, entry.sha1);
    if (received.length >= total && total > 0) {
      const fin = finalizeMdBook(dataDir, entry);
      return { ...r, ...fin, done: true };
    }
    return r;
  }
  if (!payload || payload.schema !== SCHEMA) throw fail('schema', 'schema 不匹配');
  if (!payload.sha1 || payload.sha1 !== entry.sha1) throw fail('sha1', 'sha1 不一致');
  if (!Number.isInteger(total) || total < 1 || total > 10000) throw fail('total', 'total 不合法');
  if (!Number.isInteger(seq) || seq < 0 || seq >= total) throw fail('seq', 'seq 不合法');

  if (seq === 0) {
    if (!Array.isArray(payload.toc) || !payload.toc.length) throw fail('toc', 'part0 缺少 toc');
    const capToc = maxChapters();
    if (capToc > 0 && payload.toc.length > capToc) throw fail('too-large', `目录超过 ${capToc} 条`);
    // part0 只能传一次：已有登记/章节时拒绝重传，避免新旧目录串章
    if (store.readBook(dataDir, entry.sha1) && store.receivedParts(dataDir, entry.sha1).length > 0) {
      throw fail('toc-locked', 'part0 已存在，重传会导致章节串位；需要重建请先调 /api/ebook/reparse');
    }
    const tocOnly = payload.tocOnly === true && total === 1;
    const toc = payload.toc.map((t, i) => ({
      id: String(t.id || 'ch' + String(i + 1).padStart(4, '0')),
      title: String(t.title || `第 ${i + 1} 章`),
      level: Math.max(1, Math.min(6, Number(t.level) || 1)),
      index: i,
    }));
    const book = {
      schema: SCHEMA,
      sha1: entry.sha1,
      format: entry.format,
      name: entry.name,
      meta: payload.meta || { title: entry.name },
      toc,
      stats: {
        chapters: toc.length,
        parts: total,
        chars: Number(payload.stats && payload.stats.chars) || 0,
      },
      source: 'device',
      status: tocOnly ? 'toc-only' : 'partial',
      tocOnly: tocOnly || undefined,
      updatedAt: Date.now(),
    };
    if (tocOnly) book.stats.parts = 0;
    store.writeBook(dataDir, entry.sha1, book);
    store.markPart(dataDir, entry.sha1, 0);
    store.upsertEntry(dataDir, {
      sha1: entry.sha1,
      status: tocOnly ? 'toc-only' : 'partial',
      source: 'device',
      chapters: toc.length,
      parts: tocOnly ? 0 : store.receivedParts(dataDir, entry.sha1).length,
      totalParts: tocOnly ? 0 : total,
      error: '',
    });
    return { chapters: toc.length, total, tocOnly };
  }

  if (!Array.isArray(payload.chapters) || !payload.chapters.length) throw fail('chapters', '分片里没有章节');
  const capPart = maxPartChapters();
  if (capPart > 0 && payload.chapters.length > capPart) throw fail('too-large', `单片章节超过 ${capPart}`);

  const book = store.readBook(dataDir, entry.sha1);
  if (!book || !book.toc) throw fail('no-toc', '还没收到 part0');

  for (const ch of payload.chapters) {
    const index = Number(ch.index);
    if (!Number.isInteger(index) || index < 0 || index >= book.toc.length) throw fail('index', '章节号越界');
    if (!Array.isArray(ch.paragraphs)) throw fail('paragraphs', '章节缺少 paragraphs');
    const paragraphs = ch.paragraphs
      .map((p) => ({ k: String((p && p.k) || 'p').slice(0, 8), t: String((p && p.t) || '') }))
      .filter((p) => p.t || p.k === 'hr');
    store.writeChapter(dataDir, entry.sha1, {
      schema: SCHEMA,
      sha1: entry.sha1,
      index,
      id: book.toc[index].id,
      title: book.toc[index].title,
      paragraphs,
    });
  }
  store.markPart(dataDir, entry.sha1, seq);

  // 目录先行（toc-only）收到正文后自动升级
  if (book.tocOnly) {
    delete book.tocOnly;
    book.status = 'partial';
    book.stats = book.stats || {};
    book.stats.parts = total;
    book.updatedAt = Date.now();
    store.writeBook(dataDir, entry.sha1, book);
  }

  const received = store.receivedParts(dataDir, entry.sha1);
  const complete = received.length >= total;
  if (complete) {
    book.status = 'complete';
    book.source = 'device';
    book.updatedAt = Date.now();
    store.writeBook(dataDir, entry.sha1, book);
    store.upsertEntry(dataDir, { sha1: entry.sha1, status: 'complete', source: 'device', chapters: book.toc.length, parts: received.length });
  } else {
    store.upsertEntry(dataDir, { sha1: entry.sha1, status: 'partial', parts: received.length });
  }
  return { chapters: book.toc.length, total, received, complete };
}

module.exports = { SCHEMA, parseLocal, acceptPart, acceptMdPart, finalizeMdBook, parseByFormat };
