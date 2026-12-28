import { CampusLocation, Coordinates } from './location';

export type NavigationMode = 'walking' | 'bike' | 'car' | 'wheelchair';

export interface GeoPosition {
  coords: {
    latitude: number;
    longitude: number;
    accuracy: number;
    altitude: number | null;
    altitudeAccuracy: number | null;
    heading: number | null;
    speed: number | null; // meters per second
  };
  timestamp: number;
}

export type GeolocationStatus =
  | 'idle'
  | 'prompt'
  | 'requesting'
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'timeout'
  | 'weak_signal'
  | 'insecure_context';

export type ManeuverType =
  | 'depart'
  | 'straight'
  | 'slight_left'
  | 'turn_left'
  | 'sharp_left'
  | 'slight_right'
  | 'turn_right'
  | 'sharp_right'
  | 'arrive';

export type RouteSourceEngine = 'google_routes_api' | 'campus_graph' | 'geoapify' | 'valhalla';

export interface ParkingArrivalInfo {
  nodeId: string;
  name: string;
  coordinates: Coordinates;
  verificationStatus?: string;
}

export interface TurnInstruction {
  id: string;
  instruction: string;
  maneuver: ManeuverType;
  distanceMeters: number;
  durationSeconds: number;
  coordinates: Coordinates;
  pathName: string;
  streetNames?: string[];
  startShapeIndex?: number;
}

export interface RouteJunctionChoice {
  id: string;
  junctionName: string;
  coordinates: Coordinates;
  distanceFromStartMeters: number;
  selectedAction: string;
  alternativeAction: string;
  alternativeRouteIndex: number;
  alternativeRouteId?: string;
  alternativeCorridorLabel?: string;
  distanceDeltaMeters: number;
}

export interface RoutePlan {
  id?: string;
  corridorLabel?: string;
  routeSummary?: string;
  viaLandmarks?: string[];
  edgeIds?: string[];
  pedestrianPathMeters?: number;
  permittedRoadMeters?: number;
  pedestrianSharePercent?: number;
  safetyScore?: number;
  isRecommended?: boolean;
  junctionChoices?: RouteJunctionChoice[];
  origin: Coordinates | null;
  destination: CampusLocation;
  mode: NavigationMode;
  status: 'available' | 'calculating' | 'unavailable' | 'error';
  distanceMeters: number;
  estimatedTimeMinutes: number;
  pathCoordinates: Coordinates[];
  originApproachCoordinates?: [Coordinates, Coordinates];
  instructions: TurnInstruction[];
  isVerifiedRoute: boolean;
  notes?: string;
  previewOriginNotice?: string;
  offCampusNotice?: string;
  carParkingNotice?: string;
  parkingArrival?: ParkingArrivalInfo;
  accessibilityNotice?: string;
  unreachableReason?: string;
  roadClosureNotice?: string;
  isFallbackOrigin?: boolean;
  isAlreadyAtDestination?: boolean;
  sourceEngine?: RouteSourceEngine;
  errorCode?: string;
  requiresGpsPermission?: boolean;
}

export interface RouteAlternativesResult {
  primaryRoute: RoutePlan;
  routes: RoutePlan[];
}

export interface NavigationModeConfig {
  id: NavigationMode;
  label: string;
  icon: string;
  speedKmh: number;
  description: string;
  requiresVerifiedPavement: boolean;
  allowedOnPedestrianSpine: boolean;
}
