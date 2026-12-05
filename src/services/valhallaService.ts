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

export interface ValhallaRouteResult {
  status: 'OK' | 'ZERO_RESULTS' | 'UNSUPPORTED_MODE' | 'PROXY_UNAVAILABLE' | 'ERROR';
  errorCode?: string;
  errorMessage?: string;
  pathCoordinates: Coordinates[];
  distanceMeters: number;
  durationSeconds: number;
  steps: ValhallaStep[];
}

const EMPTY_RESULT = {
  pathCoordinates: [],
  distanceMeters: 0,
  durationSeconds: 0,
  steps: [],
};

export class ValhallaService {
  public async calculateRoute(
    origin: Coordinates,
    destination: Coordinates,
    mode: NavigationMode,
    options: { fetchImpl?: typeof fetch; endpointUrl?: string; timeoutMs?: number } = {}
  ): Promise<ValhallaRouteResult> {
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

    const controller = new AbortController();
    const timeoutMs = Math.max(1000, Math.min(20000, options.timeoutMs || 18000));
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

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

      const route = payload.route;
      const rawPathCoordinates = Array.isArray(route?.pathCoordinates) ? route.pathCoordinates : [];
      const hasInvalidCoordinate = rawPathCoordinates.some((point: any) =>
        !Number.isFinite(point?.lat) || !Number.isFinite(point?.lng) ||
        Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180
      );
      const pathCoordinates = hasInvalidCoordinate ? [] : rawPathCoordinates;
      const distanceMeters = Number(route?.distanceMeters);
      const durationSeconds = Number(route?.durationSeconds);
      const steps: ValhallaStep[] = Array.isArray(route?.steps)
        ? route.steps
            .filter((step: any) => typeof step?.instruction === 'string' && step.instruction.trim())
            .filter((step: any) => Number.isFinite(step?.coordinates?.lat) && Number.isFinite(step?.coordinates?.lng))
            .map((step: any) => ({
              instruction: step.instruction.trim(),
              maneuverType: Number.isInteger(step.maneuverType) ? step.maneuverType : null,
              distanceMeters: Number.isFinite(step.distanceMeters) ? Math.max(0, step.distanceMeters) : 0,
              durationSeconds: Number.isFinite(step.durationSeconds) ? Math.max(0, step.durationSeconds) : 0,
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
        !Number.isFinite(distanceMeters) || distanceMeters <= 0 ||
        !Number.isFinite(durationSeconds) || durationSeconds < 0
      ) {
        return {
          ...EMPTY_RESULT,
          status: 'ERROR',
          errorCode: 'MALFORMED_VALHALLA_RESPONSE',
          errorMessage: 'Valhalla returned incomplete route geometry. No route was drawn.',
        };
      }

      return { status: 'OK', pathCoordinates, distanceMeters, durationSeconds, steps };
    } catch (error: any) {
      return {
        ...EMPTY_RESULT,
        status: 'ERROR',
        errorCode: controller.signal.aborted ? 'VALHALLA_TIMEOUT' : 'VALHALLA_UNAVAILABLE',
        errorMessage: controller.signal.aborted
          ? 'Valhalla routing timed out. The verified campus router remains available.'
          : 'Valhalla routing is unavailable. The verified campus router remains available.',
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}

export const valhallaService = new ValhallaService();