import type { OsmBuildingCollection } from '../services/osmBuildingsService';

const PEDESTRIAN_HIGHWAY_TYPES = new Set(['footway', 'pedestrian', 'path', 'living_street']);

interface BuildingBox {
  osmId: string;
  ring: number[][];
  minLng: number;
  maxLng: number;
  minLat: number;
  maxLat: number;
  layer: number;
}

function pointInPolygon(pt: number[], ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > pt[1] !== yj > pt[1] &&
      pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-18) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function ccw(a: number[], b: number[], c: number[]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function segmentsIntersect(a1: number[], a2: number[], b1: number[], b2: number[]): boolean {
  const c1 = ccw(a1, a2, b1);
  const c2 = ccw(a1, a2, b2);
  const c3 = ccw(b1, b2, a1);
  const c4 = ccw(b1, b2, a2);
  return (
    ((c1 > 0 && c2 < 0) || (c1 < 0 && c2 > 0)) &&
    ((c3 > 0 && c4 < 0) || (c3 < 0 && c4 > 0))
  );
}

function approxMetersBetween(a: number[], b: number[]): number {
  const R = 6371e3;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLng = ((b[0] - a[0]) * Math.PI) / 180;
  const cosLat = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return R * Math.hypot(dLat, dLng * cosLat);
}

function closestPointOnSegment(p: number[], v: number[], w: number[]): number[] {
  const dx = w[0] - v[0];
  const dy = w[1] - v[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return [v[0], v[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - v[0]) * dx + (p[1] - v[1]) * dy) / lenSq));
  return [v[0] + t * dx, v[1] + t * dy];
}

function segmentIntersectsBuilding(a: number[], b: number[], box: BuildingBox): boolean {
  const minLng = Math.min(a[0], b[0]);
  const maxLng = Math.max(a[0], b[0]);
  const minLat = Math.min(a[1], b[1]);
  const maxLat = Math.max(a[1], b[1]);

  if (maxLng < box.minLng || minLng > box.maxLng || maxLat < box.minLat || minLat > box.maxLat) {
    return false;
  }

  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  if (pointInPolygon(a, box.ring) || pointInPolygon(b, box.ring) || pointInPolygon(mid, box.ring)) {
    return true;
  }

  for (let i = 0; i < box.ring.length - 1; i++) {
    if (segmentsIntersect(a, b, box.ring[i], box.ring[i + 1])) {
      return true;
    }
  }
  return false;
}

function buildBuildingBoxes(buildingsGeoJson: OsmBuildingCollection): BuildingBox[] {
  const features = buildingsGeoJson?.features || [];
  const boxes: BuildingBox[] = [];

  for (const feature of features) {
    const ring = feature?.geometry?.coordinates?.[0];
    if (!ring || ring.length < 3) continue;
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const pt of ring) {
      if (pt[0] < minLng) minLng = pt[0];
      if (pt[0] > maxLng) maxLng = pt[0];
      if (pt[1] < minLat) minLat = pt[1];
      if (pt[1] > maxLat) maxLat = pt[1];
    }
    const rawLayer = Number(feature?.properties?.tags?.layer ?? 0);
    boxes.push({
      osmId: String(feature?.properties?.osmId || feature?.id || ''),
      ring,
      minLng,
      maxLng,
      minLat,
      maxLat,
      layer: Number.isFinite(rawLayer) ? rawLayer : 0,
    });
  }

  return boxes;
}

/**
 * Nudges an exterior pedestrian vertex clear of very tight building wall / overhang margins
 * without pushing it into an opposing building across narrow campus walkways.
 */
function adjustVertexForBuildingClearance(pt: number[], boxes: BuildingBox[]): number[] {
  let lng = pt[0];
  let lat = pt[1];

  // Sports Complex (Way 422737297): Esri WV03 off-nadir projection shifts the tall solar roof parapet
  // ~15m north of the OSM foundation (maxLat 31.251187). Shift the northern parapet walkways onto
  // the real concrete roadway/sidewalk corridor at lat >= 31.251385 and keep east/west/south outside walls.
  const sportsBox = boxes.find((b) => b.osmId === '422737297');
  if (sportsBox) {
    if (
      lng >= sportsBox.minLng - 0.00018 &&
      lng <= sportsBox.maxLng + 0.00012 &&
      lat >= sportsBox.maxLat - 0.00004 &&
      lat < 31.251385
    ) {
      lat = 31.251385;
    }
    if (
      lat >= sportsBox.minLat - 0.00006 &&
      lat <= 31.251385 &&
      lng >= sportsBox.maxLng - 0.00003 &&
      lng < sportsBox.maxLng + 0.00008
    ) {
      lng = sportsBox.maxLng + 0.00008;
    }
    if (
      lat >= sportsBox.minLat - 0.00006 &&
      lat <= 31.251385 &&
      lng <= sportsBox.minLng + 0.00003 &&
      lng > sportsBox.minLng - 0.0001
    ) {
      lng = sportsBox.minLng - 0.0001;
    }
    if (
      lng >= sportsBox.minLng - 0.00018 &&
      lng <= sportsBox.maxLng + 0.00012 &&
      lat <= sportsBox.minLat + 0.00003 &&
      lat > sportsBox.minLat - 0.00005
    ) {
      lat = sportsBox.minLat - 0.00005;
    }
  }

  // General minimum 3.8m building-edge clearance when not hemmed in by a narrow corridor
  const candidate: number[] = [lng, lat];
  let nearestDist = Infinity;
  let nearestWallPt: number[] | null = null;
  let nearestBoxOsmId = '';

  for (const box of boxes) {
    if (
      candidate[0] < box.minLng - 0.00008 ||
      candidate[0] > box.maxLng + 0.00008 ||
      candidate[1] < box.minLat - 0.00008 ||
      candidate[1] > box.maxLat + 0.00008
    ) {
      continue;
    }
    if (pointInPolygon(candidate, box.ring)) {
      return candidate;
    }
    for (let i = 0; i < box.ring.length - 1; i++) {
      const cp = closestPointOnSegment(candidate, box.ring[i], box.ring[i + 1]);
      const d = approxMetersBetween(candidate, cp);
      if (d < nearestDist) {
        nearestDist = d;
        nearestWallPt = cp;
        nearestBoxOsmId = box.osmId;
      }
    }
  }

  const MIN_CLEARANCE_METERS = 3.8;
  if (nearestWallPt && nearestDist > 0.05 && nearestDist < MIN_CLEARANCE_METERS) {
    const pushRatio = MIN_CLEARANCE_METERS / nearestDist;
    const pushed = [
      nearestWallPt[0] + (candidate[0] - nearestWallPt[0]) * pushRatio,
      nearestWallPt[1] + (candidate[1] - nearestWallPt[1]) * pushRatio,
    ];
    const wouldHitAnotherBuilding = boxes.some(
      (b) =>
        b.osmId !== nearestBoxOsmId &&
        pushed[0] >= b.minLng - 0.00003 &&
        pushed[0] <= b.maxLng + 0.00003 &&
        pushed[1] >= b.minLat - 0.00003 &&
        pushed[1] <= b.maxLat + 0.00003 &&
        pointInPolygon(pushed, b.ring)
    );
    if (!wouldHitAnotherBuilding) {
      return pushed;
    }
  }

  return candidate;
}

/**
 * Produces a building-safe copy of campus highways/walkways GeoJSON for visual map rendering:
 * - Removes/splits pedestrian segments that intersect any building polygon/rooftop (including skybridges)
 * - Shifts Sports Complex parapet & tight wall-hugging segments onto exterior sidewalk clearance
 * - Preserves raw osm_highways.geojson.json and campusRoadNetwork.json untouched
 */
export function getBuildingSafeDisplayHighwaysGeoJson(
  highwaysGeoJson: any,
  buildingsGeoJson: OsmBuildingCollection
): any {
  const boxes = buildBuildingBoxes(buildingsGeoJson);
  const features = Array.isArray(highwaysGeoJson?.features) ? highwaysGeoJson.features : [];
  const cleanFeatures: any[] = [];

  for (const feature of features) {
    const hwType = String(feature?.properties?.highway || '').toLowerCase();
    const geomType = feature?.geometry?.type;
    const coords: number[][] = feature?.geometry?.coordinates;

    if (geomType !== 'LineString' || !Array.isArray(coords) || coords.length < 2) {
      cleanFeatures.push(feature);
      continue;
    }

    if (!PEDESTRIAN_HIGHWAY_TYPES.has(hwType)) {
      cleanFeatures.push(feature);
      continue;
    }

    const adjustedCoords = coords.map((pt) => adjustVertexForBuildingClearance(pt, boxes));
    const segments: number[][][] = [];
    let currentRun: number[][] = [];

    for (let i = 0; i < adjustedCoords.length - 1; i++) {
      const a = adjustedCoords[i];
      const b = adjustedCoords[i + 1];
      const hitsBuilding = boxes.some((box) => segmentIntersectsBuilding(a, b, box));

      if (!hitsBuilding) {
        if (currentRun.length === 0) {
          currentRun.push(a);
        }
        currentRun.push(b);
      } else {
        if (currentRun.length >= 2) {
          segments.push(currentRun);
        }
        currentRun = [];
      }
    }

    if (currentRun.length >= 2) {
      segments.push(currentRun);
    }

    segments.forEach((segCoords, idx) => {
      cleanFeatures.push({
        ...feature,
        id: segments.length === 1 ? feature.id : `${feature.id}_seg_${idx}`,
        geometry: {
          type: 'LineString',
          coordinates: segCoords,
        },
      });
    });
  }

  return {
    ...highwaysGeoJson,
    features: cleanFeatures,
  };
}
