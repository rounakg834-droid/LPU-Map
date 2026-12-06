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
  console.log('Running Intelligent Pedestrian Route Optimization Verification...');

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
  const { routingService } = loadTs('src/services/routingService.ts', {
    '../types/navigation': { NAVIGATION_MODES },
    '../data/campusRoadNetwork': { CAMPUS_ROAD_NETWORK },
    '../data/locations': { CAMPUS_LOCATIONS },
    './roadNetworkService': { roadNetworkService },
    './roadClosureService': { roadClosureService: { getActiveClosures: () => [] } },
    './routeQualityService': { routeQualityService },
    './googleMapsService': { googleMapsService: { getConfig: () => ({ hasApiKey: false }) } },
    './geoapifyService': { geoapifyService: {} },
    './valhallaService': { valhallaService: {} },
  });

  // 1. Pedestrian network classification, safety guards, and priority weighting
  const blueFootway = {
    id: 'test_footway',
    from: 'a',
    to: 'b',
    distanceMeters: 100,
    allowedModes: ['walking'],
    pathName: 'Campus Walkway',
    isWheelchairAccessible: true,
    surface: 'paver_blocks',
    highwayType: 'footway',
    category: 'footpath',
    isVerified: true,
  };
  const quietWhiteConnector = {
    id: 'test_service',
    from: 'a',
    to: 'b',
    distanceMeters: 100,
    allowedModes: ['walking', 'car'],
    pathName: 'Internal Campus Road',
    isWheelchairAccessible: false,
    surface: 'paved_asphalt',
    highwayType: 'service',
    category: 'service',
    maxSpeedKmh: 15,
    isVerified: true,
  };
  const arterialRoad = {
    id: 'test_tertiary',
    from: 'a',
    to: 'b',
    distanceMeters: 100,
    allowedModes: ['walking', 'car'],
    pathName: 'Campus Arterial Road',
    isWheelchairAccessible: false,
    surface: 'paved_asphalt',
    highwayType: 'tertiary',
    category: 'main_road',
    maxSpeedKmh: 30,
    isVerified: true,
  };
  const unsafeTrunkHighway = {
    id: 'test_trunk',
    from: 'a',
    to: 'b',
    distanceMeters: 100,
    allowedModes: ['walking', 'car'],
    pathName: 'NH-44 Highway',
    isWheelchairAccessible: false,
    surface: 'paved_asphalt',
    highwayType: 'trunk',
    category: 'main_road',
    isVerified: true,
  };
  const unverifiedRoad = {
    id: 'test_unverified',
    from: 'a',
    to: 'b',
    distanceMeters: 100,
    allowedModes: ['walking', 'car'],
    pathName: 'Unverified Lane',
    isWheelchairAccessible: false,
    surface: 'unpaved',
    highwayType: 'residential',
    category: 'internal_vehicle',
    isVerified: false,
  };

  assert.equal(routingService.isDedicatedPedestrianEdge(blueFootway), true);
  assert.equal(routingService.isPermittedWhiteRoadConnector(quietWhiteConnector), true);
  assert.equal(routingService.isPermittedWhiteRoadConnector(arterialRoad), true);
  assert.equal(
    routingService.isPermittedWhiteRoadConnector(unsafeTrunkHighway),
    false,
    'High-speed trunk highways must never be assumed safe for pedestrian walking'
  );
  assert.equal(
    routingService.isPermittedWhiteRoadConnector(unverifiedRoad),
    false,
    'Unverified vehicle roads must not be assumed safe for pedestrian walking'
  );

  const wFoot = routingService.getWalkingEdgeWeight(blueFootway);
  const wService = routingService.getWalkingEdgeWeight(quietWhiteConnector);
  const wArterial = routingService.getWalkingEdgeWeight(arterialRoad);
  assert.ok(wFoot < wService && wService < wArterial, 'Weights must prioritize blue footpaths > quiet white roads > arterial roads');

  // 2. Robo Park LPU: Block 26-27 (Recommended + footpath priority) AND Block 25 + Junction choices
  const findLoc = (q) => CAMPUS_LOCATIONS.find((l) => l.id === q || l.name.toLowerCase().includes(q));
  const roboPark = findLoc('robo park');
  const mittal = findLoc('auditorium');
  const unimall = findLoc('unimall');
  const library = findLoc('library');
  const admission = findLoc('admission block');
  const unipolish = findLoc('unipolish');
  assert.ok(roboPark && mittal && unimall && library && admission && unipolish);

  const gateOrigin = { lat: 31.2523, lng: 75.7022 };
  const roboRes = await routingService.calculateRouteOptions(
    gateOrigin,
    roboPark,
    'walking',
    'campus_graph',
    { maxOptions: 3, landmarks: CAMPUS_LOCATIONS }
  );
  assert.equal(roboRes.primaryRoute.status, 'available');
  assert.ok(roboRes.routes.length >= 2);
  assert.equal(roboRes.routes[0].isRecommended, true, 'Shortest safe route must be flagged isRecommended');
  assert.ok(
    roboRes.routes[0].corridorLabel.includes('Block 27') && roboRes.routes[0].corridorLabel.includes('Block 26'),
    'Block 26-27 corridor should be recommended for Robo Park LPU'
  );
  assert.ok(
    (roboRes.routes[0].pedestrianSharePercent ?? 0) >= 70,
    `Recommended Robo Park route should prioritize blue footpaths (got ${roboRes.routes[0].pedestrianSharePercent}%)`
  );
  assert.ok(
    roboRes.routes.some((r) => (r.corridorLabel || '').includes('Block 25')),
    'Alongside Block 25 alternative route should also be offered'
  );

  // Verify Junction Choices on multi-route options without node spam
  for (const r of roboRes.routes) {
    assert.ok(Array.isArray(r.junctionChoices) && r.junctionChoices.length >= 1, 'Expected junction choices between alternatives');
    assert.ok(r.junctionChoices.length <= 2, 'Must avoid forcing unnecessary choices at every minor graph node');
    for (const jc of r.junctionChoices) {
      assert.ok(jc.selectedAction && jc.alternativeAction, 'Junction choice must provide clear action text');
      assert.ok(jc.junctionName && jc.coordinates, 'Junction choice must identify junction location');
    }
  }

  // 3. Route requiring permitted white-road connector (Main Gate -> Mittal Auditorium via road connector)
  const mittalRes = await routingService.calculateRouteOptions(
    gateOrigin,
    mittal,
    'walking',
    'campus_graph',
    { maxOptions: 3, landmarks: CAMPUS_LOCATIONS }
  );
  assert.equal(mittalRes.primaryRoute.status, 'available');
  assert.ok(
    (mittalRes.primaryRoute.permittedRoadMeters ?? 0) > 0,
    'Expected permitted white-road connector to participate when connecting road-side destinations'
  );
  assert.ok(routeQualityService.validateRouteGeometry(mittalRes.primaryRoute).isValid);

  // 4. Single valid walking option (close origin) + Multiple destinations across campus
  const singleRes = await routingService.calculateRouteOptions(
    { lat: 31.25352, lng: 75.70315 },
    roboPark,
    'walking',
    'campus_graph',
    { maxOptions: 3, landmarks: CAMPUS_LOCATIONS }
  );
  assert.equal(singleRes.routes.length, 1);

  for (const dest of [unimall, library, admission, unipolish]) {
    const destRes = await routingService.calculateRouteOptions(
      gateOrigin,
      dest,
      'walking',
      'campus_graph',
      { maxOptions: 3, landmarks: CAMPUS_LOCATIONS }
    );
    assert.equal(destRes.primaryRoute.status, 'available', `${dest.name} must resolve cleanly`);
    assert.ok(destRes.primaryRoute.distanceMeters > 0);
    assert.ok(destRes.primaryRoute.estimatedTimeMinutes >= 1);
    assert.ok(destRes.primaryRoute.instructions.length >= 2);
    assert.equal(routeQualityService.validateRouteGeometry(destRes.primaryRoute).isValid, true);
  }

  // 5. Follow selected route during navigation (must stay on selected route without switching prematurely)
  const selectedBlock25 = roboRes.routes.find((r) => (r.corridorLabel || '').includes('Block 25'));
  assert.ok(selectedBlock25, 'Block 25 alternative route must exist');
  const midCoord = selectedBlock25.pathCoordinates[Math.floor(selectedBlock25.pathCoordinates.length / 2)];
  const progress = routingService.calculateRemainingDistanceAlongRoute(midCoord, selectedBlock25);
  assert.equal(progress.isOffRoute, false, 'Walking along selected alternative must not mark user off-route');
  assert.ok(progress.remainingMeters > 0 && progress.remainingMeters < selectedBlock25.distanceMeters);

  // Simulate repeated off-route recovery recalculation from alternate approach point near Block 25 west
  const recoveryRes = await routingService.calculateRouteOptions(
    { lat: 31.25335, lng: 75.7021 },
    roboPark,
    'walking',
    'campus_graph',
    { maxOptions: 4, landmarks: CAMPUS_LOCATIONS }
  );
  assert.equal(recoveryRes.primaryRoute.status, 'available');
  assert.ok(recoveryRes.routes.length >= 1);

  // 6. UI, map styling distinction & off-route stability wiring checks
  const cardSrc = fs.readFileSync(path.join(ROOT, 'src/components/navigation/DirectionsPreviewCard.tsx'), 'utf8');
  assert.ok(cardSrc.includes('Recommended'), 'Preview card must highlight recommended shortest safe route');
  assert.ok(cardSrc.includes('% footpath'), 'Preview card must show pedestrian path share when walking');
  assert.ok(cardSrc.includes('junction-choices-panel'), 'Preview card must render Junction Choices panel');
  assert.ok(cardSrc.includes('junction-switch-btn-'), 'Preview card must allow selecting alternative path at junctions');

  const map2dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  assert.ok(map2dSrc.includes("'campus-highways-walkways'") && map2dSrc.includes('#3b82f6'));
  const map3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');
  assert.ok(map3dSrc.includes("'campus-highways-walkways-3d'") && map3dSrc.includes('#1A73E8'));

  console.log('✅ All Intelligent Pedestrian Route Optimization checks passed!');
}

run().catch((err) => {
  console.error('❌ Pedestrian Optimization test failed:', err);
  process.exit(1);
});
