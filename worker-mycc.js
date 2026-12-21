// MYCC backend for PromoSiBD. Wrapper only: every non-MYCC route is delegated
// unchanged to worker-v3.js, so existing products/app routes are not touched.
// Pricing: 365 BDT/year (1 BDT/day), 7-day trial, TrxID-only checkout,
// payment approval by Master Admin Sumon (Super Admin).
import baseWorker from './worker-v3.js';import { handlePublisherFeatures } from './publisher-features-worker.js';

const MYCC = {
  product: 'MYCC',
  priceYearly: 365,
  currency: 'BDT',
  trialDays: 7,
  approver: 'Master Admin Sumon',
  superAdmin: 'mnafsarsumon@gmail.com',
  admin: 'promosibd@gmail.com',
  // Existing Tools Bank Google client (MYCC frontend) + Worker GOOGLE_CLIENT_ID.
  googleClients: [
    '179104250244-td4272kk11f9gqdugge1tsvd8feucq7t.apps.googleusercontent.com'
  ]
};

function myccJson(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type,Authorization',
      'Cache-Control': 'no-store'
    }
  });
}
function myccRole(email) {
  email = String(email || '').toLowerCase();
  if (email === MYCC.superAdmin) return 'Super Admin';
  if (email === MYCC.admin) return 'Admin';
  return 'User';
}
async function myccEnsureTables(env) {
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS mycc_subscriptions (
      email TEXT PRIMARY KEY, name TEXT, role TEXT,
      trial_started_at TEXT, trial_ends_at TEXT, paid_until TEXT,
      status TEXT, created_at TEXT, updated_at TEXT)`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS mycc_checkouts (
      id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT,
      amount INTEGER NOT NULL, currency TEXT NOT NULL,
      trx_id TEXT NOT NULL UNIQUE, note TEXT, status TEXT NOT NULL,
      approver TEXT, decided_by TEXT, decided_at TEXT, created_at TEXT)`)
  ]);
}
async function myccVerifyGoogle(request, env) {
  const auth = request.headers.get('Authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!token) return null;
  const clients = [...MYCC.googleClients, env.GOOGLE_CLIENT_ID].filter(Boolean);
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token));
  if (!r.ok) return null;
  const p = await r.json();
  if (!clients.includes(p.aud)) return null;
  if (String(p.email_verified) !== 'true' || !p.email) return null;
  if (!p.exp || Number(p.exp) * 1000 < Date.now()) return null;
  const email = String(p.email).toLowerCase();
  return { email, name: p.name || email, picture: p.picture || '', role: myccRole(email) };
}
async function myccVerifyRecaptcha(env, token, request) {
  const secret = env.RECAPTCHA_SECRET_KEY || env.RECAPTCHA_SECRET || '';
  if (!token || String(token).length < 20) return { ok: false, configured: !!secret, verified: false };
  if (!secret) return { ok: true, configured: false, verified: false };
  const body = new URLSearchParams({ secret, response: String(token) });
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) body.set('remoteip', ip);
  const r = await fetch('https://www.google.com/recaptcha/api/siteverify', { method: 'POST', body });
  const data = await r.json().catch(() => ({}));
  return { ok: !!data.success, configured: true, verified: !!data.success };
}
function myccAccess(user, sub) {
  const now = Date.now();
  const trialActive = !!(sub && sub.trial_ends_at && new Date(sub.trial_ends_at).getTime() > now);
  const paidActive = !!(sub && sub.paid_until && new Date(sub.paid_until).getTime() > now);
  return { allowed: user.role !== 'User' || trialActive || paidActive, trialActive, paidActive };
}
async function myccGetSub(env, email) {
  return env.DB.prepare('SELECT * FROM mycc_subscriptions WHERE email=?').bind(email).first();
}
async function myccUpsertUser(env, user) {
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO mycc_subscriptions
    (email,name,role,status,created_at,updated_at) VALUES (?,?,?,?,?,?)
    ON CONFLICT(email) DO UPDATE SET name=excluded.name, role=excluded.role, updated_at=excluded.updated_at`)
    .bind(user.email, user.name, user.role, user.role === 'User' ? 'registered' : 'admin', now, now).run();
}
async function handleMycc(request, env, url) {
  if (request.method === 'OPTIONS') return myccJson({ ok: true });
  const path = url.pathname.replace(/\/+$/, '') || '/api/mycc';
  const recaptchaConfigured = !!(env.RECAPTCHA_SECRET_KEY || env.RECAPTCHA_SECRET);
  if (path === '/api/mycc' || path === '/api/mycc/health') {
    return myccJson({ ok: true, product: MYCC.product, brand: 'PromoSiBD', priceYearly: MYCC.priceYearly,
      currency: MYCC.currency, pricePerDay: 1, trialDays: MYCC.trialDays, approver: MYCC.approver,
      roles: { superAdmin: MYCC.superAdmin, admin: MYCC.admin }, recaptchaConfigured,
      endpoints: ['POST /api/mycc/trial','POST /api/mycc/checkout','GET /api/mycc/me','GET /api/mycc/approvals','POST /api/mycc/approvals/:id/decide'] });
  }
  if (!env.DB) return myccJson({ ok: false, error: 'DB binding missing' }, 500);
  await myccEnsureTables(env);
  const user = await myccVerifyGoogle(request, env);
  if (!user) return myccJson({ ok: false, error: 'Google login required or token invalid' }, 401);
  await myccUpsertUser(env, user);
  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};

  if (path === '/api/mycc/me' && request.method === 'GET') {
    const sub = await myccGetSub(env, user.email);
    return myccJson({ ok: true, user, subscription: sub, access: myccAccess(user, sub), recaptchaConfigured });
  }

  if (path === '/api/mycc/trial' && request.method === 'POST') {
    const captcha = await myccVerifyRecaptcha(env, body.recaptchaToken, request);
    if (!captcha.ok) return myccJson({ ok: false, error: 'reCAPTCHA verification failed' }, 400);
    let sub = await myccGetSub(env, user.email);
    if (!sub || !sub.trial_started_at) {
      const start = new Date();
      const end = new Date(start.getTime() + MYCC.trialDays * 86400000);
      await env.DB.prepare(`UPDATE mycc_subscriptions SET trial_started_at=?, trial_ends_at=?,
        status=CASE WHEN status='active' THEN status ELSE 'trial' END, updated_at=? WHERE email=?`)
        .bind(start.toISOString(), end.toISOString(), start.toISOString(), user.email).run();
      sub = await myccGetSub(env, user.email);
    }
    return myccJson({ ok: true, user, subscription: sub, access: myccAccess(user, sub), recaptcha: captcha });
  }

  if (path === '/api/mycc/checkout' && request.method === 'POST') {
    const captcha = await myccVerifyRecaptcha(env, body.recaptchaToken, request);
    if (!captcha.ok) return myccJson({ ok: false, error: 'reCAPTCHA verification failed' }, 400);
    const trxId = String(body.trxId || '').trim();
    if (trxId.length < 6 || trxId.length > 80) return myccJson({ ok: false, error: 'Valid TrxID required' }, 400);
    const existing = await env.DB.prepare('SELECT * FROM mycc_checkouts WHERE trx_id=?').bind(trxId).first();
    if (existing) return myccJson({ ok: false, error: 'This TrxID was already submitted', checkout: existing }, 409);
    const id = 'MYCC-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 7).toUpperCase();
    const now = new Date().toISOString();
    await env.DB.prepare(`INSERT INTO mycc_checkouts
      (id,email,name,amount,currency,trx_id,note,status,approver,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`)
      .bind(id, user.email, user.name, MYCC.priceYearly, MYCC.currency, trxId,
        String(body.note || '').slice(0, 500), 'pending', MYCC.approver, now).run();
    const checkout = await env.DB.prepare('SELECT * FROM mycc_checkouts WHERE id=?').bind(id).first();
    return myccJson({ ok: true, status: 'pending', approver: MYCC.approver, checkout, recaptcha: captcha }, 201);
  }

  if (path === '/api/mycc/approvals' && request.method === 'GET') {
    if (user.role === 'User') return myccJson({ ok: false, error: 'Admin only' }, 403);
    const rows = await env.DB.prepare(
      "SELECT * FROM mycc_checkouts ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, created_at DESC LIMIT 100").all();
    return myccJson({ ok: true, user, approver: MYCC.approver, approvals: rows.results || [] });
  }

  const decide = path.match(/^\/api\/mycc\/approvals\/([^/]+)\/decide$/);
  if (decide && request.method === 'POST') {
    if (user.email !== MYCC.superAdmin) {
      return myccJson({ ok: false, error: 'Payment approval is by Master Admin Sumon (Super Admin) only' }, 403);
    }
    const decision = String(body.decision || body.status || '').toLowerCase();
    if (!['approved','rejected'].includes(decision)) return myccJson({ ok: false, error: 'decision must be approved or rejected' }, 400);
    const id = decodeURIComponent(decide[1]);
    const checkout = await env.DB.prepare('SELECT * FROM mycc_checkouts WHERE id=?').bind(id).first();
    if (!checkout) return myccJson({ ok: false, error: 'Checkout not found' }, 404);
    if (checkout.status !== 'pending') return myccJson({ ok: false, error: 'Checkout already decided', checkout }, 409);
    const now = new Date();
    await env.DB.prepare('UPDATE mycc_checkouts SET status=?, decided_by=?, decided_at=? WHERE id=?')
      .bind(decision, user.email, now.toISOString(), id).run();
    let subscription = await myccGetSub(env, checkout.email);
    if (decision === 'approved') {
      const base = subscription && subscription.paid_until && new Date(subscription.paid_until) > now
        ? new Date(subscription.paid_until) : now;
      const paidUntil = new Date(base.getTime() + 365 * 86400000);
      await env.DB.prepare("UPDATE mycc_subscriptions SET paid_until=?, status='active', updated_at=? WHERE email=?")
        .bind(paidUntil.toISOString(), now.toISOString(), checkout.email).run();
      subscription = await myccGetSub(env, checkout.email);
    }
    const updated = await env.DB.prepare('SELECT * FROM mycc_checkouts WHERE id=?').bind(id).first();
    return myccJson({ ok: true, checkout: updated, subscription });
  }

  return myccJson({ ok: false, error: 'MYCC endpoint not found' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === '/api/mycc' || url.pathname.startsWith('/api/mycc/')) {
      try { return await handleMycc(request, env, url); }
      catch (err) { return myccJson({ ok: false, error: 'MYCC backend error', detail: String(err && err.message || err) }, 500); }
    }
    if (url.pathname.startsWith('/api/publisher')) { try { return await handlePublisherFeatures(request, env, url); } catch (err) { return myccJson({ ok: false, error: 'Publisher backend error', detail: String(err && err.message || err) }, 500); } } return baseWorker.fetch(request, env, ctx);
  }
};
