import React from 'react';
import {
  X,
  CornerUpLeft,
  CornerUpRight,
  ArrowUp,
  MapPin,
  ArrowUpLeft,
  ArrowUpRight,
  CheckCircle2,
} from 'lucide-react';
import { TurnInstruction, ManeuverType } from '../../types/navigation';

interface NavigationStepsModalProps {
  isOpen: boolean;
  onClose: () => void;
  instructions: TurnInstruction[];
  destinationName: string;
  currentStepIndex?: number;
  stepRemainingDistances?: number[];
}

export const NavigationStepsModal: React.FC<NavigationStepsModalProps> = ({
  isOpen,
  onClose,
  instructions,
  destinationName,
  currentStepIndex = 0,
  stepRemainingDistances,
}) => {
  if (!isOpen) return null;

  const formatStepDistance = (meters: number) => {
    if (meters <= 0) return 'Here';
    if (meters >= 1000) return `${(meters / 1000).toFixed(1)} km`;
    return `${Math.round(meters)} m`;
  };

  const getManeuverIcon = (maneuver: ManeuverType, className = 'w-4 h-4') => {
    switch (maneuver) {
      case 'turn_left':
      case 'sharp_left':
        return <CornerUpLeft className={className} />;
      case 'turn_right':
      case 'sharp_right':
        return <CornerUpRight className={className} />;
      case 'slight_left':
        return <ArrowUpLeft className={className} />;
      case 'slight_right':
        return <ArrowUpRight className={className} />;
      case 'arrive':
        return <MapPin className={className} />;
      case 'straight':
      case 'depart':
      default:
        return <ArrowUp className={className} />;
    }
  };

  const clampedActiveIndex =
    instructions.length > 0 ? Math.max(0, Math.min(currentStepIndex, instructions.length - 1)) : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in">
      <div className="bg-white w-full max-w-md rounded-t-2xl sm:rounded-3xl shadow-2xl border border-slate-200/80 flex flex-col max-h-[68dvh] sm:max-h-[75dvh] overflow-hidden">
        {/* Header */}
        <div className="px-4 py-2.5 sm:px-5 sm:py-3.5 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-slate-900">Route Directions</h3>
            <p className="text-[11px] sm:text-xs text-slate-500">
              To {destinationName} · {instructions.length} step{instructions.length === 1 ? '' : 's'}
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 rounded-xl hover:bg-slate-100 transition"
            aria-label="Close directions"
          >
            <X className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
        </div>

        {/* Steps List */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-1.5 sm:space-y-2">
          {instructions.map((step, idx) => {
            const isCompleted = idx < clampedActiveIndex;
            const isActive = idx === clampedActiveIndex;
            const isNext = idx === clampedActiveIndex + 1;
            const remainingMeters =
              stepRemainingDistances && typeof stepRemainingDistances[idx] === 'number'
                ? stepRemainingDistances[idx]
                : step.distanceMeters;
            const hasDistinctRoad =
              Boolean(step.pathName) &&
              step.pathName.trim().toLowerCase() !== step.instruction.trim().toLowerCase();

            return (
              <div
                key={step.id || idx}
                aria-current={isActive ? 'step' : undefined}
                className={`p-2 sm:p-3 rounded-xl sm:rounded-2xl border flex items-start gap-2.5 sm:gap-3 transition-colors ${
                  isActive
                    ? 'bg-emerald-50 border-emerald-500/60 shadow-sm'
                    : isNext
                    ? 'bg-sky-50/90 border-sky-400/60 shadow-sm'
                    : isCompleted
                    ? 'bg-slate-50/80 border-slate-100 opacity-65'
                    : 'bg-white border-slate-100'
                }`}
              >
                <div
                  className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 mt-0.5 ${
                    isActive
                      ? 'bg-emerald-600 text-white'
                      : isNext
                      ? 'bg-sky-600 text-white'
                      : isCompleted
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {isCompleted ? <CheckCircle2 className="w-4 h-4" /> : getManeuverIcon(step.maneuver)}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-start justify-between gap-2">
                    <p
                      className={`text-sm leading-snug ${
                        isActive
                          ? 'font-bold text-emerald-950'
                          : isNext
                          ? 'font-bold text-sky-950'
                          : isCompleted
                          ? 'font-medium text-slate-500 line-through'
                          : 'font-semibold text-slate-900'
                      }`}
                    >
                      {step.instruction}
                    </p>
                    <span
                      className={`text-xs font-bold flex-shrink-0 ${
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
                        ? formatStepDistance(remainingMeters)
                        : step.maneuver === 'arrive'
                        ? 'Arrive'
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5">
                    {isActive && (
                      <span className="text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                        Active
                      </span>
                    )}
                    {isNext && (
                      <span className="text-[10px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded bg-sky-600 text-white">
                        Next
                      </span>
                    )}
                    {hasDistinctRoad && <span className="truncate">{step.pathName}</span>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
