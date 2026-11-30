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
  app.public_nickname(c.user_id) AS nickname, coalesce(c.user_id=$2,false) AS own`;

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
  return { body: text(form.get('body'), 2000), photos };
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
      const { body, photos } = hasForm
        ? await readPhotoComment(req)
        : { body: text((await readJson(req)).body, 2000), photos: [] };
      if (photos.length) await run((db) => requireStall(db, stall));
      for (const photo of photos) files.push(await storage.save(photo));
      committing = true;
      return await run(async (db) => {
        await requireStall(db, stall);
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
          'INSERT INTO app.comments(user_id,stall_id,body) VALUES($1,$2,$3) RETURNING id,status',
          [actor.id, stall, body],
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
              EXISTS(SELECT 1 FROM app.stall_favorites WHERE user_id=$2 AND stall_id=$1) AS saved`,
              [key, actor?.id],
            );
          });
          return json(rows[0]);
        }
        if (['comments', 'images'].includes(sub) && method === 'GET') {
          const comments = sub === 'comments';
          const { rows } = await run(async (db) => {
            await requireStall(db, key);
            return comments
              ? db.query(
                  `SELECT ${publicCommentFields},c.created_at::text AS cursor
                   FROM app.comments c WHERE c.stall_id=$1 AND c.status='approved'
                   AND ($3::timestamptz IS NULL OR (c.created_at,c.id)<($3::timestamptz,$4::uuid))
                   ORDER BY c.created_at DESC,c.id DESC LIMIT $5`,
                  [key, actor?.id, ...paging(url)],
                )
              : db.query(
                  `SELECT m.id,m.width,m.height,m.comment_id AS "commentId",
                    m.created_at AS "createdAt",m.created_at::text AS cursor,
                    app.public_nickname(c.user_id) AS nickname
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
          const { rows } = await db.query('SELECT storage_key FROM app.media WHERE comment_id=$1', [
            key,
          ]);
          await db.query('DELETE FROM app.comments WHERE id=$1 AND user_id=$2', [key, actor.id]);
          return rows.map(({ storage_key }) => storage_key);
        });
        await removeFiles(keys);
        return json({ ok: true });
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
