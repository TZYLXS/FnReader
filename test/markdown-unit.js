'use strict';
// P2-3 / P2-4 单元验证：Markdown 外链图片走代理、协议相对地址被拒
global.window = {};
require('../legado-web/app/web/markdown.js');
const render = global.window.renderMarkdown;

let pass = 0;
let fail = 0;
function check(cond, label, extra = '') {
  if (cond) {
    pass++;
    console.log(`  PASS ${label}`);
  } else {
    fail++;
    console.log(`  FAIL ${label} ${extra}`);
  }
}

const rel = render('![x](//evil.example/a.png)');
check(!rel.includes('evil.example') && !rel.includes('<img'), 'P2-4 协议相对图片不生成 img', rel);
check(rel.includes('!x'), 'P2-4 原 Markdown 文本保留', rel);

const abs = render('![x](https://cdn.example/a.png)');
check(abs.includes('./api/image?url=https%3A%2F%2Fcdn.example%2Fa.png'), 'P2-3 外链图片改写为 /api/image 代理', abs);
check(!abs.includes('src="https://cdn.example'), 'P2-3 不再直连外站', abs);

const link = render('[go](//evil.example/x)');
check(!link.includes('href=') && link.includes('go'), 'P2-4 协议相对链接不生成 href', link);

const local = render('![p](/api/image?url=http%3A%2F%2Fx)');
check(local.includes('src="./api/image?url='), '既有 /api/image 图片保持相对路径', local);

console.log(`\nRESULT pass=${pass} fail=${fail}`);
process.exitCode = fail ? 1 : 0;
