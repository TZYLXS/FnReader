'use strict';
// 服务端 SQLite 记录（可随数据目录跨设备部署）
// 记录：搜索历史、书名搜索结果、源关系、书-源关系、本地 md / 电子书→md、目录记录、代理设备评分
const path = require('node:path');
const fs = require('node:fs');

let db = null;
let enabled = false;

function safe(fn, fallback = null) {
  try {
    return fn();
  } catch (e) {
    return fallback;
  }
}

function init(dataDir) {
  if (db) return db;
  const file = path.join(dataDir, 'legado.db');
  try {
    const { DatabaseSync } = require('node:sqlite');
    fs.mkdirSync(dataDir, { recursive: true });
    db = new DatabaseSync(file);
    db.exec(`
      PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS search_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT, at INTEGER, found INTEGER, via TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_search_key ON search_history(key);
      CREATE TABLE IF NOT EXISTS book_search (
        id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT, name TEXT, author TEXT,
        book_url TEXT, source_url TEXT, source_name TEXT, found INTEGER, at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_book_search_key ON book_search(key);
      CREATE TABLE IF NOT EXISTS sources_relation (
        source_url TEXT PRIMARY KEY, source_name TEXT, group_name TEXT,
        ok_count INTEGER DEFAULT 0, fail_count INTEGER DEFAULT 0, last_ok_at INTEGER, updated_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS book_source (
        book_url TEXT, source_url TEXT, first_seen INTEGER, last_seen INTEGER,
        PRIMARY KEY (book_url, source_url)
      );
      CREATE TABLE IF NOT EXISTS local_md (
        sha1 TEXT PRIMARY KEY, name TEXT, path TEXT, chapters INTEGER, chars INTEGER, updated_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS book_md (
        sha1 TEXT PRIMARY KEY, format TEXT, source_path TEXT, md_path TEXT,
        chapters INTEGER, chars INTEGER, updated_at INTEGER
      );
      CREATE TABLE IF NOT EXISTS toc_records (
        book_url TEXT PRIMARY KEY, source_url TEXT, chapters INTEGER, fetched_at INTEGER, hash TEXT
      );
      CREATE TABLE IF NOT EXISTS device_scores (
        device_id TEXT PRIMARY KEY, name TEXT, model TEXT, score INTEGER, handled INTEGER,
        counts TEXT, online INTEGER, updated_at INTEGER
      );
    `);
    enabled = true;
  } catch (e) {
    enabled = false;
    db = null;
  }
  return db;
}

function stmt(sql) {
  if (!db) return null;
  return safe(() => db.prepare(sql));
}

function recordSearch(key, found, via = 'web') {
  const st = stmt('INSERT INTO search_history (key, at, found, via) VALUES (?, ?, ?, ?)');
  if (st) safe(() => st.run(String(key || '').slice(0, 120), Date.now(), Number(found) || 0, String(via || 'web')));
}

function recordBookSearch(key, books, via = 'web') {
  if (!db || !Array.isArray(books)) return;
  const st = stmt('INSERT INTO book_search (key,name,author,book_url,source_url,source_name,found,at) VALUES (?,?,?,?,?,?,?,?)');
  if (!st) return;
  safe(() => {
    for (const b of books.slice(0, 200)) {
      st.run(String(key || '').slice(0, 120), String(b.name || ''), String(b.author || ''), String(b.bookUrl || ''),
        String(b.origin || ''), String(b.originName || ''), 1, Date.now());
    }
  });
}

function recordSourceRelation(source, ok = true) {
  if (!db || !source) return;
  const st = stmt(`INSERT INTO sources_relation (source_url,source_name,group_name,ok_count,fail_count,last_ok_at,updated_at)
    VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(source_url) DO UPDATE SET source_name=excluded.source_name, group_name=excluded.group_name,
      ok_count=sources_relation.ok_count+excluded.ok_count, fail_count=sources_relation.fail_count+excluded.fail_count,
      last_ok_at=COALESCE(excluded.last_ok_at, sources_relation.last_ok_at), updated_at=excluded.updated_at`);
  const now = Date.now();
  safe(() => st.run(String(source.bookSourceUrl || ''), String(source.bookSourceName || ''),
    String(source.bookSourceGroup || ''), ok ? 1 : 0, ok ? 0 : 1, ok ? now : null, now));
}

function recordBookSource(bookUrl, sourceUrl) {
  if (!db || !bookUrl || !sourceUrl) return;
  const st = stmt(`INSERT INTO book_source (book_url,source_url,first_seen,last_seen) VALUES (?,?,?,?)
    ON CONFLICT(book_url,source_url) DO UPDATE SET last_seen=excluded.last_seen`);
  const now = Date.now();
  safe(() => st.run(String(bookUrl), String(sourceUrl), now, now));
}

function recordLocalMd(info = {}) {
  if (!db || !info.sha1) return;
  const st = stmt(`INSERT INTO local_md (sha1,name,path,chapters,chars,updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(sha1) DO UPDATE SET name=excluded.name,path=excluded.path,chapters=excluded.chapters,chars=excluded.chars,updated_at=excluded.updated_at`);
  safe(() => st.run(String(info.sha1), String(info.name || ''), String(info.path || ''),
    Number(info.chapters) || 0, Number(info.chars) || 0, Date.now()));
}

function recordBookMd(info = {}) {
  if (!db || !info.sha1) return;
  const st = stmt(`INSERT INTO book_md (sha1,format,source_path,md_path,chapters,chars,updated_at) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(sha1) DO UPDATE SET format=excluded.format,source_path=excluded.source_path,md_path=excluded.md_path,
      chapters=excluded.chapters,chars=excluded.chars,updated_at=excluded.updated_at`);
  safe(() => st.run(String(info.sha1), String(info.format || ''), String(info.sourcePath || ''),
    String(info.mdPath || ''), Number(info.chapters) || 0, Number(info.chars) || 0, Date.now()));
}

function recordToc(bookUrl, sourceUrl, chapters) {
  if (!db || !bookUrl) return;
  const st = stmt(`INSERT INTO toc_records (book_url,source_url,chapters,fetched_at,hash) VALUES (?,?,?,?,?)
    ON CONFLICT(book_url) DO UPDATE SET source_url=excluded.source_url,chapters=excluded.chapters,fetched_at=excluded.fetched_at,hash=excluded.hash`);
  const len = Array.isArray(chapters) ? chapters.length : Number(chapters) || 0;
  const hash = require('node:crypto').createHash('sha1').update(String(bookUrl) + '#' + len + '#' + Date.now()).digest('hex').slice(0, 16);
  safe(() => st.run(String(bookUrl), String(sourceUrl || ''), len, Date.now(), hash));
}

function syncDeviceScores(devices) {
  if (!db || !Array.isArray(devices)) return;
  const st = stmt(`INSERT INTO device_scores (device_id,name,model,score,handled,counts,online,updated_at) VALUES (?,?,?,?,?,?,?,?)
    ON CONFLICT(device_id) DO UPDATE SET name=excluded.name,model=excluded.model,score=excluded.score,handled=excluded.handled,
      counts=excluded.counts,online=excluded.online,updated_at=excluded.updated_at`);
  const now = Date.now();
  safe(() => {
    for (const d of devices) {
      st.run(String(d.id || ''), String(d.name || ''), String(d.model || ''), Number(d.score) || 0,
        Number(d.handled) || 0, JSON.stringify(d.counts || {}), d.online ? 1 : 0, now);
    }
  });
}

const TABLES = new Set(['search_history', 'book_search', 'sources_relation', 'book_source', 'local_md', 'book_md', 'toc_records', 'device_scores']);

function stats() {
  if (!db) return { ok: false, error: 'SQLite 不可用' };
  const out = { ok: true, file: 'legado.db' };
  for (const t of TABLES) {
    out[t] = safe(() => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n) || 0, 0);
  }
  return out;
}

function query(table, limit = 100) {
  if (!db) return [];
  const t = String(table || '');
  if (!TABLES.has(t)) throw new Error('表名不合法');
  const n = Math.max(1, Math.min(500, Number(limit) || 100));
  return safe(() => db.prepare(`SELECT * FROM ${t} ORDER BY rowid DESC LIMIT ${n}`).all(), []) || [];
}

module.exports = { init, recordSearch, recordBookSearch, recordSourceRelation, recordBookSource, recordLocalMd, recordBookMd, recordToc, syncDeviceScores, stats, query, isEnabled: () => enabled };
