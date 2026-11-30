import { fail, text } from './http.mjs';

export async function readProfile(db, id) {
  const { rows } = await db.query(
    `SELECT s.id, s.active, p.name, p.window_number AS number, p.offering,
    p.source, p.official_image AS "photoKey" FROM app.stalls s
    LEFT JOIN app.stall_profiles p ON p.stall_id=s.id WHERE s.id=$1`,
    [id],
  );
  if (!rows[0]) throw fail(404, 'STALL_NOT_FOUND');
  const result = await db.query(
    `SELECT name, price_fen AS "priceFen", description FROM app.dishes
    WHERE stall_id=$1 AND available ORDER BY name,id`,
    [id],
  );
  return { ...rows[0], dishes: result.rows };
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
  const photo = text(input.photoKey, 100, true);
  if (photo && !/^official\/[a-zA-Z0-9_-]+\.(webp|jpg|jpeg|png)$/.test(photo))
    throw fail(400, 'INVALID_OFFICIAL_IMAGE');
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
  const updated = await db.query('UPDATE app.stalls SET active=$2 WHERE id=$1 RETURNING id', [
    id,
    active,
  ]);
  if (!updated.rowCount) throw fail(404, 'STALL_NOT_FOUND');
  await db.query(
    `INSERT INTO app.stall_profiles(stall_id,name,window_number,offering,official_image,source)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(stall_id) DO UPDATE SET name=excluded.name,
    window_number=excluded.window_number,offering=excluded.offering,official_image=excluded.official_image,
    source=excluded.source,updated_at=now()`,
    [id, name, number, offering, photo, source],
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
  return readProfile(db, id);
}
