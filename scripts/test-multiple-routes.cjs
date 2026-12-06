const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadTs(relativePath, mocks = {}) {
  const fullPath = path.join(ROOT, relativePath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const module = { exports: {} };
  const fn = new Function('require', 'module', 'exports', compiled.outputText);
  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    if (id.endsWith('.json')) {
      const resolved = path.resolve(path.dirname(fullPath), id);
      return JSON.parse(fs.readFileSync(resolved, 'utf8'));
    }
    return {};
  };
  fn(customRequire, module, module.exports);
  return module.exports;
}

async function run() {
  console.log('Running Google Maps-Style Multiple Route Selection Verification...');

  global.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

  const { NAVIGATION_MODES } = loadTs('src/types/navigation.ts');
  const { CUSTOM_CAMPUS_BUILDINGS } = loadTs('src/data/customCampusBuildings.ts');
  const { CAMPUS_LOCATIONS } = loadTs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS },
  });
  const { CAMPUS_ROAD_NETWORK } = loadTs('src/data/campusRoadNetwork.ts');
  const { roadNetworkService } = loadTs('src/services/roadNetworkService.ts', {
    '../data/campusRoadNetwork': { CAMPUS_ROAD_NETWORK },
    './authService': { authService: { getSession: () => null } },
  });
  const { routeQualityService } = loadTs('src/services/routeQualityService.ts', {
    './roadNetworkService': { roadNetworkService },
  });
  const { ValhallaService } = loadTs('src/services/valhallaService.ts', {
    './apiConfig': {
      BACKEND_API_URL: 'http://localhost:8787',
      getApiUrl: (p) => `http://localhost:8787${p}`,
      isStaticHosting: () => false,
    },
  });

  // 1. Verify Valhalla proxy & service support alternate routes cleanly
  const proxySource = fs.readFileSync(path.join(ROOT, 'server/valhallaProxyHandler.mjs'), 'utf8');
  assert.ok(proxySource.includes('alternates: requestedAlternates'), 'Valhalla proxy should request up to 2 alternate routes');
  assert.ok(proxySource.includes('payload?.alternates'), 'Valhalla proxy should normalize payload.alternates');

  const valhallaSvc = new ValhallaService();
  const valhallaRes = await valhallaSvc.calculateRoute(
    { lat: 31.2523, lng: 75.7022 },
    { lat: 31.2535, lng: 75.70334 },
    'walking',
    {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'OK',
          route: {
            distanceMeters: 245,
            durationSeconds: 196,
            pathCoordinates: [
              { lat: 31.2523, lng: 75.7022 },
              { lat: 31.2526, lng: 75.7031 },
              { lat: 31.2535, lng: 75.70334 },
            ],
            steps: [
              {
                instruction: 'Walk north between Block 26 and Block 27',
                maneuverType: 1,
                distanceMeters: 245,
                durationSeconds: 196,
                coordinates: { lat: 31.2523, lng: 75.7022 },
              },
            ],
          },
          alternates: [
            {
              distanceMeters: 258,
              durationSeconds: 206,
              pathCoordinates: [
                { lat: 31.2523, lng: 75.7022 },
                { lat: 31.2532, lng: 75.7023 },
                { lat: 31.2535, lng: 75.70334 },
              ],
              steps: [
                {
                  instruction: 'Walk north alongside Block 25',
                  maneuverType: 1,
                  distanceMeters: 258,
                  durationSeconds: 206,
                  coordinates: { lat: 31.2523, lng: 75.7022 },
                },
              ],
            },
          ],
        }),
      }),
    }
  );
  assert.equal(valhallaRes.status, 'OK');
  assert.equal(valhallaRes.alternates?.length, 1, 'ValhallaService must parse upstream alternate routes');

  const { routingService } = loadTs('src/services/routingService.ts', {
    '../types/navigation': { NAVIGATION_MODES },
    '../data/campusRoadNetwork': { CAMPUS_ROAD_NETWORK },
    '../data/locations': { CAMPUS_LOCATIONS },
    './roadNetworkService': { roadNetworkService },
    './roadClosureService': { roadClosureService: { getActiveClosures: () => [] } },
    './routeQualityService': { routeQualityService },
    './googleMapsService': { googleMapsService: { getConfig: () => ({ hasApiKey: false }) } },
    './geoapifyService': { geoapifyService: {} },
    './valhallaService': { valhallaService: valhallaSvc },
  });

  // 2. Verify Robo Park LPU multi-corridor discovery (Block 26/27 & Alongside Block 25)
  const findLoc = (q) => CAMPUS_LOCATIONS.find((l) => l.id === q || l.name.toLowerCase().includes(q));
  const roboPark = findLoc('robo park');
  const unimall = findLoc('unimall');
  const library = findLoc('library');
  assert.ok(roboPark && unimall && library, 'Campus landmarks must exist');

  const roboRoutesRes = await routingService.calculateRouteOptions(
    { lat: 31.2523, lng: 75.7022 },
    roboPark,
    'walking',
    'campus_graph',
    { maxOptions: 3, landmarks: CAMPUS_LOCATIONS }
  );

  assert.equal(roboRoutesRes.primaryRoute.status, 'available');
  assert.ok(
    roboRoutesRes.routes.length >= 2,
    `Expected >=2 distinct corridors to Robo Park LPU, got ${roboRoutesRes.routes.length}`
  );
  const roboLabels = roboRoutesRes.routes.map((r) => r.corridorLabel || '').join(' | ');
  assert.ok(
    roboLabels.includes('Block 26') && roboLabels.includes('Block 27'),
    `Expected a Block 26 & Block 27 corridor in Robo Park options, got: ${roboLabels}`
  );
  assert.ok(
    roboLabels.includes('Block 25'),
    `Expected a Block 25 corridor in Robo Park options, got: ${roboLabels}`
  );

  for (let i = 0; i < roboRoutesRes.routes.length; i++) {
    const r = roboRoutesRes.routes[i];
    assert.ok(r.pathCoordinates.length >= 2, 'Route must have valid geometry');
    assert.ok(r.distanceMeters > 0, 'Route must have positive distance');
    assert.ok(r.estimatedTimeMinutes >= 1, 'Route must have positive ETA');
    assert.ok(r.instructions.length >= 1, 'Route must have turn-by-turn instructions');
    assert.ok(r.corridorLabel && r.corridorLabel.trim().length > 0, 'Route must have non-empty corridorLabel');
    for (let j = i + 1; j < roboRoutesRes.routes.length; j++) {
      assert.ok(
        routingService.areRoutesGenuinelyDistinct(r, roboRoutesRes.routes[j]),
        `Routes ${i} and ${j} must be genuinely distinct physically`
      );
    }
  }

  // 3. Verify general campus destinations also discover multiple valid routes
  for (const dest of [unimall, library]) {
    const res = await routingService.calculateRouteOptions(
      { lat: 31.2523, lng: 75.7022 },
      dest,
      'walking',
      'campus_graph',
      { maxOptions: 3, landmarks: CAMPUS_LOCATIONS }
    );
    assert.equal(res.primaryRoute.status, 'available');
    assert.ok(
      res.routes.length >= 2,
      `Expected >=2 valid walking corridors to ${dest.name}, got ${res.routes.length}`
    );
  }

  // 4. Verify single-corridor short-hop & duplicate suppression never fabricates alternatives
  const duplicateMerged = routingService.areRoutesGenuinelyDistinct(
    roboRoutesRes.routes[0],
    { ...roboRoutesRes.routes[0], id: 'dup_clone' }
  );
  assert.equal(duplicateMerged, false, 'Identical routes must never be treated as distinct alternatives');

  const closeOrigin = { lat: 31.25352, lng: 75.70315 };
  const closeResult = await routingService.calculateRouteOptions(
    closeOrigin,
    roboPark,
    'walking',
    'campus_graph',
    { maxOptions: 3, landmarks: CAMPUS_LOCATIONS }
  );
  assert.equal(closeResult.primaryRoute.status, 'available');
  assert.equal(closeResult.routes.length, 1, 'Single-corridor arrival within 35m must not fabricate alternatives');

  // 5. Verify 2D, 3D, Preview Card, and App source wiring
  const map2dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  assert.ok(map2dSrc.includes("'alternative-routes'"), 'CampusMap must define alternative-routes GeoJSON source');
  assert.ok(map2dSrc.includes("'alternative-routes-line'"), 'CampusMap must render dashed alternative routes line');
  assert.ok(map2dSrc.includes("'alternative-routes-hit'"), 'CampusMap must support clicking alternative routes on map');

  const map3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');
  assert.ok(map3dSrc.includes("'alternative-routes-3d'"), 'Campus3DMap must define alternative-routes-3d GeoJSON source');
  assert.ok(map3dSrc.includes("'alternative-routes-3d-line'"), 'Campus3DMap must render dashed alternative routes in 3D');
  assert.ok(map3dSrc.includes("'alternative-routes-3d-hit'"), 'Campus3DMap must support clicking alternative routes in 3D');

  const cardSrc = fs.readFileSync(path.join(ROOT, 'src/components/navigation/DirectionsPreviewCard.tsx'), 'utf8');
  assert.ok(cardSrc.includes('route-options-panel'), 'DirectionsPreviewCard must render Route Options selector');
  assert.ok(cardSrc.includes('route-option-card-'), 'DirectionsPreviewCard must render selectable route option cards');
  assert.ok(cardSrc.includes('onSelectRouteOption'), 'DirectionsPreviewCard must wire onSelectRouteOption');

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('calculateRouteOptions'), 'App must call calculateRouteOptions for route preview & rerouting');
  assert.ok(appSrc.includes('preferredCorridorRef'), 'App must preserve selected corridor preference during navigation');
  assert.ok(appSrc.includes('onSelectRouteOption={handleSelectRouteOption}'), 'App must wire route selection between map & card');

  console.log('✅ All Google Maps-Style Multiple Route Selection checks passed!');
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
