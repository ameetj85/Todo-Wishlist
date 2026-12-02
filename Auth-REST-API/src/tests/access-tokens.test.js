'use strict';

process.env.DATABASE_URL = 'file:./data/test.db';
process.env.SESSION_EXPIRY_HOURS = '24';
process.env.RESET_TOKEN_EXPIRY_MINUTES = '60';
process.env.BCRYPT_ROUNDS = '4';
process.env.RATE_LIMIT_GLOBAL = '100000';
process.env.RATE_LIMIT_AUTH = '100000';

const { describe, it, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { prisma } = require('../db/prisma');
const { resetDb, getUser, getResetToken } = require('./helpers');

let app;
before(() => {
  app = require('../../server');
});
beforeEach(resetDb);

function request(method, path, body, token) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, () => {
      const data = body ? JSON.stringify(body) : null;
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: server.address().port,
          method,
          path,
          headers: {
            'Content-Type': 'application/json',
            ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
        },
        (res) => {
          let raw = '';
          res.on('data', (c) => {
            raw += c;
          });
          res.on('end', () => {
            server.close();
            resolve({ status: res.statusCode, body: JSON.parse(raw || 'null') });
          });
        },
      );
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  });
}

const PASSWORD = 'TokenPass123';

async function signupAndLogin(email = 'pat-user@example.com') {
  const signup = await request('POST', '/api/auth/signup', { email, password: PASSWORD, name: 'Pat User' });
  assert.equal(signup.status, 201);
  const user = await getUser(email);
  const verification = await getResetToken(user.id);
  const verify = await request('POST', '/api/auth/verify-email', { token: verification.token });
  assert.equal(verify.status, 200);
  const login = await request('POST', '/api/auth/login', { email, password: PASSWORD });
  assert.equal(login.status, 200);
  return login.body.token;
}

async function createToken(session, body = { name: 'Claude Desktop' }) {
  const res = await request('POST', '/api/access-tokens', body, session);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

describe('Personal access tokens', () => {
  it('creates a token, shown once, and stores only its hash', async () => {
    const session = await signupAndLogin();
    const { token, access_token: meta } = await createToken(session);

    assert.match(token, /^tw_pat_[A-Za-z0-9_-]{43}$/);
    assert.equal(meta.name, 'Claude Desktop');
    assert.ok(token.startsWith(meta.prefix));
    assert.ok(meta.expires_at, 'defaults to an expiry');

    const row = await prisma.accessToken.findUnique({ where: { id: meta.id } });
    assert.notEqual(row.tokenHash, token);
    assert.ok(!JSON.stringify(row).includes(token), 'the token itself must not be stored');

    const list = await request('GET', '/api/access-tokens', null, session);
    assert.equal(list.status, 200);
    assert.equal(list.body.tokens.length, 1);
    assert.ok(!JSON.stringify(list.body).includes(token), 'listing must not reveal the token');
  });

  it('works on wishlist, todo and /me routes', async () => {
    const session = await signupAndLogin();
    const { token } = await createToken(session);

    const me = await request('GET', '/api/auth/me', null, token);
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, 'pat-user@example.com');

    const addItem = await request('POST', '/api/wishlist', { title: 'Kettle' }, token);
    assert.equal(addItem.status, 201);
    const items = await request('GET', '/api/wishlist', null, token);
    assert.equal(items.body.items.length, 1);

    const addTodo = await request('POST', '/api/todos', { name: 'Call', description: 'Call', category: 'Home' }, token);
    assert.equal(addTodo.status, 201);
    const todos = await request('GET', '/api/todos', null, token);
    assert.equal(todos.body.todos.length, 1);
  });

  it('is refused on account routes, so a leaked token cannot take over the account', async () => {
    const session = await signupAndLogin();
    const { token } = await createToken(session);

    for (const [method, path, body] of [
      ['GET', '/api/access-tokens'],
      ['POST', '/api/access-tokens', { name: 'another' }],
      ['GET', '/api/auth/sessions'],
      ['POST', '/api/auth/logout-all'],
      ['POST', '/api/auth/change-password', { current_password: PASSWORD, new_password: 'Changed123!' }],
      ['GET', '/api/admin/overview'],
    ]) {
      const res = await request(method, path, body, token);
      assert.equal(res.status, 403, `${method} ${path}`);
      assert.equal(res.body.code, 'SESSION_REQUIRED');
    }
  });

  it('records when a token was last used', async () => {
    const session = await signupAndLogin();
    const { token, access_token: meta } = await createToken(session);
    assert.equal(meta.last_used_at, null);

    await request('GET', '/api/wishlist', null, token);
    const row = await prisma.accessToken.findUnique({ where: { id: meta.id } });
    assert.ok(row.lastUsedAt);
  });

  it('stops working once revoked; another user cannot revoke it', async () => {
    const session = await signupAndLogin();
    const other = await signupAndLogin('other@example.com');
    const { token, access_token: meta } = await createToken(session);

    const notYours = await request('DELETE', `/api/access-tokens/${meta.id}`, null, other);
    assert.equal(notYours.status, 404);
    assert.equal((await request('GET', '/api/wishlist', null, token)).status, 200);

    const revoke = await request('DELETE', `/api/access-tokens/${meta.id}`, null, session);
    assert.equal(revoke.status, 200);
    assert.equal((await request('GET', '/api/wishlist', null, token)).status, 401);
  });

  it('stops working once expired, and drops out of the list', async () => {
    const session = await signupAndLogin();
    const { token, access_token: meta } = await createToken(session, { name: 'short', expires_in_days: 7 });

    await prisma.accessToken.update({ where: { id: meta.id }, data: { expiresAt: '2000-01-01 00:00:00' } });

    assert.equal((await request('GET', '/api/wishlist', null, token)).status, 401);
    const list = await request('GET', '/api/access-tokens', null, session);
    assert.equal(list.body.tokens.length, 0);
  });

  it('can be created without an expiry', async () => {
    const session = await signupAndLogin();
    const { access_token: meta } = await createToken(session, { name: 'forever', expires_in_days: null });
    assert.equal(meta.expires_at, null);
  });

  it('rejects a made-up token', async () => {
    const res = await request('GET', '/api/wishlist', null, 'tw_pat_' + 'x'.repeat(43));
    assert.equal(res.status, 401);
  });

  it('validates the name and expiry', async () => {
    const session = await signupAndLogin();
    assert.equal((await request('POST', '/api/access-tokens', {}, session)).status, 400);
    assert.equal((await request('POST', '/api/access-tokens', { name: '   ' }, session)).status, 400);
    assert.equal((await request('POST', '/api/access-tokens', { name: 'x'.repeat(101) }, session)).status, 400);
    assert.equal((await request('POST', '/api/access-tokens', { name: 'x', expires_in_days: 3 }, session)).status, 400);
  });

  it('allows at most 20 active tokens', async () => {
    const session = await signupAndLogin();
    for (let i = 0; i < 20; i++) await createToken(session, { name: `t${i}` });
    const res = await request('POST', '/api/access-tokens', { name: 'one too many' }, session);
    assert.equal(res.status, 400);
    assert.match(res.body.error, /at most 20/);
  });

  it('are all revoked when the password changes', async () => {
    const session = await signupAndLogin();
    const { token } = await createToken(session);

    const change = await request(
      'POST',
      '/api/auth/change-password',
      { current_password: PASSWORD, new_password: 'Changed123!' },
      session,
    );
    assert.equal(change.status, 200);
    assert.equal((await request('GET', '/api/wishlist', null, token)).status, 401);
  });

  it('are all revoked when the password is reset', async () => {
    const session = await signupAndLogin();
    const { token } = await createToken(session);
    const user = await getUser('pat-user@example.com');

    await request('POST', '/api/auth/forgot-password', { email: 'pat-user@example.com' });
    const reset = await getResetToken(user.id);
    const res = await request('POST', '/api/auth/reset-password', { token: reset.token, password: 'Changed123!' });
    assert.equal(res.status, 200);
    assert.equal((await request('GET', '/api/wishlist', null, token)).status, 401);
  });

  it('session tokens keep working everywhere they did before', async () => {
    const session = await signupAndLogin();
    assert.equal((await request('GET', '/api/auth/sessions', null, session)).status, 200);
    assert.equal((await request('GET', '/api/wishlist', null, session)).status, 200);
    assert.equal((await request('GET', '/api/auth/me', null, session)).status, 200);
  });
});
