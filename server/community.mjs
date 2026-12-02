import { asCommunity } from './community-db.mjs';
import { fail, readBytes, readJson, sendJson, text } from './http.mjs';
import { photoByteLimit } from './photo-storage.mjs';
import { publishProfile, readProfile } from './window-profiles.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const pageSize = 20;
const toggleTables = { likes: 'stall_likes', favorites: 'stall_favorites' };
const commentImages = `coalesce((
  SELECT json_agg(json_build_object('id', m.id, 'width', m.width, 'height', m.height)
                  ORDER BY m.created_at,m.id)
  FROM app.media m WHERE m.comment_id=c.id AND m.status='approved'
), '[]'::json) AS images`;
const publicCommentFields = `c.id,c.body,c.created_at AS "createdAt", ${commentImages},
  c.parent_id AS "parentId", c.root_id AS "rootId",
  app.public_nickname(c.user_id) AS nickname,
  app.public_avatar(c.user_id) AS "avatarId",
  app.public_avatar_color(c.user_id) AS "avatarColor",
  CASE WHEN c.reply_to_user_id IS NOT NULL THEN app.public_nickname(c.reply_to_user_id) ELSE NULL END AS "replyToNickname",
  app.comment_like_count(c.id) AS likes,
  EXISTS(SELECT 1 FROM app.comment_likes cl WHERE cl.user_id=$2 AND cl.comment_id=c.id) AS liked,
  coalesce(c.user_id=$2,false) AS own`;

async function readAvatarUpload(req) {
  const bytes = await readBytes(req, photoByteLimit + 32_768);
  let form;
  try {
    form = await new Response(bytes, {
      headers: { 'Content-Type': req.headers['content-type'] },
    }).formData();
  } catch {
    throw fail(400, 'INVALID_COMMENT_FORM');
  }
  const avatar = form.get('avatar');
  if (!(avatar instanceof File) || !avatar.size) throw fail(400, 'INVALID_COMMENT_FORM');
  if (avatar.size > photoByteLimit) throw fail(413, 'BODY_TOO_LARGE');
  return avatar;
}

async function readPhotoComment(req) {
  const bytes = await readBytes(req, photoByteLimit + 32_768);
  let form;
  try {
    form = await new Response(bytes, {
      headers: { 'Content-Type': req.headers['content-type'] },
    }).formData();
  } catch {
    throw fail(400, 'INVALID_COMMENT_FORM');
  }
  const photos = form.getAll('photos');
  if (photos.length > 4) throw fail(400, 'TOO_MANY_PHOTOS');
  if (photos.some((photo) => !(photo instanceof File) || !photo.size))
    throw fail(400, 'INVALID_COMMENT_FORM');
  if (photos.reduce((total, photo) => total + photo.size, 0) > photoByteLimit)
    throw fail(413, 'BODY_TOO_LARGE');
  const rawParent = form.get('parentId');
  const parentId = typeof rawParent === 'string' && rawParent.trim() ? rawParent.trim() : null;
  return { body: text(form.get('body'), 2000), photos, parentId };
}

function paging(url) {
  const cursor = url.searchParams.get('before');
  if (!cursor) return [null, null, pageSize + 1];
  try {
    if (!/^[\w-]{1,200}$/.test(cursor)) throw Error();
    const [date, id] = JSON.parse(Buffer.from(cursor, 'base64url'));
    if (
      !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      !uuid.test(id)
    )
      throw Error();
    return [date, id, pageSize + 1];
  } catch {
    throw fail(400, 'INVALID_CURSOR');
  }
}

function page(rows) {
  const items = rows.slice(0, pageSize);
  const last = items.at(-1);
  const next =
    rows.length > pageSize
      ? Buffer.from(JSON.stringify([last.cursor, last.id])).toString('base64url')
      : null;
  return { items: items.map(({ cursor, ...item }) => item), next };
}

function rateLimit() {
  const counts = new Map();
  let minute = 0;
  return (key, maximum) => {
    const current = Math.floor(Date.now() / 60000);
    if (current !== minute) {
      counts.clear();
      minute = current;
    }
    const count = counts.get(key) || 0;
    if (count >= maximum || (counts.size >= 4096 && !count)) throw fail(429, 'RATE_LIMIT');
    counts.set(key, count + 1);
  };
}

const stallOnline = `SELECT 1 FROM app.stalls s JOIN app.floors f ON f.id=s.floor_id
  JOIN app.venues v ON v.id=f.venue_id WHERE s.id=$1 AND s.active AND v.published`;
async function requireStall(db, id) {
  if (!(await db.query(stallOnline, [id])).rowCount) throw fail(404, 'STALL_NOT_FOUND');
}

export function createCommunityHandler({
  pool,
  auth,
  storage,
  trustProxy = false,
  logError = console.error,
}) {
  const throttle = rateLimit();
  let uploading = 0;
  async function removeFiles(keys) {
    for (const key of keys)
      await storage
        .remove(key)
        .catch((error) => logError('User file cleanup failed:', error.code || error.name));
  }

  async function publishComment(req, run, actor, stall) {
    const hasForm = req.headers['content-type']?.split(';')[0] === 'multipart/form-data';
    if (hasForm) {
      throttle(`upload:${actor.id}`, 4);
      if (uploading >= 3) throw fail(429, 'UPLOAD_BUSY');
      uploading++;
    }
    const files = [];
    let committing = false;
    try {
      let parsed;
      if (hasForm) {
        parsed = await readPhotoComment(req);
      } else {
        const jsonBody = await readJson(req);
        const rawParent = jsonBody.parentId;
        const parentId =
          typeof rawParent === 'string' && rawParent.trim() ? rawParent.trim() : null;
        parsed = { body: text(jsonBody.body, 2000), photos: [], parentId };
      }
      const { body, photos, parentId } = parsed;
      if (parentId && !uuid.test(parentId)) throw fail(400, 'INVALID_PARENT');
      if (photos.length) await run((db) => requireStall(db, stall));
      for (const photo of photos) files.push(await storage.save(photo));
      committing = true;
      return await run(async (db) => {
        await requireStall(db, stall);
        let rootId = null;
        let replyToUserId = null;
        if (parentId) {
          const parentRes = await db.query(
            `SELECT id, user_id, root_id FROM app.comments
             WHERE id=$1 AND stall_id=$2 AND status='approved'`,
            [parentId, stall],
          );
          if (!parentRes.rowCount) throw fail(404, 'CONTENT_NOT_FOUND');
          const parent = parentRes.rows[0];
          rootId = parent.root_id || parent.id;
          replyToUserId = parent.user_id;
        }
        if (files.length) {
          await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,42))', [actor.id]);
          const { rows } = await db.query(
            'SELECT count(*)::int AS count FROM app.media WHERE owner_id=$1',
            [actor.id],
          );
          if (rows[0].count + files.length > 100) throw fail(429, 'UPLOAD_QUOTA');
          const quota = await db.query(
            `INSERT INTO app.upload_usage(user_id,day,uploads)
             VALUES($1,(now() AT TIME ZONE 'Asia/Shanghai')::date,$2)
             ON CONFLICT(user_id,day) DO UPDATE SET uploads=app.upload_usage.uploads+excluded.uploads
             WHERE app.upload_usage.uploads+excluded.uploads<=10 RETURNING uploads`,
            [actor.id, files.length],
          );
          if (!quota.rowCount) throw fail(429, 'UPLOAD_QUOTA');
        }
        const {
          rows: [comment],
        } = await db.query(
          `INSERT INTO app.comments(user_id,stall_id,body,parent_id,root_id,reply_to_user_id)
           VALUES($1,$2,$3,$4,$5,$6) RETURNING id,status,parent_id AS "parentId",root_id AS "rootId"`,
          [actor.id, stall, body, parentId, rootId, replyToUserId],
        );
        for (const file of files)
          await db.query(
            `INSERT INTO app.media(id,owner_id,comment_id,storage_key,mime_type,bytes,sha256,width,height)
             VALUES($1,$2,$3,$4,'image/webp',$5,$6,$7,$8)`,
            [
              file.id,
              actor.id,
              comment.id,
              file.key,
              file.bytes,
              file.sha,
              file.width,
              file.height,
            ],
          );
        return comment;
      });
    } catch (error) {
      if (files.length) {
        if (!committing) {
          await removeFiles(files.map(({ key }) => key));
        } else {
          // Preserve files when a failed connection leaves the commit outcome unknown.
          const present = await run((db) =>
            db.query('SELECT id FROM app.media WHERE id=ANY($1::uuid[])', [
              files.map(({ id }) => id),
            ]),
          ).catch(() => null);
          if (present) {
            const saved = new Set(present.rows.map(({ id }) => id));
            await removeFiles(files.filter(({ id }) => !saved.has(id)).map(({ key }) => key));
          }
        }
      }
      throw error;
    } finally {
      if (hasForm) uploading--;
    }
  }

  return async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      const ip = (trustProxy && req.headers['x-real-ip']) || req.socket.remoteAddress || 'unknown';
      throttle(`ip:${ip}`, 180);
      if (url.pathname.startsWith('/auth/')) {
        if (url.pathname !== '/auth/session') throttle(`auth:${ip}`, 30);
        return await auth.handle(req, res, url);
      }
      const method = req.method;
      const [collection, key, sub, extra, tail] = url.pathname
        .slice('/api/community/'.length)
        .split('/');
      const actor = await auth.actor(req);
      const admin = actor?.role === 'admin';
      const write = !['GET', 'HEAD'].includes(method);
      if (write) {
        auth.checkOrigin(req);
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        if (!auth.writes) throw fail(503, 'WRITES_DISABLED');
        throttle(`write:${actor.id}`, 40);
      }
      const run = (action) => asCommunity(pool, actor, action);
      const json = (data, status = 200) => sendJson(res, status, data);
      if (tail !== undefined || (extra && collection !== 'stalls')) throw fail(404, 'NOT_FOUND');

      if (collection === 'admin' && key === 'stalls' && !sub && method === 'GET') {
        if (!admin) throw fail(403, 'STAFF_REQUIRED');
        const { rows } = await run((db) =>
          db.query(`SELECT s.id,s.active,
          CASE WHEN p.source IS NULL THEN s.name ELSE coalesce(p.name,'待补充') END AS name
          FROM app.stalls s LEFT JOIN app.stall_profiles p ON p.stall_id=s.id ORDER BY s.floor_id,s.id`),
        );
        return json({ items: rows });
      }

      if (collection === 'account' && !key && method === 'PATCH') {
        const nickname = text((await readJson(req)).nickname, 80);
        await run((db) =>
          db.query('UPDATE app.users SET display_name=$1 WHERE id=$2', [nickname, actor.id]),
        );
        return json({ nickname });
      }

      if (collection === 'account' && key === 'stats' && !sub && method === 'GET') {
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        const { rows } = await run((db) =>
          db.query(
            `SELECT
              (SELECT count(*)::int FROM app.comments WHERE user_id=$1) AS comments,
              (SELECT count(*)::int FROM app.stall_favorites WHERE user_id=$1) AS favorites,
              app.user_received_likes($1) AS "receivedLikes"`,
            [actor.id],
          ),
        );
        return json(rows[0]);
      }

      if (collection === 'account' && key === 'avatar' && !sub && method === 'PUT') {
        const hasForm = req.headers['content-type']?.split(';')[0] === 'multipart/form-data';
        if (!hasForm) throw fail(400, 'INVALID_COMMENT_FORM');
        throttle(`upload:${actor.id}`, 8);
        const file = await readAvatarUpload(req);
        const saved = await storage.saveAvatar(file);
        let oldKey = null;
        try {
          oldKey = await run(async (db) => {
            const prev = await db.query('SELECT avatar_key FROM app.users WHERE id=$1 FOR UPDATE', [
              actor.id,
            ]);
            await db.query('UPDATE app.users SET avatar_id=$1, avatar_key=$2 WHERE id=$3', [
              saved.id,
              saved.key,
              actor.id,
            ]);
            return prev.rows[0]?.avatar_key ?? null;
          });
        } catch (error) {
          await removeFiles([saved.key]);
          throw error;
        }
        if (oldKey && oldKey !== saved.key) await removeFiles([oldKey]);
        return json({ avatarId: saved.id });
      }

      if (collection === 'account' && key === 'avatar' && !sub && method === 'DELETE') {
        const oldKey = await run(async (db) => {
          const prev = await db.query('SELECT avatar_key FROM app.users WHERE id=$1 FOR UPDATE', [
            actor.id,
          ]);
          await db.query('UPDATE app.users SET avatar_id=NULL, avatar_key=NULL WHERE id=$1', [
            actor.id,
          ]);
          return prev.rows[0]?.avatar_key ?? null;
        });
        if (oldKey) await removeFiles([oldKey]);
        return json({ avatarId: null });
      }

      if (collection === 'avatars' && uuid.test(key ?? '') && sub === 'file' && method === 'GET') {
        const { rows } = await run((db) =>
          db.query('SELECT app.public_avatar_key($1) AS storage_key', [key]),
        );
        if (!rows[0]?.storage_key) throw fail(404, 'IMAGE_NOT_FOUND');
        return await storage.read(rows[0].storage_key, res, { immutable: true });
      }

      if (collection === 'favorites' && !key && method === 'GET') {
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        const { rows } = await run((db) =>
          db.query(
            `SELECT fav.stall_id AS id, f.id AS "floorId",
          v.id AS "venueId", v.name AS "venueName", f.name AS "floorName",
          CASE WHEN p.source IS NULL THEN s.name ELSE coalesce(p.name,'待补充') END AS name,
          coalesce(s.active AND v.published,false) AS available
          FROM app.stall_favorites fav LEFT JOIN app.stalls s ON s.id=fav.stall_id
          LEFT JOIN app.stall_profiles p ON p.stall_id=s.id LEFT JOIN app.floors f ON f.id=s.floor_id
          LEFT JOIN app.venues v ON v.id=f.venue_id WHERE fav.user_id=$1 ORDER BY fav.created_at DESC,fav.stall_id`,
            [actor.id],
          ),
        );
        return json({ items: rows });
      }

      if (collection === 'stalls' && /^[\w-]{1,100}$/.test(key ?? '') && extra) {
        if (sub !== 'comments' || method !== 'GET' || !uuid.test(extra))
          throw fail(404, 'NOT_FOUND');
        const comment = await run(async (db) => {
          await requireStall(db, key);
          const { rows } = await db.query(
            `SELECT ${publicCommentFields} FROM app.comments c
             WHERE c.stall_id=$1 AND c.id=$3 AND c.status='approved'`,
            [key, actor?.id, extra],
          );
          return rows[0];
        });
        if (!comment) throw fail(404, 'CONTENT_NOT_FOUND');
        return json(comment);
      }

      if (collection === 'stalls' && /^[\w-]{1,100}$/.test(key ?? '')) {
        if (['likes', 'favorites'].includes(sub) && ['PUT', 'DELETE'].includes(method)) {
          const table = toggleTables[sub];
          await run(async (db) => {
            if (method === 'PUT') {
              await requireStall(db, key);
              await db.query(
                `INSERT INTO app.${table}(user_id,stall_id) VALUES($1,$2) ON CONFLICT DO NOTHING`,
                [actor.id, key],
              );
            } else
              await db.query(`DELETE FROM app.${table} WHERE user_id=$1 AND stall_id=$2`, [
                actor.id,
                key,
              ]);
          });
          return json({ selected: method === 'PUT' });
        }
        if (sub === 'profile' && ['GET', 'PUT'].includes(method)) {
          if (!admin) throw fail(403, 'STAFF_REQUIRED');
          const profile = method === 'PUT' ? await readJson(req, 96_000) : null;
          return json(
            await run((db) =>
              profile ? publishProfile(db, actor, key, profile) : readProfile(db, key),
            ),
          );
        }
        if (sub === 'state' && method === 'GET') {
          const { rows } = await run(async (db) => {
            await requireStall(db, key);
            return db.query(
              `SELECT app.like_count($1) AS likes,
              EXISTS(SELECT 1 FROM app.stall_likes WHERE user_id=$2 AND stall_id=$1) AS liked,
              EXISTS(SELECT 1 FROM app.stall_favorites WHERE user_id=$2 AND stall_id=$1) AS saved,
              (SELECT count(*)::int FROM app.comments WHERE stall_id=$1 AND status='approved') AS comments`,
              [key, actor?.id],
            );
          });
          return json(rows[0]);
        }
        if (['comments', 'images'].includes(sub) && method === 'GET') {
          const comments = sub === 'comments';
          if (comments) {
            const result = await run(async (db) => {
              await requireStall(db, key);
              const { rows } = await db.query(
                `SELECT ${publicCommentFields},c.created_at::text AS cursor
                 FROM app.comments c
                 WHERE c.stall_id=$1 AND c.status='approved' AND c.parent_id IS NULL
                 AND ($3::timestamptz IS NULL OR (c.created_at,c.id)<($3::timestamptz,$4::uuid))
                 ORDER BY c.created_at DESC,c.id DESC LIMIT $5`,
                [key, actor?.id, ...paging(url)],
              );
              const paged = page(rows);
              const rootIds = paged.items.map((item) => item.id);
              const repliesByRoot = new Map();
              if (rootIds.length) {
                const { rows: replyRows } = await db.query(
                  `SELECT ${publicCommentFields}
                   FROM app.comments c
                   WHERE c.root_id=ANY($1::uuid[]) AND c.status='approved'
                   ORDER BY c.created_at ASC, c.id ASC`,
                  [rootIds, actor?.id],
                );
                for (const reply of replyRows) {
                  const list = repliesByRoot.get(reply.rootId) || [];
                  list.push(reply);
                  repliesByRoot.set(reply.rootId, list);
                }
              }
              const countRes = await db.query(
                `SELECT count(*)::int AS total FROM app.comments WHERE stall_id=$1 AND status='approved'`,
                [key],
              );
              return {
                items: paged.items.map((item) => {
                  const replies = repliesByRoot.get(item.id) || [];
                  return { ...item, replyCount: replies.length, replies };
                }),
                next: paged.next,
                totalCount: countRes.rows[0].total,
              };
            });
            return json(result);
          }
          const { rows } = await run(async (db) => {
            await requireStall(db, key);
            return db.query(
              `SELECT m.id,m.width,m.height,m.comment_id AS "commentId",
                m.created_at AS "createdAt",m.created_at::text AS cursor,
                app.public_nickname(c.user_id) AS nickname,
                app.public_avatar(c.user_id) AS "avatarId",
                app.public_avatar_color(c.user_id) AS "avatarColor"
               FROM app.media m JOIN app.comments c ON c.id=m.comment_id
               WHERE c.stall_id=$1 AND c.status='approved' AND m.status='approved'
               AND ($2::timestamptz IS NULL OR (m.created_at,m.id)<($2::timestamptz,$3::uuid))
               ORDER BY m.created_at DESC,m.id DESC LIMIT $4`,
              [key, ...paging(url)],
            );
          });
          return json(page(rows));
        }
        if (sub === 'comments' && method === 'POST') {
          return json(await publishComment(req, run, actor, key), 201);
        }
      }

      if (collection === 'images' && uuid.test(key ?? '') && sub === 'file' && method === 'GET') {
        const { rows } = await run((db) =>
          db.query(
            `SELECT m.storage_key FROM app.media m
             LEFT JOIN app.comments c ON c.id=m.comment_id
             WHERE m.id=$1 AND (m.owner_id=$2 OR (m.status='approved'
               AND (m.comment_id IS NULL OR c.status='approved') AND EXISTS (
                 SELECT 1 FROM app.stalls s JOIN app.floors f ON f.id=s.floor_id
                 JOIN app.venues v ON v.id=f.venue_id
                 WHERE s.id=coalesce(c.stall_id,m.stall_id) AND s.active AND v.published
               )))`,
            [key, actor?.id],
          ),
        );
        if (!rows[0]) throw fail(404, 'IMAGE_NOT_FOUND');
        return await storage.read(rows[0].storage_key, res);
      }

      if (
        collection === 'comments' &&
        uuid.test(key ?? '') &&
        sub === 'likes' &&
        ['PUT', 'DELETE'].includes(method)
      ) {
        const result = await run(async (db) => {
          if (method === 'PUT') {
            const exists = await db.query(
              `SELECT 1 FROM app.comments WHERE id=$1 AND status='approved'`,
              [key],
            );
            if (!exists.rowCount) throw fail(404, 'CONTENT_NOT_FOUND');
            await db.query(
              'INSERT INTO app.comment_likes(user_id,comment_id) VALUES($1,$2) ON CONFLICT DO NOTHING',
              [actor.id, key],
            );
          } else {
            await db.query('DELETE FROM app.comment_likes WHERE user_id=$1 AND comment_id=$2', [
              actor.id,
              key,
            ]);
          }
          const { rows } = await db.query('SELECT app.comment_like_count($1) AS likes', [key]);
          return { liked: method === 'PUT', likes: rows[0].likes };
        });
        return json(result);
      }

      if (collection === 'comments' && uuid.test(key ?? '') && !sub && method === 'PATCH') {
        const body = text((await readJson(req)).body, 2000);
        const result = await run((db) =>
          db.query(
            `UPDATE app.comments SET body=$2,status='approved',revision=revision+1,updated_at=now()
             WHERE id=$1 AND user_id=$3 RETURNING id`,
            [key, body, actor.id],
          ),
        );
        if (!result.rowCount) throw fail(404, 'CONTENT_NOT_FOUND');
        return json({ ok: true, status: 'approved' });
      }

      if (
        ['comments', 'images'].includes(collection) &&
        uuid.test(key ?? '') &&
        !sub &&
        method === 'DELETE'
      ) {
        const keys = await run(async (db) => {
          if (collection === 'images') {
            const { rows } = await db.query(
              'DELETE FROM app.media WHERE id=$1 AND owner_id=$2 RETURNING storage_key',
              [key, actor.id],
            );
            if (!rows.length) throw fail(404, 'CONTENT_NOT_FOUND');
            return [rows[0].storage_key];
          }
          const comment = await db.query(
            'SELECT id FROM app.comments WHERE id=$1 AND user_id=$2 FOR UPDATE',
            [key, actor.id],
          );
          if (!comment.rowCount) throw fail(404, 'CONTENT_NOT_FOUND');
          const { rows } = await db.query(
            `SELECT storage_key FROM app.media
             WHERE comment_id=$1
                OR comment_id IN (SELECT id FROM app.comments WHERE root_id=$1 OR parent_id=$1)`,
            [key],
          );
          await db.query('DELETE FROM app.comments WHERE id=$1 AND user_id=$2', [key, actor.id]);
          return rows.map(({ storage_key }) => storage_key);
        });
        await removeFiles(keys);
        return json({ ok: true });
      }

      if (collection === 'mine' && key === 'replies' && !sub && method === 'GET') {
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        const [before, id, limit] = paging(url);
        const { rows } = await run((db) =>
          db.query(
            `SELECT ${publicCommentFields}, c.stall_id AS "stallId", left(parent.body, 160) AS "parentExcerpt",
               c.created_at::text AS cursor
             FROM app.comments c JOIN app.comments parent ON parent.id=c.parent_id
             JOIN app.stalls s ON s.id=c.stall_id JOIN app.floors f ON f.id=s.floor_id
             JOIN app.venues v ON v.id=f.venue_id
             WHERE parent.user_id=$2 AND c.user_id<>$2 AND parent.stall_id=c.stall_id
               AND parent.status='approved' AND c.status='approved' AND s.active AND v.published
               AND ($1::timestamptz IS NULL OR (c.created_at,c.id)<($1::timestamptz,$3::uuid))
             ORDER BY c.created_at DESC,c.id DESC LIMIT $4`,
            [before, actor.id, id, limit],
          ),
        );
        return json(page(rows));
      }

      if (
        collection === 'mine' &&
        ['comments', 'images'].includes(key) &&
        !sub &&
        method === 'GET'
      ) {
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        const comments = key === 'comments';
        const { rows } = await run((db) =>
          comments
            ? db.query(
                `SELECT c.id,c.status,c.stall_id AS "stallId",c.body,${commentImages},
                  c.parent_id AS "parentId", c.root_id AS "rootId",
                  CASE WHEN c.reply_to_user_id IS NOT NULL THEN app.public_nickname(c.reply_to_user_id) ELSE NULL END AS "replyToNickname",
                  app.comment_like_count(c.id) AS likes,
                  EXISTS(SELECT 1 FROM app.comment_likes cl WHERE cl.user_id=$4 AND cl.comment_id=c.id) AS liked,
                  app.public_nickname(c.user_id) AS nickname,
                  app.public_avatar(c.user_id) AS "avatarId",
                  app.public_avatar_color(c.user_id) AS "avatarColor",
                  c.created_at AS "createdAt",c.created_at::text AS cursor
                 FROM app.comments c WHERE c.user_id=$4
                 AND ($1::timestamptz IS NULL OR (c.created_at,c.id)<($1::timestamptz,$2::uuid))
                 ORDER BY c.created_at DESC,c.id DESC LIMIT $3`,
                [...paging(url), actor.id],
              )
            : db.query(
                `SELECT m.id,m.status,m.width,m.height,m.comment_id AS "commentId",
                  coalesce(c.stall_id,m.stall_id) AS "stallId",
                  m.created_at AS "createdAt",m.created_at::text AS cursor
                 FROM app.media m LEFT JOIN app.comments c ON c.id=m.comment_id WHERE m.owner_id=$4
                 AND ($1::timestamptz IS NULL OR (m.created_at,m.id)<($1::timestamptz,$2::uuid))
                 ORDER BY m.created_at DESC,m.id DESC LIMIT $3`,
                [...paging(url), actor.id],
              ),
        );
        return json(page(rows));
      }

      throw fail(404, 'NOT_FOUND');
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const expected = error.status || error.code === '55000';
      if (!expected) logError('Community request failed:', error.code || error.name);
      sendJson(res, error.status || 503, {
        error: error.status
          ? error.code
          : error.code === '55000'
            ? 'MAINTENANCE'
            : 'SERVICE_UNAVAILABLE',
      });
    }
  };
}
