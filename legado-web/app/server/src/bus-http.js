'use strict';
// 软总线 HTTP 入口（从 server.js 解绑）：设备领任务 / 回传结果
// 设备密钥：hello 首次签发，客户端用 X-Device-Secret 带回；宽限期内允许旧客户端
const remote = require('./remote');

function json(res, code, data) {
  const body = JSON.stringify(data);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJson(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('请求体过大'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function secretOf(req) {
  return String(req.headers['x-device-secret'] || '').trim();
}

async function handle(req, res, url) {
  const { pathname: p, searchParams } = url;
  const method = req.method.toUpperCase();

  if (p === '/api/m/remote/pending' && method === 'GET') {
    const id = searchParams.get('id') || req.headers['x-device-id'] || '';
    const hello = remote.hello({
      id,
      name: searchParams.get('name') || req.headers['x-device-name'] || '',
      model: searchParams.get('model') || req.headers['x-device-model'] || '',
      version: searchParams.get('ver') || '',
      caps: {
        cores: Number(searchParams.get('cores') || 0),
        memMb: Number(searchParams.get('mem') || 0),
        maxInflight: Number(searchParams.get('inflight') || 0),
        supports: String(searchParams.get('supports') || '')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean),
      },
    });
    const deviceId = hello.dev.id;
    const check = remote.verifyDevice(deviceId, secretOf(req));
    if (!check.ok) {
      return json(res, 401, {
        error: '设备密钥无效或缺失',
        code: check.reason,
        needDeviceSecret: true,
      });
    }
    const wait = Math.min(30000, Math.max(0, Number(searchParams.get('wait') || 10000)));
    const limit = Math.max(1, Math.min(20, Number(searchParams.get('limit') || 5)));
    let closed = false;
    const onClose = () => { closed = true; };
    req.on('close', onClose);
    const list = await Promise.race([
      remote.waitForJobs(limit, deviceId, wait),
      new Promise((resolve) => {
        const timer = setInterval(() => {
          if (closed) { clearInterval(timer); resolve([]); }
        }, 250);
        if (timer.unref) timer.unref();
      }),
    ]).finally(() => { try { req.off('close', onClose); } catch { /* ignore */ } });
    return json(res, 200, {
      jobs: list,
      waitMs: wait,
      serverTime: Date.now(),
      debug: remote.isDebugDevice(deviceId, ''),
      deviceSecret: hello.issuedSecret || undefined,
      deviceSecretRequired: !!hello.dev.secret,
      legacySecret: check.legacy === true,
    });
  }

  if (p === '/api/m/remote/result' && method === 'POST') {
    let body;
    try { body = await readJson(req); } catch (e) { return json(res, 400, { error: '请求体不是合法 JSON' }); }
    if (!body || !body.id) return json(res, 400, { error: '缺少任务 id' });
    const devId = body.deviceId || req.headers['x-device-id'] || '';
    const check = remote.verifyDevice(devId, secretOf(req));
    if (!check.ok) return json(res, 401, { error: '设备密钥无效或缺失', code: check.reason, needDeviceSecret: true });
    const ok = remote.complete(body.id, body.ok !== false, body.data, body.error, devId);
    if (ok === 'ignored') {
      return json(res, 200, { ok: true, accepted: false, ignored: true, reason: '调试设备结果已忽略' });
    }
    return json(res, 200, { ok, accepted: ok });
  }

  return false;
}

module.exports = { handle };
