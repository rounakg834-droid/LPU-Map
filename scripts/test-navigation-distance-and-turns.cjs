const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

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
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', compiled.outputText);
  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
    if (id.endsWith('.json')) {
      return JSON.parse(fs.readFileSync(path.resolve(path.dirname(fullPath), id), 'utf8'));
    }
    return {};
  };
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

function run() {
  console.log('Running Navigation Distance, Turn Accuracy & Mobile UI Regression Tests...');

  if (typeof global.localStorage === 'undefined') {
    global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  }

  const campusNetworkJson = JSON.parse(read('src/data/campusRoadNetwork.json'));
  const { roadNetworkService } = loadTs('src/services/roadNetworkService.ts', {
    '../types/routing': {},
    '../types/location': {},
    '../types/navigation': {},
    '../data/campusRoadNetwork': { CAMPUS_ROAD_NETWORK: campusNetworkJson },
    './authService': { authService: { getCurrentUser: () => null, isAdmin: () => false } },
    './roadClosureService': { roadClosureService: { getActiveClosures: () => [] } },
  });
  const { routeQualityService } = loadTs('src/services/routeQualityService.ts', {
    '../types/navigation': {},
    '../types/location': {},
    '../data/osm_buildings.geojson.json': JSON.parse(read('src/data/osm_buildings.geojson.json')),
  });
  const { routingService } = loadTs('src/services/routingService.ts', {
    '../types/location': {},
    '../types/navigation': {},
    '../types/routing': {},
    '../data/locations': { CAMPUS_LOCATIONS: [] },
    './roadNetworkService': { roadNetworkService },
    './roadClosureService': { roadClosureService: { getActiveClosures: () => [] } },
    './routeQualityService': { routeQualityService },
    './googleMapsService': { googleMapsService: {} },
    './geoapifyService': { geoapifyService: { isConfigured: () => false } },
    './valhallaService': { valhallaService: {} },
  });

  // 1. Sub-meter cumulative polyline distance check (multi-point short route < 1km)
  const densePolyline = [];
  for (let i = 0; i <= 100; i++) {
    densePolyline.push({ lat: 31.2520 + i * 0.000018, lng: 75.7020 }); // ~2.0m steps -> ~200.1m total
  }
  const exactTotal = routingService.calculatePolylineLengthMeters(densePolyline);
  assert(exactTotal > 195 && exactTotal < 205, `Expected ~200m total, got ${exactTotal.toFixed(2)}m`);

  // 2. Real L-shaped multi-edge turn instruction distance accumulation & monotonic GPS progress
  // First straight leg runs north across 3 nodes (~150m), then turns LEFT (west) for ~100m
  const routePolyline = [
    { lat: 31.2520, lng: 75.7040 }, // idx 0 (0m)
    { lat: 31.25245, lng: 75.7040 }, // idx 1 (~50m, straight)
    { lat: 31.25290, lng: 75.7040 }, // idx 2 (~100m, straight)
    { lat: 31.25335, lng: 75.7040 }, // idx 3 (~150m, turn LEFT corner!)
    { lat: 31.25335, lng: 75.70348 }, // idx 4 (~200m)
    { lat: 31.25335, lng: 75.70295 }, // idx 5 (~250m, destination)
  ];

  const leg1Meters = Math.round(routingService.calculatePolylineLengthMeters(routePolyline.slice(0, 4)));
  const leg2Meters = Math.round(routingService.calculatePolylineLengthMeters(routePolyline.slice(3)));
  const totalMeters = Math.round(routingService.calculatePolylineLengthMeters(routePolyline));

  const mockPlan = {
    id: 'test_turn_route',
    origin: routePolyline[0],
    destination: { id: 'test-dest', name: 'Test Block', shortName: 'Test Block', coordinates: routePolyline[5] },
    mode: 'walking',
    status: 'available',
    distanceMeters: totalMeters,
    estimatedTimeMinutes: Math.max(1, Math.round(totalMeters / 1.25 / 60)),
    pathCoordinates: routePolyline,
    instructions: [
      {
        id: 'inst_0',
        instruction: 'Head north on Campus Walkway',
        maneuver: 'depart',
        distanceMeters: leg1Meters,
        durationSeconds: Math.round(leg1Meters / 1.25),
        coordinates: routePolyline[0],
        pathName: 'Campus Walkway',
        startShapeIndex: 0,
      },
      {
        id: 'inst_1',
        instruction: 'Turn left onto Academic Lane',
        maneuver: 'turn_left',
        distanceMeters: leg2Meters,
        durationSeconds: Math.round(leg2Meters / 1.25),
        coordinates: routePolyline[3],
        pathName: 'Academic Lane',
        startShapeIndex: 3,
      },
      {
        id: 'inst_2',
        instruction: 'Arrive at Test Block',
        maneuver: 'arrive',
        distanceMeters: 0,
        durationSeconds: 0,
        coordinates: routePolyline[5],
        pathName: 'Test Block',
        startShapeIndex: 5,
      },
    ],
    isVerifiedRoute: true,
  };

  // Start at origin: remaining === totalMeters, distanceToNextManeuver === leg1Meters
  const atStart = routingService.calculateRemainingDistanceAlongRoute(routePolyline[0], mockPlan);
  assert.strictEqual(atStart.nextStepIndex, 0);
  assert.strictEqual(atStart.remainingMeters, totalMeters);
  assert(Math.abs(atStart.distanceToNextManeuver - leg1Meters) <= 1, 'Initial turn countdown must match full leg1 length');

  // At 5m BEFORE the turn corner: must STILL be Step 0 (not prematurely marked done!)
  const beforeCorner = { lat: 31.253305, lng: 75.7040 }; // ~5m south of corner
  const atBeforeCorner = routingService.calculateRemainingDistanceAlongRoute(beforeCorner, mockPlan, {
    minProgressMeters: leg1Meters - 20,
    lastSegmentIndex: 2,
    gpsAccuracyMeters: 8,
  });
  assert.strictEqual(atBeforeCorner.nextStepIndex, 0, 'Must NOT advance past turn 5m before corner');
  assert(atBeforeCorner.distanceToNextManeuver >= 4 && atBeforeCorner.distanceToNextManeuver <= 7);

  // Backwards 10m GPS jitter while stationary near corner: progress MUST NOT jump backwards!
  const jitterBack = { lat: 31.25321, lng: 75.7040 };
  const afterJitter = routingService.calculateRemainingDistanceAlongRoute(jitterBack, mockPlan, {
    minProgressMeters: atBeforeCorner.progressMeters,
    lastSegmentIndex: atBeforeCorner.snappedSegmentIndex,
    gpsAccuracyMeters: 20,
  });
  assert.strictEqual(afterJitter.nextStepIndex, 0);
  assert(afterJitter.remainingMeters <= atBeforeCorner.remainingMeters + 1, 'GPS jitter must not inflate remaining distance');

  // After completing left turn (~15m west onto Academic Lane): Step 1 activates & remaining equals leg2 - 15m!
  const afterTurn = { lat: 31.25335, lng: 75.70384 };
  const postTurn = routingService.calculateRemainingDistanceAlongRoute(afterTurn, mockPlan, {
    minProgressMeters: atBeforeCorner.progressMeters,
    lastSegmentIndex: atBeforeCorner.snappedSegmentIndex,
    gpsAccuracyMeters: 8,
  });
  assert.strictEqual(postTurn.nextStepIndex, 1, 'Must advance to Step 1 after completing left turn');
  assert.strictEqual(postTurn.distanceToNextManeuver, postTurn.remainingMeters, 'Distance to next (arrive) matches total remaining');
  assert(postTurn.remainingMeters < leg2Meters, 'Remaining distance decreased cleanly along leg 2');

  // 3. Long >= 1 km route distance check
  const longRouteCoords = [
    { lat: 31.26069, lng: 75.70675 },
    { lat: 31.25578, lng: 75.70549 },
    { lat: 31.24837, lng: 75.70813 },
  ];
  const longMeters = routingService.calculatePolylineLengthMeters(longRouteCoords);
  assert(longMeters >= 1000, `Expected long campus route >= 1000m, got ${longMeters.toFixed(1)}m`);

  // 4. Static contract verification for UI & map components
  const turnCardSrc = read('src/components/navigation/NavigationTurnCard.tsx');
  const bottomBarSrc = read('src/components/navigation/NavigationBottomBar.tsx');
  const stepsModalSrc = read('src/components/navigation/NavigationStepsModal.tsx');
  const campusMapSrc = read('src/components/map/CampusMap.tsx');
  const campus3DSrc = read('src/components/map/Campus3DMap.tsx');
  const turnMarkerSrc = read('src/utils/turnHighlightMarker.ts');
  const appSrc = read('src/App.tsx');

  assert(turnMarkerSrc.includes('active-turn-highlight'), 'Turn highlight element must expose testid');
  assert(campusMapSrc.includes('createTurnHighlightElement'), '2D map must highlight upcoming turn point');
  assert(campus3DSrc.includes('createTurnHighlightElement'), '3D map must highlight upcoming turn point');
  assert(turnCardSrc.includes('px-2.5 py-2 sm:p-4') && turnCardSrc.includes('w-9 h-9 sm:w-14 sm:h-14'), 'Top nav card must use compact mobile spacing and icon size');
  assert(bottomBarSrc.includes('w-11 h-11 sm:w-9 sm:h-9') && bottomBarSrc.includes('min-h-[44px]'), 'Bottom nav bar must compact spacing while preserving >=44px mobile tap targets');
  assert(bottomBarSrc.includes('>= 1000') && turnCardSrc.includes('>= 1000') && stepsModalSrc.includes('>= 1000'), 'All nav UI surfaces must show meters <1km and km >=1km');
  assert(appSrc.includes('routeProgressRef') && appSrc.includes('upcomingTurnInstruction'), 'App must maintain monotonic route progress and pass upcomingTurn');

  console.log('ALL NAVIGATION DISTANCE, TURN ACCURACY & MOBILE UI TESTS PASSED');
}

run();
