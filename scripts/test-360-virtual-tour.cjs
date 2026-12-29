const assert = require('assert');
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const ROOT = path.resolve(__dirname, '..');

function loadTs(relPath, mocks = {}) {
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
  fn((id) => (Object.prototype.hasOwnProperty.call(mocks, id) ? mocks[id] : {}), mod, mod.exports);
  return mod.exports;
}

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function run() {
  console.log('=== Testing Upgraded 360° Virtual Tour System ===');

  const {
    MAIN_GATE_TOUR_URL,
    CAMPUS_PANORAMA_REGISTRY,
    CAMPUS_PANORAMAS,
    getPanoramaRegistryEntry,
    getVerifiedPanoramaForLocation,
    getPanoramaAvailabilityStatus,
    resolvePanoramaPermissionLabel,
    isSafePanoramaUrl,
  } = loadTs('src/data/campusPanoramas.ts');

  // 1. Main Gate remains verified & working without overstating permission
  assert(Array.isArray(CAMPUS_PANORAMAS) && CAMPUS_PANORAMAS.length === CAMPUS_PANORAMA_REGISTRY.length);
  const mainGatePano = getVerifiedPanoramaForLocation('lpu-main-gate');
  assert(mainGatePano !== null, 'Expected lpu-main-gate to resolve a verified panorama');
  assert.strictEqual(mainGatePano.embedUrl, MAIN_GATE_TOUR_URL);
  assert.strictEqual(mainGatePano.embedMethod, 'public-iframe');
  assert.strictEqual(mainGatePano.hasVerifiedPermission, false);
  assert.strictEqual(mainGatePano.isVerifiedAvailable, true);
  assert.strictEqual(mainGatePano.supportsDrag, true);
  assert.strictEqual(mainGatePano.supportsZoom, true);

  const mainGateBadge = resolvePanoramaPermissionLabel(mainGatePano);
  assert.strictEqual(mainGateBadge.isVerifiedPermission, false);
  assert.strictEqual(mainGateBadge.label, 'Public Web Tour');
  assert(!mainGateBadge.label.toLowerCase().includes('official'));

  // Central Library verified scene
  const libraryPano = getVerifiedPanoramaForLocation('central-library');
  assert(libraryPano !== null, 'Expected central-library to resolve a verified panorama');
  assert.strictEqual(libraryPano.embedUrl, 'https://iviewd.com/lpu2/?startscene=scene_library');
  assert.strictEqual(libraryPano.permissionLevel, 'public_embed_unconfirmed');
  assert.strictEqual(libraryPano.hasVerifiedPermission, false);
  assert.strictEqual(resolvePanoramaPermissionLabel(libraryPano).label, 'Public Web Tour');

  // Sports Complex Indoor Swimming Pool verified scene (unchanged)
  const sportsPano = getVerifiedPanoramaForLocation('campus-sports-complex');
  assert(sportsPano !== null, 'Expected campus-sports-complex to resolve verified swimming pool scene');
  assert.strictEqual(sportsPano.embedUrl, 'https://iviewd.com/lpu2/?startscene=scene_swimming_pool');
  assert(sportsPano.sceneLabel.includes('Indoor Swimming Pool'), 'Sports Complex must be labeled as Indoor Swimming Pool');
  assert.strictEqual(sportsPano.permissionLevel, 'public_embed_unconfirmed');
  assert.strictEqual(sportsPano.hasVerifiedPermission, false);

  // Baldev Raj Mittal Unipolis verified scene & typo/legacy alias resolution ('unipolish' -> 'unipolis')
  const unipolisPano = getVerifiedPanoramaForLocation('unipolis');
  assert(unipolisPano !== null, 'Expected unipolis to resolve verified panorama');
  assert.strictEqual(unipolisPano.locationId, 'unipolis');
  assert.strictEqual(unipolisPano.activeScene.sceneId, 'scene_open_audi');
  assert.strictEqual(unipolisPano.embedUrl, 'https://iviewd.com/lpu2/?startscene=scene_open_audi');
  assert.strictEqual(unipolisPano.permissionLevel, 'public_embed_unconfirmed');
  assert.strictEqual(unipolisPano.hasVerifiedPermission, false);
  assert.strictEqual(resolvePanoramaPermissionLabel(unipolisPano).label, 'Public Web Tour');

  const unipolishAliasPano = getVerifiedPanoramaForLocation('unipolish');
  assert(unipolishAliasPano !== null, 'Expected unipolish alias to resolve to canonical unipolis panorama');
  assert.strictEqual(unipolishAliasPano.locationId, 'unipolis');
  assert.strictEqual(unipolishAliasPano.activeScene.sceneId, unipolisPano.activeScene.sceneId);
  assert.strictEqual(unipolishAliasPano.embedUrl, unipolisPano.embedUrl);
  assert.strictEqual(getPanoramaAvailabilityStatus('unipolish').available, true);
  assert.strictEqual(getPanoramaAvailabilityStatus('unipolish').status, 'verified');

  // Verify Unipolis restored user-supplied coordinates & preserved entranceCoordinates
  const { CUSTOM_CAMPUS_BUILDINGS: blds } = loadTs('src/data/customCampusBuildings.ts');
  const { CAMPUS_LOCATIONS: locs } = loadTs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS: blds },
  });
  const unipolisLoc = locs.find((l) => l.id === 'unipolis');
  assert(unipolisLoc, 'Expected canonical unipolis location record');
  assert.strictEqual(unipolisLoc.coordinates.lat, 31.255128377911127);
  assert.strictEqual(unipolisLoc.coordinates.lng, 75.70476591179803);
  assert.strictEqual(unipolisLoc.entranceCoordinates.lat, 31.255523);
  assert.strictEqual(unipolisLoc.entranceCoordinates.lng, 75.7037548);
  const centralLibLoc = locs.find((l) => l.id === 'central-library');
  assert(centralLibLoc, 'Central Library location record must remain intact');

  // Additional verified campus blocks integrated from iviewd.com/lpu2/
  const admissionPano = getVerifiedPanoramaForLocation('admission-block');
  assert(admissionPano !== null, 'Expected admission-block to resolve verified panorama');
  assert.strictEqual(admissionPano.scenes.length, 3, 'Admission Block should expose 3 verified scenes');
  assert.strictEqual(admissionPano.embedUrl, 'https://iviewd.com/lpu2/?startscene=scene_4_admission_block');
  assert.strictEqual(
    getVerifiedPanoramaForLocation('admission-block', undefined, 'scene_aerial_view_3')?.embedUrl,
    'https://iviewd.com/lpu2/?startscene=scene_aerial_view_3'
  );
  assert.strictEqual(
    getVerifiedPanoramaForLocation('admission-block', undefined, 'scene_3_reception')?.embedUrl,
    'https://iviewd.com/lpu2/?startscene=scene_3_reception'
  );

  const healthCenterPano = getVerifiedPanoramaForLocation('uni-health-center');
  assert(healthCenterPano !== null, 'Expected uni-health-center to resolve verified panorama');
  assert.strictEqual(healthCenterPano.scenes.length, 2, 'Uni Health Center should expose Medical Centre + Physiotherapy Lab');
  assert.strictEqual(healthCenterPano.embedUrl, 'https://iviewd.com/lpu2/?startscene=scene_hospital_1');
  assert.strictEqual(
    getVerifiedPanoramaForLocation('uni-health-center', undefined, 'scene_hospital_2')?.embedUrl,
    'https://iviewd.com/lpu2/?startscene=scene_hospital_2'
  );

  const sdmPano = getVerifiedPanoramaForLocation('shanti-devi-auditorium');
  assert(sdmPano !== null, 'Expected shanti-devi-auditorium to resolve verified auditorium panorama');
  assert.strictEqual(sdmPano.embedUrl, 'https://iviewd.com/lpu2/?startscene=scene_6_auditorium');

  // UniMall (Unicentre) verified multi-scene integration & coordinate preservation
  const unimallLoc = locs.find((l) => l.id === 'unimall');
  assert(unimallLoc, 'UniMall location record must remain present');
  assert.strictEqual(unimallLoc.coordinates.lat, 31.255778910527578);
  assert.strictEqual(unimallLoc.coordinates.lng, 75.7054849665519);
  const unimallPano = getVerifiedPanoramaForLocation('unimall');
  assert(unimallPano !== null, 'Expected unimall to resolve verified 360 panorama');
  assert.strictEqual(unimallPano.scenes.length, 5, 'UniMall should expose 5 verified scenes');
  assert.strictEqual(unimallPano.embedUrl, 'https://iviewd.com/lpu2/?startscene=scene_entrance_mall');
  for (const sceneId of [
    'scene_entrance_mall',
    'scene_passage_mall',
    'scene_aerial_view_front_mall',
    'scene_mall_basemnet',
    'scene_wills_smith',
  ]) {
    assert.strictEqual(
      getVerifiedPanoramaForLocation('unimall', undefined, sceneId)?.embedUrl,
      `https://iviewd.com/lpu2/?startscene=${sceneId}`
    );
  }

  // BH1 generic hostel preview multi-scene integration & coordinate preservation
  const bh1Loc = locs.find((l) => l.id === 'bh1');
  assert(bh1Loc, 'BH1 location record must remain present');
  assert.strictEqual(bh1Loc.coordinates.lat, 31.25132358165692);
  assert.strictEqual(bh1Loc.coordinates.lng, 75.70045432918712);
  const bh1Pano = getVerifiedPanoramaForLocation('bh1');
  assert(bh1Pano !== null, 'Expected bh1 to resolve hostel preview 360 panorama');
  assert.strictEqual(bh1Pano.scenes.length, 4, 'BH1 should expose 4 selectable hostel preview scenes');
  assert.strictEqual(bh1Pano.embedUrl, 'https://iviewd.com/lpu2/?startscene=scene_hostel_room_3_sitter');
  for (const [sceneId, expectedTitlePart] of [
    ['scene_hostel_room_3_sitter', 'Hostel Room (Generic Hostel Preview)'],
    ['scene_hostel_room', 'Apartment Room (Generic Hostel Preview)'],
    ['scene_hostel_shop', 'Hostel Tuck Shop (Generic Hostel Preview)'],
    ['scene_mess', 'Hostel Mess (Generic Hostel Preview)'],
  ]) {
    const resolvedScene = getVerifiedPanoramaForLocation('bh1', undefined, sceneId);
    assert(resolvedScene, `Expected BH1 scene ${sceneId} to resolve`);
    assert.strictEqual(resolvedScene.embedUrl, `https://iviewd.com/lpu2/?startscene=${sceneId}`);
    assert.strictEqual(resolvedScene.sceneLabel, expectedTitlePart);
  }

  // Assert EVERY existing block/location in CAMPUS_LOCATIONS has an explicit registry record
  const verifiedUrlOwners = new Map();
  for (const loc of locs) {
    const regEntry = getPanoramaRegistryEntry(loc.id);
    assert(regEntry !== null, `Every mapped block/location (${loc.id}) must have a panorama registry record`);
    const resolved = getVerifiedPanoramaForLocation(loc.id);
    if (resolved) {
      assert.strictEqual(resolved.permissionLevel, 'public_embed_unconfirmed');
      assert.strictEqual(resolved.hasVerifiedPermission, false);
      for (const s of resolved.scenes) {
        const prevOwner = verifiedUrlOwners.get(s.mediaUrl);
        assert(
          !prevOwner || prevOwner === resolved.locationId,
          `URL ${s.mediaUrl} must not be shared across distinct canonical POIs (${prevOwner} vs ${resolved.locationId})`
        );
        verifiedUrlOwners.set(s.mediaUrl, resolved.locationId);
      }
    } else {
      assert.strictEqual(regEntry.status, 'pending');
      assert.deepStrictEqual(regEntry.scenes, []);
    }
  }

  for (const other of CAMPUS_PANORAMA_REGISTRY) {
    if (other.locationId !== 'unipolis') {
      for (const s of other.scenes) {
        assert.notStrictEqual(
          s.mediaUrl,
          'https://iviewd.com/lpu2/?startscene=scene_open_audi',
          `Unipolis URL must not be reused for ${other.locationId}`
        );
      }
    }
  }

  // 2. Canonical slots prepared without verified content (no ID merging/renaming, no fake URLs, no Main Gate/Apartment reuse)
  const preparedCanonicalIds = [
    'baldevraj-mittal-auditorium',
    'campus-block-26',
    'unihospital',
    'bh-1',
    'bh-2',
    'bh-3',
    'bh5',
    'bh6',
    'bh11',
    'bh12',
    'bh13',
    'gh7',
    'block-25',
    'campus-block-27',
    'block-28',
    'block-29',
    'campus-block-41',
    'campus-block-42',
    'campus-block-43',
    'campus-block-44',
    'block-55',
    'block-55a',
    'block-56',
    'block-56a',
    'block-57',
    'lpu-helipad',
    'campus-food-court',
    'robo-park',
  ];

  for (const id of preparedCanonicalIds) {
    const entry = getPanoramaRegistryEntry(id);
    assert(entry !== null, `Expected canonical registry slot for ${id}`);
    assert.strictEqual(entry.status, 'pending', `${id} must remain pending without verified media`);
    assert.deepStrictEqual(entry.scenes, [], `${id} must not invent or reuse panorama scenes`);
    assert.strictEqual(
      getVerifiedPanoramaForLocation(id),
      null,
      `${id} must not return an active panorama while unverified`
    );
    const avail = getPanoramaAvailabilityStatus(id);
    assert.strictEqual(avail.available, false);
    assert.strictEqual(avail.status, 'pending');
    assert(avail.message.toLowerCase().includes('not yet available'));
  }

  for (const entry of CAMPUS_PANORAMA_REGISTRY) {
    for (const scene of entry.scenes) {
      if (entry.locationId !== 'bh1') {
        assert(
          !scene.mediaUrl.includes('scene_hostel_') && !scene.mediaUrl.includes('scene_mess'),
          `Hostel preview scenes must not be assigned to ${entry.locationId} (only bh1)`
        );
      }
      if (entry.locationId !== 'lpu-main-gate') {
        assert.notStrictEqual(
          scene.mediaUrl,
          MAIN_GATE_TOUR_URL,
          `Must never reuse Main Gate URL for ${entry.locationId}`
        );
      }
    }
  }

  assert.strictEqual(getVerifiedPanoramaForLocation(null), null);
  assert.strictEqual(getPanoramaAvailabilityStatus('non-existent-id').status, 'unmapped');

  // 3. Registry engine validation: per-location URLs, multi-scene, equirectangular, broken/disabled/unsafe rejection
  assert.strictEqual(isSafePanoramaUrl('https://example.com/tour/', 'iframe'), true);
  assert.strictEqual(isSafePanoramaUrl('http://example.com/tour/', 'iframe'), false);
  assert.strictEqual(isSafePanoramaUrl('javascript:alert(1)', 'iframe'), false);
  assert.strictEqual(isSafePanoramaUrl('/panoramas/sample.jpg', 'equirectangular'), true);
  assert.strictEqual(isSafePanoramaUrl('//evil.example/a.jpg', 'equirectangular'), false);

  const syntheticRegistry = [
    {
      locationId: 'unimall',
      title: 'UniMall — 360° Tour',
      providerName: 'LPU Campus Media',
      status: 'verified',
      scenes: [
        {
          sceneId: 'unimall-atrium',
          sceneLabel: 'UniMall Main Atrium',
          renderType: 'equirectangular',
          mediaUrl: '/panoramas/unimall-atrium.jpg',
          attribution: 'LPU Campus Media',
          status: 'verified',
          permissionLevel: 'university_owned',
          hasVerifiedPermission: true,
          supportsDrag: true,
          supportsZoom: true,
          accessNotes: 'Campus owned equirectangular photo.',
        },
        {
          sceneId: 'unimall-plaza',
          sceneLabel: 'UniMall Exterior Plaza',
          renderType: 'iframe',
          mediaUrl: 'https://tours.example.edu/unimall-plaza/',
          providerUrl: 'https://tours.example.edu/unimall-plaza/',
          attribution: 'LPU Virtual Tour',
          status: 'verified',
          permissionLevel: 'verified_permission',
          hasVerifiedPermission: true,
          supportsDrag: true,
          supportsZoom: true,
          accessNotes: 'Written embed permission confirmed.',
        },
      ],
    },
    {
      locationId: 'campus-block-26',
      title: 'Block 26',
      providerName: 'Test',
      status: 'broken',
      scenes: [
        {
          sceneId: 'b26',
          sceneLabel: 'Block 26 Exterior',
          renderType: 'iframe',
          mediaUrl: 'https://tours.example.edu/block-26/',
          attribution: 'Test',
          status: 'verified',
          permissionLevel: 'verified_permission',
          hasVerifiedPermission: true,
          supportsDrag: true,
          supportsZoom: true,
          accessNotes: 'Broken host',
        },
      ],
    },
    {
      locationId: 'campus-sports-complex',
      title: 'Sports Complex',
      providerName: 'Test',
      status: 'verified',
      scenes: [
        {
          sceneId: 'reuse-bad',
          sceneLabel: 'Invalid Reuse',
          renderType: 'iframe',
          mediaUrl: MAIN_GATE_TOUR_URL,
          attribution: 'Invalid',
          status: 'verified',
          permissionLevel: 'public_embed_unconfirmed',
          hasVerifiedPermission: false,
          allowsPublicFraming: true,
          supportsDrag: true,
          supportsZoom: true,
          accessNotes: 'Must be rejected',
        },
      ],
    },
    {
      locationId: 'bh1',
      title: 'BH1',
      providerName: 'Test',
      status: 'verified',
      scenes: [
        {
          sceneId: 'unpermitted',
          sceneLabel: 'Unpermitted',
          renderType: 'iframe',
          mediaUrl: 'https://tours.example.edu/bh1/',
          attribution: 'Test',
          status: 'verified',
          permissionLevel: 'verified_permission',
          hasVerifiedPermission: false,
          supportsDrag: true,
          supportsZoom: true,
          accessNotes: 'Permission flag false',
        },
      ],
    },
  ];

  const uniMallSynth = getVerifiedPanoramaForLocation('unimall', syntheticRegistry);
  assert(uniMallSynth !== null);
  assert.strictEqual(uniMallSynth.renderType, 'equirectangular');
  assert.strictEqual(uniMallSynth.scenes.length, 2);
  assert.strictEqual(resolvePanoramaPermissionLabel(uniMallSynth).label, 'University Media');

  const uniMallScene2 = getVerifiedPanoramaForLocation('unimall', syntheticRegistry, 'unimall-plaza');
  assert(uniMallScene2 !== null);
  assert.strictEqual(uniMallScene2.renderType, 'iframe');
  assert.strictEqual(resolvePanoramaPermissionLabel(uniMallScene2).label, 'Authorized Tour');

  assert.strictEqual(getVerifiedPanoramaForLocation('campus-block-26', syntheticRegistry), null);
  assert.strictEqual(getPanoramaAvailabilityStatus('campus-block-26', syntheticRegistry).status, 'broken');
  assert.strictEqual(
    getVerifiedPanoramaForLocation('campus-sports-complex', syntheticRegistry),
    null,
    'Reusing Main Gate URL on another ID must be rejected'
  );
  assert.strictEqual(
    getVerifiedPanoramaForLocation('bh1', syntheticRegistry),
    null,
    'verified_permission scene without hasVerifiedPermission=true must be rejected'
  );

  // 4. PlaceDetailsSheet contracts: verified gating + responsive wrapping
  const sheetSrc = read('src/components/sheet/PlaceDetailsSheet.tsx');
  assert(sheetSrc.includes('getPanoramaAvailabilityStatus'));
  assert(sheetSrc.includes('open-360-view-btn'));
  assert(sheetSrc.includes('verifiedPanorama && onOpen360View'));
  assert(sheetSrc.includes('no-360-tour-notice'));
  assert(sheetSrc.includes('flex-wrap items-center'), 'Action row must wrap cleanly so Share/360 stay accessible on narrow mobile');

  // 5. PanoramaViewerModal contracts: permission accuracy, Back/Escape, mobile Full Tour, equirectangular support
  const modalSrc = read('src/components/media/PanoramaViewerModal.tsx');
  assert(modalSrc.includes('panorama-viewer-modal'));
  assert(modalSrc.includes('close-360-view-btn'));
  assert(modalSrc.includes('panorama-iframe'));
  assert(modalSrc.includes('EquirectangularPanoramaCanvas'));
  assert(modalSrc.includes('open-full-tour-link'));
  const fullTourLinkMatch = modalSrc.match(/data-testid="open-full-tour-link"[\s\S]{0,220}/);
  assert(
    fullTourLinkMatch && !fullTourLinkMatch[0].includes('hidden '),
    'Open Full Tour link must remain visible on mobile viewports'
  );
  assert(!modalSrc.includes('Official Embed'), 'Must never display hardcoded misleading Official Embed claim');
  assert(modalSrc.includes("event.key === 'Escape'"));
  assert(modalSrc.includes('popstate') && modalSrc.includes('lpuPanoramaModal'));
  assert(modalSrc.includes('resolvePanoramaPermissionLabel'));

  // 6. App.tsx navigation & POI cleanup contracts
  const appSrc = read('src/App.tsx');
  assert(appSrc.includes('panoramaLocation'));
  assert(appSrc.includes('<PanoramaViewerModal'));
  assert(appSrc.includes('onOpen360View={(loc) => setPanoramaLocation(loc)}'));
  assert(appSrc.includes('isOpen={Boolean(panoramaLocation) && !isNavigating && !isPreviewing}'));
  const clearMatches = appSrc.match(/setPanoramaLocation\(null\)/g) || [];
  assert(
    clearMatches.length >= 6,
    `Expected setPanoramaLocation(null) in POI switch, preview, navigation start/stop, effect, and modal close (found ${clearMatches.length})`
  );

  console.log('✓ All upgraded 360° Virtual Tour tests passed!');
}

run();
