'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.TRIM_PKGVAR || process.env.LEGADO_DATA || path.join(process.cwd(), 'data');
const FILES = {
  sources: path.join(DATA_DIR, 'sources.json'),
  books: path.join(DATA_DIR, 'books.json'),
  config: path.join(DATA_DIR, 'config.json'),
};
// P1-9：阅读进度单独存 progress.json（按 bookUrl 的 KV），
// 避免每次翻章都把整个 books.json（可能几 MB）同步重写一遍。
const PROGRESS_FILE = path.join(DATA_DIR, 'progress.json');
let progressMap = null;
let progressTimer = null;

function loadProgress() {
  if (progressMap) return progressMap;
  try {
    progressMap = JSON.parse(fs.readFileSync(PROGRESS_FILE, 'utf8')) || {};
  } catch {
    progressMap = {};
  }
  return progressMap;
}

function writeProgress() {
  try {
    ensureDir();
    const tmp = PROGRESS_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(loadProgress()), 'utf8');
    fs.renameSync(tmp, PROGRESS_FILE);
  } catch {
    /* 进度落盘失败不阻塞阅读 */
  }
}

/** 5 秒合并落盘：连续翻章只写一次 progress.json */
function flushProgressSoon() {
  if (progressTimer) return;
  progressTimer = setTimeout(() => {
    progressTimer = null;
    writeProgress();
  }, 5000);
  if (progressTimer.unref) progressTimer.unref();
}

const DEFAULT_CONFIG = {
  theme: 'amazon',
  fontSize: 19,
  lineHeight: 1.85,
  fontFamily: '',
  pageWidth: 720,
  // 本地电子书（Text Parsing Engine）
  ebookEnabled: true,
  // 电子书解析模式：proxy=优先手机上解析（默认），local=只用本机，off=关闭
  ebookMode: 'proxy',
  // TRE 引擎：EPUB/MOBI 是否交给在线设备代理解析
  accessMode: 'wan', // wan=必须登录（默认）/ lan=仅私网免登录
  treProxy: true,
  // 搜索 / 目录 / 正文优先派发给软总线上的独立解析引擎（失败再回退本机）
  preferRemote: false,
  treClientUrl: '',
  serviceBase: '',
  treClientToken: '',
  treClientTokenAt: 0,
  treClientTokenTtlDays: 0,
  treClientStaleMin: 15,
  // Python 工作模式：aux=辅助（TXT 下载/查重去重/缓存转换），core=接管 Node 规则引擎
  pyMode: 'aux',
  // Java 21 TOC 引擎：独立接管目录去重、过滤和排序，关闭后回退 JS
  // 书城兜底：缺封面/简介/评分时按站点补全（出版物→亚马逊，网文→起点/晋江）
  metaFallback: true,
  ebookDir: '',
  ebookScanSec: 60,
  ebookScanDepth: 3,
  ebookMaxMB: 512,
  ebookMaxChapters: 0, // 0 = 不限章节数
  ebookPartMaxChapters: 200,
  ebookFallbackEnabled: true,
  ebookFallbackAfterMin: 10,
  ebookOfflineGraceSec: 120,
  ebookLocalConcurrency: 2,
  ebookJobTtlMs: 600000,
  // 客户端传书（绕过 WebDAV）
  uploadEnabled: true,
  uploadToken: '',
  uploadMaxMB: 1024,
};

let cache = null;

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function load() {
  if (cache) return cache;
  ensureDir();
  const read = (file, fallback) => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return fallback;
    }
  };
  const normalize = (src) => {
    try {
      return require('./books').normalizeSource(src);
    } catch {
      return src;
    }
  };
  const progress = loadProgress();
  cache = {
    sources: read(FILES.sources, []).map(normalize),
    books: read(FILES.books, []).map((b) => {
      const p = b && b.bookUrl ? progress[b.bookUrl] : null;
      return p ? { ...b, ...p } : b;
    }),
    config: { ...DEFAULT_CONFIG, ...read(FILES.config, {}) },
  };
  return cache;
}

function persist(key) {
  ensureDir();
  const data = load()[key];
  const tmp = FILES[key] + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, key === 'config' ? 2 : 0), 'utf8');
  fs.renameSync(tmp, FILES[key]);
  if (key === 'config') {
    try { fs.chmodSync(FILES[key], 0o600); } catch { /* ignore */ }
  }
}

const store = {
  dataDir: DATA_DIR,
  get sources() {
    return load().sources;
  },
  // 兼容旧写法：允许直接赋值 store.sources = [...]（等价 saveSources）
  set sources(list) {
    if (Array.isArray(list)) this.saveSources(list);
  },
  get books() {
    return load().books;
  },
  get config() {
    return load().config;
  },
  saveSources(list) {
    load().sources = list;
    persist('sources');
  },
  saveBooks(list) {
    load().books = list;
    persist('books');
  },
  saveConfig(cfg) {
    load().config = { ...load().config, ...cfg };
    persist('config');
  },
  /**
   * 按 bookSourceUrl 合并一条书源（存在则覆盖字段，不存在则新增）
   * 任何调用方都可以用，避免各处重复实现
   */
  upsertSource(src) {
    if (!src || !src.bookSourceUrl) return null;
    const list = load().sources;
    const idx = list.findIndex((x) => x.bookSourceUrl === src.bookSourceUrl);
    if (idx >= 0) list[idx] = { ...list[idx], ...src };
    else list.push({ ...src, enabled: src.enabled !== false });
    persist('sources');
    return idx >= 0 ? list[idx] : list[list.length - 1];
  },

  findBook(bookUrl) {
    return load().books.find((b) => b.bookUrl === bookUrl) || null;
  },
  findSource(id) {
    return load().sources.find((s) => s.bookSourceUrl === id) || null;
  },
  upsertBook(book) {
    const books = load().books;
    const idx = books.findIndex((b) => b.bookUrl === book.bookUrl);
    if (idx >= 0) books[idx] = { ...books[idx], ...book };
    else books.unshift(book);
    persist('books');
    return idx >= 0 ? books[idx] : books[0];
  },
  /**
   * P1-9：只写进度域。内存里立刻生效，落盘合并到 progress.json（5 秒批量 + 原子写），
   * books.json 不再因为翻一章就被全量同步重写。
   */
  saveProgress(bookUrl, fields) {
    const url = String(bookUrl || '');
    if (!url) return null;
    const map = loadProgress();
    const rec = { ...(map[url] || {}), ...fields };
    map[url] = rec;
    const book = load().books.find((b) => b.bookUrl === url);
    if (book) Object.assign(book, fields);
    flushProgressSoon();
    return rec;
  },
  /** 立即落盘（退出/测试用） */
  flushProgress() {
    if (progressTimer) {
      clearTimeout(progressTimer);
      progressTimer = null;
    }
    writeProgress();
  },
  removeBook(bookUrl) {
    const books = load().books;
    const next = books.filter((b) => b.bookUrl !== bookUrl);
    load().books = next;
    persist('books');
  },
};

module.exports = store;
