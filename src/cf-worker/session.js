// DB-backed 会话中间件（cf-worker 专属）—— express-session + connect-pg-simple 的替代实现
//
// 契约（ADR-0001 / 迁移架构规则 #3）：
//   · 复用同一张 "session" 表（sid varchar PK / sess json / expire timestamp(6)），
//     用户从 Fly 版切到 Worker 版登录态不丢；
//   · 读 connect.sid cookie → 查 session 表 → 提供 session.userId / save() / destroy()
//     同款语义（save 落库后才回包，与 server.js 注册/登录的显式 save 行为对齐）；
//   · cookie：httpOnly、sameSite=Lax、secure（托管恒 true，见 cookieSecure()）、
//     7 天有效期，名字与 express-session 默认一致（connect.sid）。
//
// 与 express-session 的兼容细节：
//   express-session 下发的 cookie 值形如 `s:<sid>.<hmac>`（s: 前缀 = 签名标记）。
//   Worker 读取时剥掉 s: 前缀与 . 后的签名，直接取 sid 查库——sid 本身是随机 128bit，
//   不依赖签名做鉴权（与迁移规则一致：签名可选）。Worker 自己签发同款格式，
//   保证两端来回切换时浏览器 cookie 均有效。
//
// 错误语义对齐：session 表查询失败时向上抛（由 Hono onError 返回 500 server_error），
// 与 express-session store 出错经全局错误中间件返回 500 的行为一致。

import crypto from 'crypto';
import { setCookie } from 'hono/cookie';
import { getPool } from '../db.js';

const COOKIE_NAME = 'connect.sid';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 与 server.js express-session maxAge 一致

// 与 cookie-signature 包同款：val + '.' + HMAC-SHA256(secret, val) 的 base64（去尾 =）
function signSid(sid) {
  const secret = process.env.SESSION_SECRET || 'dev-secret-change-me';
  return crypto.createHmac('sha256', secret).update(sid).digest('base64').replace(/=+$/, '');
}

// 🔴 P0-2（2026-11-26）：托管 Worker 只有 HTTPS 一种访问方式，会话 Cookie 必须恒带 Secure。
// 旧实现把 Secure 绑在 PADDLE_ENVIRONMENT==='live' || NODE_ENV==='production' 上：
// 线上 PAYMENT_PROVIDER=creem、PADDLE_ENVIRONMENT=sandbox，且 wrangler.jsonc 的 vars 未设 NODE_ENV
// ⇒ 两个条件都不成立 ⇒ Set-Cookie 永远缺 Secure（会话 Cookie 可在明文 HTTP 下被发送）。
// 支付通道环境与 Cookie 安全属性本就不该耦合；自托管 server.js 保留自己的环境判断，不走这里。
// localhost 被浏览器视为可信源，本地 wrangler dev 仍可正常登录。
function cookieSecure() {
  return true;
}

function parseCookie(header, name) {
  const raw = header || '';
  const m = raw.split(';').map((s) => s.trim()).find((s) => s.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}

// 's:<sid>.<sig>' → '<sid>'；裸 sid 原样返回
function stripSignature(val) {
  if (typeof val !== 'string') return null;
  let v = val;
  if (v.startsWith('s:')) v = v.slice(2);
  const dot = v.lastIndexOf('.');
  if (dot > 0) v = v.slice(0, dot);
  return v;
}

// 轻量门禁（2026-11-26）：只验「格式 + 签名」，不查库、不建会话。
// 用于静态壳页面（/admin.html）挡住匿名访客；数据接口仍由 sessionMiddleware 查库鉴权。
// 说明：已过期但签名合法的 Cookie 会通过这一关，随后 /api/* 返回 401 —— 可接受，
// 因为这一关的目的是「不给匿名者 200 + 拒绝伪造 Cookie」，不是完整授权。
export function sessionCookiePresent(c) {
  const raw = parseCookie(c.req.header('cookie'), COOKIE_NAME);
  if (!raw) return false;
  const v = raw.startsWith('s:') ? raw.slice(2) : raw;
  const dot = v.lastIndexOf('.');
  if (dot <= 0) return false;
  const sid = v.slice(0, dot);
  const sig = v.slice(dot + 1);
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(sid) || !sig) return false;
  const expect = signSid(sid);
  try {
    return crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect));
  } catch {
    return false; // 长度不等时 timingSafeEqual 抛错
  }
}

export function sessionMiddleware() {
  return async (c, next) => {
    const rawCookie = parseCookie(c.req.header('cookie'), COOKIE_NAME);
    const sid = /^[A-Za-z0-9_-]{16,128}$/.test(stripSignature(rawCookie) || '')
      ? stripSignature(rawCookie)
      : null;

    let data = {};
    let currentSid = null;
    if (sid) {
      // 与 connect-pg-simple 的读取语义一致：sid 命中且未过期才有效
      const pool = await getPool();
      const { rows } = await pool.query(
        'SELECT sess, expire FROM "session" WHERE sid = $1 AND expire > now()',
        [sid]
      );
      if (rows[0] && rows[0].sess && typeof rows[0].sess === 'object') {
        data = rows[0].sess;
        currentSid = sid;
      }
    }

    let destroyed = false;
    const sess = {
      get id() { return currentSid; },
      get userId() { return (data && data.userId) || null; },
      set userId(v) { data = { ...(data || {}), userId: v }; },
      get oauthNext() { return (data && data.oauthNext) || ''; },
      set oauthNext(v) { data = { ...(data || {}), oauthNext: v }; },
      // 显式落库后设置 cookie——路由侧 await save() 完成再回包（与 server.js 行为对齐）
      async save() {
        if (destroyed) return;
        if (!currentSid) currentSid = crypto.randomBytes(16).toString('hex');
        const expire = new Date(Date.now() + SESSION_TTL_MS);
        const pool = await getPool();
        await pool.query(
          `INSERT INTO "session" (sid, sess, expire)
           VALUES ($1, $2, $3)
           ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`,
          [currentSid, JSON.stringify(data), expire]
        );
        setCookie(c, COOKIE_NAME, `s:${currentSid}.${signSid(currentSid)}`, {
          path: '/',
          httpOnly: true,
          sameSite: 'Lax',
          secure: cookieSecure(),
          maxAge: Math.floor(SESSION_TTL_MS / 1000),
        });
      },
      async destroy() {
        if (currentSid) {
          const pool = await getPool();
          await pool.query('DELETE FROM "session" WHERE sid = $1', [currentSid]).catch(() => {});
        }
        destroyed = true;
        data = {};
        currentSid = null;
        setCookie(c, COOKIE_NAME, '', {
          path: '/',
          httpOnly: true,
          sameSite: 'Lax',
          secure: cookieSecure(),
          maxAge: 0,
        });
      },
    };

    c.set('session', sess);
    await next();
  };
}
