/* 轻量 Markdown 渲染（阅读页排版用，安全：先转义再解析）
 * 支持：标题 #、引用 >、无序/有序列表、代码块 ```、行内代码、粗体/斜体/删除线、
 *       链接、图片、分隔线。不引入第三方库。
 */
(function () {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function safeUrl(u) {
    const raw = String(u || '').trim();
    // P2-4：协议相对地址 //host 会继承页面协议直连外站，先拒掉
    if (raw.startsWith('//')) return '';
    if (/^https?:\/\//i.test(raw) || raw.startsWith('/') || raw.startsWith('./') || raw.startsWith('#')) return raw;
    if (!raw) return '';
    return '';
  }
  function fixSrc(u) {
    const s = safeUrl(u);
    if (!s) return '';
    if (s.startsWith('/api/')) return '.' + s;
    // P2-3：Markdown 内的外链图片同样走 /api/image 代理
    if (/^https?:\/\//i.test(s)) return './api/image?url=' + encodeURIComponent(s);
    return s;
  }

  function inline(text) {
    let s = esc(text);
    s = s.replace(/`([^`]+)`/g, (m, c) => '<code>' + c + '</code>');
    s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (m, alt, src) => {
      const u = fixSrc(src);
      return u ? '<img class="page-img" loading="lazy" alt="' + alt + '" src="' + u + '">' : m;
    });
    s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, label, href) => {
      const u = safeUrl(href);
      return u ? '<a href="' + u + '" target="_blank" rel="noopener noreferrer">' + label + '</a>' : label;
    });
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    return s;
  }

  function isBlockStart(line) {
    return /^\s*```/.test(line) || /^\s*#{1,6}\s+/.test(line) || /^\s*>/.test(line) ||
      /^\s*([-*+]\s+|\d+\.\s+)/.test(line) || /^\s*([-*_]\s*){3,}$/.test(line);
  }

  function render(src) {
    const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];

      // 代码块
      const fence = line.match(/^\s*```(.*)$/);
      if (fence) {
        i++;
        const buf = [];
        while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
        i++; // skip closing fence
        out.push('<pre><code>' + esc(buf.join('\n')) + '</code></pre>');
        continue;
      }

      // 标题
      const h = line.match(/^\s*(#{1,6})\s+(.+)$/);
      if (h) {
        const n = h[1].length;
        out.push('<h' + n + '>' + inline(h[2].trim()) + '</h' + n + '>');
        i++;
        continue;
      }

      // 分隔线
      if (/^\s*([-*_]\s*){3,}$/.test(line)) {
        out.push('<hr>');
        i++;
        continue;
      }

      // 引用（连续 > 合并）
      if (/^\s*>/.test(line)) {
        const buf = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ''));
        out.push('<blockquote>' + inline(buf.join('\n')).replace(/\n/g, '<br>') + '</blockquote>');
        continue;
      }

      // 列表（连续的同类项）
      const ul = /^\s*[-*+]\s+(.+)$/.test(line);
      const ol = /^\s*\d+\.\s+(.+)$/.test(line);
      if (ul || ol) {
        const tag = ul ? 'ul' : 'ol';
        const items = [];
        while (i < lines.length) {
          const m = ul ? lines[i].match(/^\s*[-*+]\s+(.+)$/) : lines[i].match(/^\s*\d+\.\s+(.+)$/);
          if (!m) break;
          items.push('<li>' + inline(m[1]) + '</li>');
          i++;
        }
        out.push('<' + tag + '>' + items.join('') + '</' + tag + '>');
        continue;
      }

      // 空行
      if (!line.trim()) {
        i++;
        continue;
      }

      // 普通段落：连续非块行合并
      const buf = [line];
      i++;
      while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i])) buf.push(lines[i++]);
      out.push('<p>' + inline(buf.join('\n')).replace(/\n/g, '<br>') + '</p>');
    }
    return out.join('\n');
  }

  // 段落拼接：连续列表项/引用/代码块用单换行，否则空行，避免每条列表变成独立列表
  function paragraphsToMarkdown(paragraphs) {
    const items = (paragraphs || [])
      .map((p) => (p && typeof p === 'object' && p.k === 'img' && p.t ? `![原页](${p.t})` : String((p && p.t) || p || '').trim()))
      .filter(Boolean);
    const tight = (t) => /^\s*(```|>|([-*+]|\d+\.)\s)/.test(String(t || ''));
    let out = '';
    for (const it of items) {
      if (!out) { out = it; continue; }
      const last = out.split('\n').pop();
      out += tight(last) || tight(it) ? '\n' : '\n\n';
      out += it;
    }
    return out;
  }

  window.renderMarkdown = render;
  window.paragraphsToMarkdown = paragraphsToMarkdown;
})();
