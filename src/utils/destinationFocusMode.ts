import { Map as MapLibreMap } from 'maplibre-gl';
import { CampusLocation } from '../types/location';
import { RoutePlan } from '../types/navigation';

export interface DestinationFocusState {
  isActive: boolean;
  destination: CampusLocation | null;
  destinationId: string | null;
  showAlternativeRoutes: boolean;
}

export interface DeriveDestinationFocusInput {
  selectedLocation: CampusLocation | null;
  previewDestination: CampusLocation | null;
  activeRoute: RoutePlan | null;
  isPreviewing: boolean;
  isNavigating: boolean;
  showRouteAlternatives: boolean;
  routeOptionsCount: number;
}

/**
 * Derives the authoritative Destination Focus Mode state from active selection,
 * route preview, and live turn-by-turn navigation without mutating map sources.
 */
export function deriveDestinationFocusState({
  selectedLocation,
  previewDestination,
  activeRoute,
  isPreviewing,
  isNavigating,
  showRouteAlternatives,
  routeOptionsCount,
}: DeriveDestinationFocusInput): DestinationFocusState {
  const destination =
    (isNavigating ? activeRoute?.destination : null) ||
    (isPreviewing ? previewDestination || activeRoute?.destination : null) ||
    selectedLocation ||
    null;

  const isActive = Boolean(destination);
  const canShowAlternatives =
    Boolean(isPreviewing) &&
    !isNavigating &&
    Boolean(showRouteAlternatives) &&
    routeOptionsCount > 1;

  return {
    isActive,
    destination,
    destinationId: destination?.id ?? null,
    showAlternativeRoutes: canShowAlternatives,
  };
}

/**
 * Safely updates a MapLibre layer's layout visibility without altering source data.
 */
export function setMapLayerVisibilitySafe(
  map: MapLibreMap,
  layerId: string,
  visible: boolean
): void {
  if (!map.getLayer(layerId)) return;
  const targetVisibility = visible ? 'visible' : 'none';
  if (map.getLayoutProperty(layerId, 'visibility') !== targetVisibility) {
    map.setLayoutProperty(layerId, 'visibility', targetVisibility);
  }
}
