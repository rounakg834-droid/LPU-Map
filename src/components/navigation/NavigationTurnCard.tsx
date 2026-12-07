import React, { useState } from 'react';
import {
  CornerUpLeft,
  CornerUpRight,
  ArrowUp,
  MapPin,
  ArrowUpLeft,
  ArrowUpRight,
  Navigation,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  ListOrdered,
} from 'lucide-react';
import { TurnInstruction, ManeuverType } from '../../types/navigation';

interface NavigationTurnCardProps {
  currentInstruction: TurnInstruction | null;
  nextInstruction: TurnInstruction | null;
  totalDistanceMeters: number;
  destinationName: string;
  distanceToNextManeuver?: number;
  instructions?: TurnInstruction[];
  currentStepIndex?: number;
  stepRemainingDistances?: number[];
  isStepsExpanded?: boolean;
  onToggleStepsExpanded?: () => void;
}

export const NavigationTurnCard: React.FC<NavigationTurnCardProps> = ({
  currentInstruction,
  nextInstruction,
  destinationName,
  distanceToNextManeuver,
  instructions = [],
  currentStepIndex = 0,
  stepRemainingDistances,
  isStepsExpanded,
  onToggleStepsExpanded,
}) => {
  const [internalExpanded, setInternalExpanded] = useState<boolean>(true);
  if (!currentInstruction) return null;

  const isExpanded = typeof isStepsExpanded === 'boolean' ? isStepsExpanded : internalExpanded;
  const handleToggleExpanded = onToggleStepsExpanded || (() => setInternalExpanded((prev) => !prev));

  // Render high-contrast Google Maps turn maneuver icon
  const renderManeuverIcon = (maneuver: ManeuverType, className = 'w-9 h-9') => {
    switch (maneuver) {
      case 'turn_left':
      case 'sharp_left':
        return <CornerUpLeft className={className} strokeWidth={3} />;
      case 'turn_right':
      case 'sharp_right':
        return <CornerUpRight className={className} strokeWidth={3} />;
      case 'slight_left':
        return <ArrowUpLeft className={className} strokeWidth={3} />;
      case 'slight_right':
        return <ArrowUpRight className={className} strokeWidth={3} />;
      case 'arrive':
        return <MapPin className={className} strokeWidth={2.5} />;
      case 'straight':
      case 'depart':
      default:
        return <ArrowUp className={className} strokeWidth={3} />;
    }
  };

  // Small icon for the "Then..." preview
  const renderMiniManeuverIcon = (maneuver: ManeuverType, className = 'w-3.5 h-3.5 sm:w-4 sm:h-4 text-emerald-200') => {
    return renderManeuverIcon(maneuver, className);
  };

  // Format distance cleanly (meters below 1 km, km for >= 1 km)
  const formatMeters = (meters: number) => {
    if (meters <= 0) return 'Here';
    if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
    return `${Math.round(meters)} m`;
  };

  const effectiveDistance =
    typeof distanceToNextManeuver === 'number' && distanceToNextManeuver >= 0
      ? distanceToNextManeuver
      : currentInstruction.distanceMeters;

  const hasDistinctStreetName =
    Boolean(currentInstruction.pathName) &&
    currentInstruction.pathName.trim().toLowerCase() !==
      currentInstruction.instruction.trim().toLowerCase();

  const totalSteps = instructions.length;
  const clampedActiveIndex =
    totalSteps > 0 ? Math.max(0, Math.min(currentStepIndex, totalSteps - 1)) : 0;
  const nextStepDist =
    nextInstruction && stepRemainingDistances && typeof stepRemainingDistances[clampedActiveIndex + 1] === 'number'
      ? stepRemainingDistances[clampedActiveIndex + 1]
      : nextInstruction?.distanceMeters;

  return (
    <div className="fixed top-[max(0.375rem,env(safe-area-inset-top,0px))] sm:top-4 inset-x-2 sm:inset-x-auto sm:left-6 sm:w-[400px] z-40 pointer-events-auto select-none animate-in slide-in-from-top-4 duration-300">
      {/* Google Maps Emerald Green Container */}
      <div className="bg-[#0B6623] text-white rounded-xl sm:rounded-2xl shadow-[0_8px_30px_rgba(11,102,35,0.4)] border border-emerald-600/40 overflow-hidden">
        {/* Main Turn Direction Row */}
        <div className="px-2.5 py-2 sm:p-4 flex items-center gap-2.5 sm:gap-3.5">
          {/* High-Contrast Maneuver Icon */}
          <div className="w-9 h-9 sm:w-14 sm:h-14 rounded-lg sm:rounded-xl bg-white/15 border border-white/20 flex items-center justify-center flex-shrink-0 text-white shadow-inner">
            {renderManeuverIcon(currentInstruction.maneuver, 'w-5 h-5 sm:w-9 sm:h-9')}
          </div>

          {/* Turn Text & Distance */}
          <div className="flex-1 min-w-0">
            {/* Distance Countdown & Step Progress */}
            <div className="flex items-center justify-between gap-2">
              <span
                className="text-lg sm:text-3xl font-black tracking-tight text-white leading-none tabular-nums"
                data-testid="nav-next-turn-distance"
              >
                {formatMeters(effectiveDistance)}
              </span>
              {totalSteps > 0 && (
                <span className="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider px-1.5 sm:px-2 py-0.5 rounded-full bg-white/15 text-emerald-100 flex-shrink-0">
                  Step {clampedActiveIndex + 1}/{totalSteps}
                </span>
              )}
            </div>

            {/* Active Instruction */}
            <h2
              className="text-xs sm:text-base font-bold text-white tracking-tight line-clamp-1 sm:line-clamp-2 mt-0.5 sm:mt-1 leading-snug"
              data-testid="nav-current-instruction"
            >
              {currentInstruction.instruction}
            </h2>

            {/* Distinct Road / Path Name or Destination */}
            <p className="text-[10px] sm:text-xs text-emerald-100/90 font-medium truncate mt-0.5">
              {hasDistinctStreetName ? currentInstruction.pathName : destinationName}
            </p>
          </div>
        </div>

        {/* Next Maneuver Preview Banner ("Then...") */}
        {nextInstruction && (
          <div
            className="bg-[#074618] px-2.5 sm:px-4 py-1 sm:py-2 flex items-center justify-between gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-semibold text-emerald-100 border-t border-emerald-700/50"
            data-testid="nav-then-banner"
          >
            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
              <span className="text-[10px] sm:text-[11px] uppercase tracking-wider text-emerald-300 font-bold flex-shrink-0">
                Then
              </span>
              <div className="flex-shrink-0">{renderMiniManeuverIcon(nextInstruction.maneuver)}</div>
              <span className="truncate text-white font-medium">{nextInstruction.instruction}</span>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
              {typeof nextStepDist === 'number' && nextStepDist > 0 && (
                <span className="text-[10px] sm:text-[11px] font-bold text-emerald-200 tabular-nums">
                  {formatMeters(nextStepDist)}
                </span>
              )}
              <div className="hidden sm:flex items-center gap-1 text-[11px] text-emerald-300 border-l border-emerald-700/60 pl-2">
                <Navigation className="w-3 h-3" />
                <span className="truncate max-w-[90px]">{destinationName}</span>
              </div>
            </div>
          </div>
        )}

        {/* Expandable Journey Steps Bar */}
        {totalSteps > 0 && (
          <div className="border-t border-emerald-700/60">
            <button
              type="button"
              onClick={handleToggleExpanded}
              aria-expanded={isExpanded}
              data-testid="nav-toggle-steps"
              className="w-full px-2.5 sm:px-4 py-1 sm:py-2 bg-[#063B14] hover:bg-[#053311] transition flex items-center justify-between text-[11px] sm:text-xs font-semibold text-emerald-100"
            >
              <span className="flex items-center gap-1.5">
                <ListOrdered className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-300" />
                <span>Steps ({totalSteps})</span>
              </span>
              <span className="flex items-center gap-1 text-[10px] sm:text-[11px] text-emerald-200">
                <span>{isExpanded ? 'Hide' : 'Show'}</span>
                {isExpanded ? <ChevronUp className="w-3 h-3 sm:w-3.5 sm:h-3.5" /> : <ChevronDown className="w-3 h-3 sm:w-3.5 sm:h-3.5" />}
              </span>
            </button>

            {isExpanded && (
              <div
                className="bg-white text-slate-900 max-h-[18dvh] sm:max-h-[36dvh] overflow-y-auto divide-y divide-slate-100"
                aria-label="Route instruction steps"
              >
                {instructions.map((step, idx) => {
                  const isCompleted = idx < clampedActiveIndex;
                  const isActive = idx === clampedActiveIndex;
                  const isNext = idx === clampedActiveIndex + 1;
                  const remainingMeters =
                    stepRemainingDistances && typeof stepRemainingDistances[idx] === 'number'
                      ? stepRemainingDistances[idx]
                      : step.distanceMeters;
                  const distinctStepRoad =
                    Boolean(step.pathName) &&
                    step.pathName.trim().toLowerCase() !== step.instruction.trim().toLowerCase();

                  return (
                    <div
                      key={step.id || idx}
                      aria-current={isActive ? 'step' : undefined}
                      className={`px-2.5 py-1.5 sm:px-3.5 sm:py-2.5 flex items-start gap-2 sm:gap-2.5 transition-colors ${
                        isActive
                          ? 'bg-emerald-50 border-l-4 border-emerald-600'
                          : isNext
                          ? 'bg-sky-50/90 border-l-4 border-sky-500'
                          : isCompleted
                          ? 'bg-slate-50/70 opacity-65'
                          : 'bg-white'
                      }`}
                    >
                      <div
                        className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5 ${
                          isActive
                            ? 'bg-emerald-600 text-white shadow-sm'
                            : isNext
                            ? 'bg-sky-600 text-white shadow-sm'
                            : isCompleted
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {isCompleted ? (
                          <CheckCircle2 className="w-4 h-4" />
                        ) : (
                          renderMiniManeuverIcon(
                            step.maneuver,
                            isActive || isNext ? 'w-4 h-4 text-white' : 'w-4 h-4 text-slate-700'
                          )
                        )}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <p
                            className={`text-xs sm:text-[13px] leading-snug ${
                              isActive
                                ? 'font-bold text-emerald-950'
                                : isNext
                                ? 'font-bold text-sky-950'
                                : isCompleted
                                ? 'font-medium text-slate-500 line-through'
                                : 'font-semibold text-slate-800'
                            }`}
                          >
                            {step.instruction}
                          </p>
                          <span
                            className={`text-[11px] font-bold flex-shrink-0 ${
                              isActive
                                ? 'text-emerald-700'
                                : isNext
                                ? 'text-sky-700'
                                : isCompleted
                                ? 'text-slate-400'
                                : 'text-slate-500'
                            }`}
                          >
                            {isCompleted
                              ? 'Done'
                              : remainingMeters > 0
                              ? formatMeters(remainingMeters)
                              : step.maneuver === 'arrive'
                              ? 'End'
                              : ''}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 mt-0.5">
                          {isActive && (
                            <span className="text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.2 rounded bg-emerald-600 text-white">
                              Current
                            </span>
                          )}
                          {isNext && (
                            <span className="text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.2 rounded bg-sky-600 text-white">
                              Next
                            </span>
                          )}
                          {distinctStepRoad && (
                            <span className="text-[11px] text-slate-500 truncate">{step.pathName}</span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};