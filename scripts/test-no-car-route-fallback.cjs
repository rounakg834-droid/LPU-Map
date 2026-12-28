const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const ReactDOMServer = require('react-dom/server');

const ROOT = path.resolve(__dirname, '..');

function loadTs(relativePath, mocks = {}) {
  const fullPath = path.join(ROOT, relativePath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', compiled.outputText);
  const customRequire = (id) => {
    if (Object.prototype.hasOwnProperty.call(mocks, id)) {
      return mocks[id];
    }
    if (id === 'react' || id === 'react/jsx-runtime' || id === 'react/jsx-dev-runtime') {
      return require(id);
    }
    if (id === 'lucide-react') {
      return new Proxy(
        {},
        {
          get: (_target, prop) => (props) =>
            React.createElement('span', { 'data-icon': String(prop), className: props?.className }),
        }
      );
    }
    if (id.endsWith('.json')) {
      return JSON.parse(fs.readFileSync(path.resolve(path.dirname(fullPath), id), 'utf8'));
    }
    if (id.startsWith('.')) {
      const base = path.resolve(path.dirname(fullPath), id);
      for (const ext of ['.ts', '.tsx', '.js']) {
        if (fs.existsSync(base + ext)) {
          return loadTs(path.relative(ROOT, base + ext), mocks);
        }
      }
    }
    return {};
  };
  fn(customRequire, mod, mod.exports);
  return mod.exports;
}

async function run() {
  console.log('=== Testing No Car Route Available Fallback & Switch to Bike Flow ===');

  const store = new Map();
  global.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  let valhallaCalls = 0;

  const { CUSTOM_CAMPUS_BUILDINGS } = loadTs('src/data/customCampusBuildings.ts');
  const { CAMPUS_LOCATIONS } = loadTs('src/data/locations.ts', {
    './customCampusBuildings': { CUSTOM_CAMPUS_BUILDINGS },
  });
  const { CAMPUS_ROAD_NETWORK } = loadTs('src/data/campusRoadNetwork.ts');
  const { roadNetworkService } = loadTs('src/services/roadNetworkService.ts', {
    '../data/campusRoadNetwork': { CAMPUS_ROAD_NETWORK },
    './authService': { authService: { getSession: () => null, isAdmin: () => false } },
  });
  const { routeQualityService } = loadTs('src/services/routeQualityService.ts', {
    './roadNetworkService': { roadNetworkService },
  });

  const routingExports = loadTs('src/services/routingService.ts', {
    './roadNetworkService': { roadNetworkService },
    './roadClosureService': { roadClosureService: { getActiveClosures: () => [] } },
    './routeQualityService': { routeQualityService },
    './googleMapsService': { googleMapsService: {} },
    './geoapifyService': { geoapifyService: { isConfigured: () => false } },
    '../data/locations': { CAMPUS_LOCATIONS },
    './valhallaService': {
      valhallaService: {
        calculateRoute: async (origin, target, mode) => {
          valhallaCalls += 1;
          if (mode === 'wheelchair') {
            return {
              status: 'UNSUPPORTED_MODE',
              errorCode: 'UNSUPPORTED_MODE',
              errorMessage: 'Wheelchair unsupported',
              pathCoordinates: [],
              distanceMeters: 0,
              durationSeconds: 0,
              steps: [],
            };
          }
          return {
            status: 'OK',
            pathCoordinates: [origin, target],
            distanceMeters: 520,
            durationSeconds: 260,
            steps: [
              {
                instruction: 'Proceed along route',
                maneuverType: 1,
                distanceMeters: 520,
                durationSeconds: 260,
                coordinates: origin,
              },
            ],
          };
        },
      },
    },
  });

  const {
    RoutingService,
    NAVIGATION_MODES,
    isConfirmedNoCarRoute,
    NO_CAR_ROUTE_TITLE,
    NO_CAR_ROUTE_MESSAGE,
  } = routingExports;

  const router = new RoutingService();
  const loc = (id) => CAMPUS_LOCATIONS.find((l) => l.id === id);

  const sharedRoutingMock = {
    NAVIGATION_MODES,
    routingService: router,
    isConfirmedNoCarRoute,
    NO_CAR_ROUTE_TITLE,
    NO_CAR_ROUTE_MESSAGE,
  };

  const { DirectionsPreviewCard } = loadTs('src/components/navigation/DirectionsPreviewCard.tsx', {
    '../../services/routingService': sharedRoutingMock,
  });
  const { ModeSelector } = loadTs('src/components/navigation/ModeSelector.tsx', {
    '../../services/routingService': sharedRoutingMock,
  });

  const renderCard = (props) =>
    ReactDOMServer.renderToStaticMarkup(
      React.createElement(DirectionsPreviewCard, {
        destination: loc('gate-2'),
        routePlan: null,
        routeOptions: [],
        selectedRouteIndex: 0,
        isLoading: false,
        selectedMode: 'car',
        onSelectMode: () => {},
        onStartNavigation: () => {},
        onClose: () => {},
        onRetryGps: () => {},
        onRetryRoute: () => {},
        ...props,
      })
    );

  // 1. Car route available -> normal route UI, NO "No Car Route Available" banner
  const sportsOrigin = { lat: 31.2504, lng: 75.7022 };
  const carOk = await router.calculateRouteOptions(sportsOrigin, loc('unimall'), 'car', 'valhalla');
  assert.equal(carOk.primaryRoute.status, 'available');
  assert.equal(isConfirmedNoCarRoute(carOk.primaryRoute, 'car'), false);
  const okHtml = renderCard({
    destination: loc('unimall'),
    routePlan: carOk.primaryRoute,
    routeOptions: carOk.routes,
    selectedMode: 'car',
  });
  assert.ok(okHtml.includes('route-primary-summary'), 'Available Car route must render normal route summary');
  assert.ok(!okHtml.includes('No Car Route Available'), 'Available Car route must not show fallback banner');
  assert.ok(!okHtml.includes('Switch to Bike'), 'Available Car route must not show Switch to Bike button');

  // 2. Car route genuinely unavailable (destination lacks Car road access, or origin > 150m from Car road, or GRAPH_DISCONNECTED)
  const gate2Car = await router.calculateRouteOptions(sportsOrigin, loc('gate-2'), 'car', 'valhalla');
  assert.equal(gate2Car.primaryRoute.status, 'unavailable');
  assert.equal(gate2Car.primaryRoute.errorCode, 'NO_VEHICLE_ACCESS');
  assert.equal(gate2Car.primaryRoute.mode, 'car', 'Must never auto-switch mode without user click');
  assert.equal(isConfirmedNoCarRoute(gate2Car.primaryRoute, 'car'), true);

  const gate2FailHtml = renderCard({
    destination: loc('gate-2'),
    routePlan: gate2Car.primaryRoute,
    selectedMode: 'car',
  });
  assert.ok(gate2FailHtml.includes('no-car-route-fallback'), 'DirectionsPreviewCard must render no-car-route-fallback');
  assert.ok(gate2FailHtml.includes('No Car Route Available'), 'Must display No Car Route Available title');
  assert.ok(
    gate2FailHtml.includes('A car-accessible route is not available for this destination. Please switch to Bike mode.'),
    'Must display exact required fallback explanation'
  );
  assert.ok(gate2FailHtml.includes('switch-to-bike-btn') && gate2FailHtml.includes('Switch to Bike'));

  const bh11Car = await router.calculateRouteOptions(loc('bh11').coordinates, loc('unimall'), 'car', 'valhalla');
  assert.equal(bh11Car.primaryRoute.status, 'unavailable');
  assert.equal(bh11Car.primaryRoute.errorCode, 'NO_VEHICLE_ACCESS');
  assert.equal(isConfirmedNoCarRoute(bh11Car.primaryRoute, 'car'), true);

  const disconnectedCarPlan = {
    ...gate2Car.primaryRoute,
    errorCode: 'GRAPH_DISCONNECTED',
    status: 'unavailable',
  };
  assert.equal(isConfirmedNoCarRoute(disconnectedCarPlan, 'car'), true);

  // Verify DirectionsPreviewCard & ModeSelector switch button wiring and handler preservation
  const cardSrc = fs.readFileSync(path.join(ROOT, 'src/components/navigation/DirectionsPreviewCard.tsx'), 'utf8');
  const modeSelSrc = fs.readFileSync(path.join(ROOT, 'src/components/navigation/ModeSelector.tsx'), 'utf8');
  const appSrc = fs.readFileSync(path.join(ROOT, 'src/App.tsx'), 'utf8');
  assert.ok(cardSrc.includes("onClick={() => onSelectMode('bike')}"));
  assert.ok(modeSelSrc.includes("onClick={() => onSelectMode('bike')}"));
  assert.ok(modeSelSrc.includes('isConfirmedNoCarRoute(routePlan, currentMode)'));
  assert.ok(
    appSrc.includes('requestPreviewRoute(userCoords, previewDestination, newMode, activeRoutingEngine)'),
    'handlePreviewModeChange must preserve origin and destination when switching to Bike'
  );

  // Also verify ModeSelector SSR render cleanly
  const modeSelHtml = ReactDOMServer.renderToStaticMarkup(
    React.createElement(ModeSelector, {
      currentMode: 'car',
      onSelectMode: () => {},
      destination: loc('gate-2'),
      userCoords: sportsOrigin,
      onStartNavigation: () => {},
      onRequestGps: () => {},
      preferEngine: 'campus',
    })
  );
  assert.ok(modeSelHtml && modeSelHtml.includes('Drive'), 'ModeSelector renders cleanly');

  // 3. Switching to Bike recalculates with the EXACT same origin & destination (using Bike white-road logic)
  const bikeSwitchRes = await router.calculateRouteOptions(bh11Car.primaryRoute.origin, bh11Car.primaryRoute.destination, 'bike', 'valhalla');
  assert.equal(bikeSwitchRes.primaryRoute.status, 'available', 'Bike route from same BH11 origin to UniMall must succeed');
  assert.equal(bikeSwitchRes.primaryRoute.mode, 'bike');
  assert.equal(bikeSwitchRes.primaryRoute.destination.id, 'unimall');
  assert.deepEqual(bikeSwitchRes.primaryRoute.origin, bh11Car.primaryRoute.origin);

  // 4. Temporary routing errors, loading, GPS permission issues, closures, and Building 41 must NOT trigger No Car Route fallback
  const tempErrorPlan = {
    origin: sportsOrigin,
    destination: loc('unimall'),
    mode: 'car',
    status: 'error',
    errorCode: 'ROUTING_ERROR',
    distanceMeters: 0,
    estimatedTimeMinutes: 0,
    pathCoordinates: [],
    instructions: [],
    isVerifiedRoute: false,
    unreachableReason: 'Temporary network timeout',
  };
  assert.equal(isConfirmedNoCarRoute(tempErrorPlan, 'car'), false);
  const errHtml = renderCard({
    destination: loc('unimall'),
    routePlan: tempErrorPlan,
    selectedMode: 'car',
  });
  assert.ok(!errHtml.includes('No Car Route Available'), 'Temporary routing error must NOT show No Car Route Available');
  assert.ok(errHtml.includes('Routing Error'), 'Temporary routing error must keep Routing Error heading');

  const gpsRequiredPlan = {
    ...gate2Car.primaryRoute,
    errorCode: 'GPS_REQUIRED',
    requiresGpsPermission: true,
    unreachableReason: 'GPS permission denied',
  };
  assert.equal(isConfirmedNoCarRoute(gpsRequiredPlan, 'car'), false);
  const gpsHtml = renderCard({
    destination: loc('gate-2'),
    routePlan: gpsRequiredPlan,
    selectedMode: 'car',
  });
  assert.ok(!gpsHtml.includes('No Car Route Available'), 'GPS required error must NOT show No Car Route Available');
  assert.ok(gpsHtml.includes('Live GPS Permission Required'));

  const loadingHtml = renderCard({
    destination: loc('gate-2'),
    routePlan: gate2Car.primaryRoute,
    isLoading: true,
    selectedMode: 'car',
  });
  assert.ok(!loadingHtml.includes('No Car Route Available'), 'Loading state must NOT show No Car Route Available');

  const closurePlan = {
    ...gate2Car.primaryRoute,
    errorCode: 'ROAD_CLOSURE',
    unreachableReason: 'Verified route unavailable: Pathway closed due to active campus road maintenance.',
  };
  assert.equal(isConfirmedNoCarRoute(closurePlan, 'car'), false);

  const b41Plan = await router.calculateRouteOptions(sportsOrigin, loc('building-41'), 'car', 'valhalla');
  assert.equal(isConfirmedNoCarRoute(b41Plan.primaryRoute, 'car'), false, 'Building 41 pending confirmation affects all modes');

  // 5. Walking, Bike, and Wheelchair routing remain completely unchanged
  valhallaCalls = 0;
  const walkRes = await router.calculateRouteOptions(sportsOrigin, loc('unimall'), 'walking', 'valhalla');
  assert.equal(walkRes.primaryRoute.status, 'available');
  assert.equal(walkRes.primaryRoute.sourceEngine, 'valhalla');

  const bikeRes = await router.calculateRouteOptions(sportsOrigin, loc('unimall'), 'bike', 'valhalla');
  assert.equal(bikeRes.primaryRoute.status, 'available');
  assert.equal(bikeRes.primaryRoute.sourceEngine, 'campus_graph');

  const wcRes = await router.calculateRouteOptions(sportsOrigin, loc('gate-1'), 'wheelchair', 'valhalla');
  assert.equal(wcRes.primaryRoute.status, 'unavailable');
  assert.equal(wcRes.primaryRoute.errorCode, 'NO_WHEELCHAIR_PATHWAY');
  assert.equal(isConfirmedNoCarRoute(wcRes.primaryRoute, 'wheelchair'), false);

  console.log('ALL NO CAR ROUTE FALLBACK & SWITCH TO BIKE TESTS PASSED (100% OK)');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
