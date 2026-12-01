# 软总线调试工具（Android APK）

> 适用版本：FnReader 4.0.16+（调试 APK 与正式版同 tag）

一个独立的小 App，用来手动连接 FnReader 服务端，**可视化软总线（Soft Bus）**的工作状态：
谁在线、领了什么任务（search / toc / content / bookinfo / ebook-parse）、payload 长什么样、
回传的内容是什么、服务端是否收到。

源码在 `tools/bus-debug-app/`，本文档面向「让 AI 重新构建 / 修改这个 APK」的场景。

## 0. 直接下载（不想自己构建）

Release 里已经挂好现成 APK：

```
https://github.com/TZYLXS/FnReader/releases/download/v4.0.16/bus-debug.apk
```

也由 GitHub Actions 自动构建（`.github/workflows/build-bus-debug.yml`），
每次 `tools/bus-debug-app/**` 变更会自动产出 `bus-debug-apk` Artifact。

---

## 1. 它能做什么

| 功能 | 说明 |
| --- | --- |
| 手动连接 | 填服务端地址、访问令牌、设备 ID/名称，点「连接」拉取 `/api/bus` |
| 总线状态 | 展示在线设备、handled 次数、pending 任务数（格式化 JSON） |
| 长轮询领任务 | `GET /api/m/remote/pending` 长轮询，每个任务弹窗展示 payload |
| 手动回传 | 弹窗里可编辑 `data` / 失败原因，点「回传成功 / 回传失败」提交 `/api/m/remote/result` |
| 手动下发任务 | 选 search / toc / content / bookinfo，填 payload 后 `POST /api/remote/job`，观察服务端等待与结果 |
| 运行日志 | 所有请求/响应带时间戳，可导出到应用外部目录 |

---

## 2. 软总线协议（服务端契约）

### 2.1 设备心跳与领任务

```http
GET /api/m/remote/pending?token=<API_TOKEN>&wait=10000&limit=5&id=<deviceId>&name=<deviceName>
```

- `wait`：长轮询毫秒数，最大 30000
- 返回：

```json
{ "jobs": [ { "id": "a1b2c3d4e5f6", "type": "search",
              "payload": { "source": "https://xxx.com", "key": "斗破苍穹" },
              "age": 1200 } ] }
```

- 未确认缓存位置时返回 **409**：

```json
{"error":"请先在网页端确认缓存保存位置","needConfirm":true,"setupUrl":"/#/setup"}
```

### 2.2 回传结果

```http
POST /api/m/remote/result?token=<API_TOKEN>
{ "id": "a1b2c3d4e5f6", "ok": true,
  "data": { "books": [ { "name": "…", "author": "…", "bookUrl": "…" } ] } }
```

失败：

```json
{ "id": "a1b2c3d4e5f6", "ok": false, "error": "解析失败原因" }
```

### 2.3 任务类型与 data 结构

| type | payload | data |
| --- | --- | --- |
| `search` | `{source, key}` | `{books:[{name,author,bookUrl,coverUrl,intro,kind}]}` |
| `toc` | `{source, bookUrl}` | `{chapters:[{title,url}]}` |
| `content` | `{source, chapterUrl, bookUrl}` | `{paragraphs:[string]}` |
| `bookinfo` | `{bookUrl}` | `{intro,coverUrl,author,kind,wordCount,lastChapter,totalChapterNum}` |
| `cover` | `{bookUrl, source}` | `{coverUrl}`（2.6.17+ 拆分任务） |
| `intro` | `{bookUrl, source}` | `{intro, author, kind, wordCount, lastChapter, totalChapterNum}` |
| `ebook-parse` | `{name,format,dataBase64}` | `{chapters:[…]}` |
| `ebook-chapter` | `{name,format,dataBase64,index}` | `{paragraphs:[…]}` |

### 2.4 查看总线 / 暂停设备

```http
GET  /api/bus
POST /api/bus/toggle   {"id":"phone-demo","enabled":false}
```

### 2.5 手动下发任务（模拟网页端）

```http
POST /api/remote/job
{ "type": "search", "payload": { "source": "https://xxx.com", "key": "斗破苍穹" }, "waitMs": 20000 }
```

- `waitMs` 最大 60000；`ebook-parse` 等待上限 240000
- 服务端会等手机回传后再返回 `{ok:true,data:{…}}`，超时返回 504

---

## 3. 项目结构

```
tools/bus-debug-app/
├── settings.gradle.kts
├── build.gradle.kts              # AGP 8.5.2 / Kotlin 1.9.24
├── gradle.properties
├── app/
│   ├── build.gradle.kts          # compileSdk 34, minSdk 24
│   └── src/main/
│       ├── AndroidManifest.xml   # INTERNET + usesCleartextTraffic
│       └── java/com/tzylxs/busdebug/MainActivity.kt
└── README.md
```

界面是**纯代码构建**的（没有 XML 布局、没有图片资源），方便 AI 直接改逻辑。

---

## 4. 构建 APK

### 4.1 环境

- JDK 17
- Android SDK Platform 34 + Build-Tools 34
- Gradle 8.7（或使用 Android Studio 自带）

### 4.2 Android Studio

1. `File → Open` 选择 `tools/bus-debug-app`
2. 等待 Gradle Sync
3. `Build → Build Bundle(s)/APK(s) → Build APK(s)`
4. 产物：`app/build/outputs/apk/debug/app-debug.apk`

### 4.3 命令行

```bash
cd tools/bus-debug-app
# 首次需要生成 gradle wrapper（本仓库没有提交 gradle-wrapper.jar）
gradle wrapper --gradle-version 8.7

# 构建 debug 包
./gradlew assembleDebug

# 安装到手机
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Windows：

```bat
gradle wrapper --gradle-version 8.7
gradlew.bat assembleDebug
```

### 4.4 签名 release 包（可选）

```bash
keytool -genkeypair -v -keystore bus-debug.jks -alias busdebug \
  -keyalg RSA -keysize 2048 -validity 10000

./gradlew assembleRelease
# 然后使用 apksigner 签名
apksigner sign --ks bus-debug.jks --ks-key-alias busdebug \
  --out bus-debug.apk app/build/outputs/apk/release/app-release-unsigned.apk
```

> 也可以用 Android Studio 的「Generate Signed Bundle / APK」向导，更省事。

---

## 5. 使用流程

1. 打开 App，填：
   - 服务端地址：`http://10.5.4.70:1122`（局域网）或 Cloudflare 域名
   - 访问令牌：网页端「设置 → 手机接入 → 访问令牌」
   - 设备 ID / 设备名：任意，调试用
2. 点 **连接**：看到 `/api/bus` 的设备列表与 pending 数
3. 点 **开始轮询**：保持前台，服务端派任务时会弹窗
4. 弹窗里：
   - 上半部分是 payload（只读/可编辑）
   - 中间是回传 `data`，默认模板按任务类型给出
   - 点 **回传成功** → 服务端立刻拿到结果
   - 点 **回传失败** 或 **忽略** 验证超时分支
5. 点 **下发搜索/目录/正文/详情**：App 直接向服务端建任务，可在日志里看到服务端返回的最终数据

---

## 6. 扩展建议（给 AI 的改造点）

- **自动应答**：`defaultData()` 里按 type 生成假数据，改成自动回传即可做「假手机」压测。
- **批量压测**：循环 `POST /api/remote/job` 几百次，统计 P95 延迟与 504 比例。
- **WebSocket 版**：目前是长轮询；服务端如果加 SSE/WS，可把 `pollOnce()` 换成订阅。
- **ebook 任务**：`ebook-parse` / `ebook-chapter` 的 payload 带 base64 文件，弹窗里直接展示会卡；
  建议加「保存到文件」再查看。
- **HTTPS 自签证书**：当前 `usesCleartextTraffic=true`；若服务端上 HTTPS 自签，需要
  自定义 `TrustManager` 或改用系统信任的证书（Cloudflare 域名天然可信）。

---

## 6.1 调试设备隔离（服务端 2.6.12+）

服务端会把「调试设备」与真实手机分开，避免调试工具的假回传污染结果：

- 判定：设备 ID 含 `bus-debug`/`debug`，或设备名含「调试」
- 调试设备只会收到 `payload.debug === true` 的任务（调试工具手动下发的任务）
- 真实手机不会收到这类调试任务
- **调试设备的回传一律丢弃**：`POST /api/m/remote/result` 返回
  `{ok:true, accepted:false, ignored:true}`，任务保持等待直到超时

对应地，`GET /api/m/remote/pending` 返回里会带 `debug: true/false`，
`GET /api/bus` 的设备列表里也带 `debug` 字段。

## 6.2 任务路由与设备评分

设备会被服务端打一个**隐藏性能分**（0–100）：成功 +4、失败 −8、慢请求额外扣分。
高分设备优先领「书籍(search/toc)」与「正文(content)」，低分设备负责「封面/简介(cover/intro)」。
任务领取后锁定 30 秒，其它设备不会重复领取；重复回传返回 `duplicate`。

完整规则（含调参入口、观测字段）见 [`软总线路由与权重.md`](./软总线路由与权重.md)。

## 6.3 在线设备清单（/api/bus 字段与实测快照）

`GET /api/bus` 返回 `devices` 数组，每个设备的字段：

| 字段 | 含义 |
| --- | --- |
| `id` | 设备 ID（真机为安装时生成的随机串，调试机为自定义 ID） |
| `name` | 设备名 |
| `model` | 机型（调试机自 0.1.34 起用 `busmonitor@` 前缀，如 `busmonitor@23117RK66C`） |
| `version` | 客户端版本号 |
| `lastSeen` | 最近心跳时间（毫秒时间戳） |
| `handled` | 累计处理任务数 |
| `enabled` | 是否启用（`POST /api/bus/toggle` 可暂停） |
| `debug` | 是否调试设备（见 6.1，调试设备回传会被丢弃且不计入计数） |
| `online` | 是否在线 |
| `idle` | 空闲秒数（距上次活动） |
| `counts` | 各类型领取计数 `{toc, search, content, other}`（0.1.34+） |

顶层还有 `pending`（待领取任务数）、`recent`（最近任务流水）、`usage`（各任务类型计数，含 `phoneSearch/phoneToc/phoneContent/localToc/localContent`）、`highScore` / `lowScore`（路由分数快照）。

### 实测快照（2026-11-23，debug 0.1.35）

| 设备 ID | 名称 | 机型 | 版本 | 在线 | 调试 | 已处理 | 计数 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `bus-debug-01` | 调试机 | `busmonitor@23117RK66C` | 1.0 | 是 | 是 | 0 | 不计数（调试设备回传被丢弃） |
| `0fcfc643e09e99ec` | 23117RK66C | Redmi 23117RK66C | 3.1.4.1 | 是 | 否 | 263 | — |
| `leadtest23824`（模拟） | LeadTest2 | PC-Sim2 | sim | 是 | 否 | 51 | toc 1 · search 50 |

说明：调试设备在线只用于观察路由与任务模板，**不会增加 counts**；真实设备（含用真实身份注册的模拟设备）完成后 counts 与 `usage.phoneToc/phoneSearch` 同步累加。模拟设备停止轮询后服务端会因连续超时暂停代理解析 2 分钟，属预期保护。

## 7. 常见问题

| 现象 | 原因 | 解决 |
| --- | --- | --- |
| 连接失败 / 超时 | 手机与服务端不在同一网络，或端口未放行 | 用局域网 IP 测试；公网走 Cloudflare 域名 |
| 轮询一直 409 | 服务端新装/升级后未确认缓存位置 | 网页端打开设置确认一次 |
| 回传后服务端仍超时 | `id` 不对或 token 错误 | 检查日志里的 409/401 |
| 任务弹窗太多 | 服务端在批量派单 | 先「停止轮询」，或把 `limit` 改小 |
| 真机装不上 | 未开启「允许安装未知来源」 | 系统设置里允许 |

---

## 8. 相关文档

- `docs/APP同步接口.md`（8.x 软总线章节，完整字段）
- `docs/手机接入API.md`（token 获取、接口前缀）
- `docs/fnos-fpk-build.md`（服务端打包与部署）

## 4.0.x 设备与评分

- `/api/bus`、`/api/m/bus` 返回设备 `score`（仅服务端计算，30 秒同步一次），设置 → 手机接入 可折叠查看
- 设备 24 小时无心跳自动剔除；`POST /api/bus/device?id=` 可手动移除
- TRE 自动发现会合并软总线 `model=windows/tre@ip:port` 设备，后台每 5 分钟探测

## 4.0.x 验收补充

```bash
# 设备与评分（需令牌）
curl -s -H "X-Api-Token: $TOKEN" http://<nas>:1122/api/m/bus | jq '.devices[] | {id,model,score,lastSeen}'

# 手动移除设备
curl -s -X POST -H "X-Api-Token: $TOKEN" "http://<nas>:1122/api/bus/device?id=<id>"

# TRE 是否被自动发现
curl -s -H "X-Api-Token: $TOKEN" http://<nas>:1122/api/tre/discover
```

- 评分只由服务端计算，App 改不了；分数 30 秒同步一次
- 设备列表折叠在 设置 → 手机接入；24 小时无心跳自动消失
- TRE 端点通过 `model=windows/tre@ip:port` 上报或 `/24` 扫描发现
