// cf-worker 页面路由（动态渲染类，必须在 ASSETS 静态兜底之前接管）：
//   · GET /                     自定义域名命中状态页 → status.html；否则回落静态首页
//   · GET /compare/{slug}       SEO 对比页（英文规范地址）
//   · GET /{lang}/compare/{slug} 7 语变体（zh/es/pt/de/fr/ja/ko）
//   · GET /vs/{slug}            301 → /compare/{slug}
//   · GET /compare-{slug}.html  301 → /compare/{slug}
//   · GET /status/:slug         公开状态页 HTML（status.html）
//   · GET /blog                 内容索引（blog.html）
//   · GET /blog/{slug}          B1 指南白名单（未匹配 → 404）
//   · GET /ai-readability       定位页（ai-readability.html）
//
// 与 server.js 的差异：模板与 i18n 字典不再读本地 fs（Workers 无文件系统），
// 改为经 env.ASSETS.fetch 读取 public/ 下的同一份文件；渲染逻辑（cmpLocalize /
// 占位符替换 / preload 注入）逐行照搬。渲染缓存按 (slug, lang) 存 isolate 内存
// （Express 版按 mtime 失效；Workers 无 mtime，部署新版本即新 isolate，缓存随之失效）。

import { getStatusPageByHost } from '../monitors.js';
import { copyRes, assetCopy } from './util.js';

const CMP_LANGS = new Set(['zh', 'es', 'pt', 'de', 'fr', 'ja', 'ko']);
const CMP_PAGES = {
  uptimerobot: { path: '/compare/uptimerobot', template: '/compare-uptimerobot.html' },
  betterstack: { path: '/compare/betterstack', template: '/compare-betterstack.html' },
  pingdom:     { path: '/compare/pingdom',     template: '/compare-pingdom.html' },
};
// B1/B2 内容集群（D45 / D47）：规范路径 → public/ 下的静态文件。显式白名单。
// P1-5（2026-11-26）：法律页与认证页此前只有 .html 形态，/privacy、/terms 等无扩展名
// 请求直接 404（html_handling:"none" 不做扩展名补全）。这里补无扩展名路由。
// 取舍：.html 版保留 200 不 301——站内 86 处内链仍指向 .html，全量改链的收益低于
// 改动风险；由各页 <link rel="canonical"> 指认无扩展名版本，重复内容交给搜索引擎合并。
const FLAT_PAGES = {
  '/privacy':        '/privacy.html',
  '/terms':          '/terms.html',
  '/refund':         '/refund.html',
  '/signin':         '/signin.html',
  '/signup':         '/signup.html',
  '/reset-password': '/reset-password.html',
};

const BLOG_PAGES = {
  '/blog/what-is-llms-txt':          '/blog/what-is-llms-txt.html',
  '/blog/ai-crawlers-list':          '/blog/ai-crawlers-list.html',
  '/blog/block-ai-crawlers':         '/blog/block-ai-crawlers.html',
  // B2（D47）：故障意图五篇。仍走白名单，新增页面必须在这里登记。
  '/blog/robots-txt-guide':          '/blog/robots-txt-guide.html',
  '/blog/schema-validation-errors':  '/blog/schema-validation-errors.html',
  '/blog/xml-sitemap-guide':         '/blog/xml-sitemap-guide.html',
  '/blog/canonical-tag-guide':       '/blog/canonical-tag-guide.html',
  '/blog/json-ld-structured-data':   '/blog/json-ld-structured-data.html',
};
// 只预载本页用到的键，避免整包拖慢首屏（与 server.js 同款正则）
const CMP_I18N_KEY = /^(cmp\.|cmpbs\.|cmppd\.|nav\.|footer\.|landing\.ctaFree$)/;

// 内容页响应头（D46）。
// 这几个页面是 public/ 下的纯静态 HTML，但 ASSETS 直出只给
// `Cache-Control: public, max-age=0, must-revalidate`——每次访问（含每个爬虫）都要
// 回源做一次验证，白等一个 RTT。内容页变更频率极低，改成浏览器缓存 10 分钟、
// 边缘 1 小时、过期后先给旧副本再后台刷新。
// 同时补上全站一直缺的安全头：这批页面零外部资源（无 CDN / 无外部字体 / 无外链 JS），
// 所以 CSP 可以收紧到 'self' —— 只对内容页生效，不影响首页、对比页、状态页。
const CONTENT_CACHE = 'public, max-age=600, stale-while-revalidate=86400';
// 2026-11-26：CSP 放行 Cloudflare Web Analytics 的 beacon。CF 会给所有经其代理的 HTML
// 注入 static.cloudflareinsights.com/beacon.min.js，旧策略 'self' 把它挡掉 ⇒ 控制台报错
// 且丢失 CF 侧流量数据。只加这一个源（script 执行 + 上报），其余仍收紧到 'self'。
const CONTENT_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com; "
  + "style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; "
  + "connect-src 'self' https://cloudflareinsights.com; frame-ancestors 'self'; base-uri 'self'; form-action 'self'";

// 静态内容页直出：不渲染、不解析模板，只转发 ASSETS 的 body 并覆盖响应头。
function serveContentAsset(c, assetPath) {
  return c.env.ASSETS.fetch(new URL(assetPath, c.req.url)).then((res) => {
    // copyRes：ASSETS 响应的头是 immutable，必须复制后才能 set（见 util.js 注释）
    const out = copyRes(res);
    out.headers.set('Cache-Control', CONTENT_CACHE);
    out.headers.set('Content-Security-Policy', CONTENT_CSP);
    out.headers.set('X-Content-Type-Options', 'nosniff');
    out.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    out.headers.set('X-Frame-Options', 'SAMEORIGIN');
    return out;
  });
}

const cmpCache = new Map();
const CMP_CACHE_MAX = 64;

// 裸 & 转义为 &amp;（已是实体的不重复转义）
function cmpEscText(v) {
  return String(v).replace(/&(?!(?:amp|lt|gt|quot|#\d+|#x[0-9a-fA-F]+|nbsp);)/g, '&amp;');
}
function cmpEscAttr(v) {
  return cmpEscText(v).replace(/"/g, '&quot;');
}
async function assetText(env, baseUrl, assetPath) {
  try {
    const res = await env.ASSETS.fetch(new URL(assetPath, baseUrl));
    if (!res || !res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}
async function cmpReadDict(env, baseUrl, lang) {
  const raw = await assetText(env, baseUrl, '/i18n/' + lang + '.json');
  if (raw == null) {
    console.error('[compare] 字典读取失败:', lang);
    return null;
  }
  try { return JSON.parse(raw); } catch (e) {
    console.error('[compare] 字典解析失败:', lang, e.message);
    return null;
  }
}
function cmpPreloadScript(lang, dict) {
  const sub = {};
  if (dict) for (const k of Object.keys(dict)) if (CMP_I18N_KEY.test(k)) sub[k] = dict[k];
  return '<script>window.__I18N_LANG__=' + JSON.stringify(lang)
    + ';window.__I18N_PRELOAD__=' + JSON.stringify(sub).replace(/</g, '\\u003c') + ';<\/script>';
}
// 服务端把 data-i18n / data-i18n-content 就地替换为目标语言文案（属性保留 → 前端切语不受影响）
function cmpLocalize(html, dict) {
  if (!dict) return html;
  html = html.replace(/<[^>]*\bdata-i18n-content="([^"]+)"[^>]*>/g, (tag, key) => {
    const v = dict[key];
    if (v == null || !/\bcontent="[^"]*"/.test(tag)) return tag;
    return tag.replace(/\bcontent="[^"]*"/, () => 'content="' + cmpEscAttr(v) + '"');
  });
  const re = /<([a-zA-Z][a-zA-Z0-9]*)\b[^>]*\bdata-i18n="([^"]+)"[^>]*>/g;
  let out = '', last = 0, m;
  while ((m = re.exec(html))) {
    const tag = m[1], key = m[2], v = dict[key];
    if (v == null) continue;
    const openEnd = m.index + m[0].length;
    const tagRe = new RegExp('<(/?)' + tag + '\\b[^>]*>', 'gi');
    tagRe.lastIndex = openEnd;
    let depth = 1, t, closeStart = -1;
    while ((t = tagRe.exec(html))) {
      if (t[1] === '/') { depth--; if (depth === 0) { closeStart = t.index; break; } } else depth++;
    }
    if (closeStart === -1) continue;
    out += html.slice(last, openEnd) + cmpEscText(v);
    last = closeStart;
    re.lastIndex = closeStart;
  }
  out += html.slice(last);
  return out;
}

async function cmpRender(env, baseUrl, slug, lang) {
  const page = CMP_PAGES[slug];
  const cacheKey = `${slug}|${lang}`;
  const cached = cmpCache.get(cacheKey);
  if (cached !== undefined) return cached;

  const html = await assetText(env, baseUrl, page.template);
  if (html == null) {
    console.error('[compare] 模板读取失败:', slug);
    return null; // 读失败不写入缓存，下次请求重试
  }
  const dict = lang === 'en' ? null : await cmpReadDict(env, baseUrl, lang);
  const localized = lang === 'en' ? html : cmpLocalize(html, dict);
  const canonical = 'https://pingory.com' + (lang === 'en' ? page.path : '/' + lang + page.path);
  const out = localized
    .replace(/__CMP_LANG__/g, lang)
    .replace(/__CMP_CANONICAL__/g, () => canonical)
    .replace('<!--CMP_I18N_PRELOAD-->', () => cmpPreloadScript(lang, dict));

  if (cmpCache.size >= CMP_CACHE_MAX) cmpCache.clear();
  cmpCache.set(cacheKey, out);
  return out;
}

export function registerPageRoutes(app) {
  // 自定义域名根路径返回状态页（G7）：需在静态兜底前拦截（与 server.js 同位置语义）
  app.get('/', async (c) => {
    const host = hostnameSafe(c);
    try {
      const page = await getStatusPageByHost(host);
      if (page) return assetCopy(c, '/status.html');
    } catch { /* 忽略，走默认首页 */ }
    // html_handling:"none" 下 ASSETS 不再做 "/"→index.html 解析，必须显式取文件（Worker 模式专属路径，
    // Fly 的 express.static 自带 index 解析不受影响）
    if (new URL(c.req.url).pathname === '/') {
      const res = await c.env.ASSETS.fetch(new URL('/index.html', c.req.url));
      // P1-8：首页原先继承 ASSETS 的 `public, max-age=0, must-revalidate`，
      // 每个访客（和每个爬虫）都要回源验一次，白付一个 RTT。首页内容只在部署时变，
      // 所以浏览器仍不缓存（max-age=0），但允许边缘缓存 1 小时并 stale-while-revalidate。
      const out = new Response(res.body, res);
      out.headers.set('Cache-Control', 'public, max-age=0, s-maxage=3600, stale-while-revalidate=86400');
      return out;
    }
    // 理论上不可达（本路由只匹配 '/'）；万一命中也必须走可变头复制，杜绝「原样透传
    // ASSETS 响应 ⇒ headers immutable ⇒ 中间件写头抛错」这一族故障（P3 根因）。
    return assetCopy(c, '/index.html');
  });

  // 三张对比页统一注册：英文规范路由 + /{lang} 变体 + 别名 301（避免重复内容，SEO）
  for (const [slug, cfg] of Object.entries(CMP_PAGES)) {
    app.get(cfg.path, async (c) => sendComparePage(c, slug, 'en'));
    app.get('/:lang' + cfg.path, async (c) => {
      const lang = String(c.req.param('lang') || '').toLowerCase();
      if (!CMP_LANGS.has(lang)) return notFoundAsset(c);
      return sendComparePage(c, slug, lang);
    });
    app.get('/vs/' + slug, (c) => c.redirect(cfg.path, 301));
    app.get('/compare-' + slug + '.html', (c) => c.redirect(cfg.path, 301));
  }

  // 裸 /status.html 只是模板壳：无 slug 时走 /api/status-page，文档与 /status/<slug> 高度重复。
  // 给它 noindex（不是 canonical —— 它本身不是一个应当被索引的地址）。
  // 注意：只拦「直接访问 /status.html」；slug 页内部是 env.ASSETS.fetch 直取模板，不经过本路由。
  app.get('/status.html', async (c) => {
    const res = await c.env.ASSETS.fetch(new URL('/status.html', c.req.url));
    if (!res.ok) return copyRes(res);   // 原样 return 会被安全头中间件 set 时抛错（头 immutable）
    const html = (await res.text()).replace('<!--STATUS_HEAD-->', '<meta name="robots" content="noindex, follow">');
    return new Response(html, { status: 200, headers: res.headers });
  });

  // 公开状态页 HTML（G5/G7，无需登录；slug 不存在也返回壳页面，由前端按数据接口渲染）
  // P1-5：每个 slug 共用同一份 status.html，不注入 canonical 的话搜索引擎看到的是一堆
  // 完全相同、且与裸 /status.html 也相同的文档。这里按 slug 注入规范化地址。
  app.get('/status/:slug', async (c) => {
    const slug = String(c.req.param('slug') || '').trim();
    const res = await c.env.ASSETS.fetch(new URL('/status.html', c.req.url));
    // 非法 slug 与 /status/:slug/ 同语义：404（此前返回无 canonical 的模板壳 200，是软 404）。
    if (!res.ok || !/^[A-Za-z0-9_-]{1,64}$/.test(slug)) return notFoundAsset(c);
    const canonical = 'https://pingory.com/status/' + slug;
    const html = (await res.text()).replace(
      '<!--STATUS_HEAD-->',
      '<link rel="canonical" href="' + canonical + '">\n'
      + '  <meta property="og:url" content="' + canonical + '">'
    );
    return new Response(html, { status: 200, headers: res.headers });
  });

  // 尾斜杠归一：/status/xxx/ 此前落到静态兜底变成 404（全站其他尾斜杠都是 301），
  // 与 /status/xxx 行为不一致，也浪费一次 404。统一 301 到无斜杠版本。
  app.get('/status/:slug/', async (c) => {
    const slug = String(c.req.param('slug') || '').trim();
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(slug)) return notFoundAsset(c);
    return c.redirect('/status/' + slug, 301);
  });

  // llms.txt 检查器（D43）——英文规范路由 + .html 301，避免重复内容。
  // 静态文件本身在 public/llms-txt-checker.html，由 ASSETS 绑定直出（不经过模板渲染）。
  app.get('/llms-txt-checker', (c) => serveContentAsset(c, '/llms-txt-checker.html'));
  app.get('/llms-txt-checker/', (c) => c.redirect('/llms-txt-checker', 301));
  app.get('/llms-txt-checker.html', (c) => c.redirect('/llms-txt-checker', 301));

  // 内容集群 B1（D45）——白名单映射，不用 /blog/:slug 动态读任意文件名。
  // 未匹配的 /blog/* 显式 404：静态兜底会把未知路径当资产请求处理，必须在这里截断。
  app.get('/blog', (c) => serveContentAsset(c, '/blog.html'));
  app.get('/blog/', (c) => c.redirect('/blog', 301));
  app.get('/blog.html', (c) => c.redirect('/blog', 301));

  for (const [path, asset] of Object.entries(BLOG_PAGES)) {
    app.get(path, (c) => serveContentAsset(c, asset));
    app.get(path + '/', (c) => c.redirect(path, 301));
    app.get(path + '.html', (c) => c.redirect(path, 301));
  }
  app.get('/blog/*', (c) => c.notFound());

  app.get('/ai-readability', (c) => serveContentAsset(c, '/ai-readability.html'));
  app.get('/ai-readability/', (c) => c.redirect('/ai-readability', 301));
  app.get('/ai-readability.html', (c) => c.redirect('/ai-readability', 301));

  // Pingory vs Uptime Kuma（2026-12-01，英文单语静态页）。草稿只有英文，不进 CMP_PAGES
  // 的 8 语流水线；别名与尾斜杠按其余对比页惯例 301 到规范 URL。
  app.get('/vs/uptime-kuma', (c) => c.redirect('/compare/uptime-kuma', 301));
  app.get('/compare-uptime-kuma.html', (c) => c.redirect('/compare/uptime-kuma', 301));
  app.get('/compare/uptime-kuma', (c) => serveContentAsset(c, '/compare-uptime-kuma.html'));
  app.get('/compare/uptime-kuma/', (c) => c.redirect('/compare/uptime-kuma', 301));

  // 2026-12-01：对比页索引（Kuma 页上线时草稿要求 /compare 存在）。/compare/* 通配
  // 不匹配裸 /compare，必须显式注册。
  app.get('/compare', (c) => serveContentAsset(c, '/compare.html'));
  app.get('/compare/', (c) => c.redirect('/compare', 301));
  app.get('/compare.html', (c) => serveContentAsset(c, '/compare.html'));

  // P1-5：法律页 / 认证页的无扩展名规范路由（.html 版保持 200，见 FLAT_PAGES 注释）
  for (const [path, asset] of Object.entries(FLAT_PAGES)) {
    app.get(path, (c) => serveContentAsset(c, asset));
    app.get(path + '/', (c) => c.redirect(path, 301));
    // 2026-11-26（GrokBot 第三轮）：.html 双胞胎此前不进 Worker，由静态层直出 ⇒
    // 全站唯一一类「一个安全头都没有」的页面。这里把 .html 也接管，给同一套
    // 内容页 CSP / 缓存 / nosniff，同时保持 200 不 301（全站决策：canonical 收口）。
    // 配套：wrangler.jsonc 的 run_worker_first 必须列出这些 .html 路径，否则报文进不来。
    app.get(asset, (c) => serveContentAsset(c, asset));
  }

  // P1-5：/index.html 与 / 是同一份内容，规范地址只能是其中一个。站内无指向
  // /index.html 的内链，直接 301 到 / 即可。
  app.get('/index.html', (c) => c.redirect('/', 301));

  // P1-5：/pricing 落到首页方案区（该区已有 id="plans"，见 index.html）。
  // 2026-12-01：/docs 不再跳转 GitHub README，改为本站真实文档页；/about 为新增介绍页。
  app.get('/pricing', (c) => c.redirect('/#plans', 301));
  app.get('/pricing/', (c) => c.redirect('/#plans', 301));
  app.get('/docs', (c) => serveContentAsset(c, '/docs.html'));
  app.get('/docs/', (c) => c.redirect('/docs', 301));
  app.get('/docs.html', (c) => serveContentAsset(c, '/docs.html'));
  app.get('/about', (c) => serveContentAsset(c, '/about.html'));
  app.get('/about/', (c) => c.redirect('/about', 301));
  app.get('/about.html', (c) => serveContentAsset(c, '/about.html'));
}

function hostnameSafe(c) {
  return (new URL(c.req.url).hostname || '').toLowerCase();
}

// 非白名单语言：交回全局 notFound（自定义 404 页，见 index.js serveNotFound）
function notFoundAsset(c) {
  return c.notFound();
}

async function sendComparePage(c, slug, lang) {
  const html = await cmpRender(c.env, c.req.url, slug, lang);
  if (html == null) return c.text('template error', 500);
  return c.html(html);
}
