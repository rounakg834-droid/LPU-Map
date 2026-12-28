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
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', compiled.outputText);
  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    if (id.endsWith('.json')) {
      return JSON.parse(fs.readFileSync(path.resolve(path.dirname(fullPath), id), 'utf8'));
    }
    if (id.startsWith('.')) {
      const base = path.resolve(path.dirname(fullPath), id);
      for (const ext of ['.ts', '.tsx', '.js']) {
        if (fs.existsSync(base + ext)) {
          return loadTs(path.relative(ROOT, base + ext), mocks);
        }
      }
    }
    return {};
  };
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

async function run() {
  console.log('=== Testing Phase A1 Routing Bug Fixes ===');

  const store = new Map();
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  // 4. Verify stale seeded demo closure is removed cleanly while preserving real admin closures
  store.set(
    'lpu_cached_road_closures',
    JSON.stringify([
      {
        id: 'closure_unipolis_stage_prep',
        title: 'Baldev Raj Mittal UniPolis Stage Setup',
        edgeId: 'e_polis_concourse',
        nodeA: 'n_unipolis_concourse',
        nodeB: 'n_boulevard_2',
        startTime: new Date(Date.now() - 3600000).toISOString(),
        endTime: new Date(Date.now() + 86400000).toISOString(),
        status: 'active',
        approvedByAdmin: true,
      },
      {
        id: 'real_admin_closure_1',
        title: 'Library Ramp Repair',
        edgeId: 'osm_e_test_real',
        nodeA: 'n_real_a',
        nodeB: 'n_real_b',
        segmentDescription: 'Test Real Closure Segment',
        startTime: new Date(Date.now() - 3600000).toISOString(),
        endTime: new Date(Date.now() + 86400000).toISOString(),
        status: 'active',
        approvedByAdmin: true,
      },
    ])
  );

  const { roadClosureService } = loadTs('src/services/roadClosureService.ts', {
    '../config/firebase': { db: null, isFirebaseConfigured: false },
    'firebase/firestore': {},
  });
  const activeLoaded = roadClosureService.getActiveClosures();
  assert.equal(activeLoaded.length, 1, 'Stale demo closure must be purged while real admin closure remains');
  assert.equal(activeLoaded[0].id, 'real_admin_closure_1');

  // Fresh clean storage should have zero default active closures
  store.clear();
  const { roadClosureService: freshClosureSvc } = loadTs('src/services/roadClosureService.ts', {
    '../config/firebase': { db: null, isFirebaseConfigured: false },
    'firebase/firestore': {},
  });
  assert.equal(freshClosureSvc.getActiveClosures().length, 0, 'Fresh session must have 0 synthetic default closures');

  // Load RoutingService with mutable active closures list and static-hosting Valhalla unavailability
  let mockActiveClosures = [];
  const { CUSTOM_CAMPUS_BUILDINGS } = loadTs('src/data/customCampusBuildings.ts');
  const { CAMPUS_LOCATIONS } = loadTs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS },
  });
  const { CAMPUS_ROAD_NETWORK } = loadTs('src/data/campusRoadNetwork.ts');
  const { roadNetworkService } = loadTs('src/services/roadNetworkService.ts', {
    '../data/campusRoadNetwork': { CAMPUS_ROAD_NETWORK },
    './authService': { authService: { getSession: () => null, isAdmin: () => false } },
  });
  const { routeQualityService } = loadTs('src/services/routeQualityService.ts', {
    './roadNetworkService': { roadNetworkService },
  });

  const { RoutingService } = loadTs('src/services/routingService.ts', {
    './roadNetworkService': { roadNetworkService },
    './roadClosureService': { roadClosureService: { getActiveClosures: () => mockActiveClosures } },
    './routeQualityService': { routeQualityService },
    './googleMapsService': { googleMapsService: {} },
    './geoapifyService': { geoapifyService: { isConfigured: () => false } },
    '../data/locations': { CAMPUS_LOCATIONS },
    './valhallaService': {
      valhallaService: {
        calculateRoute: async () => ({
          status: 'PROXY_UNAVAILABLE',
          errorCode: 'VALHALLA_PROXY_UNAVAILABLE',
          errorMessage: 'Static hosting fallback',
          pathCoordinates: [],
          distanceMeters: 0,
          durationSeconds: 0,
          steps: [],
        }),
      },
    },
  });

  const router = new RoutingService();
  const loc = (id) => CAMPUS_LOCATIONS.find((l) => l.id === id);

  // 1. GPS denied (origin = null) + static hosting fallback previews from Main Gate 1
  const noGpsPreview = await router.calculateRouteOptions(null, loc('unimall'), 'walking', 'valhalla');
  assert.equal(noGpsPreview.primaryRoute.status, 'available', 'GPS denied must still preview campus route from Main Gate 1');
  assert.equal(noGpsPreview.primaryRoute.sourceEngine, 'campus_graph');
  assert.equal(noGpsPreview.primaryRoute.isFallbackOrigin, true);
  assert.deepEqual(noGpsPreview.primaryRoute.origin, { lat: 31.2523, lng: 75.7022 });
  assert.equal(
    noGpsPreview.primaryRoute.previewOriginNotice,
    'Preview from Main Gate 1. Enable GPS for navigation from your current location.'
  );
  assert.ok(noGpsPreview.routes.length >= 1);

  // 2. Live GPS available inside campus preserves real origin and does NOT mark fallback
  const insideGps = { lat: 31.2523, lng: 75.7022 };
  const withGps = await router.calculateRouteOptions(insideGps, loc('unimall'), 'walking', 'valhalla');
  assert.equal(withGps.primaryRoute.status, 'available');
  assert.equal(Boolean(withGps.primaryRoute.isFallbackOrigin), false);
  assert.equal(withGps.primaryRoute.previewOriginNotice, undefined);

  // 3. Outside-campus GPS sets offCampusNotice and Drive mode sets carParkingNotice cleanly
  const offCampus = await router.calculateRouteOptions({ lat: 31.275, lng: 75.69 }, loc('unimall'), 'walking', 'valhalla');
  assert.equal(offCampus.primaryRoute.status, 'available');
  assert.ok(offCampus.primaryRoute.offCampusNotice && offCampus.primaryRoute.offCampusNotice.includes('Main Gate 1'));
  const driveUniMall = await router.calculateRouteOptions(insideGps, loc('unimall'), 'car', 'valhalla');
  assert.equal(driveUniMall.primaryRoute.status, 'available');
  assert.ok(driveUniMall.primaryRoute.carParkingNotice && driveUniMall.primaryRoute.carParkingNotice.includes('Private vehicles are prohibited'));

  // 5. Unrelated active closure must NOT cause ROAD_CLOSURE or fake bypass banners
  mockActiveClosures = [
    {
      id: 'unrelated_closure',
      title: 'East Gate Maintenance',
      edgeId: 'e_nonexistent_far_east',
      nodeA: 'n_far_1',
      nodeB: 'n_far_2',
      segmentDescription: 'Far East Lane',
      status: 'active',
      approvedByAdmin: true,
    },
  ];
  const walkWithUnrelated = await router.calculateRouteOptions(insideGps, loc('unimall'), 'walking', 'valhalla');
  assert.equal(walkWithUnrelated.primaryRoute.status, 'available');
  assert.equal(walkWithUnrelated.primaryRoute.roadClosureNotice, undefined, 'Unrelated closure must not appear as bypassed notice');

  const wheelchairUnreachable = await router.calculateRouteOptions(insideGps, loc('unimall'), 'wheelchair', 'valhalla');
  assert.equal(wheelchairUnreachable.primaryRoute.status, 'unavailable');
  assert.equal(wheelchairUnreachable.primaryRoute.errorCode, 'NO_WHEELCHAIR_PATHWAY', 'Wheelchair disconnection must not report ROAD_CLOSURE');

  const carUnreachable = await router.calculateRouteOptions(insideGps, loc('gate-2'), 'car', 'valhalla');
  assert.equal(carUnreachable.primaryRoute.status, 'unavailable');
  assert.equal(carUnreachable.primaryRoute.errorCode, 'NO_VEHICLE_ACCESS', 'Car disconnection must not report ROAD_CLOSURE');

  // 6. Genuinely blocked route produces ROAD_CLOSURE (or bypass notice when alternate exists)
  // Discover primary edges on Gate 1 -> Central Library and close all first-hop edges around Central Library target node
  mockActiveClosures = [];
  const baseLib = await router.calculateRouteOptions(insideGps, loc('central-library'), 'walking', 'campus', { maxOptions: 1 });
  assert.equal(baseLib.primaryRoute.status, 'available');
  const firstEdge = baseLib.primaryRoute.edgeIds[0];
  const firstGraphEdge = router.graph.edges.find((e) => e.id === firstEdge);
  assert.ok(firstGraphEdge);

  // Closing the bottleneck first edge around origin yields alternate if another snap exists, or ROAD_CLOSURE if all incident edges to target node are closed
  const libTargetEdge = router.graph.edges.find((e) => e.id === baseLib.primaryRoute.edgeIds[baseLib.primaryRoute.edgeIds.length - 1]);
  const libTargetNodeId = libTargetEdge.to;
  const incidentToTarget = router.graph.edges.filter((e) => e.to === libTargetNodeId || e.from === libTargetNodeId);
  // Wait until only one incident node or block all incident edges to libTargetNodeId + nearby snaps:
  mockActiveClosures = router.graph.edges
    .filter((e) => {
      const dist = router.calculateStraightLineMeters(loc('central-library').coordinates, router.graph.nodes[e.from].coords);
      return dist <= 260;
    })
    .map((e, idx) => ({
      id: `block_lib_${idx}`,
      title: 'Central Plaza Closure',
      edgeId: e.id,
      nodeA: e.from,
      nodeB: e.to,
      segmentDescription: 'Central Plaza Walkway',
      status: 'active',
      approvedByAdmin: true,
    }));

  const blockedLib = await router.calculateRouteOptions(insideGps, loc('central-library'), 'walking', 'campus');
  assert.equal(blockedLib.primaryRoute.status, 'unavailable');
  assert.equal(blockedLib.primaryRoute.errorCode, 'ROAD_CLOSURE', 'Truly closed corridor must report ROAD_CLOSURE');
  assert.ok(blockedLib.primaryRoute.unreachableReason.includes('Central Plaza Closure'));

  // Clear mock closures and verify an interior-edge closure on Gate 1 -> UniMall triggers accurate roadClosureNotice while detouring
  mockActiveClosures = [];
  const baseUniWalk = await router.calculateRouteOptions(insideGps, loc('unimall'), 'walking', 'campus', { maxOptions: 1 });
  assert.equal(baseUniWalk.primaryRoute.status, 'available');
  const midIdx = Math.floor(baseUniWalk.primaryRoute.edgeIds.length / 2);
  const midEdgeId = baseUniWalk.primaryRoute.edgeIds[midIdx];
  const midGraphEdge = router.graph.edges.find((e) => e.id === midEdgeId);
  assert.ok(midGraphEdge);

  mockActiveClosures = [
    {
      id: 'interior_edge_closure',
      title: 'Academic Walkway Repair',
      edgeId: midEdgeId,
      nodeA: midGraphEdge.from,
      nodeB: midGraphEdge.to,
      segmentDescription: midGraphEdge.pathName,
      status: 'active',
      approvedByAdmin: true,
    },
  ];
  const divertedWalk = await router.calculateRouteOptions(insideGps, loc('unimall'), 'walking', 'campus', { maxOptions: 1 });
  assert.equal(divertedWalk.primaryRoute.status, 'available');
  assert.ok(
    divertedWalk.primaryRoute.roadClosureNotice && divertedWalk.primaryRoute.roadClosureNotice.includes('Academic Walkway Repair'),
    'Valid alternative route avoiding real closure on primary path must note bypassed closure'
  );

  // 7. Existing building-41 & UI safety guards
  mockActiveClosures = [];
  const b41 = await router.calculateRouteOptions(insideGps, loc('building-41'), 'walking', 'valhalla');
  assert.equal(b41.primaryRoute.status, 'unavailable');

  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const previewSrc = fs.readFileSync(path.join(ROOT, 'src/components/navigation/DirectionsPreviewCard.tsx'), 'utf8');
  assert.ok(appSrc.includes('if (plan.isFallbackOrigin || !position)'), 'App.tsx must refuse to start live navigation without real GPS');
  assert.ok(appSrc.includes('hasLiveGps={Boolean(userCoords)}'), 'App.tsx must pass live GPS availability to DirectionsPreviewCard');
  assert.ok(previewSrc.includes('disabled={isFallbackPreviewOnly}'), 'Start Navigation button must be disabled for Gate 1 fallback preview');
  assert.ok(previewSrc.includes('route-context-notices') && previewSrc.includes('offCampusNotice') && previewSrc.includes('carParkingNotice'));

  console.log('✓ All Phase A1 routing bug fixes and regression checks passed!');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
