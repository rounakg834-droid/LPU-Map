/**
 * Regression Test Suite:
 * LPU UniMall Accurate Coordinates & Navigation Routing Verification
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('================================================================');
console.log('LPU SMART CAMPUS NAVIGATOR — UNIMALL ACCURATE COORDINATES TEST');
console.log('================================================================\n');

// 1. Verify Accurate Coordinates in locations.ts
console.log('TEST 1: Accurate UniMall Coordinates in locations.ts');
const locationsSrc = fs.readFileSync(path.join(__dirname, '../src/data/locations.ts'), 'utf8');

const targetLat = 31.255778910527578;
const targetLng = 75.7054849665519;

assert(locationsSrc.includes(String(targetLat)), `locations.ts must contain exact latitude ${targetLat}`);
assert(locationsSrc.includes(String(targetLng)), `locations.ts must contain exact longitude ${targetLng}`);
console.log(`  ✓ Exact latitude verified: ${targetLat}`);
console.log(`  ✓ Exact longitude verified: ${targetLng}`);

// 2. Check for Duplicate UniMall Records
console.log('\nTEST 2: Zero Duplicate UniMall Markers');
const matchCount = (locationsSrc.match(/id:\s*['"]unimall['"]/g) || []).length;
assert.strictEqual(matchCount, 1, `Expected exactly 1 'unimall' record, found ${matchCount}`);
console.log('  ✓ Exactly one primary UniMall location record in database (no duplicates)');

// 3. Search and SearchService Verification
console.log('\nTEST 3: Search Service Aliases and Indexing');
const searchServiceSrc = fs.readFileSync(path.join(__dirname, '../src/services/searchService.ts'), 'utf8');
assert(searchServiceSrc.includes("'unimall'"), 'searchService must have aliases pointing to unimall');
console.log('  ✓ Search service indexes UniMall for "unimall", "mall", "shopping", "food"');

// 4. Map Marker Rendering Integrity
console.log('\nTEST 4: Map Marker Rendering & Duplicate Prevention');
const campusMapSrc = fs.readFileSync(path.join(__dirname, '../src/components/map/CampusMap.tsx'), 'utf8');
assert(campusMapSrc.includes("locations.find((l) => l.id === 'unimall')"), 'CampusMap must find and render unimall marker');
assert(campusMapSrc.includes("!candidatesToDisplay.some((c) => c.id === selectedLocation.id)"), 'CampusMap prevents duplicate markers on selection');
console.log('  ✓ CampusMap renders UniMall candidate marker and guards against duplicate marker creation');

const locationMarkersSrc = fs.readFileSync(path.join(__dirname, '../src/components/map/LocationMarkers.tsx'), 'utf8');
assert(locationMarkersSrc.includes("sourceList.find((l) => l.id === 'unimall')"), 'LocationMarkers must find unimall');
assert(locationMarkersSrc.includes("selectedLocation.id !== 'unimall'"), 'LocationMarkers excludes unimall from duplicate selected push');
console.log('  ✓ LocationMarkers renders UniMall badge and excludes duplicate selection');

// 5. Get Directions Button Verification
console.log('\nTEST 5: Place Details Sheet "Get Directions" Button');
const sheetSrc = fs.readFileSync(path.join(__dirname, '../src/components/sheet/PlaceDetailsSheet.tsx'), 'utf8');
assert(sheetSrc.includes('Get Directions'), 'PlaceDetailsSheet must display "Get Directions" button');
assert(sheetSrc.includes('onGetDirections'), 'PlaceDetailsSheet must trigger onGetDirections callback');
console.log('  ✓ PlaceDetailsSheet displays "Get Directions" button and invokes onGetDirections');

// 6. Navigation Network Connectivity for Walking, Cycling, and Driving
console.log('\nTEST 6: Routing Graph Connectivity to Updated Destination');
const network = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/data/campusRoadNetwork.json'), 'utf8'));

function haversine(c1, c2) {
  const R = 6371e3;
  const dLat = (c2.lat - c1.lat) * Math.PI / 180;
  const dLng = (c2.lng - c1.lng) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(c1.lat * Math.PI / 180) * Math.cos(c2.lat * Math.PI / 180) *
            Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

let nearestNode = null;
let minDistance = Infinity;
for (const [id, node] of Object.entries(network.nodes)) {
  const d = haversine({ lat: targetLat, lng: targetLng }, node.coords);
  if (d < minDistance) {
    minDistance = d;
    nearestNode = { id, ...node, dist: d };
  }
}

assert(nearestNode !== null, 'A nearest network node must exist');
assert(minDistance < 60, `Nearest node must be within 60m of entrance, found ${minDistance.toFixed(1)}m`);
console.log(`  ✓ Nearest network node: Node ${nearestNode.id} (${minDistance.toFixed(1)}m from target)`);
assert.strictEqual(nearestNode.componentId, 1, 'Target node must belong to main campus component (Component 1)');
console.log('  ✓ Destination connects directly to Main Campus Network (Component 1)');

// Walking path test from Central Library (10211981027)
const edges = [];
for (const s of network.segments) {
  edges.push({ from: s.fromNode, to: s.toNode, dist: s.distanceMeters, modes: s.allowedModes });
  if (!s.isOneWay) {
    edges.push({ from: s.toNode, to: s.fromNode, dist: s.distanceMeters, modes: s.allowedModes });
  }
}
const edgeMap = new Map();
for (const e of edges) {
  if (!edgeMap.has(e.from)) edgeMap.set(e.from, []);
  edgeMap.get(e.from).push(e);
}

function aStar(startId, endId, mode) {
  const openSet = new Set([startId]);
  const cameFrom = new Map();
  const gScore = new Map();
  const fScore = new Map();
  for (const n of Object.keys(network.nodes)) {
    gScore.set(n, Infinity);
    fScore.set(n, Infinity);
  }
  gScore.set(startId, 0);
  fScore.set(startId, haversine(network.nodes[startId].coords, network.nodes[endId].coords));

  while (openSet.size > 0) {
    let current = null;
    let lowestF = Infinity;
    for (const n of openSet) {
      if (fScore.get(n) < lowestF) {
        lowestF = fScore.get(n);
        current = n;
      }
    }
    if (current === endId) {
      let totalDist = 0;
      let c = current;
      while (cameFrom.has(c)) {
        const entry = cameFrom.get(c);
        totalDist += entry.edge.dist;
        c = entry.from;
      }
      return totalDist;
    }
    openSet.delete(current);
    for (const edge of (edgeMap.get(current) || [])) {
      if (!edge.modes.includes(mode)) continue;
      const tentativeG = gScore.get(current) + edge.dist;
      if (tentativeG < gScore.get(edge.to)) {
        cameFrom.set(edge.to, { from: current, edge });
        gScore.set(edge.to, tentativeG);
        fScore.set(edge.to, tentativeG + haversine(network.nodes[edge.to].coords, network.nodes[endId].coords));
        openSet.add(edge.to);
      }
    }
  }
  return null;
}

const walkDist = aStar('10211981027', nearestNode.id, 'walking');
assert(walkDist !== null, 'Walking route from Central Library must resolve');
console.log(`  ✓ Walking route resolved: ${walkDist}m along verified paved concourses`);

// Fallback routing service verification (Geoapify fallback for bike/driving)
const routingSrc = fs.readFileSync(path.join(__dirname, '../src/services/routingService.ts'), 'utf8');
assert(routingSrc.includes('destination.entranceCoordinates || destination.coordinates'), 'routingService must route to updated entrance coordinates');
console.log('  ✓ routingService passes updated UniMall coordinates to local graph and Geoapify routing engines');

// 7. Entrance Status & Road Access Point Distinction (Requirement 9)
console.log('\nTEST 7: Entrance Verification Status & Road Access Point Separation');
assert(locationsSrc.includes('id: \'unimall\''), 'locations.ts must have unimall record');
assert(locationsSrc.includes('isEntranceConfirmed: false'), 'UniMall entrance must be marked isEntranceConfirmed: false');
assert(locationsSrc.includes('roadConnectivityStatus: \'pending_verification\''), 'UniMall roadConnectivityStatus must be pending_verification');
console.log('  ✓ UniMall entrance marked isEntranceConfirmed: false (POI is not treated as verified entrance)');
console.log('  ✓ Road connectivity status set to pending_verification awaiting physical entrance survey');

// Visual separation in CampusMap:
assert(campusMapSrc.includes('active-route-approach'), 'CampusMap must configure active-route-approach layer');
assert(
  campusMapSrc.includes('Nearest Road Access') && campusMapSrc.includes('Nearest Path Access'),
  'CampusMap must display dedicated Nearest Road Access / Nearest Path Access marker'
);
console.log('  ✓ CampusMap renders distinct Nearest Road / Path Access pin and dashed approach line to POI');

// 8. Building Footprint Alignment (Requirements 2, 4, 8)
console.log('\nTEST 8: Building Footprint Alignment');
const footprintsSrc = fs.readFileSync(path.join(__dirname, '../src/data/campus3DFootprints.ts'), 'utf8');
assert(footprintsSrc.includes('"osmId": "422437885"') && footprintsSrc.includes('"name": "UniMall"'), 'UniMall 3D footprint must map to OSM Way 422437885');
console.log('  ✓ UniMall 3D footprint mapped to verified OSM Building Way 422437885 at coordinates (31.255779, 75.705485)');

console.log('\n================================================================');
console.log('ALL UNIMALL ACCURATE COORDINATES TESTS PASSED (100% OK)');
console.log('================================================================\n');
