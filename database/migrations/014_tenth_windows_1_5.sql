-- Combine Canteen 10 windows 1–5 into one active selectable window (`v-10-f1-photo-1-w1`)
-- with three contiguous service areas for picking and full 5-window spotlight coverage.
-- Legacy `v-10-f1-photo-1-w5` remains inactive to avoid duplicate entries while preserving history.
INSERT INTO app.stalls (
  id,
  floor_id,
  name,
  category,
  x,
  z,
  rotation_y,
  width,
  depth,
  layout_version,
  active,
  service_areas
)
SELECT
  'v-10-f1-photo-1-w1',
  f.id,
  '1—5号 · 售餐窗口',
  '待补充',
  -16.15,
  -11.6,
  -1.5707963267948966,
  5.2,
  4.3,
  f.layout_version,
  true,
  '[{"x":-16.15,"z":-6.4,"width":5.2,"depth":4.3,"rotationY":-1.5707963267948966},{"x":-16.15,"z":-2.075,"width":3.45,"depth":4.3,"rotationY":-1.5707963267948966}]'::jsonb
FROM app.floors f
WHERE f.id = 'v-10-f1'
ON CONFLICT (id) DO UPDATE SET
  active = true,
  name = CASE
    WHEN app.stalls.name IN ('1—4号 · 售餐窗口', '1—4号 · 美食广场') THEN EXCLUDED.name
    ELSE app.stalls.name
  END,
  x = EXCLUDED.x,
  z = EXCLUDED.z,
  rotation_y = EXCLUDED.rotation_y,
  width = EXCLUDED.width,
  depth = EXCLUDED.depth,
  service_areas = EXCLUDED.service_areas;

UPDATE app.stalls
SET active = false
WHERE floor_id = 'v-10-f1'
  AND id = 'v-10-f1-photo-1-w5';
