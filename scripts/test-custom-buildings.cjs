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
];

function run() {
  console.log('Running Custom Campus Buildings (Blocks 55..57, BH5, BH6, Blocks 25..29, Admission Block, UniPolish, LPU Helipad, Robo Park LPU) Verification...');

  const { CUSTOM_CAMPUS_BUILDINGS } = loadTranspiledCommonJs('src/data/customCampusBuildings.ts');
  const { CAMPUS_LOCATIONS } = loadTranspiledCommonJs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS },
  });

  assert.equal(CUSTOM_CAMPUS_BUILDINGS.length, 16);

  for (const exp of EXPECTED) {
    const record = CAMPUS_LOCATIONS.find((l) => l.id === exp.id);
    assert.ok(record, `${exp.id} must be registered in CAMPUS_LOCATIONS`);
    if (exp.blockNumber) {
      assert.equal(record.blockNumber, exp.blockNumber);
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

  // Existing records must remain untouched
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
    const byShort = searchService.search(exp.shortName);
    assert.equal(byShort[0]?.id, exp.id, `Search "${exp.shortName}" should rank ${exp.id} first`);
    const byKey = searchService.search(exp.searchKey);
    assert.equal(byKey[0]?.id, exp.id, `Search "${exp.searchKey}" should rank ${exp.id} first`);
  }

  // Verify 2D, 3D, and Google Map rendering integration
  const campusMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  const campus3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');
  const googleMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/GoogleCampusMap.tsx'), 'utf8');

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
    googleMapSrc.includes('CUSTOM_CAMPUS_BUILDINGS'),
    'GoogleCampusMap.tsx must include CUSTOM_CAMPUS_BUILDINGS'
  );

  console.log('ALL CUSTOM CAMPUS BUILDINGS TESTS PASSED');
}

run();
