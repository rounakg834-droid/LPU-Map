import { Map as MapLibreMap, Marker } from 'maplibre-gl';
import {
  CAMPUS_TERRITORY_LABELS,
  LPU_CAMPUS_BOUNDARY_GEOJSON,
  LPU_CAMPUS_OUTSIDE_MASK_GEOJSON,
} from '../data/campusBoundary';

/**
 * Adds shaded outside-campus mask and subtle transparent inside-campus fill layers
 * below roads and buildings so campus infrastructure remains crisp and high-contrast.
 */
export function addCampusBoundaryShadeLayers(map: MapLibreMap, idSuffix = ''): void {
  const outsideSourceId = `campus-outside-mask${idSuffix}`;
  const insideSourceId = `campus-boundary-polygon${idSuffix}`;

  if (!map.getSource(outsideSourceId)) {
    map.addSource(outsideSourceId, {
      type: 'geojson',
      data: LPU_CAMPUS_OUTSIDE_MASK_GEOJSON as any,
    });
  }

  if (!map.getSource(insideSourceId)) {
    map.addSource(insideSourceId, {
      type: 'geojson',
      data: LPU_CAMPUS_BOUNDARY_GEOJSON as any,
    });
  }

  const outsideFillLayerId = `campus-outside-mask-fill${idSuffix}`;
  if (!map.getLayer(outsideFillLayerId)) {
    map.addLayer({
      id: outsideFillLayerId,
      type: 'fill',
      source: outsideSourceId,
      paint: {
        'fill-color': '#0f172a',
        'fill-opacity': 0.14,
      },
    });
  }

  const insideFillLayerId = `campus-boundary-inside-fill${idSuffix}`;
  if (!map.getLayer(insideFillLayerId)) {
    map.addLayer({
      id: insideFillLayerId,
      type: 'fill',
      source: insideSourceId,
      paint: {
        'fill-color': '#10b981',
        'fill-opacity': 0.06,
      },
    });
  }
}

/**
 * Adds crisp campus perimeter border layers (casing + emerald stroke) above ground fills
 * and beneath active route polylines.
 */
export function addCampusBoundaryOutlineLayers(map: MapLibreMap, idSuffix = ''): void {
  const insideSourceId = `campus-boundary-polygon${idSuffix}`;
  if (!map.getSource(insideSourceId)) {
    map.addSource(insideSourceId, {
      type: 'geojson',
      data: LPU_CAMPUS_BOUNDARY_GEOJSON as any,
    });
  }

  const haloLayerId = `campus-boundary-outline-halo${idSuffix}`;
  if (!map.getLayer(haloLayerId)) {
    map.addLayer({
      id: haloLayerId,
      type: 'line',
      source: insideSourceId,
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#ffffff',
        'line-width': ['interpolate', ['linear'], ['zoom'], 13.8, 4, 17, 5.5, 19, 6.5],
        'line-opacity': 0.78,
      },
    });
  }

  const outlineLayerId = `campus-boundary-outline${idSuffix}`;
  if (!map.getLayer(outlineLayerId)) {
    map.addLayer({
      id: outlineLayerId,
      type: 'line',
      source: insideSourceId,
      layout: {
        'line-cap': 'round',
        'line-join': 'round',
      },
      paint: {
        'line-color': '#059669',
        'line-width': ['interpolate', ['linear'], ['zoom'], 13.8, 2.4, 17, 3.2, 19, 4],
        'line-dasharray': [4, 2],
        'line-opacity': 0.96,
      },
    });
  }
}

/**
 * Creates geographically anchored MapLibre markers for "LPU Campus" and "Outside Campus" labels.
 * Works uniformly across both 2D vector and 3D raster styles without requiring external font glyphs.
 */
export function createCampusTerritoryLabelMarkers(map: MapLibreMap): Marker[] {
  return CAMPUS_TERRITORY_LABELS.map((item) => {
    const el = document.createElement('div');
    el.className = 'pointer-events-none select-none';
    const isInside = item.variant === 'inside';

    el.innerHTML = isInside
      ? `
        <div class="px-3 py-1 rounded-full bg-emerald-600/90 text-white border border-white/80 shadow-md backdrop-blur-sm flex items-center gap-1.5">
          <span class="w-2 h-2 rounded-full bg-emerald-200"></span>
          <span class="text-[11px] font-bold tracking-wide uppercase whitespace-nowrap">${item.text}</span>
        </div>
      `
      : `
        <div class="px-2.5 py-0.5 rounded-full bg-slate-800/75 text-slate-100 border border-white/50 shadow-sm backdrop-blur-sm flex items-center gap-1.5">
          <span class="w-1.5 h-1.5 rounded-full bg-slate-300"></span>
          <span class="text-[10px] font-semibold tracking-wide uppercase whitespace-nowrap">${item.text}</span>
        </div>
      `;

    return new Marker({
      element: el,
      anchor: 'center',
    })
      .setLngLat(item.coords)
      .addTo(map);
  });
}
