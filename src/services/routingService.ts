import { CampusLocation, Coordinates } from '../types/location';
import {
  NavigationMode,
  NavigationModeConfig,
  ParkingArrivalInfo,
  RouteAlternativesResult,
  RouteJunctionChoice,
  RoutePlan,
  TurnInstruction,
  ManeuverType,
} from '../types/navigation';
import { CampusGraphNode, CampusGraphEdge, IRoutingService } from '../types/routing';
import { CAMPUS_LOCATIONS } from '../data/locations';
import { roadNetworkService } from './roadNetworkService';
import { roadClosureService } from './roadClosureService';
import { routeQualityService } from './routeQualityService';
import { googleMapsService } from './googleMapsService';
import { geoapifyService } from './geoapifyService';
import { ValhallaParsedRoute, ValhallaStep, valhallaService } from './valhallaService';

function mapGoogleManeuver(gManeuver?: string): ManeuverType {
  if (!gManeuver) return 'straight';
  const m = gManeuver.toLowerCase();
  if (m.includes('u-turn') || m.includes('uturn')) {
    return m.includes('right') ? 'sharp_right' : 'sharp_left';
  }
  if (m.includes('sharp-left') || m.includes('sharp_left')) return 'sharp_left';
  if (m.includes('sharp-right') || m.includes('sharp_right')) return 'sharp_right';
  if (m.includes('turn-left') || m.includes('turn_left')) return 'turn_left';
  if (m.includes('turn-right') || m.includes('turn_right')) return 'turn_right';
  if (m.includes('slight-left') || m.includes('slight_left')) return 'slight_left';
  if (m.includes('slight-right') || m.includes('slight_right')) return 'slight_right';
  if (m.includes('straight')) return 'straight';
  if (m.includes('depart')) return 'depart';
  return 'straight';
}

function mapTextInstructionManeuver(instructionText: string): ManeuverType {
  const instruction = (instructionText || '').toLowerCase();
  if (instruction.includes('arrive') || instruction.includes('destination')) return 'arrive';
  if (instruction.includes('depart') || instruction.includes('start')) return 'depart';
  if (instruction.includes('u-turn') || instruction.includes('make a u')) {
    return instruction.includes('right') ? 'sharp_right' : 'sharp_left';
  }
  if (instruction.includes('sharp left')) return 'sharp_left';
  if (instruction.includes('sharp right')) return 'sharp_right';
  if (instruction.includes('slight left') || instruction.includes('bear left') || instruction.includes('keep left')) {
    return 'slight_left';
  }
  if (instruction.includes('slight right') || instruction.includes('bear right') || instruction.includes('keep right')) {
    return 'slight_right';
  }
  if (instruction.includes('left')) return 'turn_left';
  if (instruction.includes('right')) return 'turn_right';
  return 'straight';
}

function mapValhallaManeuver(step: ValhallaStep): ManeuverType {
  const instruction = step.instruction.toLowerCase();
  if (instruction.includes('arrive') || instruction.includes('destination')) return 'arrive';
  if (instruction.includes('depart') || instruction.includes('start')) return 'depart';

  switch (step.maneuverType) {
    case 1:
    case 2:
    case 3:
      return 'depart';
    case 4:
    case 5:
    case 6:
      return 'arrive';
    case 7:
    case 8:
      return 'straight';
    case 9: return 'slight_right';
    case 10: return 'turn_right';
    case 11:
    case 12:
      return 'sharp_right';
    case 13:
    case 14:
      return 'sharp_left';
    case 15: return 'turn_left';
    case 16: return 'slight_left';
    case 23:
    case 24:
      return 'slight_right';
    case 25:
      return 'slight_left';
    default:
      return mapTextInstructionManeuver(step.instruction);
  }
}

export const NAVIGATION_MODES: NavigationModeConfig[] = [
  {
    id: 'walking',
    label: 'Walk',
    icon: 'Footprints',
    speedKmh: 4.5, // ~1.25 m/s
    description: 'Pedestrian avenues, shaded tree walkways & building corridors.',
    requiresVerifiedPavement: false,
    allowedOnPedestrianSpine: true,
  },
  {
    id: 'bike',
    label: 'Bike',
    icon: 'Bike',
    speedKmh: 14.0, // ~3.89 m/s
    description: 'Campus ring road, student cycle bays & peripheral paved lanes.',
    requiresVerifiedPavement: false,
    allowedOnPedestrianSpine: true,
  },
  {
    id: 'car',
    label: 'Drive',
    icon: 'Car',
    speedKmh: 20.0, // ~5.56 m/s
    description: 'Designated campus vehicular roads, Gate 1 loop & parking bays.',
    requiresVerifiedPavement: false,
    allowedOnPedestrianSpine: false,
  },
  {
    id: 'wheelchair',
    label: 'Accessible',
    icon: 'Accessibility',
    speedKmh: 3.5, // ~0.97 m/s
    description: 'Strict step-free routes, ground ramps & elevator plinths.',
    requiresVerifiedPavement: true,
    allowedOnPedestrianSpine: true,
  },
];

export class RoutingService implements IRoutingService {
  private graph = roadNetworkService.buildRoutingGraph();
  private edgeMap: Map<string, CampusGraphEdge[]> = new Map();

  constructor() {
    this.rebuildEdgeIndex();
  }

  public rebuildEdgeIndex(): void {
    this.edgeMap.clear();
    for (const edge of this.graph.edges) {
      if (!this.edgeMap.has(edge.from)) {
        this.edgeMap.set(edge.from, []);
      }
      this.edgeMap.get(edge.from)!.push(edge);
    }
  }

  public refreshGraph(): void {
    this.graph = roadNetworkService.buildRoutingGraph();
    this.rebuildEdgeIndex();
  }

  public isGraphLoaded(): boolean {
    return Object.keys(this.graph.nodes).length > 0 && this.graph.edges.length > 0;
  }

  /**
   * Checks whether coordinates fall within verified LPU campus boundaries
   */
  public isWithinCampus(coords: Coordinates): boolean {
    return (
      coords.lat >= 31.2460 &&
      coords.lat <= 31.2650 &&
      coords.lng >= 75.6940 &&
      coords.lng <= 75.7170
    );
  }

  /**
   * Minimum distance from a coordinate to a route polyline in meters
   */
  public getDistanceFromRoute(coords: Coordinates, polyline: Coordinates[]): number {
    if (polyline.length === 0) return Infinity;
    let minDistance = Infinity;

    for (let i = 0; i < polyline.length; i++) {
      const d = this.calculateStraightLineMeters(coords, polyline[i]);
      if (d < minDistance) {
        minDistance = d;
      }
    }
    return minDistance;
  }

  /**
   * Accurate remaining distance calculation along the actual path geometry
   */
  public calculateRemainingDistance(
    currentCoords: Coordinates | null,
    plan: RoutePlan,
    currentStepIndex: number
  ): number {
    if (!plan || plan.instructions.length === 0) return 0;
    const instructions = plan.instructions;

    // Sum all step distances from next step to end
    let remaining = 0;
    for (let i = currentStepIndex + 1; i < instructions.length; i++) {
      remaining += instructions[i].distanceMeters;
    }

    // Add distance from user's current GPS position to the next waypoint
    if (currentCoords && currentStepIndex < instructions.length - 1) {
      const nextWaypoint = instructions[currentStepIndex + 1].coordinates;
      remaining += this.calculateStraightLineMeters(currentCoords, nextWaypoint);
    } else if (currentStepIndex < instructions.length) {
      remaining += instructions[currentStepIndex].distanceMeters;
    }

    return Math.max(0, Math.round(remaining));
  }

  /**
   * High-precision unrounded Haversine distance in meters (used for cumulative polyline math)
   */
  public calculateExactDistanceMeters(from: Coordinates, to: Coordinates): number {
    const R = 6371e3;
    const phi1 = (from.lat * Math.PI) / 180;
    const phi2 = (to.lat * Math.PI) / 180;
    const deltaPhi = ((to.lat - from.lat) * Math.PI) / 180;
    const deltaLambda = ((to.lng - from.lng) * Math.PI) / 180;

    const a =
      Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
      Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }

  /**
   * Compute total exact Haversine length of a polyline in meters
   */
  public calculatePolylineLengthMeters(polyline: Coordinates[]): number {
    if (!polyline || polyline.length < 2) return 0;
    let total = 0;
    for (let i = 1; i < polyline.length; i++) {
      total += this.calculateExactDistanceMeters(polyline[i - 1], polyline[i]);
    }
    return total;
  }

  /**
   * Exact straight-line geographic distance in meters using Haversine formula
   */
  public calculateStraightLineMeters(from: Coordinates, to: Coordinates): number {
    return Math.round(this.calculateExactDistanceMeters(from, to));
  }

  /**
   * Unrounded forward bearing in degrees (0 to 360)
   */
  private getExactBearing(from: Coordinates, to: Coordinates): number {
    const lat1 = (from.lat * Math.PI) / 180;
    const lat2 = (to.lat * Math.PI) / 180;
    const dLng = ((to.lng - from.lng) * Math.PI) / 180;
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  }

  /**
   * Forward bearing in degrees (0 to 360) between two geographic coordinates
   */
  public getBearing(from: Coordinates, to: Coordinates): number {
    return (Math.round(this.getExactBearing(from, to)) + 360) % 360;
  }

  /**
   * Project a GPS coordinate onto a polyline segment segA -> segB
   */
  public getClosestPointOnSegment(
    point: Coordinates,
    segA: Coordinates,
    segB: Coordinates
  ): { point: Coordinates; distanceMeters: number; exactDistanceMeters: number; fraction: number } {
    const cosLat = Math.cos((((segA.lat + segB.lat) / 2) * Math.PI) / 180);
    const dx = (segB.lng - segA.lng) * cosLat;
    const dy = segB.lat - segA.lat;
    const segLenSq = dx * dx + dy * dy;

    if (segLenSq < 1e-12) {
      const exactDist = this.calculateExactDistanceMeters(point, segA);
      return {
        point: segA,
        distanceMeters: Math.round(exactDist),
        exactDistanceMeters: exactDist,
        fraction: 0,
      };
    }

    const px = (point.lng - segA.lng) * cosLat;
    const py = point.lat - segA.lat;
    const t = Math.max(0, Math.min(1, (px * dx + py * dy) / segLenSq));

    const closestPoint: Coordinates = {
      lat: Number((segA.lat + t * (segB.lat - segA.lat)).toFixed(7)),
      lng: Number((segA.lng + t * (segB.lng - segA.lng)).toFixed(7)),
    };

    const exactDist = this.calculateExactDistanceMeters(point, closestPoint);
    return {
      point: closestPoint,
      distanceMeters: Math.round(exactDist),
      exactDistanceMeters: exactDist,
      fraction: t,
    };
  }

  /**
   * Snaps GPS position onto active route polyline within maxSnapMeters.
   * Supports an optional segment-progress hint window to prevent loops/crossings from snapping backward.
   */
  public snapPointToPolyline(
    point: Coordinates,
    polyline: Coordinates[],
    maxSnapMeters = 35,
    segmentWindow?: { minIndex: number; maxIndex: number }
  ): {
    snappedPoint: Coordinates;
    segmentIndex: number;
    distanceToRoute: number;
    isOffRoute: boolean;
    fraction: number;
    bearing: number;
  } {
    if (polyline.length === 0) {
      return {
        snappedPoint: point,
        segmentIndex: 0,
        distanceToRoute: 0,
        isOffRoute: false,
        fraction: 0,
        bearing: 0,
      };
    }
    if (polyline.length === 1) {
      const dist = this.calculateStraightLineMeters(point, polyline[0]);
      return {
        snappedPoint: polyline[0],
        segmentIndex: 0,
        distanceToRoute: dist,
        isOffRoute: dist > maxSnapMeters,
        fraction: 0,
        bearing: 0,
      };
    }

    const startIdx = segmentWindow ? Math.max(0, segmentWindow.minIndex) : 0;
    const endIdx = segmentWindow ? Math.min(polyline.length - 2, segmentWindow.maxIndex) : polyline.length - 2;

    let minDistance = Infinity;
    let bestSnapped = polyline[startIdx];
    let bestSegment = startIdx;
    let bestFraction = 0;

    for (let i = startIdx; i <= endIdx; i++) {
      const segA = polyline[i];
      const segB = polyline[i + 1];
      const { point: proj, exactDistanceMeters, fraction } = this.getClosestPointOnSegment(point, segA, segB);
      if (exactDistanceMeters < minDistance) {
        minDistance = exactDistanceMeters;
        bestSnapped = proj;
        bestSegment = i;
        bestFraction = fraction;
      }
    }

    const nextIndex = Math.min(bestSegment + 1, polyline.length - 1);
    const bearing = this.getBearing(polyline[bestSegment], polyline[nextIndex]);

    return {
      snappedPoint: bestSnapped,
      segmentIndex: bestSegment,
      distanceToRoute: Math.round(minDistance),
      isOffRoute: minDistance > maxSnapMeters,
      fraction: bestFraction,
      bearing,
    };
  }

  /**
   * Accurate remaining distance along polyline geometry from current user position,
   * split into traveled and remaining route coordinates with monotonic GPS jitter protection.
   */
  public calculateRemainingDistanceAlongRoute(
    currentCoords: Coordinates | null,
    plan: RoutePlan,
    progressContext?: {
      minProgressMeters?: number;
      lastSegmentIndex?: number;
      gpsAccuracyMeters?: number;
    }
  ): {
    remainingMeters: number;
    snappedCoords: Coordinates | null;
    isOffRoute: boolean;
    traveledCoords: Coordinates[];
    remainingCoords: Coordinates[];
    nextStepIndex: number;
    distanceToNextManeuver: number;
    stepRemainingDistances: number[];
    roadBearing: number;
    progressMeters: number;
    snappedSegmentIndex: number;
  } {
    const instructions = plan?.instructions || [];

    if (!plan || plan.pathCoordinates.length < 2) {
      return {
        remainingMeters: 0,
        snappedCoords: currentCoords,
        isOffRoute: false,
        traveledCoords: [],
        remainingCoords: plan?.pathCoordinates || [],
        nextStepIndex: 0,
        distanceToNextManeuver: 0,
        stepRemainingDistances: instructions.map((s) => Math.max(0, Math.round(s.distanceMeters || 0))),
        roadBearing: 0,
        progressMeters: 0,
        snappedSegmentIndex: 0,
      };
    }

    const polyline = plan.pathCoordinates;

    // Build exact unrounded cumulative Haversine distances along the route geometry
    const cumDist: number[] = new Array(polyline.length).fill(0);
    for (let i = 1; i < polyline.length; i++) {
      cumDist[i] = cumDist[i - 1] + this.calculateExactDistanceMeters(polyline[i - 1], polyline[i]);
    }
    const totalPolylineMeters = cumDist[polyline.length - 1];

    // Map each instruction start position monotonically along cumulative route distance
    const stepStartDist: number[] = [];
    let lastDist = 0;
    let lastShapeSeg = 0;
    for (let j = 0; j < instructions.length; j++) {
      const inst = instructions[j];
      let d = lastDist;
      if (j === 0) {
        d = 0;
        lastShapeSeg = 0;
      } else if (
        typeof inst.startShapeIndex === 'number' &&
        inst.startShapeIndex >= lastShapeSeg &&
        inst.startShapeIndex < cumDist.length
      ) {
        d = cumDist[inst.startShapeIndex];
        lastShapeSeg = Math.min(polyline.length - 2, inst.startShapeIndex);
      } else if (j === instructions.length - 1 && inst.maneuver === 'arrive') {
        d = totalPolylineMeters;
        lastShapeSeg = Math.max(0, polyline.length - 2);
      } else if (inst.coordinates) {
        const proj = this.snapPointToPolyline(inst.coordinates, polyline, 10000, {
          minIndex: lastShapeSeg,
          maxIndex: polyline.length - 2,
        });
        d = cumDist[proj.segmentIndex] + this.calculateExactDistanceMeters(polyline[proj.segmentIndex], proj.snappedPoint);
        lastShapeSeg = proj.segmentIndex;
      }
      d = Math.max(lastDist, Math.min(totalPolylineMeters, d));
      stepStartDist.push(d);
      lastDist = d;
    }

    const getStepSpanMeters = (idx: number): number => {
      if (idx >= instructions.length - 1) {
        return Math.max(0, totalPolylineMeters - (stepStartDist[idx] ?? totalPolylineMeters));
      }
      return Math.max(0, (stepStartDist[idx + 1] ?? totalPolylineMeters) - (stepStartDist[idx] ?? 0));
    };

    if (!currentCoords) {
      const initialBearing = this.getBearing(polyline[0], polyline[1]);
      const firstDist = Math.round(getStepSpanMeters(0));
      const stepRemaining = instructions.map((_s, idx) => Math.round(getStepSpanMeters(idx)));
      return {
        remainingMeters: Math.max(0, Math.round(totalPolylineMeters || plan.distanceMeters)),
        snappedCoords: polyline[0],
        isOffRoute: false,
        traveledCoords: [],
        remainingCoords: polyline,
        nextStepIndex: 0,
        distanceToNextManeuver: firstDist,
        stepRemainingDistances: stepRemaining,
        roadBearing: initialBearing,
        progressMeters: 0,
        snappedSegmentIndex: 0,
      };
    }

    const globalSnap = this.snapPointToPolyline(currentCoords, polyline, 35);
    let activeSnap = globalSnap;

    // Prefer a local forward/nearby snap window on intersecting/looping routes if deviation is comparable
    if (
      typeof progressContext?.lastSegmentIndex === 'number' &&
      !globalSnap.isOffRoute &&
      Math.abs(globalSnap.segmentIndex - progressContext.lastSegmentIndex) > 4
    ) {
      const localSnap = this.snapPointToPolyline(currentCoords, polyline, 35, {
        minIndex: Math.max(0, progressContext.lastSegmentIndex - 3),
        maxIndex: Math.min(polyline.length - 2, progressContext.lastSegmentIndex + 18),
      });
      if (!localSnap.isOffRoute && localSnap.distanceToRoute <= globalSnap.distanceToRoute + 6) {
        activeSnap = localSnap;
      }
    }

    const segIdx = activeSnap.segmentIndex;
    const snapped = activeSnap.snappedPoint;
    const rawProgressMeters =
      cumDist[segIdx] + this.calculateExactDistanceMeters(polyline[segIdx], snapped);

    // Protect progress against backward GPS jitter and wild weak-GPS forward spikes
    let effectiveProgress = rawProgressMeters;
    const prevMin = progressContext?.minProgressMeters;
    const accuracy = Math.max(5, Math.min(50, progressContext?.gpsAccuracyMeters ?? 15));
    if (typeof prevMin === 'number' && Number.isFinite(prevMin) && !activeSnap.isOffRoute) {
      const backtrackTolerance = Math.max(14, Math.min(30, accuracy));
      if (rawProgressMeters < prevMin && prevMin - rawProgressMeters <= backtrackTolerance) {
        effectiveProgress = prevMin;
      } else if (accuracy > 40 && rawProgressMeters - prevMin > 60) {
        effectiveProgress = prevMin;
      }
    }
    effectiveProgress = Math.max(0, Math.min(totalPolylineMeters, effectiveProgress));

    const remainingExact = Math.max(0, totalPolylineMeters - effectiveProgress);

    // Traveled vs Remaining Coordinates from snapped progress
    const traveled: Coordinates[] = [...polyline.slice(0, segIdx + 1), snapped];
    const remainingLine: Coordinates[] = [snapped, ...polyline.slice(segIdx + 1)];

    // Advance past a maneuver ONLY once the user actually reaches/completes it
    let activeStepIdx = 0;
    for (let j = 0; j < instructions.length - 1; j++) {
      const nextTurnStart = stepStartDist[j + 1];
      const legLength = nextTurnStart - stepStartDist[j];
      const turnReachTolerance = legLength <= 10 ? 0.5 : -2;
      if (effectiveProgress >= nextTurnStart - turnReachTolerance) {
        activeStepIdx = j + 1;
      } else {
        break;
      }
    }

    // Activate final arrival step when within 12m of the destination endpoint
    if (
      instructions.length > 1 &&
      remainingExact <= 12 &&
      instructions[instructions.length - 1].maneuver === 'arrive'
    ) {
      activeStepIdx = instructions.length - 1;
    }

    const distanceToNext =
      activeStepIdx < instructions.length - 1
        ? Math.max(0, Math.round(stepStartDist[activeStepIdx + 1] - effectiveProgress))
        : Math.max(0, Math.round(remainingExact));

    const stepRemainingDistances = instructions.map((_inst, idx) => {
      if (idx < activeStepIdx) return 0;
      if (idx === activeStepIdx) return distanceToNext;
      return Math.round(getStepSpanMeters(idx));
    });

    return {
      remainingMeters: Math.max(0, Math.round(remainingExact)),
      snappedCoords: snapped,
      isOffRoute: activeSnap.isOffRoute,
      traveledCoords: traveled,
      remainingCoords: remainingLine,
      nextStepIndex: activeStepIdx,
      distanceToNextManeuver: distanceToNext,
      stepRemainingDistances,
      roadBearing: activeSnap.bearing,
      progressMeters: effectiveProgress,
      snappedSegmentIndex: segIdx,
    };
  }

  /**
   * Find closest graph node to a geographic coordinate
   */
  public findNearestNode(
    coords: Coordinates,
    filterMode?: NavigationMode
  ): CampusGraphNode | null {
    let bestNode: CampusGraphNode | null = null;
    let minDistance = Infinity;

    for (const node of Object.values(this.graph.nodes)) {
      // If mode is wheelchair, prefer nodes with verified step-free ramp access
      if (filterMode === 'wheelchair' && node.isEntrance && !node.hasStepFreeRamp) {
        continue;
      }
      if (filterMode && filterMode !== 'wheelchair' && !this.isNodeModePermitted(node.id, filterMode)) {
        continue;
      }

      const dist = this.calculateStraightLineMeters(coords, node.coords);
      if (dist < minDistance) {
        minDistance = dist;
        bestNode = node;
      }
    }

    return bestNode;
  }

  /**
   * Identifies dedicated campus pedestrian pathways (rendered as blue dashed footpaths on the map).
   */
  public isDedicatedPedestrianEdge(edge: CampusGraphEdge): boolean {
    const hw = (edge.highwayType || '').toLowerCase();
    const cat = (edge.category || '').toLowerCase();
    return (
      hw === 'footway' ||
      hw === 'pedestrian' ||
      hw === 'path' ||
      hw === 'living_street' ||
      hw === 'cycleway' ||
      cat === 'pedestrian_walkway' ||
      cat === 'footpath'
    );
  }

  /**
   * Identifies verified white campus roads where pedestrian crossing/walking is explicitly permitted and safe.
   * High-speed or unverified vehicular roads are excluded.
   */
  public isPermittedWhiteRoadConnector(edge: CampusGraphEdge): boolean {
    if (this.isDedicatedPedestrianEdge(edge)) return false;
    if (!edge.allowedModes.includes('walking')) return false;
    if (edge.isVerified === false) return false;
    if (edge.buildingCollision?.collides) return false;
    const hw = (edge.highwayType || '').toLowerCase();
    if (
      hw === 'motorway' ||
      hw === 'motorway_link' ||
      hw === 'trunk' ||
      hw === 'trunk_link' ||
      hw === 'primary' ||
      hw === 'primary_link'
    ) {
      return false;
    }
    if ((edge.maxSpeedKmh ?? 20) > 40) return false;
    return true;
  }

  /**
   * Weighted pedestrian A* traversal cost (meters):
   * - Priority 1 (1.0x): Verified blue pedestrian footpaths/walkways
   * - Priority 2 (1.18x): Quiet internal campus service/residential/unclassified white-road connectors
   * - Priority 3 (1.35x): Verified arterial campus road links (used only when no safer/shorter walkway exists)
   * Every multiplier >= 1.0 keeps the straight-line Haversine heuristic strictly admissible.
   */
  public getWalkingEdgeWeight(edge: CampusGraphEdge): number {
    if (this.isDedicatedPedestrianEdge(edge)) {
      return edge.distanceMeters;
    }
    const hw = (edge.highwayType || '').toLowerCase();
    const isArterial =
      hw === 'tertiary' ||
      hw === 'secondary' ||
      edge.category === 'main_road' ||
      (edge.maxSpeedKmh ?? 20) > 25;
    return isArterial ? edge.distanceMeters * 1.35 : edge.distanceMeters * 1.18;
  }

  /**
   * Shared public vehicular roads usable by both Car and Bike (main, internal vehicle, service, hostel access).
   * Excludes private/pedestrian-only corridors such as Way 1192260423, Way 1551038399, and pedestrian loops.
   */
  public isSharedVehicularRoadEdge(edge: CampusGraphEdge): boolean {
    if (this.isDedicatedPedestrianEdge(edge)) return false;
    if (edge.highwayType === 'steps') return false;
    if (!edge.allowedModes.includes('car') || edge.isRestrictedVehicle) return false;
    const cat = (edge.category || '').toLowerCase();
    return (
      cat === 'main_road' ||
      cat === 'internal_vehicle' ||
      cat === 'service' ||
      cat === 'hostel_access'
    );
  }

  /**
   * Bike A* traversal cost: keeps 1.0x parity with Car on shared vehicular roads,
   * while still allowing legitimate bike-permitted pedestrian spines/paths as fallback.
   */
  public getBikeEdgeWeight(edge: CampusGraphEdge): number {
    return this.isSharedVehicularRoadEdge(edge)
      ? edge.distanceMeters
      : edge.distanceMeters * 1.25;
  }

  private isEdgePermittedForMode(edge: CampusGraphEdge, mode: NavigationMode): boolean {
    if (!edge.allowedModes.includes(mode)) return false;
    if (mode === 'walking') {
      return this.isDedicatedPedestrianEdge(edge) || this.isPermittedWhiteRoadConnector(edge);
    }
    if (mode === 'wheelchair') {
      if (!edge.isWheelchairAccessible) return false;
      if (edge.surface === 'gravel' || edge.surface === 'unpaved') return false;
      if (edge.highwayType === 'steps') return false;
    } else if (mode === 'car') {
      if (edge.category === 'pedestrian_walkway' || edge.category === 'footpath' || edge.highwayType === 'steps') {
        return false;
      }
      if (edge.isRestrictedVehicle) return false;
    } else if (mode === 'bike') {
      if (edge.highwayType === 'steps') return false;
    }
    return true;
  }

  private getMatchingClosures<
    T extends {
      id?: string;
      title: string;
      reason?: string;
      segmentDescription?: string;
      edgeId?: string;
      nodeA?: string;
      nodeB?: string;
    }
  >(edge: CampusGraphEdge, closures: T[]): T[] {
    const baseEdgeId = edge.id.replace(/_(fwd|rev(_ped)?)$/, '');
    return closures.filter(
      (c) =>
        (c.edgeId && (c.edgeId === edge.id || c.edgeId === baseEdgeId)) ||
        (c.nodeA === edge.from && c.nodeB === edge.to) ||
        (c.nodeA === edge.to && c.nodeB === edge.from)
    );
  }

  /**
   * Returns ordered candidate road/footway snap points within maxSnapRadiusMeters,
   * prioritizing Main Campus Network (componentId === 1) candidates so disconnected stubs
   * do not hide reachable campus pathways.
   */
  public findCandidateSnapPoints(
    coords: Coordinates,
    mode: NavigationMode = 'walking',
    maxSnapRadiusMeters = 220,
    maxCandidates = 6,
    ignoreClosures = false
  ): Array<{
    snappedPoint: Coordinates;
    nearestNode: CampusGraphNode;
    edge: CampusGraphEdge;
    distanceMeters: number;
    exactDistanceMeters: number;
    nodeDistanceMeters: number;
    segmentIndex: number;
    fraction: number;
  }> {
    type SnapCandidate = {
      snappedPoint: Coordinates;
      nearestNode: CampusGraphNode;
      edge: CampusGraphEdge;
      distanceMeters: number;
      exactDistanceMeters: number;
      nodeDistanceMeters: number;
      segmentIndex: number;
      fraction: number;
    };

    const nodes = this.graph.nodes;
    const activeClosures = ignoreClosures ? [] : (roadClosureService.getActiveClosures?.() || []);
    const bestByNodeId = new Map<string, SnapCandidate>();

    for (const edge of this.graph.edges) {
      if (!this.isEdgePermittedForMode(edge, mode)) continue;

      if (!ignoreClosures && this.getMatchingClosures(edge, activeClosures).length > 0) {
        continue;
      }

      const polyline =
        edge.geometry && edge.geometry.length >= 2
          ? edge.geometry
          : ([nodes[edge.from]?.coords, ...(edge.waypoints || []), nodes[edge.to]?.coords].filter(Boolean) as Coordinates[]);

      if (polyline.length < 2) continue;

      for (let i = 0; i < polyline.length - 1; i++) {
        const segA = polyline[i];
        const segB = polyline[i + 1];
        const { point: proj, exactDistanceMeters, fraction } = this.getClosestPointOnSegment(coords, segA, segB);
        if (exactDistanceMeters > maxSnapRadiusMeters) continue;

        const fromNode = nodes[edge.from];
        const toNode = nodes[edge.to];
        // Legal along-edge distance from the projected point to each endpoint of this segment's edge
        let alongToFrom = this.calculateExactDistanceMeters(proj, polyline[i]);
        for (let k = i; k > 0; k--) {
          alongToFrom += this.calculateExactDistanceMeters(polyline[k - 1], polyline[k]);
        }
        let alongToTo = this.calculateExactDistanceMeters(proj, polyline[i + 1]);
        for (let k = i + 1; k < polyline.length - 1; k++) {
          alongToTo += this.calculateExactDistanceMeters(polyline[k], polyline[k + 1]);
        }

        const endpoints: Array<{ node: CampusGraphNode | undefined; nodeDist: number }> =
          alongToTo < alongToFrom
            ? [
                { node: toNode, nodeDist: alongToTo },
                { node: fromNode, nodeDist: alongToFrom },
              ]
            : [
                { node: fromNode, nodeDist: alongToFrom },
                { node: toNode, nodeDist: alongToTo },
              ];

        for (const { node: candidateNode, nodeDist } of endpoints) {
          if (!candidateNode) continue;
          const roundedDist = Math.round(exactDistanceMeters);
          const existing = bestByNodeId.get(candidateNode.id);
          const candPreferredBike =
            mode === 'bike' && this.isSharedVehicularRoadEdge(edge) && exactDistanceMeters <= 45;
          const existingPreferredBike =
            mode === 'bike' &&
            existing !== undefined &&
            this.isSharedVehicularRoadEdge(existing.edge) &&
            existing.exactDistanceMeters <= 45;
          const isCloserSnap =
            existing !== undefined &&
            (exactDistanceMeters < existing.exactDistanceMeters - 0.5 ||
              (Math.abs(exactDistanceMeters - existing.exactDistanceMeters) <= 0.5 &&
                nodeDist < existing.nodeDistanceMeters - 0.5));
        const shouldReplace =
            mode === 'walking' || mode === 'wheelchair'
              ? !existing || roundedDist < existing.distanceMeters
              : !existing ||
                (candPreferredBike && !existingPreferredBike) ||
                (candPreferredBike === existingPreferredBike && isCloserSnap);
          if (shouldReplace) {
            bestByNodeId.set(candidateNode.id, {
              snappedPoint: proj,
              nearestNode: candidateNode,
              edge,
              distanceMeters: roundedDist,
              exactDistanceMeters,
              nodeDistanceMeters: nodeDist,
              segmentIndex: i,
              fraction,
            });
          }
        }
      }
    }

    const sorted = Array.from(bestByNodeId.values()).sort((a, b) => {
      const aComp = a.nearestNode.componentId === 1 ? 0 : 1;
      const bComp = b.nearestNode.componentId === 1 ? 0 : 1;
      if (aComp !== bComp) return aComp - bComp;
      const aCollides = a.edge.buildingCollision?.collides ? 1 : 0;
      const bCollides = b.edge.buildingCollision?.collides ? 1 : 0;
      if (aCollides !== bCollides) return aCollides - bCollides;
      if (mode === 'walking' || mode === 'wheelchair') {
        if (mode === 'walking' && Math.abs(a.distanceMeters - b.distanceMeters) <= 4) {
          const aPed = this.isDedicatedPedestrianEdge(a.edge) ? 0 : 1;
          const bPed = this.isDedicatedPedestrianEdge(b.edge) ? 0 : 1;
          if (aPed !== bPed) return aPed - bPed;
        }
        return a.distanceMeters - b.distanceMeters;
      }
      if (mode === 'car') {
        const aOut = this.isNodeModePermitted(a.nearestNode.id, 'car') ? 0 : 1;
        const bOut = this.isNodeModePermitted(b.nearestNode.id, 'car') ? 0 : 1;
        if (aOut !== bOut) return aOut - bOut;
      }
      if (mode === 'bike') {
        const aShared = this.isSharedVehicularRoadEdge(a.edge) && a.exactDistanceMeters <= 45 ? 0 : 1;
        const bShared = this.isSharedVehicularRoadEdge(b.edge) && b.exactDistanceMeters <= 45 ? 0 : 1;
        if (aShared !== bShared) return aShared - bShared;
      }
      if (Math.abs(a.exactDistanceMeters - b.exactDistanceMeters) > 0.5) {
        return a.exactDistanceMeters - b.exactDistanceMeters;
      }
      if (Math.abs(a.nodeDistanceMeters - b.nodeDistanceMeters) > 0.5) {
        return a.nodeDistanceMeters - b.nodeDistanceMeters;
      }
      return a.nearestNode.id.localeCompare(b.nearestNode.id);
    });

    return sorted.slice(0, maxCandidates);
  }

  /**
   * Snaps a geographic coordinate to the nearest walkable road or footpath segment
   * using point-to-segment orthogonal projection rather than just selecting nearest graph node.
   */
  public snapPointToWalkableNetwork(
    coords: Coordinates,
    mode: NavigationMode = 'walking',
    maxSnapRadiusMeters = 150
  ): {
    snappedPoint: Coordinates;
    nearestNode: CampusGraphNode;
    edge: CampusGraphEdge;
    distanceMeters: number;
    exactDistanceMeters: number;
    nodeDistanceMeters: number;
    segmentIndex: number;
    fraction: number;
  } | null {
    const candidates = this.findCandidateSnapPoints(coords, mode, maxSnapRadiusMeters, 1);
    return candidates[0] || null;
  }

  /**
   * Find specific entrance node for a campus location
   */
  public findNodeForLocation(location: CampusLocation): CampusGraphNode | null {
    // 1. Exact match by locationId
    for (const node of Object.values(this.graph.nodes)) {
      if (node.locationId === location.id) {
        return node;
      }
    }

    // 2. Exact match using entrance coordinates if present
    if (location.entranceCoordinates) {
      const nearest = this.findNearestNode(location.entranceCoordinates);
      if (nearest) return nearest;
    }

    // 3. Geographic nearest match if centroid coordinates exist
    if (location.coordinates) {
      return this.findNearestNode(location.coordinates);
    }

    return null;
  }

  /**
   * Approved public parking bays backed by verified campus location & road-graph records.
   * Unconfirmed or restricted lots (e.g. approximate_osm UniMall service/supply parking) stay excluded
   * until explicit physical verification and public parking permission are confirmed.
   */
  protected getApprovedParkingCandidates(): Array<{
    locationId: string;
    nodeId: string;
    name: string;
    verificationStatus: CampusLocation['verificationStatus'];
  }> {
    const locations = Array.isArray(CAMPUS_LOCATIONS) ? CAMPUS_LOCATIONS : [];
    const gate1ParkingLoc = locations.find((l) => l.id === 'main-gate-parking');
    if (gate1ParkingLoc && gate1ParkingLoc.verificationStatus !== 'verified_osm') {
      return [];
    }
    return [
      {
        locationId: 'main-gate-parking',
        nodeId: '10211981074',
        name: gate1ParkingLoc?.shortName || gate1ParkingLoc?.name || 'Gate 1 Parking',
        verificationStatus: gate1ParkingLoc?.verificationStatus || 'verified_osm',
      },
    ];
  }

  /**
   * Single accuracy-aware arrival evaluator used by active GPS navigation.
   * When parking redirection is active, arrival evaluates against the parking endpoint
   * and never marks the final pedestrian destination as reached.
   */
  public evaluateRouteArrival(
    plan: RoutePlan,
    userCoord: Coordinates,
    gpsAccuracyMeters = 15
  ): {
    hasArrivedAtDestination: boolean;
    hasArrivedAtParking: boolean;
    targetCoordinates: Coordinates | null;
    distanceMeters: number | null;
  } {
    // Reject arrival triggers when GPS accuracy exceeds the existing 50m weak-signal boundary
    // (geolocation.ts); degrade tightness monotonically with poorer accuracy rather than widening.
    const validAccuracy =
      typeof gpsAccuracyMeters === 'number' && Number.isFinite(gpsAccuracyMeters)
        ? Math.max(0, gpsAccuracyMeters)
        : 15;
    if (validAccuracy > 50) {
      const targetCoord = plan.parkingArrival
        ? plan.parkingArrival.coordinates
        : plan.destination.entranceCoordinates || plan.destination.coordinates || null;
      return {
        hasArrivedAtDestination: false,
        hasArrivedAtParking: false,
        targetCoordinates: targetCoord,
        distanceMeters: targetCoord ? this.calculateStraightLineMeters(userCoord, targetCoord) : null,
      };
    }
    const arrivalThreshold = Math.round(Math.max(15, Math.min(25, 30 - validAccuracy * 0.35)));

    if (plan.parkingArrival) {
      const target = plan.parkingArrival.coordinates;
      const dist = this.calculateStraightLineMeters(userCoord, target);
      return {
        hasArrivedAtDestination: false,
        hasArrivedAtParking: dist <= arrivalThreshold,
        targetCoordinates: target,
        distanceMeters: dist,
      };
    }

    if (plan.isAlreadyAtDestination) {
      const target = plan.destination.entranceCoordinates || plan.destination.coordinates || null;
      return {
        hasArrivedAtDestination: true,
        hasArrivedAtParking: false,
        targetCoordinates: target,
        distanceMeters: target ? this.calculateStraightLineMeters(userCoord, target) : 0,
      };
    }

    const target = plan.destination.entranceCoordinates || plan.destination.coordinates || null;
    if (!target) {
      return {
        hasArrivedAtDestination: false,
        hasArrivedAtParking: false,
        targetCoordinates: null,
        distanceMeters: null,
      };
    }

    const dist = this.calculateStraightLineMeters(userCoord, target);
    return {
      hasArrivedAtDestination: dist <= arrivalThreshold,
      hasArrivedAtParking: false,
      targetCoordinates: target,
      distanceMeters: dist,
    };
  }

  private isNodeModePermitted(nodeId: string, mode: NavigationMode): boolean {
    const outgoing = this.edgeMap.get(nodeId) || [];
    return outgoing.some((edge) => this.isEdgePermittedForMode(edge, mode));
  }

  private resolveCarParkingCandidate(
    effectiveOrigin: Coordinates,
    destination: CampusLocation,
    startPool: Array<{ node: CampusGraphNode; snap: { distanceMeters: number; exactDistanceMeters?: number } | null }>,
    destTargetCoord: Coordinates | undefined,
    destSnapRadius: number,
    fallbackDestNode: CampusGraphNode | null,
    activeClosures: Array<{
      id?: string;
      title: string;
      reason?: string;
      segmentDescription?: string;
      edgeId?: string;
      nodeA?: string;
      nodeB?: string;
    }>
  ): {
    parkingArrival: ParkingArrivalInfo;
    driveDistanceMeters: number;
    walkDistanceMeters: number;
  } | {
    parkingArrival: null;
    blockingClosures: typeof activeClosures;
  } {
    const candidates = this.getApprovedParkingCandidates();
    if (candidates.length === 0) {
      return { parkingArrival: null, blockingClosures: [] };
    }

    // Build permitted walking destination targets to verify last-mile pedestrian reachability
    const walkSnapCandidates = destTargetCoord
      ? this.findCandidateSnapPoints(destTargetCoord, 'walking', destSnapRadius, 6)
      : [];
    const walkDestTargets: Array<{ node: CampusGraphNode; snapDist: number }> = [];
    for (const s of walkSnapCandidates) {
      if (
        destination.entranceCoordinates &&
        destTargetCoord &&
        this.calculateStraightLineMeters(destTargetCoord, s.nearestNode.coords) > destSnapRadius
      ) {
        continue;
      }
      if (!walkDestTargets.some((d) => d.node.id === s.nearestNode.id)) {
        walkDestTargets.push({ node: s.nearestNode, snapDist: s.distanceMeters });
      }
    }
    if (
      fallbackDestNode &&
      !walkDestTargets.some((d) => d.node.id === fallbackDestNode.id) &&
      this.isNodeModePermitted(fallbackDestNode.id, 'walking')
    ) {
      walkDestTargets.push({ node: fallbackDestNode, snapDist: 0 });
    }

    const eligibleStartNodes = startPool.filter(
      (s) =>
        this.isNodeModePermitted(s.node.id, 'car') &&
        (Boolean(s.snap) || this.calculateStraightLineMeters(effectiveOrigin, s.node.coords) <= 35)
    );

    const eligible: Array<{
      parkingArrival: ParkingArrivalInfo;
      driveDistanceMeters: number;
      walkDistanceMeters: number;
    }> = [];
    const blockingClosuresMap = new Map<string, (typeof activeClosures)[number]>();

    for (const cand of candidates) {
      const pNode = this.graph.nodes[cand.nodeId];
      if (!pNode || !pNode.coords) continue;

      // 1. Verify directed car reachability from current effective origin to parking node
      let minDriveDist = Infinity;
      let driveBlockedByClosure = false;
      for (const sCand of eligibleStartNodes) {
        if (sCand.node.id === pNode.id && !sCand.snap && !this.isNodeModePermitted(pNode.id, 'car')) {
          continue;
        }
        const drivePath = this.findShortestPath(sCand.node.id, pNode.id, 'car');
        if (drivePath) {
          const approachMeters = sCand.snap
            ? sCand.snap.exactDistanceMeters ?? sCand.snap.distanceMeters
            : this.calculateExactDistanceMeters(effectiveOrigin, sCand.node.coords);
          const dist = drivePath.distance + approachMeters;
          if (dist < minDriveDist) {
            minDriveDist = dist;
          }
        } else if (activeClosures.length > 0) {
          const unblockedDrive = this.findShortestPath(sCand.node.id, pNode.id, 'car', undefined, undefined, true);
          if (unblockedDrive) {
            for (const e of unblockedDrive.edges) {
              for (const c of this.getMatchingClosures(e, activeClosures)) {
                driveBlockedByClosure = true;
                blockingClosuresMap.set(c.id || c.title, c);
              }
            }
          }
        }
      }
      if (!Number.isFinite(minDriveDist)) {
        if (driveBlockedByClosure) {
          continue;
        }
        continue;
      }

      // 2. Verify walking reachability from parking node to original destination
      let minWalkDist = Infinity;
      if (walkDestTargets.length === 0 && destTargetCoord) {
        const directWalkDist = this.calculateStraightLineMeters(pNode.coords, destTargetCoord);
        if (directWalkDist <= 45) {
          minWalkDist = directWalkDist;
        }
      } else {
        for (const wTarget of walkDestTargets) {
          const walkPath = this.findShortestPath(pNode.id, wTarget.node.id, 'walking');
          if (walkPath) {
            const dist = walkPath.distance + wTarget.snapDist;
            if (dist < minWalkDist) {
              minWalkDist = dist;
            }
          } else if (activeClosures.length > 0) {
            const unblockedWalk = this.findShortestPath(
              pNode.id,
              wTarget.node.id,
              'walking',
              undefined,
              undefined,
              true
            );
            if (unblockedWalk) {
              for (const e of unblockedWalk.edges) {
                for (const c of this.getMatchingClosures(e, activeClosures)) {
                  blockingClosuresMap.set(c.id || c.title, c);
                }
              }
            }
          }
        }
      }

      if (!Number.isFinite(minWalkDist)) continue;

      eligible.push({
        parkingArrival: {
          nodeId: pNode.id,
          name: cand.name,
          coordinates: { ...pNode.coords },
          verificationStatus: cand.verificationStatus,
        },
        driveDistanceMeters: Math.round(minDriveDist),
        walkDistanceMeters: Math.round(minWalkDist),
      });
    }

    if (eligible.length === 0) {
      return {
        parkingArrival: null,
        blockingClosures: Array.from(blockingClosuresMap.values()),
      };
    }

    eligible.sort(
      (a, b) =>
        a.walkDistanceMeters - b.walkDistanceMeters ||
        a.driveDistanceMeters - b.driveDistanceMeters
    );
    return eligible[0];
  }

  /**
   * High-Performance A* Shortest Path Engine with Transit Profile Enforcement & Road Closures
   */
  public findShortestPath(
    startNodeId: string,
    endNodeId: string,
    mode: NavigationMode,
    penalizedEdgeIds?: Set<string>,
    excludedEdgeIds?: Set<string>,
    ignoreClosures = false,
    restrictToSharedVehicularRoads = false
  ): { path: CampusGraphNode[]; edges: CampusGraphEdge[]; distance: number; closuresAvoided?: string[] } | null {
    const nodes = this.graph.nodes;
    if (!nodes[startNodeId] || !nodes[endNodeId]) return null;

    const activeClosures = ignoreClosures ? [] : (roadClosureService.getActiveClosures?.() || []);
    const endCoords = nodes[endNodeId].coords;
    const bypassedClosureTitles = new Set<string>();

    type PrevEntry = { nodeId: string; edge: CampusGraphEdge } | null;
    const gScore = new Map<string, number>();
    const fScore = new Map<string, number>();
    const previous = new Map<string, PrevEntry>();
    const openSet = new Set<string>([startNodeId]);
    const closedSet = new Set<string>();

    gScore.set(startNodeId, 0);
    fScore.set(startNodeId, this.calculateStraightLineMeters(nodes[startNodeId].coords, endCoords));

    while (openSet.size > 0) {
      // Find node in openSet with lowest fScore
      let currentId: string | null = null;
      let minF = Infinity;

      for (const id of openSet) {
        const f = fScore.get(id) ?? Infinity;
        if (f < minF) {
          minF = f;
          currentId = id;
        }
      }

      if (!currentId || minF === Infinity) {
        break; // Remaining unreachable
      }

      if (currentId === endNodeId) {
        // Goal reached: reconstruct path
        const pathNodes: CampusGraphNode[] = [];
        const pathEdges: CampusGraphEdge[] = [];
        let curr: string | null = endNodeId;
        let realDistance = 0;

        while (curr && curr !== startNodeId) {
          const entry = previous.get(curr);
          if (!entry) break;
          pathNodes.unshift(nodes[curr]);
          pathEdges.unshift(entry.edge);
          realDistance += entry.edge.distanceMeters;
          curr = entry.nodeId;
        }
        pathNodes.unshift(nodes[startNodeId]);

        const closuresAvoided = Array.from(bypassedClosureTitles);
        return {
          path: pathNodes,
          edges: pathEdges,
          distance: realDistance > 0 ? realDistance : Math.round(gScore.get(endNodeId) ?? 0),
          closuresAvoided: closuresAvoided.length > 0 ? closuresAvoided : undefined,
        };
      }

      openSet.delete(currentId);
      closedSet.add(currentId);

      // Fast O(1) lookup of outgoing edges
      const outgoingEdges = this.edgeMap.get(currentId) || [];

      for (const edge of outgoingEdges) {
        if (closedSet.has(edge.to)) continue;
        if (excludedEdgeIds && (excludedEdgeIds.has(edge.id) || excludedEdgeIds.has(edge.id.replace(/_(fwd|rev)$/, '')))) {
          continue;
        }

        // Mode constraint checks
        if (!this.isEdgePermittedForMode(edge, mode)) continue;
        if (restrictToSharedVehicularRoads && !this.isSharedVehicularRoadEdge(edge)) continue;

        // Road closure check
        if (!ignoreClosures && activeClosures.length > 0) {
          const matchingClosures = this.getMatchingClosures(edge, activeClosures);
          if (matchingClosures.length > 0) {
            for (const c of matchingClosures) {
              if (c.title) bypassedClosureTitles.add(c.title);
            }
            continue;
          }
        }

        // Calculate traversal cost prioritizing blue pedestrian paths, collision safety & alternative diversity
        let edgeWeight =
          mode === 'walking'
            ? this.getWalkingEdgeWeight(edge)
            : mode === 'bike'
            ? this.getBikeEdgeWeight(edge)
            : edge.distanceMeters;
        if (edge.buildingCollision?.collides) {
          continue; // Strictly avoid edges flagged as crossing building footprints
        }
        if (penalizedEdgeIds && (penalizedEdgeIds.has(edge.id) || penalizedEdgeIds.has(edge.id.replace(/_(fwd|rev)$/, '')))) {
          edgeWeight *= 2.5; // Alternative route penalty
        }

        const tentativeG = (gScore.get(currentId) ?? Infinity) + edgeWeight;
        const currentNeighborG = gScore.get(edge.to) ?? Infinity;

        if (tentativeG < currentNeighborG) {
          previous.set(edge.to, { nodeId: currentId, edge });
          gScore.set(edge.to, tentativeG);

          const h = this.calculateStraightLineMeters(nodes[edge.to].coords, endCoords);
          fScore.set(edge.to, tentativeG + h);

          openSet.add(edge.to);
        }
      }
    }

    return null;
  }

  /**
   * Calculate alternative route by penalizing edges of the primary route
   */
  public findAlternativePath(
    startNodeId: string,
    endNodeId: string,
    mode: NavigationMode,
    primaryEdges: CampusGraphEdge[]
  ): { path: CampusGraphNode[]; edges: CampusGraphEdge[]; distance: number } | null {
    if (primaryEdges.length < 2) return null;

    const penalizedEdgeIds = new Set<string>();
    for (const e of primaryEdges) {
      penalizedEdgeIds.add(e.id);
      penalizedEdgeIds.add(e.id.replace(/_(fwd|rev)$/, ''));
    }

    const altResult = this.findShortestPath(startNodeId, endNodeId, mode, penalizedEdgeIds);
    if (!altResult) return null;

    // Check if alternative route is genuinely distinct (> 25% different edges)
    let overlapCount = 0;
    for (const e of altResult.edges) {
      if (penalizedEdgeIds.has(e.id)) overlapCount++;
    }

    const overlapRatio = overlapCount / (altResult.edges.length || 1);
    if (overlapRatio > 0.75) {
      return null; // Not distinct enough
    }

    return altResult;
  }

  /**
   * Generate turn-by-turn instructions based on angles and pathnames
   */
  public generateInstructions(
    pathNodes: CampusGraphNode[],
    edges: CampusGraphEdge[],
    destination: CampusLocation,
    speedMps: number,
    fallbackCoords?: Coordinates[],
    fallbackDistanceMeters?: number,
    fallbackPathName?: string,
    parkingTarget?: ParkingArrivalInfo | null
  ): TurnInstruction[] {
    if (pathNodes.length < 2) {
      const hasSegment = fallbackCoords && fallbackCoords.length >= 2 && (fallbackDistanceMeters ?? 0) > 0;
      const startPt = hasSegment ? fallbackCoords[0] : (parkingTarget?.coordinates || destination.coordinates || pathNodes[0].coords);
      const endPt = parkingTarget
        ? parkingTarget.coordinates
        : hasSegment
        ? fallbackCoords[fallbackCoords.length - 1]
        : destination.coordinates || pathNodes[0].coords;
      const roadName = fallbackPathName || 'Campus Pathway';
      const arrivalLabel = parkingTarget ? parkingTarget.name : destination.shortName || destination.name;
      const steps: TurnInstruction[] = [];

      if (hasSegment) {
        const cardinal = this.getCardinalDirection(this.getBearing(startPt, endPt));
        const dist = Math.max(1, Math.round(fallbackDistanceMeters!));
        steps.push({
          id: 'inst_0',
          instruction: `Head ${cardinal} on ${roadName}`,
          maneuver: 'depart',
          distanceMeters: dist,
          durationSeconds: Math.max(1, Math.round(dist / speedMps)),
          coordinates: startPt,
          pathName: roadName,
        });
      }

      steps.push({
        id: `inst_${steps.length}`,
        instruction: `Arrive at ${arrivalLabel}`,
        maneuver: 'arrive',
        distanceMeters: 0,
        durationSeconds: 0,
        coordinates: endPt,
        pathName: arrivalLabel,
      });

      return steps;
    }

    // Build cumulative polyline distances & tangents using actual geometry vertices
    const polyline = fallbackCoords && fallbackCoords.length >= 2 ? fallbackCoords : pathNodes.map((n) => n.coords);
    const cumPolyDist: number[] = new Array(polyline.length).fill(0);
    for (let k = 1; k < polyline.length; k++) {
      cumPolyDist[k] = cumPolyDist[k - 1] + this.calculateExactDistanceMeters(polyline[k - 1], polyline[k]);
    }
    const totalRouteMeters = cumPolyDist[polyline.length - 1] || fallbackDistanceMeters || 0;

    const getIncomingTangentPoint = (edge: CampusGraphEdge | undefined, junction: Coordinates, fallbackPrev: Coordinates): Coordinates => {
      const geom = edge?.geometry;
      if (geom && geom.length >= 2) {
        for (let k = geom.length - 2; k >= 0; k--) {
          if (this.calculateExactDistanceMeters(geom[k], junction) >= 3) {
            return geom[k];
          }
        }
        return geom[0];
      }
      return fallbackPrev;
    };

    const getOutgoingTangentPoint = (edge: CampusGraphEdge | undefined, junction: Coordinates, fallbackNext: Coordinates): Coordinates => {
      const geom = edge?.geometry;
      if (geom && geom.length >= 2) {
        for (let k = 1; k < geom.length; k++) {
          if (this.calculateExactDistanceMeters(junction, geom[k]) >= 3) {
            return geom[k];
          }
        }
        return geom[geom.length - 1];
      }
      return fallbackNext;
    };

    const findMonotonicShapeIndex = (coord: Coordinates, minIdx: number): number => {
      let bestIdx = minIdx;
      let bestDist = Infinity;
      for (let k = minIdx; k < polyline.length; k++) {
        const d = this.calculateExactDistanceMeters(polyline[k], coord);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = k;
        }
        if (d <= 0.5) break;
      }
      return bestIdx;
    };

    const instructions: TurnInstruction[] = [];

    // First instruction: Depart along actual outgoing sliced geometry tangent
    const firstEdge = edges[0];
    const departOrigin = polyline[0] || pathNodes[0].coords;
    const firstOutgoingPt =
      polyline.length >= 2
        ? polyline.find((pt) => this.calculateExactDistanceMeters(departOrigin, pt) >= 3) || polyline[1]
        : getOutgoingTangentPoint(firstEdge, pathNodes[0].coords, pathNodes[1].coords);
    const initialHeading = this.getExactBearing(departOrigin, firstOutgoingPt);
    const cardinal = this.getCardinalDirection(initialHeading);

    instructions.push({
      id: `inst_0`,
      instruction: `Head ${cardinal} on ${firstEdge?.pathName || 'Campus Pathway'}`,
      maneuver: 'depart',
      distanceMeters: 0, // Backfilled below using cumulative distance to first maneuver
      durationSeconds: 0,
      coordinates: departOrigin,
      pathName: firstEdge?.pathName || 'Campus Pathway',
      startShapeIndex: 0,
    });

    // Intermediate turn instructions along interior sharp bends AND graph junctions (monotonic polyline indices)
    let searchShapeFrom = 0;
    const emitInteriorVertexTurns = (edge: CampusGraphEdge | undefined, edgeIdx: number) => {
      const geom = edge?.geometry;
      if (!geom || geom.length < 3) return;
      for (let v = 1; v < geom.length - 1; v++) {
        const prevPt = geom[v - 1];
        const turnPt = geom[v];
        const nextPt = geom[v + 1];
        if (
          this.calculateExactDistanceMeters(prevPt, turnPt) < 4 ||
          this.calculateExactDistanceMeters(turnPt, nextPt) < 4
        ) {
          continue;
        }
        const bIn = this.getExactBearing(prevPt, turnPt);
        const bOut = this.getExactBearing(turnPt, nextPt);
        let vDelta = bOut - bIn;
        if (vDelta > 180) vDelta -= 360;
        if (vDelta < -180) vDelta += 360;
        if (Math.abs(vDelta) < 42) continue;

        const shapeIdx = findMonotonicShapeIndex(turnPt, searchShapeFrom);
        if (this.calculateExactDistanceMeters(polyline[shapeIdx], turnPt) > 2.5) continue;
        const prevStartIdx = instructions[instructions.length - 1]?.startShapeIndex ?? 0;
        if (cumPolyDist[shapeIdx] - cumPolyDist[prevStartIdx] < 6) continue;

        let vManeuver: ManeuverType = 'turn_right';
        let vAction = 'Turn right to continue on';
        if (vDelta > 125 && vDelta <= 165) {
          vManeuver = 'sharp_right';
          vAction = 'Sharp right to continue on';
        } else if (vDelta > 165 || vDelta < -165) {
          vManeuver = vDelta >= 0 ? 'sharp_right' : 'sharp_left';
          vAction = 'Make a U-turn on';
        } else if (vDelta > 0 && vDelta <= 55) {
          vManeuver = 'slight_right';
          vAction = 'Slight right to continue on';
        } else if (vDelta < -125 && vDelta >= -165) {
          vManeuver = 'sharp_left';
          vAction = 'Sharp left to continue on';
        } else if (vDelta < 0 && vDelta >= -55) {
          vManeuver = 'slight_left';
          vAction = 'Slight left to continue on';
        } else if (vDelta < 0) {
          vManeuver = 'turn_left';
          vAction = 'Turn left to continue on';
        }

        searchShapeFrom = shapeIdx;
        instructions.push({
          id: `inst_${edgeIdx}_v${v}`,
          instruction: `${vAction} ${edge?.pathName || 'Campus Pathway'}`,
          maneuver: vManeuver,
          distanceMeters: 0, // Backfilled cleanly below
          durationSeconds: 0,
          coordinates: polyline[shapeIdx] || turnPt,
          pathName: edge?.pathName || 'Campus Pathway',
          startShapeIndex: shapeIdx,
        });
      }
    };

    emitInteriorVertexTurns(edges[0], 0);
    for (let i = 1; i < pathNodes.length - 1; i++) {
      const prevNode = pathNodes[i - 1];
      const currNode = pathNodes[i];
      const nextNode = pathNodes[i + 1];
      const prevEdge = edges[i - 1];
      const nextEdge = edges[i];

      const inPt = getIncomingTangentPoint(prevEdge, currNode.coords, prevNode.coords);
      const outPt = getOutgoingTangentPoint(nextEdge, currNode.coords, nextNode.coords);

      const b1 = this.getExactBearing(inPt, currNode.coords);
      const b2 = this.getExactBearing(currNode.coords, outPt);

      let delta = b2 - b1;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;

      let maneuver: ManeuverType = 'straight';
      let actionText = 'Continue straight onto';

      if (delta > 20 && delta <= 55) {
        maneuver = 'slight_right';
        actionText = 'Slight right onto';
      } else if (delta > 55 && delta <= 125) {
        maneuver = 'turn_right';
        actionText = 'Turn right onto';
      } else if (delta > 125 && delta <= 165) {
        maneuver = 'sharp_right';
        actionText = 'Sharp right onto';
      } else if (delta > 165 || delta < -165) {
        maneuver = delta >= 0 ? 'sharp_right' : 'sharp_left';
        actionText = 'Make a U-turn onto';
      } else if (delta < -20 && delta >= -55) {
        maneuver = 'slight_left';
        actionText = 'Slight left onto';
      } else if (delta < -55 && delta >= -125) {
        maneuver = 'turn_left';
        actionText = 'Turn left onto';
      } else if (delta < -125 && delta >= -165) {
        maneuver = 'sharp_left';
        actionText = 'Sharp left onto';
      }

      const prevRoadName = (prevEdge?.pathName || '').trim().toLowerCase();
      const nextRoadName = (nextEdge?.pathName || currNode.name || '').trim().toLowerCase();
      const roadNameChanged = Boolean(nextRoadName && prevRoadName && nextRoadName !== prevRoadName);

      if (maneuver !== 'straight' || roadNameChanged) {
        const shapeIdx = findMonotonicShapeIndex(currNode.coords, searchShapeFrom);
        const prevStartIdx = instructions[instructions.length - 1]?.startShapeIndex ?? 0;
        const gapFromPrev = cumPolyDist[shapeIdx] - cumPolyDist[prevStartIdx];
        if (gapFromPrev >= 2 || maneuver !== 'straight') {
          searchShapeFrom = shapeIdx;
          instructions.push({
            id: `inst_${i}`,
            instruction: `${actionText} ${nextEdge?.pathName || currNode.name}`,
            maneuver,
            distanceMeters: 0, // Backfilled cleanly below
            durationSeconds: 0,
            coordinates: polyline[shapeIdx] || currNode.coords,
            pathName: nextEdge?.pathName || currNode.name,
            startShapeIndex: shapeIdx,
          });
        }
      }

      emitInteriorVertexTurns(nextEdge, i);
    }

    // Final arrival instruction
    const lastNode = pathNodes[pathNodes.length - 1];
    const isEntrancePending =
      destination.isEntranceConfirmed === false ||
      destination.roadConnectivityStatus === 'pending_verification';
    const finalCoord = parkingTarget
      ? parkingTarget.coordinates
      : polyline[polyline.length - 1] ||
        (!isEntrancePending && (destination.entranceCoordinates || destination.coordinates)) ||
        lastNode.coords;
    const finalName = parkingTarget
      ? parkingTarget.name
      : isEntrancePending
      ? `${destination.shortName || destination.name} (Nearest Verified Road Access Point)`
      : destination.entranceCoordinates
      ? `${destination.shortName || destination.name} Entrance`
      : destination.shortName || destination.name;

    instructions.push({
      id: `inst_${pathNodes.length}`,
      instruction: `Arrive at ${finalName}`,
      maneuver: 'arrive',
      distanceMeters: 0,
      durationSeconds: 0,
      coordinates: finalCoord,
      pathName: finalName,
      startShapeIndex: polyline.length - 1,
    });

    // Backfill exact cumulative leg distances & durations from startShapeIndex to next maneuver startShapeIndex
    for (let idx = 0; idx < instructions.length - 1; idx++) {
      const s0 = instructions[idx].startShapeIndex ?? 0;
      const s1 = instructions[idx + 1].startShapeIndex ?? polyline.length - 1;
      const legMeters = Math.max(0, Math.round(cumPolyDist[s1] - cumPolyDist[s0]));
      instructions[idx].distanceMeters = legMeters;
      instructions[idx].durationSeconds = Math.max(0, Math.round(legMeters / speedMps));
    }

    // Ensure at least non-zero depart length if short fallback exists
    if (instructions.length === 2 && instructions[0].distanceMeters === 0 && totalRouteMeters > 0) {
      const dist = Math.max(1, Math.round(totalRouteMeters));
      instructions[0].distanceMeters = dist;
      instructions[0].durationSeconds = Math.max(1, Math.round(dist / speedMps));
    }

    return instructions;
  }

  private getCardinalDirection(bearing: number): string {
    if (bearing >= 337.5 || bearing < 22.5) return 'north';
    if (bearing >= 22.5 && bearing < 67.5) return 'northeast';
    if (bearing >= 67.5 && bearing < 112.5) return 'east';
    if (bearing >= 112.5 && bearing < 157.5) return 'southeast';
    if (bearing >= 157.5 && bearing < 202.5) return 'south';
    if (bearing >= 202.5 && bearing < 247.5) return 'southwest';
    if (bearing >= 247.5 && bearing < 292.5) return 'west';
    return 'northwest';
  }

  /**
   * Main Route Calculation API (Supports Valhalla Primary Routing, Multi-Candidate Recovery & Campus Graph Fallback)
   */
  public async calculateRoute(
    origin: Coordinates | null,
    destination: CampusLocation,
    mode: NavigationMode,
    preferEngine?: 'campus' | 'google' | 'valhalla',
    options?: {
      signal?: AbortSignal;
      onPhaseChange?: (phase: 'searching' | 'fallback') => void;
    }
  ): Promise<RoutePlan> {
    if (mode === 'car') {
      const result = await this.calculateRouteOptions(origin, destination, mode, 'campus', options);
      return result.primaryRoute;
    }
    if (preferEngine === 'google') {
      return this.calculateGoogleRoute(origin, destination, mode);
    }
    const result = await this.calculateRouteOptions(origin, destination, mode, preferEngine, options);
    return result.primaryRoute;
  }

  /**
   * Multi-Route Discovery API (Google Maps-Style Alternative Corridors):
   * Discovers up to 3 genuinely distinct, connected, and verified paths using
   * Valhalla alternates and/or the verified campus road/walkway network.
   */
  public async calculateRouteOptions(
    origin: Coordinates | null,
    destination: CampusLocation,
    mode: NavigationMode,
    preferEngine?: 'campus' | 'google' | 'valhalla',
    options?: {
      signal?: AbortSignal;
      onPhaseChange?: (phase: 'searching' | 'fallback') => void;
      maxOptions?: number;
      landmarks?: CampusLocation[];
    }
  ): Promise<RouteAlternativesResult> {
    const maxOptions = Math.max(1, Math.min(4, options?.maxOptions ?? 3));
    const landmarks =
      options?.landmarks && options.landmarks.length > 0
        ? options.landmarks
        : Array.isArray(CAMPUS_LOCATIONS)
        ? CAMPUS_LOCATIONS
        : [];

    if (options?.signal?.aborted) {
      const cancelled: RoutePlan = {
        origin,
        destination,
        mode,
        status: 'error',
        errorCode: 'REQUEST_CANCELLED',
        distanceMeters: 0,
        estimatedTimeMinutes: 0,
        pathCoordinates: [],
        instructions: [],
        isVerifiedRoute: false,
        unreachableReason: 'Route calculation was cancelled by a newer request.',
      };
      return { primaryRoute: cancelled, routes: [] };
    }

    if (!destination.coordinates) {
      const missing: RoutePlan = {
        origin,
        destination,
        mode,
        status: 'error',
        distanceMeters: 0,
        estimatedTimeMinutes: 0,
        pathCoordinates: [],
        instructions: [],
        isVerifiedRoute: false,
        unreachableReason: `${destination.name} has coordinates pending on-ground physical GPS survey.`,
      };
      return { primaryRoute: missing, routes: [] };
    }

    options?.onPhaseChange?.('searching');

    // Enforce verified campus-graph-only routing for car mode regardless of preferEngine.
    // Never invoke Valhalla, Google, or Geoapify for car routes, alternatives, or fallbacks.
    if (mode === 'car') {
      const carGraphRoutes = await this.findCampusGraphRouteAlternatives(
        origin,
        destination,
        'car',
        maxOptions,
        { checkImmediateArrival: true }
      );
      if (carGraphRoutes.length > 0 && carGraphRoutes[0].status === 'available') {
        const annotated = this.assignRouteCorridorDescriptions(carGraphRoutes, landmarks);
        return { primaryRoute: annotated[0], routes: annotated };
      }
      const carPlan = carGraphRoutes[0] || (await this.calculateCampusGraphRoute(origin, destination, 'car'));
      return {
        primaryRoute: carPlan,
        routes: carPlan.status === 'available' ? [carPlan] : [],
      };
    }

    if (preferEngine === 'google') {
      const googlePlan = await this.calculateGoogleRoute(origin, destination, mode);
      if (googlePlan.status === 'available') {
        const annotated = this.assignRouteCorridorDescriptions([googlePlan], landmarks);
        return { primaryRoute: annotated[0], routes: annotated };
      }
      return { primaryRoute: googlePlan, routes: [] };
    }

    if (preferEngine === 'valhalla') {
      const blockedDestination =
        destination.id === 'building-41' && !destination.isEntranceConfirmed;
      if (blockedDestination) {
        const blockedPlan = await this.calculateCampusGraphRoute(origin, destination, mode);
        return { primaryRoute: blockedPlan, routes: [] };
      }

      const destCoord = destination.entranceCoordinates || destination.coordinates;
      const isIntraCampus =
        (!origin || this.isWithinCampus(origin)) &&
        (!destCoord || this.isWithinCampus(destCoord));

      // Use verified campus graph as primary engine for intra-campus Bike routing
      // so Bike follows shared vehicular corridors and one-way restrictions aligned with Car.
      if (mode === 'bike' && isIntraCampus) {
        const bikeGraphRoutes = await this.findCampusGraphRouteAlternatives(
          origin,
          destination,
          'bike',
          maxOptions
        );
        if (bikeGraphRoutes.length > 0 && bikeGraphRoutes[0].status === 'available') {
          const annotated = this.assignRouteCorridorDescriptions(bikeGraphRoutes, landmarks);
          return { primaryRoute: annotated[0], routes: annotated };
        }
        const bikePlan = bikeGraphRoutes[0];
        if (
          bikePlan &&
          (bikePlan.errorCode === 'ROAD_CLOSURE' ||
            bikePlan.errorCode === 'BUILDING_COLLISION' ||
            bikePlan.errorCode === 'NO_PERMITTED_PATHWAY')
        ) {
          return { primaryRoute: bikePlan, routes: [] };
        }
      }

      options?.onPhaseChange?.('searching');
      const valhallaResult = await this.calculateValhallaRouteOptions(origin, destination, mode, options);
      if (valhallaResult.primaryRoute.errorCode === 'REQUEST_CANCELLED' || options?.signal?.aborted) {
        return valhallaResult;
      }
      if (valhallaResult.primaryRoute.status === 'available') {
        const valhallaBestDist = valhallaResult.primaryRoute.distanceMeters || Infinity;
        let merged = [...valhallaResult.routes];
        const destCoord = destination.entranceCoordinates || destination.coordinates;
        const canQueryCampusGraph =
          (mode === 'walking' || mode === 'bike') &&
          (!origin || this.isWithinCampus(origin)) &&
          (!destCoord || this.isWithinCampus(destCoord));

        if (canQueryCampusGraph) {
          const graphOptions = await this.findCampusGraphRouteAlternatives(
            origin,
            destination,
            mode,
            maxOptions
          );
          const customRoutesToPromote: RoutePlan[] = [];
          const otherGraphRoutes: RoutePlan[] = [];

          for (const gRoute of graphOptions) {
            if (gRoute.status !== 'available') continue;
            const usesCustomRoad = Boolean(
              gRoute.edgeIds?.some((id) => id.startsWith('custom_'))
            );
            if (usesCustomRoad && gRoute.distanceMeters <= valhallaBestDist * 1.15) {
              customRoutesToPromote.push(gRoute);
            } else {
              otherGraphRoutes.push(gRoute);
            }
          }

          for (const cRoute of customRoutesToPromote.reverse()) {
            if (merged.every((existing) => this.areRoutesGenuinelyDistinct(existing, cRoute))) {
              merged.unshift(cRoute);
            }
          }

          for (const gRoute of otherGraphRoutes) {
            if (merged.length >= maxOptions) break;
            if (merged.every((existing) => this.areRoutesGenuinelyDistinct(existing, gRoute))) {
              merged.push(gRoute);
            }
          }
        }
        const annotated = this.assignRouteCorridorDescriptions(merged.slice(0, maxOptions), landmarks);
        return { primaryRoute: annotated[0], routes: annotated };
      }
      options?.onPhaseChange?.('fallback');
      const graphRoutes = await this.findCampusGraphRouteAlternatives(
        origin,
        destination,
        mode,
        maxOptions
      );
      const valhallaPlan = valhallaResult.primaryRoute;
      const fallbackNote = !origin
        ? 'Preview from Main Gate 1. Enable GPS for navigation from your current location.'
        : valhallaPlan.errorCode === 'UNSUPPORTED_MODE'
        ? 'Valhalla does not support verified wheelchair routing; using the verified campus graph.'
        : `Valhalla unavailable (${valhallaPlan.errorCode || 'no route'}); using the verified campus graph fallback.`;

      if (graphRoutes.length > 0 && graphRoutes[0].status === 'available') {
        const annotated = this.assignRouteCorridorDescriptions(graphRoutes, landmarks).map((r) => ({
          ...r,
          previewOriginNotice:
            r.previewOriginNotice ||
            (!origin ? 'Preview from Main Gate 1. Enable GPS for navigation from your current location.' : undefined),
          notes: r.notes?.includes(fallbackNote)
            ? r.notes
            : [r.notes, fallbackNote].filter(Boolean).join(' '),
        }));
        return { primaryRoute: annotated[0], routes: annotated };
      }

      const campusPlan = await this.calculateCampusGraphRoute(origin, destination, mode);
      const enrichedFallback: RoutePlan = {
        ...campusPlan,
        errorCode:
          campusPlan.status === 'available'
            ? undefined
            : campusPlan.errorCode || valhallaPlan.errorCode,
        notes: [
          campusPlan.notes,
          campusPlan.notes?.includes(fallbackNote) ? '' : fallbackNote,
          campusPlan.status === 'available' || !origin ? '' : valhallaPlan.unreachableReason,
        ]
          .filter(Boolean)
          .join(' '),
      };
      return {
        primaryRoute: enrichedFallback,
        routes: enrichedFallback.status === 'available' ? [enrichedFallback] : [],
      };
    }

    options?.onPhaseChange?.('searching');

    // 0. Immediate Arrival Check
    const targetCoord = destination.entranceCoordinates || destination.coordinates;
    if (origin && targetCoord) {
      const directDist = this.calculateStraightLineMeters(origin, targetCoord);
      if (directDist <= 35) {
        const arrived: RoutePlan = {
          id: 'route_opt_0',
          origin,
          destination,
          mode,
          status: 'available',
          distanceMeters: 0,
          estimatedTimeMinutes: 0,
          pathCoordinates: [origin, targetCoord],
          instructions: [
            {
              id: 'inst_arrived_now',
              instruction: `You have arrived at ${destination.shortName || destination.name}!`,
              maneuver: 'arrive',
              distanceMeters: 0,
              durationSeconds: 0,
              coordinates: targetCoord,
              pathName: `${destination.shortName || destination.name} Entrance`,
            },
          ],
          isVerifiedRoute: true,
          sourceEngine: 'campus_graph',
          corridorLabel: 'At destination',
          routeSummary: 'You are already at this destination entrance.',
          notes: 'You are already at this destination entrance.',
          isAlreadyAtDestination: true,
        };
        return { primaryRoute: arrived, routes: [arrived] };
      }
    }

    // 1. Primary Routing Engine: Verified Campus Routing Graph (multiple distinct corridors)
    const graphRoutes = await this.findCampusGraphRouteAlternatives(
      origin,
      destination,
      mode,
      maxOptions
    );
    if (graphRoutes.length > 0 && graphRoutes[0].status === 'available') {
      const annotated = this.assignRouteCorridorDescriptions(graphRoutes, landmarks);
      return { primaryRoute: annotated[0], routes: annotated };
    }

    const campusPlan = graphRoutes[0] || (await this.calculateCampusGraphRoute(origin, destination, mode));

    if (destination.id === 'building-41' && !destination.isEntranceConfirmed) {
      return { primaryRoute: campusPlan, routes: [] };
    }

    options?.onPhaseChange?.('fallback');
    const valhallaResult = await this.calculateValhallaRouteOptions(origin, destination, mode, options);
    if (valhallaResult.primaryRoute.errorCode === 'REQUEST_CANCELLED' || options?.signal?.aborted) {
      return valhallaResult;
    }
    if (valhallaResult.primaryRoute.status === 'available') {
      const annotated = this.assignRouteCorridorDescriptions(valhallaResult.routes, landmarks);
      return { primaryRoute: annotated[0], routes: annotated };
    }

    // 2. Secondary Optional Fallback: Geoapify Routing API
    if (mode !== 'wheelchair' && origin && destination.coordinates && geoapifyService.isConfigured()) {
      try {
        const destCoord = destination.entranceCoordinates || destination.coordinates;
        const geoapifyResult = await geoapifyService.calculateRoute(origin, destCoord, mode);
        if (geoapifyResult && geoapifyResult.coordinates.length > 1) {
          const instructions: TurnInstruction[] = geoapifyResult.steps.map((st, i) => ({
            id: `inst_geoapify_${i}`,
            instruction: st.instruction,
            maneuver: (i === geoapifyResult.steps.length - 1
              ? 'arrive'
              : mapTextInstructionManeuver(st.instruction)) as ManeuverType,
            distanceMeters: st.distanceMeters,
            durationSeconds: st.durationSeconds,
            coordinates: st.coordinates,
            pathName: 'Public Road Pathway',
          }));

          const geoPlan: RoutePlan = {
            id: 'route_opt_0',
            origin,
            destination,
            mode,
            status: 'available',
            sourceEngine: 'geoapify',
            distanceMeters: geoapifyResult.distanceMeters,
            estimatedTimeMinutes: geoapifyResult.durationMinutes,
            pathCoordinates: geoapifyResult.coordinates,
            instructions,
            isVerifiedRoute: false,
            notes: `Valhalla unavailable: ${valhallaResult.primaryRoute.unreachableReason || 'no Valhalla route was returned.'} Route calculated via Geoapify Public Road Routing API and remains unverified; campus path survey pending.`,
          };
          const annotated = this.assignRouteCorridorDescriptions([geoPlan], landmarks);
          return { primaryRoute: annotated[0], routes: annotated };
        }
      } catch (err) {
        console.warn('Geoapify route fallback failed gracefully:', err);
      }
    }

    const unavailablePlan: RoutePlan = {
      ...campusPlan,
      notes: [campusPlan.notes, valhallaResult.primaryRoute.unreachableReason].filter(Boolean).join(' '),
    };
    return { primaryRoute: unavailablePlan, routes: [] };
  }

  private convertValhallaPayloadToRoutePlan(
    parsed: ValhallaParsedRoute,
    origin: Coordinates,
    destination: CampusLocation,
    mode: NavigationMode,
    target: Coordinates,
    optionIdx: number
  ): RoutePlan {
    const instructions: TurnInstruction[] = parsed.steps.map((step, index) => {
      const maneuver = mapValhallaManeuver(step);
      const roadLabel =
        step.streetNames && step.streetNames.length > 0
          ? step.streetNames.join(' / ')
          : maneuver === 'arrive'
          ? destination.shortName || destination.name
          : '';
      return {
        id: `valhalla_${optionIdx}_inst_${index}`,
        instruction: step.instruction,
        maneuver,
        distanceMeters: step.distanceMeters,
        durationSeconds: step.durationSeconds,
        coordinates: step.coordinates,
        pathName: roadLabel,
        streetNames: step.streetNames,
        startShapeIndex: step.beginShapeIndex,
      };
    });

    if (instructions.length === 0) {
      instructions.push({
        id: `valhalla_${optionIdx}_inst_depart`,
        instruction: 'Continue along the calculated route',
        maneuver: 'depart',
        distanceMeters: parsed.distanceMeters,
        durationSeconds: parsed.durationSeconds,
        coordinates: parsed.pathCoordinates[0],
        pathName: destination.shortName || destination.name,
        startShapeIndex: 0,
      });
    }
    if (instructions[instructions.length - 1]?.maneuver !== 'arrive') {
      instructions.push({
        id: `valhalla_${optionIdx}_inst_arrive`,
        instruction: `Arrive at ${destination.shortName || destination.name}`,
        maneuver: 'arrive',
        distanceMeters: 0,
        durationSeconds: 0,
        coordinates: target,
        pathName: destination.shortName || destination.name,
        startShapeIndex: parsed.pathCoordinates.length - 1,
      });
    }

    const hasPendingEntrance =
      destination.isEntranceConfirmed === false ||
      destination.roadConnectivityStatus === 'pending_verification' ||
      destination.id === 'block-26' ||
      destination.id === 'block-27';

    return {
      id: `valhalla_opt_${optionIdx}`,
      origin,
      destination,
      mode,
      status: 'available',
      sourceEngine: 'valhalla',
      distanceMeters: parsed.distanceMeters,
      estimatedTimeMinutes: Math.max(1, Math.round(parsed.durationSeconds / 60)),
      pathCoordinates: parsed.pathCoordinates,
      instructions,
      isVerifiedRoute: false,
      notes: [
        'Calculated by Valhalla using OpenStreetMap; route and access rules are not campus-verified, and live campus road closures are not applied.',
        hasPendingEntrance
          ? 'Destination entrance is pending physical verification; route endpoint must not be treated as a confirmed entrance.'
          : '',
        destination.id === 'block-26' || destination.id === 'block-27'
          ? 'This block uses the shared Block 25-28 complex coordinate; it is not an individually surveyed entrance.'
          : '',
      ]
        .filter(Boolean)
        .join(' '),
    };
  }

  public async calculateValhallaRouteOptions(
    origin: Coordinates | null,
    destination: CampusLocation,
    mode: NavigationMode,
    options?: {
      signal?: AbortSignal;
      onPhaseChange?: (phase: 'searching' | 'fallback') => void;
    }
  ): Promise<RouteAlternativesResult> {
    const plan = await this.calculateValhallaRoute(origin, destination, mode, options);
    if (plan.status !== 'available' || !origin) {
      return { primaryRoute: plan, routes: [] };
    }
    const collected = (plan as RoutePlan & { _valhallaRoutes?: RoutePlan[] })._valhallaRoutes;
    const cleanRoutes = (collected && collected.length > 0 ? collected : [plan]).map((r) => {
      const copy = { ...r };
      delete (copy as any)._valhallaRoutes;
      return copy;
    });
    return { primaryRoute: cleanRoutes[0], routes: cleanRoutes };
  }

  public async calculateValhallaRoute(
    origin: Coordinates | null,
    destination: CampusLocation,
    mode: NavigationMode,
    options?: {
      signal?: AbortSignal;
      onPhaseChange?: (phase: 'searching' | 'fallback') => void;
    }
  ): Promise<RoutePlan> {
    const target = destination.entranceCoordinates || destination.coordinates;
    if (!origin || !target) {
      return {
        origin,
        destination,
        mode,
        status: 'unavailable',
        sourceEngine: 'valhalla',
        errorCode: !origin ? 'GPS_REQUIRED' : 'MISSING_DESTINATION_COORDS',
        requiresGpsPermission: !origin,
        distanceMeters: 0,
        estimatedTimeMinutes: 0,
        pathCoordinates: [],
        instructions: [],
        isVerifiedRoute: false,
        unreachableReason: !origin
          ? 'A live GPS origin is required for Valhalla routing. Enable location permission and try again.'
          : `${destination.name} has no coordinates; no route was drawn.`,
      };
    }

    let result = await valhallaService.calculateRoute(origin, target, mode, {
      signal: options?.signal,
    });

    // If Valhalla returned ZERO_RESULTS (e.g. raw origin/destination snapped to a disconnected OSM stub),
    // retry with verified Main Campus Network (Component 1) snapped road-access points before failing over.
    if (result.status === 'ZERO_RESULTS' && !options?.signal?.aborted) {
      const connectedOriginSnaps = this.findCandidateSnapPoints(origin, mode, 160, 4).filter(
        (c) => c.nearestNode.componentId === 1
      );
      const destSnapRadius = destination.entranceCoordinates ? 60 : 160;
      const connectedDestSnaps = this.findCandidateSnapPoints(target, mode, destSnapRadius, 4).filter(
        (c) => c.nearestNode.componentId === 1
      );

      const distinctOriginAlts = [
        ...connectedOriginSnaps.map((c) => c.snappedPoint),
        ...connectedOriginSnaps.map((c) => c.nearestNode.coords),
      ].filter((pt) => this.calculateStraightLineMeters(origin, pt) >= 6);

      const distinctDestAlts = [
        ...connectedDestSnaps.map((c) => c.snappedPoint),
        ...connectedDestSnaps.map((c) => c.nearestNode.coords),
      ].filter((pt) => this.calculateStraightLineMeters(target, pt) >= 6);

      const altPairs: Array<[Coordinates, Coordinates]> = [];
      if (distinctOriginAlts[0]) {
        altPairs.push([distinctOriginAlts[0], distinctDestAlts[0] || target]);
      }
      if (distinctDestAlts[0] && distinctDestAlts[0] !== target && !distinctOriginAlts[0]) {
        altPairs.push([origin, distinctDestAlts[0]]);
      }

      for (const [altOrigin, altTarget] of altPairs.slice(0, 2)) {
        if (options?.signal?.aborted) break;
        options?.onPhaseChange?.('fallback');
        const snapRetry = await valhallaService.calculateRoute(altOrigin, altTarget, mode, {
          signal: options?.signal,
          maxRetries: 1,
        });
        if (snapRetry.status === 'OK' || snapRetry.errorCode === 'REQUEST_CANCELLED') {
          result = snapRetry;
          break;
        }
      }
    }

    if (result.status !== 'OK' || result.pathCoordinates.length < 2) {
      const unsupported = result.status === 'UNSUPPORTED_MODE';
      const cancelled = result.errorCode === 'REQUEST_CANCELLED';
      return {
        origin,
        destination,
        mode,
        status: cancelled ? 'error' : (result.status === 'ZERO_RESULTS' || unsupported ? 'unavailable' : 'error'),
        sourceEngine: 'valhalla',
        errorCode: result.errorCode,
        distanceMeters: 0,
        estimatedTimeMinutes: 0,
        pathCoordinates: [],
        instructions: [],
        isVerifiedRoute: false,
        unreachableReason: result.errorMessage || 'Valhalla returned no valid route geometry. No route was drawn.',
      };
    }

    const primaryPlan = this.convertValhallaPayloadToRoutePlan(
      {
        pathCoordinates: result.pathCoordinates,
        distanceMeters: result.distanceMeters,
        durationSeconds: result.durationSeconds,
        steps: result.steps,
      },
      origin,
      destination,
      mode,
      target,
      0
    );

    const valhallaRoutes: RoutePlan[] = [primaryPlan];
    if (Array.isArray(result.alternates) && result.alternates.length > 0) {
      result.alternates.forEach((alt, idx) => {
        const altPlan = this.convertValhallaPayloadToRoutePlan(
          alt,
          origin,
          destination,
          mode,
          target,
          idx + 1
        );
        if (valhallaRoutes.every((existing) => this.areRoutesGenuinelyDistinct(existing, altPlan))) {
          valhallaRoutes.push(altPlan);
        }
      });
    }

    (primaryPlan as RoutePlan & { _valhallaRoutes?: RoutePlan[] })._valhallaRoutes = valhallaRoutes;
    return primaryPlan;
  }

  /**
   * Calculate route via official Google Routes API v2 (Compute Routes through backend proxy).
   * Strictly uses user's actual GPS origin, returns real polyline & turn-by-turn instructions,
   * never draws fake straight-line routes, and never falls back silently to approximate routes.
   */
  public async calculateGoogleRoute(
    origin: Coordinates | null,
    destination: CampusLocation,
    mode: NavigationMode
  ): Promise<RoutePlan> {
    if (!destination.coordinates) {
      return {
        origin,
        destination,
        mode,
        status: 'error',
        sourceEngine: 'google_routes_api',
        errorCode: 'MISSING_DESTINATION_COORDS',
        distanceMeters: 0,
        estimatedTimeMinutes: 0,
        pathCoordinates: [],
        instructions: [],
        isVerifiedRoute: false,
        unreachableReason: `${destination.name} does not have verified coordinates yet.`,
      };
    }

    if (!origin) {
      return {
        origin: null,
        destination,
        mode,
        status: 'unavailable',
        sourceEngine: 'google_routes_api',
        errorCode: 'GPS_REQUIRED',
        requiresGpsPermission: true,
        distanceMeters: 0,
        estimatedTimeMinutes: 0,
        pathCoordinates: [],
        instructions: [],
        isVerifiedRoute: false,
        unreachableReason:
          'Live GPS location is required for Google Routes navigation. Enable location permission and try again.',
      };
    }

    const targetCoord = destination.entranceCoordinates || destination.coordinates;
    const gResult = await googleMapsService.computeRoutes(origin, targetCoord, mode);

    if (gResult.status === 'OK' && gResult.pathCoordinates.length >= 2) {
      const instructions: TurnInstruction[] = (gResult.steps || []).map((step, idx) => ({
        id: `g_inst_${idx}`,
        instruction: step.instruction,
        maneuver: mapGoogleManeuver(step.maneuver),
        distanceMeters: step.distanceMeters,
        durationSeconds: step.durationSeconds,
        coordinates: step.startLocation,
        pathName: step.instruction,
      }));

      const finalName = destination.entranceCoordinates
        ? `${destination.shortName || destination.name} Entrance`
        : (destination.shortName || destination.name);

      instructions.push({
        id: 'g_inst_arrival',
        instruction: `Arrive at ${finalName}`,
        maneuver: 'arrive',
        distanceMeters: 0,
        durationSeconds: 0,
        coordinates: targetCoord,
        pathName: finalName,
      });

      const estimatedMinutes = Math.max(1, Math.round(gResult.durationSeconds / 60));
      const directDist = this.calculateStraightLineMeters(origin, targetCoord);

      return {
        origin,
        destination,
        mode,
        status: 'available',
        sourceEngine: 'google_routes_api',
        distanceMeters: gResult.distanceMeters,
        estimatedTimeMinutes: estimatedMinutes,
        pathCoordinates: gResult.pathCoordinates,
        instructions,
        isVerifiedRoute: true,
        isAlreadyAtDestination: directDist <= 20,
        notes: `Calculated by Google Routes API (${gResult.summary || 'Compute Routes v2'}).`,
      };
    }

    const isUnavailableOnly = gResult.status === 'ZERO_RESULTS' || gResult.status === 'UNSUPPORTED_MODE';

    return {
      origin,
      destination,
      mode,
      status: isUnavailableOnly ? 'unavailable' : 'error',
      sourceEngine: 'google_routes_api',
      errorCode: gResult.errorCode || gResult.status,
      distanceMeters: 0,
      estimatedTimeMinutes: 0,
      pathCoordinates: [],
      instructions: [],
      isVerifiedRoute: false,
      unreachableReason:
        gResult.errorMessage ||
        'Google Routes API could not find a route between your live GPS position and this destination.',
    };
  }

  /**
   * Checks if two valid routes traverse genuinely different physical corridors
   * (avoiding duplicates or micro sidewalk variations).
   */
  public areRoutesGenuinelyDistinct(routeA: RoutePlan, routeB: RoutePlan): boolean {
    if (routeA.pathCoordinates.length < 2 || routeB.pathCoordinates.length < 2) return false;

    if (routeA.edgeIds && routeA.edgeIds.length > 0 && routeB.edgeIds && routeB.edgeIds.length > 0) {
      const baseEdge = (id: string) => id.replace(/_(fwd|rev)$/, '');
      const setA = new Set(routeA.edgeIds.map(baseEdge));
      const setB = routeB.edgeIds.map(baseEdge);
      const overlapCount = setB.filter((id) => setA.has(id)).length;
      const overlapRatio = overlapCount / Math.max(1, Math.min(setA.size, setB.length));
      if (overlapRatio > 0.78) {
        return false;
      }
    }

    const interiorMetrics = (source: Coordinates[], targetPolyline: Coordinates[]) => {
      let maxDev = 0;
      let distinctLen = 0;
      for (let i = 0; i < source.length - 1; i++) {
        const segA = source[i];
        const segB = source[i + 1];
        const segLen = this.calculateStraightLineMeters(segA, segB);
        const mid = { lat: (segA.lat + segB.lat) / 2, lng: (segA.lng + segB.lng) / 2 };
        const snapMid = this.snapPointToPolyline(mid, targetPolyline, 500);
        const snapPt = this.snapPointToPolyline(segB, targetPolyline, 500);
        maxDev = Math.max(maxDev, snapMid.distanceToRoute, snapPt.distanceToRoute);
        if (snapMid.distanceToRoute >= 14) {
          distinctLen += segLen;
        }
      }
      return { maxDev, distinctLen };
    };

    const mBtoA = interiorMetrics(routeB.pathCoordinates, routeA.pathCoordinates);
    const mAtoB = interiorMetrics(routeA.pathCoordinates, routeB.pathCoordinates);
    const maxDeviation = Math.max(mBtoA.maxDev, mAtoB.maxDev);
    const distinctLength = Math.max(mBtoA.distinctLen, mAtoB.distinctLen);
    const minRequiredDistinctLen = Math.min(35, Math.max(18, routeB.distanceMeters * 0.2));

    if (maxDeviation < 15 || distinctLength < minRequiredDistinctLen) {
      return false;
    }

    const shortest = Math.min(routeA.distanceMeters, routeB.distanceMeters);
    const longest = Math.max(routeA.distanceMeters, routeB.distanceMeters);
    if (shortest > 0 && longest > Math.max(shortest * 1.85, shortest + 110)) {
      return false;
    }

    return true;
  }

  /**
   * Computes interior polyline proximity and direction vector from closest point on path to landmark.
   */
  private measureLandmarkProximityToRoute(
    landmark: CampusLocation,
    polyline: Coordinates[]
  ): { distanceMeters: number; dx: number; dy: number; fractionAlong: number } | null {
    if (!landmark.coordinates || polyline.length < 2) return null;
    const snap = this.snapPointToPolyline(landmark.coordinates, polyline, 500);
    const cosLat = Math.cos((landmark.coordinates.lat * Math.PI) / 180);
    const dx = (landmark.coordinates.lng - snap.snappedPoint.lng) * cosLat * 111320;
    const dy = (landmark.coordinates.lat - snap.snappedPoint.lat) * 111320;
    const fractionAlong = (snap.segmentIndex + snap.fraction) / Math.max(1, polyline.length - 1);
    return {
      distanceMeters: snap.distanceToRoute,
      dx,
      dy,
      fractionAlong,
    };
  }

  /**
   * Dynamically annotates routes with human-readable corridor descriptions derived
   * exclusively from actual route geometry, road names, and nearby registered campus landmarks.
   */
  public assignRouteCorridorDescriptions(
    routes: RoutePlan[],
    landmarksInput?: CampusLocation[]
  ): RoutePlan[] {
    if (routes.length === 0) return [];
    const rawLandmarks =
      landmarksInput && landmarksInput.length > 0
        ? landmarksInput
        : Array.isArray(CAMPUS_LOCATIONS)
        ? CAMPUS_LOCATIONS
        : [];

    const firstRoute = routes[0];
    const originCoord = firstRoute.origin || firstRoute.pathCoordinates[0];
    const destCoord =
      firstRoute.destination.entranceCoordinates ||
      firstRoute.destination.coordinates ||
      firstRoute.pathCoordinates[firstRoute.pathCoordinates.length - 1];

    // Prefer user-confirmed / custom landmarks and exclude legacy shared/archived duplicates
    const usableLandmarks = rawLandmarks
      .filter((loc) => {
        if (!loc.coordinates) return false;
        if (loc.id === firstRoute.destination.id) return false;
        if (loc.id === 'block-26' || loc.id === 'block-27' || loc.id === 'gate-1') return false;
        if (loc.verificationStatus === 'pending_survey' || loc.verificationStatus === 'archived_pending_confirmation') {
          return false;
        }
        if (originCoord && this.calculateStraightLineMeters(originCoord, loc.coordinates) < 22) {
          return false;
        }
        if (destCoord && this.calculateStraightLineMeters(destCoord, loc.coordinates) < 22) {
          return false;
        }
        return Boolean((loc.shortName || loc.name || '').trim());
      })
      .sort((a, b) => {
        const scoreA = a.verificationStatus === 'user_confirmed_candidate' ? 2 : 1;
        const scoreB = b.verificationStatus === 'user_confirmed_candidate' ? 2 : 1;
        return scoreB - scoreA;
      });

    // Deduplicate landmarks that share nearly identical coordinates (<12m), preferring user-confirmed entries
    const dedupedLandmarks: CampusLocation[] = [];
    for (const lm of usableLandmarks) {
      if (
        !dedupedLandmarks.some(
          (kept) =>
            kept.coordinates &&
            lm.coordinates &&
            this.calculateStraightLineMeters(kept.coordinates, lm.coordinates) < 12
        )
      ) {
        dedupedLandmarks.push(lm);
      }
    }

    const ordered = [...routes];
    const minDistance = Math.min(...ordered.map((r) => r.distanceMeters));
    const proximitiesPerRoute = ordered.map((route) => {
      const list = dedupedLandmarks
        .map((lm) => {
          const prox = this.measureLandmarkProximityToRoute(lm, route.pathCoordinates);
          if (!prox || prox.distanceMeters > 45) return null;
          return { loc: lm, name: lm.shortName || lm.name, ...prox };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
        .sort((a, b) => a.distanceMeters - b.distanceMeters);
      return list;
    });

    const usedLabels = new Set<string>();

    const describedRoutes = ordered.map((route, idx) => {
      const nearby = proximitiesPerRoute[idx];
      const otherProximities = proximitiesPerRoute.filter((_, j) => j !== idx);

      // Find opposite-side "Between A and B" landmark pairs within <= 36m of route
      type PairCandidate = {
        label: string;
        names: string[];
        score: number;
      };
      const betweenPairs: PairCandidate[] = [];
      for (let i = 0; i < nearby.length; i++) {
        for (let j = i + 1; j < nearby.length; j++) {
          const a = nearby[i];
          const b = nearby[j];
          if (a.distanceMeters > 36 || b.distanceMeters > 36) continue;
          const magA = Math.hypot(a.dx, a.dy);
          const magB = Math.hypot(b.dx, b.dy);
          if (magA < 2 || magB < 2) continue;
          const dot = (a.dx * b.dx + a.dy * b.dy) / (magA * magB);
          // Path runs between A and B when landmarks lie on opposite flanks
          if (dot > -0.2) continue;

          // Reward pairs that clearly distinguish this route from alternative routes
          const alsoNearOnOther = otherProximities.some(
            (otherList) =>
              otherList.some((x) => x.loc.id === a.loc.id && x.distanceMeters <= 32) &&
              otherList.some((x) => x.loc.id === b.loc.id && x.distanceMeters <= 32)
          );
          const aOtherDist = otherProximities.reduce((m, o) => {
            const found = o.find((x) => x.loc.id === a.loc.id);
            return Math.min(m, found ? found.distanceMeters : 999);
          }, 999);
          const bOtherDist = otherProximities.reduce((m, o) => {
            const found = o.find((x) => x.loc.id === b.loc.id);
            return Math.min(m, found ? found.distanceMeters : 999);
          }, 999);
          const pairIsExclusive =
            otherProximities.length > 0 &&
            !alsoNearOnOther &&
            (aOtherDist > a.distanceMeters + 12 || bOtherDist > b.distanceMeters + 12);
          const priorityBonus =
            (a.loc.verificationStatus === 'user_confirmed_candidate' ? 0 : 12) +
            (b.loc.verificationStatus === 'user_confirmed_candidate' ? 0 : 12);
          const pairLabel = `Between ${a.name} and ${b.name}`;
          const score =
            (a.distanceMeters + b.distanceMeters) / 2 +
            priorityBonus -
            (pairIsExclusive ? 22 : 0) +
            (alsoNearOnOther ? 35 : 0) +
            (usedLabels.has(pairLabel) ? 50 : 0);
          betweenPairs.push({ label: pairLabel, names: [a.name, b.name], score });
        }
      }
      betweenPairs.sort((a, b) => a.score - b.score);

      // Find single discriminating "Alongside X" / "Via X" landmark
      const singleCandidates = nearby
        .filter((item) => item.distanceMeters <= 40)
        .map((item) => {
          const otherDist = otherProximities.reduce((minD, otherList) => {
            const found = otherList.find((x) => x.loc.id === item.loc.id);
            return Math.min(minD, found ? found.distanceMeters : 999);
          }, 999);
          const isExclusive = otherProximities.length > 0 && otherDist > item.distanceMeters + 14;
          const label = `Alongside ${item.name}`;
          const score =
            item.distanceMeters +
            (item.loc.verificationStatus === 'user_confirmed_candidate' ? 0 : 10) -
            (isExclusive ? 22 : 0) +
            (usedLabels.has(label) ? 45 : 0);
          return { label, names: [item.name], score, isExclusive, dist: item.distanceMeters };
        })
        .sort((a, b) => a.score - b.score);

      const distinctPathNames = Array.from(
        new Set(
          route.instructions
            .map((inst) => inst.pathName)
            .filter(
              (name) =>
                Boolean(name) &&
                !name.includes(route.destination.shortName || route.destination.name) &&
                name !== 'Campus Pathway'
            )
        )
      );

      let corridorLabel = '';
      let viaLandmarks: string[] = [];

      const bestBetween = betweenPairs[0];
      const bestSingle = singleCandidates[0];

      if (bestBetween && (!bestSingle || !bestSingle.isExclusive || bestBetween.score <= bestSingle.score + 8)) {
        corridorLabel = bestBetween.label;
        viaLandmarks = bestBetween.names;
      } else if (bestSingle) {
        corridorLabel = bestSingle.label;
        viaLandmarks = bestSingle.names;
      } else if (distinctPathNames.length > 0) {
        corridorLabel = `Via ${distinctPathNames.slice(0, 2).join(' & ')}`;
      } else {
        corridorLabel = idx === 0 ? 'Fastest verified path' : `Alternate path ${idx + 1}`;
      }

      if (usedLabels.has(corridorLabel)) {
        const extraLandmark = nearby.find((n) => !viaLandmarks.includes(n.name));
        if (extraLandmark) {
          corridorLabel = `${corridorLabel} via ${extraLandmark.name}`;
        } else if (distinctPathNames[0] && !corridorLabel.includes(distinctPathNames[0])) {
          corridorLabel = `${corridorLabel} (${distinctPathNames[0]})`;
        } else {
          corridorLabel = `${corridorLabel} (${idx === 0 ? 'Shortest' : `Option ${idx + 1}`})`;
        }
      }
      usedLabels.add(corridorLabel);

      const pathDesc = distinctPathNames.length > 0 ? distinctPathNames[0] : 'verified campus pathway';
      const landmarkPhrase =
        viaLandmarks.length > 0 ? `Passing near ${viaLandmarks.join(' & ')}` : `Along ${pathDesc}`;
      const fastestTag = ordered.length > 1 && route.distanceMeters === minDistance ? 'Shortest route · ' : '';
      const routeSummary = `${fastestTag}${landmarkPhrase} via ${pathDesc}`;

      return {
        ...route,
        id: route.id || `route_opt_${idx}`,
        corridorLabel,
        routeSummary,
        viaLandmarks,
      };
    });

    if (describedRoutes.length === 0) return [];

    // Identify recommended shortest+safest route (balancing distance & dedicated blue pedestrian path usage)
    let bestRecIdx = 0;
    let bestRecScore = Infinity;
    describedRoutes.forEach((origRoute, idx) => {
      const score =
        origRoute.distanceMeters *
        (origRoute.mode === 'walking'
          ? 1 - Math.min(0.12, ((origRoute.pedestrianSharePercent ?? 80) / 100) * 0.12)
          : 1);
      if (score < bestRecScore) {
        bestRecScore = score;
        bestRecIdx = idx;
      }
    });

    const annotated = describedRoutes.map((orig, idx) => ({
      ...orig,
      isRecommended: idx === bestRecIdx,
    }));

    return this.attachJunctionChoicesToRoutes(annotated, dedupedLandmarks);
  }

  private formatJunctionTurnPhrase(deltaDegrees: number): string {
    let delta = ((deltaDegrees + 180) % 360 + 360) % 360 - 180;
    if (Math.abs(delta) <= 26) return 'Continue straight';
    if (delta > 26 && delta <= 65) return 'Keep right';
    if (delta > 65 && delta <= 135) return 'Turn right';
    if (delta > 135) return 'Sharp right';
    if (delta < -26 && delta >= -65) return 'Keep left';
    if (delta < -65 && delta >= -135) return 'Turn left';
    return 'Sharp left';
  }

  private getPointAlongPolylineAtOffset(
    polyline: Coordinates[],
    startIdx: number,
    forwardMeters: number
  ): Coordinates {
    let accumulated = 0;
    for (let i = startIdx; i < polyline.length - 1; i++) {
      const segLen = this.calculateStraightLineMeters(polyline[i], polyline[i + 1]);
      if (accumulated + segLen >= forwardMeters || i === polyline.length - 2) {
        return polyline[i + 1];
      }
      accumulated += segLen;
    }
    return polyline[polyline.length - 1];
  }

  /**
   * Identifies meaningful major decision junctions where alternative walking routes diverge,
   * avoiding clutter at minor graph nodes.
   */
  public attachJunctionChoicesToRoutes(
    routes: RoutePlan[],
    landmarks: CampusLocation[]
  ): RoutePlan[] {
    if (routes.length < 2) {
      return routes.map((r) => ({ ...r, junctionChoices: [] }));
    }

    return routes.map((selectedRoute, selIdx) => {
      const selCoords = selectedRoute.pathCoordinates;
      if (selCoords.length < 2) return { ...selectedRoute, junctionChoices: [] };

      const choices: RouteJunctionChoice[] = [];

      for (let altIdx = 0; altIdx < routes.length; altIdx++) {
        if (altIdx === selIdx) continue;
        const altRoute = routes[altIdx];
        const altCoords = altRoute.pathCoordinates;
        if (altCoords.length < 2) continue;

        // Find last shared point before genuine divergence (>12m)
        let forkIdx = 0;
        let sawDivergence = false;
        let maxPostForkDiv = 0;

        for (let k = 0; k < selCoords.length; k++) {
          const snap = this.snapPointToPolyline(selCoords[k], altCoords, 500);
          if (!sawDivergence) {
            if (snap.distanceToRoute <= 11) {
              forkIdx = k;
            } else {
              sawDivergence = true;
              maxPostForkDiv = Math.max(maxPostForkDiv, snap.distanceToRoute);
            }
          } else {
            maxPostForkDiv = Math.max(maxPostForkDiv, snap.distanceToRoute);
          }
        }

        if (!sawDivergence || maxPostForkDiv < 15) continue;

        const forkCoord = selCoords[forkIdx];
        // Distance from start to junction along selected polyline
        let distFromStart = 0;
        for (let i = 1; i <= forkIdx; i++) {
          distFromStart += this.calculateStraightLineMeters(selCoords[i - 1], selCoords[i]);
        }

        // Skip duplicate fork locations for nearly co-located branches (<18m apart)
        if (
          choices.some(
            (existing) =>
              existing.alternativeRouteIndex === altIdx ||
              this.calculateStraightLineMeters(existing.coordinates, forkCoord) < 18
          )
        ) {
          continue;
        }

        const altForkSnap = this.snapPointToPolyline(forkCoord, altCoords, 500);
        const selAhead = this.getPointAlongPolylineAtOffset(selCoords, Math.min(forkIdx, selCoords.length - 2), 24);
        const altAhead = this.getPointAlongPolylineAtOffset(
          altCoords,
          Math.min(altForkSnap.segmentIndex, altCoords.length - 2),
          24
        );

        const selBearing = this.getBearing(forkCoord, selAhead);
        const altBearing = this.getBearing(forkCoord, altAhead);

        let selectedAction = `Continue via ${selectedRoute.corridorLabel || 'selected path'}`;
        let alternativeAction = `Turn towards ${altRoute.corridorLabel || `Route ${altIdx + 1}`}`;

        if (distFromStart >= 15 && forkIdx >= 1) {
          const prevCoord = selCoords[Math.max(0, forkIdx - 1)];
          const approachBearing = this.getBearing(prevCoord, forkCoord);
          const selPhrase = this.formatJunctionTurnPhrase(selBearing - approachBearing);
          let altPhrase = this.formatJunctionTurnPhrase(altBearing - approachBearing);
          if (altPhrase === selPhrase) {
            const relTurn = this.formatJunctionTurnPhrase(altBearing - selBearing);
            altPhrase = relTurn === 'Continue straight' ? 'Take parallel branch' : relTurn;
          }
          selectedAction = `${selPhrase} (${selectedRoute.corridorLabel || 'selected corridor'})`;
          alternativeAction = `${altPhrase} towards ${altRoute.corridorLabel || `Route ${altIdx + 1}`}`;
        } else {
          const relTurn = this.formatJunctionTurnPhrase(altBearing - selBearing);
          const selTurnPhrase =
            Math.abs(((altBearing - selBearing + 180) % 360 + 360) % 360 - 180) <= 26
              ? `Head ${this.getCardinalDirection(selBearing)}`
              : 'Continue straight';
          const altTurnPhrase =
            relTurn === 'Continue straight' ? `Head ${this.getCardinalDirection(altBearing)}` : relTurn;
          selectedAction = `${selTurnPhrase} (${selectedRoute.corridorLabel || 'selected corridor'})`;
          alternativeAction = `${altTurnPhrase} towards ${altRoute.corridorLabel || `Route ${altIdx + 1}`}`;
        }

        // Name junction from nearby registered landmark or intersecting street name
        let nearestLmName: string | null = null;
        let nearestLmDist = 48;
        for (const lm of landmarks) {
          if (!lm.coordinates) continue;
          const d = this.calculateStraightLineMeters(forkCoord, lm.coordinates);
          if (d < nearestLmDist) {
            nearestLmDist = d;
            nearestLmName = lm.shortName || lm.name;
          }
        }
        const nearInst = selectedRoute.instructions.find(
          (inst) => inst.coordinates && this.calculateStraightLineMeters(forkCoord, inst.coordinates) <= 24
        );
        const junctionName = nearestLmName
          ? `Junction near ${nearestLmName}`
          : nearInst?.pathName && nearInst.pathName !== 'Campus Pathway'
          ? `${nearInst.pathName} Junction`
          : `Campus Pathway Junction`;

        choices.push({
          id: `junc_${selIdx}_${altIdx}`,
          junctionName,
          coordinates: forkCoord,
          distanceFromStartMeters: Math.round(distFromStart),
          selectedAction,
          alternativeAction,
          alternativeRouteIndex: altIdx,
          alternativeRouteId: altRoute.id,
          alternativeCorridorLabel: altRoute.corridorLabel,
          distanceDeltaMeters: Math.round(altRoute.distanceMeters - selectedRoute.distanceMeters),
        });

        if (choices.length >= 2) break;
      }

      return {
        ...selectedRoute,
        junctionChoices: choices,
      };
    });
  }

  /**
   * Calculate route using the authoritative campus road and pathway graph
   */
  public async calculateCampusGraphRoute(
    origin: Coordinates | null,
    destination: CampusLocation,
    mode: NavigationMode
  ): Promise<RoutePlan> {
    const routes = await this.findCampusGraphRouteAlternatives(origin, destination, mode, 1);
    return routes[0];
  }

  /**
   * Discovers multiple genuinely distinct, collision-free routes on the verified campus network.
   */
  public async findCampusGraphRouteAlternatives(
    origin: Coordinates | null,
    destination: CampusLocation,
    mode: NavigationMode,
    maxOptions = 3,
    options?: {
      checkImmediateArrival?: boolean;
    }
  ): Promise<RoutePlan[]> {
    const isFallbackOrigin = !origin;

    // If no origin GPS is provided or user is off campus, snap origin to Main Gate 1
    let effectiveOrigin: Coordinates = origin || {
      lat: 31.25230,
      lng: 75.70220,
    };
    let offCampusNotice: string | undefined;

    if (origin && !this.isWithinCampus(origin)) {
      effectiveOrigin = {
        lat: 31.25230,
        lng: 75.70220,
      };
      offCampusNotice =
        mode === 'car'
          ? 'You are currently outside LPU campus grounds. External driving directions to campus are unavailable in Drive mode; route preview starts at Main Gate 1 (NH-44 entrance).'
          : 'You are currently outside LPU campus grounds. Route origin snapped to Main Gate 1 (NH-44 entrance).';
    }

    // Derived from existing 150m walkable/road snap horizon (snapPointToWalkableNetwork),
    // which covers 63/64 campus locations (<= 121m) while rejecting detached >150m vehicle origins.
    const MAX_CAR_ORIGIN_SNAP_METERS = 150;
    const originMaxSnapRadius = mode === 'car' ? MAX_CAR_ORIGIN_SNAP_METERS : 280;

    // Snap origin to nearest road segment using point-to-segment orthogonal projection
    const snappedOrigin = this.snapPointToWalkableNetwork(effectiveOrigin, mode, originMaxSnapRadius);
    const rawStartCandidates = this.findCandidateSnapPoints(effectiveOrigin, mode, originMaxSnapRadius, 6);
    const startSnapCandidates =
      mode === 'car'
        ? rawStartCandidates.filter(
            (s) =>
              s.exactDistanceMeters <= MAX_CAR_ORIGIN_SNAP_METERS &&
              this.isNodeModePermitted(s.nearestNode.id, 'car')
          )
        : rawStartCandidates;
    const fallbackStartNode = this.findNearestNode(effectiveOrigin, mode);
    const startPool: Array<{
      node: CampusGraphNode;
      snap: typeof snappedOrigin;
    }> = startSnapCandidates.map((s) => ({ node: s.nearestNode, snap: s }));
    if (
      snappedOrigin &&
      (mode !== 'car' || this.isNodeModePermitted(snappedOrigin.nearestNode.id, 'car')) &&
      !startPool.some((p) => p.node.id === snappedOrigin.nearestNode.id)
    ) {
      startPool.unshift({ node: snappedOrigin.nearestNode, snap: snappedOrigin });
    }
    if (
      fallbackStartNode &&
      !startPool.some((p) => p.node.id === fallbackStartNode.id) &&
      (mode !== 'car' ||
        this.calculateExactDistanceMeters(effectiveOrigin, fallbackStartNode.coords) <= MAX_CAR_ORIGIN_SNAP_METERS)
    ) {
      startPool.push({ node: fallbackStartNode, snap: null });
    }

    if (mode === 'car' && startPool.length === 0) {
      return [
        {
          origin: effectiveOrigin,
          destination,
          mode,
          status: 'unavailable',
          sourceEngine: 'campus_graph',
          errorCode: 'NO_VEHICLE_ACCESS',
          distanceMeters: 0,
          estimatedTimeMinutes: 0,
          pathCoordinates: [],
          instructions: [],
          isVerifiedRoute: false,
          unreachableReason:
            'No verified campus vehicle road lies within 150 m of this starting location. Move closer to a campus road or switch to Walking mode.',
        },
      ];
    }

    const destTargetCoord = destination.entranceCoordinates || destination.coordinates;
    const destSnapRadius = destination.entranceCoordinates ? 120 : 250;
    const destSnapCandidates =
      destTargetCoord
        ? this.findCandidateSnapPoints(destTargetCoord, mode, destSnapRadius, 6)
        : [];
    const snappedDest =
      !destination.entranceCoordinates && destTargetCoord
        ? destSnapCandidates[0] || this.snapPointToWalkableNetwork(destTargetCoord, mode, 150)
        : null;
    const fallbackDestNode = this.findNodeForLocation(destination);
    const destPool: Array<{
      node: CampusGraphNode;
      snap: typeof snappedDest;
    }> = [];
    for (const s of destSnapCandidates) {
      if (
        destination.entranceCoordinates &&
        destTargetCoord &&
        this.calculateStraightLineMeters(destTargetCoord, s.nearestNode.coords) > destSnapRadius
      ) {
        continue;
      }
      if (!destPool.some((p) => p.node.id === s.nearestNode.id)) {
        destPool.push({ node: s.nearestNode, snap: destination.entranceCoordinates ? null : s });
      }
    }
    if (fallbackDestNode && !destPool.some((p) => p.node.id === fallbackDestNode.id)) {
      destPool.push({ node: fallbackDestNode, snap: null });
    }

    const bikeSharedDestNodeIds =
      mode === 'bike'
        ? new Set(
            destSnapCandidates
              .filter((s) => this.isSharedVehicularRoadEdge(s.edge) && s.distanceMeters <= 45)
              .map((s) => s.nearestNode.id)
          )
        : new Set<string>();
    const filteredBikeDestPool =
      mode === 'bike' && bikeSharedDestNodeIds.size > 0
        ? destPool.filter((p) => bikeSharedDestNodeIds.has(p.node.id))
        : [];
    const activeDestPool = filteredBikeDestPool.length > 0 ? filteredBikeDestPool : destPool;

    const startNode = startPool[0]?.node || null;
    const destNode = destPool[0]?.node || null;

    if (!destNode || !startNode) {
      return [
        {
          origin: effectiveOrigin,
          destination,
          mode,
          status: 'error',
          errorCode: 'GRAPH_DISCONNECTED',
          distanceMeters: 0,
          estimatedTimeMinutes: 0,
          pathCoordinates: [],
          instructions: [],
          isVerifiedRoute: false,
          unreachableReason: 'Campus routing node could not be resolved for this location.',
        },
      ];
    }

    // Real connectivity validation for candidate locations awaiting physical entrance confirmation
    // (LPU Main Gate, Sh. Baldevraj Mittal Auditorium, Uni Health Center):
    // Route along the verified campus network to the nearest verified road access point; never fabricate entrance shortcuts.
    const hasConnectedDest = destPool.some((d) => d.node.componentId === 1);
    if (
      (destination.id === 'lpu-main-gate' ||
        destination.id === 'baldevraj-mittal-auditorium' ||
        destination.id === 'uni-health-center') &&
      !hasConnectedDest &&
      destNode.componentId !== 1
    ) {
      return [
        {
          origin: effectiveOrigin,
          destination,
          mode,
          status: 'unavailable',
          errorCode: 'GRAPH_DISCONNECTED',
          distanceMeters: 0,
          estimatedTimeMinutes: 0,
          pathCoordinates: [],
          instructions: [],
          isVerifiedRoute: false,
          unreachableReason: `Verified route unavailable: No connected verified road access point was found near ${destination.shortName || destination.name}. Fake shortcuts are not simulated.`,
        },
      ];
    }

    // Specific verification guard for Building 41 (field coordinates):
    // Requires administrator confirmation and restricts to verified pedestrian walkway
    if (destination.id === 'building-41') {
      if (!destination.isEntranceConfirmed) {
        return [
          {
            origin: effectiveOrigin,
            destination,
            mode,
            status: 'unavailable',
            distanceMeters: 0,
            estimatedTimeMinutes: 0,
            pathCoordinates: [],
            instructions: [],
            isVerifiedRoute: false,
            unreachableReason:
              'Verified route unavailable: Entrance coordinates for Building 41 require university administrator confirmation before live navigation can proceed.',
          },
        ];
      }

      // Wheelchair accessibility unverified for user-provided field coordinates
      if (mode === 'wheelchair') {
        return [
          {
            origin: effectiveOrigin,
            destination,
            mode,
            status: 'unavailable',
            distanceMeters: 0,
            estimatedTimeMinutes: 0,
            pathCoordinates: [],
            instructions: [],
            isVerifiedRoute: false,
            accessibilityNotice:
              'Step-free entrance unavailable. Step-free ramp accessibility has not been verified for user-provided field coordinates.',
            unreachableReason:
              'Verified route unavailable: Step-free ramp accessibility has not been verified for user-provided field coordinates. Physical survey pending.',
          },
        ];
      }
    }

    // Wheelchair validation check
    if (mode === 'wheelchair') {
      if (destNode.isEntrance && destNode.hasStepFreeRamp === false) {
        return [
          {
            origin: effectiveOrigin,
            destination,
            mode,
            status: 'unavailable',
            distanceMeters: 0,
            estimatedTimeMinutes: 0,
            pathCoordinates: [],
            instructions: [],
            isVerifiedRoute: false,
            accessibilityNotice:
              'Step-free entrance unavailable. This building plinth has physical steps and lacks a verified ramp. Physical ramp installation/survey pending.',
            unreachableReason:
              'No verified step-free accessible route exists to this building entrance.',
          },
        ];
      }
    }

    const activeClosures = roadClosureService.getActiveClosures?.() || [];
    const previewOriginNotice = isFallbackOrigin
      ? 'Preview from Main Gate 1. Enable GPS for navigation from your current location.'
      : undefined;
    const entranceNotice =
      destination.isEntranceConfirmed === false
        ? `${destination.shortName || destination.name} entrance is pending on-ground physical survey. Navigation guides you to the nearest verified road access point.`
        : undefined;

    // Car mode handling:
    // Cars are restricted from entering pedestrian-only academic boulevards (Block 34, 36, Library, etc.)
    let fixedParkingTargetId: string | null = null;
    let parkingArrival: ParkingArrivalInfo | null = null;
    let carNotice: string | undefined;

    if (mode === 'car') {
      const carModeConfig = NAVIGATION_MODES.find((m) => m.id === 'car');
      // If destination is in pedestrian zone, route car to verified reachable parking
      const isPedestrianOnly = ![
        'gate-1',
        'main-gate-parking',
        'unimall-parking',
        'unihospital',
        'uni-health-center',
        'baldevraj-mittal-auditorium',
        'gate-2',
      ].includes(destination.id);

      const bestCarSnap = destSnapCandidates[0];
      const isDirectlyVehicleAccessible = Boolean(
        bestCarSnap &&
          bestCarSnap.distanceMeters <= 45 &&
          bestCarSnap.edge.allowedModes.includes('car') &&
          (destination.category === 'hostel_boys' ||
            destination.category === 'hostel_girls' ||
            destination.category === 'sports' ||
            destination.category === 'gate' ||
            destination.category === 'parking' ||
            destination.category === 'medical' ||
            bestCarSnap.edge.id.startsWith('custom_'))
      );

      if (isPedestrianOnly && !isDirectlyVehicleAccessible && !carModeConfig?.allowedOnPedestrianSpine) {
        const resolvedParking = this.resolveCarParkingCandidate(
          effectiveOrigin,
          destination,
          startPool,
          destTargetCoord,
          destSnapRadius,
          fallbackDestNode,
          activeClosures
        );

        if (!resolvedParking.parkingArrival) {
          if (resolvedParking.blockingClosures.length > 0) {
            return [
              {
                origin: effectiveOrigin,
                destination,
                mode,
                status: 'unavailable',
                sourceEngine: 'campus_graph',
                errorCode: 'ROAD_CLOSURE',
                distanceMeters: 0,
                estimatedTimeMinutes: 0,
                pathCoordinates: [],
                instructions: [],
                isVerifiedRoute: false,
                unreachableReason: `Verified vehicle parking route unavailable due to active campus road closure: ${resolvedParking.blockingClosures
                  .map((c) => c.title)
                  .join(', ')}.`,
                roadClosureNotice: `Campus road closed: ${resolvedParking.blockingClosures
                  .map((c) => c.segmentDescription || c.title)
                  .join(', ')}`,
              },
            ];
          }
          return [
            {
              origin: effectiveOrigin,
              destination,
              mode,
              status: 'unavailable',
              sourceEngine: 'campus_graph',
              errorCode: 'NO_VEHICLE_ACCESS',
              distanceMeters: 0,
              estimatedTimeMinutes: 0,
              pathCoordinates: [],
              instructions: [],
              isVerifiedRoute: false,
              unreachableReason: `No verified reachable campus parking bay with pedestrian access connects to ${destination.shortName || destination.name} in Drive mode.`,
            },
          ];
        }

        parkingArrival = resolvedParking.parkingArrival;
        fixedParkingTargetId = parkingArrival.nodeId;
        carNotice = `Private vehicles are prohibited inside central academic corridors. Route calculated to nearest parking: ${parkingArrival.name}.`;
      }
    }

    // Immediate 35m arrival shortcut applies ONLY to non-redirected direct destinations;
    // redirected car routes must follow the real road-network path to the selected parking bay.
    if (
      options?.checkImmediateArrival &&
      mode === 'car' &&
      !parkingArrival &&
      origin &&
      this.isWithinCampus(origin)
    ) {
      if (destTargetCoord) {
        const directDist = this.calculateStraightLineMeters(origin, destTargetCoord);
        if (directDist <= 35) {
          const arrivedDirect: RoutePlan = {
            id: 'route_opt_0',
            origin,
            destination,
            mode,
            status: 'available',
            distanceMeters: 0,
            estimatedTimeMinutes: 0,
            pathCoordinates: [origin, destTargetCoord],
            instructions: [
              {
                id: 'inst_arrived_now',
                instruction: `You have arrived at ${destination.shortName || destination.name}!`,
                maneuver: 'arrive',
                distanceMeters: 0,
                durationSeconds: 0,
                coordinates: destTargetCoord,
                pathName: `${destination.shortName || destination.name} Entrance`,
              },
            ],
            isVerifiedRoute: true,
            sourceEngine: 'campus_graph',
            corridorLabel: 'At destination',
            routeSummary: 'You are already at this destination entrance.',
            notes: 'You are already at this destination entrance.',
            isAlreadyAtDestination: true,
          };
          return [arrivedDirect];
        }
      }
    }

    const effectiveDestCandidates = fixedParkingTargetId
      ? [{ node: this.graph.nodes[fixedParkingTargetId] || destNode, snap: null }]
      : activeDestPool;

    const bikeSharedStartNodeIds =
      mode === 'bike'
        ? new Set(
            startSnapCandidates
              .filter((s) => this.isSharedVehicularRoadEdge(s.edge) && s.exactDistanceMeters <= 45)
              .map((s) => s.nearestNode.id)
          )
        : new Set<string>();
    const hasSharedBikeStart = bikeSharedStartNodeIds.size > 0;

    // Multi-candidate recovery search: try ordered connected (start, dest) pairs and collision bypasses
    const candidatePairs: Array<{
      startCand: { node: CampusGraphNode; snap: typeof snappedOrigin };
      destCand: { node: CampusGraphNode; snap: typeof snappedDest };
      score: number;
    }> = [];

    for (const startCand of startPool) {
      for (const destCand of effectiveDestCandidates) {
        if (
          startCand.node.componentId &&
          destCand.node.componentId &&
          startCand.node.componentId !== destCand.node.componentId
        ) {
          continue;
        }
        const compPenalty = startCand.node.componentId === 1 && destCand.node.componentId === 1 ? 0 : 1000;
        const directSeparation =
          destTargetCoord ? this.calculateStraightLineMeters(effectiveOrigin, destTargetCoord) : 0;
        const sameNodePenalty =
          directSeparation > 35 && startCand.node.id === destCand.node.id ? 250 : 0;
        const originApproachMeters =
          mode === 'walking' || mode === 'wheelchair'
            ? startCand.snap
              ? Math.min(startCand.snap.distanceMeters, 60)
              : 60
            : startCand.snap
            ? startCand.snap.exactDistanceMeters
            : this.calculateExactDistanceMeters(effectiveOrigin, startCand.node.coords);
        const destApproachMeters = fixedParkingTargetId
          ? 0
          : destCand.snap
          ? mode === 'walking' || mode === 'wheelchair'
            ? destCand.snap.distanceMeters
            : destCand.snap.exactDistanceMeters
          : 60;
        const originCollisionPenalty =
          mode === 'car' &&
          startCand.snap &&
          routeQualityService.checkSegmentBuildingCollision(effectiveOrigin, startCand.snap.snappedPoint).collides
            ? 120
            : 0;
        const distPenalty = originApproachMeters + destApproachMeters + originCollisionPenalty;
        const sharedStartPenalty =
          hasSharedBikeStart && !bikeSharedStartNodeIds.has(startCand.node.id) ? 500 : 0;
        candidatePairs.push({
          startCand,
          destCand,
          score: compPenalty + sameNodePenalty + sharedStartPenalty + distPenalty,
        });
      }
    }

    // Include cross-component fallback only if all pairs had component metadata mismatch
    if (candidatePairs.length === 0 && startPool[0] && effectiveDestCandidates[0]) {
      candidatePairs.push({
        startCand: startPool[0],
        destCand: effectiveDestCandidates[0],
        score: 9999,
      });
    }

    candidatePairs.sort((a, b) => a.score - b.score);

    const modeConfig = NAVIGATION_MODES.find((m) => m.id === mode);
    const speedKmh = modeConfig?.speedKmh || 4.5;
    const speedMps = (speedKmh * 1000) / 3600;
    let lastCollisionName: string | null = null;
    let foundAnyConnectedPath = false;

    const runCandidatePass = (
      startCand: { node: CampusGraphNode; snap: typeof snappedOrigin },
      destCand: { node: CampusGraphNode; snap: typeof snappedDest },
      penalizedEdgeIds: Set<string> | undefined,
      seedExcludedEdgeIds: Set<string> | undefined,
      restrictSharedWhiteRoads: boolean
    ): { plan: RoutePlan; edges: CampusGraphEdge[]; originApproachMeters: number } | null => {
      const candStartNode = startCand.node;
      const candDestNode = destCand.node;
      const targetNodeId = fixedParkingTargetId || candDestNode.id;
      const candSnappedOrigin = startCand.snap;
      const candSnappedDest = fixedParkingTargetId ? null : destCand.snap;

      if (restrictSharedWhiteRoads) {
        if (candSnappedOrigin && !this.isSharedVehicularRoadEdge(candSnappedOrigin.edge)) {
          return null;
        }
        if (candSnappedDest && !this.isSharedVehicularRoadEdge(candSnappedDest.edge)) {
          return null;
        }
      }

      const excludedEdgeIds = new Set<string>(seedExcludedEdgeIds ? Array.from(seedExcludedEdgeIds) : []);
      for (let collisionPass = 0; collisionPass < 3; collisionPass++) {
        const pathResult = this.findShortestPath(
          candStartNode.id,
          targetNodeId,
          mode,
          penalizedEdgeIds,
          excludedEdgeIds.size > 0 ? excludedEdgeIds : undefined,
          false,
          restrictSharedWhiteRoads
        );
        if (!pathResult) break;

        foundAnyConnectedPath = true;
        const isVehicularMode = mode === 'car' || mode === 'bike';
        const originApproachMeters = isVehicularMode
          ? candSnappedOrigin
            ? candSnappedOrigin.exactDistanceMeters
            : this.calculateExactDistanceMeters(effectiveOrigin, pathResult.path[0].coords)
          : candSnappedOrigin
          ? Math.min(candSnappedOrigin.distanceMeters, 60)
          : 0;
        const totalDistance = pathResult.distance + originApproachMeters;

        const compiledCoords: Coordinates[] = [];
        const pushUniqueCoord = (pt: Coordinates) => {
          const last = compiledCoords[compiledCoords.length - 1];
          if (!last || Math.abs(last.lat - pt.lat) > 1e-6 || Math.abs(last.lng - pt.lng) > 1e-6) {
            compiledCoords.push(pt);
          }
        };

        let originApproachCoordinates: [Coordinates, Coordinates] | undefined;
        let skipFirstEdgeInLoop = false;
        const effectiveEdges = [...pathResult.edges];

        if (!isVehicularMode) {
          // Preserve untouched Walking / Wheelchair origin and edge compilation behavior
          if (candSnappedOrigin && candSnappedOrigin.distanceMeters > 0 && candSnappedOrigin.distanceMeters <= 60) {
            const colCheck = routeQualityService.checkSegmentBuildingCollision(
              effectiveOrigin,
              candSnappedOrigin.snappedPoint
            );
            if (!colCheck.collides) {
              compiledCoords.push(effectiveOrigin);
              compiledCoords.push(candSnappedOrigin.snappedPoint);
            } else {
              compiledCoords.push(pathResult.path[0].coords);
            }
          } else {
            const distToStart = this.calculateStraightLineMeters(effectiveOrigin, pathResult.path[0].coords);
            if (distToStart > 0 && distToStart <= 35) {
              const colCheck = routeQualityService.checkSegmentBuildingCollision(
                effectiveOrigin,
                pathResult.path[0].coords
              );
              if (!colCheck.collides) {
                compiledCoords.push(effectiveOrigin);
              }
            }
          }
        } else if (candSnappedOrigin) {
          const snapEdge = candSnappedOrigin.edge;
          const snapGeom =
            snapEdge.geometry && snapEdge.geometry.length >= 2
              ? snapEdge.geometry
              : [this.graph.nodes[snapEdge.from].coords, this.graph.nodes[snapEdge.to].coords];
          const clampedSegIdx = Math.max(0, Math.min(snapGeom.length - 2, candSnappedOrigin.segmentIndex));
          const firstEdge = pathResult.edges[0];
          const snapBaseId = snapEdge.id.replace(/_(fwd|rev(_ped)?)$/, '');
          const firstBaseId = firstEdge ? firstEdge.id.replace(/_(fwd|rev(_ped)?)$/, '') : '';
          const sameSegment = Boolean(
            firstEdge &&
              (firstBaseId === snapBaseId ||
                (firstEdge.from === snapEdge.from && firstEdge.to === snapEdge.to) ||
                (firstEdge.from === snapEdge.to && firstEdge.to === snapEdge.from))
          );

          const colCheck = routeQualityService.checkSegmentBuildingCollision(
            effectiveOrigin,
            candSnappedOrigin.snappedPoint
          );
          if (!colCheck.collides && candSnappedOrigin.exactDistanceMeters >= 1) {
            originApproachCoordinates = [{ ...effectiveOrigin }, { ...candSnappedOrigin.snappedPoint }];
          }

          if (firstEdge && sameSegment) {
            if (firstEdge.from === snapEdge.from && firstEdge.to === snapEdge.to) {
              // Forward traversal along snapped edge from projected point to firstEdge.to
              pushUniqueCoord(candSnappedOrigin.snappedPoint);
              for (let k = clampedSegIdx + 1; k < snapGeom.length; k++) {
                pushUniqueCoord(snapGeom[k]);
              }
              skipFirstEdgeInLoop = true;
            } else if (firstEdge.from === snapEdge.to && firstEdge.to === snapEdge.from) {
              // Reverse traversal along bidirectional snapped edge from projected point to firstEdge.to
              pushUniqueCoord(candSnappedOrigin.snappedPoint);
              for (let k = clampedSegIdx; k >= 0; k--) {
                pushUniqueCoord(snapGeom[k]);
              }
              skipFirstEdgeInLoop = true;
            }
          } else if (firstEdge) {
            if (candStartNode.id === snapEdge.to) {
              // Move forward along snapped edge from projected point to candStartNode (snapEdge.to)
              pushUniqueCoord(candSnappedOrigin.snappedPoint);
              for (let k = clampedSegIdx + 1; k < snapGeom.length; k++) {
                pushUniqueCoord(snapGeom[k]);
              }
            } else if (candStartNode.id === snapEdge.from) {
              // Moving back to snapEdge.from reverses along snapEdge: forbidden on one-way Car/Bike edges
              if (snapEdge.isOneWay) {
                return null;
              }
              pushUniqueCoord(candSnappedOrigin.snappedPoint);
              for (let k = clampedSegIdx; k >= 0; k--) {
                pushUniqueCoord(snapGeom[k]);
              }
            }
          } else {
            // Same-node arrival along snapped edge: follow snapped edge geometry to targetNodeId
            pushUniqueCoord(candSnappedOrigin.snappedPoint);
            if (candStartNode.id === snapEdge.to) {
              for (let k = clampedSegIdx + 1; k < snapGeom.length; k++) {
                pushUniqueCoord(snapGeom[k]);
              }
              effectiveEdges.push(snapEdge);
            } else if (candStartNode.id === snapEdge.from && !snapEdge.isOneWay) {
              for (let k = clampedSegIdx; k >= 0; k--) {
                pushUniqueCoord(snapGeom[k]);
              }
              effectiveEdges.push(snapEdge);
            }
          }
        } else {
          const distToStart = this.calculateExactDistanceMeters(effectiveOrigin, pathResult.path[0].coords);
          const colCheck = routeQualityService.checkSegmentBuildingCollision(
            effectiveOrigin,
            pathResult.path[0].coords
          );
          if (!colCheck.collides && distToStart >= 1) {
            originApproachCoordinates = [{ ...effectiveOrigin }, { ...pathResult.path[0].coords }];
          }
          pushUniqueCoord(pathResult.path[0].coords);
        }

        const startEdgeIdx = skipFirstEdgeInLoop ? 1 : 0;
        for (let i = startEdgeIdx; i < pathResult.edges.length; i++) {
          const edge = pathResult.edges[i];
          const edgeGeometry =
            edge.geometry && edge.geometry.length > 0
              ? edge.geometry
              : [this.graph.nodes[edge.from].coords, this.graph.nodes[edge.to].coords];

          for (let j = 0; j < edgeGeometry.length; j++) {
            pushUniqueCoord(edgeGeometry[j]);
          }
        }

        // Extend along the real mapped road/footpath segment to the closest snapped access point (no building shortcuts)
        let extraDestRoadMeters = 0;
        if (
          !parkingArrival &&
          candSnappedDest &&
          candSnappedDest.nearestNode.componentId === 1 &&
          targetNodeId === candDestNode.id &&
          candSnappedDest.edge.geometry &&
          candSnappedDest.edge.geometry.length >= 2
        ) {
          const snapDestBaseId = candSnappedDest.edge.id.replace(/_(fwd|rev(_ped)?)$/, '');
          const usedSameDestEdge = isVehicularMode
            ? pathResult.edges.some(
                (e) => e.id.replace(/_(fwd|rev(_ped)?)$/, '') === snapDestBaseId
              )
            : pathResult.edges.some((e) => e.id === candSnappedDest.edge.id);
          const reverseForbidden =
            isVehicularMode &&
            candSnappedDest.edge.isOneWay &&
            candSnappedDest.edge.to === candDestNode.id;

          if (!usedSameDestEdge && !reverseForbidden) {
            const segGeom = candSnappedDest.edge.geometry;
            const destApproachPts: Coordinates[] =
              candSnappedDest.edge.from === candDestNode.id
                ? [...segGeom.slice(0, candSnappedDest.segmentIndex + 1), candSnappedDest.snappedPoint]
                : candSnappedDest.edge.to === candDestNode.id
                ? [...segGeom.slice(candSnappedDest.segmentIndex + 1).reverse(), candSnappedDest.snappedPoint]
                : [];

            for (const pt of destApproachPts) {
              const last = compiledCoords[compiledCoords.length - 1];
              if (!last || Math.abs(last.lat - pt.lat) > 1e-6 || Math.abs(last.lng - pt.lng) > 1e-6) {
                if (last) {
                  extraDestRoadMeters += Math.round(this.calculateStraightLineMeters(last, pt));
                }
                compiledCoords.push(pt);
              }
            }
          }
        }

        // Ensure short same-node trips along an edge still produce a valid multi-point polyline
        if (compiledCoords.length < 2 && pathResult.path.length >= 1) {
          const fallbackEnd = parkingArrival
            ? parkingArrival.coordinates
            : candSnappedDest?.snappedPoint ||
              (destination.isEntranceConfirmed !== false && destination.roadConnectivityStatus !== 'pending_verification'
                ? destination.entranceCoordinates || destination.coordinates
                : undefined);
          if (compiledCoords.length === 0) {
            compiledCoords.push(pathResult.path[0].coords);
          }
          if (fallbackEnd) {
            const last = compiledCoords[compiledCoords.length - 1];
            if (Math.abs(last.lat - fallbackEnd.lat) > 1e-6 || Math.abs(last.lng - fallbackEnd.lng) > 1e-6) {
              const dist = this.calculateStraightLineMeters(last, fallbackEnd);
              if (dist <= 45 && !routeQualityService.checkSegmentBuildingCollision(last, fallbackEnd).collides) {
                extraDestRoadMeters += Math.round(dist);
                compiledCoords.push(fallbackEnd);
              }
            }
          }
        }

        // Only attempt direct arrival segment for non-redirected routes with confirmed entrance;
        // redirected car routes must terminate strictly at the selected parking node coordinates.
        if (
          !parkingArrival &&
          destination.isEntranceConfirmed !== false &&
          destination.roadConnectivityStatus !== 'pending_verification'
        ) {
          const effectiveDestCoord = destination.entranceCoordinates || destination.coordinates;
          if (effectiveDestCoord && targetNodeId === candDestNode.id) {
            const last = compiledCoords[compiledCoords.length - 1];
            if (
              last &&
              (Math.abs(last.lat - effectiveDestCoord.lat) > 1e-6 ||
                Math.abs(last.lng - effectiveDestCoord.lng) > 1e-6)
            ) {
              const distToDest = this.calculateStraightLineMeters(last, effectiveDestCoord);
              if (distToDest <= 35) {
                const colCheck = routeQualityService.checkSegmentBuildingCollision(last, effectiveDestCoord);
                if (!colCheck.collides) {
                  compiledCoords.push(effectiveDestCoord);
                }
              }
            }
          }
        }

        if (parkingArrival && compiledCoords.length > 0) {
          const last = compiledCoords[compiledCoords.length - 1];
          const pCoord = parkingArrival.coordinates;
          if (Math.abs(last.lat - pCoord.lat) > 1e-7 || Math.abs(last.lng - pCoord.lng) > 1e-7) {
            compiledCoords.push({ ...pCoord });
          }
        }

        if (compiledCoords.length < 2) {
          break;
        }

        const computedPolylineDistance = Math.round(this.calculatePolylineLengthMeters(compiledCoords));
        const effectiveTotalDistance = Math.max(
          1,
          computedPolylineDistance > 0 ? computedPolylineDistance : totalDistance + extraDestRoadMeters
        );
        const effectiveEstimatedMinutes = Math.max(1, Math.round(effectiveTotalDistance / speedMps / 60));

        const validation = routeQualityService.validateRouteGeometry({
          origin: effectiveOrigin,
          destination,
          mode,
          status: 'available',
          distanceMeters: effectiveTotalDistance,
          estimatedTimeMinutes: effectiveEstimatedMinutes,
          pathCoordinates: compiledCoords,
          instructions: [],
          isVerifiedRoute: true,
        });

        if (!validation.isValid) {
          lastCollisionName = validation.buildingCollisions[0]?.buildingName || 'Campus Building';
          let addedCollisionExclusion = false;
          for (const edge of pathResult.edges) {
            const geom =
              edge.geometry && edge.geometry.length >= 2
                ? edge.geometry
                : [this.graph.nodes[edge.from]?.coords, this.graph.nodes[edge.to]?.coords].filter(Boolean);
            for (let k = 0; k < geom.length - 1; k++) {
              if (routeQualityService.checkSegmentBuildingCollision(geom[k], geom[k + 1]).collides) {
                if (!excludedEdgeIds.has(edge.id)) {
                  excludedEdgeIds.add(edge.id);
                  addedCollisionExclusion = true;
                }
                break;
              }
            }
          }
          if (addedCollisionExclusion) {
            continue;
          }
          break;
        }

        const instructions = this.generateInstructions(
          pathResult.path,
          effectiveEdges,
          destination,
          speedMps,
          compiledCoords,
          effectiveTotalDistance,
          candSnappedOrigin?.edge.pathName || candSnappedDest?.edge.pathName,
          parkingArrival
        );
        if (instructions.length === 0) {
          break;
        }

        let pedestrianPathMeters = 0;
        let permittedRoadMeters = 0;
        let arterialRoadMeters = 0;
        for (const edge of effectiveEdges) {
          if (this.isDedicatedPedestrianEdge(edge)) {
            pedestrianPathMeters += edge.distanceMeters;
          } else {
            permittedRoadMeters += edge.distanceMeters;
            const hw = (edge.highwayType || '').toLowerCase();
            if (hw === 'tertiary' || hw === 'secondary' || edge.category === 'main_road') {
              arterialRoadMeters += edge.distanceMeters;
            }
          }
        }
        const totalEdgeMeters = Math.max(1, pedestrianPathMeters + permittedRoadMeters);
        const pedestrianSharePercent = Math.round((pedestrianPathMeters / totalEdgeMeters) * 100);
        const safetyScore = Math.max(
          55,
          Math.min(
            100,
            Math.round(
              72 +
                (pedestrianSharePercent / 100) * 28 -
                (arterialRoadMeters / totalEdgeMeters) * 18
            )
          )
        );

        let routeClosureNotice: string | undefined;
        if (activeClosures.length > 0 && pathResult.closuresAvoided && pathResult.closuresAvoided.length > 0) {
          const unblockedPath = this.findShortestPath(
            candStartNode.id,
            targetNodeId,
            mode,
            penalizedEdgeIds,
            excludedEdgeIds.size > 0 ? excludedEdgeIds : undefined,
            true
          );
          if (unblockedPath) {
            const actuallyIntercepted = new Map<string, string>();
            for (const uEdge of unblockedPath.edges) {
              for (const c of this.getMatchingClosures(uEdge, activeClosures)) {
                actuallyIntercepted.set(c.title, c.title);
              }
            }
            if (actuallyIntercepted.size > 0) {
              routeClosureNotice = `Route adjusted to bypass campus road closure: ${Array.from(
                actuallyIntercepted.values()
              ).join('; ')}`;
            }
          }
        }

        const plan: RoutePlan = {
          origin: effectiveOrigin,
          destination,
          mode,
          status: 'available',
          sourceEngine: 'campus_graph',
          distanceMeters: effectiveTotalDistance,
          estimatedTimeMinutes: effectiveEstimatedMinutes,
          pathCoordinates: compiledCoords,
          ...(originApproachCoordinates ? { originApproachCoordinates } : {}),
          instructions,
          isVerifiedRoute: true,
          edgeIds: effectiveEdges.map((e) => e.id),
          pedestrianPathMeters: Math.round(pedestrianPathMeters),
          permittedRoadMeters: Math.round(permittedRoadMeters),
          pedestrianSharePercent,
          safetyScore,
          previewOriginNotice,
          offCampusNotice,
          carParkingNotice: carNotice,
          ...(parkingArrival
            ? {
                parkingArrival: {
                  ...parkingArrival,
                  coordinates: { ...parkingArrival.coordinates },
                },
              }
            : {}),
          notes: [previewOriginNotice, carNotice, offCampusNotice, entranceNotice, this.getRouteStatusMessage(mode)]
            .filter(Boolean)
            .join(' '),
          accessibilityNotice:
            mode === 'wheelchair'
              ? 'Route verified step-free on paved campus boulevard with entrance ramp.'
              : undefined,
          roadClosureNotice: routeClosureNotice,
          isFallbackOrigin,
        };

        return { plan, edges: pathResult.edges, originApproachMeters };
      }
      return null;
    };

    const compileCandidate = (
      startCand: { node: CampusGraphNode; snap: typeof snappedOrigin },
      destCand: { node: CampusGraphNode; snap: typeof snappedDest },
      penalizedEdgeIds?: Set<string>,
      seedExcludedEdgeIds?: Set<string>
    ): { plan: RoutePlan; edges: CampusGraphEdge[]; originApproachMeters: number } | null => {
      // For Bike, prioritize the shared white-road network strictly before allowing pedestrian-spine fallbacks
      if (mode === 'bike') {
        const sharedOnly = runCandidatePass(
          startCand,
          destCand,
          penalizedEdgeIds,
          seedExcludedEdgeIds,
          true
        );
        if (sharedOnly) return sharedOnly;
      }
      return runCandidatePass(
        startCand,
        destCand,
        penalizedEdgeIds,
        seedExcludedEdgeIds,
        false
      );
    };

    const collected: Array<{
      plan: RoutePlan;
      edges: CampusGraphEdge[];
      originApproachMeters: number;
      pair: { startCand: { node: CampusGraphNode; snap: typeof snappedOrigin }; destCand: { node: CampusGraphNode; snap: typeof snappedDest } };
    }> = [];

    const acceptCandidate = (
      res: { plan: RoutePlan; edges: CampusGraphEdge[]; originApproachMeters: number } | null,
      pair: { startCand: { node: CampusGraphNode; snap: typeof snappedOrigin }; destCand: { node: CampusGraphNode; snap: typeof snappedDest } }
    ): boolean => {
      if (!res || res.plan.status !== 'available') return false;
      const nonDistinctIdx = collected.findIndex(
        (existing) => !this.areRoutesGenuinelyDistinct(existing.plan, res.plan)
      );
      if (nonDistinctIdx !== -1) {
        if (mode === 'car' || mode === 'bike') {
          const existingScore = collected[nonDistinctIdx].plan.distanceMeters + collected[nonDistinctIdx].originApproachMeters;
          const candidateScore = res.plan.distanceMeters + res.originApproachMeters;
          if (candidateScore < existingScore - 5) {
            collected[nonDistinctIdx] = { ...res, pair };
            return true;
          }
        }
        return false;
      }
      collected.push({ ...res, pair });
      return true;
    };

    const maxPairAttempts = Math.min(10, candidatePairs.length);
    let firstValidPairIdx = -1;
    for (let pairIdx = 0; pairIdx < maxPairAttempts; pairIdx++) {
      const pair = candidatePairs[pairIdx];
      const primaryRes = compileCandidate(pair.startCand, pair.destCand);
      if (primaryRes) {
        if (firstValidPairIdx === -1) {
          firstValidPairIdx = pairIdx;
        }
        if (maxOptions === 1) {
          if (
            collected.length === 0 ||
            primaryRes.plan.distanceMeters < collected[0].plan.distanceMeters - 25
          ) {
            collected[0] = { ...primaryRes, pair };
          }
        } else {
          acceptCandidate(primaryRes, pair);
        }
        if (pairIdx >= firstValidPairIdx + 2 || collected.length >= maxOptions) {
          break;
        }
      }
    }

    // Discover genuinely distinct parallel campus corridors (never fabricated)
    if (collected.length > 0 && maxOptions > 1 && mode !== 'wheelchair') {
      const seed = collected[0];

      // Pass 1: Penalize all edges of discovered routes across top snap-point pairs
      for (let round = 0; round < 2 && collected.length < maxOptions; round++) {
        const penalized = new Set<string>();
        for (const item of collected) {
          for (const e of item.edges) {
            penalized.add(e.id);
            penalized.add(e.id.replace(/_(fwd|rev)$/, ''));
          }
        }
        const pairLimit = Math.min(5, candidatePairs.length);
        for (let pairIdx = 0; pairIdx < pairLimit && collected.length < maxOptions; pairIdx++) {
          const pair = candidatePairs[pairIdx];
          const alt = compileCandidate(pair.startCand, pair.destCand, penalized);
          acceptCandidate(alt, pair);
        }
      }

      // Pass 2: Exclude individual interior corridor edges so nearby parallel streets emerge even when costs exceed 2.5x
      if (collected.length < maxOptions && seed.edges.length >= 2) {
        const testedBaseEdges = new Set<string>();
        const interiorEdges =
          seed.edges.length >= 3
            ? seed.edges.slice(0, seed.edges.length - 1)
            : seed.edges;
        const step = Math.max(1, Math.floor(interiorEdges.length / 8));
        const pairPool = candidatePairs.slice(0, Math.min(4, candidatePairs.length));

        for (let idx = 0; idx < interiorEdges.length && collected.length < maxOptions; idx += step) {
          const edge = interiorEdges[idx];
          const baseId = edge.id.replace(/_(fwd|rev)$/, '');
          if (testedBaseEdges.has(baseId)) continue;
          testedBaseEdges.add(baseId);

          const penalized = new Set<string>();
          for (const item of collected) {
            for (const e of item.edges) {
              penalized.add(e.id);
              penalized.add(e.id.replace(/_(fwd|rev)$/, ''));
            }
          }
          const excluded = new Set<string>([edge.id, baseId]);
          for (const pair of pairPool) {
            if (collected.length >= maxOptions) break;
            const alt = compileCandidate(pair.startCand, pair.destCand, penalized, excluded);
            acceptCandidate(alt, pair);
          }
        }
      }

      // Pass 3: Try distinct snap-point pairs directly with mild exclusion of the seed's core middle edge
      if (collected.length < maxOptions && candidatePairs.length > 1) {
        const midEdge = seed.edges[Math.floor(seed.edges.length / 2)];
        const midExcluded = midEdge
          ? new Set<string>([midEdge.id, midEdge.id.replace(/_(fwd|rev)$/, '')])
          : undefined;
        for (let pairIdx = 1; pairIdx < Math.min(8, candidatePairs.length) && collected.length < maxOptions; pairIdx++) {
          const pair = candidatePairs[pairIdx];
          const alt = compileCandidate(pair.startCand, pair.destCand, undefined, midExcluded);
          acceptCandidate(alt, pair);
        }
      }
    }

    if (collected.length > 0) {
      collected.sort((a, b) => {
        if (mode !== 'walking') {
          return (
            a.plan.distanceMeters +
            a.originApproachMeters -
            (b.plan.distanceMeters + b.originApproachMeters)
          );
        }
        const scoreA =
          a.plan.distanceMeters *
          (1 - Math.min(0.12, ((a.plan.pedestrianSharePercent ?? 80) / 100) * 0.12));
        const scoreB =
          b.plan.distanceMeters *
          (1 - Math.min(0.12, ((b.plan.pedestrianSharePercent ?? 80) / 100) * 0.12));
        return scoreA - scoreB || a.plan.distanceMeters - b.plan.distanceMeters;
      });
      return collected.slice(0, maxOptions).map((c, idx) => ({
        ...c.plan,
        id: c.plan.id || `route_opt_${idx}`,
      }));
    }

    if (foundAnyConnectedPath && lastCollisionName) {
      return [
        {
          origin: effectiveOrigin,
          destination,
          mode,
          status: 'unavailable',
          errorCode: 'BUILDING_COLLISION',
          distanceMeters: 0,
          estimatedTimeMinutes: 0,
          pathCoordinates: [],
          instructions: [],
          isVerifiedRoute: false,
          unreachableReason: `Accurate route unavailable: Path crosses building footprint (${lastCollisionName}). Physical survey required to establish safe perimeter bypass.`,
        },
      ];
    }

    // Only report ROAD_CLOSURE if an active closure actually blocked every otherwise-valid path
    if (activeClosures.length > 0) {
      const unblockedBlockingClosures = new Map<string, (typeof activeClosures)[number]>();
      const unblockedStartSnaps = this.findCandidateSnapPoints(effectiveOrigin, mode, 280, 6, true);
      const unblockedStartPool = [
        ...startPool.map((p) => p.node.id),
        ...unblockedStartSnaps.map((s) => s.nearestNode.id),
      ].filter((id, idx, arr) => arr.indexOf(id) === idx);

      const unblockedDestSnaps = destTargetCoord
        ? this.findCandidateSnapPoints(destTargetCoord, mode, destSnapRadius, 6, true)
        : [];
      const unblockedDestPool = fixedParkingTargetId
        ? [fixedParkingTargetId]
        : [
            ...effectiveDestCandidates.map((p) => p.node.id),
            ...unblockedDestSnaps.map((s) => s.nearestNode.id),
          ].filter((id, idx, arr) => arr.indexOf(id) === idx);

      let foundBlockedPath = false;
      for (const sId of unblockedStartPool.slice(0, 4)) {
        if (foundBlockedPath) break;
        for (const dId of unblockedDestPool.slice(0, 4)) {
          const testUnblocked = this.findShortestPath(sId, dId, mode, undefined, undefined, true);
          if (!testUnblocked) continue;
          const matchingOnPath = testUnblocked.edges.flatMap((e) =>
            this.getMatchingClosures(e, activeClosures)
          );
          if (matchingOnPath.length > 0) {
            foundBlockedPath = true;
            for (const c of matchingOnPath) {
              unblockedBlockingClosures.set(c.id || c.title, c);
            }
            break;
          }
        }
      }

      if (foundBlockedPath && unblockedBlockingClosures.size > 0) {
        const blockingList = Array.from(unblockedBlockingClosures.values());
        return [
          {
            origin: effectiveOrigin,
            destination,
            mode,
            status: 'unavailable',
            errorCode: 'ROAD_CLOSURE',
            distanceMeters: 0,
            estimatedTimeMinutes: 0,
            pathCoordinates: [],
            instructions: [],
            isVerifiedRoute: false,
            unreachableReason: `Verified route unavailable: Pathway closed due to active campus road maintenance: ${blockingList
              .map((c) => c.title)
              .join(', ')}.`,
            roadClosureNotice: `Campus pathway closed: ${blockingList
              .map((c) => c.segmentDescription || c.title)
              .join(', ')}`,
          },
        ];
      }
    }

    const specificErrorCode =
      mode === 'wheelchair'
        ? 'NO_WHEELCHAIR_PATHWAY'
        : mode === 'car'
        ? 'NO_VEHICLE_ACCESS'
        : 'NO_PERMITTED_PATHWAY';

    const specificReason =
      mode === 'wheelchair'
        ? `Verified step-free wheelchair route unavailable to ${destination.shortName || destination.name}. Paved ground ramp verification along connecting walkways is pending.`
        : mode === 'car'
        ? `No connected vehicle road reaches ${destination.shortName || destination.name} in Drive mode.`
        : `Verified route unavailable: No permitted ${mode} pathway connects these two campus points on the verified network.`;

    return [
      {
        origin: effectiveOrigin,
        destination,
        mode,
        status: 'unavailable',
        errorCode: specificErrorCode,
        distanceMeters: 0,
        estimatedTimeMinutes: 0,
        pathCoordinates: [],
        instructions: [],
        isVerifiedRoute: false,
        accessibilityNotice:
          mode === 'wheelchair'
            ? 'Step-free route unavailable here until connecting segments pass physical ramp & surface verification.'
            : undefined,
        unreachableReason: specificReason,
      },
    ];
  }

  public getRouteStatusMessage(mode: NavigationMode): string {
    switch (mode) {
      case 'wheelchair':
        return 'Step-free accessible route calculated using verified ground ramps and grade-level pathways.';
      case 'car':
        return 'Campus vehicle regulations apply. Vehicles must park in designated bays.';
      case 'bike':
        return 'Cycle corridor route calculated along wide paved campus boulevards.';
      case 'walking':
      default:
        return 'Verified walking route along LPU pedestrian boulevards and walkways.';
    }
  }
}

export const NO_CAR_ROUTE_TITLE = 'No Car Route Available';
export const NO_CAR_ROUTE_MESSAGE =
  'A car-accessible route is not available for this destination. Please switch to Bike mode.';

export function isConfirmedNoCarRoute(
  routePlan: RoutePlan | null | undefined,
  selectedMode: NavigationMode
): boolean {
  if (selectedMode !== 'car' || !routePlan || routePlan.mode !== 'car') {
    return false;
  }
  if (routePlan.status !== 'unavailable' || routePlan.requiresGpsPermission) {
    return false;
  }
  return (
    routePlan.errorCode === 'NO_VEHICLE_ACCESS' ||
    routePlan.errorCode === 'GRAPH_DISCONNECTED'
  );
}

export const routingService = new RoutingService();
