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
