/**
 * Verified 360-degree virtual tour panorama registry for LPU Smart Campus Navigator.
 *
 * Prototype policy:
 * - Only map campus locations that have verified, directly viewable 360° content
 *   from a permitted source.
 * - Never fabricate panorama URLs, bypass encrypted assets, or show fake 360° views.
 * - Locations not present in this registry are explicitly reported as not yet
 *   having a 360° tour in PlaceDetailsSheet.
 */

export interface CampusPanoramaSpec {
  locationId: string;
  title: string;
  sceneLabel: string;
  embedUrl: string;
  providerName: string;
  providerUrl: string;
  attribution: string;
  embedMethod: 'official-iframe';
  isVerifiedAvailable: boolean;
  supportsDrag: boolean;
  supportsZoom: boolean;
  accessNotes: string;
  verifiedDate: string;
}

export const CAMPUS_PANORAMAS: CampusPanoramaSpec[] = [
  {
    locationId: 'lpu-main-gate',
    title: 'LPU Main Gate — 360° Aerial Virtual Tour',
    sceneLabel: 'Aerial View Main Entrance (Entrance Gate-1 & Gate-2)',
    embedUrl: 'https://iviewd.com/lpu2/',
    providerName: 'iviewd / Golden Globe Technologies',
    providerUrl: 'https://iviewd.com/lpu2/',
    attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
    embedMethod: 'official-iframe',
    isVerifiedAvailable: true,
    supportsDrag: true,
    supportsZoom: true,
    accessNotes:
      'Loaded via the official public Krpano HTML5 viewer URL (iviewd.com/lpu2/). Host currently permits iframe embedding (no X-Frame-Options/CSP frame-ancestors block), opens directly to Aerial View Main Entrance showing Entrance Gate-1 & Gate-2, and remains subject to LPU / iviewd content rights.',
    verifiedDate: '2026-12-28',
  },
];

const PANORAMA_BY_LOCATION_ID = new Map<string, CampusPanoramaSpec>(
  CAMPUS_PANORAMAS.map((entry) => [entry.locationId, entry])
);

/**
 * Validates that an embed URL uses an explicit HTTPS origin before mounting an iframe.
 */
function isSafeHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Returns a verified, usable 360° panorama specification for a campus location ID,
 * or null when no verified panorama is currently available for that location.
 */
export function getVerifiedPanoramaForLocation(
  locationId: string | undefined | null
): CampusPanoramaSpec | null {
  if (!locationId) return null;
  const spec = PANORAMA_BY_LOCATION_ID.get(locationId);
  if (!spec || !spec.isVerifiedAvailable || !isSafeHttpsUrl(spec.embedUrl)) {
    return null;
  }
  return spec;
}

export function getPanoramaAvailabilityStatus(locationId: string | undefined | null): {
  available: boolean;
  spec: CampusPanoramaSpec | null;
  message: string;
} {
  const spec = getVerifiedPanoramaForLocation(locationId);
  if (spec) {
    return {
      available: true,
      spec,
      message: `Interactive 360° tour available (${spec.sceneLabel}).`,
    };
  }
  return {
    available: false,
    spec: null,
    message:
      'A verified 360° virtual tour is not yet available for this campus location.',
  };
}
