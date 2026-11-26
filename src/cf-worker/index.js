// Pingory Worker 入口 —— Fly → Cloudflare 迁移（ADR-0001）
// 注意：目录名 cf-worker 是为避免与既有多区域探针服务 src/worker.js 混淆。
//
// 结构：
//   env.js      环境变量桥 + Hyperdrive 注入（业务模块读 process.env 零改动）
//   session.js  DB-backed 会话中间件（复用 connect-pg-simple 的 session 表）
//   util.js     错误码 / 限流 / 共享辅助（与 server.js 逐语义对齐）
//   pages.js    动态页面路由（/ 、/compare/* ×12 、/status/:slug 、/llms-txt-checker）
//   public-ai.js 公开 AI Readability 检查端点（GET /api/public/ai-check，落库限流）
//   api.js      全部 /api/* 端点 + /health + /api 404 兜底
//   cron.js     scheduled：leader 租约 + 到期检查 + 保留清理 + 月报
//
// 路由次序与 server.js 对齐：安全头 → 动态页面路由 → session(/api) → API 路由 →
// /api 404 兜底 → ASSETS 静态兜底（对应 express.static）。
//
// ⚠️ 部署注意（wrangler.jsonc 由 owner 维护，本文件不改动它）：
//   Workers Assets 默认「先静态后 Worker」——与 ASSETS 同路径的请求不会进 Worker。
//   要让 / 、/api/* 、/status/* 、/compare/* 由本 Worker 接管，wrangler.jsonc 的
//   assets 段需要加 "run_worker_first": ["/", "/api/*", "/status/*", "/compare/*", "/vs/*", "/health",
//   "/llms-txt-checker", "/llms-txt-checker.html"]
//   （或等效的 true）。未配置前，静态可直出的资源照常由 Assets 服务，行为兼容，
//   但根路径自定义域名状态页与 compare 别名 301 会被静态层抢先。
import { Hono } from 'hono';
import { setupDb } from './env.js';
import { sessionMiddleware, sessionCookiePresent } from './session.js';
import { jsonBodyParser, assetCopy } from './util.js';
import { registerApiRoutes } from './api.js';
import { registerPageRoutes } from './pages.js';
import { registerPublicAiRoutes } from './public-ai.js';
import { runCron } from './cron.js';
import { flushBackgroundTasks } from '../events.js';

const app = new Hono();

// ===== 基础安全响应头（G-SEC，与 server.js 逐字节一致）=====
// 🔴 2026-11-26：改为「响应生成后再写」。此前用 c.header() 预约头，但页面路由大量
// 直接 `return new Response(...)` / `c.env.ASSETS.fetch(...)`，Hono 会原样返回该 Response，
// 预约头全部丢失 ⇒ 首页、/status/:slug、静态兜底实际一个安全头都没有（线上实测首页无 CSP）。
// 现在统一在 next() 之后写到 c.res.headers；已存在的同名头不覆盖（内容页有更紧的策略）。
const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'X-XSS-Protection': '1; mode=block',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=()',
  // P0-1：去掉 Paddle sandbox CDN 与 Creem test-api 源。
  // 托管侧已不下发 sandbox 凭据，CSP 继续放行这些源等于给「误启用测试环境」留后门。
  // 保留 cdn.paddle.com / *.paddle.com（Paddle 若切回 live 仍可用）与 api.creem.io。
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com https://cdn.paddle.com https://api.creem.io; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' https://cloudflareinsights.com https://cdn.paddle.com https://api.creem.io; frame-src https://*.paddle.com https://checkout.creem.io;",
};
app.use('*', async (c, next) => {
  await next();
  try {
    const h = c.res && c.res.headers;
    if (!h) return;
    for (const [k, v] of Object.entries(BASE_HEADERS)) if (!h.has(k)) h.set(k, v);
  } catch (e) {
    // 🔴 这里的 catch 不是「容错装饰」，是必须的：ASSETS 绑定返回的 Response 头在运行时是
    // immutable，h.set() 会抛 TypeError。若不接住，整页变 500（/privacy.html 就是这么坏的）。
    // 接住后最坏情况是「这一个响应少几个安全头」，而不是「页面打不开」。
    console.error('[headers] 安全头写入失败（响应头不可变？）:', e && e.message);
  }
});

// 动态页面路由（先于 API/静态，与 server.js 中段路由次序一致）
registerPageRoutes(app);

// 后台壳页面门禁（2026-11-26）：/admin.html 是 48KB 的完整后台壳（用户管理、改套餐、
// 冒充登录、封禁的入口都在里面），此前对任何访客返回 200——robots.txt 的 Disallow
// 只是「请勿收录」，不是访问控制。这里要求带合法签名的会话 Cookie，否则 302 /signin。
// 边界说明：只验签名不查库（省一次 DB 往返，且静态壳里没有数据）；真正的数据仍由
// /api/admin/* 服务端鉴权。因此这是「不给匿名者 200」，不是完整的授权层。
app.get('/admin.html', (c) => {
  if (!sessionCookiePresent(c)) return c.redirect('/signin', 302);
  // 必须复制成可变头响应：ASSETS 原始响应的 headers immutable，套安全头会抛错 →
  // 已登录管理员反而打不开后台壳（与 /privacy.html 500 同一个坑）。
  return assetCopy(c, '/admin.html');
});

// 公开 AI Readability 检查端点（D43）。必须早于 registerApiRoutes：
// api.js 末尾的 app.all('/api/*', 404) 会吞掉之后注册的任何 /api/* 路由。
registerPublicAiRoutes(app);

// 会话中间件仅挂 /api/*（express-session 全局挂载，但静态请求经 Assets 兜底后本就不进 Worker；
// 仅挂 /api/* 还省掉了静态路径上的无谓会话查询）
app.use('/api/*', sessionMiddleware());

// JSON body 解析（对应 server.js 的 express.json()）：所有 POST/PATCH/PUT/DELETE 的
// c.get('body') / c.get('rawBody')（webhook 验签用）都由它提供。漏挂 = 带 body 的端点全空。
app.use('/api/*', jsonBodyParser);

// 全部 API 端点 + /health + /api 404 兜底
registerApiRoutes(app);

// 全局错误处理（P0-2 对齐：完整堆栈 + 瞬时故障 503 / 其余 500，响应体 {error, ep}）
app.onError((err, c) => {
  console.error(`[error] ${c.req.method} ${new URL(c.req.url).pathname} ::`, err && err.stack ? err.stack : err);
  const msg = String((err && err.message) || err || '');
  const transient = /timeout|Connection terminated|ECONNRESET|EPIPE|ECONNREFUSED|EAUTHTIMEOUT|ECIRCUITBREAKER/i.test(msg);
  return c.json({ error: 'server_error', ep: {} }, transient ? 503 : 500);
});

// P1-9：统一 404。此前未知路径落到 static 兜底，ASSETS 给的是无 HTML、无导航的空白响应
// （例如 /status/demo/ 和 /privacy 这类尾斜杠或旧链接），访问者看到白屏。API 路径仍回 JSON。
async function serveNotFound(c) {
  const path = new URL(c.req.url).pathname;
  if (path.startsWith('/api/')) return c.json({ error: 'not_found' }, 404);
  const page = await c.env.ASSETS.fetch(new URL('/404.html', c.req.url));
  if (!page.ok) return c.text('Not Found', 404);
  return new Response(page.body, { status: 404, headers: page.headers });
}
app.notFound(serveNotFound);

// 静态资源兜底（对应 express.static('public')）——必须注册在所有动态路由之后。
// 2026-11-26：改为「按路径取资源 + 复制成可变头 Response」，不再原样 return ASSETS 响应
// （原写法使 /privacy.html 被安全头中间件 set 时抛错变 500，见 util.js copyRes 注释）。
app.all('*', async (c) => {
  const res = await assetCopy(c, new URL(c.req.url).pathname);
  return res.status === 404 ? serveNotFound(c) : res;
});

export default {
  async fetch(request, env, ctx) {
    // 环境变量桥 + Hyperdrive 连接注入（幂等；业务模块按 process.env 零改动复用）
    setupDb(env);
    const res = await app.fetch(request, env, ctx);
    // 确保「发后即忘」的行为埋点（recordUserEvent）在 isolate 冻结前落库（见 events.js 顶部说明）
    await flushBackgroundTasks().catch(() => {});
    return res;
  },

  // Cron：每分钟检查循环（leader 租约防重叠）+ 每小时保留清理 + 每月 1 号月报
  async scheduled(event, env, ctx) {
    setupDb(env);
    ctx.waitUntil(runCron().catch((e) => {
      console.error('[cron] 周期异常（不中断，下一轮继续）:', e && e.message);
    }));
  },
};
