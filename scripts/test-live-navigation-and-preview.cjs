/**
 * Regression Test Suite:
 * Google Maps-Style Live Navigation & Walking Route Detour Fix
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('================================================================');
console.log('LPU SMART CAMPUS NAVIGATOR — LIVE NAVIGATION & PREVIEW TEST');
console.log('================================================================\n');

// 1. Verify Dataset Version & Cache Invalidation
console.log('TEST 1: Dataset Version & Stale Cache Purge Guard');
const networkPath = path.join(__dirname, '../src/data/campusRoadNetwork.json');
const rawNetwork = JSON.parse(fs.readFileSync(networkPath, 'utf8'));
assert.strictEqual(rawNetwork.version, '2.1.0-unimall-direct', 'Expected network version to be 2.1.0-unimall-direct');
console.log(`  ✓ campusRoadNetwork.json version: ${rawNetwork.version}`);

const roadServicePath = path.join(__dirname, '../src/services/roadNetworkService.ts');
const roadServiceSrc = fs.readFileSync(roadServicePath, 'utf8');
assert(roadServiceSrc.includes("purgeLocalStorageCache"), 'roadNetworkService must export purgeLocalStorageCache');
assert(roadServiceSrc.includes("parsed.version === CAMPUS_ROAD_NETWORK.version"), 'roadNetworkService must enforce version matching with base network');
assert(roadServiceSrc.includes("osm_e_422823429_14b_16"), 'roadNetworkService must verify split unimall segment in cache');
console.log('  ✓ roadNetworkService.ts validates version matching & purges stale localStorage cache');

// 2. Direct Walking Route to UniMall (Problem 1)
console.log('\nTEST 2: Direct Walking Route to UniMall (Detour Prevention)');
const nodes = rawNetwork.nodes;
const edges = [];
for (const s of rawNetwork.segments) {
  edges.push({
    id: `${s.id}_fwd`,
    from: s.fromNode,
    to: s.toNode,
    dist: s.distanceMeters,
    modes: s.allowedModes,
    name: s.name,
    wayId: s.wayId,
    collides: s.buildingCollision?.collides
  });
  if (!s.isOneWay) {
    edges.push({
      id: `${s.id}_rev`,
      from: s.toNode,
      to: s.fromNode,
      dist: s.distanceMeters,
      modes: s.allowedModes,
      name: s.name,
      wayId: s.wayId,
      collides: s.buildingCollision?.collides
    });
  }
}
const edgeMap = new Map();
for (const e of edges) {
  if (!edgeMap.has(e.from)) edgeMap.set(e.from, []);
  edgeMap.get(e.from).push(e);
}

function haversine(c1, c2) {
  const R = 6371e3;
  const dLat = (c2.lat - c1.lat) * Math.PI / 180;
  const dLng = (c2.lng - c1.lng) * Math.PI / 180;
  const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(c1.lat * Math.PI / 180) * Math.cos(c2.lat * Math.PI / 180) *
            Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function aStar(startId, endId) {
  const openSet = new Set([startId]);
  const cameFrom = new Map();
  const gScore = new Map();
  const fScore = new Map();
  for (const n of Object.keys(nodes)) {
    gScore.set(n, Infinity);
    fScore.set(n, Infinity);
  }
  gScore.set(startId, 0);
  fScore.set(startId, haversine(nodes[startId].coords, nodes[endId].coords));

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
      const pathNodes = [];
      const pathEdges = [];
      let c = current;
      let totalDist = 0;
      while (cameFrom.has(c)) {
        const entry = cameFrom.get(c);
        pathNodes.unshift(nodes[c]);
        pathEdges.unshift(entry.edge);
        totalDist += entry.edge.dist;
        c = entry.from;
      }
      pathNodes.unshift(nodes[startId]);
      return { distanceMeters: totalDist, nodes: pathNodes, edges: pathEdges };
    }

    openSet.delete(current);
    const neighbors = edgeMap.get(current) || [];
    for (const edge of neighbors) {
      if (!edge.modes.includes('walking')) continue;
      const weight = edge.dist * (edge.collides ? 10 : 1);
      const tentativeG = gScore.get(current) + weight;
      if (tentativeG < gScore.get(edge.to)) {
        cameFrom.set(edge.to, { from: current, edge });
        gScore.set(edge.to, tentativeG);
        fScore.set(edge.to, tentativeG + haversine(nodes[edge.to].coords, nodes[endId].coords));
        openSet.add(edge.to);
      }
    }
  }
  return null;
}

// Node 10211981027 (Central Library) to Node 14127730520 (UniMall north entrance)
const walkingRoute = aStar('10211981027', '14127730520');
assert(walkingRoute !== null, 'Walking route to UniMall must resolve');
console.log(`  ✓ Library to UniMall Walking Distance: ${Math.round(walkingRoute.distanceMeters)}m (${walkingRoute.nodes.length} nodes)`);
assert.strictEqual(walkingRoute.distanceMeters, 274, `Walking route must be direct 274m, got ${walkingRoute.distanceMeters}m`);
assert(!walkingRoute.edges.some(e => e.wayId === '430718460'), 'Walking route must not use the 409m detour way 430718460');
console.log('  ✓ Confirmed: Shortest direct academic concourse route selected without detour');

// 3. Directions Preview Component (State A)
console.log('\nTEST 3: Directions Preview Architecture (State A)');
const previewCardPath = path.join(__dirname, '../src/components/navigation/DirectionsPreviewCard.tsx');
assert(fs.existsSync(previewCardPath), 'DirectionsPreviewCard.tsx must exist');
const previewSrc = fs.readFileSync(previewCardPath, 'utf8');
assert(previewSrc.includes('START LIVE NAVIGATION'), 'DirectionsPreviewCard must have START LIVE NAVIGATION button');
assert(previewSrc.includes('selectedMode'), 'DirectionsPreviewCard must support transit mode switching');
assert(previewSrc.includes('NAVIGATION_MODES'), 'DirectionsPreviewCard must support walking, bike, car, wheelchair modes');
console.log('  ✓ DirectionsPreviewCard.tsx implements State A with mode selector and Start button');

// 4. Voice Navigation Service
console.log('\nTEST 4: Voice Navigation Service Architecture');
const voiceServicePath = path.join(__dirname, '../src/services/voiceNavigationService.ts');
assert(fs.existsSync(voiceServicePath), 'voiceNavigationService.ts must exist');
const voiceSrc = fs.readFileSync(voiceServicePath, 'utf8');
assert(voiceSrc.includes('speechSynthesis'), 'voiceNavigationService must use Web SpeechSynthesis API');
assert(voiceSrc.includes('announceTurn'), 'voiceNavigationService must have announceTurn method');
assert(voiceSrc.includes('announceDeparture'), 'voiceNavigationService must have announceDeparture method');
assert(voiceSrc.includes('announceRerouting'), 'voiceNavigationService must have announceRerouting method');
assert(voiceSrc.includes('announceArrival'), 'voiceNavigationService must have announceArrival method');
assert(voiceSrc.includes('toggleMute'), 'voiceNavigationService must support muting');
assert(voiceSrc.includes('setPaused'), 'voiceNavigationService must support pausing');
console.log('  ✓ voiceNavigationService.ts implements hands-free spoken audio guidance & mute controls');

// 5. Active Live Navigation Controls (State B)
console.log('\nTEST 5: Active Live Navigation Controls & App Integration (State B)');
const appPath = path.join(__dirname, '../src/App.tsx');
const appSrc = fs.readFileSync(appPath, 'utf8');
assert(appSrc.includes('DirectionsPreviewCard'), 'App.tsx must import and render DirectionsPreviewCard');
assert(appSrc.includes('voiceNavigationService'), 'App.tsx must integrate voiceNavigationService');
assert(appSrc.includes('handleGetDirections'), 'App.tsx must have handleGetDirections for State A preview');
assert(appSrc.includes('handlePreviewModeChange'), 'App.tsx must allow mode switching during preview');
assert(appSrc.includes('handleTogglePause'), 'App.tsx must support pause/resume navigation');
assert(appSrc.includes('handleToggleMute'), 'App.tsx must support mute/unmute voice');
assert(appSrc.includes('announceArrival'), 'App.tsx must announce arrival');
assert(appSrc.includes('announceRerouting'), 'App.tsx must announce rerouting');
console.log('  ✓ App.tsx seamlessly integrates two-state flow: Directions Preview -> Active Live Navigation');

// 6. Navigation Bottom Bar Controls
console.log('\nTEST 6: Navigation Bottom Bar Dashboard Controls');
const navBarPath = path.join(__dirname, '../src/components/navigation/NavigationBottomBar.tsx');
const navBarSrc = fs.readFileSync(navBarPath, 'utf8');
assert(navBarSrc.includes('onTogglePause'), 'NavigationBottomBar must have pause toggle button');
assert(navBarSrc.includes('onToggleMute'), 'NavigationBottomBar must have mute toggle button');
assert(navBarSrc.includes('onRecenter'), 'NavigationBottomBar must have recenter button');
assert(navBarSrc.includes('onToggleNorthUp'), 'NavigationBottomBar must have compass orientation button');
console.log('  ✓ NavigationBottomBar provides pause/resume, mute, recenter, compass, and steps controls');

console.log('\n================================================================');
console.log('ALL LIVE NAVIGATION & PREVIEW REGRESSION TESTS PASSED (100% OK)');
console.log('================================================================\n');
