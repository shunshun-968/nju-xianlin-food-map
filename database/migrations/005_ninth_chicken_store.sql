-- Refresh the seeded labels for this physical window. Published profiles retain precedence.
UPDATE app.stalls
SET name = CASE WHEN name = '渔船海鲜 · 自选老火锅'
    THEN '刘记德大火锅鸡 · 草本鸡煲' ELSE name END,
  category = CASE WHEN category = '海鲜、自选火锅'
    THEN '火锅鸡、草本鸡煲' ELSE category END
WHERE id = 'v-891-f3-seafood-hotpot-w1'
  AND (name = '渔船海鲜 · 自选老火锅' OR category = '海鲜、自选火锅');
