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
  console.log('=== Testing Google Maps-Style Destination Focus Mode ===');

  const { deriveDestinationFocusState, setMapLayerVisibilitySafe } = loadTs(
    'src/utils/destinationFocusMode.ts'
  );

  const uniMall = { id: 'unimall', name: 'UniMall' };
  const block34 = { id: 'block-34', name: 'Block 34' };
  const mockRouteUniMall = { destination: uniMall, status: 'available', pathCoordinates: [] };

  // 1. Default normal campus mode
  const normal = deriveDestinationFocusState({
    selectedLocation: null,
    previewDestination: null,
    activeRoute: null,
    isPreviewing: false,
    isNavigating: false,
    showRouteAlternatives: false,
    routeOptionsCount: 0,
  });
  assert.strictEqual(normal.isActive, false);
  assert.strictEqual(normal.destination, null);
  assert.strictEqual(normal.showAlternativeRoutes, false);

  // 2. Immediately active when UniMall is selected
  const selectedFocus = deriveDestinationFocusState({
    selectedLocation: uniMall,
    previewDestination: null,
    activeRoute: null,
    isPreviewing: false,
    isNavigating: false,
    showRouteAlternatives: false,
    routeOptionsCount: 0,
  });
  assert.strictEqual(selectedFocus.isActive, true);
  assert.strictEqual(selectedFocus.destinationId, 'unimall');
  assert.strictEqual(selectedFocus.showAlternativeRoutes, false);

  // 3. Switch destination to another block seamlessly
  const switchedFocus = deriveDestinationFocusState({
    selectedLocation: block34,
    previewDestination: null,
    activeRoute: null,
    isPreviewing: false,
    isNavigating: false,
    showRouteAlternatives: false,
    routeOptionsCount: 0,
  });
  assert.strictEqual(switchedFocus.isActive, true);
  assert.strictEqual(switchedFocus.destinationId, 'block-34');

  // 4. Route preview hides alternative lines by default unless route picker is explicitly open
  const previewCollapsed = deriveDestinationFocusState({
    selectedLocation: null,
    previewDestination: uniMall,
    activeRoute: mockRouteUniMall,
    isPreviewing: true,
    isNavigating: false,
    showRouteAlternatives: false,
    routeOptionsCount: 3,
  });
  assert.strictEqual(previewCollapsed.isActive, true);
  assert.strictEqual(previewCollapsed.destinationId, 'unimall');
  assert.strictEqual(previewCollapsed.showAlternativeRoutes, false);

  const previewOpen = deriveDestinationFocusState({
    selectedLocation: null,
    previewDestination: uniMall,
    activeRoute: mockRouteUniMall,
    isPreviewing: true,
    isNavigating: false,
    showRouteAlternatives: true,
    routeOptionsCount: 3,
  });
  assert.strictEqual(previewOpen.isActive, true);
  assert.strictEqual(previewOpen.showAlternativeRoutes, true);

  // 5. Active navigation suppresses alternative route lines
  const activeNav = deriveDestinationFocusState({
    selectedLocation: null,
    previewDestination: null,
    activeRoute: mockRouteUniMall,
    isPreviewing: false,
    isNavigating: true,
    showRouteAlternatives: true,
    routeOptionsCount: 3,
  });
  assert.strictEqual(activeNav.isActive, true);
  assert.strictEqual(activeNav.destinationId, 'unimall');
  assert.strictEqual(activeNav.showAlternativeRoutes, false);

  // 6. Cancel / clear / finish restores full normal mode
  const restored = deriveDestinationFocusState({
    selectedLocation: null,
    previewDestination: null,
    activeRoute: null,
    isPreviewing: false,
    isNavigating: false,
    showRouteAlternatives: false,
    routeOptionsCount: 0,
  });
  assert.strictEqual(restored.isActive, false);
  assert.strictEqual(restored.destination, null);
  assert.strictEqual(restored.showAlternativeRoutes, false);

  // 7. Layer visibility helper preserves existing layers without redundant updates
  const layoutState = { 'campus-highways-walkways': 'visible' };
  let setCalls = 0;
  const mockMap = {
    getLayer: (id) => Boolean(layoutState[id]),
    getLayoutProperty: (id) => layoutState[id],
    setLayoutProperty: (id, _prop, val) => {
      setCalls++;
      layoutState[id] = val;
    },
  };
  setMapLayerVisibilitySafe(mockMap, 'campus-highways-walkways', false);
  assert.strictEqual(layoutState['campus-highways-walkways'], 'none');
  setMapLayerVisibilitySafe(mockMap, 'campus-highways-walkways', false);
  assert.strictEqual(setCalls, 1, 'Should not issue redundant setLayoutProperty calls');
  setMapLayerVisibilitySafe(mockMap, 'campus-highways-walkways', true);
  assert.strictEqual(layoutState['campus-highways-walkways'], 'visible');

  // 8. Verify integration across App, SearchBar, DirectionsPreviewCard, 2D/Sat CampusMap, and Campus3DMap
  const appSrc = read('src/App.tsx');
  const map2dSrc = read('src/components/map/CampusMap.tsx');
  const map3dSrc = read('src/components/map/Campus3DMap.tsx');
  const searchSrc = read('src/components/search/SearchBar.tsx');
  const cardSrc = read('src/components/navigation/DirectionsPreviewCard.tsx');

  assert.ok(appSrc.includes('deriveDestinationFocusState'), 'App must derive centralized Destination Focus state');
  assert.ok(appSrc.includes('isDestinationFocused={destinationFocus.isActive}'), 'App must pass focus state to 2D/Sat/3D maps');
  assert.ok(searchSrc.includes('onClearSelection'), 'Clearing SearchBar must clear selected destination');
  assert.ok(cardSrc.includes('onToggleRouteAlternatives'), 'DirectionsPreviewCard must coordinate route alternatives open/close');

  assert.ok(
    map2dSrc.includes("setMapLayerVisibilitySafe(map, 'campus-highways-walkways', !isFocusActive)") &&
      map2dSrc.includes("setMapLayerVisibilitySafe(map, 'campus-buildings-labels', !isFocusActive)") &&
      map2dSrc.includes("setMapLayerVisibilitySafe(map, 'campus-boundary-outline', !isFocusActive)") &&
      map2dSrc.includes('Boolean(showAlternativeRoutes)'),
    'CampusMap (2D & Satellite) must centrally toggle footpaths, building labels, boundaries, and alternative routes'
  );
  assert.ok(
    map3dSrc.includes("setMapLayerVisibilitySafe(map, 'campus-highways-walkways-3d', !isFocusActive)") &&
      map3dSrc.includes("setMapLayerVisibilitySafe(map, 'campus-boundary-outline-3d', !isFocusActive)") &&
      map3dSrc.includes('Boolean(showAlternativeRoutes)'),
    'Campus3DMap must centrally toggle 3D footpaths, boundary annotations, and alternative routes'
  );

  console.log('ALL DESTINATION FOCUS MODE TESTS PASSED!');
}

run();
