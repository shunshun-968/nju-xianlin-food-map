import { createServer } from 'node:http';
import pg from 'pg';
import { createApiHandler } from './api.mjs';
import { authSettings, createAuth } from './auth.mjs';
import { createCommunityHandler } from './community.mjs';
import { createPhotoStorage } from './photo-storage.mjs';

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  connectionTimeoutMillis: 5000,
  statement_timeout: 5000,
});
const origins = (process.env.CORS_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((s) => s.trim());
const settings = authSettings(process.env);
const catalog = createApiHandler({ pool, origins });
const community = createCommunityHandler({
  pool,
  auth: createAuth(pool, settings),
  storage: createPhotoStorage(process.env.FOODMAP_UPLOAD_DIR || 'storage-data/private'),
  trustProxy: process.env.FOODMAP_TRUST_WEB_PROXY === '1',
});
const server = createServer({ requestTimeout: 30_000 }, (req, res) => {
  if (req.url.startsWith('/auth/') || req.url.startsWith('/api/community/'))
    return community(req, res);
  return catalog(req, res);
});
const bind =
  process.env.HOST ||
  (settings.mode === 'mock' && process.env.FOODMAP_TRUST_WEB_PROXY !== '1'
    ? '127.0.0.1'
    : '0.0.0.0');
if (settings.mode === 'mock' && process.env.FOODMAP_TRUST_WEB_PROXY !== '1' && bind !== '127.0.0.1')
  throw new Error('Mock API must bind to IPv4 loopback without the isolated Compose proxy');
server.listen(Number(process.env.PORT || 8787), bind, () => console.log('Foodmap API ready'));
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => server.close(() => pool.end().then(() => process.exit(0))));
