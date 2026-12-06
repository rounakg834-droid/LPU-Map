import { CustomLayerInterface, CustomRenderMethodInput, Map as MapLibreMap, MercatorCoordinate } from 'maplibre-gl';
import { Coordinates } from '../types/location';

export const ROBO_PARK_3D_LAYER_ID = 'robo-park-3d-sculpture';

interface MeshAccumulator {
  positions: number[];
  normals: number[];
  colors: number[];
  meta: number[]; // [partId (0 = static, 1 = animated head), emissive (0..1)]
}

type RGB = [number, number, number];

const SILVER_MAIN: RGB = [0.84, 0.87, 0.91];
const SILVER_BRIGHT: RGB = [0.94, 0.96, 0.99];
const SILVER_TRIM: RGB = [0.68, 0.73, 0.80];
const JOINT_STEEL: RGB = [0.28, 0.34, 0.42];
const PLINTH_SLATE: RGB = [0.16, 0.21, 0.29];
const COBALT_ACCENT: RGB = [0.16, 0.50, 0.94];
const VISOR_DARK: RGB = [0.05, 0.08, 0.14];
const EYE_GLOW: RGB = [0.75, 0.96, 1.0];
const EYE_PUPIL: RGB = [0.06, 0.12, 0.22];
const SMILE_GLOW: RGB = [0.45, 0.95, 1.0];
const CORE_GLOW: RGB = [0.22, 0.88, 0.98];

function normalize3(x: number, y: number, z: number): [number, number, number] {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

function rotatePointAround(
  pt: [number, number, number],
  pivot: [number, number, number],
  rx: number,
  ry: number,
  rz: number
): [number, number, number] {
  let x = pt[0] - pivot[0];
  let y = pt[1] - pivot[1];
  let z = pt[2] - pivot[2];

  if (rx !== 0) {
    const c = Math.cos(rx), s = Math.sin(rx);
    const ny = y * c - z * s;
    const nz = y * s + z * c;
    y = ny; z = nz;
  }
  if (ry !== 0) {
    const c = Math.cos(ry), s = Math.sin(ry);
    const nx = x * c + z * s;
    const nz = -x * s + z * c;
    x = nx; z = nz;
  }
  if (rz !== 0) {
    const c = Math.cos(rz), s = Math.sin(rz);
    const nx = x * c - y * s;
    const ny = x * s + y * c;
    x = nx; y = ny;
  }

  return [x + pivot[0], y + pivot[1], z + pivot[2]];
}

function pushTriangle(
  acc: MeshAccumulator,
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  na: [number, number, number],
  nb: [number, number, number],
  nc: [number, number, number],
  color: RGB,
  partId: number,
  emissive: number
): void {
  acc.positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  acc.normals.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
  acc.colors.push(color[0], color[1], color[2], color[0], color[1], color[2], color[0], color[1], color[2]);
  acc.meta.push(partId, emissive, partId, emissive, partId, emissive);
}

function pushFlatQuad(
  acc: MeshAccumulator,
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  color: RGB,
  partId = 0,
  emissive = 0
): void {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const n = normalize3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
  pushTriangle(acc, a, b, c, n, n, n, color, partId, emissive);
  pushTriangle(acc, a, c, d, n, n, n, color, partId, emissive);
}

function addBox(
  acc: MeshAccumulator,
  center: [number, number, number],
  size: [number, number, number],
  color: RGB,
  partId = 0,
  emissive = 0,
  rot: [number, number, number] = [0, 0, 0]
): void {
  const hx = size[0] / 2, hy = size[1] / 2, hz = size[2] / 2;
  const rawCorners: [number, number, number][] = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
  ];
  const pts = rawCorners.map((c) => {
    const rotated = rotatePointAround(c, [0, 0, 0], rot[0], rot[1], rot[2]);
    return [rotated[0] + center[0], rotated[1] + center[1], rotated[2] + center[2]] as [number, number, number];
  });

  // 6 outward faces
  pushFlatQuad(acc, pts[4], pts[5], pts[6], pts[7], color, partId, emissive); // +Z top
  pushFlatQuad(acc, pts[3], pts[2], pts[1], pts[0], color, partId, emissive); // -Z bottom
  pushFlatQuad(acc, pts[3], pts[7], pts[6], pts[2], color, partId, emissive); // +Y front
  pushFlatQuad(acc, pts[1], pts[5], pts[4], pts[0], color, partId, emissive); // -Y back
  pushFlatQuad(acc, pts[2], pts[6], pts[5], pts[1], color, partId, emissive); // +X right
  pushFlatQuad(acc, pts[0], pts[4], pts[7], pts[3], color, partId, emissive); // -X left
}

function addCylinder(
  acc: MeshAccumulator,
  base: [number, number, number],
  top: [number, number, number],
  rBottom: number,
  rTop: number,
  segments: number,
  color: RGB,
  partId = 0,
  emissive = 0,
  scaleXY: [number, number] = [1, 1]
): void {
  const dx = top[0] - base[0];
  const dy = top[1] - base[1];
  const dz = top[2] - base[2];
  const len = Math.hypot(dx, dy, dz) || 1;
  const axis = [dx / len, dy / len, dz / len];

  // Construct orthonormal basis (u, v, axis)
  const ref = Math.abs(axis[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0];
  const u = normalize3(
    axis[1] * ref[2] - axis[2] * ref[1],
    axis[2] * ref[0] - axis[0] * ref[2],
    axis[0] * ref[1] - axis[1] * ref[0]
  );
  const v = normalize3(
    axis[1] * u[2] - axis[2] * u[1],
    axis[2] * u[0] - axis[0] * u[2],
    axis[0] * u[1] - axis[1] * u[0]
  );

  for (let i = 0; i < segments; i++) {
    const a0 = (i / segments) * Math.PI * 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2;
    const c0 = Math.cos(a0) * scaleXY[0], s0 = Math.sin(a0) * scaleXY[1];
    const c1 = Math.cos(a1) * scaleXY[0], s1 = Math.sin(a1) * scaleXY[1];

    const n0 = normalize3(u[0] * c0 + v[0] * s0, u[1] * c0 + v[1] * s0, u[2] * c0 + v[2] * s0);
    const n1 = normalize3(u[0] * c1 + v[0] * s1, u[1] * c1 + v[1] * s1, u[2] * c1 + v[2] * s1);

    const b0: [number, number, number] = [
      base[0] + (u[0] * c0 + v[0] * s0) * rBottom,
      base[1] + (u[1] * c0 + v[1] * s0) * rBottom,
      base[2] + (u[2] * c0 + v[2] * s0) * rBottom,
    ];
    const b1: [number, number, number] = [
      base[0] + (u[0] * c1 + v[0] * s1) * rBottom,
      base[1] + (u[1] * c1 + v[1] * s1) * rBottom,
      base[2] + (u[2] * c1 + v[2] * s1) * rBottom,
    ];
    const t0: [number, number, number] = [
      top[0] + (u[0] * c0 + v[0] * s0) * rTop,
      top[1] + (u[1] * c0 + v[1] * s0) * rTop,
      top[2] + (u[2] * c0 + v[2] * s0) * rTop,
    ];
    const t1: [number, number, number] = [
      top[0] + (u[0] * c1 + v[0] * s1) * rTop,
      top[1] + (u[1] * c1 + v[1] * s1) * rTop,
      top[2] + (u[2] * c1 + v[2] * s1) * rTop,
    ];

    pushTriangle(acc, b0, b1, t1, n0, n1, n1, color, partId, emissive);
    pushTriangle(acc, b0, t1, t0, n0, n1, n0, color, partId, emissive);

    // Top & bottom caps
    const topCapN: [number, number, number] = [axis[0], axis[1], axis[2]];
    const botCapN: [number, number, number] = [-axis[0], -axis[1], -axis[2]];
    if (rTop > 0.0001) {
      pushTriangle(acc, top, t0, t1, topCapN, topCapN, topCapN, color, partId, emissive);
    }
    if (rBottom > 0.0001) {
      pushTriangle(acc, base, b1, b0, botCapN, botCapN, botCapN, color, partId, emissive);
    }
  }
}

function addEllipsoid(
  acc: MeshAccumulator,
  center: [number, number, number],
  radii: [number, number, number],
  latSegs: number,
  lonSegs: number,
  color: RGB,
  partId = 0,
  emissive = 0
): void {
  for (let i = 0; i < latSegs; i++) {
    const phi0 = (i / latSegs) * Math.PI - Math.PI / 2;
    const phi1 = ((i + 1) / latSegs) * Math.PI - Math.PI / 2;

    for (let j = 0; j < lonSegs; j++) {
      const th0 = (j / lonSegs) * Math.PI * 2;
      const th1 = ((j + 1) / lonSegs) * Math.PI * 2;

      const vertex = (phi: number, th: number): [[number, number, number], [number, number, number]] => {
        const nx = Math.cos(phi) * Math.cos(th);
        const ny = Math.cos(phi) * Math.sin(th);
        const nz = Math.sin(phi);
        return [
          [center[0] + nx * radii[0], center[1] + ny * radii[1], center[2] + nz * radii[2]],
          normalize3(nx / radii[0], ny / radii[1], nz / radii[2]),
        ];
      };

      const [p00, n00] = vertex(phi0, th0);
      const [p10, n10] = vertex(phi0, th1);
      const [p11, n11] = vertex(phi1, th1);
      const [p01, n01] = vertex(phi1, th0);

      pushTriangle(acc, p00, p10, p11, n00, n10, n11, color, partId, emissive);
      pushTriangle(acc, p00, p11, p01, n00, n11, n01, color, partId, emissive);
    }
  }
}

/**
 * Builds the procedural lightweight retro-futuristic silver robot statue mesh.
 * Normalized vertical height runs from Z = 0 (ground plinth) to ~1.08 (antenna tips).
 * Front of robot faces +Y (MapLibre South, toward camera under default North-up pitch).
 */
export function buildRetroRobotMesh(): {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  meta: Float32Array;
  vertexCount: number;
} {
  const acc: MeshAccumulator = { positions: [], normals: [], colors: [], meta: [] };

  // 1. Circular Architectural Pedestal Base (Z: 0.00 -> 0.09)
  addCylinder(acc, [0, 0, 0.0], [0, 0, 0.055], 0.30, 0.28, 22, PLINTH_SLATE, 0, 0);
  addCylinder(acc, [0, 0, 0.055], [0, 0, 0.088], 0.26, 0.24, 22, COBALT_ACCENT, 0, 0.15);
  addCylinder(acc, [0, 0, 0.088], [0, 0, 0.105], 0.23, 0.22, 22, SILVER_TRIM, 0, 0);

  // 2. Playful Standing Boots & Mechanical Legs (Z: 0.10 -> 0.40)
  addBox(acc, [-0.095, 0.03, 0.135], [0.095, 0.13, 0.06], SILVER_BRIGHT, 0, 0, [0, 0, 0.15]);
  addBox(acc, [0.095, 0.01, 0.135], [0.095, 0.13, 0.06], SILVER_BRIGHT, 0, 0, [0, 0, -0.15]);
  addEllipsoid(acc, [-0.095, 0.07, 0.145], [0.046, 0.045, 0.028], 6, 10, COBALT_ACCENT, 0, 0.1);
  addEllipsoid(acc, [0.095, 0.05, 0.145], [0.046, 0.045, 0.028], 6, 10, COBALT_ACCENT, 0, 0.1);

  // Left & Right Shins, Knees, Thighs
  addCylinder(acc, [-0.095, 0.01, 0.16], [-0.095, 0.01, 0.27], 0.046, 0.048, 12, SILVER_MAIN, 0, 0);
  addCylinder(acc, [0.095, -0.01, 0.16], [0.095, -0.01, 0.27], 0.046, 0.048, 12, SILVER_MAIN, 0, 0);
  addEllipsoid(acc, [-0.095, 0.01, 0.275], [0.052, 0.052, 0.036], 6, 10, JOINT_STEEL, 0, 0);
  addEllipsoid(acc, [0.095, -0.01, 0.275], [0.052, 0.052, 0.036], 6, 10, JOINT_STEEL, 0, 0);
  addCylinder(acc, [-0.095, 0.01, 0.285], [-0.09, 0, 0.39], 0.048, 0.054, 12, SILVER_MAIN, 0, 0);
  addCylinder(acc, [0.095, -0.01, 0.285], [0.09, 0, 0.39], 0.048, 0.054, 12, SILVER_MAIN, 0, 0);

  // 3. Pelvis & Retro Waistband (Z: 0.38 -> 0.45)
  addCylinder(acc, [0, 0, 0.38], [0, 0, 0.44], 0.145, 0.155, 16, JOINT_STEEL, 0, 0, [1.05, 0.85]);
  addCylinder(acc, [0, 0, 0.425], [0, 0, 0.465], 0.162, 0.168, 16, COBALT_ACCENT, 0, 0.12, [1.05, 0.85]);
  addBox(acc, [0, 0.142, 0.445], [0.065, 0.025, 0.038], SILVER_BRIGHT, 0, 0);

  // 4. Retro-Futuristic Rounded Metallic Torso & Chest Core (Z: 0.46 -> 0.72)
  addCylinder(acc, [0, 0, 0.465], [0, 0, 0.60], 0.155, 0.185, 18, SILVER_MAIN, 0, 0, [1.08, 0.86]);
  addCylinder(acc, [0, 0, 0.60], [0, 0, 0.715], 0.185, 0.150, 18, SILVER_BRIGHT, 0, 0, [1.08, 0.86]);
  // Subtle shoulder rib collar & chest plate panel
  addBox(acc, [0, 0.150, 0.59], [0.16, 0.025, 0.12], SILVER_TRIM, 0, 0);
  addEllipsoid(acc, [0, 0.165, 0.60], [0.046, 0.018, 0.046], 6, 12, JOINT_STEEL, 0, 0);
  addEllipsoid(acc, [0, 0.172, 0.60], [0.032, 0.016, 0.032], 6, 12, CORE_GLOW, 0, 0.85);

  // 5. Mechanical Arms & Hands (Playful Welcoming Wave on +X Right Arm, Relaxed Left Arm)
  // Left Arm (-X)
  addEllipsoid(acc, [-0.21, 0, 0.66], [0.052, 0.052, 0.052], 6, 10, JOINT_STEEL, 0, 0);
  addCylinder(acc, [-0.21, 0, 0.66], [-0.27, 0.03, 0.53], 0.036, 0.038, 10, SILVER_MAIN, 0, 0);
  addEllipsoid(acc, [-0.27, 0.03, 0.53], [0.040, 0.040, 0.040], 6, 10, JOINT_STEEL, 0, 0);
  addCylinder(acc, [-0.27, 0.03, 0.53], [-0.26, 0.10, 0.41], 0.036, 0.034, 10, SILVER_BRIGHT, 0, 0);
  addEllipsoid(acc, [-0.26, 0.11, 0.39], [0.044, 0.042, 0.046], 6, 10, COBALT_ACCENT, 0, 0.1);

  // Right Arm (+X, raised welcoming wave!)
  addEllipsoid(acc, [0.21, 0, 0.66], [0.052, 0.052, 0.052], 6, 10, JOINT_STEEL, 0, 0);
  addCylinder(acc, [0.21, 0, 0.66], [0.29, 0.04, 0.72], 0.036, 0.038, 10, SILVER_MAIN, 0, 0);
  addEllipsoid(acc, [0.29, 0.04, 0.72], [0.040, 0.040, 0.040], 6, 10, JOINT_STEEL, 0, 0);
  addCylinder(acc, [0.29, 0.04, 0.72], [0.33, 0.08, 0.86], 0.036, 0.034, 10, SILVER_BRIGHT, 0, 0);
  // Stylized waving hand
  addBox(acc, [0.335, 0.085, 0.89], [0.056, 0.032, 0.068], SILVER_BRIGHT, 0, 0, [0, -0.18, 0.2]);
  addBox(acc, [0.298, 0.095, 0.89], [0.022, 0.024, 0.040], COBALT_ACCENT, 0, 0.1, [0, 0.45, 0.2]);

  // 6. Neck Joint (Z: 0.715 -> 0.76)
  addCylinder(acc, [0, 0, 0.715], [0, 0, 0.76], 0.064, 0.060, 14, JOINT_STEEL, 0, 0);

  // 7. Expressive Animated Head Group (partId = 1, pivot Z = 0.76)
  // Rounded Helmet/Head Shell
  addEllipsoid(acc, [0, 0, 0.865], [0.155, 0.130, 0.115], 10, 18, SILVER_BRIGHT, 1, 0);
  // Side Ear Cups + Bolts
  addCylinder(acc, [-0.15, 0, 0.865], [-0.175, 0, 0.865], 0.048, 0.042, 12, JOINT_STEEL, 1, 0);
  addCylinder(acc, [0.15, 0, 0.865], [0.175, 0, 0.865], 0.048, 0.042, 12, JOINT_STEEL, 1, 0);
  addCylinder(acc, [-0.175, 0, 0.865], [-0.185, 0, 0.865], 0.026, 0.022, 10, COBALT_ACCENT, 1, 0.2);
  addCylinder(acc, [0.175, 0, 0.865], [0.185, 0, 0.865], 0.026, 0.022, 10, COBALT_ACCENT, 1, 0.2);

  // Twin Playful Retro Antennae + Glowing Beacon Orbs
  addCylinder(acc, [-0.065, 0, 0.96], [-0.095, -0.01, 1.055], 0.012, 0.008, 8, SILVER_TRIM, 1, 0);
  addCylinder(acc, [0.065, 0, 0.96], [0.095, -0.01, 1.055], 0.012, 0.008, 8, SILVER_TRIM, 1, 0);
  addEllipsoid(acc, [-0.095, -0.01, 1.068], [0.022, 0.022, 0.022], 6, 10, CORE_GLOW, 1, 0.95);
  addEllipsoid(acc, [0.095, -0.01, 1.068], [0.022, 0.022, 0.022], 6, 10, CORE_GLOW, 1, 0.95);

  // Glossy Dark Face Visor Recessed on Front (+Y)
  addBox(acc, [0, 0.102, 0.868], [0.215, 0.042, 0.120], VISOR_DARK, 1, 0.05);

  // Large Expressive Eyes + Pupils
  addEllipsoid(acc, [-0.055, 0.122, 0.888], [0.036, 0.014, 0.036], 8, 12, EYE_GLOW, 1, 0.92);
  addEllipsoid(acc, [0.055, 0.122, 0.888], [0.036, 0.014, 0.036], 8, 12, EYE_GLOW, 1, 0.92);
  addEllipsoid(acc, [-0.052, 0.132, 0.888], [0.015, 0.009, 0.018], 6, 10, EYE_PUPIL, 1, 0);
  addEllipsoid(acc, [0.052, 0.132, 0.888], [0.015, 0.009, 0.018], 6, 10, EYE_PUPIL, 1, 0);

  // Friendly Curved Luminous Smile Arc (7 curved segments across visor bottom)
  const smileSegments = 7;
  for (let s = 0; s < smileSegments; s++) {
    const t = (s / (smileSegments - 1)) * 2 - 1; // -1 to +1
    const sx = t * 0.054;
    const sz = 0.822 + t * t * 0.016;
    const rotY = -t * 0.45;
    addBox(acc, [sx, 0.124, sz], [0.022, 0.012, 0.012], SMILE_GLOW, 1, 0.9, [0, rotY, 0]);
  }

  return {
    positions: new Float32Array(acc.positions),
    normals: new Float32Array(acc.normals),
    colors: new Float32Array(acc.colors),
    meta: new Float32Array(acc.meta),
    vertexCount: acc.positions.length / 3,
  };
}

function multiplyMat4(a: ArrayLike<number>, b: ArrayLike<number>): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('RoboPark 3D shader error:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

/**
 * Creates a lightweight MapLibre GL 3D WebGL CustomLayerInterface rendering the
 * Robo Park LPU retro-futuristic silver robot statue directly at its geographic coordinates.
 */
export function createRoboPark3DLayer(
  mapInstance: MapLibreMap,
  coords: Coordinates
): CustomLayerInterface {
  const merc = MercatorCoordinate.fromLngLat([coords.lng, coords.lat], 0);
  const meterScale = merc.meterInMercatorCoordinateUnits();
  // Face South-Southwest (-0.28 rad) so the statue greets the default angled 3D view
  const facingRadians = -0.28;

  let program: WebGLProgram | null = null;
  let posBuffer: WebGLBuffer | null = null;
  let normBuffer: WebGLBuffer | null = null;
  let colorBuffer: WebGLBuffer | null = null;
  let metaBuffer: WebGLBuffer | null = null;
  let vertexCount = 0;

  let aPosLoc = -1;
  let aNormalLoc = -1;
  let aColorLoc = -1;
  let aMetaLoc = -1;
  let uMatrixLoc: WebGLUniformLocation | null = null;
  let uHeadAngleLoc: WebGLUniformLocation | null = null;
  let uPulseLoc: WebGLUniformLocation | null = null;

  const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let repaintTimer: ReturnType<typeof setTimeout> | null = null;
  let isRemoved = false;

  return {
    id: ROBO_PARK_3D_LAYER_ID,
    type: 'custom',
    renderingMode: '3d',

    onAdd(_map: MapLibreMap, gl: WebGL2RenderingContext) {
      isRemoved = false;
      if (gl.isContextLost()) return;
      const vsSource = `
        uniform mat4 u_matrix;
        uniform float u_headAngle;
        attribute vec3 a_pos;
        attribute vec3 a_normal;
        attribute vec3 a_color;
        attribute vec2 a_meta;
        varying vec3 v_normal;
        varying vec3 v_color;
        varying float v_emissive;

        void main() {
          vec3 p = a_pos;
          vec3 n = a_normal;

          if (a_meta.x > 0.5) {
            float c = cos(u_headAngle);
            float s = sin(u_headAngle);
            p = vec3(p.x * c - p.y * s, p.x * s + p.y * c, p.z);
            n = vec3(n.x * c - n.y * s, n.x * s + n.y * c, n.z);
          }

          v_normal = normalize(n);
          v_color = a_color;
          v_emissive = a_meta.y;
          gl_Position = u_matrix * vec4(p, 1.0);
        }
      `;

      const fsSource = `
        precision mediump float;
        uniform float u_pulse;
        varying vec3 v_normal;
        varying vec3 v_color;
        varying float v_emissive;

        void main() {
          vec3 n = normalize(v_normal);
          vec3 keyLight = normalize(vec3(0.45, 0.65, 0.85));
          vec3 rimLight = normalize(vec3(-0.6, -0.35, 0.55));
          vec3 viewDir = normalize(vec3(0.0, 0.75, 0.65));

          float diff = max(dot(n, keyLight), 0.0);
          float rim = max(dot(n, rimLight), 0.0) * 0.28;
          vec3 halfVec = normalize(keyLight + viewDir);
          float spec = pow(max(dot(n, halfVec), 0.0), 28.0) * 0.45;
          float hemi = 0.42 + 0.18 * n.z;

          vec3 lit = v_color * (hemi + 0.68 * diff + rim) + vec3(0.95, 0.98, 1.0) * spec;
          vec3 emissiveColor = v_color * (v_emissive * u_pulse);
          vec3 finalColor = mix(lit, max(lit, emissiveColor), v_emissive);
          gl_FragColor = vec4(clamp(finalColor, 0.0, 1.0), 1.0);
        }
      `;

      const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
      const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
      if (!vs || !fs) return;

      const prog = gl.createProgram();
      if (!prog) return;
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);

      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        console.warn('RoboPark 3D program link error:', gl.getProgramInfoLog(prog));
        gl.deleteProgram(prog);
        return;
      }

      program = prog;
      aPosLoc = gl.getAttribLocation(prog, 'a_pos');
      aNormalLoc = gl.getAttribLocation(prog, 'a_normal');
      aColorLoc = gl.getAttribLocation(prog, 'a_color');
      aMetaLoc = gl.getAttribLocation(prog, 'a_meta');
      uMatrixLoc = gl.getUniformLocation(prog, 'u_matrix');
      uHeadAngleLoc = gl.getUniformLocation(prog, 'u_headAngle');
      uPulseLoc = gl.getUniformLocation(prog, 'u_pulse');

      const mesh = buildRetroRobotMesh();
      vertexCount = mesh.vertexCount;

      posBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);

      normBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.normals, gl.STATIC_DRAW);

      colorBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.colors, gl.STATIC_DRAW);

      metaBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, metaBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, mesh.meta, gl.STATIC_DRAW);
    },

    render(gl: WebGL2RenderingContext, options: CustomRenderMethodInput) {
      if (isRemoved || !program || vertexCount === 0 || !uMatrixLoc || gl.isContextLost()) return;

      const zoom = mapInstance.getZoom();
      // Zoom-responsive sculptural height (10m..26m) stays clear of nearby roads (30m away)
      const zoomFactor = Math.max(-0.3, Math.min(1.15, 16.8 - zoom));
      const statueHeightMeters = Math.max(9.5, Math.min(26, 13.5 * Math.pow(2, zoomFactor * 0.72)));
      const s = statueHeightMeters * meterScale;

      const cosZ = Math.cos(facingRadians);
      const sinZ = Math.sin(facingRadians);

      // Column-major local-to-Mercator matrix: translate(merc.x, merc.y, merc.z) * rotateZ(facing) * scale(s)
      const modelMatrix = new Float32Array([
        s * cosZ, s * sinZ, 0, 0,
        -s * sinZ, s * cosZ, 0, 0,
        0, 0, s, 0,
        merc.x, merc.y, merc.z || 0, 1,
      ]);

      const mvp = multiplyMat4(options.defaultProjectionData.mainMatrix, modelMatrix);

      const elapsedSec = prefersReducedMotion
        ? 0
        : ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startTime) * 0.001;
      const headAngle = prefersReducedMotion ? 0 : Math.sin(elapsedSec * 1.15) * 0.16;
      const pulse = prefersReducedMotion ? 1.0 : 0.88 + 0.12 * Math.sin(elapsedSec * 2.4);

      gl.useProgram(program);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);

      gl.uniformMatrix4fv(uMatrixLoc, false, mvp);
      if (uHeadAngleLoc) gl.uniform1f(uHeadAngleLoc, headAngle);
      if (uPulseLoc) gl.uniform1f(uPulseLoc, pulse);

      if (aPosLoc >= 0 && posBuffer) {
        gl.bindBuffer(gl.ARRAY_BUFFER, posBuffer);
        gl.enableVertexAttribArray(aPosLoc);
        gl.vertexAttribPointer(aPosLoc, 3, gl.FLOAT, false, 0, 0);
      }
      if (aNormalLoc >= 0 && normBuffer) {
        gl.bindBuffer(gl.ARRAY_BUFFER, normBuffer);
        gl.enableVertexAttribArray(aNormalLoc);
        gl.vertexAttribPointer(aNormalLoc, 3, gl.FLOAT, false, 0, 0);
      }
      if (aColorLoc >= 0 && colorBuffer) {
        gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
        gl.enableVertexAttribArray(aColorLoc);
        gl.vertexAttribPointer(aColorLoc, 3, gl.FLOAT, false, 0, 0);
      }
      if (aMetaLoc >= 0 && metaBuffer) {
        gl.bindBuffer(gl.ARRAY_BUFFER, metaBuffer);
        gl.enableVertexAttribArray(aMetaLoc);
        gl.vertexAttribPointer(aMetaLoc, 2, gl.FLOAT, false, 0, 0);
      }

      gl.drawArrays(gl.TRIANGLES, 0, vertexCount);

      if (aPosLoc >= 0) gl.disableVertexAttribArray(aPosLoc);
      if (aNormalLoc >= 0) gl.disableVertexAttribArray(aNormalLoc);
      if (aColorLoc >= 0) gl.disableVertexAttribArray(aColorLoc);
      if (aMetaLoc >= 0) gl.disableVertexAttribArray(aMetaLoc);

      // Gently animate head turn & eye light only when statue is inside current viewport,
      // throttled cleanly to prevent mobile GPU/battery saturation during static viewing.
      if (!prefersReducedMotion && !isRemoved && zoom >= 14) {
        const bounds = mapInstance.getBounds();
        if (bounds && bounds.contains([coords.lng, coords.lat]) && repaintTimer === null) {
          const intervalMs = zoom >= 17 ? 30 : 60;
          repaintTimer = setTimeout(() => {
            repaintTimer = null;
            if (!isRemoved) {
              try {
                mapInstance.triggerRepaint();
              } catch {
                // Map removed while timer pending
              }
            }
          }, intervalMs);
        }
      }
    },

    onRemove(_map: MapLibreMap, gl: WebGL2RenderingContext) {
      isRemoved = true;
      if (repaintTimer !== null) {
        clearTimeout(repaintTimer);
        repaintTimer = null;
      }
      if (!gl.isContextLost()) {
        if (posBuffer) gl.deleteBuffer(posBuffer);
        if (normBuffer) gl.deleteBuffer(normBuffer);
        if (colorBuffer) gl.deleteBuffer(colorBuffer);
        if (metaBuffer) gl.deleteBuffer(metaBuffer);
        if (program) gl.deleteProgram(program);
      }
      posBuffer = null;
      normBuffer = null;
      colorBuffer = null;
      metaBuffer = null;
      program = null;
    },
  };
}
