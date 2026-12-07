import React from 'react';
import {
  X,
  Navigation2,
  Footprints,
  Bike,
  Car,
  Accessibility,
  List,
  Compass,
  Play,
  Pause,
  Volume2,
  VolumeX,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { NavigationMode } from '../../types/navigation';

interface NavigationBottomBarProps {
  remainingDistanceMeters: number;
  remainingMinutes: number;
  speedKmh: number | null;
  mode: NavigationMode;
  isFollowing: boolean;
  onRecenter: () => void;
  onStopNavigation: () => void;
  onToggleDirectionsList: () => void;
  isListOpen: boolean;
  isNorthUp?: boolean;
  onToggleNorthUp?: () => void;
  isPaused?: boolean;
  onTogglePause?: () => void;
  isMuted?: boolean;
  onToggleMute?: () => void;
  navigationStatusLabel?: string;
  navigationStatusTone?: 'active' | 'info' | 'warning' | 'error';
  alertMessage?: string | null;
  onRetryGps?: () => void;
  onRetryRoute?: () => void;
}

export const NavigationBottomBar: React.FC<NavigationBottomBarProps> = ({
  remainingDistanceMeters,
  remainingMinutes,
  speedKmh,
  mode,
  isFollowing,
  onRecenter,
  onStopNavigation,
  onToggleDirectionsList,
  isListOpen,
  isNorthUp = false,
  onToggleNorthUp,
  isPaused = false,
  onTogglePause,
  isMuted = false,
  onToggleMute,
  navigationStatusLabel = 'Live GPS Active',
  navigationStatusTone = 'active',
  alertMessage = null,
  onRetryGps,
  onRetryRoute,
}) => {
  // Format current time + remaining minutes for ETA
  const getETAString = () => {
    const now = new Date();
    const arrival = new Date(now.getTime() + Math.max(1, remainingMinutes) * 60000);
    return arrival.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const getModeIcon = () => {
    switch (mode) {
      case 'walking':
        return <Footprints className="w-3.5 h-3.5 text-blue-600" />;
      case 'bike':
        return <Bike className="w-3.5 h-3.5 text-blue-600" />;
      case 'car':
        return <Car className="w-3.5 h-3.5 text-blue-600" />;
      case 'wheelchair':
        return <Accessibility className="w-3.5 h-3.5 text-blue-600" />;
    }
  };

  const formattedDistance =
    remainingDistanceMeters >= 1000
      ? `${(remainingDistanceMeters / 1000).toFixed(1)} km`
      : `${Math.round(remainingDistanceMeters)} m`;

  const statusDotClass =
    navigationStatusTone === 'error'
      ? 'bg-red-500'
      : navigationStatusTone === 'warning'
      ? 'bg-amber-500'
      : navigationStatusTone === 'info'
      ? 'bg-blue-500 animate-pulse'
      : 'bg-emerald-500 animate-pulse';

  const statusTextClass =
    navigationStatusTone === 'error'
      ? 'text-red-700 bg-red-50 border-red-200'
      : navigationStatusTone === 'warning'
      ? 'text-amber-800 bg-amber-50 border-amber-200'
      : navigationStatusTone === 'info'
      ? 'text-blue-700 bg-blue-50 border-blue-200'
      : 'text-emerald-800 bg-emerald-50 border-emerald-200';

  return (
    <div className="fixed bottom-1.5 sm:bottom-4 inset-x-2 sm:inset-x-auto sm:left-6 sm:w-[400px] z-40 pointer-events-none flex flex-col gap-1.5 sm:gap-2.5 pb-[max(0.25rem,env(safe-area-inset-bottom,0px))] sm:pb-safe-bottom select-none">
      {/* Floating Re-centre & Orientation Controls (compact on mobile, preserved on desktop) */}
      <div className="flex items-center justify-between gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={onRecenter}
          aria-label="Re-centre map on GPS position"
          className={`pointer-events-auto min-h-[44px] shadow-lg px-3 py-1 sm:px-4 sm:py-1.5 rounded-full font-bold text-[11px] sm:text-xs flex items-center gap-1.5 sm:gap-2 active:scale-95 transition-all ${
            !isFollowing
              ? 'bg-blue-600 hover:bg-blue-700 text-white border border-blue-500'
              : 'bg-white/95 hover:bg-slate-50 text-blue-700 border border-blue-200/80'
          }`}
        >
          <Navigation2 className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${!isFollowing ? 'fill-white' : 'fill-blue-600'}`} />
          <span>Re-centre</span>
        </button>

        {/* North-Up vs Heading-Up Perspective Toggle Button */}
        {onToggleNorthUp && (
          <button
            type="button"
            onClick={onToggleNorthUp}
            className="pointer-events-auto min-h-[44px] shadow-lg bg-white/95 backdrop-blur-md text-slate-700 hover:text-slate-900 border border-slate-200 px-2.5 py-1 sm:px-3.5 sm:py-1.5 rounded-full font-bold text-[11px] sm:text-xs flex items-center gap-1 sm:gap-1.5 active:scale-95 transition-all"
            title={isNorthUp ? 'Switch to Heading-Up View' : 'Lock to North-Up View'}
          >
            <Compass className={`w-3.5 h-3.5 sm:w-4 sm:h-4 ${isNorthUp ? 'text-red-500' : 'text-slate-600'}`} />
            <span>{isNorthUp ? 'North-Up' : 'Heading-Up'}</span>
          </button>
        )}
      </div>

      {/* Google Maps Compact Bottom Navigation Bar */}
      <div className="pointer-events-auto animate-in slide-in-from-bottom-4 duration-300">
        <div className="bg-white/95 backdrop-blur-2xl rounded-xl sm:rounded-2xl shadow-[0_10px_40px_rgba(0,0,0,0.18)] border border-slate-200/90 px-2.5 sm:px-4 py-1.5 sm:py-3 space-y-1 sm:space-y-2">
          {/* Navigation Status & GPS/Recalculation Alert Strip */}
          <div className="flex items-center justify-between gap-1.5 sm:gap-2 text-[10px] sm:text-[11px]">
            <span
              className={`inline-flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-0.5 rounded-full font-bold border ${statusTextClass}`}
              data-testid="navigation-status-pill"
            >
              <span className={`w-1.5 h-1.5 rounded-full ${statusDotClass}`}></span>
              <span>{navigationStatusLabel}</span>
            </span>

            <span className="font-mono font-bold text-slate-500 tabular-nums">
              {speedKmh !== null && speedKmh >= 0 ? `${speedKmh.toFixed(1)} km/h` : '0.0 km/h'}
            </span>
          </div>

          {alertMessage && (
            <div className="px-2 py-1 rounded-lg sm:rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-[10px] sm:text-[11px] font-medium flex items-center justify-between gap-1.5 sm:gap-2">
              <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                <AlertTriangle className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-600 flex-shrink-0" />
                <span className="truncate">{alertMessage}</span>
              </div>
              <div className="flex items-center gap-1 sm:gap-1.5 flex-shrink-0">
                {onRetryRoute && (
                  <button
                    type="button"
                    onClick={onRetryRoute}
                    className="px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-md sm:rounded-lg bg-blue-600 text-white font-bold text-[10px] flex items-center gap-1 flex-shrink-0 active:scale-95"
                  >
                    <RefreshCw className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                    <span>Retry Route</span>
                  </button>
                )}
                {onRetryGps && (
                  <button
                    type="button"
                    onClick={onRetryGps}
                    className="px-1.5 sm:px-2 py-0.5 sm:py-1 rounded-md sm:rounded-lg bg-amber-600 text-white font-bold text-[10px] flex items-center gap-1 flex-shrink-0 active:scale-95"
                  >
                    <RefreshCw className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                    <span>Retry GPS</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-1.5 sm:gap-2.5">
            {/* Left: ETA, Remaining Distance, Arrival Time & Mode */}
            <div className="flex-1 min-w-0">
              <div className="flex items-baseline gap-1.5 sm:gap-2">
                <span
                  className="text-lg sm:text-3xl font-black text-[#137333] tracking-tight leading-none tabular-nums"
                  data-testid="nav-remaining-minutes"
                >
                  {remainingDistanceMeters <= 0 ? 0 : Math.max(1, remainingMinutes)}
                  <span className="text-xs sm:text-sm font-bold ml-0.5 sm:ml-1 text-emerald-700">min</span>
                </span>
                <span
                  className="text-xs sm:text-sm font-bold text-slate-800 tabular-nums"
                  data-testid="nav-remaining-distance"
                >
                  {formattedDistance}
                </span>
              </div>

              {/* Arrival Time and Mode subtitle */}
              <div className="flex items-center gap-1 sm:gap-1.5 mt-0.5 text-[10px] sm:text-xs text-slate-500 font-medium">
                <span className="font-semibold text-slate-700 tabular-nums truncate">
                  Arrive {getETAString()}
                </span>
                <span className="text-slate-300">·</span>
                <span className="inline-flex items-center gap-1 font-semibold text-slate-600 flex-shrink-0">
                  {getModeIcon()}
                  <span className="capitalize">{mode}</span>
                </span>
              </div>
            </div>

            {/* Right: Android-Sized Controls (>=44px touch targets) & Compact Desktop */}
            <div className="flex items-center gap-1 sm:gap-1.5 flex-shrink-0">
              {/* Spoken voice guidance mute toggle */}
              {onToggleMute && (
                <button
                  type="button"
                  onClick={onToggleMute}
                  className={`w-11 h-11 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl border flex items-center justify-center transition active:scale-95 ${
                    isMuted
                      ? 'bg-amber-50 text-amber-700 border-amber-300'
                      : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                  }`}
                  title={isMuted ? 'Unmute voice navigation' : 'Mute voice navigation'}
                  aria-label={isMuted ? 'Unmute voice' : 'Mute voice'}
                >
                  {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4 text-emerald-600" />}
                </button>
              )}

              {/* Pause / Resume navigation */}
              {onTogglePause && (
                <button
                  type="button"
                  onClick={onTogglePause}
                  className={`w-11 h-11 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl border flex items-center justify-center transition active:scale-95 ${
                    isPaused
                      ? 'bg-amber-100 text-amber-800 border-amber-400 shadow-sm'
                      : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                  }`}
                  title={isPaused ? 'Resume navigation' : 'Pause navigation'}
                  aria-label={isPaused ? 'Resume navigation' : 'Pause navigation'}
                >
                  {isPaused ? <Play className="w-4 h-4 fill-amber-700" /> : <Pause className="w-4 h-4" />}
                </button>
              )}

              {/* Route directions list toggle */}
              <button
                type="button"
                onClick={onToggleDirectionsList}
                className={`w-11 h-11 sm:w-9 sm:h-9 rounded-lg sm:rounded-xl border flex items-center justify-center transition active:scale-95 ${
                  isListOpen
                    ? 'bg-blue-600 text-white border-blue-700 shadow-sm'
                    : 'bg-slate-100 text-slate-700 border-slate-200 hover:bg-slate-200'
                }`}
                title="View full turn list"
                aria-label="View turn list"
              >
                <List className="w-4 h-4" />
              </button>

              {/* Google Maps Style Circular Red Close / Exit Button */}
              <button
                type="button"
                onClick={onStopNavigation}
                className="w-11 h-11 sm:w-9 sm:h-9 rounded-full bg-red-600 text-white hover:bg-red-700 active:scale-95 transition shadow-md shadow-red-600/30 flex items-center justify-center"
                title="Stop navigation"
                aria-label="Stop navigation"
              >
                <X className="w-4 h-4 sm:w-5 sm:h-5 stroke-[2.5]" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};