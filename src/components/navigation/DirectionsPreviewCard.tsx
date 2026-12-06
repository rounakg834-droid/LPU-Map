import React, { useState } from 'react';
import {
  X,
  Navigation,
  Footprints,
  Bike,
  Car,
  Accessibility,
  Clock,
  ChevronDown,
  ChevronUp,
  MapPin,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowRight,
  Info,
} from 'lucide-react';
import { CampusLocation } from '../../types/location';
import { NavigationMode, RoutePlan, TurnInstruction } from '../../types/navigation';
import { NAVIGATION_MODES } from '../../services/routingService';

interface DirectionsPreviewCardProps {
  destination: CampusLocation;
  routePlan: RoutePlan | null;
  routeOptions?: RoutePlan[];
  selectedRouteIndex?: number;
  onSelectRouteOption?: (index: number) => void;
  isLoading: boolean;
  searchPhase?: 'idle' | 'searching' | 'fallback';
  selectedMode: NavigationMode;
  onSelectMode: (mode: NavigationMode) => void;
  onStartNavigation: (plan: RoutePlan) => void;
  onClose: () => void;
  originLabel?: string;
  onRetryGps?: () => void;
  onRetryRoute?: () => void;
}

export const DirectionsPreviewCard: React.FC<DirectionsPreviewCardProps> = ({
  destination,
  routePlan,
  routeOptions = [],
  selectedRouteIndex = 0,
  onSelectRouteOption,
  isLoading,
  searchPhase = 'searching',
  selectedMode,
  onSelectMode,
  onStartNavigation,
  onClose,
  originLabel = 'Your Live Location',
  onRetryGps,
  onRetryRoute,
}) => {
  const [showSteps, setShowSteps] = useState(false);
  const searchingLabel =
    searchPhase === 'fallback' ? 'Trying another valid route...' : 'Finding best route...';

  const getModeIcon = (mode: NavigationMode, className = 'w-4 h-4') => {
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

  const formattedDistance = routePlan?.distanceMeters
    ? routePlan.distanceMeters >= 1000
      ? `${(routePlan.distanceMeters / 1000).toFixed(2)} km`
      : `${Math.round(routePlan.distanceMeters)} m`
    : '0 m';

  const etaTime = routePlan?.estimatedTimeMinutes
    ? new Date(Date.now() + Math.max(1, routePlan.estimatedTimeMinutes) * 60000).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '';

  const formatRouteDistance = (meters: number) =>
    meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${Math.round(meters)} m`;

  const availableOptions = routeOptions.filter((opt) => opt.status === 'available' && opt.pathCoordinates.length >= 2);

  return (
    <div className="fixed z-40 inset-x-3 bottom-3 sm:bottom-5 sm:inset-x-auto sm:left-6 sm:w-[420px] pointer-events-auto select-none animate-in slide-in-from-bottom-4 duration-300">
      <div className="bg-white/95 dark:bg-slate-900/95 backdrop-blur-2xl rounded-3xl shadow-[0_15px_50px_rgba(0,0,0,0.2)] border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 flex flex-col gap-3.5 max-h-[85vh] overflow-hidden">
        {/* Header: Origin -> Destination + Dismiss */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800/80 pb-3">
          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 font-medium truncate">
              <span className="w-2 h-2 rounded-full bg-blue-500 flex-shrink-0"></span>
              <span className="truncate">{originLabel}</span>
              <ArrowRight className="w-3 h-3 text-slate-400 flex-shrink-0" />
            </div>
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-slate-100 truncate flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-emerald-600 flex-shrink-0" />
              <span>{destination.shortName || destination.name}</span>
            </h2>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white flex items-center justify-center transition active:scale-95 flex-shrink-0"
            title="Close directions preview"
            aria-label="Close directions preview"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Transit Mode Selection Tabs */}
        <div className="grid grid-cols-4 gap-1.5 bg-slate-100/80 dark:bg-slate-800/60 p-1 rounded-2xl">
          {NAVIGATION_MODES.map((mode) => {
            const isSelected = selectedMode === mode.id;
            return (
              <button
                key={mode.id}
                onClick={() => onSelectMode(mode.id)}
                className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl text-xs font-bold transition-all duration-200 ${
                  isSelected
                    ? 'bg-blue-600 text-white shadow-md shadow-blue-500/25 ring-2 ring-blue-600/30'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-white/60 dark:hover:bg-slate-700/60'
                }`}
              >
                <div className="mb-0.5">{getModeIcon(mode.id, 'w-4 h-4')}</div>
                <span className="text-[10px] sm:text-[11px] capitalize">{mode.label}</span>
              </button>
            );
          })}
        </div>

        {/* Route Calculation Summary Card */}
        {isLoading && routePlan?.status !== 'available' ? (
          <div className="py-8 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            <span className="text-xs font-semibold">{searchingLabel}</span>
          </div>
        ) : routePlan?.status === 'available' ? (
          <div className="flex flex-col gap-3 flex-1 min-h-0">
            <div className="space-y-3 flex-1 min-h-0 overflow-y-auto pr-0.5">
            {isLoading && (
              <div className="px-3 py-1.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs font-semibold flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin flex-shrink-0" />
                <span>{searchingLabel}</span>
              </div>
            )}
            {/* ETA & Distance Metrics Row */}
            <div className="flex items-baseline justify-between bg-slate-50 dark:bg-slate-800/40 p-3 rounded-2xl border border-slate-100 dark:border-slate-800">
              <div className="flex items-baseline gap-2">
                <span className="text-2xl sm:text-3xl font-black text-[#137333] dark:text-emerald-400 tracking-tight leading-none">
                  {Math.max(1, routePlan.estimatedTimeMinutes)}
                  <span className="text-sm font-bold ml-1 text-emerald-700 dark:text-emerald-300">min</span>
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  ({formattedDistance})
                </span>
              </div>

              {etaTime && (
                <div className="flex items-center gap-1 text-xs font-semibold text-slate-500">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  <span>ETA {etaTime}</span>
                </div>
              )}
            </div>

            {/* Multiple Valid Route Options Selector (Google Maps Style) */}
            {availableOptions.length > 1 && (
              <div className="space-y-1.5" data-testid="route-options-panel">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Route Options ({availableOptions.length})
                  </span>
                  <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400">
                    Tap route on map or below
                  </span>
                </div>
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                  {routeOptions.map((opt, idx) => {
                    if (opt.status !== 'available' || opt.pathCoordinates.length < 2) return null;
                    const isSelected = idx === selectedRouteIndex;
                    return (
                      <button
                        key={opt.id || idx}
                        type="button"
                        data-testid={`route-option-card-${idx}`}
                        onClick={() => onSelectRouteOption?.(idx)}
                        className={`w-full text-left p-2.5 rounded-2xl border transition-all flex items-center justify-between gap-2.5 cursor-pointer ${
                          isSelected
                            ? 'border-blue-600 bg-blue-50/85 dark:bg-blue-950/45 ring-1 ring-blue-500/30 shadow-sm'
                            : 'border-slate-200/90 dark:border-slate-700/80 bg-white/80 dark:bg-slate-800/40 hover:border-blue-400 dark:hover:border-blue-500'
                        }`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`text-[10px] font-extrabold px-1.5 py-0.5 rounded-md ${
                                isSelected
                                  ? 'bg-blue-600 text-white'
                                  : 'bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200'
                              }`}
                            >
                              Route {idx + 1}
                            </span>
                            {(opt.isRecommended || (idx === 0 && !availableOptions.some((o) => o.isRecommended))) && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300">
                                Recommended
                              </span>
                            )}
                            {selectedMode === 'walking' && typeof opt.pedestrianSharePercent === 'number' && (
                              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-sky-100/90 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300">
                                {opt.pedestrianSharePercent}% footpath
                              </span>
                            )}
                            <span className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                              {opt.corridorLabel || `Pathway Option ${idx + 1}`}
                            </span>
                          </div>
                          {opt.routeSummary && (
                            <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                              {opt.routeSummary}
                            </p>
                          )}
                        </div>
                        <div className="flex flex-col items-end flex-shrink-0">
                          <div className="text-xs font-extrabold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {Math.max(1, opt.estimatedTimeMinutes)} min · {formatRouteDistance(opt.distanceMeters)}
                          </div>
                          <span
                            className={`text-[10px] font-bold mt-0.5 ${
                              isSelected ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {isSelected ? 'Selected' : 'Select Route'}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Key Decision Junctions between alternative routes */}
            {availableOptions.length > 1 &&
              routePlan.junctionChoices &&
              routePlan.junctionChoices.length > 0 && (
                <div
                  className="p-2.5 rounded-2xl bg-slate-50/90 dark:bg-slate-800/45 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5"
                  data-testid="junction-choices-panel"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Junction Choices
                    </span>
                    <span className="text-[10px] font-medium text-slate-400">
                      Tap to switch at fork
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {routePlan.junctionChoices.slice(0, 2).map((junc) => (
                      <div
                        key={junc.id}
                        className="text-[11px] bg-white/80 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700/60 rounded-xl px-2.5 py-1.5 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-slate-800 dark:text-slate-200 truncate">
                            {junc.junctionName}
                          </span>
                          <span className="text-[10px] font-semibold text-slate-400 whitespace-nowrap">
                            {junc.distanceFromStartMeters > 10
                              ? `${junc.distanceFromStartMeters} m ahead`
                              : 'At start junction'}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-600 dark:text-slate-300 truncate">
                          <span className="font-semibold text-blue-600 dark:text-blue-400">Current:</span>{' '}
                          {junc.selectedAction}
                        </p>
                        <button
                          type="button"
                          data-testid={`junction-switch-btn-${junc.alternativeRouteIndex}`}
                          onClick={() => onSelectRouteOption?.(junc.alternativeRouteIndex)}
                          className="w-full text-left text-[10px] font-semibold text-sky-700 dark:text-sky-300 hover:text-blue-700 dark:hover:text-blue-200 bg-sky-50/80 dark:bg-sky-950/40 hover:bg-sky-100/80 px-2 py-1 rounded-lg transition flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <span className="truncate">Or: {junc.alternativeAction}</span>
                          <span className="font-bold whitespace-nowrap">
                            {junc.distanceDeltaMeters >= 0
                              ? `+${junc.distanceDeltaMeters} m`
                              : `${junc.distanceDeltaMeters} m`}
                          </span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            {/* Notes / Accessibility Notice */}
            {routePlan.accessibilityNotice && (
              <div className="p-2.5 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl text-emerald-900 dark:text-emerald-200 text-xs flex items-start gap-1.5 leading-snug">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                <span>{routePlan.accessibilityNotice}</span>
              </div>
            )}

            {routePlan.sourceEngine === 'google_routes_api' && (
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-[10px] font-bold">
                <CheckCircle2 className="w-3 h-3 text-blue-600" />
                <span>Google Routes API (Compute Routes v2)</span>
              </div>
            )}

            {routePlan.notes && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                {routePlan.notes}
              </p>
            )}

            {/* Expandable Preview Steps */}
            {routePlan.instructions && routePlan.instructions.length > 0 && (
              <div className="border border-slate-200/80 dark:border-slate-800 rounded-2xl overflow-hidden">
                <button
                  onClick={() => setShowSteps(!showSteps)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200 bg-slate-50/70 dark:bg-slate-800/50 hover:bg-slate-100/80 transition"
                >
                  <span className="flex items-center gap-1.5">
                    <Navigation className="w-3.5 h-3.5 text-blue-600" />
                    <span>View Turn-by-Turn Steps ({routePlan.instructions.length})</span>
                  </span>
                  {showSteps ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                </button>

                {showSteps && (
                  <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 px-3 py-1 bg-white dark:bg-slate-900">
                    {routePlan.instructions.map((inst: TurnInstruction, idx: number) => (
                      <div key={inst.id || idx} className="py-2 flex items-start gap-2.5 text-xs">
                        <span className="w-5 h-5 rounded-full bg-blue-50 dark:bg-blue-950 text-blue-600 font-bold flex items-center justify-center text-[10px] flex-shrink-0 mt-0.5">
                          {idx + 1}
                        </span>
                        <div className="flex-1 min-w-0">
                          <p className="font-semibold text-slate-800 dark:text-slate-200 leading-snug">
                            {inst.instruction}
                          </p>
                          <span className="text-[10px] text-slate-400">
                            {inst.distanceMeters > 0 ? `${Math.round(inst.distanceMeters)} m` : 'At destination'}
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

            {/* Prominent Google Maps Style START NAVIGATION Button (always pinned & visible) */}
            <button
              onClick={() => onStartNavigation(routePlan)}
              className="flex-shrink-0 w-full py-3.5 px-5 rounded-2xl bg-[#007AFF] hover:bg-[#0071E3] active:scale-98 text-white font-extrabold text-sm flex items-center justify-center gap-2.5 shadow-lg shadow-blue-500/30 transition-all cursor-pointer"
            >
              <Navigation className="w-5 h-5 fill-white text-white" />
              <span>START LIVE NAVIGATION</span>
            </button>
          </div>
        ) : (
          <div className={`p-4 border rounded-2xl space-y-2 ${
            routePlan?.status === 'error'
              ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-200/80 dark:border-rose-800 text-rose-900 dark:text-rose-200'
              : 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-200/80 dark:border-amber-800 text-amber-900 dark:text-amber-200'
          }`}>
            <div className="flex items-center gap-1.5 font-bold text-xs">
              <AlertCircle className={`w-4 h-4 flex-shrink-0 ${
                routePlan?.status === 'error' ? 'text-rose-600' : 'text-amber-600'
              }`} />
              <span>
                {routePlan?.requiresGpsPermission
                  ? 'Live GPS Permission Required'
                  : routePlan?.status === 'error'
                  ? `Google Routes Error${routePlan?.errorCode ? ` (${routePlan.errorCode})` : ''}`
                  : 'Route Unavailable'}
              </span>
            </div>
            <p className={`text-xs leading-relaxed ${
              routePlan?.status === 'error'
                ? 'text-rose-800 dark:text-rose-300'
                : 'text-amber-800 dark:text-amber-300'
            }`}>
              {routePlan?.unreachableReason || 'No verified route connects to this location in the selected mode.'}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {routePlan?.requiresGpsPermission && onRetryGps && (
                <button
                  type="button"
                  onClick={onRetryGps}
                  className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition active:scale-95"
                >
                  Enable / Retry Live GPS
                </button>
              )}
              {onRetryRoute && (
                <button
                  type="button"
                  onClick={onRetryRoute}
                  className="px-3.5 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 text-xs font-bold shadow-sm transition active:scale-95"
                >
                  Retry Route
                </button>
              )}
            </div>
          </div>
        )}

        {/* Footer Info */}
        <div className="flex items-center gap-1.5 text-[10px] text-slate-400 pt-1">
          <Info className="w-3 h-3 text-blue-500 flex-shrink-0" />
          <span>Click Start to activate real-time GPS tracking and voice guidance.</span>
        </div>
      </div>
    </div>
  );
};
