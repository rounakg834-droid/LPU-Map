const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function run() {
  console.log('=== Testing Compact Google Maps-Style Route Sheet UI ===');

  const cardSrc = read('src/components/navigation/DirectionsPreviewCard.tsx');
  const appSrc = read('src/App.tsx');
  const geoHookSrc = read('src/hooks/useGeolocation.ts');

  // 1. Draggable 3-state bottom sheet defaulting to compact collapsed state + safe-area inset
  assert.ok(cardSrc.includes("'collapsed' | 'half' | 'expanded'"), 'Sheet must define 3 states: collapsed, half, expanded');
  assert.ok(cardSrc.includes("useState<PreviewSheetState>('collapsed')"), 'Sheet must default to compact collapsed state');
  assert.ok(cardSrc.includes('sheet-drag-handle'), 'Mobile sheet must render a draggable handle');
  assert.ok(cardSrc.includes('env(safe-area-inset-bottom'), 'Sheet must respect mobile safe-area insets');

  // 2. Redundant & filler info removed
  assert.ok(!cardSrc.includes('{originLabel}'), 'Must not render redundant origin heading');
  assert.ok(!cardSrc.includes('Click Start to activate'), 'Must not render redundant Start footer text');
  assert.ok(!cardSrc.includes('Tap route on map or below'), 'Must not render redundant instructional label');
  assert.ok(!cardSrc.includes('Select Route'), 'Must not repeat Select Route button text on cards');
  assert.ok(!cardSrc.includes('{routePlan.notes}'), 'Must not render verbose routePlan.notes paragraph');
  assert.ok(!cardSrc.includes('{opt.routeSummary}'), 'Must not duplicate verbose routeSummary prose in route cards');

  // 3. Required compact UI & functional contracts preserved
  assert.ok(cardSrc.includes('NAVIGATION_MODES'), 'Travel mode selector preserved');
  assert.ok(cardSrc.includes('route-primary-summary'), 'Compact primary summary preserved');
  assert.ok(cardSrc.includes('route-options-panel') && cardSrc.includes('route-option-card-'), 'Route alternatives preserved');
  assert.ok(cardSrc.includes('Recommended') && cardSrc.includes('Selected'), 'Recommended and Selected badges preserved');
  assert.ok(cardSrc.includes('% footpath'), 'Real walking footpath percentage preserved');
  assert.ok(cardSrc.includes('relevantJunctions') && cardSrc.includes('junction-choices-panel'), 'Conditional upcoming junction choices implemented');
  assert.ok(cardSrc.includes('aria-expanded={showJunctions}'), 'Junction choices section is expandable');
  assert.ok(cardSrc.includes('accessibilityNotice') && cardSrc.includes('roadClosureNotice'), 'Required accessibility and closure notices preserved');
  assert.ok(cardSrc.includes('Start Navigation') && cardSrc.includes('START LIVE NAVIGATION'), 'Compact Start Navigation button implemented');
  assert.ok(cardSrc.includes('Live GPS Permission Required') && cardSrc.includes('Enable / Retry Live GPS') && cardSrc.includes('Retry Route'), 'GPS and route retry controls preserved');

  // 4. Pre-navigation GPS guard (single snapshot on preview vs continuous tracking only on Start Navigation)
  assert.ok(geoHookSrc.includes('requestSinglePosition') && geoHookSrc.includes('getCurrentPosition'), 'useGeolocation must expose single-fix requestSinglePosition');
  assert.ok(appSrc.includes('requestSinglePosition();'), 'handleGetDirections must avoid starting continuous watchPosition before Start Navigation');
  assert.ok(appSrc.includes('startTracking();'), 'handleStartNavigation must activate continuous GPS tracking');

  console.log('ALL COMPACT ROUTE SHEET UI TESTS PASSED!');
}

run();
