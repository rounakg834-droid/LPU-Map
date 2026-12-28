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
  console.log('=== Testing Bike/Car Alignment & UniMall Endpoint Visual Fixes ===');

  global.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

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
    './roadClosureService': { roadClosureService: { getActiveClosures: () => [] } },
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
  const sportsRoundabout = { lat: 31.2504, lng: 75.7022 };

  // 1 & 2. Bike and Car use identical edge sequences for shared vehicle-accessible destinations
  // and prefer shared vehicular roads over adjacent pedestrian promenades
  valhallaCalls = 0;
  for (const destId of [
    'gate-1',
    'main-gate-parking',
    'unihospital',
    'uni-health-center',
    'unimall-parking',
    'baldevraj-mittal-auditorium',
  ]) {
    const dest = loc(destId);
    const bikeRes = await router.calculateRouteOptions(sportsRoundabout, dest, 'bike', 'valhalla');
    const carRes = await router.calculateRouteOptions(sportsRoundabout, dest, 'car', 'valhalla');
    assert.equal(bikeRes.primaryRoute.status, 'available', `${destId} bike route must succeed`);
    assert.equal(carRes.primaryRoute.status, 'available', `${destId} car route must succeed`);
    assert.equal(bikeRes.primaryRoute.sourceEngine, 'campus_graph', `${destId} intra-campus bike must use campus_graph`);
    assert.equal(carRes.primaryRoute.sourceEngine, 'campus_graph', `${destId} car must use campus_graph`);
    assert.deepEqual(
      bikeRes.primaryRoute.edgeIds,
      carRes.primaryRoute.edgeIds,
      `Bike and Car must select identical shared road edges for ${destId}`
    );
    assert.ok(bikeRes.routes.length >= 1 && bikeRes.primaryRoute.instructions.length >= 2);
  }
  assert.equal(valhallaCalls, 0, 'Intra-campus Bike & Car must not invoke Valhalla');

  // Verify Bike stays strictly on shared white roads (never cuts onto private Way 1192260423 or pedestrian spines)
  // whenever a shared Car+Bike white-road route connects the destination (e.g. unimall)
  const bikeUniCheck = await router.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'bike', 'valhalla');
  assert.equal(bikeUniCheck.primaryRoute.status, 'available', 'Bike route to unimall must succeed');
  const uniNonSharedEdges = (bikeUniCheck.primaryRoute.edgeIds || []).filter((eid) => {
    const edge = router.graph.edges.find((e) => e.id === eid);
    return edge && !router.isSharedVehicularRoadEdge(edge);
  });
  assert.deepEqual(
    uniNonSharedEdges,
    [],
    `Bike to unimall must stay on shared white roads instead of shortcuts (found: ${uniNonSharedEdges.join(', ')})`
  );

  // For west-campus POIs (gh-1, gh-3, gh-4, block-55-56), Way 1192260423 (internal_vehicle, walking+bike)
  // is the only vehicular bridge across the car gap: Bike falls back cleanly using white roads without pedestrian spines,
  // while Car remains barred from private Way 1192260423 and redirects to Gate 1 Parking.
  for (const westDestId of ['gh-1', 'gh-3', 'gh-4', 'block-55-56']) {
    const bikeWest = await router.calculateRouteOptions(sportsRoundabout, loc(westDestId), 'bike', 'valhalla');
    assert.equal(bikeWest.primaryRoute.status, 'available', `Bike route to ${westDestId} must succeed`);
    const pedSpineEdges = (bikeWest.primaryRoute.edgeIds || []).filter((eid) => {
      const edge = router.graph.edges.find((e) => e.id === eid);
      return edge && router.isDedicatedPedestrianEdge(edge);
    });
    assert.deepEqual(pedSpineEdges, [], `Bike to ${westDestId} must stay on white roads without pedestrian-spine shortcuts`);
  }

  // Verify full Bike route avoids shorter pedestrian-spine shortcut between two shared white-road junctions
  const shortcutRouter = new RoutingService();
  const uniNode = shortcutRouter.findCandidateSnapPoints(loc('unimall').coordinates, 'bike', 120, 1)[0].nearestNode.id;
  const g1Node = shortcutRouter.findCandidateSnapPoints(sportsRoundabout, 'bike', 280, 1)[0].nearestNode.id;
  shortcutRouter.graph.edges.push({
    id: 'test_ped_shortcut_fwd',
    from: g1Node,
    to: uniNode,
    distanceMeters: 25,
    allowedModes: ['walking', 'bike'],
    pathName: 'Pedestrian Spine Shortcut',
    isWheelchairAccessible: true,
    surface: 'paver_blocks',
    isOneWay: false,
    geometry: [shortcutRouter.graph.nodes[g1Node].coords, shortcutRouter.graph.nodes[uniNode].coords],
    category: 'pedestrian_walkway',
    highwayType: 'pedestrian',
    componentId: 1,
    isVerified: true,
  });
  shortcutRouter.edgeMap.set(g1Node, [
    ...(shortcutRouter.edgeMap.get(g1Node) || []),
    shortcutRouter.graph.edges[shortcutRouter.graph.edges.length - 1],
  ]);
  const bikeLoopOverShortcut = await shortcutRouter.calculateRouteOptions(sportsRoundabout, loc('unimall'), 'bike', 'valhalla');
  assert.equal(bikeLoopOverShortcut.primaryRoute.status, 'available');
  assert.ok(
    !(bikeLoopOverShortcut.primaryRoute.edgeIds || []).includes('test_ped_shortcut_fwd'),
    'Bike must follow the shared white-road network rather than taking a shorter pedestrian-spine shortcut'
  );

  // 3. Bike retains access to legitimate bike-only pedestrian spines where Car has no access
  const block34Bike = await router.calculateRouteOptions(sportsRoundabout, loc('block-34'), 'bike', 'valhalla');
  assert.equal(block34Bike.primaryRoute.status, 'available');
  assert.equal(block34Bike.primaryRoute.sourceEngine, 'campus_graph');
  assert.equal(block34Bike.primaryRoute.parkingArrival, undefined);
  assert.equal(valhallaCalls, 0);

  // Also test isolated/bike-only pedestrian spine fallback when no shared vehicle road is nearby
  const bikeSpineRouter = new RoutingService();
  bikeSpineRouter.graph.nodes['test_bike_spine_end'] = {
    id: 'test_bike_spine_end',
    name: 'Bike Spine Terminal',
    coords: { lat: 31.2537, lng: 75.7024 },
    nodeType: 'intersection',
    degree: 1,
    componentId: 1,
    isVerified: true,
  };
  const baseNode30 = '14101706193'; // Verified Component 1 road node near central academic loop
  const spineEdgeFwd = {
    id: 'test_bike_spine_fwd',
    from: baseNode30,
    to: 'test_bike_spine_end',
    distanceMeters: 42,
    allowedModes: ['walking', 'bike'],
    pathName: 'Academic Cycle Spine',
    isWheelchairAccessible: true,
    surface: 'paved_asphalt',
    isOneWay: false,
    geometry: [bikeSpineRouter.graph.nodes[baseNode30].coords, { lat: 31.2537, lng: 75.7024 }],
    category: 'pedestrian_walkway',
    highwayType: 'pedestrian',
    componentId: 1,
    isVerified: true,
  };
  const spineEdgeRev = {
    ...spineEdgeFwd,
    id: 'test_bike_spine_rev',
    from: 'test_bike_spine_end',
    to: baseNode30,
    geometry: [{ lat: 31.2537, lng: 75.7024 }, bikeSpineRouter.graph.nodes[baseNode30].coords],
  };
  bikeSpineRouter.graph.edges.push(spineEdgeFwd, spineEdgeRev);
  bikeSpineRouter.edgeMap.set(baseNode30, [...(bikeSpineRouter.edgeMap.get(baseNode30) || []), spineEdgeFwd]);
  bikeSpineRouter.edgeMap.set('test_bike_spine_end', [spineEdgeRev]);
  const spinePath = bikeSpineRouter.findShortestPath(baseNode30, 'test_bike_spine_end', 'bike');
  assert.ok(spinePath && spinePath.edges.some((e) => e.id === 'test_bike_spine_fwd'), 'Bike must keep fallback access to bike-permitted pedestrian spines');
  const carSpineBlocked = bikeSpineRouter.findShortestPath(baseNode30, 'test_bike_spine_end', 'car');
  assert.equal(carSpineBlocked, null, 'Car must remain excluded from pedestrian spine');

  // 4. Bike respects one-way restrictions on shared roads just like Car
  const oneWayRouter = new RoutingService();
  oneWayRouter.graph.nodes['test_ow_dest'] = {
    id: 'test_ow_dest',
    name: 'OneWay Target',
    coords: { lat: 31.2512, lng: 75.7029 },
    nodeType: 'intersection',
    degree: 1,
    componentId: 1,
    isVerified: true,
  };
  const owCarEdgeOnlyReverseAllowed = {
    id: 'test_ow_wrong_dir_fwd',
    from: 'test_ow_dest',
    to: baseNode30,
    distanceMeters: 40,
    allowedModes: ['walking', 'bike', 'car'],
    pathName: 'One-Way Arterial',
    isWheelchairAccessible: true,
    surface: 'paved_asphalt',
    isOneWay: true,
    geometry: [{ lat: 31.2512, lng: 75.7029 }, oneWayRouter.graph.nodes[baseNode30].coords],
    category: 'internal_vehicle',
    highwayType: 'unclassified',
    componentId: 1,
    isVerified: true,
  };
  oneWayRouter.graph.edges.push(owCarEdgeOnlyReverseAllowed);
  oneWayRouter.edgeMap.set('test_ow_dest', [owCarEdgeOnlyReverseAllowed]);
  // Cannot drive/bike against the one-way edge from baseNode30 -> test_ow_dest
  assert.equal(oneWayRouter.findShortestPath(baseNode30, 'test_ow_dest', 'bike'), null, 'Bike must obey one-way edge direction on campus_graph');
  assert.equal(oneWayRouter.findShortestPath(baseNode30, 'test_ow_dest', 'car'), null, 'Car must obey one-way edge direction');

  // 5 & 6. Private Way 1192260423, Way 1551038399, and pedestrian loops 422738865, 422738880, 422823983 remain excluded from Car
  for (const wayId of ['1192260423', '1551038399', '422738865', '422738880', '422823983']) {
    const segs = CAMPUS_ROAD_NETWORK.segments.filter((s) => s.wayId === wayId);
    assert.ok(segs.length > 0, `Expected segments for Way ${wayId}`);
    for (const seg of segs) {
      assert.ok(!seg.allowedModes.includes('car'), `Way ${wayId} segment ${seg.id} must exclude car`);
    }
  }
  const carEdges = router.graph.edges.filter((e) => router['isEdgePermittedForMode'](e, 'car'));
  assert.ok(
    !carEdges.some((e) =>
      ['1192260423', '1551038399', '422738865', '422738880', '422823983'].some((w) => e.id.includes(w))
    ),
    'Permitted car edges must exclude all private and pedestrian-only ways'
  );

  // 7, 8, 9 & 10. UniMall endpoints & CampusMap connector rules + Phase A2 preservation
  const unimall = loc('unimall');
  assert.deepEqual(unimall.coordinates, { lat: 31.255778910527578, lng: 75.7054849665519 });
  assert.equal(unimall.isEntranceConfirmed, false);
  assert.equal(unimall.entranceCoordinates, undefined);

  const bikeUniMall = await router.calculateRouteOptions(sportsRoundabout, unimall, 'bike', 'valhalla');
  assert.equal(bikeUniMall.primaryRoute.status, 'available');
  assert.equal(bikeUniMall.primaryRoute.parkingArrival, undefined);
  const bikeEnd = bikeUniMall.primaryRoute.pathCoordinates[bikeUniMall.primaryRoute.pathCoordinates.length - 1];
  const bikeGapMeters = router.calculateStraightLineMeters(bikeEnd, unimall.coordinates);
  assert.ok(bikeGapMeters >= 15 && bikeGapMeters <= 35, `Bike UniMall endpoint must stay at mapped road access (~27m away), got ${bikeGapMeters}m`);
  assert.notDeepEqual(bikeEnd, unimall.coordinates, 'Bike route must not enter UniMall building interior');

  const walkUniMall = await router.calculateRouteOptions(sportsRoundabout, unimall, 'walking', 'valhalla');
  assert.equal(walkUniMall.primaryRoute.status, 'available');
  assert.equal(walkUniMall.primaryRoute.sourceEngine, 'valhalla', 'Walking engine order remains unchanged');

  const wcGate = await router.calculateRouteOptions(sportsRoundabout, loc('gate-1'), 'wheelchair', 'valhalla');
  assert.equal(wcGate.primaryRoute.status, 'unavailable');
  assert.equal(wcGate.primaryRoute.errorCode, 'NO_WHEELCHAIR_PATHWAY');

  // Car to UniMall redirects cleanly to Gate 1 Parking (Phase A2)
  const carUniMall = await router.calculateRouteOptions(sportsRoundabout, unimall, 'car', 'valhalla');
  assert.equal(carUniMall.primaryRoute.status, 'available');
  assert.equal(carUniMall.primaryRoute.parkingArrival.nodeId, '10211981074');
  assert.deepEqual(
    carUniMall.primaryRoute.pathCoordinates[carUniMall.primaryRoute.pathCoordinates.length - 1],
    carUniMall.primaryRoute.parkingArrival.coordinates
  );

  // Verify CampusMap.tsx suppresses pending approach & Road Access marker when parkingArrival is present
  const campusMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  assert.ok(
    campusMapSrc.includes('!activeRoute.parkingArrival && isEntrancePending && isSeparatedFromRoad'),
    'CampusMap must suppress pending Road Access pin and dashed connector on parking-redirected Car routes'
  );
  assert.ok(
    campusMapSrc.includes('Nearest Path Access') && campusMapSrc.includes('Nearest Road Access'),
    'CampusMap must label pending connectors as Nearest Path Access / Nearest Road Access'
  );

  // Verify off-campus Bike still uses Valhalla when available
  valhallaCalls = 0;
  const offCampusBike = await router.calculateRouteOptions({ lat: 31.275, lng: 75.69 }, unimall, 'bike', 'valhalla');
  assert.equal(offCampusBike.primaryRoute.sourceEngine, 'valhalla');
  assert.equal(valhallaCalls, 1);

  console.log('ALL BIKE/CAR ALIGNMENT & UNIMALL ENDPOINT TESTS PASSED (12/12)');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
