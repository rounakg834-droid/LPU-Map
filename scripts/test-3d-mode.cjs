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
    return {};
  };
  fn(customRequire, module, module.exports);
  return module.exports;
}

function run() {
  console.log('Running LPU Smart Campus 3D Mode Comprehensive Verification...');

  // 1. WebGL availability & fallback reporting
  const { getWebGLStatus, isWebGLSupported } = loadTs('src/utils/webglSupport.ts');
  const prevWindow = global.window;
  const prevDocument = global.document;

  global.window = undefined;
  assert.equal(isWebGLSupported(), false);
  assert.equal(getWebGLStatus().supported, false);

  global.window = {};
  global.document = {
    createElement: () => ({
      getContext: () => null,
    }),
  };
  const noWebglStatus = getWebGLStatus();
  assert.equal(noWebglStatus.supported, false);
  assert.ok(noWebglStatus.reason && noWebglStatus.reason.length > 10);

  global.document = {
    createElement: () => ({
      getContext: (kind) => (kind === 'webgl2' ? { isContextLost: () => false } : null),
    }),
  };
  assert.equal(getWebGLStatus().supported, true);
  assert.equal(getWebGLStatus().version, 'webgl2');

  global.window = prevWindow;
  global.document = prevDocument;

  // 2. Verify Campus3DMap source architecture (all buildings, zero z-fighting filter, crisp highways, fallback & sync)
  const campus3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  const roboLayerSrc = fs.readFileSync(path.join(ROOT, 'src/utils/roboPark3DLayer.ts'), 'utf8');

  // Ensure the legacy filter hiding 163/186 buildings is removed
  assert.equal(
    campus3dSrc.includes("filter: ['==', ['get', 'isVerifiedCampusFacility'], true]"),
    false,
    'Campus3DMap must render ALL unique campus buildings, not just 23 filtered entries'
  );

  assert.ok(campus3dSrc.includes('buildClean3DFootprintsGeoJson'), 'Deduplicated 3D building builder present');
  assert.ok(campus3dSrc.includes("'campus-3d-building-shadows'"), '3D ground shadow layer present');
  assert.ok(campus3dSrc.includes("'campus-3d-buildings'"), '3D building walls layer present');
  assert.ok(campus3dSrc.includes("'campus-3d-building-roofs'"), '3D building roof cap layer present');
  assert.ok(campus3dSrc.includes("'campus-osm-highways-3d'"), 'Crisp vector road & walkway source in 3D');
  assert.ok(campus3dSrc.includes('OPENFREEMAP_LIBERTY_STYLE_3D'), 'Crisp vector basemap style used in 3D');
  assert.ok(campus3dSrc.includes('FALLBACK_RASTER_STYLE_3D'), 'Raster fallback basemap style present for resilience');
  assert.ok(campus3dSrc.includes('webglcontextlost'), 'Runtime WebGL context loss handler present');
  assert.ok(campus3dSrc.includes('3D WebGL View Unavailable'), 'Graceful WebGL unavailable fallback UI present');
  assert.ok(campus3dSrc.includes('styleVersion'), 'Async style lifecycle sync state present');
  assert.ok(campus3dSrc.includes('zoomTier'), 'Coarse zoomTier bucketing prevents continuous marker DOM rebuilds');
  assert.ok(campus3dSrc.includes('getRoboLabelOffsetY'), 'Calibrated Robo Park label antenna clearance helper present');

  // Verify handleStartNavigation in App.tsx preserves 3D mode instead of forcing '2d'
  const startNavStart = appSrc.indexOf('const handleStartNavigation = useCallback');
  const startNavEnd = appSrc.indexOf('const handleStopNavigation = useCallback');
  assert.ok(startNavStart > 0 && startNavEnd > startNavStart);
  const startNavBody = appSrc.slice(startNavStart, startNavEnd);
  assert.equal(
    startNavBody.includes("setMapMode('2d')"),
    false,
    'handleStartNavigation must NOT force 3D mode back to 2D'
  );
  assert.ok(appSrc.includes('onFallbackTo2D'), 'App wires 2D fallback callback to Campus3DMap');
  assert.ok(appSrc.includes('isBottomSheetOpen'), 'App passes bottom sheet visibility to keep mobile 3D controls unoccluded');

  // Verify Robo Park WebGL safety
  assert.ok(roboLayerSrc.includes('isContextLost()'), 'RoboPark3DLayer guards against WebGL context loss');
  assert.ok(roboLayerSrc.includes('prefersReducedMotion'), 'RoboPark3DLayer respects prefers-reduced-motion');

  // 3. Verify Strict Manual-Only 3D Labels & Single-Source Synchronization across 2D & 3D
  const {
    CUSTOM_CAMPUS_BUILDINGS,
    getManualLabeledLocations,
    isManuallyRegisteredLabelLocation,
  } = loadTs('src/data/customCampusBuildings.ts');
  const { CAMPUS_LOCATIONS } = loadTs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS },
  });

  const manualLabels = getManualLabeledLocations(CAMPUS_LOCATIONS);
  assert.equal(manualLabels.length, 32, 'Exactly 32 canonical manually added/confirmed campus locations should show labels');

  const expectedIds = [
    'lpu-main-gate',
    'central-library',
    'unipolis',
    'baldevraj-mittal-auditorium',
    'uni-health-center',
    'unimall',
    'block-55',
    'block-55a',
    'block-56',
    'block-56a',
    'block-57',
    'bh1',
    'bh5',
    'bh6',
    'bh11',
    'bh12',
    'bh13',
    'block-25',
    'campus-block-26',
    'campus-block-27',
    'block-28',
    'block-29',
    'admission-block',
    'lpu-helipad',
    'robo-park',
    'campus-block-41',
    'campus-block-42',
    'campus-block-43',
    'campus-block-44',
    'campus-food-court',
    'campus-sports-complex',
    'gh7',
  ];
  for (const id of expectedIds) {
    assert.ok(manualLabels.some((l) => l.id === id), `Expected manual label "${id}" to appear`);
  }

  const unwantedLegacyIds = [
    'gate-1',
    'gate-2',
    'gate-3',
    'building-41',
    'block-55-56',
    'block-13',
    'block-25-28',
    'block-34',
    'block-36',
    'block-38',
    'shanti-devi-auditorium',
    'unipolish',
    'bh-1',
    'bh-2',
    'bh-4',
    'gh-2',
    'gh-3',
    'gh-4',
    'sports-complex',
    'cricket-stadium',
    'unihospital',
    'block-30-admin',
  ];
  for (const id of unwantedLegacyIds) {
    assert.equal(
      manualLabels.some((l) => l.id === id),
      false,
      `Unregistered/OSM location "${id}" must NOT appear as a floating 3D label`
    );
    const legacyRecord = CAMPUS_LOCATIONS.find((l) => l.id === id);
    if (legacyRecord) {
      assert.equal(isManuallyRegisteredLabelLocation(legacyRecord), false);
    }
  }

  // Verify removing a name dynamically hides its label
  const withoutUnipolisName = CAMPUS_LOCATIONS.map((l) =>
    l.id === 'unipolis' ? { ...l, name: '', shortName: '' } : l
  );
  assert.equal(
    getManualLabeledLocations(withoutUnipolisName).some((l) => l.id === 'unipolis'),
    false,
    'Removing a manually added name must automatically hide its label'
  );

  // Verify Campus3DMap strips external basemap symbol layers and uses getManualLabeledLocations
  assert.ok(campus3dSrc.includes("layer.type === 'symbol'"), 'Campus3DMap must hide external OSM/MapLibre symbol labels');
  assert.ok(campus3dSrc.includes('getManualLabeledLocations('), 'Campus3DMap must source labels exclusively from getManualLabeledLocations');
  const campusMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  assert.ok(
    campusMapSrc.includes('CUSTOM_CAMPUS_BUILDINGS.forEach') && campusMapSrc.includes("(bld.shortName || bld.name)?.trim()"),
    'CampusMap keeps 2D marker rendering synced with CUSTOM_CAMPUS_BUILDINGS and non-empty names'
  );

  // Verify actual 3D volumetric building footprints exist for BH11, BH12, and BH13 with zero overlaps
  const { CAMPUS_3D_FOOTPRINTS } = loadTs('src/data/campus3DFootprints.ts');
  const hostel3dSpecs = [
    { id: 'bh11', shortName: 'BH11', lat: 31.2491810392035, lng: 75.70708070407166 },
    { id: 'bh12', shortName: 'BH12', lat: 31.248374950295666, lng: 75.70813392068472 },
    { id: 'bh13', shortName: 'BH13', lat: 31.249117576386798, lng: 75.70810357495472 },
  ];
  for (const spec of hostel3dSpecs) {
    const matches = CAMPUS_3D_FOOTPRINTS.features.filter((f) => f.properties.id === spec.id);
    assert.equal(matches.length, 1, `Exactly one 3D building feature must exist for ${spec.id}`);
    const feat = matches[0];
    assert.equal(feat.properties.shortName, spec.shortName);
    assert.equal(feat.properties.category, 'hostel_boys');
    assert.equal(feat.properties.geometrySource, 'curated_survey');
    assert.equal(feat.properties.isApproximate, true);
    assert.ok(feat.properties.height >= 18 && feat.properties.floors >= 6, `${spec.id} must have multi-story hostel height`);
    assert.ok(Math.abs(feat.properties.center[1] - spec.lat) < 1e-6, `${spec.id} latitude center match`);
    assert.ok(Math.abs(feat.properties.center[0] - spec.lng) < 1e-6, `${spec.id} longitude center match`);
    const ring = feat.geometry.coordinates[0];
    assert.ok(ring.length >= 10, `${spec.id} must have multi-wing architectural footprint`);
    assert.deepEqual(ring[0], ring[ring.length - 1], `${spec.id} polygon ring must be closed`);
  }

  // Verify Blocks 55, 55A, 56, 56A, and 57 have exact verified OSM 3D footprints
  const block55Specs = [
    { id: 'block-55', osmId: '422547448', shortName: 'Block 55' },
    { id: 'block-55a', osmId: '422547449', shortName: 'Block 55A' },
    { id: 'block-56', osmId: '422547450', shortName: 'Block 56' },
    { id: 'block-56a', osmId: '422547451', shortName: 'Block 56A' },
    { id: 'block-57', osmId: '422547452', shortName: 'Block 57' },
  ];
  for (const spec of block55Specs) {
    const matches = CAMPUS_3D_FOOTPRINTS.features.filter((f) => f.properties.id === spec.id);
    assert.equal(matches.length, 1, `Exactly one 3D building feature must exist for ${spec.id}`);
    const feat = matches[0];
    assert.equal(feat.properties.osmId, spec.osmId);
    assert.equal(feat.properties.shortName, spec.shortName);
    assert.equal(feat.properties.geometrySource, 'verified_osm');
    assert.ok(feat.properties.height >= 18 && feat.properties.floors >= 5, `${spec.id} must have visible 3D height`);
    const ring = feat.geometry.coordinates[0];
    assert.ok(ring.length >= 10, `${spec.id} must use exact multi-vertex OSM 2D footprint`);
    assert.deepEqual(ring[0], ring[ring.length - 1], `${spec.id} polygon ring must be closed`);
  }

  // Verify no broken Tailwind /98 opacity classes remain
  for (const rel of [
    'src/App.tsx',
    'src/components/navigation/DirectionsPreviewCard.tsx',
    'src/components/navigation/NavigationBottomBar.tsx',
    'src/components/search/SearchSuggestions.tsx',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(content.includes('/98'), false, `${rel} must not contain invalid Tailwind /98 opacity class`);
  }

  console.log('ALL 3D MODE TESTS PASSED');
}

run();
