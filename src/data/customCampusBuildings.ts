import { CampusLocation, LocationCategory } from '../types/location';

export interface CampusBuildingSeed {
  id: string;
  blockNumber: string;
  lat: number;
  lng: number;
  name?: string;
  shortName?: string;
  category?: LocationCategory;
  description?: string;
  extraTags?: string[];
}

function createCampusBuildingLocation(seed: CampusBuildingSeed): CampusLocation {
  const shortName = seed.shortName || `Block ${seed.blockNumber}`;
  const lowerBlock = seed.blockNumber.toLowerCase();
  const category = seed.category || 'academic';

  return {
    id: seed.id,
    name: seed.name || shortName,
    shortName,
    category,
    blockNumber: seed.blockNumber,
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
      `block ${lowerBlock}`,
      lowerBlock,
      `b${lowerBlock}`,
      `building ${lowerBlock}`,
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
  },
  {
    id: 'block-55a',
    blockNumber: '55A',
    lat: 31.24693121602026,
    lng: 75.70388835146929,
  },
  {
    id: 'block-56',
    blockNumber: '56',
    lat: 31.2466766786018,
    lng: 75.70379715636557,
  },
  {
    id: 'block-56a',
    blockNumber: '56A',
    lat: 31.246403795382115,
    lng: 75.70397149994625,
  },
  {
    id: 'block-57',
    blockNumber: '57',
    lat: 31.2462478617597,
    lng: 75.70363220051613,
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
];

export const CUSTOM_CAMPUS_BUILDINGS: CampusLocation[] = CUSTOM_CAMPUS_BUILDING_SEEDS.map(
  createCampusBuildingLocation
);
