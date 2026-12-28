import { CAMPUS_LOCATIONS } from '../data/locations';
import { getManualLabeledLocations } from '../data/customCampusBuildings';
import { searchClassrooms, resolveClassroom } from '../data/classrooms';
import { CampusLocation, LocationCategory } from '../types/location';
import { ClassroomInfo } from '../types/classroom';
import { locationCorrectionService } from './locationCorrectionService';
import { GooglePlaceResult } from '../types/googleMaps';
import { GeoapifyPlaceResult } from '../types/geoapify';

export interface SearchFilters {
  category?: LocationCategory | 'all';
  verifiedOnly?: boolean;
}

export class SearchService {
  private locations: CampusLocation[];

  constructor(locations: CampusLocation[] = CAMPUS_LOCATIONS) {
    this.locations = locationCorrectionService.applyCorrectionsToLocations(locations);
  }

  public setLocations(locations: CampusLocation[]) {
    this.locations = locations;
  }

  /**
   * Converts a ClassroomInfo object into a CampusLocation wrapper
   * with coordinates pointing to the parent building entrance.
   */
  public classroomToCampusLocation(
    classroom: ClassroomInfo,
    parentLocation?: CampusLocation
  ): CampusLocation {
    const parent =
      parentLocation ||
      this.locations.find((l) => l.id === classroom.blockId || l.blockNumber === classroom.blockNumber) ||
      this.locations.find((l) => l.id === 'block-34')!;

    return {
      id: `room-${classroom.id}`,
      name: `Room ${classroom.id} (${classroom.roomTypeName})`,
      shortName: `Room ${classroom.id}`,
      category: 'academic',
      blockNumber: classroom.blockNumber,
      coordinates: classroom.entranceCoordinates || parent.coordinates,
      verificationStatus: parent.verificationStatus,
      isVerified: parent.isVerified,
      description: `${classroom.roomTypeName} located on ${classroom.floorName} of ${classroom.blockName}. ${classroom.indoorGuideNote}`,
      features: classroom.features || parent.features,
      source: `Classroom Directory & ${parent.source}`,
      imageUrl: parent.imageUrl,
      imageAttribution: parent.imageAttribution,
      imageMetadata: parent.imageMetadata,
      tags: [
        classroom.id.toLowerCase(),
        `room ${classroom.id.toLowerCase()}`,
        classroom.roomNumber.toLowerCase(),
        `floor ${classroom.floorLevel}`,
        classroom.department?.toLowerCase() || '',
        parent.name.toLowerCase(),
      ],
      gateAccess: parent.gateAccess,
      accessibilityNotes: parent.accessibilityNotes,
      totalFloors: parent.totalFloors,
      hasElevator: classroom.hasElevatorAccess ?? parent.hasElevator,
      hasRestrooms: parent.hasRestrooms,
      hasWaterDispenser: parent.hasWaterDispenser,
      departments: classroom.department ? [classroom.department] : parent.departments,
      selectedClassroom: classroom,
    };
  }

  /**
   * Returns only explicitly added or manually confirmed campus locations
   * synchronized with the curated 2D and 3D map registry.
   */
  public getApprovedLocations(filters?: SearchFilters): CampusLocation[] {
    let approved = getManualLabeledLocations(this.locations).filter(
      (loc) =>
        loc.coordinates !== undefined &&
        loc.id !== 'block-26' &&
        loc.id !== 'block-27' &&
        loc.id !== 'unipolish'
    );

    const category = filters?.category;
    if (category && category !== 'all') {
      approved = approved.filter((loc) => loc.category === category);
    }

    if (filters?.verifiedOnly) {
      approved = approved.filter((loc) => loc.isVerified);
    }

    return approved;
  }

  /**
   * Search ONLY approved campus buildings, hostels, gates, landmarks, and facilities.
   */
  public search(query: string, filters?: SearchFilters): CampusLocation[] {
    const trimmed = query.trim().toLowerCase();
    const approved = this.getApprovedLocations(filters);

    if (!trimmed) {
      return approved;
    }

    const approvedIds = new Set(approved.map((l) => l.id));

    // 1. Check for explicit classroom queries only when their parent block ID is in the approved registry
    const isExplicitClassroomInput =
      /\d{1,2}[-\s/]\d{2,4}/.test(trimmed) ||
      trimmed.startsWith('room') ||
      trimmed.startsWith('lab');
    const classroomMatches = isExplicitClassroomInput
      ? searchClassrooms(trimmed, approved).filter((c) => approvedIds.has(c.blockId))
      : [];
    const classroomLocations = classroomMatches.map((c) =>
      this.classroomToCampusLocation(c)
    );

    const tokens = trimmed.split(/[\s,./·-]+/).filter(Boolean);
    const compactQuery = trimmed.replace(/[\s-]+/g, '');

    // Approved campus aliases dictionary (mapped strictly to approved location IDs/names)
    const aliasMap: Record<string, string[]> = {
      '25': ['block-25', 'block 25'],
      b25: ['block-25', 'block 25'],
      '26': ['campus-block-26', 'block 26', 'block-26'],
      b26: ['campus-block-26', 'block 26', 'block-26'],
      '27': ['campus-block-27', 'block 27', 'block-27'],
      b27: ['campus-block-27', 'block 27', 'block-27'],
      '28': ['block-28', 'block 28'],
      b28: ['block-28', 'block 28'],
      '29': ['block-29', 'block 29'],
      b29: ['block-29', 'block 29'],
      'admission block': ['admission-block'],
      admissions: ['admission-block'],
      admission: ['admission-block'],
      admin: ['admission-block'],
      food: ['campus-food-court', 'unimall'],
      'food court': ['campus-food-court'],
      foodcourt: ['campus-food-court'],
      burger: ['campus-food-court'],
      burgers: ['campus-food-court'],
      dining: ['campus-food-court'],
      cafeteria: ['campus-food-court'],
      canteen: ['campus-food-court'],
      lunch: ['campus-food-court'],
      dinner: ['campus-food-court'],
      snacks: ['campus-food-court', 'campus-block-41'],
      tea: ['campus-block-41'],
      coffee: ['campus-block-41', 'unimall'],
      cafe: ['campus-block-41', 'unimall'],
      bakery: ['campus-block-41'],
      bake: ['campus-block-41'],
      lovely: ['campus-block-41'],
      'lovely bake studio': ['campus-block-41'],
      mall: ['unimall'],
      unimall: ['unimall'],
      shopping: ['unimall'],
      groceries: ['unimall'],
      atm: ['unimall'],
      bank: ['unimall'],
      salon: ['unimall'],
      haircut: ['unimall'],
      stationery: ['unimall'],
      unipolish: ['unipolis', 'baldev raj mittal unipolis'],
      'uni polish': ['unipolis', 'baldev raj mittal unipolis'],
      'uni-polish': ['unipolis', 'baldev raj mittal unipolis'],
      polish: ['unipolis', 'baldev raj mittal unipolis'],
      helipad: ['lpu-helipad'],
      'lpu helipad': ['lpu-helipad'],
      heliport: ['lpu-helipad'],
      robo: ['robo-park'],
      'robo park': ['robo-park'],
      robot: ['robo-park'],
      sculpture: ['robo-park'],
      statue: ['robo-park'],
      unipolis: ['unipolis', 'baldev raj mittal unipolis'],
      'baldev raj mittal unipolis': ['unipolis'],
      'sh. baldevraj mittal auditorium': ['baldevraj-mittal-auditorium'],
      'baldevraj mittal auditorium': ['baldevraj-mittal-auditorium'],
      'lpu auditorium': ['baldevraj-mittal-auditorium'],
      baldevraj: ['baldevraj-mittal-auditorium'],
      mittal: ['baldevraj-mittal-auditorium'],
      auditorium: ['baldevraj-mittal-auditorium'],
      auditoriums: ['baldevraj-mittal-auditorium'],
      convocation: ['baldevraj-mittal-auditorium'],
      doctor: ['uni-health-center'],
      clinic: ['uni-health-center'],
      dispensary: ['uni-health-center'],
      'first aid': ['uni-health-center'],
      health: ['uni-health-center'],
      medical: ['uni-health-center'],
      opd: ['uni-health-center'],
      'uni health center': ['uni-health-center'],
      'lpu health center': ['uni-health-center'],
      'health center': ['uni-health-center'],
      gate: ['lpu-main-gate'],
      'main gate': ['lpu-main-gate'],
      'lpu main gate': ['lpu-main-gate'],
      main: ['lpu-main-gate'],
      entry: ['lpu-main-gate'],
      library: ['central-library'],
      'central library': ['central-library'],
      books: ['central-library'],
      hostel: ['bh1', 'bh5', 'bh6', 'bh11', 'bh12', 'bh13', 'gh7'],
      bh: ['bh1', 'bh5', 'bh6', 'bh11', 'bh12', 'bh13'],
      'boys hostel': ['bh1', 'bh5', 'bh6', 'bh11', 'bh12', 'bh13'],
      gh: ['gh7'],
      gh7: ['gh7'],
      'gh-7': ['gh7'],
      'girls hostel': ['gh7'],
      'girls hostel 7': ['gh7'],
      b41: ['campus-block-41'],
      '41': ['campus-block-41'],
      b42: ['campus-block-42'],
      '42': ['campus-block-42'],
      b43: ['campus-block-43'],
      '43': ['campus-block-43'],
      b44: ['campus-block-44'],
      '44': ['campus-block-44'],
      '55': ['block-55'],
      b55: ['block-55'],
      '55a': ['block-55a'],
      b55a: ['block-55a'],
      '56': ['block-56'],
      b56: ['block-56'],
      '56a': ['block-56a'],
      b56a: ['block-56a'],
      '57': ['block-57'],
      b57: ['block-57'],
      bh1: ['bh1'],
      'bh-1': ['bh1'],
      bh5: ['bh5'],
      'bh-5': ['bh5'],
      bh6: ['bh6'],
      'bh-6': ['bh6'],
      bh11: ['bh11'],
      'bh-11': ['bh11'],
      'boys hostel 11': ['bh11'],
      bh12: ['bh12'],
      'bh-12': ['bh12'],
      'boys hostel 12': ['bh12'],
      bh13: ['bh13'],
      'bh-13': ['bh13'],
      'boys hostel 13': ['bh13'],
      sports: ['campus-sports-complex'],
      'sports complex': ['campus-sports-complex'],
      gym: ['campus-sports-complex'],
      gymnasium: ['campus-sports-complex'],
      athletics: ['campus-sports-complex'],
      stadium: ['campus-sports-complex'],
    };

    const explicitBlockNumberQuery = trimmed.match(/^(?:block|building)\s+(\d+[a-z]?)$/i);
    const fullAliasTargets = new Set<string>([
      ...(aliasMap[trimmed] || []),
      ...(aliasMap[compactQuery] || []),
    ]);

    const scored = approved
      .map((loc) => {
        const idLower = loc.id.toLowerCase();
        const nameLower = loc.name.toLowerCase();
        const shortNameLower = (loc.shortName || '').toLowerCase();
        const blockLower = (loc.blockNumber || '').toLowerCase();
        const tagsLower = loc.tags.map((t) => t.toLowerCase());
        const categoryWords = loc.category.replace('_', ' ').toLowerCase();

        // Guard: "Block 1" / "Building 1" or bare single number like "1" / "5" must not match boys/girls hostels (use BH1, BH-1, or Boys Hostel 1)
        const isBareDigitQuery = /^\d+$/.test(trimmed);
        if (
          (explicitBlockNumberQuery || isBareDigitQuery) &&
          (loc.category === 'hostel_boys' || loc.category === 'hostel_girls')
        ) {
          return { location: loc, score: 0 };
        }

        const locWords = Array.from(
          new Set(
            [nameLower, shortNameLower, blockLower, categoryWords, ...tagsLower]
              .join(' ')
              .split(/[\s,./·()-]+/)
              .filter(Boolean)
          )
        );

        const matchesAliasTarget = (targets?: string[]) =>
          Boolean(
            targets?.some(
              (a) =>
                idLower === a ||
                nameLower === a ||
                shortNameLower === a ||
                tagsLower.includes(a)
            )
          );

        const matchesNumericOrCodeToken = (token: string): number => {
          if (blockLower) {
            if (
              blockLower === token ||
              `b${blockLower}` === token ||
              (blockLower === compactQuery || `b${blockLower}` === compactQuery)
            ) {
              return 80;
            }
            // Allow base block number (e.g. "55") to also match sub-block ("55A"), never "5" -> "55"
            if (/^\d+$/.test(token) && new RegExp(`^${token}[a-z]$`).test(blockLower)) {
              return 40;
            }
          }
          if (idLower === token || tagsLower.includes(token) || locWords.includes(token)) {
            return 55;
          }
          if (matchesAliasTarget(aliasMap[token])) {
            return 45;
          }
          return 0;
        };

        const matchesWordToken = (token: string): number => {
          if (matchesAliasTarget(aliasMap[token])) {
            return 40;
          }
          if (locWords.includes(token)) {
            return 35;
          }
          if (
            token.length >= 2 &&
            locWords.some((w) => w.startsWith(token))
          ) {
            return 25;
          }
          if (
            token.length >= 3 &&
            (nameLower.includes(token) ||
              shortNameLower.includes(token) ||
              tagsLower.some((tag) => tag.includes(token)))
          ) {
            return 18;
          }
          return 0;
        };

        const fullPhraseHit =
          matchesAliasTarget(Array.from(fullAliasTargets)) ||
          nameLower === trimmed ||
          shortNameLower === trimmed ||
          tagsLower.includes(trimmed) ||
          tagsLower.includes(compactQuery);

        let tokenScore = 0;
        let allTokensMatched = true;

        for (const token of tokens) {
          const isNumericOrCode =
            /^\d+[a-z]?$/.test(token) || /^(?:b|bh|gh)\d+[a-z]?$/.test(token);
          const s = isNumericOrCode
            ? matchesNumericOrCodeToken(token)
            : matchesWordToken(token);

          if (s === 0) {
            allTokensMatched = false;
            break;
          }
          tokenScore += s;
        }

        if (!allTokensMatched && !fullPhraseHit) {
          return { location: loc, score: 0 };
        }

        let score = tokenScore;

        // Exact & prefix ranking bonuses
        if (nameLower === trimmed || shortNameLower === trimmed) {
          score += 200;
        } else if (
          nameLower.startsWith(trimmed) ||
          shortNameLower.startsWith(trimmed)
        ) {
          score += 90;
        }

        if (blockLower) {
          if (
            blockLower === trimmed ||
            trimmed === `block ${blockLower}` ||
            trimmed === `building ${blockLower}` ||
            trimmed === `b${blockLower}` ||
            compactQuery === blockLower ||
            compactQuery === `b${blockLower}`
          ) {
            score += 160;
          }
        }

        if (tagsLower.includes(trimmed) || tagsLower.includes(compactQuery)) {
          score += 110;
        }

        if (matchesAliasTarget(Array.from(fullAliasTargets))) {
          score += 80;
        }

        return { location: loc, score };
      })
      .filter((item) => item.score > 0)
      .sort(
        (a, b) =>
          b.score - a.score ||
          (a.location.shortName || a.location.name).length -
            (b.location.shortName || b.location.name).length
      )
      .map((item) => item.location);

    // Combine deduplicated approved matches (never synthesize unverified buildings)
    const seen = new Set<string>();
    const combined: CampusLocation[] = [];

    const isExplicitClassroomQuery =
      /\d{1,2}[-\s/]\d{2,4}/.test(trimmed) ||
      trimmed.startsWith('room') ||
      trimmed.startsWith('lab') ||
      classroomMatches.length > 0;

    if (isExplicitClassroomQuery) {
      for (const loc of classroomLocations) {
        if (!seen.has(loc.id)) {
          seen.add(loc.id);
          combined.push(loc);
        }
      }
    }

    for (const loc of scored) {
      if (!seen.has(loc.id)) {
        seen.add(loc.id);
        combined.push(loc);
      }
    }

    if (!isExplicitClassroomQuery) {
      for (const loc of classroomLocations) {
        if (!seen.has(loc.id)) {
          seen.add(loc.id);
          combined.push(loc);
        }
      }
    }

    return combined;
  }

  /**
   * Intelligently merges Google Places results with verified campus directory.
   * STRICT GUARANTEE: Preserves verified entrance coordinates (e.g. Building 41)
   * and prioritizes verified campus records over approximate centroids.
   */
  public mergeGooglePlaces(
    localMatches: CampusLocation[],
    _googlePlaces: GooglePlaceResult[]
  ): CampusLocation[] {
    const approvedIds = new Set(this.getApprovedLocations().map((l) => l.id));
    return localMatches.filter((m) => approvedIds.has(m.id));
  }

  /**
   * Preserves approved local results only and prevents external Geoapify records
   * from injecting unapproved campus POIs into search suggestions.
   */
  public mergeGeoapifyPlaces(
    campusResults: CampusLocation[],
    _geoapifyPlaces: GeoapifyPlaceResult[]
  ): CampusLocation[] {
    const approvedIds = new Set(this.getApprovedLocations().map((l) => l.id));
    return campusResults.filter((m) => approvedIds.has(m.id));
  }

  /**
   * Quick filter by category (approved campus locations only)
   */
  public getByCategory(category: LocationCategory): CampusLocation[] {
    return this.getApprovedLocations({ category });
  }

  /**
   * Find location by id (supports approved locations)
   */
  public getById(id: string): CampusLocation | undefined {
    const approved = this.getApprovedLocations();
    if (id.startsWith('room-')) {
      const roomId = id.replace('room-', '');
      const classroom = resolveClassroom(roomId, approved);
      if (classroom && (approved.some((l) => l.id === classroom.blockId || l.blockNumber === classroom.blockNumber))) {
        return this.classroomToCampusLocation(classroom);
      }
      return undefined;
    }
    return approved.find((loc) => loc.id === id);
  }

  /**
   * Get all verified approved locations with coordinates (for map markers)
   */
  public getVerifiedNavigable(): CampusLocation[] {
    return this.getApprovedLocations({ verifiedOnly: true });
  }
}

export const searchService = new SearchService();

locationCorrectionService.subscribe(() => {
  searchService.setLocations(locationCorrectionService.applyCorrectionsToLocations(CAMPUS_LOCATIONS));
});
