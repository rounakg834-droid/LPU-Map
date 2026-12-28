import React, { useState, useEffect } from 'react';
import {
  Footprints,
  Bike,
  Car,
  Accessibility,
  Info,
  Clock,
  Navigation,
  AlertCircle,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import { NavigationMode, RoutePlan } from '../../types/navigation';
import {
  NAVIGATION_MODES,
  routingService,
  isConfirmedNoCarRoute,
  NO_CAR_ROUTE_TITLE,
  NO_CAR_ROUTE_MESSAGE,
} from '../../services/routingService';
import { CampusLocation, Coordinates } from '../../types/location';

interface ModeSelectorProps {
  currentMode: NavigationMode;
  onSelectMode: (mode: NavigationMode) => void;
  destination: CampusLocation;
  userCoords: Coordinates | null;
  onStartNavigation: (routePlan: RoutePlan) => void;
  onRequestGps: () => void;
  preferEngine?: 'campus' | 'valhalla';
}

export const ModeSelector: React.FC<ModeSelectorProps> = ({
  currentMode,
  onSelectMode,
  destination,
  userCoords,
  onStartNavigation,
  onRequestGps,
  preferEngine = 'campus',
}) => {
  const [routePlan, setRoutePlan] = useState<RoutePlan | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  useEffect(() => {
    let isCancelled = false;
    setIsLoading(true);

    routingService
      .calculateRoute(userCoords, destination, currentMode, preferEngine)
      .then((plan) => {
        if (!isCancelled) {
          setRoutePlan(plan);
          setIsLoading(false);
        }
      })
      .catch((err: any) => {
        if (!isCancelled) {
          setRoutePlan({
            origin: userCoords,
            destination,
            mode: currentMode,
            status: 'error',
            errorCode: 'ROUTING_ERROR',
            distanceMeters: 0,
            estimatedTimeMinutes: 0,
            pathCoordinates: [],
            instructions: [],
            isVerifiedRoute: false,
            unreachableReason: err?.message || 'Unable to calculate route right now. Please try again.',
          });
          setIsLoading(false);
        }
      });

    return () => {
      isCancelled = true;
    };
  }, [userCoords, destination, currentMode, preferEngine]);

  const getIcon = (id: NavigationMode, className = 'w-4 h-4') => {
    switch (id) {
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

  const currentModeConfig = NAVIGATION_MODES.find((m) => m.id === currentMode);

  return (
    <div className="bg-slate-50 border border-slate-200/90 rounded-2xl p-3.5 space-y-3">
      {/* Mode Selector Tabs */}
      <div className="grid grid-cols-4 gap-1.5">
        {NAVIGATION_MODES.map((mode) => {
          const isSelected = currentMode === mode.id;
          return (
            <button
              key={mode.id}
              onClick={() => onSelectMode(mode.id)}
              className={`flex flex-col items-center justify-center py-2 px-1 rounded-xl text-xs font-semibold transition-all duration-200 ${
                isSelected
                  ? 'bg-brand-600 text-white shadow-md shadow-brand-500/25 ring-2 ring-brand-600/30'
                  : 'bg-white text-slate-700 hover:bg-slate-100/80 border border-slate-200/70'
              }`}
            >
              <div className="mb-0.5">{getIcon(mode.id, 'w-4 h-4')}</div>
              <span className="text-[11px]">{mode.label}</span>
            </button>
          );
        })}
      </div>

      {/* Route Status and Metrics Card */}
      <div className="bg-white rounded-xl p-3 border border-slate-200/70 space-y-2 text-xs">
        {isLoading ? (
          <div className="py-4 flex items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
            <span className="text-xs font-medium">
              {preferEngine === 'valhalla' ? 'Calculating OSM road route...' : 'Calculating verified campus route...'}
            </span>
          </div>
        ) : routePlan?.status === 'available' ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-800 text-xs">
                {currentModeConfig?.label} Route
              </span>
              <div className="flex items-center gap-2 font-medium">
                <span className="text-brand-700 font-extrabold text-sm">
                  {routePlan.distanceMeters > 1000
                    ? `${(routePlan.distanceMeters / 1000).toFixed(2)} km`
                    : `${routePlan.distanceMeters} m`}
                </span>
                <span className="flex items-center gap-0.5 text-slate-600 text-xs font-semibold">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  ~{routePlan.estimatedTimeMinutes} min
                </span>
              </div>
            </div>

            {routePlan.notes && (
              <p className="text-[11px] text-slate-600 leading-snug">
                {routePlan.notes}
              </p>
            )}

            {routePlan.accessibilityNotice && (
              <div className="p-2 bg-emerald-50 border border-emerald-200/80 rounded-lg text-emerald-900 text-[11px] flex items-start gap-1.5 leading-snug">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0 mt-0.5" />
                <span>{routePlan.accessibilityNotice}</span>
              </div>
            )}

            {routePlan.isFallbackOrigin || !userCoords ? (
              <div className="space-y-1.5">
                <p className="text-[11px] font-medium text-blue-800 bg-blue-50 border border-blue-200/80 rounded-lg px-2.5 py-1.5 leading-snug">
                  Preview from Main Gate 1. Enable GPS for navigation from your current location.
                </p>
                <button
                  type="button"
                  onClick={onRequestGps}
                  className="w-full py-2.5 px-4 rounded-xl bg-[#1A73E8] hover:bg-[#1557B0] text-white font-bold text-xs flex items-center justify-center gap-2 transition"
                >
                  <Navigation className="w-4 h-4" />
                  <span>Enable GPS to Navigate</span>
                </button>
              </div>
            ) : (
              <button
                onClick={() => onStartNavigation(routePlan)}
                className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-98 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-md shadow-emerald-500/25 transition"
              >
                <Navigation className="w-4 h-4 fill-white" />
                <span>Start Live GPS Navigation</span>
              </button>
            )}
          </div>
        ) : isConfirmedNoCarRoute(routePlan, currentMode) ? (
          <div
            data-testid="no-car-route-fallback"
            className="p-3 border rounded-xl space-y-2 bg-amber-50/90 border-amber-200/80 text-amber-900"
          >
            <div className="flex items-center gap-1.5 font-bold text-xs">
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-amber-600" />
              <span>{NO_CAR_ROUTE_TITLE}</span>
            </div>
            <p className="text-[11px] leading-relaxed text-amber-800">
              {NO_CAR_ROUTE_MESSAGE}
            </p>
            <button
              type="button"
              data-testid="switch-to-bike-btn"
              onClick={() => onSelectMode('bike')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold transition active:scale-95"
            >
              <Bike className="w-3.5 h-3.5" />
              <span>Switch to Bike</span>
            </button>
          </div>
        ) : routePlan?.status === 'unavailable' || routePlan?.status === 'error' ? (
          <div className={`p-3 border rounded-xl space-y-1.5 ${
            routePlan.status === 'error'
              ? 'bg-rose-50/90 border-rose-200/80 text-rose-900'
              : 'bg-amber-50/90 border-amber-200/80 text-amber-900'
          }`}>
            <div className="flex items-center gap-1.5 font-bold text-xs">
              <AlertCircle className={`w-4 h-4 flex-shrink-0 ${
                routePlan.status === 'error' ? 'text-rose-600' : 'text-amber-600'
              }`} />
              <span>
                {routePlan.requiresGpsPermission
                  ? 'Live GPS Required'
                  : routePlan.status === 'error'
                  ? `${routePlan.sourceEngine === 'valhalla' ? 'Valhalla' : 'Campus Routing'} Error (${routePlan.errorCode || 'API'})`
                  : `Route Unavailable for ${currentModeConfig?.label} Mode`}
              </span>
            </div>
            <p className={`text-[11px] leading-relaxed ${
              routePlan.status === 'error' ? 'text-rose-800' : 'text-amber-800'
            }`}>
              {routePlan.unreachableReason || routePlan.accessibilityNotice}
            </p>
            {routePlan.requiresGpsPermission && (
              <button
                type="button"
                onClick={onRequestGps}
                className="mt-1 text-xs font-bold text-brand-700 hover:text-brand-800 underline block"
              >
                Acquire / Retry Live GPS
              </button>
            )}
            {currentMode === 'wheelchair' && (
              <p className="text-[10px] text-amber-700 pt-1 border-t border-amber-200/60">
                To prevent student hazard, wheelchair navigation strictly requires confirmed grade-level ramps.
              </p>
            )}
          </div>
        ) : (
          <div className="p-3 bg-slate-50 rounded-xl space-y-1 text-slate-600">
            <span className="font-semibold block text-xs">GPS Fix Required</span>
            <p className="text-[11px] leading-snug">
              Enable your GPS or recenter to calculate verified paths from your live position.
            </p>
            <button
              onClick={onRequestGps}
              className="mt-1 text-xs font-bold text-brand-700 hover:text-brand-800 underline block"
            >
              Acquire GPS Location
            </button>
          </div>
        )}

        <div className="pt-1.5 border-t border-slate-100 flex items-start gap-1 text-[10px] text-slate-400 leading-tight">
          <Info className="w-3 h-3 text-brand-600 flex-shrink-0 mt-0.5" />
          <span>
            {preferEngine === 'valhalla'
              ? 'Primary: Valhalla road routing from OpenStreetMap. If unavailable, the route uses the verified campus graph and identifies that fallback.'
              : currentMode === 'car'
              ? 'Private vehicles restricted from central pedestrian corridors.'
              : currentMode === 'wheelchair'
              ? 'Ramp and elevator data strictly enforced.'
              : 'Routes use verified OpenStreetMap LPU campus network.'}
          </span>
        </div>
      </div>
    </div>
  );
};
