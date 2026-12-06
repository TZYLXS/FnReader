# App 同步接口

> 适用版本：FnReader 4.0.21+（历史章节保留，新增 §19/§20）

这份文档面向**要在别的客户端里复刻书架**的开发者（或让 AI 写客户端时的输入）。
一次请求就能拿到：书架、阅读进度、书源配置。

所有接口都要带令牌：

```
X-Api-Token: <令牌>        或        ?token=<令牌>
```

令牌在「设置 → 手机接入」里查看，可重置。

---

## 1 一次性同步：`GET /api/m/sync`

| 参数 | 说明 |
| --- | --- |
| `since` | 可选，毫秒时间戳。只返回此时间之后有变动的书架条目（增量同步）|
| `full` | `1` 时 `sources.items` 返回带完整规则的源对象（默认只返回精简信息）|

### 响应

```json
{
  "app": "FnReader",
  "version": "1.7.25",
  "serverTime": 1794086400000,
  "since": 0,
  "incr": false,

  "shelfCount": 3,
  "shelf": [
    {
      "bookUrl": "http://www.qiushu.info/t/148864/",
      "name": "聊斋志异",
      "author": "【清】蒲松龄",
      "coverUrl": "http://...",
      "intro": "……",
      "kind": "小说",
      "origin": "http://www.qiushu.info",
      "originName": "求书网",
      "lastChapter": "第49章 人妖",
      "totalChapterNum": 50,
      "durChapterIndex": 45,
      "durChapterTitle": "第46章 石清虚",
      "durChapterPos": 0,
      "durChapterTime": 1794000000000
    }
  ],

  "progressCount": 3,
  "progress": [
    { "bookUrl": "http://...", "index": 45, "title": "第46章 石清虚", "pos": 0, "time": 1794000000000 }
  ],

  "sources": {
    "total": 1062,
    "enabled": 840,
    "groups": [ { "name": "源仓库/小说", "count": 233 } ],
    "items": [
      { "bookSourceName": "笔趣阁", "bookSourceUrl": "https://...", "bookSourceGroup": "源仓库/小说",
        "bookSourceType": 0, "enabled": true, "searchUrl": "https://...?q={{key}}", "checkStatus": "ok" }
    ],
    "full": false
  },

  "endpoints": { "toc": "…", "content": "…", "progress": "…" }
}
```

- `shelf` 是书架条目的**轻量快照**，不含章节数组
- `progress` 与 `shelf` 同源，单独列一份方便只做进度同步
- `sources.items` 默认精简；要完整规则（含 `ruleSearch`/`ruleToc`/`ruleContent`）用 `?full=1`
- `incr: true` 表示这是增量结果（请求里带了 `since`）

---

## 2 书源配置文件：`GET /api/m/sources.json`

返回**与 Legado 导出一致的数组**，可直接给客户端「导入书源」用：

```json
[ { "bookSourceName": "…", "bookSourceUrl": "…", "ruleSearch": { … }, "ruleToc": { … } }, … ]
```

参数：`?all=1` 包含被停用的源（默认只给启用的）。

---

## 3 读正文

```
GET /api/m/toc?url=<bookUrl>                → { chapters: [{index,title,url}] }
GET /api/m/content?url=<bookUrl>&index=45   → { title, paragraphs: ["…"], total, next, prev }
```

目录若是旧数据，带一个 `refresh=1` 可强制重解析。

---

## 4 回传阅读进度

单条：

```http
POST /api/m/progress
{ "bookUrl": "http://...", "index": 45, "pos": 0, "title": "第46章 石清虚" }
```

批量（App 退出时一次提交）：

```http
POST /api/m/progress/batch
{ "items": [
  { "bookUrl": "http://...", "index": 45, "pos": 0, "title": "第46章 石清虚" },
  { "bookUrl": "http://...", "index": 3,  "pos": 0, "title": "第4章 …" }
] }
```

响应：`{ "ok": true, "updated": 2, "total": 2 }`（不在书架里的书会被跳过）。

---

## 5 其它

| 接口 | 用途 |
| --- | --- |
| `GET /api/m/info` | 版本与接口表（可用来探活）|
| `GET /api/m/cover?url=<bookUrl>` | 封面（服务端代理，无防盗链）|
| `GET /api/m/library` | 已下载书籍清单（书名 / 来源 / 章节数）|

---

## 6 客户端实现建议

1. **首次启动**：`GET /api/m/sync?full=0` 拿书架 + 源列表；需要让用户选源时再 `?full=1`
2. **定时同步**：记住上次 `serverTime`，下次带 `since=<上次 serverTime>`，只拉变动的书
3. **阅读时**：`/api/m/toc` 取目录 → `/api/m/content` 取正文 → 每翻一章 `POST /api/m/progress`
4. **本地缓存**：以 `bookUrl` 为主键，`durChapterTime` 做冲突判定（时间新的赢）
5. **书源导入**：直接下载 `/api/m/sources.json`，按 Legado 的规则字段解析

### 错误码

| HTTP | 含义 |
| --- | --- |
| 401 | 令牌无效或缺失 |
| 404 | 书不在书架 / 章节不存在 |
| 502 | 上游书源抓取失败（可对同一接口重试一次）|

---

## 7 方向二：App 回传，网页实时显示

网页端订阅 `GET /api/events`（SSE，无需令牌），App 一提交进度，网页的书架立刻更新。

```js
const es = new EventSource('/api/events');
es.onmessage = (e) => {
  const msg = JSON.parse(e.data);      // {type:'progress', bookUrl, index, title, via:'app', at}
  if (msg.type === 'progress') { /* 更新本地书架条目 */ }
};
```

服务端在以下两处会广播：

- `POST /api/m/progress`
- `POST /api/m/progress/batch`

事件体：

```json
{ "type": "progress", "bookUrl": "http://...", "index": 45,
  "title": "第46章 石清虚", "via": "app", "at": 1794086400000 }
```

网页收到后会把书架卡片上的「读到 x/y 章」改写，并弹一条提示。

---

## 8 方向三：借用手机端解析器搜书

有些书源依赖 WebView 或加密接口，服务端跑不了。开启「手机解析」后，本机解析失败的源
会变成一个任务交给 App，App 执行完回传结果，网页拿到后照常显示。

### 8.1 服务端 → 建任务（网页内部用）

```http
POST /api/remote/job
{ "type": "search", "payload": { "source": "https://xxx.com", "key": "斗破苍穹" }, "waitMs": 20000 }
```

服务端会挂起等待，最多 `waitMs`（上限 60s）：

```json
// 成功
{ "ok": true, "data": { "books": [ { "name": "...", "author": "...", "bookUrl": "..." } ] } }
// 失败
{ "ok": false, "error": "手机端没有响应" }
```

### 8.2 App 领任务

```http
GET /api/m/remote/pending?token=…&wait=10000&limit=5
```

长轮询：没有任务时最多挂 10 秒（`wait` 可调，上限 30s），返回：

```json
{ "jobs": [ { "id": "a1b2c3d4e5f6", "type": "search",
              "payload": { "source": "https://xxx.com", "key": "斗破苍穹" }, "age": 1200 } ] }
```

`age` 是任务已等待的毫秒数。

**未确认缓存位置时本接口返回 409**：

```json
{"error":"请先在网页端确认缓存保存位置","needConfirm":true,"setupUrl":"/#/setup"}
```

App 应提示用户「请在网页端确认缓存位置」，并把长轮询间隔放宽到 30 秒一次；
不要把 409 当网络错误做指数退避重试——网页端确认后接口立即恢复 200。

### 8.3 App 回结果

```http
POST /api/m/remote/result?token=…
{ "id": "a1b2c3d4e5f6", "ok": true,
  "data": { "books": [ { "name": "斗破苍穹", "author": "天蚕土豆",
                         "bookUrl": "https://…", "coverUrl": "…", "intro": "…" } ] } }
```

失败时传 `{ "ok": false, "error": "解析失败原因" }`。

### 8.3.1 前置门槛：先确认缓存位置（2.1.0 起）

服务端在**安装 / 每次升级后**会要求网页端确认缓存保存位置，确认之前软总线是关闭的：

```http
GET /api/m/remote/pending          → 409
{"error":"请先在网页端确认缓存保存位置","needConfirm":true,"setupUrl":"/#/setup"}
```

网页端确认接口：

```http
GET  /api/setup                    → {needConfirm, version, confirmedVersion, cacheDir, cachePath, dirs}
POST /api/setup/confirm {"cacheDir":"/vol1/1000/Books"}
     → {ok:true, needConfirm:false, ...}
```

确认后写入 `downloadDir` 与 `setupVersion=当前版本`，`/api/m/remote/pending` 与 `/api/remote/job` 立即恢复 200。
App 侧建议：收到 409 时提示「请在网页端确认缓存位置」，并降低轮询频率（如 30s 一次）。

### 8.3.2 缓存同步的两个新分支（2.2.1 起）

`POST /api/m/cache` 行为补充：

| 分支 | 触发条件 | 响应 |
| --- | --- | --- |
| 本地已有同名电子书 | 书名命中 `ebook` 登记表（epub/mobi/txt/pdf） | `{ok:true, skipped:true, reason:"local-ebook", local:{sha1,format,status}}`，不写 `.nb` |
| 客户端只有 TXT | 请求体 `format:"txt"` + `text` | 服务端用本地 Python 引擎分章，响应带 `"via":"local-txt"` |
| 常规 | 其它 | 原行为，`"via":"legado"` |

- 上传接口只收**裸 body**，不支持 `multipart/form-data`（`curl -F` 会 400 `code:"multipart"`）
- 想强制同步：请求体带 `skipIfLocal:false`
- TXT 分章失败返回 502 `本地 TXT 解析失败：…`，客户端可回退传 `.nb`

#### 多客户端 / 多书源并发合并（0.1.25+）

同一本书被 7–8 个客户端用不同书源、不同章节数同时上传时，服务端不再"后到覆盖"，而是合并：

| 维度 | 规则 |
| --- | --- |
| 作品身份 | `workId = sha1(normName + '|' + normAuthor)`；书名去《》、`(全本/精校/完结/校对版/无删减/TXT)` 后缀，作者去空格标点 |
| 目录 | 同一 workId 只用一个目录，不再产生「书名 (2)」；旧目录按 bookUrl / 书名+作者自动复用 |
| 章节身份 | 优先章号 `第N章/第十二回`（中文数字归一），无章号用标题归一化，再不行用正文 sha1 |
| 章节数不同 | 取并集：主版本 + 各源独有章节；同章不同正文记 `variants`，正文取**更长**的一份 |
| 切分差异 | 同章正文长度差 >2.2 倍记 `splitMismatch`，不强行合并，供页面排查 |
| 原始文件 | 按来源分目录：`raw/<srcHash>/<文件名>.nb`，互不覆盖 |
| 元数据 | `meta.json` v2：`workId / sources{srcHash:{bookUrl,origin,chapters,lastSync}} / chapters[{key,num,sha,file,variants,images}] / stats`|
| 并发 | 锁粒度 = workId：同书串行、不同书并行；写入 `tmp + rename` 原子替换 |
| 响应 | 新增 `sources / added / merged / duplicates / splitMismatch`；`chapters` 为合并后的 canonical 章数 |

响应示例：

```json
{
  "ok": true,
  "dir": "/vol2/@appdata/…/downloads/cache/书名",
  "chapters": 1520,
  "withText": 1520,
  "sources": 8,
  "added": 145,
  "merged": 760,
  "duplicates": 615,
  "splitMismatch": 12
}
```

网页端「设置 → 数据 → 本地 .nb 缓存文件」按 `workId` 聚合展示：`来源 8 · 缓存 1520 章 · 同步 N 章 · 变体 M · 切分冲突 K`。

### 8.4 任务类型

| type | payload | data 约定 |
| --- | --- | --- |
| `search` | `{source, key}` | `{books: [{name,author,bookUrl,coverUrl,intro,kind}]}` |
| `toc` | `{source, bookUrl}` | `{chapters: [{title,url}]}` |
| `content` | `{source, chapterUrl}` | `{paragraphs: ["…"]}` |
| `bookinfo` | `{bookUrl, source, name, author}` | `{intro, coverUrl, wordCount}`：补简介/封面/字数；失败回 `ok:false` 时服务端回落本机抓取 |
| `cover` | `{bookUrl, source, name, author}` | `{coverUrl}`：只取封面（2.6.17+ 拆分任务，客户端不支持时服务端回退 `bookinfo`） |
| `intro` | `{bookUrl, source, name, author}` | `{intro, author, kind, wordCount, lastChapter, totalChapterNum}`：只取简介与元数据（同上回退） |
| `rank` | `{url}` | `{books: [{name, author, bookUrl, coverUrl, intro}]}`：榜单页地址，如 `https://www.qidian.com/rank/recom/` |
| `ebook-parse` | `{sha1, name, format, size, fileUrl, token, schema, partMaxBytes}` | `{chapters, parts, chars}`：本地电子书分片解析，见 `电子书解析引擎接入.md` |
| `ebook-chapter` | `{sha1, index, name, format, fileUrl, token, schema}` | `{title, paragraphs:[{k,t}]}`：toc-only/partial 书缺章时由服务端发起，客户端用原文件取该章回传 |

以上 9 种是 `/api/remote/job` 与软总线白名单内的合法类型，其它 type 建任务时直接返回
400「不支持的任务类型」。其中 `ebook-parse` 的等待上限单独放宽到 **240 秒**（其它类型 60 秒）。

客户端错误码约定（`ebook-parse`）：`drm` / `corrupt` / `unsupported` / `kf8-unsupported`
回传 `ok:false` 后服务端**不做本地兜底**；其它错误（网络、超时、上传失败）服务端会兜底本地解析。

> 软总线的**任务分类、设备隐藏性能分、领取锁定与幂等规则**见
> [`软总线路由与权重.md`](./软总线路由与权重.md)。

### 8.4.1 本地电子书的两种形态

| 形态 | 客户端行为 | 服务端状态 |
| --- | --- | --- |
| 整本解析 | part0 + 正文分片，`total = 1 + N` | `partial` → `complete` |
| **仅目录先行** | 只传 part0，带 `tocOnly:true`、`total=1` | `toc-only`，正文按需 |

`toc-only` 下 `/api/content` 可能返回 **200 + `needChapter`**（不是正文也不是 404）：

```json
{"needChapter":5,"sha1":"…","status":"toc-only","via":"ebook-local-miss"}
```

客户端收到后调 `POST /api/m/ebook/chapter?sha1=&index=` 推送该章，再重新取正文。
其它形态下 `/api/content` 仍按老约定返回 `{paragraphs:[…]}` 或 404。

### 8.4.2 客户端传书（不经过 WebDAV）

```http
POST /api/m/ebook/upload?name=<文件名>
X-Upload-Token: <uploadToken>        // 设置 → 手机接入 → 传书令牌
<二进制>
```

- 支持 pdf / mobi / azw3 / epub / txt，默认上限 1024 MB（`uploadMaxMB`）
- 上传后自动入库并派发，返回 `{ok, sha1, status, name, format, size}`
- **此接口不校验 `X-Api-Token`**，只校验 `X-Upload-Token`（或 `?token=`）
- 令牌查询：`GET /api/ebook/upload`；重置：`POST /api/ebook/upload/reset-token`

PDF 另支持原页模式：`/api/ebook/pages` 触发渲染，`/api/content?...&mode=page` 按页取图。

### 8.5 App 侧实现建议

```text
loop:
  jobs = GET /api/m/remote/pending?wait=15000
  for job in jobs:
      result = 用书源规则在本地执行 job.type
      POST /api/m/remote/result {id: job.id, ok: true, data: result}
  sleep 1s
```

配上「前台服务」常驻，用户搜索时手机在后台就能接管解析；服务端 20 秒内没等到会退回本地结果。

---

## 9 把 App 本地新增的书推到 NAS

App 在自己这边加了一本书（本地书架有 5 本，NAS 只有 4 本）时，用这个接口补推：

```http
POST /api/m/books?token=…
{ "bookUrl": "https://…", "name": "书名", "author": "作者",
  "coverUrl": "https://…", "intro": "…", "originName": "手机端",
  "index": 3, "title": "第三章 标题" }
```

也支持一次传数组：`{ "books": [ … ] }` 或直接 `[ … ]`。

响应：`{ "ok": true, "added": 1, "updated": 0, "total": 5 }`

- 已存在的书按 `bookUrl` 合并（只覆盖传上来的字段）
- 新增的书会立刻出现在网页书架（通过 `/api/events` 广播 `{type:'shelf', action:'add'}`）

### 进度回传时也可以顺带建书

`POST /api/m/progress/batch` 的每一项如果带 `name`，服务端会自动建一条书架记录：

```json
{ "items": [
  { "bookUrl": "https://…", "name": "书名", "author": "作者", "index": 3, "title": "第三章" }
] }
```

不带 `name` 且书不存在时，会在响应的 `missing` 数组里返回这些 `bookUrl`，App 可以据此补传：

```json
{ "ok": true, "updated": 2, "total": 3, "missing": ["https://…"] }
```

> 建议：App 每次启动先 `GET /api/m/sync` 比对本地书架，把 NAS 没有的书用 `/api/m/books` 推上去，
> 再开始同步进度，这样两边数量才一致。

---

## 10 外网访问（不止内网）

服务端只监听 `:1122`，默认设计为**局域网使用**。要在外网同步，不要让 App 写死某个内网 IP，
把它做成「服务器地址 + 令牌」两个可配置项，然后在 NAS 侧选一种打通方式。

### 10.1 三种常见方案

| 方案 | 适用 | 优点 | 代价 |
| --- | --- | --- | --- |
| **组网（Tailscale / ZeroTier）** | 推荐 | 不用端口映射、不用公网 IP、自带加密 | 手机装一个客户端 |
| **fnOS 反代 + 域名 + HTTPS** | 有域名 | 标准 HTTP 服务，浏览器/App 都能用 | 需要备案域名或 DDNS |
| **frp / Cloudflare Tunnel** | 无公网 IP | 能穿透 NAT | 依赖第三方服务 |

### 10.2 方案 A：组网（最省事）

1. NAS 和手机都装 Tailscale，登录同一账号
2. NAS 会得到一个固定地址，如 `http://100.64.1.33:1122`
3. App 里服务器地址填这个

优点：不暴露任何端口到公网，令牌之外还有一层网络隔离。缺点：手机得常驻 VPN。

### 10.3 方案 B：fnOS 反向代理

1. 应用中心 → 反向代理 → 新建，目标填 `http://127.0.0.1:1122`
2. 域名填你的 DDNS 域名，开启 HTTPS（Let's Encrypt 或自签）
3. App 里地址填 `https://nas.example.com`（不要再带 `:1122`）

注意：反代后路径前缀可能变成 `/app/legado-web/`，此时接口是
`https://nas.example.com/app/legado-web/api/m/sync`，App 需要支持自定义 base path。

### 10.4 方案 C：frp / Cloudflare Tunnel

- frp：自建服务端，`local_port = 1122` 映射到一个远程端口
- Cloudflare Tunnel：`cloudflared tunnel --url http://127.0.0.1:1122`，得到 `https://xxx.trycloudflare.com`

两者都会给你一个**公网可访问的 https 地址**，直接填进 App 即可。

### 10.5 安全要点

1. **只暴露必要路径**：如果反代能配路径规则，只放行 `/api/m/*`，别把 `/dav/`（可写备份区）暴露出去
2. **必须开 HTTPS**：令牌在 HTTP 里是明文，公网上等于没有
3. **令牌定期重置**：「设置 → 手机接入 → 重置」，重置后 App 要重新填
4. **不要端口直连**：把 1122 直接映射到公网等于把整个应用（包括 WebDAV 写权限）敞开
5. **自签证书**：App 端要么信任该证书，要么在开发阶段临时跳过校验（正式版别关）

### 10.6 App 端该怎么做

```text
设置项：
  serverUrl  例：http://10.5.4.70:1122  或  https://nas.example.com
  token      设置页里的访问令牌

启动时：
  GET  {serverUrl}/api/m/info     （带 X-Api-Token）
  → 200：地址与令牌都正确，展示书架
  → 401：令牌错
  → 超时：地址不通（DNS / 端口 / 证书）
```

把探测失败的原因区分开提示用户，比一句「连接失败」有用得多。

---

## 11 软总线：哪台设备能代理解析

服务端维护一份「解析设备」清单，App 只要在轮询任务时自报身份，就会出现在网页的
「设置 → 软总线 → 手机解析待命」里。

### 11.1 设备报到（跟着领任务一起带上即可）

```http
GET /api/m/remote/pending?token=…
    &id=<设备唯一id>&name=<设备名>&model=<机型>&ver=<App版本>&wait=15000
```

也可以用请求头：`X-Device-Id` / `X-Device-Name` / `X-Device-Model`。

- 60 秒内有轮询算「在线」，超过显示离线
- 服务端按 `id` 去重，同名设备只保留一条

### 11.2 查看总线

```http
GET /api/bus
```

```json
{
  "devices": [
    { "id": "phone-demo", "name": "红米K60", "model": "Redmi K60", "version": "1.0",
      "lastSeen": 1794132208060, "handled": 12, "enabled": true, "online": true, "idle": 1 }
  ],
  "pending": 0
}
```

`handled` 是该设备累计代理解析的次数。

### 11.3 允许 / 暂停某台设备

```http
POST /api/bus/toggle
{ "id": "phone-demo", "enabled": false }
```

暂停后服务端不再给它派任务。

### 11.4 优先手机解析（设置项）

「设置 → 软总线 → 优先手机解析」开关，对应配置 `preferRemote`：

| 状态 | 搜索时的行为 |
| --- | --- |
| 关闭（默认） | 先本机解析，失败的源才问手机 |
| 开启 | 先问在线设备（最多等 8 秒），拿不到再本机解析 |

返回结果里 `via: "phone"` 表示这条来自手机，网页上会标「📱 手机解析」。

### 11.5 手机解析的书，目录和正文也走手机

搜索阶段由手机返回的书会带上 `viaPhone: true`。这类书加入书架后：

| 操作 | 服务端行为 |
| --- | --- |
| 打开目录 | 发 `toc` 任务给手机，等 `chapters` 回传后写进书架（`totalChapterNum` 同步） |
| 阅读正文 | 发 `content` 任务给手机，等 `paragraphs` 回传后进缓存 |

任务载荷：

```json
// toc
{ "source": "https://…", "bookUrl": "https://…", "name": "书名" }
// 回传
{ "chapters": [ { "title": "第一章", "url": "https://…" } ] }

// content
{ "source": "https://…", "chapterUrl": "https://…", "title": "第一章" }
// 回传
{ "paragraphs": ["第一段", "第二段"] }
```

超时（目录 20 秒 / 正文 25 秒）或手机不在线时，服务端会退回本地书源解析；
本地也没有该源时书架会显示「目录为空」。

> 所以 App 端必须实现 `toc` 与 `content` 两种任务，只回 `search` 会导致
> 「书能搜到、点开没目录」。

---

## 12 令牌与配置接口（安全说明）

`apiToken` 是访问 `/api/m/*` 的唯一凭据，服务端不再把它随便发给任何人。

### 12.1 `/api/config` 的下发规则

| 请求来源 | 是否返回 `apiToken` |
| --- | --- |
| 本机（fnOS 网关 `127.0.0.1` / unix socket） | ✅ 返回 |
| 已携带正确 `X-Api-Token` 的请求 | ✅ 返回 |
| 局域网其它设备直连 `:1122` | ❌ 不返回，附带 `tokenRequired: true` |

也就是说：**外部设备读 `/api/config` 只能拿到主题、字号这类非敏感设置，拿不到令牌。**

### 12.2 客户端该怎么办

App 不要把「读配置」当成取令牌的手段。正确流程：

1. 用户在设置里手动填 `token`（从飞牛桌面打开本应用 → 设置 → 手机接入 查看）
2. App 把 token 存本地（建议加密存储）
3. 之后所有请求都带 `X-Api-Token`

### 12.3 仍然存在的风险

- `POST /api/config`（改设置）目前不校验令牌：能访问 `:1122` 的局域网设备可以改主题/下载目录等，
  但改不了令牌本身（重置令牌需要令牌）
- 因此**不要把 1122 直接映射到公网**；外网请用组网或反向代理 + HTTPS，见第 10 章

---

## 13 App 上传：封面与书源

App 除了回传进度，还可以把**封面图片**和**书源**一并推到 NAS，两边保持同一套数据。

### 13.1 上传封面

两种方式，都返回本地封面地址：

**A. JSON + base64**（适合从网络取到图片后再转）

```http
POST /api/m/cover      X-Api-Token: …
{ "bookUrl": "https://…", "mime": "image/jpeg", "data": "<base64>", "coverVer": 1764556800123 }
```

**B. 直接传二进制**（更省内存）

```http
POST /api/m/cover?bookUrl=https%3A%2F%2F…&v=1764556800123   X-Api-Token: …
Content-Type: image/png
<二进制图片>
```

响应：

```json
{ "ok": true, "coverUrl": "http://192.168.5.114:1122/api/covers/5c1490be35afe31c.png",
  "size": 70, "book": true, "coverVer": 1764556800123 }
```

- 图片存到应用数据目录 `covers/`；文件名 = `sha1(bookUrl + "|" + coverVer)` 前 16 位
- **换封面必须带新的 `coverVer`（客户端毫秒时间戳）**，否则文件名不变，浏览器/客户端会继续用 7 天缓存
- 不带 `coverVer`（4.0.17 及更早）行为不变，文件名仍是 `sha1(bookUrl)`，不会 400
- `bookUrl` 命中书架里的书时，自动把该书的 `coverUrl` 改成这个本地地址（`book: true`）
- 单张上限 8 MB（JSON 与二进制两条路径一致，超限 413）；仅支持 png/jpeg/webp/gif，按魔数校验
- `coverVer` 必须是 0..2^53-1 的安全整数，否则服务端归 0
- `bookUrl` 必须在书架，否则 400 `book-not-found` 且不落盘
- `/api/m/sync?full=1` 返回的 `coverUrl` 为绝对地址

封面读取：`GET /api/covers/<文件名>`（无需令牌，`Cache-Control: max-age=604800`）。
换封面时服务端会删除该书旧封面文件，并广播 `{type:"cover",bookUrl,coverUrl,coverVer}` 给 Web 端。

### 13.2 上传书源

```http
POST /api/m/sources      X-Api-Token: …
[ { "bookSourceName": "…", "bookSourceUrl": "…", "ruleSearch": { … } }, … ]
```

也接受 `{ "sources": [ … ] }`。按 `bookSourceUrl` 去重：

```json
{ "ok": true, "added": 0, "updated": 1150, "duplicated": 0, "total": 1150 }
```

- 入库前每个源都会走 `normalizeSource()`：补 `type`（来自 `bookSourceType`）、`ruleSearch/ruleBookInfo/ruleToc/ruleContent` 默认对象、
  `enabled`，以及 `@js:` 规则用到的运行时方法（`getKey()`/`getVariable()` 等）
- 写入 `lastUpdateTime`：客户端带了就用客户端的时间戳，没带按服务端当前时间
- 同一批里重复的 `bookSourceUrl` 只保留第一条，计入 `duplicated`
- 已存在的源用新字段覆盖（`enabled` 不传则保留原值）
- 新源默认启用，导入后网页端书源列表立刻可见
- 请求体上限 32 MB，整包 1000+ 个源（约 8 MB）实测可以一次推完
- **全量推送无法表达删除**：要删源请用 §17.2 的 `POST /api/m/sources/sync` 的 `deleted` 数组

### 13.3 App 侧建议

```text
同步时：
  for book in 本地新增的书:
      POST /api/m/books            # 书架
      if 有封面: POST /api/m/cover  # 封面
  if 本地书源有更新:
      POST /api/m/sources          # 只传变化的即可（按 bookSourceUrl 合并）
  POST /api/m/progress/batch       # 进度
```

与 yuedu-pro 的「接入飞牛服务器」保持一致：书源仍然是 Legado 数组格式，
只是方向从「NAS → App」变成「App → NAS」也支持了。

---

## 14 自动同步：加书即同步（推荐实现）

触发条件只有一个：**App 把一本书加进本地书架**。加完立刻推 NAS，不依赖用户再点「同步」。

### 14.1 触发点

| App 里的动作 | 是否触发 |
| --- | --- |
| 搜索页「加入书架」 | ✅ |
| 详情页「加入书架」 | ✅ |
| 换源后重新加书 | ✅ |
| 导入书单 / 批量加书 | ✅（逐个或批量） |
| 只翻开阅读、不改书架 | ❌ |

### 14.2 一次请求搞定「书 + 封面」

把封面 base64 塞进同一个请求，避免两次往返：

```http
POST /api/m/books      X-Api-Token: …
{
  "bookUrl": "https://…",
  "name": "书名",
  "author": "作者",
  "originName": "源名",
  "coverData": "<base64 或 data:image/png;base64,…>",
  "coverMime": "image/png",
  "intro": "简介",
  "totalChapterNum": 120,
  "index": 0
}
```

响应：

```json
{ "ok": true, "added": 1, "updated": 0, "total": 11 }
```

- `coverData` 会被落盘到 `covers/`，该书的 `coverUrl` 自动指向本地地址
- 同一 `bookUrl` 再推是**更新**（`updated: 1`），不会重复加书，可以放心重试
- 没有图片就省略 `coverData`；也可以单独调 `POST /api/m/cover`

### 14.3 书源同样自动推

本地书源有新增或修改时，跟加书一起推（只传变化的）：

```http
POST /api/m/sources   [ { "bookSourceName": "…", "bookSourceUrl": "…", "ruleSearch": {…} } ]
```

### 14.4 失败重试

加书是用户操作，网络可能不通，要排队重试：

```text
onAddBook(book):
    localDB.insert(book)                 # 先本地成功
    pendingQueue.push({ type: 'book', bookUrl, payload, retries: 0 })
    flush()

flush():
    while pendingQueue.top():
        item = pendingQueue.top()
        try:
            POST /api/m/books  (带 coverData)
            pendingQueue.pop()
        catch (e):
            item.retries += 1
            if item.retries > 5: 标记 failed，通知用户「未同步到 NAS」
            else: 等 2^retries 秒后再试（2/4/8/16/32）
            break        # 队列保序，失败就停，等下次事件再 flush
```

队列要持久化（SQLite / SharedPreferences），App 被杀掉、手机重启后还能补传。

### 14.5 批量加书

书单导入时不要每条都发一次请求，攒成一批：

```http
POST /api/m/books
{ "books": [ { … }, { … } ] }
```

单批建议 ≤ 20 本，避免请求体过大。

### 14.6 双向一致的判定

| 场景 | 处理 |
| --- | --- |
| NAS 已有同 `bookUrl` | 覆盖元数据，进度以 `durChapterTime` 大的为准 |
| NAS 没有 | 新增 |
| App 删书 | 调 `DELETE /api/books?url=<bookUrl>`（可选，默认不同步删除） |

### 14.7 网页端会立刻看到

服务端在加书/换封面后会通过 `/api/events` 广播：

```json
{ "type": "shelf", "action": "add", "bookUrl": "https://…", "via": "app" }
```

网页开着的话书架会自动刷新出这本新书，不用手动点刷新。

---

## 15 每日推荐（`GET /api/daily`）

服务端每天抓一次榜单，缓存在 `daily.json`，网页端「搜索 → 每日推荐」直接展示。

```json
{
  "source": "纵横",
  "url": "https://www.zongheng.com/rank",
  "updatedAt": 1794132400000,
  "count": 30,
  "books": [ { "rank": 1, "name": "无敌天命", "author": "", "score": "15020",
               "url": "https://www.zongheng.com/detail/1336976", "cover": "", "from": "纵横" } ]
}
```

取值顺序：

1. **起点** `https://www.qidian.com/rank/recom/` —— 有反爬（返回 202 挑战页），
   服务端直连通常拿不到；如果软总线有在线手机，会先让手机抓（任务类型 `rank`）
2. **纵横** `https://www.zongheng.com/rank` —— 服务端可直连，作为主力来源
3. **17K** `https://www.17k.com/top/` —— 再兜底
4. 全都失败 → 返回磁盘里的上一次结果（`stale: true`）

缓存 6 小时；App 也可以直接调这个接口做「今日推荐」页。

---

## 16 缓存同步：直接搬客户端缓存文件

App 不需要自己解析正文再重排版，**把缓存文件原样发上来**即可：服务端自己转码成网页端可读的格式。

### 16.1 请求

```http
POST /api/m/cache      X-Api-Token: …
{
  "layout": "legado",
  "book": {
    "bookUrl": "https://…",
    "name": "书名",
    "author": "作者",
    "origin": "https://源站",
    "originName": "源名",
    "intro": "简介",
    "durChapterIndex": 12
  },
  "coverData": "<base64>",
  "coverMime": "image/jpeg",
  "chapters": [
    {
      "index": 12,
      "title": "第十二章 雾",
      "file": "00012-9f86d081884c7d65.nb",
      "raw": "　　浓雾在窗外翻滚……
　　他转过身，看到了<img src=\"https://…/1.jpg\">挂在墙上。"
    }
  ],
  "images": [ { "name": "1.jpg", "data": "<base64>" } ]
}
```

字段说明：

| 字段 | 说明 |
| --- | --- |
| `layout` | 固定 `legado`（客户端缓存的原始格式） |
| `chapters[].file` | 客户端缓存文件名，如 `00012-<titleMD5>.nb`，原样保存 |
| `chapters[].raw` | 该文件**原文**（直接 `File.readText()` 的内容，不要预处理） |
| `images[]` | 章节里的图片文件（`name` 建议用客户端里的文件名，如 `<md5>.jpg`）|
| `coverData` | 封面 base64（可选） |

`raw` 里的特征（服务端会处理，App 不用管）：

- 段首两个全角空格 `　　`
- 段落用 `
` 分隔
- 可能夹着 `<img src="…">` 单标签

### 16.2 服务端做什么

1. **原样存一份**：`raw/<客户端文件名>`，方便以后回传 App 或排查
2. **转码一份**：去标签、去段首缩进、按行拆成段落，`<img>` 换成 `[图片]`，
   段落间空一行，写成 `0001 第十二章 雾.txt`
3. **图片**：存 `images/<name>`
4. **封面**：存公共 `covers/` 目录，并写回书架该书的封面
5. **登记书架**：`book.chapters` 带上 `file` 字段，`cachedDir` 指向本目录
6. 之后 `/api/content` 直接读本地文件，不再访问网络

### 16.3 落盘结构

```
<下载目录>/cache/<书名>/
    meta.json
    cover.jpg
    0001 第十二章 雾.txt      ← 转码后，网页阅读读这个
    0002 第十三章 墙.txt
    raw/
        00012-9f86d081884c7d65.nb   ← 客户端原文
        00013-0a1b2c3d4e5f6a7b.nb
    images/
        1.jpg
```

### 16.4 响应

```json
{ "ok": true, "layout": "legado", "dir": "/vol3/1000/DownLoad/cache/书名",
  "chapters": 2, "withText": 2, "images": 1, "bytes": 484,
  "cover": "http://192.168.5.114:1122/api/covers/b0ca563fe607eede.png" }
```

### 16.5 App 侧实现

```text
书目录 = /Android/data/io.legado.pro/files/book_cache/<book.getFolderName()>
chapters = 遍历该目录下 *.nb：
    { index: 从文件名前 5 位解析,
      title: 从 DB 的 BookChapter 取,
      file:  文件名,
      raw:   File.readText() }

images = 遍历 <书目录>/images/*：{ name, data: base64 }
POST /api/m/cache { layout:'legado', book, coverData, chapters, images }
```

要点：

- **不要**在 App 里做去标签、补缩进等处理，原样传 `raw`
- 一次请求体上限 32 MB，整本几千章建议分批（每批 50 章，`book` 相同、`chapters` 不同）
  分批会新建目录，所以更推荐**一次推完整本**；后续可加增量参数
- 重名书目录自动加 `(2)`

---

## 17 书源双向同步（C/S，最后一次修改为准）

客户端和服务端各有一份书源，改动可能发生在任何一边。约定用 **`lastUpdateTime`（毫秒）**
做「最后写入者赢」（LWW）判定：**谁的时间戳大，谁的版本生效**。

### 17.1 拉取增量：`GET /api/m/sources/sync?since=<毫秒>`

```json
{
  "ok": true,
  "serverTime": 1794149022425,
  "sources": [ { "bookSourceUrl": "…", "bookSourceName": "…", "lastUpdateTime": 1794149000000, "ruleSearch": {…} } ],
  "truncated": false
}
```

- `since=0` → 全量
- 只返回 `lastUpdateTime > since` 的源
- 客户端把返回的每个源存本地，并把 `serverTime` 记为下次的 `since`

### 17.2 推送改动：`POST /api/m/sources/sync`

客户端实现：`FnReaderAutoSync`（yuedu-pro 补丁，桥接服务连上后每 5 分钟自动跑一次）；
服务端兼容三种请求体，客户端任选其一：

- `{"updated":[...], "deleted":[...], "since":<毫秒>}`
- 裸数组 `[...]`（等价于 `updated`）
- `{"sources":[...]}`（等价于 `updated`）

`deleted` 里两种写法都接受：

- 字符串 `"https://…"`：直接删除（按“现在就删”处理，0.1.18 起不再被静默忽略）
- 对象 `{ "bookSourceUrl": "https://…", "lastUpdateTime": 毫秒 }`：按 LWW 比较，服务端版本更新时保留并进 `pull`

响应里的 `pull` / `pullDeleted` 是服务端比客户端新的部分，客户端应写回本机书源库。

```json
{
  "since": 1794148000000,
  "updated": [
    { "bookSourceUrl": "https://…", "bookSourceName": "…", "lastUpdateTime": 1794149100000, "ruleSearch": {…} }
  ],
  "deleted": [
    { "bookSourceUrl": "https://…", "lastUpdateTime": 1794149110000 }
  ]
}
```

响应：

```json
{
  "ok": true,
  "applied": 2,          // 采纳了多少条（新增/覆盖/删除）
  "skipped": 1,          // 因为服务端更进而被忽略的条数
  "pull": [ … ],         // 服务端更进的版本，客户端应以这些为准
  "pullDeleted": [],
  "serverTime": 1794149022425,
  "truncated": false,
  "total": 1254
}
```

### 17.2.1 同步细节（0.1.50+）

- 时间戳相等视为同一版本：服务端**不回传**该源，避免客户端整行 REPLACE 覆盖本地字段
- `pull` / `GET /sync` 只返回 `lastUpdateTime > since` 的源，按时间升序，一次最多 500 条
- 响应新增 `nextSince` 与 `truncated`：客户端应循环调用直到 `truncated=false`（`since=nextSince`）
- 出口字段规范化：`bookSourceType` 统一 0/1/2/3（文本/音频/图片/漫画），`enabledCookieJar`、`enabledExplore`、`enabled` 统一布尔
- 过滤坏源：无任何规则且 `lastUpdateTime<=0` 的源不下发

### 17.2.2 本地小说文件绑定（3.4.1+）

客户端把本地文件书也同步上来时，带：

```json
{
  "bookUrl": "file:///storage/emulated/0/Books/某某小说.txt",
  "localFile": true,
  "fileName": "某某小说.txt",
  "name": "某某小说",
  "author": "",
  "index": 12, "title": "第 13 章", "time": 1795390000000,
  "totalChapterNum": 300
}
```

服务端 `POST /api/m/books` 与 `POST /api/m/progress/batch` 都接受（不再只认 http）：

1. 按 `fileName || name` 查 ebook 索引（忽略扩展名/书名号，模糊匹配）
2. 命中 → 绑定为 `ebook://<sha1>` 条目：`localEbook{sha1,format,name,status}`、`contentSource=local`、`tocUrl=ebook://sha1`、目录取本地解析结果，进度用本次上报值
3. 未命中 → 登记 `local://<normBookName>` 的 pending 条目（带 `sourceFileName`），等电子书扫描完成后自动升级为 `ebook://`，保留进度
4. 响应计数：`{ok, added, updated, bound, pending, skippedDeleted, total}`，其中 `bound` 为本轮绑定成功数、`pending` 为待扫描数

客户端可用 `bound/pending` 提示「已绑定 N 本、待扫描 M 本」。

### 17.3 判定规则

| 情况 | 结果 |
| --- | --- |
| 服务端没有这个源 | 新增 |
| 客户端 `lastUpdateTime` **大于** 服务端 | 覆盖服务端 |
| 客户端 `lastUpdateTime` **小于等于** 服务端 | 忽略，并把服务端版本放进 `pull` |
| 删除且时间戳 ≥ 服务端 | 删除服务端 |
| 删除但时间戳更旧 | 忽略，`pull` 里带回服务端版本 |
| 客户端没带 `lastUpdateTime` | 当作「刚刚修改」 |

服务端自己的改动（网页端导入/启停/删除书源）也会自动写 `lastUpdateTime = Date.now()`，
所以两边都能成为「最后修改者」。

### 17.4 客户端建议流程

```text
每次启动 / 每 10 分钟 / 用户手动点同步：
  since = 本地记的 serverTime（首次 0）
  r = POST /api/m/sources/sync { since, updated: 本地变更队列, deleted: 本地删除队列 }
  对 r.pull 里的每条：按 bookSourceUrl 覆盖本地（服务端版本更进）
  对 r.pullDeleted 里的每条：从本地删除
  本地 serverTime = r.serverTime
  清空本地变更队列
```

本地维护「变更队列」：用户新增/编辑/删除书源时，把源（带 `lastUpdateTime = now`）压进队列，
同步成功后再清空；失败就留着下次重试。

### 17.5 完整导入（批量首次）

第一次接入时如果本地有上千条源，用一次性接口更省事，行为和上面一致（按 URL 合并）：

```http
POST /api/m/sources        [ … ]        // 见 13.2
```

---

## 18 简介补全：让手机把书籍详情带回来

服务端抓不到的简介（起点反爬、晋江字体混淆）可以直接问手机——手机里有登录态和 WebView。

### 18.1 任务类型 `bookinfo`

服务端建任务：

```json
{ "type": "bookinfo", "payload": {
    "bookUrl": "http://www.feisuwx.org/book/274/274864/index.html",
    "source": "https://www.aixiawx.com/",
    "name": "黎明之剑",
    "author": "远瞳" } }
```

手机回传：

```json
{ "id": "…", "ok": true, "data": {
    "intro": "高文穿越到一个即将被魔潮吞没的世界……",
    "author": "远瞳",
    "coverUrl": "https://…/cover.jpg",
    "kind": "奇幻",
    "wordCount": "500万字",
    "lastChapter": "第1594章 8：05",
    "totalChapterNum": 1594 } }
```

字段都可选，服务端只补「原本为空」的字段，不覆盖已有值。

### 18.2 服务端什么时候问手机

| 入口 | 触发条件 |
| --- | --- |
| `GET /api/intro?name=&author=&url=` | 本地书源 + 晋江都没拿到简介，且传了 `url` |
| `GET /api/detail?url=&origin=` | 详情页的 `intro` 或 `coverUrl` 为空 |

成功时响应里带 `"via": "phone"`，同时把结果写回书架（`book.intro`/`coverUrl`/`author`…）。

超时 10 秒，拿不到就按原样返回，不阻塞页面。

### 18.3 App 端实现要点

```kotlin
// 收到 bookinfo 任务
val book = appDb.bookDao.getBook(payload.bookUrl)
val info = webBook.getBookInfoAwait(bookSource, book)   // 走 Legado 自己的详情规则
POST /api/m/remote/result {
    id, deviceId, ok: true,
    data: { intro = info.intro, coverUrl = info.coverUrl, author = info.author,
            kind = info.kind?.toString(), wordCount = info.wordCount,
            lastChapter = info.latestChapterTitle, totalChapterNum = info.totalChapterNum }
}
```

只回你拿得到的字段即可，缺的留空。

### 17.5 客户端实现现状：书源推送尚未接入（2026-11-22 记录）

这一条是**客户端功能缺口**，不是服务端 bug。服务端两个接口实测均可用（测试端 18081）：

```http
POST /api/m/sources          → {"ok":true,"added":1,"updated":1,"total":1150}
POST /api/m/sources/sync     → {"ok":true,"applied":1,"skipped":0,"total":1150}
```

但当前 Android 客户端（`patches/yuedu-pro`、`patches/yuedu-android4`，实测 APK 版本 2.6.12.1）
**没有任何调用这两个接口的代码**。补丁里出现的 `/api/m/` 只有：

```
remote/pending   remote/result   info
ebook/upload     ebook/chapter   ebook/part   ebook/file
```

现象：

- 手机上新增/导入的书源不会进服务器（服务器 `sources.json` 的 `lastUpdateTime` 不会变化）
- 网页端导入了 1150 个源，手机端也不会自动拉到
- 两端书源只能各自维护

绕过方式（已实测）：App「书源 → 导出」得到 `bookSource.json`，再手动灌进服务端

```bash
curl -X POST -H "X-Api-Token: <令牌>" -H "Content-Type: application/json" \
     --data-binary @bookSource.json http://<服务器地址>/api/m/sources
# → {"ok":true,"added":1003,"updated":147,"total":1150}
```

客户端待补（照 §17.4 实现）：书源新增/编辑/删除时写 `lastUpdateTime` 并入本地变更队列；
App 启动 / 每 10 分钟 / 手动同步时 `POST /api/m/sources/sync`，成功后清队列并从 `pull` 覆盖本地。

### 17.6 客户端回传接口覆盖情况（2026-11-22 实测）

「回传」= 客户端主动往服务端写。服务端这边全部可用，客户端（yuedu-pro 补丁，APK 2.6.12.1）
只接了**软总线 + 电子书**两条链路，**书架 / 进度 / 封面 / 书源 / 缓存五类回传都没接**。

| 接口 | 用途 | 服务端 | 客户端 | 实测响应 |
| --- | --- | --- | --- | --- |
| `GET /api/m/remote/pending` | 领软总线任务 | ✅ | ✅ | 正常 |
| `POST /api/m/remote/result` | 回传任务结果 | ✅ | ✅ | 正常 |
| `GET /api/m/info` | 服务端信息 | ✅ | ✅ | 正常 |
| `GET /api/m/ebook/chapter` | 缺章正文回传 | ✅ | ✅ | 正常 |
| `POST /api/m/ebook/upload` | 传书 | ✅ | ✅ | 正常 |
| `POST /api/m/books` | 手机加书同步书架 | ✅ | ❌ | `{"ok":true,"added":0,"updated":1,"total":42}` |
| `POST /api/m/progress` | 单条阅读进度 | ✅ | ❌ | `{"ok":true}` |
| `POST /api/m/progress/batch` | 批量进度 | ✅ | ❌ | `{"ok":true,"updated":1,"total":1,"missing":[]}` |
| `POST /api/m/cover` | 手机封面入库 | ✅ | ❌ | 路由存在（未实测上传） |
| `POST /api/m/sources` | 书源全量/增量导入 | ✅ | ❌ | `{"ok":true,"added":1003,"updated":147,"total":1150}` |
| `POST /api/m/sources/sync` | 书源 LWW 双向同步 | ✅ | ❌ | `{"ok":true,"applied":1,"skipped":0}` |
| `POST /api/m/cache` | 手机缓存正文落服务器 | ✅ | ❌ | 需 `{"book":{"bookUrl","name"},"chapters":[…]}` |

影响：

- 手机上「加入书架」的书不会出现在网页端；网页端的书架也不会自动下发到手机（当前只有软总线解析）
- 手机阅读进度不同步（服务端 `durChapterIndex` 保持不变）
- 手机端做过的封面不会进服务器 `covers/`
- 书源两边各自维护（见 §17.5）
- 手机缓存的正文不会落到服务器 `downloads/cache/`

验证方式（任一端都可复现）：

```bash
T=<令牌>; B=http://<服务器地址>
curl -s -X POST -H "X-Api-Token: $T" -H "Content-Type: application/json" \
  -d '{"bookUrl":"<bookUrl>","index":1,"pos":0}' $B/api/m/progress      # {"ok":true}
curl -s -X POST -H "X-Api-Token: $T" -H "Content-Type: application/json" \
  -d '{"bookUrl":"<bookUrl>","name":"书名"}' $B/api/m/books             # added/updated
```

客户端待补：这五类回传都需要在对应落库点触发（加书、翻页、封面生成、书源变更、缓存完成），
协议体参照本文件 §7（书架）、§9（进度）、§13（封面/书源）、§16（缓存）。

### 17.7 本地模拟客户端（补齐回传验收）

客户端还没实现上面这些回传，所以仓库里放了一个**模拟客户端**，在本地环境把五类回传全跑一遍：

```bash
node tools/mock-client.js http://192.168.1.233:18080 <令牌>
node tools/mock-client.js http://192.168.1.233:18081 <令牌>   # 阿尔法端对照
```

它依次执行并断言服务端状态：

| 步骤 | 接口 | 断言 |
| --- | --- | --- |
| 1 | `GET /api/m/sync` | 书架非空，取一本书作为回传对象 |
| 2 | `POST /api/m/books` | `ok:true`（加书/更新） |
| 3 | `POST /api/m/progress` | `GET /api/books` 里 `durChapterIndex` 等于发送值 |
| 4 | `POST /api/m/progress/batch` | 进度已还原为原值 |
| 5 | `POST /api/m/cover` | 返回 `coverUrl`、`book:true`（已挂到书架） |
| 6 | `POST /api/m/sources/sync` | `applied ≥ 1`，随后自动删除模拟源 |
| 7 | `POST /api/m/cache` | `dir` 落盘、`chapters:1`、`bytes>0` |

实测两端均 **8/8 通过**（本地端 18080、阿尔法端 18081）。这一步只验证服务端契约，
不代表 Android 客户端已经实现——客户端接入后应复用同一套请求体。

---

## 18 书源管理接口（网页 / 管理端）

前面 §13.2、§17 是给客户端用的（都要 `X-Api-Token`）；下面这组是网页端自己用的管理接口，
用于导入、启停、删除书源，以及导出完整 Legado 书源。

### 18.1 列表（精简）

```http
GET /api/sources
```

返回每个源的 `bookSourceName / bookSourceUrl / bookSourceGroup / enabled / checkStatus / checkAt`，
**不含规则体**（规则体走 `/api/m/sources.json` 或 `POST` 导入）。

### 18.2 导入（网页端）

```http
POST /api/sources     [ …Legado 书源数组… ]
```

也接受 `{ "sources": [ … ] }`。行为与 §13.2 一致：`normalizeSource()` → 按 `bookSourceUrl` 合并 →
写 `lastUpdateTime`。响应：

```json
{ "ok": true, "imported": 147, "total": 147 }
```

### 18.3 启用 / 停用

```http
PATCH /api/sources/<bookSourceUrl 的 URL 编码>
Content-Type: application/json

{ "enabled": false }
```

返回 `{ "ok": true }`，同时把该源的 `lastUpdateTime` 更新为当前时间（会参与 §17 的 LWW 同步）。

### 18.4 删除

```http
DELETE /api/sources/<bookSourceUrl 的 URL 编码>
```

```bash
# 例：删掉探针源
curl -X DELETE "http://<服务器>/api/sources/https%3A%2F%2Fprobe.test%2Fonly"
# → {"ok":true}
```

删除不存在的源返回 `404 {"error":"书源不存在"}`。

### 18.5 完整导出（Legado 格式）

```http
GET /api/m/sources.json      X-Api-Token: …
```

导出**带完整规则**的 Legado 书源数组（可再导入到 App 或另一台服务器）。

### 18.6 鉴权说明（重要）

| 接口 | 是否需要令牌 |
| --- | --- |
| `GET/POST /api/m/sources*`、`GET /api/m/sources.json` | ✅ 需要 `X-Api-Token` 或 `?token=` |
| `GET/POST /api/sources`、`PATCH/DELETE /api/sources/<url>` | ⚠️ 不校验令牌（网页本机管理接口） |

也就是说：**任何能访问该端口的人都调得动 §18.3/18.4**。部署在局域网/公网时请靠网络层防护
（只在内网暴露、或走 Cloudflare Tunnel 的访问策略）；后续如需要可以把这几个写操作也纳入令牌校验。

### 17.8 章节正文的 Markdown 字段

`GET /api/content`（以及客户端章节接口）在原有 `paragraphs` 之外新增 `markdown`：

- `paragraphs`：段落数组，元素为 `{k:'p', t:'...'}` 或 `{k:'img', t:'/api/...'}`，保持兼容
- `markdown`：同一章按 Markdown 拼接的文本（段落之间空行，图片为 `![原页](/api/...)`）
- 阅读页默认按 Markdown 渲染；旧客户端忽略该字段不受影响

### 17.9 扫码接入（4.0.0+）

`GET /api/connect/qr`（头 `X-Api-Token` 或 `?token=`）返回：

```json
{
  "ok": true,
  "base": "http://10.5.4.70:1122",
  "version": "4.0.0",
  "text": "http://10.5.4.70:1122",
  "payload": "{\"v\":1,\"type\":\"fnreader-connect\",\"name\":\"legado-web\",\"base\":\"http://10.5.4.70:1122\",\"token\":\"<apiToken>\",\"caps\":[\"search\",\"books\",\"progress\",\"sources\",\"ebook\",\"tre\"],\"at\":1796000000000}"
}
```

二维码内容就是 `payload`（JSON 字符串），约定字段：

| 字段 | 说明 |
| --- | --- |
| `v` | 协议版本，当前 1 |
| `type` | 固定 `fnreader-connect` |
| `name` | 服务端应用名 |
| `base` | 服务端可达地址（含端口） |
| `pairToken` | 一次性配对码（10 分钟、单次），不直接下发 apiToken |
| `expiresAt` | 配对码过期时间（毫秒） |
| `caps` | 能力列表：search/books/progress/sources/ebook/tre |
| `at` | 生成时间（毫秒，仅提示用） |

App 扫码后解析 `payload`，把 `base` + `token` 写入接入配置即可；二维码由网页端用本地 `qrcode.min.js` 生成，不依赖外网。

配对换令牌：

```
POST /api/connect/pair
{ "pairToken": "<二维码里的 pairToken>", "name": "可选设备名" }
→ { ok:true, token:"<apiToken>", base:"http://10.5.4.70:1122", name:"legado-web", pairedAt:... }
```

配对码单次使用、10 分钟过期，失败尝试按 IP 限流（10 次/10 分钟）。二维码本身不含 apiToken，截图泄露的风险被限制在 10 分钟内且只能换一次；仍建议在 HTTPS 反代后使用，避免局域网明文嗅探。

### 18 鉴权与访问模式（4.0.3+）

- 默认 `accessMode=wan`：除 `/api/health`、`/api/login`、`/api/connect/pair` 外，所有 `/api/*` 需要
  `X-Api-Token`、`?token=` 或登录 cookie（`fr_token`）
- `accessMode=lan`（设置 → 手机接入可切）：仅私网 IP 免登录；公网来源仍需令牌
- 浏览器登录：`POST /api/login {token}` → `Set-Cookie: fr_token=...; HttpOnly; SameSite=Lax`；`POST /api/logout` 退出
- 已鉴权请求可用 `GET /api/secrets` 读取 `apiToken` / `uploadToken`；`GET /api/config` 不再返回 `uploadToken`
- 客户端上传（`/api/m/ebook/upload`）只认 `X-Upload-Token`/`?token=` 的上传令牌，可绕过 apiToken 门禁
- CORS 只对同源放行；跨站写请求（带 Origin）会被 403
- 配置写入白名单：`apiToken/uploadToken/accounts/cookies/treClientToken` 不能经 `POST /api/config` 修改；
  `downloadDir/ebookDir` 限制在数据根或 `/vol*/<uid>/` 书库根，拒绝 `@app*` 目录

### 19 代理 md 上传目录绑定（4.0.9+）

`POST /api/m/ebook/upload` 新增查询参数：

| 参数 | 说明 |
| --- | --- |
| `bookUrl` | 源书地址；存在时尝试绑定到书架书 |
| `sourceUrl` | 书源地址（记录用） |
| `tocHash` | 目录快照哈希：sha1(chapters.map(c=>c.url||c.title).join('|')).slice(0,16) |
| `taskId` | 服务端下发的任务 id |
| `complete` | `1` 整本 / `0` 部分（连续前缀） |

响应新增 `bind`：`{bound:true,...}` 或 `{bound:false,reason:'toc-mismatch',currentTocHash,incomingTocHash}`。绑定后 `/api/content` 返回 `via:'local-md'`。

### 20 本地书删除墓碑与设备归属（4.0.21+）

- `POST /api/m/books` 的 `localFile=true` / `local://` 条目现在同样受删除墓碑约束：
  - 删除后客户端再同步，返回 `skippedDeleted+1`，不会重建
  - 需要恢复必须显式 `force: true`，服务端同时清除墓碑
- 墓碑匹配：`local://` URL、按文件名生成的 pending URL、绑定后的 `ebook://sha1`、宽松书名（忽略“本地”前缀/书名号/标点/扩展名）
- `addedBy`：两条上报路径都会记录 `x-device-id` 请求头（没有则 `unknown`），书架接口原样返回
- `POST /api/m/progress/batch` 新建本地书时同样记录 `addedBy`，响应新增 `skippedDeleted`

### 20.x 目录字段（4.0.21）

`GET /api/toc?url=` 返回 `{chapters,tocAt,stale?}`：

- `tocAt`：目录解析时间（毫秒）
- `stale:true`：返回的是缓存，后台正在刷新；刷新完成会通过 SSE 发 `{type:"toc"}`
- `refresh=1`：强制刷新并绕过 10 分钟失败冷却
- `local=1`：跳过软总线手机解析（诊断）
- 本地电子书 `ebook://` 也返回 `tocAt`

### 20.y 加书即预热目录（4.1.3）

`POST /api/m/books`、`POST /api/books`、`POST /api/m/progress/batch` 新建书时，服务端会自动发起一次目录解析：

- 优先软总线客户端（`toc` 任务），拿不到再本机/Python
- 成功：写入 `tocAt`、`totalChapterNum`，落库并广播 SSE `{type:"toc",reason:"add-book"}`
- 失败：30s / 90s / 300s 退避重试；冷却期不阻塞加书
- `local://`、`ebook://` 跳过
- 可用环境变量调整：`LEGADO_TOC_WARM_GAP_MS`、`LEGADO_TOC_WARM_PER_BATCH`、`LEGADO_TOC_WARM_RETRIES`

### 20.z 停用书源与 PDF 同步（4.1.3）

- `/api/m/sync` 返回 `disabledSources`：客户端软总线代理必须跳过这些源
- 本地 PDF 不跨端同步：服务端 `shelf` 不含 PDF；客户端 `POST /api/m/books` 推本地 PDF 会被忽略并计入 `skippedPdf`
- 两端都有同一 PDF 文件时，各自本地书库保留，不通过同步接口搬运

### 20.aa 客户端 APK 下载（4.1.3）

1. 先请求 `GET /api/client/apk/info` 取 `cached/size/sha256/fallback`
2. 下载 `GET /api/client/apk`；服务端未缓存会回源 GitHub 并缓存
3. 若返回 404 `apk-unavailable`，用响应里的 `fallback`（GitHub Releases 地址）自行下载
