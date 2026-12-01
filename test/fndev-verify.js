'use strict';
// FnDev 4.0.20 审查修复验证：P1-1 SWR、P1-7 登录限流、P1-9 进度旁路写、P2-6 本书缓存清理
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const NODE = process.execPath;
const ROOT = path.join(__dirname, '..');
const SERVER = path.join(ROOT, 'legado-web', 'app', 'server', 'src', 'server.js');
const MOCK = path.join(__dirname, 'mock-site.js');
const PORT = 18300;
const MOCK_PORT = 18080;
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'legado-verify-'));
const BASE = `http://127.0.0.1:${PORT}`;
const LOG = fs.openSync(path.join(DATA, 'server.log'), 'a');

const SOURCE = {
  bookSourceName: '验证源',
  bookSourceUrl: 'http://127.0.0.1:18080',
  bookSourceGroup: '测试',
  bookSourceType: 0,
  enabled: true,
  searchUrl: 'http://127.0.0.1:18080/search?q={{key}}',
  ruleSearch: {
    bookList: '.result',
    name: '.title@text',
    author: '.author@text',
    kind: '.kind@text',
    bookUrl: '.title@href',
    coverUrl: 'img@src',
  },
  ruleBookInfo: { name: '#info h1@text', author: '#info .author@text', kind: '#info .kind@text', tocUrl: 'a.toc@href' },
  ruleToc: { chapterList: '#list li', chapterName: 'a@text', chapterUrl: 'a@href' },
  ruleContent: { content: '#content@html', nextContentUrl: '#next@href' },
};

let pass = 0;
let fail = 0;
function check(cond, label, extra = '') {
  if (cond) {
    pass++;
    console.log(`  PASS ${label}`);
  } else {
    fail++;
    console.log(`  FAIL ${label} ${extra}`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(url, tries = 80) {
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url);
      if (r.ok) return;
    } catch {
      /* retry */
    }
    await sleep(200);
  }
  throw new Error('timeout ' + url);
}

async function j(method, p, body) {
  const r = await fetch(BASE + p, {
    method,
    headers: { 'Content-Type': 'application/json', 'x-api-token': 'fndev-test-token' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: await r.json().catch(() => null) };
}

(async () => {
  const procs = [];
  // 新数据目录默认 wan，本地脚本先把模式写成 lan，最后一段再切 wan 验证限流
  fs.writeFileSync(
    path.join(DATA, 'config.json'),
    JSON.stringify({ accessMode: 'lan', apiToken: 'fndev-test-token' }),
    'utf8'
  );
  const mock = spawn(NODE, [MOCK], { env: { ...process.env, MOCK_PORT }, stdio: 'ignore' });
  procs.push(mock);
  const server = spawn(NODE, [SERVER], {
    env: {
      ...process.env,
      PORT,
      TRIM_SERVICE_PORT: PORT,
      LEGADO_DATA: DATA,
      TRIM_APPDEST: path.join(DATA, 'target'),
      LEGADO_WEB: path.join(ROOT, 'legado-web', 'app', 'web'),
      LEGADO_TOC_SWR_MS: '800',
    },
    stdio: ['ignore', LOG, LOG],
  });
  procs.push(server);
  const cleanup = () => procs.forEach((p) => p.kill());
  process.on('exit', cleanup);

  try {
    await waitFor(`${BASE}/api/health`);
    await waitFor(`http://127.0.0.1:${MOCK_PORT}/search?q=x`);

    console.log('\n== 0. 基础回归 ==');
    let r = await j('POST', '/api/sources', { sources: [SOURCE] });
    check(r.data && r.data.imported === 1, '书源导入');
    const sse = await (await fetch(`${BASE}/api/search?key=` + encodeURIComponent('测试'))).text();
    const results = sse
      .split('\n\n')
      .map((p) => p.trim())
      .filter((p) => p.startsWith('data:'))
      .map((p) => {
        try {
          return JSON.parse(p.slice(5).trim());
        } catch {
          return null;
        }
      })
      .filter(Boolean);
    const books = results.filter((e) => e.type === 'result').flatMap((e) => e.books || []);
    check(books.length >= 1, '搜索返回结果');
    const book = books.find((b) => b.name) || books[0];
    r = await j('POST', '/api/books', book);
    check(r.data && r.data.ok, '加入书架');

    console.log('\n== 1. P1-1 目录 SWR 与 tocAt ==');
    r = await j('GET', '/api/toc?url=' + encodeURIComponent(book.bookUrl));
    check(Array.isArray(r.data.chapters) && r.data.chapters.length === 3, '目录 3 章');
    check(!!r.data.tocAt, 'tocAt 已写入', JSON.stringify(r.data.tocAt));
    const tocAt1 = r.data.tocAt;
    r = await j('GET', '/api/toc?url=' + encodeURIComponent(book.bookUrl) + '&refresh=1');
    const tocAt2 = r.data.tocAt;
    check(tocAt2 && tocAt2 !== tocAt1, 'refresh=1 强制刷新时间戳变化', `${tocAt1} -> ${tocAt2}`);
    // 未过期：走缓存且不标 stale
    r = await j('GET', '/api/toc?url=' + encodeURIComponent(book.bookUrl));
    check(r.data.stale !== true && r.data.tocAt === tocAt2, '未过期走缓存无 stale');
    await sleep(1000);
    // 过期：立即返回旧目录 + stale，同时后台刷新
    r = await j('GET', '/api/toc?url=' + encodeURIComponent(book.bookUrl));
    check(r.data.stale === true, '过期返回 stale=true');
    await sleep(1200);
    r = await j('GET', '/api/toc?url=' + encodeURIComponent(book.bookUrl));
    check(r.data.tocAt && r.data.tocAt > tocAt2, '后台刷新已更新 tocAt', `${tocAt2} -> ${r.data.tocAt}`);

    console.log('\n== 2. P1-9 进度写入旁路 progress.json ==');
    // 等 P1-1 的后台目录刷新彻底落盘，避免干扰 books.json mtime 判定
    await sleep(2500);
    const booksFile = path.join(DATA, 'books.json');
    const before = fs.statSync(booksFile).mtimeMs;
    const payload = [{ bookUrl: book.bookUrl, index: 1, pos: 42, durChapterPos: 42, durChapterIndex: 1 }];
    r = await j('POST', '/api/m/progress/batch', payload);
    check(r.status === 200 && r.data && r.data.ok, '批量写进度返回 ok', JSON.stringify(r.data));
    const mtimeAfterWrite = fs.statSync(booksFile).mtimeMs;
    check(mtimeAfterWrite === before, '写进度未重写 books.json（写放大已消除）', `${before} vs ${mtimeAfterWrite}`);
    const pf = path.join(DATA, 'progress.json');
    // 合并写：5s 窗口后才落盘，正好验证不是每请求一次 fs.write
    await sleep(5500);
    check(fs.existsSync(pf), 'progress.json 已生成（5s 合并写）');
    const pdata = JSON.parse(fs.readFileSync(pf, 'utf8'));
    const entry = pdata[book.bookUrl] || Object.values(pdata)[0];
    check(entry && entry.durChapterPos === 42 && entry.durChapterIndex === 1, 'progress.json 内含 durChapterPos=42', JSON.stringify(entry));

    console.log('\n== 3. P2-6 清除本书缓存 ==');
    await (await fetch(`${BASE}/api/content?url=` + encodeURIComponent(book.bookUrl) + '&index=0')).text();
    await (await fetch(`${BASE}/api/content?url=` + encodeURIComponent(book.bookUrl) + '&index=1')).text();
    const cacheDir = path.join(DATA, 'cache');
    let cacheFiles = 0;
    const walk = (d) => {
      if (!fs.existsSync(d)) return;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(d, e.name));
        else cacheFiles++;
      }
    };
    walk(cacheDir);
    check(cacheFiles >= 1, '磁盘缓存已有文件 ' + cacheFiles);
    r = await j('POST', '/api/cache/book', { url: book.bookUrl });
    check(r.status === 200 && r.data && r.data.ok, '清除本书缓存返回 ok', JSON.stringify(r.data));
    check(r.data.cleared === 3, '清除章数=3', String(r.data.cleared));
    cacheFiles = 0;
    walk(cacheDir);
    check(cacheFiles === 0, '缓存目录已清空', String(cacheFiles));
    r = await j('GET', '/api/content?url=' + encodeURIComponent(book.bookUrl) + '&index=0');
    check(r.data && Array.isArray(r.data.paragraphs), '清缓存后仍可重新抓取正文');

    console.log('\n== 4. P1-7 登录限流与令牌 ==');
    await j('POST', '/api/config', { accessMode: 'wan' });
    const cfgFile = path.join(DATA, 'config.json');
    let cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    check(cfg.accessMode === 'wan', '已切换 wan 模式');
    const noAuth = await fetch(`${BASE}/api/books`);
    check(noAuth.status === 401, 'wan 下无令牌被拒 401');
    cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
    const token = cfg.apiToken;
    check(!!token, '服务端已生成 apiToken');
    const bad = [];
    for (let i = 0; i < 6; i++) {
      const resp = await fetch(`${BASE}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: 'wrong-' + i }),
      });
      bad.push(resp.status);
    }
    check(bad[bad.length - 1] === 429, '第 6 次错误登录返回 429', JSON.stringify(bad));
    const good = await fetch(`${BASE}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    check(good.status === 429, '封禁期内正确令牌同样受限（按 IP 退避）', String(good.status));
    const authed = await fetch(`${BASE}/api/books`, { headers: { 'x-api-token': token } });
    check(authed.status === 200, '有效 token 仍可访问 API（不误伤）');

    console.log('\n== 5. P1-8 搜索 SSE 断开（观察日志） ==');
    const ac = new AbortController();
    const pending = fetch(`${BASE}/api/search?key=` + encodeURIComponent('测试'), { signal: ac.signal }).catch(() => null);
    await sleep(150);
    ac.abort();
    await pending;
    await sleep(300);

    console.log(`\nRESULT pass=${pass} fail=${fail}`);
  } catch (e) {
    console.log('ERROR ' + (e && e.stack ? e.stack : e));
    fail++;
  } finally {
    cleanup();
    console.log('\n--- server log tail ---');
    try {
      const logTxt = fs.readFileSync(path.join(DATA, 'server.log'), 'utf8');
      console.log(logTxt.split('\n').slice(-40).join('\n'));
    } catch {
      /* ignore */
    }
    console.log('DATA=' + DATA);
    process.exitCode = fail ? 1 : 0;
  }
})();
