'use strict';
// 生成 /api/m/sync 的响应：书架 + 阅读进度 + 书源配置
function buildSyncPayload(store, opts = {}) {
  const now = Date.now();
  const since = Number(opts.since) || 0;
  const full = opts.full === true || opts.full === '1';
  const base = String(opts.base || '').replace(/\/+$/, '');
  const absCover = (u) => {
    const v = String(u || '');
    if (!v) return '';
    if (v.startsWith('/api/covers/')) return base + v;
    return v;
  };

  const books = Array.isArray(store.books) ? store.books : [];
  // 本地 PDF 不同步到客户端（除非双方都有同一文件，由客户端自行处理）
  const isPdfBook = (b) => {
    if (!b) return false;
    if (b.localEbook && b.localEbook.format === 'pdf') return true;
    if (String(b.ebookFormat || '').toLowerCase() === 'pdf') return true;
    return /\.pdf(?:$|[?#])/i.test(String(b.bookUrl || '')) || /\.pdf$/i.test(String(b.localEbook && b.localEbook.name || ''));
  };
  const shelf = books
    .filter((b) => !isPdfBook(b))
    .filter((b) => !since || (b.durChapterTime || 0) > since)
    .map((b) => ({
      bookUrl: b.bookUrl,
      name: b.name,
      author: b.author || '',
      coverUrl: absCover(b.coverUrl),
      intro: String(b.intro || '').slice(0, 600),
      kind: b.kind || '',
      origin: b.origin || '',
      originName: b.originName || '',
      lastChapter: b.lastChapter || '',
      totalChapterNum: b.totalChapterNum || 0,
      durChapterIndex: b.durChapterIndex || 0,
      durChapterTitle: b.durChapterTitle || '',
      durChapterPos: b.durChapterPos || 0,
      durChapterTime: b.durChapterTime || 0,
    }));

  // 阅读进度单独列一份，方便 App 只做进度同步
  const progress = shelf.map((b) => ({
    bookUrl: b.bookUrl,
    index: b.durChapterIndex,
    title: b.durChapterTitle,
    pos: b.durChapterPos,
    time: b.durChapterTime,
  }));

  const sources = Array.isArray(store.sources) ? store.sources : [];
  const groupCount = new Map();
  for (const s of sources) {
    const g = s.bookSourceGroup || '未分组';
    groupCount.set(g, (groupCount.get(g) || 0) + 1);
  }
  const slimSource = (s) => ({
    bookSourceName: s.bookSourceName,
    bookSourceUrl: s.bookSourceUrl,
    bookSourceGroup: s.bookSourceGroup || '',
    bookSourceType: s.bookSourceType || 0,
    enabled: s.enabled !== false,
    searchUrl: s.searchUrl || '',
    checkStatus: s.checkStatus || '',
  });

  const sourcePayload = {
    total: sources.length,
    enabled: sources.filter((s) => s.enabled !== false).length,
    groups: [...groupCount.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    items: full ? sources : sources.map(slimSource),
    full,
  };

  return {
    app: 'FnReader',
    version: opts.version || '',
    serverTime: now,
    since,
    incr: since > 0,
    shelf,
    shelfCount: shelf.length,
    progress,
    progressCount: progress.length,
    sources: sourcePayload,
    // 服务端已停用的书源：客户端软总线代理应立即跳过，不要再派发解析任务
    disabledSources: sources.filter((s) => s.enabled === false).map((s) => s.bookSourceUrl),
    endpoints: {
      sync: '/api/m/sync?token=…&since=0&full=1',
      sourcesFile: '/api/m/sources.json?token=…',
      toc: '/api/m/toc?token=…&url=<bookUrl>',
      content: '/api/m/content?token=…&url=<bookUrl>&index=<n>',
      progress: 'POST /api/m/progress  {bookUrl,index,pos,title}',
      apk: '/api/client/apk',
      apkInfo: '/api/client/apk/info',
      apkFallback: String(opts.apkFallback || ''),
    },
  };
}

module.exports = { buildSyncPayload };
