import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Compass,
  Navigation2,
  Plus,
  Minus,
  Settings,
  AlertTriangle,
  CheckCircle,
  Box,
  Layers,
} from 'lucide-react';
import { CampusLocation, LocationCategory } from '../../types/location';
import { GeoPosition, RoutePlan } from '../../types/navigation';
import { PublicCampusEvent } from '../../types/events';
import { LiveLocationShare } from '../../types/locationSharing';
import { RoadClosure } from '../../types/roadClosure';
import { googleMapsService } from '../../services/googleMapsService';
import { LPU_CAMPUS_BOUNDS, LPU_CAMPUS_CENTER } from '../../data/campusBounds';
import { campusRouteGraph } from '../../data/campusRouteGraph';

interface GoogleCampusMapProps {
  locations: CampusLocation[];
  selectedLocation: CampusLocation | null;
  onSelectLocation: (location: CampusLocation) => void;
  userPosition: GeoPosition | null;
  heading: number | null;
  selectedCategory: LocationCategory | 'all';
  activeRoute: RoutePlan | null;
  isNavigating: boolean;
  isPreviewing?: boolean;
  isFollowing: boolean;
  onSetIsFollowing?: (following: boolean) => void;
  isNorthUp?: boolean;
  onToggleNorthUp?: () => void;
  events?: PublicCampusEvent[];
  selectedEvent?: PublicCampusEvent | null;
  onSelectEvent?: (event: PublicCampusEvent) => void;
  friendShare?: LiveLocationShare | null;
  onSelectFriend?: () => void;
  roadClosures?: RoadClosure[];
  onOpenConfigModal: () => void;
  onFallbackTo2D: () => void;
}

/**
 * Creates a crisp clickable HTML pill overlay on Google Maps using OverlayView,
 * eliminating bare circular graph dots while rendering readable campus building labels.
 */
function createHtmlOverlay(
  googleMaps: any,
  map: any,
  coords: { lat: number; lng: number },
  element: HTMLDivElement,
  zIndex = 50
) {
  const OverlayClass = googleMaps?.OverlayView;
  if (!OverlayClass) return null;

  class HtmlBadgeOverlay extends OverlayClass {
    private position: any;
    private div: HTMLDivElement;
    private zIdx: number;

    constructor(pos: { lat: number; lng: number }, el: HTMLDivElement, z: number) {
      super();
      this.position = new googleMaps.LatLng(pos.lat, pos.lng);
      this.div = el;
      this.zIdx = z;
    }

    onAdd() {
      this.div.style.position = 'absolute';
      this.div.style.zIndex = String(this.zIdx);
      const panes = this.getPanes();
      panes?.overlayMouseTarget?.appendChild(this.div);
    }

    draw() {
      const projection = this.getProjection();
      if (!projection) return;
      const point = projection.fromLatLngToDivPixel(this.position);
      if (!point) return;
      this.div.style.left = `${point.x}px`;
      this.div.style.top = `${point.y}px`;
      this.div.style.transform = 'translate(-50%, -100%)';
    }

    onRemove() {
      if (this.div.parentNode) {
        this.div.parentNode.removeChild(this.div);
      }
    }
  }

  const overlay = new HtmlBadgeOverlay(coords, element, zIndex);
  overlay.setMap(map);
  return overlay;
}

export const GoogleCampusMap: React.FC<GoogleCampusMapProps> = ({
  locations,
  selectedLocation,
  onSelectLocation,
  userPosition,
  heading,
  selectedCategory,
  activeRoute,
  isNavigating,
  isPreviewing = false,
  isFollowing,
  onSetIsFollowing,
  isNorthUp = false,
  onToggleNorthUp,
  events = [],
  selectedEvent,
  onSelectEvent,
  friendShare,
  onSelectFriend,
  roadClosures = [],
  onOpenConfigModal,
  onFallbackTo2D,
}) => {
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const mapsLibRef = useRef<any>(null);
  const markerClassRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const routeCasingPolylineRef = useRef<any>(null);
  const routePolylineRef = useRef<any>(null);
  const startEndMarkersRef = useRef<any[]>([]);
  const userMarkerRef = useRef<any>(null);
  const userAccuracyCircleRef = useRef<any>(null);

  const [isLoaded, setIsLoaded] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mapTilt, setMapTilt] = useState<number>(0);

  // Initialize Map Instance only after the container exists in DOM
  useEffect(() => {
    let isMounted = true;

    async function initGoogleMaps() {
      // Container existence guard
      if (!mapContainerRef.current) {
        return;
      }

      if (mapInstanceRef.current) {
        return;
      }

      if (!googleMapsService.isConfigured()) {
        if (isMounted) {
          setIsLoaded(false);
          setLoadError('Google Maps API key is not configured. Add your key or switch to the 2D Leaflet map.');
        }
        return;
      }

      try {
        setLoadError(null);

        // Official Google Maps dynamic library loader import
        const mapsLib = await googleMapsService.importLibrary('maps');
        const markerLib = await googleMapsService.importLibrary('marker');

        if (!isMounted || !mapContainerRef.current) return;

        const MapClass = mapsLib?.Map || (window as any).google?.maps?.Map;
        if (typeof MapClass !== 'function') {
          throw new Error('Google Maps Map class could not be resolved as a constructor.');
        }

        mapsLibRef.current = mapsLib;
        markerClassRef.current = markerLib?.Marker || (window as any).google?.maps?.Marker;

        const map = new MapClass(mapContainerRef.current, {
          center: { lat: LPU_CAMPUS_CENTER.lat, lng: LPU_CAMPUS_CENTER.lng },
          zoom: 16,
          minZoom: 14,
          maxZoom: 20,
          mapTypeId: 'roadmap',
          disableDefaultUI: true,
          gestureHandling: 'greedy',
          clickableIcons: true,
          restriction: {
            latLngBounds: {
              north: LPU_CAMPUS_BOUNDS.northEast.lat,
              south: LPU_CAMPUS_BOUNDS.southWest.lat,
              east: LPU_CAMPUS_BOUNDS.northEast.lng,
              west: LPU_CAMPUS_BOUNDS.southWest.lng,
            },
            strictBounds: false,
          },
          styles: [
            {
              featureType: 'poi.business',
              stylers: [{ visibility: 'simplified' }],
            },
            {
              featureType: 'poi.school',
              elementType: 'geometry',
              stylers: [{ color: '#f1f5f9' }],
            },
            {
              featureType: 'road',
              elementType: 'geometry',
              stylers: [{ lightness: 5 }],
            },
          ],
        });

        map.addListener('dragstart', () => {
          onSetIsFollowing?.(false);
        });

        mapInstanceRef.current = map;
        setIsLoaded(true);
      } catch (err: any) {
        if (!isMounted) return;
        console.error('Google Maps initialization failed:', err?.message || err);
        setIsLoaded(false);
        setLoadError(err?.message || 'Google Maps failed to initialize. You can switch to the 2D Leaflet map.');
      }
    }

    initGoogleMaps();

    const unsub = googleMapsService.subscribe((status, err) => {
      if (!isMounted) return;
      if (status === 'error') {
        setIsLoaded(false);
        setLoadError(err || 'Google Maps authentication failed.');
      } else if (status === 'ready' && !mapInstanceRef.current) {
        initGoogleMaps();
      }
    });

    return () => {
      isMounted = false;
      unsub();
      if (mapInstanceRef.current) {
        mapInstanceRef.current = null;
      }
    };
  }, [onSetIsFollowing]);

  // Handle Location & Event Markers (Clean labeled campus markers; zero circular road graph dots)
  useEffect(() => {
    const map = mapInstanceRef.current;
    const googleMaps = (window as any).google?.maps;
    if (!map || !googleMaps) return;

    // Clear previous markers / overlays
    markersRef.current.forEach((m) => m.setMap(null));
    markersRef.current = [];

    const MarkerClass = markerClassRef.current || googleMaps?.Marker;
    const SymbolPath = googleMaps?.SymbolPath;

    // Key campus landmarks + Block 26 & Block 27 + verified academic buildings
    const primaryIds = new Set([
      'lpu-main-gate',
      'baldevraj-mittal-auditorium',
      'uni-health-center',
      'unimall',
      'block-34',
      'block-36',
      'block-38',
      'central-library',
      'unipolis',
      'unihospital',
      'block-30-admin',
    ]);

    const block26 = locations.find((l) => l.id === 'block-26');
    const block27 = locations.find((l) => l.id === 'block-27');

    // Render combined clickable Block 26 & Block 27 pills at verified Block 25-28 coordinate
    const showBlock26 = block26 && (selectedCategory === 'all' || block26.category === selectedCategory || selectedLocation?.id === 'block-26');
    const showBlock27 = block27 && (selectedCategory === 'all' || block27.category === selectedCategory || selectedLocation?.id === 'block-27');

    if ((showBlock26 || showBlock27) && (block26?.coordinates || block27?.coordinates)) {
      const anchorCoord = (block26?.coordinates || block27?.coordinates)!;
      const clusterEl = document.createElement('div');
      clusterEl.className = 'flex flex-col items-center pointer-events-auto select-none';

      const row = document.createElement('div');
      row.className = 'flex items-center gap-1 bg-white/95 p-0.5 rounded-full shadow-[0_4px_14px_rgba(0,0,0,0.28)] border border-slate-200';

      if (showBlock26 && block26) {
        const isSel26 = selectedLocation?.id === 'block-26';
        const btn26 = document.createElement('button');
        btn26.type = 'button';
        btn26.className = `px-2.5 py-1 rounded-full text-[11px] font-bold text-white transition-transform hover:scale-105 cursor-pointer ${
          isSel26 ? 'ring-2 ring-blue-300 scale-105' : ''
        }`;
        btn26.style.backgroundColor = isSel26 ? '#1d4ed8' : '#2563eb';
        btn26.textContent = 'Block 26';
        btn26.addEventListener('click', (e) => {
          e.stopPropagation();
          onSelectLocation(block26);
        });
        row.appendChild(btn26);
      }

      if (showBlock27 && block27) {
        const isSel27 = selectedLocation?.id === 'block-27';
        const btn27 = document.createElement('button');
        btn27.type = 'button';
        btn27.className = `px-2.5 py-1 rounded-full text-[11px] font-bold text-white transition-transform hover:scale-105 cursor-pointer ${
          isSel27 ? 'ring-2 ring-indigo-300 scale-105' : ''
        }`;
        btn27.style.backgroundColor = isSel27 ? '#4338ca' : '#4f46e5';
        btn27.textContent = 'Block 27';
        btn27.addEventListener('click', (e) => {
          e.stopPropagation();
          onSelectLocation(block27);
        });
        row.appendChild(btn27);
      }

      const stem = document.createElement('div');
      stem.className = 'w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-t-[5px] border-t-white -mt-[0.5px]';

      clusterEl.appendChild(row);
      clusterEl.appendChild(stem);

      const overlay = createHtmlOverlay(
        googleMaps,
        map,
        anchorCoord,
        clusterEl,
        selectedLocation?.id === 'block-26' || selectedLocation?.id === 'block-27' ? 120 : 80
      );
      if (overlay) markersRef.current.push(overlay);
    }

    // Filter primary building & selected markers (never bare dots)
    const visibleLocations = locations.filter((loc) => {
      if (!loc.coordinates) return false;
      if (loc.id === 'block-26' || loc.id === 'block-27' || loc.id === 'block-25-28') return false;
      if (loc.id === 'building-41' && !loc.isEntranceConfirmed && selectedLocation?.id !== 'building-41') {
        return false;
      }
      const isSelected = selectedLocation?.id === loc.id;
      if (isSelected) return true;
      if (!primaryIds.has(loc.id)) return false;
      if (selectedCategory !== 'all' && loc.category !== selectedCategory) return false;
      return true;
    });

    visibleLocations.forEach((loc) => {
      const isSelected = selectedLocation?.id === loc.id;
      const markerPosition = loc.entranceCoordinates || loc.coordinates!;

      let bgColor = '#1e293b';
      let label = loc.shortName || loc.name;
      if (loc.id === 'lpu-main-gate') {
        bgColor = '#059669';
        label = 'Main Gate';
      } else if (loc.id === 'baldevraj-mittal-auditorium') {
        bgColor = '#8b5cf6';
        label = 'Mittal Auditorium';
      } else if (loc.id === 'uni-health-center') {
        bgColor = '#dc2626';
        label = 'Uni Health Center';
      } else if (loc.id === 'unimall') {
        bgColor = '#d97706';
        label = 'UniMall';
      } else if (loc.blockNumber) {
        bgColor = '#0284c7';
        label = `Block ${loc.blockNumber}`;
      }

      const el = document.createElement('div');
      el.className = 'flex flex-col items-center cursor-pointer pointer-events-auto select-none transition-transform hover:scale-105';
      el.innerHTML = `
        <div style="background-color: ${isSelected ? '#2563eb' : bgColor};"
             class="px-2.5 py-1 rounded-full shadow-[0_3px_12px_rgba(0,0,0,0.3)] border-[1.5px] border-white text-white text-[11px] font-bold whitespace-nowrap ${
               isSelected ? 'scale-110 ring-4 ring-blue-400/50' : ''
             }">
          ${label}
        </div>
        <div style="border-top-color: ${isSelected ? '#2563eb' : bgColor};" class="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-t-[5px] -mt-[0.5px]"></div>
      `;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectLocation(loc);
      });

      const overlay = createHtmlOverlay(googleMaps, map, markerPosition, el, isSelected ? 120 : 70);
      if (overlay) markersRef.current.push(overlay);
    });

    // Event markers
    if (MarkerClass && SymbolPath) {
      events.forEach((evt) => {
        if (!evt.coordinates) return;
        const isSelected = selectedEvent?.id === evt.id;

        const evtMarker = new MarkerClass({
          position: { lat: evt.coordinates.lat, lng: evt.coordinates.lng },
          map,
          title: `Event: ${evt.title}`,
          icon: {
            path: SymbolPath.BACKWARD_CLOSED_ARROW,
            fillColor: isSelected ? '#dc2626' : '#ea580c',
            fillOpacity: 1,
            scale: 5,
            strokeColor: '#ffffff',
            strokeWeight: 1.5,
          },
          zIndex: isSelected ? 120 : 80,
        });

        evtMarker.addListener('click', () => {
          onSelectEvent?.(evt);
        });

        markersRef.current.push(evtMarker);
      });
    }

    // Friend live marker
    if (friendShare && friendShare.coords) {
      const fEl = document.createElement('div');
      fEl.className = 'cursor-pointer pointer-events-auto';
      fEl.innerHTML = `
        <div class="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold shadow-md border border-white">
          ${friendShare.creatorDisplayName}
        </div>
      `;
      fEl.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectFriend?.();
      });
      const overlay = createHtmlOverlay(googleMaps, map, friendShare.coords, fEl, 150);
      if (overlay) markersRef.current.push(overlay);
    }

    // Road Closures badges (no circle dot)
    roadClosures.forEach((closure) => {
      const nodeA = campusRouteGraph.nodes[closure.nodeA];
      const nodeB = campusRouteGraph.nodes[closure.nodeB];
      if (!nodeA || !nodeB) return;

      const midLat = (nodeA.coords.lat + nodeB.coords.lat) / 2;
      const midLng = (nodeA.coords.lng + nodeB.coords.lng) / 2;

      const cEl = document.createElement('div');
      cEl.className = 'pointer-events-auto';
      cEl.innerHTML = `
        <div class="px-2 py-0.5 rounded-full bg-rose-600 text-white text-[9px] font-bold shadow border border-white">
          Closed
        </div>
      `;
      const overlay = createHtmlOverlay(googleMaps, map, { lat: midLat, lng: midLng }, cEl, 110);
      if (overlay) markersRef.current.push(overlay);
    });
  }, [
    isLoaded,
    locations,
    selectedLocation,
    selectedCategory,
    events,
    selectedEvent,
    friendShare,
    roadClosures,
    onSelectLocation,
    onSelectEvent,
    onSelectFriend,
  ]);

  // Handle Active Route Polyline & Start / Destination Pins (visible in both Preview & Active Navigation)
  useEffect(() => {
    const map = mapInstanceRef.current;
    const googleMaps = (window as any).google?.maps;
    if (!map) return;

    if (routeCasingPolylineRef.current) {
      routeCasingPolylineRef.current.setMap(null);
      routeCasingPolylineRef.current = null;
    }
    if (routePolylineRef.current) {
      routePolylineRef.current.setMap(null);
      routePolylineRef.current = null;
    }
    startEndMarkersRef.current.forEach((m) => m.setMap(null));
    startEndMarkersRef.current = [];

    const shouldShowRoute =
      (isNavigating || isPreviewing) &&
      activeRoute &&
      activeRoute.status === 'available' &&
      activeRoute.pathCoordinates.length >= 2;

    if (!shouldShowRoute || !activeRoute) {
      return;
    }

    const PolylineClass = mapsLibRef.current?.Polyline || googleMaps?.Polyline;
    const LatLngBoundsClass = mapsLibRef.current?.LatLngBounds || googleMaps?.LatLngBounds;

    if (!PolylineClass) return;

    const path = activeRoute.pathCoordinates.map((pt) => ({
      lat: pt.lat,
      lng: pt.lng,
    }));

    // High-contrast outer casing
    routeCasingPolylineRef.current = new PolylineClass({
      path,
      geodesic: true,
      strokeColor: '#1d4ed8',
      strokeOpacity: 0.55,
      strokeWeight: 10,
      map,
      zIndex: 59,
    });

    // Vivid Google-style blue navigation polyline
    routePolylineRef.current = new PolylineClass({
      path,
      geodesic: true,
      strokeColor: '#2563eb',
      strokeOpacity: 0.98,
      strokeWeight: 6,
      map,
      zIndex: 60,
    });

    // Start Marker
    const startCoord = activeRoute.origin || activeRoute.pathCoordinates[0];
    if (startCoord && googleMaps) {
      const startEl = document.createElement('div');
      startEl.className = 'flex flex-col items-center pointer-events-none';
      startEl.innerHTML = `
        <div class="px-2 py-0.5 rounded-full bg-slate-900 text-white font-bold text-[10px] shadow-md border border-white whitespace-nowrap">
          Start (Your GPS)
        </div>
        <div class="w-0.5 h-2 bg-slate-900"></div>
      `;
      const startOverlay = createHtmlOverlay(googleMaps, map, startCoord, startEl, 130);
      if (startOverlay) startEndMarkersRef.current.push(startOverlay);
    }

    // Destination Marker
    const destCoord =
      activeRoute.destination.entranceCoordinates ||
      activeRoute.destination.coordinates ||
      activeRoute.pathCoordinates[activeRoute.pathCoordinates.length - 1];
    if (destCoord && googleMaps) {
      const destEl = document.createElement('div');
      destEl.className = 'flex flex-col items-center pointer-events-none';
      destEl.innerHTML = `
        <div class="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white font-bold text-[10px] shadow-md border border-white whitespace-nowrap">
          ${activeRoute.destination.shortName || activeRoute.destination.name}
        </div>
        <div class="w-0.5 h-2 bg-emerald-600"></div>
      `;
      const destOverlay = createHtmlOverlay(googleMaps, map, destCoord, destEl, 135);
      if (destOverlay) startEndMarkersRef.current.push(destOverlay);
    }

    // Fit map bounds to route upon preview or when starting
    if ((isPreviewing || !isNavigating) && path.length > 0 && LatLngBoundsClass) {
      const bounds = new LatLngBoundsClass();
      path.forEach((pt: any) => bounds.extend(pt));
      map.fitBounds(bounds, {
        top: 90,
        bottom: isPreviewing ? 300 : 140,
        left: 40,
        right: 40,
      });
    }
  }, [isLoaded, activeRoute, isNavigating, isPreviewing]);

  // Handle User Location Puck & Heading
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !userPosition) {
      if (userMarkerRef.current) {
        userMarkerRef.current.setMap(null);
        userMarkerRef.current = null;
      }
      if (userAccuracyCircleRef.current) {
        userAccuracyCircleRef.current.setMap(null);
        userAccuracyCircleRef.current = null;
      }
      return;
    }

    const CircleClass = mapsLibRef.current?.Circle || (window as any).google?.maps?.Circle;
    const MarkerClass = markerClassRef.current || (window as any).google?.maps?.Marker;
    const SymbolPath = (window as any).google?.maps?.SymbolPath;

    if (!MarkerClass || !CircleClass || !SymbolPath) return;

    const userCoord = {
      lat: userPosition.coords.latitude,
      lng: userPosition.coords.longitude,
    };

    // User GPS accuracy circle
    if (!userAccuracyCircleRef.current) {
      userAccuracyCircleRef.current = new CircleClass({
        strokeColor: '#3b82f6',
        strokeOpacity: 0.3,
        strokeWeight: 1,
        fillColor: '#60a5fa',
        fillOpacity: 0.15,
        map,
        center: userCoord,
        radius: userPosition.coords.accuracy || 15,
        zIndex: 40,
      });
    } else {
      userAccuracyCircleRef.current.setCenter(userCoord);
      userAccuracyCircleRef.current.setRadius(userPosition.coords.accuracy || 15);
    }

    // User directional arrow icon
    const rotation = heading !== null && !isNaN(heading) ? heading : 0;
    const arrowSymbol = {
      path: SymbolPath.FORWARD_CLOSED_ARROW,
      fillColor: '#2563eb',
      fillOpacity: 1,
      scale: 5,
      strokeColor: '#ffffff',
      strokeWeight: 2,
      rotation: rotation,
    };

    if (!userMarkerRef.current) {
      userMarkerRef.current = new MarkerClass({
        position: userCoord,
        map,
        title: 'Your Location',
        icon: arrowSymbol,
        zIndex: 200,
      });
    } else {
      userMarkerRef.current.setPosition(userCoord);
      userMarkerRef.current.setIcon(arrowSymbol);
    }

    // Auto-center camera if isFollowing is active
    if (isFollowing) {
      map.panTo(userCoord);
      if (isNavigating) {
        if (!isNorthUp && heading !== null && typeof map.setHeading === 'function') {
          map.setHeading(heading);
        }
      }
    }
  }, [isLoaded, userPosition, heading, isFollowing, isNavigating, isNorthUp]);

  // Recenter GPS Handler
  const handleRecenter = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    onSetIsFollowing?.(true);

    if (userPosition) {
      map.panTo({
        lat: userPosition.coords.latitude,
        lng: userPosition.coords.longitude,
      });
      map.setZoom(17);
    } else {
      map.panTo({
        lat: LPU_CAMPUS_CENTER.lat,
        lng: LPU_CAMPUS_CENTER.lng,
      });
      map.setZoom(16);
    }
  }, [userPosition, onSetIsFollowing]);

  // Toggle 2D / 3D Tilt in Google Maps
  const handleToggleTilt = useCallback(() => {
    const map = mapInstanceRef.current;
    if (!map || typeof map.setTilt !== 'function') return;

    if (mapTilt === 0) {
      map.setTilt(45);
      setMapTilt(45);
    } else {
      map.setTilt(0);
      setMapTilt(0);
    }
  }, [mapTilt]);

  // Zoom handlers
  const handleZoomIn = () => {
    const map = mapInstanceRef.current;
    if (map) map.setZoom(map.getZoom() + 1);
  };

  const handleZoomOut = () => {
    const map = mapInstanceRef.current;
    if (map) map.setZoom(map.getZoom() - 1);
  };

  return (
    <div className="relative w-full h-full flex-1 overflow-hidden bg-slate-100">
      {/* Map Container */}
      <div ref={mapContainerRef} className="w-full h-full" />

      {/* Fallback Banner when API Key is unconfigured or failed */}
      {(!isLoaded || loadError) && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-6 bg-slate-900/40 backdrop-blur-md animate-fade-in">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 rounded-3xl p-6 shadow-2xl border border-slate-200 dark:border-slate-800 text-center space-y-4">
            <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center text-blue-600 dark:text-blue-400">
              <AlertTriangle className="w-7 h-7" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Google Maps Platform
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {loadError || 'Add your Google Maps API key to access real Google road networks, building outlines, and Places API.'}
              </p>
            </div>

            <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2">
              <button
                type="button"
                onClick={onFallbackTo2D}
                className="w-full sm:w-auto px-5 py-2.5 bg-slate-900 hover:bg-black dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold rounded-2xl shadow-sm transition flex items-center justify-center space-x-1.5"
              >
                <Layers className="w-3.5 h-3.5" />
                <span>Switch to 2D Leaflet Map</span>
              </button>
              <button
                type="button"
                onClick={onOpenConfigModal}
                className="w-full sm:w-auto px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-2xl shadow-sm transition flex items-center justify-center space-x-1.5"
              >
                <Settings className="w-3.5 h-3.5" />
                <span>Configure API Key</span>
              </button>
            </div>

            <p className="text-[11px] text-slate-400 dark:text-slate-500">
              The 2D Leaflet map is fully offline-ready and verified with all campus road networks and building numbers.
            </p>
          </div>
        </div>
      )}

      {/* On-Map Floating Controls (Apple Maps / Google Maps minimal style) */}
      {isLoaded && (
        <div className="absolute right-4 top-24 z-20 flex flex-col space-y-2 pointer-events-auto">
          {/* 2D / 3D Tilt Toggle */}
          <button
            type="button"
            onClick={handleToggleTilt}
            className={`w-10 h-10 rounded-2xl backdrop-blur-xl border shadow-lg flex items-center justify-center transition active:scale-95 ${
              mapTilt > 0
                ? 'bg-blue-600 text-white border-blue-700'
                : 'bg-white/90 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 border-black/[0.06] dark:border-white/[0.08]'
            }`}
            title={mapTilt > 0 ? 'Switch to Flat 2D View' : 'Switch to 3D Tilted View'}
          >
            {mapTilt > 0 ? <Box className="w-4 h-4" /> : <Layers className="w-4 h-4" />}
          </button>

          {/* North-Up or Compass Heading */}
          {isNavigating && onToggleNorthUp && (
            <button
              type="button"
              onClick={onToggleNorthUp}
              className={`w-10 h-10 rounded-2xl backdrop-blur-xl border shadow-lg flex items-center justify-center transition active:scale-95 ${
                isNorthUp
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 border-transparent'
                  : 'bg-white/90 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 border-black/[0.06] dark:border-white/[0.08]'
              }`}
              title={isNorthUp ? 'Following Movement Bearing' : 'Lock Map North Up'}
            >
              <Compass
                className="w-4 h-4 transition-transform duration-200"
                style={{ transform: `rotate(${-(heading || 0)}deg)` }}
              />
            </button>
          )}

          {/* Recenter GPS */}
          <button
            type="button"
            onClick={handleRecenter}
            className={`w-10 h-10 rounded-2xl backdrop-blur-xl border shadow-lg flex items-center justify-center transition active:scale-95 ${
              isFollowing
                ? 'bg-blue-600 text-white border-blue-700'
                : 'bg-white/90 dark:bg-slate-900/90 text-slate-700 dark:text-slate-200 border-black/[0.06] dark:border-white/[0.08]'
            }`}
            title="Recenter Camera to My GPS"
          >
            <Navigation2 className="w-4 h-4" />
          </button>

          {/* Zoom In & Out */}
          <div className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl rounded-2xl border border-black/[0.06] dark:border-white/[0.08] shadow-lg flex flex-col divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={handleZoomIn}
              className="w-10 h-9 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition"
              title="Zoom In"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleZoomOut}
              className="w-10 h-9 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition"
              title="Zoom Out"
            >
              <Minus className="w-4 h-4" />
            </button>
          </div>

          {/* Google Maps Settings Gear */}
          <button
            type="button"
            onClick={onOpenConfigModal}
            className="w-10 h-10 rounded-2xl bg-white/90 dark:bg-slate-900/90 backdrop-blur-xl border border-black/[0.06] dark:border-white/[0.08] text-slate-600 dark:text-slate-300 shadow-lg flex items-center justify-center hover:text-slate-900 dark:hover:text-white transition active:scale-95"
            title="Google Maps Platform Key & Security Settings"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Notice for Building 41 Verified Entrance */}
      {selectedLocation?.id === 'building-41' && (
        <div className="absolute top-20 left-4 right-16 z-20 pointer-events-none">
          <div className="inline-flex items-center space-x-2 px-3 py-1.5 rounded-2xl bg-amber-500/90 backdrop-blur-md text-white text-xs font-medium shadow-lg">
            <CheckCircle className="w-3.5 h-3.5" />
            <span>Field-Verified Entrance: Boys Apartment Gate (31.251697, 75.701877)</span>
          </div>
        </div>
      )}
    </div>
  );
};
