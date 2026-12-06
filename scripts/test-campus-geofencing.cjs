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

function makePosition(lat, lng, accuracy = 10, extra = {}) {
  return {
    coords: {
      latitude: lat,
      longitude: lng,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now(),
    ...extra,
  };
}

function signedArea(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    sum += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1]);
  }
  return sum / 2;
}

function run() {
  console.log('Running Campus Geofencing & Boundary Verification...');

  const boundaryMod = loadTs('src/data/campusBoundary.ts');
  const {
    LPU_CAMPUS_BOUNDARY_GEOJSON,
    LPU_CAMPUS_OUTSIDE_MASK_GEOJSON,
    CAMPUS_TERRITORY_LABELS,
  } = boundaryMod;

  const ring = LPU_CAMPUS_BOUNDARY_GEOJSON.geometry.coordinates[0];
  assert.equal(LPU_CAMPUS_BOUNDARY_GEOJSON.properties.osmRelationId, '21599790');
  assert.ok(ring.length >= 120, 'Authoritative OSM Relation 21599790 polygon must retain full perimeter vertices');
  assert.deepEqual(ring[0], ring[ring.length - 1], 'Campus boundary polygon must be closed');

  // Outside mask winding: CCW world outer ring (< 0 in surveyor formula) + CW campus hole (> 0)
  const maskCoords = LPU_CAMPUS_OUTSIDE_MASK_GEOJSON.geometry.coordinates;
  assert.equal(maskCoords.length, 2, 'Outside mask must define outer world ring and inner campus hole');
  assert.ok(signedArea(maskCoords[0]) < 0, 'Mask outer ring must be counter-clockwise');
  assert.ok(signedArea(maskCoords[1]) > 0, 'Mask inner hole must be clockwise');

  const geofenceMod = loadTs('src/services/geofenceService.ts', {
    '../data/campusBoundary': boundaryMod,
  });
  const {
    isPointInCampusBoundary,
    distanceToCampusBoundaryMeters,
    CampusGeofenceTracker,
  } = geofenceMod;

  // Verify user-confirmed campus locations sit inside OSM Relation 21599790
  const { CUSTOM_CAMPUS_BUILDINGS } = loadTs('src/data/customCampusBuildings.ts');
  for (const bld of CUSTOM_CAMPUS_BUILDINGS) {
    assert.equal(
      isPointInCampusBoundary(bld.coordinates),
      true,
      `${bld.shortName || bld.id} must be inside the verified LPU campus boundary`
    );
  }

  // Verify territory label coordinates accurately sit inside/outside as labeled
  const insideLabel = CAMPUS_TERRITORY_LABELS.find((l) => l.variant === 'inside');
  assert.ok(insideLabel && insideLabel.text === 'LPU Campus');
  assert.equal(
    isPointInCampusBoundary({ lat: insideLabel.coords[1], lng: insideLabel.coords[0] }),
    true,
    'LPU Campus label coordinate must be strictly inside boundary'
  );

  const outsideLabels = CAMPUS_TERRITORY_LABELS.filter((l) => l.variant === 'outside');
  assert.ok(outsideLabels.length >= 1);
  for (const lbl of outsideLabels) {
    assert.equal(lbl.text, 'Outside Campus');
    assert.equal(
      isPointInCampusBoundary({ lat: lbl.coords[1], lng: lbl.coords[0] }),
      false,
      `${lbl.id} coordinate must be strictly outside boundary`
    );
  }

  // Verify well-known nearby off-campus Law Gate commercial point is outside
  const lawGateOutside = { lat: 31.2536, lng: 75.6989 };
  assert.equal(isPointInCampusBoundary(lawGateOutside), false);
  assert.ok(distanceToCampusBoundaryMeters(lawGateOutside) > 40);

  // Stateful Geofence Tracker verification
  const tracker = new CampusGeofenceTracker();

  // 1. Unavailable / denied / simulated GPS must not produce alerts or evaluations
  assert.equal(tracker.evaluatePosition(null, 'granted'), null);
  assert.equal(tracker.evaluatePosition(makePosition(31.255, 75.7045), 'denied'), null);
  assert.equal(tracker.evaluatePosition(makePosition(31.255, 75.7045), 'unavailable'), null);
  assert.equal(
    tracker.evaluatePosition(makePosition(31.255, 75.7045, 8, { isSimulated: true }), 'granted'),
    null
  );

  // 2. Initial reliable inside fix sets baseline without triggering false entry toast
  const firstInside = tracker.evaluatePosition(makePosition(31.255, 75.7045, 10), 'granted');
  assert.equal(firstInside.zone, 'inside');
  assert.equal(firstInside.transition, null);

  // 3. Repeated fixes while remaining inside must NOT repeat alerts
  const secondInside = tracker.evaluatePosition(makePosition(31.2542, 75.7048, 12), 'granted');
  assert.equal(secondInside.zone, 'inside');
  assert.equal(secondInside.transition, null);

  // 4. Low-accuracy (>100m) fix claiming outside must NOT trigger exit alert
  const noisyOutside = tracker.evaluatePosition(makePosition(31.2536, 75.6989, 180), 'granted');
  assert.equal(noisyOutside.isLowAccuracy, true);
  assert.equal(noisyOutside.zone, 'inside');
  assert.equal(noisyOutside.transition, null);

  // 5. Boundary-edge uncertainty (~5m outside western edge [75.69913, 31.25195], within 15m hysteresis)
  const nearEdgeOutside = { lat: 31.25195, lng: 75.69908 };
  const edgeDist = distanceToCampusBoundaryMeters(nearEdgeOutside);
  assert.ok(edgeDist < 15, `Expected edge test point within 15m of polygon (got ${edgeDist}m)`);
  const edgeEval = tracker.evaluatePosition(makePosition(nearEdgeOutside.lat, nearEdgeOutside.lng, 12), 'granted');
  assert.equal(edgeEval.isBoundaryUncertain, true);
  assert.equal(edgeEval.zone, 'inside');
  assert.equal(edgeEval.transition, null, 'Edge jitter inside hysteresis margin must not trigger false exit');

  // 6. Confidently moving outside Law Gate triggers single 'exited' transition
  const clearExit = tracker.evaluatePosition(makePosition(31.2536, 75.6989, 10), 'granted');
  assert.equal(clearExit.zone, 'outside');
  assert.equal(clearExit.transition, 'exited');

  // 7. Staying outside must not repeat exit alerts
  const stillOutside = tracker.evaluatePosition(makePosition(31.2535, 75.6985, 10), 'granted');
  assert.equal(stillOutside.zone, 'outside');
  assert.equal(stillOutside.transition, null);

  // 8. Re-entering central campus triggers single 'entered' transition
  const reEnter = tracker.evaluatePosition(makePosition(31.255, 75.7045, 10), 'granted');
  assert.equal(reEnter.zone, 'inside');
  assert.equal(reEnter.transition, 'entered');

  // 9. Verify 2D & 3D MapLibre integration and App notification wiring
  const campusMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  const campus3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');
  const layerHelperSrc = fs.readFileSync(path.join(ROOT, 'src/utils/campusBoundaryMapLayers.ts'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

  assert.ok(
    campusMapSrc.includes('addCampusBoundaryShadeLayers') &&
      campusMapSrc.includes('addCampusBoundaryOutlineLayers') &&
      campusMapSrc.includes('createCampusTerritoryLabelMarkers'),
    '2D CampusMap must render shaded geofence boundary and territory labels'
  );
  assert.ok(
    campus3dSrc.includes('addCampusBoundaryShadeLayers') &&
      campus3dSrc.includes('addCampusBoundaryOutlineLayers') &&
      campus3dSrc.includes('createCampusTerritoryLabelMarkers'),
    '3D Campus3DMap must render shaded geofence boundary and territory labels'
  );
  assert.ok(
    layerHelperSrc.includes('!map.getSource') && layerHelperSrc.includes('!map.getLayer'),
    'Map layer helper must guard against duplicate sources/layers'
  );
  assert.ok(
    appSrc.includes('CampusGeofenceTracker') &&
      appSrc.includes("nextEval.transition === 'entered'") &&
      appSrc.includes("nextEval.transition === 'exited'"),
    'App.tsx must connect live GPS geofence enter/exit notifications'
  );

  console.log('ALL CAMPUS GEOFENCING TESTS PASSED');
}

run();
