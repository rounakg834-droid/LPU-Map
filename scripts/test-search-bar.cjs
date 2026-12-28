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
  const customRequire = (id) => (Object.prototype.hasOwnProperty.call(mocks, id) ? mocks[id] : {});
  fn(customRequire, module, module.exports);
  return module.exports;
}

function run() {
  console.log('Running Strict Approved Campus Search Bar Regression Tests...');
  global.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };

  const { CUSTOM_CAMPUS_BUILDINGS, getManualLabeledLocations } = loadTs('src/data/customCampusBuildings.ts');
  const { CAMPUS_LOCATIONS } = loadTs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS },
  });
  const { VERIFIED_CLASSROOMS, searchClassrooms, resolveClassroom } = loadTs('src/data/classrooms.ts');
  const { SearchService } = loadTs('src/services/searchService.ts', {
    '../data/locations': { CAMPUS_LOCATIONS },
    '../data/customCampusBuildings': { getManualLabeledLocations },
    '../data/classrooms': { VERIFIED_CLASSROOMS, searchClassrooms, resolveClassroom },
    './locationCorrectionService': {
      locationCorrectionService: {
        applyCorrectionsToLocations: (locs) => locs,
        subscribe: () => () => {},
      },
    },
  });

  const searchService = new SearchService(CAMPUS_LOCATIONS);
  const approvedLocations = getManualLabeledLocations(CAMPUS_LOCATIONS);
  const approvedIdSet = new Set(approvedLocations.map((l) => l.id));

  // 1. Approved-only data source & zero duplicates
  const emptyResults = searchService.search('');
  assert.equal(emptyResults.length, 32, 'Curated approved search registry must contain all 32 canonical approved locations');
  assert.equal(new Set(emptyResults.map((l) => l.id)).size, emptyResults.length, 'No duplicate approved locations');
  for (const loc of emptyResults) {
    assert.ok(approvedIdSet.has(loc.id), `Approved search item ${loc.id} must come from curated dataset`);
    assert.ok(loc.coordinates?.lat && loc.coordinates?.lng, `Approved search item ${loc.id} must have exact coordinates`);
  }

  // 2. Every single approved location must be searchable and rank first by exact name/shortName
  for (const loc of approvedLocations) {
    const res = searchService.search(loc.shortName || loc.name);
    assert.ok(res.length >= 1, `Expected match for approved location ${loc.id}`);
    assert.equal(res[0].id, loc.id, `Exact query for "${loc.shortName || loc.name}" must rank ${loc.id} first`);
    assert.equal(res[0].coordinates.lat, loc.coordinates.lat);
    assert.equal(res[0].coordinates.lng, loc.coordinates.lng);
    for (const r of res) {
      assert.ok(approvedIdSet.has(r.id), `Search result ${r.id} must belong to approved locations`);
    }
  }

  // 3. Partial names & approved aliases
  const positiveQueries = [
    ['55', 'block-55'],
    ['Block 55A', 'block-55a'],
    ['b55a', 'block-55a'],
    ['26', 'campus-block-26'],
    ['Block 27', 'campus-block-27'],
    ['41', 'campus-block-41'],
    ['b-41', 'campus-block-41'],
    ['Building 41', 'campus-block-41'],
    ['Lovely Bake', 'campus-block-41'],
    ['Bake Studio', 'campus-block-41'],
    ['tea', 'campus-block-41'],
    ['bakery', 'campus-block-41'],
    ['Block 42', 'campus-block-42'],
    ['Block 43', 'campus-block-43'],
    ['Block 44', 'campus-block-44'],
    ['Food Court', 'campus-food-court'],
    ['foodcourt', 'campus-food-court'],
    ['burger', 'campus-food-court'],
    ['BH1', 'bh1'],
    ['bh-1', 'bh1'],
    ['bh 1', 'bh1'],
    ['Boys Hostel 1', 'bh1'],
    ['BH5', 'bh5'],
    ['BH6', 'bh6'],
    ['Robo', 'robo-park'],
    ['robot', 'robo-park'],
    ['Helipad', 'lpu-helipad'],
    ['Admission', 'admission-block'],
    ['Polish', 'unipolis'],
    ['unipolish', 'unipolis'],
    ['uni polish', 'unipolis'],
    ['Main Gate', 'lpu-main-gate'],
    ['lpu main gate', 'lpu-main-gate'],
    ['Central Library', 'central-library'],
    ['Library', 'central-library'],
    ['Unipolis', 'unipolis'],
    ['Baldev Raj Mittal Unipolis', 'unipolis'],
    ['Uni Health', 'uni-health-center'],
    ['health center', 'uni-health-center'],
    ['Baldevraj', 'baldevraj-mittal-auditorium'],
    ['lpu auditorium', 'baldevraj-mittal-auditorium'],
    ['UniMall', 'unimall'],
    ['Sports Complex', 'campus-sports-complex'],
    ['Sports', 'campus-sports-complex'],
    ['gym', 'campus-sports-complex'],
    ['athletics', 'campus-sports-complex'],
    ['GH7', 'gh7'],
    ['gh-7', 'gh7'],
    ['Girls Hostel 7', 'gh7'],
    ['Girls Hostel', 'gh7'],
    ['BH11', 'bh11'],
    ['bh-11', 'bh11'],
    ['Boys Hostel 11', 'bh11'],
    ['BH12', 'bh12'],
    ['bh-12', 'bh12'],
    ['Boys Hostel 12', 'bh12'],
    ['BH13', 'bh13'],
    ['bh-13', 'bh13'],
    ['Boys Hostel 13', 'bh13'],
  ];

  for (const [query, expectedTopId] of positiveQueries) {
    const res = searchService.search(query);
    assert.ok(res.length >= 1, `Query "${query}" should return at least 1 approved match`);
    assert.equal(res[0].id, expectedTopId, `Query "${query}" should rank ${expectedTopId} first (got ${res[0].id})`);
    assert.equal(new Set(res.map((r) => r.id)).size, res.length, `Query "${query}" must not contain duplicates`);
  }

  // Exact block 55 ranks strictly above 55A
  const block55Res = searchService.search('55');
  assert.deepEqual(
    block55Res.map((r) => r.id),
    ['block-55', 'block-55a'],
    'Searching "55" should rank Block 55 first followed by Block 55A'
  );

  // Category filter consistency
  const hostelRes = searchService.search('hostel', { category: 'hostel_boys' });
  assert.deepEqual(
    new Set(hostelRes.map((r) => r.id)),
    new Set(['bh1', 'bh5', 'bh6', 'bh11', 'bh12', 'bh13']),
    'Hostel search must return only approved BH1, BH5, BH6, BH11, BH12, BH13'
  );

  // 4. Non-existent & unapproved OSM/legacy locations MUST return [] (no similarly numbered or unrelated fallbacks)
  const negativeQueries = [
    'Block 34',
    '34',
    '34-405',
    'Block 36',
    'Block 38',
    'Block 13',
    'Block 45',
    'Block 99',
    'Building 1300',
    'Block 1',
    '1',
    '5',
    'Block 2',
    'Block 4',
    'BH2',
    'BH-2',
    'Boys Hostel 2',
    'Girls Hostel 1',
    'Girls Hostel 2',
    'GH-1',
    'GH2',
    'UniHospital',
    'Shanti Devi Auditorium',
    'Gate 2',
    'Gate 3',
    'NonExistentXYZ',
    'coordinates',
    'anchored',
    'user-supplied',
  ];

  for (const query of negativeQueries) {
    const res = searchService.search(query);
    assert.equal(
      res.length,
      0,
      `Unapproved/non-existent query "${query}" must return 0 results (got: ${res.map((r) => r.id).join(', ')})`
    );
  }

  // 5. External providers cannot inject unapproved results
  const baseResults = searchService.search('Food Court');
  const afterGoogle = searchService.mergeGooglePlaces(baseResults, [
    {
      placeId: 'fake-gplace-1',
      name: 'Random External Cafe',
      coordinates: { lat: 31.253, lng: 75.702 },
      types: ['cafe'],
    },
  ]);
  const afterGeoapify = searchService.mergeGeoapifyPlaces(afterGoogle, [
    {
      placeId: 'fake-geoapify-1',
      name: 'Unapproved OSM Building',
      coordinates: { lat: 31.253, lng: 75.702 },
      categories: ['building'],
    },
  ]);
  assert.equal(afterGeoapify.some((r) => r.id.startsWith('gplace-') || r.id.startsWith('geoapify-')), false);

  // 6. Verify UI components enforce single curated source, empty state, and 2D/3D synchronization
  const searchBarSrc = fs.readFileSync(path.join(ROOT, 'src/components/search/SearchBar.tsx'), 'utf8');
  const suggestionsSrc = fs.readFileSync(path.join(ROOT, 'src/components/search/SearchSuggestions.tsx'), 'utf8');
  const campusMapSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/CampusMap.tsx'), 'utf8');
  const campus3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');

  assert.ok(!searchBarSrc.includes('googleMapsService.searchPlaces'), 'SearchBar must not query Google Places');
  assert.ok(!searchBarSrc.includes('geoapifyService.searchPlaces'), 'SearchBar must not query Geoapify Places');
  assert.ok(searchBarSrc.includes('localResults'), 'SearchBar must use local approved results');
  assert.ok(suggestionsSrc.includes('No approved campus location found'), 'Empty state copy must reflect approved campus search');
  assert.ok(campusMapSrc.includes('map.flyTo') && campus3dSrc.includes('map.flyTo'), '2D and 3D maps must fly to selected search coordinates');
  assert.ok(campus3dSrc.includes('getManualLabeledLocations('), '3D map labels must sync with getManualLabeledLocations');

  console.log('ALL STRICT APPROVED SEARCH BAR TESTS PASSED');
}

run();
