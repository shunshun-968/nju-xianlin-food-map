/** Transaction-scoped actor and role keep pooled connections independent. */
export async function asCommunity(pool, actor, run) {
  const client = await pool.connect();
  let broken;
  try {
    await client.query('BEGIN; SET LOCAL ROLE foodmap_interaction;');
    await client.query("SELECT set_config('foodmap.actor',$1,true)", [actor?.id ?? '']);
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((cause) => {
      broken = cause;
    });
    throw error;
  } finally {
    client.release(broken);
  }
}
