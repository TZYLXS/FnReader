'use strict';
// FnParse .nb → Markdown（服务端本地转换，不依赖 FnParse 引擎）
// 格式：8B "FNBK1\0\0\0" + int32 version + int32 gzip + 40B bookId + (gzip)JSON NbBook
const zlib = require('node:zlib');

function fail(code, msg) {
  const e = new Error(msg || code);
  e.code = code;
  return e;
}

function parseNb(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 60) throw fail('nb-short', '.nb 文件过短');
  const magic = buf.slice(0, 8).toString('binary');
  if (magic !== 'FNBK1\u0000\u0000\u0000') throw fail('nb-magic', '不是 FnParse .nb 文件');
  const version = buf.readInt32LE(8);
  const gzipFlag = buf.readInt32LE(12);
  const bookId = buf.slice(16, 56).toString('ascii').replace(/\0+$/, '');
  let payload = buf.slice(56);
  if (gzipFlag) {
    try { payload = zlib.gunzipSync(payload); } catch { throw fail('nb-gzip', '.nb 解压失败'); }
  }
  let book;
  try { book = JSON.parse(payload.toString('utf8')); } catch { throw fail('nb-json', '.nb JSON 解析失败'); }
  if (!book || !Array.isArray(book.chapters)) throw fail('nb-chapters', '.nb 缺少 chapters');
  return { version, bookId, name: String(book.name || ''), source: String(book.source || ''), bookUrl: String(book.bookUrl || ''), chapters: book.chapters };
}

function parasOf(ch) {
  if (!ch) return [];
  if (Array.isArray(ch.paras)) {
    return ch.paras.map((p) => {
      if (typeof p === 'string') return p;
      if (p && typeof p === 'object') return String(p.t || p.text || p.content || '');
      return '';
    }).filter(Boolean);
  }
  if (Array.isArray(ch.paragraphs)) return ch.paragraphs.map((p) => (typeof p === 'string' ? p : String((p && p.t) || ''))).filter(Boolean);
  const text = String(ch.text || ch.content || '');
  return text ? text.split(/\n+/).map((s) => s.trim()).filter(Boolean) : [];
}

/** NbBook → Markdown：书首 # 书名 + > 元信息，每章 ## 章名 */
function nbToMarkdown(buf) {
  const nb = parseNb(buf);
  const name = nb.name || '未命名';
  const lines = ['# ' + name, ''];
  if (nb.source) lines.push('> 来源：' + nb.source);
  if (nb.bookUrl) lines.push('> 地址：' + nb.bookUrl);
  lines.push('');
  let chars = 0;
  for (const ch of nb.chapters) {
    const title = String(ch && ch.title || '').trim() || '未命名章节';
    lines.push('## ' + title, '');
    const paras = parasOf(ch);
    for (const p of paras) {
      lines.push(p.replace(/\r/g, '').trim());
      lines.push('');
      chars += p.length;
    }
  }
  return { markdown: lines.join('\n').trim() + '\n', name, source: nb.source, bookUrl: nb.bookUrl, chapters: nb.chapters.length, chars };
}

module.exports = { parseNb, nbToMarkdown };
