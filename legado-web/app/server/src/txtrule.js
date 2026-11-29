'use strict';
// TXT 目录规则（来自 Legado 导出的 txtTocRule，仅内置 enable=true 的规则）
const RULES = [
  {
    "id": -1,
    "name": "目录(去空白)",
    "rule": "(?<=[　\\s])(?:序章|楔子|正文(?!完|结)|终章|后记|尾声|番外|第\\s{0,4}[\\d〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+?\\s{0,4}(?:章|节(?!课)|卷|集(?![合和]))).{0,30}$"
  },
  {
    "id": -2,
    "name": "目录",
    "rule": "^[ 　\\t]{0,4}(?:序章|楔子|正文(?!完|结)|终章|后记|尾声|番外|第\\s{0,4}[\\d〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]+?\\s{0,4}(?:章|节(?!课)|卷|集(?![合和])|部(?![分赛游])|篇(?!张))).{0,30}$"
  },
  {
    "id": -8,
    "name": "数字 分隔符 标题名称",
    "rule": "^[ 　\\t]{0,4}\\d{1,5}[:：,.， 、_—\\-].{1,30}$"
  },
  {
    "id": -9,
    "name": "大写数字 分隔符 标题名称",
    "rule": "^[ 　\\t]{0,4}(?:序章|楔子|正文(?!完|结)|终章|后记|尾声|番外|[零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]{1,8}章?)[ 、_—\\-].{1,30}$"
  },
  {
    "id": -11,
    "name": "正文 标题/序号",
    "rule": "^[ 　\\t]{0,4}正文[ 　]{1,4}.{0,20}$"
  },
  {
    "id": -12,
    "name": "Chapter/Section/Part/Episode 序号 标题",
    "rule": "^[ 　\\t]{0,4}(?:[Cc]hapter|[Ss]ection|[Pp]art|ＰＡＲＴ|[Nn][oO][.、]|[Ee]pisode|(?:内容|文章)?简介|文案|前言|序章|楔子|正文(?!完|结)|终章|后记|尾声|番外)\\s{0,4}\\d{1,4}.{0,30}$"
  },
  {
    "id": -14,
    "name": "特殊符号 序号 标题",
    "rule": "(?<=[\\s　])[【〔〖「『〈［\\[](?:第|[Cc]hapter)[\\d零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]{1,10}[章节].{0,20}$"
  },
  {
    "id": -16,
    "name": "特殊符号 标题(单个)",
    "rule": "(?<=[\\s　]{0,4})(?:[☆★✦✧].{1,30}|(?:内容|文章)?简介|文案|前言|序章|楔子|正文(?!完|结)|终章|后记|尾声|番外)[ 　]{0,4}$"
  },
  {
    "id": -17,
    "name": "章/卷 序号 标题",
    "rule": "^[ \\t　]{0,4}(?:(?:内容|文章)?简介|文案|前言|序章|楔子|正文(?!完|结)|终章|后记|尾声|番外|[卷章][\\d零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]{1,8})[ 　]{0,4}.{0,30}$"
  },
  {
    "id": -21,
    "name": "书名 括号 序号",
    "rule": "^[一-龥]{1,20}[ 　\\t]{0,4}[(（][\\d〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]{1,8}[)）][ 　\\t]{0,4}$"
  },
  {
    "id": -22,
    "name": "书名 序号",
    "rule": "^[一-龥]{1,20}[ 　\\t]{0,4}[\\d〇零一二两三四五六七八九十百千万壹贰叁肆伍陆柒捌玖拾佰仟]{1,8}[ 　\\t]{0,4}$"
  },
  {
    "id": -24,
    "name": "字数分割 分节阅读",
    "rule": "(?<=[ 　\\t]{0,4})(?:.{0,15}分[页节章段]阅读[-_ ]|第\\s{0,4}[\\d零一二两三四五六七八九十百千万]{1,6}\\s{0,4}[页节]).{0,30}$"
  }
];

// 预编译正则（忽略大小写，多行）
const COMPILED = RULES.map((r) => {
  try {
    return { ...r, re: new RegExp(r.rule, 'im') };
  } catch (e) {
    return { ...r, re: null, error: String(e.message || e) };
  }
}).filter((r) => r.re);

function isTitleLine(line) {
  const t = String(line || '');
  if (!t.trim() || t.length > 60) return false;
  return COMPILED.some((r) => r.re.test(t));
}

/**
 * 选择最合适的规则：对给定行集合逐条试，取命中数最多（>=2）的那条
 * @returns {{rule: object|null, hits: number}}
 */
function pickRule(lines) {
  let best = { rule: null, hits: 0 };
  for (const r of COMPILED) {
    let hits = 0;
    for (const line of lines) {
      if (line && line.length <= 60 && r.re.test(line)) hits++;
    }
    if (hits > best.hits) best = { rule: r, hits };
  }
  return best;
}


/**
 * Markdown 文档分章：按最小级别的 # 标题切分（代码块内的 # 不算），
 * 较低级别标题（## 小节）保留在正文里交给 Markdown 渲染。
 * @returns {null|Array<{title:string,paragraphs:Array}>}
 */
function splitMarkdownChapters(text) {
  let lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  // 书首 "# 书名" + "> 元信息" 不算章节（后面还有标题时才剥离）
  const headHasMore = lines.slice(0, 30).slice(1).some((l) => /^#{1,6}\s+/.test(l));
  if (headHasMore) {
    let i = 0;
    while (i < lines.length && /^\s*$/.test(lines[i])) i++;
    if (/^#\s+/.test(lines[i] || '')) {
      i++;
      while (i < lines.length && (/^\s*$/.test(lines[i]) || /^\s*>/.test(lines[i]))) i++;
      lines = lines.slice(i);
    }
  }
  const heads = [];
  let fence = false;
  lines.forEach((line, i) => {
    if (/^\s*```/.test(line)) { fence = !fence; return; }
    if (fence) return;
    const m = line.match(/^(#{1,6})\s+(.+)$/);
    if (m) heads.push({ i, level: m[1].length, title: m[2].trim() });
  });
  if (heads.length < 2) return null;
  const minLevel = Math.min(...heads.map((h) => h.level));
  const marks = heads.filter((h) => h.level === minLevel);
  if (marks.length < 2) return null;
  const chapters = [];
  let cur = null;
  for (let i = 0; i < lines.length; i++) {
    const mark = marks.find((h) => h.i === i);
    if (mark) {
      if (cur) chapters.push(cur);
      cur = { title: mark.title, paragraphs: [] };
      continue;
    }
    if (!cur) cur = { title: marks[0].title, paragraphs: [] };
    const t = lines[i].trim();
    if (t) cur.paragraphs.push({ k: 'p', t: t });
  }
  if (cur) chapters.push(cur);
  return chapters;
}
/** 用最优规则把整段文本切成章节 */
function splitTxtChapters(text, fallbackTitle) {
  // Markdown 文档优先按 # 标题分章（避免把 1./2. 有序列表行误判成章节）
  const mdChapters = splitMarkdownChapters(text);
  if (mdChapters && mdChapters.length >= 2) {
    return { chapters: mdChapters, rule: 'Markdown 标题分章', hits: mdChapters.length };
  }
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const pick = pickRule(lines);
  const re = pick.rule ? pick.rule.re : null;
  const chapters = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.replace(/^\uFEFF/, '').trimEnd();
    const t = line.trim();
    if (!t) continue;
    if (re && t.length <= 60 && re.test(t) && (!cur || cur.paragraphs.length)) {
      if (cur && cur.paragraphs.length) chapters.push(cur);
      cur = { title: t, paragraphs: [] };
      continue;
    }
    if (!cur) cur = { title: fallbackTitle || '正文', paragraphs: [] };
    cur.paragraphs.push({ k: 'p', t });
  }
  if (cur && cur.paragraphs.length) chapters.push(cur);
  if (!chapters.length) chapters.push({ title: fallbackTitle || '正文', paragraphs: [{ k: 'p', t: String(text || '').slice(0, 4000) }] });
  return { chapters, rule: pick.rule ? pick.rule.name : '', hits: pick.hits };
}

module.exports = { RULES, COMPILED, isTitleLine, pickRule, splitTxtChapters, splitMarkdownChapters };
