import { Coordinates } from '../types/location';
import {
  CampusRoadNetworkData,
  CampusRoadNode,
  CampusRoadSegment,
} from './campusRoadNetwork';

/**
 * Exact user-supplied GPS waypoints for Permanent Custom Campus Road 01.
 * Order: P1 (Start) -> P2 (Turning 1) -> P3 (Turning 2) -> P4 (End).
 * Stored verbatim without rounding, moving, or reordering.
 */
export const CUSTOM_ROAD_01_WAYPOINTS: ReadonlyArray<Coordinates> = [
  { lat: 31.250337, lng: 75.702326 }, // P1: Start
  { lat: 31.250344, lng: 75.703021 }, // P2: Turning 1
  { lat: 31.249304, lng: 75.703028 }, // P3: Turning 2
  { lat: 31.248984, lng: 75.702989 }, // P4: End
];

export const CUSTOM_ROAD_01_ID = 'custom_road_01';
export const CUSTOM_ROAD_01_CONN_P1_ID = 'custom_road_01_conn_p1';
export const CUSTOM_ROAD_01_CONN_P4_ID = 'custom_road_01_conn_p4';
export const CUSTOM_ROAD_01_NODE_P1 = 'custom_node_01_p1';
export const CUSTOM_ROAD_01_NODE_P4 = 'custom_node_01_p4';
export const CUSTOM_ROAD_01_P1_JUNCTION_NODE = 'custom_j_sports_se';
export const CUSTOM_ROAD_01_P4_TARGET_NODE = '10211568764';
export const CUSTOM_ROAD_01_PARENT_EDGE_P1 = 'osm_e_422550022_2_7';

const CUSTOM_ROAD_NODES: Record<string, CampusRoadNode> = {
  [CUSTOM_ROAD_01_P1_JUNCTION_NODE]: {
    id: CUSTOM_ROAD_01_P1_JUNCTION_NODE,
    coords: { lat: 31.25038, lng: 75.7022662 },
    name: 'Sports Complex SE Roundabout Junction',
    degree: 3,
    componentId: 1,
    isJunction: true,
    isEndpoint: false,
  },
  [CUSTOM_ROAD_01_NODE_P1]: {
    id: CUSTOM_ROAD_01_NODE_P1,
    coords: CUSTOM_ROAD_01_WAYPOINTS[0],
    name: 'Campus Road 01 Start (P1)',
    degree: 2,
    componentId: 1,
    isJunction: true,
    isEndpoint: false,
  },
  [CUSTOM_ROAD_01_NODE_P4]: {
    id: CUSTOM_ROAD_01_NODE_P4,
    coords: CUSTOM_ROAD_01_WAYPOINTS[3],
    name: 'Campus Road 01 End (P4)',
    degree: 2,
    componentId: 1,
    isJunction: true,
    isEndpoint: false,
  },
};

export const CUSTOM_CAMPUS_ROAD_SEGMENTS: CampusRoadSegment[] = [
  {
    id: CUSTOM_ROAD_01_ID,
    wayId: 'custom_way_01',
    name: 'Campus Road 01 (Pending Verification)',
    highwayType: 'service',
    category: 'service',
    surface: 'concrete',
    fromNode: CUSTOM_ROAD_01_NODE_P1,
    toNode: CUSTOM_ROAD_01_NODE_P4,
    distanceMeters: 217, // Exact sum: 66.07m + 115.64m + 35.78m = 217.49m
    geometry: CUSTOM_ROAD_01_WAYPOINTS.map((pt) => ({ ...pt })),
    isOneWay: false,
    allowedModes: ['walking', 'bike', 'car'],
    wheelchairStatus: 'unverified',
    speedLimitKmh: 20,
    source: 'user_reported',
    isVerified: true,
    verificationSource: 'User-provided, pending physical verification',
    buildingCollision: { collides: false },
    componentId: 1,
  },
  {
    id: CUSTOM_ROAD_01_CONN_P1_ID,
    wayId: 'custom_way_01_conn_p1',
    name: 'Campus Road 01 Start Connector (Pending Verification)',
    highwayType: 'service',
    category: 'service',
    surface: 'concrete',
    fromNode: CUSTOM_ROAD_01_P1_JUNCTION_NODE,
    toNode: CUSTOM_ROAD_01_NODE_P1,
    distanceMeters: 7, // 7.43m bridge from OSM 422550022 roundabout vertex to P1
    geometry: [
      { lat: 31.25038, lng: 75.7022662 },
      { ...CUSTOM_ROAD_01_WAYPOINTS[0] },
    ],
    isOneWay: false,
    allowedModes: ['walking', 'bike', 'car'],
    wheelchairStatus: 'unverified',
    speedLimitKmh: 20,
    source: 'user_reported',
    isVerified: true,
    verificationSource:
      'User-provided, pending physical verification (aligned 7.4m connector to OSM 422550022 roundabout vertex)',
    buildingCollision: { collides: false },
    componentId: 1,
  },
  {
    id: CUSTOM_ROAD_01_CONN_P4_ID,
    wayId: 'custom_way_01_conn_p4',
    name: 'Campus Road 01 End Connector (Pending Verification)',
    highwayType: 'service',
    category: 'service',
    surface: 'concrete',
    fromNode: CUSTOM_ROAD_01_NODE_P4,
    toNode: CUSTOM_ROAD_01_P4_TARGET_NODE,
    distanceMeters: 8, // 8.16m bridge from P4 to OSM 422552788 dead-end 10211568764
    geometry: [
      { ...CUSTOM_ROAD_01_WAYPOINTS[3] },
      { lat: 31.2489664, lng: 75.7029057 },
    ],
    isOneWay: false,
    allowedModes: ['walking', 'bike', 'car'],
    wheelchairStatus: 'unverified',
    speedLimitKmh: 20,
    source: 'user_reported',
    isVerified: true,
    verificationSource:
      'User-provided, pending physical verification (aligned 8.2m connector to OSM 422552788 dead-end node 10211568764)',
    buildingCollision: { collides: false },
    componentId: 1,
  },
];

/**
 * Idempotently merges verified custom campus roads into a mutable CampusRoadNetworkData
 * without mutating the base JSON dataset, while respecting admin-deleted segment IDs.
 */
export function mergeCustomCampusRoadsIntoNetwork(
  network: CampusRoadNetworkData,
  deletedSegmentIds: ReadonlySet<string> = new Set()
): CampusRoadNetworkData {
  const existingSegmentIds = new Set(network.segments.map((s) => s.id));
  const roadDeleted = deletedSegmentIds.has(CUSTOM_ROAD_01_ID);

  if (roadDeleted) {
    return network;
  }

  // Ensure junction/endpoint nodes exist cleanly
  for (const [nodeId, nodeDef] of Object.entries(CUSTOM_ROAD_NODES)) {
    if (!network.nodes[nodeId]) {
      network.nodes[nodeId] = {
        ...nodeDef,
        coords: { ...nodeDef.coords },
      };
    }
  }

  // Split osm_e_422550022_2_7 cleanly at vertex index 3 ({ lat: 31.25038, lng: 75.7022662 })
  // if P1 connector is not deleted and the parent edge is still intact
  if (!deletedSegmentIds.has(CUSTOM_ROAD_01_CONN_P1_ID)) {
    const parentIdx = network.segments.findIndex(
      (s) => s.id === CUSTOM_ROAD_01_PARENT_EDGE_P1
    );
    if (parentIdx !== -1) {
      const parentSeg = network.segments[parentIdx];
      const splitIdx = parentSeg.geometry.findIndex(
        (pt) => Math.abs(pt.lat - 31.25038) < 1e-5 && Math.abs(pt.lng - 75.7022662) < 1e-5
      );
      if (splitIdx > 0 && splitIdx < parentSeg.geometry.length - 1) {
        const partA: CampusRoadSegment = {
          ...parentSeg,
          id: `${CUSTOM_ROAD_01_PARENT_EDGE_P1}_a`,
          toNode: CUSTOM_ROAD_01_P1_JUNCTION_NODE,
          distanceMeters: 109,
          geometry: parentSeg.geometry.slice(0, splitIdx + 1).map((p) => ({ ...p })),
        };
        const partB: CampusRoadSegment = {
          ...parentSeg,
          id: `${CUSTOM_ROAD_01_PARENT_EDGE_P1}_b`,
          fromNode: CUSTOM_ROAD_01_P1_JUNCTION_NODE,
          distanceMeters: Math.max(1, parentSeg.distanceMeters - 109),
          geometry: parentSeg.geometry.slice(splitIdx).map((p) => ({ ...p })),
        };
        network.segments.splice(parentIdx, 1, partA, partB);
        existingSegmentIds.delete(CUSTOM_ROAD_01_PARENT_EDGE_P1);
        existingSegmentIds.add(partA.id);
        existingSegmentIds.add(partB.id);
      }
    }
  }

  // Update P4 target OSM node metadata if it now connects to Custom Road 01
  if (
    !deletedSegmentIds.has(CUSTOM_ROAD_01_CONN_P4_ID) &&
    network.nodes[CUSTOM_ROAD_01_P4_TARGET_NODE]
  ) {
    network.nodes[CUSTOM_ROAD_01_P4_TARGET_NODE] = {
      ...network.nodes[CUSTOM_ROAD_01_P4_TARGET_NODE],
      degree: Math.max(2, network.nodes[CUSTOM_ROAD_01_P4_TARGET_NODE].degree),
      isJunction: true,
      isEndpoint: false,
    };
  }

  let addedWays = 0;
  for (const seg of CUSTOM_CAMPUS_ROAD_SEGMENTS) {
    if (deletedSegmentIds.has(seg.id)) continue;
    if (!existingSegmentIds.has(seg.id)) {
      network.segments.push({
        ...seg,
        geometry: seg.geometry.map((pt) => ({ ...pt })),
        allowedModes: [...seg.allowedModes],
        buildingCollision: seg.buildingCollision
          ? { ...seg.buildingCollision }
          : { collides: false },
      });
      existingSegmentIds.add(seg.id);
      addedWays++;
    }
  }

  if (addedWays > 0 || network.summary.totalSegments !== network.segments.length) {
    network.summary = {
      ...network.summary,
      totalSegments: network.segments.length,
      totalNodes: Object.keys(network.nodes).length,
      totalWays: network.summary.totalWays + addedWays,
    };
  }

  return network;
}

/**
 * Generates GeoJSON LineString features from active custom campus road segments
 * so 2D, Satellite, and 3D map layers render from a single authoritative source.
 */
export function getCustomCampusRoadDisplayFeatures(
  segments: ReadonlyArray<CampusRoadSegment> = CUSTOM_CAMPUS_ROAD_SEGMENTS
): Array<Record<string, any>> {
  const customSegments = segments.filter(
    (s) =>
      (s.id === CUSTOM_ROAD_01_ID ||
        s.id === CUSTOM_ROAD_01_CONN_P1_ID ||
        s.id === CUSTOM_ROAD_01_CONN_P4_ID) &&
      s.allowedModes.length > 0 &&
      s.geometry.length >= 2
  );

  return customSegments.map((s) => ({
    type: 'Feature',
    id: s.id,
    properties: {
      id: s.id,
      name: s.name,
      highway: s.highwayType || 'service',
      surface: s.surface,
      access: 'permissive',
      foot: s.allowedModes.includes('walking') ? 'yes' : 'no',
      bicycle: s.allowedModes.includes('bike') ? 'yes' : 'no',
      motor_vehicle: s.allowedModes.includes('car') ? 'yes' : 'no',
      status: s.verificationSource || 'User-provided, pending physical verification',
      customRoad: true,
    },
    geometry: {
      type: 'LineString',
      coordinates: s.geometry.map((pt) => [pt.lng, pt.lat]),
    },
  }));
}
