'use strict';
// @js: 规则沙箱，兼容 Legado 常用 java.* API
const vm = require('node:vm');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { ipIsPrivate } = require('./core/safe-path');
const { decodeBody, parseHeaderText, getCookieHeader, storeCookiesFromLines } = require('./util');

/** 规则侧同步 HTTP：优先 curl（快、自带解压），没有 curl 时退回子进程 node fetch */
let curlReady = null;
function hasCurl() {
  if (curlReady !== null) return curlReady;
  try {
    execFileSync('curl', ['--version'], { stdio: 'ignore', timeout: 3000 });
    curlReady = true;
  } catch {
    curlReady = false;
  }
  return curlReady;
}

function curlFetchSync(target, options, headers) {
  const timeoutMs = options.timeout || 20000;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fnfetch-'));
  const bodyFile = path.join(dir, 'body');
  const headFile = path.join(dir, 'head');
  const args = ['-sS', '-L', '--compressed', '-m', String(Math.max(1, Math.ceil(timeoutMs / 1000))), '-D', headFile, '-o', bodyFile];
  const method = String(options.method || 'GET').toUpperCase();
  if (method !== 'GET') args.push('-X', method);
  if (options.body != null && method !== 'GET' && method !== 'HEAD') args.push('--data-binary', String(options.body));
  for (const [k, v] of Object.entries(headers)) {
    if (v !== undefined && v !== null && v !== '') args.push('-H', `${k}: ${v}`);
  }
  args.push(target);
  try {
    execFileSync('curl', args, { timeout: timeoutMs + 5000, maxBuffer: 64 * 1024 * 1024 });
    const buf = fs.readFileSync(bodyFile);
    const headerText = fs.readFileSync(headFile, 'utf8');
    // 取最后一个响应块；Set-Cookie 跨重定向也收集
    const blocks = headerText.split(/\r?\n\r?\n/).filter(Boolean);
    const last = blocks[blocks.length - 1] || '';
    const ct = (last.match(/^content-type:\s*(.+)$/im) || [])[1] || '';
    const cookies = [];
    for (const line of headerText.split(/\r?\n/)) {
      const m = line.match(/^set-cookie:\s*(.+)$/i);
      if (m) cookies.push(m[1]);
    }
    storeCookiesFromLines(target, cookies);
    return decodeBody(buf, ct);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

function nodeFetchSync(target, options, headers) {
  const code = `
    const url = Buffer.from(process.env.__U, 'base64').toString();
    const opts = JSON.parse(Buffer.from(process.env.__O, 'base64').toString());
    const net = require('node:net');
    const dns = require('node:dns').promises;
    function priv(ip) {
      const v = String(ip || '').replace(/^::ffff:/, '');
      if (net.isIPv4(v)) {
        if (v.startsWith('127.') || v === '0.0.0.0') return true;
        if (v.startsWith('10.') || v.startsWith('192.168.') || v.startsWith('169.254.')) return true;
        if (/^172\\.(1[6-9]|2\\d|3[01])\\./.test(v)) return true;
        if (v.startsWith('100.')) return true;
        return false;
      }
      const low = String(ip || '').toLowerCase();
      return low === '::1' || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80');
    }
    (async () => {
      if (process.env.LEGADO_SSRF_ALLOW_PRIVATE !== '1') {
        const u = new URL(url);
        const list = await dns.lookup(u.hostname, { all: true });
        if (list.some(x => priv(x.address))) throw new Error('blocked private address');
      }
      const res = await fetch(url, { headers: opts.headers || {}, method: opts.method || 'GET', body: opts.body || undefined, redirect: 'follow' });
      const buf = Buffer.from(await res.arrayBuffer());
      const meta = { url: res.url, contentType: res.headers.get('content-type') || '', setCookie: typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [] };
      process.stdout.write(buf.toString('base64'));
      process.stdout.write('\\n__META__' + JSON.stringify(meta));
    })().catch(e => { process.stderr.write(String(e && e.message || e)); process.exit(1); });
  `;
  const out = execFileSync(process.execPath, ['-e', code], {
    timeout: options.timeout || 20000,
    maxBuffer: 64 * 1024 * 1024,
    env: {
      ...process.env,
      __U: Buffer.from(target, 'utf8').toString('base64'),
      __O: Buffer.from(JSON.stringify({ headers, method: options.method, body: options.body }), 'utf8').toString('base64'),
    },
  });
  const text = out.toString('utf8');
  const idx = text.lastIndexOf('\n__META__');
  const b64 = idx >= 0 ? text.slice(0, idx) : text;
  let meta = {};
  if (idx >= 0) {
    try { meta = JSON.parse(text.slice(idx + 9)); } catch { /* ignore */ }
  }
  const buf = Buffer.from(b64, 'base64');
  storeCookiesFromLines(target, meta.setCookie || []);
  return decodeBody(buf, meta.contentType || '');
}

function syncFetch(url, options = {}) {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) {
    throw new Error('java.ajax 需要完整 URL，收到: ' + target.slice(0, 60));
  }
  // 字面量内网地址直接拒绝（域名由 curl/子进程再做 DNS 校验）
  try {
    const host = new URL(target).hostname;
    if (process.env.LEGADO_SSRF_ALLOW_PRIVATE !== '1' && (net.isIP(host) ? ipIsPrivate(host) : /^localhost$/i.test(host))) {
      throw new Error('blocked private address');
    }
  } catch (e) {
    if (String(e.message).includes('blocked')) throw e;
  }
  const headers = { ...parseHeaderText(options.headers) };
  const cookie = getCookieHeader(target);
  if (cookie && !Object.keys(headers).some((k) => k.toLowerCase() === 'cookie')) headers.Cookie = cookie;
  return hasCurl() ? curlFetchSync(target, options, headers) : nodeFetchSync(target, options, headers);
}

function md5(s) {
  return crypto.createHash('md5').update(String(s), 'utf8').digest('hex');
}

function base64Encode(s) {
  return Buffer.from(String(s), 'utf8').toString('base64');
}

function base64Decode(s) {
  return Buffer.from(String(s), 'base64').toString('utf8');
}

function timeFormat(ts) {
  const d = new Date(Number(ts) || Date.now());
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 执行 @js: 代码
 * @param {string} code
 * @param {object} ctx {result, baseUrl, book, source, key, page, getString(rule), log}
 */
function runJs(code, ctx = {}) {
  const store = new Map();
  const logs = [];
  const sourceHeaders = parseHeaderText(ctx.source && ctx.source.header);
  const withSource = (opts = {}) => ({ ...opts, headers: { ...sourceHeaders, ...parseHeaderText(opts.headers) } });
  const java = {
    ajax: (url, opts = {}) => syncFetch(String(url), withSource(opts)),
    ajaxAll: (urls) => (Array.isArray(urls) ? urls : []).map((u) => syncFetch(String(u), withSource({}))),
    post: (url, body, headers) => syncFetch(String(url), { method: 'POST', body, headers: { ...sourceHeaders, ...parseHeaderText(headers) } }),
    head: (url, headers) => syncFetch(String(url), { method: 'HEAD', headers: { ...sourceHeaders, ...parseHeaderText(headers) } }),
    connect: (url) => {
      const body = syncFetch(String(url), withSource({}));
      return { url: String(url), body, getResponseCode: () => 200, getResponseMessage: () => 'OK' };
    },
    base64Encode,
    base64Decode,
    md5Encode: md5,
    md5Encode16: (s) => md5(s).slice(8, 24),
    encodeURI: (s) => encodeURIComponent(String(s)),
    timeFormat,
    log: (msg) => logs.push(String(msg)),
    put: (k, v) => store.set(String(k), v),
    get: (k) => (store.has(String(k)) ? store.get(String(k)) : undefined),
    getString: (rule) => (ctx.getString ? ctx.getString(String(rule)) : ''),
    getStringList: (rule) => {
      const list = ctx.getStringList ? ctx.getStringList(String(rule)) : (ctx.getString ? [ctx.getString(String(rule))] : []);
      const arr = Array.isArray(list) ? list.slice() : [];
      // Legado 的 java.getStringList 返回 Java List：规则里常用 .size() / .get(i)
      arr.size = () => arr.length;
      arr.get = (i) => arr[Number(i) || 0];
      return arr;
    },
    getElements: (rule) => (ctx.getElements ? ctx.getElements(String(rule)) : []),
    toast: () => {},
    longToast: () => {},
  };
  const source = ctx.source || {};
  const book = ctx.book || {};
  const cookie = {
    getCookie: (u) => (ctx.getCookie ? ctx.getCookie(String(u)) : ''),
    setCookie: () => {},
  };
  const cache = {
    get: (k) => java.get(String(k)),
    put: (k, v) => java.put(String(k), v),
    delete: (k) => store.delete(String(k)),
  };
  const sandbox = {
    result: ctx.result,
    baseUrl: ctx.baseUrl || '',
    book,
    source,
    cookie,
    cache,
    java,
    key: ctx.key || '',
    page: ctx.page || 1,
    JSON,
    Math,
    Date,
    String,
    Number,
    Boolean,
    Array,
    Object,
    RegExp,
    encodeURIComponent,
    decodeURIComponent,
    parseInt,
    parseFloat,
    console: { log: (...a) => logs.push(a.join(' ')) },
    // Rhino 常用内置：很多老源直接 new JavaImporter(...)，没有它会整条规则报错
    JavaImporter: (...args) => ({ __packages: args }),
    Packages: {},
    importClass: () => {},
    importPackage: () => {},
  };
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  let value;
  try {
    value = vm.runInContext(String(code), context, { timeout: 8000 });
  } catch (e) {
    throw new Error(`JS规则执行失败: ${e.message}`);
  }
  if (value === undefined || value === null) return '';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

module.exports = { runJs, syncFetch };
