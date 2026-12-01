'use strict';
// 路径与出站地址安全工具（SSRF / 更新包白名单共用）
const fs = require('node:fs');
const path = require('node:path');
const dns = require('node:dns').promises;
const net = require('node:net');

function realOrResolve(p) {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
}

/** 文件是否位于指定目录内（realpath 前缀校验，禁止 .. 穿越） */
function isInsideDir(file, dir) {
  if (!file || !dir) return '';
  const real = realOrResolve(file);
  const root = realOrResolve(dir).replace(/[\\/]+$/, '');
  if (real !== root && !real.startsWith(root + path.sep)) return '';
  return real;
}

function ipIsPrivate(ip) {
  const v = String(ip || '').replace(/^::ffff:/, '');
  if (net.isIPv4(v)) {
    if (v.startsWith('127.') || v === '0.0.0.0') return true;
    if (v.startsWith('10.') || v.startsWith('192.168.') || v.startsWith('169.254.')) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(v)) return true;
    if (v.startsWith('100.')) return true;
    return false;
  }
  const low = String(ip || '').toLowerCase();
  return low === '::1' || low.startsWith('fc') || low.startsWith('fd') || low.startsWith('fe80') || low.startsWith('::ffff:127');
}

/** 拒绝回环/私网/链路本地/CGNAT/云元数据；LEGADO_SSRF_ALLOW_PRIVATE=1 仅用于本地测试 */
async function assertSafeUrl(raw) {
  if (process.env.LEGADO_SSRF_ALLOW_PRIVATE === '1') return;
  let u;
  try {
    u = new URL(String(raw || ''));
  } catch {
    throw new Error('bad url');
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('bad url');
  const host = u.hostname;
  if (!host) throw new Error('bad url');
  if (net.isIP(host)) {
    if (ipIsPrivate(host)) throw new Error('blocked private address');
    return;
  }
  let list;
  try {
    list = await dns.lookup(host, { all: true });
  } catch {
    throw new Error('dns failed');
  }
  if (list.some((x) => ipIsPrivate(x.address))) throw new Error('blocked private address');
}

module.exports = { isInsideDir, assertSafeUrl, ipIsPrivate, realOrResolve };
