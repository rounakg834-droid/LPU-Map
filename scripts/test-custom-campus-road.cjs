const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

// Polyfill browser localStorage for persistence verification
const storageMap = new Map();
global.localStorage = {
  getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
  setItem: (k, v) => storageMap.set(k, String(v)),
  removeItem: (k) => storageMap.delete(k),
  clear: () => storageMap.clear(),
};

const moduleCache = new Map();

function resolveTsOrJson(fromFile, spec) {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(fromFile), spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.json`,
    path.join(base, 'index.ts'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  }
  return null;
}

function loadModule(relOrAbsPath, overrides = {}) {
  const fullPath = path.isAbsolute(relOrAbsPath)
    ? relOrAbsPath
    : path.join(ROOT, relOrAbsPath);

  if (Object.prototype.hasOwnProperty.call(overrides, fullPath)) {
    return overrides[fullPath];
  }
  if (moduleCache.has(fullPath)) {
    return moduleCache.get(fullPath).exports;
  }

  if (fullPath.endsWith('.json')) {
    const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    const entry = { exports: parsed };
    moduleCache.set(fullPath, entry);
    return parsed;
  }

  const raw = fs
    .readFileSync(fullPath, 'utf8')
    .replace(/\bimport\.meta\.env\b/g, '({ BASE_URL: "/LPU-Map/", DEV: false, PROD: true })')
    .replace(/\bimport\.meta\b/g, '({ env: { BASE_URL: "/LPU-Map/" } })');
  const compiled = ts.transpileModule(raw, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });

  const mod = { exports: {} };
  moduleCache.set(fullPath, mod);
  const fn = new Function('require', 'module', 'exports', compiled.outputText);

  const customRequire = (spec) => {
    const resolved = resolveTsOrJson(fullPath, spec);
    if (resolved) {
      return loadModule(resolved, overrides);
    }
    return require(spec);
  };

  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

async function runTests() {
  console.log('=== Testing Permanent Custom Campus Road Integration ===');

  const adminAuthPath = path.join(ROOT, 'src/services/authService.ts');
  const overrides = {
    [adminAuthPath]: {
      authService: {
        isAdmin: () => true,
        getCurrentAdmin: () => ({ email: 'admin@lpu.co.in' }),
      },
    },
  };

  const { CUSTOM_ROAD_01_ID, CUSTOM_ROAD_01_WAYPOINTS } = loadModule(
    'src/data/customCampusRoads.ts',
    overrides
  );
  const { RoadNetworkService } = loadModule('src/services/roadNetworkService.ts', overrides);
  const { osmBuildingsService } = loadModule('src/services/osmBuildingsService.ts', overrides);
  const { routingService } = loadModule('src/services/routingService.ts', overrides);
  const { routeQualityService } = loadModule('src/services/routeQualityService.ts', overrides);

  const expectedLatLng = [
    { lat: 31.250337, lng: 75.702326 },
    { lat: 31.250344, lng: 75.703021 },
    { lat: 31.249304, lng: 75.703028 },
    { lat: 31.248984, lng: 75.702989 },
  ];
  const expectedGeoJson = [
    [75.702326, 31.250337],
    [75.703021, 31.250344],
    [75.703028, 31.249304],
    [75.702989, 31.248984],
  ];

  // 1. Exact coordinates & sequence
  assert.deepStrictEqual(
    CUSTOM_ROAD_01_WAYPOINTS,
    expectedLatLng,
    'Custom road waypoints must match user coordinates verbatim'
  );

  const rns = new RoadNetworkService();
  const customSeg = rns.getSegments().find((s) => s.id === CUSTOM_ROAD_01_ID);
  assert.ok(customSeg, 'Custom road segment must exist in RoadNetworkService');
  assert.deepStrictEqual(customSeg.geometry, expectedLatLng, 'Segment geometry must preserve exact order');
  assert.strictEqual(customSeg.isOneWay, false, 'Road must be bidirectional');
  assert.deepStrictEqual(customSeg.allowedModes, ['walking', 'bike', 'car']);
  assert.strictEqual(customSeg.wheelchairStatus, 'unverified');
  assert.ok(
    customSeg.verificationSource && customSeg.verificationSource.toLowerCase().includes('pending physical verification'),
    'Verification metadata must flag pending physical verification'
  );
  assert.ok(
    Math.abs(customSeg.distanceMeters - 217) <= 1,
    `Expected ~217m total road distance, got ${customSeg.distanceMeters}m`
  );

  // 2. Zero building collisions across custom road & connectors
  const customFamily = rns.getSegments().filter((s) => s.id.startsWith('custom_road_01'));
  for (const seg of customFamily) {
    for (let i = 0; i < seg.geometry.length - 1; i++) {
      const col = routeQualityService.checkSegmentBuildingCollision(seg.geometry[i], seg.geometry[i + 1]);
      assert.strictEqual(
        col.collides,
        false,
        `Custom segment ${seg.id} leg ${i} must not collide with any building (hit: ${col.buildingName})`
      );
    }
  }

  // 3. Single-source GeoJSON display across 2D, Satellite & 3D
  const displayGeoJson = osmBuildingsService.getDisplayHighwaysGeoJson();
  const feature = displayGeoJson.features.find((f) => f.properties?.id === CUSTOM_ROAD_01_ID);
  assert.ok(feature, 'Display highways GeoJSON must include custom_road_01');
  assert.deepStrictEqual(
    feature.geometry.coordinates,
    expectedGeoJson,
    'GeoJSON LineString must match exact [lng, lat] coordinates in sequence'
  );
  assert.strictEqual(feature.properties.highway, 'service');

  // 4. Routing & Turn-by-Turn discovery in walking, bike, and car modes
  const originNearP1 = { lat: 31.25034, lng: 75.70242 }; // Right on P1->P2 entry just east of Sports Complex roundabout
  const destNearP4 = {
    id: 'test-p4-endpoint',
    name: 'South Campus Road End (P4)',
    shortName: 'Road End P4',
    category: 'hostel_boys',
    coordinates: { lat: 31.248984, lng: 75.702989 },
    entranceCoordinates: { lat: 31.248984, lng: 75.702989 },
    isEntranceConfirmed: true,
    description: 'Verification target',
    tags: [],
  };

  for (const mode of ['walking', 'bike', 'car']) {
    const plan = await routingService.calculateCampusGraphRoute(originNearP1, destNearP4, mode);
    assert.strictEqual(plan.status, 'available', `${mode} route via custom road must succeed`);
    assert.ok(
      plan.edgeIds && plan.edgeIds.includes(`${CUSTOM_ROAD_01_ID}_fwd`),
      `${mode} route must traverse custom_road_01_fwd (got: ${plan.edgeIds?.join(', ')})`
    );
    const hasTurnAtP2 = plan.instructions.some((inst) => inst.maneuver === 'turn_right');
    assert.ok(
      hasTurnAtP2,
      `${mode} instructions must include turn_right at P2 (got: ${plan.instructions.map((i) => i.instruction).join(' | ')})`
    );
  }

  // Also verify multi-route discovery from roundabout discovers custom_road_01 as an available corridor
  const roundaboutOrigin = { lat: 31.25039, lng: 75.70224 };
  const altsFromRoundabout = await routingService.findCampusGraphRouteAlternatives(roundaboutOrigin, destNearP4, 'walking', 3);
  assert.ok(
    altsFromRoundabout.some((r) => r.edgeIds?.includes(`${CUSTOM_ROAD_01_ID}_fwd`)),
    'Alternative route search from Sports Complex roundabout must discover custom_road_01 corridor'
  );

  // Reverse direction (P4 -> P3 -> P2 -> P1 corridor)
  const destNearP1 = {
    ...destNearP4,
    id: 'test-p1-endpoint',
    name: 'Sports Complex Road Entry (P1 East)',
    coordinates: { lat: 31.250339, lng: 75.70245 },
    entranceCoordinates: { lat: 31.250339, lng: 75.70245 },
  };
  const revPlan = await routingService.calculateCampusGraphRoute(
    { lat: 31.248966, lng: 75.70292 },
    destNearP1,
    'walking'
  );
  assert.strictEqual(revPlan.status, 'available', 'Reverse walking route must succeed');
  assert.ok(
    revPlan.edgeIds && revPlan.edgeIds.includes(`${CUSTOM_ROAD_01_ID}_rev`),
    `Reverse route must traverse custom_road_01_rev (got: ${revPlan.edgeIds?.join(', ')})`
  );
  assert.ok(
    revPlan.instructions.some((inst) => inst.maneuver === 'turn_left'),
    `Reverse P4->P1 route must emit turn_left at P2 (got: ${revPlan.instructions.map((i) => i.instruction).join(' | ')})`
  );

  // Wheelchair mode must NOT traverse unverified custom_road_01
  const wheelchairPlan = await routingService.calculateCampusGraphRoute(originNearP1, destNearP4, 'wheelchair');
  assert.ok(
    !(wheelchairPlan.edgeIds || []).some((id) => id.startsWith(CUSTOM_ROAD_01_ID)),
    'Unverified custom road must not be used for strict wheelchair routing'
  );

  // 5. Persistence & Admin Map Editor operations (rename, disable/enable, delete, reset)
  const singletonRns = loadModule('src/services/roadNetworkService.ts', overrides).roadNetworkService;
  singletonRns.updateSegment(CUSTOM_ROAD_01_ID, { name: 'Sports Track East Link' });
  const reloaded1 = new RoadNetworkService();
  assert.strictEqual(
    reloaded1.getSegments().find((s) => s.id === CUSTOM_ROAD_01_ID)?.name,
    'Sports Track East Link',
    'Admin rename must persist across reloads'
  );

  // Disable segment -> disappears from display GeoJSON and routing graph
  singletonRns.toggleSegmentDisabled(CUSTOM_ROAD_01_ID, true);
  assert.strictEqual(
    osmBuildingsService.getDisplayHighwaysGeoJson().features.some((f) => f.properties?.id === CUSTOM_ROAD_01_ID),
    false,
    'Disabled road must be omitted from display highways GeoJSON'
  );
  routingService.refreshGraph();
  const disabledGraphPlan = await routingService.calculateCampusGraphRoute(originNearP1, destNearP4, 'car');
  assert.ok(
    !(disabledGraphPlan.edgeIds || []).includes(`${CUSTOM_ROAD_01_ID}_fwd`),
    'Disabled custom road must not be routed'
  );

  // Re-enable -> returns with previous modes
  singletonRns.toggleSegmentDisabled(CUSTOM_ROAD_01_ID, false);
  const reenabledSeg = singletonRns.getSegments().find((s) => s.id === CUSTOM_ROAD_01_ID);
  assert.deepStrictEqual(reenabledSeg.allowedModes, ['walking', 'bike', 'car']);
  routingService.refreshGraph();
  const reenabledCar = await routingService.calculateCampusGraphRoute(originNearP1, destNearP4, 'car');
  assert.ok(reenabledCar.edgeIds?.includes(`${CUSTOM_ROAD_01_ID}_fwd`));

  // Delete -> stays deleted across reload
  singletonRns.deleteSegment(CUSTOM_ROAD_01_ID);
  const reloadedAfterDelete = new RoadNetworkService();
  assert.strictEqual(
    reloadedAfterDelete.getSegments().some((s) => s.id === CUSTOM_ROAD_01_ID),
    false,
    'Deleted custom road must remain deleted across reloads'
  );

  // Reset -> restores base + permanent custom road
  singletonRns.resetToBaseOsm();
  const reloadedAfterReset = new RoadNetworkService();
  assert.strictEqual(
    reloadedAfterReset.getSegments().some((s) => s.id === CUSTOM_ROAD_01_ID),
    true,
    'Reset must preserve permanent custom road'
  );

  console.log('ALL PERMANENT CUSTOM ROAD TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
