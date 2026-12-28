import { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import { Router } from './router/Router';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { NavigationMenuDrawer } from './components/common/NavigationMenuDrawer';
import { CampusMap } from './components/map/CampusMap';
import { Campus3DMap } from './components/map/Campus3DMap';
import { MapModeToggle, MapDisplayMode } from './components/map/MapModeToggle';
import { SearchBar } from './components/search/SearchBar';
import { PlaceDetailsSheet } from './components/sheet/PlaceDetailsSheet';
import { EventDetailsSheet } from './components/sheet/EventDetailsSheet';
import { FriendDetailsSheet } from './components/sheet/FriendDetailsSheet';
import { SavedPlacesModal } from './components/sheet/SavedPlacesModal';
import { AddEventModal } from './components/events/AddEventModal';
import { EventsListModal } from './components/events/EventsListModal';
import { EventReportModal } from './components/events/EventReportModal';
import { AdminDashboardModal } from './components/admin/AdminDashboardModal';
import { ShareLocationModal } from './components/sharing/ShareLocationModal';
import { ActiveShareBanner } from './components/sharing/ActiveShareBanner';
import { EmergencyModal } from './components/emergency/EmergencyModal';
import { PanoramaViewerModal } from './components/media/PanoramaViewerModal';
import { QRScannerModal } from './components/qr/QRScannerModal';
import { ReportClosureModal } from './components/navigation/ReportClosureModal';
import { OfflineBanner } from './components/common/OfflineBanner';
import { NavigationTurnCard } from './components/navigation/NavigationTurnCard';
import { NavigationBottomBar } from './components/navigation/NavigationBottomBar';
import { NavigationStepsModal } from './components/navigation/NavigationStepsModal';
import { DirectionsPreviewCard } from './components/navigation/DirectionsPreviewCard';
import { ErrorNotice } from './components/common/ErrorNotice';
import { Toast, ToastProps } from './components/common/Toast';
import { useGeolocation } from './hooks/useGeolocation';
import { useDeviceOrientation } from './hooks/useDeviceOrientation';
import { useSavedPlaces } from './hooks/useSavedPlaces';
import { CAMPUS_LOCATIONS } from './data/locations';
import { CampusLocation, LocationCategory } from './types/location';
import { NavigationMode, RoutePlan, TurnInstruction } from './types/navigation';
import { routingService } from './services/routingService';
import { voiceNavigationService } from './services/voiceNavigationService';
import { eventService } from './services/eventService';
import { locationSharingService, parseStaticPinFromSearch } from './services/locationSharingService';
import { roadClosureService } from './services/roadClosureService';
import { offlineService } from './services/offlineService';
import { locationCorrectionService } from './services/locationCorrectionService';
import { CampusGeofenceTracker, GeofenceEvaluation } from './services/geofenceService';
import { deriveDestinationFocusState } from './utils/destinationFocusMode';
import { isWebGLSupported } from './utils/webglSupport';
import { isFirebaseConfigured } from './config/firebase';
import { PublicCampusEvent } from './types/events';
import { LiveLocationShare } from './types/locationSharing';
import { RoadClosure } from './types/roadClosure';

function CampusNavigatorView({ navigate }: { navigate: (path: string) => void }) {
  const [selectedLocation, setSelectedLocation] = useState<CampusLocation | null>(null);
  const [panoramaLocation, setPanoramaLocation] = useState<CampusLocation | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<LocationCategory | 'all'>('all');
  const [isSavedModalOpen, setIsSavedModalOpen] = useState<boolean>(false);
  const [isNavMenuOpen, setIsNavMenuOpen] = useState<boolean>(false);
  const [mapMode, setMapMode] = useState<MapDisplayMode>('2d');
  const [toasts, setToasts] = useState<ToastProps[]>([]);

  // Navigation states
  const [isNavigating, setIsNavigating] = useState<boolean>(false);
  const [isPreviewing, setIsPreviewing] = useState<boolean>(false);
  const [previewDestination, setPreviewDestination] = useState<CampusLocation | null>(null);
  const [isPreviewLoading, setIsPreviewLoading] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(() => voiceNavigationService.getIsMuted());
  const [isNorthUp, setIsNorthUp] = useState<boolean>(false);
  const [hasArrived, setHasArrived] = useState<boolean>(false);
  const [hasArrivedAtParking, setHasArrivedAtParking] = useState<boolean>(false);
  const [activeRoute, setActiveRoute] = useState<RoutePlan | null>(null);
  const [routeOptions, setRouteOptions] = useState<RoutePlan[]>([]);
  const [selectedRouteIndex, setSelectedRouteIndex] = useState<number>(0);
  const [showRouteAlternatives, setShowRouteAlternatives] = useState<boolean>(true);
  const preferredCorridorRef = useRef<{
    destinationId: string;
    corridorLabel?: string;
    viaLandmarks?: string[];
  } | null>(null);
  const [currentInstructionIndex, setCurrentInstructionIndex] = useState<number>(0);
  const [isStepsModalOpen, setIsStepsModalOpen] = useState<boolean>(false);
  const [isJourneyStepsExpanded, setIsJourneyStepsExpanded] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true
  );
  const [rerouteStatus, setRerouteStatus] = useState<'idle' | 'rerouting' | 'failed'>('idle');
  const [rerouteErrorMessage, setRerouteErrorMessage] = useState<string | null>(null);
  const [routeSearchPhase, setRouteSearchPhase] = useState<'idle' | 'searching' | 'fallback'>('idle');
  const [rerouteSearchPhase, setRerouteSearchPhase] = useState<'idle' | 'searching' | 'fallback'>('idle');
  const [selectedNavMode, setSelectedNavMode] = useState<NavigationMode>('walking');

  const previewRequestSeqRef = useRef<number>(0);
  const previewAbortRef = useRef<AbortController | null>(null);
  const rerouteRequestSeqRef = useRef<number>(0);
  const rerouteAbortRef = useRef<AbortController | null>(null);
  const offRouteStrikeCountRef = useRef<number>(0);
  const isNavigatingRef = useRef<boolean>(false);
  isNavigatingRef.current = isNavigating;
  const [campusLocations, setCampusLocations] = useState<CampusLocation[]>(() =>
    locationCorrectionService.applyCorrectionsToLocations(CAMPUS_LOCATIONS)
  );

  // Synchronize dynamic location entrance corrections (persisted in shared database)
  useEffect(() => {
    locationCorrectionService.loadCorrections().then(() => {
      setCampusLocations(locationCorrectionService.applyCorrectionsToLocations(CAMPUS_LOCATIONS));
    });
    const unsub = locationCorrectionService.subscribe(() => {
      setCampusLocations(locationCorrectionService.applyCorrectionsToLocations(CAMPUS_LOCATIONS));
    });
    return () => unsub();
  }, []);

  // Events states (Phase 4 Live Campus Events)
  const [events, setEvents] = useState<PublicCampusEvent[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<PublicCampusEvent | null>(null);
  const [isAddEventModalOpen, setIsAddEventModalOpen] = useState<boolean>(false);
  const [addEventLocationId, setAddEventLocationId] = useState<string | undefined>(undefined);
  const [isEventsListModalOpen, setIsEventsListModalOpen] = useState<boolean>(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState<boolean>(false);
  const [reportingEvent, setReportingEvent] = useState<PublicCampusEvent | null>(null);
  const [isAdminModalOpen, setIsAdminModalOpen] = useState<boolean>(false);

  // Phase 5 & 7 States: Location Sharing & Meet My Friend
  const [isShareModalOpen, setIsShareModalOpen] = useState<boolean>(false);
  const [activeMyShare, setActiveMyShare] = useState<LiveLocationShare | null>(
    locationSharingService.getActiveBroadcast()
  );
  const [friendShare, setFriendShare] = useState<LiveLocationShare | null>(null);
  const [isFriendSheetOpen, setIsFriendSheetOpen] = useState<boolean>(true);
  const [isNavigatingToFriend, setIsNavigatingToFriend] = useState<boolean>(false);

  // Phase 5 States: Road Closures & Maintenance
  const [roadClosures, setRoadClosures] = useState<RoadClosure[]>([]);
  const [isReportClosureModalOpen, setIsReportClosureModalOpen] = useState<boolean>(false);

  // Phase 5 States: Emergency Assistance
  const [isEmergencyModalOpen, setIsEmergencyModalOpen] = useState<boolean>(false);

  // Phase 5 States: QR Campus Navigation
  const [isQrModalOpen, setIsQrModalOpen] = useState<boolean>(false);
  const [qrScannedLocation, setQrScannedLocation] = useState<CampusLocation | null>(null);
  const [qrInvalidLocationId, setQrInvalidLocationId] = useState<string | null>(null);

  // Phase 5 States: Network Offline/Online Status
  const [isOnline, setIsOnline] = useState<boolean>(offlineService.isCurrentlyOnline());

  // Campus Geofencing State (Live GPS only; never triggered by simulated or unavailable fixes)
  const geofenceTrackerRef = useRef<CampusGeofenceTracker>(new CampusGeofenceTracker());
  const [geofenceState, setGeofenceState] = useState<GeofenceEvaluation | null>(null);

  // Geolocation hook
  const {
    position,
    status: geoStatus,
    errorMessage: geoError,
    warningMessage: geoWarning,
    isFollowing,
    setIsFollowing,
    recenter,
    clearError,
    startTracking,
    requestSinglePosition,
    stopTracking,
  } = useGeolocation();

  // Device compass / orientation hook
  const { heading, requestPermission: requestOrientationPermission } = useDeviceOrientation();

  // Saved bookmarks hook
  const { savedIds, savedLocations, toggleSave, isSaved } = useSavedPlaces();

  // Toast dispatch
  const showToast = useCallback(
    (message: string, type: ToastProps['type'] = 'info') => {
      const id = `toast_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
      setToasts((prev) => [...prev.slice(-2), { id, message, type, onClose: removeToast }]);
    },
    []
  );

  const removeToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Evaluate live GPS coordinates against verified OSM Relation 21599790 campus boundary
  useEffect(() => {
    if (geoStatus === 'denied' || geoStatus === 'unavailable' || geoStatus === 'insecure_context') {
      geofenceTrackerRef.current.reset();
      setGeofenceState(null);
      return;
    }

    if (geoStatus !== 'granted' || !position) {
      return;
    }

    const nextEval = geofenceTrackerRef.current.evaluatePosition(position, geoStatus);
    if (!nextEval) {
      setGeofenceState(null);
      return;
    }

    setGeofenceState(nextEval);

    if (nextEval.transition === 'entered') {
      showToast('You have entered the LPU Campus boundary.', 'success');
    } else if (nextEval.transition === 'exited') {
      showToast('You are now outside the LPU Campus boundary.', 'info');
    }
  }, [position, geoStatus, showToast]);

  // 1. Subscribe to offline/online status (honestly report provider)
  const isInitialNetworkCheck = useRef(true);
  useEffect(() => {
    return offlineService.subscribe((online) => {
      setIsOnline(online);
      // Suppress noisy toast on first load; only notify when network changes
      if (isInitialNetworkCheck.current) {
        isInitialNetworkCheck.current = false;
        return;
      }
      if (!online) {
        showToast('Offline Mode: Campus directory, routing & GPS active', 'warning');
      } else {
        if (isFirebaseConfigured) {
          showToast('Online: Connected to Firebase Campus Cloud', 'info');
        } else {
          showToast('Online: Connected to Local Shared Campus Server', 'info');
        }
      }
    });
  }, [showToast]);

  // 2. Subscribe to real-time events synchronization (authoritative push)
  useEffect(() => {
    return eventService.subscribeToActiveEvents((active) => {
      setEvents(active);
      // Immediately close details card if the selected event was deleted by an admin
      setSelectedEvent((currentSelected) => {
        if (!currentSelected) return null;
        const stillActive = active.find((e) => e.id === currentSelected.id);
        return stillActive || null;
      });
    });
  }, []);

  // 3. Subscribe to active campus road closures
  useEffect(() => {
    return roadClosureService.subscribeToClosures((closures) => {
      setRoadClosures(closures.filter((c) => c.approvedByAdmin && c.status === 'active'));
    });
  }, []);

  // 4a. Deep Link Handlers: ?share=<token> and ?pin=<lat,lng>
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);

    // Portable Static One-Time Pin: ?pin=lat,lng&exp=...
    if (params.has('pin')) {
      const parsedPin = parseStaticPinFromSearch(window.location.search);
      if (!parsedPin) {
        showToast('Invalid or malformed shared location pin link', 'warning');
        return;
      }
      setFriendShare(parsedPin);
      setIsFriendSheetOpen(true);
      if (parsedPin.revoked || !parsedPin.coords) {
        showToast('This One-Time Pin link has expired', 'warning');
      } else {
        showToast('Showing shared One-Time Location Pin', 'success');
      }
      return;
    }

    // Backend-synced Live GPS or One-Time Pin: ?share=<token>
    const shareToken = params.get('share');
    if (shareToken) {
      let receivedInitialSnapshot = false;
      showToast('Connecting to shared location link...', 'info');
      const unsub = locationSharingService.subscribeToFriendShare(
        shareToken,
        (friendData) => {
          if (!friendData) {
            showToast(
              receivedInitialSnapshot
                ? 'Location share ended or expired'
                : 'Location share link is invalid, expired, or not found',
              'warning'
            );
            setFriendShare(null);
            return;
          }
          receivedInitialSnapshot = true;
          setFriendShare(friendData);
          setIsFriendSheetOpen(true);
          if (friendData.revoked || !friendData.coords) {
            showToast(`${friendData.creatorDisplayName} stopped sharing location or link expired`, 'warning');
          }
        },
        (err) => {
          showToast(err, 'warning');
        }
      );
      return () => unsub();
    }
  }, [showToast]);

  // 4b. Handle QR Campus Navigation: ?qr=locationId
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const qrParam = params.get('qr');
    if (qrParam) {
      const found = campusLocations.find((l: CampusLocation) => l.id === qrParam.toLowerCase().trim());
      if (found) {
        setQrScannedLocation(found);
        setQrInvalidLocationId(null);
        setIsQrModalOpen(true);
        showToast(`QR Check-in: At ${found.name}`, 'success');
      } else {
        setQrScannedLocation(null);
        setQrInvalidLocationId(qrParam);
        setIsQrModalOpen(true);
      }
    }
  }, [campusLocations, showToast]);

  // 5. Update my active broadcasting location ONLY for Live GPS mode as GPS moves
  useEffect(() => {
    if (!activeMyShare || activeMyShare.revoked || !activeMyShare.isLive || !position) return;
    const now = Date.now();
    if (new Date(activeMyShare.expiresAt).getTime() <= now) {
      locationSharingService.revokeShare(activeMyShare.token);
      setActiveMyShare(null);
      if (!isNavigatingRef.current) {
        stopTracking();
      }
      showToast('Live GPS sharing expired automatically', 'info');
      return;
    }

    locationSharingService.updateShareCoords(activeMyShare.token, {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
      accuracy: position.coords.accuracy,
      heading: position.coords.heading,
      speed: position.coords.speed
    });
  }, [activeMyShare, position, stopTracking, showToast]);

  // 5b. Auto-expiry timer so sharing stops cleanly even while stationary
  useEffect(() => {
    if (!activeMyShare || activeMyShare.revoked) return;
    const remainingMs = new Date(activeMyShare.expiresAt).getTime() - Date.now();
    if (remainingMs <= 0) {
      locationSharingService.revokeShare(activeMyShare.token);
      setActiveMyShare(null);
      if (activeMyShare.isLive && !isNavigatingRef.current) {
        stopTracking();
      }
      showToast('Location sharing expired and stopped', 'info');
      return;
    }

    const timer = setTimeout(() => {
      locationSharingService.revokeShare(activeMyShare.token);
      setActiveMyShare(null);
      if (activeMyShare.isLive && !isNavigatingRef.current) {
        stopTracking();
      }
      showToast('Location sharing expired and stopped', 'info');
    }, Math.min(remainingMs, 2147483647));

    return () => clearTimeout(timer);
  }, [activeMyShare, stopTracking, showToast]);

  // Filter locations by active category for map pins
  const displayedLocations = useMemo(() => {
    if (selectedCategory === 'all') {
      return campusLocations;
    }
    return campusLocations.filter((loc) => loc.category === selectedCategory);
  }, [selectedCategory, campusLocations]);

  const handleSelectLocation = useCallback(
    (loc: CampusLocation) => {
      if (isNavigating) return; // Do not switch place details during active navigation
      const resolvedLoc =
        loc.id === 'unipolish'
          ? campusLocations.find((l) => l.id === 'unipolis') || loc
          : loc;
      if (isPreviewing) {
        setIsPreviewing(false);
        setPreviewDestination(null);
        setActiveRoute(null);
        setRouteOptions([]);
      }
      setShowRouteAlternatives(false);
      setPanoramaLocation(null);
      setSelectedLocation(resolvedLoc);
      setSelectedEvent(null);
      setIsFollowing(false);
    },
    [isNavigating, isPreviewing, setIsFollowing, campusLocations]
  );

  const handleSelectEvent = useCallback(
    (event: PublicCampusEvent) => {
      if (isNavigating) return;
      if (isPreviewing) {
        setIsPreviewing(false);
        setPreviewDestination(null);
        setActiveRoute(null);
      }
      setPanoramaLocation(null);
      setSelectedEvent(event);
      setSelectedLocation(null);
      setIsFollowing(false);
    },
    [isNavigating, isPreviewing, setIsFollowing]
  );

  const handleOpenAddEventFromLocation = useCallback((locId: string) => {
    setAddEventLocationId(locId);
    setIsAddEventModalOpen(true);
  }, []);

  const handleOpenReportModal = useCallback((event: PublicCampusEvent) => {
    setReportingEvent(event);
    setIsReportModalOpen(true);
  }, []);

  const handleRecenterGps = useCallback(() => {
    recenter();
    showToast('Centering on your location', 'info');
  }, [recenter, showToast]);

  const handleUserInteracted = useCallback(() => {
    if (isFollowing) {
      setIsFollowing(false);
    }
  }, [isFollowing, setIsFollowing]);

  const userCoords = position
    ? { lat: position.coords.latitude, lng: position.coords.longitude }
    : null;

  const activeRoutingEngine = 'valhalla' as const;

  const pickPreferredRouteIndex = useCallback(
    (
      candidates: RoutePlan[],
      destId: string,
      pref: { destinationId: string; corridorLabel?: string; viaLandmarks?: string[] } | null
    ): { index: number; matchedPreferred: boolean } => {
      if (!pref || pref.destinationId !== destId || candidates.length === 0) {
        return { index: 0, matchedPreferred: true };
      }
      if (pref.corridorLabel) {
        const exactIdx = candidates.findIndex(
          (c) => c.status === 'available' && c.corridorLabel === pref.corridorLabel
        );
        if (exactIdx >= 0) return { index: exactIdx, matchedPreferred: true };
      }
      if (pref.viaLandmarks && pref.viaLandmarks.length > 0) {
        const landmarkIdx = candidates.findIndex(
          (c) =>
            c.status === 'available' &&
            Boolean(c.viaLandmarks?.some((lm) => pref.viaLandmarks!.includes(lm)))
        );
        if (landmarkIdx >= 0) return { index: landmarkIdx, matchedPreferred: true };
      }
      return { index: 0, matchedPreferred: false };
    },
    []
  );

  const handleSelectRouteOption = useCallback(
    (index: number) => {
      const next = routeOptions[index];
      if (!next || next.status !== 'available' || next.pathCoordinates.length < 2) return;
      setSelectedRouteIndex(index);
      setActiveRoute(next);
      preferredCorridorRef.current = {
        destinationId: next.destination.id,
        corridorLabel: next.corridorLabel,
        viaLandmarks: next.viaLandmarks,
      };
    },
    [routeOptions]
  );

  const requestPreviewRoute = useCallback(
    async (
      origin: { lat: number; lng: number } | null,
      dest: CampusLocation,
      mode: NavigationMode,
      engine: 'valhalla' | 'campus' = activeRoutingEngine
    ) => {
      previewAbortRef.current?.abort();
      const controller = new AbortController();
      previewAbortRef.current = controller;
      const reqId = ++previewRequestSeqRef.current;

      setIsPreviewLoading(true);
      setRouteSearchPhase('searching');

      try {
        const optionsResult = await routingService.calculateRouteOptions(origin, dest, mode, engine, {
          signal: controller.signal,
          landmarks: campusLocations,
          maxOptions: 3,
          onPhaseChange: (phase) => {
            if (reqId === previewRequestSeqRef.current) {
              setRouteSearchPhase(phase);
            }
          },
        });

        const plan = optionsResult.primaryRoute;
        if (reqId !== previewRequestSeqRef.current || plan.errorCode === 'REQUEST_CANCELLED') {
          return;
        }

        if (plan.status === 'available' && optionsResult.routes.length > 0) {
          const availableRoutes = optionsResult.routes.filter(
            (r) => r.status === 'available' && r.pathCoordinates.length >= 2
          );
          const { index: chosenIdx } = pickPreferredRouteIndex(
            availableRoutes,
            dest.id,
            preferredCorridorRef.current
          );
          const chosenRoute = availableRoutes[chosenIdx] || plan;
          setRouteOptions(availableRoutes);
          setSelectedRouteIndex(chosenIdx);
          setActiveRoute(chosenRoute);
        } else {
          // Preserve a previously valid route for the same destination & mode instead of flashing Route Unavailable
          setActiveRoute((prev) => {
            const hasSameValidRoute =
              prev?.status === 'available' &&
              prev.destination.id === dest.id &&
              prev.mode === mode &&
              prev.pathCoordinates.length >= 2;
            if (!hasSameValidRoute) {
              setRouteOptions([]);
              setSelectedRouteIndex(0);
              return plan;
            }
            return prev;
          });
          if (!(!origin && plan.requiresGpsPermission)) {
            showToast(
              plan.unreachableReason || 'No connected route found for this travel mode.',
              plan.status === 'error' ? 'error' : 'warning'
            );
          }
        }
      } catch (err: any) {
        if (reqId !== previewRequestSeqRef.current || controller.signal.aborted) {
          return;
        }
        setActiveRoute((prev) => {
          const hasSameValidRoute =
            prev?.status === 'available' &&
            prev.destination.id === dest.id &&
            prev.mode === mode &&
            prev.pathCoordinates.length >= 2;
          if (hasSameValidRoute) return prev;
          setRouteOptions([]);
          setSelectedRouteIndex(0);
          return {
            origin,
            destination: dest,
            mode,
            status: 'error',
            errorCode: 'ROUTING_ERROR',
            distanceMeters: 0,
            estimatedTimeMinutes: 0,
            pathCoordinates: [],
            instructions: [],
            isVerifiedRoute: false,
            unreachableReason: err?.message || 'Failed to calculate directions preview',
          };
        });
        showToast(err?.message || 'Failed to calculate directions preview', 'error');
      } finally {
        if (reqId === previewRequestSeqRef.current) {
          setIsPreviewLoading(false);
          setRouteSearchPhase('idle');
        }
      }
    },
    [activeRoutingEngine, campusLocations, pickPreferredRouteIndex, showToast]
  );

  // Handle 2D / 3D Map Mode Transition
  const is3DAvailable = useMemo(() => isWebGLSupported(), []);
  const handleToggleMapMode = useCallback(
    (newMode: MapDisplayMode) => {
      if (newMode === '3d' && !is3DAvailable) {
        showToast('WebGL 3D view is unavailable on this device. Using 2D campus map.', 'info');
        return;
      }
      setMapMode(newMode);

      if (isPreviewing && previewDestination) {
        if (!userCoords) startTracking();
        void requestPreviewRoute(userCoords, previewDestination, selectedNavMode, activeRoutingEngine);
      }

      if (newMode === '3d') {
        showToast('🏙️ 3D Satellite View: Aerial campus imagery, 3D buildings & tilted view', 'info');
      } else if (newMode === 'satellite') {
        showToast('🛰️ Satellite View: Full LPU campus aerial imagery with progressive zoom detail', 'info');
      } else {
        showToast('🗺️ MapLibre + OpenStreetMap: Valhalla road routing with verified campus fallback', 'info');
      }
    },
    [showToast, is3DAvailable, isPreviewing, previewDestination, userCoords, selectedNavMode, activeRoutingEngine, startTracking, requestPreviewRoute]
  );

  // Start live GPS navigation along calculated route (State B: Active Navigation)
  const handleStartNavigation = useCallback(
    (plan: RoutePlan) => {
      if (plan.isFallbackOrigin || !position) {
        startTracking();
        showToast(
          'Preview from Main Gate 1. Enable GPS to start live navigation from your current location.',
          'warning'
        );
        return;
      }
      previewAbortRef.current?.abort();
      rerouteAbortRef.current?.abort();
      offRouteStrikeCountRef.current = 0;
      preferredCorridorRef.current = {
        destinationId: plan.destination.id,
        corridorLabel: plan.corridorLabel,
        viaLandmarks: plan.viaLandmarks,
      };
      setRouteOptions([plan]);
      setSelectedRouteIndex(0);
      setShowRouteAlternatives(false);
      setActiveRoute(plan);
      setCurrentInstructionIndex(0);
      setIsJourneyStepsExpanded(typeof window !== 'undefined' ? window.innerWidth >= 640 : true);
      setIsStepsModalOpen(false);
      setRerouteStatus('idle');
      setRerouteSearchPhase('idle');
      setRerouteErrorMessage(null);
      setIsNavigating(true);
      setIsPreviewing(false);
      setPreviewDestination(null);
      setIsPreviewLoading(false);
      setRouteSearchPhase('idle');
      const liveCoord = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      };
      const initialArrival = routingService.evaluateRouteArrival(
        plan,
        liveCoord,
        position.coords.accuracy
      );
      const arrivedDestNow = Boolean(
        !plan.parkingArrival && (plan.isAlreadyAtDestination || initialArrival.hasArrivedAtDestination)
      );
      const arrivedParkingNow = Boolean(
        plan.parkingArrival && initialArrival.hasArrivedAtParking
      );

      setIsPaused(false);
      setHasArrived(arrivedDestNow);
      setHasArrivedAtParking(arrivedParkingNow);
      setPanoramaLocation(null);
      setSelectedLocation(null);
      setSelectedEvent(null);
      setIsFollowing(true);
      setIsNorthUp(false);
      startTracking();
      void requestOrientationPermission();
      // Preserve active 2D or 3D map mode cleanly during live navigation
      // Spoken departure guidance
      voiceNavigationService.resetNavigationState();
      const destLabel = plan.destination.shortName || plan.destination.name;
      if (arrivedParkingNow && plan.parkingArrival) {
        voiceNavigationService.announceArrival(
          `${plan.parkingArrival.name}. Walk to ${destLabel}`
        );
      } else {
        voiceNavigationService.announceDeparture(plan.instructions?.[0]);
      }

      showToast(
        arrivedParkingNow && plan.parkingArrival
          ? `Arrived at ${plan.parkingArrival.name}. Walk to ${destLabel}.`
          : arrivedDestNow
          ? `You are already at ${destLabel}!`
          : `Navigation started to ${destLabel}`,
        'success'
      );
    },
    [startTracking, position, requestOrientationPermission, showToast, setIsFollowing, mapMode]
  );

  // Stop active navigation
  const handleStopNavigation = useCallback(() => {
    rerouteAbortRef.current?.abort();
    rerouteRequestSeqRef.current += 1;
    offRouteStrikeCountRef.current = 0;
    setIsNavigating(false);
    setIsPreviewing(false);
    setPreviewDestination(null);
    setIsNavigatingToFriend(false);
    setHasArrived(false);
    setHasArrivedAtParking(false);
    setPanoramaLocation(null);
    setActiveRoute(null);
    setRouteOptions([]);
    setSelectedRouteIndex(0);
    setShowRouteAlternatives(false);
    preferredCorridorRef.current = null;
    setIsStepsModalOpen(false);
    setIsJourneyStepsExpanded(typeof window !== 'undefined' ? window.innerWidth >= 640 : true);
    setRerouteStatus('idle');
    setRerouteSearchPhase('idle');
    setRerouteErrorMessage(null);
    setRouteSearchPhase('idle');
    setCurrentInstructionIndex(0);
    setIsNorthUp(false);
    setIsPaused(false);
    voiceNavigationService.resetNavigationState();
    voiceNavigationService.stop();
    showToast('Navigation ended', 'info');
  }, [showToast]);

  // Prevent stale 360° viewer from reopening after navigation or POI changes
  useEffect(() => {
    if (!panoramaLocation) return;
    if (
      isNavigating ||
      isPreviewing ||
      !selectedLocation ||
      selectedLocation.id !== panoramaLocation.id
    ) {
      setPanoramaLocation(null);
    }
  }, [panoramaLocation, isNavigating, isPreviewing, selectedLocation]);

  // Handle opening directions preview (State A: Directions Preview)
  const handleGetDirections = useCallback(
    async (dest: CampusLocation, mode: NavigationMode = selectedNavMode) => {
      setPanoramaLocation(null);
      setSelectedLocation(null);
      setSelectedEvent(null);
      setPreviewDestination(dest);
      setIsPreviewing(true);
      setShowRouteAlternatives(true);
      setIsNavigating(false);

      // Clear old preview route only when switching to a different destination/mode
      setActiveRoute((prev) => {
        if (prev?.status === 'available' && prev.destination.id === dest.id && prev.mode === mode) {
          return prev;
        }
        setRouteOptions([]);
        setSelectedRouteIndex(0);
        if (prev?.destination.id !== dest.id) {
          preferredCorridorRef.current = null;
        }
        return null;
      });

      if (!userCoords && (geoStatus === 'idle' || geoStatus === 'prompt')) {
        requestSinglePosition();
      }

      const origin = userCoords;
      await requestPreviewRoute(origin, dest, mode, activeRoutingEngine);
    },
    [userCoords, selectedNavMode, activeRoutingEngine, geoStatus, requestSinglePosition, requestPreviewRoute]
  );

  // Handle switching transit mode in Directions Preview
  const handlePreviewModeChange = useCallback(
    async (newMode: NavigationMode) => {
      setSelectedNavMode(newMode);
      setShowRouteAlternatives(true);
      if (!previewDestination) return;

      const isSameModeRoute =
        activeRoute?.status === 'available' &&
        activeRoute.destination.id === previewDestination.id &&
        activeRoute.mode === newMode;

      // Clear stale mode route & parking metadata immediately when switching transit modes
      if (!isSameModeRoute) {
        preferredCorridorRef.current = null;
        setRouteOptions([]);
        setSelectedRouteIndex(0);
        setActiveRoute(null);
      }

      if (!userCoords && (geoStatus === 'idle' || geoStatus === 'prompt')) {
        requestSinglePosition();
      }

      await requestPreviewRoute(userCoords, previewDestination, newMode, activeRoutingEngine);
    },
    [
      previewDestination,
      activeRoute,
      userCoords,
      geoStatus,
      requestSinglePosition,
      activeRoutingEngine,
      requestPreviewRoute,
    ]
  );

  const handleRetryPreviewRoute = useCallback(() => {
    if (!previewDestination) return;
    if (!userCoords) startTracking();
    void requestPreviewRoute(userCoords, previewDestination, selectedNavMode, activeRoutingEngine);
  }, [previewDestination, userCoords, selectedNavMode, activeRoutingEngine, startTracking, requestPreviewRoute]);

  // Recalculate after live GPS becomes available for Valhalla or Gate 1 preview fallback.
  useEffect(() => {
    if (
      isPreviewing &&
      previewDestination &&
      activeRoutingEngine === 'valhalla' &&
      userCoords &&
      (activeRoute?.requiresGpsPermission || activeRoute?.isFallbackOrigin)
    ) {
      void requestPreviewRoute(userCoords, previewDestination, selectedNavMode, activeRoutingEngine);
    }
  }, [isPreviewing, previewDestination, activeRoutingEngine, userCoords, activeRoute?.requiresGpsPermission, activeRoute?.isFallbackOrigin, selectedNavMode, requestPreviewRoute]);

  // Close directions preview
  const handleClosePreview = useCallback(() => {
    previewAbortRef.current?.abort();
    previewRequestSeqRef.current += 1;
    setIsPreviewing(false);
    setPreviewDestination(null);
    setActiveRoute(null);
    setRouteOptions([]);
    setSelectedRouteIndex(0);
    setShowRouteAlternatives(false);
    preferredCorridorRef.current = null;
    setIsPreviewLoading(false);
    setRouteSearchPhase('idle');
    setShowRouteAlternatives(false);
  }, []);

  // Pause / Resume Navigation
  const handleTogglePause = useCallback(() => {
    setIsPaused((prev) => {
      const next = !prev;
      voiceNavigationService.setPaused(next);
      showToast(next ? 'Navigation paused' : 'Navigation resumed', 'info');
      return next;
    });
  }, [showToast]);

  // Mute / Unmute Voice Guidance
  const handleToggleMute = useCallback(() => {
    const nextMuted = voiceNavigationService.toggleMute();
    setIsMuted(nextMuted);
    showToast(nextMuted ? 'Voice guidance muted' : 'Voice guidance active', 'info');
  }, [showToast]);

  // Meet My Friend: Navigate Toward Friend
  const handleNavigateToFriend = useCallback(
    async (share: LiveLocationShare, mode: NavigationMode) => {
      if (!position) {
        showToast('Please enable device location to navigate toward friend', 'warning');
        startTracking();
        return;
      }

      if (!share.coords) {
        showToast('Shared coordinates are unavailable or expired', 'warning');
        return;
      }

      const friendDest: CampusLocation = {
        id: `friend_${share.token}`,
        name: `${share.creatorDisplayName} (Friend)`,
        shortName: share.creatorDisplayName,
        category: 'administration',
        coordinates: {
          lat: share.coords.lat,
          lng: share.coords.lng
        },
        verificationStatus: 'verified_osm',
        isVerified: true,
        source: 'Live GPS Location Sharing',
        tags: ['friend', 'live_location'],
        description: share.note || 'Shared Live Location'
      };

      try {
        const plan = await routingService.calculateRoute(
          { lat: position.coords.latitude, lng: position.coords.longitude },
          friendDest,
          mode,
          activeRoutingEngine
        );
        if (plan.status === 'available') {
          handleStartNavigation(plan);
          setIsNavigatingToFriend(true);
        } else {
          showToast(plan.unreachableReason || 'Could not find path to friend', 'error');
        }
      } catch (e: any) {
        showToast(e?.message || 'Failed to calculate route to friend', 'error');
      }
    },
    [position, startTracking, handleStartNavigation, showToast, activeRoutingEngine]
  );

  // Dynamic Route Recalculation as Friend Moves in "Meet My Friend" Mode
  const lastFriendRecalc = useRef<number>(0);
  useEffect(() => {
    if (!isNavigatingToFriend || !friendShare || !friendShare.coords || !position || !isNavigating) return;
    const now = Date.now();
    if (now - lastFriendRecalc.current < 10000) return; // 10s throttle

    const friendDest: CampusLocation = {
      id: `friend_${friendShare.token}`,
      name: `${friendShare.creatorDisplayName} (Friend)`,
      shortName: friendShare.creatorDisplayName,
      category: 'administration',
      coordinates: {
        lat: friendShare.coords.lat,
        lng: friendShare.coords.lng
      },
      verificationStatus: 'verified_osm',
      isVerified: true,
      source: 'Live GPS Location Sharing',
      tags: ['friend', 'live_location'],
      description: friendShare.note || 'Shared Live Location'
    };

    lastFriendRecalc.current = now;
    routingService
      .calculateRoute(
        { lat: position.coords.latitude, lng: position.coords.longitude },
        friendDest,
        selectedNavMode,
        activeRoutingEngine
      )
      .then((plan) => {
        if (plan.status === 'available') {
          setActiveRoute(plan);
        }
      });
  }, [friendShare?.coords?.lat, friendShare?.coords?.lng, isNavigatingToFriend, position, isNavigating, selectedNavMode, activeRoutingEngine]);

  // Handle friend stopping share while recipient is navigating toward them
  useEffect(() => {
    if (friendShare?.revoked && isNavigatingToFriend) {
      showToast(`${friendShare.creatorDisplayName} ended location sharing. Stopping navigation.`, 'warning');
      setIsNavigating(false);
      setIsNavigatingToFriend(false);
      setActiveRoute(null);
    }
  }, [friendShare?.revoked, friendShare?.creatorDisplayName, isNavigatingToFriend, showToast]);

  // 6. Navigation real-time geometric calculation along active polyline with monotonic jitter guard
  const routeProgressRef = useRef<{
    routeKey: string;
    minProgressMeters: number;
    lastSegmentIndex: number;
  }>({ routeKey: '', minProgressMeters: 0, lastSegmentIndex: 0 });

  const activeRouteKey = activeRoute
    ? `${activeRoute.id || 'r'}:${activeRoute.destination.id}:${activeRoute.distanceMeters}:${activeRoute.pathCoordinates.length}`
    : '';

  const navigationRouteDetails = useMemo(() => {
    if (!activeRoute) return null;
    const isSameRoute = routeProgressRef.current.routeKey === activeRouteKey;
    const userCoord = position
      ? { lat: position.coords.latitude, lng: position.coords.longitude }
      : null;
    return routingService.calculateRemainingDistanceAlongRoute(
      userCoord,
      activeRoute,
      isSameRoute
        ? {
            minProgressMeters: routeProgressRef.current.minProgressMeters,
            lastSegmentIndex: routeProgressRef.current.lastSegmentIndex,
            gpsAccuracyMeters: position?.coords.accuracy,
          }
        : {
            minProgressMeters: 0,
            lastSegmentIndex: 0,
            gpsAccuracyMeters: position?.coords.accuracy,
          }
    );
  }, [activeRoute, activeRouteKey, position]);

  useEffect(() => {
    if (!activeRoute || !isNavigating) {
      routeProgressRef.current = { routeKey: '', minProgressMeters: 0, lastSegmentIndex: 0 };
      return;
    }
    if (routeProgressRef.current.routeKey !== activeRouteKey) {
      routeProgressRef.current = {
        routeKey: activeRouteKey,
        minProgressMeters: navigationRouteDetails?.progressMeters ?? 0,
        lastSegmentIndex: navigationRouteDetails?.snappedSegmentIndex ?? 0,
      };
      return;
    }
    if (navigationRouteDetails && !navigationRouteDetails.isOffRoute) {
      routeProgressRef.current = {
        routeKey: activeRouteKey,
        minProgressMeters: Math.max(
          routeProgressRef.current.minProgressMeters,
          navigationRouteDetails.progressMeters
        ),
        lastSegmentIndex: Math.max(
          routeProgressRef.current.lastSegmentIndex,
          navigationRouteDetails.snappedSegmentIndex
        ),
      };
    }
  }, [activeRoute, activeRouteKey, isNavigating, navigationRouteDetails]);

  // Dynamically advance step index based on user progress along polyline
  useEffect(() => {
    if (isNavigating && navigationRouteDetails) {
      setCurrentInstructionIndex(navigationRouteDetails.nextStepIndex);
    }
  }, [isNavigating, navigationRouteDetails?.nextStepIndex]);

  // Fallback origin recovery (Requirement 7 & BH-1 fix):
  // If the initial route was calculated using fallback origin (e.g. Main Gate 1) because GPS
  // was acquiring, automatically recalculate from user's true GPS position once acquired!
  useEffect(() => {
    if (activeRoute?.isFallbackOrigin && position && isNavigating) {
      const userCoord = {
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      };
      rerouteAbortRef.current?.abort();
      const controller = new AbortController();
      rerouteAbortRef.current = controller;
      const reqId = ++rerouteRequestSeqRef.current;

      routingService
        .calculateRouteOptions(userCoord, activeRoute.destination, activeRoute.mode, activeRoutingEngine, {
          signal: controller.signal,
          landmarks: campusLocations,
          maxOptions: 3,
        })
        .then((optionsResult) => {
          const primaryPlan = optionsResult.primaryRoute;
          if (
            reqId !== rerouteRequestSeqRef.current ||
            !isNavigatingRef.current ||
            primaryPlan.errorCode === 'REQUEST_CANCELLED'
          ) {
            return;
          }
          const available = optionsResult.routes.filter(
            (r) => r.status === 'available' && r.pathCoordinates.length >= 2
          );
          if (available.length > 0) {
            const { index: chosenIdx, matchedPreferred } = pickPreferredRouteIndex(
              available,
              activeRoute.destination.id,
              preferredCorridorRef.current
            );
            const chosenPlan = available[chosenIdx] || primaryPlan;
            setRouteOptions([chosenPlan]);
            setSelectedRouteIndex(0);
            setActiveRoute(chosenPlan);
            preferredCorridorRef.current = {
              destinationId: chosenPlan.destination.id,
              corridorLabel: chosenPlan.corridorLabel,
              viaLandmarks: chosenPlan.viaLandmarks,
            };
            if (chosenPlan.parkingArrival) {
              const recoveredArrival = routingService.evaluateRouteArrival(
                chosenPlan,
                userCoord,
                position.coords.accuracy
              );
              setHasArrived(false);
              setHasArrivedAtParking(recoveredArrival.hasArrivedAtParking);
            } else if (chosenPlan.isAlreadyAtDestination) {
              setHasArrivedAtParking(false);
              setHasArrived(true);
            } else {
              setHasArrivedAtParking(false);
            }
            showToast(
              matchedPreferred
                ? 'Route updated to your live GPS position'
                : `Selected corridor unavailable from your position; switched to ${
                    chosenPlan.corridorLabel || 'nearest verified path'
                  }`,
              'info'
            );
          }
        });
    }
  }, [
    position,
    activeRoute?.isFallbackOrigin,
    activeRoute?.destination,
    activeRoute?.mode,
    isNavigating,
    activeRoutingEngine,
    campusLocations,
    pickPreferredRouteIndex,
    showToast,
  ]);

  // Off-route dynamic recalculation with GPS noise hysteresis & stale-request cancellation
  const lastRecalculationTime = useRef<number>(0);
  const isRecalculating = useRef<boolean>(false);

  const triggerActiveReroute = useCallback(
    (userCoord: { lat: number; lng: number }, currentRoute: RoutePlan, manual = false) => {
      if (isRecalculating.current && !manual) return;
      rerouteAbortRef.current?.abort();
      const controller = new AbortController();
      rerouteAbortRef.current = controller;
      const reqId = ++rerouteRequestSeqRef.current;

      isRecalculating.current = true;
      lastRecalculationTime.current = Date.now();
      setRerouteStatus('rerouting');
      setRerouteSearchPhase('searching');
      setRerouteErrorMessage(null);
      showToast(manual ? 'Retrying route calculation...' : 'Off active route. Recalculating path...', 'info');
      if (!manual) {
        voiceNavigationService.announceRerouting();
      }

      routingService
        .calculateRouteOptions(userCoord, currentRoute.destination, currentRoute.mode, activeRoutingEngine, {
          signal: controller.signal,
          landmarks: campusLocations,
          maxOptions: 4,
          onPhaseChange: (phase) => {
            if (reqId === rerouteRequestSeqRef.current && isNavigatingRef.current) {
              setRerouteSearchPhase(phase);
            }
          },
        })
        .then((optionsResult) => {
          const newPlan = optionsResult.primaryRoute;
          if (
            reqId !== rerouteRequestSeqRef.current ||
            !isNavigatingRef.current ||
            newPlan.errorCode === 'REQUEST_CANCELLED'
          ) {
            return;
          }
          const available = optionsResult.routes.filter(
            (r) => r.status === 'available' && r.pathCoordinates.length >= 2
          );
          if (available.length > 0) {
            const { index: chosenIdx, matchedPreferred } = pickPreferredRouteIndex(
              available,
              currentRoute.destination.id,
              preferredCorridorRef.current
            );
            const chosenPlan = available[chosenIdx] || newPlan;
            offRouteStrikeCountRef.current = 0;
            setRouteOptions([chosenPlan]);
            setSelectedRouteIndex(0);
            setActiveRoute(chosenPlan);
            preferredCorridorRef.current = {
              destinationId: chosenPlan.destination.id,
              corridorLabel: chosenPlan.corridorLabel,
              viaLandmarks: chosenPlan.viaLandmarks,
            };
            setCurrentInstructionIndex(0);
            setRerouteStatus('idle');
            setRerouteErrorMessage(null);
            showToast(
              matchedPreferred
                ? 'Route updated from your location'
                : `Selected corridor unavailable here; rerouted via ${
                    chosenPlan.corridorLabel || 'verified pathway'
                  }`,
              'success'
            );
          } else {
            // Preserve the previous valid route on failure; notify user clearly and offer Retry
            const failMsg =
              newPlan.unreachableReason ||
              'Unable to recalculate a verified road route from your current position.';
            setRerouteStatus('failed');
            setRerouteErrorMessage(failMsg);
            showToast(failMsg, 'warning');
          }
        })
        .catch(() => {
          if (reqId !== rerouteRequestSeqRef.current || !isNavigatingRef.current || controller.signal.aborted) {
            return;
          }
          const errMsg = 'Route recalculation failed. Please check connectivity or return to the highlighted road.';
          setRerouteStatus('failed');
          setRerouteErrorMessage(errMsg);
          showToast(errMsg, 'warning');
        })
        .finally(() => {
          if (reqId === rerouteRequestSeqRef.current) {
            isRecalculating.current = false;
            setRerouteSearchPhase('idle');
          }
        });
    },
    [activeRoutingEngine, showToast]
  );

  const handleRetryActiveRoute = useCallback(() => {
    if (!activeRoute) return;
    if (!position) {
      startTracking();
      showToast('Acquiring live GPS fix to retry route...', 'info');
      return;
    }
    triggerActiveReroute(
      { lat: position.coords.latitude, lng: position.coords.longitude },
      activeRoute,
      true
    );
  }, [activeRoute, position, startTracking, triggerActiveReroute, showToast]);

  useEffect(() => {
    if (!isNavigating || !activeRoute || !position || isRecalculating.current) return;
    if (position.coords.accuracy > 35) return; // Ignore noisy GPS jitter

    const now = Date.now();
    if (now - lastRecalculationTime.current < 6000) return; // 6s debounce

    const userCoord = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    };

    const distFromRoute = routingService.getDistanceFromRoute(userCoord, activeRoute.pathCoordinates);
    const effectiveOffRouteThreshold = Math.max(35, Math.min(55, (position.coords.accuracy || 15) * 1.5));
    const isOffRoute =
      Boolean(navigationRouteDetails?.isOffRoute) && distFromRoute > effectiveOffRouteThreshold;

    if (!isOffRoute) {
      offRouteStrikeCountRef.current = 0;
      return;
    }

    offRouteStrikeCountRef.current += 1;
    // Require 2 consecutive off-route readings or clear >65m deviation to avoid triggering on normal GPS noise
    if (offRouteStrikeCountRef.current < 2 && distFromRoute <= 65) {
      return;
    }

    if (
      activeRoutingEngine !== 'valhalla' ||
      routingService.isWithinCampus(userCoord) ||
      activeRoute.sourceEngine === 'valhalla'
    ) {
      triggerActiveReroute(userCoord, activeRoute, false);
    }
  }, [
    isNavigating,
    activeRoute,
    position,
    navigationRouteDetails?.isOffRoute,
    activeRoutingEngine,
    triggerActiveReroute,
  ]);

  // Accuracy-aware arrival detection at parking bay or destination entrance (Requirement 10)
  useEffect(() => {
    if (!isNavigating || !activeRoute || !position || hasArrived || hasArrivedAtParking) return;

    const userCoord = {
      lat: position.coords.latitude,
      lng: position.coords.longitude,
    };
    const evaluation = routingService.evaluateRouteArrival(
      activeRoute,
      userCoord,
      position.coords.accuracy
    );
    const destName = activeRoute.destination.shortName || activeRoute.destination.name;

    if (evaluation.hasArrivedAtParking && activeRoute.parkingArrival) {
      setHasArrived(false);
      setHasArrivedAtParking(true);
      voiceNavigationService.announceArrival(
        `${activeRoute.parkingArrival.name}. Walk to ${destName}`
      );
      showToast(
        `Arrived at parking. Walk to ${destName}.`,
        'success'
      );
      return;
    }

    if (evaluation.hasArrivedAtDestination) {
      setHasArrivedAtParking(false);
      setHasArrived(true);
      voiceNavigationService.announceArrival(destName);
      showToast(
        `You Have Arrived at ${destName}!`,
        'success'
      );
    }
  }, [isNavigating, activeRoute, position, hasArrived, hasArrivedAtParking, showToast]);

  // Spoken Turn-by-Turn Guidance synchronized with active step
  useEffect(() => {
    if (isNavigating && !isPaused && !hasArrived && activeRoute && activeRoute.instructions.length > 0) {
      const currentInst = activeRoute.instructions[currentInstructionIndex];
      const nextInst = activeRoute.instructions[currentInstructionIndex + 1] || null;
      const distToTurn =
        navigationRouteDetails?.distanceToNextManeuver ?? currentInst?.distanceMeters ?? 50;
      if (currentInst) {
        voiceNavigationService.announceActiveStep(currentInst, nextInst, distToTurn);
      }
    }
  }, [
    isNavigating,
    isPaused,
    hasArrived,
    activeRoute,
    currentInstructionIndex,
    navigationRouteDetails?.distanceToNextManeuver,
  ]);

  // Real-time remaining metrics along actual route geometry
  const remainingDistanceMeters = useMemo(() => {
    if (!activeRoute) return 0;
    if (navigationRouteDetails) {
      return navigationRouteDetails.remainingMeters;
    }
    const userCoord = position
      ? { lat: position.coords.latitude, lng: position.coords.longitude }
      : null;
    return routingService.calculateRemainingDistance(
      userCoord,
      activeRoute,
      currentInstructionIndex
    );
  }, [activeRoute, navigationRouteDetails, position, currentInstructionIndex]);

  const upcomingTurnInstruction: TurnInstruction | null = useMemo(() => {
    if (!isNavigating || hasArrived || hasArrivedAtParking || !activeRoute || activeRoute.instructions.length === 0) {
      return null;
    }
    const nextStep = activeRoute.instructions[currentInstructionIndex + 1];
    if (nextStep) return nextStep;
    return activeRoute.instructions[currentInstructionIndex] || null;
  }, [isNavigating, hasArrived, hasArrivedAtParking, activeRoute, currentInstructionIndex]);

  const remainingMinutes = useMemo(() => {
    if (!activeRoute || remainingDistanceMeters <= 0) return 0;
    const speedKmh =
      activeRoute.mode === 'bike'
        ? 14
        : activeRoute.mode === 'car'
        ? 20
        : activeRoute.mode === 'wheelchair'
        ? 3.5
        : 4.5;
    const speedMps = (speedKmh * 1000) / 3600;
    return Math.max(1, Math.round(remainingDistanceMeters / speedMps / 60));
  }, [activeRoute, remainingDistanceMeters]);

  // Real GPS speed in km/h
  const speedKmh =
    position?.coords.speed !== null &&
    position?.coords.speed !== undefined &&
    position.coords.speed >= 0
      ? (position.coords.speed * 3600) / 1000
      : null;

  // Emergency: Navigate to Hospital
  const handleNavigateToHospital = useCallback(
    async (hospitalLoc: CampusLocation) => {
      if (!userCoords) {
        startTracking();
        showToast('Enable live location to calculate an emergency route.', 'warning');
        return;
      }
      try {
        const plan = await routingService.calculateRoute(userCoords, hospitalLoc, 'walking', activeRoutingEngine);
        if (plan.status === 'available') {
          handleStartNavigation(plan);
        } else {
          showToast(plan.unreachableReason || 'Hospital route unavailable', 'error');
        }
      } catch (err: any) {
        showToast(err?.message || 'Failed to route to UniHospital', 'error');
      }
    },
    [userCoords, activeRoutingEngine, startTracking, handleStartNavigation, showToast]
  );

  // Centralized Destination Focus Mode (activates when destination or route is selected; restores on clear/exit)
  const destinationFocus = useMemo(
    () =>
      deriveDestinationFocusState({
        selectedLocation,
        previewDestination,
        activeRoute,
        isPreviewing,
        isNavigating,
        showRouteAlternatives,
        routeOptionsCount: routeOptions.length,
      }),
    [
      selectedLocation,
      previewDestination,
      activeRoute,
      isPreviewing,
      isNavigating,
      showRouteAlternatives,
      routeOptions.length,
    ]
  );

  return (
    <div className="relative w-full h-full h-screen-dvh overflow-hidden bg-slate-100 flex flex-col">
      {/* 2D Leaflet/MapLibre Campus Map OR 3D MapLibre WebGL Campus Map */}
      {mapMode === '3d' ? (
        <Campus3DMap
          locations={displayedLocations}
          selectedLocation={selectedLocation}
          focusedDestination={destinationFocus.destination}
          isDestinationFocused={destinationFocus.isActive}
          showAlternativeRoutes={destinationFocus.showAlternativeRoutes}
          onSelectLocation={handleSelectLocation}
          userPosition={position}
          heading={heading}
          selectedCategory={selectedCategory}
          activeRoute={activeRoute}
          routeOptions={routeOptions}
          selectedRouteIndex={selectedRouteIndex}
          onSelectRouteOption={handleSelectRouteOption}
          isNavigating={isNavigating}
          isFollowing={isFollowing}
          onSetIsFollowing={setIsFollowing}
          snappedCoords={navigationRouteDetails?.snappedCoords}
          roadBearing={navigationRouteDetails?.roadBearing}
          traveledCoords={navigationRouteDetails?.traveledCoords}
          remainingCoords={navigationRouteDetails?.remainingCoords}
          upcomingTurn={upcomingTurnInstruction}
          isOffRoute={Boolean(navigationRouteDetails?.isOffRoute)}
          isNorthUp={isNorthUp}
          onToggleNorthUp={() => setIsNorthUp(!isNorthUp)}
          events={events}
          selectedEvent={selectedEvent}
          onSelectEvent={handleSelectEvent}
          roadClosures={roadClosures}
          onRecenterGps={handleRecenterGps}
          friendShare={friendShare}
          onSelectFriend={() => setIsFriendSheetOpen(true)}
          onOpenShareModal={() => setIsShareModalOpen(true)}
          onOpenEmergencyModal={() => setIsEmergencyModalOpen(true)}
          onOpenEventsModal={() => setIsEventsListModalOpen(true)}
          onFallbackTo2D={() => {
            setMapMode('2d');
            showToast('Switched to verified 2D campus map', 'info');
          }}
          isPreviewing={isPreviewing}
          isBottomSheetOpen={Boolean(
            selectedLocation || selectedEvent || isPreviewing || (friendShare && isFriendSheetOpen)
          )}
        />
      ) : (
        <CampusMap
          locations={displayedLocations}
          selectedLocation={selectedLocation}
          focusedDestination={destinationFocus.destination}
          isDestinationFocused={destinationFocus.isActive}
          showAlternativeRoutes={destinationFocus.showAlternativeRoutes}
          onSelectLocation={handleSelectLocation}
          userPosition={position}
          isFollowing={isFollowing}
          onUserInteracted={handleUserInteracted}
          onRecenterGps={handleRecenterGps}
          heading={heading}
          snappedCoords={navigationRouteDetails?.snappedCoords}
          isOffRoute={Boolean(navigationRouteDetails?.isOffRoute)}
          roadBearing={navigationRouteDetails?.roadBearing}
          upcomingTurn={upcomingTurnInstruction}
          onRequestOrientationPermission={requestOrientationPermission}
          selectedCategory={selectedCategory}
          activeRoute={activeRoute}
          routeOptions={routeOptions}
          selectedRouteIndex={selectedRouteIndex}
          onSelectRouteOption={handleSelectRouteOption}
          isNavigating={isNavigating}
          isPreviewing={isPreviewing}
          isNorthUp={isNorthUp}
          events={events}
          selectedEvent={selectedEvent}
          onSelectEvent={handleSelectEvent}
          onOpenEventsModal={() => setIsEventsListModalOpen(true)}
          onOpenAdminModal={() => navigate('/admin')}
          friendShare={friendShare}
          onSelectFriend={() => setIsFriendSheetOpen(true)}
          roadClosures={roadClosures}
          onSelectClosure={(closure) => {
            showToast(`⚠️ Closed: ${closure.title} - ${closure.reason}`, 'warning');
          }}
          onOpenShareModal={() => setIsShareModalOpen(true)}
          onOpenEmergencyModal={() => setIsEmergencyModalOpen(true)}
          onOpenReportClosureModal={() => setIsReportClosureModalOpen(true)}
          isSatellite={mapMode === 'satellite'}
          isBottomSheetOpen={Boolean(
            selectedLocation || selectedEvent || isPreviewing || (friendShare && isFriendSheetOpen)
          )}
        />
      )}

      {/* Floating 2D / 3D Mode Selector Pill & Live Geofence Indicator (Accessible during idle & route preview; hidden during active Navigation) */}
      {!isNavigating && (
        <div
          className={`fixed ${
            isPreviewing
              ? 'top-[max(0.75rem,env(safe-area-inset-top,0px))] left-[max(0.625rem,env(safe-area-inset-left,0px))] sm:top-5 sm:left-6'
              : 'top-[calc(6rem+env(safe-area-inset-top,0px))] left-[max(0.625rem,env(safe-area-inset-left,0px))] sm:top-28 sm:left-6'
          } z-20 pointer-events-auto flex flex-col items-start gap-1.5 sm:gap-2`}
        >
          <MapModeToggle
            mode={mapMode}
            onChangeMode={handleToggleMapMode}
            is3DDisabled={!is3DAvailable}
            on3DDisabledClick={() => {
              showToast('WebGL 3D view is unavailable on this device.', 'info');
            }}
          />
          {geofenceState && (
            <div
              data-testid="campus-geofence-pill"
              className={`px-2 py-0.5 sm:px-3 sm:py-1 rounded-full text-[10px] sm:text-[11px] font-semibold backdrop-blur-xl border shadow-sm flex items-center gap-1 sm:gap-1.5 ${
                geofenceState.zone === 'inside'
                  ? 'bg-emerald-50/95 text-emerald-900 border-emerald-200 dark:bg-emerald-950/85 dark:text-emerald-200 dark:border-emerald-800/60'
                  : geofenceState.zone === 'outside'
                  ? 'bg-slate-900/90 text-slate-100 border-slate-700/80'
                  : 'bg-amber-50/95 text-amber-900 border-amber-200 dark:bg-amber-950/85 dark:text-amber-200 dark:border-amber-800/60'
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  geofenceState.zone === 'inside'
                    ? 'bg-emerald-500'
                    : geofenceState.zone === 'outside'
                    ? 'bg-slate-400'
                    : 'bg-amber-500'
                }`}
              />
              <span>{geofenceState.statusLabel}</span>
            </div>
          )}
        </div>
      )}

      {/* Floating Active Location Broadcasting Indicator */}
      {activeMyShare && !activeMyShare.revoked && (
        <ActiveShareBanner
          share={activeMyShare}
          onStop={async () => {
            await locationSharingService.revokeShare(activeMyShare.token);
            setActiveMyShare(null);
            if (activeMyShare.isLive && !isNavigating) {
              stopTracking();
            }
            showToast('Stopped sharing your location', 'info');
          }}
          onOpenModal={() => setIsShareModalOpen(true)}
        />
      )}

      {/* Offline Status Banner */}
      <OfflineBanner isOnline={isOnline} />

      {/* Google Maps Style Navigation Menu Drawer */}
      <NavigationMenuDrawer
        isOpen={isNavMenuOpen}
        onClose={() => setIsNavMenuOpen(false)}
        onNavigateHome={() => navigate('/')}
        onNavigateAdmin={() => navigate('/admin')}
        onOpenEvents={() => setIsEventsListModalOpen(true)}
        onOpenSaved={() => setIsSavedModalOpen(true)}
        onOpenShareLocation={() => setIsShareModalOpen(true)}
        onOpenEmergency={() => setIsEmergencyModalOpen(true)}
        onOpenReportClosure={() => setIsReportClosureModalOpen(true)}
        savedCount={savedIds.length}
        isSharingActive={Boolean(activeMyShare && !activeMyShare.revoked)}
        mapMode={mapMode}
        onToggleMapMode={handleToggleMapMode}
      />

      {/* Floating Search Bar (hidden during active turn-by-turn navigation or preview) */}
      {!isNavigating && !isPreviewing && (
        <SearchBar
          onSelectLocation={handleSelectLocation}
          onClearSelection={() => setSelectedLocation(null)}
          onOpenSavedModal={() => setIsSavedModalOpen(true)}
          onOpenMenu={() => setIsNavMenuOpen(true)}
          savedCount={savedIds.length}
          selectedCategory={selectedCategory}
          onSelectCategory={setSelectedCategory}
        />
      )}

      {/* GPS Error & Insecure Context Notice Banner */}
      {!isNavigating && !isPreviewing && (
        <div className="fixed top-28 inset-x-0 z-30 pointer-events-auto flex flex-col items-center">
          <div className="w-full max-w-lg">
            <ErrorNotice
              status={geoStatus}
              message={geoError || geoWarning}
              onDismiss={clearError}
              onRetry={startTracking}
            />
          </div>
        </div>
      )}

      {/* State A: Directions Preview Card (Google Maps Style Preview & Transit Switcher) */}
      {isPreviewing && previewDestination && (
        <DirectionsPreviewCard
          destination={previewDestination}
          routePlan={activeRoute}
          routeOptions={routeOptions}
          selectedRouteIndex={selectedRouteIndex}
          onSelectRouteOption={handleSelectRouteOption}
          showRouteAlternatives={showRouteAlternatives}
          onToggleRouteAlternatives={setShowRouteAlternatives}
          isLoading={isPreviewLoading}
          searchPhase={routeSearchPhase}
          selectedMode={selectedNavMode}
          onSelectMode={handlePreviewModeChange}
          onStartNavigation={handleStartNavigation}
          onClose={handleClosePreview}
          originLabel={
            position
              ? 'Your Live GPS Location'
              : 'Campus Main Gate (Fallback)'
          }
          hasLiveGps={Boolean(userCoords)}
          onRetryGps={startTracking}
          onRetryRoute={handleRetryPreviewRoute}
        />
      )}

      {/* Accuracy-Aware Arrival Dialog / Card (Requirement 10) */}
      {isNavigating && hasArrived && activeRoute && (
        <div className="fixed top-3 sm:top-6 inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[420px] z-50 pointer-events-auto animate-in slide-in-from-top-4 duration-300">
          <div className="p-4 sm:p-5 rounded-3xl bg-slate-900/95 backdrop-blur-xl border border-emerald-500/50 shadow-2xl text-white space-y-3.5">
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500 text-slate-950 flex items-center justify-center flex-shrink-0 shadow-lg shadow-emerald-500/30">
                <Check className="w-6 h-6 stroke-[3]" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                  Destination Reached
                </div>
                <h3 className="text-lg font-black text-white mt-1 truncate">
                  You Have Arrived
                </h3>
                <p className="text-xs text-slate-300 font-medium truncate">
                  {activeRoute.destination.isEntranceConfirmed
                    ? `Arrived at ${activeRoute.destination.shortName || activeRoute.destination.name} entrance`
                    : `Arrived at ${activeRoute.destination.shortName || activeRoute.destination.name}`}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2 rounded-xl bg-slate-800/80 border border-slate-700/80">
                <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Route</p>
                <p className="text-xs font-bold text-white mt-0.5">
                  {activeRoute.distanceMeters >= 1000
                    ? `${(activeRoute.distanceMeters / 1000).toFixed(1)} km`
                    : `${Math.round(activeRoute.distanceMeters)} m`}
                </p>
              </div>
              <div className="p-2 rounded-xl bg-slate-800/80 border border-slate-700/80">
                <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">Steps</p>
                <p className="text-xs font-bold text-white mt-0.5">
                  {activeRoute.instructions.length} completed
                </p>
              </div>
              <div className="p-2 rounded-xl bg-slate-800/80 border border-slate-700/80">
                <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">GPS</p>
                <p className="text-xs font-mono text-emerald-400 font-bold mt-0.5">
                  ±{Math.round(position?.coords.accuracy || 12)}m
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => setIsStepsModalOpen(true)}
                className="sm:flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold text-xs border border-slate-700 transition flex items-center justify-center"
              >
                Review Steps
              </button>
              <button
                type="button"
                onClick={handleStopNavigation}
                className="sm:flex-1 py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-black text-xs shadow-lg transition active:scale-95 flex items-center justify-center gap-2"
              >
                <span>Finish Navigation</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Parking Arrival Dialog (Drive route redirected to verified parking; final destination not reached) */}
      {isNavigating && !hasArrived && hasArrivedAtParking && activeRoute?.parkingArrival && (
        <div
          data-testid="parking-arrival-card"
          className="fixed top-3 sm:top-6 inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-[420px] z-50 pointer-events-auto animate-in slide-in-from-top-4 duration-300"
        >
          <div className="p-4 sm:p-5 rounded-3xl bg-slate-900/95 backdrop-blur-xl border border-amber-500/50 shadow-2xl text-white space-y-3.5">
            <div className="flex items-start gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-amber-500 text-slate-950 flex items-center justify-center flex-shrink-0 shadow-lg shadow-amber-500/30">
                <Check className="w-6 h-6 stroke-[3]" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse"></span>
                  Parking Reached
                </div>
                <h3 className="text-lg font-black text-white mt-1 truncate">
                  Arrived at parking
                </h3>
                <p className="text-xs text-slate-300 font-medium leading-snug">
                  Arrived at parking ({activeRoute.parkingArrival.name}). Walk to{' '}
                  {activeRoute.destination.shortName || activeRoute.destination.name}.
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={() => setIsStepsModalOpen(true)}
                className="sm:flex-1 py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 font-bold text-xs border border-slate-700 transition flex items-center justify-center"
              >
                Review Steps
              </button>
              <button
                type="button"
                onClick={handleStopNavigation}
                className="sm:flex-1 py-2.5 px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 font-black text-xs shadow-lg transition active:scale-95 flex items-center justify-center gap-2"
              >
                <span>Finish Navigation</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active Navigation: Top Turn-by-Turn Maneuver Card */}
      {isNavigating && !hasArrived && !hasArrivedAtParking && activeRoute && (
        <NavigationTurnCard
          currentInstruction={activeRoute.instructions[currentInstructionIndex] || null}
          nextInstruction={activeRoute.instructions[currentInstructionIndex + 1] || null}
          totalDistanceMeters={remainingDistanceMeters}
          destinationName={activeRoute.destination.shortName || activeRoute.destination.name}
          distanceToNextManeuver={navigationRouteDetails?.distanceToNextManeuver}
          instructions={activeRoute.instructions}
          currentStepIndex={currentInstructionIndex}
          stepRemainingDistances={navigationRouteDetails?.stepRemainingDistances}
          isStepsExpanded={isJourneyStepsExpanded}
          onToggleStepsExpanded={() => setIsJourneyStepsExpanded((prev) => !prev)}
        />
      )}

      {/* Active Navigation: Bottom Metrics Dashboard Bar */}
      {isNavigating && activeRoute && (
        <NavigationBottomBar
          remainingDistanceMeters={remainingDistanceMeters}
          remainingMinutes={remainingMinutes}
          speedKmh={speedKmh}
          mode={activeRoute.mode}
          isFollowing={isFollowing}
          onRecenter={handleRecenterGps}
          onStopNavigation={handleStopNavigation}
          onToggleDirectionsList={() => setIsStepsModalOpen(!isStepsModalOpen)}
          isListOpen={isStepsModalOpen}
          isNorthUp={isNorthUp}
          onToggleNorthUp={() => setIsNorthUp(!isNorthUp)}
          isPaused={isPaused}
          onTogglePause={handleTogglePause}
          isMuted={isMuted}
          onToggleMute={handleToggleMute}
          navigationStatusLabel={
            geoStatus === 'denied' || geoStatus === 'insecure_context'
              ? 'GPS Permission Needed'
              : geoStatus === 'unavailable' || geoStatus === 'timeout'
              ? 'GPS Signal Lost'
              : rerouteStatus === 'rerouting'
              ? rerouteSearchPhase === 'fallback'
                ? 'Trying another valid route...'
                : 'Finding best route...'
              : rerouteStatus === 'failed'
              ? 'Route Recalculation Failed'
              : isPaused
              ? 'Navigation Paused'
              : !position
              ? 'Acquiring GPS...'
              : geoWarning
              ? 'Weak GPS Signal'
              : 'Live GPS Active'
          }
          navigationStatusTone={
            geoStatus === 'denied' ||
            geoStatus === 'insecure_context' ||
            rerouteStatus === 'failed'
              ? 'error'
              : geoStatus === 'unavailable' ||
                geoStatus === 'timeout' ||
                isPaused ||
                Boolean(geoWarning)
              ? 'warning'
              : rerouteStatus === 'rerouting' || !position
              ? 'info'
              : 'active'
          }
          alertMessage={geoError || rerouteErrorMessage || geoWarning}
          onRetryGps={geoStatus !== 'granted' ? startTracking : undefined}
          onRetryRoute={rerouteStatus === 'failed' ? handleRetryActiveRoute : undefined}
        />
      )}

      {/* Turn-by-Turn Steps Modal */}
      {isNavigating && activeRoute && (
        <NavigationStepsModal
          isOpen={isStepsModalOpen}
          onClose={() => setIsStepsModalOpen(false)}
          instructions={activeRoute.instructions}
          destinationName={activeRoute.destination.shortName || activeRoute.destination.name}
          currentStepIndex={currentInstructionIndex}
          stepRemainingDistances={navigationRouteDetails?.stepRemainingDistances}
        />
      )}

      {/* Bottom Sheet for Selected Campus Place Details */}
      {!isNavigating && !isPreviewing && selectedLocation && (
        <PlaceDetailsSheet
          location={selectedLocation}
          isSaved={isSaved(selectedLocation.id)}
          onToggleSave={toggleSave}
          onClose={() => setSelectedLocation(null)}
          userCoords={userCoords}
          onShowToast={showToast}
          onGetDirections={handleGetDirections}
          onStartNavigation={handleStartNavigation}
          onRequestGps={startTracking}
          onAddEvent={handleOpenAddEventFromLocation}
          onOpen360View={(loc) => setPanoramaLocation(loc)}
          preferEngine={activeRoutingEngine}
        />
      )}

      {/* Bottom Sheet for Selected Campus Event Details */}
      {!isNavigating && !isPreviewing && selectedEvent && (
        <EventDetailsSheet
          event={selectedEvent}
          onClose={() => setSelectedEvent(null)}
          userCoords={userCoords}
          onShowToast={showToast}
          onStartNavigation={handleStartNavigation}
          onRequestGps={startTracking}
          onOpenReportModal={handleOpenReportModal}
        />
      )}

      {/* Friend Details Sheet (Meet My Friend - Phase 7) */}
      {!isNavigating && !isPreviewing && friendShare && isFriendSheetOpen && (
        <FriendDetailsSheet
          friendShare={friendShare}
          onClose={() => setIsFriendSheetOpen(false)}
          onNavigateToFriend={handleNavigateToFriend}
          selectedMode={selectedNavMode}
          onSelectMode={setSelectedNavMode}
          isNavigating={isNavigatingToFriend}
        />
      )}

      {/* Share Location Modal (WhatsApp & Duration) */}
      <ShareLocationModal
        isOpen={isShareModalOpen}
        onClose={() => setIsShareModalOpen(false)}
        currentCoords={
          position
            ? {
                lat: position.coords.latitude,
                lng: position.coords.longitude,
                accuracy: position.coords.accuracy,
                heading: position.coords.heading,
                speed: position.coords.speed
              }
            : null
        }
        gpsStatus={geoStatus}
        gpsError={geoError}
        gpsWarning={geoWarning}
        onRequestGps={startTracking}
        activeShare={activeMyShare}
        onShareStarted={(share) => {
          setActiveMyShare(share);
          if (share.isLive) {
            startTracking();
          }
          showToast(
            share.isLive ? 'Live GPS sharing activated' : 'One-Time Pin link created',
            'success'
          );
        }}
        onShareStopped={() => {
          const wasLive = Boolean(activeMyShare?.isLive);
          setActiveMyShare(null);
          if (wasLive && !isNavigating) {
            stopTracking();
          }
          showToast('Location sharing stopped', 'info');
        }}
      />

      {/* Emergency Assistance Modal */}
      <EmergencyModal
        isOpen={isEmergencyModalOpen}
        onClose={() => setIsEmergencyModalOpen(false)}
        currentCoords={userCoords}
        onNavigateToHospital={handleNavigateToHospital}
      />

      {/* QR Campus Navigation Check-in Modal */}
      <QRScannerModal
        isOpen={isQrModalOpen}
        onClose={() => setIsQrModalOpen(false)}
        scannedLocation={qrScannedLocation}
        invalidLocationId={qrInvalidLocationId}
        onSelectDestination={async (dest) => {
          if (!qrScannedLocation || !dest.coordinates || !qrScannedLocation.coordinates) return;
          try {
            const plan = await routingService.calculateRoute(
              qrScannedLocation.coordinates,
              dest,
              'walking',
              activeRoutingEngine
            );
            if (plan.status === 'available') {
              handleStartNavigation(plan);
            } else {
              showToast(plan.unreachableReason || 'Path unavailable', 'warning');
            }
          } catch (e: any) {
            showToast(e?.message || 'Route calculation failed', 'error');
          }
        }}
      />

      {/* Student Report Path Obstacle Modal */}
      <ReportClosureModal
        isOpen={isReportClosureModalOpen}
        onClose={() => setIsReportClosureModalOpen(false)}
      />

      {/* Saved Places Modal */}
      <SavedPlacesModal
        isOpen={isSavedModalOpen}
        onClose={() => setIsSavedModalOpen(false)}
        savedLocations={savedLocations}
        onSelectLocation={handleSelectLocation}
        onRemoveSaved={toggleSave}
      />

      {/* Add Event Modal */}
      <AddEventModal
        isOpen={isAddEventModalOpen}
        onClose={() => {
          setIsAddEventModalOpen(false);
          setAddEventLocationId(undefined);
        }}
        initialLocationId={addEventLocationId}
        onShowToast={showToast}
      />

      {/* Events Browser List Modal */}
      <EventsListModal
        isOpen={isEventsListModalOpen}
        onClose={() => setIsEventsListModalOpen(false)}
        events={events}
        onSelectEvent={handleSelectEvent}
        onOpenAddModal={() => setIsAddEventModalOpen(true)}
      />

      {/* Event Report Modal */}
      <EventReportModal
        event={reportingEvent}
        isOpen={isReportModalOpen}
        onClose={() => {
          setIsReportModalOpen(false);
          setReportingEvent(null);
        }}
        onShowToast={showToast}
      />

      {/* Embedded 360° Virtual Tour Overlay (Preserves Map & Selection State Underneath) */}
      <PanoramaViewerModal
        location={panoramaLocation}
        isOpen={Boolean(panoramaLocation) && !isNavigating && !isPreviewing}
        onClose={() => setPanoramaLocation(null)}
      />

      {/* Secure Admin Dashboard Console */}
      <AdminDashboardModal
        isOpen={isAdminModalOpen}
        onClose={() => setIsAdminModalOpen(false)}
        onShowToast={showToast}
      />

      {/* Notification Toast Stack (Positioned clear of mobile bottom sheets & MapModeToggle) */}
      <div
        className={`fixed ${
          isPreviewing
            ? 'top-20'
            : 'bottom-24 sm:bottom-auto sm:top-20'
        } inset-x-0 z-50 pointer-events-none flex flex-col items-center space-y-2 px-4`}
      >
        {toasts.map((toast) => (
          <div key={toast.id} className="pointer-events-auto w-full max-w-sm">
            <Toast {...toast} />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function App() {
  return (
    <Router>
      {({ path, navigate }) => {
        if (path === '/admin' || path.startsWith('/admin')) {
          return <AdminDashboardPage onNavigateHome={() => navigate('/')} />;
        }
        return <CampusNavigatorView navigate={navigate} />;
      }}
    </Router>
  );
}
