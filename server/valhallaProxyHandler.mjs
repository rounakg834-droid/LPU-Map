const DEFAULT_TIMEOUT_MS = 8000;
const MAX_TIMEOUT_MS = 15000;
const MAX_REQUEST_BYTES = 64 * 1024;
const NO_ROUTE_CODES = new Set([442, 443]);

export function mapNavigationModeToValhallaCosting(mode) {
  switch (mode) {
    case 'walking':
      return { supported: true, costing: 'pedestrian' };
    case 'bike':
      return { supported: true, costing: 'bicycle' };
    case 'car':
      return { supported: true, costing: 'auto' };
    default:
      return {
        supported: false,
        errorCode: 'UNSUPPORTED_MODE',
        message: 'Valhalla routing is available for walking, cycling, and driving only. Use the verified campus graph for accessible routing.',
      };
  }
}

function isValidCoordinate(coord) {
  return (
    coord &&
    typeof coord.lat === 'number' &&
    typeof coord.lng === 'number' &&
    Number.isFinite(coord.lat) &&
    Number.isFinite(coord.lng) &&
    coord.lat >= -90 &&
    coord.lat <= 90 &&
    coord.lng >= -180 &&
    coord.lng <= 180
  );
}

function decodePolyline6(encoded) {
  if (typeof encoded !== 'string' || encoded.length === 0) return [];

  const coordinates = [];
  let index = 0;
  let latitude = 0;
  let longitude = 0;

  const readDelta = () => {
    let result = 0;
    let shift = 0;
    let complete = false;

    while (index < encoded.length) {
      const value = encoded.charCodeAt(index++) - 63;
      if (value < 0 || value > 63 || shift > 30) throw new Error('Invalid encoded route geometry.');
      result |= (value & 0x1f) << shift;
      shift += 5;
      if (value < 0x20) {
        complete = true;
        break;
      }
    }

    if (!complete) throw new Error('Truncated encoded route geometry.');
    return result & 1 ? ~(result >> 1) : result >> 1;
  };

  while (index < encoded.length) {
    latitude += readDelta();
    longitude += readDelta();
    const lat = latitude / 1e6;
    const lng = longitude / 1e6;
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      throw new Error('Route geometry contains invalid coordinates.');
    }
    coordinates.push({ lat, lng });
  }

  return coordinates;
}

function normalizeValhallaTrip(trip, fallbackErrorCode) {
  if (trip && Number(trip.status) !== 0) {
    const code = Number(trip.status_code || fallbackErrorCode);
    if (NO_ROUTE_CODES.has(code)) {
      return { status: 'ZERO_RESULTS', errorCode: 'ZERO_RESULTS', message: trip.status_message || 'Valhalla found no connected route.' };
    }
    return null;
  }

  const leg = trip?.legs?.[0];
  const pathCoordinates = decodePolyline6(leg?.shape);
  const summary = leg?.summary || trip?.summary;
  const distanceMeters = Number(summary?.length) * 1000;
  const durationSeconds = Number(summary?.time);

  if (
    !leg ||
    pathCoordinates.length < 2 ||
    !Number.isFinite(distanceMeters) ||
    distanceMeters < 0 ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds < 0
  ) {
    return null;
  }

  const steps = Array.isArray(leg.maneuvers)
    ? leg.maneuvers.map((maneuver) => {
        const index = Number(maneuver.begin_shape_index);
        const coordinate = Number.isInteger(index) && pathCoordinates[index]
          ? pathCoordinates[index]
          : pathCoordinates[0];
        return {
          instruction: typeof maneuver.instruction === 'string' ? maneuver.instruction : '',
          maneuverType: Number.isInteger(Number(maneuver.type)) ? Number(maneuver.type) : null,
          distanceMeters: Math.max(0, Math.round(Number(maneuver.length || 0) * 1000)),
          durationSeconds: Math.max(0, Math.round(Number(maneuver.time || 0))),
          coordinates: coordinate,
          beginShapeIndex: Number.isInteger(index) ? index : undefined,
          streetNames: Array.isArray(maneuver.street_names)
            ? maneuver.street_names.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
            : undefined,
        };
      })
    : [];

  if (steps.some((step) => !step.instruction)) return null;

  return {
    status: 'OK',
    route: { distanceMeters: Math.round(distanceMeters), durationSeconds: Math.round(durationSeconds), pathCoordinates, steps },
  };
}

function normalizeValhallaRoute(payload) {
  const primary = normalizeValhallaTrip(payload?.trip, payload?.error_code);
  if (!primary) return null;
  if (primary.status !== 'OK') return primary;

  const rawAlternates = Array.isArray(payload?.alternates) ? payload.alternates : [];
  const alternates = [];
  for (const alt of rawAlternates) {
    try {
      const normalizedAlt = normalizeValhallaTrip(alt?.trip, payload?.error_code);
      if (normalizedAlt?.status === 'OK' && normalizedAlt.route) {
        alternates.push(normalizedAlt.route);
      }
    } catch {
      // Ignore invalid individual alternate while keeping valid primary
    }
  }

  return {
    status: 'OK',
    source: 'valhalla',
    route: primary.route,
    ...(alternates.length > 0 ? { alternates } : {}),
  };
}

function isNoRouteError(payload) {
  return NO_ROUTE_CODES.has(Number(payload?.error_code || payload?.status_code));
}

export async function computeValhallaRouteServer(payload, options = {}) {
  if (!isValidCoordinate(payload?.origin) || !isValidCoordinate(payload?.destination)) {
    return { httpStatus: 400, body: { status: 'ERROR', errorCode: 'INVALID_COORDINATES', message: 'Valid origin and destination coordinates are required.' } };
  }

  const mode = mapNavigationModeToValhallaCosting(payload?.mode);
  if (!mode.supported) {
    return { httpStatus: 400, body: { status: 'UNSUPPORTED_MODE', errorCode: mode.errorCode, message: mode.message } };
  }

  const baseUrl = String(options.baseUrl ?? process.env.VALHALLA_BASE_URL ?? '').trim();
  if (!baseUrl) {
    return { httpStatus: 503, body: { status: 'PROXY_UNAVAILABLE', errorCode: 'VALHALLA_NOT_CONFIGURED', message: 'Valhalla routing is not configured on the backend. The verified campus router remains available.' } };
  }

  let routeUrl;
  try {
    const parsedBase = new URL(baseUrl);
    if (!['http:', 'https:'].includes(parsedBase.protocol) || parsedBase.username || parsedBase.password) {
      throw new Error('Invalid upstream URL.');
    }
    routeUrl = new URL('route', parsedBase.href.endsWith('/') ? parsedBase.href : `${parsedBase.href}/`).href;
  } catch {
    return { httpStatus: 500, body: { status: 'ERROR', errorCode: 'INVALID_VALHALLA_CONFIG', message: 'Valhalla backend URL configuration is invalid.' } };
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    return { httpStatus: 500, body: { status: 'ERROR', errorCode: 'FETCH_UNAVAILABLE', message: 'Backend fetch is unavailable.' } };
  }

  const requestedTimeout = Number(options.timeoutMs ?? process.env.VALHALLA_TIMEOUT_MS ?? DEFAULT_TIMEOUT_MS);
  const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(250, Number.isFinite(requestedTimeout) ? requestedTimeout : DEFAULT_TIMEOUT_MS));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const requestedAlternates = Number.isFinite(Number(payload?.alternates))
    ? Math.max(0, Math.min(2, Math.floor(Number(payload.alternates))))
    : 2;
  const request = {
    locations: [
      { lat: payload.origin.lat, lon: payload.origin.lng, type: 'break' },
      { lat: payload.destination.lat, lon: payload.destination.lng, type: 'break' },
    ],
    costing: mode.costing,
    units: 'kilometers',
    shape_format: 'polyline6',
    directions_options: { units: 'kilometers' },
    alternates: requestedAlternates,
  };

  try {
    const response = await fetchImpl(routeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => null);

    if (!response.ok) {
      if (isNoRouteError(data)) {
        return { httpStatus: 200, body: { status: 'ZERO_RESULTS', errorCode: 'ZERO_RESULTS', message: data.error || 'Valhalla found no connected route.' } };
      }
      return { httpStatus: 502, body: { status: 'ERROR', errorCode: 'VALHALLA_UPSTREAM_ERROR', message: `Valhalla routing service returned HTTP ${response.status}.` } };
    }

    if (isNoRouteError(data)) {
      return { httpStatus: 200, body: { status: 'ZERO_RESULTS', errorCode: 'ZERO_RESULTS', message: data.error || 'Valhalla found no connected route.' } };
    }

    let normalized;
    try {
      normalized = normalizeValhallaRoute(data);
    } catch {
      normalized = null;
    }
    if (!normalized) {
      return { httpStatus: 502, body: { status: 'ERROR', errorCode: 'MALFORMED_VALHALLA_RESPONSE', message: 'Valhalla returned an invalid route response or geometry.' } };
    }
    return { httpStatus: 200, body: normalized };
  } catch (error) {
    if (controller.signal.aborted) {
      return { httpStatus: 504, body: { status: 'ERROR', errorCode: 'VALHALLA_TIMEOUT', message: 'Valhalla routing timed out. The verified campus router remains available.' } };
    }
    return { httpStatus: 502, body: { status: 'ERROR', errorCode: 'VALHALLA_UNAVAILABLE', message: 'Could not reach the Valhalla routing service.' } };
  } finally {
    clearTimeout(timer);
  }
}

export function handleValhallaRouteHttpRequest(req, res, options = {}) {
  let body = '';
  let tooLarge = false;
  req.on('data', (chunk) => {
    if (body.length + chunk.length > MAX_REQUEST_BYTES) {
      tooLarge = true;
      return;
    }
    body += chunk;
  });
  req.on('end', async () => {
    const headers = {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': options.allowedOrigin || '*',
    };
    if (tooLarge) {
      res.writeHead(413, headers);
      res.end(JSON.stringify({ status: 'ERROR', errorCode: 'REQUEST_TOO_LARGE', message: 'Route request body is too large.' }));
      return;
    }
    try {
      const result = await computeValhallaRouteServer(JSON.parse(body || '{}'), options);
      res.writeHead(result.httpStatus, headers);
      res.end(JSON.stringify(result.body));
    } catch {
      res.writeHead(400, headers);
      res.end(JSON.stringify({ status: 'ERROR', errorCode: 'INVALID_JSON', message: 'Malformed JSON request body.' }));
    }
  });
}