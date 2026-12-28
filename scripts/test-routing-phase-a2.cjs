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
  console.log('=== Testing Phase A2 Car Parking & Campus-Only Car Routing ===');

  const store = new Map();
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  let mockActiveClosures = [];
  let valhallaCalls = 0;
  let geoapifyCalls = 0;
  let googleCalls = 0;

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
    './googleMapsService': {
      googleMapsService: {
        computeRoutes: async () => {
          googleCalls += 1;
          return {
            status: 'OK',
            pathCoordinates: [
              { lat: 31.2523, lng: 75.7022 },
              { lat: 31.255779, lng: 75.705485 },
            ],
            distanceMeters: 500,
            durationSeconds: 120,
            steps: [],
          };
        },
      },
    },
    './geoapifyService': {
      geoapifyService: {
        isConfigured: () => true,
        calculateRoute: async () => {
          geoapifyCalls += 1;
          return {
            coordinates: [
              { lat: 31.2523, lng: 75.7022 },
              { lat: 31.255779, lng: 75.705485 },
            ],
            distanceMeters: 500,
            durationMinutes: 2,
            steps: [],
          };
        },
      },
    },
    '../data/locations': { CAMPUS_LOCATIONS },
    './valhallaService': {
      valhallaService: {
        calculateRoute: async (origin, target, mode) => {
          valhallaCalls += 1;
          if (mode === 'wheelchair') {
            return {
              status: 'UNSUPPORTED_MODE',
              errorCode: 'UNSUPPORTED_MODE',
              errorMessage: 'Wheelchair unsupported',
              pathCoordinates: [],
              distanceMeters: 0,
              durationSeconds: 0,
              steps: [],
            };
          }
          return {
            status: 'OK',
            pathCoordinates: [origin, target],
            distanceMeters: 450,
            durationSeconds: 220,
            steps: [
              {
                instruction: 'Proceed along route',
                maneuverType: 1,
                distanceMeters: 450,
                durationSeconds: 220,
                coordinates: origin,
              },
            ],
          };
        },
      },
    },
  });

  const router = new RoutingService();
  const loc = (id) => CAMPUS_LOCATIONS.find((l) => l.id === id);
  const sportsRoundabout = { lat: 31.2504, lng: 75.7022 };

  // 1. Car mode with any preferEngine NEVER calls Valhalla, Geoapify, or Google, including on NO_VEHICLE_ACCESS
  for (const engine of ['campus', 'valhalla', 'google', undefined]) {
    const okCar = await router.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'car', engine);
    assert.equal(okCar.primaryRoute.status, 'available');
    assert.equal(okCar.primaryRoute.sourceEngine, 'campus_graph');

    const blockedCar = await router.calculateRouteOptions(sportsRoundabout, loc('gate-2'), 'car', engine);
    assert.equal(blockedCar.primaryRoute.status, 'unavailable');
    assert.equal(blockedCar.primaryRoute.errorCode, 'NO_VEHICLE_ACCESS');
    assert.equal(blockedCar.routes.length, 0);

    const directCalc = await router.calculateRoute(sportsRoundabout, loc('gate-2'), 'car', engine);
    assert.equal(directCalc.errorCode, 'NO_VEHICLE_ACCESS');
  }
  assert.equal(valhallaCalls, 0, 'Valhalla must never be called for car mode');
  assert.equal(geoapifyCalls, 0, 'Geoapify must never be called for car mode');
  assert.equal(googleCalls, 0, 'Google Routes must never be called for car mode');

  // 2 & 4. Default approved candidates exclude n_gate1_parking and 14268811807 (UniMall Parking)
  const defaultCandidates = router.getApprovedParkingCandidates();
  assert.equal(defaultCandidates.length, 1);
  assert.equal(defaultCandidates[0].nodeId, '10211981074');
  assert.ok(!router.graph.nodes['n_gate1_parking'], 'Invalid n_gate1_parking node must not exist');
  const routingSource = fs.readFileSync(path.join(ROOT, 'src/services/routingService.ts'), 'utf8');
  assert.ok(!routingSource.includes('n_gate1_parking'), 'Stale n_gate1_parking reference must be removed');
  assert.ok(!defaultCandidates.some((c) => c.nodeId === '14268811807'), 'UniMall Parking must stay disabled until verified');

  // 2. Nearer but unreachable candidate & missing node IDs never beat reachable 10211981074
  const unreachableRouter = new RoutingService();
  unreachableRouter.getApprovedParkingCandidates = () => [
    { locationId: 'missing-lot', nodeId: 'non_existent_parking_node', name: 'Missing Lot', verificationStatus: 'verified_osm' },
    // Component 2 footway node near south hostels / closer to Block 55 than Gate 1
    { locationId: 'unreachable-footway-lot', nodeId: '4224767366', name: 'Unreachable Closer Bay', verificationStatus: 'verified_osm' },
    { locationId: 'main-gate-parking', nodeId: '10211981074', name: 'Gate 1 Parking', verificationStatus: 'verified_osm' },
  ];
  const nearUnreachableChoice = await unreachableRouter.calculateRouteOptions(
    sportsRoundabout,
    loc('unimall'),
    'car',
    'valhalla'
  );
  assert.equal(nearUnreachableChoice.primaryRoute.status, 'available');
  assert.equal(nearUnreachableChoice.primaryRoute.parkingArrival.nodeId, '10211981074');

  // Verify eligible candidates rank by walking distance first, then driving distance (real graph nodes)
  const rankRouter = new RoutingService();
  // '10211981074' (Gate 1 Parking) is closer to drive from sportsRoundabout, while '14127730526'
  // (service road node outside UniMall) has a much shorter walking leg to UniMall.
  assert.ok(rankRouter.graph.nodes['14127730526'], 'Real road node 14127730526 must exist in graph');
  rankRouter.getApprovedParkingCandidates = () => [
    { locationId: 'main-gate-parking', nodeId: '10211981074', name: 'Gate 1 Parking', verificationStatus: 'verified_osm' },
    { locationId: 'test-north-bay', nodeId: '14127730526', name: 'Test North Perimeter Bay', verificationStatus: 'verified_osm' },
  ];
  const rankedChoice = await rankRouter.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'car', 'valhalla');
  assert.equal(rankedChoice.primaryRoute.status, 'available');
  assert.equal(
    rankedChoice.primaryRoute.parkingArrival.nodeId,
    '14127730526',
    'Parking candidate with shorter walking distance must rank above shorter driving distance'
  );

  // 3 & 4. When no parking candidate exists or is reachable, return unavailable cleanly
  const noParkingRouter = new RoutingService();
  noParkingRouter.getApprovedParkingCandidates = () => [
    { locationId: 'missing-only', nodeId: 'missing_node_xyz', name: 'Missing Bay', verificationStatus: 'verified_osm' },
    { locationId: 'comp2-only', nodeId: '4224767366', name: 'Unreachable Bay', verificationStatus: 'verified_osm' },
  ];
  const noParkingRes = await noParkingRouter.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'car', 'valhalla');
  assert.equal(noParkingRes.primaryRoute.status, 'unavailable');
  assert.equal(noParkingRes.primaryRoute.errorCode, 'NO_VEHICLE_ACCESS');
  assert.equal(noParkingRes.routes.length, 0);

  // 5 & 6. Redirected car route ends at parkingArrival.coordinates, names parking in final step, and preserves destination
  const redirected = await router.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'car', 'valhalla');
  assert.equal(redirected.primaryRoute.status, 'available');
  const rPlan = redirected.primaryRoute;
  assert.equal(rPlan.destination.id, 'unimall', 'Original destination must stay unchanged');
  assert.deepEqual(rPlan.destination.coordinates, loc('unimall').coordinates);
  assert.ok(rPlan.parkingArrival, 'Redirected car route must populate parkingArrival');
  assert.equal(rPlan.parkingArrival.nodeId, '10211981074');
  assert.equal(rPlan.parkingArrival.verificationStatus, 'verified_osm');
  const lastCoord = rPlan.pathCoordinates[rPlan.pathCoordinates.length - 1];
  assert.deepEqual(lastCoord, rPlan.parkingArrival.coordinates, 'Path must terminate strictly at parkingArrival.coordinates');
  const finalInst = rPlan.instructions[rPlan.instructions.length - 1];
  assert.equal(finalInst.maneuver, 'arrive');
  assert.ok(finalInst.instruction.includes(rPlan.parkingArrival.name), 'Final instruction must name selected parking');
  assert.ok(!finalInst.instruction.includes('UniMall'), 'Final instruction must not claim arrival at original destination');

  // Direct car destinations must NOT contain parkingArrival metadata
  const directCarHostel = await router.calculateRouteOptions(sportsRoundabout, loc('main-gate-parking'), 'car', 'valhalla');
  assert.equal(directCarHostel.primaryRoute.status, 'available');
  assert.equal(directCarHostel.primaryRoute.parkingArrival, undefined, 'Non-redirected car routes must not have parkingArrival');

  // 7. Redirected car request within 35m of original destination is NOT marked already arrived
  const within35OfUniMall = {
    lat: loc('unimall').coordinates.lat - 0.0001,
    lng: loc('unimall').coordinates.lng - 0.0001,
  };
  assert.ok(router.calculateStraightLineMeters(within35OfUniMall, loc('unimall').coordinates) <= 35);
  const carNearPedDest = await router.calculateRouteOptions(within35OfUniMall, loc('unimall'), 'car', 'valhalla');
  assert.equal(carNearPedDest.primaryRoute.status, 'available');
  assert.equal(Boolean(carNearPedDest.primaryRoute.isAlreadyAtDestination), false, 'Must not mark as already arrived at UniMall');
  assert.equal(carNearPedDest.primaryRoute.parkingArrival.nodeId, '10211981074');
  assert.deepEqual(
    carNearPedDest.primaryRoute.pathCoordinates[carNearPedDest.primaryRoute.pathCoordinates.length - 1],
    carNearPedDest.primaryRoute.parkingArrival.coordinates
  );

  // Even if a synthetic pedestrian-only POI sits <= 35m from parking, endpoint stays strictly at parking
  const nearbyPedPoi = {
    id: 'synthetic-ped-near-parking',
    name: 'Synthetic Courtyard Near Gate 1',
    shortName: 'Courtyard POI',
    category: 'academic',
    coordinates: { lat: 31.25229, lng: 75.70249 }, // ~7m from node 10211981074
    entranceCoordinates: { lat: 31.25229, lng: 75.70249 },
    isEntranceConfirmed: true,
    verificationStatus: 'verified_osm',
    description: 'Test',
    tags: [],
  };
  const nearbyRedirected = await router.calculateRouteOptions(sportsRoundabout, nearbyPedPoi, 'car', 'valhalla');
  assert.equal(nearbyRedirected.primaryRoute.status, 'available');
  assert.deepEqual(
    nearbyRedirected.primaryRoute.pathCoordinates[nearbyRedirected.primaryRoute.pathCoordinates.length - 1],
    nearbyRedirected.primaryRoute.parkingArrival.coordinates,
    '35m direct-append guard must never append original destination after parking'
  );

  // 8. GPS arrival at parking must NOT mark original destination as reached
  const evalAtParking = router.evaluateRouteArrival(rPlan, rPlan.parkingArrival.coordinates, 10);
  assert.equal(evalAtParking.hasArrivedAtParking, true);
  assert.equal(evalAtParking.hasArrivedAtDestination, false);

  const evalAtOrigDest = router.evaluateRouteArrival(rPlan, loc('unimall').coordinates, 10);
  assert.equal(evalAtOrigDest.hasArrivedAtParking, false);
  assert.equal(evalAtOrigDest.hasArrivedAtDestination, false);

  // 9. Active closures & one-way restrictions respected by parking selection
  const gate1IncomingCarEdges = router.graph.edges.filter(
    (e) => (e.to === '10211981074' || e.from === '10211981074') && e.allowedModes.includes('car')
  );
  assert.ok(gate1IncomingCarEdges.length > 0);
  mockActiveClosures = gate1IncomingCarEdges.map((e, i) => ({
    id: `close_g1_${i}`,
    title: 'Gate 1 Parking Maintenance',
    edgeId: e.id,
    nodeA: e.from,
    nodeB: e.to,
    segmentDescription: e.pathName,
    status: 'active',
    approvedByAdmin: true,
  }));
  const closedParkingRes = await router.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'car', 'valhalla');
  assert.equal(closedParkingRes.primaryRoute.status, 'unavailable');
  assert.equal(closedParkingRes.primaryRoute.errorCode, 'ROAD_CLOSURE');
  assert.equal(valhallaCalls, 0);
  mockActiveClosures = [];

  // One-way restriction test: custom graph where parking candidate A is only reachable against a one-way road
  const oneWayRouter = new RoutingService();
  oneWayRouter.graph.nodes['test_oneway_pkg'] = {
    id: 'test_oneway_pkg',
    name: 'Reverse One-Way Bay',
    coords: { lat: 31.2530, lng: 75.7040 },
    nodeType: 'intersection',
    degree: 1,
    componentId: 1,
    isVerified: true,
  };
  oneWayRouter.edgeMap.set('test_oneway_pkg', [
    {
      id: 'e_oneway_walk_out',
      from: 'test_oneway_pkg',
      to: '14101771240',
      distanceMeters: 200,
      allowedModes: ['walking'],
      pathName: 'Walkway',
      isWheelchairAccessible: true,
      surface: 'paved_asphalt',
      isOneWay: false,
      isVerified: true,
      componentId: 1,
    },
    {
      // Car can leave test_oneway_pkg -> 10211981074, NOT enter 10211981074 -> test_oneway_pkg!
      id: 'e_oneway_car_exit_fwd',
      from: 'test_oneway_pkg',
      to: '10211981074',
      distanceMeters: 40,
      allowedModes: ['car', 'walking'],
      pathName: 'One-Way Exit',
      isWheelchairAccessible: true,
      surface: 'paved_asphalt',
      isOneWay: true,
      isVerified: true,
      componentId: 1,
    },
  ]);
  oneWayRouter.getApprovedParkingCandidates = () => [
    { locationId: 'oneway-trap', nodeId: 'test_oneway_pkg', name: 'One-Way Trap Bay', verificationStatus: 'verified_osm' },
    { locationId: 'main-gate-parking', nodeId: '10211981074', name: 'Gate 1 Parking', verificationStatus: 'verified_osm' },
  ];
  const oneWaySafeChoice = await oneWayRouter.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'car', 'valhalla');
  assert.equal(oneWaySafeChoice.primaryRoute.status, 'available');
  assert.equal(oneWaySafeChoice.primaryRoute.parkingArrival.nodeId, '10211981074', 'Directed one-way unreachable parking must not be chosen');

  // 10. Rerouting preserves car campus-only & parking restriction (no external Valhalla/Geoapify fallback)
  valhallaCalls = 0;
  geoapifyCalls = 0;
  const reroutedCar = await router.calculateRouteOptions(
    { lat: 31.2512, lng: 75.7023 },
    rPlan.destination,
    'car',
    'valhalla',
    { maxOptions: 4 }
  );
  assert.equal(reroutedCar.primaryRoute.status, 'available');
  assert.equal(reroutedCar.primaryRoute.sourceEngine, 'campus_graph');
  assert.equal(reroutedCar.primaryRoute.parkingArrival.nodeId, '10211981074');
  assert.equal(valhallaCalls, 0);
  assert.equal(geoapifyCalls, 0);

  // 11. Manual mode switch to walking clears parking metadata, preserves original destination, avoids silent Gate 1 start
  const switchWalkWithGps = await router.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'walking', 'valhalla');
  assert.equal(switchWalkWithGps.primaryRoute.status, 'available');
  assert.equal(switchWalkWithGps.primaryRoute.parkingArrival, undefined);
  assert.equal(switchWalkWithGps.primaryRoute.carParkingNotice, undefined);
  assert.deepEqual(switchWalkWithGps.primaryRoute.destination.coordinates, loc('unimall').coordinates);
  assert.deepEqual(switchWalkWithGps.primaryRoute.origin, sportsRoundabout, 'Live walking switch must start from user location, not Gate 1');

  valhallaCalls = 0;
  const switchWalkNoGps = await router.calculateRouteOptions(null, loc('unimall'), 'walking', 'valhalla');
  assert.equal(switchWalkNoGps.primaryRoute.status, 'available');
  assert.equal(switchWalkNoGps.primaryRoute.isFallbackOrigin, true, 'Unavailable origin must be flagged as fallback preview only');
  assert.ok(switchWalkNoGps.primaryRoute.previewOriginNotice.includes('Preview from Main Gate 1'));
  assert.equal(switchWalkNoGps.primaryRoute.parkingArrival, undefined);

  // 12. Walking & wheelchair keep Valhalla flow; intra-campus Bike uses campus graph while off-campus Bike keeps Valhalla
  valhallaCalls = 0;
  const walkValhalla = await router.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'walking', 'valhalla');
  assert.equal(walkValhalla.primaryRoute.sourceEngine, 'valhalla');
  assert.equal(walkValhalla.primaryRoute.parkingArrival, undefined);
  const bikeIntra = await router.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'bike', 'valhalla');
  assert.equal(bikeIntra.primaryRoute.sourceEngine, 'campus_graph');
  assert.equal(bikeIntra.primaryRoute.parkingArrival, undefined);
  const bikeOffCampus = await router.calculateRouteOptions({ lat: 31.275, lng: 75.69 }, loc('unimall'), 'bike', 'valhalla');
  assert.equal(bikeOffCampus.primaryRoute.sourceEngine, 'valhalla');
  assert.equal(bikeOffCampus.primaryRoute.parkingArrival, undefined);
  const wcValhalla = await router.calculateRouteOptions(sportsRoundabout, loc('gate-1'), 'wheelchair', 'valhalla');
  assert.equal(wcValhalla.primaryRoute.status, 'unavailable');
  assert.equal(wcValhalla.primaryRoute.errorCode, 'NO_WHEELCHAIR_PATHWAY');
  assert.ok(wcValhalla.primaryRoute.notes.includes('using the verified campus graph'));
  assert.equal(wcValhalla.primaryRoute.parkingArrival, undefined);
  assert.ok(valhallaCalls >= 3, 'Walking, bike, and wheelchair must keep Valhalla engine flow untouched');

  // 13. Way 1192260423 remains excluded from public car routing
  const waySeg = CAMPUS_ROAD_NETWORK.segments.find((s) => s.wayId === '1192260423');
  assert.ok(waySeg, 'osm_e_1192260423_0_1 must exist in dataset');
  assert.ok(!waySeg.allowedModes.includes('car'), 'Way 1192260423 must exclude car mode');
  const carNearWay = await router.calculateRouteOptions(
    { lat: 31.25492, lng: 75.70064 },
    loc('gate-1'),
    'car',
    'valhalla'
  );
  if (carNearWay.primaryRoute.edgeIds) {
    assert.ok(
      !carNearWay.primaryRoute.edgeIds.some((id) => id.includes('1192260423')),
      'Car route must never traverse Way 1192260423'
    );
  }

  // Verify App.tsx arrival & mode-switch integration wiring
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes('hasArrivedAtParking') && appSrc.includes('evaluateRouteArrival'));
  assert.ok(appSrc.includes('Arrived at parking') && appSrc.includes('parking-arrival-card'));
  assert.ok(appSrc.includes('!hasArrived && hasArrivedAtParking'));

  console.log('ALL PHASE A2 CAR PARKING & ROUTING REGRESSION TESTS PASSED (13/13)');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
