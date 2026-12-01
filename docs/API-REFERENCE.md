# Pingory · API 接口速查

> 本文档描述后端 Express REST API。登录/注册/验证邮箱/OAuth（`/api/auth/*`）与 `/api/paddle-config`、`/api/creem-config` 无需登录态；其余业务端点由各路由内部校验 Session（未登录返回 401）。
>
> **迁移期说明（2026-10-02，ADR-0001）**：`src/cf-worker/*`（Hono Worker 入口）正在把本文档描述的全部端点逐条迁移为 Cloudflare Worker 形态。迁移期间：① 端点路径 / 方法 / 请求响应形状 / 错误码与本文档**完全一致**，不新增不删除端点；② 每端点的迁移对账（源 server.js 行号 / 状态 / 验证方式）见 `src/cf-worker/PORT-CHECKLIST.md`；③ Worker 专属差异仅限实现层（自研 DB-backed 会话中间件、邮件走 Resend HTTP、cron 每 tick 限量、db.js Worker 池 `maxUses:1` 防死连接复用、monitors.js 顶层 crypto 惰性化、DB 超时经 `PG_*_TIMEOUT_MS` vars 放宽容忍 Hyperdrive 冷启动、jsonBodyParser 显式挂载、cookie 经 `hono/cookie` setCookie、Worker 侧 `SMTP_FROM` 须为无外层引号的 `Name <email>` 格式否则 Resend 422），不影响本契约；④ **2026-10-02 已部署上线并金丝雀验证通过**：`pingory.com/*` 已切至 Worker（`pingory.u-martin-cao.workers.dev` 为直连预览），Fly 版同日转为热备直至停机。
>
> **版本**：v3.9（2026-12-01 内容与 GEO 页面：新增 `/compare/uptime-kuma` 英文单语对比页 + `/about` 介绍页；`/docs` 从 GitHub 301 改为本站真页面；vs UptimeRobot 页文案按 2026-12-01 官网 US 价更新（已用 US 出口代理核对 `data-country="US"`，五档价格与草稿一致）；首页 JSON-LD 加 Person + FAQPage（X 仅挂 Person，Organization.sameAs 仍只 GitHub）；llms.txt 改 December 2026 + Docs/About/Contact；README 顶部加站点/检查器/四张对比页链接。**API 端点零增删、错误码数量不变、8 语字典键集一致（890 键）**）——v3.8（2026-11-27 D55/D55b：计费事件时序——仅改 Creem：`updatePlan` 失败不再写 `plan_upgrade` / `plan_downgrade` 用户事件（事件名是事实陈述，套餐没变就不能记升降级）；账本 `recordBillingEvent` 与推荐提成仍无条件执行。Paddle 分支未改（备用通道，托管侧 `available:false`）。**端点无增删、错误码数量不变、8 语字典零改动**）——v3.7（2026-11-27 第六轮复检收口：**Express 状态页补齐 SEO 信号**——`/status/<slug>` 此前是裸 `sendFile('status.html')`，既无 canonical 也无 noindex，导致每个 slug 页与裸壳 HTML 完全同文（自托管用户在搜索结果里会是一堆重复文档）；现按 mtime 缓存读模板并注入 per-slug `canonical` + `og:url`，域名取 `req.protocol + req.get('host')`（**托管侧仍硬编码 pingory.com，是有意差异**：自托管实例在自己的域名上，写死会把 SEO 信号指向别站）；裸 `/status.html` 同步注入 `noindex`（Worker v3.3 已有，Express 侧此前的静态层直出没有）。**端点无增删、错误码数量不变、8 语字典零改动**）——v3.6（2026-11-27 第五轮复检收口：**双路径残余差异清零**——Express `grant/revoke` 的 `updatePlan` 失败分支去掉 `return`，失败后仍继续记账本/发提成（与 Worker 控制流一致，最终由 `writeFailed` 返回 503 重投）；Express `/status/:slug` 补上非法 slug 404 与尾斜杠 301（此前自托管侧仍是软 404/双地址）；修正「非法 JSON」脚注——Worker 是路由前 500、Express 是验签后 503，此前写成「两者都 500」不准确。**端点无增删、错误码数量不变、8 语字典零改动**）——v3.5（2026-11-27 第四轮复检修复：**Express webhook 失败码对齐 Worker**——`server.js` 的 `updatePlan` 失败改返回 `503 {"error":"write_failed"}`、处理异常改返回 `503 {"error":"server_error"}`（旧实现是 `500 text "error"`，与文档 v3.4 的 503 语义不一致）；自托管侧补齐与 Worker 同构的三项——`/admin.html` 未登录 302 `/signin`（express-session 已登录才放行）、`pingory_sp` Cookie 补 `secure: req.secure`（trust proxy 已配，本地 http 开发不受影响）、会话 Cookie 的 `secure` 从绑 `PADDLE_ENVIRONMENT/NODE_ENV` 改为 `'auto'` 按协议判断（与 Worker P0-2 同病同修）；Worker 侧——`/status/:slug` 非法 slug 从「模板壳 200」改 404（与尾斜杠路由同语义，消除软 404）、首页路由兜底分支改走 `assetCopy`（杜绝 immutable 头同族故障）；删除 v2.9 过期响应段（与新表冲突）。**端点无增删、错误码数量不变、8 语字典零改动**）——v3.4（2026-11-26 P3 复检修复：**修掉 v3.3 引入的 500 回归**——`/privacy.html` 从 200 变 500。根因＝Workers Assets 绑定返回的 Response 其 headers 在运行时不可变，安全头中间件在 `next()` 之后 `headers.set()` 抛 TypeError ⇒ `onError` 成 500 JSON。修法：新增 `util.js` 的 `copyRes/assetCopy`，凡「原样透传静态资源」的路径（catch-all、`/admin.html` 已登录分支、自定义域状态页、`serveContentAsset`）一律先复制成可变头 Response 再套头；中间件加 try/catch 兜底（最坏少几个头，不再整页 500）。同时：法律页/认证页的 **`.html` 双胞胎纳入 Worker**（此前全站唯一一类零安全头页面，现与无扩展名版同策略 200 + 内容页 CSP，仍不 301）；`/signin` 补 Terms·Privacy·Refund 链接（与注册页一致）；**webhook 失败语义对齐全站**——`updatePlan`/处理异常不再吞成 200，改返回 **503 让 Creem 重投**（幂等键＝`event.id`，重投安全）；用户匹配新增**按订阅 id 回查**兜底（`dispute.created` 等无 metadata/email 时，否则拒付收不回权限）。**端点无增删、错误码数量不变、8 语字典零改动**）——v3.3（2026-11-26 P2：**Creem 计费修正**——金额改取 `object.last_transaction.amount`（订阅对象没有 `amount` 字段，旧实现恒 0 ⇒ 账本金额全 0、推荐提成永不发放）、幂等键改用 `event.id`（同一订阅的续费不再被 `ON CONFLICT` 合并）、新增 `dispute.created` 收回权限 + `subscription.unpaid` 降级、`subscription.past_due` 只留痕不降级；金额单位定案为分（live 产品实测 400/4000/600/6000）。配套：`/admin.html` 未登录 302 `/signin`、安全头改为响应后写入（首页首次真正获得 CSP）、内容页 CSP 放行 Cloudflare Insights、裸 `/status.html` 加 noindex、`/status/<slug>/` 301 归一、`/reset-password` 补 description/canonical/noindex、`pingory_sp` Cookie 补 Secure、`/health` 的 `region` 回落 CF 机房三字码。**端点无增删、错误码数量不变、8 语字典零改动**）——v3.2（2026-11-26 P1-5/P1-9 页面路由：法律页与认证页补无扩展名路由 `/privacy` `/terms` `/refund` `/signin` `/signup` `/reset-password`（此前 404），`/index.html`→`/`、`/pricing`→`/#plans`、`/docs`→GitHub README 均 301，`/status/<slug>` 注入 per-slug canonical，未知路径改由 `public/404.html` 承接（`/api/*` 仍返 JSON）；**API 端点零增删**——详见 §8.3）——v3.1（2026-11-26 P0-1 收款兜底收口：`GET /api/paddle-config` 托管侧改 fail-closed——`PAYMENT_PROVIDER=creem` 或 `PADDLE_ENVIRONMENT≠live` 时返回 `{available:false,provider,environment}` 且**不下发任何 clientToken/priceId**（此前无条件下发 sandbox `test_` token，前端 `openPaddleCheckout` 还会二次拉取绕过 live 闸）；同步 Worker CSP 移除 `sandbox-cdn.paddle.com` 与 `test-api.creem.io`；Worker 会话 Cookie 恒 `Secure`。**端点无增删、错误码数量不变、8 语字典零改动**——v3.0（2026-10-24 D43 公开 AI Readability 检查：新增 `GET /api/public/ai-check`（公开信封 `{ok,error:{code}}`，落库限流 10 次/10 分钟/IP + 3000 次/天全局，5 分钟 Cache API 缓存）、错误码 40→43、`SCHEMA_VERSION` 2→3 新增 `ai_check_rate` 表、新增免费页 `/llms-txt-checker`（`.html` 301 到规范路径）——v2.9（2026-10-13 webhook 鲁棒性：`POST /api/creem/webhook` 响应语义收紧——**400 仅限验签失败**，验签通过后即使内部处理异常也返回 `200 ok`（此前内部异常同样返 400，会让 Creem 重试 5 次耗尽后**永久丢弃该事件**；触发场景＝DB 抖动导致 `updatePlan` 抛错）。同步改动：`server.js` 与 `src/cf-worker/api.js` 双路径同构；`grant()/revoke()` 内 `updatePlan` 加 try/catch，防单点失败中断后续记账步骤。**端点无增删、错误码数量不变**——v2.8（2026-10-13 迁移收尾：`/health` 新增 `payment{provider,creem_ready}` 回归守卫字段——背景：Fly→Cloudflare 迁移漏搬 Creem 密钥致主通道静默失效两周无人察觉；**端点无增删**——v2.7：2026-10-05 `/health` 新增 `last_check_at`——v2.6：2026-09-29 出海获客前置：新增邮件订阅列表 waitlist 4 端点 + 2 错误码 + 8 语 wl.* 字典键——v2.5：2026-09-23 P1/P2 稳定性：探针改增量取数 + 总并发上限、启动期 DDL 改版本化迁移、数据保留清理、对比页渲染缓存；**端点无增删、错误码仍 37 个、8 语字典零改动**——v2.4 为 P0-2「全局异常兜底与 5xx 语义」；v2.3：2026-09-16 P1-11：未匹配 `/api/*` 统一 JSON 兜底，错误码 36→37；v2.2：安全响应头加固 P1-10；v2.1 更正：删除从未实现的 `GET /api/monitors/:id`，此前 v2.0 新增 SEO 对比页路由 `/compare/uptimerobot` 与 7 语路径）
> **最后更新**：2026-12-01（v3.9：新增 Kuma 对比页 / About / Docs 真页，vs UptimeRobot 文案与价格更新，首页 JSON-LD 加 Person + FAQPage，详见 §8.2 与版本行）——2026-11-27（D55b：收窄 v3.8 范围，回退 Paddle 分支行为改动，仅保留 Creem 事件时序。P0-1：`GET /api/paddle-config` 托管侧 fail-closed，新增 `available` 字段；同批修复 Worker 会话 Cookie 恒 `Secure`。P1-5/P1-9：法律页/认证页无扩展名路由 + 统一 404，见 §8.3）
> **关联代码**：`server.js`（路由，共 84 个端点）、`src/cf-worker/public-ai.js`（公开 AI Readability 检查端点，D43 新增，计入后 85 个端点）、`src/monitors.js`（检查引擎）、`src/alerts.js`（告警）、`src/plans.js`（套餐门禁 / 数量上限单一源）、`src/auth.js`（认证）、`src/email.js`（邮件）；多区域探针另有 `src/worker.js`（`GET /health`、`POST /probe`，独立服务不计入上表）；**Cloudflare 迁移新增 `src/cf-worker/index.js`（Worker 入口，ADR-0001）——迁移期 `/health` 与 `/api/*` 将由 Fly 版与 Worker 版并行提供，端点契约与本文档一致，全部端点迁移完成前 Worker 版仅做预览验证，不接生产流量**
>
> **2026-09-19 探针可靠性**：本地检查与多区域 `/probe` 均经 `runLocalCheckRetry` 执行——单次检查遇超时 / 网络抖动类错误会重试一次（间隔 1.5s）后再判定 down，消除东京探针偶发抖动造成的假故障；单点 HTTP/Keyword 超时从硬编码 10s 提至 15s（可经 `CHECK_TIMEOUT_MS` 环境变量调参，无需重新部署）。
> **2026-11-18 口径修订**：`responseTime` 只记最后一次尝试自身的耗时——失败尝试与 1.5s 重试等待不再计入，偶发抖动不再抬高均值/误触 slow 警告；图表一致性由日聚合平均自然平滑。

---

## 统一错误响应约定（错误码 + i18n）★ 2026-09-13 变更

所有业务端点失败时返回**错误码**（机器可读），而不是英文句子：

```json
{ "error": "plan_type_not_supported", "ep": { "plan": "pro", "type": "HTTP/HTTPS status code" } }
```

▸ `error`：错误码（见下表），前端用 `t('err.'+code)` 翻译成当前语言
▸ `ep`：占位符参数，用于替换文案中的 `{plan}` / `{limit}` / `{minInterval}` / `{type}` / `{msg}` / `{cap}`
▸ 前端 `errMsg(d)` 统一负责「翻译 + 占位符替换」；`plan` 参数会再经 `t('plan.'+plan)` 显示为「专业版」等本地化名称
▸ 字典缺键时回退显示原始错误码（便于定位）
▸ 内容自由文本（如监控历史时间线的 `error` 字段记录 HTTP 错误原文）不走错误码，保持原样

### 错误码清单（44）

| 错误码 | HTTP | 含义 / 占位符 |
|---|---|---|
| `auth_required` | 401 | 未登录或会话失效 |
| `missing_auth_header` | 401 | 缺少 `Authorization` 头（v1 API） |
| `invalid_api_key` | 401 | API Key 无效 |
| `user_not_found` | 404 | 用户不存在 |
| `wrong_password` | 401 | 当前密码错误 |
| `invalid_confirmation_link` | 400 | 邮箱验证 / 改邮箱链接无效或过期 |
| `rate_limited` | 429 | 触发频率限制 |
| `plan_monitor_limit` | 403 | 套餐监控数已满 `{plan}` `{limit}` |
| `plan_type_not_supported` | 403 | 套餐不支持该监控类型 `{plan}` `{type}` |
| `plan_min_interval` | 400 | 检查间隔低于套餐下限 `{plan}` `{minInterval}` |
| `plan_min_interval_hosted` | 400 | 托管环境受调度器粒度限制（Pro 30s→60s），非套餐问题 `{plan}` `{minInterval}` |
| `email_verify_required` | 403 | 未验证邮箱且达到未验证上限 `{cap}` |
| `trend_requires_starter` | 403 | 趋势图需 Starter 以上 |
| `status_page_requires_starter` | 403 | 状态页需 Starter 以上 |
| `status_page_pro_only` | 403 | 该状态页功能仅 Pro |
| `status_page_not_found` | 404 | 状态页不存在 |
| `status_page_no_domain` | 400 | 未配置自定义域名 |
| `api_type_not_supported` | 403 | 不支持的 API 监控类型 |
| `invalid_plan` | 400 | 无效套餐 |
| `invalid_monitor_limit` | 400 | 无效监控数上限 |
| `url_required` | 400 | 缺少监控目标 URL |
| `channel_not_supported` | 403 | 套餐不支持该告警渠道 `{plan}` `{channel}` |
| `channel_not_configured` | 400 | 该渠道尚未配置凭据 `{channel}`（须先在账户设置配置） |
| `url_invalid` | 400 | 目标不是合法 URL / 域名 `{url}`（只填 `baidu.com` 会自动补全为 `https://baidu.com/`） |
| `monitor_not_found` | 404 | 监控不存在 |
| `monitor_not_found_or_no_perm` | 404 | 监控不存在或无权限 |
| `import_unsupported_format` | 400 | 导入格式不支持 |
| `import_no_data` | 400 | 导入数据为空 |
| `import_parse_failed` | 400 | 导入解析失败 `{msg}` |
| `import_no_monitors` | 400 | 导入未解析出任何监控 |
| `feedback_empty` | 400 | 反馈内容为空 |
| `feedback_too_long` | 400 | 反馈内容过长 |
| `admin_required` | 403 | 需要管理员权限 |
| `self_ban` | 400 | 不能封禁自己 |
| `self_delete` | 400 | 不能删除自己 |
| `no_team` | 404 | 团队不存在 |
| `server_error` | 500 | 服务器内部错误 `{msg}` |
| `endpoint_not_found` | 404 | 请求的 API 路径不存在（未匹配任何 `/api/*` 路由时的统一兜底，2026-09-16 P1-11 新增） |
| `target_blocked` | 400 | 监控目标地址被拒绝（SSRF 守卫：内网 / 环回 / 链路本地 / 云元数据 / 保留段，2026-09-23 P0-1 新增） |
| `waitlist_email_invalid` | 400 | 订阅邮箱格式不合法或超长（2026-09-29 新增） |
| `waitlist_token_invalid` | 400 | 订阅确认 / 退订令牌缺失或无效（2026-09-29 新增） |
| `invalid_domain` | 400 | 公开检查端点的域名非法 / 不是裸域名（2026-10-24 D43 新增） |
| `capacity` | 503 | 公开检查端点全局日预算耗尽或配额表不可用（2026-10-24 D43 新增） |
| `check_failed` | 502 | 公开检查端点上游抓取异常 / 超时（不透出异常原文，2026-10-24 D43 新增） |
| `validation_failed` | 400 | 通用入参校验失败（`ep.msg` 带具体原因；2026-11-18 新增，首个使用场景=状态页自定义域名校验） |

### 未匹配路由的统一兜底（2026-09-16 P1-11 新增）

未匹配任何 API 路由的请求，原会落到 **Express 默认 404**（HTML 响应体 `Cannot GET /api/xxx`），
与「错误码 + `{error, ep}` JSON」约定不一致 —— 前端按 JSON 解析会拿到 HTML 而抛异常。

现由 `app.use('/api', ...)` 兜底统一返回：

```json
{ "error": "endpoint_not_found", "ep": {} }
```

▸ **注册位置**：全部 API 路由注册之后（`server.js` 的 `/health` 之后），因此不会遮蔽任何真实路由
▸ **作用域**：仅 `/api` 前缀；非 `/api` 路径（静态资源、页面路由、对比页等）**行为完全不变**
▸ **方法无关**：任意 HTTP 方法（含未实现的 `PATCH` 等）命中都会得到该 JSON，而非 HTML

### 全局异常兜底与 5xx 语义（2026-09-23 P0-2 新增）

此前含 `await` 的路由处理器**默认没有任何异常出口**：Express 4 不接管 async handler 返回的 Promise，
`await` 抛错会变成 unhandled rejection ⇒ 进程以 `exit_code=1` 退出（2026-09-23 13:00:27 生产实测；
同期另一台机器则是 `exit_code=137 + oom_killed=true` 的内核 OOM，两者性质不同、治法不通用）。
现分三层收口：

| 层 | 实现 | 覆盖范围 |
|---|---|---|
| 处理器 | `wrap()` 把 Promise rejection 转成 `next(err)` | 启动时由 `wrapAllHandlers()` 遍历 Express router 栈统一包装——**不改路由声明，将来新增的路由自动生效** |
| 应用 | 全局错误中间件（4 参数签名，注册在所有路由之后） | 记录完整堆栈 + 统一返回 `{ error: "server_error", ep: {} }` |
| 进程 | `process.on('unhandledRejection' \| 'uncaughtException')` | 先写完整堆栈**再退出**，交由平台重启（保留「响亮失败」，但保证退出有据可查） |

**5xx 状态码语义**（响应体一律 `{ error: "server_error", ep: {} }`，前端解析逻辑无需改动）：

▸ **503** — 上游瞬时故障（连接池等待超时 / 连接被中断 / 认证超时等），**可重试**
▸ **500** — 代码缺陷或非瞬时错误

判定依据为错误消息中的关键词白名单（`timeout` / `Connection terminated` / `ECONNRESET` / `EPIPE` /
`ECONNREFUSED` / `EAUTHTIMEOUT` / `ECIRCUITBREAKER`）。**不新增错误码**，故 8 语字典无需扩键、parity 不变。

> 相关：连接池上限与超时（`max` / `connectionTimeoutMillis` / `statement_timeout` / `query_timeout`）
> 见 `src/db.js` 的 pool 配置注释，其取值依据 Supabase 免费档官方额度（见该文件注释内链接）。

### 探针与运维行为变更（2026-09-23 P1/P2，端点与错误码不变）

对**调用方无影响**（没有新增/删除端点，没有新增错误码，响应体结构不变），但会改变运行期行为与排障方式：

| 变更 | 影响的接口/行为 | 说明 |
|---|---|---|
| 探针扫描改增量（`listDueMonitors`） | 监控状态刷新时延 | 轮询器不再每 5s 全表扫描，改为「只取已到期的监控」（按 `last_checked` 索引）。到期判据与原内存判据**逐字等价** |
| 探针总并发上限 | `GET /api/monitors` 等的可用性 | 同一瞬间进行的检查数 ≤ `POLL_MAX_CONCURRENT`（默认 8）。超出的到期监控留到下一轮（5s 后），**不是丢弃** |
| 启动期 DDL 改版本化迁移 | 冷启动耗时、重启冲击 | 正常启动不再跑 DDL（日志变为 `表结构已是最新（v1），跳过 DDL`）；仅版本升级时执行，且用 `pg_advisory_lock` 串行化 |
| 数据保留清理 | `GET /api/monitors/:id/stats` / `history` 的历史深度 | `monitor_checks` 默认保留 **30 天**（`RETENTION_CHECKS_DAYS` 可调）。超出保留期的趋势图/历史点会被清理，**不影响监控状态与告警** |
| 对比页渲染缓存 | `/compare/*` 与 `/{lang}/compare/uptimerobot` | 按「语言 + 模板/字典 mtime」缓存渲染结果，改文件即失效 |
| 监控创建/导入限流（2026-09-23 安全审计 P1） | `POST /api/monitors`、`POST /api/monitors/import` | 60 次/小时/IP（复用 auth 端点同款限流器；双实例部署时每实例各计一份，总量 ≤120/小时）。超限返回既有 `rate_limited`（429），**错误码不变** |

新增/可调环境变量（都有默认值，无需配置即可运行）：
`POLL_MAX_CONCURRENT`、`POLL_BATCH_LIMIT`、`RETENTION_CHECKS_DAYS`、`RETENTION_BATCH_SIZE`、
`RETENTION_MAX_BATCHES`、`RETENTION_INTERVAL_MS`、`RETENTION_FIRST_DELAY_MS`、
`STATUS_PAGE_GRACE_DAYS`（状态页降级宽限天数，默认 30）、
`TRUSTED_CLIENT_IP_HEADER`（自托管限流真实客户端 IP 头，见下）。

**TRUSTED_CLIENT_IP_HEADER（仅 Express 自托管，2026-11-18）**：自托管在自有反代
（Nginx/Caddy 等）后时，设为本应用真实客户端 IP 所在的头（如 `x-real-ip`）。
设置后限流只信该头（取逗号分隔首段），其余代理头（`CF-Connecting-IP` /
`Fly-Client-IP` / `X-Forwarded-For`）一律忽略——防直连暴露时伪造代理头轮换 IP
绕过限流。未设置时保持既有优先级（CF → Fly → `req.ip`）。Worker 线上由
Cloudflare 强制写入 `CF-Connecting-IP`，无需配置。

### 变更原因（2026-09-13）

此前后端直接返回英文句子（例：`Your pro plan does not support "", please upgrade`），前端 `showAlert(d.error)` 原样弹出 → **中文界面下显示英文**。现改为「错误码 + 8 语字典」：`err.*` 键在 en/zh/es/pt/de/fr/ja/ko 各 39 个（38 个错误码 + 既有 `err.fail`，v1.8 起；`err.endpoint_not_found` 为 2026-09-16 P1-11 新增，`err.target_blocked` 为 2026-09-23 P0-1 新增），全语言 parity 由 `tools/dev_gate.js` 的 `i18n-缺键` / `i18n-未翻译` 门禁守。

另：`/api/monitors` 的 `url` 字段自 2026-09-13 起支持**只填域名**（如 `baidu.com`），后端自动补全 `https://` 并归一化；非 HTTP 类类型（ping/tcp/ssl/domain/dns）若粘贴完整 URL，自动取 host。

---

## 0. 健康检查（无需登录）

### GET /health
存活探针，供监控/外部探活调用，无需登录态。

**响应**
```json
{ "ok": true, "ts": 1700000000000, "region": "local", "payment": { "provider": "creem", "creem_ready": true }, "last_check_at": 1700000000000 }
```

> `region`：自托管 / 多区域探针节点取 `PROBE_REGION_NAME`；托管 Worker 不会配置该变量，
> v3.3 起回落到 Cloudflare 机房三字码（`c.req.raw.cf.colo`，如 `HKG`/`NRT`），两者都没有时才为 `local`。
> 注意语义差异：探针节点写的是「这台机器负责哪个区域」，Worker 写的是「这次请求落在哪个机房」。
> **v2.8（2026-10-13）**：新增 `payment` 字段（`provider` = 当前支付通道；`creem_ready` = Creem 关键凭证 API key + webhook secret 是否齐全，纯 env 读取零 DB 依赖）。回归守卫：Fly→Cloudflare 迁移曾漏搬 Creem 密钥，导致主通道静默失效（前端悄悄降级 Paddle、webhook 全被 400 拒收、`billing_events` 两周恒空无人察觉）——外部监控可对 `creem_ready:false` 或 `provider` 不符建 keyword 告警。
> **v2.7（2026-10-05）**：新增 `last_check_at` 字段（UTC 毫秒时间戳，取自 `monitor_checks` 最近一次检查的 `ts`）。该字段用于发现「Web 层存活但检查引擎（cron）静默停摆」这类故障——守护监控可据 `now - last_check_at` 是否超过阈值（如 2h）告警。DB 查询异常时该字段缺省不返回，不影响 `ok` 与 Web 层存活判定。
> **v1.6（2026-09-13）**：移除 `env` 字段——该字段原读 `PADDLE_ENVIRONMENT || 'sandbox'`，在 Creem 主收款、Paddle 降为 dormant 备用后具误导性；生产实际收款通道以 `PAYMENT_PROVIDER` 为准（管理后台「Env」列展示）。

## 1. Paddle 配置（无需登录）

### GET /api/paddle-config
返回前端 Paddle.js 初始化所需参数。

**托管 Worker（pingory.com）· fail-closed（v3.1，2026-11-26 P0-1）**

`PAYMENT_PROVIDER=creem` **或** `PADDLE_ENVIRONMENT≠live` 时，返回：
```json
{ "available": false, "provider": "creem", "environment": "sandbox" }
```
**不含任何 `clientToken` / `priceId`**。只有显式 `PAYMENT_PROVIDER=paddle` 且 `PADDLE_ENVIRONMENT=live` 才返回完整配置，并带 `"available": true`。

> 原因：托管主通道是 Creem，Paddle 为 dormant 备用。旧实现无条件下发 sandbox `test_` token，且前端 `openPaddleCheckout` 在 `cfg` 为空时会二次拉取本接口并直接赋值，绕过 `initPaddle()` 的 live 闸——Creem 探测偶发失败时可能把访客送进测试结账页。现在前端不再二次拉取，配置不可用一律提示「temporarily unavailable」。

**自托管 server.js**：保留原行为（始终返回完整配置），供自托管用户自行配置 Paddle（sandbox 或 live）。这是托管与自托管**唯一有意保留的契约差异**，前端逻辑对两者都兼容（旧响应无 `available` 字段时按 `clientToken` + `environment` 判断）。

**完整响应（`available: true`）**
```json
{
  "available": true,
  "environment": "live",
  "clientToken": "live_xxx",
  "starterPriceId": "pri_xxx",
  "proPriceId": "pri_xxx",
  "starterAnnualPriceId": "pri_xxx",
  "proAnnualPriceId": "pri_xxx"
}
```

> `starterAnnualPriceId` / `proAnnualPriceId`（v2.0.1 新增，2026-09-05）：年付订阅价格 ID（Paddle billing period=annually）。前端在计费切换选中「年付」时用年价打开结账；未配置时前端回退到月价 `starterPriceId`/`proPriceId`。

---

## 1.5 Creem 配置（双轨收款，PAYMENT_PROVIDER=creem 启用）

> 与 Paddle 并存，默认 `PAYMENT_PROVIDER=paddle`（Paddle 生效，Creem 全链路 dormant）。Creem 过审后将 `PAYMENT_PROVIDER` 改为 `creem` 即激活，无需改代码；出问题时改回 `paddle` 即可切回。Creem 仅作**提现**通道（Alipay 中国商户），顾客结账仍走 Creem 信用卡。

### GET /api/creem-config
返回当前激活的收款渠道（前端据此决定走 Creem 还是 Paddle 结账）。

**响应**
```json
{ "active": false, "environment": "test" }
```

### GET /api/creem/checkout
服务端创建 Creem 托管结账 session（需登录态）。`product_id` 走服务端环境变量，前端不接触。

**Query**
- `plan`：`starter` | `pro`
- `annual`：`1` | `0`（是否年付）

**响应**
```json
{ "url": "https://checkout.creem.io/ch_xxx" }
```
失败返回 400/401/500 + `{ error: <code>, ep }`（错误码见文首「统一错误响应约定」）。

### POST /api/creem/webhook
Creem 订阅事件通知。签名用 `creem-signature` 头，HMAC-SHA256 原始 body 十六进制比对。详见 §4。

---

## 1.6 页面分析（无需登录，无 cookie）

### POST /api/analytics/start
前端落地页生成一次性 session id（`sessionStorage`）后上报，服务端记录访问开始时间、来源国家（优先 `CF-IPCountry` 头，取不到则 `unknown`）。幂等：同一 `sid` 重复 start 只刷新 `last_seen_at` 并 `page_count + 1`。

**Request Body** `{ "sid": "uuid" }`

**响应** `{ "ok": true, "sid": "uuid" }`

### POST /api/analytics/ping
前端每 30 秒（且页面可见时）上报一次心跳，服务端在 `last_seen_at > now() - 5 分钟` 的前提下为该 session 增加 30 秒停留时长，避免标签页挂后台虚高。

**Request Body** `{ "sid": "uuid" }`

**响应** `{ "ok": true }`

---

## 1.7 邮件订阅列表（waitlist，无需登录）

出海获客前置：首页首屏提供 8 语订阅框，访客提交邮箱后进入**双重选择加入（double opt-in）**——收到确认信、点开链接才算有效订阅（`confirmed_at` 落库）。这是 PH 上线前的受众沉淀资产，也是唯一可跨项目复用的订阅列表。

### POST /api/waitlist
公开端点（无需登录）。`waitlistLimiter` 限流 **5 次/小时/IP**。蜜罐字段 `hz` 被填充则假装成功、不写库不发信（防机器人）。

**Request Body** `{ "email": "you@example.com", "lang": "en", "source": "homepage", "hz": "" }`

- 邮箱格式不合法或超 254 字符 → `400` `waitlist_email_invalid`
- 触发限流 → `429` `rate_limited`
- 成功（含重复订阅：24h 内未确认的重发确认信、不泄露邮箱是否已存在）→ `201` `{ "ok": true }`

### GET /api/waitlist/confirm
公开端点。邮件确认链接落地首页 `?wl=TOKEN` 后由前端调用，或邮件直链 `?token=`。令牌在 7 天内且未确认才有效。

- 令牌缺失/无效/过期 → `400` `waitlist_token_invalid`
- 响应 `{ "ok": true | false }`（不存在/已用统一返回 `false`，不泄露令牌有效性）

### GET /api/waitlist/unsubscribe
公开端点。邮件底部一键退订（删除行＝行使 GDPR 删除权，同时释放 `UNIQUE(email)` 允许再次订阅）。

- 令牌缺失/无效 → `400` `waitlist_token_invalid`
- 响应恒为 `{ "ok": true }`（无论令牌真假，防枚举探测哪些令牌真实存在）

## 1.8 公开 AI Readability 检查（无需登录，D43 / 2026-10-24）

免费页 `GET /llms-txt-checker` 的数据源。**只回公开字段**：不透出内部指纹（fingerprint）、快照（snapshot）、内部 `detail.reason` 原文、变更列表（diff），也不返回逐个抓取请求的诊断信息。

> 响应信封与本项目其它端点不同：公开端点用 `{ ok, error: { code } }`，不带 `ep` 占位符 —— 内部参数不得出现在公网响应里。

### GET /api/public/ai-check

**Query** `domain`（必填）：裸域名，如 `example.com`。拒绝完整 URL（含 scheme / 路径 / 查询串 / 端口）、userinfo、IP 字面量、`localhost` 与 `.local` / `.internal`。域名经 `normalizeDomain()` 归一化后再检查。

**200 成功**

```json
{
  "ok": true,
  "domain": "example.com",
  "status": "ok",
  "score": 87,
  "grade": "B",
  "checkedAt": "2026-10-24T13:00:00.000Z",
  "cached": false,
  "items": [
    { "key": "robots_txt", "status": "pass", "weight": 8, "reason": "ok", "hint": "robots.txt is served as plain text. Keep your AI crawler rules explicit." }
  ],
  "crawlers": { "GPTBot": "allow", "ClaudeBot": "block" },
  "llms": { "found": true, "bytes": 1234 }
}
```

- `status`：`ok` | `warn` | `down` | `unknown`
- `score`：0–100；**为 `null` 时表示无法判定**（站点不可达或被 WAF 拦截），前端必须显示「未知」而不是 0 分
- `grade`：`A`(≥90) | `B`(≥80) | `C`(≥70) | `D`(<70) | `?`(无分数)
- `items[].status`：`pass` | `warn` | `fail` | `skip`；`reason` 为公开短码（白名单映射，非内部原文）；`hint` 为一句英文建议
- `crawlers`：固定 8 个 UA，值为 `allow` | `block` | `unknown`（训练类 GPTBot / ClaudeBot / Google-Extended / CCBot；检索类 OAI-SearchBot / ChatGPT-User / Claude-User / PerplexityBot）
- `cached`：命中 5 分钟缓存时为 `true`
- 响应头固定 `Cache-Control: no-store`（缓存由服务端 Cache API 控制，避免 CDN 缓存 429/错误）；不设 `Access-Control-Allow-Origin`（仅同源页面使用）

**限流**

- 单 IP：**10 次 / 10 分钟**（固定窗口，落库 `ai_check_rate`），超限 → `429` `rate_limited` + `Retry-After`（到窗口结束的秒数）
- 全局：**3000 次 / 天**（`ip_hash = '__global__'`），超限 → `503` `capacity`
- 命中缓存**不消耗**配额（先查缓存，未命中才计数）
- 客户端 IP 只以 `SHA-256(ip + AI_CHECK_SALT)` 形式落库，不存原始 IP；盐缺省为常量 `pingory-ai-check-v1`
- 配额表不可用时**失败关闭**（`503 capacity`）：本端点每请求都会替第三方抓 4 个 URL，无配额的失败开放等于敞开办成本

**错误**

| HTTP | code | 场景 |
|---|---|---|
| 400 | `invalid_domain` | 域名缺失或非法（含完整 URL / IP / localhost / userinfo） |
| 429 | `rate_limited` | 单 IP 超 10 次/10 分钟 |
| 503 | `capacity` | 全局日预算耗尽，或配额表不可用 |
| 502 | `check_failed` | 上游抓取异常 / 12 秒总超时（不返回异常原文） |

**实现约束**

- 仅 `GET`；不接受请求体
- 整体 12 秒上限（`checkAiVisibility` 内部已有 10 秒预算，外层再兜一层）
- 逐跳 SSRF 守卫（`safeFetch`，最多 5 跳）
- 只缓存 `ok` / `warn`：`down` / `unknown` 多为瞬时故障或 WAF 误判，缓存 5 分钟会放大误导

## 2. 认证

### POST /api/auth/register
注册新用户。密码在服务端用 scrypt 哈希。

**Request Body**
```json
{ "email": "user@example.com", "password": "min6chars" }
```

**响应 201** `{ id, email, plan: "free" }`
**响应 400** 邮箱已存在 / 密码 < 6 字符

### POST /api/auth/login
登录，设置 express-session Cookie。

**Request Body**
```json
{ "email": "user@example.com", "password": "..." }
```

**响应 200** `{ id, email, plan }`
**响应 401** 密码错误

### POST /api/auth/logout
清除 Session。

**响应 200** `{ ok: true }`

### GET /api/me
获取当前登录用户信息。

**响应 200** `{ id, email, plan, monitors_count }`
**响应 401** 未登录

### GET /api/auth/oauth/:provider/start
发起 OAuth 社交登录。`provider` ∈ `google` | `github`。可选 `?ref=` 透传推荐码（写入 state，登录成功即绑定推荐关系）。可选 `?next=` 传入登录成功后的回跳路径（必须是以 `/` 开头的站内路径，由服务端白名单校验后写入 session，不放入 OAuth state；非法或空则忽略）。

**响应 302** 重定向到对应 OAuth 授权页
**响应 400** `OAuth not configured for <provider>`（该 provider 未配凭据时，不影响其他功能）

### GET /api/auth/oauth/google/callback
### GET /api/auth/oauth/github/callback
OAuth 回调终点。用 code 换取 token 并获取邮箱，按邮箱找/建用户并登录；`state=ref:xxx` 时为新用户写入推荐来源。成功后重定向到 start 时写入 session 的安全 `next`（非法或缺失则回 `/`）。

**失败重定向** `/signin.html?err=<code>`（2026-09-07 修正：原误跳 signup，已统一回登录页便于重试）。错误码：`google_code` / `gh_code`（授权被取消或未返回授权码）、`google_token` / `gh_token`（换取令牌失败，多为线上 client secret 未配置/不匹配）、`google_err` / `gh_err`（回调异常）、`noemail`（provider 未返回邮箱）、`oauth_create`（找/建用户失败）、`oauth`（其他）。前端 `signin.html` 读取 `?err=` 显示对应中文提示。
> 注意：provider 凭据（`GOOGLE_CLIENT_ID/SECRET`、`GITHUB_CLIENT_ID/SECRET`）未配置时，`start` 返回 400，本回调不会被访问——功能优雅降级，不影响邮箱/密码登录。

---

## 3. 监控管理

### 监控类型（type）与 target 格式
| type | 目标 `url` 格式 | 套餐 | 说明 |
|---|---|---|---|
| `http` | 合法 URL | free+ | 状态码检查，默认 2xx/3xx 为 up |
| `keyword` | 合法 URL | free+ | 页面内容必须含关键字 |
| `ping` | 主机名/IP（非 URL） | starter+ | ICMP 存活 |
| `tcp` | `host:port` | starter+ | TCP 端口连通 |
| `ssl` | 主机名/IP | starter+ | 证书有效 + 到期预警 |
| `domain` | 域名 | starter+ | WHOIS/RDAP 到期预警（内置 30+ 常用 TLD 的 WHOIS 表；表外后缀自动走 rdap.org RDAP 兜底。🔴 **不承诺支持所有后缀**——个别注册局不提供到期日公开数据时返回 `whois_no_expiry`） |
| `api` | 合法 URL | starter+ | 自定义 header + JSON 断言 |
| `dns` | 域名 | starter+ | 记录值比对 |
| `heartbeat` | 合法 URL（回填端点） | starter+ | 后台任务按时上报 |
| `ai` | 域名（允许带 scheme，取 hostname） | **pro only** | AI 可读性监护：12 项静态检查（D41，2026-10-24） |

- Free 仅 `http` / `keyword`；Starter 8 类；Pro 9 类 + `ai`。不支持的类型返回 **403**。
- `validateTarget(type, url)`：http/keyword/api/heartbeat 要求合法 URL；其余仅要求非空字符串。
- `ai` 类型：`url` 只保留 hostname（`https://example.com/x` → `example.com`），检查会抓 homepage + `/robots.txt` + `/llms.txt` + `/sitemap.xml`（跟随最多 5 跳重定向，每跳过 SSRF 守卫）。

### config 配置字段（按 type）
| type | config 字段 | 说明 |
|---|---|---|
| `http` | `expectedStatuses: number[]` | 视为 up 的状态码集合，默认 [200,201,…,399] |
| `http` | `method` | 默认 GET |
| `http` | `slowThresholdMs: number` | 超过则触发慢响应 warning（G2） |
| `keyword` | `keyword: string` | 页面文本必须包含 |
| `tcp` | `port: number` | 端口（url 仅填 host 时必填） |
| `ssl` | `port: number`（默认 443）、`sslWarnDays: number`（默认 30） | 提前 N 天预警 |
| `domain` | `domainWarnDays: number`（默认 30） | 提前 N 天预警 |
| `api` | `method`、`headers`、`body`、`assertPath: string`、`assertEquals` | JSON 断言（如 `assertPath: "data.ok"`） |
| `dns` | `recordType: string`（默认 A）、`expectedValues: string[]` | 解析值比对 |
| `heartbeat` | （无） | 由 `POST /api/heartbeat/:id` 回填 `lastSuccessAt` |
| `ai` | `minTextChars: number`（默认 200）、`_ai`（**只读，服务端维护**） | `_ai` 存指纹/快照，客户端写入会被丢弃 |

**`config._ai`（服务端内部状态，2026-10-24 D41 新增）**

```json
{ "_ai": {
    "fp": "a1b2…",              // 上次已告警的指纹（核心项状态 + 被禁爬虫名）
    "unk": 0,                    // 连续 unknown（探测被 WAF 拦）次数
    "unw": false,                // unknown 提醒是否已发（只发一次）
    "prev": { "status": "up", "matrix": {"GPTBot":"allow"}, "snapshot": {} },
    "snap": { "at": "…", "score": 88, "status": "up", "unknown": false,
              "changes": ["GPTBot: allow → disallow"],
              "items": [{"k":"robots_txt","s":"pass","r":"ok","m":"…"}] }
} }
```

- 出现在 `GET /api/monitors` 的返回里，供详情面板渲染；**公开状态页不返回 config**（`buildStatusPage` 只取白名单列）。
- `POST`/`PATCH` 传入 `config._ai` 会被剥离；`PATCH` 时服务端保留旧值。
- 告警语义：**指纹不变不重复告警**；`unknown`（WAF 拦截）返回 `status:"up"` 且 `score:null`，连续 3 次才发一次 warning。

### channels 告警渠道配置（v1.8 · 2026-09-14 Plan A 改版）
`channels` 为对象，键为渠道名，值**至少含 `enabled: true`**；**按套餐过滤**，非本档渠道被静默丢弃，返回 201 时只保留有效渠道。

**凭据位置（Plan A）**：渠道凭据（Slack/Webhook URL、Telegram Bot Token + Chat ID 等）改为**账户级配置一次**（见 §7.6），监控的 `channels` 只存**开关**：

```json
{ "email": { "enabled": true }, "slack": { "enabled": true }, "telegram": { "enabled": true } }
```

派发时后端把账户级凭据与监控开关**合并**（`src/alerts.js` 的 `resolveChannels(monitor, plan, accountChannels)`）；**向后兼容**——若监控自带同名字段凭据（旧数据，或调用方通过 API 显式传入），同名字段覆盖账户级，老监控行为不变。**缺少凭据的渠道会被跳过**并打印一条 `[alert] 渠道 X 已启用但缺少凭据，跳过` 日志，不会让整次告警失败。

| 渠道 | 套餐 | 账户级凭据字段（§7.6） |
|---|---|---|
| `email` | free+ | 无需（发往监控归属账号的注册邮箱，恒开） |
| `slack` | starter+ | `{ url }` |
| `webhook` | starter+ | `{ url }` |
| `telegram` | starter+ | `{ botToken, chatId }` |
| `discord` | pro | `{ url }` |
| `teams` | pro | `{ url }` |
| `pagerduty` | pro | `{ url }` |

> ⚠️ v1.7 及更早文档把 slack/discord/teams 写作 `webhookUrl`、pagerduty 写作 `integrationKey`，与代码不符——实际派发统一读取 `cfg.url`（见 `src/alerts.js` dispatch）。v1.8 已按代码更正。

### POST /api/monitors
新建监控（受配额 + 类型 + 渠道门禁限制）。

**Request Body**
```json
{
  "url": "https://example.com",
  "name": "My Site",
  "interval": 60,
  "type": "http",
  "config": { "expectedStatuses": [200, 201], "slowThresholdMs": 800 },
  "channels": { "email": { "enabled": true }, "slack": { "enabled": true } },
  "statusPublic": false
}
```
- `interval`：秒，默认 60（注意：MVP 默认 300，Phase 1 起默认 60）。**产品基础下限 30**，但**实际生效下限随部署形态变化**：托管 Pro 被 Worker Cron（1 分钟粒度）钳到 60，自托管保留 30。客户端应以 `GET /api/plan-features` 的 `minInterval` 为准，不要硬编码 30。
- `type`：默认 `http`，受 `planHasType` 门禁（见上表）
- `statusPublic`：仅 Starter+ 生效，否则强制 false

**配额**：Free 50 / Starter 100 / Pro 无限（`src/plans.js` PLAN_LIMITS 单一源）。超限 **403**。
**门禁响应**：类型不支持 **403**；target 非法 **400**；缺 url **400**。
**响应 201** 新建的 monitor 对象（含 id / type / config / channels / statusPublic）

> `channels` 现在只需传开关（凭据在账户级，见 §7.6）；仍兼容在 `channels.slack.url` 等处传 per-monitor 凭据（会覆盖账户级）。

### POST /api/monitors/import
批量导入监控。支持从 UptimeRobot 导出（JSON）、通用 CSV、JSON 数组三种格式。

**Request Body**
```json
{ "format": "uptimerobot", "data": "<粘贴 UptimeRobot 导出的原样文本>" }
```
- `format`：`uptimerobot` | `csv` | `json`
- 解析后逐条走与 `POST /api/monitors` 相同的配额/类型/校验门禁；不支持的类型自动降级为 `http`，interval 低于套餐最小值时抬到最小值
- 到达配额上限即停止，返回已创建数与跳过数

**响应 200**
```json
{ "ok": true, "created": 8, "skipped": 2, "skippedReasons": ["plan monitor limit reached", "missing url"] }
```
**响应 400** 格式不支持 / data 缺失或为空 / 解析失败 / 无有效监控
**响应 401** 未登录

### GET /api/monitors
列出当前用户的监控（按创建时间倒序）。

**响应 200** `[ { id, url, name, interval, type, status, last_checked, last_response_time, status_public, created_at, ... } ]`

> 注：**没有** `GET /api/monitors/:id`（单监控读取）。前端列表接口已返回全部字段，无需单条读取；如需单条请按 id 在列表结果里筛。历史版本文档曾列出该端点，实为从未实现。

### PATCH /api/monitors/:id
部分更新监控（校验归属 + 套餐门禁）。

**Request Body**（以下字段均可选，仅传需改的）
```json
{ "config": { "slowThresholdMs": 1000 }, "channels": { "telegram": { "enabled": true, "botToken": "...", "chatId": "..." } }, "statusPublic": true, "interval": 120, "name": "Renamed" }
```
- `statusPublic` / `channels` 同样受套餐门禁（非本档强制 false / 丢弃）
- `config` 整体替换

**响应 200** 更新后的 monitor 对象；**404** 不存在或非本用户；**500** 保存失败

### DELETE /api/monitors/:id
删除监控（校验归属）。

**响应 200** `{ deleted: true }`
**响应 404** 监控不存在或非本用户

### GET /api/monitors/:id/stats
响应时间趋势统计（G6，需 Starter+）。

**Query**
- `days`：统计天数，默认 30

**响应 200**
```json
{ "uptime": 0.998, "avgRt": 124, "p95Rt": 380, "series": [ { "ts": 1693000000000, "status": "up", "rt": 122 }, ... ] }
```
**响应 403** 当前套餐不支持趋势图；**404** 监控不存在

### GET /api/monitors/:id/history
获取状态变化历史（从 `monitor_events` 表）。

**Query**
- `limit`：条数，默认 50，最大 200

**响应 200** `[ { id, event_type, from_status, to_status, response_time, error, detail, created_at } ]`
- `event_type`：`down` | `up` | `check` | `warning`
- `from_status` / `to_status`：`up` | `down` | `error`
- ⚠️ `error` 为**检查失败原因错误码**，格式 `code` 或 `code|detail...`（见下节），前端须用 `fmtMonitorError()` 翻译后再展示

---

### 检查失败原因错误码（v1.9 · 2026-09-14 变更）★

`GET /api/monitors` 的 `lastError`、`GET /api/monitors/:id/history` 的 `error`、状态页 `incidents[].error`
统一存放**稳定错误码**，不再直接存中文/英文句子（旧版本存中文串，英文/西语界面会露出中文）。

▸ 格式：`code` 或 `code|detail`
▸ 前端：`t('monerr.' + code)`，并把 `{detail}` / `{p}` `{a}` `{e}` 替换为实际值（`public/index.html`、`public/status.html` 的 `fmtMonitorError()`）
▸ 服务端对人不带语言偏好的出口（告警邮件 / Slack / Webhook / Telegram / Discord）：`src/monerr.js` 的 `monErrText()`
▸ 语言中立原文（`HTTP 500`、`ECONNREFUSED`、`err.message`）不属错误码，原样存储与展示

错误码清单（18，均须在 8 语字典有 `monerr.*` 键）

▸ `timeout`｜`kw_missing`｜`kw_not_found|{keyword}`｜`ping_no_response`｜`ping_failed`
▸ `connect_timeout`｜`ssl_no_cert`｜`ssl_expired`｜`ssl_handshake|{errCode}`｜`ssl_timeout`
▸ `whois_no_expiry`｜`domain_expired`｜`assert_failed|{path}|{actual}|{expected}`
▸ `heartbeat_never`｜`heartbeat_late`｜`ssl_expiring|{days}`｜`domain_expiring|{days}`
▸ `port_invalid`（2026-11-18 P1-④ 新增：tcp/ssl 端口非整数或越界，检查前置校验，结果正常落库判 down）
（最后两个为 `warning` 事件的 `error` 字段，取值为剩余天数）

单一事实源：`src/monerr.js`（`MON_ERR` / `MON_ERR_CODES` / `monErrText`）。新增检查类型时必须同步 8 语 `monerr.*` 键与两个页面的 `MONERR_CODES`。

---

## 3.5 状态页 / 心跳 / 套餐能力 / 月报（Phase 1 新增）

### POST /api/heartbeat/:id
Heartbeat 监控的回填端点（G1，**无需登录**，凭监控 id + 上报令牌）。

**Query / Header**：`?token=<heartbeatToken>` 或 `X-Heartbeat-Token: <token>`
令牌在创建 heartbeat 监控时自动生成，存于该监控 `config.heartbeatToken`，在监控配置中可见。

**Request Body**：空（由服务端写入 `lastSuccessAt = now()`，若当前为 down 则置 up）

**响应 200** `{ ok: true }`；
**404** 监控不存在或类型不是 `heartbeat`（2026-11-18 起不再接受任意类型）；
**401** 令牌缺失或不匹配（存量无令牌监控暂时放行，新建监控一律校验）

> 用法：被监控的后台任务/cron 在成功执行后
> `curl -X POST "https://your-domain/api/heartbeat/<id>?token=<heartbeatToken>"`；
> 超过约定间隔未上报即判定 down。

### GET /api/capabilities
运行环境能力声明（**无需登录**，`Cache-Control: public, max-age=300`）。

托管版（Cloudflare Worker）不具备 `ping` / `ssl` / `domain` / `dns` 四类检查的运行能力，
故返回 `{ "unavailableTypes": ["ping","ssl","domain","dns"] }`；自托管返回空数组。
前端据此隐藏首页对应能力卡片，并与套餐类型下拉保持同源。

### GET /api/status/:slug
公开状态页数据（G5，**无需登录**）。

> **降级宽限（2026-11-18）**：套餐降回 Free 后，公开状态页不立即下墙——
> 再保留 `STATUS_PAGE_GRACE_DAYS`（默认 30）天，之后本端点及密码解锁、订阅者
> 等全部公开端点统一返回 404。仪表盘在宽限期内展示横幅与续费入口。
> 用户可随时重新订阅恢复（升档即清除宽限计时）。

**响应 200**
```json
{ "title": "Acme Inc", "whiteLabel": false,
  "monitors": [ { "name": "My Site", "status": "up", "uptime": 0.998, "avgRt": 124,
                  "spark": [ { "day": "2026-08-01", "avgRt": 120, "down": false }, ... ] } ],
  "incidents": [ { "monitor": "My Site", "event_type": "status", "to_status": "down", "error": "HTTP 503", "created_at": 1693000000000 } ] }
```
- `monitors[].spark`：近 30 日每日降采样（avgRt + 当日是否 down），供状态页 sparkline。
- `incidents`：近 30 日该状态页下监控的 down/up 事件（倒序），供事故时间线。
- 🔴 **不返回监控 id**（2026-11-18 P1-⑭）：公开 payload 带监控 UUID 是纯暴露；事故名称由服务端解析成 `incidents[].monitor` 直接下发，前端不再做 id↔名称映射。（心跳伪造已由 token+类型限制根治，见 `POST /api/heartbeat/:id`。）
**响应 404** slug 不存在或用户未开启状态页

### GET /status/:slug
公开状态页 HTML（G5，**无需登录**），渲染 `public/status.html`。

### PATCH /api/me/status-page
开关当前用户公开状态页（G5，需登录，需 Starter+）。

**Request Body**
```json
{ "enabled": true, "slug": "my-status" }
```
- `slug`：可选，缺省保留原 slug 或自动生成；含 `public_slug` 字段
- `title`：可选（**Pro**），公开状态页标题，≤80 字符；留空=清除。未设置时状态页标题回退到 `users.name`，再回退到前端通用文案

**响应 200** `{ user }`（含 `statusPageEnabled` / `publicSlug` / `statusPageTitle`）；**403** 套餐不支持；**401** 未登录
- `customDomain`（**Pro**）：**2026-11-18 起服务端校验**——必须是裸主机名（无 scheme/端口/路径）、不能是 IP、不能是本站保留域（`APP_URL` apex 及其全部子域 / localhost）；违规返回 **400 `validation_failed`**（`ep.msg` 带具体原因）。配套：`users.status_custom_domain` 已建唯一索引（撞绑返回 23505）

### GET /api/plan-features
返回当前用户套餐的可用能力（前端渲染表单用，需登录）。

`minInterval` 是**当前部署环境真正生效**的最低检查间隔（秒），`intervalClamped` 表示该值是否高于产品基础值：

- 托管版（Cloudflare Worker）：Worker Cron 为 1 分钟粒度，`wrangler.jsonc` 的 `vars.PLAN_MIN_INTERVAL_OVERRIDE = "{\"pro\":60}"` 把 Pro 从 30 秒钳到 60 秒 ⇒ Pro 用户拿到 `minInterval: 60, intervalClamped: true`，前端据此显示「托管最快 60 秒」的告知文案。
- 自托管（server.js）：不支持该覆盖，30 秒真实保留 ⇒ `intervalClamped: false`。

**响应 200**
```json
{ "plan": "starter",
  "features": { "types": ["http","keyword","ping","tcp","ssl","domain","api","dns","heartbeat"], "channels": ["email","slack","webhook","telegram"], "statusPage": true, "multiRegion": true, "stats": true },
  "typeLabels": { "http": "HTTP/HTTPS 状态码", ... },
  "channelLabels": { "email": "邮件", ... },
  "minInterval": 60,
  "intervalClamped": false }
```

### POST /api/admin/monthly-report
手动触发月度报告（G6，测试用，需登录）。

**响应 200** `{ "sent": 1 }`（实际发出的报告数）

> 生产环境由 `server.js` 启动时的 `setInterval` 在每月 1 号自动触发 `generateMonthlyReport(userId)`。

---

## 4. Webhook（Paddle / Creem → 服务端）

### POST /api/paddle/webhook
Paddle 订阅事件通知。签名手动 HMAC-SHA256 验签，时间戳容差 300 秒。

**Header**
- `paddle-signature`：`h1=<hex>`
- `paddle-event-ts`：秒级时间戳

**Event 处理**
| event | action |
|---|---|
| `subscription.activated` | 升级 plan（starter/pro），更新 `users.plan` |
| `subscription.canceled` | 降级为 free |
| `subscription.updated` | 升降级处理 |
| `transaction.paid` | 记录支付事件，不改 plan |

**响应** 200 文本 `ok`（处理完成）；验签失败 400 `invalid signature`；验签通过但 `updatePlan` 抛错 → 落入外层 catch，返回 400 `invalid`（历史行为，本次未改）。

### POST /api/creem/webhook
Creem 订阅事件通知（双轨收款启用时）。`creem-signature` 头 = HMAC-SHA256(原始 body, CREEM_WEBHOOK_SECRET) 十六进制；body 解析用 `express.raw({type:'*/*'})`（兼容任意 content-type），取 Buffer 原文做 HMAC，复用方案C 归一化账单账本（`recordBillingEvent({provider:'creem'})`）+ `updatePlan`，owner 分析与 Paddle 同源。

**Event 字段说明**
- Creem 实测 payload 用 camelCase `eventType`（非 `event_type`）；服务端读取 `event.event_type || event.eventType` 双兼容，避免落入 `default` 不升级。
- `object` 内含 `metadata`（checkout 时写入的 `userId/plan/cycle`）、`customer`、`product`、`currency`。
- 🔴 **金额字段（2026-11-26 修正）**：`subscription` 对象**没有** `amount`。金额只存在于 `subscription.paid` 的 `object.last_transaction.amount`（transaction 对象）；退款/拒付取 `object.amount` / `object.refund_amount`。服务端统一按 `last_transaction.amount ?? refund_amount ?? amount ?? 0` 提取。旧实现读 `obj.amount` ⇒ **恒 0**：账本金额全 0、推荐提成永不发放（`amount > 0` 永不成立）。依据：docs.creem.io/code/webhooks 的 `subscription.active` 示例整份无金额字段。
- **金额单位 = 最小货币单位（分）**：我方 4 个 live 产品实测 `price` = 400 / 4000 / 600 / 6000（$4 / $40 / $6 / $60），与官方示例 `order.amount` 与 `product.price` 同值一致。写入 `billing_events.amount_cents` 无需换算。
- **幂等键用 `event.id`**，不用订阅 id：同一订阅的 `active` / `paid` / 每次续费都是不同事件，用订阅 id 会被 `ON CONFLICT (provider, provider_event_id) DO NOTHING` 合并成一条（续费只记第一笔）。
- **plan 兜底**：当 `metadata.plan` 缺失时，`productPlanFromEnv(obj.product.id || obj.product_id)` 从 4 个 `CREEM_*_PRODUCT` 环境变量反查 starter/pro，避免"付了钱但因 metadata 丢失而套餐不升级"的静默失败（2026-09-09 加固）。

**Event 处理**
| event（eventType） | action |
|---|---|
| `subscription.active` / `subscription.trialing` | 同步 plan（**本事件不带金额**）；仅当本事件带金额时才发推荐提成 |
| `subscription.paid` | 升档 + 记账（首次及每次续费）；带金额才发提成（推荐记录 pending→paid，天然幂等） |
| `subscription.canceled` / `subscription.expired` / `subscription.paused` / `subscription.unpaid` | 降级为 free |
| `subscription.past_due` | **不降级**，仅记 `payment_past_due` 用户事件（等 `paid` 或 `unpaid` 定论） |
| `dispute.created` | 收回权限（降 free）+ 记 `dispute` 账本（拒付/chargeback，2026-11-26 新增） |
| `refund.created` | 记退款事件 |
| 其余 | 忽略 |

**诊断**：验签失败时打印 `{ received, computed, ct, bodyLen, hasSecret }` 日志，用于区分「密钥不匹配 / content-type 边界 / body 为空」三类根因。

**响应**
| 状态码 | 条件 | 上游行为 |
|---|---|---|
| 200 `ok` | 处理完成 | 不再重投 |
| 400 `invalid signature` | 验签失败（唯一 4xx） | 判定该次投递无效 |
| 503 `{"error":"write_failed"}` | 验签通过但 `updatePlan` 等写库失败 | **重投**（v3.4；旧实现吞错返回 200，导致「钱扣了、套餐没升」且永不重试） |
| 503 `{"error":"server_error"}` | 验签通过但处理抛异常 | **重投**（永久性 bug 会重试耗尽后停止，但不会「看起来成功」） |

▸ **非法 JSON 的行为按实现路径不同**（v3.6 修正脚注）：Worker 侧由 `app.use('/api/*', jsonBodyParser)` 在**进入路由前**解析失败、经 `app.onError` 返回 **500**；Express 侧 webhook 用 `express.raw({type:'*/*'})`，raw 阶段不做 JSON 解析，验签通过后路由内 `JSON.parse` 失败落入外层 catch ⇒ **503 `{"error":"server_error"}`**。两条路径的共同点是「400 仅属于验签失败」。Creem 实际投递始终是合法 JSON，这些分支只用于排查误配置/扫描流量。
▸ 重投安全性：幂等键＝`event.id`，`billing_events` 走 `ON CONFLICT DO NOTHING`，推荐提成走 `pending→paid`，重复投递不会重复记账/重复发提成。
▸ **用户匹配顺序**（v3.4）：`metadata.userId` → `customer.email` → **`paddle_subscription_id` 回查**。第三级是给 `dispute.created` 这类「既无我方 metadata、也无 customer.email」的载荷兜底；三级都落空时打 `未匹配到用户` 警告。
▸ **plan_* 用户事件时序（v3.8）**：仅适用于 Creem（Worker / Express 同构）：`plan_upgrade` / `plan_downgrade` 仅在 `updatePlan` 成功后写入；失败置 `writeFailed` 并返回 503 重投，不写该事件、不打升级/降级日志。`recordBillingEvent` 与推荐提成不受影响（钱已到账）。Paddle 分支本次未改（备用通道，托管侧 `available:false`）。

---

## 5. 前端静态文件

| 路径 | 说明 |
|---|---|
| `/` | 落地页（index.html，含 Paddle.js v2） |
| `/public/...` | 静态资源目录 |

> 例外：`public/compare-uptimerobot.html` 是**模板**，不走 `express.static` 直出——它在 `express.static` 之前被显式路由接管：直链 `/compare-uptimerobot.html` 会 **301** 到规范地址 `/compare/uptimerobot`（避免重复内容）。同目录其余 `.html` 仍为普通静态文件。

---

## 6. 认证方式

- **Session**：express-session，Cookie name `um_sid`，生命周期 24h
- **密码**：Node.js `crypto.scrypt` 哈希，不可逆
- **跨用户隔离**：所有 monitors 操作强制 `req.user.id === monitor.user_id` 校验

---

## 7. 账户安全 / 反馈 / 管理后台（2026-08-28 新增）

### 7.1 邮箱验证（G-SEC）
注册后服务端生成一次性令牌并发验证邮件；未验证账号前端显示横幅提示。

- **GET /api/auth/verify-email?token=`<hex>`**（无需登录）
  校验令牌，有效则置 `email_verified=true`。**响应 200** `{ ok:true, email }`；**400** 令牌无效/过期。
- **POST /api/auth/resend-verify**（需登录）
  重新发送验证邮件。**响应 200** `{ ok:true }` 或 `{ ok:true, already:true }`（已验证）。

> 验证链接形如 `https://pingory.com/?verify=<token>`，由 `APP_URL` 环境变量决定前缀。

### 7.2 客户反馈（G-FEEDBACK）
- **POST /api/feedback**（无需登录，限流 10 条/小时/IP）
  **Request Body** `{ "message": "建议…", "email": "可选", "page": "可选(默认取 referer)" }`
  入库 `feedback` 表 + 邮件通知 `ALERT_TO_EMAIL`。**响应 201** `{ ok:true }`；**400** 内容为空/过长。

### 7.3 超级管理员后台（G-ADMIN）
所有 `/api/admin/*` 需 `role=admin`（否则 403）。超级账号启动时按 `ADMIN_EMAIL`/`ADMIN_PASSWORD` 自动建立。

- **GET /api/admin/stats**：全局统计（用户数 / 付费数 / 监控数 / 当前 down 数 / 待处理反馈 / 运行时长 / 环境）
- **GET /api/admin/analytics**：owner 收入/增长分析（复用 users + 方案C 读归一化账本 `billing_events` + 页面分析 `page_sessions`；返回 今日新增用户 todayNewUsers / 今日收入 todayCents / 总监控数 totalMonitors / 今日访问数 todaySessions / 累计访问数 totalSessions / 平均停留时长 avgDurationSec（秒）/ 当前在线 onlineNow / 来源国家 topCountries（{country, c}）/ MRR 近30天口径 / 总收入 / 近30天收入 / 付费数 / 转化率 / ARPU / 各渠道收入拆分 / 30天新增用户曲线 / 30天每日收入曲线）。分析只读 `billing_events`/`page_sessions`，与具体收款方解耦——换 Paddle/Creem 不改此端点。
- **GET /api/admin/users**：用户列表（含套餐 / 角色 / 邮箱验证 / 监控数；支持 q/plan/role/banned 筛选）
- **GET /api/admin/users/:id**：用户详情 + 监控列表 + 订阅数
- **POST /api/admin/users/:id/plan** `{ "plan": "free|starter|pro" }`：改套餐（测试用）
- **POST /api/admin/users/:id/role** `{ "role": "user|admin" }`：改角色
- **POST /api/admin/users/:id/ban** `{ "banned": true|false }`：封禁/解封（拒登；禁操作自己）
- **POST /api/admin/users/:id/delete**：删除用户（禁操作自己）
- **POST /api/admin/users/:id/quota** `{ "monitorLimit": 100 }`：设置监控配额覆盖（NULL=套餐默认）
- **POST /api/admin/impersonate/:id**：将当前 Session 切换为该用户（便于以用户身份测试功能）
- **POST /api/admin/monthly-report**：手动触发月报（仅管理员）
- **GET /api/admin/monitors**：全部监控（含归属邮箱）
- **GET /api/admin/feedback**：反馈列表
- **GET /api/admin/user-events**：用户行为事件列表（可选 `?userId=&eventType=&limit=&offset=`）
- **GET /api/admin/user-events/summary**：近 N 天事件汇总（`?days=1`，默认 1 天，最大 90），返回 `{since, counts:[{event_type,c}], activeUsers}`
- **GET /api/admin/user-events/ranking**：按用户分组活跃度排行（`?days=30`，默认 30 天，最大 365；`?limit=20`，最大 100）。返回 `{ active:[{user_id,user_email,event_count,action_types,last_active}], dormant:[{user_id,email,created_at,total_events,last_active}] }`——`active` 为高频用户（按事件数降序），`dormant` 为注册后无动作或长时间未活跃用户（用于召回）。
- **GET /api/admin/waitlist**：订阅列表规模与导出。`{ "total": N, "confirmed": M }`；带 `?export=1` 额外返回 `emails: [...]`（仅已确认邮箱，按确认时间排序；导出留痕 `waitlist_export` 事件）。
- 页面入口：`/admin.html`（内置用户表 / 监控表 / 反馈 / 系统监控摘要 / 用户活动流，可一键「以此身份测试」跳回官网）

### 7.4 安全加固
- Cookie：`httpOnly` + `sameSite=lax`；`PADDLE_ENVIRONMENT=live` 时自动 `secure`；生命周期 7 天。
- 基础响应头：`X-Content-Type-Options: nosniff` / `X-Frame-Options: DENY` / `Referrer-Policy` / `X-XSS-Protection` / `Content-Security-Policy`（放行 Paddle CDN）。
- 框架指纹：`app.disable('x-powered-by')` —— 不返回 `X-Powered-By: Express`，避免暴露后端技术栈（P1-10，2026-09-16）。
- `Permissions-Policy: camera=(), microphone=(), geolocation=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=()` —— 显式关闭页面无需的浏览器能力；**刻意不含 `payment=()`**，避免误伤 Paddle / Creem 结账 iframe（P1-10，2026-09-16）。
- 限流（内存）：登录/注册 15 次/15 分钟/IP；反馈 10 条/小时/IP。限流 IP 取值优先级（2026-09-13 B2 修正）：`CF-Connecting-IP`（Cloudflare 强制覆写，不可伪造）→ `Fly-Client-IP`（`*.fly.dev` 直连兜底）→ `req.ip`；禁用 XFF 最左条目（CF 对已有 XFF 为追加语义，客户端可伪造假 IP 轮换绕过限流）。
- 安全联系人文件：`GET /.well-known/security.txt`（静态文件 `public/.well-known/security.txt`，RFC 9116；2026-09-13 B2 新增，清 Cloudflare Security Insights「Security.txt 未配置」项）。
- 密码策略：注册最小 8 位。
- 预留 `users.twofa_secret` 列（TOTP 第二因子，后续启用）。
- 新增 `users.alert_channels` 列（Plan A，2026-09-14）：账户级告警渠道凭据（JSON）。单独存取、**不并入 `rowToUser`**，避免凭据泄漏进 `/api/me`、管理后台用户列表等响应。
- 新增 `users.pending_email` 列（P0-3，2026-09-13）：改邮箱流程中暂存待验证新邮箱；`confirm-email` 校验通过后写入 `email` 并将该用户置为已验证。`rowToUser` 同时返回 `hasPassword: !!password_hash`，供前端区分密码用户 / OAuth 用户（OAuth 用户 `password_hash=NULL`，需先「设置密码」才能使用密码登录与改密码）。

### 7.5 账户自助管理端点（P0-3，2026-09-13）

账户生命周期完整闭环：注册/登录 → 改昵称 → 改密码 → 忘记密码重置 → 改邮箱 → OAuth 设密码。所有端点返回统一不暴露账号是否存在；错误统一走 `{error}` 结构。

- **POST /api/account/change-password**：已登录密码用户改密码。body `{ oldPassword, newPassword }`。新密码需 ≥8 位。OAuth 用户（无旧密码）调用返回 400 引导先 `setPassword`。
- **POST /api/account/profile**：已登录改昵称 / OAuth 设密码。body 含 `name` → 改昵称；含 `password` → 为 OAuth 用户设置密码（无需旧密码）。返回更新后的 user（`/api/me` 同结构）。
- **POST /api/account/change-email**：已登录发起改邮箱。body `{ newEmail }`。查重后生成 `verify_token`（复用 `VERIFY_TTL_MS=24h`），将新邮箱暂存 `pending_email`，发送验证邮件（链接 `APP_URL/?confirmEmail=`）。统一响应不暴露邮箱是否已存在。
- **POST /api/account/confirm-email**：body `{ token }`。校验 token 与 TTL 后将 `pending_email` 写入 `email` 并置 `verified=true`；token 失效/过期返回 400。
- **POST /api/auth/forgot-password**：未登录发起重置。body `{ email }`。仅密码用户返回 token 并发送重置邮件（链接 `APP_URL/reset-password.html?token=`）；OAuth-only 用户或不存在账号均返回统一成功响应（不暴露账号类型/存在性，响应体恒为 `{ok:true,message}`，无 sent 标志位）。
- **POST /api/auth/reset-password**：body `{ token, newPassword }`。校验 token 与 TTL 后写新密码（覆盖 `password_hash`，OAuth 用户借此获得密码登录能力）。token 失效/过期返回 400。
- 限流（2026-09-13 审查加固）：`/api/auth/forgot-password` 与 `/api/auth/reset-password` 共用 5 次/小时/IP（防邮件轰炸/令牌爆破）；`/api/account/change-password` 挂登录/注册同款 15 次/15 分钟/IP（防旧密码爆破）。
- 一致性保证：`setPassword` 仅允许 `password_hash IS NULL` 的 OAuth-only 用户（密码用户必须走 change-password 验旧密码）；`confirmEmailChange` 确认时复检新邮箱唯一性（防请求→确认窗口期被他人注册，被占则清 pending 令牌并报错）；昵称截断 100 字符。

前端入口：`index.html` 登录后顶部「账户」按钮 → `openAccountSettings(user)` 弹窗（改昵称 / 改密码 / 改邮箱 / **告警渠道**四段；OAuth 用户显示「设置密码」）；`signin.html` 表单下方「Forgot password?」→ `reset-password.html`；`startApp()` 处理 `?confirmEmail=` 自动完成邮箱验证并清参。

### 7.6 账户级告警渠道凭据（Plan A，2026-09-14）

把「Slack/Telegram/Webhook 凭据」从每个监控的添加表单迁到账户设置，**配一次、所有监控复用**；监控表单只勾选要用哪些渠道（竞品 UptimeRobot「My Alert Contacts」/ Healthchecks「Integrations」同构）。凭据仅按套餐过滤，存储于 `users.alert_channels`，**接口只返回当前登录用户自己的凭据**。

- **GET /api/account/channels**：返回已保存的账户渠道凭据。**响应 200** `{ ok:true, channels: { slack:{url}, telegram:{botToken,chatId}, ... } }`（未配置的渠道不出现）；未登录 **401**。
- **POST /api/account/channels**：整体覆盖保存。body `{ channels: { slack:{url}, telegram:{botToken,chatId}, ... } }`。服务端按套餐过滤（非本档渠道静默丢弃）、`email` 忽略（恒开、无需凭据）、逐渠道字段白名单去空（telegram 需 `botToken`+`chatId` 同时存在，其余需 `url`），全空即删除该渠道。**响应 200** `{ ok:true, channels }` 返回清洗后的结果；未登录 **401**。**注意：为整体覆盖语义，前端每次提交完整集合**（漏传即视为删除）。
- **POST /api/account/channels/test**：发送一条测试告警，验证凭据是否可用。body `{ channel, config? }`——`config` 可选，传入则**临时测试未保存的输入**（不落库），不传则用已保存凭据。**直接读取下游 HTTP 状态判定成功/失败**（不吞异常）。**响应 200** `{ ok:true }`；渠道未配置 **400** `channel_not_configured`；套餐不支持 **403** `channel_not_supported`；下游失败 **400** `server_error`。**限流** 15 次/15 分钟/IP。

前端行为：`index.html` 账户弹窗新增「Alert channels」段（每个渠道一组输入 + 「Send test」）；监控添加表单的渠道区只渲染复选框——**已配置 → 默认勾选，未配置 → 禁用并给出「去配置」链接**，从根上避免「勾了但没凭据」的静默失效。

---

## 8. 前端页面

| 路径 | 说明 |
|---|---|
| `/` | 落地页（index.html）：注册/登录、监控列表、状态页开关、**邮箱验证横幅**、**悬浮反馈组件** |
| `/admin.html` | 管理后台（仅超级管理员可进） |
| `/status/:slug` | 公开状态页（G5，Starter+ 可开启） |
| `/`（自定义域名根路径） | 若该 Host 命中 `users.status_custom_domain`，返回状态页（G7） |

### 8.1 SEO 对比页（2026-09-14 新增；2026-09-15 扩至 3 竞品）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/compare/uptimerobot` | 英文（规范地址，canonical 指向自身） |
| GET | `/{lang}/compare/uptimerobot` | `lang ∈ zh,es,pt,de,fr,ja,ko`；非白名单语言 `next()` 落到 404 |
| GET | `/vs/uptimerobot` | **301** → `/compare/uptimerobot`（用户给出的候选 URL 别名） |
| GET | `/compare-uptimerobot.html` | **301** → `/compare/uptimerobot`（防止模板被直出造成重复内容） |
| GET | `/compare/betterstack` | 英文（规范地址）；2026-09-24 起与 uptimerobot 同款「模板 + 服务端按语种注入」机制（cmpbs.* 键） |
| GET | `/{lang}/compare/betterstack` | `lang ∈ zh,es,pt,de,fr,ja,ko`；非白名单语言 `next()` 落到 404 |
| GET | `/vs/betterstack` | **301** → `/compare/betterstack` |
| GET | `/compare-betterstack.html` | **301** → `/compare/betterstack` |
| GET | `/compare/pingdom` | 英文（规范地址）；2026-09-24 起同款多语机制（cmppd.* 键） |
| GET | `/{lang}/compare/pingdom` | `lang ∈ zh,es,pt,de,fr,ja,ko`；非白名单语言 `next()` 落到 404 |
| GET | `/vs/pingdom` | **301** → `/compare/pingdom` |
| GET | `/compare-pingdom.html` | **301** → `/compare/pingdom` |

▸ **robots.txt / sitemap.xml**（2026-09-15 新增，`public/` 静态直出）：robots 禁 `/admin.html`、`/api/`、`/signin.html` 并声明 sitemap；sitemap 列出首页 + 3 个对比页（三页各含 7 语变体，2026-10-25 起共 36 URL，新增免费检查器、指南索引、8 篇指南与定位页）。

▸ **对比页多语回归验证**：`node tools/verify-cmp-i18n.cjs` —— 渲染占位泄漏 / html lang / canonical / preload / JSON-LD、静态英文 vs en 字典漂移对账、8 语键集一致、sitemap 变体齐全，四项全检。

实现要点：

▸ 模板 `public/compare-uptimerobot.html` 单文件承载 8 语；服务端替换 `__CMP_LANG__` / `__CMP_CANONICAL__` / `<!--CMP_I18N_PRELOAD-->` 再返回 → `<html lang>` 与 `canonical` 均为**静态可抓取**内容，不依赖 JS。
▸ **正文文案也由服务端就地替换**（`cmpLocalize`）：按 `data-i18n="key"`（同名标签深度配对取闭合位）替换元素 inner HTML、按 `data-i18n-content="key"` 替换同标签 `content` 属性 → **不执行 JS 的爬虫也能抓到目标语言正文/标题/描述**；`data-i18n` 属性保留，故前端切语逻辑不受影响。译文中的裸 `&` 转义为 `&amp;`；注入一律用函数式 `replace`（防译文含 `$&` 被当替换模式）。
  - ⚠️ 该实现依赖模板结构约束：`data-i18n` 节点**不得**出现同名标签嵌套（当前 110 个节点已验证 0 嵌套）。
▸ 页面 `<head>` 内置 8 条 `hreflang`（含 `x-default`）+ `og:*` + `FAQPage` / `BreadcrumbList` JSON-LD。
▸ 文案走 i18n 字典 `cmp.*`（100 键 × 8 语）。
▸ 页内语言切换 = **整页 URL 跳转**（`/compare/uptimerobot` ↔ `/de/compare/uptimerobot`），保证 URL 语言与内容语言一致。
▸ 服务端另注入 `window.__I18N_PRELOAD__`（`cmp.*`/`nav.*`/`footer.*` 子集）供前端复用，避免二次 fetch。

### 8.2 内容页：免费检查器与 B1 指南（D43 / D45，2026-10-24）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/llms-txt-checker` | 免费 llms.txt 检查器（`public/llms-txt-checker.html`，D43） |
| GET | `/llms-txt-checker/`、`/llms-txt-checker.html` | **301** → `/llms-txt-checker` |
| GET | `/blog` | 指南索引（`public/blog.html`） |
| GET | `/blog/`、`/blog.html` | **301** → `/blog` |
| GET | `/blog/what-is-llms-txt` | 指南（`public/blog/what-is-llms-txt.html`） |
| GET | `/blog/ai-crawlers-list` | 指南（`public/blog/ai-crawlers-list.html`） |
| GET | `/blog/block-ai-crawlers` | 指南（`public/blog/block-ai-crawlers.html`） |
| GET | `/blog/robots-txt-guide` | 指南（B2，`public/blog/robots-txt-guide.html`） |
| GET | `/blog/schema-validation-errors` | 指南（B2，`public/blog/schema-validation-errors.html`） |
| GET | `/blog/xml-sitemap-guide` | 指南（B2，`public/blog/xml-sitemap-guide.html`） |
| GET | `/blog/canonical-tag-guide` | 指南（B2，`public/blog/canonical-tag-guide.html`） |
| GET | `/blog/json-ld-structured-data` | 指南（B2，`public/blog/json-ld-structured-data.html`） |
| GET | `/blog/<slug>/`、`/blog/<slug>.html` | **301** → `/blog/<slug>`（仅上述八条白名单） |
| GET | `/ai-readability` | 定位页（`public/ai-readability.html`） |
| GET | `/ai-readability/`、`/ai-readability.html` | **301** → `/ai-readability` |
| GET | `/compare` | 对比页索引（2026-12-01 新增，`public/compare.html`，英文单语，列出四张对比页） |
| GET | `/compare/` | **301** → `/compare` |
| GET | `/compare.html` | 直接 200（canonical 指向 `/compare`） |
| GET | `/compare/uptime-kuma` | Pingory vs Uptime Kuma 对比页（2026-12-01 新增，`public/compare-uptime-kuma.html`，英文单语静态页；**不进** `CMP_PAGES` 的 8 语流水线——草稿仅英文，不注册 7 语变体以免 404） |
| GET | `/vs/uptime-kuma`、`/compare-uptime-kuma.html`、`/compare/uptime-kuma/` | **301** → `/compare/uptime-kuma` |
| GET | `/docs` | 自托管文档页（2026-12-01 起 `public/docs.html` 真页面 200；此前 301 到 GitHub README） |
| GET | `/docs/` | **301** → `/docs` |
| GET | `/docs.html` | 直接 200（canonical 指向 `/docs`，沿用全站 .html 双胞胎策略） |
| GET | `/about` | 介绍页（2026-12-01 新增，`public/about.html`） |
| GET | `/about/` | **301** → `/about` |
| GET | `/about.html` | 直接 200（canonical 指向 `/about`） |

▸ **白名单映射**：`src/cf-worker/pages.js` 的 `BLOG_PAGES` 与 `server.js` 同名常量逐条对应，不用动态 `:slug` 读任意文件；Worker 侧未匹配的 `/blog/*` 显式 `c.notFound()`（404），自托管侧落到 `express.static` 的 404，两条路径都不会把未知 slug 兜成 200。
▸ **`run_worker_first`**：`wrangler.jsonc` 增加 `/blog`、`/blog/*`、`/ai-readability`、`/ai-readability.html`，否则静态层会抢先处理 `/blog.html` 的别名请求。
▸ **回归**：`node tools/test-blog-pages.mjs`（本地静态 643 条）与 `node tools/test-blog-pages.mjs --url https://pingory.com`（部署后线上断言，含 301、404 与内容页响应头）。

### 8.3 法律页/认证页的无扩展名路由与统一 404（P1-5 / P1-9，2026-11-26）

`html_handling: "none"` 不做扩展名补全，导致 `/privacy`、`/terms`、`/refund`、`/signin`、`/signup` 这类无扩展名请求在静态层直接 404。Worker 侧新增 `FLAT_PAGES` 映射（`src/cf-worker/pages.js`）：

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/privacy`、`/terms`、`/refund` | 200，直出同名 `.html`；canonical 指向无扩展名版本 |
| GET | `/signin`、`/signup`、`/reset-password` | 200，同上；两页带 `noindex, follow` |
| GET | `/privacy/`、`/terms/`、`/refund/`、`/signin/`、`/signup/`、`/reset-password/` | **301** → 无扩展名版本 |
| GET | `/index.html` | **301** → `/`（站内无指向它的内链） |
| GET | `/pricing`、`/pricing/` | **301** → `/#plans`（方案区锚点，无独立定价页） |
| GET | `/docs`、`/docs/` | **301** → `https://github.com/martincaoyi/pingory#readme`（自托管文档唯一来源） |
| GET | `/status/<slug>` | 200，向 `status.html` 的 `<!--STATUS_HEAD-->` 注入该 slug 的 canonical 与 `og:url`；**slug 不合 `^[A-Za-z0-9_-]{1,64}$` ⇒ 404**（v3.6；此前 Worker 返模板壳 200、Express 一律 200，均为软 404）。**canonical 域名来源两路径有意不同**（v3.7）：托管侧硬编码 `https://pingory.com`（唯一规范域），自托管侧取 `req.protocol + req.get('host')`——自托管实例跑在自己的域名上，写死会把 SEO 信号指向别人的站 |
| GET | `/status/<slug>/` | **301** → `/status/<slug>`（v3.3 Worker / v3.6 Express 同构；此前落到静态兜底变 404） |
| GET | `/status.html` | 200，注入 `<meta name="robots" content="noindex, follow">`（v3.3 Worker / v3.7 Express 同构；裸壳是模板，slug 页才可索引） |
| GET | `/admin.html` | 未带合法签名会话 Cookie → **302** `/signin`（v3.3 门禁；只验签名不查库，数据仍由 `/api/admin/*` 鉴权） |
| 任意 | 未匹配路径 | **404** + `public/404.html`；`/api/*` 仍返回 `{"error":"not_found"}` |

▸ **`.html` 双胞胎（v3.4）**：`/privacy.html`、`/terms.html`、`/refund.html`、`/signin.html`、`/signup.html`、`/reset-password.html` 也由 Worker 接管（`FLAT_PAGES` 循环同时注册 asset 路径，`run_worker_first` 同步列出），返回 200 + 内容页 CSP/缓存头。此前它们由静态层直出，是**全站唯一一类一个安全头都没有**的页面。仍保持 200 不 301。
▸ **取舍（有意为之）**：`.html` 版本保留 200，不做 301。站内共 86 处内链仍指向 `.html`（signup 21、signin 19、refund 16、terms 15、privacy 15），全量改链的回归风险高于收益；改由各页 `<link rel="canonical">` 指认无扩展名版本，重复内容交给搜索引擎合并。
▸ **`run_worker_first`**：`wrangler.jsonc` 显式加入上述无扩展名路径（含尾斜杠变体），否则请求根本进不到 Worker。
▸ **验收**：`curl -o /dev/null -w "%{http_code}"` 逐个打点；`/pricing` 与 `/docs` 必须是 301 且 `Location` 正确；未知路径必须是 404 且 body 含 `404`。

---

## 9. G7–G11 新增端点

### 9.1 状态页增强（G7，Pro）
- **PATCH /api/me/status-page**：扩展字段 `{ customDomain, whiteLabel, password, title }`（Pro 专属；`password` 留空=取消私有；`title` 留空=清除自定义标题）。
- **GET /api/status/:slug**：返回 `{ title, whiteLabel, monitors[], incidents[] }`；`title` = 状态页展示名，回退链 `status_page_title → users.name → null`（前端回退通用文案）。**⚠️ 不返回 email**——状态页是公开页面，回退到邮箱会把用户邮箱印在公开页面上（P1-5 修复）；`monitors[].spark` 为近 30 日每日降采样；`incidents` 为近 30 日 down/up 事件（供状态页横幅/可用率/sparkline/事故时间线）。私有页未解锁返回 `401 {needsPassword:true,whiteLabel}`。
- **GET /api/status-page**：按 `Host` 解析自定义域名状态页（同上结构）。
- **POST /api/status/:slug/unlock** / **POST /api/status-page/unlock**：私有页密码解锁，成功写 capability cookie。
- **POST /api/status/:slug/subscribe** / **POST /api/status-page/subscribe**：公开订阅（入库 `status_subscribers`，事件时邮件通知）。slug 不存在 → **404** `{ error: "status_page_not_found" }`（v1.9 起错误码化，此前返回裸中文串）。
- **GET /api/me/subscribers** / **DELETE /api/me/subscribers/:id**：订阅者管理（需登录且为页主）。

### 9.2 维护窗口（G8，Pro）
- **GET /api/maintenance-windows**、**POST /api/maintenance-windows**（`{title,monitorIds:'all'|[],startAt,endAt}`）、**DELETE /api/maintenance-windows/:id**。窗口覆盖的监控 down 时不派发告警（仍记录事件）。

### 9.3 团队 + Account API（G9，Pro）
- **POST /api/team**（`{name}`）创建团队；**POST /api/team/invite**（`{email}`）发送邀请（**2026-11-18 起为待确认制**：仅写 `team_invites(pending)` 并发邀请邮件，不改动对方任何归属，返回 `result: "pending" | "already"`）。**防枚举（2026-11-18）**：对「邮箱未注册 / 已在别的团队」与正常邀请同样返回 `pending` 并发信——错误文案区分会暴露任意邮箱的注册状态；未注册者注册同邮箱后即可接受，已在别队者在 accept 时被 SQL 拒绝；**GET /api/team** 查看成员与共享监控；**POST /api/team/leave** 退出（owner 退出时自动转让给最早加入的成员；团队只剩自己则解散）。
- **团队邀请（待确认流程）**：`GET /api/team/invites` 列出当前登录邮箱收到的待处理邀请；`POST /api/team/invites/:id/accept` 接受（**此时**才迁移 `users.team_id` 与其本人监控的 `team_id`）；`POST /api/team/invites/:id/decline` 拒绝。邀请 7 天过期，且只能由被邀请邮箱本人操作（SQL 层强校验，改请求参数无法绕过）。
- **POST /api/account/apikey**（`{regenerate?}`）生成/重置 API Key；**GET /api/account/apikey** 查看。
- **Account API（Bearer 鉴权）**：`GET /api/v1/monitors`（含团队共享）、`POST /api/v1/monitors`（`{url,name,type,interval,config,channels,statusPublic}`；`interval` 与 Web 端同受生效下限约束——低于下限返回 `plan_min_interval` / `plan_min_interval_hosted`，不会静默接受；**2026-11-18 起与 Web 端同等校验**：套餐监控数上限、未验证邮箱 cap=3、`normalizeTarget` + SSRF 守卫、渠道按套餐过滤）、`GET|DELETE /api/v1/monitors/:id`（归属按「本人 / 同团队」显式判定，`null === null` 不再放行）。

### 9.4 i18n（G10）
- 语言包：`GET /i18n/:lang.json`（en/es/pt/de/fr/ja/ko）；前端 `index.html` 含语言切换器，核心文案经 `data-i18n` 应用。

### 9.5 用户行为事件（G-EVENTS）
内部无 cookie 埋点，关键业务操作后端自动写入 `user_events`，供 admin 判断注册用户是否真正使用 SaaS。

- 记录事件：`user_signup` / `user_login` / `email_verified` / `monitor_create` / `monitor_update` / `monitor_delete` / `monitor_import` / `plan_upgrade` / `plan_downgrade` / `status_page_update` / `subscriber_add` / `subscriber_remove` / `maintenance_create` / `maintenance_delete` / `team_create` / `team_invite` / `team_leave` / `api_key_view` / `api_key_regenerate` / `feedback_submit` / `admin_set_plan` / `admin_set_role` / `admin_ban_user` / `admin_delete_user` / `admin_set_quota`。
- 表结构：`user_events(id, user_id, event_type, metadata JSON, ip, user_agent, created_at)`。
- 聚合查询：`getUserEventSummary(days)` 近 N 天按事件类型计数 + 去重活跃用户数；`getUserActivityRanking({days,limit})` 按用户聚合（事件数降序）挑高频用户；`getDormantUsers({sinceDays,limit})` 挑注册后无动作 / 长时间未活跃用户（用于召回）。对应 admin 端点 `/api/admin/user-events/ranking`。

---

## 10. 启动与运行契约（P1-14 启动健壮性，2026-09-22）

> 本节**不涉及任何 API 路由的增删改** —— 第 1–9 节的端点、参数与错误码全部照旧。这里记录的是「进程如何启动」的对外行为契约，供运维对照 `fly logs` 判断状态。

### 10.1 启动失败不再导致进程退出

▸ **旧行为（故障）**：`server.js` 的启动块是无 `.catch()` 的立即执行异步函数，`src/db.js` 的 `initDb()` 无重试 ⇒ 启动瞬间数据库抖动 = unhandled rejection = 进程 `exit_code=1` 秒退（Fly 表现为 `start → exit_code=1 → restart → stopped`）。
▸ **现行为**
  ▸ `initDb()` 内部按指数退避重试（`2s / 4s / 8s / 16s / 32s`，共 5 次）；
  ▸ 仍失败则由 `server.js` 的 `bootWithRetry()` 每 **15s** 重试整条启动链，**进程保持存活**；
  ▸ 初始化成功后才执行 `app.listen(PORT)`。
▸ **运维含义**：数据库长时间不可用时，进程存活但**尚未监听端口**（`/health` 不可达）；恢复后自动完成监听，**无需人工 `fly machine restart`**。
▸ **`GET /health`**：响应结构为 `{ ok, ts, region, payment{provider,creem_ready}, last_check_at? }`（`payment` v2.8 新增；`last_check_at` v2.7 新增，DB 异常时缺省）。

### 10.2 幂等保证（重试安全）

启动链可能被重复执行，以下副作用均有守卫，不会因重试叠加：轮询定时器（`pollingStarted`）、HTTP 监听（`httpListening`，仅 `listen` 成功回调后置位）、月度报告定时器（`monthlyReportTimer`）、保活定时器（`src/db.js` 的 `keepAliveTimer`）；`initDb()` 的 DDL 全部为 `IF NOT EXISTS` 幂等语句。

