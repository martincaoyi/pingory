#!/usr/bin/env node
/**
 * check-billing-ledger.cjs —— 付费链路只读体检（Creem → webhook → 账本）
 *
 * 为什么需要它：计费修正（2026-11-26，D51）改的是「webhook 从哪个字段取金额」。
 * 这个改动**只有真实付款才能验收**，而且失败时是静默的——
 *   · 金额取错 ⇒ billing_events.amount_cents 写 0（页面、日志都不报错）
 *   · 用户没匹配上 ⇒ 套餐不升、账本不写（webhook 仍可能返回 200）
 *   · 幂等键错 ⇒ 续费被 ON CONFLICT 吞掉（只记第一笔）
 * 所以每发生一笔真实付款，跑一次这个脚本就能判定链路是否通。
 *
 * 用法：
 *   node tools/check-billing-ledger.cjs            # 人类可读
 *   node tools/check-billing-ledger.cjs --json     # 机器可读（CI / 自动化用）
 *   node tools/check-billing-ledger.cjs --recent 30
 *
 * 退出码：
 *   0 = 没有发现异常
 *   1 = 有疑点（见「判定」段落，逐条列出）
 *   2 = 连不上库 / 查询失败
 *
 * 🔴 只读：本脚本只执行 SELECT。不写库、不改数据、不发请求。
 *    读的是 .env 里的 DATABASE_URL（生产库 Session Pooler）。
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

// Creem live 产品价（与 src/plans.js 对应）：单位＝分。
// $4 Starter / $40 Starter 年 / $6 Pro / $60 Pro 年
const EXPECTED_AMOUNTS = {
  'starter:monthly': 400,
  'starter:yearly': 4000,
  'pro:monthly': 600,
  'pro:yearly': 6000,
};

function loadEnv() {
  const out = Object.assign({}, process.env);
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    if (out[m[1]] !== undefined) continue; // 真实环境变量优先
    out[m[1]] = m[2].replace(/^["']|["']$/g, '').trim();
  }
  return out;
}

function maskEmail(e) {
  const s = String(e || '');
  const at = s.indexOf('@');
  if (at < 1) return '(unknown)';
  const name = s.slice(0, at);
  const domain = s.slice(at + 1);
  const head = name.slice(0, Math.min(2, name.length));
  return head + '***@' + domain;
}

function connSummary(url) {
  try {
    const u = new URL(url);
    return { host: u.hostname, port: u.port || '(default)', db: (u.pathname || '/').slice(1), user: (u.username || '').replace(/\.(.+)$/, '.<ref>') };
  } catch {
    return { host: '(unparsable)' };
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const asJson = argv.includes('--json');
  const recentIdx = argv.indexOf('--recent');
  const recentLimit = recentIdx >= 0 ? Math.max(1, parseInt(argv[recentIdx + 1], 10) || 10) : 10;

  const env = loadEnv();
  const conn = env.DATABASE_URL;
  if (!conn) {
    console.error('缺少 DATABASE_URL（.env 或环境变量）');
    process.exit(2);
  }

  let pg;
  try {
    pg = require('pg');
  } catch {
    console.error('缺少依赖 pg，请先 npm install');
    process.exit(2);
  }

  const pool = new pg.Pool({
    connectionString: conn,
    ssl: { rejectUnauthorized: false }, // Session Pooler 必须；pg v8 不接受 URL 里的 sslmode=require
    max: 1,
    connectionTimeoutMillis: 15000,
  });

  const result = {
    time: new Date().toISOString(),
    conn: connSummary(conn),
    users: null,
    paidUsers: [],
    ledger: { total: 0, byType: [], recent: [] },
    findings: [],
    ok: true,
  };

  try {
    // ---- 1. 用户面 ----
    const u = await pool.query(`
      SELECT count(*)::int                                                      AS total,
             count(*) FILTER (WHERE plan <> 'free')::int                        AS paid,
             count(*) FILTER (WHERE paddle_customer_id IS NOT NULL)::int        AS with_customer,
             count(*) FILTER (WHERE paddle_subscription_id IS NOT NULL)::int    AS with_subscription
      FROM users
    `);
    result.users = u.rows[0];

    const pu = await pool.query(`
      SELECT email, plan, created_at,
             (paddle_customer_id     IS NOT NULL) AS has_customer,
             (paddle_subscription_id IS NOT NULL) AS has_subscription
      FROM users
      WHERE plan <> 'free'
      ORDER BY created_at DESC
      LIMIT 20
    `);
    result.paidUsers = pu.rows.map((r) => ({
      email: maskEmail(r.email),
      plan: r.plan,
      created_at: r.created_at,
      has_customer: r.has_customer,
      has_subscription: r.has_subscription,
    }));

    // ---- 2. 账本面（billing_events 的时间列是 ts，不是 created_at）----
    const lt = await pool.query('SELECT count(*)::int AS n FROM billing_events');
    result.ledger.total = lt.rows[0].n;

    const bt = await pool.query(`
      SELECT provider, event_type, count(*)::int AS n,
             min(amount_cents) AS min_amount, max(amount_cents) AS max_amount,
             min(ts) AS first_at, max(ts) AS last_at
      FROM billing_events
      GROUP BY provider, event_type
      ORDER BY provider, event_type
    `);
    result.ledger.byType = bt.rows;

    const rc = await pool.query(`
      SELECT provider, event_type, plan, billing_cycle, amount_cents, currency,
             provider_event_id, ts
      FROM billing_events
      ORDER BY ts DESC
      LIMIT $1
    `, [recentLimit]);
    result.ledger.recent = rc.rows;

    const zero = await pool.query(`
      SELECT count(*)::int AS n FROM billing_events
      WHERE provider = 'creem' AND amount_cents = 0 AND event_type = 'subscription_active'
    `);
    const zeroActive = zero.rows[0].n;

    // ---- 3. 判定 ----
    const findings = [];
    if (result.users.paid > 0 && result.ledger.total === 0) {
      findings.push({
        level: 'high',
        code: 'paid_but_no_ledger',
        msg: `有 ${result.users.paid} 个付费用户，但 billing_events 一行都没有 ⇒ webhook 很可能从未成功落库（或套餐是人工改的）。`,
        hint: '去 Creem 后台 → Webhooks 看投递记录有没有 200；再确认 CREEM_WEBHOOK_SECRET 与线上一致。',
      });
    }
    if (result.users.paid > 0 && result.users.with_customer === 0) {
      findings.push({
        level: 'high',
        code: 'paid_but_no_provider_id',
        msg: '有付费用户，但没有任何用户带 paddle_customer_id ⇒ grant() 从未写过这一列，付款不是经我方 webhook 落的。',
        hint: '说明该套餐不是通过 /api/creem/checkout 流程开通的（或开通时代码还没有这一列）。',
      });
    }
    if (zeroActive > 0) {
      findings.push({
        level: 'high',
        code: 'zero_amount_rows',
        msg: `有 ${zeroActive} 条 subscription_active 账本行金额为 0 ⇒ 金额字段没取到（这正是 2026-11-26 修掉的那个 bug 的特征）。`,
        hint: '若这批行的时间晚于修复上线时间，说明修复没生效，需查 payload 是否把金额放在别的字段。',
      });
    }
    for (const r of result.ledger.recent) {
      const key = `${r.plan || '?'}:${r.billing_cycle || 'monthly'}`;
      const expect = EXPECTED_AMOUNTS[key];
      if (expect !== undefined && Number(r.amount_cents) !== expect) {
        findings.push({
          level: 'medium',
          code: 'amount_mismatch',
          msg: `账本金额与产品价不符：${key} 期望 ${expect} 分，实际 ${r.amount_cents}（事件 ${r.provider_event_id || 'n/a'}）。`,
          hint: '查该事件原始 payload 的 last_transaction.amount；单位或折扣可能导致差异，需人工判读。',
        });
      }
    }
    result.findings = findings;
    result.ok = findings.length === 0;
  } catch (e) {
    result.ok = false;
    result.error = e && e.message;
    await pool.end().catch(() => {});
    if (asJson) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.error('查询失败：' + (e && e.message));
      console.error('连接信息：' + JSON.stringify(result.conn));
    }
    process.exit(2);
  }

  await pool.end().catch(() => {});

  // ---- 4. 输出 ----
  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const L = [];
    L.push('付费链路只读体检 · ' + result.time);
    L.push('库：' + result.conn.host + ':' + result.conn.port + '/' + result.conn.db + '（只读 SELECT）');
    L.push('');
    L.push('用户：共 ' + result.users.total + ' · 非 free ' + result.users.paid
      + ' · 带 customer id ' + result.users.with_customer
      + ' · 带 subscription id ' + result.users.with_subscription);
    for (const p of result.paidUsers) {
      L.push('  ▸ ' + p.email + '  plan=' + p.plan
        + '  customer=' + (p.has_customer ? 'yes' : 'NO')
        + '  subscription=' + (p.has_subscription ? 'yes' : 'NO')
        + '  since=' + new Date(p.created_at).toISOString().slice(0, 10));
    }
    L.push('');
    L.push('账本：共 ' + result.ledger.total + ' 行');
    for (const t of result.ledger.byType) {
      L.push('  ▸ ' + t.provider + '/' + t.event_type + ' ×' + t.n
        + '  amount ' + t.min_amount + '–' + t.max_amount
        + '  ' + new Date(t.first_at).toISOString().slice(0, 10)
        + ' → ' + new Date(t.last_at).toISOString().slice(0, 10));
    }
    if (result.ledger.recent.length) {
      L.push('');
      L.push('最近 ' + result.ledger.recent.length + ' 条：');
      for (const r of result.ledger.recent) {
        L.push('  ▸ ' + new Date(r.ts).toISOString().replace('T', ' ').slice(0, 19)
          + '  ' + r.event_type + '  plan=' + (r.plan || '-')
          + '  ' + r.billing_cycle + '  ' + r.amount_cents + ' ' + r.currency
          + '  evt=' + (r.provider_event_id || '-'));
      }
    }
    L.push('');
    if (result.ok) {
      L.push('判定：未发现异常。');
    } else {
      L.push('判定：' + result.findings.length + ' 项疑点');
      for (const f of result.findings) {
        L.push('  [' + f.level + '] ' + f.code + ' — ' + f.msg);
        if (f.hint) L.push('         ↳ ' + f.hint);
      }
    }
    L.push('');
    L.push('参考价（分）：starter 400/4000 · pro 600/6000（月/年）');
    console.log(L.join('\n'));
  }

  process.exit(result.ok ? 0 : 1);
}

main().catch((e) => {
  console.error('未预期错误：' + (e && e.stack ? e.stack : e));
  process.exit(2);
});
