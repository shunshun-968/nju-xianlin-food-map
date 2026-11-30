export const fail = (status, code) => Object.assign(new Error(code), { status, code });

export function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(data));
}

export async function readBytes(req, maximum) {
  if (Number(req.headers['content-length']) > maximum) {
    req.resume();
    throw fail(413, 'BODY_TOO_LARGE');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maximum) {
      req.resume();
      throw fail(413, 'BODY_TOO_LARGE');
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function readJson(req, maximum = 16_384) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json')
    throw fail(415, 'JSON_REQUIRED');
  const bytes = await readBytes(req, maximum);
  let data;
  try {
    data = JSON.parse(bytes);
  } catch {
    throw fail(400, 'INVALID_JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw fail(400, 'INVALID_JSON');
  return data;
}

export function text(value, max, optional = false) {
  if (optional && (value === null || value === undefined || value === '')) return null;
  if (typeof value !== 'string') throw fail(400, 'INVALID_TEXT');
  const normalized = value.trim();
  if (
    !normalized ||
    [...normalized].length > max ||
    /\p{Cc}/u.test(normalized.replace(/[\n\t\r]/g, ''))
  )
    throw fail(400, 'INVALID_TEXT');
  return normalized;
}
