// Sign-in: Google OAuth restricted to the company domain (spec stage 2 item 1).
// Access is checked on every request (sessions are looked up and the user must still be active),
// so revoking a user takes effect immediately.
import crypto from 'node:crypto';
import { journal } from './db.mjs';

const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const b64u = buf => Buffer.from(buf).toString('base64url');

export function makeAuth(db, cfg, { fetchImpl = fetch } = {}) {
  const a = cfg.auth;

  function issueSession(userId) {
    const token = b64u(crypto.randomBytes(32));
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(sha(token), userId, Date.now() + a.sessionDays * 864e5, Date.now());
    return token;
  }

  function userFromRequest(req) {
    const h = req.headers.authorization || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!token) return null;
    const row = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(sha(token), Date.now());
    return row || null;
  }

  // Validates ID token claims received directly from Google's token endpoint over TLS.
  function checkClaims(c) {
    if (!c || !c.email || c.email_verified !== true) return 'email not verified';
    if (c.hd !== a.domain || !c.email.toLowerCase().endsWith('@' + a.domain)) return 'not a company account';
    if (c.aud !== a.googleClientId) return 'wrong audience';
    if (!['accounts.google.com', 'https://accounts.google.com'].includes(c.iss)) return 'wrong issuer';
    if (c.exp * 1000 < Date.now()) return 'expired';
    return null;
  }

  function upsertUser(email, name, refreshToken) {
    email = email.toLowerCase();
    const existing = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (existing) {
      if (!existing.active) return null; // revoked
      if (refreshToken) db.prepare('UPDATE users SET google_refresh = ?, name = COALESCE(name, ?) WHERE id = ?').run(refreshToken, name, existing.id);
      return existing.id;
    }
    return Number(db.prepare('INSERT INTO users (email, name, google_refresh, created_at) VALUES (?, ?, ?, ?)').run(email, name, refreshToken || null, Date.now()).lastInsertRowid);
  }

  return {
    userFromRequest, issueSession, checkClaims, upsertUser,

    startUrl(returnTo) {
      const state = b64u(crypto.randomBytes(16)), verifier = b64u(crypto.randomBytes(32));
      db.prepare('INSERT INTO oauth_states (state, verifier, return_to, created_at) VALUES (?, ?, ?, ?)').run(state, verifier, returnTo, Date.now());
      const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      u.search = new URLSearchParams({
        client_id: a.googleClientId, redirect_uri: cfg.publicUrl + '/auth/google/callback', response_type: 'code',
        scope: 'openid email profile https://www.googleapis.com/auth/calendar.freebusy',
        access_type: 'offline', prompt: 'consent', hd: a.domain, state,
        code_challenge: b64u(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256',
      });
      return u.toString();
    },

    async callback({ code, state }) {
      const st = db.prepare('DELETE FROM oauth_states WHERE state = ? RETURNING *').get(state);
      if (!st || Date.now() - st.created_at > 10 * 60e3) throw Object.assign(new Error('invalid state'), { status: 400 });
      const res = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ code, client_id: a.googleClientId, client_secret: a.googleClientSecret, redirect_uri: cfg.publicUrl + '/auth/google/callback', grant_type: 'authorization_code', code_verifier: st.verifier }),
      });
      const tok = await res.json();
      if (!res.ok || !tok.id_token) throw Object.assign(new Error('token exchange failed'), { status: 401 });
      const claims = JSON.parse(Buffer.from(tok.id_token.split('.')[1], 'base64url').toString());
      const why = checkClaims(claims);
      if (why) { journal(db, 'auth.denied', { email: claims.email, why }); throw Object.assign(new Error('Access denied: ' + why), { status: 403 }); }
      const userId = upsertUser(claims.email, claims.name, tok.refresh_token);
      if (!userId) { journal(db, 'auth.denied', { email: claims.email, why: 'revoked' }); throw Object.assign(new Error('Access revoked'), { status: 403 }); }
      journal(db, 'auth.login', { userId, email: claims.email });
      return { token: issueSession(userId), returnTo: st.return_to };
    },

    // Access token for Calendar free/busy, from the stored refresh token.
    async googleAccessToken(user) {
      if (!user.google_refresh) throw new Error('no Google refresh token');
      const res = await fetchImpl('https://oauth2.googleapis.com/token', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ refresh_token: user.google_refresh, client_id: a.googleClientId, client_secret: a.googleClientSecret, grant_type: 'refresh_token' }),
      });
      const t = await res.json();
      if (!res.ok) throw new Error('refresh failed');
      return t.access_token;
    },

    // Offboarding: revoke immediately (spec stage 3 item 6).
    revoke(email) {
      const r = db.prepare('UPDATE users SET active = 0 WHERE email = ?').run(email.toLowerCase());
      db.prepare('DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE email = ?)').run(email.toLowerCase());
      journal(db, 'auth.revoked', { email });
      return r.changes;
    },

    // One-time sign-in link, created on the server by an admin (src/cli.mjs). Single use, 30 min by default, at most 72 h.
    loginLink(email, ttlMs = 30 * 60e3) {
      email = String(email || '').toLowerCase();
      if (!email.endsWith('@' + a.domain)) throw new Error('only @' + a.domain + ' accounts');
      const code = b64u(crypto.randomBytes(24));
      db.prepare('INSERT INTO oauth_states (state, verifier, return_to, created_at) VALUES (?, ?, ?, ?)').run('link:' + sha(code), String(Date.now() + Math.min(ttlMs, 72 * 3600e3)), email, Date.now());
      return cfg.publicUrl + '/auth/link?code=' + code;
    },
    useLink(code) {
      const st = db.prepare('DELETE FROM oauth_states WHERE state = ? RETURNING *').get('link:' + sha(String(code || '')));
      if (!st || Date.now() > Number(st.verifier)) throw Object.assign(new Error('This sign-in link is invalid or expired'), { status: 403 });
      const userId = upsertUser(st.return_to, null, null);
      if (!userId) throw Object.assign(new Error('Access revoked'), { status: 403 });
      journal(db, 'auth.login', { userId, email: st.return_to, via: 'link' });
      return issueSession(userId);
    },

    logout(req) {
      const h = req.headers.authorization || '';
      if (h.startsWith('Bearer ')) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(h.slice(7)));
    },

    devLogin(email) {
      // Only for demo/mock deployments: never available once a real CRM is connected.
      if (!a.devLogin || cfg.ghl?.token) throw Object.assign(new Error('dev login disabled'), { status: 403 });
      const userId = upsertUser(email || 'justin@' + a.domain, 'Justin', null);
      return issueSession(userId);
    },
  };
}
