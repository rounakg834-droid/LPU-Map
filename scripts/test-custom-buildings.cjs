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
  { id: 'block-55', blockNumber: '55', shortName: 'Block 55', lat: 31.247077976021785, lng: 75.70346188024884 },
  { id: 'block-55a', blockNumber: '55A', shortName: 'Block 55A', lat: 31.24693121602026, lng: 75.70388835146929 },
  { id: 'block-56', blockNumber: '56', shortName: 'Block 56', lat: 31.2466766786018, lng: 75.70379715636557 },
  { id: 'block-56a', blockNumber: '56A', shortName: 'Block 56A', lat: 31.246403795382115, lng: 75.70397149994625 },
  { id: 'block-57', blockNumber: '57', shortName: 'Block 57', lat: 31.2462478617597, lng: 75.70363220051613 },
  { id: 'bh5', blockNumber: 'BH5', shortName: 'BH5', lat: 31.24842259338404, lng: 75.70407294229094 },
  { id: 'bh6', blockNumber: 'BH6', shortName: 'BH6', lat: 31.247849239230213, lng: 75.70396859359357 },
];

function run() {
  console.log('Running Custom Campus Buildings (Blocks 55..57, BH5, BH6) Verification...');

  const { CUSTOM_CAMPUS_BUILDINGS } = loadTranspiledCommonJs('src/data/customCampusBuildings.ts');
  const { CAMPUS_LOCATIONS } = loadTranspiledCommonJs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS },
  });

  assert.equal(CUSTOM_CAMPUS_BUILDINGS.length, 7);

  for (const exp of EXPECTED) {
    const record = CAMPUS_LOCATIONS.find((l) => l.id === exp.id);
    assert.ok(record, `${exp.id} must be registered in CAMPUS_LOCATIONS`);
    assert.equal(record.blockNumber, exp.blockNumber);
    assert.equal(record.shortName, exp.shortName);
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
    const byNum = searchService.search(exp.blockNumber);
    assert.equal(byNum[0]?.id, exp.id, `Search "${exp.blockNumber}" should rank ${exp.id} first`);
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
