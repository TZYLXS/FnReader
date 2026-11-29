'use strict';
// 扫码配对：二维码里只放一次性短令牌，不直接暴露 apiToken
const crypto = require('node:crypto');

const TTL_MS = 10 * 60 * 1000;
const attempts = new Map(); // 简单防暴力：按 IP 计数（字符串 key，不能用 WeakMap）
const tokens = new Map(); // pairToken -> {at, exp, used, ip}

function issue(ip = '') {
  const t = crypto.randomBytes(18).toString('hex');
  tokens.set(t, { at: Date.now(), exp: Date.now() + TTL_MS, used: false, ip });
  // 清理过期
  for (const [k, v] of tokens) if (v.exp < Date.now()) tokens.delete(k);
  return { token: t, expiresAt: Date.now() + TTL_MS, ttlMs: TTL_MS };
}

function redeem(token, ip = '') {
  const t = String(token || '').trim();
  const rec = tokens.get(t);
  if (!rec) return { ok: false, error: '配对码无效或已使用' };
  if (rec.used) return { ok: false, error: '配对码已使用' };
  if (rec.exp < Date.now()) {
    tokens.delete(t);
    return { ok: false, error: '配对码已过期' };
  }
  // 同一 IP 10 分钟内最多 10 次失败尝试
  const a = attempts.get(ip) || { n: 0, at: Date.now() };
  if (Date.now() - a.at > 10 * 60 * 1000) { a.n = 0; a.at = Date.now(); }
  a.n++;
  attempts.set(ip, a);
  if (a.n > 10) return { ok: false, error: '尝试次数过多，请稍后重试' };
  rec.used = true;
  rec.usedAt = Date.now();
  tokens.delete(t);
  return { ok: true, at: rec.at };
}

module.exports = { issue, redeem, TTL_MS };
