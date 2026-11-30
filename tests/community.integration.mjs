import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import pg from 'pg';
import sharp from 'sharp';
import { authSettings, createAuth } from '../server/auth.mjs';
import { readCatalog } from '../server/catalog.mjs';
import { createCommunityHandler } from '../server/community.mjs';
import { createPhotoStorage } from '../server/photo-storage.mjs';

assert.equal(process.env.FOODMAP_TEST_DATABASE, '1', 'Use a disposable database.');
const prefix = '/backend/api/community';

test('isolated community roles, publishing, concurrency, privacy, paging and review', async (t) => {
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 8 });
  const suffix = randomUUID().slice(0, 8);
  const id = `test-${suffix}`;
  const floor = `${id}-f1`;
  const stall = `${id}-w1`;
  const identities = ['reader', 'other', 'staff'].map((name) => `${name}-${suffix}`);
  const photos = await mkdtemp(join(tmpdir(), 'foodmap-photos-'));
  let origin;
  let handle;
  const server = createServer((req, res) => {
    req.url = req.url.replace(/^\/backend/, '');
    void handle(req, res);
  });
  t.after(async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    try {
      await db.query(
        'DELETE FROM app.audit_log WHERE target_id=$1 OR actor_id IN(SELECT user_id FROM app.auth_identities WHERE subject=ANY($2::text[]))',
        [stall, identities],
      );
      await db.query('DELETE FROM app.stalls WHERE id=$1', [stall]);
      await db.query('DELETE FROM app.floors WHERE id=$1', [floor]);
      await db.query('DELETE FROM app.venues WHERE id=$1', [id]);
      await db.query(
        'DELETE FROM app.users WHERE id IN(SELECT user_id FROM app.auth_identities WHERE subject=ANY($1::text[]))',
        [identities],
      );
    } finally {
      await db.end();
      await rm(photos, { recursive: true, force: true });
    }
  });
  await db.query(
    `INSERT INTO app.venues(id,name,short_name,area,kind,campus_x,campus_z,footprint_width,footprint_depth,coordinate_system,published)
    VALUES($1,'试验食堂','试验食堂','试验区','canteen',0,0,5,5,'CAMPUS_PLAN_V2',true)`,
    [id],
  );
  await db.query(
    'INSERT INTO app.floors(id,venue_id,level,name,width,depth,elevation) VALUES($1,$2,1,$3,10,10,0)',
    [floor, id, '一楼'],
  );
  await db.query(
    'INSERT INTO app.stalls(id,floor_id,name,category,x,z,width,depth) VALUES($1,$2,$3,$4,0,0,2,1)',
    [stall, floor, '原窗口', '原菜单'],
  );
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
  const config = authSettings({
    PUBLIC_ORIGIN: origin,
    FOODMAP_AUTH_MODE: 'mock',
    FOODMAP_ENV: 'isolated',
    FOODMAP_ENABLE_WRITES: '1',
    FOODMAP_SESSION_KEY: 'test-only-random-key-sized-for-validation',
  });
  handle = createCommunityHandler({
    pool: db,
    auth: createAuth(db, config),
    storage: createPhotoStorage(photos),
  });
  const call = (path, token, { method = 'GET', json, body, headers = {} } = {}) =>
    fetch(origin + path, {
      method,
      body: json ? JSON.stringify(json) : body,
      redirect: 'manual',
      headers: {
        ...(method === 'GET' ? {} : { Origin: origin }),
        ...(token ? { Cookie: token } : {}),
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
    });
  async function status(expected, promise) {
    const response = await promise;
    if (response.status !== expected)
      assert.fail(`Expected ${expected}, received ${response.status}: ${await response.text()}`);
    return response;
  }
  async function login(who) {
    const back = `/?floor=${floor}&stall=${stall}`;
    const first = await status(
      303,
      call(`/backend/auth/login?${new URLSearchParams({ mock: who, return: back })}`),
    );
    const callback = new URL(first.headers.get('location'));
    const second = await status(
      303,
      call(callback.pathname + callback.search, first.headers.getSetCookie()[0].split(';')[0]),
    );
    assert.equal(second.headers.get('location'), back);
    return second.headers
      .getSetCookie()
      .find((header) => header.startsWith('foodmap_session='))
      .split(';')[0];
  }
  const endpoint = `${prefix}/stalls/${stall}`;
  const feed = (kind, token, query = '') =>
    call(`${endpoint}/${kind}${query}`, token).then((r) => r.json());
  const put = (path, token, json) => call(path, token, { method: 'PUT', json });
  const patch = (path, token, json) => call(path, token, { method: 'PATCH', json });
  const post = (path, token, json) => call(path, token, { method: 'POST', json });
  const remove = (path, token) => call(path, token, { method: 'DELETE' });

  assert.equal((await feed('comments')).items.length, 0);
  await status(401, post(`${endpoint}/comments`, null, { body: '游客评论' }));
  await status(401, call(`${prefix}/favorites`));
  const [owner, other, moderator] = await Promise.all(identities.map(login));
  await db.query(
    "UPDATE app.users SET role='admin' WHERE id=(SELECT user_id FROM app.auth_identities WHERE subject=$1)",
    [identities[2]],
  );
  await status(200, patch(`${prefix}/account`, owner, { nickname: '窗口测试员' }));
  const account = await (await status(200, call('/backend/auth/session', owner))).json();
  assert.deepEqual(account, {
    user: { nickname: '窗口测试员', role: 'member' },
    loginAvailable: true,
    writes: true,
  });
  await status(
    403,
    call(`${endpoint}/likes`, owner, {
      method: 'PUT',
      headers: { Origin: 'https://wrong.example' },
    }),
  );
  await Promise.all(Array.from({ length: 6 }, () => status(200, put(`${endpoint}/likes`, owner))));
  await Promise.all(
    Array.from({ length: 6 }, () => status(200, put(`${endpoint}/favorites`, owner))),
  );
  assert.deepEqual(await (await call(`${endpoint}/state`, owner)).json(), {
    likes: 1,
    liked: true,
    saved: true,
  });
  assert.deepEqual(await (await call(`${prefix}/favorites`, other)).json(), { items: [] });
  const profile = {
    active: true,
    source: 'verified',
    name: '已发布窗口',
    number: '12',
    offering: '米饭',
    photoKey: 'official/example.webp',
    dishes: [{ name: '套餐', priceFen: 1234, description: '说明' }],
  };
  await status(403, put(`${endpoint}/profile`, owner, profile));
  await status(200, put(`${endpoint}/profile`, moderator, profile));
  const catalog = await readCatalog(db);
  const published = catalog.stalls.find((row) => row.id === stall);
  assert.equal(published.name, '已发布窗口');
  assert.equal(published.floorId, floor);
  assert.deepEqual(published.profile, { number: '12', source: 'verified' });
  assert.equal(published.dishes[0].price, 12.34);
  const saved = (await (await call(`${prefix}/favorites`, owner)).json()).items[0];
  assert.equal(saved.name, published.name);
  assert.equal(saved.id, published.id);

  const { id: comment } = await (
    await status(201, post(`${endpoint}/comments`, owner, { body: '第一条测试评论' }))
  ).json();
  assert.equal((await feed('comments')).items.length, 0);
  assert.equal(
    (await (await call(`${prefix}/mine/comments`, owner)).json()).items[0].status,
    'pending',
  );
  await status(403, call(`${prefix}/review/comments`, other));
  await status(404, patch(`${prefix}/comments/${comment}`, other, { body: '冒充编辑' }));
  await status(404, remove(`${prefix}/comments/${comment}`, other));
  await status(
    200,
    patch(`${prefix}/review/comments/${comment}`, moderator, { status: 'approved', revision: 1 }),
  );
  assert.equal((await feed('comments')).items[0].nickname, '窗口测试员');
  await status(
    201,
    post(`${prefix}/reports`, other, { kind: 'comments', id: comment, reason: '测试原因' }),
  );
  const report = (await (await call(`${prefix}/review/reports`, moderator)).json()).items[0];
  assert.equal(report.reportedBody, '第一条测试评论');
  await status(
    200,
    patch(`${prefix}/review/reports/${report.id}`, moderator, { status: 'resolved' }),
  );
  await status(200, patch(`${prefix}/comments/${comment}`, owner, { body: '重新审核的评论' }));
  assert.equal((await feed('comments')).items.length, 0);
  await status(
    409,
    patch(`${prefix}/review/comments/${comment}`, moderator, { status: 'approved', revision: 1 }),
  );
  await status(
    200,
    patch(`${prefix}/review/comments/${comment}`, moderator, { status: 'approved', revision: 2 }),
  );
  await db.query(
    `INSERT INTO app.comments(user_id,stall_id,body,status,created_at)
    SELECT (SELECT user_id FROM app.auth_identities WHERE subject=$1),$2,concat('分页测试',n),'approved',now() FROM generate_series(1,21) n`,
    [identities[0], stall],
  );
  const first = await feed('comments');
  const next = await feed('comments', null, `?before=${first.next}`);
  assert.equal(first.items.length, 20);
  assert.equal(new Set([...first.items, ...next.items].map((item) => item.id)).size, 22);
  await status(
    201,
    post(`${prefix}/reports`, other, { kind: 'comments', id: comment, reason: '测试撤下流程' }),
  );
  const takeDown = (await (await call(`${prefix}/review/reports`, moderator)).json()).items[0];
  await status(
    200,
    patch(`${prefix}/review/reports/${takeDown.id}`, moderator, {
      status: 'resolved',
      remove: true,
    }),
  );
  assert.equal(
    (await db.query('SELECT status FROM app.comments WHERE id=$1', [comment])).rows[0].status,
    'rejected',
  );
  await status(200, remove(`${prefix}/comments/${comment}`, owner));

  await status(
    415,
    call(`${endpoint}/images`, owner, {
      method: 'POST',
      body: '<svg/>',
      headers: { 'Content-Type': 'image/png' },
    }),
  );
  const png = await sharp({ create: { width: 12, height: 10, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const upload = () =>
    call(`${endpoint}/images`, owner, {
      method: 'POST',
      body: png,
      headers: { 'Content-Type': 'image/png' },
    });
  const { id: photo } = await (await status(201, upload())).json();
  assert.equal((await feed('images')).items.length, 0);
  await status(404, call(`${prefix}/images/${photo}/file`));
  await status(404, call(`${prefix}/images/${photo}/file`, other));
  const imageResponse = await status(200, call(`${prefix}/images/${photo}/file`, owner));
  assert.equal(imageResponse.headers.get('content-type'), 'image/webp');
  await status(
    200,
    patch(`${prefix}/review/images/${photo}`, moderator, { status: 'approved', revision: 1 }),
  );
  assert.equal((await feed('images')).items[0].id, photo);
  await status(200, call(`${prefix}/images/${photo}/file`));
  await status(404, remove(`${prefix}/images/${photo}`, other));
  await status(200, remove(`${prefix}/images/${photo}`, owner));
  await status(404, call(`${prefix}/images/${photo}/file`));
  await db.query(
    'UPDATE app.upload_usage SET uploads=10 WHERE user_id=(SELECT user_id FROM app.auth_identities WHERE subject=$1)',
    [identities[0]],
  );
  await status(429, upload());

  await status(200, put(`${endpoint}/profile`, moderator, { ...profile, active: false }));
  assert(!(await readCatalog(db)).stalls.some((row) => row.id === stall));
  assert.equal((await (await call(`${prefix}/favorites`, owner)).json()).items[0].available, false);
  await status(200, remove(`${endpoint}/favorites`, owner));
  await status(200, remove(`${endpoint}/favorites`, owner));
  assert.deepEqual(await (await call(`${prefix}/favorites`, owner)).json(), { items: [] });
  await status(200, post('/backend/auth/logout', owner));
  assert.equal((await (await call('/backend/auth/session', owner)).json()).user, null);
});
