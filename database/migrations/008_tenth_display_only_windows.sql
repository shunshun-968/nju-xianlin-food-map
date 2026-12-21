-- Keep comments and favorites attached to their original window IDs.
UPDATE app.stalls
SET active = false
WHERE floor_id = 'v-10-f1'
  AND id IN ('v-10-f1-photo-1-w1', 'v-10-f1-photo-1-w5');
