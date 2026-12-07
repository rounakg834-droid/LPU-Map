import type { Map as MapLibreMap, RasterLayerSpecification } from 'maplibre-gl';

/**
 * Esri World Imagery XYZ endpoint:
 * Verified across LPU campus & surrounding buffer (lat 31.246..31.265, lng 75.694..75.717)
 * with CORS enabled and real aerial/satellite resolution up to z=19.
 */
export const ESRI_WORLD_IMAGERY_TILE_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';

export const ESRI_SATELLITE_ATTRIBUTION =
  'Source: Esri, Maxar, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN, and the GIS User Community';

export const ESRI_SATELLITE_SHORT_ATTRIBUTION =
  'Imagery © Esri, Maxar, Earthstar Geographics';

/**
 * Esri World Imagery returns crisp campus tiles up to z=19 (~0.3m/px);
 * z=20 returns "Map data not yet available" placeholders in this region.
 * Clamping source maxzoom to 19 makes MapLibre smoothly overzoom z=19 up to map maxZoom=20
 * without blank or missing-data patches.
 */
export const SATELLITE_SOURCE_MAXZOOM = 19;

export interface AddSatelliteLayerOptions {
  sourceId: string;
  layerId: string;
  beforeLayerId?: string;
  visible?: boolean;
  opacity?: number;
}

export function createSatelliteRasterSourceConfig() {
  return {
    type: 'raster' as const,
    tiles: [ESRI_WORLD_IMAGERY_TILE_URL],
    tileSize: 256,
    minzoom: 0,
    maxzoom: SATELLITE_SOURCE_MAXZOOM,
    attribution: ESRI_SATELLITE_ATTRIBUTION,
  };
}

/**
 * Adds progressive-zoom satellite imagery raster source & layer cleanly underneath
 * campus boundaries, roads, buildings, routes, and POI layers.
 */
export function addSatelliteImageryLayer(
  map: MapLibreMap,
  options: AddSatelliteLayerOptions
): void {
  const {
    sourceId,
    layerId,
    beforeLayerId,
    visible = true,
    opacity = 1,
  } = options;

  if (!map.getSource(sourceId)) {
    map.addSource(sourceId, createSatelliteRasterSourceConfig());
  }

  if (!map.getLayer(layerId)) {
    const layerSpec: RasterLayerSpecification = {
      id: layerId,
      type: 'raster',
      source: sourceId,
      minzoom: 0,
      maxzoom: 22,
      layout: {
        visibility: visible ? 'visible' : 'none',
      },
      paint: {
        'raster-opacity': opacity,
        'raster-fade-duration': 220,
        'raster-resampling': 'linear',
        'raster-contrast': 0.04,
        'raster-saturation': 0.06,
      },
    };

    if (beforeLayerId && map.getLayer(beforeLayerId)) {
      map.addLayer(layerSpec, beforeLayerId);
    } else {
      map.addLayer(layerSpec);
    }
  }
}

export function isSatelliteTileError(event: any, satelliteSourceId: string): boolean {
  if (!event) return false;
  if (event.sourceId && event.sourceId === satelliteSourceId) return true;
  const msg = String(event?.error?.message || event?.message || '').toLowerCase();
  return msg.includes('arcgisonline') || msg.includes('world_imagery');
}
