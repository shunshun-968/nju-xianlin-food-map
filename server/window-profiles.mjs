import { fail, text } from './http.mjs';

const staticImage = /^official\/[a-zA-Z0-9_-]+\.(webp|jpg|jpeg|png)$/;
const windowTags = new Set(['早餐', '午餐', '晚餐', '夜宵', '清真', '教工可吃']);
export const officialImageLimit = 12;
export const officialUploadId =
  /^official-upload\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.webp$/;
export const officialUploadKey = (id) => `official-upload/${id}.webp`;
export const officialImagesSql = (profile) =>
  `coalesce(${profile}.official_images,array_remove(ARRAY[${profile}.official_image],NULL))`;

export async function lockProfile(db, id) {
  if (!(await db.query('SELECT id FROM app.stalls WHERE id=$1 FOR UPDATE', [id])).rowCount)
    throw fail(404, 'STALL_NOT_FOUND');
}

export async function readProfile(db, id) {
  const { rows } = await db.query(
    `SELECT s.id, s.active, CASE WHEN p.source IS NULL THEN s.name ELSE p.name END AS name,
    p.window_number AS number, p.offering, p.source, p.updated_at::text AS revision,
    coalesce(p.tags,'{}') AS tags,
    p.official_image AS "photoKey", ${officialImagesSql('p')} AS "photoKeys",
    coalesce((SELECT json_agg(json_build_object('name',d.name,'priceFen',d.price_fen,'description',d.description)
      ORDER BY d.name,d.id) FROM app.dishes d WHERE d.stall_id=s.id AND d.available),'[]'::json) AS dishes
    FROM app.stalls s
    LEFT JOIN app.stall_profiles p ON p.stall_id=s.id WHERE s.id=$1`,
    [id],
  );
  if (!rows[0]) throw fail(404, 'STALL_NOT_FOUND');
  return rows[0];
}

export async function publishProfile(db, actor, id, input) {
  const { active, source, dishes } = input;
  if (
    typeof active !== 'boolean' ||
    !['verified', 'unverified', 'sample'].includes(source) ||
    !Array.isArray(dishes) ||
    dishes.length > 100
  )
    throw fail(400, 'INVALID_PROFILE');
  const rows = dishes.map((dish) => {
    if (!dish || typeof dish !== 'object') throw fail(400, 'INVALID_DISH');
    const { priceFen } = dish;
    if (priceFen !== null && (!Number.isInteger(priceFen) || priceFen < 0 || priceFen > 1000000))
      throw fail(400, 'INVALID_PRICE');
    return {
      name: text(dish.name, 100),
      description: text(dish.description, 500, true) ?? '',
      price_fen: priceFen,
    };
  });
  if (new Set(rows.map((row) => row.name)).size !== rows.length) throw fail(400, 'DUPLICATE_DISH');
  const name = text(input.name, 120, true);
  const number = text(input.number, 24, true);
  const offering = text(input.offering, 500, true);
  await lockProfile(db, id);
  const current = await readProfile(db, id);
  if ('revision' in input && input.revision !== current.revision)
    throw fail(409, 'PROFILE_CHANGED');
  const tags = input.tags === undefined ? current.tags : input.tags;
  if (
    !Array.isArray(tags) ||
    tags.length > windowTags.size ||
    new Set(tags).size !== tags.length ||
    tags.some((tag) => !windowTags.has(tag))
  )
    throw fail(400, 'INVALID_TAGS');
  let photoKeys = input.photoKeys;
  if (photoKeys === undefined) {
    const legacy = text(input.photoKey, 100, true);
    if (legacy && !staticImage.test(legacy)) throw fail(400, 'INVALID_OFFICIAL_IMAGE');
    photoKeys = [
      ...(legacy ? [legacy] : []),
      ...current.photoKeys.filter((key) => officialUploadId.test(key)),
    ];
  }
  if (
    !Array.isArray(photoKeys) ||
    photoKeys.length > officialImageLimit ||
    new Set(photoKeys).size !== photoKeys.length ||
    photoKeys.some(
      (key) =>
        typeof key !== 'string' ||
        key.length > 100 ||
        (!officialUploadId.test(key) && !staticImage.test(key)),
    )
  )
    throw fail(400, 'INVALID_OFFICIAL_IMAGE');
  const newUploads = photoKeys
    .filter((key) => !current.photoKeys.includes(key))
    .map((key) => officialUploadId.exec(key)?.[1])
    .filter(Boolean);
  if (newUploads.length) {
    const owned = await db.query(
      'SELECT id FROM app.stall_official_uploads WHERE stall_id=$1 AND uploaded_by=$2 AND id=ANY($3::uuid[])',
      [id, actor.id, newUploads],
    );
    if (owned.rowCount !== newUploads.length) throw fail(400, 'INVALID_OFFICIAL_IMAGE');
  }
  await db.query('UPDATE app.stalls SET active=$2 WHERE id=$1', [id, active]);
  await db.query(
    `INSERT INTO app.stall_profiles(stall_id,name,window_number,offering,official_image,source,official_images,tags)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(stall_id) DO UPDATE SET name=excluded.name,
    window_number=excluded.window_number,offering=excluded.offering,official_image=excluded.official_image,
    source=excluded.source,official_images=excluded.official_images,tags=excluded.tags,updated_at=clock_timestamp()`,
    [
      id,
      name,
      number,
      offering,
      photoKeys.find((key) => staticImage.test(key)) ?? null,
      source,
      photoKeys,
      tags,
    ],
  );
  // Keep existing dish IDs and references. A removed menu line becomes unavailable.
  await db.query('UPDATE app.dishes SET available=false WHERE stall_id=$1 AND available', [id]);
  for (const dish of rows) {
    const existing = await db.query(
      `UPDATE app.dishes SET available=true, price_fen=$3, description=$4
      WHERE id=(SELECT id FROM app.dishes WHERE stall_id=$1 AND name=$2 ORDER BY id LIMIT 1)`,
      [id, dish.name, dish.price_fen, dish.description],
    );
    if (!existing.rowCount)
      await db.query(
        `INSERT INTO app.dishes(stall_id,name,price_fen,description)
      VALUES($1,$2,$3,$4)`,
        [id, dish.name, dish.price_fen, dish.description],
      );
  }
  await db.query(
    "INSERT INTO app.audit_log(actor_id,action,target_id) VALUES($1,'publish_window',$2)",
    [actor.id, id],
  );
  const removed = current.photoKeys
    .filter((key) => !photoKeys.includes(key))
    .map((key) => officialUploadId.exec(key)?.[1])
    .filter(Boolean);
  const { rows: deleted } = await db.query(
    'DELETE FROM app.stall_official_uploads WHERE stall_id=$1 AND id=ANY($2::uuid[]) RETURNING id',
    [id, removed],
  );
  return {
    profile: await readProfile(db, id),
    removedKeys: deleted.map(({ id }) => officialUploadKey(id)),
  };
}
