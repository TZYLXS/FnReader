# FnReader 接口清单（按类别）

> 适用版本：FnReader 4.0.21+
> 默认「广域网模式」下，除 `⚪公共` 外所有 `/api/*` 都需要 `X-Api-Token`（推荐；`?token=` 仅 /api/m/* 旧客户端过渡）、`?token=` 或登录 cookie；
> 「局域网模式」仅私网 IP 可免登录。图例：✅ 访问令牌/登录 · ⚪ 公开 · ⬆ 上传令牌 · 🔑 登录专用。

## 1. 认证与接入

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/health` | ⚪ | 版本、运行时、解析池状态 |
| POST | `/api/login` | ⚪ | 访问令牌换 HttpOnly cookie（浏览器） |
| POST | `/api/logout` | 🔑 | 退出登录，清除 cookie |
| GET | `/api/secrets` | ✅ | 返回 `{apiToken, uploadToken}` |
| GET | `/api/connect/qr` | ✅ | 扫码 payload（一次性 pairToken） |
| POST | `/api/connect/pair` | ⚪ | pairToken 换 apiToken |
| GET | `/api/m/info` | ⚪ | App 接入信息探测 |

## 2. 系统与设置

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET/POST | `/api/config` | ✅ | 读取/保存设置（令牌/账号字段不可写，uploadToken 不下发） |
| GET | `/api/setup` | ✅ | 初始化状态 |
| POST | `/api/setup/confirm` | ✅ | 确认缓存目录（目录白名单校验） |
| GET | `/api/engine` | ✅ | 解析引擎状态 |
| GET | `/api/events` | ✅ | SSE 事件流（书架/进度/扫描） |
| GET | `/api/daily` | ✅ | 每日推荐 |
| GET | `/api/accounts` | ✅ | 账号接入状态（只返回是否已设置） |
| GET | `/api/replace-rules` | ✅ | 正文替换规则 |
| GET | `/api/docs` | ✅ | 随包文档 |
| GET | `/api/logs/export` | ✅ | 导出诊断日志（JSON） |

## 3. 书源

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/sources` | ✅ | 书源列表 |
| POST | `/api/sources` | ✅ | 导入书源（JSON 数组/单条/`url`；URL 做私网拦截） |
| DELETE | `/api/sources?url=` | ✅ | 删除单条书源 |
| POST | `/api/sources/batch-delete` | ✅ | 批量删除 |
| POST | `/api/sources/check` | ✅ | 批量体检 |
| POST | `/api/sources/check/disable-unavailable` | ✅ | 禁用不可用源 |
| POST | `/api/sources/check/remove-unavailable` | ✅ | 删除不可用源 |
| POST | `/api/sources/wipe` | ✅ | 清空/重置书源 |
| POST | `/api/m/sources` | ✅ | App 上报书源 |
| GET | `/api/m/sources.json` | ✅ | App 拉取书源 JSON |
| GET | `/api/m/sources/sync` | ✅ | 增量同步（`since`/`nextSince`/`truncated`） |
| GET | `/api/m/sync` | ✅ | 全量同步入口 |

## 4. 书架与书籍

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/books` | ✅ | 书架列表（含 `addedBy`、`localMd`） |
| POST | `/api/books` | ✅ | 加书/更新（同 URL 去重） |
| DELETE | `/api/books?url=` | ✅ | 删书（写删除墓碑） |
| POST | `/api/books/switch` | ✅ | 换源 |
| POST | `/api/books/enrich` | ✅ | 补全简介/封面 |
| POST | `/api/books/cover` | ✅ | 设置封面 |
| POST | `/api/books/content-source` | ✅ | 本地副本/网文源切换 |
| GET | `/api/books/cache` | ✅ | 每本书缓存章节数/.nb 数 |
| GET | `/api/m/shelf` | ✅ | App 书架 |
| GET | `/api/m/books` | ✅ | App 拉书架（同 `/api/m/shelf`） |
| POST | `/api/m/books` | ✅ | App 上报书架（含本地书 `localFile/fileName`） |
| GET | `/api/m/library` | ✅ | App 书库 |
| POST | `/api/m/progress` `/api/m/progress/batch` | ✅ | 进度上报（本地书含 `skippedDeleted`） |
| POST | `/api/progress` | ✅ | Web 端进度保存 |

### 4.1 封面上报 POST /api/m/cover

```json
{ "bookUrl": "https://…", "mime": "image/jpeg", "data": "<base64>", "coverVer": 1764556800123 }
```

或二进制：`POST /api/m/cover?bookUrl=…&v=<coverVer>`（`Content-Type: image/*`）

- 上限 8 MB，支持 png/jpeg/webp/gif
- `coverVer` 可选；带新版本号时文件名变化，避免 7 天强缓存
- 返回 `{ok, coverUrl, size, book, coverVer}`；命中书架会更新 `coverUrl/coverAt/coverSource`
- 不带 `coverVer` 时行为与旧版一致（文件名 `sha1(bookUrl)`）
- 服务端会删除本书旧封面文件，并广播 `cover` 事件给 Web
- `coverVer` 仅接受 0..2^53-1 的安全整数，其他归 0
- JSON 与二进制两条路径都限制 8 MB，超过返回 413 `too-large`
- 只接受 png/jpeg/webp/gif 魔数，svg/html 返回 400 `cover-mime`
- `bookUrl` 不在书架返回 400 `book-not-found`，不落盘
- `/api/m/sync?full=1` 的 `coverUrl` 返回绝对地址（与 `/api/books` 一致）

### 4.1.4 书源批量启停

```
POST /api/sources/batch-enable
{ "urls": ["https://…", "https://…"] }   → { ok, enabled, total }
```

批量停用仍用 `POST /api/sources/check/disable-unavailable` 或单条 `PATCH /api/sources/<url> {enabled:false}`；`/api/m/sync` 的 `disabledSources` 会列出停用项。

### 4.2 目录 GET /api/toc

```
GET /api/toc?url=<bookUrl>[&refresh=1][&local=1]
```

- 返回 `{chapters,tocAt,stale?}`；缓存超过 6 小时先返回旧目录并标 `stale:true`，后台刷新后通过 SSE `{type:"toc"}` 通知
- `refresh=1` 强制刷新，并绕过目录失败后的 10 分钟冷却
- `local=1` 跳过软总线手机解析，强制本机解析（诊断用）
- 本地电子书 `ebook://` 同样返回 `tocAt`

### 4.4 出站请求安全

- 书源/正文/图片/`@js java.ajax` 的出站请求统一校验目标地址，默认拒绝回环、私网、链路本地、云元数据地址
- 重定向逐跳校验；本地测试需要访问私网时可设置 `LEGADO_SSRF_ALLOW_PRIVATE=1`

### 4.3 清除本书缓存 POST /api/cache/book

```json
{ "url": "https://…" }
```

- 返回 `{ok,cleared,total,ttlDays}`
- 仅清理该书正文/磁盘缓存，不动书架与进度

### 4.5 下发目录任务 POST /api/toc/remote

```json
{ "url": "https://…" }
```

- 把该书目录下发到在线大屏/客户端（软总线 `toc` 任务），客户端回传后自动落库并广播 `{type:"toc"}`
- 返回 `{ok:true, jobId, devices, bookUrl}`；无在线设备返回 `{ok:false, reason:"no-device"}`
- 任务 5 分钟有效；客户端失败/超时保留旧目录
- 网页书架「更多 → 发起 TOC」使用此接口，无设备时自动回退本机刷新

## 5. 搜索、目录、正文

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/search` | ✅ | SSE 流式搜索（`/api/search?key=`） |
| GET | `/api/switch-source` | ✅ | 按书名换源搜索 |
| GET | `/api/toc` | ✅ | 目录（`url`） |
| GET | `/api/content` | ✅ | 正文（`url`/`index`；本地 md 返回 `via:local-md`） |
| GET | `/api/detail` | ✅ | 书籍详情 |
| GET | `/api/intro` | ✅ | 简介补全 |
| GET | `/api/searchcache` | ✅ | 搜索缓存 |
| GET | `/api/m/search` | ✅ | App 搜索（同名优先排序） |
| GET | `/api/m/toc` | ✅ | App 目录 |
| GET | `/api/m/content` | ✅ | App 正文 |
| GET | `/api/m/legado/search` | ✅ | Legado 兼容搜索 |
| GET | `/api/m/legado/book` | ✅ | Legado 兼容详情（不在书架时自动入架） |
| GET | `/api/m/legado/toc` | ✅ | Legado 兼容目录 |
| GET | `/api/m/booksource` | ✅ | 书源列表（App） |

## 6. 电子书

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/ebook/list` | ✅ | 电子书索引 |
| POST | `/api/ebook/scan` | ✅ | 手动扫描 |
| POST | `/api/ebook/reparse` | ✅ | 重新解析 |
| GET | `/api/ebook/export` | ✅ | 导出电子书文本（`sha1`） |
| DELETE/POST | `/api/ebook/delete` | ✅ | 删除条目（`file=1` 删源文件） |
| GET | `/api/ebook/pages` | ✅ | PDF 原页渲染进度 |
| GET | `/api/ebook/page/<sha>/<n>` | ✅ | PDF 单页图片 |
| GET | `/api/ebook/settings` | ✅ | 电子书目录/扫描设置 |
| GET | `/api/ebook/upload` | ✅ | 上传配置（formats 含 md/nb） |
| POST | `/api/ebook/upload/reset-token` | ✅ | 轮换上传令牌 |
| POST | `/api/m/ebook/upload` | ⬆ | 客户端传书（md/nb/pdf/epub…） |
| POST | `/api/m/ebook/part` | ⬆/✅ | 分片入库（也接受 TRE 自定义令牌） |
| GET | `/api/m/ebook/parts` | ✅ | 已收分片 |
| POST | `/api/m/ebook/chapter` | ✅ | 缺章补拉任务 |
| POST | `/api/m/ebook/delete` | ✅ | App 删除电子书 |
| GET | `/api/m/ebook/file/<sha1>` | ⬆ | 下载原始文件 |
| GET | `/api/offline` | ✅ | 离线缓存 |

## 7. 客户端缓存与同步

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/m/cache` | ✅ | 上报章节缓存（.nb 合并） |
| POST | `/api/m/cover` | ✅ | 上报封面（支持 `coverVer`，详见下方） |
| POST | `/api/cache/dedupe` | ✅ | 缓存去重 |
| GET | `/api/books/cache` | ✅ | 书架缓存统计 |

## 8. 软总线、远程任务与 TRE

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/bus` | ✅ | 设备/队列/用量（含 `score`） |
| GET/POST | `/api/m/bus` | ✅ | 手机别名（同 `/api/bus`） |
| GET | `/api/bus/debug` | ✅ | 调试信息 |
| POST/DELETE | `/api/bus/device?id=` | ✅ | 移除设备 |
| POST | `/api/bus/toggle` | ✅ | 启停设备参与调度 |
| POST | `/api/remote/job` | ✅ | 服务端派任务给手机 |
| GET | `/api/remote/stats` | ✅ | 远程任务统计 |
| GET | `/api/m/remote/pending` | ✅ | 手机领任务 |
| POST | `/api/m/remote/result` | ✅ | 手机回传结果 |
| GET | `/api/tre/discover` | ✅ | TRE 自动发现 |
| GET | `/api/tre/health` | ✅ | TRE 健康/回落 |

## 9. 下载、封面、图片、导出

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| POST | `/api/download` | ✅ | 创建下载任务 |
| GET | `/api/download/status` | ✅ | 下载状态 |
| POST | `/api/download/cancel` | ✅ | 取消下载 |
| GET | `/api/download/file` | ✅ | 取下载文件 |
| GET | `/api/download/dirs` | ✅ | 可选目录 |
| GET | `/api/downloads` | ✅ | 下载列表 |
| GET | `/api/image?url=` | ✅ | 图片代理（私网拦截） |
| GET | `/api/covers/<file>` | ⚪ | 封面静态（`max-age=604800`，换封面必须换文件名） |
| POST | `/api/covers/refresh` | ✅ | 批量刷新封面 |
| POST | `/api/covers/refetch` | ✅ | 重新抓取封面 |
| POST | `/api/export/books-txt` | ✅ | 导出书架 TXT |
| GET | `/api/export/books-txt/status` | ✅ | 导出进度 |
| GET | `/api/feeds` | ✅ | RSS/订阅 |
| POST | `/api/feeds/to-book` | ✅ | 订阅转书 |

## 10. SQLite 记录

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/db/stats` | ✅ | 各表记录数 |
| GET | `/api/db/query?table=` | ✅ | 查询指定表（`limit`/`offset`） |

## 11. 更新

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| GET | `/api/update/check` | ✅ | 检查更新 |
| POST | `/api/update/download` | ✅ | 下载更新包 |
| POST | `/api/update/install` | ✅ | 安装（路径限 updates/、必须 .fpk） |

## 12. WebDAV

| 方法 | 路径 | 鉴权 | 说明 |
| --- | --- | --- | --- |
| 全部 | `/dav`、`/dav/*` | Basic（apiToken） | 书架/文件 WebDAV 挂载 |

## 13. 鉴权与错误约定

| 状态 | 含义 |
| --- | --- |
| 401 | 缺少令牌/登录，`needLogin:true`；App 检查 `X-Api-Token` |
| 403 | 跨站写请求被拒绝 / 令牌无权 |
| 404 | 资源不存在（书/电子书/任务） |
| 409 | 冲突：如 md 绑定 `toc-mismatch`、任务重复领取 |
| 413 | 上传超过限制 |
| 400 | 参数错误（如 `tocHash-required`、`format`） |

- 上传接口用 `X-Upload-Token`，不是 `X-Api-Token`
- TRE 分片 `/api/m/ebook/part` 额外接受 TRE 自定义令牌
- 所有接口默认 JSON；`/api/search`、`/api/events` 是 SSE

## 鉴权与安全头（4.1.4）

- 推荐统一使用 `X-Api-Token` 请求头；`?token=` 仅对 `/api/m/*` 旧客户端保留
- 静态页面响应带 `Content-Security-Policy: frame-ancestors 'self'`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: same-origin`
- 令牌不再出现在网页/配置接口的查询串里，避免代理日志与 Referer 泄漏

## 4.1.4 同步字段

- `GET /api/m/sync` 新增 `disabledSources`（服务端停用书源 URL 列表）
- 本地 PDF 不再出现在 `shelf` 中，客户端上传本地 PDF 返回 `skippedPdf`

## 客户端 APK 缓存（4.1.4）

```
GET /api/client/apk          下载缓存的客户端 APK（首次回源 GitHub Releases 并落盘）
GET /api/client/apk/info     返回 {url,cached,size,sha256,name,source,fallback}
```

- 缓存路径：`<dataDir>/cache/apk/bus-debug.apk`（可用 config `apkSourceUrl` / `apkName` 或 `LEGADO_APK_URL` 调整）
- 上游 404/超时：返回 404 `{code:"apk-unavailable", fallback:"<GitHub URL>"}`，客户端改走 fallback
- `/api/m/sync` 的 `endpoints` 带 `apk / apkInfo / apkFallback`

## 特供：Android 客户端更新（5.0.0）

```
GET /api/m/client/update            → {variants:[{arch,version,url,fallback,size,sha256}]}
GET /api/m/client/update?arch=arm64 → 单架构
GET /api/m/client/apk/<arch>        → APK 二进制（arm64 / armv7 / a4）
```

- 服务端自动回源 GitHub 最新 Release 并按架构缓存，客户端默认从服务端下载
- 服务端不可用/404 时客户端使用 `fallback` GitHub 地址
- 仅特供版包含；送审版无此接口
