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
  console.log('Running Routing Reliability, Retry & Candidate Recovery Verification...');

  global.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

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

  // 1. Verify ValhallaService bounded exponential backoff retries on transient failures & AbortSignal cancellation
  const { ValhallaService } = loadTs('src/services/valhallaService.ts', {
    './apiConfig': {
      BACKEND_API_URL: 'http://localhost:8787',
      getApiUrl: (p) => `http://localhost:8787${p}`,
      isStaticHosting: () => false,
    },
  });
  const valhallaSvc = new ValhallaService();

  let transientAttempts = 0;
  const recoveredValhalla = await valhallaSvc.calculateRoute(
    { lat: 31.2523, lng: 75.7022 },
    { lat: 31.2535, lng: 75.7025 },
    'walking',
    {
      retryBaseDelayMs: 25,
      maxRetries: 2,
      fetchImpl: async () => {
        transientAttempts += 1;
        if (transientAttempts < 3) {
          return {
            ok: false,
            status: 502,
            json: async () => ({
              status: 'ERROR',
              errorCode: 'VALHALLA_UPSTREAM_ERROR',
              message: 'Temporary 502 upstream blip',
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            status: 'OK',
            route: {
              distanceMeters: 420,
              durationSeconds: 310,
              pathCoordinates: [
                { lat: 31.2523, lng: 75.7022 },
                { lat: 31.2535, lng: 75.7025 },
              ],
              steps: [
                {
                  instruction: 'Walk north on Campus Spine.',
                  maneuverType: 1,
                  distanceMeters: 420,
                  durationSeconds: 310,
                  coordinates: { lat: 31.2523, lng: 75.7022 },
                },
              ],
            },
          }),
        };
      },
    }
  );
  assert.equal(recoveredValhalla.status, 'OK', 'Valhalla should recover automatically after transient 502 errors');
  assert.equal(transientAttempts, 3, 'Expected initial attempt + 2 exponential retries');

  // Cancellation aborts immediately without retrying
  const cancelController = new AbortController();
  cancelController.abort();
  let cancelledFetchCount = 0;
  const cancelledRes = await valhallaSvc.calculateRoute(
    { lat: 31.2523, lng: 75.7022 },
    { lat: 31.2535, lng: 75.7025 },
    'walking',
    {
      signal: cancelController.signal,
      fetchImpl: async () => {
        cancelledFetchCount += 1;
        return { ok: true, status: 200, json: async () => ({}) };
      },
    }
  );
  assert.equal(cancelledRes.errorCode, 'REQUEST_CANCELLED');
  assert.equal(cancelledFetchCount, 0);

  // 2. Verify RoutingService with simulated Valhalla outage / ZERO_RESULTS recovery + multi-candidate campus graph
  let valhallaMockBehavior = 'proxy_unavailable';
  const valhallaOriginsTried = [];

  const { RoutingService } = loadTs('src/services/routingService.ts', {
    './roadNetworkService': { roadNetworkService },
    './roadClosureService': { roadClosureService: { getActiveClosures: () => [] } },
    './routeQualityService': { routeQualityService },
    './googleMapsService': { googleMapsService: {} },
    './geoapifyService': { geoapifyService: { isConfigured: () => false } },
    './valhallaService': {
      valhallaService: {
        calculateRoute: async (origin, target, mode, opts = {}) => {
          if (opts.signal?.aborted) {
            return {
              status: 'ERROR',
              errorCode: 'REQUEST_CANCELLED',
              errorMessage: 'Cancelled',
              pathCoordinates: [],
              distanceMeters: 0,
              durationSeconds: 0,
              steps: [],
            };
          }
          if (mode === 'wheelchair') {
            return {
              status: 'UNSUPPORTED_MODE',
              errorCode: 'UNSUPPORTED_MODE',
              errorMessage: 'Unsupported',
              pathCoordinates: [],
              distanceMeters: 0,
              durationSeconds: 0,
              steps: [],
            };
          }
          valhallaOriginsTried.push(origin);
          if (valhallaMockBehavior === 'zero_results_raw_then_ok_snapped') {
            // Fail on raw Comp4 stub point, succeed when retried with connected snapped Component 1 point
            if (Math.abs(origin.lat - 31.253402) < 0.00001 && Math.abs(origin.lng - 75.7015602) < 0.00001) {
              return {
                status: 'ZERO_RESULTS',
                errorCode: 'ZERO_RESULTS',
                errorMessage: 'No path from raw disconnected stub',
                pathCoordinates: [],
                distanceMeters: 0,
                durationSeconds: 0,
                steps: [],
              };
            }
            return {
              status: 'OK',
              pathCoordinates: [origin, { lat: (origin.lat + target.lat) / 2, lng: (origin.lng + target.lng) / 2 }, target],
              distanceMeters: 260,
              durationSeconds: 210,
              steps: [
                {
                  instruction: 'Walk along campus walkway.',
                  maneuverType: 1,
                  distanceMeters: 260,
                  durationSeconds: 210,
                  coordinates: origin,
                },
              ],
            };
          }
          return {
            status: 'PROXY_UNAVAILABLE',
            errorCode: 'VALHALLA_NOT_CONFIGURED',
            errorMessage: 'Temporary Valhalla outage',
            pathCoordinates: [],
            distanceMeters: 0,
            durationSeconds: 0,
            steps: [],
          };
        },
      },
    },
  });

  const router = new RoutingService();
  const loc = (id) => CAMPUS_LOCATIONS.find((l) => l.id === id);

  // Required campus route pairs (even during full Valhalla backend failure -> falls back cleanly!)
  const requiredPairs = [
    ['Block 55 -> Block 56', loc('block-55').coordinates, loc('block-56'), ['walking', 'bike']],
    ['Block 55A -> Block 57', loc('block-55a').coordinates, loc('block-57'), ['walking', 'bike']],
    ['Block 25 -> Block 29', loc('block-25').coordinates, loc('block-29'), ['walking', 'bike']],
    ['Gate 1 -> Uni Health Center', { lat: 31.2523, lng: 75.7022 }, loc('uni-health-center'), ['walking', 'bike', 'car']],
    ['Block 56 -> Mittal Auditorium', loc('block-56').coordinates, loc('baldevraj-mittal-auditorium'), ['walking', 'bike', 'car']],
  ];

  for (const [label, origin, dest, modes] of requiredPairs) {
    assert.ok(origin && dest, `${label} endpoints must exist`);
    for (const mode of modes) {
      const phases = [];
      const plan = await router.calculateRoute(origin, dest, mode, 'valhalla', {
        onPhaseChange: (p) => phases.push(p),
      });
      assert.equal(plan.status, 'available', `${label} (${mode}) must succeed (got ${plan.unreachableReason})`);
      assert.ok(plan.pathCoordinates.length >= 2, `${label} (${mode}) must return valid geometry`);
      assert.ok(plan.instructions.length >= 2, `${label} (${mode}) must return turn-by-turn steps`);
      assert.equal(routeQualityService.validateRouteGeometry(plan).isValid, true, `${label} (${mode}) must have 0 building collisions`);
      if (mode === 'car' || mode === 'bike') {
        assert.ok(phases.includes('searching') && !phases.includes('fallback'), `${label} (${mode}) must use campus graph directly for intra-campus routing without Valhalla fallback`);
      } else {
        assert.ok(phases.includes('searching') && phases.includes('fallback'), `${label} (${mode}) should report searching & fallback phases`);
      }
    }
  }

  // Starting near disconnected components (Comp 2, 3, 4, 5) recovers automatically via nearby connected road candidates!
  const disconnectedApproaches = [
    ['Near Comp 2 (Hostels/Block 55)', { lat: 31.2487661, lng: 75.7030143 }, loc('block-56')],
    ['Near Comp 3 (West Hostels)', { lat: 31.2489628, lng: 75.7014163 }, loc('block-57')],
    ['Near Comp 4 (Behind Block 25-28)', { lat: 31.253402, lng: 75.7015602 }, loc('block-25')],
    ['Near Comp 5 (Southwest)', { lat: 31.2481229, lng: 75.6984629 }, loc('block-29')],
  ];
  for (const [label, orig, dest] of disconnectedApproaches) {
    const plan = await router.calculateRoute(orig, dest, 'walking', 'valhalla');
    assert.equal(plan.status, 'available', `${label} must recover onto connected Component 1 network (got ${plan.unreachableReason})`);
    assert.equal(routeQualityService.validateRouteGeometry(plan).isValid, true);
  }

  // Repeated sequential route requests remain consistent and never degrade
  for (let i = 0; i < 6; i++) {
    const p = await router.calculateRoute(loc('block-25').coordinates, loc('block-29'), 'walking', 'valhalla');
    assert.equal(p.status, 'available', `Repeated request #${i + 1} must succeed`);
  }

  // Valhalla ZERO_RESULTS on disconnected stub retries with snapped Component 1 point before falling back
  valhallaMockBehavior = 'zero_results_raw_then_ok_snapped';
  valhallaOriginsTried.length = 0;
  const snappedValhallaRecovery = await router.calculateRoute(
    { lat: 31.253402, lng: 75.7015602 },
    loc('block-25'),
    'walking',
    'valhalla'
  );
  assert.equal(snappedValhallaRecovery.status, 'available');
  assert.equal(snappedValhallaRecovery.sourceEngine, 'valhalla');
  assert.ok(valhallaOriginsTried.length >= 2, 'Valhalla should retry using snapped Component 1 road candidate after ZERO_RESULTS');

  // Honest restriction preservation: Building 41 unconfirmed & Uni Health Center wheelchair stay unavailable
  const b41Plan = await router.calculateRoute({ lat: 31.2523, lng: 75.7022 }, loc('building-41'), 'walking', 'valhalla');
  assert.equal(b41Plan.status, 'unavailable', 'Building 41 unconfirmed entrance must remain strictly unavailable');
  const hcWheelchair = await router.calculateRoute({ lat: 31.2523, lng: 75.7022 }, loc('uni-health-center'), 'wheelchair', 'valhalla');
  assert.equal(hcWheelchair.status, 'unavailable', 'Unverified step-free wheelchair route must remain unavailable');

  // Off-route progress & rerouting check with GPS shift
  const initialPlan = await router.calculateRoute(loc('block-55').coordinates, loc('block-56'), 'walking', 'campus');
  assert.equal(initialPlan.status, 'available');
  const offRouteGps = { lat: 31.2481, lng: 75.7021 };
  const progress = router.calculateRemainingDistanceAlongRoute(offRouteGps, initialPlan);
  assert.equal(progress.isOffRoute, true);
  const reroutedPlan = await router.calculateRoute(offRouteGps, loc('block-56'), 'walking', 'valhalla');
  assert.equal(reroutedPlan.status, 'available', 'Off-route recovery from new GPS position must produce a valid route');

  // Verify App.tsx, DirectionsPreviewCard.tsx & NavigationBottomBar.tsx UX/recovery wiring
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const previewSrc = fs.readFileSync(path.join(ROOT, 'src/components/navigation/DirectionsPreviewCard.tsx'), 'utf8');
  const navBarSrc = fs.readFileSync(path.join(ROOT, 'src/components/navigation/NavigationBottomBar.tsx'), 'utf8');

  assert.ok(appSrc.includes('previewRequestSeqRef') && appSrc.includes('rerouteRequestSeqRef'));
  assert.ok(appSrc.includes('offRouteStrikeCountRef') && appSrc.includes('hasSameValidRoute'));
  assert.ok(previewSrc.includes('Finding best route...') && previewSrc.includes('Trying another valid route...') && previewSrc.includes('Retry Route'));
  assert.ok(appSrc.includes('Finding best route...') && appSrc.includes('Trying another valid route...'));
  assert.ok(navBarSrc.includes('onRetryRoute') && navBarSrc.includes('Retry Route'));

  console.log('ALL ROUTING RELIABILITY & RECOVERY TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
