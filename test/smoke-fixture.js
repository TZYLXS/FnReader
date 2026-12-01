'use strict';
// FnDev smoke fixture: 200 chapters, 80 paragraphs per chapter, one inline image
const http = require('node:http');

const PORT = Number(process.env.SMOKE_FIXTURE_PORT || 18090);
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function layout(title, body) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/img.png') {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': PNG.length });
    return res.end(PNG);
  }
  if (url.pathname === '/search') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(
      layout(
        'search',
        '<div class="result"><a class="title" href="/book">烟雾测试书</a><span class="author">FnDev</span><span class="kind">测试</span></div>'
      )
    );
  }
  if (url.pathname === '/book') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(
      layout(
        'book',
        `<div id="info"><h1>烟雾测试书</h1><span class="author">FnDev</span><span class="kind">测试</span><a class="toc" href="/toc">目录</a></div>`
      )
    );
  }
  if (url.pathname === '/toc') {
    let list = '';
    for (let i = 0; i < 200; i++) list += `<li><a href="/chapter/${i}">第${i + 1}章 烟雾</a></li>`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(layout('toc', `<ul id="list">${list}</ul>`));
  }
  const m = url.pathname.match(/^\/chapter\/(\d+)$/);
  if (m) {
    const idx = Number(m[1]);
    let inner = `<h2>第${idx + 1}章 烟雾</h2>`;
    for (let i = 0; i < 80; i++) {
      inner += `<p>段落 ${i + 1}：这是用于验证段落级阅读进度的正文内容，第 ${idx + 1} 章。</p>`;
      if (i === 24) inner += `<p><img src="/img.png" alt="插图"></p>`;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(layout('chapter', `<div id="content">${inner}</div>`));
  }
  res.writeHead(404);
  res.end('not found');
});

server.listen(PORT, '127.0.0.1', () => console.log('smoke fixture on', PORT));
