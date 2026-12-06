import { Coordinates } from '../types/location';
import { GeoPosition, GeolocationStatus } from '../types/navigation';
import { LPU_CAMPUS_BOUNDARY_GEOJSON } from '../data/campusBoundary';

export type GeofenceZone = 'inside' | 'outside' | 'uncertain';
export type GeofenceTransition = 'entered' | 'exited' | null;

export interface GeofenceEvaluation {
  zone: GeofenceZone;
  confirmedZone: 'inside' | 'outside' | null;
  rawInside: boolean;
  distanceToBoundaryMeters: number;
  accuracyMeters: number | null;
  uncertaintyMarginMeters: number;
  isBoundaryUncertain: boolean;
  isLowAccuracy: boolean;
  transition: GeofenceTransition;
  statusLabel: string;
}

const EARTH_RADIUS_METERS = 6371000;
const MAX_RELIABLE_ACCURACY_METERS = 100;
const MIN_EDGE_HYSTERESIS_METERS = 15;
const MAX_EDGE_ACCURACY_MARGIN_METERS = 40;

function haversineMeters(a: Coordinates, b: Coordinates): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return EARTH_RADIUS_METERS * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Ray-casting point-in-polygon check against the verified LPU campus boundary ring.
 */
export function isPointInCampusBoundary(
  coords: Coordinates,
  ring: number[][] = LPU_CAMPUS_BOUNDARY_GEOJSON.geometry.coordinates[0]
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];

    const intersects =
      yi > coords.lat !== yj > coords.lat &&
      coords.lng < ((xj - xi) * (coords.lat - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Shortest geodesic distance (meters) from a coordinate to the campus perimeter polygon.
 */
export function distanceToCampusBoundaryMeters(
  coords: Coordinates,
  ring: number[][] = LPU_CAMPUS_BOUNDARY_GEOJSON.geometry.coordinates[0]
): number {
  if (ring.length < 2) return Infinity;
  const cosLat = Math.max(0.1, Math.cos((coords.lat * Math.PI) / 180));
  let minDistance = Infinity;

  for (let i = 0; i < ring.length - 1; i++) {
    const [lng1, lat1] = ring[i];
    const [lng2, lat2] = ring[i + 1];

    const dx = (lng2 - lng1) * cosLat;
    const dy = lat2 - lat1;
    const lenSq = dx * dx + dy * dy;

    let t = 0;
    if (lenSq > 0) {
      const px = (coords.lng - lng1) * cosLat;
      const py = coords.lat - lat1;
      t = Math.max(0, Math.min(1, (px * dx + py * dy) / lenSq));
    }

    const closest: Coordinates = {
      lat: lat1 + t * (lat2 - lat1),
      lng: lng1 + t * (lng2 - lng1),
    };
    const dist = haversineMeters(coords, closest);
    if (dist < minDistance) {
      minDistance = dist;
    }
  }

  return Math.round(minDistance * 10) / 10;
}

function isValidLivePosition(
  position: GeoPosition | null | undefined,
  geoStatus: GeolocationStatus
): position is GeoPosition {
  if (!position || geoStatus !== 'granted') return false;
  if ((position as GeoPosition & { isSimulated?: boolean }).isSimulated === true) return false;
  const { latitude, longitude } = position.coords || {};
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return false;
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return false;
  }
  return true;
}

/**
 * Stateful GPS geofence evaluator with accuracy filtering and boundary-edge hysteresis
 * to avoid duplicate or jitter-induced enter/exit alerts.
 */
export class CampusGeofenceTracker {
  private confirmedZone: 'inside' | 'outside' | null = null;
  private readonly boundaryRing: number[][];

  constructor(boundaryRing: number[][] = LPU_CAMPUS_BOUNDARY_GEOJSON.geometry.coordinates[0]) {
    this.boundaryRing = boundaryRing;
  }

  public reset(): void {
    this.confirmedZone = null;
  }

  public getConfirmedZone(): 'inside' | 'outside' | null {
    return this.confirmedZone;
  }

  public evaluatePosition(
    position: GeoPosition | null | undefined,
    geoStatus: GeolocationStatus
  ): GeofenceEvaluation | null {
    if (!isValidLivePosition(position, geoStatus)) {
      return null;
    }

    const coords: Coordinates = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    };
    const accuracyMeters =
      typeof position.coords.accuracy === 'number' && Number.isFinite(position.coords.accuracy)
        ? Math.max(0, position.coords.accuracy)
        : null;

    const rawInside = isPointInCampusBoundary(coords, this.boundaryRing);
    const distanceToBoundaryMeters = distanceToCampusBoundaryMeters(coords, this.boundaryRing);
    const uncertaintyMarginMeters = Math.max(
      MIN_EDGE_HYSTERESIS_METERS,
      Math.min((accuracyMeters ?? 0) * 0.5, MAX_EDGE_ACCURACY_MARGIN_METERS)
    );

    if (accuracyMeters !== null && accuracyMeters > MAX_RELIABLE_ACCURACY_METERS) {
      const zone: GeofenceZone = this.confirmedZone ?? 'uncertain';
      return {
        zone,
        confirmedZone: this.confirmedZone,
        rawInside,
        distanceToBoundaryMeters,
        accuracyMeters,
        uncertaintyMarginMeters,
        isBoundaryUncertain: true,
        isLowAccuracy: true,
        transition: null,
        statusLabel:
          zone === 'inside'
            ? 'LPU Campus'
            : zone === 'outside'
            ? 'Outside Campus'
            : 'Weak GPS near boundary',
      };
    }

    const isInsideUncertaintyBand = distanceToBoundaryMeters < uncertaintyMarginMeters;

    if (this.confirmedZone === null) {
      if (isInsideUncertaintyBand) {
        return {
          zone: 'uncertain',
          confirmedZone: null,
          rawInside,
          distanceToBoundaryMeters,
          accuracyMeters,
          uncertaintyMarginMeters,
          isBoundaryUncertain: true,
          isLowAccuracy: false,
          transition: null,
          statusLabel: 'Near Campus Boundary',
        };
      }

      this.confirmedZone = rawInside ? 'inside' : 'outside';
      return {
        zone: this.confirmedZone,
        confirmedZone: this.confirmedZone,
        rawInside,
        distanceToBoundaryMeters,
        accuracyMeters,
        uncertaintyMarginMeters,
        isBoundaryUncertain: false,
        isLowAccuracy: false,
        transition: null,
        statusLabel: this.confirmedZone === 'inside' ? 'LPU Campus' : 'Outside Campus',
      };
    }

    const currentlyConfirmedInside = this.confirmedZone === 'inside';
    if (rawInside === currentlyConfirmedInside) {
      return {
        zone: this.confirmedZone,
        confirmedZone: this.confirmedZone,
        rawInside,
        distanceToBoundaryMeters,
        accuracyMeters,
        uncertaintyMarginMeters,
        isBoundaryUncertain: isInsideUncertaintyBand,
        isLowAccuracy: false,
        transition: null,
        statusLabel: currentlyConfirmedInside ? 'LPU Campus' : 'Outside Campus',
      };
    }

    // Hold previous confirmed zone while GPS fix lies inside edge hysteresis band
    if (isInsideUncertaintyBand) {
      return {
        zone: this.confirmedZone,
        confirmedZone: this.confirmedZone,
        rawInside,
        distanceToBoundaryMeters,
        accuracyMeters,
        uncertaintyMarginMeters,
        isBoundaryUncertain: true,
        isLowAccuracy: false,
        transition: null,
        statusLabel: 'Near Campus Boundary',
      };
    }

    this.confirmedZone = rawInside ? 'inside' : 'outside';
    return {
      zone: this.confirmedZone,
      confirmedZone: this.confirmedZone,
      rawInside,
      distanceToBoundaryMeters,
      accuracyMeters,
      uncertaintyMarginMeters,
      isBoundaryUncertain: false,
      isLowAccuracy: false,
      transition: rawInside ? 'entered' : 'exited',
      statusLabel: rawInside ? 'LPU Campus' : 'Outside Campus',
    };
  }
}
