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
  console.log('Running Uni Health Center & Mittal Auditorium End-to-End Route Verification...');

  global.localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

  const { CUSTOM_CAMPUS_BUILDINGS } = loadTs('src/data/customCampusBuildings.ts');
  const { CAMPUS_ROAD_NETWORK } = loadTs('src/data/campusRoadNetwork.ts');
  const { CAMPUS_LOCATIONS } = loadTs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS },
  });

  const { roadNetworkService } = loadTs('src/services/roadNetworkService.ts', {
    '../data/campusRoadNetwork': { CAMPUS_ROAD_NETWORK },
    './authService': { authService: { getSession: () => null } },
  });
  const { routeQualityService } = loadTs('src/services/routeQualityService.ts', {
    './roadNetworkService': { roadNetworkService },
  });

  const valhallaCalls = [];
  const { routingService } = loadTs('src/services/routingService.ts', {
    './roadNetworkService': { roadNetworkService },
    './roadClosureService': { roadClosureService: { getActiveClosures: () => [] } },
    './routeQualityService': { routeQualityService },
    './googleMapsService': { googleMapsService: {} },
    './geoapifyService': { geoapifyService: { isConfigured: () => false } },
    './valhallaService': {
      valhallaService: {
        calculateRoute: async (origin, target, mode) => {
          if (mode === 'wheelchair') {
            return {
              status: 'UNSUPPORTED_MODE',
              errorCode: 'UNSUPPORTED_MODE',
              errorMessage: 'Valhalla does not provide verified wheelchair routing here.',
              pathCoordinates: [],
              distanceMeters: 0,
              durationSeconds: 0,
              steps: [],
            };
          }
          valhallaCalls.push({ origin, target, mode });
          const mid = { lat: (origin.lat + target.lat) / 2, lng: (origin.lng + target.lng) / 2 };
          return {
            status: 'OK',
            source: 'valhalla',
            distanceMeters: 1180,
            durationSeconds: 920,
            pathCoordinates: [origin, mid, target],
            steps: [
              {
                instruction: 'Walk northeast along campus road.',
                maneuverType: 1,
                distanceMeters: 650,
                durationSeconds: 500,
                coordinates: origin,
                beginShapeIndex: 0,
                streetNames: ['Campus Spine'],
              },
              {
                instruction: 'Turn left onto access walkway.',
                maneuverType: 15,
                distanceMeters: 530,
                durationSeconds: 420,
                coordinates: mid,
                beginShapeIndex: 1,
                streetNames: ['Access Walkway'],
              },
              {
                instruction: 'Arrive at destination.',
                maneuverType: 4,
                distanceMeters: 0,
                durationSeconds: 0,
                coordinates: target,
                beginShapeIndex: 2,
              },
            ],
          };
        },
      },
    },
  });

  const healthCenter = CAMPUS_LOCATIONS.find((l) => l.id === 'uni-health-center');
  const auditorium = CAMPUS_LOCATIONS.find((l) => l.id === 'baldevraj-mittal-auditorium');
  assert.ok(healthCenter && auditorium, 'Both locations must exist in CAMPUS_LOCATIONS');
  assert.equal(healthCenter.isEntranceConfirmed, false, 'Uni Health Center entrance must stay unconfirmed until physical survey');
  assert.equal(auditorium.isEntranceConfirmed, false, 'Mittal Auditorium entrance must stay unconfirmed until physical survey');

  const gate1Origin = { lat: 31.2523, lng: 75.7022 };

  for (const dest of [healthCenter, auditorium]) {
    // 1. Campus graph mode (walking, bike, car) resolves a real road-following path with 0 building collisions
    for (const mode of ['walking', 'bike', 'car']) {
      const plan = await routingService.calculateRoute(gate1Origin, dest, mode, 'campus');
      assert.equal(plan.status, 'available', `${dest.id} ${mode} campus route must be available (got ${plan.unreachableReason})`);
      assert.ok(plan.pathCoordinates.length >= 4, `${dest.id} ${mode} must return multi-point road geometry`);
      assert.ok(plan.distanceMeters > 100, `${dest.id} ${mode} must compute real road distance`);
      assert.ok(plan.estimatedTimeMinutes >= 1, `${dest.id} ${mode} must compute ETA`);
      assert.ok(plan.instructions.length >= 2, `${dest.id} ${mode} must produce turn-by-turn instructions`);
      assert.ok(
        plan.notes.includes('pending') || plan.instructions.at(-1).instruction.includes('Nearest Verified Road Access Point'),
        `${dest.id} ${mode} must honestly disclose road-access endpoint`
      );

      const validation = routeQualityService.validateRouteGeometry(plan);
      assert.equal(validation.isValid, true, `${dest.id} ${mode} must not cross any OSM building footprint`);

      // Live navigation progress check along the returned route
      const midPt = plan.pathCoordinates[Math.floor(plan.pathCoordinates.length / 2)];
      const progress = routingService.calculateRemainingDistanceAlongRoute(midPt, plan);
      assert.equal(progress.isOffRoute, false);
      assert.ok(progress.remainingMeters > 0 && progress.remainingMeters < plan.distanceMeters);
    }

    // Wheelchair stays strictly honest when no confirmed step-free route reaches destination
    const wheelchairPlan = await routingService.calculateRoute(gate1Origin, dest, 'wheelchair', 'campus');
    assert.equal(wheelchairPlan.status, 'unavailable', `${dest.id} wheelchair must not fake unverified step-free routing`);

    // 2. Valhalla mode is NOT bypassed by legacy block
    const valhallaPlan = await routingService.calculateRoute(gate1Origin, dest, 'walking', 'valhalla');
    assert.equal(valhallaPlan.status, 'available');
    assert.equal(valhallaPlan.sourceEngine, 'valhalla');
    assert.ok(valhallaPlan.notes.includes('pending physical verification'));
    assert.equal(valhallaPlan.instructions.length, 3);
  }

  assert.equal(valhallaCalls.length, 2, 'Valhalla engine must be called for both destinations');

  // Verify 2D & 3D map views handle pending entrance visualization + active route display
  const campusMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  const campus3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');
  assert.ok(campusMapSrc.includes('isEntrancePending') && campusMapSrc.includes('active-route-line'));
  assert.ok(campus3dSrc.includes('active-route-3d') && campus3dSrc.includes('route-line-remaining'));

  console.log('ALL UNI HEALTH CENTER & MITTAL AUDITORIUM ROUTE TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
