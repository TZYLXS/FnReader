'use strict';
// 特供：自动缓存 Android 客户端（ARMv8 / ARMv7 / Android4），客户端更新默认走服务端
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VARIANTS = {
  arm64: { name: 'ARMv8', repo: 'TZYLXS/yuedu-pro', pattern: /arm64.*\.apk$/i },
  armv7: { name: 'ARMv7', repo: 'TZYLXS/yuedu-pro', pattern: /armv7.*\.apk$/i },
  a4: { name: 'Android 4', repo: 'TZYLXS/yuedu-android4', pattern: /\.apk$/i },
};

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}

function cacheDir(dataDir) {
  const dir = path.join(dataDir, 'cache', 'client-apk');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function fetchJson(url, timeout = 20000) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), timeout);
  try {
    const r = await fetch(url, { signal: c.signal, headers: { 'User-Agent': 'FnReader-client-apk', Accept: 'application/vnd.github+json' } });
    if (!r.ok) throw new Error('http ' + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function latestAsset(repo, pattern) {
  const rel = await fetchJson(`https://api.github.com/repos/${repo}/releases/latest`);
  const assets = Array.isArray(rel.assets) ? rel.assets : [];
  const hit = assets.find((a) => pattern.test(String(a.name || '')));
  if (!hit) throw new Error('release 中没有匹配的 apk');
  return { version: rel.tag_name || '', name: hit.name, url: hit.browser_download_url, size: hit.size };
}

function metaPath(dir, arch) { return path.join(dir, arch + '.json'); }
function apkPath(dir, arch) { return path.join(dir, arch + '.apk'); }

function readMeta(dir, arch) {
  try { return JSON.parse(fs.readFileSync(metaPath(dir, arch), 'utf8')); } catch { return null; }
}

async function ensure(arch, dataDir) {
  const v = VARIANTS[arch];
  if (!v) throw new Error('不支持的架构');
  const dir = cacheDir(dataDir);
  const meta = readMeta(dir, arch);
  const fresh = meta && meta.checkedAt && Date.now() - meta.checkedAt < 6 * 3600 * 1000;
  if (fresh && fs.existsSync(apkPath(dir, arch)) && fs.statSync(apkPath(dir, arch)).size > 0) return meta;
  let latest;
  try { latest = await latestAsset(v.repo, v.pattern); } catch (e) {
    if (meta) return meta; // 断网时继续用旧缓存
    throw e;
  }
  const file = apkPath(dir, arch);
  let need = !fs.existsSync(file) || fs.statSync(file).size !== latest.size || meta?.version !== latest.version;
  if (need) {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 180000);
    try {
      const r = await fetch(latest.url, { signal: c.signal });
      if (!r.ok) throw new Error('download http ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      if (latest.size && buf.length !== latest.size) throw new Error('size mismatch');
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, file);
      latest.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    } finally { clearTimeout(t); }
  }
  const next = {
    arch, name: v.name, version: latest.version, file: latest.name,
    size: fs.statSync(file).size,
    sha256: latest.sha256 || (meta && meta.sha256) || '',
    fallback: latest.url,
    checkedAt: Date.now(),
  };
  fs.writeFileSync(metaPath(dir, arch), JSON.stringify(next));
  return next;
}

function info(meta, arch) {
  return { ...meta, url: `/api/m/client/apk/${arch}`, fallback: meta.fallback || '' };
}

async function handle(req, res, url, dataDir) {
  const p = url.pathname;
  if (p !== '/api/m/client/update' && !p.startsWith('/api/m/client/apk/')) return false;
  if (req.method !== 'GET') return false;
  try {
    if (p === '/api/m/client/update') {
      const want = String(url.searchParams.get('arch') || '').trim();
      const archs = want ? [want] : Object.keys(VARIANTS);
      const list = [];
      for (const arch of archs) {
        try { list.push(info(await ensure(arch, dataDir), arch)); }
        catch (e) { list.push({ arch, name: VARIANTS[arch]?.name || arch, error: String(e.message || e), fallback: '' }); }
      }
      return json(res, 200, want ? list[0] : { variants: list }), true;
    }
    const arch = p.slice('/api/m/client/apk/'.length).replace(/\.apk$/i, '');
    if (!VARIANTS[arch]) return json(res, 404, { error: '不支持的架构', code: 'arch' }), true;
    let meta;
    try { meta = await ensure(arch, dataDir); } catch (e) {
      return json(res, 404, { error: '客户端包暂不可用：' + (e.message || e), code: 'apk-unavailable' }), true;
    }
    const file = apkPath(cacheDir(dataDir), arch);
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

module.exports = { handle, VARIANTS };
