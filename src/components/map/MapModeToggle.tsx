import React from 'react';
import { Layers, Globe, Box } from 'lucide-react';

export type MapDisplayMode = '2d' | 'satellite' | '3d';

interface MapModeToggleProps {
  mode: MapDisplayMode;
  onChangeMode: (newMode: MapDisplayMode) => void;
  className?: string;
  is3DDisabled?: boolean;
  on3DDisabledClick?: () => void;
}

export const MapModeToggle: React.FC<MapModeToggleProps> = ({
  mode,
  onChangeMode,
  className = '',
  is3DDisabled = true,
  on3DDisabledClick,
}) => {
  return (
    <div
      className={`inline-flex items-center p-0.5 bg-white/85 dark:bg-slate-900/85 backdrop-blur-2xl rounded-full border border-black/[0.06] dark:border-white/[0.08] shadow-[0_4px_16px_rgba(0,0,0,0.06)] pointer-events-auto transition-all ${className}`}
      role="group"
      aria-label="Map Perspective Mode"
    >
      {/* 2D Standard Map Mode */}
      <button
        type="button"
        data-testid="map-mode-2d"
        aria-pressed={mode === '2d'}
        onClick={() => onChangeMode('2d')}
        className={`flex items-center space-x-1 sm:space-x-1.5 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold leading-tight transition-all duration-200 active:scale-95 ${
          mode === '2d'
            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
        }`}
        title="2D Standard Map Mode: Vector streets, footprints & turn-by-turn guidance"
      >
        <Layers className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
        <span>2D</span>
      </button>

      {/* Satellite Top-Down Imagery Mode */}
      <button
        type="button"
        data-testid="map-mode-satellite"
        aria-pressed={mode === 'satellite'}
        onClick={() => onChangeMode('satellite')}
        className={`flex items-center space-x-1 sm:space-x-1.5 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold leading-tight transition-all duration-200 active:scale-95 ${
          mode === 'satellite'
            ? 'bg-emerald-700 text-white dark:bg-emerald-500 dark:text-slate-950 shadow-sm'
            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
        }`}
        title="Satellite Mode: Top-down high-resolution LPU aerial imagery with campus labels & paths"
      >
        <Globe className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
        <span>Satellite</span>
      </button>

      {/* 3D Satellite & Buildings Mode */}
      <button
        type="button"
        data-testid="map-mode-3d"
        aria-pressed={mode === '3d'}
        onClick={() => {
          if (is3DDisabled) {
            on3DDisabledClick?.();
            return;
          }
          onChangeMode('3d');
        }}
        className={`flex items-center space-x-1 px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-semibold leading-tight transition-all duration-200 ${
          is3DDisabled
            ? 'opacity-50 text-slate-400 dark:text-slate-500 hover:text-slate-500 cursor-not-allowed'
            : mode === '3d'
            ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm'
            : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white active:scale-95'
        }`}
        title={
          is3DDisabled
            ? '3D Campus View requires WebGL support'
            : '3D Mode: Tilted satellite ground with extruded campus buildings & Robo Park 3D'
        }
      >
        <Box className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
        <span>3D</span>
        {is3DDisabled && (
          <span className="text-[8px] sm:text-[9px] font-bold text-amber-500 tracking-tight uppercase">No WebGL</span>
        )}
      </button>
    </div>
  );
};
