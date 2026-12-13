'use strict';
// 特供：自动缓存 Android 客户端（ARMv8 / ARMv7 / Android4）
// 单飞下载、流式落盘、大小上限、负缓存；请求不阻塞，客户端轮询或回退 GitHub
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { assertSafeUrl } = require('./core/safe-path');

const VARIANTS = {
  arm64: { name: 'ARMv8', repo: 'TZYLXS/yuedu-pro', pattern: /arm64.*\.apk$/i },
  armv7: { name: 'ARMv7', repo: 'TZYLXS/yuedu-pro', pattern: /armv7.*\.apk$/i },
  a4: { name: 'Android 4', repo: 'TZYLXS/yuedu-android4', pattern: /\.apk$/i },
};
const SIZE_CAP = 200 * 1024 * 1024;
const NEG_MS = 30 * 60 * 1000;
const jobs = new Map();

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

function dirOf(dataDir) {
  const dir = path.join(dataDir, 'cache', 'client-apk');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const metaPath = (d, a) => path.join(d, a + '.json');
const apkPath = (d, a) => path.join(d, a + '.apk');
function readMeta(d, a) { try { return JSON.parse(fs.readFileSync(metaPath(d, a), 'utf8')); } catch { return null; } }

async function fetchJson(url, timeout = 25000) {
  await assertSafeUrl(url);
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeout);
  try {
    const r = await fetch(url, { signal: c.signal, headers: { 'User-Agent': 'FnReader-client-apk', Accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error('http ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

function allowedDownloadHost(u) {
  try {
    const h = new URL(u).hostname.toLowerCase();
    return h === 'github.com' || h === 'api.github.com' || h === 'objects.githubusercontent.com'
      || h === 'release-assets.githubusercontent.com' || h === 'raw.githubusercontent.com';
  } catch { return false; }
}

async function latestAsset(repo, pattern) {
  const rel = await fetchJson(`https://api.github.com/repos/${repo}/releases/latest`);
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const hit = assets.find((a) => pattern.test(String(a.name || '')));
  if (!hit) throw new Error('release 中没有匹配的 apk');
  return { version: rel.tag_name || '', name: hit.name, url: hit.browser_download_url, size: hit.size };
}

async function streamToFile(url, file, cap) {
  await assertSafeUrl(url);
  if (!allowedDownloadHost(url)) throw new Error('下载域名不在白名单');
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), 30 * 60 * 1000);
  const tmp = file + '.tmp';
  try {
    const r = await fetch(url, { signal: c.signal, headers: { 'User-Agent': 'FnReader-client-apk' } });
    if (!r.ok) throw new Error('download http ' + r.status);
    if (!r.body) throw new Error('empty body');
    const ws = fs.createWriteStream(tmp);
    let size = 0;
    const reader = r.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > cap) { try { reader.cancel(); } catch { /* ignore */ } throw new Error('apk 超过大小上限'); }
        if (!ws.write(Buffer.from(value))) await new Promise((res) => ws.once('drain', res));
      }
      await new Promise((res, rej) => ws.end((e) => (e ? rej(e) : res())));
      fs.renameSync(tmp, file);
      return size;
    } catch (e) {
      try { ws.destroy(); } catch { /* ignore */ }
      try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
      throw e;
    }
  } finally { clearTimeout(t); }
}

function startDownload(arch, dataDir) {
  const v = VARIANTS[arch];
  const dir = dirOf(dataDir);
  if (jobs.get(arch)?.running) return jobs.get(arch);
  const job = { running: true, startedAt: Date.now(), error: '', at: 0 };
  jobs.set(arch, job);
  (async () => {
    try {
      const latest = await latestAsset(v.repo, v.pattern);
      const file = apkPath(dir, arch);
      const metaOld = readMeta(dir, arch);
      let sha = metaOld && metaOld.version === latest.version ? metaOld.sha256 : '';
      if (!fs.existsSync(file) || !metaOld || metaOld.version !== latest.version || fs.statSync(file).size !== latest.size) {
        const size = await streamToFile(latest.url, file, SIZE_CAP);
        const buf = fs.readFileSync(file);
        sha = crypto.createHash('sha256').update(buf).digest('hex');
        if (latest.size && size !== latest.size) throw new Error('size mismatch');
      }
      const meta = {
        arch, name: v.name, version: latest.version, file: latest.name,
        size: fs.statSync(file).size, sha256: sha, fallback: latest.url, checkedAt: Date.now(),
      };
      fs.writeFileSync(metaPath(dir, arch), JSON.stringify(meta));
      job.error = '';
    } catch (e) {
      job.error = String(e.message || e);
      job.at = Date.now();
      try { fs.rmSync(apkPath(dir, arch) + '.tmp', { force: true }); } catch { /* ignore */ }
    } finally {
      job.running = false;
    }
  })();
  return job;
}

function info(arch, meta) {
  const base = { arch, name: VARIANTS[arch].name, url: `/api/m/client/apk/${arch}` };
  if (!meta) return { ...base, cached: false };
  return { ...base, ...meta, url: `/api/m/client/apk/${arch}` };
}

async function status(arch, dataDir, start) {
  const dir = dirOf(dataDir);
  const meta = readMeta(dir, arch);
  const file = apkPath(dir, arch);
  if (meta && fs.existsSync(file) && fs.statSync(file).size > 0 && Date.now() - (meta.checkedAt || 0) < 6 * 3600 * 1000) {
    return info(arch, meta);
  }
  const job = jobs.get(arch);
  if (job?.running) return { ...info(arch, meta), downloading: true, startedAt: job.startedAt };
  if (job && job.error && Date.now() - (job.at || 0) < NEG_MS) return { ...info(arch, meta), error: job.error, retryAfter: 1800 };
  if (start) startDownload(arch, dataDir);
  return { ...info(arch, meta), downloading: true };
}

async function handle(req, res, url, dataDir) {
  const p = url.pathname;
  if (p !== '/api/m/client/update' && !p.startsWith('/api/m/client/apk/')) return false;
  if (req.method !== 'GET') return false;
  try {
    if (p === '/api/m/client/update') {
      const want = String(url.searchParams.get('arch') || '').trim();
      const archs = want ? [want] : Object.keys(VARIANTS);
      const out = [];
      for (const arch of archs) {
        if (!Object.prototype.hasOwnProperty.call(VARIANTS, arch)) { out.push({ arch, error: '不支持的架构' }); continue; }
        out.push(await status(arch, dataDir, true));
      }
      return json(res, 200, want ? out[0] : { variants: out }), true;
    }
    const arch = p.slice('/api/m/client/apk/'.length).replace(/\.apk$/i, '');
    if (!Object.prototype.hasOwnProperty.call(VARIANTS, arch)) return json(res, 404, { error: '不支持的架构', code: 'arch' }), true;
    const dir = dirOf(dataDir);
    const file = apkPath(dir, arch);
    const meta = readMeta(dir, arch);
    if (!meta || !fs.existsSync(file) || fs.statSync(file).size === 0) {
      const st = await status(arch, dataDir, true);
      return json(res, 503, { error: '客户端包正在下载或暂不可用', code: 'apk-downloading', status: st }), true;
    }
    const buf = fs.readFileSync(file);
    res.writeHead(200, {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': buf.length,
      'Content-Disposition': `attachment; filename="${meta.file || arch + '.apk'}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(buf);
    return true;
  } catch (e) {
    return json(res, 500, { error: String(e.message || e) }), true;
  }
}

let refreshTimer = null;
let refreshStarted = false;
/** 启动内置定时刷新：默认每 6 小时检查一次 GitHub 最新客户端，版本变化才重新下载 */
function startScheduler(dataDir) {
  if (refreshStarted) return;
  refreshStarted = true;
  const hours = Math.max(1, Number(process.env.CLIENT_APK_REFRESH_HOURS) || 6);
  const tick = () => {
    for (const arch of Object.keys(VARIANTS)) {
      try { startDownload(arch, dataDir); } catch { /* 单架构失败不影响其他 */ }
    }
  };
  setTimeout(tick, 60 * 1000).unref(); // 启动 1 分钟后先检查一次
  refreshTimer = setInterval(tick, hours * 3600 * 1000);
  refreshTimer.unref();
  console.log(`[client-apk] 定时刷新已启用：每 ${hours} 小时检查一次`);
}

module.exports = { handle, VARIANTS, startScheduler };
