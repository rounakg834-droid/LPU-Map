/**
 * Secure Backend Proxy Handler for Google Routes API (v2 Compute Routes).
 * Reads GOOGLE_MAPS_ROUTES_API_KEY exclusively on the server side so API keys
 * are never bundled into client JavaScript or exposed in public source code.
 */

const GOOGLE_COMPUTE_ROUTES_URL = 'https://routes.googleapis.com/directions/v2:computeRoutes';

const ROUTES_FIELD_MASK = [
  'routes.duration',
  'routes.distanceMeters',
  'routes.polyline.encodedPolyline',
  'routes.description',
  'routes.warnings',
  'routes.legs.distanceMeters',
  'routes.legs.duration',
  'routes.legs.steps.distanceMeters',
  'routes.legs.steps.staticDuration',
  'routes.legs.steps.navigationInstruction',
  'routes.legs.steps.startLocation',
  'routes.legs.steps.endLocation',
].join(',');

export function mapNavigationModeToGoogleTravelMode(mode) {
  switch (mode) {
    case 'walking':
    case 'WALK':
      return { supported: true, travelMode: 'WALK' };
    case 'car':
    case 'driving':
    case 'DRIVE':
      return { supported: true, travelMode: 'DRIVE' };
    case 'bike':
    case 'bicycling':
    case 'BICYCLE':
      return { supported: true, travelMode: 'BICYCLE' };
    case 'wheelchair':
      return {
        supported: false,
        errorCode: 'UNSUPPORTED_MODE',
        message: 'Google Routes API does not provide verified wheelchair-accessible pedestrian routing in this region.',
      };
    default:
      return {
        supported: false,
        errorCode: 'UNSUPPORTED_MODE',
        message: `Unsupported travel mode "${String(mode)}" for Google Routes API.`,
      };
  }
}

export function classifyGoogleRoutesError(httpStatus, errorPayload) {
  const errObj = errorPayload?.error || {};
  const googleStatus = String(errObj.status || '');
  const rawMessage = String(errObj.message || '');
  const lowerMsg = rawMessage.toLowerCase();

  if (
    lowerMsg.includes('api key not valid') ||
    lowerMsg.includes('api_key_invalid') ||
    lowerMsg.includes('invalid api key') ||
    googleStatus === 'UNAUTHENTICATED'
  ) {
    return {
      httpStatus: 401,
      status: 'INVALID_API_KEY',
      errorCode: 'INVALID_API_KEY',
      googleStatus: googleStatus || 'INVALID_ARGUMENT',
      message: 'Google Routes API key is invalid or expired. Verify GOOGLE_MAPS_ROUTES_API_KEY on the backend proxy.',
    };
  }

  if (
    lowerMsg.includes('billing') ||
    lowerMsg.includes('must enable billing') ||
    lowerMsg.includes('account has been suspended')
  ) {
    return {
      httpStatus: 403,
      status: 'BILLING_ERROR',
      errorCode: 'BILLING_ERROR',
      googleStatus: googleStatus || 'PERMISSION_DENIED',
      message: 'Google Cloud billing is not enabled or is inactive for Google Routes API.',
    };
  }

  if (httpStatus === 429 || googleStatus === 'RESOURCE_EXHAUSTED' || lowerMsg.includes('quota')) {
    return {
      httpStatus: 429,
      status: 'QUOTA_EXCEEDED',
      errorCode: 'QUOTA_EXCEEDED',
      googleStatus: googleStatus || 'RESOURCE_EXHAUSTED',
      message: 'Google Routes API quota or rate limit exceeded. Please try again later.',
    };
  }

  if (httpStatus === 403 || googleStatus === 'PERMISSION_DENIED') {
    return {
      httpStatus: 403,
      status: 'PERMISSION_DENIED',
      errorCode: 'PERMISSION_DENIED',
      googleStatus: googleStatus || 'PERMISSION_DENIED',
      message: 'Google Routes API access denied. Ensure the Routes API is enabled and key restrictions permit server requests.',
    };
  }

  if (httpStatus === 404 || googleStatus === 'NOT_FOUND') {
    return {
      httpStatus: 404,
      status: 'NOT_FOUND',
      errorCode: 'NOT_FOUND',
      googleStatus: googleStatus || 'NOT_FOUND',
      message: rawMessage || 'Google Routes API could not locate the specified coordinates.',
    };
  }

  return {
    httpStatus: httpStatus >= 400 ? httpStatus : 502,
    status: 'ERROR',
    errorCode: googleStatus || 'ROUTES_API_ERROR',
    googleStatus: googleStatus || 'UNKNOWN',
    message: rawMessage || 'Google Routes API request failed.',
  };
}

function isValidCoord(coord) {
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

/**
 * Pure handler function suitable for Vite dev middleware, Node HTTP servers, or tests.
 */
export async function computeGoogleRouteServer(payload, options = {}) {
  const apiKey = (options.apiKey ?? process.env.GOOGLE_MAPS_ROUTES_API_KEY ?? '').trim();
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  if (!isValidCoord(payload?.origin) || !isValidCoord(payload?.destination)) {
    return {
      httpStatus: 400,
      body: {
        status: 'ERROR',
        errorCode: 'INVALID_COORDINATES',
        message: 'Valid origin and destination GPS coordinates are required.',
      },
    };
  }

  const modeCheck = mapNavigationModeToGoogleTravelMode(payload?.mode ?? payload?.travelMode ?? 'walking');
  if (!modeCheck.supported) {
    return {
      httpStatus: 400,
      body: {
        status: 'UNSUPPORTED_MODE',
        errorCode: modeCheck.errorCode,
        message: modeCheck.message,
      },
    };
  }

  if (!apiKey || apiKey.length < 8 || apiKey.includes('YOUR_')) {
    return {
      httpStatus: 503,
      body: {
        status: 'PROXY_UNAVAILABLE',
        errorCode: 'PROXY_KEY_UNCONFIGURED',
        message: 'Google Routes API server key is not configured on the backend proxy (GOOGLE_MAPS_ROUTES_API_KEY).',
      },
    };
  }

  if (typeof fetchImpl !== 'function') {
    return {
      httpStatus: 500,
      body: {
        status: 'ERROR',
        errorCode: 'FETCH_UNAVAILABLE',
        message: 'Node fetch implementation is unavailable on the backend proxy.',
      },
    };
  }

  const requestBody = {
    origin: {
      location: {
        latLng: {
          latitude: payload.origin.lat,
          longitude: payload.origin.lng,
        },
      },
    },
    destination: {
      location: {
        latLng: {
          latitude: payload.destination.lat,
          longitude: payload.destination.lng,
        },
      },
    },
    travelMode: modeCheck.travelMode,
    polylineQuality: 'HIGH_QUALITY',
    polylineEncoding: 'ENCODED_POLYLINE',
    languageCode: 'en-US',
    units: 'METRIC',
  };

  if (modeCheck.travelMode === 'DRIVE') {
    requestBody.routingPreference = 'TRAFFIC_AWARE';
  }

  try {
    const upstreamRes = await fetchImpl(GOOGLE_COMPUTE_ROUTES_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': ROUTES_FIELD_MASK,
      },
      body: JSON.stringify(requestBody),
    });

    const data = await upstreamRes.json().catch(() => ({}));

    if (!upstreamRes.ok || data?.error) {
      const classified = classifyGoogleRoutesError(upstreamRes.status, data);
      return {
        httpStatus: classified.httpStatus,
        body: {
          status: classified.status,
          errorCode: classified.errorCode,
          googleStatus: classified.googleStatus,
          message: classified.message,
        },
      };
    }

    if (!Array.isArray(data?.routes) || data.routes.length === 0) {
      return {
        httpStatus: 200,
        body: {
          status: 'ZERO_RESULTS',
          errorCode: 'ZERO_RESULTS',
          message: 'Google Routes API found no navigable route between your live GPS coordinates and this campus destination.',
        },
      };
    }

    return {
      httpStatus: 200,
      body: {
        status: 'OK',
        source: 'google_routes_api_v2',
        travelMode: modeCheck.travelMode,
        route: data.routes[0],
      },
    };
  } catch (err) {
    return {
      httpStatus: 502,
      body: {
        status: 'ERROR',
        errorCode: 'UPSTREAM_NETWORK_ERROR',
        message: `Failed to reach Google Routes API: ${err?.message || 'Network error'}`,
      },
    };
  }
}

/**
 * Node HTTP request handler for Vite middleware and standalone proxy server.
 */
export function handleGoogleRoutesHttpRequest(req, res, options = {}) {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
    if (body.length > 1024 * 64) {
      req.destroy();
    }
  });
  req.on('end', async () => {
    try {
      const parsed = JSON.parse(body || '{}');
      const result = await computeGoogleRouteServer(parsed, options);
      res.writeHead(result.httpStatus, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(JSON.stringify(result.body));
    } catch (err) {
      res.writeHead(400, {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(
        JSON.stringify({
          status: 'ERROR',
          errorCode: 'INVALID_JSON',
          message: err?.message || 'Malformed JSON request body.',
        })
      );
    }
  });
}
