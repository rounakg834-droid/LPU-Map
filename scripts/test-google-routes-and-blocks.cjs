/**
 * ============================================================================
 * LPU SMART CAMPUS NAVIGATOR — GOOGLE ROUTES API & BLOCK 26/27 TEST SUITE
 * ============================================================================
 * Validates:
 * 1. Removal of bare circular routing dots while keeping routing graph intact.
 * 2. Block 26 & Block 27 markers, search indexing, shared-complex transparency, and navigation.
 * 3. Google Routes API v2 Compute Routes backend proxy (WALK, DRIVE, POLYLINE decoding).
 * 4. GPS permission denial, invalid API key, billing error, and ZERO_RESULTS handling.
 * 5. Zero silent fallback to approximate routes & zero exposed API keys in client code.
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pathToFileURL } = require('url');

async function run() {
  console.log('================================================================');
  console.log('LPU SMART CAMPUS NAVIGATOR — GOOGLE ROUTES & BLOCK 26/27 TESTS');
  console.log('================================================================\n');

  const proxyModuleUrl = pathToFileURL(
    path.join(__dirname, '../server/routesProxyHandler.mjs')
  ).href;
  const { computeGoogleRouteServer } = await import(proxyModuleUrl);

  // --------------------------------------------------------------------------
  // TEST 1: Removal of Visible Routing Dots & Graph Data Preservation
  // --------------------------------------------------------------------------
  console.log('TEST 1: Removal of Visible Routing Dots & Intact Routing Graph');
  const googleCampusMapSrc = fs.readFileSync(
    path.join(__dirname, '../src/components/map/GoogleCampusMap.tsx'),
    'utf8'
  );
  const campusMapSrc = fs.readFileSync(
    path.join(__dirname, '../src/components/map/CampusMap.tsx'),
    'utf8'
  );
  const network = JSON.parse(
    fs.readFileSync(path.join(__dirname, '../src/data/campusRoadNetwork.json'), 'utf8')
  );

  assert.strictEqual(
    googleCampusMapSrc.includes('SymbolPath.CIRCLE'),
    false,
    'GoogleCampusMap.tsx must not render bare SymbolPath.CIRCLE dots'
  );
  assert.strictEqual(
    campusMapSrc.includes("type: 'circle'"),
    false,
    'CampusMap.tsx must not render MapLibre circle layers for road graph nodes'
  );
  assert(
    (campusMapSrc.match(/'line-cap': 'butt'/g) || []).length >= 3,
    'Base OSM road and walkway line endings must not paint round node-like dots'
  );
  assert(
    Object.keys(network.nodes).length === 242 && network.segments.length === 323,
    'Underlying routing graph data must remain intact'
  );
  assert(
    googleCampusMapSrc.includes('Start (Your GPS)') && campusMapSrc.includes('originMarkerRef'),
    'Start and destination markers must be rendered for active routes'
  );
  console.log('  ✓ Bare circular dot markers removed from visual maps');
  console.log('  ✓ Underlying campus routing graph intact (242 nodes, 323 segments)');
  console.log('  ✓ Start and Destination pins configured on both maps\n');

  // --------------------------------------------------------------------------
  // TEST 2: Block 26 & Block 27 Labels, Verified Coords & Search
  // --------------------------------------------------------------------------
  console.log('TEST 2: Block 26 & Block 27 Markers, Data & Search');
  const locationsSrc = fs.readFileSync(
    path.join(__dirname, '../src/data/locations.ts'),
    'utf8'
  );
  const searchServiceSrc = fs.readFileSync(
    path.join(__dirname, '../src/services/searchService.ts'),
    'utf8'
  );
  const sheetSrc = fs.readFileSync(
    path.join(__dirname, '../src/components/sheet/PlaceDetailsSheet.tsx'),
    'utf8'
  );

  assert(locationsSrc.includes("id: 'block-25-28'"), 'Existing block-25-28 preserved');
  assert(locationsSrc.includes("id: 'block-26'") && locationsSrc.includes("id: 'block-27'"), 'Block 26 & 27 entries exist');
  assert(
    locationsSrc.includes('31.25350, lng: 75.70250') || locationsSrc.includes('lat: 31.2535, lng: 75.7025') || locationsSrc.includes('lat: 31.25350, lng: 75.70250'),
    'Uses verified existing Block 25-28 coordinate without inventing coordinates'
  );
  for (const blockId of ['block-26', 'block-27']) {
    const blockRecord = locationsSrc.match(new RegExp(`\\{\\s*id: '${blockId}',[\\s\\S]*?\\n  \\},`));
    assert(blockRecord, `${blockId} data record exists`);
    assert(blockRecord[0].includes('lat: 31.25350, lng: 75.70250'), `${blockId} retains the existing shared complex coordinate`);
    assert(blockRecord[0].includes('individual wing entrance coordinates remain pending physical survey'), `${blockId} entrance remains marked unverified`);
  }
  const campus3dMapSrc = fs.readFileSync(
    path.join(__dirname, '../src/components/map/Campus3DMap.tsx'),
    'utf8'
  );
  assert.strictEqual(
    campusMapSrc.includes("btn26.textContent = 'Block 26'") || campusMapSrc.includes("btn27.textContent = 'Block 27'"),
    false,
    'CampusMap must not render incorrect floating Block 26/27 pill labels'
  );
  assert.strictEqual(
    googleCampusMapSrc.includes("btn26.textContent = 'Block 26'") || googleCampusMapSrc.includes("btn27.textContent = 'Block 27'"),
    false,
    'GoogleCampusMap must not render incorrect floating Block 26/27 pill labels'
  );
  assert(
    campus3dMapSrc.includes("loc.id !== 'block-26' && loc.id !== 'block-27'"),
    'Campus3DMap must suppress incorrect floating Block 26/27 labels'
  );
  assert(searchServiceSrc.includes("'block-26'") && searchServiceSrc.includes("'block-27'"), 'SearchService indexes Block 26 and Block 27');
  assert(sheetSrc.includes('Shared Verified Complex Coordinates') && sheetSrc.includes('Get Directions'), 'PlaceDetailsSheet explains shared Block 25-28 coordinates and offers Get Directions');
  console.log('  ✓ Floating Block 26 & Block 27 pill labels removed across 2D, 3D, and Google maps');
  console.log('  ✓ Shared Block 25-28 verified coordinate (31.25350, 75.70250), search, and routing preserved\n');

  // --------------------------------------------------------------------------
  // TEST 3: Google Routes API v2 Compute Routes (WALK & DRIVE to Block 26/27)
  // --------------------------------------------------------------------------
  console.log('TEST 3: Google Routes API v2 Compute Routes (Block 26 & Block 27)');
  // Encoded polyline from Main Gate area -> Block 25-28 area (3 real multi-vertex points)
  const sampleEncodedPolyline = 'q{y}Dc~vlMaEcA}CgB';
  let capturedUrl = null;
  let capturedHeaders = null;
  let capturedBody = null;

  const mockSuccessFetch = async (url, init) => {
    capturedUrl = url;
    capturedHeaders = init.headers;
    capturedBody = JSON.parse(init.body);
    return {
      ok: true,
      status: 200,
      json: async () => ({
        routes: [
          {
            distanceMeters: 412,
            duration: '310s',
            description: 'Campus Outer Ring Rd',
            polyline: { encodedPolyline: sampleEncodedPolyline },
            legs: [
              {
                distanceMeters: 412,
                duration: '310s',
                steps: [
                  {
                    distanceMeters: 210,
                    staticDuration: '160s',
                    navigationInstruction: {
                      maneuver: 'DEPART',
                      instructions: 'Head north toward Mittal School of Business',
                    },
                    startLocation: { latLng: { latitude: 31.2523, longitude: 75.7022 } },
                    endLocation: { latLng: { latitude: 31.2531, longitude: 75.7024 } },
                  },
                  {
                    distanceMeters: 202,
                    staticDuration: '150s',
                    navigationInstruction: {
                      maneuver: 'TURN_RIGHT',
                      instructions: 'Turn right toward Block 26 / Block 27 entrance',
                    },
                    startLocation: { latLng: { latitude: 31.2531, longitude: 75.7024 } },
                    endLocation: { latLng: { latitude: 31.2535, longitude: 75.7025 } },
                  },
                ],
              },
            ],
          },
        ],
      }),
    };
  };

  // Walking test to Block 26
  const walkRes = await computeGoogleRouteServer(
    {
      origin: { lat: 31.2523, lng: 75.7022 },
      destination: { lat: 31.2535, lng: 75.7025 },
      mode: 'walking',
    },
    { apiKey: 'test-server-secret-key-1234', fetchImpl: mockSuccessFetch }
  );

  assert.strictEqual(walkRes.httpStatus, 200);
  assert.strictEqual(walkRes.body.status, 'OK');
  assert.strictEqual(walkRes.body.source, 'google_routes_api_v2');
  assert.strictEqual(capturedUrl, 'https://routes.googleapis.com/directions/v2:computeRoutes');
  assert.strictEqual(capturedHeaders['X-Goog-Api-Key'], 'test-server-secret-key-1234');
  assert.strictEqual(capturedBody.travelMode, 'WALK');
  assert.strictEqual(walkRes.body.route.distanceMeters, 412);
  assert.strictEqual(walkRes.body.route.duration, '310s');
  assert.strictEqual(walkRes.body.route.polyline.encodedPolyline, sampleEncodedPolyline);
  console.log('  ✓ WALK mode to Block 26 verified via Google Routes v2 computeRoutes');

  // Driving test to Block 27
  const driveRes = await computeGoogleRouteServer(
    {
      origin: { lat: 31.2523, lng: 75.7022 },
      destination: { lat: 31.2535, lng: 75.7025 },
      mode: 'car',
    },
    { apiKey: 'test-server-secret-key-1234', fetchImpl: mockSuccessFetch }
  );
  assert.strictEqual(driveRes.httpStatus, 200);
  assert.strictEqual(capturedBody.travelMode, 'DRIVE');
  assert.strictEqual(capturedBody.routingPreference, 'TRAFFIC_AWARE');
  console.log('  ✓ DRIVE mode to Block 27 verified via Google Routes v2 computeRoutes\n');

  // --------------------------------------------------------------------------
  // TEST 4: Invalid API Key, Billing Error, ZERO_RESULTS & Wheelchair Handling
  // --------------------------------------------------------------------------
  console.log('TEST 4: Error Handling (Invalid API Key, Billing Error, ZERO_RESULTS, GPS Denial)');

  // 4a. Invalid API Key
  const invalidKeyRes = await computeGoogleRouteServer(
    {
      origin: { lat: 31.2523, lng: 75.7022 },
      destination: { lat: 31.2535, lng: 75.7025 },
      mode: 'walking',
    },
    {
      apiKey: 'bad-key-123456',
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            message: 'API key not valid. Please pass a valid API key.',
          },
        }),
      }),
    }
  );
  assert.strictEqual(invalidKeyRes.httpStatus, 401);
  assert.strictEqual(invalidKeyRes.body.status, 'INVALID_API_KEY');
  assert(!JSON.stringify(invalidKeyRes).includes('bad-key-123456'), 'Invalid API key must never leak in error response');
  console.log('  ✓ Invalid API key handled gracefully (401 INVALID_API_KEY, key redacted)');

  // 4b. Billing Error
  const billingRes = await computeGoogleRouteServer(
    {
      origin: { lat: 31.2523, lng: 75.7022 },
      destination: { lat: 31.2535, lng: 75.7025 },
      mode: 'car',
    },
    {
      apiKey: 'valid-key-nobilling',
      fetchImpl: async () => ({
        ok: false,
        status: 403,
        json: async () => ({
          error: {
            code: 403,
            status: 'PERMISSION_DENIED',
            message: 'You must enable Billing on the Google Cloud Project at https://console.cloud.google.com/project/_/billing/enable',
          },
        }),
      }),
    }
  );
  assert.strictEqual(billingRes.httpStatus, 403);
  assert.strictEqual(billingRes.body.status, 'BILLING_ERROR');
  console.log('  ✓ Billing error handled gracefully (403 BILLING_ERROR)');

  // 4c. Internal Campus Route Unavailable (ZERO_RESULTS)
  const zeroRes = await computeGoogleRouteServer(
    {
      origin: { lat: 31.2541, lng: 75.7036 },
      destination: { lat: 31.255779, lng: 75.705485 },
      mode: 'car',
    },
    {
      apiKey: 'valid-key-123456',
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({}),
      }),
    }
  );
  assert.strictEqual(zeroRes.httpStatus, 200);
  assert.strictEqual(zeroRes.body.status, 'ZERO_RESULTS');
  console.log('  ✓ Unroutable internal campus segment returns ZERO_RESULTS without fake path');

  // 4d. GPS Permission Denial & Zero Silent Fallback in routingService & App
  const routingSrc = fs.readFileSync(
    path.join(__dirname, '../src/services/routingService.ts'),
    'utf8'
  );
  const appSrc = fs.readFileSync(
    path.join(__dirname, '../src/App.tsx'),
    'utf8'
  );
  const previewSrc = fs.readFileSync(
    path.join(__dirname, '../src/components/navigation/DirectionsPreviewCard.tsx'),
    'utf8'
  );

  assert(
    routingSrc.includes("errorCode: 'GPS_REQUIRED'") && routingSrc.includes('requiresGpsPermission: true'),
    'routingService must require live GPS origin for Google routing'
  );
  assert(
    routingSrc.includes("if (preferEngine === 'google') {\n      return this.calculateGoogleRoute(origin, destination, mode);\n    }") ||
      routingSrc.includes("if (preferEngine === 'google') {\r\n      return this.calculateGoogleRoute(origin, destination, mode);\r\n    }"),
    'routingService must return Google route result directly without falling back silently to old approximate route'
  );
  assert(
    appSrc.includes('const origin = userCoords;') &&
      !appSrc.includes('userCoords || { lat: 31.2536, lng: 75.7037 }'),
    'App must pass real userCoords (null when denied) in Google routing mode'
  );
  assert(
    previewSrc.includes('Live GPS Permission Required') && previewSrc.includes('Enable / Retry Live GPS'),
    'DirectionsPreviewCard must display GPS permission denial notice and retry control'
  );
  console.log('  ✓ GPS permission denial surfaced clearly without hardcoded fallback origin');
  console.log('  ✓ Zero silent fallback to approximate campus route confirmed\n');

  // --------------------------------------------------------------------------
  // TEST 5: Polyline Decoding & Source Verification + Secrets Hygiene
  // --------------------------------------------------------------------------
  console.log('TEST 5: Polyline Decoding, Google Source Attribution & Secrets Security');
  const googleServiceSrc = fs.readFileSync(
    path.join(__dirname, '../src/services/googleMapsService.ts'),
    'utf8'
  );
  const viteConfigSrc = fs.readFileSync(
    path.join(__dirname, '../vite.config.ts'),
    'utf8'
  );
  const envExampleSrc = fs.readFileSync(
    path.join(__dirname, '../.env.example'),
    'utf8'
  );

  assert(googleServiceSrc.includes('decodeEncodedPolyline('), 'googleMapsService decodes Google encodedPolyline');
  assert(googleServiceSrc.includes("getApiUrl('/api/google-routes/compute')"), 'googleMapsService routes requests through backend proxy');
  assert(!googleServiceSrc.includes('GOOGLE_MAPS_ROUTES_API_KEY'), 'Client googleMapsService must never reference server-side GOOGLE_MAPS_ROUTES_API_KEY');
  assert(!googleServiceSrc.includes('routes.googleapis.com'), 'Client googleMapsService must never call routes.googleapis.com directly');
  assert(viteConfigSrc.includes('handleGoogleRoutesHttpRequest'), 'Vite dev server exposes /api/google-routes/compute proxy');
  assert(envExampleSrc.includes('GOOGLE_MAPS_ROUTES_API_KEY=') && !envExampleSrc.includes('VITE_GOOGLE_MAPS_ROUTES_API_KEY'), '.env.example keeps server key non-VITE prefixed');
  assert(!/AIza[0-9A-Za-z_-]{35}/.test(googleServiceSrc + viteConfigSrc + envExampleSrc), 'Zero real Google API keys in source files');
  assert(routingSrc.includes("sourceEngine: 'google_routes_api'"), 'Google routes explicitly stamped sourceEngine: google_routes_api');
  console.log('  ✓ Routes originate from Google Routes API v2 encodedPolyline & steps');
  console.log('  ✓ Zero server API keys exposed in client source or .env.example\n');

  console.log('================================================================');
  console.log('ALL GOOGLE ROUTES API & BLOCK 26/27 TESTS PASSED (100% OK)');
  console.log('================================================================\n');
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
