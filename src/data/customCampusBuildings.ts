import { CampusLocation, LocationCategory } from '../types/location';

export interface CampusBuildingSeed {
  id: string;
  blockNumber?: string;
  lat: number;
  lng: number;
  osmId?: string;
  name?: string;
  shortName?: string;
  category?: LocationCategory;
  description?: string;
  extraTags?: string[];
}

function createCampusBuildingLocation(seed: CampusBuildingSeed): CampusLocation {
  const shortName =
    seed.shortName !== undefined
      ? seed.shortName
      : seed.blockNumber
      ? `Block ${seed.blockNumber}`
      : seed.name || '';
  const lowerBlock = seed.blockNumber?.toLowerCase();
  const category = seed.category || 'academic';
  const blockTags = lowerBlock
    ? [`block ${lowerBlock}`, lowerBlock, `b${lowerBlock}`, `building ${lowerBlock}`]
    : [];

  return {
    id: seed.id,
    name: seed.name !== undefined ? seed.name : shortName,
    shortName,
    category,
    ...(seed.blockNumber ? { blockNumber: seed.blockNumber } : {}),
    ...(seed.osmId ? { osmId: seed.osmId } : {}),
    coordinates: { lat: seed.lat, lng: seed.lng },
    verificationStatus: 'user_confirmed_candidate',
    isVerified: true,
    minZoom: 15,
    description:
      seed.description ||
      `${shortName} campus building anchored at exact user-supplied geographic coordinates.`,
    features: [shortName, 'Verified Geographic Coordinates'],
    source: 'User-supplied LPU building coordinates',
    tags: [
      shortName.toLowerCase(),
      ...blockTags,
      ...(seed.extraTags || []),
    ],
  };
}

/**
 * Organized registry of user-supplied building coordinates.
 * Add new entries here to automatically register markers, search aliases, and routing targets.
 */
export const CUSTOM_CAMPUS_BUILDING_SEEDS: CampusBuildingSeed[] = [
  {
    id: 'block-55',
    blockNumber: '55',
    lat: 31.247077976021785,
    lng: 75.70346188024884,
    osmId: '422547448',
  },
  {
    id: 'block-55a',
    blockNumber: '55A',
    lat: 31.24693121602026,
    lng: 75.70388835146929,
    osmId: '422547449',
  },
  {
    id: 'block-56',
    blockNumber: '56',
    lat: 31.2466766786018,
    lng: 75.70379715636557,
    osmId: '422547450',
  },
  {
    id: 'block-56a',
    blockNumber: '56A',
    lat: 31.246403795382115,
    lng: 75.70397149994625,
    osmId: '422547451',
  },
  {
    id: 'block-57',
    blockNumber: '57',
    lat: 31.2462478617597,
    lng: 75.70363220051613,
    osmId: '422547452',
  },
  {
    id: 'bh5',
    blockNumber: 'BH5',
    shortName: 'BH5',
    name: 'BH5',
    category: 'hostel_boys',
    lat: 31.24842259338404,
    lng: 75.70407294229094,
    extraTags: ['bh5', 'bh-5', 'bh 5', 'boys hostel 5', 'hostel'],
  },
  {
    id: 'bh6',
    blockNumber: 'BH6',
    shortName: 'BH6',
    name: 'BH6',
    category: 'hostel_boys',
    lat: 31.247849239230213,
    lng: 75.70396859359357,
    extraTags: ['bh6', 'bh-6', 'bh 6', 'boys hostel 6', 'hostel'],
  },
  {
    id: 'block-25',
    blockNumber: '25',
    lat: 31.252893298051006,
    lng: 75.70247226616425,
  },
  {
    id: 'campus-block-26',
    blockNumber: '26',
    lat: 31.252845145416426,
    lng: 75.70284509320604,
  },
  {
    id: 'campus-block-27',
    blockNumber: '27',
    lat: 31.25257228002355,
    lng: 75.70330375095513,
  },
  {
    id: 'block-28',
    blockNumber: '28',
    lat: 31.252595193727938,
    lng: 75.70377086260817,
  },
  {
    id: 'block-29',
    blockNumber: '29',
    lat: 31.25264793246604,
    lng: 75.70415441848569,
  },
  {
    id: 'admission-block',
    name: 'Admission Block',
    shortName: 'Admission Block',
    category: 'administration',
    lat: 31.25273735895463,
    lng: 75.70462648725803,
    description: 'Admission Block campus building anchored at exact user-supplied geographic coordinates.',
    extraTags: ['admission block', 'admissions', 'admission', 'admin'],
  },
  {
    id: 'unipolish',
    name: 'UniPolish',
    shortName: 'UniPolish',
    category: 'commercial',
    lat: 31.255128377911127,
    lng: 75.70476591179803,
    description: 'UniPolish campus location anchored at exact user-supplied geographic coordinates.',
    extraTags: ['unipolish', 'uni polish', 'uni-polish'],
  },
  {
    id: 'lpu-helipad',
    name: 'LPU Helipad',
    shortName: 'LPU Helipad',
    category: 'administration',
    lat: 31.25437770564058,
    lng: 75.70302563231436,
    description: 'LPU Helipad campus landing pad anchored at exact user-supplied geographic coordinates.',
    extraTags: ['lpu helipad', 'helipad', 'heliport', 'landing pad', 'aviation'],
  },
  {
    id: 'robo-park',
    name: 'Robo Park LPU',
    shortName: 'Robo Park LPU',
    category: 'auditorium_events',
    lat: 31.253498454713018,
    lng: 75.7033418933945,
    description: 'Robo Park LPU landmark featuring a friendly metallic silver 3D retro-futuristic robot sculpture.',
    extraTags: ['robo park', 'robo park lpu', 'robot', 'robot park', 'sculpture', 'statue', 'landmark'],
  },
  {
    id: 'campus-block-41',
    blockNumber: '41',
    name: 'Lovely Bake Studio (Block 41)',
    shortName: 'Block 41 · Lovely Bake Studio',
    category: 'commercial',
    lat: 31.25168102360742,
    lng: 75.70196297547957,
    osmId: '422437895',
    description: 'Lovely Bake Studio located in Block 41, anchored at exact user-supplied geographic coordinates (OSM Way 422437895).',
    extraTags: [
      'lovely bake studio',
      'bake studio',
      'lovely bake',
      'bakery',
      'tea',
      'coffee',
      'cafe',
      'snacks',
      'block 41',
      'building 41',
      'b41',
      '41',
    ],
  },
  {
    id: 'campus-block-42',
    blockNumber: '42',
    lat: 31.251856135071645,
    lng: 75.7016614147876,
    osmId: '422437896',
  },
  {
    id: 'campus-block-43',
    blockNumber: '43',
    lat: 31.251823707047226,
    lng: 75.70129726602748,
    osmId: '422437897',
  },
  {
    id: 'campus-block-44',
    blockNumber: '44',
    lat: 31.251792900413708,
    lng: 75.70103553410615,
    osmId: '422437897',
  },
  {
    id: 'campus-food-court',
    name: 'Food Court',
    shortName: 'Food Court',
    category: 'cafeteria',
    lat: 31.25227786434516,
    lng: 75.70180263651596,
    osmId: '1550425052',
    description: 'Food Court campus dining plaza anchored at exact user-supplied geographic coordinates (OSM Way 1550425052).',
    extraTags: [
      'food court',
      'foodcourt',
      'food',
      'burger',
      'burgers',
      'dining',
      'cafeteria',
      'canteen',
      'lunch',
      'dinner',
      'snacks',
    ],
  },
  {
    id: 'bh1',
    blockNumber: 'BH1',
    shortName: 'BH1',
    name: 'BH1',
    category: 'hostel_boys',
    lat: 31.25132358165692,
    lng: 75.70045432918712,
    osmId: '422548300',
    description: 'BH1 (Boys Hostel 1) anchored at exact user-supplied geographic coordinates (OSM Way 422548300).',
    extraTags: ['bh1', 'bh-1', 'bh 1', 'boys hostel 1', 'hostel'],
  },
  {
    id: 'campus-sports-complex',
    name: 'Sports Complex',
    shortName: 'Sports Complex',
    category: 'sports',
    lat: 31.250958614789273,
    lng: 75.70177301259668,
    osmId: '422737297',
    description: 'Sports Complex campus athletics and recreation facility anchored at exact user-supplied geographic coordinates (OSM Way 422737297).',
    extraTags: [
      'sports complex',
      'sports',
      'gym',
      'gymnasium',
      'athletics',
      'indoor sports',
      'swimming pool',
      'stadium',
    ],
  },
  {
    id: 'gh7',
    blockNumber: 'GH7',
    shortName: 'GH7',
    name: 'Girls Hostel 7',
    category: 'hostel_girls',
    lat: 31.251449711798386,
    lng: 75.70250246743288,
    osmId: '422437894',
    description: 'GH7 (Girls Hostel 7) anchored at exact user-supplied geographic coordinates (OSM Way 422437894).',
    extraTags: ['gh7', 'gh-7', 'gh 7', 'girls hostel 7', 'girls hostel', 'hostel'],
  },
  {
    id: 'bh11',
    blockNumber: 'BH11',
    shortName: 'BH11',
    name: 'Boys Hostel 11',
    category: 'hostel_boys',
    lat: 31.2491810392035,
    lng: 75.70708070407166,
    description: 'BH11 (Boys Hostel 11) anchored at exact user-supplied geographic coordinates.',
    extraTags: ['bh11', 'bh-11', 'bh 11', 'boys hostel 11', 'boys hostel', 'hostel'],
  },
  {
    id: 'bh12',
    blockNumber: 'BH12',
    shortName: 'BH12',
    name: 'Boys Hostel 12',
    category: 'hostel_boys',
    lat: 31.248374950295666,
    lng: 75.70813392068472,
    description: 'BH12 (Boys Hostel 12) anchored at exact user-supplied geographic coordinates.',
    extraTags: ['bh12', 'bh-12', 'bh 12', 'boys hostel 12', 'boys hostel', 'hostel'],
  },
  {
    id: 'bh13',
    blockNumber: 'BH13',
    shortName: 'BH13',
    name: 'Boys Hostel 13',
    category: 'hostel_boys',
    lat: 31.249117576386798,
    lng: 75.70810357495472,
    description: 'BH13 (Boys Hostel 13) anchored at exact user-supplied geographic coordinates.',
    extraTags: ['bh13', 'bh-13', 'bh 13', 'boys hostel 13', 'boys hostel', 'hostel'],
  },
];

export const CUSTOM_CAMPUS_BUILDINGS: CampusLocation[] = CUSTOM_CAMPUS_BUILDING_SEEDS.map(
  createCampusBuildingLocation
);

/**
 * Manually confirmed campus landmarks whose names and coordinates were explicitly supplied
 * alongside CUSTOM_CAMPUS_BUILDINGS.
 */
export const MANUAL_CONFIRMED_LOCATION_IDS = [
  'lpu-main-gate',
  'central-library',
  'unipolis',
  'baldevraj-mittal-auditorium',
  'uni-health-center',
  'unimall',
] as const;

const CUSTOM_BUILDING_ID_SET = new Set(CUSTOM_CAMPUS_BUILDING_SEEDS.map((s) => s.id));
const MANUAL_CONFIRMED_ID_SET = new Set<string>(MANUAL_CONFIRMED_LOCATION_IDS);

export function isManuallyRegisteredLabelLocation(loc: CampusLocation): boolean {
  if (loc.id === 'unipolish' && MANUAL_CONFIRMED_ID_SET.has('unipolis')) {
    return false;
  }
  return CUSTOM_BUILDING_ID_SET.has(loc.id) || MANUAL_CONFIRMED_ID_SET.has(loc.id);
}

/**
 * Single source of truth for floating building names/labels displayed on 2D & 3D maps.
 * Automatically adds or removes map labels when entries or names change in project data.
 */
export function getManualLabeledLocations(locations: CampusLocation[]): CampusLocation[] {
  const result: CampusLocation[] = [];
  const seen = new Set<string>();

  for (const id of MANUAL_CONFIRMED_LOCATION_IDS) {
    const match = locations.find((l) => l.id === id);
    const labelText = (match?.shortName || match?.name || '').trim();
    if (match?.coordinates && labelText.length > 0) {
      result.push(match);
      seen.add(match.id);
    }
  }

  for (const customBld of CUSTOM_CAMPUS_BUILDINGS) {
    if (seen.has(customBld.id)) continue;
    // Canonical Unipolis supersedes the legacy UniPolish duplicate marker in UI/Search
    if (customBld.id === 'unipolish' && seen.has('unipolis')) continue;
    const match = locations.find((l) => l.id === customBld.id) || customBld;
    const labelText = (match.shortName || match.name || '').trim();
    if (match.coordinates && labelText.length > 0) {
      result.push(match);
      seen.add(match.id);
    }
  }

  return result;
}
