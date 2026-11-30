'use strict';
// 删除墓碑：记录被删掉的书，防止客户端同步又把它们推回来
const fs = require('node:fs');
const path = require('node:path');

let file = '';
let list = [];

function init(dataDir) {
  file = path.join(dataDir, 'deleted.json');
  try {
    list = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(list)) list = [];
  } catch {
    list = [];
  }
}

function persist() {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(list, null, 2), 'utf8');
  } catch {
    /* ignore */
  }
}

/** 记一条删除（同 URL 覆盖时间） */
function add(bookUrl, name) {
  if (!bookUrl) return;
  const at = Date.now();
  list = list.filter((x) => x.bookUrl !== bookUrl);
  list.push({ bookUrl, name: name || '', at });
  if (list.length > 2000) list = list.slice(-2000);
  persist();
}

/**
 * 是否被删过。
 * 只要在墓碑里就算删过（不看客户端时间戳——客户端推送常带当前时间，
 * 用时间戳比较会导致「删了又回来」）。要重加必须显式 force。
 */
function tombstoneOf(bookUrl) {
  return list.find((x) => x.bookUrl === bookUrl) || null;
}

function remove(bookUrl) {
  const before = list.length;
  list = list.filter((x) => x.bookUrl !== bookUrl);
  if (list.length !== before) persist();
}

function all() {
  return list.slice();
}

/** 宽松书名归一化：去空白/标点/书名号、去常见前缀与扩展名、小写 */
function normName(v) {
  let s = String(v || '').toLowerCase();
  s = s.replace(/\.[a-z0-9]{1,5}$/i, '');
  s = s.replace(/[\s《》"'“”‘’·:：\-—_（）()\[\]【】,，.。!！?？]/g, '');
  s = s.replace(/^(本地|本地文件|电子书)/, '');
  return s;
}

function removeByName(name) {
  const key = normName(name);
  if (!key) return 0;
  const before = list.length;
  list = list.filter((x) => normName(x.name) !== key);
  const removed = before - list.length;
  if (removed) persist();
  return removed;
}

function matchesName(name) {
  const key = normName(name);
  if (!key) return false;
  return list.some((x) => normName(x.name) === key);
}

module.exports = { init, add, remove, removeByName, matchesName, normName, tombstoneOf, all };
