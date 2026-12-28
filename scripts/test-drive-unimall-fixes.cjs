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
  console.log('=== Testing Drive -> UniMall Routing & Parking Endpoint Fixes ===');

  const store = new Map();
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  let mockActiveClosures = [];
  let valhallaCalls = 0;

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
            distanceMeters: 520,
            durationSeconds: 260,
            steps: [
              {
                instruction: 'Proceed along route',
                maneuverType: 1,
                distanceMeters: 520,
                durationSeconds: 260,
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
  const unimall = loc('unimall');

  // ---------------------------------------------------------------------------
  // 1. GEOMETRY SLICING TESTS
  // ---------------------------------------------------------------------------

  // 1a. Sports Complex & Hostel BH1 produce zero backtracking spikes
  const sportsOrigin = { lat: 31.2504, lng: 75.7022 };
  const sportsCar = await router.calculateRouteOptions(sportsOrigin, unimall, 'car', 'valhalla');
  assert.equal(sportsCar.primaryRoute.status, 'available');
  assert.ok(
    sportsCar.primaryRoute.distanceMeters <= 310,
    `Sports Complex Drive->UniMall must slice cleanly (~278m), got ${sportsCar.primaryRoute.distanceMeters}m`
  );
  assert.ok(
    sportsCar.primaryRoute.pathCoordinates[0].lng >= 75.7021,
    'Sports Complex route must not backtrack west to 4223107709 (lng 75.7012)'
  );
  assert.deepEqual(
    sportsCar.primaryRoute.pathCoordinates[sportsCar.primaryRoute.pathCoordinates.length - 1],
    sportsCar.primaryRoute.parkingArrival.coordinates
  );

  const bh1Origin = { lat: 31.2512, lng: 75.7042 };
  const bh1Car = await router.calculateRouteOptions(bh1Origin, unimall, 'car', 'valhalla');
  assert.equal(bh1Car.primaryRoute.status, 'available');
  assert.ok(
    bh1Car.primaryRoute.distanceMeters <= 215,
    `BH1 Drive->UniMall must slice forward without SE U-turn spike (~200m), got ${bh1Car.primaryRoute.distanceMeters}m`
  );
  assert.ok(
    bh1Car.primaryRoute.pathCoordinates.every((pt, idx, arr) => idx === 0 || pt.lat >= arr[idx - 1].lat - 1e-6),
    'BH1 Drive->UniMall must move monotonically northwest toward Gate 1 Parking without backtracking'
  );

  // 1b. Forward & reverse multi-vertex edge slicing + t=0, t=1, zero-length segment, instruction & ETA consistency
  const synthGeomRouter = new RoutingService();
  const nA = {
    id: 'synth_a',
    name: 'Synth A',
    coords: { lat: 31.258, lng: 75.709 },
    nodeType: 'intersection',
    degree: 2,
    componentId: 1,
    isVerified: true,
  };
  const nB = {
    id: 'synth_b',
    name: 'Synth B',
    coords: { lat: 31.259, lng: 75.710 },
    nodeType: 'intersection',
    degree: 2,
    componentId: 1,
    isVerified: true,
  };
  const nPkg = {
    id: 'synth_pkg',
    name: 'Synth Parking',
    coords: { lat: 31.2594, lng: 75.7104 },
    nodeType: 'intersection',
    degree: 1,
    componentId: 1,
    isVerified: true,
  };
  const multiGeomFwd = [
    nA.coords,
    nA.coords, // intentional duplicate/zero-length vertex check
    { lat: 31.2583, lng: 75.7093 },
    { lat: 31.2587, lng: 75.7097 },
    nB.coords,
  ];
  const eFwd = {
    id: 'synth_ab_fwd',
    from: 'synth_a',
    to: 'synth_b',
    distanceMeters: Math.round(router.calculatePolylineLengthMeters(multiGeomFwd)),
    allowedModes: ['walking', 'bike', 'car'],
    pathName: 'Synth Avenue',
    isWheelchairAccessible: true,
    surface: 'paved_asphalt',
    isOneWay: false,
    geometry: multiGeomFwd,
    category: 'internal_vehicle',
    highwayType: 'unclassified',
    componentId: 1,
    isVerified: true,
  };
  const eRev = {
    ...eFwd,
    id: 'synth_ab_rev',
    from: 'synth_b',
    to: 'synth_a',
    geometry: [...multiGeomFwd].reverse(),
  };
  const ePkg = {
    id: 'synth_b_pkg_fwd',
    from: 'synth_b',
    to: 'synth_pkg',
    distanceMeters: Math.round(router.calculateExactDistanceMeters(nB.coords, nPkg.coords)),
    allowedModes: ['walking', 'bike', 'car'],
    pathName: 'Synth Parking Lane',
    isWheelchairAccessible: true,
    surface: 'paved_asphalt',
    isOneWay: false,
    geometry: [nB.coords, nPkg.coords],
    category: 'service',
    highwayType: 'service',
    componentId: 1,
    isVerified: true,
  };
  synthGeomRouter.graph = {
    nodes: { synth_a: nA, synth_b: nB, synth_pkg: nPkg },
    edges: [eFwd, eRev, ePkg],
  };
  synthGeomRouter.edgeMap = new Map([
    ['synth_a', [eFwd]],
    ['synth_b', [eRev, ePkg]],
    ['synth_pkg', []],
  ]);
  synthGeomRouter.getApprovedParkingCandidates = () => [
    { locationId: 'synth-pkg', nodeId: 'synth_pkg', name: 'Synth Parking', verificationStatus: 'verified_osm' },
  ];
  const synthWalkNode = {
    id: 'synth_dest_walk',
    name: 'Synth Dest',
    coords: { lat: 31.2595, lng: 75.7105 },
    nodeType: 'intersection',
    degree: 1,
    componentId: 1,
    isVerified: true,
  };
  synthGeomRouter.graph.nodes['synth_dest_walk'] = synthWalkNode;
  const ePkgWalk = {
    id: 'synth_pkg_walk_fwd',
    from: 'synth_pkg',
    to: 'synth_dest_walk',
    distanceMeters: 15,
    allowedModes: ['walking'],
    pathName: 'Walkway',
    isWheelchairAccessible: true,
    surface: 'paver_blocks',
    isOneWay: false,
    geometry: [nPkg.coords, synthWalkNode.coords],
    category: 'footpath',
    highwayType: 'footway',
    componentId: 1,
    isVerified: true,
  };
  synthGeomRouter.graph.edges.push(ePkgWalk);
  synthGeomRouter.edgeMap.set('synth_pkg', [ePkgWalk]);
  const synthPedDest = {
    id: 'synth-ped-dest',
    name: 'Synth Plaza',
    shortName: 'Synth Plaza',
    category: 'academic',
    coordinates: synthWalkNode.coords,
    isEntranceConfirmed: true,
    verificationStatus: 'verified_osm',
    description: 'Test',
    tags: [],
  };

  // Forward traversal mid-edge (snaps nearer synth_a, slices forward along multiGeomFwd without jumping back to synth_a)
  const midFwdOrigin = { lat: 31.25832, lng: 75.70928 };
  const midFwdRes = await synthGeomRouter.calculateRouteOptions(midFwdOrigin, synthPedDest, 'car');
  assert.equal(midFwdRes.primaryRoute.status, 'available');
  const firstPt = midFwdRes.primaryRoute.pathCoordinates[0];
  assert.ok(firstPt.lat >= 31.25829, 'Must slice forward without reverting to synth_a (31.258)');
  assert.ok(
    midFwdRes.primaryRoute.pathCoordinates.some((p) => Math.abs(p.lat - 31.2587) < 1e-5),
    'Must preserve remaining intermediate vertices after forward slice'
  );
  // Confirm zero duplicate consecutive points
  for (let i = 1; i < midFwdRes.primaryRoute.pathCoordinates.length; i++) {
    const prev = midFwdRes.primaryRoute.pathCoordinates[i - 1];
    const curr = midFwdRes.primaryRoute.pathCoordinates[i];
    assert.ok(
      Math.abs(prev.lat - curr.lat) > 1e-6 || Math.abs(prev.lng - curr.lng) > 1e-6,
      'Sliced polyline must not contain consecutive duplicate coordinates'
    );
  }
  // Confirm instruction sum equals route distanceMeters and ETA uses exact formula
  const stepSum = midFwdRes.primaryRoute.instructions.reduce((acc, s) => acc + s.distanceMeters, 0);
  assert.ok(
    Math.abs(stepSum - midFwdRes.primaryRoute.distanceMeters) <= 2,
    `Step distances (${stepSum}m) must match route distanceMeters (${midFwdRes.primaryRoute.distanceMeters}m)`
  );
  assert.ok(midFwdRes.primaryRoute.estimatedTimeMinutes >= 1);

  // Reverse traversal mid-edge (parking is at synth_a end while eFwd points synth_a->synth_b):
  // must slice backwards along multiGeomFwd without shooting northeast to synth_b!
  const revPkgRouter = new RoutingService();
  const nRevPkgWalk = { ...synthWalkNode, id: 'synth_rev_walk', coords: { lat: 31.2579, lng: 75.7089 } };
  const eRevPkgWalk = {
    ...ePkgWalk,
    id: 'synth_rev_walk_fwd',
    from: 'synth_a',
    to: 'synth_rev_walk',
    geometry: [nA.coords, nRevPkgWalk.coords],
  };
  revPkgRouter.graph = {
    nodes: { synth_a: nA, synth_b: nB, synth_rev_walk: nRevPkgWalk },
    edges: [eFwd, eRev, eRevPkgWalk],
  };
  revPkgRouter.edgeMap = new Map([
    ['synth_a', [eFwd, eRevPkgWalk]],
    ['synth_b', [eRev]],
    ['synth_rev_walk', []],
  ]);
  revPkgRouter.getApprovedParkingCandidates = () => [
    { locationId: 'synth-rev-pkg', nodeId: 'synth_a', name: 'Synth Rev Parking', verificationStatus: 'verified_osm' },
  ];
  const revPedDest = { ...synthPedDest, id: 'synth-rev-dest', coordinates: nRevPkgWalk.coords };
  const midRevRes = await revPkgRouter.calculateRouteOptions({ lat: 31.25872, lng: 75.70968 }, revPedDest, 'car');
  assert.equal(midRevRes.primaryRoute.status, 'available');
  assert.ok(
    midRevRes.primaryRoute.pathCoordinates[0].lat <= 31.25875,
    'Reverse mid-edge slice must start near 31.2587 and NOT jump forward to synth_b (31.259)'
  );
  assert.ok(
    midRevRes.primaryRoute.pathCoordinates.some((p) => Math.abs(p.lat - 31.2583) < 1e-5),
    'Reverse mid-edge slice must preserve intermediate vertices toward synth_a'
  );

  // One-way boundary & t=0 / t=1 boundary: mark owFwd oneWay=true and test start closer to synth_a
  const owRouter = new RoutingService();
  const owFwd = {
    ...eFwd,
    id: 'ow_fwd',
    isOneWay: true,
    geometry: [nA.coords, { lat: 31.2585, lng: 75.7095 }, nB.coords],
  };
  const eAOut = {
    id: 'ow_a_out',
    from: 'synth_a',
    to: 'synth_pkg',
    distanceMeters: 220,
    allowedModes: ['car', 'walking'],
    pathName: 'Detour Ave',
    isWheelchairAccessible: true,
    surface: 'paved_asphalt',
    isOneWay: false,
    geometry: [nA.coords, nPkg.coords],
    category: 'internal_vehicle',
    highwayType: 'unclassified',
    componentId: 1,
    isVerified: true,
  };
  owRouter.graph = {
    nodes: { synth_a: nA, synth_b: nB, synth_pkg: nPkg, synth_dest_walk: synthWalkNode },
    edges: [owFwd, ePkg, eAOut, ePkgWalk],
  };
  owRouter.edgeMap = new Map([
    ['synth_a', [owFwd, eAOut]],
    ['synth_b', [ePkg]],
    ['synth_pkg', [ePkgWalk]],
    ['synth_dest_walk', []],
  ]);
  owRouter.getApprovedParkingCandidates = synthGeomRouter.getApprovedParkingCandidates;
  // Snap near midpoint closer to synth_a (lat 31.2582) -> must NOT reverse along one-way ow_fwd back to synth_a!
  const owRes = await owRouter.calculateRouteOptions({ lat: 31.2582, lng: 75.70925 }, synthPedDest, 'car');
  assert.equal(owRes.primaryRoute.status, 'available');
  assert.ok(
    !(owRes.primaryRoute.edgeIds || []).includes('ow_a_out'),
    'Must not illegally reverse along one-way ow_fwd to take ow_a_out from synth_a'
  );
  // t=0 & t=1 endpoint snaps
  const t0Snap = owRouter.getClosestPointOnSegment(nA.coords, nA.coords, nB.coords);
  assert.equal(t0Snap.fraction, 0);
  const t1Snap = owRouter.getClosestPointOnSegment(nB.coords, nA.coords, nB.coords);
  assert.equal(t1Snap.fraction, 1);

  // ---------------------------------------------------------------------------
  // 2. CANDIDATE SELECTION & DETERMINISM
  // ---------------------------------------------------------------------------

  // Equal projection distance picks closer along-edge endpoint & outbound-capable node
  const sportsSnaps = router.findCandidateSnapPoints(sportsOrigin, 'car', 150, 6);
  assert.equal(
    sportsSnaps[0].nearestNode.id,
    'custom_j_sports_se',
    'Sports Complex equal-projection tie must deterministically choose custom_j_sports_se (~7m) over 4223107709 (~93m)'
  );

  // Shuffled edge order must produce exact identical top snap candidate
  const shuffledRouter = new RoutingService();
  shuffledRouter.graph.edges = [...router.graph.edges].reverse();
  const shuffledSnaps = shuffledRouter.findCandidateSnapPoints(sportsOrigin, 'car', 150, 6);
  assert.equal(
    shuffledSnaps[0].nearestNode.id,
    sportsSnaps[0].nearestNode.id,
    'Candidate snap ordering must be invariant under edge array shuffling'
  );

  // Unusable dead-end one-way sink node loses to valid outbound Car candidate
  const sinkRouter = new RoutingService();
  const nSink = { ...nB, id: 'sink_b', coords: { lat: 31.259, lng: 75.710 } };
  const nStartOk = { ...nA, id: 'start_ok', coords: { lat: 31.258, lng: 75.709 } };
  const eToSink = {
    ...eFwd,
    id: 'to_sink_fwd',
    from: 'start_ok',
    to: 'sink_b',
    isOneWay: true,
    geometry: [nStartOk.coords, nSink.coords],
  };
  const eOkWay = {
    ...eAOut,
    id: 'ok_way_fwd',
    from: 'start_ok',
    to: 'synth_pkg',
    geometry: [nStartOk.coords, nPkg.coords],
  };
  sinkRouter.graph = {
    nodes: { start_ok: nStartOk, sink_b: nSink, synth_pkg: nPkg },
    edges: [eToSink, eOkWay],
  };
  sinkRouter.edgeMap = new Map([
    ['start_ok', [eToSink, eOkWay]],
    ['sink_b', []], // Zero outbound car edges!
    ['synth_pkg', []],
  ]);
  const sinkSnaps = sinkRouter.findCandidateSnapPoints({ lat: 31.2587, lng: 75.7097 }, 'car', 150, 4);
  assert.equal(
    sinkSnaps[0].nearestNode.id,
    'start_ok',
    'Candidate with car outbound connectivity must outrank dead-end one-way sink node'
  );

  // Private Way 1192260423 remains excluded from Car
  const way119Edges = router.graph.edges.filter((e) => e.id.includes('1192260423'));
  assert.ok(way119Edges.length > 0);
  for (const e of way119Edges) {
    assert.equal(router['isEdgePermittedForMode'](e, 'car'), false, 'Way 1192260423 must stay excluded for Car');
  }

  // ---------------------------------------------------------------------------
  // 3. DISTANT SNAPPING (No 60m cap, 0m/116m case, 61m, 150m, >150m limit)
  // ---------------------------------------------------------------------------

  // 3a. 0m projection distance but ~116m node-gap case (UniMall North Road)
  const uniNorthRoad = { lat: 31.25602, lng: 75.70544 };
  const uniNorthCar = await router.calculateRouteOptions(uniNorthRoad, unimall, 'car', 'valhalla');
  assert.equal(uniNorthCar.primaryRoute.status, 'available');
  const startGap = router.calculateStraightLineMeters(uniNorthRoad, uniNorthCar.primaryRoute.pathCoordinates[0]);
  assert.ok(
    startGap <= 5,
    `0m snap with ~116m node gap must start at user road projection (~0m gap), got ${startGap}m`
  );

  // 3b. No 60m cap distortion: 85m snap must not appear equal to 60m snap
  const scoringRouter = new RoutingService();
  // Road 1 (50m east) -> Parking (+40m = 90m total); Road 2 (85m west) -> Parking (+20m = 105m total)
  const pMid = { lat: 31.2585, lng: 75.7100 };
  const nEast = { id: 'n_east', name: 'East', coords: { lat: 31.2585, lng: 75.71052 }, nodeType: 'intersection', degree: 1, componentId: 1, isVerified: true }; // ~50m
  const nEast2 = { id: 'n_east2', name: 'East2', coords: { lat: 31.2589, lng: 75.71052 }, nodeType: 'intersection', degree: 1, componentId: 1, isVerified: true };
  const nWest = { id: 'n_west', name: 'West', coords: { lat: 31.2585, lng: 75.70911 }, nodeType: 'intersection', degree: 1, componentId: 1, isVerified: true }; // ~85m
  const nWest2 = { id: 'n_west2', name: 'West2', coords: { lat: 31.2589, lng: 75.70911 }, nodeType: 'intersection', degree: 1, componentId: 1, isVerified: true };
  const nPkgScore = { id: 'n_pkg_score', name: 'Score Pkg', coords: { lat: 31.2589, lng: 75.7098 }, nodeType: 'intersection', degree: 2, componentId: 1, isVerified: true };
  const nScoreWalk = { ...synthWalkNode, id: 'score_dest_walk', coords: { lat: 31.2590, lng: 75.7098 } };
  const eEastRoad = { id: 'e_east', from: 'n_east', to: 'n_east2', distanceMeters: 44, allowedModes: ['car', 'walking'], pathName: 'East Rd', isWheelchairAccessible: true, surface: 'paved_asphalt', isOneWay: false, geometry: [nEast.coords, nEast2.coords], category: 'internal_vehicle', highwayType: 'unclassified', componentId: 1, isVerified: true };
  const eEastToPkg = { id: 'e_east_pkg', from: 'n_east2', to: 'n_pkg_score', distanceMeters: 40, allowedModes: ['car', 'walking'], pathName: 'East Conn', isWheelchairAccessible: true, surface: 'paved_asphalt', isOneWay: false, geometry: [nEast2.coords, nPkgScore.coords], category: 'internal_vehicle', highwayType: 'unclassified', componentId: 1, isVerified: true };
  const eWestRoad = { id: 'e_west', from: 'n_west', to: 'n_west2', distanceMeters: 44, allowedModes: ['car', 'walking'], pathName: 'West Rd', isWheelchairAccessible: true, surface: 'paved_asphalt', isOneWay: false, geometry: [nWest.coords, nWest2.coords], category: 'internal_vehicle', highwayType: 'unclassified', componentId: 1, isVerified: true };
  const eWestToPkg = { id: 'e_west_pkg', from: 'n_west2', to: 'n_pkg_score', distanceMeters: 20, allowedModes: ['car', 'walking'], pathName: 'West Conn', isWheelchairAccessible: true, surface: 'paved_asphalt', isOneWay: false, geometry: [nWest2.coords, nPkgScore.coords], category: 'internal_vehicle', highwayType: 'unclassified', componentId: 1, isVerified: true };
  const ePkgWalkScore = { id: 'e_pkg_w', from: 'n_pkg_score', to: 'score_dest_walk', distanceMeters: 15, allowedModes: ['walking'], pathName: 'Walk', isWheelchairAccessible: true, surface: 'paver_blocks', isOneWay: false, geometry: [nPkgScore.coords, nScoreWalk.coords], category: 'footpath', highwayType: 'footway', componentId: 1, isVerified: true };
  scoringRouter.graph = {
    nodes: { n_east: nEast, n_east2: nEast2, n_west: nWest, n_west2: nWest2, n_pkg_score: nPkgScore, score_dest_walk: nScoreWalk },
    edges: [eEastRoad, eEastToPkg, eWestRoad, eWestToPkg, ePkgWalkScore],
  };
  scoringRouter.edgeMap = new Map([
    ['n_east', [eEastRoad]],
    ['n_east2', [eEastToPkg]],
    ['n_west', [eWestRoad]],
    ['n_west2', [eWestToPkg]],
    ['n_pkg_score', [ePkgWalkScore]],
    ['score_dest_walk', []],
  ]);
  scoringRouter.getApprovedParkingCandidates = () => [
    { locationId: 'score-pkg', nodeId: 'n_pkg_score', name: 'Score Pkg', verificationStatus: 'verified_osm' },
  ];
  const scoreRes = await scoringRouter.calculateRouteOptions(pMid, { ...synthPedDest, coordinates: nScoreWalk.coords }, 'car');
  assert.equal(scoreRes.primaryRoute.status, 'available');
  assert.ok(
    (scoreRes.primaryRoute.edgeIds || []).includes('e_east_pkg'),
    'Uncapped snap scoring (50m+84m = 134m) must beat 85m+64m = 149m instead of capping 85m down to 60m'
  );

  // 3c. Test 61m, 150m (within limit), and > 150m (beyond safe limit -> honest unavailable)
  const block30Origin = loc('block-30-admin').coordinates; // 61m in campus dataset
  const block30Res = await router.calculateRouteOptions(block30Origin, unimall, 'car', 'valhalla');
  assert.equal(block30Res.primaryRoute.status, 'available', '61m campus origin (Block 30) must succeed');
  assert.ok(
    Array.isArray(block30Res.primaryRoute.originApproachCoordinates) &&
      block30Res.primaryRoute.originApproachCoordinates.length === 2,
    '61m origin must emit a distinct originApproachCoordinates connector'
  );
  assert.ok(
    !block30Res.primaryRoute.instructions.some((inst) => inst.pathName.toLowerCase().includes('approach')),
    'Approach connector must not generate misleading road turn instructions'
  );

  // Controlled exact 150m and 165m origins relative to single straight road
  const distTestRouter = new RoutingService();
  const rA = { id: 'dt_a', name: 'DT A', coords: { lat: 31.2580, lng: 75.7090 }, nodeType: 'intersection', degree: 1, componentId: 1, isVerified: true };
  const rB = { id: 'dt_b', name: 'DT B', coords: { lat: 31.2580, lng: 75.7110 }, nodeType: 'intersection', degree: 1, componentId: 1, isVerified: true };
  const rWalk = { ...synthWalkNode, id: 'dt_walk', coords: { lat: 31.2581, lng: 75.7111 } };
  const dtRoad = { id: 'dt_road_fwd', from: 'dt_a', to: 'dt_b', distanceMeters: 190, allowedModes: ['car', 'walking'], pathName: 'DT Road', isWheelchairAccessible: true, surface: 'paved_asphalt', isOneWay: false, geometry: [rA.coords, rB.coords], category: 'internal_vehicle', highwayType: 'unclassified', componentId: 1, isVerified: true };
  const dtWalk = { id: 'dt_walk_fwd', from: 'dt_b', to: 'dt_walk', distanceMeters: 15, allowedModes: ['walking'], pathName: 'DT Walk', isWheelchairAccessible: true, surface: 'paver_blocks', isOneWay: false, geometry: [rB.coords, rWalk.coords], category: 'footpath', highwayType: 'footway', componentId: 1, isVerified: true };
  distTestRouter.graph = { nodes: { dt_a: rA, dt_b: rB, dt_walk: rWalk }, edges: [dtRoad, dtWalk] };
  distTestRouter.edgeMap = new Map([['dt_a', [dtRoad]], ['dt_b', [dtWalk]], ['dt_walk', []]]);
  distTestRouter.getApprovedParkingCandidates = () => [
    { locationId: 'dt-pkg', nodeId: 'dt_b', name: 'DT Pkg', verificationStatus: 'verified_osm' },
  ];
  const dtPedDest = { ...synthPedDest, coordinates: rWalk.coords };

  // Exactly 150m north of dt_road
  const pt150 = { lat: 31.2580 + 150 / 111320, lng: 75.7100 };
  const snap150 = distTestRouter.findCandidateSnapPoints(pt150, 'car', 150, 2);
  assert.ok(snap150.length > 0, '150m origin must snap cleanly at safe threshold');
  const res150 = await distTestRouter.calculateRouteOptions(pt150, dtPedDest, 'car');
  assert.equal(res150.primaryRoute.status, 'available', '150m origin must succeed cleanly with distinct approach connector');
  assert.ok(res150.primaryRoute.originApproachCoordinates, '150m origin must retain originApproachCoordinates connector');

  // Beyond 150m safe limit (165m north & real dataset BH11 at 193m) -> must honestly fail instead of detached route
  const pt165 = { lat: 31.2580 + 165 / 111320, lng: 75.7100 };
  const res165 = await distTestRouter.calculateRouteOptions(pt165, dtPedDest, 'car');
  assert.equal(res165.primaryRoute.status, 'unavailable', 'Origin > 150m must return unavailable instead of detached route');
  assert.equal(res165.primaryRoute.errorCode, 'NO_VEHICLE_ACCESS');

  const bh11Car = await router.calculateRouteOptions(loc('bh11').coordinates, unimall, 'car', 'valhalla');
  assert.equal(bh11Car.primaryRoute.status, 'unavailable', 'BH11 (193m from car roads) must return honest unavailable');
  assert.equal(bh11Car.primaryRoute.errorCode, 'NO_VEHICLE_ACCESS');

  // ---------------------------------------------------------------------------
  // 4. IMMEDIATE PARKING ARRIVAL & ACCURACY POLICY
  // ---------------------------------------------------------------------------

  // Gate 1 (~27m straight-line from parking) must NOT return 0m chord shortcut
  const gate1Pos = { lat: 31.2523, lng: 75.7022 };
  const gate1Drive = await router.calculateRouteOptions(gate1Pos, unimall, 'car', 'valhalla');
  assert.equal(gate1Drive.primaryRoute.status, 'available');
  assert.ok(gate1Drive.primaryRoute.distanceMeters > 0, 'Gate 1 -> Parking must use actual road route, not 0m chord');
  assert.ok(gate1Drive.primaryRoute.edgeIds && gate1Drive.primaryRoute.edgeIds.length >= 1, 'Must return road edgeIds');
  assert.equal(gate1Drive.primaryRoute.parkingArrival.nodeId, '10211981074');

  // Poor GPS accuracy must NOT make arrival more permissive, and accuracy > 50m never triggers arrival
  const parkCoord = gate1Drive.primaryRoute.parkingArrival.coordinates;
  const nearPark20m = { lat: parkCoord.lat + 20 / 111320, lng: parkCoord.lng };
  const evalGood = router.evaluateRouteArrival(gate1Drive.primaryRoute, nearPark20m, 10);
  const evalDegraded = router.evaluateRouteArrival(gate1Drive.primaryRoute, nearPark20m, 45);
  assert.equal(evalGood.hasArrivedAtParking, true, '20m away with 10m good GPS triggers arrival');
  assert.equal(evalDegraded.hasArrivedAtParking, false, 'Poor 45m accuracy must tighten threshold and not widen arrival');

  const evalWeak55 = router.evaluateRouteArrival(gate1Drive.primaryRoute, parkCoord, 55);
  assert.equal(evalWeak55.hasArrivedAtParking, false, 'Accuracy > 50m weak-signal boundary must NEVER trigger parking arrival');
  assert.equal(evalWeak55.hasArrivedAtDestination, false);

  // GPS-denied preview still works cleanly
  const gpsDeniedCar = await router.calculateRouteOptions(null, unimall, 'car', 'valhalla');
  assert.equal(gpsDeniedCar.primaryRoute.status, 'available');
  assert.equal(gpsDeniedCar.primaryRoute.isFallbackOrigin, true);
  assert.equal(gpsDeniedCar.primaryRoute.parkingArrival.nodeId, '10211981074');

  // ---------------------------------------------------------------------------
  // 5. PARKING ENDPOINT MARKERS & CONNECTOR RENDERING CONTRACTS
  // ---------------------------------------------------------------------------

  const navTypesSrc = fs.readFileSync(path.join(ROOT, 'src/types/navigation.ts'), 'utf8');
  const campusMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  const campus3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');

  assert.ok(navTypesSrc.includes('originApproachCoordinates?: [Coordinates, Coordinates]'));
  assert.ok(
    campusMapSrc.includes('parkingMarkerRef') &&
      campusMapSrc.includes('activeRoute.parkingArrival?.coordinates') &&
      campusMapSrc.includes('activeRoute.parkingArrival.name') &&
      campusMapSrc.includes('origin-route-approach') &&
      campusMapSrc.includes('styleVersion]'),
    'CampusMap.tsx must render dynamic parking endpoint marker, distinct origin approach, and styleVersion sync'
  );
  assert.ok(
    campus3dSrc.includes('parkingMarkerRef') &&
      campus3dSrc.includes('parkingInfo.coordinates') &&
      campus3dSrc.includes('parkingInfo.name') &&
      campus3dSrc.includes('origin-route-approach-3d') &&
      campus3dSrc.includes('`${activeRoute.destination.id}:${activeRoute.mode}:${Boolean(activeRoute.parkingArrival)}`'),
    'Campus3DMap.tsx must render dynamic ground-anchored parking marker, distinct origin approach, and clean mode-switch keys'
  );

  // ---------------------------------------------------------------------------
  // 6. CROSS-MODE SAFETY (Walking, Bike, Wheelchair, Closures preserved)
  // ---------------------------------------------------------------------------

  valhallaCalls = 0;
  const walkCheck = await router.calculateRouteOptions(sportsOrigin, unimall, 'walking', 'valhalla');
  assert.equal(walkCheck.primaryRoute.status, 'available');
  assert.equal(walkCheck.primaryRoute.sourceEngine, 'valhalla');
  assert.equal(walkCheck.primaryRoute.parkingArrival, undefined);

  const bikeCheck = await router.calculateRouteOptions(sportsOrigin, unimall, 'bike', 'valhalla');
  assert.equal(bikeCheck.primaryRoute.status, 'available');
  assert.equal(bikeCheck.primaryRoute.sourceEngine, 'campus_graph');
  assert.equal(bikeCheck.primaryRoute.parkingArrival, undefined);

  const wcCheck = await router.calculateRouteOptions(sportsOrigin, loc('gate-1'), 'wheelchair', 'valhalla');
  assert.equal(wcCheck.primaryRoute.status, 'unavailable');
  assert.equal(wcCheck.primaryRoute.errorCode, 'NO_WHEELCHAIR_PATHWAY');

  console.log('ALL DRIVE -> UNIMALL FIX & REGRESSION TESTS PASSED (100% OK)');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
