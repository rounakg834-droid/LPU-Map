import { Coordinates } from '../types/location';
import { NavigationMode } from '../types/navigation';
import { BACKEND_API_URL, getApiUrl, isStaticHosting } from './apiConfig';

export interface ValhallaStep {
  instruction: string;
  maneuverType: number | null;
  distanceMeters: number;
  durationSeconds: number;
  coordinates: Coordinates;
  beginShapeIndex?: number;
  streetNames?: string[];
}

export interface ValhallaParsedRoute {
  pathCoordinates: Coordinates[];
  distanceMeters: number;
  durationSeconds: number;
  steps: ValhallaStep[];
}

export interface ValhallaRouteResult {
  status: 'OK' | 'ZERO_RESULTS' | 'UNSUPPORTED_MODE' | 'PROXY_UNAVAILABLE' | 'ERROR';
  errorCode?: string;
  errorMessage?: string;
  pathCoordinates: Coordinates[];
  distanceMeters: number;
  durationSeconds: number;
  steps: ValhallaStep[];
  alternates?: ValhallaParsedRoute[];
}

function parseValhallaRoutePayload(route: any): ValhallaParsedRoute | null {
  const rawPathCoordinates = Array.isArray(route?.pathCoordinates) ? route.pathCoordinates : [];
  const hasInvalidCoordinate = rawPathCoordinates.some(
    (point: any) =>
      !Number.isFinite(point?.lat) ||
      !Number.isFinite(point?.lng) ||
      Math.abs(point.lat) > 90 ||
      Math.abs(point.lng) > 180
  );
  const pathCoordinates = hasInvalidCoordinate ? [] : rawPathCoordinates;
  const distanceMeters = Number(route?.distanceMeters);
  const durationSeconds = Number(route?.durationSeconds);
  const steps: ValhallaStep[] = Array.isArray(route?.steps)
    ? route.steps
        .filter((step: any) => typeof step?.instruction === 'string' && step.instruction.trim())
        .filter(
          (step: any) =>
            Number.isFinite(step?.coordinates?.lat) && Number.isFinite(step?.coordinates?.lng)
        )
        .map((step: any) => ({
          instruction: step.instruction.trim(),
          maneuverType: Number.isInteger(step.maneuverType) ? step.maneuverType : null,
          distanceMeters: Number.isFinite(step.distanceMeters) ? Math.max(0, step.distanceMeters) : 0,
          durationSeconds: Number.isFinite(step.durationSeconds)
            ? Math.max(0, step.durationSeconds)
            : 0,
          coordinates: { lat: step.coordinates.lat, lng: step.coordinates.lng },
          beginShapeIndex: Number.isInteger(step.beginShapeIndex) ? step.beginShapeIndex : undefined,
          streetNames: Array.isArray(step.streetNames)
            ? step.streetNames.filter((s: unknown) => typeof s === 'string' && s.trim())
            : undefined,
        }))
    : [];

  if (
    hasInvalidCoordinate ||
    pathCoordinates.length < 2 ||
    !Number.isFinite(distanceMeters) ||
    distanceMeters <= 0 ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds < 0
  ) {
    return null;
  }

  return { pathCoordinates, distanceMeters, durationSeconds, steps };
}

const EMPTY_RESULT = {
  pathCoordinates: [],
  distanceMeters: 0,
  durationSeconds: 0,
  steps: [],
};

export interface ValhallaRouteOptions {
  fetchImpl?: typeof fetch;
  endpointUrl?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  maxRetries?: number;
  retryBaseDelayMs?: number;
}

const RETRYABLE_ERROR_CODES = new Set([
  'VALHALLA_TIMEOUT',
  'VALHALLA_UNAVAILABLE',
  'VALHALLA_UPSTREAM_ERROR',
  'MALFORMED_VALHALLA_RESPONSE',
]);

async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (ms <= 0) return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class ValhallaService {
  public async calculateRoute(
    origin: Coordinates,
    destination: Coordinates,
    mode: NavigationMode,
    options: ValhallaRouteOptions = {}
  ): Promise<ValhallaRouteResult> {
    if (options.signal?.aborted) {
      return {
        ...EMPTY_RESULT,
        status: 'ERROR',
        errorCode: 'REQUEST_CANCELLED',
        errorMessage: 'Route request was superseded by a newer update.',
      };
    }

    if (mode === 'wheelchair') {
      return {
        ...EMPTY_RESULT,
        status: 'UNSUPPORTED_MODE',
        errorCode: 'UNSUPPORTED_MODE',
        errorMessage: 'Valhalla does not provide verified wheelchair routing here. Use the verified campus accessible graph.',
      };
    }

    if (!options.endpointUrl && !options.fetchImpl && isStaticHosting() && !BACKEND_API_URL) {
      return {
        ...EMPTY_RESULT,
        status: 'PROXY_UNAVAILABLE',
        errorCode: 'VALHALLA_PROXY_UNAVAILABLE',
        errorMessage: 'Valhalla routing is not reachable from this static deployment. Configure the backend proxy; no route was drawn.',
      };
    }

    const fetchImpl = options.fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : null);
    if (!fetchImpl) {
      return {
        ...EMPTY_RESULT,
        status: 'ERROR',
        errorCode: 'FETCH_UNAVAILABLE',
        errorMessage: 'Route request is unavailable in this browser.',
      };
    }

    const maxRetries = Math.max(0, Math.min(3, options.maxRetries ?? 2));
    const retryBaseDelayMs = Math.max(25, options.retryBaseDelayMs ?? 250);
    let lastResult: ValhallaRouteResult = {
      ...EMPTY_RESULT,
      status: 'ERROR',
      errorCode: 'VALHALLA_UNAVAILABLE',
      errorMessage: 'Valhalla routing is unavailable. The verified campus router remains available.',
    };

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (options.signal?.aborted) {
        return {
          ...EMPTY_RESULT,
          status: 'ERROR',
          errorCode: 'REQUEST_CANCELLED',
          errorMessage: 'Route request was superseded by a newer update.',
        };
      }

      if (attempt > 0) {
        const delayMs = retryBaseDelayMs * Math.pow(2, attempt - 1);
        const resumed = await waitWithAbort(delayMs, options.signal);
        if (!resumed) {
          return {
            ...EMPTY_RESULT,
            status: 'ERROR',
            errorCode: 'REQUEST_CANCELLED',
            errorMessage: 'Route request was superseded by a newer update.',
          };
        }
      }

      const attemptResult = await this.executeSingleAttempt(origin, destination, mode, options, fetchImpl);
      if (attemptResult.status === 'OK') {
        return attemptResult;
      }

      lastResult = attemptResult;

      // Stop immediately on non-transient errors (unsupported mode, unconfigured proxy, ZERO_RESULTS, caller cancel)
      const isRetryable =
        attemptResult.status === 'ERROR' &&
        RETRYABLE_ERROR_CODES.has(attemptResult.errorCode || '') &&
        !options.signal?.aborted;

      if (!isRetryable) {
        return attemptResult;
      }
    }

    return lastResult;
  }

  private async executeSingleAttempt(
    origin: Coordinates,
    destination: Coordinates,
    mode: NavigationMode,
    options: ValhallaRouteOptions,
    fetchImpl: typeof fetch
  ): Promise<ValhallaRouteResult> {
    const controller = new AbortController();
    const timeoutMs = Math.max(1000, Math.min(20000, options.timeoutMs || 18000));
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    const onExternalAbort = () => controller.abort();
    if (options.signal) {
      if (options.signal.aborted) {
        clearTimeout(timeout);
        return {
          ...EMPTY_RESULT,
          status: 'ERROR',
          errorCode: 'REQUEST_CANCELLED',
          errorMessage: 'Route request was superseded by a newer update.',
        };
      }
      options.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const response = await fetchImpl(options.endpointUrl || getApiUrl('/api/valhalla/route'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin, destination, mode }),
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => null);

      if (!payload || typeof payload.status !== 'string') {
        return {
          ...EMPTY_RESULT,
          status: 'ERROR',
          errorCode: 'MALFORMED_VALHALLA_RESPONSE',
          errorMessage: 'Valhalla returned an unreadable response. No route was drawn.',
        };
      }

      if (payload.status !== 'OK') {
        const status = ['ZERO_RESULTS', 'UNSUPPORTED_MODE', 'PROXY_UNAVAILABLE'].includes(payload.status)
          ? payload.status
          : 'ERROR';
        return {
          ...EMPTY_RESULT,
          status,
          errorCode: typeof payload.errorCode === 'string' ? payload.errorCode : status,
          errorMessage: typeof payload.message === 'string' ? payload.message : 'Valhalla could not calculate this route.',
        };
      }

      const parsedPrimary = parseValhallaRoutePayload(payload.route);
      if (!parsedPrimary) {
        return {
          ...EMPTY_RESULT,
          status: 'ERROR',
          errorCode: 'MALFORMED_VALHALLA_RESPONSE',
          errorMessage: 'Valhalla returned incomplete route geometry. No route was drawn.',
        };
      }

      const rawAlternates = Array.isArray(payload.alternates) ? payload.alternates : [];
      const alternates = rawAlternates
        .map(parseValhallaRoutePayload)
        .filter((alt: ValhallaParsedRoute | null): alt is ValhallaParsedRoute => Boolean(alt));

      return {
        status: 'OK',
        pathCoordinates: parsedPrimary.pathCoordinates,
        distanceMeters: parsedPrimary.distanceMeters,
        durationSeconds: parsedPrimary.durationSeconds,
        steps: parsedPrimary.steps,
        ...(alternates.length > 0 ? { alternates } : {}),
      };
    } catch {
      if (options.signal?.aborted) {
        return {
          ...EMPTY_RESULT,
          status: 'ERROR',
          errorCode: 'REQUEST_CANCELLED',
          errorMessage: 'Route request was superseded by a newer update.',
        };
      }
      return {
        ...EMPTY_RESULT,
        status: 'ERROR',
        errorCode: timedOut ? 'VALHALLA_TIMEOUT' : 'VALHALLA_UNAVAILABLE',
        errorMessage: timedOut
          ? 'Valhalla routing timed out. The verified campus router remains available.'
          : 'Valhalla routing is unavailable. The verified campus router remains available.',
      };
    } finally {
      clearTimeout(timeout);
      options.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}

export const valhallaService = new ValhallaService();