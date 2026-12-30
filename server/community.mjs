import { createHash, randomUUID } from 'node:crypto';
import { asCommunity } from './community-db.mjs';
import {
  feedbackCategories, feedbackCsv, feedbackFilters, feedbackFilterSql, feedbackOptions, feedbackSources,
} from './feedback-admin.mjs';
import { fail, readBytes, readJson, sendJson, text } from './http.mjs';
import { photoByteLimit, photoFormat } from './photo-storage.mjs';
import fieldPhotos from '../src/data/window-photo-keys.json' with { type: 'json' };
import {
  lockProfile, officialImageLimit, officialImagesSql, officialUploadKey, publishProfile, readProfile,
} from './window-profiles.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const stallId = /^[\w-]{1,100}$/;
const clientIdPattern = /^[\w-]{8,64}$/;
const messageKey = /^(?:(?:reply|moderation):[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|like:[a-f0-9]{32})$/i;
const positiveInt = /^[1-9]\d{0,18}$/;
const activityActions = new Set([
  'register',
  'login',
  'logout',
  'comment',
  'reply',
  'edit_comment',
  'delete_comment',
  'like_comment',
  'unlike_comment',
  'like_stall',
  'unlike_stall',
  'favorite_stall',
  'unfavorite_stall',
  'update_nickname',
  'update_avatar',
  'reset_avatar',
]);
const presenceTtlMs = 75_000;
const presenceMaxEntries = 10_000;
const pageSize = 20;
const feedbackAttachmentLimit = 3;
const toggleTables = { likes: 'stall_likes', favorites: 'stall_favorites' };
async function adminStalls(db) {
  const { rows } = await db.query(`SELECT s.id,s.active,v.id AS "venueId",v.name AS "venueName",
    f.id AS "floorId",f.name AS "floorName",p.window_number AS number,p.source,
    cardinality(${officialImagesSql('p')})>0 AS "hasOfficialPhotos",
    CASE WHEN p.source IS NULL THEN s.name ELSE coalesce(p.name,'待补充') END AS name
    FROM app.stalls s JOIN app.floors f ON f.id=s.floor_id JOIN app.venues v ON v.id=f.venue_id
    LEFT JOIN app.stall_profiles p ON p.stall_id=s.id ORDER BY v.name,f.level,s.id`);
  return rows.map((row) => ({
    ...row,
    hasPhotos: row.hasOfficialPhotos || Object.hasOwn(fieldPhotos, row.id),
  }));
}

function moderationOptions(input) {
  if (input.notify !== undefined && typeof input.notify !== 'boolean') throw fail(400, 'INVALID_NOTIFICATION');
  return [text(input.reason, 1000, true), input.notify === true];
}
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
const commentFieldsFor = (isAdmin) =>
  isAdmin ? `${publicCommentFields}, app.admin_user_account(c.user_id) AS "authorAccount"` : publicCommentFields;
async function logActivity(db, action, stall = null, targetId = null, detail = {}) {
  await db.query('SELECT app.log_user_activity($1,$2,$3,$4::jsonb)', [
    action,
    stall,
    targetId,
    JSON.stringify(detail),
  ]);
}

async function readUploadForm(req, invalidForm = 'INVALID_COMMENT_FORM') {
  if (req.headers['content-type']?.split(';')[0] !== 'multipart/form-data')
    throw fail(400, invalidForm);
  const bytes = await readBytes(req, photoByteLimit + 32_768);
  try {
    return await new Response(bytes, {
      headers: { 'Content-Type': req.headers['content-type'] },
    }).formData();
  } catch {
    throw fail(400, invalidForm);
  }
}

async function readFeedbackAttachments(files) {
  if (files.length > feedbackAttachmentLimit) throw fail(400, 'TOO_MANY_ATTACHMENTS');
  if (files.some((file) => !(file instanceof File) || !file.size))
    throw fail(400, 'INVALID_FEEDBACK_FORM');
  if (files.reduce((total, file) => total + file.size, 0) > photoByteLimit)
    throw fail(413, 'BODY_TOO_LARGE');

  const attachments = [];
  for (const file of files) {
    const contents = Buffer.from(await file.arrayBuffer());
    const image = photoFormat(contents);
    const pdf = /^%PDF-[12]\.[0-9][\r\n]/.test(contents.toString('latin1', 0, 9));
    const contentType = image ? `image/${image}` : pdf ? 'application/pdf' : '';
    if (!contentType || (file.type && file.type !== 'application/octet-stream' && file.type !== contentType))
      throw fail(415, 'UNSUPPORTED_ATTACHMENT');
    const extension = image === 'jpeg' ? '.jpg' : `.${image || 'pdf'}`;
    const stem = file.name.split(/[\\/]/).at(-1).replace(/\.[^.]*$/u, '')
      .replace(/[<>:"|?*\p{Cc}\p{Cf}]/gu, '_').trim();
    const name = [...(stem || 'attachment')].slice(0, 120 - extension.length).join('') + extension;
    attachments.push({ name, contentType, contents });
  }
  return attachments;
}

function optionalFeedbackId(value, pattern, error) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !pattern.test(value)) throw fail(400, error);
  return value;
}

async function feedbackLocationNames(db, venue, stall) {
  if (!venue) return { venueName: null, stallName: null };
  const { rows: [place] } = await db.query(
    `SELECT v.name AS "venueName",coalesce(p.name,s.name) AS "stallName"
     FROM app.venues v
     LEFT JOIN (app.stalls s JOIN app.floors f ON f.id=s.floor_id)
       ON f.venue_id=v.id AND s.id=$2 AND s.active
     LEFT JOIN app.stall_profiles p ON p.stall_id=s.id
     WHERE v.id=$1 AND v.published AND ($2::text IS NULL OR s.id IS NOT NULL)`,
    [venue, stall],
  );
  if (!place) throw fail(400, 'INVALID_FEEDBACK_LOCATION');
  return place;
}

async function readAvatarUpload(req) {
  const avatar = (await readUploadForm(req)).get('avatar');
  if (!(avatar instanceof File) || !avatar.size) throw fail(400, 'INVALID_COMMENT_FORM');
  if (avatar.size > photoByteLimit) throw fail(413, 'BODY_TOO_LARGE');
  return avatar;
}

function readPhotos(form, limit, limitError) {
  const photos = form.getAll('photos');
  if (photos.length > limit) throw fail(400, limitError);
  if (photos.some((photo) => !(photo instanceof File) || !photo.size))
    throw fail(400, 'INVALID_COMMENT_FORM');
  if (photos.reduce((total, photo) => total + photo.size, 0) > photoByteLimit)
    throw fail(413, 'BODY_TOO_LARGE');
  return photos;
}

async function readPhotoComment(req) {
  const form = await readUploadForm(req);
  const photos = readPhotos(form, 4, 'TOO_MANY_PHOTOS');
  const rawParent = form.get('parentId');
  const parentId = typeof rawParent === 'string' && rawParent.trim() ? rawParent.trim() : null;
  return { body: text(form.get('body'), 2000), photos, parentId };
}

function paging(url, idPattern = uuid) {
  const cursor = url.searchParams.get('before');
  if (!cursor) return [null, null, pageSize + 1];
  try {
    if (!/^[\w-]{1,220}$/.test(cursor)) throw Error();
    const [date, id] = JSON.parse(Buffer.from(cursor, 'base64url'));
    const rawId = typeof id === 'number' ? String(id) : id;
    if (
      !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      typeof rawId !== 'string' ||
      !idPattern.test(rawId)
    )
      throw Error();
    return [date, rawId, pageSize + 1];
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
  const visitors = new Map();
  let uploading = 0;

  function pruneVisitors(now) {
    for (const [key, entry] of visitors) {
      if (now - entry.lastSeen > presenceTtlMs) visitors.delete(key);
    }
  }
  function touchVisitor(actor, clientId, leaving = false) {
    const now = Date.now();
    pruneVisitors(now);
    const anonKey = `anon:${clientId}`;
    if (leaving) {
      visitors.delete(anonKey);
      if (actor) {
        const userKey = `user:${actor.id}`;
        if (visitors.get(userKey)?.clientId === clientId) visitors.delete(userKey);
      }
      return;
    }
    if (actor) {
      visitors.delete(anonKey);
      const userKey = `user:${actor.id}`;
      if (!visitors.has(userKey) && visitors.size >= presenceMaxEntries) return;
      visitors.set(userKey, { lastSeen: now, signedIn: true, clientId });
    } else {
      if (!visitors.has(anonKey) && visitors.size >= presenceMaxEntries) return;
      visitors.set(anonKey, { lastSeen: now, signedIn: false, clientId });
    }
  }
  function presenceStats() {
    pruneVisitors(Date.now());
    let onlineSignedIn = 0;
    for (const entry of visitors.values()) {
      if (entry.signedIn) onlineSignedIn++;
    }
    return { onlineUsers: visitors.size, onlineSignedIn };
  }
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
        await logActivity(db, parentId ? 'reply' : 'comment', stall, comment.id, {
          excerpt: body.slice(0, 120),
          photos: files.length,
        });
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

  async function uploadOfficialPhotos(req, run, actor, id) {
    throttle(`official-upload:${actor.id}`, 8);
    if (uploading >= 3) throw fail(429, 'UPLOAD_BUSY');
    uploading++;
    const files = [];
    let committing = false;
    try {
      const photos = readPhotos(await readUploadForm(req), officialImageLimit, 'TOO_MANY_OFFICIAL_IMAGES');
      if (!photos.length) throw fail(400, 'INVALID_COMMENT_FORM');
      for (const photo of photos) files.push(await storage.save(photo, 'official-upload'));
      committing = true;
      await run(async (db) => {
        await lockProfile(db, id);
        const draft = await db.query(
          `SELECT count(*)::int AS count FROM app.stall_official_uploads u
           WHERE u.stall_id=$1 AND u.uploaded_by=$2 AND NOT EXISTS (
             SELECT 1 FROM app.stall_profiles p WHERE p.stall_id=u.stall_id
               AND ('official-upload/' || u.id || '.webp')=ANY(p.official_images))`,
          [id, actor.id],
        );
        if (draft.rows[0].count + files.length > officialImageLimit * 2)
          throw fail(400, 'TOO_MANY_OFFICIAL_IMAGES');
        await db.query(
          'INSERT INTO app.stall_official_uploads(id,stall_id,uploaded_by) SELECT unnest($1::uuid[]),$2,$3',
          [files.map(({ id }) => id), id, actor.id],
        );
      });
      return { photoKeys: files.map(({ key }) => key) };
    } catch (error) {
      if (files.length && !committing) await removeFiles(files.map(({ key }) => key));
      if (files.length && committing) {
        const present = await run((db) => db.query(
          'SELECT id FROM app.stall_official_uploads WHERE id=ANY($1::uuid[])',
          [files.map(({ id }) => id)],
        )).catch(() => null);
        if (present) {
          const saved = new Set(present.rows.map(({ id }) => id));
          await removeFiles(files.filter(({ id }) => !saved.has(id)).map(({ key }) => key));
        }
      }
      throw error;
    } finally {
      uploading--;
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
      const parts = url.pathname.slice('/api/community/'.length).split('/');
      const [collection, key, sub, extra, tail] = parts;
      const actor = await auth.actor(req);
      const admin = actor?.role === 'admin';
      const write = !['GET', 'HEAD'].includes(method);
      const json = (data, status = 200) => sendJson(res, status, data);
      if (collection === 'presence' && key === undefined && method === 'POST') {
        auth.checkOrigin(req);
        const input = await readJson(req, 512);
        const clientId = typeof input.clientId === 'string' ? input.clientId.trim() : '';
        if (!clientIdPattern.test(clientId)) throw fail(400, 'INVALID_CLIENT_ID');
        touchVisitor(actor, clientId, input.leaving === true);
        return json({ ok: true });
      }
      if (collection === 'admin' || (collection === 'stalls' && sub === 'profile')) {
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        if (!admin) throw fail(403, 'STAFF_REQUIRED');
      }
      if (write) {
        auth.checkOrigin(req);
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        if (!auth.writes) throw fail(503, 'WRITES_DISABLED');
        throttle(`write:${actor.id}`, 40);
      }
      const run = (action) => asCommunity(pool, actor, action);
      if (parts.length > 5) throw fail(404, 'NOT_FOUND');
      if (collection === 'feedback' && key === undefined && method === 'POST') {
        const hasForm = req.headers['content-type']?.split(';')[0] === 'multipart/form-data';
        if (hasForm) {
          if (uploading >= 3) throw fail(429, 'UPLOAD_BUSY');
          uploading++;
        }
        try {
          const form = hasForm ? await readUploadForm(req, 'INVALID_FEEDBACK_FORM') : null;
          const input = form ? Object.fromEntries(form) : await readJson(req);
          const { category, location: rawLocation, body: rawBody } = input;
          const source = input.source ?? null;
          if (typeof category !== 'string' || !Object.hasOwn(feedbackCategories, category))
            throw fail(400, 'INVALID_FEEDBACK_CATEGORY');
          if (source !== null && (typeof source !== 'string' || !Object.hasOwn(feedbackSources, source)))
            throw fail(400, 'INVALID_FEEDBACK_SOURCE');
          const location = text(typeof rawLocation === 'string' ? rawLocation.trim() : rawLocation, 120, true) ?? '';
          const body = text(rawBody, 2000);
          const venue = optionalFeedbackId(input.venueId, stallId, 'INVALID_FEEDBACK_LOCATION');
          const stall = optionalFeedbackId(input.stallId, stallId, 'INVALID_FEEDBACK_LOCATION');
          if (stall && !venue) throw fail(400, 'INVALID_FEEDBACK_LOCATION');
          const submission = optionalFeedbackId(input.submissionId, uuid, 'INVALID_FEEDBACK_SUBMISSION')?.toLowerCase();
          const attachments = form ? await readFeedbackAttachments(form.getAll('attachments')) : [];
          const fingerprint = submission ? createHash('sha256').update(JSON.stringify([
            category, location, body, venue, stall,
            attachments.map(({ name, contentType, contents }) => [
              name, contentType, createHash('sha256').update(contents).digest('hex'),
            ]),
            ...(source ? [source] : []),
          ])).digest('hex') : null;
          const result = await run(async (db) => {
            if (submission) {
              // Wait for any concurrent copy before looking up the committed submission.
              await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 61))', [
                `${actor.id}:${submission}`,
              ]);
              const { rows: [previous] } = await db.query('SELECT * FROM app.find_feedback_submission($1)', [submission]);
              if (previous) {
                if (previous.fingerprint !== fingerprint) throw fail(409, 'FEEDBACK_SUBMISSION_CONFLICT');
                return { id: previous.id, status: 200 };
              }
            }
            const { venueName, stallName } = await feedbackLocationNames(db, venue, stall);
            const id = randomUUID();
            await db.query(
              `INSERT INTO app.feedback(id,user_id,category,location,body,
               venue_id,stall_id,venue_name,stall_name,submission_id,submission_fingerprint,source)
               VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
              [id, actor.id, category, location, body, venue, stall, venueName, stallName, submission, fingerprint, source],
            );
            for (const [index, { name, contentType, contents }] of attachments.entries()) {
              await db.query(
                `INSERT INTO app.feedback_attachments(id,feedback_id,user_id,position,name,content_type,contents)
                 VALUES($1,$2,$3,$4,$5,$6,$7)`,
                [randomUUID(), id, actor.id, index + 1, name, contentType, contents],
              );
            }
            return { id, status: 201 };
          });
          return json({ id: result.id }, result.status);
        } finally {
          if (hasForm) uploading--;
        }
      }
      if (collection === 'admin' && key === 'feedback') {
        if (sub === undefined && method === 'GET') {
          const filters = feedbackFilters(url.searchParams);
          const { rows } = await run((db) => db.query(
            `SELECT f.id,f.category,f.location,f.body,f.status,f.source,f.created_at AS "createdAt",
               f.processed_at AS "processedAt",f.created_at::text AS cursor,
               f.venue_id AS "venueId",f.stall_id AS "stallId",
               f.venue_name AS "venueName",f.stall_name AS "stallName",
               coalesce((SELECT json_agg(json_build_object('id',a.id,'name',a.name,
                 'contentType',a.content_type,'bytes',a.bytes) ORDER BY a.position)
                 FROM app.feedback_attachments a WHERE a.feedback_id=f.id),'[]'::json) AS attachments
             FROM app.feedback f WHERE ${feedbackFilterSql}
               AND ($7::timestamptz IS NULL OR (f.created_at,f.id)<($7::timestamptz,$8::uuid))
             ORDER BY f.created_at DESC,f.id DESC LIMIT $9`,
            [...filters, ...paging(url)],
          ));
          return json(page(rows));
        }
        if (sub === 'options' && extra === undefined && method === 'GET') {
          return json(await run(feedbackOptions));
        }
        if (sub === 'export' && extra === undefined && method === 'GET') {
          const filters = feedbackFilters(url.searchParams);
          const csv = await run((db) => feedbackCsv(db, filters));
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="feedback.csv"',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          return res.end(csv);
        }
        if (extra === 'attachments' && uuid.test(sub ?? '') && uuid.test(tail ?? '') && method === 'GET') {
          const { rows: [attachment] } = await run((db) => db.query(
            'SELECT name,contents FROM app.feedback_attachments WHERE feedback_id=$1 AND id=$2',
            [sub, tail],
          ));
          if (!attachment) throw fail(404, 'NOT_FOUND');
          const filename = encodeURIComponent(attachment.name).replace(/['()*]/g, (char) =>
            `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
          );
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': attachment.contents.length,
            'Content-Disposition': `attachment; filename*=UTF-8''${filename}`,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          return res.end(attachment.contents);
        }
        if (uuid.test(sub ?? '') && extra === undefined && method === 'PATCH') {
          const input = await readJson(req);
          if (input.status !== 'processed') throw fail(400, 'INVALID_FEEDBACK_STATUS');
          const { rows: [feedback] } = await run((db) => db.query(
            `UPDATE app.feedback SET status='processed',processed_at=coalesce(processed_at,now())
             WHERE id=$1 RETURNING id,status,processed_at AS "processedAt"`,
            [sub],
          ));
          if (!feedback) throw fail(404, 'NOT_FOUND');
          return json(feedback);
        }
      }
      if (collection === 'admin' && key === 'overview' && sub === undefined && method === 'GET') {
        return json(await run(async (db) => {
          const { rows: [row] } = await db.query('SELECT app.admin_overview() AS overview,app.admin_activity_week() AS trend');
          const stalls = await adminStalls(db);
          return {
            ...row.overview,
            ...presenceStats(),
            trend: row.trend,
            coverage: {
              total: stalls.length,
              photographed: stalls.filter((stall) => stall.hasPhotos).length,
              verified: stalls.filter((stall) => stall.source === 'verified').length,
            },
          };
        }));
      }
      if (collection === 'admin' && key === 'presence' && sub === undefined && method === 'GET') {
        return json(presenceStats());
      }
      if (collection === 'admin' && key === 'users' && sub === undefined && method === 'GET') {
        const q = text(url.searchParams.get('q')?.trim(), 200, true);
        const [before, reg, limit] = paging(url, positiveInt);
        const { rows } = await run((db) =>
          db.query('SELECT * FROM app.admin_users($1,$2::timestamptz,$3::bigint,$4::integer)', [
            q,
            before,
            reg,
            limit,
          ]),
        );
        return json(page(rows.map(({ id, item, cursor }) => ({ ...item, id: Number(id), cursor }))));
      }
      if (collection === 'admin' && key === 'activities' && sub === undefined && method === 'GET') {
        const actionFilter = url.searchParams.get('action') || null;
        const q = text(url.searchParams.get('q')?.trim(), 200, true);
        const accountFilter = text(url.searchParams.get('account')?.trim(), 200, true);
        if (actionFilter && !activityActions.has(actionFilter)) throw fail(400, 'INVALID_FILTER');
        const [before, id, limit] = paging(url, positiveInt);
        const { rows } = await run((db) =>
          db.query(
            'SELECT * FROM app.admin_user_activities($1,$2,$3,$4::timestamptz,$5::bigint,$6::integer)',
            [actionFilter, q, accountFilter, before, id, limit],
          ),
        );
        return json(page(rows.map(({ item, cursor }) => ({ ...item, cursor }))));
      }
      if (collection === 'admin' && key === 'audit' && sub === undefined && method === 'GET') {
        const { rows } = await run((db) => db.query('SELECT app.admin_recent_operations() AS items'));
        return json(rows[0]);
      }
      if (collection === 'admin' && key === 'stalls' && sub === undefined && method === 'GET') {
        return json({ items: await run(adminStalls) });
      }
      if (collection === 'admin' && key === 'stalls' && stallId.test(sub ?? '') && extra === 'photos') {
        if (tail === undefined && method === 'POST')
          return json(await uploadOfficialPhotos(req, run, actor, sub), 201);
        if (tail === undefined && method === 'GET') {
          const { rows } = await run((db) => db.query(
            `SELECT u.id FROM app.stall_official_uploads u WHERE u.stall_id=$1 AND u.uploaded_by=$2
             AND NOT EXISTS (SELECT 1 FROM app.stall_profiles p WHERE p.stall_id=u.stall_id
               AND ('official-upload/' || u.id || '.webp')=ANY(p.official_images))
             ORDER BY u.id`,
            [sub, actor.id],
          ));
          return json({ photoKeys: rows.map(({ id }) => officialUploadKey(id)) });
        }
        if (method === 'DELETE' && uuid.test(tail ?? '')) {
          const deleted = await run(async (db) => {
            await lockProfile(db, sub);
            const profile = await readProfile(db, sub);
            if (profile.photoKeys.includes(officialUploadKey(tail.toLowerCase())))
              throw fail(409, 'PHOTO_ALREADY_PUBLISHED');
            return db.query(
              'DELETE FROM app.stall_official_uploads WHERE stall_id=$1 AND uploaded_by=$2 AND id=$3 RETURNING id',
              [sub, actor.id, tail],
            );
          });
          await removeFiles(deleted.rows.map(({ id }) => officialUploadKey(id)));
          return json({ ok: true });
        }
      }
      if (collection === 'admin' && key === 'comments' && sub === undefined && method === 'GET') {
        const filter = url.searchParams.get('stallId') || null;
        const q = text(url.searchParams.get('q')?.trim(), 200, true);
        const status = url.searchParams.get('status') || null;
        const hasPhotos = url.searchParams.get('hasPhotos') === '1';
        if ((filter && !stallId.test(filter)) || (status && !['pending', 'approved', 'rejected'].includes(status)))
          throw fail(400, 'INVALID_FILTER');
        const { rows } = await run((db) => db.query(
          'SELECT * FROM app.admin_comments($1,$2,$3,$4,$5,$6,$7)',
          [filter, q, status, ...paging(url), hasPhotos],
        ));
        return json(page(rows.map(({ item, cursor }) => ({ ...item, cursor }))));
      }
      if (collection === 'admin' && key === 'comments' && uuid.test(sub ?? '') && extra === undefined) {
        if (method === 'GET') {
          const { rows } = await run((db) => db.query('SELECT app.admin_comment_by_id($1) AS item', [sub]));
          if (!rows[0]?.item) throw fail(404, 'CONTENT_NOT_FOUND');
          return json(rows[0].item);
        }
        if (method === 'PATCH') {
          const input = await readJson(req);
          if (!['approved', 'rejected'].includes(input.status)) throw fail(400, 'INVALID_STATUS');
          const [reason, notify] = moderationOptions(input);
          const { rows } = await run((db) => db.query(
            'SELECT app.admin_set_comment_status($1,$2,$3,$4) AS updated',
            [sub, input.status, reason, notify && input.status === 'rejected'],
          ));
          if (!rows[0].updated) throw fail(404, 'CONTENT_NOT_FOUND');
          return json({ ok: true, status: input.status });
        }
        if (method === 'DELETE') {
          const input = req.headers['content-type'] ? await readJson(req) : {};
          const { rows } = await run((db) => db.query(
            'SELECT app.admin_delete_comment($1,$2,$3) AS keys', [sub, ...moderationOptions(input)],
          ));
          if (!rows[0].keys) throw fail(404, 'CONTENT_NOT_FOUND');
          await removeFiles(rows[0].keys);
          return json({ ok: true });
        }
      }
      if (collection === 'admin' && key === 'comment-images' && uuid.test(sub ?? '') &&
          extra === 'file' && tail === undefined && method === 'GET') {
        const { rows } = await run((db) => db.query('SELECT app.admin_comment_image($1) AS key', [sub]));
        if (!rows[0].key) throw fail(404, 'IMAGE_NOT_FOUND');
        return await storage.read(rows[0].key, res);
      }
      if (tail !== undefined || (extra && collection !== 'stalls')) throw fail(404, 'NOT_FOUND');
      if (collection === 'official-images' && uuid.test(key ?? '') && sub === 'file' && method === 'GET') {
        const { rows } = await run((db) => db.query(
          `SELECT app.public_official_upload($1) OR EXISTS (
            SELECT 1 FROM app.stall_official_uploads WHERE id=$1) AS available`,
          [key],
        ));
        if (!rows[0].available) throw fail(404, 'IMAGE_NOT_FOUND');
        return await storage.read(officialUploadKey(key.toLowerCase()), res);
      }

      if (collection === 'account' && !key && method === 'PATCH') {
        const nickname = text((await readJson(req)).nickname, 80);
        await run(async (db) => {
          await db.query('UPDATE app.users SET display_name=$1 WHERE id=$2', [nickname, actor.id]);
          await logActivity(db, 'update_nickname', null, null, { nickname });
        });
        return json({ nickname });
      }

      if (collection === 'account' && key === 'stats' && !sub && method === 'GET') {
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        const { rows } = await run((db) =>
          db.query(
            `SELECT
              (SELECT count(*)::int FROM app.comments WHERE user_id=$1) AS comments,
              (SELECT count(*)::int FROM app.stall_favorites WHERE user_id=$1) AS favorites,
              app.user_received_likes($1) AS "receivedLikes",
              app.unread_message_count() AS "unreadMessages"`,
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
            await logActivity(db, 'update_avatar', null, saved.id, {});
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
          await logActivity(db, 'reset_avatar', null, null, {});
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
            `SELECT ${commentFieldsFor(admin)} FROM app.comments c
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
              const inserted = await db.query(
                `INSERT INTO app.${table}(user_id,stall_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING stall_id`,
                [actor.id, key],
              );
              if (inserted.rowCount)
                await logActivity(db, sub === 'likes' ? 'like_stall' : 'favorite_stall', key, key);
            } else {
              const removed = await db.query(
                `DELETE FROM app.${table} WHERE user_id=$1 AND stall_id=$2 RETURNING stall_id`,
                [actor.id, key],
              );
              if (removed.rowCount)
                await logActivity(db, sub === 'likes' ? 'unlike_stall' : 'unfavorite_stall', key, key);
            }
          });
          return json({ selected: method === 'PUT' });
        }
        if (sub === 'profile' && ['GET', 'PUT'].includes(method)) {
          if (method === 'GET') return json(await run((db) => readProfile(db, key)));
          const input = await readJson(req, 320_000);
          const { profile, removedKeys } = await run((db) => publishProfile(db, actor, key, input));
          await removeFiles(removedKeys);
          return json(profile);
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
                `SELECT ${commentFieldsFor(admin)},c.created_at::text AS cursor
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
                  `SELECT ${commentFieldsFor(admin)}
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
              `SELECT stall_id, body FROM app.comments WHERE id=$1 AND status='approved'`,
              [key],
            );
            if (!exists.rowCount) throw fail(404, 'CONTENT_NOT_FOUND');
            const inserted = await db.query(
              'INSERT INTO app.comment_likes(user_id,comment_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING comment_id',
              [actor.id, key],
            );
            if (inserted.rowCount) {
              await logActivity(db, 'like_comment', exists.rows[0].stall_id, key, {
                excerpt: exists.rows[0].body.slice(0, 120),
              });
            }
          } else {
            const removed = await db.query(
              'DELETE FROM app.comment_likes WHERE user_id=$1 AND comment_id=$2 RETURNING comment_id',
              [actor.id, key],
            );
            if (removed.rowCount) {
              const target = await db.query(
                'SELECT stall_id, body FROM app.comments WHERE id=$1',
                [key],
              );
              await logActivity(db, 'unlike_comment', target.rows[0]?.stall_id ?? null, key, {
                excerpt: target.rows[0]?.body?.slice(0, 120) ?? '',
              });
            }
          }
          const { rows } = await db.query('SELECT app.comment_like_count($1) AS likes', [key]);
          return { liked: method === 'PUT', likes: rows[0].likes };
        });
        return json(result);
      }

      if (collection === 'comments' && uuid.test(key ?? '') && !sub && method === 'PATCH') {
        const body = text((await readJson(req)).body, 2000);
        const result = await run(async (db) => {
          const updated = await db.query(
            `UPDATE app.comments SET body=$2,status='approved',revision=revision+1,updated_at=now()
             WHERE id=$1 AND user_id=$3 RETURNING id, stall_id`,
            [key, body, actor.id],
          );
          if (updated.rowCount) {
            await logActivity(db, 'edit_comment', updated.rows[0].stall_id, key, {
              excerpt: body.slice(0, 120),
            });
          }
          return updated;
        });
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
            'SELECT id, stall_id, body FROM app.comments WHERE id=$1 AND user_id=$2 FOR UPDATE',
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
          await logActivity(db, 'delete_comment', comment.rows[0].stall_id, key, {
            excerpt: comment.rows[0].body.slice(0, 120),
          });
          return rows.map(({ storage_key }) => storage_key);
        });
        await removeFiles(keys);
        return json({ ok: true });
      }

      if (collection === 'mine' && key === 'messages' && sub === 'unread' && method === 'GET') {
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        const { rows } = await run((db) =>
          db.query('SELECT app.unread_message_count() AS unread'),
        );
        return json({ unread: rows[0]?.unread ?? 0 });
      }

      if (collection === 'mine' && key === 'messages' && sub === 'read' && method === 'POST') {
        const { rows } = await run(async (db) => {
          await db.query(
            `UPDATE app.users
             SET messages_read_at = GREATEST(coalesce(messages_read_at, '-infinity'::timestamptz), now())
             WHERE id=$1`,
            [actor.id],
          );
          return db.query('SELECT app.unread_message_count() AS unread');
        });
        return json({ ok: true, unread: rows[0]?.unread ?? 0 });
      }

      if (collection === 'mine' && key === 'messages' && !sub && method === 'GET') {
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        const [before, id, limit] = paging(url, messageKey);
        const result = await run(async (db) => {
          const { rows } = await db.query(
            `SELECT id, kind, stall_id AS "stallId", comment_id AS "commentId",
               target_comment_id AS "targetCommentId", body,
               target_excerpt AS "targetExcerpt", target_image_id AS "targetImageId",
               images, nickname, avatar_id AS "avatarId", avatar_color AS "avatarColor",
               likes, liked, unread, created_at AS "createdAt", cursor
             FROM app.user_messages($1::timestamptz, $2::text, $3::integer)`,
            [before, id, limit],
          );
          const { rows: unreadRows } = await db.query(
            'SELECT app.unread_message_count() AS unread',
          );
          return { ...page(rows), unreadCount: unreadRows[0]?.unread ?? 0 };
        });
        return json(result);
      }

      if (collection === 'mine' && key === 'replies' && !sub && method === 'GET') {
        if (!actor) throw fail(401, 'LOGIN_REQUIRED');
        const [before, id, limit] = paging(url);
        const { rows } = await run((db) =>
          db.query(
            `SELECT ${commentFieldsFor(admin)}, c.stall_id AS "stallId", left(parent.body, 160) AS "parentExcerpt",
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
                  ${admin ? 'app.admin_user_account(c.user_id) AS "authorAccount",' : ''}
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
