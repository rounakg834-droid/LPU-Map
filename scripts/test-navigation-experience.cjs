const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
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
  const fn = new Function(
    'require',
    'module',
    'exports',
    'window',
    'navigator',
    'SpeechSynthesisUtterance',
    compiled.outputText
  );

  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    return {};
  };

  const windowObj = mocks.__window || {};
  const navObj = mocks.__navigator || {};
  const UtteranceCtor =
    mocks.__Utterance ||
    function MockUtterance(text) {
      this.text = text;
    };

  fn(customRequire, module, module.exports, windowObj, navObj, UtteranceCtor);
  return module.exports;
}

function encodePolyline6(points) {
  let previousLat = 0;
  let previousLng = 0;
  let encoded = '';
  const encodeValue = (value) => {
    let shifted = value < 0 ? ~(value << 1) : value << 1;
    while (shifted >= 0x20) {
      encoded += String.fromCharCode((0x20 | (shifted & 0x1f)) + 63);
      shifted >>= 5;
    }
    encoded += String.fromCharCode(shifted + 63);
  };

  for (const point of points) {
    const lat = Math.round(point.lat * 1e6);
    const lng = Math.round(point.lng * 1e6);
    encodeValue(lat - previousLat);
    encodeValue(lng - previousLng);
    previousLat = lat;
    previousLng = lng;
  }
  return encoded;
}

async function run() {
  console.log('Running Navigation Experience & Live Step Tracking Verification...');

  // 1. Verify Valhalla proxy passes streetNames and beginShapeIndex verbatim from Valhalla maneuvers
  const { pathToFileURL } = require('node:url');
  const handlerUrl = pathToFileURL(path.join(ROOT, 'server/valhallaProxyHandler.mjs')).href;
  const { computeValhallaRouteServer } = await import(handlerUrl);

  const p0 = { lat: 31.255, lng: 75.704 };
  const p1 = { lat: 31.256, lng: 75.704 }; // ~111m north
  const p2 = { lat: 31.256, lng: 75.7052 }; // ~114m east
  const encodedShape = encodePolyline6([p0, p1, p2]);

  const mockFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      trip: {
        status: 0,
        summary: { length: 0.225, time: 180 },
        legs: [
          {
            shape: encodedShape,
            summary: { length: 0.225, time: 180 },
            maneuvers: [
              {
                instruction: 'Walk north on University Road.',
                type: 1,
                length: 0.111,
                time: 90,
                begin_shape_index: 0,
                street_names: ['University Road'],
              },
              {
                instruction: 'Turn right toward UniMall.',
                type: 10,
                length: 0.114,
                time: 90,
                begin_shape_index: 1,
                street_names: ['Central Walkway'],
              },
              {
                instruction: 'You have arrived at your destination.',
                type: 4,
                length: 0,
                time: 0,
                begin_shape_index: 2,
              },
            ],
          },
        ],
      },
    }),
  });

  const valhallaRes = await computeValhallaRouteServer(
    {
      origin: p0,
      destination: p2,
      mode: 'walking',
    },
    {
      baseUrl: 'http://valhalla.internal:8002',
      fetchImpl: mockFetch,
    }
  );

  assert.equal(valhallaRes.httpStatus, 200);
  assert.equal(valhallaRes.body.route.steps.length, 3);
  assert.deepEqual(valhallaRes.body.route.steps[0].streetNames, ['University Road']);
  assert.equal(valhallaRes.body.route.steps[0].beginShapeIndex, 0);
  assert.deepEqual(valhallaRes.body.route.steps[1].streetNames, ['Central Walkway']);
  assert.equal(valhallaRes.body.route.steps[1].beginShapeIndex, 1);
  assert.equal(valhallaRes.body.route.steps[2].beginShapeIndex, 2);

  // 1b. Verify routingService.calculateRemainingDistanceAlongRoute tracks step progress & per-step distances
  const { routingService } = loadTranspiledCommonJs('src/services/routingService.ts', {
    './roadNetworkService': {
      roadNetworkService: {
        buildRoutingGraph: () => ({ nodes: {}, edges: [] }),
      },
    },
    './roadClosureService': { roadClosureService: {} },
    './routeQualityService': { routeQualityService: {} },
    './googleMapsService': { googleMapsService: {} },
    './geoapifyService': { geoapifyService: {} },
    './valhallaService': { valhallaService: {} },
  });

  const samplePlan = {
    origin: p0,
    destination: {
      id: 'unimall',
      name: 'UniMall',
      shortName: 'UniMall',
      category: 'commercial',
      coordinates: p2,
      searchTags: [],
    },
    mode: 'walking',
    status: 'available',
    sourceEngine: 'valhalla',
    distanceMeters: 225,
    estimatedTimeMinutes: 3,
    pathCoordinates: [p0, p1, p2],
    instructions: [
      {
        id: 'valhalla_inst_0',
        instruction: 'Walk north on University Road.',
        maneuver: 'depart',
        distanceMeters: 111,
        durationSeconds: 90,
        coordinates: p0,
        pathName: 'University Road',
        startShapeIndex: 0,
      },
      {
        id: 'valhalla_inst_1',
        instruction: 'Turn right toward UniMall.',
        maneuver: 'turn_right',
        distanceMeters: 114,
        durationSeconds: 90,
        coordinates: p1,
        pathName: 'Central Walkway',
        startShapeIndex: 1,
      },
      {
        id: 'valhalla_inst_2',
        instruction: 'You have arrived at your destination.',
        maneuver: 'arrive',
        distanceMeters: 0,
        durationSeconds: 0,
        coordinates: p2,
        pathName: 'UniMall',
        startShapeIndex: 2,
      },
    ],
    isVerifiedRoute: false,
  };

  // Start of route (no GPS lock yet) -> step 0 active, distance > 100m
  const initialProgress = routingService.calculateRemainingDistanceAlongRoute(null, samplePlan);
  assert.equal(initialProgress.nextStepIndex, 0);
  assert.ok(initialProgress.distanceToNextManeuver >= 100);
  assert.equal(initialProgress.stepRemainingDistances[0], initialProgress.distanceToNextManeuver);
  assert.equal(initialProgress.stepRemainingDistances[1], 114);

  // Midpoint along step 0 (~45m walked north) -> step 0 remains active (does NOT stall or count upward), ~66m remaining
  const midStep0 = { lat: 31.2554, lng: 75.704 };
  const midProgress = routingService.calculateRemainingDistanceAlongRoute(midStep0, samplePlan);
  assert.equal(midProgress.nextStepIndex, 0);
  assert.ok(
    midProgress.distanceToNextManeuver > 50 && midProgress.distanceToNextManeuver < 80,
    `Expected ~66m to turn, got ${midProgress.distanceToNextManeuver}`
  );
  assert.equal(midProgress.stepRemainingDistances[0], midProgress.distanceToNextManeuver);

  // After turning onto step 1 (~40m east of p1) -> step 0 marked 0m/done, step 1 active with ~75m left
  const onStep1 = { lat: 31.256, lng: 75.7044 };
  const step1Progress = routingService.calculateRemainingDistanceAlongRoute(onStep1, samplePlan);
  assert.equal(step1Progress.nextStepIndex, 1);
  assert.equal(step1Progress.stepRemainingDistances[0], 0);
  assert.equal(step1Progress.stepRemainingDistances[1], step1Progress.distanceToNextManeuver);
  assert.ok(
    step1Progress.distanceToNextManeuver > 60 && step1Progress.distanceToNextManeuver < 90,
    `Expected ~75m remaining on step 1, got ${step1Progress.distanceToNextManeuver}`
  );

  // Within 10m of destination -> final arrive step activates
  const nearArrival = { lat: 31.256, lng: 75.70515 };
  const arrivalProgress = routingService.calculateRemainingDistanceAlongRoute(nearArrival, samplePlan);
  assert.equal(arrivalProgress.nextStepIndex, 2);
  assert.equal(arrivalProgress.stepRemainingDistances[0], 0);
  assert.equal(arrivalProgress.stepRemainingDistances[1], 0);
  assert.equal(midProgress.isOffRoute, false, 'On-route GPS fix must not trigger off-route');

  // > 35m off route triggers off-route flag for live route recalculation
  const offRouteCoord = { lat: 31.2554, lng: 75.7034 }; // ~57m west of p0-p1 corridor
  const offRouteProgress = routingService.calculateRemainingDistanceAlongRoute(offRouteCoord, samplePlan);
  assert.equal(offRouteProgress.isOffRoute, true, 'Off-route GPS fix (>35m) must flag isOffRoute');

  // 1c. Verify GeolocationService watchPosition, permission denial, transient timeout, and weak-signal handling
  let capturedWatchSuccess = null;
  let capturedWatchError = null;
  let watchCleared = false;
  const mockNav = {
    geolocation: {
      watchPosition: (onSuccess, onError) => {
        capturedWatchSuccess = onSuccess;
        capturedWatchError = onError;
        return 42;
      },
      clearWatch: () => {
        watchCleared = true;
      },
    },
  };
  const { geolocationService } = loadTranspiledCommonJs('src/services/geolocation.ts', {
    __window: {
      location: { hostname: 'localhost' },
      isSecureContext: true,
    },
    __navigator: mockNav,
  });

  const geoEvents = [];
  const watchId = geolocationService.startTracking({
    onSuccess: (p) => geoEvents.push({ kind: 'pos', lat: p.coords.latitude }),
    onError: (status, msg) => geoEvents.push({ kind: 'err', status, msg }),
    onWarning: (status, msg) => geoEvents.push({ kind: 'warn', status, msg }),
  });
  assert.equal(watchId, 42);

  capturedWatchSuccess({
    coords: { latitude: 31.2552, longitude: 75.704, accuracy: 8, altitude: null, altitudeAccuracy: null, heading: 5, speed: 1.2 },
    timestamp: Date.now(),
  });
  capturedWatchSuccess({
    coords: { latitude: 31.2553, longitude: 75.704, accuracy: 80, altitude: null, altitudeAccuracy: null, heading: null, speed: 0 },
    timestamp: Date.now(),
  });
  capturedWatchError({ code: 3, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: 'Timeout' });
  capturedWatchError({ code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: 'Denied' });
  geolocationService.stopTracking();

  assert.equal(geoEvents[0].kind, 'pos');
  assert.ok(geoEvents.some((e) => e.kind === 'warn' && e.status === 'weak_signal'));
  assert.ok(geoEvents.some((e) => e.kind === 'err' && e.status === 'timeout'));
  assert.ok(geoEvents.some((e) => e.kind === 'err' && e.status === 'denied'));
  assert.equal(watchCleared, true);

  // 2. Verify VoiceNavigationService synchronization with active steps & thresholds
  const spokenTexts = [];
  let cancelCount = 0;
  const mockSpeechSynthesis = {
    speaking: false,
    cancel: () => {
      cancelCount += 1;
    },
    speak: (utterance) => {
      spokenTexts.push(utterance.text);
    },
    getVoices: () => [{ lang: 'en-US', name: 'MockVoice' }],
  };

  const MockUtterance = function (text) {
    this.text = text;
    this.rate = 1;
    this.pitch = 1;
    this.volume = 1;
    this.lang = 'en-US';
  };

  const { voiceNavigationService } = loadTranspiledCommonJs(
    'src/services/voiceNavigationService.ts',
    {
      __window: {
        speechSynthesis: mockSpeechSynthesis,
        SpeechSynthesisUtterance: MockUtterance,
      },
      __Utterance: MockUtterance,
    }
  );

  const step0 = {
    id: 'step_0',
    instruction: 'Walk north on University Road.',
    maneuver: 'depart',
    distanceMeters: 150,
    durationSeconds: 110,
    coordinates: { lat: 31.255, lng: 75.704 },
    pathName: 'University Road',
  };
  const step1 = {
    id: 'step_1',
    instruction: 'Turn right toward UniMall.',
    maneuver: 'turn_right',
    distanceMeters: 90,
    durationSeconds: 70,
    coordinates: { lat: 31.256, lng: 75.704 },
    pathName: 'Central Walkway',
  };
  const stepArrive = {
    id: 'step_2',
    instruction: 'Arrive at UniMall',
    maneuver: 'arrive',
    distanceMeters: 0,
    durationSeconds: 0,
    coordinates: { lat: 31.256, lng: 75.7055 },
    pathName: 'UniMall',
  };

  voiceNavigationService.resetNavigationState();
  voiceNavigationService.setMuted(false);
  voiceNavigationService.setPaused(false);
  spokenTexts.length = 0;

  // Departure announces step 0 without duplicating on subsequent GPS ticks at far distance
  voiceNavigationService.announceDeparture(step0);
  assert.equal(spokenTexts.length, 1);
  assert.ok(spokenTexts[0].includes('Walk north on University Road'));

  voiceNavigationService.announceActiveStep(step0, step1, 120);
  assert.equal(spokenTexts.length, 1, 'Step 0 already announced on departure');

  voiceNavigationService.announceActiveStep(step0, step1, 100);
  assert.equal(spokenTexts.length, 1, 'Same active step should not re-announce repeatedly');

  // Approaching turn thresholds (<= 45m and <= 15m) announce next instruction
  voiceNavigationService.announceActiveStep(step0, step1, 40);
  assert.equal(spokenTexts.length, 2);
  assert.ok(spokenTexts[1].toLowerCase().includes('in 40 meters, turn right toward unimall'));

  voiceNavigationService.announceActiveStep(step0, step1, 12);
  assert.equal(spokenTexts.length, 3);
  assert.ok(spokenTexts[2].includes('Turn right toward UniMall.') && spokenTexts[2].includes('now'));

  // Transitioning to step 1 speaks the newly highlighted instruction immediately
  voiceNavigationService.announceActiveStep(step1, stepArrive, 85);
  assert.equal(spokenTexts.length, 4);
  assert.ok(spokenTexts[3].includes('Turn right toward UniMall'));

  // Arrival deduplication until reset
  voiceNavigationService.announceArrival('UniMall');
  voiceNavigationService.announceArrival('UniMall');
  assert.equal(spokenTexts.length, 5);
  assert.ok(spokenTexts[4].includes('arrived at UniMall'));

  voiceNavigationService.resetNavigationState();
  voiceNavigationService.announceArrival('UniMall');
  assert.equal(spokenTexts.length, 6);
  assert.ok(cancelCount >= 1);

  // Mute / unmute voice guidance check
  voiceNavigationService.setMuted(true);
  voiceNavigationService.announceActiveStep(step1, stepArrive, 50);
  assert.equal(spokenTexts.length, 6, 'Muted voice navigation must not speak instructions');
  voiceNavigationService.setMuted(false);
  voiceNavigationService.resetNavigationState();
  voiceNavigationService.announceActiveStep(step1, stepArrive, 50);
  assert.equal(spokenTexts.length, 7, 'Unmuting restores spoken instructions');

  // 3. Verify UI components & App.tsx wire step tracking, expandable journey list, voice sync, and arrival screen
  const turnCardCode = fs.readFileSync(
    path.join(ROOT, 'src/components/navigation/NavigationTurnCard.tsx'),
    'utf8'
  );
  assert.ok(turnCardCode.includes('instructions'), 'NavigationTurnCard must accept full instructions list');
  assert.ok(turnCardCode.includes('currentStepIndex'), 'NavigationTurnCard must accept currentStepIndex');
  assert.ok(turnCardCode.includes('stepRemainingDistances'), 'NavigationTurnCard must display per-step remaining distances');
  assert.ok(turnCardCode.includes('isStepsExpanded'), 'NavigationTurnCard must support expandable steps panel');
  assert.ok(turnCardCode.includes('aria-current'), 'Active instruction row must be marked with aria-current');
  assert.ok(turnCardCode.includes('Current'), 'Active step badge should highlight the current step');
  assert.ok(turnCardCode.includes('isNext') && turnCardCode.includes('Next'), 'Next maneuver step must also be highlighted');

  const stepsModalCode = fs.readFileSync(
    path.join(ROOT, 'src/components/navigation/NavigationStepsModal.tsx'),
    'utf8'
  );
  assert.ok(stepsModalCode.includes('currentStepIndex'), 'NavigationStepsModal must highlight active step');
  assert.ok(stepsModalCode.includes('stepRemainingDistances'), 'NavigationStepsModal must show live remaining distances');
  assert.ok(stepsModalCode.includes('isNext') && stepsModalCode.includes('Next'), 'NavigationStepsModal must highlight next step');

  const bottomBarCode = fs.readFileSync(
    path.join(ROOT, 'src/components/navigation/NavigationBottomBar.tsx'),
    'utf8'
  );
  assert.ok(bottomBarCode.includes('Arrive {getETAString()}'), 'Bottom navigation bar must display explicit arrival time');
  assert.ok(bottomBarCode.includes('formattedDistance'), 'Bottom navigation bar must display remaining distance');
  assert.ok(bottomBarCode.includes('onRecenter') && bottomBarCode.includes('onToggleMute'), 'Bottom bar must provide recenter and mute controls');
  assert.ok(bottomBarCode.includes('Re-centre'), 'Bottom bar must expose a clear Re-centre button');
  assert.ok(bottomBarCode.includes('navigationStatusLabel') && bottomBarCode.includes('alertMessage'), 'Bottom bar must render clear navigation status and error alerts');
  assert.ok(bottomBarCode.includes('w-11 h-11') && bottomBarCode.includes('min-h-[44px]'), 'Mobile controls must provide >=44px Android tap targets');

  const campusMapCode = fs.readFileSync(
    path.join(ROOT, 'src/components/map/CampusMap.tsx'),
    'utf8'
  );
  assert.ok(campusMapCode.includes('#3b82f6'), 'CampusMap must render blue route line');
  assert.ok(campusMapCode.includes('data-role="heading-cone"'), 'CampusMap idle dot must support heading cone');
  assert.ok(campusMapCode.includes('data-role="nav-arrow-puck"'), 'CampusMap must render white directional arrow on blue puck during active navigation');
  assert.ok(campusMapCode.includes('data-role="idle-location-dot"'), 'CampusMap must keep normal location dot when navigation is inactive');
  assert.ok(
    campusMapCode.includes('compassHeading !== null') &&
      campusMapCode.includes('movementBearing !== null') &&
      campusMapCode.includes('gpsMovementBearingRef'),
    'CampusMap arrow must prioritize compass heading and fall back to GPS/displacement movement direction'
  );
  assert.ok(campusMapCode.includes('setRotationAlignment') && campusMapCode.includes('setRotation('), 'CampusMap marker must align and rotate cleanly above map layers');
  assert.ok(campusMapCode.includes("zIndex = '40'"), 'CampusMap navigation arrow must sit above route line and other markers');
  assert.ok(campusMapCode.includes('if (isPreviewing)'), 'CampusMap should fit route bounds on preview without snapping back during manual navigation pan');
  assert.ok(campusMapCode.includes('onSelectLocationRef'), 'CampusMap should keep callbacks in refs to avoid recreating POI markers');

  // Verify no MapLibre root marker element overrides position:absolute or transform:translate(...)
  const campus3dCode = fs.readFileSync(
    path.join(ROOT, 'src/components/map/Campus3DMap.tsx'),
    'utf8'
  );
  for (const [label, code] of [
    ['CampusMap.tsx', campusMapCode],
    ['Campus3DMap.tsx', campus3dCode],
  ]) {
    const rootMarkerLines = code
      .split(/\r?\n/)
      .filter((line) => /\b(el|destEl|startEl|accessEl|clusterEl)\.className\s*=/.test(line));
    assert.ok(rootMarkerLines.length > 0, `${label} must define root MapLibre marker classNames`);
    for (const line of rootMarkerLines) {
      assert.ok(
        !/\b(relative|transition-transform|hover:scale-|animate-bounce)\b/.test(line),
        `${label} root MapLibre marker className must not override position or transform: ${line.trim()}`
      );
    }
  }

  const orientationCode = fs.readFileSync(
    path.join(ROOT, 'src/hooks/useDeviceOrientation.ts'),
    'utf8'
  );
  assert.ok(
    orientationCode.includes('deviceorientationabsolute') &&
      orientationCode.includes('e.absolute === true') &&
      orientationCode.includes('smoothedHeadingRef'),
    'Device orientation must filter non-absolute events and apply circular smoothing'
  );

  const geoHookCode = fs.readFileSync(
    path.join(ROOT, 'src/hooks/useGeolocation.ts'),
    'utf8'
  );
  assert.ok(
    geoHookCode.includes("errStatus === 'denied'") && geoHookCode.includes('clearCurrentWatch'),
    'useGeolocation should keep watchPosition alive across transient mobile timeouts'
  );

  const routingCode = fs.readFileSync(
    path.join(ROOT, 'src/services/routingService.ts'),
    'utf8'
  );
  assert.ok(routingCode.includes('stepRemainingDistances'), 'routingService must compute per-step remaining distances');
  assert.ok(routingCode.includes('startShapeIndex'), 'routingService must align maneuvers using Valhalla shape indices');

  const appCode = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(appCode.includes('isJourneyStepsExpanded'), 'App.tsx must track expandable journey steps state');
  assert.ok(appCode.includes('announceActiveStep'), 'App.tsx must synchronize voice guidance with active step');
  assert.ok(appCode.includes('resetNavigationState'), 'App.tsx must reset voice tracking on start and stop');
  assert.ok(appCode.includes('!hasArrived && activeRoute'), 'Top NavigationTurnCard should hide once arrival screen appears');
  assert.ok(appCode.includes('Review Steps'), 'Arrival screen should let users review completed route steps');
  assert.ok(appCode.includes('roadBearing={navigationRouteDetails?.roadBearing}'), 'App.tsx must pass active route segment bearing to CampusMap');
  assert.ok(appCode.includes('rerouteErrorMessage') && appCode.includes("setRerouteStatus('failed')"), 'App.tsx must surface clear error feedback if live recalculation fails');
  assert.ok(appCode.includes('requestOrientationPermission()'), 'App.tsx must request orientation permission on navigation start');

  console.log('ALL NAVIGATION EXPERIENCE TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
