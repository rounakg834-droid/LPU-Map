const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadTs(relPath) {
  const fullPath = path.join(ROOT, relPath);
  const raw = fs.readFileSync(fullPath, 'utf8');
  const compiled = ts.transpileModule(raw, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', compiled.outputText);
  fn(() => ({}), mod, mod.exports);
  return mod.exports;
}

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function run() {
  console.log('=== Testing Embedded 360° Virtual Tour Prototype ===');

  const {
    CAMPUS_PANORAMAS,
    getVerifiedPanoramaForLocation,
    getPanoramaAvailabilityStatus,
  } = loadTs('src/data/campusPanoramas.ts');

  // 1. Registry contains verified prototype location with real https embed URL
  assert(Array.isArray(CAMPUS_PANORAMAS) && CAMPUS_PANORAMAS.length >= 1, 'Expected at least 1 verified campus panorama');
  const mainGatePano = getVerifiedPanoramaForLocation('lpu-main-gate');
  assert(mainGatePano !== null, 'Expected lpu-main-gate to resolve a verified panorama');
  assert.strictEqual(mainGatePano.embedUrl, 'https://iviewd.com/lpu2/');
  assert.strictEqual(mainGatePano.embedMethod, 'official-iframe');
  assert.strictEqual(mainGatePano.isVerifiedAvailable, true);
  assert.strictEqual(mainGatePano.supportsDrag, true);
  assert.strictEqual(mainGatePano.supportsZoom, true);

  // 2. Locations without verified tours must honestly report unavailable (never fake URLs)
  assert.strictEqual(getVerifiedPanoramaForLocation('unimall'), null, 'UniMall should not fabricate an unverified panorama URL');
  assert.strictEqual(getVerifiedPanoramaForLocation('block-34'), null);
  assert.strictEqual(getVerifiedPanoramaForLocation(null), null);

  const unavailableStatus = getPanoramaAvailabilityStatus('unimall');
  assert.strictEqual(unavailableStatus.available, false);
  assert.strictEqual(unavailableStatus.spec, null);
  assert(unavailableStatus.message.toLowerCase().includes('not yet available'));

  const availableStatus = getPanoramaAvailabilityStatus('lpu-main-gate');
  assert.strictEqual(availableStatus.available, true);
  assert.strictEqual(availableStatus.spec.locationId, 'lpu-main-gate');

  // 3. PlaceDetailsSheet conditional rendering contracts
  const sheetSrc = read('src/components/sheet/PlaceDetailsSheet.tsx');
  assert(sheetSrc.includes('getVerifiedPanoramaForLocation'), 'PlaceDetailsSheet should consult campusPanoramas registry');
  assert(sheetSrc.includes('open-360-view-btn'), 'PlaceDetailsSheet should render open-360-view-btn testid when available');
  assert(sheetSrc.includes('verifiedPanorama && onOpen360View'), '360° View button must only render when verified panorama exists');
  assert(sheetSrc.includes('no-360-tour-notice'), 'PlaceDetailsSheet must clearly show unavailable state when no 360° tour exists');

  // 4. PanoramaViewerModal contracts: iframe handling, loading/error states, Escape/Close button, attribution
  const modalSrc = read('src/components/media/PanoramaViewerModal.tsx');
  assert(modalSrc.includes('panorama-viewer-modal'), 'PanoramaViewerModal root testid missing');
  assert(modalSrc.includes('close-360-view-btn'), 'PanoramaViewerModal close button testid missing');
  assert(modalSrc.includes('panorama-iframe'), 'PanoramaViewerModal iframe missing');
  assert(modalSrc.includes('panorama-loading'), 'PanoramaViewerModal loading overlay missing');
  assert(modalSrc.includes('panorama-error'), 'PanoramaViewerModal error fallback missing');
  assert(modalSrc.includes('panorama-unavailable'), 'PanoramaViewerModal unavailable fallback missing');
  assert(modalSrc.includes("event.key === 'Escape'"), 'PanoramaViewerModal must close on Escape');

  // 5. App integration preserves underlying map and selection state without clearing map
  const appSrc = read('src/App.tsx');
  assert(appSrc.includes('panoramaLocation'), 'App.tsx must hold panoramaLocation overlay state');
  assert(appSrc.includes('<PanoramaViewerModal'), 'App.tsx must mount PanoramaViewerModal above the map');
  assert(appSrc.includes('onOpen360View={(loc) => setPanoramaLocation(loc)}'), 'App.tsx must wire onOpen360View to PlaceDetailsSheet');
  assert(appSrc.includes('isOpen={Boolean(panoramaLocation) && !isNavigating}'), '360° viewer must never interfere with active navigation');

  console.log('✓ All 360° Virtual Tour integration tests passed!');
}

run();
