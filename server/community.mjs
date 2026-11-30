import { asCommunity } from './community-db.mjs';
import { fail, readJson, sendJson, text } from './http.mjs';
import { publishProfile, readProfile } from './window-profiles.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const pageSize = 20;
const contentTables = { comments: 'comments', images: 'media', reports: 'reports' };
const toggleTables = { likes: 'stall_likes', favorites: 'stall_favorites' };
const reviewStates = {
  comments: ['approved', 'rejected'],
  images: ['approved', 'rejected'],
  reports: ['resolved', 'dismissed'],
};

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
      const [collection, key, sub, extra] = url.pathname.slice('/api/community/'.length).split('/');
      const actor = await auth.actor(req);
      const staff = ['admin', 'moderator'].includes(actor?.role);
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
      if (extra && collection !== 'stalls') throw fail(404, 'NOT_FOUND');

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

      if (collection === 'stalls' && /^[\w-]{1,100}$/.test(key ?? '') && !extra) {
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
          const table = contentTables[sub];
          const field = sub === 'comments' ? 'c.body' : 'c.width,c.height';
          const owner = sub === 'comments' ? 'user_id' : 'owner_id';
          const rows = await run(async (db) => {
            await requireStall(db, key);
            return (
              await db.query(
                `SELECT c.id,${field},c.created_at AS "createdAt",c.created_at::text AS cursor,
              app.public_nickname(c.${owner}) AS nickname, coalesce(c.${owner}=$2,false) AS own
              FROM app.${table} c WHERE c.stall_id=$1 AND c.status='approved'
              AND ($3::timestamptz IS NULL OR (c.created_at,c.id)<($3::timestamptz,$4::uuid))
              ORDER BY c.created_at DESC,c.id DESC LIMIT $5`,
                [key, actor?.id, ...paging(url)],
              )
            ).rows;
          });
          return json(page(rows));
        }
        if (sub === 'comments' && method === 'POST') {
          const body = text((await readJson(req)).body, 2000);
          const { rows } = await run(async (db) => {
            await requireStall(db, key);
            return db.query(
              'INSERT INTO app.comments(user_id,stall_id,body) VALUES($1,$2,$3) RETURNING id,status',
              [actor.id, key, body],
            );
          });
          return json(rows[0], 201);
        }
        if (sub === 'images' && method === 'POST') {
          throttle(`upload:${actor.id}`, 4);
          await run((db) => requireStall(db, key));
          const file = await storage.save(req);
          try {
            await run(async (db) => {
              await requireStall(db, key);
              await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,42))', [actor.id]);
              const inventory = await db.query(
                'SELECT count(*)::int AS count FROM app.media WHERE owner_id=$1',
                [actor.id],
              );
              if (inventory.rows[0].count >= 100) throw fail(429, 'UPLOAD_QUOTA');
              const quota = await db.query(
                `INSERT INTO app.upload_usage(user_id,day,uploads)
                VALUES($1,(now() AT TIME ZONE 'Asia/Shanghai')::date,1) ON CONFLICT(user_id,day)
                DO UPDATE SET uploads=app.upload_usage.uploads+1 WHERE app.upload_usage.uploads<10 RETURNING uploads`,
                [actor.id],
              );
              if (!quota.rowCount) throw fail(429, 'UPLOAD_QUOTA');
              await db.query(
                `INSERT INTO app.media(id,owner_id,stall_id,storage_key,mime_type,bytes,sha256,width,height)
                VALUES($1,$2,$3,$4,'image/webp',$5,$6,$7,$8)`,
                [file.id, actor.id, key, file.key, file.bytes, file.sha, file.width, file.height],
              );
            });
          } catch (error) {
            // If commit was ambiguous, preserve the file until the database can be checked.
            const present = await run((db) =>
              db.query('SELECT id FROM app.media WHERE id=$1', [file.id]),
            ).catch(() => null);
            if (present && !present.rowCount) await storage.remove(file.key).catch(() => {});
            throw error;
          }
          return json({ id: file.id, status: 'pending' }, 201);
        }
      }

      if (collection === 'images' && uuid.test(key ?? '') && sub === 'file' && method === 'GET') {
        const { rows } = await run((db) =>
          db.query(
            `SELECT m.storage_key FROM app.media m
          WHERE m.id=$1 AND (m.owner_id=$2 OR $3::boolean OR (m.status='approved' AND EXISTS
            (SELECT 1 FROM app.stalls s JOIN app.floors f ON f.id=s.floor_id JOIN app.venues v ON v.id=f.venue_id
             WHERE s.id=m.stall_id AND s.active AND v.published)))`,
            [key, actor?.id, staff],
          ),
        );
        if (!rows[0]) throw fail(404, 'IMAGE_NOT_FOUND');
        return await storage.read(rows[0].storage_key, res);
      }

      if (
        ['comments', 'images'].includes(collection) &&
        uuid.test(key ?? '') &&
        !sub &&
        ['PATCH', 'DELETE'].includes(method)
      ) {
        const table = contentTables[collection];
        const owner = collection === 'comments' ? 'user_id' : 'owner_id';
        if (method === 'PATCH' && collection !== 'comments') throw fail(405, 'METHOD_NOT_ALLOWED');
        const body = method === 'PATCH' ? text((await readJson(req)).body, 2000) : null;
        const removedKey = await run(async (db) => {
          const result =
            method === 'PATCH'
              ? await db.query(
                  `UPDATE app.comments SET body=$2,status='pending',revision=revision+1,updated_at=now()
              WHERE id=$1 AND user_id=$3 RETURNING id`,
                  [key, body, actor.id],
                )
              : await db.query(
                  `DELETE FROM app.${table} WHERE id=$1 AND ${owner}=$2 RETURNING ${collection === 'images' ? 'storage_key' : 'id'}`,
                  [key, actor.id],
                );
          if (!result.rowCount) throw fail(404, 'CONTENT_NOT_FOUND');
          return result.rows[0].storage_key;
        });
        if (removedKey)
          await storage
            .remove(removedKey)
            .catch((error) => logError('Private file cleanup failed:', error.code || error.name));
        return json({ ok: true, ...(method === 'PATCH' ? { status: 'pending' } : {}) });
      }

      if (collection === 'reports' && !key && method === 'POST') {
        const { kind, id, reason } = await readJson(req);
        if (!['comments', 'images'].includes(kind) || !uuid.test(id ?? ''))
          throw fail(400, 'INVALID_REPORT');
        const reasonText = text(reason, 1000);
        const field = kind === 'comments' ? 'comment_id' : 'media_id';
        const inserted = await run((db) =>
          db.query(
            `INSERT INTO app.reports(reporter_id,${field},reason)
          SELECT $2,c.id,$3 FROM app.${contentTables[kind]} c JOIN app.stalls s ON s.id=c.stall_id
          JOIN app.floors f ON f.id=s.floor_id JOIN app.venues v ON v.id=f.venue_id
          WHERE c.id=$1 AND c.status='approved' AND s.active AND v.published RETURNING id`,
            [id, actor.id, reasonText],
          ),
        );
        if (!inserted.rowCount) throw fail(404, 'CONTENT_NOT_FOUND');
        return json({ ok: true }, 201);
      }

      if (['mine', 'review'].includes(collection) && Object.hasOwn(contentTables, key ?? '')) {
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        const review = collection === 'review';
        if (review && !staff) throw fail(403, 'STAFF_REQUIRED');
        const table = contentTables[key];
        const owner =
          key === 'comments' ? 'user_id' : key === 'images' ? 'owner_id' : 'reporter_id';
        if (!sub && method === 'GET') {
          const fields =
            key === 'reports'
              ? `c.reason AS body,c.comment_id AS "commentId",c.media_id AS "imageId"
              ${review ? ',(SELECT body FROM app.comments WHERE id=c.comment_id) AS "reportedBody"' : ''}`
              : `c.stall_id AS "stallId",c.revision${key === 'comments' ? ',c.body' : ',c.width,c.height'}`;
          const filter = review
            ? `c.status='${key === 'reports' ? 'open' : 'pending'}'`
            : `c.${owner}=$4`;
          const params = [...paging(url), ...(review ? [] : [actor.id])];
          const { rows } = await run((db) =>
            db.query(
              `SELECT c.id,c.status,${fields},c.created_at AS "createdAt",
            c.created_at::text AS cursor FROM app.${table} c WHERE ${filter}
            AND ($1::timestamptz IS NULL OR (c.created_at,c.id)<($1::timestamptz,$2::uuid))
            ORDER BY c.created_at DESC,c.id DESC LIMIT $3`,
              params,
            ),
          );
          return json(page(rows));
        }
        if (review && uuid.test(sub ?? '') && method === 'PATCH') {
          const { status, revision, remove: takeDown } = await readJson(req);
          if (
            !reviewStates[key].includes(status) ||
            (key !== 'reports' && !Number.isInteger(revision)) ||
            (takeDown !== undefined &&
              (typeof takeDown !== 'boolean' || key !== 'reports' || status !== 'resolved'))
          )
            throw fail(400, 'INVALID_REVIEW');
          await run(async (db) => {
            const sql =
              key === 'reports'
                ? "UPDATE app.reports SET status=$2 WHERE id=$1 AND status='open' RETURNING id,comment_id,media_id"
                : `UPDATE app.${table} SET status=$2 WHERE id=$1 AND status='pending' AND revision=$3 RETURNING id`;
            const result = await db.query(
              sql,
              key === 'reports' ? [sub, status] : [sub, status, revision],
            );
            if (!result.rowCount) throw fail(409, 'REVIEW_CHANGED');
            if (takeDown) {
              const target = result.rows[0];
              const targetTable = target.comment_id ? 'comments' : 'media';
              const targetId = target.comment_id ?? target.media_id;
              await db.query(
                `UPDATE app.${targetTable} SET status='rejected' WHERE id=$1 AND status='approved'`,
                [targetId],
              );
            }
            await db.query(
              'INSERT INTO app.audit_log(actor_id,action,target_id,detail) VALUES($1,$2,$3,$4)',
              [actor.id, `review_${key}`, sub, { status, ...(takeDown ? { takeDown: true } : {}) }],
            );
          });
          return json({ ok: true });
        }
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
