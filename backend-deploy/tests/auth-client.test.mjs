import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../frontend/auth-api.js', import.meta.url), 'utf8');
const { createAuthClient } = await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
function fixture() {
  const values = new Map();
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const calls = [];
  let clock = 1000;
  let reply = () => Response.json({ access_token: 'test-token', token_type: 'bearer', expires_in: 3600 });
  const api = createAuthClient({ baseUrl: 'http://localhost:8000/', storage, now: () => clock,
    fetchImpl: async (url, options) => { calls.push({ url, ...options }); return reply(options); } });
  return { api, calls, values, setReply: fn => { reply = fn; }, advance: ms => { clock += ms; } };
}

test('no saved session does not issue a request', async () => {
  const f = fixture();
  assert.equal(await f.api.restore(), null);
  assert.equal(f.calls.length, 0);
});
test('register sends login/password JSON to agreed route', async () => {
  const f = fixture();
  f.setReply(() => Response.json({ uid: 1 }, { status: 201 }));
  await f.api.register('student', 'test-password');
  assert.equal(f.calls[0].url, 'http://localhost:8000/api/v1/auth/register');
  assert.deepEqual(JSON.parse(f.calls[0].body), { login: 'student', password: 'test-password' });
  assert.equal(f.calls[0].headers.Authorization, undefined);
  assert.equal(f.values.size, 0);
});
test('login saves only token and expiration; restore uses Bearer', async () => {
  const f = fixture();
  await f.api.login('student', 'test-password');
  assert.deepEqual(JSON.parse([...f.values.values()][0]), { access_token: 'test-token', expires_at: 3601000 });
  f.setReply(() => Response.json({ uid: 1, nickname: 'student' }));
  assert.equal((await f.api.restore()).uid, 1);
  assert.equal(f.calls[1].headers.Authorization, 'Bearer test-token');
  assert.equal(f.calls[1].credentials, 'omit');
});
test('expired session is cleared without making a request', async () => {
  const f = fixture();
  await f.api.login('student', 'test-password');
  f.advance(3600000);
  await assert.rejects(f.api.restore(), { status: 401 });
  assert.equal(f.values.size, 0);
  assert.equal(f.calls.length, 1);
});
test('server 401 clears stale credential', async () => {
  const f = fixture();
  await f.api.login('student', 'test-password');
  f.setReply(() => Response.json({ error: { code: 'USER_UNAUTHORIZED', message: 'expired' } }, { status: 401 }));
  await assert.rejects(f.api.me(), { code: 'USER_UNAUTHORIZED', status: 401 });
  assert.equal(f.values.size, 0);
});
test('network failure preserves credential so restore can be retried', async () => {
  const f = fixture();
  await f.api.login('student', 'test-password');
  f.setReply(() => { throw new TypeError('offline'); });
  await assert.rejects(f.api.restore(), { code: 'NETWORK_ERROR' });
  assert.equal(f.values.size, 1);
});
test('logout network failure does not claim success or remove token', async () => {
  const f = fixture();
  await f.api.login('student', 'test-password');
  f.setReply(() => { throw new TypeError('offline'); });
  await assert.rejects(f.api.logout(), { code: 'NETWORK_ERROR' });
  assert.equal(f.values.size, 1);
  f.setReply(() => Response.json({ ok: true }));
  await f.api.logout();
  assert.equal(f.values.size, 0);
  assert.equal(f.calls.at(-1).url, 'http://localhost:8000/api/v1/auth/logout');
});
test('logout with already invalid server session clears local state', async () => {
  const f = fixture();
  await f.api.login('student', 'test-password');
  f.setReply(() => Response.json({ error: { code: 'USER_UNAUTHORIZED', message: 'expired' } }, { status: 401 }));
  await f.api.logout();
  assert.equal(f.values.size, 0);
});
test('corrupt saved JSON is removed', async () => {
  const f = fixture();
  f.values.set('gravity.account.v1:http://localhost:8000', '{');
  assert.equal(await f.api.restore(), null);
  assert.equal(f.values.size, 0);
});
test('invalid login response is not stored', async () => {
  const f = fixture();
  f.setReply(() => Response.json({ access_token: 'x' }));
  await assert.rejects(f.api.login('student', 'test-password'), { code: 'INVALID_RESPONSE' });
  assert.equal(f.values.size, 0);
});
test('duplicate username error preserves backend error code', async () => {
  const f = fixture();
  f.setReply(() => Response.json({ error: { code: 'LOGIN_UNAVAILABLE', message: '登录名已被使用' } }, { status: 409 }));
  await assert.rejects(f.api.register('student', 'test-password'), { code: 'LOGIN_UNAVAILABLE', status: 409 });
});
test('timeout aborts a hung request', async () => {
  const api = createAuthClient({ storage: { getItem: () => null }, timeoutMs: 10,
    fetchImpl: (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }) });
  await assert.rejects(api.login('student', 'test-password'), { code: 'NETWORK_ERROR', message: '请求超时，请检查网络后重试。' });
});
