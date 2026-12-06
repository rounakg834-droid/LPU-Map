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
  console.log('Running Robo Park LPU 3D Sculpture, Marker, Search & Routing Verification...');

  global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

  const ROBO_LAT = 31.253498454713018;
  const ROBO_LNG = 75.7033418933945;

  // 1. Verify exact location registration
  const { CUSTOM_CAMPUS_BUILDINGS, getManualLabeledLocations } = loadTs('src/data/customCampusBuildings.ts');
  const { CAMPUS_LOCATIONS } = loadTs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS },
  });

  const roboPark = CAMPUS_LOCATIONS.find((l) => l.id === 'robo-park');
  assert.ok(roboPark, 'Robo Park LPU must be registered in CAMPUS_LOCATIONS');
  assert.equal(roboPark.name, 'Robo Park LPU');
  assert.equal(roboPark.shortName, 'Robo Park LPU');
  assert.equal(roboPark.coordinates.lat, ROBO_LAT);
  assert.equal(roboPark.coordinates.lng, ROBO_LNG);

  // 2. Verify procedural lightweight 3D WebGL robot mesh
  const { buildRetroRobotMesh, ROBO_PARK_3D_LAYER_ID } = loadTs('src/utils/roboPark3DLayer.ts', {
    'maplibre-gl': { MercatorCoordinate: { fromLngLat: () => ({ x: 0, y: 0, z: 0, meterInMercatorCoordinateUnits: () => 1e-7 }) } },
  });

  const mesh = buildRetroRobotMesh();
  assert.ok(mesh.vertexCount > 600 && mesh.vertexCount < 20000, `Mesh vertex count should be lightweight & detailed (got ${mesh.vertexCount})`);
  assert.equal(mesh.positions.length, mesh.vertexCount * 3);
  assert.equal(mesh.normals.length, mesh.vertexCount * 3);
  assert.equal(mesh.colors.length, mesh.vertexCount * 3);
  assert.equal(mesh.meta.length, mesh.vertexCount * 2);

  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxRadiusXY = 0;
  let hasAnimatedHead = false;
  let hasGlowingFace = false;

  for (let i = 0; i < mesh.vertexCount; i++) {
    const x = mesh.positions[i * 3];
    const y = mesh.positions[i * 3 + 1];
    const z = mesh.positions[i * 3 + 2];
    const nx = mesh.normals[i * 3];
    const ny = mesh.normals[i * 3 + 1];
    const nz = mesh.normals[i * 3 + 2];
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z));
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 0.05, 'Vertex normals must be unit-length');
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    maxRadiusXY = Math.max(maxRadiusXY, Math.hypot(x, y));
    if (mesh.meta[i * 2] > 0.5) hasAnimatedHead = true;
    if (mesh.meta[i * 2 + 1] > 0.5) hasGlowingFace = true;
  }

  assert.equal(minZ, 0, 'Statue pedestal must sit flush on Z = 0 ground');
  assert.ok(maxZ >= 1.0, 'Robot statue + antennae must stand full vertical height');
  assert.ok(maxRadiusXY <= 0.5, 'Footprint radius stays compact within plaza');
  assert.ok(hasAnimatedHead, 'Mesh must support animated head group');
  assert.ok(hasGlowingFace, 'Mesh must include glowing eyes/smile/core highlights');

  // 3. Verify Search ranking
  const { SearchService } = loadTs('src/services/searchService.ts', {
    '../data/locations': { CAMPUS_LOCATIONS },
    '../data/customCampusBuildings': { getManualLabeledLocations },
    '../data/classrooms': { searchClassrooms: () => [], resolveClassroom: () => null },
    './locationCorrectionService': {
      locationCorrectionService: {
        applyCorrectionsToLocations: (locs) => locs,
        subscribe: () => () => {},
      },
    },
  });
  const searchService = new SearchService(CAMPUS_LOCATIONS);
  assert.equal(searchService.search('Robo Park LPU')[0]?.id, 'robo-park');
  assert.equal(searchService.search('Robo Park')[0]?.id, 'robo-park');
  assert.equal(searchService.search('robot')[0]?.id, 'robo-park');

  // 4. Verify connected walking & cycling routing to Robo Park LPU
  const { CAMPUS_ROAD_NETWORK } = loadTs('src/data/campusRoadNetwork.ts');
  const { roadNetworkService } = loadTs('src/services/roadNetworkService.ts', {
    '../data/campusRoadNetwork': { CAMPUS_ROAD_NETWORK },
    './authService': { authService: { getSession: () => null } },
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
    './valhallaService': { valhallaService: { calculateRoute: async () => ({ status: 'PROXY_UNAVAILABLE' }) } },
  });

  const router = new RoutingService();
  const origin = { lat: 31.2523, lng: 75.7022 };
  const walkPlan = await router.calculateRoute(origin, roboPark, 'walking', 'campus');
  assert.equal(walkPlan.status, 'available');
  assert.equal(routeQualityService.validateRouteGeometry(walkPlan).isValid, true);
  const bikePlan = await router.calculateRoute(origin, roboPark, 'bike', 'campus');
  assert.equal(bikePlan.status, 'available');
  assert.equal(routeQualityService.validateRouteGeometry(bikePlan).isValid, true);

  // 5. Verify 2D, 3D, and App 2D/3D toggle wiring
  const campusMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  const campus3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');

  assert.ok(campusMapSrc.includes("loc.id === 'robo-park'") && campusMapSrc.includes("label = 'Robo Park LPU'"));
  assert.ok(campus3dSrc.includes('createRoboPark3DLayer') && campus3dSrc.includes('ROBO_PARK_3D_LAYER_ID'));
  assert.ok(!appSrc.includes('GoogleCampusMap'), 'Google map mode must remain removed from App.tsx');
  assert.ok(appSrc.includes('isWebGLSupported') && appSrc.includes('is3DDisabled={!is3DAvailable}'));

  assert.equal(ROBO_PARK_3D_LAYER_ID, 'robo-park-3d-sculpture');
  console.log(`ALL ROBO PARK 3D TESTS PASSED (mesh vertices: ${mesh.vertexCount})`);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
