import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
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

test('isolated community roles, publishing, concurrency, paging, directly published comments and linked photos', async (t) => {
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
  const [owner, other, admin] = await Promise.all(identities.map(login));
  const accounts = await Promise.all([owner, other, admin].map(async (token) =>
    (await (await status(200, call('/backend/auth/session', token))).json()).user,
  ));
  const numbers = accounts.map(({ nickname }) => Number(nickname.match(/^食光用户(\d+)$/)?.[1]));
  numbers.sort((a, b) => a - b);
  assert.deepEqual(numbers, [numbers[0], numbers[0] + 1, numbers[0] + 2]);
  const repeat = await login(identities[0]);
  assert.deepEqual((await (await call('/backend/auth/session', repeat)).json()).user, accounts[0]);
  await db.query(
    "UPDATE app.users SET role='admin' WHERE id=(SELECT user_id FROM app.auth_identities WHERE subject=$1)",
    [identities[2]],
  );
  await status(200, patch(`${prefix}/account`, owner, { nickname: '窗口测试员' }));
  const account = await (await status(200, call('/backend/auth/session', owner))).json();
  assert.deepEqual(account.user, { ...accounts[0], nickname: '窗口测试员' });
  assert.equal(account.loginAvailable, true);
  assert.equal(account.loginMode, 'mock');
  assert.equal(account.writes, true);
  assert.ok(Date.parse(account.expiresAt) > Date.now());
  assert.equal('campusAccount' in account.user, false);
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
    comments: 0,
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
  await status(200, put(`${endpoint}/profile`, admin, profile));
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
  const publicComment = (await feed('comments')).items[0];
  assert.equal(publicComment.nickname, '窗口测试员');
  assert.equal(publicComment.avatarColor, accounts[0].avatarColor);
  assert.equal('campusAccount' in publicComment, false);
  assert.equal('draftScope' in publicComment, false);
  assert.equal(
    (await (await call(`${prefix}/mine/comments`, owner)).json()).items[0].status,
    'approved',
  );
  await status(404, call(`${prefix}/review/comments`, admin));
  await status(404, post(`${prefix}/reports`, other, { kind: 'comments', id: comment }));
  await status(404, patch(`${prefix}/comments/${comment}`, other, { body: '冒充编辑' }));
  await status(404, remove(`${prefix}/comments/${comment}`, other));
  await status(200, patch(`${prefix}/comments/${comment}`, owner, { body: '编辑后直接更新' }));
  assert.equal((await feed('comments')).items[0].body, '编辑后直接更新');
  await db.query(
    `INSERT INTO app.comments(user_id,stall_id,body,status,created_at)
     SELECT (SELECT user_id FROM app.auth_identities WHERE subject=$1),$2,concat('分页测试',n),'approved',now()
     FROM generate_series(1,21) n`,
    [identities[0], stall],
  );
  const first = await feed('comments');
  const next = await feed('comments', null, `?before=${first.next}`);
  assert.equal(first.items.length, 20);
  assert.equal(new Set([...first.items, ...next.items].map((item) => item.id)).size, 22);
  assert.equal(
    (await (await status(200, call(`${endpoint}/comments/${comment}`))).json()).id,
    comment,
  );
  await status(200, remove(`${prefix}/comments/${comment}`, owner));

  const legacy = await db.query(
    `INSERT INTO app.comments(user_id,stall_id,body,status)
     VALUES((SELECT user_id FROM app.auth_identities WHERE subject=$1),$2,'旧的未公开评论','pending') RETURNING id`,
    [identities[0], stall],
  );
  await status(404, call(`${endpoint}/comments/${legacy.rows[0].id}`));
  await status(404, call(`${endpoint}/comments/${legacy.rows[0].id}`, owner));

  const png = await sharp({ create: { width: 12, height: 10, channels: 3, background: 'red' } })
    .png()
    .toBuffer();
  const validImage = new Blob([png], { type: 'image/png' });
  const invalidImage = new Blob(['<svg/>'], { type: 'image/png' });
  const upload = (images) => {
    const form = new FormData();
    form.set('body', '评论与配图一起公开');
    for (const image of images) form.append('photos', image, 'test.png');
    return call(`${endpoint}/comments`, owner, { method: 'POST', body: form });
  };
  await status(415, upload([validImage, invalidImage]));
  assert.deepEqual(await readdir(join(photos, 'user')), []);
  assert.equal((await feed('images')).items.length, 0);
  assert.equal(
    (await feed('comments')).items.some((item) => item.body === '评论与配图一起公开'),
    false,
  );
  const photoComment = (await (await status(201, upload([validImage, validImage]))).json()).id;
  const gallery = (await feed('images')).items;
  assert.deepEqual(
    gallery.map((item) => item.commentId),
    [photoComment, photoComment],
  );
  const original = await (await status(200, call(`${endpoint}/comments/${photoComment}`))).json();
  assert.equal(original.body, '评论与配图一起公开');
  assert.deepEqual(
    new Set(original.images.map((image) => image.id)),
    new Set(gallery.map((image) => image.id)),
  );
  assert.deepEqual((await feed('comments')).items[0].images, original.images);
  const firstFile = `${prefix}/images/${gallery[0].id}/file`;
  const imageResponse = await status(200, call(firstFile));
  assert.equal(imageResponse.headers.get('content-type'), 'image/webp');
  await status(404, remove(`${prefix}/images/${gallery[0].id}`, other));

  await db.query(
    'UPDATE app.upload_usage SET uploads=10 WHERE user_id=(SELECT user_id FROM app.auth_identities WHERE subject=$1)',
    [identities[0]],
  );
  await status(429, upload([validImage]));
  assert.equal((await readdir(join(photos, 'user'))).length, 2);
  await status(200, remove(`${prefix}/comments/${photoComment}`, owner));
  await status(404, call(firstFile));
  await status(404, call(`${endpoint}/comments/${photoComment}`));
  assert.equal((await feed('images')).items.length, 0);
  assert.deepEqual(await readdir(join(photos, 'user')), []);

  const repliesPath = `${prefix}/mine/replies`;
  const readReplies = async (token, search = '') =>
    (await status(200, call(repliesPath + search, token))).json();
  await status(401, call(repliesPath));
  const { id: replyTarget } = await (
    await status(201, post(`${endpoint}/comments`, owner, { body: '等待回复的窗口评价' }))
  ).json();
  const sendReply = async (token, parentId, body) =>
    (await status(201, post(`${endpoint}/comments`, token, { parentId, body }))).json();
  const direct = await sendReply(other, replyTarget, '对你的窗口评价的回复');
  const nested = await sendReply(admin, direct.id, '对楼中楼的回复');
  await sendReply(owner, replyTarget, '自己的补充');
  const ownerReplies = await readReplies(owner);
  assert.deepEqual(ownerReplies.items.map(({ id }) => id), [direct.id]);
  assert.equal(ownerReplies.items[0].parentExcerpt, '等待回复的窗口评价');
  assert.equal(ownerReplies.items[0].nickname, accounts[1].nickname);
  assert.equal(ownerReplies.items[0].stallId, stall);
  assert.equal('campusAccount' in ownerReplies.items[0], false);
  assert.deepEqual((await readReplies(other)).items.map(({ id }) => id), [nested.id]);
  assert.deepEqual((await readReplies(admin)).items, []);
  assert.equal((await (await status(200, call(`${endpoint}/comments/${nested.id}`, other))).json()).id, nested.id);
  await status(200, put(`${prefix}/comments/${direct.id}/likes`, owner));
  assert.equal((await readReplies(repeat)).items[0].liked, true);

  await db.query(
    `INSERT INTO app.comments(user_id,stall_id,body,parent_id,root_id,reply_to_user_id,status)
     SELECT author.user_id,$3,concat('回复分页',n),$4,$4,recipient.user_id,'approved'
     FROM app.auth_identities author, app.auth_identities recipient, generate_series(1,20) n
     WHERE author.subject=$1 AND recipient.subject=$2`,
    [identities[1], identities[0], stall, replyTarget],
  );
  const replyPage = await readReplies(owner);
  const olderReplies = await readReplies(owner, `?before=${replyPage.next}`);
  assert.equal(replyPage.items.length, 20);
  assert.equal(new Set([...replyPage.items, ...olderReplies.items].map(({ id }) => id)).size, 21);
  assert.equal(olderReplies.next, null);

  await status(200, put(`${endpoint}/profile`, admin, { ...profile, active: false }));
  assert(!(await readCatalog(db)).stalls.some((row) => row.id === stall));
  assert.deepEqual((await readReplies(owner)).items, []);
  assert.equal((await (await call(`${prefix}/favorites`, owner)).json()).items[0].available, false);
  await status(200, remove(`${endpoint}/favorites`, owner));
  await status(200, remove(`${endpoint}/favorites`, owner));
  assert.deepEqual(await (await call(`${prefix}/favorites`, owner)).json(), { items: [] });
  await status(200, post('/backend/auth/logout', owner));
  assert.equal((await (await call('/backend/auth/session', owner)).json()).user, null);
  const otherDevice = await (await status(200, call('/backend/auth/session', repeat))).json();
  assert.notEqual(repeat, owner);
  assert.deepEqual(otherDevice.user, account.user);
});
