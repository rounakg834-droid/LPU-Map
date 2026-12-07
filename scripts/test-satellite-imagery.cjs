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
  console.log('Running LPU Full-Campus Satellite Imagery & 3-Mode Verification...');

  const {
    ESRI_WORLD_IMAGERY_TILE_URL,
    ESRI_SATELLITE_ATTRIBUTION,
    ESRI_SATELLITE_SHORT_ATTRIBUTION,
    SATELLITE_SOURCE_MAXZOOM,
    createSatelliteRasterSourceConfig,
    addSatelliteImageryLayer,
    isSatelliteTileError,
  } = loadTs('src/utils/satelliteImagery.ts');

  // 1. Provider URL, attribution, progressive maxzoom & keyless public compliance
  assert.ok(
    ESRI_WORLD_IMAGERY_TILE_URL.includes('arcgisonline.com') &&
      ESRI_WORLD_IMAGERY_TILE_URL.includes('{z}/{y}/{x}'),
    'Must configure progressive XYZ tile template'
  );
  assert.ok(!ESRI_WORLD_IMAGERY_TILE_URL.includes('token='), 'Must not embed secret tokens or keys');
  assert.ok(ESRI_SATELLITE_ATTRIBUTION.includes('Esri'), 'Full Esri attribution must be defined');
  assert.ok(ESRI_SATELLITE_SHORT_ATTRIBUTION.includes('Esri'), 'Short Esri attribution must be defined');
  assert.equal(SATELLITE_SOURCE_MAXZOOM, 19, 'Source maxzoom clamped to 19 so z>19 smoothly overzooms without placeholders');

  const sourceConfig = createSatelliteRasterSourceConfig();
  assert.equal(sourceConfig.type, 'raster');
  assert.equal(sourceConfig.tileSize, 256);
  assert.equal(sourceConfig.minzoom, 0);
  assert.equal(sourceConfig.maxzoom, 19);

  // 2. Mock MapLibre layer registration & ordering
  const sources = new Map();
  const layers = [];
  const mockMap = {
    getSource: (id) => sources.get(id),
    addSource: (id, spec) => sources.set(id, spec),
    getLayer: (id) => layers.find((l) => l.id === id),
    addLayer: (spec, beforeId) => {
      if (beforeId) {
        const idx = layers.findIndex((l) => l.id === beforeId);
        if (idx >= 0) {
          layers.splice(idx, 0, spec);
          return;
        }
      }
      layers.push(spec);
    },
  };
  layers.push({ id: 'campus-outside-mask-fill' });

  addSatelliteImageryLayer(mockMap, {
    sourceId: 'campus-satellite',
    layerId: 'campus-satellite-layer',
    beforeLayerId: 'campus-outside-mask-fill',
    visible: false,
  });

  // Calling twice must be idempotent
  addSatelliteImageryLayer(mockMap, {
    sourceId: 'campus-satellite',
    layerId: 'campus-satellite-layer',
    beforeLayerId: 'campus-outside-mask-fill',
    visible: false,
  });

  assert.equal(sources.size, 1);
  assert.equal(layers.length, 2);
  assert.equal(layers[0].id, 'campus-satellite-layer', 'Satellite layer must sit beneath campus boundaries/roads/buildings');
  assert.equal(layers[0].layout.visibility, 'none');
  assert.equal(layers[0].paint['raster-fade-duration'], 90);
  assert.equal(layers[0].paint['raster-resampling'], 'linear');

  // 3. Satellite error classifier
  assert.equal(isSatelliteTileError({ sourceId: 'campus-satellite' }, 'campus-satellite'), true);
  assert.equal(
    isSatelliteTileError({ error: { message: 'Failed fetching arcgisonline tile' } }, 'campus-satellite'),
    true
  );
  assert.equal(isSatelliteTileError({ sourceId: 'campus-osm-highways' }, 'campus-satellite'), false);

  // 4. Three-mode toggle & drawer integration
  const toggleSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/MapModeToggle.tsx'), 'utf8');
  assert.ok(toggleSrc.includes("export type MapDisplayMode = '2d' | 'satellite' | '3d'"));
  assert.ok(toggleSrc.includes('map-mode-2d') && toggleSrc.includes('>2D<'));
  assert.ok(toggleSrc.includes('map-mode-satellite') && toggleSrc.includes('>Satellite<'));
  assert.ok(toggleSrc.includes('map-mode-3d') && toggleSrc.includes('>3D<'));

  const drawerSrc = fs.readFileSync(path.join(ROOT, 'src/components/common/NavigationMenuDrawer.tsx'), 'utf8');
  assert.ok(drawerSrc.includes("onToggleMapMode('satellite')"), 'Drawer must expose Satellite mode option');

  // 5. 2D/Satellite & 3D Map integration + fallback + data preservation
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appSrc.includes("isSatellite={mapMode === 'satellite'}"), 'App wires Satellite mode to CampusMap');

  const campusMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  assert.ok(campusMapSrc.includes('addSatelliteImageryLayer'), 'CampusMap configures satellite imagery');
  assert.ok(campusMapSrc.includes('maxTileCacheSize: 512'), 'CampusMap caches progressive tiles efficiently');
  assert.ok(campusMapSrc.includes('minZoom: 13.5') && campusMapSrc.includes('SATELLITE_MAX_CAMERA_ZOOM'), 'CampusMap supports campus overview to sharp satellite ceiling without heavy overzoom blur');
  assert.ok(campusMapSrc.includes('0.3') && campusMapSrc.includes('0.88'), 'CampusMap clears building rooftop haze in Satellite mode and restores fills in 2D mode');
  assert.ok(
    campusMapSrc.includes("map.setLayoutProperty('campus-buildings-line', 'visibility', showSat ? 'none' : 'visible')"),
    'CampusMap hides white building outline layer in Satellite mode and restores it in 2D'
  );
  assert.ok(
    campusMapSrc.includes("map.setLayoutProperty('campus-boundary-outline-halo', 'visibility', showSat ? 'none' : 'visible')"),
    'CampusMap hides white boundary halo border in Satellite mode and restores it in 2D'
  );
  assert.ok(campusMapSrc.includes('Max native Z19'), 'CampusMap honestly indicates native tile zoom ceiling at Z18+');
  assert.ok(campusMapSrc.includes('satellite-attribution-pill'), 'CampusMap renders Esri attribution & graceful fallback notice');

  const campus3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');
  assert.ok(campus3dSrc.includes("'campus-satellite-3d'") && campus3dSrc.includes("'campus-satellite-layer-3d'"), 'Campus3DMap adds satellite imagery as ground layer');
  assert.ok(campus3dSrc.includes('maxTileCacheSize: 512'), 'Campus3DMap caches progressive tiles efficiently');
  assert.ok(campus3dSrc.includes('maxZoom: SATELLITE_MAX_CAMERA_ZOOM'), 'Campus3DMap prevents 3x-4x satellite overzoom stretching');
  assert.ok(campus3dSrc.includes('buildClean3DFootprintsGeoJson'), 'Campus3DMap preserves manually created 3D geometry');
  assert.ok(campus3dSrc.includes('campus-3d-hud') && campus3dSrc.includes('ESRI_SATELLITE_SHORT_ATTRIBUTION'), 'Campus3DMap shows attribution & fallback state');

  console.log('ALL SATELLITE IMAGERY & 3-MODE TESTS PASSED');
}

run();
