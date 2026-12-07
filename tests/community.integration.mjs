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
    trustProxy: true,
  });
  // Simulate the proxy's client addresses so the fixture's separate browser
  // sessions don't compete for one IP bucket on the test server.
  const addresses = new Map();
  function testAddress(token) {
    if (!token) return '192.0.2.1';
    if (!addresses.has(token)) addresses.set(token, `192.0.2.${addresses.size + 2}`);
    return addresses.get(token);
  }
  const call = (path, token, { method = 'GET', json, body, headers = {} } = {}) =>
    fetch(origin + path, {
      method,
      body: json ? JSON.stringify(json) : body,
      redirect: 'manual',
      headers: {
        'X-Real-IP': testAddress(token),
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
  const adminPath = `${prefix}/admin`;
  async function rejectAdmin(expected, promise) {
    const response = await status(expected, promise);
    assert.deepEqual(await response.json(), {
      error: expected === 401 ? 'LOGIN_REQUIRED' : 'STAFF_REQUIRED',
    });
  }
  for (const path of ['overview', 'stalls', 'comments', 'audit']) {
    await rejectAdmin(401, call(`${adminPath}/${path}`));
    await rejectAdmin(403, call(`${adminPath}/${path}`, owner));
    await status(200, call(`${adminPath}/${path}`, admin));
  }
  await rejectAdmin(401, call(`${endpoint}/profile`));
  const adminStalls = await (await status(200, call(`${adminPath}/stalls`, admin))).json();
  assert.deepEqual(adminStalls.items.find((row) => row.id === stall), {
    id: stall, name: '原窗口', number: null, active: true,
    venueId: id, venueName: '试验食堂', floorId: floor, floorName: '一楼',
    source: null, hasOfficialPhotos: false, hasPhotos: false,
  });
  const initialCoverage = (await (await status(200, call(`${adminPath}/overview`, admin))).json()).coverage;
  await db.query('UPDATE app.venues SET published=false WHERE id=$1', [id]);
  assert.ok((await (await status(200, call(`${adminPath}/stalls`, admin))).json()).items
    .some((row) => row.id === stall));
  assert.ok(!(await readCatalog(db)).stalls.some((row) => row.id === stall));
  await db.query('UPDATE app.venues SET published=true WHERE id=$1', [id]);
  // The API role itself cannot invoke administrative functions as a member.
  const roleCheck = await db.connect();
  try {
    await roleCheck.query('BEGIN');
    const actor = await roleCheck.query('SELECT user_id FROM app.auth_identities WHERE subject=$1', [identities[0]]);
    await roleCheck.query('SET LOCAL ROLE foodmap_interaction');
    await roleCheck.query("SELECT set_config('foodmap.actor',$1,true)", [actor.rows[0].user_id]);
    await assert.rejects(roleCheck.query('SELECT app.admin_overview()'), { code: '42501' });
  } finally {
    await roleCheck.query('ROLLBACK');
    roleCheck.release();
  }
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
  await status(400, put(`${endpoint}/profile`, admin, { ...profile, tags: ['临时自定义'] }));
  await status(200, put(`${endpoint}/profile`, admin, { ...profile, tags: ['午餐', '教工可吃'] }));
  await db.query('UPDATE app.stall_profiles SET official_images=NULL WHERE stall_id=$1', [stall]);
  const catalog = await readCatalog(db);
  const published = catalog.stalls.find((row) => row.id === stall);
  assert.equal(published.name, '已发布窗口');
  assert.equal(published.floorId, floor);
  assert.deepEqual(published.profile, { number: '12', source: 'verified' });
  assert.equal(published.dishes[0].price, 12.34);
  assert.equal(published.offering, '米饭');
  assert.deepEqual(published.tags, ['午餐', '教工可吃']);
  assert.deepEqual(published.photoKeys, ['official/example.webp']);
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
  const corruptImage = new Blob([png.subarray(0, 20)], { type: 'image/png' });
  const animation = await sharp(Buffer.concat([Buffer.alloc(12, 40), Buffer.alloc(12, 200)]), {
    raw: { width: 2, height: 4, channels: 3, pageHeight: 2 },
  }).webp({ delay: [100, 100] }).toBuffer();
  const officialPath = `${adminPath}/stalls/${stall}/photos`;
  const officialUpload = (token, images, headers) => {
    const body = new FormData();
    for (const image of images) body.append('photos', image, 'test.png');
    return call(officialPath, token, { method: 'POST', body, headers });
  };
  await rejectAdmin(401, officialUpload(null, [validImage]));
  await rejectAdmin(403, officialUpload(owner, [validImage]));
  await status(403, officialUpload(admin, [validImage], { Origin: 'https://wrong.example' }));
  await status(422, officialUpload(admin, [validImage, corruptImage]));
  await status(422, officialUpload(admin, [new Blob([animation], { type: 'image/webp' })]));
  const officialDir = join(photos, 'official-upload');
  assert.deepEqual(await readdir(officialDir), []);
  const uploaded = await (await status(201, officialUpload(admin, [validImage, validImage]))).json();
  const [imageA, imageB] = uploaded.photoKeys;
  const officialId = (key) => key.split('/')[1].slice(0, -5);
  const officialFile = (key) => `${prefix}/official-images/${officialId(key)}/file`;
  await status(404, call(officialFile(imageA)));
  await status(404, call(officialFile(imageA), owner));
  await status(200, call(officialFile(imageA), admin));
  assert.equal((await readCatalog(db)).stalls.find((row) => row.id === stall).photoKeys.length, 1);
  const loadProfile = async () => (await status(200, call(`${endpoint}/profile`, admin))).json();
  const previousProfile = await loadProfile();
  const imageOrder = [imageB, imageA, ...previousProfile.photoKeys];
  await status(200, put(`${endpoint}/profile`, admin, { ...previousProfile, photoKeys: imageOrder, offering: '第一段\n第二段' }));
  const edited = (await readCatalog(db)).stalls.find((row) => row.id === stall);
  assert.equal(edited.photoKey, imageB);
  assert.deepEqual(edited.photoKeys, imageOrder);
  assert.equal(edited.offering, '第一段\n第二段');
  const officialResponse = await status(200, call(officialFile(imageB)));
  assert.equal(officialResponse.headers.get('content-type'), 'image/webp');
  assert.equal((await sharp(Buffer.from(await officialResponse.arrayBuffer())).metadata()).format, 'webp');
  await status(409, put(`${endpoint}/profile`, admin, { ...previousProfile, photoKeys: [imageA] }));
  await status(409, remove(`${officialPath}/${officialId(imageA)}`, admin));
  const third = (await (await status(201, officialUpload(admin, [validImage]))).json()).photoKeys[0];
  await rejectAdmin(403, remove(`${officialPath}/${officialId(third)}`, owner));
  await status(200, remove(`${officialPath}/${officialId(third)}`, admin));
  await status(404, call(officialFile(third), admin));
  const nextOrder = [imageA, ...previousProfile.photoKeys];
  await status(200, put(`${endpoint}/profile`, admin, { ...await loadProfile(), photoKeys: nextOrder }));
  assert.deepEqual((await readCatalog(db)).stalls.find((row) => row.id === stall).photoKeys, nextOrder);
  await status(404, call(officialFile(imageB), admin));
  assert.deepEqual(await readdir(officialDir), [`${officialId(imageA)}.webp`]);
  const publishAudit = await db.query(
    "SELECT count(*)::int AS count FROM app.audit_log WHERE action='publish_window' AND target_id=$1",
    [stall],
  );
  assert.equal(publishAudit.rows[0].count, 3);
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

  const messagesPath = `${prefix}/mine/messages`;
  const readMessages = async (token, search = '') =>
    (await status(200, call(messagesPath + search, token))).json();
  const readUnread = async (token) =>
    (await status(200, call(`${messagesPath}/unread`, token))).json();
  await status(401, call(messagesPath));
  await status(401, call(`${messagesPath}/unread`));
  await status(401, post(`${messagesPath}/read`));
  // Self-likes do not generate messages or unread counts.
  await status(200, put(`${prefix}/comments/${replyTarget}/likes`, owner));
  // Other user liking owner's comment creates a 'like' message.
  await status(200, put(`${prefix}/comments/${replyTarget}/likes`, admin));
  assert.equal((await readUnread(owner)).unread, 2);
  const ownerMessages = await readMessages(owner);
  assert.equal(ownerMessages.unreadCount, 2);
  assert.deepEqual(
    ownerMessages.items.map(({ kind }) => kind),
    ['like', 'reply'],
  );
  assert.equal(ownerMessages.items[0].targetExcerpt, '等待回复的窗口评价');
  assert.equal(ownerMessages.items[0].commentId, replyTarget);
  assert.equal(ownerMessages.items[0].nickname, accounts[2].nickname);
  assert.equal(ownerMessages.items[0].unread, true);
  assert.equal(ownerMessages.items[1].commentId, direct.id);
  assert.equal(ownerMessages.items[1].body, '对你的窗口评价的回复');
  assert.equal(ownerMessages.items[1].unread, true);
  assert.equal('campusAccount' in ownerMessages.items[0], false);
  // Other user received both a nested reply from admin AND a like from owner on direct.id.
  assert.equal((await readUnread(other)).unread, 2);
  const readResult = await (await status(200, post(`${messagesPath}/read`, owner))).json();
  assert.deepEqual(readResult, { ok: true, unread: 0 });
  assert.equal((await readUnread(owner)).unread, 0);
  assert.equal((await readMessages(owner)).items.every((item) => item.unread === false), true);
  // New like after marking read increments unread count to 1.
  await status(200, put(`${prefix}/comments/${replyTarget}/likes`, other));
  assert.equal((await readUnread(owner)).unread, 1);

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
  const messagePage = await readMessages(owner);
  const olderMessages = await readMessages(owner, `?before=${messagePage.next}`);
  assert.equal(messagePage.items.length, 20);
  assert.equal(
    new Set([...messagePage.items, ...olderMessages.items].map(({ id }) => id)).size,
    23,
  );
  assert.equal(olderMessages.next, null);

  const overview = async () => (await status(200, call(`${adminPath}/overview`, admin))).json();
  const statsBefore = await overview();
  assert.deepEqual(statsBefore.coverage, {
    total: initialCoverage.total,
    photographed: initialCoverage.photographed + 1,
    verified: initialCoverage.verified + 1,
  });
  assert.ok(statsBefore.totalUsers >= 3);
  assert.ok(statsBefore.todayUsers >= 3);
  assert.equal(statsBefore.byLikes.find((row) => row.id === stall)?.count, 1);
  assert.ok(statsBefore.stallLikes >= 1);
  assert.ok(statsBefore.stallFavorites >= 1);
  const yesterday = await db.query(
    `INSERT INTO app.comments(user_id,stall_id,body,created_at)
     VALUES((SELECT user_id FROM app.auth_identities WHERE subject=$1),$2,'昨日统计测试',
       (date_trunc('day',now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai') - interval '1 second')
     RETURNING id`,
    [identities[0], stall],
  );
  const oldComment = yesterday.rows[0].id;
  const modRoot = await sendReply(owner, null, '巡检测试 评论正文');
  const modBranch = await sendReply(other, modRoot.id, '巡检测试 子回复');
  const nestedForm = new FormData();
  nestedForm.set('parentId', modBranch.id);
  nestedForm.set('body', '巡检测试 违规配图');
  nestedForm.append('photos', validImage, 'nested.png');
  const modNested = await (await status(201,
    call(`${endpoint}/comments`, other, { method: 'POST', body: nestedForm }),
  )).json();
  await status(200, put(`${prefix}/comments/${modNested.id}/likes`, admin));
  const statsAfter = await overview();
  assert.equal(statsAfter.todayComments, statsBefore.todayComments + 3);
  assert.equal(statsAfter.publicComments, statsBefore.publicComments + 4);
  assert.equal(statsAfter.userImages, statsBefore.userImages + 1);
  assert.equal(statsAfter.todayImages, statsBefore.todayImages + 1);
  assert.equal(statsAfter.byComments.find((row) => row.id === stall).count,
    statsBefore.byComments.find((row) => row.id === stall).count + 4);
  assert.ok(statsAfter.byComments.length <= 10 && statsAfter.byLikes.length <= 10);
  assert.equal(statsAfter.trend.length, 7);
  assert.equal(statsAfter.trend.at(-1).users, statsAfter.todayUsers);
  assert.equal(statsAfter.trend.at(-1).comments, statsAfter.todayComments);
  assert.equal(statsAfter.trend.at(-2).comments, statsBefore.trend.at(-2).comments + 1);

  const moderationList = async (query) =>
    (await status(200, call(`${adminPath}/comments?${new URLSearchParams({ stallId: stall, ...query })}`, admin))).json();
  const list = await moderationList({ q: '违规配图', status: 'approved' });
  assert.equal(list.items.length, 1);
  const moderated = list.items[0];
  assert.equal(moderated.id, modNested.id);
  assert.equal(moderated.nickname, accounts[1].nickname);
  assert.equal(moderated.authorAccount, identities[1]);
  assert.equal(moderated.stallName, profile.name);
  assert.equal(moderated.likes, 1);
  assert.equal('campusAccount' in moderated || 'user_id' in moderated, false);
  // Single comment admin lookup for direct jump from stall comments.
  await rejectAdmin(403, call(`${adminPath}/comments/${modNested.id}`, other));
  const singleMod = await (await status(200, call(`${adminPath}/comments/${modNested.id}`, admin))).json();
  assert.equal(singleMod.id, modNested.id);
  assert.equal(singleMod.authorAccount, identities[1]);
  // Public comment feed exposes authorAccount ONLY to admins, never to anonymous or regular users.
  const anonFeed = await feed('comments');
  const memberFeed = await feed('comments', other);
  const adminFeed = await feed('comments', admin);
  const adminRoot = adminFeed.items.find((item) => item.id === modRoot.id);
  const anonRoot = anonFeed.items.find((item) => item.id === modRoot.id);
  const memberRoot = memberFeed.items.find((item) => item.id === modRoot.id);
  assert.equal(adminRoot.authorAccount, identities[0]);
  assert.equal(adminRoot.replies.find((reply) => reply.id === modNested.id)?.authorAccount, identities[1]);
  assert.equal('authorAccount' in anonRoot, false);
  assert.equal('authorAccount' in memberRoot, false);
  assert.equal('authorAccount' in anonRoot.replies[0], false);
  // Registered users list & search (admin-only).
  await rejectAdmin(403, call(`${adminPath}/users`, other));
  const usersRes = await (await status(200, call(`${adminPath}/users?${new URLSearchParams({ q: identities[0] })}`, admin))).json();
  assert.equal(usersRes.items.length, 1);
  assert.equal(usersRes.items[0].username, identities[0]);
  assert.equal(usersRes.items[0].nickname, '窗口测试员');
  assert.ok(usersRes.items[0].comments >= 1);
  // User activity log (admin-only) tracks register, comment, reply, likes, nickname, etc.
  await rejectAdmin(403, call(`${adminPath}/activities`, other));
  const registerActs = await (await status(200, call(`${adminPath}/activities?${new URLSearchParams({ action: 'register', account: identities[0] })}`, admin))).json();
  assert.equal(registerActs.items.length, 1);
  assert.equal(registerActs.items[0].username, identities[0]);
  assert.equal(registerActs.items[0].nickname, '窗口测试员');
  assert.equal(registerActs.items[0].action, 'register');
  const commentActs = await (await status(200, call(`${adminPath}/activities?${new URLSearchParams({ action: 'comment', account: identities[0] })}`, admin))).json();
  assert.ok(commentActs.items.some((row) => row.targetId === modRoot.id && row.stallName === profile.name));
  // Site presence heartbeat & online count.
  await status(403, call(`${prefix}/presence`, null, { method: 'POST', json: { clientId: 'anon-client-01' }, headers: { Origin: 'https://wrong.example' } }));
  await rejectAdmin(403, call(`${adminPath}/presence`, other));
  await status(200, post(`${prefix}/presence`, null, { clientId: 'anon-client-01' }));
  await status(200, post(`${prefix}/presence`, owner, { clientId: 'owner-client-01' }));
  const onlineNow = await (await status(200, call(`${adminPath}/presence`, admin))).json();
  assert.deepEqual(onlineNow, { onlineUsers: 2, onlineSignedIn: 1 });
  assert.equal((await overview()).onlineUsers, 2);
  // Same clientId upgrading from anonymous to signed-in deduplicates cleanly.
  await status(200, post(`${prefix}/presence`, other, { clientId: 'anon-client-01' }));
  assert.deepEqual(await (await status(200, call(`${adminPath}/presence`, admin))).json(), { onlineUsers: 2, onlineSignedIn: 2 });
  await status(200, post(`${prefix}/presence`, other, { clientId: 'anon-client-01', leaving: true }));
  assert.deepEqual(await (await status(200, call(`${adminPath}/presence`, admin))).json(), { onlineUsers: 1, onlineSignedIn: 1 });
  await status(200, post(`${prefix}/presence`, owner, { clientId: 'owner-client-01', leaving: true }));
  assert.deepEqual((await moderationList({ q: '巡检测试', hasPhotos: '1' })).items.map(({ id }) => id), [modNested.id]);
  const page1 = await moderationList({ q: '分页' });
  const page2 = await moderationList({ q: '分页', before: page1.next });
  const page3 = await moderationList({ q: '分页', before: page2.next });
  assert.equal(page1.items.length, 20);
  assert.equal(page2.items.length, 20);
  assert.equal(page3.next, null);
  assert.equal(new Set([...page1.items, ...page2.items, ...page3.items].map((row) => row.id)).size, 41);
  const adminImage = `${adminPath}/comment-images/${moderated.images[0].id}/file`;
  const publicImage = `${prefix}/images/${moderated.images[0].id}/file`;
  const modPath = `${adminPath}/comments/${modNested.id}`;
  await rejectAdmin(403, call(adminImage, other));
  await rejectAdmin(403, patch(modPath, other, { status: 'rejected' }));
  await rejectAdmin(403, remove(modPath, owner));
  await status(403, call(modPath, admin, {
    method: 'PATCH', json: { status: 'rejected' }, headers: { Origin: 'https://wrong.example' },
  }));
  const recipientUnread = (await readUnread(other)).unread;
  await status(200, patch(modPath, admin, { status: 'rejected', reason: '图片违规', notify: true }));
  await status(200, patch(modPath, admin, { status: 'rejected', reason: '图片违规', notify: true }));
  const notifications = async (token) => (await readMessages(token)).items.filter((item) => item.kind === 'moderation');
  const [rejectedNotice, ...duplicates] = await notifications(other);
  assert.equal(duplicates.length, 0);
  assert.equal(rejectedNotice.body, '你的评论已下架。原因：图片违规');
  assert.equal(rejectedNotice.commentId, null);
  // The previous like notification is hidden with the rejected comment.
  assert.equal((await readUnread(other)).unread, recipientUnread);
  assert.deepEqual(await notifications(owner), []);
  assert.equal((await moderationList({ q: '违规配图', status: 'rejected' })).items[0].id, modNested.id);
  await status(404, call(`${endpoint}/comments/${modNested.id}`));
  await status(404, call(publicImage));
  await status(200, call(publicImage, other));
  await status(200, call(adminImage, admin));
  await status(404, patch(`${prefix}/comments/${modNested.id}`, other, { body: '试图自行恢复' }));
  assert.equal((await (await status(200, call(`${prefix}/mine/comments`, other))).json()).items[0].status, 'rejected');
  assert.equal((await overview()).publicComments, statsAfter.publicComments - 1);
  await status(200, patch(modPath, admin, { status: 'approved' }));
  await status(200, call(publicImage));
  assert.equal((await overview()).publicComments, statsAfter.publicComments);
  await status(200, call(`${adminPath}/comments/${modRoot.id}`, admin,
    { method: 'DELETE', json: { reason: '广告引流', notify: true } },
  ));
  assert.equal((await notifications(owner))[0].body, '你的评论已删除。原因：广告引流');
  await status(200, post(`${messagesPath}/read`, owner));
  await status(404, call(adminImage, admin));
  assert.deepEqual(await readdir(join(photos, 'user')), []);
  assert.deepEqual((await moderationList({ q: '巡检测试' })).items, []);
  const audits = await db.query('SELECT action,detail FROM app.audit_log WHERE target_id=ANY($1) ORDER BY id',
    [[modNested.id, modRoot.id]]);
  assert.deepEqual(audits.rows.map(({ action }) => action), ['moderate_comment', 'moderate_comment', 'delete_comment']);
  assert.equal(audits.rows[0].detail.reason, '图片违规');
  assert.deepEqual(audits.rows[2].detail, { comments: 3, images: 1, notified: true, reason: '广告引流', stallId: stall });
  const recent = await (await status(200, call(`${adminPath}/audit`, admin))).json();
  assert.ok(recent.items.length <= 25);
  assert.equal(recent.items[0].action, 'delete_comment');
  assert.equal(recent.items[0].actor, accounts[2].nickname);
  assert.equal(recent.items[0].stallName, profile.name);
  await status(200, remove(`${adminPath}/comments/${oldComment}`, admin));

  await status(200, put(`${endpoint}/profile`, admin, { ...profile, active: false }));
  assert(!(await readCatalog(db)).stalls.some((row) => row.id === stall));
  await status(404, call(officialFile(imageA)));
  assert.deepEqual((await readReplies(owner)).items, []);
  assert.deepEqual((await readMessages(owner)).items.map((item) => item.kind), ['moderation']);
  assert.equal((await readUnread(owner)).unread, 0);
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
