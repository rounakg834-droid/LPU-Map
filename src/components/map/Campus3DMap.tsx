import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as maplibregl from 'maplibre-gl';
import { setWorkerUrl, Map as MapLibreMap, Marker, LngLatBounds, MapLayerMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

// Crucial: Route MapLibre Web Worker to the static worker bundle with base path support
// This ensures WebGL geometry tessellation runs properly on both local dev and GitHub Pages (/LPU-Map/).
if (typeof window !== 'undefined') {
  const base = import.meta.env.BASE_URL || '/';
  const cleanBase = base.endsWith('/') ? base.slice(0, -1) : base;
  setWorkerUrl(`${cleanBase}/maplibre-gl-worker.mjs`);
}

import {
  Compass,
  Plus,
  Minus,
  RotateCcw,
  Crosshair,
  Sparkles,
  Share2,
  ShieldAlert,
} from 'lucide-react';
import { LPU_CAMPUS_CENTER, LPU_CAMPUS_BOUNDS } from '../../data/campusBounds';
import { CAMPUS_3D_FOOTPRINTS, Campus3DFeature } from '../../data/campus3DFootprints';
import {
  CUSTOM_CAMPUS_BUILDINGS,
  getManualLabeledLocations,
  isManuallyRegisteredLabelLocation,
} from '../../data/customCampusBuildings';
import { campusRouteGraph } from '../../data/campusRouteGraph';
import { osmBuildingsService } from '../../services/osmBuildingsService';
import { roadNetworkService } from '../../services/roadNetworkService';
import { getWebGLStatus } from '../../utils/webglSupport';
import { CampusLocation, LocationCategory } from '../../types/location';
import { GeoPosition, RoutePlan, TurnInstruction } from '../../types/navigation';
import { createTurnHighlightElement } from '../../utils/turnHighlightMarker';
import { PublicCampusEvent } from '../../types/events';
import { RoadClosure } from '../../types/roadClosure';
import { LiveLocationShare } from '../../types/locationSharing';
import {
  addCampusBoundaryShadeLayers,
  addCampusBoundaryOutlineLayers,
  createCampusTerritoryLabelMarkers,
} from '../../utils/campusBoundaryMapLayers';
import { setMapLayerVisibilitySafe } from '../../utils/destinationFocusMode';
import { createRoboPark3DLayer, ROBO_PARK_3D_LAYER_ID } from '../../utils/roboPark3DLayer';
import {
  addSatelliteImageryLayer,
  isSatelliteTileError,
  ESRI_SATELLITE_SHORT_ATTRIBUTION,
  SATELLITE_MAX_CAMERA_ZOOM,
} from '../../utils/satelliteImagery';

const OPENFREEMAP_LIBERTY_STYLE_3D = 'https://tiles.openfreemap.org/styles/liberty';

const FALLBACK_RASTER_STYLE_3D: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    'osm-tiles': {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors | LPU 3D Campus',
      maxzoom: 19,
    },
  },
  layers: [
    {
      id: 'osm-base-layer',
      type: 'raster',
      source: 'osm-tiles',
      minzoom: 0,
      paint: {
        'raster-saturation': -0.15,
        'raster-contrast': 0.05,
        'raster-brightness-max': 0.96,
      },
    },
  ],
  light: {
    anchor: 'map',
    position: [1.35, 210, 35],
    color: '#ffffff',
    intensity: 0.72,
  },
};

const CUSTOM_BUILDING_IDS = new Set(CUSTOM_CAMPUS_BUILDINGS.map((b) => b.id));

/**
 * Deduplicates identical OSM building polygon rings inside CAMPUS_3D_FOOTPRINTS
 * so MapLibre never extrudes two coplanar side walls on top of each other (preventing z-fighting),
 * and computes stacked wall/roof heights so every building renders distinct walls & roof caps.
 */
function buildClean3DFootprintsGeoJson() {
  const seenPolygons = new Map<string, Campus3DFeature>();

  for (const feature of CAMPUS_3D_FOOTPRINTS.features) {
    const ring = feature.geometry?.coordinates?.[0];
    if (!ring || ring.length < 4) continue;
    const key = `${ring.length}:${ring
      .slice(0, 4)
      .map((pt) => `${pt[0].toFixed(6)},${pt[1].toFixed(6)}`)
      .join('|')}`;
    const existing = seenPolygons.get(key);
    if (!existing) {
      seenPolygons.set(key, feature);
    } else if (
      !existing.properties.isVerifiedCampusFacility &&
      feature.properties.isVerifiedCampusFacility
    ) {
      seenPolygons.set(key, feature);
    }
  }

  return {
    type: 'FeatureCollection' as const,
    features: Array.from(seenPolygons.values()).map((feature) => {
      const totalHeight = Math.max(8, feature.properties.height || 14);
      const wallHeight = Math.max(6, Number((totalHeight - 0.85).toFixed(2)));
      return {
        ...feature,
        properties: {
          ...feature.properties,
          height: totalHeight,
          wallHeight,
          roofBaseHeight: wallHeight,
          roofColor: feature.properties.accentColor || '#cbd5e1',
        },
      };
    }),
  };
}

function getRoboLabelOffsetY(zoom: number, pitch: number): number {
  const zoomFactor = Math.max(-0.3, Math.min(1.15, 16.8 - zoom));
  const statueTopMeters =
    1.1 * Math.max(9.5, Math.min(26, 13.5 * Math.pow(2, zoomFactor * 0.72)));
  const pxPerMeter = (512 * Math.pow(2, zoom)) / 34264000;
  const projectedHeightPx =
    statueTopMeters * pxPerMeter * Math.sin((Math.max(14, pitch) * Math.PI) / 180);
  return Math.round(projectedHeightPx + 14);
}

interface Campus3DMapProps {
  locations: CampusLocation[];
  selectedLocation: CampusLocation | null;
  focusedDestination?: CampusLocation | null;
  isDestinationFocused?: boolean;
  showAlternativeRoutes?: boolean;
  onSelectLocation: (loc: CampusLocation) => void;
  userPosition: GeoPosition | null;
  heading: number | null;
  selectedCategory?: LocationCategory | 'all';
  activeRoute?: RoutePlan | null;
  routeOptions?: RoutePlan[];
  selectedRouteIndex?: number;
  onSelectRouteOption?: (index: number) => void;
  isNavigating?: boolean;
  isFollowing?: boolean;
  onSetIsFollowing?: (following: boolean) => void;
  snappedCoords?: { lat: number; lng: number } | null;
  isOffRoute?: boolean;
  roadBearing?: number;
  traveledCoords?: { lat: number; lng: number }[];
  remainingCoords?: { lat: number; lng: number }[];
  upcomingTurn?: TurnInstruction | null;
  isNorthUp?: boolean;
  onToggleNorthUp?: () => void;
  events?: PublicCampusEvent[];
  selectedEvent?: PublicCampusEvent | null;
  onSelectEvent?: (event: PublicCampusEvent) => void;
  roadClosures?: RoadClosure[];
  onRecenterGps?: () => void;
  friendShare?: LiveLocationShare | null;
  onSelectFriend?: () => void;
  onOpenShareModal?: () => void;
  onOpenEmergencyModal?: () => void;
  onOpenEventsModal?: () => void;
  onFallbackTo2D?: () => void;
  isBottomSheetOpen?: boolean;
  isPreviewing?: boolean;
}

export const Campus3DMap: React.FC<Campus3DMapProps> = ({
  locations,
  selectedLocation,
  focusedDestination = null,
  isDestinationFocused,
  showAlternativeRoutes = false,
  onSelectLocation,
  userPosition,
  heading,
  selectedCategory = 'all',
  activeRoute = null,
  routeOptions = [],
  selectedRouteIndex = 0,
  onSelectRouteOption,
  isNavigating = false,
  isFollowing = true,
  onSetIsFollowing,
  snappedCoords = null,
  isOffRoute = false,
  roadBearing = 0,
  traveledCoords = [],
  remainingCoords = [],
  upcomingTurn = null,
  isNorthUp = false,
  events = [],
  selectedEvent = null,
  onSelectEvent,
  roadClosures = [],
  onRecenterGps,
  friendShare = null,
  onSelectFriend,
  onOpenShareModal,
  onOpenEmergencyModal,
  onOpenEventsModal,
  onFallbackTo2D,
  isBottomSheetOpen = false,
  isPreviewing = false,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const userMarkerRef = useRef<Marker | null>(null);
  const userMarkerElementRef = useRef<HTMLDivElement | null>(null);
  const destinationMarkerRef = useRef<Marker | null>(null);
  const destinationMarkerIdRef = useRef<string | null>(null);
  const parkingMarkerRef = useRef<Marker | null>(null);
  const parkingMarkerKeyRef = useRef<string | null>(null);
  const turnHighlightMarkerRef = useRef<Marker | null>(null);
  const friendMarkerRef = useRef<Marker | null>(null);
  const eventMarkersRef = useRef<Marker[]>([]);
  const buildingMarkersRef = useRef<Marker[]>([]);
  const roboMarkerRef = useRef<Marker | null>(null);
  const entranceMarkersRef = useRef<Marker[]>([]);
  const closureMarkersRef = useRef<Marker[]>([]);
  const geofenceLabelsRef = useRef<Marker[]>([]);

  const locationsRef = useRef(locations);
  locationsRef.current = locations;
  const onSelectLocationRef = useRef(onSelectLocation);
  onSelectLocationRef.current = onSelectLocation;
  const onSelectRouteOptionRef = useRef(onSelectRouteOption);
  onSelectRouteOptionRef.current = onSelectRouteOption;
  const lastFittedPreviewKeyRef = useRef<string | null>(null);
  const onSetIsFollowingRef = useRef(onSetIsFollowing);
  onSetIsFollowingRef.current = onSetIsFollowing;
  const selectedLocationRef = useRef(selectedLocation);
  selectedLocationRef.current = selectedLocation;

  const activeFocusDestination =
    focusedDestination ??
    selectedLocation ??
    (isPreviewing || isNavigating ? activeRoute?.destination ?? null : null);
  const isFocusActive = Boolean(isDestinationFocused ?? activeFocusDestination);

  const initialZoom = selectedLocation ? 17.8 : 17.2;
  const [bearing, setBearing] = useState<number>(-20);
  const [pitch, setPitch] = useState<number>(60);
  const [zoom, setZoom] = useState<number>(initialZoom);
  const [styleVersion, setStyleVersion] = useState<number>(0);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [satelliteError, setSatelliteError] = useState<boolean>(false);
  const [hoveredBuildingName, setHoveredBuildingName] = useState<string | null>(null);
  const selectedFeatureIdRef = useRef<string | null>(null);

  const prefersReducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const zoomTier = zoom < 15.6 ? 0 : zoom < 16.8 ? 1 : 2;

  // 1. Initialize MapLibre GL 3D Map with WebGL verification, vector basemap + raster fallback
  useEffect(() => {
    if (!mapContainerRef.current) return;

    const webglStatus = getWebGLStatus();
    if (!webglStatus.supported) {
      setWebglError(webglStatus.reason || 'WebGL is unavailable on this browser.');
      return;
    }
    setWebglError(null);

    const startLoc = selectedLocationRef.current;
    const initialCenter: [number, number] = startLoc?.coordinates
      ? [startLoc.coordinates.lng, startLoc.coordinates.lat]
      : [LPU_CAMPUS_CENTER.lng, LPU_CAMPUS_CENTER.lat];

    let map: MapLibreMap;
    try {
      map = new maplibregl.Map({
        container: mapContainerRef.current,
        style: OPENFREEMAP_LIBERTY_STYLE_3D,
        center: initialCenter,
        zoom: startLoc ? 17.8 : 17.2,
        pitch: 60,
        bearing: -20,
        maxPitch: 80,
        minZoom: 13.5,
        maxZoom: SATELLITE_MAX_CAMERA_ZOOM,
        maxTileCacheSize: 512,
        maxBounds: [
          [LPU_CAMPUS_BOUNDS.southWest.lng - 0.015, LPU_CAMPUS_BOUNDS.southWest.lat - 0.015],
          [LPU_CAMPUS_BOUNDS.northEast.lng + 0.015, LPU_CAMPUS_BOUNDS.northEast.lat + 0.015],
        ],
        attributionControl: false,
      });
    } catch (err: any) {
      setWebglError(err?.message || 'Unable to initialize 3D WebGL map context.');
      return;
    }

    mapRef.current = map;
    let isDisposed = false;
    let isStyleConfigured = false;
    let fallbackTriggered = false;
    let fallbackTimeoutId: ReturnType<typeof setTimeout> | null = null;

    // Track camera parameters cleanly for UI controls & HUD
    map.on('rotate', () => setBearing(Math.round(map.getBearing())));
    map.on('pitch', () => setPitch(Math.round(map.getPitch())));
    map.on('zoom', () => setZoom(Number(map.getZoom().toFixed(1))));

    // Handle runtime WebGL context loss on mobile/desktop GPUs
    const handleContextLost = (e: Event) => {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      setWebglError('3D graphics context was lost or suspended by the browser.');
    };
    const canvas = map.getCanvas();
    canvas?.addEventListener('webglcontextlost', handleContextLost);

    // Detect manual user map pan/drag during navigation to allow free route exploration
    const handleUserDrag = () => {
      onSetIsFollowingRef.current?.(false);
    };
    map.on('dragstart', handleUserDrag);
    map.on('rotatestart', handleUserDrag);
    map.on('pitchstart', handleUserDrag);

    const setupLayers = () => {
      if (isDisposed || isStyleConfigured) return;
      isStyleConfigured = true;
      if (fallbackTimeoutId !== null) {
        clearTimeout(fallbackTimeoutId);
        fallbackTimeoutId = null;
      }

      // Hide all external basemap symbol/POI/OSM building names and generic extrusions so ONLY manually added building labels appear
      try {
        const currentStyle = map.getStyle();
        if (currentStyle?.layers) {
          for (const layer of currentStyle.layers) {
            if (
              layer.type === 'symbol' ||
              layer.type === 'fill-extrusion' ||
              layer.id.toLowerCase().includes('building-3d') ||
              layer.id.toLowerCase().includes('housenumber')
            ) {
              if (map.getLayer(layer.id)) {
                map.removeLayer(layer.id);
              }
            }
          }
        }
      } catch {
        // Ignore style layer pruning errors on minimal fallback styles
      }

      try {
        map.setLight({
          anchor: 'map',
          position: [1.35, 210, 35],
          color: '#ffffff',
          intensity: 0.72,
        });
      } catch {
        // Ignore if light API unsupported on current style phase
      }

      // -1. Progressive-Zoom Satellite Imagery Ground Layer (beneath boundaries, roads & 3D buildings)
      addSatelliteImageryLayer(map, {
        sourceId: 'campus-satellite-3d',
        layerId: 'campus-satellite-layer-3d',
        visible: true,
        opacity: 1,
      });

      // 0. Campus Geofencing Boundary Shade & Territory Labels
      addCampusBoundaryShadeLayers(map, '-3d');
      if (map.getLayer('campus-boundary-inside-fill-3d')) {
        map.setPaintProperty('campus-boundary-inside-fill-3d', 'fill-opacity', 0);
      }
      if (map.getLayer('campus-outside-mask-fill-3d')) {
        map.setPaintProperty('campus-outside-mask-fill-3d', 'fill-opacity', 0.08);
      }
      geofenceLabelsRef.current.forEach((m) => m.remove());
      geofenceLabelsRef.current = createCampusTerritoryLabelMarkers(map);

      // 1. Crisp OSM Campus Highways & Pedestrian Walkways (building-safe display geometry over terrain)
      const highwaysGeoJson = osmBuildingsService.getDisplayHighwaysGeoJson();
      if (!map.getSource('campus-osm-highways-3d')) {
        map.addSource('campus-osm-highways-3d', {
          type: 'geojson',
          data: highwaysGeoJson as any,
        });
      }

      if (!map.getLayer('campus-highways-walkways-3d')) {
        map.addLayer({
          id: 'campus-highways-walkways-3d',
          type: 'line',
          source: 'campus-osm-highways-3d',
          filter: ['in', 'highway', 'footway', 'pedestrian', 'path', 'living_street'],
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#38bdf8',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.3, 17, 2.5, 19, 3.8],
            'line-dasharray': [2, 1.5],
            'line-opacity': 0.86,
          },
        });
      }

      if (!map.getLayer('campus-highways-roads-casing-3d')) {
        map.addLayer({
          id: 'campus-highways-roads-casing-3d',
          type: 'line',
          source: 'campus-osm-highways-3d',
          filter: ['!in', 'highway', 'footway', 'pedestrian', 'path', 'living_street'],
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#475569',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 3, 17, 5.5, 19, 8.5],
            'line-opacity': 0.42,
          },
        });
      }

      if (!map.getLayer('campus-highways-roads-3d')) {
        map.addLayer({
          id: 'campus-highways-roads-3d',
          type: 'line',
          source: 'campus-osm-highways-3d',
          filter: ['!in', 'highway', 'footway', 'pedestrian', 'path', 'living_street'],
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#f8fafc',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.8, 17, 3.8, 19, 6.2],
            'line-opacity': 0.62,
          },
        });
      }

      // 2. Deduplicated 3D Building Footprints (All ~179 Unique Campus Buildings, Walls + Roof Caps)
      if (!map.getSource('campus-footprints')) {
        map.addSource('campus-footprints', {
          type: 'geojson',
          data: buildClean3DFootprintsGeoJson() as any,
          promoteId: 'id',
        });
      }

      // 2a. Ground Ambient Shadow Offset beneath Buildings
      if (!map.getLayer('campus-3d-building-shadows')) {
        map.addLayer({
          id: 'campus-3d-building-shadows',
          type: 'fill',
          source: 'campus-footprints',
          paint: {
            'fill-color': 'rgba(15, 23, 42, 0.22)',
            'fill-translate': [5, 5],
            'fill-translate-anchor': 'map',
          },
        });
      }

      // 2b. Crisp Ground Foundation Outline
      if (!map.getLayer('campus-3d-buildings-base')) {
        map.addLayer({
          id: 'campus-3d-buildings-base',
          type: 'line',
          source: 'campus-footprints',
          paint: {
            'line-color': 'rgba(15, 23, 42, 0.32)',
            'line-width': 1.4,
          },
        });
      }

      // 2c. Volumetric 3D Building Walls (0 -> wallHeight)
      if (!map.getLayer('campus-3d-buildings')) {
        map.addLayer({
          id: 'campus-3d-buildings',
          type: 'fill-extrusion',
          source: 'campus-footprints',
          paint: {
            'fill-extrusion-color': [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              '#007AFF',
              ['boolean', ['feature-state', 'hovered'], false],
              '#38bdf8',
              ['get', 'color'],
            ],
            'fill-extrusion-height': ['get', 'wallHeight'],
            'fill-extrusion-base': ['get', 'baseHeight'],
            'fill-extrusion-opacity': 0.97,
            'fill-extrusion-vertical-gradient': true,
          },
        });
      }

      // 2d. Stacked Roof Cornice Cap (wallHeight -> height, zero coplanar wall overlap)
      if (!map.getLayer('campus-3d-building-roofs')) {
        map.addLayer({
          id: 'campus-3d-building-roofs',
          type: 'fill-extrusion',
          source: 'campus-footprints',
          paint: {
            'fill-extrusion-color': [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              '#2563eb',
              ['boolean', ['feature-state', 'hovered'], false],
              '#0284c7',
              ['get', 'roofColor'],
            ],
            'fill-extrusion-height': ['get', 'height'],
            'fill-extrusion-base': ['get', 'roofBaseHeight'],
            'fill-extrusion-opacity': 0.99,
            'fill-extrusion-vertical-gradient': false,
          },
        });
      }

      // 3. Campus Geofencing Perimeter Border (above base ground, beneath active route)
      addCampusBoundaryOutlineLayers(map, '-3d');

      // 3b. Alternative Candidate Route Sources & Layers (dashed blue beneath selected active route)
      if (!map.getSource('alternative-routes-3d')) {
        map.addSource('alternative-routes-3d', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: [],
          },
        });
      }

      if (!map.getLayer('alternative-routes-3d-casing')) {
        map.addLayer({
          id: 'alternative-routes-3d-casing',
          type: 'line',
          source: 'alternative-routes-3d',
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 4.5, 17, 6.5, 19, 8.5],
            'line-opacity': 0.65,
          },
        });
      }

      if (!map.getLayer('alternative-routes-3d-line')) {
        map.addLayer({
          id: 'alternative-routes-3d-line',
          type: 'line',
          source: 'alternative-routes-3d',
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': '#60a5fa',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2.5, 17, 3.8, 19, 5],
            'line-dasharray': [2.2, 1.8],
            'line-opacity': 0.72,
          },
        });
      }

      if (!map.getLayer('alternative-routes-3d-hit')) {
        map.addLayer({
          id: 'alternative-routes-3d-hit',
          type: 'line',
          source: 'alternative-routes-3d',
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': '#2563EB',
            'line-width': 22,
            'line-opacity': 0.01,
          },
        });
      }

      // 4. Active Route GeoJSON Source with multi-segment styling
      if (!map.getSource('active-route-3d')) {
        map.addSource('active-route-3d', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: [],
          },
        });
      }

      if (!map.getLayer('route-line-casing')) {
        map.addLayer({
          id: 'route-line-casing',
          type: 'line',
          source: 'active-route-3d',
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': '#FFFFFF',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 7, 17, 10, 19, 13],
            'line-opacity': 0.95,
          },
        });
      }

      if (!map.getLayer('route-line-traveled')) {
        map.addLayer({
          id: 'route-line-traveled',
          type: 'line',
          source: 'active-route-3d',
          filter: ['==', ['get', 'segment'], 'traveled'],
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': '#94A3B8',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 4, 17, 5.5, 19, 8],
            'line-opacity': 0.8,
          },
        });
      }

      if (!map.getLayer('route-line-remaining')) {
        map.addLayer({
          id: 'route-line-remaining',
          type: 'line',
          source: 'active-route-3d',
          filter: ['!=', ['get', 'segment'], 'traveled'],
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': '#1A73E8',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 4.5, 17, 7, 19, 10],
            'line-opacity': 1.0,
          },
        });
      }

      if (!map.getSource('origin-route-approach-3d')) {
        map.addSource('origin-route-approach-3d', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: [],
          },
        });
      }

      if (!map.getLayer('origin-route-approach-line-3d')) {
        map.addLayer({
          id: 'origin-route-approach-line-3d',
          type: 'line',
          source: 'origin-route-approach-3d',
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
          },
          paint: {
            'line-color': '#64748b',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2, 17, 3, 19, 4],
            'line-dasharray': [2, 2],
            'line-opacity': 0.85,
          },
        });
      }

      // 5. Robo Park LPU 3D Robot Sculpture Landmark Layer (WebGL 3D custom mesh, zero external 3D libs)
      const roboParkSeed = CUSTOM_CAMPUS_BUILDINGS.find((b) => b.id === 'robo-park');
      if (roboParkSeed?.coordinates && !map.getLayer(ROBO_PARK_3D_LAYER_ID)) {
        map.addLayer(createRoboPark3DLayer(map, roboParkSeed.coordinates), 'route-line-casing');
      }

      setStyleVersion((v) => v + 1);
    };

    const switchToRasterFallback = () => {
      if (isDisposed || isStyleConfigured || fallbackTriggered) return;
      fallbackTriggered = true;
      try {
        map.setStyle(FALLBACK_RASTER_STYLE_3D);
        map.once('style.load', setupLayers);
      } catch {
        // Ignore fallback transition error if disposed
      }
    };

    map.on('load', setupLayers);

    map.on('error', (e: any) => {
      const msg = String(e?.error?.message || e?.message || '').toLowerCase();
      if (msg.includes('webgl')) {
        setWebglError('WebGL rendering error detected on this device.');
        return;
      }
      if (isSatelliteTileError(e, 'campus-satellite-3d')) {
        setSatelliteError(true);
        if (map.getLayer('campus-satellite-layer-3d')) {
          map.setLayoutProperty('campus-satellite-layer-3d', 'visibility', 'none');
        }
        return;
      }
      if (!isStyleConfigured && (msg.includes('style') || msg.includes('openfreemap') || msg.includes('fetch'))) {
        switchToRasterFallback();
      }
    });

    // Safety timeout in case vector stylesheet CDN stalls completely
    fallbackTimeoutId = setTimeout(() => {
      if (!isStyleConfigured) {
        switchToRasterFallback();
      }
    }, 4500);

    // Register interactive handlers ONCE using fresh refs (prevents stale closures or duplicate bindings)
    const roboParkSeedStatic = CUSTOM_CAMPUS_BUILDINGS.find((b) => b.id === 'robo-park');

    const handleBuildingFeatureSelect = (e: MapLayerMouseEvent) => {
      const altHits = map.getLayer('alternative-routes-3d-hit')
        ? map.queryRenderedFeatures(e.point, { layers: ['alternative-routes-3d-hit'] })
        : [];
      if (altHits.length > 0) return;
      if (!e.features || e.features.length === 0) return;
      const feature = e.features[0];
      const props = (feature.properties || {}) as Record<string, any>;
      const buildingId = props.id;
      const osmId = props.osmId;
      const currentLocs = locationsRef.current;

      const osmMatches = currentLocs.filter(
        (l) => l.id === buildingId || (osmId && (l.id === `osm-bld-${osmId}` || (l as any).osmId === osmId))
      );
      const match = osmMatches.sort((a, b) => {
        const prioA = a.verificationStatus === 'user_confirmed_candidate' ? 0 : 1;
        const prioB = b.verificationStatus === 'user_confirmed_candidate' ? 0 : 1;
        if (prioA !== prioB) return prioA - prioB;
        const dA = a.coordinates
          ? Math.hypot(a.coordinates.lat - e.lngLat.lat, a.coordinates.lng - e.lngLat.lng)
          : 999;
        const dB = b.coordinates
          ? Math.hypot(b.coordinates.lat - e.lngLat.lat, b.coordinates.lng - e.lngLat.lng)
          : 999;
        return dA - dB;
      })[0];
      if (match) {
        onSelectLocationRef.current(match);
        return;
      }

      if (osmId) {
        let centroidLat = e.lngLat.lat;
        let centroidLng = e.lngLat.lng;
        if (props.center) {
          try {
            const c = typeof props.center === 'string' ? JSON.parse(props.center) : props.center;
            if (Array.isArray(c) && c.length >= 2) {
              centroidLng = c[0];
              centroidLat = c[1];
            }
          } catch {}
        }

        const rawName = String(props.name || '');
        const hasReadableName =
          Boolean(rawName) &&
          !rawName.startsWith('Building 422') &&
          !rawName.startsWith('Building 1300') &&
          !rawName.startsWith('Building 425') &&
          !rawName.startsWith('osm_');

        onSelectLocationRef.current({
          id: buildingId || `osm-bld-${osmId}`,
          name: hasReadableName ? rawName : `Campus Building (OSM Way ${osmId})`,
          shortName: hasReadableName ? props.shortName || rawName : `Building (Way ${osmId})`,
          category: (props.category as LocationCategory) || 'academic',
          coordinates: { lat: centroidLat, lng: centroidLng },
          verificationStatus: 'verified_osm',
          isVerified: hasReadableName,
          description: hasReadableName
            ? `Verified OpenStreetMap university facility: ${rawName}. Estimated 3D structure: ${props.floors || 3} floors.`
            : `Verified OpenStreetMap 3D building footprint (Way ID: ${osmId}). Official university block numbering awaits on-ground survey.`,
          features: [
            `OSM Way ID: ${osmId}`,
            props.floors ? `Estimated Height: ${props.floors} floors` : '3D Volumetric Building',
            'OpenStreetMap Geographic Footprint',
          ],
          source: `OpenStreetMap Way ${osmId}`,
          tags: [rawName.toLowerCase(), 'building', 'osm', String(osmId)].filter(Boolean),
          roadConnectivityStatus: 'pending_verification',
        });
      }
    };

    map.on('click', (e: MapLayerMouseEvent) => {
      const altHits = map.getLayer('alternative-routes-3d-hit')
        ? map.queryRenderedFeatures(e.point, { layers: ['alternative-routes-3d-hit'] })
        : [];
      if (altHits.length > 0) return;
      if (!roboParkSeedStatic?.coordinates) return;
      const dLat = (e.lngLat.lat - roboParkSeedStatic.coordinates.lat) * 111320;
      const dLng =
        (e.lngLat.lng - roboParkSeedStatic.coordinates.lng) *
        111320 *
        Math.cos((roboParkSeedStatic.coordinates.lat * Math.PI) / 180);
      if (Math.hypot(dLat, dLng) <= 18) {
        const match = locationsRef.current.find((l) => l.id === 'robo-park') || roboParkSeedStatic;
        onSelectLocationRef.current(match);
      }
    });

    map.on('click', 'alternative-routes-3d-hit', (e: MapLayerMouseEvent) => {
      const idx = Number(e.features?.[0]?.properties?.routeIndex);
      if (Number.isFinite(idx)) {
        onSelectRouteOptionRef.current?.(idx);
      }
    });
    map.on('mouseenter', 'alternative-routes-3d-hit', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'alternative-routes-3d-hit', () => {
      map.getCanvas().style.cursor = '';
    });

    map.on('click', 'campus-3d-buildings', handleBuildingFeatureSelect);
    map.on('click', 'campus-3d-building-roofs', handleBuildingFeatureSelect);

    let currentHoveredId: string | number | null = null;
    const handleHoverMove = (e: MapLayerMouseEvent) => {
      if (!e.features || e.features.length === 0) return;

      const feature = e.features[0];
      const featureId = feature.id ?? feature.properties?.id;
      const osmId = feature.properties?.osmId;
      const manualMatches = locationsRef.current.filter(
        (l) =>
          isManuallyRegisteredLabelLocation(l) &&
          (l.id === feature.properties?.id || (osmId && l.osmId === osmId))
      );
      const match = manualMatches.sort((a, b) => {
        const dA = a.coordinates
          ? Math.hypot(a.coordinates.lat - e.lngLat.lat, a.coordinates.lng - e.lngLat.lng)
          : 999;
        const dB = b.coordinates
          ? Math.hypot(b.coordinates.lat - e.lngLat.lat, b.coordinates.lng - e.lngLat.lng)
          : 999;
        return dA - dB;
      })[0];
      const isManual = Boolean(match);
      const name = isManual ? match?.shortName || match?.name || null : null;

      map.getCanvas().style.cursor = 'pointer';
      setHoveredBuildingName(name);

      if (currentHoveredId !== featureId && featureId !== undefined) {
        if (currentHoveredId !== null) {
          try {
            map.setFeatureState(
              { source: 'campus-footprints', id: currentHoveredId },
              { hovered: false }
            );
          } catch {}
        }
        currentHoveredId = featureId;
        try {
          map.setFeatureState(
            { source: 'campus-footprints', id: featureId },
            { hovered: true }
          );
        } catch {}
      }
    };

    const handleHoverLeave = () => {
      map.getCanvas().style.cursor = '';
      if (currentHoveredId !== null) {
        try {
          map.setFeatureState(
            { source: 'campus-footprints', id: currentHoveredId },
            { hovered: false }
          );
        } catch {}
        currentHoveredId = null;
      }
      setHoveredBuildingName(null);
    };

    map.on('mousemove', 'campus-3d-buildings', handleHoverMove);
    map.on('mousemove', 'campus-3d-building-roofs', handleHoverMove);
    map.on('mouseleave', 'campus-3d-buildings', handleHoverLeave);
    map.on('mouseleave', 'campus-3d-building-roofs', handleHoverLeave);

    const unsubRoadNetwork3d = roadNetworkService.subscribe(() => {
      const src = map.getSource('campus-osm-highways-3d') as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(osmBuildingsService.getDisplayHighwaysGeoJson() as any);
      }
    });

    return () => {
      isDisposed = true;
      unsubRoadNetwork3d();
      if (fallbackTimeoutId !== null) {
        clearTimeout(fallbackTimeoutId);
      }
      canvas?.removeEventListener('webglcontextlost', handleContextLost);

      buildingMarkersRef.current.forEach((m) => m.remove());
      buildingMarkersRef.current = [];
      roboMarkerRef.current = null;
      entranceMarkersRef.current.forEach((m) => m.remove());
      entranceMarkersRef.current = [];
      geofenceLabelsRef.current.forEach((m) => m.remove());
      geofenceLabelsRef.current = [];
      eventMarkersRef.current.forEach((m) => m.remove());
      eventMarkersRef.current = [];
      closureMarkersRef.current.forEach((m) => m.remove());
      closureMarkersRef.current = [];
      destinationMarkerRef.current?.remove();
      destinationMarkerRef.current = null;
      destinationMarkerIdRef.current = null;
      parkingMarkerRef.current?.remove();
      parkingMarkerRef.current = null;
      parkingMarkerKeyRef.current = null;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      userMarkerElementRef.current = null;
      friendMarkerRef.current?.remove();
      friendMarkerRef.current = null;

      try {
        if (map.getLayer(ROBO_PARK_3D_LAYER_ID)) {
          map.removeLayer(ROBO_PARK_3D_LAYER_ID);
        }
      } catch {}
      try {
        map.remove();
      } catch {}
      mapRef.current = null;
    };
  }, []);

    // 2. Render Floating 3D Building Labels (Strictly Manually Added Custom Buildings Only)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;

    buildingMarkersRef.current.forEach((m) => m.remove());
    buildingMarkersRef.current = [];
    roboMarkerRef.current = null;

    // Single source of truth: only display manually registered labels (exclude legacy shared Block 26/27 entries)
    const manualLocations = getManualLabeledLocations(locations).filter(
      (loc) => loc.coordinates !== undefined && loc.id !== 'block-26' && loc.id !== 'block-27'
    );

    const visibleLocations = manualLocations.filter((loc) => {
      if (isFocusActive && activeFocusDestination) {
        return loc.id === activeFocusDestination.id;
      }
      if (selectedLocation?.id === loc.id) return true;
      if (activeRoute?.destination?.id === loc.id) return true;
      if (selectedCategory !== 'all') return loc.category === selectedCategory;
      return true;
    });

    if (
      isFocusActive &&
      activeFocusDestination &&
      activeFocusDestination.coordinates &&
      activeFocusDestination.id !== 'block-26' &&
      activeFocusDestination.id !== 'block-27' &&
      !visibleLocations.some((loc) => loc.id === activeFocusDestination.id)
    ) {
      visibleLocations.push(activeFocusDestination);
    }

    visibleLocations.forEach((loc) => {
      const isSelected = activeFocusDestination?.id === loc.id;
      const isRoboPark = loc.id === 'robo-park';
      const markerCoords: [number, number] = [loc.coordinates!.lng, loc.coordinates!.lat];
      const displayName = loc.shortName || loc.name;

      const el = document.createElement('div');
      el.className = 'group pointer-events-auto cursor-pointer select-none';
      el.innerHTML = `
        <div class="transition-transform duration-150 origin-bottom group-hover:scale-105 px-2.5 py-1 rounded-full ${
          isSelected
            ? 'bg-slate-900 text-white shadow-md ring-2 ring-blue-500/50'
            : isRoboPark
            ? 'bg-gradient-to-r from-slate-800 via-slate-700 to-slate-800 text-white shadow-lg ring-1 ring-sky-400/50 border border-slate-300/60'
            : 'bg-white/95 dark:bg-slate-900/95 text-slate-800 dark:text-slate-100 backdrop-blur-xl shadow-[0_2px_10px_rgba(0,0,0,0.08)] border border-black/[0.08] dark:border-white/[0.10]'
        } flex items-center space-x-1.5 text-[11px] font-medium whitespace-nowrap">
          ${
            loc.id === 'lpu-helipad'
              ? '<span class="w-3.5 h-3.5 rounded-full bg-sky-600 text-white text-[9px] font-bold flex items-center justify-center">H</span>'
              : loc.id === 'campus-block-41'
              ? '<span class="text-xs leading-none" aria-hidden="true">🍵</span>'
              : loc.id === 'campus-food-court'
              ? '<span class="text-xs leading-none" aria-hidden="true">🍔</span>'
              : loc.id === 'campus-sports-complex'
              ? '<span class="w-2 h-2 rounded-full bg-emerald-500"></span>'
              : loc.category === 'hostel_girls'
              ? '<span class="w-2 h-2 rounded-full bg-rose-500"></span>'
              : loc.category === 'hostel_boys'
              ? '<span class="w-2 h-2 rounded-full bg-sky-500"></span>'
              : isRoboPark
              ? '<svg class="w-3.5 h-3.5 flex-shrink-0" viewBox="0 0 24 24" fill="none"><rect x="4" y="5" width="16" height="13" rx="4" fill="#e2e8f0"/><rect x="6.5" y="8" width="11" height="5" rx="2" fill="#0f172a"/><circle cx="9.6" cy="10.5" r="1.2" fill="#7dd3fc"/><circle cx="14.4" cy="10.5" r="1.2" fill="#7dd3fc"/></svg>'
              : `<span class="w-1.5 h-1.5 rounded-full ${isSelected ? 'bg-blue-400' : 'bg-slate-500'}"></span>`
          }
          <span>${displayName}</span>
        </div>
      `;

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectLocationRef.current(loc);
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: 'bottom',
        offset: isRoboPark ? [0, -getRoboLabelOffsetY(map.getZoom(), map.getPitch())] : [0, 0],
      })
        .setLngLat(markerCoords)
        .addTo(map);

      if (isRoboPark) {
        roboMarkerRef.current = marker;
      }
      buildingMarkersRef.current.push(marker);
    });

    // 2b. Render Entrance Marker only for Manually Registered Locations when Selected / Active Route Destination
    entranceMarkersRef.current.forEach((m) => m.remove());
    entranceMarkersRef.current = [];

    const gateTargets = [selectedLocation, activeRoute?.destination].filter(
      (loc, idx, arr): loc is CampusLocation =>
        Boolean(loc) &&
        isManuallyRegisteredLabelLocation(loc!) &&
        arr.findIndex((item) => item?.id === loc!.id) === idx
    );

    gateTargets.forEach((loc) => {
      const entrance =
        loc.entranceCoordinates ||
        (loc.proposedEntrance ? { lat: loc.proposedEntrance.lat, lng: loc.proposedEntrance.lng } : null);
      if (!entrance) return;

      const isConfirmed = Boolean(loc.isEntranceConfirmed);
      const isSelected = selectedLocation?.id === loc.id;

      const gateLabel = loc.id === 'building-41'
        ? 'Building 41 Gate'
        : loc.blockNumber
        ? `B-${loc.blockNumber} Gate`
        : 'Entrance Gate';

      const el = document.createElement('div');
      el.className = 'group pointer-events-auto cursor-pointer select-none';
      el.style.zIndex = isSelected ? '30' : '';
      el.innerHTML = `
        <div class="transition-transform duration-150 origin-bottom group-hover:scale-110 ${
          isSelected ? 'scale-110' : ''
        } px-2.5 py-1 rounded-full ${
          isConfirmed
            ? 'bg-emerald-600 text-white shadow-lg ring-2 ring-emerald-400/60'
            : 'bg-amber-600 text-white shadow-lg ring-2 ring-amber-400/60'
        } ${
        isSelected ? 'ring-2 ring-white shadow-emerald-600/50' : ''
      } flex items-center space-x-1.5 text-[10px] font-bold whitespace-nowrap">
          <svg class="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M13.8 12H3"/>
          </svg>
          <span>${gateLabel}</span>
        </div>
      `;

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectLocationRef.current(loc);
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: 'bottom',
      })
        .setLngLat([entrance.lng, entrance.lat])
        .addTo(map);

      entranceMarkersRef.current.push(marker);
    });
  }, [selectedCategory, locations, selectedLocation, activeRoute?.destination?.id, activeFocusDestination, isFocusActive, zoomTier, styleVersion]);

  // 2c. Synchronize centralized Destination Focus Mode layers & boundary annotations in 3D
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;

    setMapLayerVisibilitySafe(map, 'campus-highways-walkways-3d', !isFocusActive);
    setMapLayerVisibilitySafe(map, 'campus-boundary-outline-halo-3d', !isFocusActive);
    setMapLayerVisibilitySafe(map, 'campus-boundary-outline-3d', !isFocusActive);

    geofenceLabelsRef.current.forEach((m) => {
      m.getElement().style.display = isFocusActive ? 'none' : '';
    });
  }, [styleVersion, isFocusActive]);

  // 2c. Keep Robo Park LPU pill positioned cleanly above 3D antenna tips on zoom/pitch changes without rebuilding DOM markers
  useEffect(() => {
    if (!roboMarkerRef.current) return;
    roboMarkerRef.current.setOffset([0, -getRoboLabelOffsetY(zoom, pitch)]);
  }, [zoom, pitch]);

  // 3. Highlight Selected Building & Smooth 3D Camera Flight (Non-navigating mode)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0 || isNavigating) return;

    if (selectedFeatureIdRef.current) {
      try {
        map.setFeatureState(
          { source: 'campus-footprints', id: selectedFeatureIdRef.current },
          { selected: false }
        );
      } catch {}
      selectedFeatureIdRef.current = null;
    }

    if (!selectedLocation || !selectedLocation.coordinates) return;

    const matchedFeature = CAMPUS_3D_FOOTPRINTS.features.find(
      (f) => f.properties.id === selectedLocation.id
    );

    const targetCoords: [number, number] =
      selectedLocation.entranceCoordinates && matchedFeature
        ? [
            (selectedLocation.entranceCoordinates.lng + matchedFeature.properties.center[0]) / 2,
            (selectedLocation.entranceCoordinates.lat + matchedFeature.properties.center[1]) / 2,
          ]
        : selectedLocation.entranceCoordinates
        ? [selectedLocation.entranceCoordinates.lng, selectedLocation.entranceCoordinates.lat]
        : CUSTOM_BUILDING_IDS.has(selectedLocation.id)
        ? [selectedLocation.coordinates.lng, selectedLocation.coordinates.lat]
        : matchedFeature
        ? matchedFeature.properties.center
        : [selectedLocation.coordinates.lng, selectedLocation.coordinates.lat];

    if (matchedFeature) {
      selectedFeatureIdRef.current = matchedFeature.id;
      try {
        map.setFeatureState(
          { source: 'campus-footprints', id: matchedFeature.id },
          { selected: true }
        );
      } catch {}
    }

    map.flyTo({
      center: targetCoords,
      zoom: 18.2,
      pitch: 62,
      bearing: map.getBearing() || -15,
      speed: prefersReducedMotion ? 10 : 1.2,
      curve: 1.4,
      essential: true,
    });
  }, [selectedLocation, isNavigating, styleVersion, prefersReducedMotion]);

  // 4. Synchronize Active Route Polyline (Traveled vs Remaining) and Destination Entrance Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;

    const source = map.getSource('active-route-3d') as maplibregl.GeoJSONSource | undefined;
    const altSource = map.getSource('alternative-routes-3d') as maplibregl.GeoJSONSource | undefined;
    const originApproachSource = map.getSource('origin-route-approach-3d') as maplibregl.GeoJSONSource | undefined;
    if (!source) return;

    if (!activeRoute || activeRoute.pathCoordinates.length < 2) {
      lastFittedPreviewKeyRef.current = null;
      source.setData({
        type: 'FeatureCollection',
        features: [],
      });
      if (altSource) {
        altSource.setData({
          type: 'FeatureCollection',
          features: [],
        });
      }
      if (originApproachSource) {
        originApproachSource.setData({
          type: 'FeatureCollection',
          features: [],
        });
      }
      if (destinationMarkerRef.current) {
        destinationMarkerRef.current.remove();
        destinationMarkerRef.current = null;
        destinationMarkerIdRef.current = null;
      }
      if (parkingMarkerRef.current) {
        parkingMarkerRef.current.remove();
        parkingMarkerRef.current = null;
        parkingMarkerKeyRef.current = null;
      }
      if (turnHighlightMarkerRef.current) {
        turnHighlightMarkerRef.current.remove();
        turnHighlightMarkerRef.current = null;
      }
      return;
    }

    if (turnHighlightMarkerRef.current) {
      turnHighlightMarkerRef.current.remove();
      turnHighlightMarkerRef.current = null;
    }

    if (altSource) {
      const altFeatures =
        Boolean(showAlternativeRoutes) && !isNavigating && routeOptions.length > 1
          ? routeOptions
              .map((opt, idx) => ({ opt, idx }))
              .filter(
                ({ opt, idx }) =>
                  idx !== selectedRouteIndex &&
                  opt.status === 'available' &&
                  opt.pathCoordinates.length > 1
              )
              .map(({ opt, idx }) => ({
                type: 'Feature' as const,
                properties: {
                  routeIndex: idx,
                  corridorLabel: opt.corridorLabel || '',
                },
                geometry: {
                  type: 'LineString' as const,
                  coordinates: opt.pathCoordinates.map((c) => [c.lng, c.lat]),
                },
              }))
          : [];
      altSource.setData({
        type: 'FeatureCollection',
        features: altFeatures,
      });
    }

    const features: any[] = [];

    // Traveled segment (behind user)
    if (traveledCoords && traveledCoords.length > 1) {
      features.push({
        type: 'Feature',
        properties: { segment: 'traveled' },
        geometry: {
          type: 'LineString',
          coordinates: traveledCoords.map((c) => [c.lng, c.lat]),
        },
      });
    }

    // Remaining segment (ahead of user)
    if (remainingCoords && remainingCoords.length > 1) {
      features.push({
        type: 'Feature',
        properties: { segment: 'remaining' },
        geometry: {
          type: 'LineString',
          coordinates: remainingCoords.map((c) => [c.lng, c.lat]),
        },
      });
    } else {
      features.push({
        type: 'Feature',
        properties: { segment: 'remaining' },
        geometry: {
          type: 'LineString',
          coordinates: activeRoute.pathCoordinates.map((c) => [c.lng, c.lat]),
        },
      });
    }

    source.setData({
      type: 'FeatureCollection',
      features,
    });

    if (originApproachSource) {
      if (activeRoute.originApproachCoordinates && activeRoute.originApproachCoordinates.length === 2) {
        originApproachSource.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: activeRoute.originApproachCoordinates.map((c) => [c.lng, c.lat]),
              },
              properties: {},
            },
          ],
        });
      } else {
        originApproachSource.setData({
          type: 'FeatureCollection',
          features: [],
        });
      }
    }

    // Dynamic Parking Endpoint Marker in 3D (ground-anchored at activeRoute.parkingArrival.coordinates)
    const parkingInfo = activeRoute.parkingArrival;
    if (parkingInfo?.coordinates) {
      const pkgKey = `${styleVersion}:${parkingInfo.nodeId}:${parkingInfo.name}:${parkingInfo.coordinates.lat}:${parkingInfo.coordinates.lng}`;
      if (!parkingMarkerRef.current || parkingMarkerKeyRef.current !== pkgKey) {
        if (parkingMarkerRef.current) {
          parkingMarkerRef.current.remove();
        }
        const pkgEl = document.createElement('div');
        pkgEl.className = 'pointer-events-none select-none';
        pkgEl.dataset.testid = 'parking-endpoint-marker-3d';
        pkgEl.style.zIndex = '31';
        const wrapper = document.createElement('div');
        wrapper.className = 'flex flex-col items-center';
        const badge = document.createElement('div');
        badge.className =
          'px-2.5 py-1 rounded-full bg-amber-600 text-white font-extrabold text-[11px] shadow-2xl flex items-center gap-1.5 border-2 border-white whitespace-nowrap';
        const pIcon = document.createElement('span');
        pIcon.className =
          'w-3.5 h-3.5 rounded bg-white text-amber-700 font-black text-[9px] flex items-center justify-center leading-none';
        pIcon.textContent = 'P';
        const pText = document.createElement('span');
        pText.textContent = parkingInfo.name;
        badge.appendChild(pIcon);
        badge.appendChild(pText);
        const stem = document.createElement('div');
        stem.className = 'w-1 h-2.5 bg-amber-600 shadow-sm';
        wrapper.appendChild(badge);
        wrapper.appendChild(stem);
        pkgEl.appendChild(wrapper);

        parkingMarkerKeyRef.current = pkgKey;
        parkingMarkerRef.current = new maplibregl.Marker({
          element: pkgEl,
          anchor: 'bottom',
          offset: [0, 0],
        })
          .setLngLat([parkingInfo.coordinates.lng, parkingInfo.coordinates.lat])
          .addTo(map);
      } else {
        parkingMarkerRef.current.setLngLat([parkingInfo.coordinates.lng, parkingInfo.coordinates.lat]);
      }
    } else if (parkingMarkerRef.current) {
      parkingMarkerRef.current.remove();
      parkingMarkerRef.current = null;
      parkingMarkerKeyRef.current = null;
    }

    // Destination Entrance Pin in 3D (placed at route endpoint for Robo Park so robot sculpture remains unobstructed)
    const isRoboDest = activeRoute.destination.id === 'robo-park';
    const routeEndpoint = activeRoute.pathCoordinates[activeRoute.pathCoordinates.length - 1];
    const destEntrance = isRoboDest && routeEndpoint
      ? routeEndpoint
      : activeRoute.destination.entranceCoordinates || activeRoute.destination.coordinates;
    const destId = `${activeRoute.destination.id}:${activeRoute.mode}:${Boolean(activeRoute.parkingArrival)}`;

    if (destEntrance) {
      if (!destinationMarkerRef.current || destinationMarkerIdRef.current !== destId) {
        if (destinationMarkerRef.current) {
          destinationMarkerRef.current.remove();
        }
        const destEl = document.createElement('div');
        destEl.className = 'pointer-events-none select-none';
        destEl.style.zIndex = '30';
        const destLabel = isRoboDest
          ? 'Arrival'
          : activeRoute.destination.shortName || activeRoute.destination.name;
        destEl.innerHTML = isRoboDest
          ? `
          <div class="flex flex-col items-center">
            <div class="w-1 h-2.5 bg-emerald-600 shadow-sm"></div>
            <div class="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white font-extrabold text-[10px] shadow-xl flex items-center gap-1 border-2 border-white">
              <span>🏁</span>
              <span>${destLabel}</span>
            </div>
          </div>
        `
          : `
          <div class="flex flex-col items-center ${prefersReducedMotion ? '' : 'animate-bounce'}">
            <div class="px-2.5 py-1 rounded-full bg-emerald-600 text-white font-extrabold text-[11px] shadow-2xl flex items-center gap-1 border-2 border-white">
              <span>🏁</span>
              <span>${destLabel}</span>
            </div>
            <div class="w-1 h-3 bg-emerald-600 shadow-sm"></div>
          </div>
        `;
        destinationMarkerIdRef.current = destId;
        destinationMarkerRef.current = new maplibregl.Marker({
          element: destEl,
          anchor: isRoboDest ? 'top' : 'bottom',
          offset: isRoboDest ? [0, 8] : [0, 0],
        })
          .setLngLat([destEntrance.lng, destEntrance.lat])
          .addTo(map);
      } else {
        destinationMarkerRef.current.setLngLat([destEntrance.lng, destEntrance.lat]);
      }
    }

    if (isNavigating && upcomingTurn && upcomingTurn.maneuver !== 'arrive' && upcomingTurn.coordinates) {
      turnHighlightMarkerRef.current = new maplibregl.Marker({
        element: createTurnHighlightElement(upcomingTurn),
        anchor: 'center',
      })
        .setLngLat([upcomingTurn.coordinates.lng, upcomingTurn.coordinates.lat])
        .addTo(map);
    }

    // On initial navigation preview launch, frame all candidate routes nicely above bottom card without yanking on route selection
    if (!isNavigating && activeRoute.pathCoordinates.length > 1) {
      const previewKey = `${activeRoute.destination.id}:${activeRoute.mode}:${routeOptions.length}:${
        routeOptions[0]?.distanceMeters ?? activeRoute.distanceMeters
      }`;
      if (lastFittedPreviewKeyRef.current !== previewKey) {
        lastFittedPreviewKeyRef.current = previewKey;
        const allRoutesForBounds =
          routeOptions.length > 1
            ? routeOptions.filter((r) => r.status === 'available' && r.pathCoordinates.length > 1)
            : [activeRoute];
        const bounds = new LngLatBounds(
          [activeRoute.pathCoordinates[0].lng, activeRoute.pathCoordinates[0].lat],
          [activeRoute.pathCoordinates[0].lng, activeRoute.pathCoordinates[0].lat]
        );
        for (const r of allRoutesForBounds) {
          for (const coord of r.pathCoordinates) {
            bounds.extend([coord.lng, coord.lat]);
          }
          if (r.originApproachCoordinates) {
            for (const coord of r.originApproachCoordinates) {
              bounds.extend([coord.lng, coord.lat]);
            }
          }
        }

        map.fitBounds(bounds, {
          padding: { top: 90, bottom: 250, left: 60, right: 60 },
          pitch: 50,
          maxZoom: 18,
          duration: prefersReducedMotion ? 0 : 900,
        });
      }
    } else if (isNavigating) {
      lastFittedPreviewKeyRef.current = null;
    }
  }, [activeRoute, routeOptions, selectedRouteIndex, showAlternativeRoutes, traveledCoords, remainingCoords, isNavigating, styleVersion, prefersReducedMotion, upcomingTurn]);

  // 5. Google Maps Navigation Directional Arrow / Chevron Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;

    if (!userPosition) {
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
        userMarkerElementRef.current = null;
      }
      return;
    }

    const { latitude, longitude, speed, heading: gpsHeading } = userPosition.coords;
    const effectiveCoords = isNavigating && snappedCoords && !isOffRoute ? snappedCoords : { lat: latitude, lng: longitude };
    const userLngLat: [number, number] = [effectiveCoords.lng, effectiveCoords.lat];

    // Calculate reliable movement heading vs stationary stabilization
    let reliableBearing = 0;
    const isMovingAtSpeed = speed !== null && speed !== undefined && speed >= 0.8 && gpsHeading !== null && !isNaN(gpsHeading);

    if (isMovingAtSpeed) {
      reliableBearing = gpsHeading!;
    } else if (roadBearing !== undefined && !isNaN(roadBearing)) {
      reliableBearing = roadBearing;
    } else if (heading !== null && !isNaN(heading)) {
      reliableBearing = heading;
    }

    if (isNavigating) {
      // Navigation Mode: 3D Directional Blue Chevron with White Casing & Shadow
      if (!userMarkerRef.current || !userMarkerElementRef.current?.classList.contains('nav-arrow-marker')) {
        if (userMarkerRef.current) userMarkerRef.current.remove();

        const el = document.createElement('div');
        el.className = 'nav-arrow-marker pointer-events-none select-none';
        el.style.zIndex = '40';
        el.innerHTML = `
          <div class="relative flex items-center justify-center">
            <!-- Accuracy Halo ring -->
            <div class="absolute w-14 h-14 rounded-full bg-blue-500/15 border border-blue-400/30 ${prefersReducedMotion ? '' : 'animate-pulse'}"></div>
            <!-- 3D Directional Navigation Chevron -->
            <div class="relative w-10 h-10 flex items-center justify-center filter drop-shadow-[0_4px_10px_rgba(0,0,0,0.35)] transition-transform duration-200">
              <svg width="40" height="40" viewBox="0 0 40 40" fill="none">
                <!-- Crisp White Outer Casing -->
                <path d="M20 3L35 34L20 27L5 34L20 3Z" fill="#FFFFFF" stroke="#FFFFFF" stroke-width="2.5" stroke-linejoin="round"/>
                <!-- Vibrant Google Maps Blue Chevron Left Wing -->
                <path d="M20 5.5L32.5 32L20 26L7.5 32L20 5.5Z" fill="#1A73E8"/>
                <!-- Shaded Right Wing for authentic 3D lighting -->
                <path d="M20 5.5L32.5 32L20 26V5.5Z" fill="#1557B0" opacity="0.4"/>
                <!-- Central core point -->
                <circle cx="20" cy="20" r="2.5" fill="#FFFFFF" opacity="0.9"/>
              </svg>
            </div>
          </div>
        `;

        userMarkerElementRef.current = el;
        userMarkerRef.current = new maplibregl.Marker({
          element: el,
          anchor: 'center',
          rotationAlignment: 'map', // Rotates natively in geographic coordinates
        })
          .setLngLat(userLngLat)
          .setRotation(reliableBearing)
          .addTo(map);
      } else {
        userMarkerRef.current.setLngLat(userLngLat);
        userMarkerRef.current.setRotation(reliableBearing);
      }
    } else {
      // Normal Browse Mode: Clean Apple Maps Pulsing Blue Location Dot
      if (!userMarkerRef.current || userMarkerElementRef.current?.classList.contains('nav-arrow-marker')) {
        if (userMarkerRef.current) userMarkerRef.current.remove();

        const el = document.createElement('div');
        el.className = 'browse-dot-marker pointer-events-none select-none';
        el.innerHTML = `
          <div class="relative flex items-center justify-center">
            <div class="absolute w-8 h-8 rounded-full bg-blue-500/30 ${prefersReducedMotion ? '' : 'animate-ping'}"></div>
            <div class="relative w-4 h-4 rounded-full bg-blue-600 border-2 border-white shadow-lg flex items-center justify-center">
              <div class="w-1.5 h-1.5 rounded-full bg-white"></div>
            </div>
          </div>
        `;

        userMarkerElementRef.current = el;
        userMarkerRef.current = new maplibregl.Marker({
          element: el,
          anchor: 'center',
          rotationAlignment: 'viewport',
        })
          .setLngLat(userLngLat)
          .addTo(map);
      } else {
        userMarkerRef.current.setLngLat(userLngLat);
      }
    }
  }, [userPosition, heading, snappedCoords, roadBearing, isNavigating, styleVersion, prefersReducedMotion]);

  // 6. Navigation Camera: Forward-Facing 3D Perspective Following (Google Maps Style)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0 || !isNavigating || !isFollowing) return;

    const currentCoords = snappedCoords || (userPosition ? {
      lat: userPosition.coords.latitude,
      lng: userPosition.coords.longitude,
    } : null);

    if (!currentCoords) return;

    let navBearing = 0;
    if (!isNorthUp) {
      const speed = userPosition?.coords.speed;
      const gpsHeading = userPosition?.coords.heading;
      if (speed !== null && speed !== undefined && speed >= 0.8 && gpsHeading !== null && gpsHeading !== undefined && !isNaN(gpsHeading)) {
        navBearing = gpsHeading;
      } else if (roadBearing !== undefined && !isNaN(roadBearing)) {
        navBearing = roadBearing;
      } else if (heading !== null && !isNaN(heading)) {
        navBearing = heading;
      }
    }

    map.easeTo({
      center: [currentCoords.lng, currentCoords.lat],
      pitch: isNorthUp ? 0 : 58,
      bearing: isNorthUp ? 0 : navBearing,
      zoom: 18.2,
      padding: isNorthUp
        ? { top: 0, bottom: 0, left: 0, right: 0 }
        : { top: 60, bottom: 220, left: 20, right: 20 },
      duration: prefersReducedMotion ? 0 : 500,
      easing: (t) => t,
    });
  }, [
    isNavigating,
    isFollowing,
    snappedCoords,
    userPosition,
    roadBearing,
    heading,
    isNorthUp,
    styleVersion,
    prefersReducedMotion,
  ]);

  // 7. Live Friend Marker in 3D (Meet My Friend)
  const lastCenteredFriendToken3DRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;

    if (
      !friendShare ||
      friendShare.revoked ||
      !friendShare.coords ||
      new Date(friendShare.expiresAt).getTime() <= Date.now()
    ) {
      if (friendMarkerRef.current) {
        friendMarkerRef.current.remove();
        friendMarkerRef.current = null;
      }
      if (!friendShare) {
        lastCenteredFriendToken3DRef.current = null;
      }
      return;
    }

    const { lat, lng } = friendShare.coords;
    const friendLngLat: [number, number] = [lng, lat];

    if (!friendMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'group cursor-pointer select-none';
      el.setAttribute('data-testid', 'friend-map-marker');

      const wrap = document.createElement('div');
      wrap.className = 'transition-transform duration-150 group-hover:scale-125 flex flex-col items-center';

      const ringWrap = document.createElement('div');
      ringWrap.className = 'relative flex items-center justify-center';
      if (friendShare.isLive && !prefersReducedMotion) {
        const pulse = document.createElement('div');
        pulse.className = 'absolute w-10 h-10 rounded-full bg-emerald-500/40 animate-ping';
        ringWrap.appendChild(pulse);
      }

      const avatar = document.createElement('div');
      avatar.className =
        'relative w-8 h-8 rounded-full bg-gradient-to-tr from-emerald-600 to-teal-500 border-2 border-white shadow-xl flex items-center justify-center text-white font-extrabold text-xs';
      avatar.textContent = friendShare.creatorDisplayName.charAt(0).toUpperCase();
      ringWrap.appendChild(avatar);

      const label = document.createElement('div');
      label.className =
        'mt-1 px-2 py-0.5 rounded-full bg-slate-900/90 text-white font-bold text-[10px] shadow-md border border-slate-700/60 whitespace-nowrap';
      label.textContent = `${friendShare.creatorDisplayName} (${friendShare.isLive ? 'Live' : 'Pin'})`;

      wrap.appendChild(ringWrap);
      wrap.appendChild(label);
      el.appendChild(wrap);

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (onSelectFriend) onSelectFriend();
      });

      friendMarkerRef.current = new maplibregl.Marker({
        element: el,
        anchor: 'center',
      })
        .setLngLat(friendLngLat)
        .addTo(map);
    } else {
      friendMarkerRef.current.setLngLat(friendLngLat);
    }

    if (lastCenteredFriendToken3DRef.current !== friendShare.token) {
      lastCenteredFriendToken3DRef.current = friendShare.token;
      map.flyTo({ center: friendLngLat, zoom: 17.8, duration: 800 });
    }
  }, [friendShare, onSelectFriend, styleVersion, prefersReducedMotion]);

  // 8. Live Campus Events Markers in 3D
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;

    eventMarkersRef.current.forEach((m) => m.remove());
    eventMarkersRef.current = [];

    if (isFocusActive && !selectedEvent) return;

    events.forEach((ev) => {
      const el = document.createElement('div');
      el.className = 'group cursor-pointer select-none';
      el.innerHTML = `
        <div class="relative flex items-center justify-center transition-transform duration-150 group-hover:scale-125">
          <div class="absolute w-6 h-6 rounded-full bg-purple-500/40 ${prefersReducedMotion ? '' : 'animate-ping'}"></div>
          <div class="w-5 h-5 rounded-full bg-gradient-to-tr from-purple-600 to-pink-500 border border-white shadow-md flex items-center justify-center text-white text-[9px] font-bold">
            ★
          </div>
        </div>
      `;

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (onSelectEvent) onSelectEvent(ev);
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: 'center',
      })
        .setLngLat([ev.coordinates.lng, ev.coordinates.lat])
        .addTo(map);

      eventMarkersRef.current.push(marker);
    });
  }, [events, selectedEvent, isFocusActive, onSelectEvent, styleVersion, prefersReducedMotion]);

  // 9. Focus Camera on Selected Event in 3D
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0 || !selectedEvent || !selectedEvent.coordinates || isNavigating) return;
    map.flyTo({
      center: [selectedEvent.coordinates.lng, selectedEvent.coordinates.lat],
      zoom: 17.5,
      pitch: 55,
      duration: prefersReducedMotion ? 0 : 1000,
    });
  }, [selectedEvent, isNavigating, styleVersion, prefersReducedMotion]);

  // 10. Render Road Closures & Obstacles in 3D
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;

    closureMarkersRef.current.forEach((m) => m.remove());
    closureMarkersRef.current = [];

    roadClosures.forEach((closure) => {
      const nodeA = campusRouteGraph.nodes[closure.nodeA];
      const nodeB = campusRouteGraph.nodes[closure.nodeB];
      if (!nodeA || !nodeB) return;
      const midLng = (nodeA.coords.lng + nodeB.coords.lng) / 2;
      const midLat = (nodeA.coords.lat + nodeB.coords.lat) / 2;

      const el = document.createElement('div');
      el.className = 'group cursor-pointer select-none';
      el.innerHTML = `
        <div class="transition-transform duration-150 group-hover:scale-110 px-2 py-0.5 rounded-full bg-red-600/90 text-white font-bold text-[10px] shadow-md flex items-center space-x-1 border border-white">
          <span>⚠️</span>
          <span>Road Closed</span>
        </div>
      `;
      const marker = new maplibregl.Marker({
        element: el,
        anchor: 'center',
      })
        .setLngLat([midLng, midLat])
        .addTo(map);

      closureMarkersRef.current.push(marker);
    });
  }, [roadClosures, styleVersion]);

  // Tactical Controls Handlers (respect reduced motion)
  const handleResetNorth = useCallback(() => {
    if (!mapRef.current) return;
    mapRef.current.easeTo({
      bearing: 0,
      pitch: isNavigating ? 0 : 60,
      duration: prefersReducedMotion ? 0 : 600,
    });
  }, [isNavigating, prefersReducedMotion]);

  const handleTogglePitch = useCallback(() => {
    if (!mapRef.current) return;
    const newPitch = pitch > 30 ? 0 : 62;
    mapRef.current.easeTo({
      pitch: newPitch,
      duration: prefersReducedMotion ? 0 : 600,
    });
  }, [pitch, prefersReducedMotion]);

  const handleZoomIn = useCallback(() => {
    if (!mapRef.current) return;
    mapRef.current.zoomIn({ duration: prefersReducedMotion ? 0 : 300 });
  }, [prefersReducedMotion]);

  const handleZoomOut = useCallback(() => {
    if (!mapRef.current) return;
    mapRef.current.zoomOut({ duration: prefersReducedMotion ? 0 : 300 });
  }, [prefersReducedMotion]);

  const handleRecenterCampus = useCallback(() => {
    if (!mapRef.current) return;
    mapRef.current.flyTo({
      center: [LPU_CAMPUS_CENTER.lng, LPU_CAMPUS_CENTER.lat],
      zoom: 16.8,
      pitch: 60,
      bearing: -20,
      duration: prefersReducedMotion ? 0 : 1000,
    });
  }, [prefersReducedMotion]);

  const handleRecenterGpsPosition = useCallback(() => {
    if (userPosition && mapRef.current) {
      const coords = snappedCoords || {
        lat: userPosition.coords.latitude,
        lng: userPosition.coords.longitude,
      };
      mapRef.current.flyTo({
        center: [coords.lng, coords.lat],
        zoom: 18.2,
        pitch: isNavigating && !isNorthUp ? 58 : 60,
        bearing: isNavigating && !isNorthUp ? (roadBearing || 0) : 0,
        padding: isNavigating && !isNorthUp
          ? { top: 60, bottom: 220, left: 20, right: 20 }
          : { top: 0, bottom: 0, left: 0, right: 0 },
        duration: prefersReducedMotion ? 0 : 800,
      });
    }
    if (onSetIsFollowing) onSetIsFollowing(true);
    if (onRecenterGps) onRecenterGps();
  }, [userPosition, snappedCoords, isNavigating, isNorthUp, roadBearing, onSetIsFollowing, onRecenterGps, prefersReducedMotion]);

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden select-none">
      {/* 3D WebGL Canvas */}
      <div ref={mapContainerRef} className="w-full h-full" />

      {/* WebGL Unavailable / Context Lost Graceful Fallback */}
      {webglError && (
        <div
          role="alert"
          className="absolute inset-0 z-30 flex items-center justify-center bg-slate-900/75 backdrop-blur-md p-5"
        >
          <div className="max-w-sm w-full bg-white dark:bg-slate-900 rounded-3xl p-5 shadow-2xl border border-slate-200 dark:border-slate-700 text-center space-y-3">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-amber-100 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <ShieldAlert className="w-6 h-6" />
            </div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              3D WebGL View Unavailable
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {webglError} Switch to the verified 2D campus map for full routing, search, and live GPS navigation.
            </p>
            {onFallbackTo2D && (
              <button
                type="button"
                onClick={onFallbackTo2D}
                className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md transition active:scale-95"
              >
                Switch to 2D Campus Map
              </button>
            )}
          </div>
        </div>
      )}

      {/* Floating Building Hover Pill */}
      {hoveredBuildingName && !isNavigating && !webglError && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 z-20 pointer-events-none animate-in fade-in zoom-in-95 duration-200">
          <div className="bg-slate-900/85 text-white backdrop-blur-md px-3 py-1 rounded-full shadow-lg border border-slate-700/50 flex items-center space-x-1.5 text-xs font-medium">
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            <span>{hoveredBuildingName}</span>
          </div>
        </div>
      )}

      {/* 1. Apple Maps Top Utility Capsule (Events, SOS, Share) - Aligned cleanly across from 2D/3D toggle */}
      {!isNavigating && (
        <div
          className={`fixed ${
            isPreviewing
              ? 'top-[max(0.75rem,env(safe-area-inset-top,0px))] sm:top-5'
              : 'top-[calc(6rem+env(safe-area-inset-top,0px))] sm:top-28'
          } right-[max(0.625rem,env(safe-area-inset-right,0px))] sm:right-6 z-20 pointer-events-auto flex items-center gap-1 sm:gap-1.5 animate-in fade-in duration-300`}
        >
          <div className="inline-flex items-center p-0.5 sm:p-1 bg-white/90 dark:bg-slate-900/90 backdrop-blur-2xl rounded-full border border-black/[0.06] dark:border-white/[0.08] shadow-[0_4px_20px_rgba(0,0,0,0.06)]">
            {/* Emergency Assistance SOS */}
            {onOpenEmergencyModal && (
              <button
                onClick={onOpenEmergencyModal}
                aria-label="Emergency SOS"
                title="Campus Emergency Assistance & SOS"
                className="flex items-center gap-0.5 sm:gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold leading-tight text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:scale-95 transition-all"
              >
                <ShieldAlert className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-rose-600" />
                <span className="font-bold tracking-tight">SOS</span>
              </button>
            )}

            {/* Campus Events */}
            {onOpenEventsModal && (
              <button
                onClick={onOpenEventsModal}
                aria-label="Campus Events"
                title="Campus Events & Fests"
                className="flex items-center gap-0.5 sm:gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold leading-tight text-slate-700 dark:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 active:scale-95 transition-all"
              >
                <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-purple-600" />
                <span>Events</span>
              </button>
            )}

            {/* Share Live Location */}
            {onOpenShareModal && (
              <button
                onClick={onOpenShareModal}
                aria-label="Share Location"
                title="Share Live Location via WhatsApp"
                className="p-1 sm:p-1.5 rounded-full text-slate-600 dark:text-slate-300 hover:text-blue-600 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 active:scale-95 transition-all"
              >
                <Share2 className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 2. Apple Maps Unified Vertical 3D Navigation Capsule - Lifts above mobile bottom sheets */}
      <div
        className={`fixed right-[max(0.625rem,env(safe-area-inset-right,0px))] sm:right-6 ${
          isNavigating
            ? 'bottom-[9.5rem] md:bottom-8'
            : isPreviewing
            ? 'top-[calc(3rem+env(safe-area-inset-top,0px))] md:top-auto md:bottom-8'
            : isBottomSheetOpen
            ? 'bottom-[36dvh] md:bottom-8'
            : 'bottom-[max(3rem,calc(env(safe-area-inset-bottom,0px)+2.25rem))] md:bottom-8'
        } z-30 pointer-events-auto transition-all duration-300 ease-out`}
      >
        <div className="w-8 sm:w-11 bg-white/90 dark:bg-slate-900/90 backdrop-blur-2xl rounded-2xl border border-black/[0.06] dark:border-white/[0.08] shadow-[0_8px_30px_rgb(0,0,0,0.08)] flex flex-col items-center overflow-hidden py-0.5 sm:py-1">
          {/* Compass with needle */}
          <button
            onClick={handleResetNorth}
            className="w-8 h-8 sm:w-10 sm:h-10 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100/60 dark:hover:bg-slate-800/60 active:scale-95 transition-all focus:outline-none"
            title={`Compass: ${bearing}° (Reset North)`}
          >
            <Compass
              className="w-4 h-4 sm:w-5 sm:h-5 text-red-500 transition-transform duration-200"
              style={{ transform: `rotate(${-bearing}deg)` }}
            />
          </button>

          {!isNavigating && (
            <>
              <div className="w-5 sm:w-6 h-px bg-black/[0.05] dark:bg-white/[0.08] my-0.5" />

              {/* 3D Tilt / Pitch Perspective */}
              <button
                onClick={handleTogglePitch}
                className={`w-8 h-7 sm:w-10 sm:h-8 flex items-center justify-center text-[10px] sm:text-xs font-semibold transition-all hover:bg-slate-100/60 dark:hover:bg-slate-800/60 active:scale-95 ${
                  pitch > 30 ? 'text-[#007AFF] font-bold' : 'text-slate-600 dark:text-slate-300'
                }`}
                title={`Perspective: ${pitch}° (Toggle 3D / 2D perspective)`}
              >
                <span>{pitch > 30 ? '3D' : '2D'}</span>
              </button>
            </>
          )}

          {/* Recenter User GPS */}
          {userPosition && (
            <>
              <div className="w-5 sm:w-6 h-px bg-black/[0.05] dark:bg-white/[0.08] my-0.5" />
              <button
                onClick={handleRecenterGpsPosition}
                className="w-8 h-8 sm:w-10 sm:h-10 flex items-center justify-center text-[#007AFF] hover:bg-slate-100/60 dark:hover:bg-slate-800/60 active:scale-95 transition-all focus:outline-none"
                title="Recenter My Location"
              >
                <Crosshair className="w-3.5 h-3.5 sm:w-4.5 sm:h-4.5" />
              </button>
            </>
          )}

          {!isNavigating && (
            <>
              <div className="w-5 sm:w-6 h-px bg-black/[0.05] dark:bg-white/[0.08] my-0.5" />

              {/* Recenter Campus Overview */}
              <button
                onClick={handleRecenterCampus}
                className="w-8 h-8 sm:w-10 sm:h-10 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 active:scale-95 transition-all hover:bg-slate-100/60 dark:hover:bg-slate-800/60 focus:outline-none"
                title="Recenter LPU Campus"
              >
                <RotateCcw className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-slate-600 dark:text-slate-400" />
              </button>
            </>
          )}

          <div className="w-5 sm:w-6 h-px bg-black/[0.05] dark:bg-white/[0.08] my-0.5" />

          {/* Zoom In */}
          <button
            onClick={handleZoomIn}
            className="w-8 h-7 sm:w-10 sm:h-9 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 active:scale-95 transition-all hover:bg-slate-100/60 dark:hover:bg-slate-800/60 focus:outline-none"
            title="Zoom in"
          >
            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>

          <div className="w-5 sm:w-6 h-px bg-black/[0.05] dark:bg-white/[0.08] my-0.5" />

          {/* Zoom Out */}
          <button
            onClick={handleZoomOut}
            className="w-8 h-7 sm:w-10 sm:h-9 flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 active:scale-95 transition-all hover:bg-slate-100/60 dark:hover:bg-slate-800/60 focus:outline-none"
            title="Zoom out"
          >
            <Minus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
        </div>
      </div>

      {/* 3D Mode Visual Badge & Satellite Attribution HUD */}
      {!isNavigating && !webglError && (
        <div
          data-testid="campus-3d-hud"
          className={`fixed bottom-4 sm:bottom-6 left-3 sm:left-4 z-20 pointer-events-none ${
            isBottomSheetOpen ? 'hidden md:flex' : 'flex'
          } items-center space-x-1.5 px-2.5 sm:px-3 py-1 rounded-full bg-slate-900/80 text-slate-100 backdrop-blur-xl border border-white/15 text-[10px] font-medium shadow-sm`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              satelliteError ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'
            }`}
          />
          <span className="sm:hidden">
            3D{satelliteError ? '' : ' Sat'} • {pitch}° • Z{zoom}
          </span>
          <span className="hidden sm:inline">
            {satelliteError
              ? `3D WebGL • Pitch ${pitch}° • Bearing ${bearing}° • Zoom ${zoom} (Satellite fallback)`
              : `3D • Pitch ${pitch}° • Z${zoom}${zoom >= 18 ? ' (Max native Z19)' : ''} • ${ESRI_SATELLITE_SHORT_ATTRIBUTION}`}
          </span>
        </div>
      )}
    </div>
  );
};