'use strict';
// 软总线调度：有手机派任务，没手机/超时本地兜底
const store = require('./store');
const local = require('./local');
const tre = require('./tre');

const jobsBySha = new Map(); // sha1 -> { jobId, fellBack }
const localQueue = [];
let localRunning = 0;

function deps(ctx) {
  return ctx;
}

function onlineDevices(ctx) {
  return ctx.remote.listDevices().filter((d) => d.online && d.enabled !== false);
}

function enqueueLocal(ctx, entry, reason) {
  const sha1 = entry.sha1;
  const row = jobsBySha.get(sha1);
  if (row && row.fellBack) return;
  if (row) row.fellBack = true;
  localQueue.push({ entry, reason });
  store.upsertEntry(ctx.dataDir, { sha1, status: 'parsing', source: 'server', error: '', fallbackReason: reason || '' });
  pumpLocal(ctx);
}

function pumpLocal(ctx) {
  const limit = Math.max(1, Number(ctx.config().ebookLocalConcurrency) || 2);
  while (localRunning < limit && localQueue.length) {
    const task = localQueue.shift();
    localRunning++;
    setImmediate(() => {
      const entry = store.getEntry(ctx.dataDir, task.entry.sha1) || task.entry;
      let lastError = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = local.parseLocal(ctx.dataDir, entry);
          jobsBySha.delete(entry.sha1);
          try {
            if (ctx.db) ctx.db.recordBookMd({ sha1: entry.sha1, format: entry.format, sourcePath: entry.file || '', chapters: r.chapters, chars: r.chars });
          } catch { /* ignore */ }
          ctx.log && ctx.log(`[ebook] 本地解析完成 ${entry.name} 章=${r.chapters} 来源=${task.reason}`);
          lastError = null;
          break;
        } catch (e) {
          lastError = e;
          ctx.log && ctx.log(`[ebook] 本地解析失败(${attempt + 1}/3) ${entry.name}: ${e.code || ''} ${e.message}`);
        }
      }
      if (lastError) {
        store.upsertEntry(ctx.dataDir, {
          sha1: entry.sha1,
          status: 'failed',
          source: 'server',
          error: String(lastError.code || 'local-parse') + ': ' + String(lastError.message || ''),
        });
        jobsBySha.delete(entry.sha1);
      }
      localRunning--;
      pumpLocal(ctx);
    });
  }
}

function ebookMode(cfg) {
  const mode = String(cfg.ebookMode || 'proxy').toLowerCase();
  if (mode === 'off' || mode === 'close' || mode === 'disabled') return 'off';
  if (mode === 'local' || mode === 'server') return 'local';
  return 'proxy';
}

const TRE_FORMATS = ['epub', 'mobi', 'azw', 'azw3', 'prc', 'pdf', 'txt']; // md 走本地 mdToChapters

/** TRE（FnParse）远端解析：下发任务，FnParse 解析完按分片回传 /api/m/ebook/part */
function dispatchTre(ctx, entry, cfg) {
  const sha1 = entry.sha1;
  const base = tre.activeUrl(cfg);
  const serviceBase = String(cfg.serviceBase || '').trim().replace(/\/+$/, '');
  if (!base || !serviceBase) return false;
  let treToken = String(cfg.treClientToken || '').trim();
  const ttlDays = Number(cfg.treClientTokenTtlDays) || 0;
  const tokenAt = Number(cfg.treClientTokenAt) || 0;
  if (treToken && ttlDays > 0 && tokenAt && Date.now() - tokenAt > ttlDays * 86400000) treToken = '';
  const token = treToken || ctx.token();
  const body = {
    sha1,
    name: entry.name,
    format: entry.format,
    size: entry.size,
    fileUrl: `${serviceBase}/api/m/ebook/file/${sha1}`,
    serviceBase,
    token,
  };
  store.upsertEntry(ctx.dataDir, { sha1, status: 'parsing', source: 'tre', error: '' });
  ctx.log && ctx.log(`[ebook] 下发 TRE 解析 ${entry.name} (${entry.format}) → ${base}`);
  const ac = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ac ? setTimeout(() => ac.abort(), 20000) : null;
  fetch(`${base}/api/win/tre/parse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: ac ? ac.signal : undefined,
  })
    .then((r) => r.json().then((j) => ({ ok: r.ok, j })))
    .then(({ ok, j }) => {
      if (!ok || !j || j.ok === false) throw new Error((j && j.error) || 'TRE 拒绝任务');
      if (j.accepted === false) {
        ctx.log && ctx.log(`[ebook] TRE 未接受（可能正在解析同 sha1）：${entry.name}`);
      }
      const staleMin = Math.max(1, Number(cfg.treClientStaleMin) || 15);
      setTimeout(() => {
        const cur = store.getEntry(ctx.dataDir, sha1);
        if (cur && cur.status === 'complete') return;
        if (cur && Number(cur.parts) > 0) return; // 有分片说明在跑，等它
        ctx.log && ctx.log(`[ebook] TRE 超时无分片，回落本机：${entry.name}`);
        enqueueLocal(ctx, store.getEntry(ctx.dataDir, sha1) || entry, 'tre-stale');
      }, staleMin * 60 * 1000);
    })
    .catch((e) => {
      ctx.log && ctx.log(`[ebook] TRE 下发失败，回落本机：${entry.name} ${e.message || e}`);
      enqueueLocal(ctx, store.getEntry(ctx.dataDir, sha1) || entry, 'tre-error');
    })
    .finally(() => {
      if (timer) clearTimeout(timer);
    });
  return true;
}

function dispatch(ctx, entry) {
  const cfg = ctx.config();
  if (!cfg.ebookEnabled) return;
  const mode = ebookMode(cfg);
  if (mode === 'off') return;
  const existing = jobsBySha.get(entry.sha1);
  if (existing) return;
  if (entry.status === 'complete' || entry.status === 'parsing' || entry.status === 'toc-only') return;
  // TRE 远端解析优先（配置了 treClientUrl + serviceBase 时，所有支持的格式都交给它）
  if (mode !== 'local' && tre.activeUrl(cfg) && String(cfg.serviceBase || '').trim() && TRE_FORMATS.includes(String(entry.format || '').toLowerCase())) {
    if (dispatchTre(ctx, entry, cfg)) return;
  }
  // PDF/TXT 手机端不解析，直接本机处理；只有 EPUB/MOBI 才值得走软总线
  if (entry.format !== 'epub' && entry.format !== 'mobi') {
    enqueueLocal(ctx, entry, 'server-format');
    return;
  }
  // 仅本机模式，或 TRE 代理解析开关关闭：EPUB/MOBI 也不派给手机
  if (mode === 'local' || cfg.treProxy === false) {
    enqueueLocal(ctx, entry, mode === 'local' ? 'local-mode' : 'tre-proxy-off');
    return;
  }

  const devices = onlineDevices(ctx);
  if (!devices.length || cfg.ebookFallbackEnabled === false) {
    if (!devices.length && cfg.ebookFallbackEnabled !== false) {
      enqueueLocal(ctx, entry, 'no-device');
      return;
    }
    if (!devices.length) {
      store.upsertEntry(ctx.dataDir, { sha1: entry.sha1, status: 'queued', error: '没有在线设备' });
      return;
    }
  }

  const payload = {
    sha1: entry.sha1,
    name: entry.name,
    format: entry.format,
    size: entry.size,
    fileUrl: `/api/m/ebook/file/${entry.sha1}`,
    token: ctx.token(),
    schema: local.SCHEMA,
    partMaxBytes: 4194304,
  };
  const ttlMs = Math.max(120000, Number(cfg.ebookJobTtlMs) || 600000);
  const created = ctx.remote.create('ebook-parse', payload, { ttlMs, waitMs: ttlMs });
  const row = { jobId: created.id, fellBack: false, at: Date.now() };
  jobsBySha.set(entry.sha1, row);
  store.upsertEntry(ctx.dataDir, { sha1: entry.sha1, status: 'queued', jobId: created.id, error: '' });

  const fallbackMs = Math.max(60000, (Number(cfg.ebookFallbackAfterMin) || 10) * 60 * 1000);
  const timer = setTimeout(() => {
    const cur = jobsBySha.get(entry.sha1);
    if (!cur || cur.fellBack) return;
    const fresh = store.getEntry(ctx.dataDir, entry.sha1);
    const received = fresh ? store.receivedParts(ctx.dataDir, entry.sha1) : [];
    if (received.length) return; // 已经开工，交给 watchdog
    ctx.remote.abandon(created.id);
    jobsBySha.delete(entry.sha1);
    enqueueLocal(ctx, entry, 'device-idle');
  }, fallbackMs);
  if (timer.unref) timer.unref();
  row.timer = timer;

  created.promise.then((result) => {
    const cur = jobsBySha.get(entry.sha1);
    if (!cur || cur.fellBack) return;
    if (timer) clearTimeout(timer);
    jobsBySha.delete(entry.sha1);
    const fresh = store.getEntry(ctx.dataDir, entry.sha1);
    if (result.ok) {
      const data = result.data || {};
      const total = Number(data.parts) || 0;
      const received = store.receivedParts(ctx.dataDir, entry.sha1);
      if (fresh && fresh.status === 'complete') return;
      if (total && received.length >= total) {
        store.upsertEntry(ctx.dataDir, { sha1: entry.sha1, status: 'complete', source: 'device' });
      } else {
        store.upsertEntry(ctx.dataDir, { sha1: entry.sha1, status: 'partial', source: 'device' });
      }
      return;
    }
    const err = String(result.error || '');
    if (err === 'abandoned') return;
    if (err === 'drm' || err === 'corrupt' || err === 'unsupported' || err === 'kf8-unsupported') {
      store.upsertEntry(ctx.dataDir, { sha1: entry.sha1, status: 'failed', error: err });
      return;
    }
    enqueueLocal(ctx, entry, 'device-' + (err || 'failed'));
  });
}

/** 分片到达：刷新进度时间，并给「解析中掉线」用 */
function touchProgress(ctx, sha1) {
  store.upsertEntry(ctx.dataDir, { sha1, lastProgressAt: Date.now() });
}

/** 看门狗：手机解析中长时间没有新分片 → 本地接手 */
function startWatchdog(ctx, intervalMs = 30000) {
  const timer = setInterval(() => {
    const cfg = ctx.config();
    if (!cfg.ebookEnabled || cfg.ebookFallbackEnabled === false) return;
    const grace = Math.max(30000, (Number(cfg.ebookOfflineGraceSec) || 120) * 1000);
    const now = Date.now();
    for (const entry of store.loadIndex(ctx.dataDir)) {
      if (entry.status !== 'partial' && entry.status !== 'parsing') continue;
      if (entry.source !== 'device') continue;
      const last = Math.max(entry.lastProgressAt || 0, entry.updatedAt || 0);
      if (now - last < grace) continue;
      const received = store.receivedParts(ctx.dataDir, entry.sha1);
      if (!received.length) continue;
      const row = jobsBySha.get(entry.sha1);
      if (row) {
        ctx.remote.abandon(row.jobId);
        jobsBySha.delete(entry.sha1);
      }
      enqueueLocal(ctx, entry, 'device-offline');
    }
  }, intervalMs);
  if (timer.unref) timer.unref();
  return timer;
}

module.exports = { dispatch, dispatchTre, enqueueLocal, touchProgress, startWatchdog, jobsBySha, ebookMode, TRE_FORMATS };
