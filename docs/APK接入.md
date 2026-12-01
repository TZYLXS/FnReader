# 「阅读」APK 接入飞牛书库

> 适用版本：FnReader 4.0.17+（本指南随 4.0.x 更新）

给老安卓设备（Android 4.4–5.1，API 19–22）用的阅读器。App 本身不改造网络层，
由 FnReader 生成一份 Legado 书源，把飞牛书库的书架、书源、缓存全部暴露给 App。

- APK 仓库：<https://github.com/TZYLXS/yuedu-android4>
- 安装包：上面仓库的 Releases（文件名 `yuedu_app_*.apk`，v1+v2 双签，minSdk 19）

## 一、在服务端取导入链接

1. 打开 FnReader → 设置 → **阅读 APK 接入**
2. 复制「书源导入链接」，形如
   `legado://import/bookSource?src=http%3A%2F%2F<主机>%2Fapp%2Flegado-web%2Fapi%2Fm%2Fbooksource%3Ftoken%3D<令牌>`
3. 也可以只复制「书源 JSON」地址，在 App 里用「网络导入」粘贴

令牌来自「设置 → 手机接入」，重置令牌后需要重新导入书源。

## 二、在 App 里导入

1. 手机与飞牛在同一网段（能打开飞牛网页即可）
2. 打开「阅读」→ 我的 → 书源管理 → 右上角菜单 → **网络导入** → 粘贴上面的链接
3. 导入成功后书源列表里出现「飞牛书库」
4. 回到书架 → 搜索 → 选「飞牛书库」分组，即可搜到飞牛已配置书源里的书

## 三、服务端接口对应关系

| 阅读里的动作 | 实际请求 |
| --- | --- |
| 搜索 | `GET /api/m/legado/search?key=&page=` |
| 详情（含加入书架） | `GET /api/m/legado/book?u=<b64url(bookUrl)>&s=<b64url(书源)>&n=<书名>` |
| 目录 | `GET /api/m/legado/toc?u=<b64url(bookUrl)>` |
| 正文 | `GET /api/m/content?url=<bookUrl>&index=<i>` |
| 封面 | `GET /api/m/cover?url=<bookUrl>` |

书源规则（服务端生成，App 侧无需改）：

```json
{
  "ruleSearch":    {"bookList":"$.books[*]","name":"$.name","author":"$.author","bookUrl":"$.bookUrl","coverUrl":"$.coverUrl","kind":"$.kind","introduce":"$.intro","lastChapter":"$.lastChapter"},
  "ruleBookInfo":  {"name":"$.book.name","author":"$.book.author","coverUrl":"$.book.coverUrl","kind":"$.book.kind","introduce":"$.book.intro","lastChapter":"$.book.lastChapter","tocUrl":"$.book.tocUrl"},
  "ruleToc":       {"chapterList":"$.chapters[*]","chapterName":"$.title","chapterUrl":"$.url"},
  "ruleContent":   {"content":"$.paragraphs[*]"}
}
```

## 四、第一次打开会自动入架

早期版本手机端搜到书、但书不在飞牛书架里，点开就 404。
现在 `/api/m/legado/book` 在书不在书架时，会按搜索带过来的书源现场抓一次详情并
`store.upsertBook`（`addedBy: "apk"`），所以「搜到 → 点开 → 有目录 → 能读」整条链路是通的。

## 五、常见问题

| 现象 | 处理 |
| --- | --- |
| 导入提示「格式错误」 | 链接里的 `src=` 必须整段 URL 编码；直接复制设置页的链接别手动拼 |
| 搜索没结果 | 确认书源本身在电脑端能搜到（书源管理里状态为可用），且至少有一个源 `checkStatus=ok` |
| 打开书提示「书源不存在」 | 书源被删了，回到阅读重新搜索 |
| 打开书提示「不在书架中」 | 直接访问了旧的书签；回搜索重新点开一次即可自动入架 |
| 封面空白 | 封面走 `/api/m/cover` 代理，源站防盗链或封面抓不到时会留空，不影响阅读 |
| 4.4 上 TLS 握手失败 | App 已内置 TLSv1.2 强制开启；仍失败说明书源站点只支持 TLS1.3，需要服务端代抓（飞牛侧已代抓，正常不会出现） |

## 4.0.x 客户端接入变化

- 默认「广域网模式」：`/api/m/*` 仍用 `X-Api-Token`，浏览器需 `POST /api/login` 换 HttpOnly cookie；公开接口仅 `/api/health`、`/api/login`、`/api/connect/pair`
- 扫码接入：二维码 payload 改为 `{v,type,name,base,pairToken,expiresAt,caps,at}`，App 扫码后 `POST /api/connect/pair {pairToken,name}` 换 token；pairToken 10 分钟、单次、按 IP 限流
- 上传令牌独立：`/api/config` 不再返回 `uploadToken`，改用已鉴权的 `GET /api/secrets`；令牌会轮换
- 本地书上报可带 `localFile:true`、`fileName`、`x-device-id`；服务端回传 `addedBy` 与 `skippedDeleted`
- 访问模式可在 设置 → 手机接入 切换 lan/wan；CORS 只对同源放行
- md 上传完整说明见 §六（4.0.x 新增，替代 .nb）

## 六、md 上传功能（4.0.x 新增，替代 .nb）

### 6.1 为什么改成 md

- 服务端阅读器默认 Markdown 排版；直接上传整本 md 可跳过 `.nb` 转换，入库更快
- 服务端支持按目录绑定：`bookUrl + tocHash` 校验通过后，作为该书的本地正文；缺章自动回源
- `.nb` 仍兼容（服务端 `nb.js` 会转 md），但新客户端建议只发 md

### 6.2 前置条件

| 项目 | 说明 |
| --- | --- |
| 上传令牌 | `GET /api/secrets`（带 `X-Api-Token`）取 `uploadToken`，或用户在设置里填写 |
| 目录哈希 | `tocHash = sha1(chapters.map(c => c.url || c.title).join('|')).slice(0,16)` |
| md 结构 | 第一行 `# 书名`；每章 `## 章名`；正文空行分段 |
| 大小限制 | 服务端 `uploadMaxMB`（默认 1024 MB），裸 body 上传，不支持 multipart |

### 6.3 请求

```http
POST /api/m/ebook/upload?name=<书名>.md&token=<uploadToken>
X-Upload-Token: <uploadToken>
Content-Type: text/markdown

<整本 Markdown>
```

按目录绑定（推荐）：

```http
POST /api/m/ebook/upload?name=<书名>.md&token=<uploadToken>
  &bookUrl=<源书bookUrl>
  &sourceUrl=<书源URL>
  &tocHash=<16位>
  &taskId=<任务ID>
  &complete=1
```

参数：

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `name` | 是 | 文件名，`.md`/`.markdown` |
| `bookUrl` | 否 | 源书地址；存在时绑定到书架该书 |
| `tocHash` | 有 `bookUrl` 时必填 | 目录快照哈希；缺失 400，不一致 409 |
| `sourceUrl` | 否 | 书源地址，仅记录 |
| `taskId` | 否 | 服务端下发任务 id，仅记录 |
| `complete` | 否 | `1` 整本（默认）；`0` 部分上传（第 0 章起连续前缀） |

示例（curl）：

```bash
curl -X POST "http://10.5.4.70:1122/api/m/ebook/upload?name=%E8%9B%8A%E7%9C%9F%E4%BA%BA.md&token=$UT&bookUrl=$BOOK&tocHash=$TH&complete=1" \
  -H "X-Upload-Token: $UT" \
  -H "Content-Type: text/markdown" \
  --data-binary @蛊真人.md
```

### 6.4 响应

绑定成功：

```json
{"ok":true,"name":"蛊真人.md","format":"md","size":23201597,
 "sha1":"fcaafde3...","status":"complete",
 "bind":{"bound":true,"bookUrl":"http://...","sha1":"fcaafde3...","tocHash":"35b451fa..."}}
```

同名同 size 重传：

```json
{"ok":true,"duplicate":true,"sha1":"fcaafde3...","status":"complete"}
```

部分上传但已有完整版：

```json
{"ok":true,"skipped":true,"reason":"complete-exists","sha1":"<完整版sha1>",
 "bind":{"bound":true,"reason":"complete-exists","sha1":"<完整版sha1>"}}
```

错误：

| 状态 | code | 含义 | 客户端处理 |
| --- | --- | --- | --- |
| 400 | `tocHash-required` | 带 bookUrl 未带 tocHash | 补算 tocHash 后重传 |
| 409 | `toc-mismatch` | 目录不一致 | 不重试；记录 `currentTocHash`，等下次 TOC 任务 |
| 400 | `format` | 扩展名不支持 | 只传 `.md/.markdown` |
| 401 | `upload-token` | 上传令牌无效/已轮换 | 重新 `GET /api/secrets` |
| 413 | `too-large` | 超过 uploadMaxMB | 拆分或调大配置 |

### 6.5 客户端流程建议

1. 领到 TOC / 阅读目录后，按 `chapters` 计算 `tocHash`
2. 将正文拼成 md：`# 书名` + 每章 `## 章名` + 空行分段
3. 上传时带 `bookUrl/tocHash/taskId`；整本传 `complete=1`
4. `bind.bound=true` → 服务端已把该书正文切到本地 md，阅读更快、缺章回源
5. `complete-exists` → 已有完整版，停止部分上传
6. `toc-mismatch` → 不要循环重试，等目录刷新后再传
7. 上传令牌失效 → `GET /api/secrets` 刷新后重试一次

### 6.6 注意事项

- 部分上传只接受从第 0 章开始的连续前缀；服务端不会覆盖已有完整版
- 同名不同 size 会覆盖；不再生成「书名 (2).md」
- 服务端不再限制 3000 章（`ebookMaxChapters` 默认 0 不限）
- 上传令牌与访问令牌分离，不要把 apiToken 当 uploadToken 用
- 日志里不要打印完整 token
- 封面：`POST /api/m/cover` 支持可选 `coverVer`（客户端毫秒时间戳），服务端按版本换文件名、删旧文件并广播封面更新；不带则兼容旧行为