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

function pointInPolygon(pt, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    const intersect =
      yi > pt[1] !== yj > pt[1] &&
      pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function ccw(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentsIntersect(a1, a2, b1, b2) {
  const c1 = ccw(a1, a2, b1);
  const c2 = ccw(a1, a2, b2);
  const c3 = ccw(b1, b2, a1);
  const c4 = ccw(b1, b2, a2);
  return (
    ((c1 > 0 && c2 < 0) || (c1 < 0 && c2 > 0)) &&
    ((c3 > 0 && c4 < 0) || (c3 < 0 && c4 > 0))
  );
}

async function run() {
  console.log('Running Walkway Building Clearance & Routing Collision Tests...');

  const rawHighways = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/osm_highways.geojson.json'), 'utf8'));
  const buildings = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/osm_buildings.geojson.json'), 'utf8'));
  const { CAMPUS_3D_FOOTPRINTS } = loadTs('src/data/campus3DFootprints.ts');
  const { getBuildingSafeDisplayHighwaysGeoJson } = loadTs('src/utils/walkwayBuildingClearance.ts');

  const displayHighways = getBuildingSafeDisplayHighwaysGeoJson(rawHighways, buildings);
  const pedestrianTypes = new Set(['footway', 'pedestrian', 'path', 'living_street']);

  // 1. Verify ZERO pedestrian display segments cross any 2D OSM building or 3D footprint
  const allBuildingPolys = [...buildings.features, ...CAMPUS_3D_FOOTPRINTS.features];
  let collisions = 0;

  for (const feat of displayHighways.features) {
    if (!pedestrianTypes.has(String(feat?.properties?.highway || '').toLowerCase())) continue;
    const coords = feat.geometry.coordinates;
    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i];
      const b = coords[i + 1];
      const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      for (const poly of allBuildingPolys) {
        const ring = poly.geometry?.coordinates?.[0];
        if (!ring || ring.length < 3) continue;
        if (pointInPolygon(a, ring) || pointInPolygon(b, ring) || pointInPolygon(mid, ring)) {
          collisions++;
        }
        for (let k = 0; k < ring.length - 1; k++) {
          if (segmentsIntersect(a, b, ring[k], ring[k + 1])) {
            collisions++;
          }
        }
      }
    }
  }
  assert.equal(collisions, 0, `Expected 0 displayed pedestrian-building overlaps, found ${collisions}`);

  // 2. Verify invalid rooftop crossings are suppressed while open plaza portion of 1550425055 & roads stay intact
  const displayedWayIds = new Set(displayHighways.features.map((f) => String(f?.properties?.osmId || '')));
  for (const blocked of ['1566901470', '1566901471', '1566901472', '1566901473', '1552759658', '1552759659', '1566888541']) {
    assert.equal(displayedWayIds.has(blocked), false, `Building-crossing footway ${blocked} must not render over rooftops`);
  }
  const openPlaza1550425055 = displayHighways.features.filter((f) => f?.properties?.osmId === '1550425055');
  assert.equal(openPlaza1550425055.length, 1, 'Open outdoor plaza portion of Way 1550425055 must remain visible');
  assert.ok(
    openPlaza1550425055[0].geometry.coordinates.every((pt) => pt[1] >= 31.2529),
    'Way 1550425055 display coordinates must stop north of Block 25-29 roof edge'
  );

  // 3. Verify Sports Complex (422737297) perimeter walkways maintain northern roof parapet clearance
  const sportsNorth = displayHighways.features.filter(
    (f) => f?.properties?.osmId === '1566888550' || f?.properties?.osmId === '1550425051'
  );
  assert.ok(sportsNorth.length >= 2, 'Sports Complex perimeter walkways preserved outside building');
  const way1566888550 = displayHighways.features.find((f) => f?.properties?.osmId === '1566888550');
  assert.ok(
    way1566888550.geometry.coordinates.every((pt) => pt[1] >= 31.25138),
    'Sports Complex northern walkway must clear the northern solar roof parapet'
  );

  // 4. Verify wiring in services, maps, and routeQualityService
  const osmSvcSrc = fs.readFileSync(path.join(ROOT, 'src/services/osmBuildingsService.ts'), 'utf8');
  const map2dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  const map3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');
  const rqSrc = fs.readFileSync(path.join(ROOT, 'src/services/routeQualityService.ts'), 'utf8');
  const rsSrc = fs.readFileSync(path.join(ROOT, 'src/services/routingService.ts'), 'utf8');

  assert.ok(osmSvcSrc.includes('getDisplayHighwaysGeoJson'));
  assert.ok(map2dSrc.includes('getDisplayHighwaysGeoJson'));
  assert.ok(map3dSrc.includes('getDisplayHighwaysGeoJson'));
  assert.ok(rqSrc.includes('layerNum > 0'), 'routeQualityService checks ground and layer=-1 buildings while allowing layer>0 skybridges');
  assert.ok(
    rsSrc.includes('if (edge.buildingCollision?.collides) {\n          continue;'),
    'routingService skips colliding edges strictly'
  );

  console.log('ALL WALKWAY BUILDING CLEARANCE & COLLISION TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
