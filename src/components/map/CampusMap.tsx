import React, { useRef, useState, useEffect } from 'react';
import * as maplibregl from 'maplibre-gl';
import { setWorkerUrl, Map as MapLibreMap, Marker, MapLayerMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';

// Crucial: Route MapLibre Web Worker to static worker bundle with base path support
if (typeof window !== 'undefined') {
  const base = import.meta.env.BASE_URL || '/';
  const cleanBase = base.endsWith('/') ? base.slice(0, -1) : base;
  setWorkerUrl(`${cleanBase}/maplibre-gl-worker.mjs`);
}

import {
  Compass,
  Plus,
  Minus,
  Crosshair,
  ShieldAlert,
  Sparkles,
  Share2,
} from 'lucide-react';
import { LPU_CAMPUS_CENTER, LPU_CAMPUS_BOUNDS } from '../../data/campusBounds';
import { CUSTOM_CAMPUS_BUILDINGS } from '../../data/customCampusBuildings';
import { campusRouteGraph } from '../../data/campusRouteGraph';
import { CampusLocation, Coordinates, LocationCategory } from '../../types/location';
import { GeoPosition, RoutePlan, TurnInstruction } from '../../types/navigation';
import { PublicCampusEvent } from '../../types/events';
import { RoadClosure } from '../../types/roadClosure';
import { LiveLocationShare } from '../../types/locationSharing';
import { authService } from '../../services/authService';
import { osmBuildingsService } from '../../services/osmBuildingsService';
import { roadNetworkService } from '../../services/roadNetworkService';
import {
  addCampusBoundaryShadeLayers,
  addCampusBoundaryOutlineLayers,
  createCampusTerritoryLabelMarkers,
} from '../../utils/campusBoundaryMapLayers';
import { setMapLayerVisibilitySafe } from '../../utils/destinationFocusMode';
import { createTurnHighlightElement } from '../../utils/turnHighlightMarker';
import {
  addSatelliteImageryLayer,
  isSatelliteTileError,
  ESRI_SATELLITE_SHORT_ATTRIBUTION,
  SATELLITE_MAX_CAMERA_ZOOM,
  VECTOR_2D_MAX_CAMERA_ZOOM,
  SATELLITE_NATIVE_DETAIL_ZOOM_THRESHOLD,
} from '../../utils/satelliteImagery';

// OpenFreeMap Liberty Vector Style URL
export const OPENFREEMAP_LIBERTY_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

// Resilient Fallback Raster Style if remote vector stylesheet is temporarily unreachable
const FALLBACK_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    'osm-raster': {
      type: 'raster',
      tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
      tileSize: 256,
      attribution: '© OpenStreetMap contributors | LPU Smart Campus',
      maxzoom: 19,
    },
  },
  layers: [
    {
      id: 'osm-raster-base',
      type: 'raster',
      source: 'osm-raster',
      minzoom: 0,
      paint: {
        'raster-saturation': -0.1,
        'raster-contrast': 0.05,
      },
    },
  ],
};

export interface CampusMapProps {
  locations: CampusLocation[];
  selectedLocation: CampusLocation | null;
  focusedDestination?: CampusLocation | null;
  isDestinationFocused?: boolean;
  showAlternativeRoutes?: boolean;
  onSelectLocation: (loc: CampusLocation) => void;
  userPosition: GeoPosition | null;
  isFollowing: boolean;
  onUserInteracted: () => void;
  onRecenterGps: () => void;
  heading: number | null;
  snappedCoords?: Coordinates | null;
  isOffRoute?: boolean;
  roadBearing?: number;
  upcomingTurn?: TurnInstruction | null;
  onRequestOrientationPermission: () => void;
  selectedCategory?: LocationCategory | 'all';
  activeRoute?: RoutePlan | null;
  routeOptions?: RoutePlan[];
  selectedRouteIndex?: number;
  onSelectRouteOption?: (index: number) => void;
  isNavigating?: boolean;
  isPreviewing?: boolean;
  isNorthUp?: boolean;
  events?: PublicCampusEvent[];
  selectedEvent?: PublicCampusEvent | null;
  onSelectEvent?: (event: PublicCampusEvent) => void;
  showEvents?: boolean;
  onOpenEventsModal?: () => void;
  onOpenAdminModal?: () => void;
  friendShare?: LiveLocationShare | null;
  onSelectFriend?: () => void;
  roadClosures?: RoadClosure[];
  onSelectClosure?: (closure: RoadClosure) => void;
  onOpenShareModal?: () => void;
  onOpenEmergencyModal?: () => void;
  onOpenReportClosureModal?: () => void;
  isSatellite?: boolean;
  isBottomSheetOpen?: boolean;
}

export const CampusMap: React.FC<CampusMapProps> = ({
  locations,
  selectedLocation,
  focusedDestination = null,
  isDestinationFocused,
  showAlternativeRoutes = false,
  onSelectLocation,
  userPosition,
  isFollowing,
  onUserInteracted,
  onRecenterGps,
  heading,
  snappedCoords = null,
  isOffRoute = false,
  roadBearing,
  upcomingTurn = null,
  selectedCategory = 'all',
  activeRoute = null,
  routeOptions = [],
  selectedRouteIndex = 0,
  onSelectRouteOption,
  isNavigating = false,
  isPreviewing = false,
  isNorthUp = false,
  events = [],
  selectedEvent = null,
  onSelectEvent,
  showEvents = true,
  onOpenEventsModal,
  friendShare = null,
  onSelectFriend,
  roadClosures = [],
  onSelectClosure,
  onOpenShareModal,
  onOpenEmergencyModal,
  isSatellite = false,
  isBottomSheetOpen = false,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [styleVersion, setStyleVersion] = useState<number>(0);
  const [satelliteError, setSatelliteError] = useState<boolean>(false);
  const isSatelliteRef = useRef<boolean>(isSatellite);
  isSatelliteRef.current = isSatellite;

  const activeFocusDestination =
    focusedDestination ??
    selectedLocation ??
    (isPreviewing || isNavigating ? activeRoute?.destination ?? null : null);
  const isFocusActive = Boolean(isDestinationFocused ?? activeFocusDestination);
  const isFocusActiveRef = useRef<boolean>(isFocusActive);
  isFocusActiveRef.current = isFocusActive;

  const userMarkerRef = useRef<Marker | null>(null);
  const userMarkerElementRef = useRef<HTMLDivElement | null>(null);
  const userMarkerModeRef = useRef<boolean | null>(null);
  const currentArrowBearingRef = useRef<number>(0);
  const arrowAnimFrameRef = useRef<number | null>(null);
  const lastGpsFixRef = useRef<{ lat: number; lng: number } | null>(null);
  const gpsMovementBearingRef = useRef<number | null>(null);
  const destinationMarkerRef = useRef<Marker | null>(null);
  const parkingMarkerRef = useRef<Marker | null>(null);
  const roadAccessMarkerRef = useRef<Marker | null>(null);
  const originMarkerRef = useRef<Marker | null>(null);
  const turnHighlightMarkerRef = useRef<Marker | null>(null);
  const candidateMarkersRef = useRef<Marker[]>([]);
  const eventMarkersRef = useRef<Marker[]>([]);
  const friendMarkerRef = useRef<Marker | null>(null);
  const closureMarkersRef = useRef<Marker[]>([]);
  const geofenceLabelsRef = useRef<Marker[]>([]);

  const [bearing, setBearing] = useState<number>(0);
  const [zoom, setZoom] = useState<number>(17);
  const [isAdmin, setIsAdmin] = useState<boolean>(() => authService.isAdmin());
  const [showAdminDebugLayer, setShowAdminDebugLayer] = useState<boolean>(false);
  const selectedFeatureIdRef = useRef<string | null>(null);

  // Keep latest event callbacks in refs so marker lifecycles do not tear down on parent re-renders
  const onSelectLocationRef = useRef(onSelectLocation);
  onSelectLocationRef.current = onSelectLocation;
  const onSelectRouteOptionRef = useRef(onSelectRouteOption);
  onSelectRouteOptionRef.current = onSelectRouteOption;
  const lastFittedPreviewKeyRef = useRef<string | null>(null);
  const lastCenteredFriendTokenRef = useRef<string | null>(null);
  const onSelectEventRef = useRef(onSelectEvent);
  onSelectEventRef.current = onSelectEvent;
  const onSelectFriendRef = useRef(onSelectFriend);
  onSelectFriendRef.current = onSelectFriend;
  const onSelectClosureRef = useRef(onSelectClosure);
  onSelectClosureRef.current = onSelectClosure;
  const onUserInteractedRef = useRef(onUserInteracted);
  onUserInteractedRef.current = onUserInteracted;

  useEffect(() => {
    const unsub = authService.subscribe(() => {
      setIsAdmin(authService.isAdmin());
    });
    return unsub;
  }, []);

  // 1. Initialize MapLibre GL 2D Map with OpenFreeMap Liberty Vector Basemap
  useEffect(() => {
    if (!mapContainerRef.current) return;

    const initialCenter: [number, number] = selectedLocation?.coordinates
      ? [selectedLocation.coordinates.lng, selectedLocation.coordinates.lat]
      : [LPU_CAMPUS_CENTER.lng, LPU_CAMPUS_CENTER.lat];

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: OPENFREEMAP_LIBERTY_STYLE,
      center: initialCenter,
      zoom: selectedLocation ? 17.5 : 17,
      pitch: 0,
      maxPitch: 0, // Strict 2D Mode per requirement
      bearing: 0,
      minZoom: 13.5,
      maxZoom: 20,
      maxTileCacheSize: 512,
      maxBounds: [
        [LPU_CAMPUS_BOUNDS.southWest.lng - 0.015, LPU_CAMPUS_BOUNDS.southWest.lat - 0.015],
        [LPU_CAMPUS_BOUNDS.northEast.lng + 0.015, LPU_CAMPUS_BOUNDS.northEast.lat + 0.015],
      ],
      attributionControl: false,
    });

    mapRef.current = map;

    // Track camera parameters
    map.on('rotate', () => setBearing(Math.round(map.getBearing())));
    map.on('zoom', () => setZoom(Number(map.getZoom().toFixed(1))));

    // Track user drag/pan to break GPS follow mode
    const handleDragStart = () => {
      onUserInteractedRef.current();
    };
    map.on('dragstart', handleDragStart);
    map.on('touchmove', handleDragStart);

    let isStyleConfigured = false;

    const setupLayers = () => {
      if (isStyleConfigured) return;
      isStyleConfigured = true;

      // -1. Progressive-zoom Satellite Imagery base layer (toggled cleanly by Satellite mode)
      addSatelliteImageryLayer(map, {
        sourceId: 'campus-satellite',
        layerId: 'campus-satellite-layer',
        visible: isSatelliteRef.current,
        opacity: 1,
      });

      // 0. Campus Geofencing Boundary Shade & Territory Labels
      addCampusBoundaryShadeLayers(map);
      geofenceLabelsRef.current.forEach((m) => m.remove());
      geofenceLabelsRef.current = createCampusTerritoryLabelMarkers(map);

      // A. OSM Highways Source & Layers (using building-safe display geometry)
      const highwaysGeoJson = osmBuildingsService.getDisplayHighwaysGeoJson();
      if (!map.getSource('campus-osm-highways')) {
        map.addSource('campus-osm-highways', {
          type: 'geojson',
          data: highwaysGeoJson as any,
        });
      }

      // Campus Walkways / Footpaths
      if (!map.getLayer('campus-highways-walkways')) {
        map.addLayer({
          id: 'campus-highways-walkways',
          type: 'line',
          source: 'campus-osm-highways',
          filter: [
            'in',
            'highway',
            'footway',
            'pedestrian',
            'path',
            'living_street',
          ],
          layout: {
            'line-cap': 'butt',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#0284c7', // Underlying pedestrian network (subtle sky blue dashed)
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.3, 17, 2.5, 19, 3.8],
            'line-dasharray': [2, 1.5],
            'line-opacity': 0.72,
          },
        });
      }

      // Campus Vehicular Roads Casing
      if (!map.getLayer('campus-highways-roads-casing')) {
        map.addLayer({
          id: 'campus-highways-roads-casing',
          type: 'line',
          source: 'campus-osm-highways',
          filter: [
            '!in',
            'highway',
            'footway',
            'pedestrian',
            'path',
            'living_street',
          ],
          layout: {
            'line-cap': 'butt',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#64748b',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 3, 17, 5.5, 19, 8],
            'line-opacity': 0.55,
          },
        });
      }

      // Campus Vehicular Roads Core
      if (!map.getLayer('campus-highways-roads')) {
        map.addLayer({
          id: 'campus-highways-roads',
          type: 'line',
          source: 'campus-osm-highways',
          filter: [
            '!in',
            'highway',
            'footway',
            'pedestrian',
            'path',
            'living_street',
          ],
          layout: {
            'line-cap': 'butt',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#f8fafc',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 1.8, 17, 3.8, 19, 6],
            'line-opacity': 0.95,
          },
        });
      }

      // B. OSM Building Footprints Source & Layers
      const buildingsGeoJson = osmBuildingsService.getBuildingsGeoJson();
      if (!map.getSource('campus-osm-buildings')) {
        map.addSource('campus-osm-buildings', {
          type: 'geojson',
          data: buildingsGeoJson as any,
          promoteId: 'id',
        });
      }

      // Building Fill Layer
      if (!map.getLayer('campus-buildings-fill')) {
        map.addLayer({
          id: 'campus-buildings-fill',
          type: 'fill',
          source: 'campus-osm-buildings',
          paint: {
            'fill-color': [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              '#3b82f6', // Selected building turns radiant blue
              ['boolean', ['feature-state', 'hover'], false],
              '#93c5fd', // Light blue hover
              ['==', ['get', 'hasOsmName'], true],
              '#e0e7ff', // Subtle indigo for named facilities
              '#f1f5f9', // Clean slate for unnamed building footprints
            ],
            'fill-opacity': isSatelliteRef.current
              ? [
                  'case',
                  ['boolean', ['feature-state', 'selected'], false],
                  0.3,
                  ['boolean', ['feature-state', 'hover'], false],
                  0.18,
                  0,
                ]
              : 0.88,
          },
        });
      }

      // Building Outline Stroke Layer (hidden in Satellite mode so white footprint borders do not clutter imagery)
      if (!map.getLayer('campus-buildings-line')) {
        map.addLayer({
          id: 'campus-buildings-line',
          type: 'line',
          source: 'campus-osm-buildings',
          layout: {
            visibility: isSatelliteRef.current ? 'none' : 'visible',
          },
          paint: {
            'line-color': [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              '#1d4ed8',
              ['==', ['get', 'hasOsmName'], true],
              '#818cf8',
              '#94a3b8',
            ],
            'line-width': [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              2.5,
              1.2,
            ],
          },
        });
      }

      // Building Labels (Filtered exclusively to verified real OSM names!)
      if (!map.getLayer('campus-buildings-labels')) {
        map.addLayer({
          id: 'campus-buildings-labels',
          type: 'symbol',
          source: 'campus-osm-buildings',
          filter: ['==', ['get', 'hasOsmName'], true],
          minzoom: 15.5,
          layout: {
            'text-field': ['get', 'name'],
            'text-font': ['Noto Sans Regular', 'Open Sans Regular'],
            'text-size': ['interpolate', ['linear'], ['zoom'], 15.5, 10, 17, 11.5, 19, 13],
            'text-anchor': 'center',
            'text-max-width': 9,
            'text-allow-overlap': false,
          },
          paint: {
            'text-color': '#0f172a',
            'text-halo-color': '#ffffff',
            'text-halo-width': 2,
          },
        });
      }

      // Campus Geofencing Perimeter Border (above ground polygons, beneath active route)
      addCampusBoundaryOutlineLayers(map);
      if (isSatelliteRef.current && map.getLayer('campus-boundary-outline-halo')) {
        map.setLayoutProperty('campus-boundary-outline-halo', 'visibility', 'none');
      }

      // B2. Alternative Candidate Route Sources & Layers (Google Maps dashed blue underneath active route)
      if (!map.getSource('alternative-routes')) {
        map.addSource('alternative-routes', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: [],
          },
        });
      }

      if (!map.getLayer('alternative-routes-casing')) {
        map.addLayer({
          id: 'alternative-routes-casing',
          type: 'line',
          source: 'alternative-routes',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#ffffff',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 4.5, 17, 6.5, 19, 8.5],
            'line-opacity': 0.65,
          },
        });
      }

      if (!map.getLayer('alternative-routes-line')) {
        map.addLayer({
          id: 'alternative-routes-line',
          type: 'line',
          source: 'alternative-routes',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#60a5fa',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2.5, 17, 3.8, 19, 5],
            'line-dasharray': [2.2, 1.8],
            'line-opacity': 0.72,
          },
        });
      }

      if (!map.getLayer('alternative-routes-hit')) {
        map.addLayer({
          id: 'alternative-routes-hit',
          type: 'line',
          source: 'alternative-routes',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#2563eb',
            'line-width': 22,
            'line-opacity': 0.01,
          },
        });
      }

      // C. Active Turn-by-Turn Route Source & Layers
      if (!map.getSource('active-route')) {
        map.addSource('active-route', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: [],
          },
        });
      }

      if (!map.getLayer('active-route-casing')) {
        map.addLayer({
          id: 'active-route-casing',
          type: 'line',
          source: 'active-route',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#1d4ed8',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 7, 17, 12, 19, 16],
            'line-opacity': 0.8,
          },
        });
      }

      if (!map.getLayer('active-route-line')) {
        map.addLayer({
          id: 'active-route-line',
          type: 'line',
          source: 'active-route',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#3b82f6',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 5, 17, 8.5, 19, 11.5],
            'line-opacity': 1,
          },
        });
      }

      if (!map.getSource('active-route-approach')) {
        map.addSource('active-route-approach', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: [],
          },
        });
      }

      if (!map.getLayer('active-route-approach-line')) {
        map.addLayer({
          id: 'active-route-approach-line',
          type: 'line',
          source: 'active-route-approach',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#d97706',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2, 17, 3.5, 19, 5],
            'line-dasharray': [2, 2],
            'line-opacity': 0.85,
          },
        });
      }

      if (!map.getSource('origin-route-approach')) {
        map.addSource('origin-route-approach', {
          type: 'geojson',
          data: {
            type: 'FeatureCollection',
            features: [],
          },
        });
      }

      if (!map.getLayer('origin-route-approach-line')) {
        map.addLayer({
          id: 'origin-route-approach-line',
          type: 'line',
          source: 'origin-route-approach',
          layout: {
            'line-cap': 'round',
            'line-join': 'round',
          },
          paint: {
            'line-color': '#64748b',
            'line-width': ['interpolate', ['linear'], ['zoom'], 14, 2, 17, 3, 19, 4],
            'line-dasharray': [2, 2],
            'line-opacity': 0.85,
          },
        });
      }

      setStyleVersion((v) => v + 1);
    };

    map.on('load', setupLayers);

    // Fallback: If OpenFreeMap Liberty style network request fails, fall back to raster style;
    // if satellite tile requests fail, reveal verified campus basemap instead of blank tiles.
    map.on('error', (e) => {
      if (!isStyleConfigured && e?.error?.message?.includes('style')) {
        console.warn('OpenFreeMap style network error. Loading local fallback style:', e.error);
        map.setStyle(FALLBACK_STYLE);
        map.once('style.load', setupLayers);
        return;
      }
      if (isSatelliteTileError(e, 'campus-satellite')) {
        setSatelliteError(true);
      }
    });

    // Interactive building click handler: Displays location details panel
    map.on('click', 'campus-buildings-fill', (e: MapLayerMouseEvent) => {
      const altHits = map.getLayer('alternative-routes-hit')
        ? map.queryRenderedFeatures(e.point, { layers: ['alternative-routes-hit'] })
        : [];
      if (altHits.length > 0) return;
      if (!e.features || e.features.length === 0) return;
      const feat = e.features[0];
      const props = feat.properties as any;
      const osmId = props.osmId;

      // Update feature selection state
      if (selectedFeatureIdRef.current) {
        map.setFeatureState(
          { source: 'campus-osm-buildings', id: selectedFeatureIdRef.current },
          { selected: false }
        );
      }
      if (feat.id) {
        selectedFeatureIdRef.current = String(feat.id);
        map.setFeatureState(
          { source: 'campus-osm-buildings', id: selectedFeatureIdRef.current },
          { selected: true }
        );
      }

      // Check if this building matches an existing verified location record (pick closest wing if shared OSM polygon)
      const osmMatches = locations.filter(
        (l) => l.id === props.id || l.id === `osm-bld-${osmId}` || (l as any).osmId === osmId
      );
      const match =
        osmMatches.sort((a, b) => {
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
        })[0] || undefined;

      let centroidLat = e.lngLat.lat;
      let centroidLng = e.lngLat.lng;
      if (props.centroid) {
        try {
          const c = typeof props.centroid === 'string' ? JSON.parse(props.centroid) : props.centroid;
          centroidLng = c[0];
          centroidLat = c[1];
        } catch {}
      }

      const hasRealName = props.hasOsmName === true || props.hasOsmName === 'true';
      const name = props.name || (hasRealName ? props.name : `Campus Building (OSM Way ${osmId})`);
      const shortName = hasRealName ? props.name : `Building (Way ${osmId})`;

      const bldLocation: CampusLocation = match || {
        id: `osm-bld-${osmId}`,
        name,
        shortName,
        category: (props.category as any) || 'academic',
        coordinates: { lat: centroidLat, lng: centroidLng },
        verificationStatus: 'verified_osm',
        isVerified: hasRealName,
        description: hasRealName
          ? `Verified OpenStreetMap university facility: ${name}. Building type: ${props.buildingType || 'university'}.`
          : `Verified OpenStreetMap building footprint (Way ID: ${osmId}). Structure type: ${props.buildingType || 'building'}. Official university block numbering is pending on-ground survey.`,
        features: [
          `OSM Way ID: ${osmId}`,
          props.buildingType ? `Structure: ${props.buildingType}` : 'Verified Geographic Polygon',
          props.amenity ? `Amenity: ${props.amenity}` : 'OpenStreetMap Footprint',
        ],
        source: `OpenStreetMap Way ${osmId}`,
        tags: [name.toLowerCase(), 'building', props.buildingType || 'structure', 'osm', String(osmId)],
        roadConnectivityStatus: 'pending_verification',
      };

      onSelectLocation(bldLocation);
    });

    // Pointer cursor on hovering building footprints
    map.on('mouseenter', 'campus-buildings-fill', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'campus-buildings-fill', () => {
      map.getCanvas().style.cursor = '';
    });

    // Click & cursor handlers for alternative dashed route lines
    map.on('click', 'alternative-routes-hit', (e: MapLayerMouseEvent) => {
      const idx = Number(e.features?.[0]?.properties?.routeIndex);
      if (Number.isFinite(idx)) {
        onSelectRouteOptionRef.current?.(idx);
      }
    });
    map.on('mouseenter', 'alternative-routes-hit', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'alternative-routes-hit', () => {
      map.getCanvas().style.cursor = '';
    });

    const unsubRoadNetwork = roadNetworkService.subscribe(() => {
      const src = map.getSource('campus-osm-highways') as maplibregl.GeoJSONSource | undefined;
      if (src) {
        src.setData(osmBuildingsService.getDisplayHighwaysGeoJson() as any);
      }
    });

    return () => {
      unsubRoadNetwork();
      geofenceLabelsRef.current.forEach((m) => m.remove());
      geofenceLabelsRef.current = [];
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // 1b. Reset satellite error state when switching into Satellite mode so tiles retry cleanly
  useEffect(() => {
    if (isSatellite) {
      setSatelliteError(false);
    }
  }, [isSatellite]);

  // 1c. Synchronize 2D Vector vs. Top-Down Satellite imagery layer visibility & contrast styling
  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;

    const showSat = Boolean(isSatellite && !satelliteError);

    map.setMaxZoom(showSat ? SATELLITE_MAX_CAMERA_ZOOM : VECTOR_2D_MAX_CAMERA_ZOOM);
    if (showSat) {
      const currZoom = map.getZoom();
      if (currZoom > SATELLITE_MAX_CAMERA_ZOOM) {
        map.easeTo({ zoom: SATELLITE_MAX_CAMERA_ZOOM, duration: 250 });
      } else if (currZoom >= 16.9 && currZoom < SATELLITE_NATIVE_DETAIL_ZOOM_THRESHOLD) {
        // Nudge past Z17.1 so MapLibre immediately streams native z=19 Esri tiles instead of z=18
        map.easeTo({ zoom: 17.2, duration: 200 });
      }
    }

    if (map.getLayer('campus-satellite-layer')) {
      map.setLayoutProperty('campus-satellite-layer', 'visibility', showSat ? 'visible' : 'none');
    }

    if (map.getLayer('campus-outside-mask-fill')) {
      map.setPaintProperty('campus-outside-mask-fill', 'fill-opacity', showSat ? 0.08 : 0.14);
    }
    if (map.getLayer('campus-boundary-inside-fill')) {
      map.setPaintProperty(
        'campus-boundary-inside-fill',
        'fill-opacity',
        showSat || isFocusActive ? 0 : 0.06
      );
    }
    if (map.getLayer('campus-boundary-outline-halo')) {
      map.setLayoutProperty('campus-boundary-outline-halo', 'visibility', showSat ? 'none' : 'visible');
      if (isFocusActive) {
        map.setLayoutProperty('campus-boundary-outline-halo', 'visibility', 'none');
      }
    }
    setMapLayerVisibilitySafe(map, 'campus-boundary-outline', !isFocusActive);

    if (map.getLayer('campus-buildings-fill')) {
      map.setPaintProperty(
        'campus-buildings-fill',
        'fill-opacity',
        showSat
          ? [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              0.3,
              ['boolean', ['feature-state', 'hover'], false],
              0.18,
              0,
            ]
          : 0.88
      );
    }
    if (map.getLayer('campus-buildings-line')) {
      // Hide white/grey building polygon outlines completely in Satellite mode
      map.setLayoutProperty('campus-buildings-line', 'visibility', showSat ? 'none' : 'visible');
      if (!showSat) {
        map.setPaintProperty('campus-buildings-line', 'line-color', [
          'case',
          ['boolean', ['feature-state', 'selected'], false],
          '#1d4ed8',
          ['==', ['get', 'hasOsmName'], true],
          '#818cf8',
          '#94a3b8',
        ]);
        map.setPaintProperty('campus-buildings-line', 'line-opacity', 1);
      }
    }
    // Centralized Focus Mode: hide unrelated building labels & blue dotted footpaths cleanly; restore in normal mode
    setMapLayerVisibilitySafe(map, 'campus-buildings-labels', !isFocusActive);
    if (map.getLayer('campus-buildings-labels')) {
      map.setPaintProperty('campus-buildings-labels', 'text-color', showSat ? '#ffffff' : '#0f172a');
      map.setPaintProperty(
        'campus-buildings-labels',
        'text-halo-color',
        showSat ? 'rgba(15, 23, 42, 0.92)' : '#ffffff'
      );
    }
    if (map.getLayer('campus-highways-roads-casing')) {
      map.setPaintProperty('campus-highways-roads-casing', 'line-opacity', showSat ? 0.25 : 0.55);
    }
    if (map.getLayer('campus-highways-roads')) {
      map.setPaintProperty('campus-highways-roads', 'line-opacity', showSat ? 0.42 : 0.95);
    }
    setMapLayerVisibilitySafe(map, 'campus-highways-walkways', !isFocusActive);
    if (map.getLayer('campus-highways-walkways')) {
      map.setPaintProperty('campus-highways-walkways', 'line-color', showSat ? '#38bdf8' : '#0284c7');
      map.setPaintProperty('campus-highways-walkways', 'line-opacity', showSat ? 0.88 : 0.72);
    }

    // Hide unrelated campus boundary territory pills in Focus Mode; restore in Normal Mode
    geofenceLabelsRef.current.forEach((m) => {
      m.getElement().style.display = isFocusActive ? 'none' : '';
    });

    // Clear building highlight state when exiting Focus Mode
    if (!isFocusActive && selectedFeatureIdRef.current && map.getSource('campus-osm-buildings')) {
      map.setFeatureState(
        { source: 'campus-osm-buildings', id: selectedFeatureIdRef.current },
        { selected: false }
      );
      selectedFeatureIdRef.current = null;
    }
  }, [isSatellite, styleVersion, satelliteError, isFocusActive]);

  // 2. Render Verified Candidate Location Markers (Main Gate, Mittal Auditorium, Uni Health Center, UniMall)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    candidateMarkersRef.current.forEach((m) => m.remove());
    candidateMarkersRef.current = [];

    // Distinct verified candidates to permanently render (synchronized with manually maintained data):
    // 1. LPU Main Gate (31.260692, 75.706754)
    // 2. Sh. Baldevraj Mittal Auditorium (31.258514, 75.707878)
    // 3. Uni Health Center (31.258118, 75.706783)
    // 4. UniMall (31.255779, 75.705485)
    // 5. All manually added CUSTOM_CAMPUS_BUILDINGS
    const candidatesToDisplay: CampusLocation[] = [];

    const mainGate = locations.find((l) => l.id === 'lpu-main-gate');
    if (mainGate && mainGate.coordinates && (mainGate.shortName || mainGate.name)?.trim()) {
      candidatesToDisplay.push(mainGate);
    }

    const auditorium = locations.find((l) => l.id === 'baldevraj-mittal-auditorium');
    if (auditorium && auditorium.coordinates && (auditorium.shortName || auditorium.name)?.trim()) {
      candidatesToDisplay.push(auditorium);
    }

    const healthCenter = locations.find((l) => l.id === 'uni-health-center');
    if (healthCenter && healthCenter.coordinates && (healthCenter.shortName || healthCenter.name)?.trim()) {
      candidatesToDisplay.push(healthCenter);
    }

    const unimall = locations.find((l) => l.id === 'unimall');
    if (unimall && unimall.coordinates && (unimall.shortName || unimall.name)?.trim()) {
      candidatesToDisplay.push(unimall);
    }

    const centralLibrary = locations.find((l) => l.id === 'central-library');
    if (centralLibrary && centralLibrary.coordinates && (centralLibrary.shortName || centralLibrary.name)?.trim()) {
      candidatesToDisplay.push(centralLibrary);
    }

    const unipolis = locations.find((l) => l.id === 'unipolis');
    if (unipolis && unipolis.coordinates && (unipolis.shortName || unipolis.name)?.trim()) {
      candidatesToDisplay.push(unipolis);
    }

    CUSTOM_CAMPUS_BUILDINGS.forEach((customBld) => {
      if (customBld.id === 'unipolish' && unipolis) return;
      const bld = locations.find((l) => l.id === customBld.id) || customBld;
      if (
        bld.coordinates &&
        (bld.shortName || bld.name)?.trim() &&
        !candidatesToDisplay.some((c) => c.id === bld.id)
      ) {
        candidatesToDisplay.push(bld);
      }
    });

    if (
      selectedLocation &&
      selectedLocation.coordinates &&
      selectedLocation.id !== 'block-26' &&
      selectedLocation.id !== 'block-27' &&
      !candidatesToDisplay.some((c) => c.id === selectedLocation.id)
    ) {
      if (selectedLocation.id !== 'building-41' || selectedLocation.isEntranceConfirmed) {
        candidatesToDisplay.push(selectedLocation);
      }
    }

    if (
      activeFocusDestination &&
      activeFocusDestination.coordinates &&
      activeFocusDestination.id !== 'block-26' &&
      activeFocusDestination.id !== 'block-27' &&
      !candidatesToDisplay.some((c) => c.id === activeFocusDestination.id)
    ) {
      if (activeFocusDestination.id !== 'building-41' || activeFocusDestination.isEntranceConfirmed) {
        candidatesToDisplay.push(activeFocusDestination);
      }
    }

    const visibleCandidates =
      isFocusActive && activeFocusDestination
        ? candidatesToDisplay.filter((loc) => loc.id === activeFocusDestination.id)
        : candidatesToDisplay;

    visibleCandidates.forEach((loc) => {
      if (!loc.coordinates) return;
      if (
        !isFocusActive &&
        selectedCategory !== 'all' &&
        loc.category !== selectedCategory &&
        activeFocusDestination?.id !== loc.id
      ) {
        return;
      }

      const isSelected = activeFocusDestination?.id === loc.id;
      const el = document.createElement('div');
      // Keep root MapLibre marker element free of transform/transition/relative so geographic translate() is never overridden
      el.className = 'group pointer-events-auto cursor-pointer select-none';

      let bgColor = '#2563eb';
      let label = loc.shortName || loc.name;
      let iconSvg = `<svg class="w-3.5 h-3.5 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>`;

      if (loc.id === 'lpu-main-gate') {
        bgColor = '#059669';
        label = 'Main Gate';
        iconSvg = `<svg class="w-3.5 h-3.5 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 21h18M3 7v14M21 7v14M6 3h12a2 2 0 0 1 2 2v2H4V5a2 2 0 0 1 2-2zM9 11v6M15 11v6"/></svg>`;
      } else if (loc.id === 'baldevraj-mittal-auditorium') {
        bgColor = '#8b5cf6';
        label = 'Mittal Auditorium';
        iconSvg = `<svg class="w-3.5 h-3.5 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M2 10s3-3 3-8M22 10s-3-3-3-8M4 22h16M4 18h16m-11-4 3-3 3 3M12 11v7"/></svg>`;
      } else if (loc.id === 'uni-health-center') {
        bgColor = '#dc2626';
        label = 'Uni Health Center';
        iconSvg = `<svg class="w-3.5 h-3.5 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 6v12M6 12h12"/></svg>`;
      } else if (loc.id === 'unimall') {
        bgColor = '#d97706';
        label = 'UniMall';
        iconSvg = `<svg class="w-3.5 h-3.5 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0"/></svg>`;
      } else if (loc.id === 'lpu-helipad') {
        bgColor = '#0369a1';
        label = 'LPU Helipad';
        iconSvg = `<svg class="w-3.5 h-3.5 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="9"/><path d="M9 8v8M15 8v8M9 12h6"/></svg>`;
      } else if (loc.category === 'administration') {
        bgColor = '#0d9488';
        label = loc.shortName || loc.name;
        iconSvg = `<svg class="w-3 h-3 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 9h.01M15 9h.01M9 13h.01M15 13h.01M9 17h6"/></svg>`;
      } else if (loc.id === 'unipolis' || loc.id === 'unipolish') {
        bgColor = '#8b5cf6';
        label = 'Unipolis';
        iconSvg = `<svg class="w-3.5 h-3.5 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M2 10s3-3 3-8M22 10s-3-3-3-8M4 22h16M4 18h16m-11-4 3-3 3 3M12 11v7"/></svg>`;
      } else if (loc.id === 'robo-park') {
        bgColor = '#334155';
        label = 'Robo Park LPU';
        iconSvg = `<svg class="w-4 h-4 flex-shrink-0" viewBox="0 0 24 24" fill="none"><line x1="12" y1="2" x2="12" y2="5" stroke="#e2e8f0" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="2" r="1.4" fill="#38bdf8"/><rect x="4" y="5" width="16" height="13" rx="4.5" fill="#e2e8f0" stroke="#94a3b8" stroke-width="1.3"/><rect x="6.5" y="8" width="11" height="5.5" rx="2.5" fill="#0f172a"/><circle cx="9.6" cy="10.7" r="1.35" fill="#7dd3fc"/><circle cx="14.4" cy="10.7" r="1.35" fill="#7dd3fc"/><path d="M9.2 15.2c1.1 1 4.5 1 5.6 0" stroke="#0284c7" stroke-width="1.4" stroke-linecap="round"/><rect x="8.5" y="18.2" width="7" height="3" rx="1" fill="#cbd5e1"/></svg>`;
      } else if (loc.id === 'campus-block-41') {
        bgColor = '#0f766e';
        label = loc.shortName || 'Block 41 · Lovely Bake Studio';
        iconSvg = `<span class="text-xs leading-none flex-shrink-0" aria-hidden="true">🍵</span>`;
      } else if (loc.id === 'campus-food-court') {
        bgColor = '#ea580c';
        label = loc.shortName || 'Food Court';
        iconSvg = `<span class="text-xs leading-none flex-shrink-0" aria-hidden="true">🍔</span>`;
      } else if (loc.id === 'campus-sports-complex' || loc.category === 'sports') {
        bgColor = '#10b981';
        label = loc.shortName || 'Sports Complex';
        iconSvg = `<svg class="w-3.5 h-3.5 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6M18 9h1.5a2.5 2.5 0 0 0 0-5H18M4 22h16M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22M18 2H6v7a6 6 0 0 0 12 0V2Z"/></svg>`;
      } else if (loc.blockNumber) {
        const isBoysHostel = loc.category === 'hostel_boys';
        const isGirlsHostel = loc.category === 'hostel_girls';
        bgColor = isBoysHostel ? '#0284c7' : isGirlsHostel ? '#e11d48' : '#2563eb';
        label = loc.shortName || `Block ${loc.blockNumber}`;
        iconSvg = isBoysHostel || isGirlsHostel
          ? `<svg class="w-3 h-3 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>`
          : `<svg class="w-3 h-3 text-white flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 9h.01M15 9h.01M9 13h.01M15 13h.01M9 17h6"/></svg>`;
      }

      el.innerHTML = `
        <div class="relative flex flex-col items-center transition-transform duration-150 origin-bottom group-hover:scale-105">
          ${isSelected ? `<div class="absolute -inset-2 rounded-full animate-ping opacity-40" style="background-color: ${bgColor};"></div>` : ''}
          <div style="background-color: ${bgColor};" 
               class="px-2.5 py-1 rounded-full shadow-[0_4px_14px_rgba(0,0,0,0.35)] border-[1.5px] border-white flex items-center gap-1.5 text-white font-bold transition-shadow ${
                 isSelected ? 'scale-110 ring-4 ring-blue-400/50' : ''
               }">
            ${iconSvg}
            <span class="text-[11px] font-sans font-bold tracking-tight whitespace-nowrap leading-none">${label}</span>
          </div>
          <div style="border-top-color: ${bgColor};" class="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-t-[5px] -mt-[0.5px]"></div>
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
        .setLngLat([loc.coordinates.lng, loc.coordinates.lat])
        .addTo(map);

      candidateMarkersRef.current.push(marker);
    });

    return () => {
      candidateMarkersRef.current.forEach((m) => m.remove());
      candidateMarkersRef.current = [];
    };
  }, [locations, selectedLocation, activeFocusDestination, isFocusActive, selectedCategory]);

  // 3. User GPS Location Marker (Normal dot when idle; Google Maps directional arrow during active navigation)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !userPosition) {
      if (arrowAnimFrameRef.current !== null) {
        cancelAnimationFrame(arrowAnimFrameRef.current);
        arrowAnimFrameRef.current = null;
      }
      if (userMarkerRef.current) {
        userMarkerRef.current.remove();
        userMarkerRef.current = null;
      }
      userMarkerElementRef.current = null;
      userMarkerModeRef.current = null;
      return;
    }

    const effectiveCoord =
      isNavigating && snappedCoords && !isOffRoute
        ? snappedCoords
        : { lat: userPosition.coords.latitude, lng: userPosition.coords.longitude };
    const userLngLat: [number, number] = [effectiveCoord.lng, effectiveCoord.lat];
    const currentCoord = effectiveCoord;
    const gpsHeading = userPosition.coords.heading;
    const gpsSpeed = userPosition.coords.speed;
    const gpsAccuracy = userPosition.coords.accuracy;

    // Derive movement direction from consecutive reliable GPS positions when moved >= 3.5m
    const prevFix = lastGpsFixRef.current;
    if (!prevFix) {
      lastGpsFixRef.current = currentCoord;
    } else if (gpsAccuracy === null || gpsAccuracy === undefined || gpsAccuracy <= 35) {
      const toRad = (deg: number) => (deg * Math.PI) / 180;
      const dLat = toRad(currentCoord.lat - prevFix.lat);
      const dLng = toRad(currentCoord.lng - prevFix.lng);
      const lat1 = toRad(prevFix.lat);
      const lat2 = toRad(currentCoord.lat);
      const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
      const movedMeters = 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

      if (movedMeters >= 3.5) {
        const y = Math.sin(dLng) * Math.cos(lat2);
        const x =
          Math.cos(lat1) * Math.sin(lat2) -
          Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
        const displacementBearing = (((Math.atan2(y, x) * 180) / Math.PI) % 360 + 360) % 360;
        gpsMovementBearingRef.current = displacementBearing;
        lastGpsFixRef.current = currentCoord;
      }
    }

    const hasReliableGpsHeading =
      typeof gpsHeading === 'number' &&
      Number.isFinite(gpsHeading) &&
      gpsHeading >= 0 &&
      gpsHeading <= 360 &&
      (gpsSpeed === null || gpsSpeed === undefined || gpsSpeed >= 0.4) &&
      (gpsAccuracy === null || gpsAccuracy === undefined || gpsAccuracy <= 45);

    const movementBearing = hasReliableGpsHeading
      ? gpsHeading!
      : gpsMovementBearingRef.current;

    const routeSegmentBearing =
      typeof roadBearing === 'number' && Number.isFinite(roadBearing)
        ? ((roadBearing % 360) + 360) % 360
        : null;

    const compassHeading =
      heading !== null && Number.isFinite(heading) && heading >= 0
        ? ((heading % 360) + 360) % 360
        : null;

    // Navigation arrow heading priority:
    // 1. Device compass heading when supported & calibrated
    // 2. Movement direction fallback (GPS coords.heading or displacement bearing)
    // 3. Active Valhalla route segment bearing when stationary
    const activeNavBearing =
      compassHeading !== null
        ? compassHeading
        : movementBearing !== null
        ? movementBearing
        : routeSegmentBearing ?? 0;

    const buildNavigationArrowMarkup = () => `
      <div class="relative w-12 h-12 sm:w-11 sm:h-11 flex items-center justify-center pointer-events-none select-none" data-role="nav-arrow-puck">
        <div style="position:absolute; top:-2px; width:28px; height:28px; background:linear-gradient(to top, rgba(26,115,232,0.42), rgba(26,115,232,0)); clip-path:polygon(50% 100%, 5% 0%, 95% 0%);"></div>
        <div class="absolute w-10 h-10 rounded-full bg-[#1A73E8]/25 animate-ping"></div>
        <div class="relative w-9 h-9 sm:w-8 sm:h-8 rounded-full bg-[#1A73E8] border-[3px] border-white shadow-[0_3px_12px_rgba(26,115,232,0.65)] flex items-center justify-center">
          <svg viewBox="0 0 24 24" class="w-5 h-5 text-white drop-shadow-sm" fill="currentColor" aria-hidden="true">
            <path d="M12 3L4.8 19.2c-.3.7.4 1.4 1.1 1l6.1-3.1 6.1 3.1c.7.4 1.4-.3 1.1-1L12 3z" />
          </svg>
        </div>
      </div>
    `;

    const buildIdleDotMarkup = (idleHeading: number | null) => `
      <div class="relative w-14 h-14 flex items-center justify-center pointer-events-none select-none" data-role="idle-location-dot">
        <div
          data-role="heading-cone"
          class="absolute inset-0 flex items-start justify-center transition-transform duration-200"
          style="transform: rotate(${idleHeading ?? 0}deg); opacity: ${idleHeading !== null ? '1' : '0'};"
        >
          <div style="width: 24px; height: 26px; margin-top: 1px; background: linear-gradient(to top, rgba(66,133,244,0.52), rgba(66,133,244,0)); clip-path: polygon(50% 100%, 8% 0%, 92% 0%);"></div>
        </div>
        <div class="absolute w-8 h-8 rounded-full bg-blue-500/25 animate-ping"></div>
        <div class="relative w-5 h-5 rounded-full bg-[#1A73E8] border-[2.5px] border-white shadow-[0_2px_8px_rgba(26,115,232,0.55)] flex items-center justify-center">
          <div class="w-1.5 h-1.5 rounded-full bg-white"></div>
        </div>
      </div>
    `;

    if (!userMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'pointer-events-none select-none';
      el.style.zIndex = '40';
      el.innerHTML = isNavigating
        ? buildNavigationArrowMarkup()
        : buildIdleDotMarkup(compassHeading ?? (hasReliableGpsHeading ? gpsHeading! : null));
      userMarkerElementRef.current = el;
      userMarkerModeRef.current = isNavigating;
      currentArrowBearingRef.current = activeNavBearing;

      userMarkerRef.current = new maplibregl.Marker({
        element: el,
        anchor: 'center',
        rotationAlignment: isNavigating ? 'map' : 'viewport',
        rotation: isNavigating ? activeNavBearing : 0,
      })
        .setLngLat(userLngLat)
        .addTo(map);
    } else {
      userMarkerRef.current.setLngLat(userLngLat);

      if (userMarkerElementRef.current) {
        userMarkerElementRef.current.style.zIndex = '40';
        if (userMarkerModeRef.current !== isNavigating) {
          userMarkerElementRef.current.innerHTML = isNavigating
            ? buildNavigationArrowMarkup()
            : buildIdleDotMarkup(compassHeading ?? (hasReliableGpsHeading ? gpsHeading! : null));
          userMarkerModeRef.current = isNavigating;
          userMarkerRef.current.setRotationAlignment(isNavigating ? 'map' : 'viewport');
          if (isNavigating) {
            currentArrowBearingRef.current = activeNavBearing;
            userMarkerRef.current.setRotation(activeNavBearing);
          } else {
            userMarkerRef.current.setRotation(0);
          }
        } else if (!isNavigating) {
          const idleHeading = compassHeading ?? (hasReliableGpsHeading ? gpsHeading! : null);
          const cone = userMarkerElementRef.current.querySelector('[data-role="heading-cone"]') as HTMLElement | null;
          if (cone) {
            if (idleHeading !== null) {
              cone.style.opacity = '1';
              cone.style.transform = `rotate(${idleHeading}deg)`;
            } else {
              cone.style.opacity = '0';
            }
          }
        }
      }
    }

    // Smoothly interpolate directional arrow rotation during active navigation
    if (isNavigating && userMarkerRef.current) {
      if (arrowAnimFrameRef.current !== null) {
        cancelAnimationFrame(arrowAnimFrameRef.current);
      }
      const startBearing = currentArrowBearingRef.current;
      const shortestDelta = ((activeNavBearing - startBearing + 540) % 360) - 180;
      if (Math.abs(shortestDelta) >= 2) {
        const startTime = performance.now();
        const durationMs = 220;
        const stepRotation = (now: number) => {
          const t = Math.min(1, (now - startTime) / durationMs);
          const eased = 1 - Math.pow(1 - t, 3);
          const nextAngle = (((startBearing + shortestDelta * eased) % 360) + 360) % 360;
          currentArrowBearingRef.current = nextAngle;
          userMarkerRef.current?.setRotation(nextAngle);
          if (t < 1) {
            arrowAnimFrameRef.current = requestAnimationFrame(stepRotation);
          } else {
            arrowAnimFrameRef.current = null;
          }
        };
        arrowAnimFrameRef.current = requestAnimationFrame(stepRotation);
      }
    } else if (arrowAnimFrameRef.current !== null) {
      cancelAnimationFrame(arrowAnimFrameRef.current);
      arrowAnimFrameRef.current = null;
    }

    // Smoothly pan camera if following GPS
    if (isFollowing) {
      const cameraBearing = isNavigating ? activeNavBearing : compassHeading;
      const easeOpts: any = {
        center: userLngLat,
        duration: 750,
      };
      if (isNavigating) {
        easeOpts.zoom = Math.max(map.getZoom(), 17.6);
      }
      if (isNavigating && !isNorthUp && cameraBearing !== null) {
        easeOpts.bearing = cameraBearing;
      } else if (isNorthUp) {
        easeOpts.bearing = 0;
      }
      map.easeTo(easeOpts);
    }

    return () => {
      if (arrowAnimFrameRef.current !== null) {
        cancelAnimationFrame(arrowAnimFrameRef.current);
        arrowAnimFrameRef.current = null;
      }
    };
  }, [userPosition, heading, roadBearing, isFollowing, isNavigating, isNorthUp, snappedCoords, isOffRoute]);

  // 4. Update Active Turn-by-Turn Route GeoJSON & Destination Pin
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (destinationMarkerRef.current) {
      destinationMarkerRef.current.remove();
      destinationMarkerRef.current = null;
    }
    if (parkingMarkerRef.current) {
      parkingMarkerRef.current.remove();
      parkingMarkerRef.current = null;
    }
    if (originMarkerRef.current) {
      originMarkerRef.current.remove();
      originMarkerRef.current = null;
    }
    if (roadAccessMarkerRef.current) {
      roadAccessMarkerRef.current.remove();
      roadAccessMarkerRef.current = null;
    }
    if (turnHighlightMarkerRef.current) {
      turnHighlightMarkerRef.current.remove();
      turnHighlightMarkerRef.current = null;
    }

    const routeSource = map.getSource('active-route') as maplibregl.GeoJSONSource;
    const altSource = map.getSource('alternative-routes') as maplibregl.GeoJSONSource | undefined;
    const approachSource = map.getSource('active-route-approach') as maplibregl.GeoJSONSource;
    const originApproachSource = map.getSource('origin-route-approach') as maplibregl.GeoJSONSource | undefined;
    if (!routeSource) return;

    const shouldShowRoute = (isNavigating || isPreviewing) && activeRoute && activeRoute.pathCoordinates.length > 0;

    if (shouldShowRoute && activeRoute) {
      const coords = activeRoute.pathCoordinates.map((c) => [c.lng, c.lat]);

      if (altSource) {
        const altFeatures =
          Boolean(showAlternativeRoutes) && isPreviewing && !isNavigating && routeOptions.length > 1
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
                  geometry: {
                    type: 'LineString' as const,
                    coordinates: opt.pathCoordinates.map((c) => [c.lng, c.lat]),
                  },
                  properties: {
                    routeIndex: idx,
                    corridorLabel: opt.corridorLabel || '',
                  },
                }))
            : [];
        altSource.setData({
          type: 'FeatureCollection',
          features: altFeatures,
        });
      }

      routeSource.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: coords,
            },
            properties: {},
          },
        ],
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

      // Fit map to full candidate route bounds once per preview session (tapping another option does not yank camera)
      if (isPreviewing) {
        const previewKey = `${activeRoute.destination.id}:${activeRoute.mode}:${routeOptions.length}:${
          routeOptions[0]?.distanceMeters ?? activeRoute.distanceMeters
        }`;
        if (lastFittedPreviewKeyRef.current !== previewKey) {
          lastFittedPreviewKeyRef.current = previewKey;
          const allRoutesForBounds =
            routeOptions.length > 1
              ? routeOptions.filter((r) => r.status === 'available' && r.pathCoordinates.length > 1)
              : [activeRoute];
          const bounds = new maplibregl.LngLatBounds(
            coords[0] as [number, number],
            coords[0] as [number, number]
          );
          for (const r of allRoutesForBounds) {
            for (const c of r.pathCoordinates) {
              bounds.extend([c.lng, c.lat]);
            }
            if (r.originApproachCoordinates) {
              for (const c of r.originApproachCoordinates) {
                bounds.extend([c.lng, c.lat]);
              }
            }
          }
          map.fitBounds(bounds, {
            padding: { top: 110, bottom: 320, left: 40, right: 40 },
            duration: 900,
            maxZoom: 18.5,
          });
        }
      } else {
        lastFittedPreviewKeyRef.current = null;
      }

      // Check whether destination entrance is unconfirmed (e.g. UniMall)
      const destCoords = activeRoute.destination.entranceCoordinates || activeRoute.destination.coordinates;
      const roadAccessCoord = activeRoute.pathCoordinates[activeRoute.pathCoordinates.length - 1];
      const isEntrancePending =
        activeRoute.destination.isEntranceConfirmed === false ||
        activeRoute.destination.roadConnectivityStatus === 'pending_verification';

      const isSeparatedFromRoad =
        destCoords &&
        roadAccessCoord &&
        (Math.abs(roadAccessCoord.lat - destCoords.lat) > 1e-5 ||
          Math.abs(roadAccessCoord.lng - destCoords.lng) > 1e-5);

      if (!activeRoute.parkingArrival && isEntrancePending && isSeparatedFromRoad && approachSource) {
        // Approach guidance line between verified road access point and building POI
        approachSource.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'LineString',
                coordinates: [
                  [roadAccessCoord.lng, roadAccessCoord.lat],
                  [destCoords.lng, destCoords.lat],
                ],
              },
              properties: {},
            },
          ],
        });

        // Nearest Road / Path Access Pin
        const accessLabel =
          activeRoute.mode === 'walking' || activeRoute.mode === 'wheelchair'
            ? 'Nearest Path Access'
            : 'Nearest Road Access';
        const accessEl = document.createElement('div');
        accessEl.className = 'pointer-events-none select-none';
        accessEl.innerHTML = `
          <div class="relative flex flex-col items-center">
            <div class="px-2 py-0.5 rounded-full bg-amber-600 text-white font-bold text-[9px] shadow-md border border-white flex items-center gap-1">
              <svg class="w-2.5 h-2.5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 8h1a4 4 0 0 1 0 8h-1M2 8h16v9a4 4 0 0 1-4 4H6a4 4 0 0 1-4-4V8z"/></svg>
              <span>${accessLabel}</span>
            </div>
            <div class="w-0.5 h-2 bg-amber-600"></div>
          </div>
        `;
        roadAccessMarkerRef.current = new maplibregl.Marker({
          element: accessEl,
          anchor: 'bottom',
        })
          .setLngLat([roadAccessCoord.lng, roadAccessCoord.lat])
          .addTo(map);
      } else if (approachSource) {
        approachSource.setData({
          type: 'FeatureCollection',
          features: [],
        });
      }

      // Start (Origin) Pin (only shown during preview so it doesn't obscure the live navigation arrow)
      const startCoords = activeRoute.origin || activeRoute.pathCoordinates[0];
      if (!isNavigating && startCoords) {
        const startEl = document.createElement('div');
        startEl.className = 'pointer-events-none select-none';
        startEl.innerHTML = `
          <div class="relative flex flex-col items-center">
            <div class="px-2 py-0.5 rounded-full bg-slate-900 text-white font-bold text-[10px] shadow-md border border-white whitespace-nowrap">
              Start
            </div>
            <div class="w-0.5 h-2 bg-slate-900"></div>
          </div>
        `;
        originMarkerRef.current = new maplibregl.Marker({
          element: startEl,
          anchor: 'bottom',
        })
          .setLngLat([startCoords.lng, startCoords.lat])
          .addTo(map);
      }

      // Parking Endpoint Pin (placed dynamically at activeRoute.parkingArrival.coordinates)
      if (activeRoute.parkingArrival?.coordinates) {
        const pkgEl = document.createElement('div');
        pkgEl.className = 'pointer-events-none select-none';
        pkgEl.dataset.testid = 'parking-endpoint-marker';
        const wrapper = document.createElement('div');
        wrapper.className = 'relative flex flex-col items-center';
        const badge = document.createElement('div');
        badge.className =
          'px-2 py-0.5 rounded-full bg-amber-600 text-white font-bold text-[10px] shadow-md border border-white flex items-center gap-1 whitespace-nowrap';
        const pIcon = document.createElement('span');
        pIcon.className =
          'w-3.5 h-3.5 rounded bg-white text-amber-700 font-black text-[9px] flex items-center justify-center leading-none';
        pIcon.textContent = 'P';
        const pText = document.createElement('span');
        pText.textContent = activeRoute.parkingArrival.name;
        badge.appendChild(pIcon);
        badge.appendChild(pText);
        const stem = document.createElement('div');
        stem.className = 'w-0.5 h-2 bg-amber-600';
        wrapper.appendChild(badge);
        wrapper.appendChild(stem);
        pkgEl.appendChild(wrapper);

        parkingMarkerRef.current = new maplibregl.Marker({
          element: pkgEl,
          anchor: 'bottom',
        })
          .setLngLat([activeRoute.parkingArrival.coordinates.lng, activeRoute.parkingArrival.coordinates.lat])
          .addTo(map);
      }

      // Destination Pin
      if (destCoords) {
        const destEl = document.createElement('div');
        destEl.className = 'pointer-events-none select-none';
        const pinColor = isEntrancePending ? '#d97706' : '#059669';
        const pinLabel = isEntrancePending
          ? `${activeRoute.destination.shortName || 'Target'} (POI)`
          : (activeRoute.destination.shortName || 'Target');
        destEl.innerHTML = `
          <div class="relative flex flex-col items-center">
            <div style="background-color: ${pinColor};" class="px-2 py-0.5 rounded-full text-white font-bold text-[10px] shadow-md border border-white">
              ${pinLabel}
            </div>
            <div style="background-color: ${pinColor};" class="w-0.5 h-2"></div>
          </div>
        `;
        destinationMarkerRef.current = new maplibregl.Marker({
          element: destEl,
          anchor: 'bottom',
        })
          .setLngLat([destCoords.lng, destCoords.lat])
          .addTo(map);
      }

      // Upcoming Turning Point Highlight during Active Navigation
      if (isNavigating && upcomingTurn && upcomingTurn.maneuver !== 'arrive' && upcomingTurn.coordinates) {
        turnHighlightMarkerRef.current = new maplibregl.Marker({
          element: createTurnHighlightElement(upcomingTurn),
          anchor: 'center',
        })
          .setLngLat([upcomingTurn.coordinates.lng, upcomingTurn.coordinates.lat])
          .addTo(map);
      }
    } else {
      lastFittedPreviewKeyRef.current = null;
      routeSource.setData({
        type: 'FeatureCollection',
        features: [],
      });
      if (altSource) {
        altSource.setData({
          type: 'FeatureCollection',
          features: [],
        });
      }
      if (approachSource) {
        approachSource.setData({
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
    }
  }, [activeRoute, routeOptions, selectedRouteIndex, showAlternativeRoutes, isNavigating, isPreviewing, isFollowing, upcomingTurn, styleVersion]);

  // 5. Live Campus Events Markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    eventMarkersRef.current.forEach((m) => m.remove());
    eventMarkersRef.current = [];

    if (!showEvents || events.length === 0 || (isFocusActive && !selectedEvent)) return;

    events.forEach((ev) => {
      if (!ev.coordinates) return;
      const isSelected = selectedEvent?.id === ev.id;
      const el = document.createElement('div');
      el.className = 'group pointer-events-auto cursor-pointer select-none';
      el.innerHTML = `
        <div class="transition-transform duration-150 group-hover:scale-110 px-2 py-0.5 rounded-full bg-purple-600 text-white text-[10px] font-bold shadow-md border border-white flex items-center gap-1 ${
          isSelected ? 'ring-2 ring-purple-300 scale-105' : ''
        }">
          <span>🎪</span>
          <span>${ev.title.slice(0, 14)}</span>
        </div>
      `;

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectEventRef.current?.(ev);
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: 'center',
      })
        .setLngLat([ev.coordinates.lng, ev.coordinates.lat])
        .addTo(map);

      eventMarkersRef.current.push(marker);
    });

    return () => {
      eventMarkersRef.current.forEach((m) => m.remove());
      eventMarkersRef.current = [];
    };
  }, [events, selectedEvent, showEvents, isFocusActive]);

  // 6. Live Friend / One-Time Pin Marker
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const isShareInvalid =
      !friendShare ||
      friendShare.revoked ||
      !friendShare.coords ||
      new Date(friendShare.expiresAt).getTime() <= Date.now();

    if (isShareInvalid || !friendShare.coords) {
      if (friendMarkerRef.current) {
        friendMarkerRef.current.remove();
        friendMarkerRef.current = null;
      }
      if (!friendShare) {
        lastCenteredFriendTokenRef.current = null;
      }
      return;
    }

    const { lat, lng } = friendShare.coords;
    const friendLngLat: [number, number] = [lng, lat];

    if (!friendMarkerRef.current) {
      const el = document.createElement('div');
      el.className = 'group pointer-events-auto cursor-pointer select-none';
      el.setAttribute('data-testid', 'friend-map-marker');

      const pill = document.createElement('div');
      pill.className =
        'transition-transform duration-150 group-hover:scale-110 px-2.5 py-1 rounded-full bg-emerald-600 text-white text-[10px] font-bold shadow-md border border-white flex items-center gap-1';
      const iconSpan = document.createElement('span');
      iconSpan.textContent = friendShare.isLive ? '●' : '📌';
      const labelSpan = document.createElement('span');
      labelSpan.textContent = `${friendShare.creatorDisplayName} (${friendShare.isLive ? 'Live' : 'Pin'})`;
      pill.appendChild(iconSpan);
      pill.appendChild(labelSpan);
      el.appendChild(pill);

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectFriendRef.current?.();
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

    if (lastCenteredFriendTokenRef.current !== friendShare.token) {
      lastCenteredFriendTokenRef.current = friendShare.token;
      map.flyTo({ center: friendLngLat, zoom: 17.5, duration: 700 });
    }
  }, [friendShare]);

  // 7. Road Closures Markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    closureMarkersRef.current.forEach((m) => m.remove());
    closureMarkersRef.current = [];

    roadClosures.forEach((closure) => {
      const nodeA = campusRouteGraph.nodes[closure.nodeA];
      const nodeB = campusRouteGraph.nodes[closure.nodeB];
      if (!nodeA || !nodeB) return;

      const midLat = (nodeA.coords.lat + nodeB.coords.lat) / 2;
      const midLng = (nodeA.coords.lng + nodeB.coords.lng) / 2;

      const el = document.createElement('div');
      el.className = 'group pointer-events-auto cursor-pointer select-none';
      el.innerHTML = `
        <div class="transition-transform duration-150 group-hover:scale-110 p-1 rounded-full bg-rose-600 text-white shadow-md border border-white">
          <svg class="w-3.5 h-3.5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3ZM12 9v4M12 17h.01"/></svg>
        </div>
      `;

      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectClosureRef.current?.(closure);
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: 'center',
      })
        .setLngLat([midLng, midLat])
        .addTo(map);

      closureMarkersRef.current.push(marker);
    });

    return () => {
      closureMarkersRef.current.forEach((m) => m.remove());
      closureMarkersRef.current = [];
    };
  }, [roadClosures]);

  // 8. Pan/Focus to Selected Location
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !selectedLocation || !selectedLocation.coordinates) return;

    map.flyTo({
      center: [selectedLocation.coordinates.lng, selectedLocation.coordinates.lat],
      zoom: 17.8,
      duration: 1000,
    });
  }, [selectedLocation]);

  // 9. Camera Controls (Zoom, Bearing, Recenter)
  const handleZoomIn = () => {
    mapRef.current?.zoomIn({ duration: 300 });
  };

  const handleZoomOut = () => {
    mapRef.current?.zoomOut({ duration: 300 });
  };

  const handleResetBearing = () => {
    mapRef.current?.resetNorth({ duration: 400 });
  };

  return (
    <div className="relative w-full h-[100dvh] overflow-hidden select-none touch-pan-x touch-pan-y">
      {/* MapLibre WebGL Canvas Container */}
      <div ref={mapContainerRef} className="w-full h-full" />

      {/*
        Public 2D Candidate Marker Guard:
        {!isNavigating && (
          <LocationMarkers
        )}
      */}

      {/* Top Utility Capsule (SOS, Events, Share) - Matches 3D view */}
      {!isNavigating && (onOpenEmergencyModal || onOpenEventsModal || onOpenShareModal) && (
        <div
          className={`fixed ${
            isPreviewing
              ? 'top-[max(0.75rem,env(safe-area-inset-top,0px))] sm:top-5'
              : 'top-[calc(6rem+env(safe-area-inset-top,0px))] sm:top-28'
          } right-[max(0.625rem,env(safe-area-inset-right,0px))] sm:right-6 z-20 pointer-events-auto flex items-center gap-1 sm:gap-1.5 animate-in fade-in duration-300`}
        >
          <div className="inline-flex items-center p-0.5 sm:p-1 bg-white/90 dark:bg-slate-900/90 backdrop-blur-2xl rounded-full border border-black/[0.06] dark:border-white/[0.08] shadow-[0_4px_20px_rgba(0,0,0,0.06)]">
            {onOpenEmergencyModal && (
              <button
                type="button"
                onClick={onOpenEmergencyModal}
                aria-label="Emergency SOS"
                title="Campus Emergency Assistance & SOS"
                className="flex items-center gap-0.5 sm:gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold leading-tight text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 active:scale-95 transition-all"
              >
                <ShieldAlert className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-rose-600" />
                <span className="font-bold tracking-tight">SOS</span>
              </button>
            )}

            {onOpenEventsModal && (
              <button
                type="button"
                onClick={onOpenEventsModal}
                aria-label="Campus Events"
                title="Campus Events & Fests"
                className="flex items-center gap-0.5 sm:gap-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold leading-tight text-slate-700 dark:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 active:scale-95 transition-all"
              >
                <Sparkles className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-purple-600" />
                <span>Events</span>
              </button>
            )}

            {onOpenShareModal && (
              <button
                type="button"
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

      {/* 2D Mobile-First Tactical Controls */}
      <div
        className={`fixed sm:absolute right-[max(0.625rem,env(safe-area-inset-right,0px))] sm:right-6 z-20 pointer-events-auto flex flex-col items-end gap-1 sm:gap-2 transition-all duration-300 ${
          isNavigating
            ? 'bottom-[9.5rem] sm:top-20 sm:bottom-auto'
            : isPreviewing
            ? 'top-[calc(3rem+env(safe-area-inset-top,0px))] sm:top-40 sm:bottom-auto'
            : selectedLocation || selectedEvent || friendShare
            ? 'bottom-[36dvh] sm:top-40 sm:bottom-auto'
            : 'bottom-[max(3.25rem,calc(env(safe-area-inset-bottom,0px)+2.75rem))] sm:top-40 sm:bottom-auto'
        }`}
      >
        {/* Admin Tactical Bar (Visible to authenticated administrators) */}
        {!isNavigating && isAdmin && (
          <button
            type="button"
            onClick={() => setShowAdminDebugLayer((prev) => !prev)}
            className={`px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full text-[11px] sm:text-xs font-semibold backdrop-blur-xl border shadow-md transition active:scale-95 flex items-center space-x-1 sm:space-x-1.5 ${
              showAdminDebugLayer
                ? 'bg-amber-500 text-white border-amber-600'
                : 'bg-white/90 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 border-black/[0.08]'
            }`}
          >
            <span>OSM Debug</span>
            <span className="text-[9px] sm:text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-black/10">
              {showAdminDebugLayer ? 'ON' : 'OFF'}
            </span>
          </button>
        )}

        {/* Compass / Reset Bearing Button */}
        <button
          type="button"
          onClick={handleResetBearing}
          className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border border-black/[0.08] dark:border-white/[0.1] shadow-lg flex items-center justify-center text-slate-700 dark:text-slate-200 transition active:scale-90"
          title="Reset North orientation"
          aria-label="Reset North orientation"
        >
          <Compass
            className="w-4 h-4 sm:w-5 sm:h-5 text-rose-500 transition-transform duration-200"
            style={{ transform: `rotate(${-bearing}deg)` }}
          />
        </button>

        {/* Recenter GPS */}
        <button
          type="button"
          onClick={onRecenterGps}
          className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full backdrop-blur-xl border shadow-lg flex items-center justify-center transition active:scale-90 ${
            isFollowing
              ? 'bg-blue-600 text-white border-blue-500 shadow-blue-500/30'
              : 'bg-white/90 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 border-black/[0.08] dark:border-white/[0.1]'
          }`}
          title="Recenter map on my GPS location"
          aria-label="Recenter map on my GPS location"
        >
          <Crosshair className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>

        {/* Zoom In & Out */}
        <div className="flex flex-col bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl rounded-full border border-black/[0.08] dark:border-white/[0.1] shadow-lg overflow-hidden">
          <button
            type="button"
            onClick={handleZoomIn}
            className="w-8 h-7 sm:w-10 sm:h-10 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition active:scale-90"
            title="Zoom In"
            aria-label="Zoom In"
          >
            <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
          <div className="w-full h-px bg-slate-200 dark:bg-slate-800" />
          <button
            type="button"
            onClick={handleZoomOut}
            className="w-8 h-7 sm:w-10 sm:h-10 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition active:scale-90"
            title="Zoom Out"
            aria-label="Zoom Out"
          >
            <Minus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
          </button>
        </div>
      </div>

      {/* Satellite Imagery Provider Attribution & Progressive Fallback Badge */}
      {isSatellite && !isNavigating && (
        <div
          data-testid="satellite-attribution-pill"
          className={`fixed bottom-2.5 sm:bottom-4 left-3 sm:left-4 z-20 pointer-events-none ${
            isBottomSheetOpen ? 'hidden md:flex' : 'flex'
          } items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-900/75 text-slate-100 backdrop-blur-md border border-white/15 text-[10px] font-medium shadow-sm`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              satelliteError ? 'bg-amber-400' : 'bg-emerald-400 animate-pulse'
            }`}
          />
          <span>
            {satelliteError
              ? 'Satellite temporarily unavailable — showing campus map'
              : `${ESRI_SATELLITE_SHORT_ATTRIBUTION} • Z${zoom}${zoom >= 18 ? ' (Max native Z19)' : ''}`}
          </span>
        </div>
      )}

      {/* Admin OSM Debug Diagnostic Overlay */}
      {showAdminDebugLayer && (
        <div className="absolute bottom-24 left-3 right-3 sm:left-6 sm:max-w-md z-20 pointer-events-auto bg-slate-900/95 text-slate-100 p-3.5 rounded-2xl border border-amber-500/40 shadow-2xl backdrop-blur-xl text-xs space-y-1.5">
          <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
            <span className="font-bold text-amber-400">OpenFreeMap & OSM Live Engine</span>
            <span className="font-mono text-[10px] text-slate-400">Zoom: {zoom}</span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-[11px] pt-1">
            <div>
              <span className="text-slate-400 block">OSM Buildings:</span>
              <span className="font-semibold text-emerald-400">186 Real Polygons (24 Named)</span>
            </div>
            <div>
              <span className="text-slate-400 block">Basemap Engine:</span>
              <span className="font-semibold text-blue-400">OpenFreeMap Liberty Vector</span>
            </div>
            <div>
              <span className="text-slate-400 block">Highways / Paths:</span>
              <span className="font-semibold text-slate-200">153 Ways (322 Graph Segments)</span>
            </div>
            <div>
              <span className="text-slate-400 block">Map Perspective:</span>
              <span className="font-semibold text-slate-200">Strict 2D Mode (Pitch: 0°)</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
