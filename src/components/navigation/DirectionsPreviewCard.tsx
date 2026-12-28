import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Navigation,
  Footprints,
  Bike,
  Car,
  Accessibility,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertCircle,
  Loader2,
  GitBranch,
} from 'lucide-react';
import { CampusLocation } from '../../types/location';
import { NavigationMode, RoutePlan, TurnInstruction } from '../../types/navigation';
import {
  NAVIGATION_MODES,
  isConfirmedNoCarRoute,
  NO_CAR_ROUTE_TITLE,
  NO_CAR_ROUTE_MESSAGE,
} from '../../services/routingService';

export type PreviewSheetState = 'collapsed' | 'half' | 'expanded';

interface DirectionsPreviewCardProps {
  destination: CampusLocation;
  routePlan: RoutePlan | null;
  routeOptions?: RoutePlan[];
  selectedRouteIndex?: number;
  onSelectRouteOption?: (index: number) => void;
  showRouteAlternatives?: boolean;
  onToggleRouteAlternatives?: (open: boolean) => void;
  isLoading: boolean;
  searchPhase?: 'idle' | 'searching' | 'fallback';
  selectedMode: NavigationMode;
  onSelectMode: (mode: NavigationMode) => void;
  onStartNavigation: (plan: RoutePlan) => void;
  onClose: () => void;
  originLabel?: string;
  hasLiveGps?: boolean;
  onRetryGps?: () => void;
  onRetryRoute?: () => void;
}

export const DirectionsPreviewCard: React.FC<DirectionsPreviewCardProps> = ({
  destination,
  routePlan,
  routeOptions = [],
  selectedRouteIndex = 0,
  onSelectRouteOption,
  showRouteAlternatives,
  onToggleRouteAlternatives,
  isLoading,
  searchPhase = 'searching',
  selectedMode,
  onSelectMode,
  onStartNavigation,
  onClose,
  hasLiveGps = true,
  onRetryGps,
  onRetryRoute,
}) => {
  const [sheetState, setSheetState] = useState<PreviewSheetState>('collapsed');
  const [internalShowRoutes, setInternalShowRoutes] = useState<boolean>(true);
  const [showSteps, setShowSteps] = useState(false);
  const [showJunctions, setShowJunctions] = useState(false);
  const dragStartYRef = useRef<number | null>(null);
  const dragHandledRef = useRef<boolean>(false);
  const lastOptionsSigRef = useRef<string>('');

  const availableOptions = routeOptions.filter(
    (opt) => opt.status === 'available' && opt.pathCoordinates.length >= 2
  );

  const isRouteSelectionOpen =
    availableOptions.length > 1 &&
    (typeof showRouteAlternatives === 'boolean' ? showRouteAlternatives : internalShowRoutes);

  const setRouteSelectionOpen = (open: boolean) => {
    if (typeof showRouteAlternatives !== 'boolean') {
      setInternalShowRoutes(open);
    }
    onToggleRouteAlternatives?.(open);
  };

  // Automatically reveal genuinely available route alternatives without hiding behind a toggle
  useEffect(() => {
    const sig = `${destination.id}:${selectedMode}:${availableOptions.length}`;
    if (lastOptionsSigRef.current === sig) return;
    lastOptionsSigRef.current = sig;

    if (availableOptions.length > 1) {
      setSheetState('half');
      setRouteSelectionOpen(true);
    } else {
      setSheetState('collapsed');
      setRouteSelectionOpen(false);
    }
    setShowSteps(false);
    setShowJunctions(false);
  }, [destination.id, selectedMode, availableOptions.length]);

  const searchingLabel =
    searchPhase === 'fallback' ? 'Trying another valid route...' : 'Finding best route...';

  const getModeIcon = (mode: NavigationMode, className = 'w-3.5 h-3.5') => {
    switch (mode) {
      case 'walking':
        return <Footprints className={className} />;
      case 'bike':
        return <Bike className={className} />;
      case 'car':
        return <Car className={className} />;
      case 'wheelchair':
        return <Accessibility className={className} />;
    }
  };

  const formatRouteDistance = (meters: number) =>
    meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${Math.round(meters)} m`;

  const formattedDistance = routePlan?.distanceMeters
    ? formatRouteDistance(routePlan.distanceMeters)
    : '0 m';

  const hasValidTiming = Boolean(
    routePlan?.status === 'available' &&
      routePlan.estimatedTimeMinutes > 0 &&
      routePlan.distanceMeters > 0
  );

  const etaTime = hasValidTiming
    ? new Date(
        Date.now() + Math.max(1, routePlan!.estimatedTimeMinutes) * 60000
      ).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  const isFallbackPreviewOnly = Boolean(
    routePlan?.status === 'available' && (routePlan.isFallbackOrigin || !hasLiveGps)
  );
  const previewGateNoticeText = routePlan?.isFallbackOrigin
    ? routePlan.previewOriginNotice ||
      'Preview from Main Gate 1. Enable GPS for navigation from your current location.'
    : undefined;
  const offCampusNoticeText =
    !routePlan?.isFallbackOrigin && routePlan?.offCampusNotice
      ? routePlan.offCampusNotice
      : undefined;
  const carParkingNoticeText = routePlan?.carParkingNotice || undefined;

  const compactRouteNotices = Array.from(
    new Map(
      [
        previewGateNoticeText
          ? { key: 'preview-origin', text: previewGateNoticeText, tone: 'info' as const, showEnableGps: true }
          : null,
        offCampusNoticeText
          ? { key: 'off-campus', text: offCampusNoticeText, tone: 'info' as const, showEnableGps: false }
          : null,
        carParkingNoticeText
          ? { key: 'car-parking', text: carParkingNoticeText, tone: 'warning' as const, showEnableGps: false }
          : null,
      ]
        .filter((item): item is NonNullable<typeof item> => Boolean(item && item.text.trim()))
        .map((item) => [item.text.trim(), item])
    ).values()
  );

  // Show Junction Choices only when approaching a fork with multiple valid alternatives
  const relevantJunctions =
    availableOptions.length > 1 && routePlan?.junctionChoices
      ? routePlan.junctionChoices.filter(
          (j) =>
            j.alternativeRouteIndex >= 0 &&
            j.alternativeRouteIndex < routeOptions.length &&
            j.alternativeRouteIndex !== selectedRouteIndex &&
            j.distanceFromStartMeters <= 300
        )
      : [];

  // Drag-to-resize touch/pointer handlers for mobile bottom sheet
  const handlePointerDown = (e: React.PointerEvent) => {
    dragStartYRef.current = e.clientY;
    dragHandledRef.current = false;
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (dragStartYRef.current === null || dragHandledRef.current) return;
    const deltaY = e.clientY - dragStartYRef.current;
    if (deltaY <= -34) {
      dragHandledRef.current = true;
      const next: PreviewSheetState = sheetState === 'collapsed' ? 'half' : 'expanded';
      setSheetState(next);
      if (availableOptions.length > 1) {
        setRouteSelectionOpen(true);
      }
    } else if (deltaY >= 34) {
      dragHandledRef.current = true;
      const next: PreviewSheetState = sheetState === 'expanded' ? 'half' : 'collapsed';
      setSheetState(next);
      if (next === 'collapsed') {
        setRouteSelectionOpen(false);
      }
    }
  };

  const handlePointerUp = () => {
    dragStartYRef.current = null;
  };

  const handleTapHandle = () => {
    if (dragHandledRef.current) {
      dragHandledRef.current = false;
      return;
    }
    const next: PreviewSheetState =
      sheetState === 'collapsed' ? 'half' : sheetState === 'half' ? 'expanded' : 'collapsed';
    setSheetState(next);
    if (next !== 'collapsed' && availableOptions.length > 1) {
      setRouteSelectionOpen(true);
    } else if (next === 'collapsed') {
      setRouteSelectionOpen(false);
    }
  };

  const sheetMaxHeightClass =
    sheetState === 'collapsed'
      ? 'max-h-[296px] sm:max-h-[78vh]'
      : sheetState === 'half'
      ? 'max-h-[58dvh] sm:max-h-[80vh]'
      : 'max-h-[82dvh] sm:max-h-[84vh]';

  const hasRecommendedFlag = availableOptions.some((o) => o.isRecommended);

  return (
    <div
      className="fixed z-40 inset-x-0 bottom-0 sm:inset-x-auto sm:left-6 sm:bottom-5 sm:w-[392px] pointer-events-auto select-none animate-in slide-in-from-bottom-4 duration-200"
      data-testid="directions-preview-sheet"
      data-sheet-state={sheetState}
    >
      <div
        className={`bg-white dark:bg-slate-900 rounded-t-[20px] sm:rounded-2xl shadow-[0_-4px_24px_rgba(15,23,42,0.12)] sm:shadow-[0_10px_34px_rgba(15,23,42,0.15)] border-t sm:border border-slate-200/90 dark:border-slate-800 flex flex-col overflow-hidden transition-[max-height] duration-200 ease-out pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-4 ${sheetMaxHeightClass}`}
      >
        {/* Mobile Drag Handle */}
        <div
          role="button"
          tabIndex={0}
          data-testid="sheet-drag-handle"
          aria-label={
            sheetState === 'collapsed'
              ? 'Expand route options sheet'
              : 'Resize route options sheet'
          }
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onClick={handleTapHandle}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handleTapHandle();
            }
          }}
          className="sm:hidden w-full pt-2 pb-1.5 flex items-center justify-center cursor-grab active:cursor-grabbing touch-none flex-shrink-0"
        >
          <span className="w-9 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
        </div>

        {/* Compact Header: Destination Name + Close */}
        <div
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="px-4 pt-0.5 sm:pt-3.5 pb-2 flex items-center justify-between gap-2.5 flex-shrink-0"
        >
          <h2 className="text-[15px] sm:text-base font-bold text-slate-900 dark:text-slate-100 truncate">
            {destination.shortName || destination.name}
          </h2>

          <button
            type="button"
            onClick={onClose}
            onPointerDown={(e) => e.stopPropagation()}
            className="w-7 h-7 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center transition active:scale-95 flex-shrink-0"
            title="Close directions preview"
            aria-label="Close directions preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Compact Travel Mode Selector */}
        <div className="px-4 pb-2 flex-shrink-0">
          <div className="grid grid-cols-4 gap-1 bg-slate-100 dark:bg-slate-800/80 p-1 rounded-xl">
            {NAVIGATION_MODES.map((mode) => {
              const isSelected = selectedMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => onSelectMode(mode.id)}
                  className={`flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 py-1.5 px-1 rounded-lg text-[10.5px] sm:text-[11px] font-semibold transition-colors ${
                    isSelected
                      ? 'bg-[#1A73E8] text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/60'
                  }`}
                >
                  {getModeIcon(mode.id, 'w-3.5 h-3.5 flex-shrink-0')}
                  <span className="truncate max-w-full leading-tight">{mode.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Route Content */}
        {isLoading && routePlan?.status !== 'available' ? (
          <div className="px-4 py-6 flex items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-[#1A73E8]" />
            <span className="text-xs font-medium">{searchingLabel}</span>
          </div>
        ) : routePlan?.status === 'available' ? (
          <div className="flex flex-col flex-1 min-h-0">
            {/* Compact Primary Route Summary Row */}
            <div className="px-4 py-1.5 flex items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-800/80 flex-shrink-0">
              <div className="flex items-baseline gap-1.5 min-w-0" data-testid="route-primary-summary">
                <span className="text-xl sm:text-2xl font-bold text-[#137333] dark:text-emerald-400 tracking-tight leading-none tabular-nums">
                  {Math.max(1, routePlan.estimatedTimeMinutes)} min
                </span>
                <span className="text-slate-300 dark:text-slate-600 font-bold">·</span>
                <span className="text-[13px] sm:text-sm font-semibold text-slate-600 dark:text-slate-300 tabular-nums truncate">
                  {formattedDistance}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-shrink-0">
                {etaTime && (
                  <span className="text-[11px] sm:text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                    ETA {etaTime}
                  </span>
                )}

                {availableOptions.length > 1 ? (
                  <button
                    type="button"
                    data-testid="toggle-sheet-routes"
                    aria-expanded={isRouteSelectionOpen}
                    onClick={() => {
                      const nextOpen = !isRouteSelectionOpen;
                      setRouteSelectionOpen(nextOpen);
                      setSheetState(nextOpen ? 'half' : 'collapsed');
                    }}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-semibold active:scale-95 transition ${
                      isRouteSelectionOpen
                        ? 'bg-[#1A73E8] text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200/80 dark:hover:bg-slate-700'
                    }`}
                  >
                    <span>{availableOptions.length} routes</span>
                    {isRouteSelectionOpen ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronUp className="w-3 h-3" />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSheetState((prev) => (prev === 'expanded' ? 'collapsed' : 'expanded'));
                      setShowSteps(true);
                    }}
                    className="sm:hidden inline-flex items-center gap-1 px-2 py-1 rounded-full bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 active:scale-95 transition"
                  >
                    <span>1 route · Steps</span>
                    {sheetState === 'expanded' ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronUp className="w-3 h-3" />
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Compact Actionable Route Notices (Preview from Main Gate 1 / Off-Campus / Vehicle Parking) */}
            {compactRouteNotices.length > 0 && (
              <div className="px-4 pb-1 space-y-1 flex-shrink-0" data-testid="route-context-notices">
                {compactRouteNotices.map((notice) => (
                  <div
                    key={notice.key}
                    data-testid={`route-notice-${notice.key}`}
                    className={`px-2.5 py-1.5 rounded-xl border text-[11px] leading-snug flex items-center justify-between gap-2 ${
                      notice.tone === 'warning'
                        ? 'bg-amber-50/90 dark:bg-amber-950/35 border-amber-200/80 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                        : 'bg-blue-50/85 dark:bg-blue-950/35 border-blue-200/80 dark:border-blue-800 text-blue-900 dark:text-blue-200'
                    }`}
                  >
                    <span className="flex items-start gap-1.5 min-w-0">
                      <AlertCircle
                        className={`w-3.5 h-3.5 flex-shrink-0 mt-0.5 ${
                          notice.tone === 'warning' ? 'text-amber-600' : 'text-[#1A73E8] dark:text-blue-400'
                        }`}
                      />
                      <span>{notice.text}</span>
                    </span>
                    {notice.showEnableGps && onRetryGps && (
                      <button
                        type="button"
                        data-testid="preview-enable-gps-btn"
                        onClick={onRetryGps}
                        className="px-2 py-0.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] text-white text-[10px] font-semibold whitespace-nowrap flex-shrink-0 transition active:scale-95"
                      >
                        Enable GPS
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Secondary Details: Scrollable in Half/Expanded on Mobile, Always Scrollable on Desktop */}
            <div
              className={`${
                sheetState === 'collapsed' ? 'hidden sm:flex' : 'flex'
              } flex-col gap-2.5 px-4 pt-1.5 pb-1 flex-1 min-h-0 overflow-y-auto`}
            >
              {isLoading && (
                <div className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-[#1A73E8] dark:text-blue-300 text-[11px] font-medium flex items-center gap-1.5">
                  <Loader2 className="w-3 h-3 animate-spin flex-shrink-0" />
                  <span>{searchingLabel}</span>
                </div>
              )}

              {/* Compact Route Alternative Cards (Visible only when user explicitly opens route selection) */}
              {availableOptions.length > 1 && isRouteSelectionOpen && (
                <div className="space-y-1.5" data-testid="route-options-panel">
                  <div className="space-y-1.5">
                    {routeOptions.map((opt, idx) => {
                      if (opt.status !== 'available' || opt.pathCoordinates.length < 2) return null;
                      const isSelected = idx === selectedRouteIndex;
                      const isRecommended = Boolean(
                        opt.isRecommended || (idx === 0 && !hasRecommendedFlag)
                      );
                      const walkingShareText =
                        selectedMode === 'walking' && typeof opt.pedestrianSharePercent === 'number'
                          ? `${opt.pedestrianSharePercent}% footpath`
                          : '';

                      return (
                        <button
                          key={opt.id || idx}
                          type="button"
                          data-testid={`route-option-card-${idx}`}
                          onClick={() => {
                            onSelectRouteOption?.(idx);
                          }}
                          className={`w-full text-left px-3 py-2 rounded-xl border transition-colors flex items-center justify-between gap-2.5 cursor-pointer ${
                            isSelected
                              ? 'border-[#1A73E8] bg-blue-50/70 dark:bg-blue-950/35'
                              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
                          }`}
                        >
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span
                                className={`text-xs font-bold whitespace-nowrap ${
                                  isSelected
                                    ? 'text-[#1A73E8] dark:text-blue-400'
                                    : 'text-slate-900 dark:text-slate-100'
                                }`}
                              >
                                Route {idx + 1}
                              </span>
                              {opt.corridorLabel && (
                                <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                  · {opt.corridorLabel}
                                </span>
                              )}
                            </div>

                            {(isRecommended || isSelected || walkingShareText) && (
                              <div className="flex items-center gap-2 mt-0.5 text-[11px] leading-tight">
                                {isRecommended && (
                                  <span className="font-semibold text-[#137333] dark:text-emerald-400">
                                    Recommended
                                  </span>
                                )}
                                {isSelected && (
                                  <span className="font-semibold text-[#1A73E8] dark:text-blue-400">
                                    Selected
                                  </span>
                                )}
                                {walkingShareText && (
                                  <span className="text-slate-500 dark:text-slate-400">
                                    {walkingShareText}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div className="text-right flex-shrink-0">
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                              {Math.max(1, opt.estimatedTimeMinutes)} min · {formatRouteDistance(opt.distanceMeters)}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Conditional Expandable Junction Choices (Hidden when no relevant fork ahead) */}
              {relevantJunctions.length > 0 && (
                <div
                  className="rounded-xl border border-slate-200/90 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 overflow-hidden"
                  data-testid="junction-choices-panel"
                >
                  <button
                    type="button"
                    onClick={() => setShowJunctions((prev) => !prev)}
                    aria-expanded={showJunctions}
                    className="w-full px-3 py-2 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-slate-800/70 transition"
                  >
                    <span className="flex items-center gap-1.5 min-w-0 truncate">
                      <GitBranch className="w-3.5 h-3.5 text-[#1A73E8] flex-shrink-0" />
                      <span className="truncate">
                        Junction option ·{' '}
                        {relevantJunctions[0].distanceFromStartMeters > 10
                          ? `${relevantJunctions[0].distanceFromStartMeters} m ahead`
                          : 'At start fork'}
                      </span>
                    </span>
                    {showJunctions ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 flex-shrink-0" />
                    )}
                  </button>

                  {showJunctions && (
                    <div className="px-2.5 pb-2.5 space-y-1.5 border-t border-slate-200/70 dark:border-slate-700/60 pt-2">
                      {relevantJunctions.slice(0, 2).map((junc) => (
                        <div
                          key={junc.id}
                          className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-700/70 rounded-lg px-2.5 py-2 space-y-1.5 text-[11px]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                              {junc.junctionName}
                            </span>
                            <span className="text-[10px] text-slate-500 whitespace-nowrap tabular-nums">
                              {junc.distanceFromStartMeters > 10
                                ? `${junc.distanceFromStartMeters} m`
                                : 'Start'}
                            </span>
                          </div>
                          <button
                            type="button"
                            data-testid={`junction-switch-btn-${junc.alternativeRouteIndex}`}
                            onClick={() => onSelectRouteOption?.(junc.alternativeRouteIndex)}
                            className="w-full text-left text-[11px] font-semibold text-[#1A73E8] dark:text-blue-300 bg-blue-50/70 dark:bg-blue-950/40 hover:bg-blue-100/70 px-2 py-1.5 rounded-md transition flex items-center justify-between gap-2 cursor-pointer"
                          >
                            <span className="truncate">Switch: {junc.alternativeAction}</span>
                            <span className="font-bold whitespace-nowrap tabular-nums">
                              {junc.distanceDeltaMeters >= 0
                                ? `+${junc.distanceDeltaMeters} m`
                                : `${junc.distanceDeltaMeters} m`}
                            </span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Required Accessibility / Road Closure Notices Only */}
              {routePlan.accessibilityNotice && (
                <div className="px-3 py-2 bg-emerald-50/90 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800 rounded-xl text-emerald-900 dark:text-emerald-200 text-[11px] flex items-start gap-1.5 leading-snug">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <span>{routePlan.accessibilityNotice}</span>
                </div>
              )}

              {routePlan.roadClosureNotice && (
                <div className="px-3 py-2 bg-amber-50/90 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800 rounded-xl text-amber-900 dark:text-amber-200 text-[11px] flex items-start gap-1.5 leading-snug">
                  <AlertCircle className="w-3.5 h-3.5 text-amber-600 flex-shrink-0 mt-0.5" />
                  <span>{routePlan.roadClosureNotice}</span>
                </div>
              )}

              {/* Expandable Turn-by-Turn Steps Preview */}
              {routePlan.instructions && routePlan.instructions.length > 0 && (
                <div className="border border-slate-200/80 dark:border-slate-800 rounded-xl overflow-hidden">
                    <button
                      type="button"
                      onClick={() => {
                        setShowSteps((prev) => !prev);
                        if (!showSteps && sheetState === 'half') {
                          setSheetState('expanded');
                        }
                      }}
                      className="w-full px-3 py-2 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-50/70 dark:bg-slate-800/50 hover:bg-slate-100/80 transition"
                    >
                      <span className="flex items-center gap-1.5">
                        <Navigation className="w-3.5 h-3.5 text-[#1A73E8]" />
                        <span>Steps ({routePlan.instructions.length})</span>
                      </span>
                      {showSteps ? (
                        <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                      )}
                    </button>

                    {showSteps && (
                      <div className="max-h-44 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 px-3 py-1 bg-white dark:bg-slate-900">
                        {routePlan.instructions.map((inst: TurnInstruction, idx: number) => (
                          <div key={inst.id || idx} className="py-2 flex items-start gap-2 text-xs">
                            <span className="w-5 h-5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">
                              {idx + 1}
                            </span>
                            <div className="flex-1 min-w-0">
                              <p className="font-medium text-slate-800 dark:text-slate-200 leading-snug">
                                {inst.instruction}
                              </p>
                              <span className="text-[10px] text-slate-400">
                                {inst.distanceMeters > 0
                                  ? formatRouteDistance(inst.distanceMeters)
                                  : 'Arrive'}
                                {inst.pathName ? ` · ${inst.pathName}` : ''}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
            </div>

            {/* Single Prominent Pinned Start Navigation Button */}
            <div className="px-4 pt-2 flex-shrink-0">
              <button
                type="button"
                data-testid="start-navigation-btn"
                aria-label="START LIVE NAVIGATION"
                disabled={isFallbackPreviewOnly}
                title={
                  isFallbackPreviewOnly
                    ? 'Enable live GPS to start navigation from your current location'
                    : 'Start live turn-by-turn navigation'
                }
                onClick={() => {
                  if (isFallbackPreviewOnly) {
                    onRetryGps?.();
                    return;
                  }
                  onStartNavigation(routePlan);
                }}
                className={`w-full h-11 px-4 rounded-full sm:rounded-xl font-semibold text-sm flex items-center justify-center gap-2 shadow-sm transition ${
                  isFallbackPreviewOnly
                    ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                    : 'bg-[#1A73E8] hover:bg-[#1557B0] active:scale-[0.98] text-white cursor-pointer'
                }`}
              >
                <Navigation className="w-4 h-4 fill-current" />
                <span>Start Navigation</span>
              </button>
            </div>
          </div>
        ) : isConfirmedNoCarRoute(routePlan, selectedMode) ? (
          <div className="px-4 pb-1 flex-shrink-0">
            <div
              data-testid="no-car-route-fallback"
              className="p-3 border rounded-xl space-y-2 bg-amber-50/90 dark:bg-amber-950/40 border-amber-200/80 dark:border-amber-800 text-amber-900 dark:text-amber-200"
            >
              <div className="flex items-center gap-1.5 font-bold text-xs">
                <AlertCircle className="w-4 h-4 flex-shrink-0 text-amber-600" />
                <span>{NO_CAR_ROUTE_TITLE}</span>
              </div>
              <p className="text-xs leading-snug text-amber-800 dark:text-amber-300">
                {NO_CAR_ROUTE_MESSAGE}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  data-testid="switch-to-bike-btn"
                  onClick={() => onSelectMode('bike')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] text-white text-xs font-semibold transition active:scale-95"
                >
                  <Bike className="w-3.5 h-3.5" />
                  <span>Switch to Bike</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="px-4 pb-1 flex-shrink-0">
            <div
              className={`p-3 border rounded-xl space-y-2 ${
                routePlan?.status === 'error'
                  ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-200/80 dark:border-rose-800 text-rose-900 dark:text-rose-200'
                  : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-200/80 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              }`}
            >
              <div className="flex items-center gap-1.5 font-bold text-xs">
                <AlertCircle
                  className={`w-4 h-4 flex-shrink-0 ${
                    routePlan?.status === 'error' ? 'text-rose-600' : 'text-amber-600'
                  }`}
                />
                <span>
                  {routePlan?.requiresGpsPermission
                    ? 'Live GPS Permission Required'
                    : routePlan?.status === 'error'
                    ? `Routing Error${routePlan?.errorCode ? ` (${routePlan.errorCode})` : ''}`
                    : 'Route Unavailable'}
                </span>
              </div>
              <p
                className={`text-xs leading-snug ${
                  routePlan?.status === 'error'
                    ? 'text-rose-800 dark:text-rose-300'
                    : 'text-amber-800 dark:text-amber-300'
                }`}
              >
                {routePlan?.unreachableReason ||
                  'No verified route connects to this location in the selected mode.'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {routePlan?.requiresGpsPermission && onRetryGps && (
                  <button
                    type="button"
                    onClick={onRetryGps}
                    className="px-3 py-1.5 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] text-white text-xs font-semibold transition active:scale-95"
                  >
                    Enable / Retry Live GPS
                  </button>
                )}
                {onRetryRoute && (
                  <button
                    type="button"
                    onClick={onRetryRoute}
                    className="px-3 py-1.5 rounded-full bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-semibold transition active:scale-95"
                  >
                    Retry Route
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
