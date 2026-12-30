ALTER TABLE app.feedback
  DROP CONSTRAINT feedback_category_check,
  ADD CONSTRAINT feedback_category_check CHECK (category IN ('dining','experience','other','menu')),
  ADD COLUMN source text CHECK (source IN ('home','venue','stall','menu','about','account'));
