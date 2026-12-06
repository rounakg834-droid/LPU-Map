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

async function run() {
  console.log('Running LPU SOS Emergency System Verification Tests...');

  const {
    VERIFIED_EMERGENCY_CONTACTS,
    PRIMARY_EMERGENCY_CONTACT,
    EMERGENCY_CATEGORY_META,
  } = loadTs('src/types/emergency.ts');

  // 1. Verify all helpline categories and exact phone numbers
  const expectedActiveContacts = [
    // Medical
    { name: 'Uni Hospital Reception (24×7)', displayPhone: '01824-444079', category: 'medical', is24x7: true },
    { name: 'Uni Hospital Reception', displayPhone: '01824-501227', category: 'medical', is24x7: false },
    { name: 'Resident Medical Officer', displayPhone: '98784-26880', category: 'medical', is24x7: false },
    { name: 'Medical Officer', displayPhone: '98153-64977', category: 'medical', is24x7: false },
    { name: 'Nursing Staff', displayPhone: '75081-82840', category: 'medical', is24x7: false },
    { name: 'Nursing Staff', displayPhone: '97800-36450', category: 'medical', is24x7: false },
    // Security
    { name: 'Emergency Number (24×7)', displayPhone: '95011-10448', category: 'security', is24x7: true },
    { name: 'Security Emergency', displayPhone: '01824-444020', category: 'security', is24x7: false },
    { name: 'Chief Security Officer', displayPhone: '97800-05945', category: 'security', is24x7: false },
    { name: 'Chief Security Officer', displayPhone: '01824-444095', category: 'security', is24x7: false },
    { name: 'Senior Security Officer Sector 1', displayPhone: '98784-26874', category: 'security', is24x7: false },
    { name: 'Sector 1 Office', displayPhone: '01824-444365', category: 'security', is24x7: false },
    { name: 'Security Officer Sector 2', displayPhone: '98557-22332', category: 'security', is24x7: false },
    { name: 'Sector 2 Office', displayPhone: '01824-444272', category: 'security', is24x7: false },
    { name: 'Senior Security Officer Sector 3', displayPhone: '98766-44331', category: 'security', is24x7: false },
    { name: 'Sector 3 Office', displayPhone: '01824-444545', category: 'security', is24x7: false },
    { name: 'Senior Security Officer Sector 4', displayPhone: '98789-77600', category: 'security', is24x7: false },
    { name: 'Sector 4 Office', displayPhone: '01824-444035', category: 'security', is24x7: false },
    // Fire Department
    { name: 'Fire Tender (24×7)', displayPhone: '75081-83870', category: 'fire', is24x7: true },
    { name: 'Fire Department Landline', displayPhone: '01824-444201', category: 'fire', is24x7: false },
    // Anti-Ragging
    { name: 'Anti-Ragging Helpline', displayPhone: '98766-44331', category: 'anti_ragging', is24x7: false },
  ];

  const activeContacts = VERIFIED_EMERGENCY_CONTACTS.filter((c) => !c.verificationPending);
  const pendingContacts = VERIFIED_EMERGENCY_CONTACTS.filter((c) => c.verificationPending);

  assert.equal(activeContacts.length, expectedActiveContacts.length, 'Exactly 21 verified active helpline contacts');
  assert.equal(pendingContacts.length, 2, 'Two unclear fire entries must remain pending verification and inactive');
  for (const p of pendingContacts) {
    assert.equal(p.category, 'fire');
    assert.equal(p.phone, null, 'Pending verification fire entries must not invent phone numbers');
  }

  for (const exp of expectedActiveContacts) {
    const found = activeContacts.find(
      (c) => c.name === exp.name && c.displayPhone === exp.displayPhone && c.category === exp.category
    );
    assert.ok(found, `Missing helpline contact: ${exp.name} (${exp.displayPhone})`);
    assert.equal(found.is24x7, exp.is24x7, `24x7 flag mismatch for ${exp.name}`);
    assert.ok(found.phone && found.phone.startsWith('+91'), `Dialable E.164 phone expected for ${exp.name}`);
  }

  assert.equal(PRIMARY_EMERGENCY_CONTACT.displayPhone, '95011-10448');
  assert.ok(EMERGENCY_CATEGORY_META.medical && EMERGENCY_CATEGORY_META.security && EMERGENCY_CATEGORY_META.fire && EMERGENCY_CATEGORY_META.anti_ragging);

  // 2. Test tel: links, Google Maps URLs, share messages, SMS links, GPS retrieval & errors
  let mockGpsBehavior = 'granted';
  const mockGeolocationService = {
    getCurrentPosition(onSuccess, onError) {
      if (mockGpsBehavior === 'granted') {
        onSuccess({
          coords: { latitude: 31.253512, longitude: 75.703341, accuracy: 8.4 },
          timestamp: Date.now(),
        });
      } else if (mockGpsBehavior === 'denied') {
        onError('denied', 'Location permission was denied. Enable GPS access to share your coordinates.');
      } else if (mockGpsBehavior === 'timeout') {
        onError('timeout', 'GPS request timed out.');
      } else {
        onError('unavailable', 'GPS unavailable on this device.');
      }
    },
  };

  const {
    formatTelHref,
    buildGoogleMapsLocationLink,
    buildEmergencyShareMessage,
    buildSmsHref,
    requestCurrentEmergencyLocation,
    shareEmergencyLocation,
  } = loadTs('src/services/sosService.ts', {
    './geolocation': { geolocationService: mockGeolocationService },
  });

  // Every active phone formats to valid tel: link
  for (const c of activeContacts) {
    const href = formatTelHref(c.phone);
    assert.match(href, /^tel:\+91\d{10}$/, `Invalid tel link "${href}" for ${c.displayPhone}`);
  }

  // GPS retrieval success
  mockGpsBehavior = 'granted';
  const pos = await requestCurrentEmergencyLocation();
  const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
  const mapLink = buildGoogleMapsLocationLink(coords);
  assert.equal(mapLink, 'https://maps.google.com/?q=31.253512,75.703341');

  const msg = buildEmergencyShareMessage(coords);
  assert.ok(msg.includes('EMERGENCY! I need help at my current location.'));
  assert.ok(msg.includes(mapLink));
  assert.ok(msg.includes('31.253512, 75.703341'));

  // SMS fallback formatting with selected contact
  const smsHref = buildSmsHref(PRIMARY_EMERGENCY_CONTACT.phone, msg);
  assert.ok(smsHref.startsWith('sms:+919501110448?body='), 'SMS link targets selected contact with encoded body');
  assert.ok(decodeURIComponent(smsHref.split('?body=')[1]).includes(mapLink));

  // Web Share API supported vs fallback vs AbortError cancellation
  let sharedPayload = null;
  const webShareRes = await shareEmergencyLocation(coords, {
    share: async (payload) => {
      sharedPayload = payload;
    },
  });
  assert.equal(webShareRes.method, 'web_share');
  assert.equal(sharedPayload.url, mapLink);

  const cancelledRes = await shareEmergencyLocation(coords, {
    share: async () => {
      const e = new Error('Canceled');
      e.name = 'AbortError';
      throw e;
    },
  });
  assert.equal(cancelledRes.method, 'cancelled');

  const fallbackRes = await shareEmergencyLocation(coords, {});
  assert.equal(fallbackRes.method, 'sms_fallback');

  // GPS error paths (denied, timeout, unavailable)
  mockGpsBehavior = 'denied';
  await assert.rejects(requestCurrentEmergencyLocation(), (e) => e.status === 'denied');
  mockGpsBehavior = 'timeout';
  await assert.rejects(requestCurrentEmergencyLocation(), (e) => e.status === 'timeout');
  mockGpsBehavior = 'unavailable';
  await assert.rejects(requestCurrentEmergencyLocation(), (e) => e.status === 'unavailable');

  // 3. Verify UI wiring across EmergencyModal, CampusMap/MapControls, Campus3DMap, geolocation HTTPS check
  const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/emergency/EmergencyModal.tsx'), 'utf8');
  const geoSrc = fs.readFileSync(path.join(ROOT, 'src/services/geolocation.ts'), 'utf8');
  const mapControlsSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/MapControls.tsx'), 'utf8');
  const campus3dSrc = fs.readFileSync(path.join(ROOT, 'src/components/map/Campus3DMap.tsx'), 'utf8');

  assert.ok(modalSrc.includes('SOS Emergency Assistance'), 'Red SOS header title present');
  assert.ok(modalSrc.includes('Call Emergency'), 'Call Emergency action present');
  assert.ok(modalSrc.includes('Share My Location'), 'Share My Location action present');
  assert.ok(modalSrc.includes('Pending Verification'), 'Unclear fire contacts shown as pending verification');
  assert.ok(modalSrc.includes('Close emergency panel'), 'Accessible close button present');
  assert.ok(geoSrc.includes('isSecureEnvironment()'), 'Geolocation enforces HTTPS / localhost security');
  assert.ok(mapControlsSrc.includes('onOpenEmergencyModal'), '2D SOS button preserved');
  assert.ok(campus3dSrc.includes('onOpenEmergencyModal'), '3D SOS button preserved');

  console.log('ALL LPU SOS EMERGENCY SYSTEM TESTS PASSED');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
