/**
 * Reusable 360-degree virtual tour panorama registry for LPU Smart Campus Navigator.
 *
 * Registry policy:
 * - Key entries strictly by existing canonical location IDs (never rename or merge IDs).
 * - Never reuse the Main Gate URL for another campus location.
 * - Never fabricate panorama URLs, scene IDs, or images for unverified locations.
 * - Only locations with a `verified` status and permitted media source expose 360° View.
 * - Never claim official embed permission unless verified (`hasVerifiedPermission: true`).
 */

export type PanoramaStatus = 'verified' | 'pending' | 'broken' | 'disabled';

export type PanoramaRenderType = 'iframe' | 'equirectangular';

export type PanoramaPermissionLevel =
  | 'verified_permission'
  | 'university_owned'
  | 'public_embed_unconfirmed';

export interface PanoramaSceneSpec {
  sceneId: string;
  sceneLabel: string;
  renderType: PanoramaRenderType;
  mediaUrl: string;
  providerUrl?: string;
  attribution: string;
  status: PanoramaStatus;
  permissionLevel: PanoramaPermissionLevel;
  hasVerifiedPermission: boolean;
  allowsPublicFraming?: boolean;
  supportsDrag: boolean;
  supportsZoom: boolean;
  initialYaw?: number;
  initialPitch?: number;
  accessNotes: string;
  verifiedDate?: string;
}

export interface CampusPanoramaEntry {
  locationId: string;
  title: string;
  providerName: string;
  status: PanoramaStatus;
  scenes: PanoramaSceneSpec[];
  notes?: string;
}

export interface VerifiedCampusPanorama {
  locationId: string;
  title: string;
  providerName: string;
  scenes: PanoramaSceneSpec[];
  activeScene: PanoramaSceneSpec;
  sceneLabel: string;
  renderType: PanoramaRenderType;
  embedMethod: 'public-iframe' | 'authorized-iframe' | 'equirectangular-image';
  embedUrl: string;
  providerUrl: string;
  attribution: string;
  permissionLevel: PanoramaPermissionLevel;
  hasVerifiedPermission: boolean;
  isVerifiedAvailable: boolean;
  supportsDrag: boolean;
  supportsZoom: boolean;
  accessNotes: string;
  verifiedDate: string;
}

export type CampusPanoramaSpec = VerifiedCampusPanorama;

export const MAIN_GATE_TOUR_URL = 'https://iviewd.com/lpu2/';

function createPendingPanoramaSlot(
  locationId: string,
  title: string,
  notes: string
): CampusPanoramaEntry {
  return {
    locationId,
    title: `${title} — 360° Virtual Tour`,
    providerName: 'Pending Content Verification',
    status: 'pending',
    scenes: [],
    notes,
  };
}

/**
 * Authoritative campus 360° panorama registry indexed by existing canonical location IDs.
 * Only locations with verified, non-empty, permitted scenes activate in UI.
 */
export const CAMPUS_PANORAMA_REGISTRY: CampusPanoramaEntry[] = [
  {
    locationId: 'lpu-main-gate',
    title: 'LPU Main Gate — 360° Aerial Virtual Tour',
    providerName: 'iviewd / Golden Globe Technologies',
    status: 'verified',
    scenes: [
      {
        sceneId: 'lpu-main-gate-aerial-entrance',
        sceneLabel: 'Aerial View Main Entrance (Entrance Gate-1 & Gate-2)',
        renderType: 'iframe',
        mediaUrl: MAIN_GATE_TOUR_URL,
        providerUrl: MAIN_GATE_TOUR_URL,
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Loaded from public Krpano viewer URL (iviewd.com/lpu2/), which renders Aerial View Main Entrance without X-Frame-Options/CSP frame-ancestors blocks. Formal written embed authorization is not stored in this repository; rights remain with LPU / iviewd.',
        verifiedDate: '2026-12-28',
      },
    ],
  },

  {
    locationId: 'central-library',
    title: 'Central Library — 360° Virtual Tour',
    providerName: 'iviewd / Golden Globe Technologies',
    status: 'verified',
    scenes: [
      {
        sceneId: 'central-library-scene',
        sceneLabel: 'Central Library',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_library',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_library',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified direct Krpano scene link (?startscene=scene_library) opening Central Library in LPU official tour host (iviewd.com/lpu2/). No X-Frame-Options/CSP block; formal written embed authorization not yet verified in repo.',
        verifiedDate: '2026-12-28',
      },
    ],
  },
  {
    locationId: 'campus-sports-complex',
    title: 'Sports Complex — 360° Indoor Swimming Pool',
    providerName: 'iviewd / Golden Globe Technologies',
    status: 'verified',
    scenes: [
      {
        sceneId: 'sports-complex-indoor-swimming-pool',
        sceneLabel: 'Indoor Swimming Pool (Sports Complex)',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_swimming_pool',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_swimming_pool',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified direct Krpano scene link (?startscene=scene_swimming_pool) opening the Indoor Swimming Pool scene inside LPU Sports Complex (iviewd.com/lpu2/). Main indoor stadium scene ID remains encrypted in tour.xml; formal written embed authorization not yet verified in repo.',
        verifiedDate: '2026-12-28',
      },
    ],
  },
  {
    locationId: 'unipolis',
    title: 'Baldev Raj Mittal Unipolis — 360° Virtual Tour',
    providerName: 'iviewd / Golden Globe Technologies',
    status: 'verified',
    scenes: [
      {
        sceneId: 'scene_open_audi',
        sceneLabel: 'Baldev Raj Mittal Unipolis (Open-Span Auditorium Dome)',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_open_audi',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_open_audi',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified direct Krpano scene link (?startscene=scene_open_audi) mapped via public Open_Audi.tiles thumbnail and runtime check in LPU official tour host (iviewd.com/lpu2/). No X-Frame-Options/CSP block; formal written embed authorization not yet verified in repo.',
        verifiedDate: '2026-12-28',
      },
    ],
  },

  // --- Prepared canonical campus location slots (no unverified/invented URLs) ---
  createPendingPanoramaSlot(
    'campus-block-26',
    'Block 26',
    'Canonical Block 26 slot awaiting verified scene URL or owned 360° panorama asset.'
  ),
  createPendingPanoramaSlot(
    'unimall',
    'UniMall',
    'Canonical UniMall slot awaiting verified UniMall scene URL or owned 360° panorama asset.'
  ),
  createPendingPanoramaSlot(
    'uni-health-center',
    'Uni Health Center',
    'Canonical Uni Health Center slot awaiting verified medical center 360° panorama asset.'
  ),
  createPendingPanoramaSlot(
    'unihospital',
    'UniHospital & Campus Health Clinic',
    'Canonical UniHospital slot preserved separately awaiting verified 360° panorama asset.'
  ),
  // Hostels (canonical approved IDs; generic Apartment Room scene is never mapped to specific hostels)
  createPendingPanoramaSlot('bh1', 'BH1', 'Awaiting verified hostel 360° panorama asset.'),
  createPendingPanoramaSlot('bh5', 'BH5', 'Awaiting verified hostel 360° panorama asset.'),
  createPendingPanoramaSlot('bh6', 'BH6', 'Awaiting verified hostel 360° panorama asset.'),
  createPendingPanoramaSlot('bh11', 'BH11', 'Awaiting verified hostel 360° panorama asset.'),
  createPendingPanoramaSlot('bh12', 'BH12', 'Awaiting verified hostel 360° panorama asset.'),
  createPendingPanoramaSlot('bh13', 'BH13', 'Awaiting verified hostel 360° panorama asset.'),
  createPendingPanoramaSlot('gh7', 'GH7', 'Awaiting verified hostel 360° panorama asset.'),
  // Other key campus buildings & hubs
  createPendingPanoramaSlot(
    'admission-block',
    'Admission Block',
    'Awaiting verified Admission Block 360° panorama asset.'
  ),
  createPendingPanoramaSlot(
    'campus-food-court',
    'Food Court',
    'Awaiting verified Food Court 360° panorama asset.'
  ),
  createPendingPanoramaSlot(
    'robo-park',
    'Robo Park LPU',
    'Awaiting verified Robo Park 360° panorama asset.'
  ),
  createPendingPanoramaSlot(
    'baldevraj-mittal-auditorium',
    'Baldev Raj Mittal Auditorium',
    'Awaiting verified Auditorium 360° panorama asset.'
  ),
  createPendingPanoramaSlot('block-25', 'Block 25', 'Awaiting verified Block 25 360° asset.'),
  createPendingPanoramaSlot('campus-block-27', 'Block 27', 'Awaiting verified Block 27 360° asset.'),
  createPendingPanoramaSlot('block-28', 'Block 28', 'Awaiting verified Block 28 360° asset.'),
  createPendingPanoramaSlot('block-29', 'Block 29', 'Awaiting verified Block 29 360° asset.'),
  createPendingPanoramaSlot('campus-block-41', 'Block 41', 'Awaiting verified Block 41 360° asset.'),
  createPendingPanoramaSlot('campus-block-42', 'Block 42', 'Awaiting verified Block 42 360° asset.'),
  createPendingPanoramaSlot('campus-block-43', 'Block 43', 'Awaiting verified Block 43 360° asset.'),
  createPendingPanoramaSlot('campus-block-44', 'Block 44', 'Awaiting verified Block 44 360° asset.'),
  createPendingPanoramaSlot('block-55', 'Block 55', 'Awaiting verified Block 55 360° asset.'),
  createPendingPanoramaSlot('block-56', 'Block 56', 'Awaiting verified Block 56 360° asset.'),
  createPendingPanoramaSlot('block-57', 'Block 57', 'Awaiting verified Block 57 360° asset.'),
];

export const CAMPUS_PANORAMAS: CampusPanoramaEntry[] = CAMPUS_PANORAMA_REGISTRY;

/**
 * Legacy or typo POI ID aliases mapped strictly to their canonical POI ID
 * so both canonical and aliased selections resolve to the same 360° panorama.
 */
export const PANORAMA_LOCATION_ALIASES: Record<string, string> = {
  unipolish: 'unipolis',
};

export function resolveCanonicalPanoramaLocationId(
  locationId: string | undefined | null
): string | null {
  if (!locationId) return null;
  const trimmed = locationId.trim();
  if (!trimmed) return null;
  return PANORAMA_LOCATION_ALIASES[trimmed] || PANORAMA_LOCATION_ALIASES[trimmed.toLowerCase()] || trimmed;
}

function buildEntryIndex(
  registry: CampusPanoramaEntry[]
): Map<string, CampusPanoramaEntry> {
  return new Map<string, CampusPanoramaEntry>(
    registry.map((entry) => [entry.locationId, entry])
  );
}

const DEFAULT_PANORAMA_BY_LOCATION_ID = buildEntryIndex(CAMPUS_PANORAMA_REGISTRY);

/**
 * Validates that media URLs are strictly safe for their render mode.
 * - iframes require explicit https:// origin URLs.
 * - equirectangular assets accept https:// URLs or safe site-relative / paths.
 */
export function isSafePanoramaUrl(
  mediaUrl: string | undefined | null,
  renderType: PanoramaRenderType
): boolean {
  if (!mediaUrl || typeof mediaUrl !== 'string') return false;
  const trimmed = mediaUrl.trim();
  if (!trimmed || /[\s\0<>]/.test(trimmed)) return false;

  if (renderType === 'equirectangular' && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return !trimmed.toLowerCase().includes('javascript:');
  }

  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function isPanoramaSceneUsable(
  entryStatus: PanoramaStatus,
  scene: PanoramaSceneSpec | undefined | null,
  locationId?: string
): boolean {
  if (!scene || entryStatus !== 'verified' || scene.status !== 'verified') {
    return false;
  }
  if (!isSafePanoramaUrl(scene.mediaUrl, scene.renderType)) {
    return false;
  }
  // Enforce invariant: never reuse the Main Gate iViewD landing URL for another location ID
  if (
    locationId &&
    locationId !== 'lpu-main-gate' &&
    scene.mediaUrl.trim().replace(/\/+$/, '') === MAIN_GATE_TOUR_URL.replace(/\/+$/, '')
  ) {
    return false;
  }

  if (scene.permissionLevel === 'verified_permission' || scene.permissionLevel === 'university_owned') {
    return scene.hasVerifiedPermission;
  }

  if (scene.permissionLevel === 'public_embed_unconfirmed') {
    return scene.renderType === 'iframe' && Boolean(scene.allowsPublicFraming);
  }

  return false;
}

export function getPanoramaRegistryEntry(
  locationId: string | undefined | null,
  registry: CampusPanoramaEntry[] = CAMPUS_PANORAMA_REGISTRY
): CampusPanoramaEntry | null {
  const canonicalId = resolveCanonicalPanoramaLocationId(locationId);
  if (!canonicalId) return null;
  if (registry === CAMPUS_PANORAMA_REGISTRY) {
    return DEFAULT_PANORAMA_BY_LOCATION_ID.get(canonicalId) || null;
  }
  return buildEntryIndex(registry).get(canonicalId) || null;
}

function resolveEmbedMethod(
  scene: PanoramaSceneSpec
): VerifiedCampusPanorama['embedMethod'] {
  if (scene.renderType === 'equirectangular') {
    return 'equirectangular-image';
  }
  return scene.hasVerifiedPermission ? 'authorized-iframe' : 'public-iframe';
}

/**
 * Returns a verified, usable 360° panorama specification for an exact canonical location ID,
 * or null when no verified and permitted panorama is currently available.
 */
export function getVerifiedPanoramaForLocation(
  locationId: string | undefined | null,
  registry: CampusPanoramaEntry[] = CAMPUS_PANORAMA_REGISTRY,
  preferredSceneId?: string
): VerifiedCampusPanorama | null {
  const canonicalId = resolveCanonicalPanoramaLocationId(locationId);
  if (!canonicalId) return null;
  const entry = getPanoramaRegistryEntry(canonicalId, registry);
  if (!entry || entry.status !== 'verified') {
    return null;
  }

  const usableScenes = entry.scenes.filter((scene) =>
    isPanoramaSceneUsable(entry.status, scene, entry.locationId)
  );
  if (usableScenes.length === 0) {
    return null;
  }

  const activeScene =
    (preferredSceneId && usableScenes.find((s) => s.sceneId === preferredSceneId)) ||
    usableScenes[0];

  const resolvedProviderUrl =
    activeScene.providerUrl && isSafePanoramaUrl(activeScene.providerUrl, 'iframe')
      ? activeScene.providerUrl
      : activeScene.renderType === 'iframe'
      ? activeScene.mediaUrl
      : '';

  return {
    locationId: entry.locationId,
    title: entry.title,
    providerName: entry.providerName,
    scenes: usableScenes,
    activeScene,
    sceneLabel: activeScene.sceneLabel,
    renderType: activeScene.renderType,
    embedMethod: resolveEmbedMethod(activeScene),
    embedUrl: activeScene.mediaUrl,
    providerUrl: resolvedProviderUrl,
    attribution: activeScene.attribution,
    permissionLevel: activeScene.permissionLevel,
    hasVerifiedPermission: activeScene.hasVerifiedPermission,
    isVerifiedAvailable: true,
    supportsDrag: activeScene.supportsDrag,
    supportsZoom: activeScene.supportsZoom,
    accessNotes: activeScene.accessNotes,
    verifiedDate: activeScene.verifiedDate || '',
  };
}

export function resolvePanoramaPermissionLabel(spec: VerifiedCampusPanorama): {
  label: string;
  isVerifiedPermission: boolean;
  tone: 'emerald' | 'blue' | 'slate';
} {
  if (spec.hasVerifiedPermission && spec.permissionLevel === 'verified_permission') {
    return {
      label: 'Authorized Tour',
      isVerifiedPermission: true,
      tone: 'emerald',
    };
  }
  if (spec.hasVerifiedPermission && spec.permissionLevel === 'university_owned') {
    return {
      label: 'University Media',
      isVerifiedPermission: true,
      tone: 'blue',
    };
  }
  return {
    label: 'Public Web Tour',
    isVerifiedPermission: false,
    tone: 'slate',
  };
}

export function getPanoramaAvailabilityStatus(
  locationId: string | undefined | null,
  registry: CampusPanoramaEntry[] = CAMPUS_PANORAMA_REGISTRY
): {
  available: boolean;
  status: PanoramaStatus | 'unmapped';
  spec: VerifiedCampusPanorama | null;
  entry: CampusPanoramaEntry | null;
  message: string;
} {
  const entry = getPanoramaRegistryEntry(locationId, registry);
  const spec = getVerifiedPanoramaForLocation(locationId, registry);

  if (spec && entry) {
    return {
      available: true,
      status: 'verified',
      spec,
      entry,
      message: `Interactive 360° tour available (${spec.sceneLabel}).`,
    };
  }

  if (entry) {
    const status = entry.status === 'verified' ? 'pending' : entry.status;
    const messageByStatus: Record<Exclude<PanoramaStatus, 'verified'>, string> = {
      pending: '360° Virtual Tour: Not yet available (verified imagery & permission pending).',
      broken: '360° Virtual Tour: Temporarily unavailable while panorama source is repaired.',
      disabled: '360° Virtual Tour: Currently disabled for this location.',
    };
    return {
      available: false,
      status,
      spec: null,
      entry,
      message: messageByStatus[status],
    };
  }

  return {
    available: false,
    status: 'unmapped',
    spec: null,
    entry: null,
    message: '360° Virtual Tour: Not yet available for this location.',
  };
}
