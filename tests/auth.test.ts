import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import test from 'node:test';
import { authSettings, casSubject, createAuth } from '../server/auth.mjs';

const response = (body: string) =>
  `<cas:serviceResponse xmlns:cas="http://www.yale.edu/tp/cas">${body}</cas:serviceResponse>`;

test('CAS identity requires a single namespaced user and denies unsafe XML or failure', () => {
  assert.equal(
    casSubject(
      response(
        '<cas:authenticationSuccess><cas:user>campus-id</cas:user></cas:authenticationSuccess>',
      ),
    ),
    'campus-id',
  );
  assert.throws(() =>
    casSubject(response('<cas:authenticationFailure>failed</cas:authenticationFailure>')),
  );
  assert.throws(() =>
    casSubject(response('<authenticationSuccess><user>untrusted</user></authenticationSuccess>')),
  );
  assert.throws(() => casSubject('<!DOCTYPE malicious>' + response('')));
  assert.throws(() =>
    casSubject(
      response(
        '<cas:authenticationSuccess><cas:user>x</cas:user><cas:user>y</cas:user></cas:authenticationSuccess>',
      ),
    ),
  );
});

test('auth configuration fails closed for a public mock site or insecure CAS', () => {
  const config = {
    FOODMAP_AUTH_MODE: 'mock',
    FOODMAP_ENV: 'isolated',
    FOODMAP_SESSION_KEY: 'x'.repeat(40),
  };
  assert.equal(authSettings({}).writes, false);
  assert.throws(() => authSettings({ ...config, PUBLIC_ORIGIN: 'https://external.example' }));
  assert.throws(() => authSettings({ ...config, FOODMAP_ENV: 'production' }));
  assert.throws(() => authSettings({ ...config, NODE_ENV: 'production' }));
  assert.throws(() =>
    authSettings({ ...config, FOODMAP_AUTH_MODE: 'cas', PUBLIC_ORIGIN: 'http://external.example' }),
  );
});

test('CAS stub sees the identical service during login and validation, and state is browser-bound', async () => {
  const registrations: unknown[][] = [];
  const pool = {
    connect: async () => ({
      query: async (sql: string, values: unknown[]) => {
        if (sql.includes('start_web_session')) registrations.push(values);
        if (sql.includes('read_web_session'))
          return {
            rows: [
              {
                id: 'synthetic-user-row',
                display_name: '食光用户1',
                role: 'member',
                provider: 'nju-cas',
                avatar_color: 0,
                campus_account: 'student-key',
                expires_at: '2026-12-03T11:00:00.000Z',
                subject: 'private-field-outside-allowlist',
              },
            ],
          };
        return { rows: [] };
      },
      release() {},
    }),
  };
  const cfg = authSettings({
    PUBLIC_ORIGIN: 'https://foodmap.test',
    FOODMAP_AUTH_MODE: 'cas',
    FOODMAP_CAS_LOGIN_URL: 'https://login.test/cas/login',
    FOODMAP_CAS_VALIDATE_URL: 'https://login.test/cas/p3/serviceValidate',
    FOODMAP_SESSION_KEY: 't'.repeat(48),
  });
  let validated: URL | undefined;
  const auth = createAuth(pool, cfg, (async (url: URL) => {
    validated = url;
    if (url.searchParams.get('ticket') === 'ST-rejected')
      return new Response(
        response('<cas:authenticationFailure>denied</cas:authenticationFailure>'),
      );
    return new Response(
      response(
        '<cas:authenticationSuccess><cas:user>student-key</cas:user></cas:authenticationSuccess>',
      ),
    );
  }) as typeof fetch);
  const server = createServer((req, res) => {
    auth.handle(req, res, new URL(req.url!, cfg.origin)).catch((error: { status: number }) => {
      res.writeHead(error.status || 500).end();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const local = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    const redirect = await fetch(
      `${local}/auth/login?mock=untrusted&return=${encodeURIComponent('/?floor=one&stall=window#community')}`,
      { redirect: 'manual' },
    );
    assert.equal(redirect.status, 303);
    const cookie = redirect.headers.getSetCookie()[0];
    assert.match(cookie, /; HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
    const service = new URL(redirect.headers.get('location')!).searchParams.get('service')!;
    const callback = `${local}/auth/cas/callback${new URL(service).search}&ticket=ST-test-ticket`;
    const expired = await fetch(callback, { redirect: 'manual' });
    assert.equal(expired.status, 303);
    assert.equal(expired.headers.get('location'), '/?authError=expired');
    assert.equal(validated, undefined);
    const wrongState = await fetch(`${local}/auth/cas/callback?state=other-tab&ticket=ST-ticket`, {
      redirect: 'manual',
      headers: { Cookie: cookie.split(';')[0] },
    });
    assert.equal(wrongState.headers.get('location'), '/?authError=expired');
    assert.deepEqual(wrongState.headers.getSetCookie(), []);
    const rejected = await fetch(callback.replace('ST-test-ticket', 'ST-rejected'), {
      redirect: 'manual',
      headers: { Cookie: cookie.split(';')[0] },
    });
    assert.equal(
      rejected.headers.get('location'),
      '/?floor=one&stall=window&authError=failed#community',
    );
    assert.match(rejected.headers.getSetCookie()[0], /Max-Age=0/);
    assert.equal(registrations.length, 0);
    const completed = await fetch(callback, {
      redirect: 'manual',
      headers: { Cookie: cookie.split(';')[0] },
    });
    assert.equal(completed.status, 303);
    assert.equal(completed.headers.get('location'), '/?floor=one&stall=window#community');
    assert.equal(validated?.searchParams.get('service'), service);
    assert.equal(validated?.searchParams.get('ticket'), 'ST-test-ticket');
    assert.deepEqual(registrations[0].slice(0, 2), ['nju-cas', 'student-key']);
    const sessionCookie = completed.headers.getSetCookie()[1].split(';')[0];
    const own = await fetch(`${local}/auth/session`, { headers: { Cookie: sessionCookie } });
    assert.equal(own.headers.get('cache-control'), 'no-store');
    const { draftScope, ...profile } = (await own.json()).user;
    assert.match(draftScope, /^[a-f0-9]{64}$/);
    assert.deepEqual(profile, {
      nickname: '食光用户1',
      role: 'member',
      avatarId: null,
      avatarColor: 0,
      campusAccount: 'student-key',
    });
    assert.equal((await (await fetch(`${local}/auth/session`)).json()).user, null);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
