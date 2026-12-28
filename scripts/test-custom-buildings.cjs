const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadTranspiledCommonJs(relativePath, mocks = {}) {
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

const EXPECTED = [
  { id: 'block-55', searchKey: '55', blockNumber: '55', shortName: 'Block 55', lat: 31.247077976021785, lng: 75.70346188024884 },
  { id: 'block-55a', searchKey: '55A', blockNumber: '55A', shortName: 'Block 55A', lat: 31.24693121602026, lng: 75.70388835146929 },
  { id: 'block-56', searchKey: '56', blockNumber: '56', shortName: 'Block 56', lat: 31.2466766786018, lng: 75.70379715636557 },
  { id: 'block-56a', searchKey: '56A', blockNumber: '56A', shortName: 'Block 56A', lat: 31.246403795382115, lng: 75.70397149994625 },
  { id: 'block-57', searchKey: '57', blockNumber: '57', shortName: 'Block 57', lat: 31.2462478617597, lng: 75.70363220051613 },
  { id: 'bh5', searchKey: 'BH5', blockNumber: 'BH5', shortName: 'BH5', lat: 31.24842259338404, lng: 75.70407294229094 },
  { id: 'bh6', searchKey: 'BH6', blockNumber: 'BH6', shortName: 'BH6', lat: 31.247849239230213, lng: 75.70396859359357 },
  { id: 'block-25', searchKey: '25', blockNumber: '25', shortName: 'Block 25', lat: 31.252893298051006, lng: 75.70247226616425 },
  { id: 'campus-block-26', searchKey: '26', blockNumber: '26', shortName: 'Block 26', lat: 31.252845145416426, lng: 75.70284509320604 },
  { id: 'campus-block-27', searchKey: '27', blockNumber: '27', shortName: 'Block 27', lat: 31.25257228002355, lng: 75.70330375095513 },
  { id: 'block-28', searchKey: '28', blockNumber: '28', shortName: 'Block 28', lat: 31.252595193727938, lng: 75.70377086260817 },
  { id: 'block-29', searchKey: '29', blockNumber: '29', shortName: 'Block 29', lat: 31.25264793246604, lng: 75.70415441848569 },
  { id: 'admission-block', searchKey: 'Admission Block', shortName: 'Admission Block', name: 'Admission Block', lat: 31.25273735895463, lng: 75.70462648725803 },
  { id: 'unipolish', searchKey: 'UniPolish', shortName: 'UniPolish', name: 'UniPolish', lat: 31.255128377911127, lng: 75.70476591179803 },
  { id: 'lpu-helipad', searchKey: 'helipad', shortName: 'LPU Helipad', name: 'LPU Helipad', lat: 31.25437770564058, lng: 75.70302563231436 },
  { id: 'robo-park', searchKey: 'Robo Park', shortName: 'Robo Park LPU', name: 'Robo Park LPU', lat: 31.253498454713018, lng: 75.7033418933945 },
  { id: 'campus-block-41', searchKey: 'Lovely Bake Studio', blockNumber: '41', shortName: 'Block 41 · Lovely Bake Studio', name: 'Lovely Bake Studio (Block 41)', osmId: '422437895', lat: 31.25168102360742, lng: 75.70196297547957 },
  { id: 'campus-block-42', searchKey: 'Block 42', blockNumber: '42', shortName: 'Block 42', osmId: '422437896', lat: 31.251856135071645, lng: 75.7016614147876 },
  { id: 'campus-block-43', searchKey: 'Block 43', blockNumber: '43', shortName: 'Block 43', osmId: '422437897', lat: 31.251823707047226, lng: 75.70129726602748 },
  { id: 'campus-block-44', searchKey: 'Block 44', blockNumber: '44', shortName: 'Block 44', osmId: '422437897', lat: 31.251792900413708, lng: 75.70103553410615 },
  { id: 'campus-food-court', searchKey: 'Food Court', shortName: 'Food Court', name: 'Food Court', osmId: '1550425052', lat: 31.25227786434516, lng: 75.70180263651596 },
  { id: 'bh1', searchKey: 'BH1', blockNumber: 'BH1', shortName: 'BH1', name: 'BH1', osmId: '422548300', lat: 31.25132358165692, lng: 75.70045432918712 },
  { id: 'campus-sports-complex', searchKey: 'Sports Complex', shortName: 'Sports Complex', name: 'Sports Complex', osmId: '422737297', lat: 31.250958614789273, lng: 75.70177301259668 },
  { id: 'gh7', searchKey: 'Girls Hostel 7', blockNumber: 'GH7', shortName: 'GH7', name: 'Girls Hostel 7', osmId: '422437894', lat: 31.251449711798386, lng: 75.70250246743288 },
  { id: 'bh11', searchKey: 'Boys Hostel 11', blockNumber: 'BH11', shortName: 'BH11', name: 'Boys Hostel 11', lat: 31.2491810392035, lng: 75.70708070407166 },
  { id: 'bh12', searchKey: 'Boys Hostel 12', blockNumber: 'BH12', shortName: 'BH12', name: 'Boys Hostel 12', lat: 31.248374950295666, lng: 75.70813392068472 },
  { id: 'bh13', searchKey: 'Boys Hostel 13', blockNumber: 'BH13', shortName: 'BH13', name: 'Boys Hostel 13', lat: 31.249117576386798, lng: 75.70810357495472 },
];

async function run() {
  console.log('Running Custom Campus Buildings (Blocks 55..57, BH1, BH5, BH6, BH11..BH13, GH7, Blocks 25..29, Admission Block, UniPolish, LPU Helipad, Robo Park LPU, Blocks 41..44, Food Court, Sports Complex) Verification...');

  global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

  const { CUSTOM_CAMPUS_BUILDINGS, getManualLabeledLocations } = loadTranspiledCommonJs('src/data/customCampusBuildings.ts');
  const { CAMPUS_LOCATIONS } = loadTranspiledCommonJs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS },
  });

  assert.equal(CUSTOM_CAMPUS_BUILDINGS.length, 27);

  for (const exp of EXPECTED) {
    const record = CAMPUS_LOCATIONS.find((l) => l.id === exp.id);
    assert.ok(record, `${exp.id} must be registered in CAMPUS_LOCATIONS`);
    if (exp.blockNumber) {
      assert.equal(record.blockNumber, exp.blockNumber);
    }
    if (exp.osmId) {
      assert.equal(record.osmId, exp.osmId, `OSM footprint association for ${exp.id}`);
    }
    assert.equal(record.shortName, exp.shortName);
    if (exp.name) {
      assert.equal(record.name, exp.name);
    }
    assert.equal(record.coordinates.lat, exp.lat, `Exact latitude for ${exp.id}`);
    assert.equal(record.coordinates.lng, exp.lng, `Exact longitude for ${exp.id}`);
    assert.equal(record.isVerified, true);
    assert.ok(record.coordinates.lat >= 31.2460 && record.coordinates.lng >= 75.6940, `${exp.id} inside campus bounds`);
  }

  // Legacy building-41 coordinates preserved & no duplicate floating markers
  const legacyB41 = CAMPUS_LOCATIONS.find((l) => l.id === 'building-41');
  assert.ok(legacyB41, 'Legacy building-41 preserved');
  assert.equal(legacyB41.entranceCoordinates.lat, 31.251697);
  assert.equal(legacyB41.entranceCoordinates.lng, 75.701877);

  const manualLabels = getManualLabeledLocations(CAMPUS_LOCATIONS);
  const manualIds = manualLabels.map((l) => l.id);
  assert.equal(new Set(manualIds).size, manualIds.length, 'No duplicate floating markers allowed');
  for (const newId of ['campus-block-41', 'campus-block-42', 'campus-block-43', 'campus-block-44', 'campus-food-court', 'bh1', 'campus-sports-complex', 'gh7', 'bh11', 'bh12', 'bh13']) {
    assert.ok(manualIds.includes(newId), `${newId} must be included in 2D/3D map labels`);
  }

  // Existing records must remain untouched
  const existingSportsComplex = CAMPUS_LOCATIONS.find((l) => l.id === 'sports-complex');
  assert.ok(existingSportsComplex, 'Existing sports-complex preserved');
  assert.equal(existingSportsComplex.coordinates.lat, 31.257);
  assert.equal(existingSportsComplex.coordinates.lng, 75.7065);
  const existingBh1 = CAMPUS_LOCATIONS.find((l) => l.id === 'bh-1');
  assert.ok(existingBh1, 'Existing bh-1 preserved');
  assert.equal(existingBh1.coordinates.lat, 31.2532);
  assert.equal(existingBh1.coordinates.lng, 75.7072);
  const existingGroup = CAMPUS_LOCATIONS.find((l) => l.id === 'block-55-56');
  assert.ok(existingGroup, 'Existing block-55-56 preserved');
  assert.equal(existingGroup.coordinates.lat, 31.2582);
  assert.equal(existingGroup.coordinates.lng, 75.7032);

  const existingBh5 = CAMPUS_LOCATIONS.find((l) => l.id === 'bh-5');
  assert.ok(existingBh5, 'Existing bh-5 preserved');
  assert.equal(existingBh5.coordinates.lat, 31.252);
  assert.equal(existingBh5.coordinates.lng, 75.7065);

  const existingBh6 = CAMPUS_LOCATIONS.find((l) => l.id === 'bh-6');
  assert.ok(existingBh6, 'Existing bh-6 preserved');
  assert.equal(existingBh6.coordinates.lat, 31.2515);
  assert.equal(existingBh6.coordinates.lng, 75.7072);

  const existingBlock2528 = CAMPUS_LOCATIONS.find((l) => l.id === 'block-25-28');
  assert.ok(existingBlock2528, 'Existing block-25-28 preserved');
  assert.equal(existingBlock2528.coordinates.lat, 31.2535);
  assert.equal(existingBlock2528.coordinates.lng, 75.7025);

  const existingBlock30 = CAMPUS_LOCATIONS.find((l) => l.id === 'block-30-admin');
  assert.ok(existingBlock30, 'Existing block-30-admin preserved');
  assert.equal(existingBlock30.coordinates.lat, 31.253);
  assert.equal(existingBlock30.coordinates.lng, 75.7028);

  // Verify SearchService locates and ranks each new building first
  const { SearchService } = loadTranspiledCommonJs('src/services/searchService.ts', {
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
  for (const exp of EXPECTED) {
    const expectedSearchId = exp.id === 'unipolish' ? 'unipolis' : exp.id;
    const byShort = searchService.search(exp.shortName);
    assert.equal(byShort[0]?.id, expectedSearchId, `Search "${exp.shortName}" should rank ${expectedSearchId} first`);
    const byKey = searchService.search(exp.searchKey);
    assert.equal(byKey[0]?.id, expectedSearchId, `Search "${exp.searchKey}" should rank ${expectedSearchId} first`);
  }

  for (const aliasCheck of [
    ['Block 41', 'campus-block-41'],
    ['tea', 'campus-block-41'],
    ['burger', 'campus-food-court'],
    ['42', 'campus-block-42'],
    ['43', 'campus-block-43'],
    ['44', 'campus-block-44'],
    ['boys hostel 1', 'bh1'],
    ['bh-1', 'bh1'],
    ['gym', 'campus-sports-complex'],
    ['athletics', 'campus-sports-complex'],
    ['GH7', 'gh7'],
    ['Girls Hostel 7', 'gh7'],
    ['BH11', 'bh11'],
    ['Boys Hostel 11', 'bh11'],
    ['BH12', 'bh12'],
    ['Boys Hostel 12', 'bh12'],
    ['BH13', 'bh13'],
    ['Boys Hostel 13', 'bh13'],
  ]) {
    const res = searchService.search(aliasCheck[0]);
    assert.ok(
      res.some((r) => r.id === aliasCheck[1]),
      `Search alias "${aliasCheck[0]}" should include ${aliasCheck[1]}`
    );
  }

  // Verify pedestrian routing reaches all 5 new locations safely along verified paths
  const { NAVIGATION_MODES } = loadTranspiledCommonJs('src/types/navigation.ts');
  const { CAMPUS_ROAD_NETWORK } = loadTranspiledCommonJs('src/data/campusRoadNetwork.ts', {
    './campusRoadNetwork.json': JSON.parse(fs.readFileSync(path.join(ROOT, 'src/data/campusRoadNetwork.json'), 'utf8')),
  });
  const { roadNetworkService } = loadTranspiledCommonJs('src/services/roadNetworkService.ts', {
    '../data/campusRoadNetwork': { CAMPUS_ROAD_NETWORK },
    './authService': { authService: { getSession: () => null } },
  });
  const { routeQualityService } = loadTranspiledCommonJs('src/services/routeQualityService.ts', {
    './roadNetworkService': { roadNetworkService },
  });
  const { routingService } = loadTranspiledCommonJs('src/services/routingService.ts', {
    '../types/navigation': { NAVIGATION_MODES },
    '../data/campusRoadNetwork': { CAMPUS_ROAD_NETWORK },
    '../data/locations': { CAMPUS_LOCATIONS },
    './roadNetworkService': { roadNetworkService },
    './roadClosureService': { roadClosureService: { getActiveClosures: () => [] } },
    './routeQualityService': { routeQualityService },
    './googleMapsService': { googleMapsService: { getConfig: () => ({ hasApiKey: false }) } },
    './geoapifyService': { geoapifyService: {} },
    './valhallaService': { valhallaService: {} },
  });

  for (const destId of ['campus-block-41', 'campus-block-42', 'campus-block-43', 'campus-block-44', 'campus-food-court', 'bh1', 'campus-sports-complex', 'gh7', 'bh11', 'bh12', 'bh13']) {
    const dest = CAMPUS_LOCATIONS.find((l) => l.id === destId);
    const routeRes = await routingService.calculateRouteOptions(
      { lat: 31.2528, lng: 75.7024 },
      dest,
      'walking',
      'campus_graph',
      { maxOptions: 3, landmarks: CAMPUS_LOCATIONS }
    );
    assert.equal(routeRes.primaryRoute.status, 'available', `${destId} must resolve a valid walking route`);
    assert.equal(routeQualityService.validateRouteGeometry(routeRes.primaryRoute).isValid, true, `${destId} route must stay collision-free`);
  }

  // Verify 2D and 3D Map rendering integration
  const campusMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  const campus3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');
  const toggleSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/MapModeToggle.tsx'), 'utf8');

  assert.ok(campusMapSrc.includes('🍵') && campusMapSrc.includes('🍔'), 'CampusMap.tsx must show tea cup and burger icons');
  assert.ok(campus3dSrc.includes('🍵') && campus3dSrc.includes('🍔'), 'Campus3DMap.tsx must show tea cup and burger icons');

  assert.ok(
    campusMapSrc.includes('CUSTOM_CAMPUS_BUILDINGS'),
    'CampusMap.tsx (2D) must display CUSTOM_CAMPUS_BUILDINGS'
  );
  assert.ok(
    campusMapSrc.includes('loc.blockNumber') && campusMapSrc.includes("anchor: 'bottom'"),
    'CampusMap.tsx must display building numbers anchored geographically'
  );
  assert.ok(
    campus3dSrc.includes('loc.shortName || loc.name') && campus3dSrc.includes("anchor: 'bottom'"),
    'Campus3DMap.tsx (3D) must render all 5 verified building labels anchored geographically'
  );
  assert.ok(
    !toggleSrc.includes('google') && !toggleSrc.includes('Google'),
    'MapModeToggle.tsx must expose only 2D and 3D modes'
  );

  console.log('ALL CUSTOM CAMPUS BUILDINGS TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
