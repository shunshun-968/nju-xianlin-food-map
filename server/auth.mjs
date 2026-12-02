import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { DOMParser } from '@xmldom/xmldom';
import { asCommunity } from './community-db.mjs';
import { fail, sendJson } from './http.mjs';

const casNamespace = 'http://www.yale.edu/tp/cas';
const flowLifetime = 600;
const sessionLifetime = 12 * 60 * 60;
const randomToken = () => randomBytes(32).toString('base64url');
const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);

function endpoint(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
    throw new Error('CAS endpoints require an HTTPS URL without credentials, query or fragment');
  return url;
}

export function authSettings(env) {
  const mode = env.FOODMAP_AUTH_MODE || 'disabled';
  if (!['disabled', 'mock', 'cas'].includes(mode)) throw new Error('Invalid FOODMAP_AUTH_MODE');
  const origin = new URL(env.PUBLIC_ORIGIN || 'http://127.0.0.1:5173');
  if (origin.href !== `${origin.origin}/` || !['http:', 'https:'].includes(origin.protocol))
    throw new Error('PUBLIC_ORIGIN must be a web origin');
  if (
    mode === 'mock' &&
    (env.NODE_ENV === 'production' ||
      !['local', 'isolated'].includes(env.FOODMAP_ENV) ||
      !loopback.has(origin.hostname))
  )
    throw new Error('Mock login requires a local or isolated loopback origin');
  if (mode !== 'disabled' && (env.FOODMAP_SESSION_KEY?.length ?? 0) < 32)
    throw new Error('FOODMAP_SESSION_KEY must be a random secret of at least 32 characters');
  if (mode === 'cas' && origin.protocol !== 'https:')
    throw new Error('CAS requires a public HTTPS origin');
  const apiPath = env.PUBLIC_BACKEND_PATH ?? '/backend';
  const sitePath = env.PUBLIC_SITE_PATH ?? '/';
  if (!/^\/(?:[\w-]+\/)*[\w-]+$/.test(apiPath) || !/^\/(?:[\w-]+\/)*$/.test(sitePath))
    throw new Error('Invalid public backend or site path');
  const login = mode === 'cas' ? endpoint(env.FOODMAP_CAS_LOGIN_URL) : null;
  const validate = mode === 'cas' ? endpoint(env.FOODMAP_CAS_VALIDATE_URL) : null;
  return {
    mode,
    origin: origin.origin,
    secure: origin.protocol === 'https:',
    apiPath,
    sitePath,
    login,
    validate,
    secret: env.FOODMAP_SESSION_KEY,
    writes: mode !== 'disabled' && env.FOODMAP_ENABLE_WRITES === '1',
  };
}

function safeReturn(value, cfg) {
  if (
    !value?.startsWith('/') ||
    value.length > 1000 ||
    value.startsWith('//') ||
    /[\\\u0000-\u001f]/.test(value)
  )
    return cfg.sitePath;
  const url = new URL(value, cfg.origin);
  if (
    url.origin !== cfg.origin ||
    url.pathname.startsWith('//') ||
    !url.pathname.startsWith(cfg.sitePath) ||
    url.pathname === cfg.apiPath ||
    url.pathname.startsWith(`${cfg.apiPath}/`)
  )
    return cfg.sitePath;
  if (url.searchParams.has('authError')) url.searchParams.delete('authError');
  return `${url.pathname}${url.search}${url.hash}`;
}

function cookie(req, name) {
  return req.headers.cookie
    ?.split(';')
    .map((item) => item.trim())
    .find((item) => item.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}

function cookieValue(name, value, ttl, secure) {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttl}${secure ? '; Secure' : ''}`;
}

function redirect(res, location, cookies = []) {
  res.writeHead(303, {
    Location: location,
    'Set-Cookie': cookies,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
  });
  res.end();
}

export function casSubject(xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw fail(502, 'INVALID_CAS_RESPONSE');
  const doc = new DOMParser({
    onError: () => {
      throw fail(502, 'INVALID_CAS_RESPONSE');
    },
  }).parseFromString(xml, 'application/xml');
  const root = doc.documentElement;
  if (root?.localName !== 'serviceResponse' || root.namespaceURI !== casNamespace)
    throw fail(502, 'INVALID_CAS_RESPONSE');
  const children = Array.from(root.childNodes).filter((node) => node.nodeType === 1);
  if (
    children.length !== 1 ||
    children[0].namespaceURI !== casNamespace ||
    children[0].localName !== 'authenticationSuccess'
  )
    throw fail(401, 'CAS_TICKET_REJECTED');
  const users = Array.from(children[0].childNodes).filter(
    (node) => node.namespaceURI === casNamespace && node.localName === 'user',
  );
  const subject = users[0]?.textContent?.trim();
  if (users.length !== 1 || !subject || subject.length > 200 || /[\p{Cc}\s]/u.test(subject))
    throw fail(502, 'INVALID_CAS_RESPONSE');
  return subject;
}

export function createAuth(pool, cfg, fetchCas = fetch, logError = console.error) {
  const names = {
    session: cfg.secure ? '__Host-foodmap_session' : 'foodmap_session',
    flow: cfg.secure ? '__Host-foodmap_flow' : 'foodmap_flow',
  };
  const mac = (scope, value) =>
    createHmac('sha256', cfg.secret).update(`${scope}:${value}`).digest('hex');
  const provider = cfg.mode === 'mock' ? 'isolated-mock' : 'nju-cas';
  const modeForRequest = (req) => {
    if (cfg.mode !== 'mock') return cfg.mode;
    const host = req.headers.host?.toLowerCase().replace(/:\d+$/, '');
    return loopback.has(host) ? 'mock' : 'disabled';
  };
  const stateCookie = (state, ttl = flowLifetime) =>
    cookieValue(names.flow, state, ttl, cfg.secure);
  const sessionCookie = (value, ttl = sessionLifetime) =>
    cookieValue(names.session, value, ttl, cfg.secure);
  const service = (state) => {
    const result = new URL(`${cfg.apiPath}/auth/cas/callback`, cfg.origin);
    result.searchParams.set('state', state);
    return result.toString();
  };
  const checkOrigin = (req) => {
    if (req.headers.origin !== cfg.origin) throw fail(403, 'ORIGIN_DENIED');
  };
  const fromToken = (req) => {
    const token = cookie(req, names.session);
    return modeForRequest(req) !== 'disabled' && /^[\w-]{43}$/.test(token ?? '')
      ? mac('session', token)
      : null;
  };

  async function actor(req) {
    const token = fromToken(req);
    if (!token) return null;
    const { rows } = await asCommunity(pool, null, (db) =>
      db.query('SELECT * FROM app.read_web_session($1)', [token]),
    );
    return rows[0]?.provider === provider ? rows[0] : null;
  }

  async function handle(req, res, url) {
    const mode = modeForRequest(req);
    if (url.pathname === '/auth/session' && req.method === 'GET') {
      const user = await actor(req);
      return sendJson(res, 200, {
        user: user
          ? {
              nickname: user.display_name,
              role: user.role,
              avatarId: user.avatar_id ?? null,
              avatarColor: user.avatar_color,
              draftScope: mac('draft', user.id),
              ...(mode === 'cas' && user.campus_account
                ? { campusAccount: user.campus_account }
                : {}),
            }
          : null,
        loginAvailable: mode !== 'disabled',
        loginMode: mode === 'disabled' ? null : mode,
        writes: mode !== 'disabled' && cfg.writes,
        expiresAt: user?.expires_at ?? null,
      });
    }
    if (url.pathname === '/auth/logout' && req.method === 'POST') {
      checkOrigin(req);
      const token = fromToken(req);
      if (token)
        await asCommunity(pool, null, (db) => db.query('SELECT app.end_web_session($1)', [token]));
      res.setHeader('Set-Cookie', [sessionCookie('', 0), stateCookie('', 0)]);
      return sendJson(res, 200, { ok: true });
    }
    if (mode === 'disabled') throw fail(503, 'LOGIN_UNAVAILABLE');
    if (url.pathname === '/auth/login' && req.method === 'GET') {
      const state = randomToken();
      const back = safeReturn(url.searchParams.get('return'), cfg);
      const who = mode === 'mock' ? url.searchParams.get('mock') || 'visitor' : null;
      if (who && !/^[\w-]{1,32}$/.test(who)) throw fail(400, 'INVALID_MOCK_USER');
      const payload = Buffer.from(
        JSON.stringify({ state, back, who, expires: Date.now() + flowLifetime * 1000 }),
      ).toString('base64url');
      const destination = mode === 'mock' ? new URL(service(state)) : new URL(cfg.login);
      if (mode === 'cas') destination.searchParams.set('service', service(state));
      return redirect(res, destination.href, [stateCookie(`${payload}.${mac('flow', payload)}`)]);
    }
    if (url.pathname !== '/auth/cas/callback' || req.method !== 'GET') throw fail(404, 'NOT_FOUND');
    let back = cfg.sitePath;
    let clearFlow = false;
    try {
      const [payload, signature] = (cookie(req, names.flow) ?? '').split('.');
      if (
        !payload ||
        !/^[a-f0-9]{64}$/.test(signature ?? '') ||
        !timingSafeEqual(Buffer.from(signature), Buffer.from(mac('flow', payload)))
      )
        throw fail(400, 'INVALID_LOGIN_STATE');
      const flow = JSON.parse(Buffer.from(payload, 'base64url'));
      if (flow.state !== url.searchParams.get('state')) throw fail(400, 'INVALID_LOGIN_STATE');
      clearFlow = true;
      back = safeReturn(flow.back, cfg);
      if (flow.expires < Date.now()) throw fail(400, 'INVALID_LOGIN_STATE');
      const subject = mode === 'cas' ? await validateTicket(url, flow.state) : flow.who;
      const token = randomToken();
      await asCommunity(pool, null, (db) =>
        db.query('SELECT app.start_web_session($1,$2,$3,$4)', [
          provider,
          subject,
          mac('session', token),
          new Date(Date.now() + sessionLifetime * 1000),
        ]),
      );
      return redirect(res, back, [stateCookie('', 0), sessionCookie(token)]);
    } catch (error) {
      const result = new URL(back, cfg.origin);
      const status =
        {
          INVALID_LOGIN_STATE: 'expired',
          INVALID_TICKET: 'failed',
          CAS_TICKET_REJECTED: 'failed',
        }[error.code] ?? 'unavailable';
      if (status === 'unavailable') logError('Login callback failed:', error.code || error.name);
      result.searchParams.set('authError', status);
      return redirect(
        res,
        `${result.pathname}${result.search}${result.hash}`,
        clearFlow ? [stateCookie('', 0)] : [],
      );
    }
  }

  async function validateTicket(url, state) {
    const ticket = url.searchParams.get('ticket');
    if (!/^ST-[\w.-]{1,1020}$/.test(ticket ?? '')) throw fail(400, 'INVALID_TICKET');
    const endpoint = new URL(cfg.validate);
    endpoint.searchParams.set('service', service(state));
    endpoint.searchParams.set('ticket', ticket);
    const response = await fetchCas(endpoint, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || !response.body) throw fail(502, 'CAS_UNAVAILABLE');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 65536) {
        await reader.cancel();
        throw fail(502, 'INVALID_CAS_RESPONSE');
      }
      chunks.push(value);
    }
    return casSubject(Buffer.concat(chunks).toString('utf8'));
  }

  return { actor, handle, checkOrigin, writes: cfg.writes };
}
