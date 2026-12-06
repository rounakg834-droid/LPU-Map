/**
 * Shared HTTP + SSE handler for campus location shares (Live GPS & One-Time Pin).
 * Used by both Vite dev middleware and standalone Node server (routesProxyServer.mjs).
 */

const MAX_DURATION_MINUTES = 480;
const TOKEN_PATTERN = /^lpu_loc_[A-Za-z0-9]{16,64}$/;

function sendJson(res, statusCode, payload, allowedOrigin = '*') {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': allowedOrigin,
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1024 * 64) {
        reject(new Error('Request payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function isValidCoords(coords) {
  return Boolean(
    coords &&
      typeof coords.lat === 'number' &&
      Number.isFinite(coords.lat) &&
      coords.lat >= -90 &&
      coords.lat <= 90 &&
      typeof coords.lng === 'number' &&
      Number.isFinite(coords.lng) &&
      coords.lng >= -180 &&
      coords.lng <= 180
  );
}

function isShareExpiredOrRevoked(share, nowMs = Date.now()) {
  if (!share) return true;
  if (share.revoked) return true;
  const expMs = new Date(share.expiresAt).getTime();
  return !Number.isFinite(expMs) || expMs <= nowMs;
}

function redactShare(share) {
  if (!share) return null;
  return {
    ...share,
    revoked: true,
    coords: null,
  };
}

/**
 * Handles /api/shares, /api/shares/coords, and /api/shares/revoke.
 * Returns true if the request was handled, false otherwise.
 */
export async function handleSharesHttpRequest(req, res, { url, getDB, saveDB, broadcastSSE, allowedOrigin = '*' }) {
  // 1. GET /api/shares?token=...
  if (url.startsWith('/api/shares') && req.method === 'GET') {
    const parsedUrl = new URL(url, 'http://localhost');
    const token = parsedUrl.searchParams.get('token');
    const db = getDB();
    const shares = Array.isArray(db.shares) ? db.shares : [];

    if (token) {
      const idx = shares.findIndex((s) => s.token === token);
      if (idx < 0) {
        sendJson(res, 200, { success: true, share: null }, allowedOrigin);
        return true;
      }

      const found = shares[idx];
      if (isShareExpiredOrRevoked(found)) {
        const redacted = redactShare(found);
        if (!found.revoked || found.coords !== null) {
          db.shares[idx] = redacted;
          saveDB(db);
        }
        sendJson(res, 200, { success: true, share: redacted, expired: true }, allowedOrigin);
        return true;
      }

      sendJson(res, 200, { success: true, share: found }, allowedOrigin);
      return true;
    }

    // Disallow listing raw friend coordinates publicly; return redacted active count metadata only
    const nowMs = Date.now();
    const activeCount = shares.filter((s) => !isShareExpiredOrRevoked(s, nowMs)).length;
    sendJson(res, 200, { success: true, shares: [], activeCount }, allowedOrigin);
    return true;
  }

  // 2. POST /api/shares
  if (url === '/api/shares' && req.method === 'POST') {
    try {
      const { share } = await readJsonBody(req);
      if (
        !share ||
        typeof share.token !== 'string' ||
        !TOKEN_PATTERN.test(share.token) ||
        !isValidCoords(share.coords)
      ) {
        sendJson(res, 400, { success: false, error: 'Invalid location share payload' }, allowedOrigin);
        return true;
      }

      const durationMinutes = Number(share.durationMinutes);
      if (!Number.isFinite(durationMinutes) || durationMinutes <= 0 || durationMinutes > MAX_DURATION_MINUTES) {
        sendJson(res, 400, { success: false, error: 'Invalid share duration' }, allowedOrigin);
        return true;
      }

      const createdAtMs = share.createdAt ? new Date(share.createdAt).getTime() : Date.now();
      const safeCreatedAt = Number.isFinite(createdAtMs) ? createdAtMs : Date.now();
      const safeExpiresAt = safeCreatedAt + durationMinutes * 60 * 1000;

      const normalizedShare = {
        ...share,
        isLive: Boolean(share.isLive),
        revoked: false,
        createdAt: new Date(safeCreatedAt).toISOString(),
        expiresAt: new Date(safeExpiresAt).toISOString(),
        coords: {
          lat: Number(share.coords.lat),
          lng: Number(share.coords.lng),
          accuracy: Number.isFinite(Number(share.coords.accuracy)) ? Number(share.coords.accuracy) : 25,
          heading: typeof share.coords.heading === 'number' ? share.coords.heading : null,
          speed: typeof share.coords.speed === 'number' ? share.coords.speed : null,
          updatedAt: share.coords.updatedAt || new Date().toISOString(),
        },
      };

      const db = getDB();
      db.shares = (db.shares || []).filter((s) => s.token !== normalizedShare.token);
      db.shares.unshift(normalizedShare);
      saveDB(db);
      broadcastSSE('SHARE_MUTATION', { action: 'create', share: normalizedShare });
      sendJson(res, 200, { success: true, share: normalizedShare }, allowedOrigin);
    } catch (err) {
      sendJson(res, 400, { success: false, error: err?.message || 'Bad request' }, allowedOrigin);
    }
    return true;
  }

  // 3. POST /api/shares/coords
  if (url === '/api/shares/coords' && req.method === 'POST') {
    try {
      const { token, coords } = await readJsonBody(req);
      if (typeof token !== 'string' || !TOKEN_PATTERN.test(token) || !isValidCoords(coords)) {
        sendJson(res, 400, { success: false, error: 'Invalid coordinate update payload' }, allowedOrigin);
        return true;
      }

      const db = getDB();
      const idx = (db.shares || []).findIndex((s) => s.token === token);
      if (idx < 0) {
        sendJson(res, 404, { success: false, error: 'Share not found' }, allowedOrigin);
        return true;
      }

      const existing = db.shares[idx];
      if (!existing.isLive) {
        sendJson(res, 409, { success: false, error: 'One-Time Pin coordinates cannot be modified' }, allowedOrigin);
        return true;
      }

      if (isShareExpiredOrRevoked(existing)) {
        const redacted = redactShare(existing);
        db.shares[idx] = redacted;
        saveDB(db);
        broadcastSSE('SHARE_MUTATION', { action: 'revoke', token });
        sendJson(res, 410, { success: false, revoked: true, error: 'Share has expired or was stopped' }, allowedOrigin);
        return true;
      }

      const nextCoords = {
        lat: Number(coords.lat),
        lng: Number(coords.lng),
        accuracy: Number.isFinite(Number(coords.accuracy)) ? Number(coords.accuracy) : 25,
        heading: typeof coords.heading === 'number' ? coords.heading : null,
        speed: typeof coords.speed === 'number' ? coords.speed : null,
        updatedAt: coords.updatedAt || new Date().toISOString(),
      };

      db.shares[idx] = { ...existing, coords: nextCoords };
      saveDB(db);
      broadcastSSE('SHARE_MUTATION', { action: 'update_coords', token, coords: nextCoords });
      sendJson(res, 200, { success: true, updated: true }, allowedOrigin);
    } catch (err) {
      sendJson(res, 400, { success: false, error: err?.message || 'Bad request' }, allowedOrigin);
    }
    return true;
  }

  // 4. POST /api/shares/revoke
  if (url === '/api/shares/revoke' && req.method === 'POST') {
    try {
      const { token } = await readJsonBody(req);
      if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
        sendJson(res, 400, { success: false, error: 'Invalid share token' }, allowedOrigin);
        return true;
      }

      const db = getDB();
      db.shares = (db.shares || []).map((s) => (s.token === token ? redactShare(s) : s));
      saveDB(db);
      broadcastSSE('SHARE_MUTATION', { action: 'revoke', token });
      sendJson(res, 200, { success: true, revoked: true }, allowedOrigin);
    } catch (err) {
      sendJson(res, 400, { success: false, error: err?.message || 'Bad request' }, allowedOrigin);
    }
    return true;
  }

  return false;
}
