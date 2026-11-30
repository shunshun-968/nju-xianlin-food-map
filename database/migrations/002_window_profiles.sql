ALTER TABLE app.stalls ADD COLUMN active boolean NOT NULL DEFAULT true,
  ADD COLUMN service_areas jsonb CHECK (service_areas IS NULL OR jsonb_typeof(service_areas) = 'array'),
  ADD COLUMN breakfast boolean;

-- The existing stall remains the stable link to the model, ratings and community content.
CREATE TABLE app.stall_profiles (
  stall_id text PRIMARY KEY REFERENCES app.stalls(id) ON DELETE CASCADE,
  name text CHECK (length(name) BETWEEN 1 AND 120),
  window_number text CHECK (length(window_number) BETWEEN 1 AND 24),
  offering text CHECK (length(offering) BETWEEN 1 AND 500),
  official_image text CHECK (official_image ~ '^official/[a-zA-Z0-9_-]+\.(webp|jpg|jpeg|png)$'),
  source text NOT NULL DEFAULT 'unverified' CHECK (source IN ('verified','unverified','sample')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE app.stall_profiles ENABLE ROW LEVEL SECURITY;
CREATE TRIGGER maintenance_guard BEFORE INSERT OR UPDATE OR DELETE ON app.stall_profiles
  FOR EACH ROW EXECUTE FUNCTION app.reject_maintenance_write();
DROP POLICY stalls_public ON app.stalls;
CREATE POLICY stalls_public ON app.stalls FOR SELECT USING
  (active AND EXISTS (SELECT 1 FROM app.floors f WHERE f.id = floor_id));
CREATE POLICY stall_profiles_public ON app.stall_profiles FOR SELECT USING
  (EXISTS (SELECT 1 FROM app.stalls s WHERE s.id = stall_id));
