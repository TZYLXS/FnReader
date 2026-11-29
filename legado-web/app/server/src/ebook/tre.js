'use strict';
// TRE（FnParse）自动发现：局域网 /24 扫 8790 + 历史发现 + 手动地址
const os = require('node:os');

function normalize(u) {
  return String(u || '').trim().replace(/\/+$/, '');
}

function lanSubnets() {
  const out = new Set();
  try {
    for (const list of Object.values(os.networkInterfaces() || {})) {
      for (const ni of list || []) {
        if (!ni || ni.internal || ni.family !== 'IPv4') continue;
        const parts = String(ni.address || '').split('.');
        if (parts.length !== 4) continue;
        // 只扫私网网段，避免误扫公网
        const a = Number(parts[0]);
        const b = Number(parts[1]);
        const priv = a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
        if (!priv) continue;
        out.add(parts.slice(0, 3).join('.'));
      }
    }
  } catch { /* ignore */ }
  return [...out];
}

function candidates(cfg, extraUrls = []) {
  const urls = new Set();
  const add = (u) => { const n = normalize(u); if (n) urls.add(n); };
  add(cfg && cfg.treClientUrl);
  for (const d of (cfg && cfg.treDiscovered) || []) add(d && d.url);
  for (const u of extraUrls || []) add(u);
  add('http://127.0.0.1:8790');
  for (const prefix of lanSubnets()) {
    for (let i = 1; i <= 254; i++) urls.add(`http://${prefix}.${i}:8790`);
  }
  return [...urls];
}

async function probe(url, timeout = 1200) {
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), timeout) : null;
  const started = Date.now();
  try {
    const r = await fetch(url + '/api/win/tre/health', { signal: ac ? ac.signal : undefined });
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    if (!j || j.ok === false) return null;
    return { url, version: j.version || '', formats: j.formats || [], output: j.output || '', latency: Date.now() - started };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 并发探测所有候选，返回可达的 TRE 列表（按延迟升序） */
async function discover(cfg, opts = {}) {
  const list = candidates(cfg, opts.extraUrls || []);
  const concurrency = Math.max(1, Math.min(64, Number(opts.concurrency) || 32));
  const timeout = Math.max(300, Math.min(5000, Number(opts.timeout) || 1200));
  const found = [];
  let idx = 0;
  const deadline = opts.deadline ? Date.now() + Number(opts.deadline) : 0;
  async function worker() {
    while (idx < list.length) {
      if (deadline && Date.now() > deadline) return; // 到点先返回已发现的结果
      const url = list[idx++];
      const r = await probe(url, timeout);
      if (r) found.push(r);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker));
  found.sort((a, b) => a.latency - b.latency);
  return { devices: found, scanned: list.length, at: Date.now() };
}

/** 当前使用的 TRE 地址：手动优先，其次最近发现的第一个 */
function activeUrl(cfg) {
  const manual = normalize(cfg && cfg.treClientUrl);
  if (manual) return manual;
  const first = (cfg && cfg.treDiscovered && cfg.treDiscovered[0]) || null;
  return normalize(first && first.url);
}

module.exports = { candidates, probe, discover, activeUrl, normalize, lanSubnets };
