const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');
const { createOsmDocument } = require('./export-valhalla-network.cjs');

function encodePolyline6(points) {
  let previousLat = 0;
  let previousLng = 0;
  let encoded = '';
  const encodeValue = (value) => {
    let shifted = value < 0 ? ~(value << 1) : value << 1;
    while (shifted >= 0x20) {
      encoded += String.fromCharCode((0x20 | (shifted & 0x1f)) + 63);
      shifted >>= 5;
    }
    encoded += String.fromCharCode(shifted + 63);
  };

  for (const point of points) {
    const lat = Math.round(point.lat * 1e6);
    const lng = Math.round(point.lng * 1e6);
    encodeValue(lat - previousLat);
    encodeValue(lng - previousLng);
    previousLat = lat;
    previousLng = lng;
  }
  return encoded;
}

async function run() {
  const handlerUrl = pathToFileURL(path.join(__dirname, '../server/valhallaProxyHandler.mjs')).href;
  const { computeValhallaRouteServer } = await import(handlerUrl);
  const origin = { lat: 31.2523, lng: 75.7022 };
  const destination = { lat: 31.2535, lng: 75.7025 };
  const shape = encodePolyline6([origin, destination]);
  let capturedUrl;
  let capturedRequest;

  const valid = await computeValhallaRouteServer(
    { origin, destination, mode: 'walking' },
    {
      baseUrl: 'http://valhalla.internal:8002',
      fetchImpl: async (url, init) => {
        capturedUrl = url;
        capturedRequest = JSON.parse(init.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            trip: {
              status: 0,
              summary: { length: 0.4, time: 70 },
              legs: [{
                shape,
                summary: { length: 0.4, time: 70 },
                maneuvers: [{ instruction: 'Walk north', begin_shape_index: 0, length: 0.4, time: 70 }],
              }],
            },
          }),
        };
      },
    }
  );
  assert.strictEqual(valid.httpStatus, 200);
  assert.strictEqual(valid.body.status, 'OK');
  assert.strictEqual(valid.body.route.pathCoordinates.length, 2);
  assert.strictEqual(valid.body.route.distanceMeters, 400);
  assert.strictEqual(capturedUrl, 'http://valhalla.internal:8002/route');
  assert.strictEqual(capturedRequest.costing, 'pedestrian');
  assert.strictEqual(capturedRequest.shape_format, 'polyline6');

  const disconnected = await computeValhallaRouteServer(
    { origin, destination, mode: 'walking' },
    {
      baseUrl: 'http://valhalla.internal:8002',
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error_code: 442, error: 'No path could be found' }),
      }),
    }
  );
  assert.strictEqual(disconnected.httpStatus, 200);
  assert.strictEqual(disconnected.body.status, 'ZERO_RESULTS');

  const unsupported = await computeValhallaRouteServer(
    { origin, destination, mode: 'wheelchair' },
    { baseUrl: 'http://valhalla.internal:8002' }
  );
  assert.strictEqual(unsupported.httpStatus, 400);
  assert.strictEqual(unsupported.body.errorCode, 'UNSUPPORTED_MODE');

  const malformed = await computeValhallaRouteServer(
    { origin, destination, mode: 'bike' },
    {
      baseUrl: 'http://valhalla.internal:8002',
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ trip: { status: 0, legs: [{ shape: 'bad' }] } }) }),
    }
  );
  assert.strictEqual(malformed.httpStatus, 502);
  assert.strictEqual(malformed.body.errorCode, 'MALFORMED_VALHALLA_RESPONSE');

  const unconfigured = await computeValhallaRouteServer({ origin, destination, mode: 'car' }, { baseUrl: '' });
  assert.strictEqual(unconfigured.httpStatus, 503);
  assert.strictEqual(unconfigured.body.errorCode, 'VALHALLA_NOT_CONFIGURED');

  const timedOut = await computeValhallaRouteServer(
    { origin, destination, mode: 'car' },
    {
      baseUrl: 'http://valhalla.internal:8002',
      timeoutMs: 250,
      fetchImpl: (_url, init) => new Promise((_resolve, reject) => {
        init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
    }
  );
  assert.strictEqual(timedOut.httpStatus, 504);
  assert.strictEqual(timedOut.body.errorCode, 'VALHALLA_TIMEOUT');

  const routingSource = require('fs').readFileSync(path.join(__dirname, '../src/services/routingService.ts'), 'utf8');
  const appSource = require('fs').readFileSync(path.join(__dirname, '../src/App.tsx'), 'utf8');
  assert(routingSource.includes("if (preferEngine === 'valhalla')"), 'MapLibre route engine selects Valhalla first');
  assert(routingSource.includes('using the verified campus graph fallback'), 'Fallback is clearly identified');
  assert(appSource.includes("activeRoutingEngine = 'valhalla'") && !appSource.includes("mapMode === 'google'"), 'MapLibre 2D/3D uses Valhalla without Google mode');
  assert(appSource.includes('if (!userCoords) startTracking();'), 'MapLibre requests GPS instead of using a synthetic start coordinate');

  const network = require('../src/data/campusRoadNetwork.json');
  const exported = createOsmDocument(network);
  assert.strictEqual(exported.stats.segments, 323);
  assert.strictEqual(exported.stats.mainComponentSize, 317);
  assert.deepStrictEqual(exported.stats.disconnectedComponentIds, [2, 3, 4, 5, 6, 7]);
  assert.strictEqual((exported.xml.match(/<way /g) || []).length, 323);
  assert(exported.xml.includes('<tag k="campus:component_id" v="7"/>'));
  assert(exported.xml.includes('<tag k="campus:wheelchair_status" v="unverified"/>'));
  assert(!exported.xml.includes('<tag k="wheelchair" v="no"/>'), 'Unverified access must not be exported as confirmed inaccessible');
  const inaccessibleFixture = JSON.parse(JSON.stringify(network));
  inaccessibleFixture.segments[0].wheelchairStatus = 'inaccessible';
  assert(createOsmDocument(inaccessibleFixture).xml.includes('<tag k="wheelchair" v="no"/>'));
  const nodeIds = [...exported.xml.matchAll(/<node id="(-?\d+)"/g)].map((match) => BigInt(match[1]));
  assert(nodeIds.every((id, index) => index === 0 || nodeIds[index - 1] <= id), 'Exported node IDs must be sorted for reproducible PBF merging');

  console.log('Valhalla tests passed: route proxy success/errors/timeouts and deterministic campus OSM export preserving all seven components.');
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});