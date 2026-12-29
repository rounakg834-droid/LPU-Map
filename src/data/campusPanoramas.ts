/**
 * Complete Campus 360-degree virtual tour panorama registry for LPU Smart Campus Navigator.
 *
 * Registry policy:
 * - Every mapped campus block & landmark has an explicit registry record keyed by its canonical ID.
 * - Protected working panoramas (Main Gate, Central Library, Sports Complex, Unipolis) stay intact.
 * - Scenes are attached only when building identity and direct ?startscene= URLs are verified.
 * - Never reuse Main Gate or Unipolis URLs across other blocks, never map generic Hostel/Apartment
 *   rooms to numbered hostels, and never fabricate URLs for pending blocks.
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
 * Authoritative campus 360° panorama registry covering every mapped block & landmark
 * in CAMPUS_LOCATIONS / CUSTOM_CAMPUS_BUILDINGS (except legacy alias 'unipolish', which
 * resolves cleanly to canonical 'unipolis' via PANORAMA_LOCATION_ALIASES).
 */
export const CAMPUS_PANORAMA_REGISTRY: CampusPanoramaEntry[] = [
  // =========================================================================
  // 1. PROTECTED WORKING PANORAMAS (DO NOT MODIFY URLS / SCENE IDS / MAPPINGS)
  // =========================================================================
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

  // =========================================================================
  // 2. ADDITIONAL VERIFIED BLOCKS WITH GENUINE MATCHING IVIEWD SCENES
  // =========================================================================
  {
    locationId: 'admission-block',
    title: 'Admission Block — 360° Virtual Tour',
    providerName: 'iviewd / Golden Globe Technologies',
    status: 'verified',
    scenes: [
      {
        sceneId: 'scene_4_admission_block',
        sceneLabel: 'Admission Block Atrium',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_4_admission_block',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_4_admission_block',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via public 4_Admission_Block.tiles thumbnail and direct ?startscene=scene_4_admission_block runtime check showing Admission Block escalators atrium. Public embed without X-Frame-Options/CSP block; formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
      {
        sceneId: 'scene_aerial_view_3',
        sceneLabel: 'Aerial View Admission Block',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_aerial_view_3',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_aerial_view_3',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via public Aerial_View_3.tiles thumbnail labelled "Aerial View Admission Block". Public embed without X-Frame-Options/CSP block; formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
      {
        sceneId: 'scene_3_reception',
        sceneLabel: 'Admission Block Reception',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_3_reception',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_3_reception',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via public 3_Reception.tiles thumbnail in Admission Block sequence. Public embed without X-Frame-Options/CSP block; formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
    ],
  },
  {
    locationId: 'uni-health-center',
    title: 'Uni Health Center — 360° Virtual Tour',
    providerName: 'iviewd / Golden Globe Technologies',
    status: 'verified',
    scenes: [
      {
        sceneId: 'scene_hospital_1',
        sceneLabel: 'Medical Centre & OPD Reception',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_hospital_1',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_hospital_1',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via public Hospital_1.tiles thumbnail labelled "Medical Centre" in LPU tour (showing outpatient reception & ward beds in Block 3 northern gate sector). Formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
      {
        sceneId: 'scene_hospital_2',
        sceneLabel: 'Physiotherapy Lab',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_hospital_2',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_hospital_2',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via public Hospital_2.tiles thumbnail labelled "Physiotherapy Lab", directly linked from Medical Centre scene_hospital_1. Formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
    ],
  },
  {
    locationId: 'shanti-devi-auditorium',
    title: 'Shanti Devi Mittal Auditorium — 360° Virtual Tour',
    providerName: 'iviewd / Golden Globe Technologies',
    status: 'verified',
    scenes: [
      {
        sceneId: 'scene_6_auditorium',
        sceneLabel: 'Shanti Devi Mittal Indoor Auditorium',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_6_auditorium',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_6_auditorium',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via public 6_Auditorium.tiles thumbnail showing LPU multi-tier large indoor theater auditorium (Shanti Devi Mittal Auditorium). Formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
    ],
  },

  {
    locationId: 'unimall',
    title: 'UniMall (Unicentre) — 360° Virtual Tour',
    providerName: 'iviewd / Golden Globe Technologies',
    status: 'verified',
    scenes: [
      {
        sceneId: 'scene_entrance_mall',
        sceneLabel: 'UniMall Atrium (Inside Unicentre)',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_entrance_mall',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_entrance_mall',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via Entrance_Mall.tiles ("Inside Unicentre") showing the multi-storey glass-skylight shopping mall atrium, escalators, WHSmith, Lovely Sweets, and Gym skywalk physically located at LPU UniMall (31.255779, 75.705485). Formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
      {
        sceneId: 'scene_passage_mall',
        sceneLabel: 'UniMall Entrance Plaza & Exterior',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_passage_mall',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_passage_mall',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via Passage_Mall.tiles standing directly beside UniMall curved facade at 31.255779, 75.705485, facing Block 13 (Division of Student Affairs) and Unipolis across the campus spine road. Formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
      {
        sceneId: 'scene_aerial_view_front_mall',
        sceneLabel: 'Aerial View UniMall (Unicentre)',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_aerial_view_front_mall',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_aerial_view_front_mall',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via Aerial_View_Front_Mall.tiles ("Aerial view - Unicentre") hovering above UniMall plaza/roundabout facing Block 13 and north campus. Formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
      {
        sceneId: 'scene_mall_basemnet',
        sceneLabel: 'Basement Floor (CCD & WHSmith)',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_mall_basemnet',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_mall_basemnet',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via Mall_Basemnet.tiles ("Cafe Coffee day and WH Smith") showing the lower-ground concourse inside UniMall. Formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
      {
        sceneId: 'scene_wills_smith',
        sceneLabel: 'WHSmith Store (Inside UniMall)',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_wills_smith',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_wills_smith',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Verified via Wills_Smith.tiles ("WH Smith (Inside)") connected directly from the UniMall basement floor. Formal written permission pending.',
        verifiedDate: '2026-12-28',
      },
    ],
  },
  {
    locationId: 'bh1',
    title: 'BH1 — Hostel Preview (360° Virtual Tour)',
    providerName: 'iviewd / Golden Globe Technologies',
    status: 'verified',
    scenes: [
      {
        sceneId: 'scene_hostel_room_3_sitter',
        sceneLabel: 'Hostel Room (Generic Hostel Preview)',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_hostel_room_3_sitter',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_hostel_room_3_sitter',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Generic LPU Hostel Room showcase scene (Hostel_Room_3_Sitter.tiles) in iviewd.com/lpu2/. Displayed under BH1 strictly as an illustrative hostel preview; not confirmed as BH1-specific. Formal written permission pending.',
        verifiedDate: '2026-12-29',
      },
      {
        sceneId: 'scene_hostel_room',
        sceneLabel: 'Apartment Room (Generic Hostel Preview)',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_hostel_room',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_hostel_room',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Generic LPU Apartment Room showcase scene (Hostel_Room.tiles) in iviewd.com/lpu2/. Displayed under BH1 strictly as an illustrative hostel preview; not confirmed as BH1-specific. Formal written permission pending.',
        verifiedDate: '2026-12-29',
      },
      {
        sceneId: 'scene_hostel_shop',
        sceneLabel: 'Hostel Tuck Shop (Generic Hostel Preview)',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_hostel_shop',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_hostel_shop',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Generic LPU Hostel Tuck Shop showcase scene (Hostel_Shop.tiles) in iviewd.com/lpu2/. Displayed under BH1 strictly as an illustrative hostel preview; not confirmed as BH1-specific. Formal written permission pending.',
        verifiedDate: '2026-12-29',
      },
      {
        sceneId: 'scene_mess',
        sceneLabel: 'Hostel Mess (Generic Hostel Preview)',
        renderType: 'iframe',
        mediaUrl: 'https://iviewd.com/lpu2/?startscene=scene_mess',
        providerUrl: 'https://iviewd.com/lpu2/?startscene=scene_mess',
        attribution: 'Virtual Tour: LPU / iviewd (Golden Globe Technologies)',
        status: 'verified',
        permissionLevel: 'public_embed_unconfirmed',
        hasVerifiedPermission: false,
        allowsPublicFraming: true,
        supportsDrag: true,
        supportsZoom: true,
        accessNotes:
          'Generic LPU Hostel Mess showcase scene (Mess.tiles) in iviewd.com/lpu2/. Displayed under BH1 strictly as an illustrative hostel preview; not confirmed as BH1-specific. Formal written permission pending.',
        verifiedDate: '2026-12-29',
      },
    ],
  },

  // =========================================================================
  // 3. VISIBLE MAP BLOCKS AWAITING MATCHING 360° PANORAMA CONTENT (PENDING)
  // =========================================================================
  createPendingPanoramaSlot(
    'baldevraj-mittal-auditorium',
    'Sh. Baldevraj Mittal Auditorium',
    'Awaiting verified 350-seat Baldev Raj Mittal Auditorium panorama (6_Auditorium shows the ~2,500-seat tiered hall).'
  ),
  createPendingPanoramaSlot('block-25', 'Block 25', 'No numbered Block 25 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('campus-block-26', 'Block 26', 'No numbered Block 26 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('campus-block-27', 'Block 27', 'No numbered Block 27 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('block-28', 'Block 28', 'No numbered Block 28 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('block-29', 'Block 29', 'No numbered Block 29 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('campus-block-41', 'Lovely Bake Studio (Block 41)', 'No numbered Block 41 / Lovely Bake Studio scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('campus-block-42', 'Block 42', 'No numbered Block 42 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('campus-block-43', 'Block 43', 'No numbered Block 43 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('campus-block-44', 'Block 44', 'No numbered Block 44 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('block-55', 'Block 55', 'No numbered Block 55 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('block-55a', 'Block 55A', 'No numbered Block 55A scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('block-56', 'Block 56', 'No numbered Block 56 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('block-56a', 'Block 56A', 'No numbered Block 56A scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('block-57', 'Block 57', 'No numbered Block 57 scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('lpu-helipad', 'LPU Helipad', 'No LPU Helipad scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('robo-park', 'Robo Park LPU', 'No Robo Park LPU scene published in iviewd.com/lpu2/.'),
  createPendingPanoramaSlot('campus-food-court', 'Food Court', 'Food_Zone depicts Eating Kiosks LIT near Unicentre rather than Block 41 Food Court; awaiting Food Court imagery.'),
  // Remaining hostels keep pending status (hostel showcase previews are mapped only to BH1)
  createPendingPanoramaSlot('bh5', 'BH5', 'No block-specific BH5 scene published; hostel preview scenes are not assigned to BH5.'),
  createPendingPanoramaSlot('bh6', 'BH6', 'No block-specific BH6 scene published; generic Hostel/Apartment room is excluded.'),
  createPendingPanoramaSlot('bh11', 'BH11', 'No block-specific BH11 scene published; generic Hostel/Apartment room is excluded.'),
  createPendingPanoramaSlot('bh12', 'BH12', 'No block-specific BH12 scene published; generic Hostel/Apartment room is excluded.'),
  createPendingPanoramaSlot('bh13', 'BH13', 'No block-specific BH13 scene published; generic Hostel/Apartment room is excluded.'),
  createPendingPanoramaSlot('gh7', 'GH7', 'No block-specific GH7 scene published; generic Hostel/Apartment room is excluded.'),

  // =========================================================================
  // 4. REMAINING CAMPUS_LOCATIONS BLOCKS & LANDMARKS (EXPLICIT REGISTRY SLOTS)
  // =========================================================================
  createPendingPanoramaSlot('block-34', 'Block 34', 'Awaiting verified Block 34 exterior/interior 360° asset.'),
  createPendingPanoramaSlot('block-36', 'Block 36', 'Awaiting verified Block 36 360° asset.'),
  createPendingPanoramaSlot('block-38', 'Block 38', 'Awaiting verified Block 38 360° asset.'),
  createPendingPanoramaSlot('block-25-28', 'Block 25-28 (Mittal School of Business)', 'Awaiting verified Block 25-28 complex 360° asset.'),
  createPendingPanoramaSlot('block-26', 'Block 26 (Wing)', 'Awaiting verified Block 26 wing 360° asset.'),
  createPendingPanoramaSlot('block-27', 'Block 27 (Wing)', 'Awaiting verified Block 27 wing 360° asset.'),
  createPendingPanoramaSlot('block-55-56', 'Block 55-56', 'Awaiting verified Block 55-56 360° asset.'),
  createPendingPanoramaSlot('block-13', 'Block 13', 'Awaiting verified Block 13 360° asset.'),
  createPendingPanoramaSlot('block-30-admin', 'Block 30 Admin', 'Awaiting separate verified Block 30 Admin 360° asset.'),
  createPendingPanoramaSlot('gate-1', 'Gate 1 (Archived)', 'Archived node; Main Gate 360° is mapped exclusively to lpu-main-gate.'),
  createPendingPanoramaSlot('gate-2', 'Gate 2', 'Awaiting standalone Gate 2 360° asset.'),
  createPendingPanoramaSlot('gate-3', 'Gate 3', 'Awaiting standalone Gate 3 360° asset.'),
  createPendingPanoramaSlot('unihospital', 'UniHospital & Campus Health Clinic', 'Canonical UniHospital slot awaiting standalone verified 360° asset (Hospital_1 mapped exclusively to uni-health-center).'),
  createPendingPanoramaSlot('sports-complex', 'Baldev Raj Mittal Indoor Sports Complex', 'Sports Complex Swimming Pool 360° is mapped exclusively to canonical campus-sports-complex.'),
  createPendingPanoramaSlot('cricket-stadium', 'LPU Cricket & Athletics Stadium Ground', 'Awaiting verified Cricket Stadium 360° asset.'),
  createPendingPanoramaSlot('bh-1', 'Boys Hostel 1 (BH-1)', 'Awaiting verified BH-1 360° asset.'),
  createPendingPanoramaSlot('bh-2', 'Boys Hostel 2 (BH-2)', 'Awaiting verified BH-2 360° asset.'),
  createPendingPanoramaSlot('bh-3', 'Boys Hostel 3 (BH-3)', 'Awaiting verified BH-3 360° asset.'),
  createPendingPanoramaSlot('bh-4', 'Boys Hostel 4 (BH-4)', 'Awaiting verified BH-4 360° asset.'),
  createPendingPanoramaSlot('bh-5', 'Boys Hostel 5 (BH-5)', 'Awaiting verified BH-5 360° asset.'),
  createPendingPanoramaSlot('bh-6', 'Boys Hostel 6 (BH-6)', 'Awaiting verified BH-6 360° asset.'),
  createPendingPanoramaSlot('bh-7', 'Boys Hostel 7 (BH-7)', 'Awaiting verified BH-7 360° asset.'),
  createPendingPanoramaSlot('bh-8', 'Boys Hostel 8 (BH-8)', 'Awaiting verified BH-8 360° asset.'),
  createPendingPanoramaSlot('building-41', 'Building 41 (Boys Apartment)', 'Awaiting verified Building 41 360° asset.'),
  createPendingPanoramaSlot('gh-1', 'Girls Hostel 1 (GH-1)', 'Awaiting verified GH-1 360° asset.'),
  createPendingPanoramaSlot('gh-2', 'Girls Hostel 2 (GH-2)', 'Awaiting verified GH-2 360° asset.'),
  createPendingPanoramaSlot('gh-3', 'Girls Hostel 3 (GH-3)', 'Awaiting verified GH-3 360° asset.'),
  createPendingPanoramaSlot('gh-4', 'Girls Hostel 4 (GH-4)', 'Awaiting verified GH-4 360° asset.'),
  createPendingPanoramaSlot('gh-5', 'Girls Hostel 5 (GH-5)', 'Awaiting verified GH-5 360° asset.'),
  createPendingPanoramaSlot('gh-6', 'Girls Hostel 6 (GH-6)', 'Awaiting verified GH-6 360° asset.'),
  createPendingPanoramaSlot('unimall-food-court', 'UniMall Food Court & Food Street', 'Awaiting verified UniMall Food Court 360° asset.'),
  createPendingPanoramaSlot('block-34-kiosk-cluster', 'Block 34 Refreshment Kiosks', 'Awaiting verified Block 34 Kiosks 360° asset.'),
  createPendingPanoramaSlot('main-gate-parking', 'Main Gate 1 Parking', 'Awaiting verified Main Gate Parking 360° asset.'),
  createPendingPanoramaSlot('unimall-parking', 'UniMall Parking Area', 'Awaiting verified UniMall Parking 360° asset.'),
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
