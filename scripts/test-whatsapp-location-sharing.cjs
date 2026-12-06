const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function httpRequest(port, method, reqPath, bodyObj) {
  return new Promise((resolve, reject) => {
    const payload = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: payload
          ? {
              'Content-Type': 'application/json',
              'Content-Length': Buffer.byteLength(payload),
            }
          : {},
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch (err) {
            reject(new Error(`Invalid JSON (${res.statusCode}): ${data}`));
          }
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function runTests() {
  console.log('Running WhatsApp Location Sharing & Cross-Client Sync Tests...');

  const { handleSharesHttpRequest } = await import('../server/sharesHandler.mjs');

  // 1. Test server/sharesHandler.mjs HTTP + SSE + Security + Expiry + One-Time Pin immutability
  let memDb = { shares: [] };
  const sseEvents = [];
  const server = http.createServer((req, res) => {
    void handleSharesHttpRequest(req, res, {
      url: req.url || '/',
      getDB: () => memDb,
      saveDB: (next) => {
        memDb = next;
      },
      broadcastSSE: (type, payload) => {
        sseEvents.push({ type, payload });
      },
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const liveToken = 'lpu_loc_AbCdEfGhIjKlMnOpQrStUvWx';
    const liveShare = {
      token: liveToken,
      creatorId: 'std_1',
      creatorDisplayName: 'Test Sender',
      durationMinutes: 60,
      isLive: true,
      coords: {
        lat: 31.253512,
        lng: 75.703341,
        accuracy: 8,
        updatedAt: new Date().toISOString(),
      },
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      revoked: false,
    };

    // Create Live GPS share
    const createRes = await httpRequest(port, 'POST', '/api/shares', { share: liveShare });
    assert.strictEqual(createRes.status, 200);
    assert.strictEqual(createRes.body.success, true);
    assert.strictEqual(sseEvents[0].payload.action, 'create');

    // Recipient fetches by token
    const getRes1 = await httpRequest(port, 'GET', `/api/shares?token=${liveToken}`);
    assert.strictEqual(getRes1.status, 200);
    assert.strictEqual(getRes1.body.share.coords.lat, 31.253512);

    // Public list query must never expose user coordinates
    const listRes = await httpRequest(port, 'GET', '/api/shares');
    assert.strictEqual(listRes.status, 200);
    assert.deepStrictEqual(listRes.body.shares, []);

    // Sender moves -> coordinate update syncs & emits SSE
    const movedCoords = {
      lat: 31.254222,
      lng: 75.704111,
      accuracy: 6,
      updatedAt: new Date().toISOString(),
    };
    const updateRes = await httpRequest(port, 'POST', '/api/shares/coords', {
      token: liveToken,
      coords: movedCoords,
    });
    assert.strictEqual(updateRes.status, 200);
    assert.strictEqual(updateRes.body.updated, true);
    assert.strictEqual(sseEvents[1].payload.action, 'update_coords');
    assert.strictEqual(sseEvents[1].payload.coords.lat, 31.254222);

    const getRes2 = await httpRequest(port, 'GET', `/api/shares?token=${liveToken}`);
    assert.strictEqual(getRes2.body.share.coords.lat, 31.254222);

    // Stop sharing -> revokes and redacts coords permanently
    const revokeRes = await httpRequest(port, 'POST', '/api/shares/revoke', { token: liveToken });
    assert.strictEqual(revokeRes.status, 200);
    assert.strictEqual(sseEvents[2].payload.action, 'revoke');

    const getAfterRevoke = await httpRequest(port, 'GET', `/api/shares?token=${liveToken}`);
    assert.strictEqual(getAfterRevoke.body.share.revoked, true);
    assert.strictEqual(getAfterRevoke.body.share.coords, null);

    // Coordinate updates after stop must be rejected (410)
    const updateAfterRevoke = await httpRequest(port, 'POST', '/api/shares/coords', {
      token: liveToken,
      coords: { lat: 31.255, lng: 75.705, accuracy: 5, updatedAt: new Date().toISOString() },
    });
    assert.strictEqual(updateAfterRevoke.status, 410);

    // One-Time Pin immutability check (409 on coordinate update attempt)
    const pinToken = 'lpu_loc_ZyXwVuTsRqPoNmLkJiHgFeDc';
    const pinShare = {
      ...liveShare,
      token: pinToken,
      isLive: false,
      coords: { lat: 31.251681, lng: 75.701962, accuracy: 10, updatedAt: new Date().toISOString() },
    };
    await httpRequest(port, 'POST', '/api/shares', { share: pinShare });
    const mutatePinRes = await httpRequest(port, 'POST', '/api/shares/coords', {
      token: pinToken,
      coords: movedCoords,
    });
    assert.strictEqual(mutatePinRes.status, 409);

    // Expired share returns redacted coords
    const expiredToken = 'lpu_loc_ExpiredToken1234567890AB';
    memDb.shares.push({
      ...liveShare,
      token: expiredToken,
      expiresAt: new Date(Date.now() - 5000).toISOString(),
    });
    const getExpired = await httpRequest(port, 'GET', `/api/shares?token=${expiredToken}`);
    assert.strictEqual(getExpired.body.expired, true);
    assert.strictEqual(getExpired.body.share.revoked, true);
    assert.strictEqual(getExpired.body.share.coords, null);

    // Invalid token returns null
    const invalidRes = await httpRequest(port, 'GET', '/api/shares?token=nonexistent_token');
    assert.strictEqual(invalidRes.status, 200);
    assert.strictEqual(invalidRes.body.share, null);
  } finally {
    server.close();
  }

  // 2. Source contract & security checks
  const sharingServiceSrc = read('src/services/locationSharingService.ts');
  const modalSrc = read('src/components/sharing/ShareLocationModal.tsx');
  const friendSheetSrc = read('src/components/sheet/FriendDetailsSheet.tsx');
  const appSrc = read('src/App.tsx');
  const proxyServerSrc = read('server/routesProxyServer.mjs');

  assert(!/Private & Encrypted|Privacy & Encryption/i.test(sharingServiceSrc), 'Must not claim unimplemented encryption');
  assert(!/Private & Encrypted|Privacy & Encryption/i.test(modalSrc), 'Modal must not claim unimplemented encryption');
  assert(sharingServiceSrc.includes('BASE_URL'), 'Share URLs must respect Vite BASE_URL (/LPU-Map/)');
  assert(!/`\$\{origin\}\/\?share=/.test(sharingServiceSrc), 'Must never generate root /?share= URL without BASE_URL');
  assert(!/`\$\{origin\}\/\?share=/.test(modalSrc), 'Modal must never generate root /?share= URL without BASE_URL');
  assert(sharingServiceSrc.includes('https://wa.me/?text='), 'Must build wa.me share URL');
  assert(sharingServiceSrc.includes('getShareCapability'), 'Must expose backend capability check');
  assert(sharingServiceSrc.includes('if (input.isLive && !capability.canLiveShareCrossDevice)'), 'Must refuse localStorage-only Live GPS');
  assert(appSrc.includes('!activeMyShare.isLive'), 'App GPS updater must never mutate One-Time Pin');
  assert(appSrc.includes('parseStaticPinFromSearch'), 'App must support portable One-Time Pin links');
  assert(proxyServerSrc.includes('handleSharesHttpRequest'), 'Standalone proxy server must mount /api/shares handlers');
  assert(friendSheetSrc.includes('!friendShare.coords'), 'FriendDetailsSheet must handle redacted/null coords cleanly');

  console.log('ALL WHATSAPP LOCATION SHARING TESTS PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
