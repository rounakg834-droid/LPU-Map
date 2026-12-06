import { CampusLocation, Coordinates } from '../types/location';
import {
  NavigationMode,
  NavigationModeConfig,
  RoutePlan,
  TurnInstruction,
  ManeuverType,
} from '../types/navigation';
import { CampusGraphNode, CampusGraphEdge, IRoutingService } from '../types/routing';
import { roadNetworkService } from './roadNetworkService';
import { roadClosureService } from './roadClosureService';
import { routeQualityService } from './routeQualityService';
import { googleMapsService } from './googleMapsService';
import { geoapifyService } from './geoapifyService';
import { ValhallaStep, valhallaService } from './valhallaService';

function mapGoogleManeuver(gManeuver?: string): ManeuverType {
  if (!gManeuver) return 'straight';
  const m = gManeuver.toLowerCase();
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
    default:
      if (instruction.includes('sharp left') || instruction.includes('u-turn left')) return 'sharp_left';
      if (instruction.includes('sharp right') || instruction.includes('u-turn right')) return 'sharp_right';
      if (instruction.includes('slight left') || instruction.includes('bear left') || instruction.includes('keep left')) return 'slight_left';
      if (instruction.includes('slight right') || instruction.includes('bear right') || instruction.includes('keep right')) return 'slight_right';
      if (instruction.includes('left')) return 'turn_left';
      if (instruction.includes('right')) return 'turn_right';
      return 'straight';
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
   * Exact straight-line geographic distance in meters using Haversine formula
   */
  public calculateStraightLineMeters(from: Coordinates, to: Coordinates): number {
    const R = 6371e3;
    const phi1 = (from.lat * Math.PI) / 180;
    const phi2 = (to.lat * Math.PI) / 180;
    const deltaPhi = ((to.lat - from.lat) * Math.PI) / 180;
    const deltaLambda = ((to.lng - from.lng) * Math.PI) / 180;

    const a =
      Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
      Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c);
  }

  /**
   * Forward bearing in degrees (0 to 360) between two geographic coordinates
   */
  public getBearing(from: Coordinates, to: Coordinates): number {
    const lat1 = (from.lat * Math.PI) / 180;
    const lat2 = (to.lat * Math.PI) / 180;
    const dLng = ((to.lng - from.lng) * Math.PI) / 180;
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return (Math.round((Math.atan2(y, x) * 180) / Math.PI) + 360) % 360;
  }

  /**
   * Project a GPS coordinate onto a polyline segment segA -> segB
   */
  public getClosestPointOnSegment(
    point: Coordinates,
    segA: Coordinates,
    segB: Coordinates
  ): { point: Coordinates; distanceMeters: number; fraction: number } {
    const cosLat = Math.cos((((segA.lat + segB.lat) / 2) * Math.PI) / 180);
    const dx = (segB.lng - segA.lng) * cosLat;
    const dy = segB.lat - segA.lat;
    const segLenSq = dx * dx + dy * dy;

    if (segLenSq < 1e-12) {
      return {
        point: segA,
        distanceMeters: this.calculateStraightLineMeters(point, segA),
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

    return {
      point: closestPoint,
      distanceMeters: this.calculateStraightLineMeters(point, closestPoint),
      fraction: t,
    };
  }

  /**
   * Snaps GPS position onto active route polyline within maxSnapMeters.
   * Computes the forward segment bearing and perpendicular deviation.
   */
  public snapPointToPolyline(
    point: Coordinates,
    polyline: Coordinates[],
    maxSnapMeters = 35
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

    let minDistance = Infinity;
    let bestSnapped = polyline[0];
    let bestSegment = 0;
    let bestFraction = 0;

    for (let i = 0; i < polyline.length - 1; i++) {
      const segA = polyline[i];
      const segB = polyline[i + 1];
      const { point: proj, distanceMeters, fraction } = this.getClosestPointOnSegment(point, segA, segB);
      if (distanceMeters < minDistance) {
        minDistance = distanceMeters;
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
   * split into traveled and remaining route coordinates for Google Maps styling.
   */
  public calculateRemainingDistanceAlongRoute(
    currentCoords: Coordinates | null,
    plan: RoutePlan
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
      };
    }

    const polyline = plan.pathCoordinates;

    // Build cumulative Haversine distances along the actual route geometry
    const cumDist: number[] = new Array(polyline.length).fill(0);
    for (let i = 1; i < polyline.length; i++) {
      cumDist[i] = cumDist[i - 1] + this.calculateStraightLineMeters(polyline[i - 1], polyline[i]);
    }
    const totalPolylineMeters = cumDist[polyline.length - 1];

    // Map each instruction start position monotonically along cumulative route distance
    const stepStartDist: number[] = [];
    let lastDist = 0;
    for (let j = 0; j < instructions.length; j++) {
      const inst = instructions[j];
      let d = lastDist;
      if (j === 0) {
        d = 0;
      } else if (
        typeof inst.startShapeIndex === 'number' &&
        inst.startShapeIndex >= 0 &&
        inst.startShapeIndex < cumDist.length
      ) {
        d = cumDist[inst.startShapeIndex];
      } else if (j === instructions.length - 1 && inst.maneuver === 'arrive') {
        d = totalPolylineMeters;
      } else if (inst.coordinates) {
        const proj = this.snapPointToPolyline(inst.coordinates, polyline, 10000);
        d = cumDist[proj.segmentIndex] + this.calculateStraightLineMeters(polyline[proj.segmentIndex], proj.snappedPoint);
      }
      d = Math.max(lastDist, Math.min(totalPolylineMeters, d));
      stepStartDist.push(d);
      lastDist = d;
    }

    if (!currentCoords) {
      const initialBearing = this.getBearing(polyline[0], polyline[1]);
      const firstDist =
        instructions.length > 1
          ? Math.max(0, Math.round(stepStartDist[1] || instructions[0]?.distanceMeters || 0))
          : Math.max(0, Math.round(instructions[0]?.distanceMeters || totalPolylineMeters));
      const stepRemaining = instructions.map((s, idx) =>
        idx === 0 ? firstDist : Math.max(0, Math.round(s.distanceMeters || 0))
      );
      return {
        remainingMeters: plan.distanceMeters,
        snappedCoords: polyline[0],
        isOffRoute: false,
        traveledCoords: [],
        remainingCoords: polyline,
        nextStepIndex: 0,
        distanceToNextManeuver: firstDist,
        stepRemainingDistances: stepRemaining,
        roadBearing: initialBearing,
      };
    }

    const snap = this.snapPointToPolyline(currentCoords, polyline, 35);
    const segIdx = snap.segmentIndex;
    const snapped = snap.snappedPoint;
    const userProgressMeters =
      cumDist[segIdx] + this.calculateStraightLineMeters(polyline[segIdx], snapped);

    // Remaining distance along polyline from snapped point to destination
    let remaining = this.calculateStraightLineMeters(snapped, polyline[segIdx + 1]);
    for (let i = segIdx + 1; i < polyline.length - 1; i++) {
      remaining += this.calculateStraightLineMeters(polyline[i], polyline[i + 1]);
    }

    // Traveled vs Remaining Coordinates
    const traveled: Coordinates[] = [...polyline.slice(0, segIdx + 1), snapped];
    const remainingLine: Coordinates[] = [snapped, ...polyline.slice(segIdx + 1)];

    // Monotonically select the active step using cumulative route progress (8m anticipation threshold)
    let activeStepIdx = 0;
    for (let j = 0; j < instructions.length - 1; j++) {
      const nextTurnStart = stepStartDist[j + 1];
      if (userProgressMeters >= nextTurnStart - 8) {
        activeStepIdx = j + 1;
      } else {
        break;
      }
    }

    // Ensure final arrival step activates when within 15m of destination endpoint
    if (instructions.length > 1 && remaining <= 15 && instructions[instructions.length - 1].maneuver === 'arrive') {
      activeStepIdx = instructions.length - 1;
    }

    const distanceToNext =
      activeStepIdx < instructions.length - 1
        ? Math.max(0, Math.round(stepStartDist[activeStepIdx + 1] - userProgressMeters))
        : Math.max(0, Math.round(remaining));

    const stepRemainingDistances = instructions.map((inst, idx) => {
      if (idx < activeStepIdx) return 0;
      if (idx === activeStepIdx) return distanceToNext;
      return Math.max(0, Math.round(inst.distanceMeters || 0));
    });

    return {
      remainingMeters: Math.max(0, Math.round(remaining)),
      snappedCoords: snapped,
      isOffRoute: snap.isOffRoute,
      traveledCoords: traveled,
      remainingCoords: remainingLine,
      nextStepIndex: activeStepIdx,
      distanceToNextManeuver: Math.round(distanceToNext),
      stepRemainingDistances,
      roadBearing: snap.bearing,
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

      const dist = this.calculateStraightLineMeters(coords, node.coords);
      if (dist < minDistance) {
        minDistance = dist;
        bestNode = node;
      }
    }

    return bestNode;
  }

  private isEdgePermittedForMode(edge: CampusGraphEdge, mode: NavigationMode): boolean {
    if (!edge.allowedModes.includes(mode)) return false;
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

  /**
   * Returns ordered candidate road/footway snap points within maxSnapRadiusMeters,
   * prioritizing Main Campus Network (componentId === 1) candidates so disconnected stubs
   * do not hide reachable campus pathways.
   */
  public findCandidateSnapPoints(
    coords: Coordinates,
    mode: NavigationMode = 'walking',
    maxSnapRadiusMeters = 220,
    maxCandidates = 6
  ): Array<{
    snappedPoint: Coordinates;
    nearestNode: CampusGraphNode;
    edge: CampusGraphEdge;
    distanceMeters: number;
    segmentIndex: number;
    fraction: number;
  }> {
    type SnapCandidate = {
      snappedPoint: Coordinates;
      nearestNode: CampusGraphNode;
      edge: CampusGraphEdge;
      distanceMeters: number;
      segmentIndex: number;
      fraction: number;
    };

    const nodes = this.graph.nodes;
    const activeClosures = roadClosureService.getActiveClosures?.() || [];
    const bestByNodeId = new Map<string, SnapCandidate>();

    for (const edge of this.graph.edges) {
      if (!this.isEdgePermittedForMode(edge, mode)) continue;

      const isClosed = activeClosures.some(
        (c) =>
          (c.edgeId && c.edgeId === edge.id) ||
          (c.nodeA === edge.from && c.nodeB === edge.to) ||
          (c.nodeA === edge.to && c.nodeB === edge.from)
      );
      if (isClosed) continue;

      const polyline =
        edge.geometry && edge.geometry.length >= 2
          ? edge.geometry
          : ([nodes[edge.from]?.coords, ...(edge.waypoints || []), nodes[edge.to]?.coords].filter(Boolean) as Coordinates[]);

      if (polyline.length < 2) continue;

      for (let i = 0; i < polyline.length - 1; i++) {
        const segA = polyline[i];
        const segB = polyline[i + 1];
        const { point: proj, distanceMeters, fraction } = this.getClosestPointOnSegment(coords, segA, segB);
        if (distanceMeters > maxSnapRadiusMeters) continue;

        const fromNode = nodes[edge.from];
        const toNode = nodes[edge.to];
        const distToFrom = fromNode ? this.calculateStraightLineMeters(proj, fromNode.coords) : Infinity;
        const distToTo = toNode ? this.calculateStraightLineMeters(proj, toNode.coords) : Infinity;
        const endpoints = distToTo < distToFrom ? [toNode, fromNode] : [fromNode, toNode];

        for (const candidateNode of endpoints) {
          if (!candidateNode) continue;
          const roundedDist = Math.round(distanceMeters);
          const existing = bestByNodeId.get(candidateNode.id);
          if (!existing || roundedDist < existing.distanceMeters) {
            bestByNodeId.set(candidateNode.id, {
              snappedPoint: proj,
              nearestNode: candidateNode,
              edge,
              distanceMeters: roundedDist,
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
      return a.distanceMeters - b.distanceMeters;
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
   * High-Performance A* Shortest Path Engine with Transit Profile Enforcement & Road Closures
   */
  public findShortestPath(
    startNodeId: string,
    endNodeId: string,
    mode: NavigationMode,
    penalizedEdgeIds?: Set<string>,
    excludedEdgeIds?: Set<string>
  ): { path: CampusGraphNode[]; edges: CampusGraphEdge[]; distance: number; closuresAvoided?: string[] } | null {
    const nodes = this.graph.nodes;
    if (!nodes[startNodeId] || !nodes[endNodeId]) return null;

    const activeClosures = roadClosureService.getActiveClosures?.() || [];
    const endCoords = nodes[endNodeId].coords;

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

        const closuresAvoided = activeClosures.map((c) => c.title);
        return {
          path: pathNodes,
          edges: pathEdges,
          distance: realDistance > 0 ? realDistance : Math.round(gScore.get(endNodeId) ?? 0),
          closuresAvoided: activeClosures.length > 0 ? closuresAvoided : undefined,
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

        // Road closure check
        const isClosed = activeClosures.some(
          (c) =>
            (c.edgeId && c.edgeId === edge.id) ||
            (c.nodeA === edge.from && c.nodeB === edge.to) ||
            (c.nodeA === edge.to && c.nodeB === edge.from)
        );
        if (isClosed) continue;

        // Calculate traversal cost with building collision and alternative penalties
        let edgeWeight = edge.distanceMeters;
        if (edge.buildingCollision?.collides) {
          edgeWeight += 10000; // Heavily penalize segments crossing building footprints to prefer safe perimeter paths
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
    fallbackPathName?: string
  ): TurnInstruction[] {
    if (pathNodes.length < 2) {
      const hasSegment = fallbackCoords && fallbackCoords.length >= 2 && (fallbackDistanceMeters ?? 0) > 0;
      const startPt = hasSegment ? fallbackCoords[0] : (destination.coordinates || pathNodes[0].coords);
      const endPt = hasSegment ? fallbackCoords[fallbackCoords.length - 1] : (destination.coordinates || pathNodes[0].coords);
      const roadName = fallbackPathName || 'Campus Pathway';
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
        instruction: `Arrive at ${destination.shortName || destination.name}`,
        maneuver: 'arrive',
        distanceMeters: 0,
        durationSeconds: 0,
        coordinates: endPt,
        pathName: destination.shortName || destination.name,
      });

      return steps;
    }

    const instructions: TurnInstruction[] = [];

    // Helper to calculate bearing between two coordinates (0 to 360)
    const getBearing = (c1: Coordinates, c2: Coordinates) => {
      const lat1 = (c1.lat * Math.PI) / 180;
      const lat2 = (c2.lat * Math.PI) / 180;
      const dLng = ((c2.lng - c1.lng) * Math.PI) / 180;
      const y = Math.sin(dLng) * Math.cos(lat2);
      const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
      return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
    };

    // First instruction: Depart
    const firstEdge = edges[0];
    const initialHeading = getBearing(pathNodes[0].coords, pathNodes[1].coords);
    const cardinal = this.getCardinalDirection(initialHeading);

    instructions.push({
      id: `inst_0`,
      instruction: `Head ${cardinal} on ${firstEdge?.pathName || 'Campus Pathway'}`,
      maneuver: 'depart',
      distanceMeters: firstEdge?.distanceMeters || 20,
      durationSeconds: Math.round((firstEdge?.distanceMeters || 20) / speedMps),
      coordinates: pathNodes[0].coords,
      pathName: firstEdge?.pathName || 'Campus Pathway',
    });

    // Intermediate turn instructions
    for (let i = 1; i < pathNodes.length - 1; i++) {
      const prevNode = pathNodes[i - 1];
      const currNode = pathNodes[i];
      const nextNode = pathNodes[i + 1];
      const nextEdge = edges[i];

      const b1 = getBearing(prevNode.coords, currNode.coords);
      const b2 = getBearing(currNode.coords, nextNode.coords);

      let delta = b2 - b1;
      if (delta > 180) delta -= 360;
      if (delta < -180) delta += 360;

      let maneuver: ManeuverType = 'straight';
      let actionText = 'Continue straight onto';

      if (delta > 20 && delta <= 60) {
        maneuver = 'slight_right';
        actionText = 'Slight right onto';
      } else if (delta > 60 && delta <= 125) {
        maneuver = 'turn_right';
        actionText = 'Turn right onto';
      } else if (delta > 125) {
        maneuver = 'sharp_right';
        actionText = 'Sharp right onto';
      } else if (delta < -20 && delta >= -60) {
        maneuver = 'slight_left';
        actionText = 'Slight left onto';
      } else if (delta < -60 && delta >= -125) {
        maneuver = 'turn_left';
        actionText = 'Turn left onto';
      } else if (delta < -125) {
        maneuver = 'sharp_left';
        actionText = 'Sharp left onto';
      }

      // Only generate instruction if there is a turn or street name change
      const prevEdge = edges[i - 1];
      if (maneuver !== 'straight' || (nextEdge && prevEdge && nextEdge.pathName !== prevEdge.pathName)) {
        instructions.push({
          id: `inst_${i}`,
          instruction: `${actionText} ${nextEdge?.pathName || currNode.name}`,
          maneuver,
          distanceMeters: nextEdge?.distanceMeters || 30,
          durationSeconds: Math.round((nextEdge?.distanceMeters || 30) / speedMps),
          coordinates: currNode.coords,
          pathName: nextEdge?.pathName || currNode.name,
        });
      }
    }

    // Final arrival instruction
    const lastNode = pathNodes[pathNodes.length - 1];
    const isEntrancePending =
      destination.isEntranceConfirmed === false ||
      destination.roadConnectivityStatus === 'pending_verification';
    const finalCoord =
      (!isEntrancePending && (destination.entranceCoordinates || destination.coordinates)) ||
      lastNode.coords;
    const finalName = isEntrancePending
      ? `${destination.shortName || destination.name} (Nearest Verified Road Access Point)`
      : (destination.entranceCoordinates ? `${destination.shortName || destination.name} Entrance` : (destination.shortName || destination.name));

    instructions.push({
      id: `inst_${pathNodes.length}`,
      instruction: `Arrive at ${finalName}`,
      maneuver: 'arrive',
      distanceMeters: 0,
      durationSeconds: 0,
      coordinates: finalCoord,
      pathName: finalName,
    });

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
    if (options?.signal?.aborted) {
      return {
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
    }

    if (!destination.coordinates) {
      return {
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
    }

    options?.onPhaseChange?.('searching');

    // Prefer Google Routes API (v2 Compute Routes via backend proxy) whenever selected:
    // Strictly preserves Google error / unavailable states and NEVER falls back silently to approximate routes
    // or draws a fake straight-line route labeled as Google.
    if (preferEngine === 'google') {
      return this.calculateGoogleRoute(origin, destination, mode);
    }

    if (preferEngine === 'valhalla') {
      const blockedDestination =
        destination.id === 'building-41' && !destination.isEntranceConfirmed;
      if (blockedDestination) {
        return this.calculateCampusGraphRoute(origin, destination, mode);
      }

      options?.onPhaseChange?.('searching');
      const valhallaPlan = await this.calculateValhallaRoute(origin, destination, mode, options);
      if (valhallaPlan.errorCode === 'REQUEST_CANCELLED' || options?.signal?.aborted) {
        return valhallaPlan;
      }
      if (valhallaPlan.status === 'available' || !origin) {
        return valhallaPlan;
      }

      options?.onPhaseChange?.('fallback');
      const campusPlan = await this.calculateCampusGraphRoute(origin, destination, mode);
      const fallbackNote = valhallaPlan.errorCode === 'UNSUPPORTED_MODE'
        ? 'Valhalla does not support verified wheelchair routing; using the verified campus graph.'
        : `Valhalla unavailable (${valhallaPlan.errorCode || 'no route'}); using the verified campus graph fallback.`;
      return {
        ...campusPlan,
        errorCode: campusPlan.status === 'available' ? undefined : (campusPlan.errorCode || valhallaPlan.errorCode),
        notes: [campusPlan.notes, fallbackNote, campusPlan.status === 'available' ? '' : valhallaPlan.unreachableReason]
          .filter(Boolean)
          .join(' '),
      };
    }

    options?.onPhaseChange?.('searching');

    // 0. Immediate Arrival Check (Fixes BH-1 794m bug when standing at gate in campus graph mode)
    const targetCoord = destination.entranceCoordinates || destination.coordinates;
    if (origin && targetCoord) {
      const directDist = this.calculateStraightLineMeters(origin, targetCoord);
      if (directDist <= 35) {
        return {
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
          notes: 'You are already at this destination entrance.',
          isAlreadyAtDestination: true,
        };
      }
    }

    // 1. Primary Routing Engine: Verified Campus Routing Graph
    const campusPlan = await this.calculateCampusGraphRoute(origin, destination, mode);
    if (campusPlan.status === 'available') {
      return campusPlan;
    }

    // If Building 41 lacks administrator-confirmed entrance, preserve the verified unavailable state (no artificial shortcut).
    if (destination.id === 'building-41' && !destination.isEntranceConfirmed) {
      return campusPlan;
    }

    options?.onPhaseChange?.('fallback');
    const valhallaPlan = await this.calculateValhallaRoute(origin, destination, mode, options);
    if (valhallaPlan.errorCode === 'REQUEST_CANCELLED' || options?.signal?.aborted) {
      return valhallaPlan;
    }
    if (valhallaPlan.status === 'available') {
      return valhallaPlan;
    }

    // 2. Secondary Optional Fallback: Geoapify Routing API (for public walking / cycling / driving)
    if (mode !== 'wheelchair' && origin && destination.coordinates && geoapifyService.isConfigured()) {
      try {
        const destCoord = destination.entranceCoordinates || destination.coordinates;
        const geoapifyResult = await geoapifyService.calculateRoute(origin, destCoord, mode);
        if (geoapifyResult && geoapifyResult.coordinates.length > 1) {
          const instructions: TurnInstruction[] = geoapifyResult.steps.map((st, i) => ({
            id: `inst_geoapify_${i}`,
            instruction: st.instruction,
            maneuver: (i === geoapifyResult.steps.length - 1 ? 'arrive' : 'turn_right') as ManeuverType,
            distanceMeters: st.distanceMeters,
            durationSeconds: st.durationSeconds,
            coordinates: st.coordinates,
            pathName: 'Public Road Pathway',
          }));

          return {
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
            notes: `Valhalla unavailable: ${valhallaPlan.unreachableReason || 'no Valhalla route was returned.'} Route calculated via Geoapify Public Road Routing API and remains unverified; campus path survey pending.`,
          };
        }
      } catch (err) {
        console.warn('Geoapify route fallback failed gracefully:', err);
      }
    }

    // Keep the campus plan's unavailable state; never substitute a straight line.
    return {
      ...campusPlan,
      notes: [campusPlan.notes, valhallaPlan.unreachableReason].filter(Boolean).join(' '),
    };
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

    const instructions: TurnInstruction[] = result.steps.map((step, index) => {
      const maneuver = mapValhallaManeuver(step);
      const roadLabel =
        step.streetNames && step.streetNames.length > 0
          ? step.streetNames.join(' / ')
          : maneuver === 'arrive'
          ? (destination.shortName || destination.name)
          : '';
      return {
        id: `valhalla_inst_${index}`,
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
        id: 'valhalla_inst_depart',
        instruction: 'Continue along the calculated route',
        maneuver: 'depart',
        distanceMeters: result.distanceMeters,
        durationSeconds: result.durationSeconds,
        coordinates: result.pathCoordinates[0],
        pathName: destination.shortName || destination.name,
        startShapeIndex: 0,
      });
    }
    if (instructions[instructions.length - 1]?.maneuver !== 'arrive') {
      instructions.push({
        id: 'valhalla_inst_arrive',
        instruction: `Arrive at ${destination.shortName || destination.name}`,
        maneuver: 'arrive',
        distanceMeters: 0,
        durationSeconds: 0,
        coordinates: target,
        pathName: destination.shortName || destination.name,
        startShapeIndex: result.pathCoordinates.length - 1,
      });
    }

    const hasPendingEntrance =
      destination.isEntranceConfirmed === false ||
      destination.roadConnectivityStatus === 'pending_verification' ||
      destination.id === 'block-26' ||
      destination.id === 'block-27';
    return {
      origin,
      destination,
      mode,
      status: 'available',
      sourceEngine: 'valhalla',
      distanceMeters: result.distanceMeters,
      estimatedTimeMinutes: Math.max(1, Math.round(result.durationSeconds / 60)),
      pathCoordinates: result.pathCoordinates,
      instructions,
      isVerifiedRoute: false,
      notes: [
        'Calculated by Valhalla using OpenStreetMap; route and access rules are not campus-verified, and live campus road closures are not applied.',
        hasPendingEntrance ? 'Destination entrance is pending physical verification; route endpoint must not be treated as a confirmed entrance.' : '',
        destination.id === 'block-26' || destination.id === 'block-27'
          ? 'This block uses the shared Block 25-28 complex coordinate; it is not an individually surveyed entrance.'
          : '',
      ].filter(Boolean).join(' '),
    };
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
   * Calculate route using the authoritative campus road and pathway graph
   */
  public async calculateCampusGraphRoute(
    origin: Coordinates | null,
    destination: CampusLocation,
    mode: NavigationMode
  ): Promise<RoutePlan> {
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
        'You are currently outside LPU campus grounds. Route origin snapped to Main Gate 1 (NH-44 entrance).';
    }

    // Snap origin to nearest walkable road segment using point-to-segment orthogonal projection
    const snappedOrigin = this.snapPointToWalkableNetwork(effectiveOrigin, mode);
    const startSnapCandidates = this.findCandidateSnapPoints(effectiveOrigin, mode, 280, 6);
    const fallbackStartNode = this.findNearestNode(effectiveOrigin, mode);
    const startPool: Array<{
      node: CampusGraphNode;
      snap: typeof snappedOrigin;
    }> = startSnapCandidates.map((s) => ({ node: s.nearestNode, snap: s }));
    if (snappedOrigin && !startPool.some((p) => p.node.id === snappedOrigin.nearestNode.id)) {
      startPool.unshift({ node: snappedOrigin.nearestNode, snap: snappedOrigin });
    }
    if (fallbackStartNode && !startPool.some((p) => p.node.id === fallbackStartNode.id)) {
      startPool.push({ node: fallbackStartNode, snap: null });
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
      if (!destPool.some((p) => p.node.id === s.nearestNode.id)) {
        destPool.push({ node: s.nearestNode, snap: destination.entranceCoordinates ? null : s });
      }
    }
    if (fallbackDestNode && !destPool.some((p) => p.node.id === fallbackDestNode.id)) {
      destPool.push({ node: fallbackDestNode, snap: null });
    }

    const startNode = startPool[0]?.node || null;
    const destNode = destPool[0]?.node || null;

    if (!destNode || !startNode) {
      return {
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
      };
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
      return {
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
      };
    }

    // Specific verification guard for Building 41 (field coordinates):
    // Requires administrator confirmation and restricts to verified pedestrian walkway
    if (destination.id === 'building-41') {
      if (!destination.isEntranceConfirmed) {
        return {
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
        };
      }

      // Wheelchair accessibility unverified for user-provided field coordinates
      if (mode === 'wheelchair') {
        return {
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
        };
      }
    }

    // Wheelchair validation check
    if (mode === 'wheelchair') {
      if (destNode.isEntrance && destNode.hasStepFreeRamp === false) {
        return {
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
        };
      }
    }

    // Car mode handling:
    // Cars are restricted from entering pedestrian-only academic boulevards (Block 34, 36, Library, etc.)
    let fixedParkingTargetId: string | null = null;
    let carNotice: string | undefined;

    if (mode === 'car') {
      const modeConfig = NAVIGATION_MODES.find((m) => m.id === 'car');
      // If destination is in pedestrian zone, route car to nearest parking
      const isPedestrianOnly = ![
        'gate-1',
        'main-gate-parking',
        'unimall-parking',
        'unihospital',
        'uni-health-center',
        'baldevraj-mittal-auditorium',
        'gate-2',
      ].includes(destination.id);

      if (isPedestrianOnly && !modeConfig?.allowedOnPedestrianSpine) {
        // Find nearest parking to destination
        const parkingNodes = ['10211981074', 'n_gate1_parking'].filter((id) => Boolean(this.graph.nodes[id]));
        let bestParkingId = parkingNodes[0] || '10211981074';
        let minParkingDist = Infinity;

        for (const pId of parkingNodes) {
          const pNode = this.graph.nodes[pId];
          if (!pNode || !pNode.coords) continue;
          const d = this.calculateStraightLineMeters(destNode.coords, pNode.coords);
          if (d < minParkingDist) {
            minParkingDist = d;
            bestParkingId = pId;
          }
        }

        fixedParkingTargetId = bestParkingId;
        const parkingName = this.graph.nodes[bestParkingId]?.name || 'Gate 1 Visitor Parking Bay';
        carNotice = `Private vehicles are prohibited inside central academic corridors. Route calculated to nearest parking: ${parkingName}.`;
      }
    }

    const effectiveDestCandidates = fixedParkingTargetId
      ? [{ node: this.graph.nodes[fixedParkingTargetId] || destNode, snap: null }]
      : destPool;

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
        const distPenalty = (startCand.snap?.distanceMeters ?? 60) + (destCand.snap?.distanceMeters ?? 60);
        candidatePairs.push({
          startCand,
          destCand,
          score: compPenalty + sameNodePenalty + distPenalty,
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
    const activeClosures = roadClosureService.getActiveClosures?.() || [];
    let lastCollisionName: string | null = null;
    let foundAnyConnectedPath = false;

    const maxPairAttempts = Math.min(10, candidatePairs.length);
    for (let pairIdx = 0; pairIdx < maxPairAttempts; pairIdx++) {
      const { startCand, destCand } = candidatePairs[pairIdx];
      const candStartNode = startCand.node;
      const candDestNode = destCand.node;
      const targetNodeId = fixedParkingTargetId || candDestNode.id;
      const candSnappedOrigin = startCand.snap;
      const candSnappedDest = fixedParkingTargetId ? null : destCand.snap;

      const excludedEdgeIds = new Set<string>();
      for (let collisionPass = 0; collisionPass < 3; collisionPass++) {
        const pathResult = this.findShortestPath(
          candStartNode.id,
          targetNodeId,
          mode,
          undefined,
          excludedEdgeIds.size > 0 ? excludedEdgeIds : undefined
        );
        if (!pathResult) break;

        foundAnyConnectedPath = true;
        const totalDistance =
          pathResult.distance + (candSnappedOrigin ? Math.min(candSnappedOrigin.distanceMeters, 60) : 0);

        // Compile exact road path coordinates: concatenate edge.geometry for all path edges
        const compiledCoords: Coordinates[] = [];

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

        for (let i = 0; i < pathResult.edges.length; i++) {
          const edge = pathResult.edges[i];
          const edgeGeometry =
            edge.geometry && edge.geometry.length > 0
              ? edge.geometry
              : [this.graph.nodes[edge.from].coords, this.graph.nodes[edge.to].coords];

          for (let j = 0; j < edgeGeometry.length; j++) {
            const pt = edgeGeometry[j];
            const last = compiledCoords[compiledCoords.length - 1];
            if (!last || Math.abs(last.lat - pt.lat) > 1e-6 || Math.abs(last.lng - pt.lng) > 1e-6) {
              compiledCoords.push(pt);
            }
          }
        }

        // Extend along the real mapped road/footpath segment to the closest snapped access point (no building shortcuts)
        let extraDestRoadMeters = 0;
        if (
          candSnappedDest &&
          candSnappedDest.nearestNode.componentId === 1 &&
          targetNodeId === candDestNode.id &&
          candSnappedDest.edge.geometry &&
          candSnappedDest.edge.geometry.length >= 2 &&
          !pathResult.edges.some((e) => e.id === candSnappedDest.edge.id)
        ) {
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

        // Ensure short same-node trips along an edge still produce a valid multi-point polyline
        if (compiledCoords.length < 2 && pathResult.path.length >= 1) {
          const fallbackEnd =
            candSnappedDest?.snappedPoint ||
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

        // Only attempt direct arrival segment if entrance is confirmed; if pending verification, keep route safely on verified road network
        if (destination.isEntranceConfirmed !== false && destination.roadConnectivityStatus !== 'pending_verification') {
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

        if (compiledCoords.length < 2) {
          break;
        }

        const effectiveTotalDistance = Math.max(1, totalDistance + extraDestRoadMeters);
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
          pathResult.edges,
          destination,
          speedMps,
          compiledCoords,
          effectiveTotalDistance,
          candSnappedOrigin?.edge.pathName || candSnappedDest?.edge.pathName
        );
        if (instructions.length === 0) {
          break;
        }

        const closureNotice =
          activeClosures.length > 0
            ? `Route adjusted to bypass campus road closure: ${activeClosures.map((c) => c.title).join('; ')}`
            : undefined;

        const entranceNotice =
          destination.isEntranceConfirmed === false
            ? `${destination.shortName || destination.name} entrance is pending on-ground physical survey. Navigation guides you to the nearest verified road access point.`
            : undefined;

        return {
          origin: effectiveOrigin,
          destination,
          mode,
          status: 'available',
          sourceEngine: 'campus_graph',
          distanceMeters: effectiveTotalDistance,
          estimatedTimeMinutes: effectiveEstimatedMinutes,
          pathCoordinates: compiledCoords,
          instructions,
          isVerifiedRoute: true,
          notes: [carNotice, offCampusNotice, entranceNotice, this.getRouteStatusMessage(mode)].filter(Boolean).join(' '),
          accessibilityNotice:
            mode === 'wheelchair'
              ? 'Route verified step-free on paved campus boulevard with entrance ramp.'
              : undefined,
          roadClosureNotice: closureNotice,
          isFallbackOrigin,
        };
      }
    }

    if (foundAnyConnectedPath && lastCollisionName) {
      return {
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
      };
    }

    let failureReason = `Verified route unavailable: No permitted ${mode} pathway connects these two campus points on the verified network.`;
    if (activeClosures.length > 0) {
      failureReason = `Verified route unavailable: Pathway closed due to active campus road maintenance: ${activeClosures
        .map((c) => c.title)
        .join(', ')}.`;
    }

    return {
      origin: effectiveOrigin,
      destination,
      mode,
      status: 'unavailable',
      errorCode: activeClosures.length > 0 ? 'ROAD_CLOSURE' : 'NO_PERMITTED_PATHWAY',
      distanceMeters: 0,
      estimatedTimeMinutes: 0,
      pathCoordinates: [],
      instructions: [],
      isVerifiedRoute: false,
      unreachableReason: failureReason,
      roadClosureNotice:
        activeClosures.length > 0
          ? `Campus pathway closed: ${activeClosures.map((c) => c.segmentDescription).join(', ')}`
          : undefined,
    };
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

export const routingService = new RoutingService();
