-- Rename the catalog venue while preserving its stable ID and custom labels.
UPDATE app.venues
SET name = CASE WHEN name = '逸夫楼快餐售卖点' THEN '逸夫楼休闲食坊' ELSE name END,
    short_name = CASE WHEN short_name = '逸夫楼快餐售卖点' THEN '逸夫楼休闲食坊' ELSE short_name END
WHERE id = 'v-yifu'
  AND (name = '逸夫楼快餐售卖点' OR short_name = '逸夫楼快餐售卖点');
