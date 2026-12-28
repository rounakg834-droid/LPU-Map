import React, { useEffect, useState } from 'react';
import {
  X,
  Orbit,
  ExternalLink,
  AlertTriangle,
  RefreshCw,
  Move,
  ZoomIn,
  ShieldCheck,
} from 'lucide-react';
import { CampusLocation } from '../../types/location';
import {
  CampusPanoramaSpec,
  getVerifiedPanoramaForLocation,
} from '../../data/campusPanoramas';

interface PanoramaViewerModalProps {
  location: CampusLocation | null;
  isOpen: boolean;
  onClose: () => void;
}

export const PanoramaViewerModal: React.FC<PanoramaViewerModalProps> = ({
  location,
  isOpen,
  onClose,
}) => {
  const [iframeState, setIframeState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const spec: CampusPanoramaSpec | null = location
    ? getVerifiedPanoramaForLocation(location.id)
    : null;

  useEffect(() => {
    if (!isOpen) return;
    setIframeState('loading');
  }, [isOpen, location?.id, reloadNonce]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen || !spec || iframeState !== 'loading') return;
    const timeoutId = window.setTimeout(() => {
      setIframeState((current) => (current === 'loading' ? 'error' : current));
    }, 14000);
    return () => window.clearTimeout(timeoutId);
  }, [isOpen, spec, iframeState, reloadNonce]);

  if (!isOpen || !location) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm sm:p-4 md:p-6 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={`360° Virtual Tour: ${location.shortName || location.name}`}
      data-testid="panorama-viewer-modal"
    >
      <div className="relative w-full h-[100dvh] sm:h-[88vh] sm:max-w-5xl sm:rounded-3xl overflow-hidden bg-slate-950 border border-slate-800/80 shadow-2xl flex flex-col">
        {/* Clean Google Maps-inspired Viewer Header */}
        <header className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5 sm:py-3.5 bg-slate-900/95 border-b border-slate-800/90 text-white shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-400/30 flex items-center justify-center shrink-0">
              <Orbit className="w-5 h-5 text-blue-400" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm sm:text-base font-bold tracking-tight text-white truncate">
                  {location.shortName || location.name} — 360° View
                </h2>
                {spec && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 shrink-0">
                    <ShieldCheck className="w-3 h-3" />
                    Official Embed
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-300 truncate mt-0.5">
                {spec ? spec.sceneLabel : '360° panorama unavailable'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {spec && (
              <a
                href={spec.providerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition"
                title="Open original virtual tour in a new tab"
              >
                <span>Open Full Tour</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close 360° viewer"
              data-testid="close-360-view-btn"
              className="w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-100 border border-slate-700 flex items-center justify-center transition"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Main 360° Viewport */}
        <div className="relative flex-1 min-h-0 w-full bg-slate-950 overflow-hidden">
          {spec ? (
            <>
              <iframe
                key={`${spec.locationId}-${reloadNonce}`}
                src={spec.embedUrl}
                title={spec.title}
                allow="fullscreen; accelerometer; gyroscope"
                allowFullScreen
                referrerPolicy="no-referrer-when-downgrade"
                onLoad={() => setIframeState('loaded')}
                onError={() => setIframeState('error')}
                className="w-full h-full border-0 block bg-slate-950"
                data-testid="panorama-iframe"
              />

              {iframeState === 'loading' && (
                <div
                  className="absolute inset-0 bg-slate-950/85 backdrop-blur-xs flex flex-col items-center justify-center gap-3 p-6 text-center pointer-events-none"
                  data-testid="panorama-loading"
                >
                  <div className="w-10 h-10 rounded-full border-2 border-blue-400/30 border-t-blue-400 animate-spin" />
                  <div className="space-y-1">
                    <p className="text-sm font-semibold text-white">Loading interactive 360° tour…</p>
                    <p className="text-xs text-slate-400">{spec.attribution}</p>
                  </div>
                </div>
              )}

              {iframeState === 'error' && (
                <div
                  className="absolute inset-0 bg-slate-950/95 flex flex-col items-center justify-center p-6 text-center gap-4"
                  data-testid="panorama-error"
                >
                  <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
                    <AlertTriangle className="w-6 h-6 text-amber-400" />
                  </div>
                  <div className="max-w-md space-y-1.5">
                    <h3 className="text-base font-bold text-white">
                      360° Tour Could Not Load Inline
                    </h3>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      The external virtual tour host may be unreachable or blocked by browser privacy settings. Your map position and selected place remain preserved.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIframeState('loading');
                        setReloadNonce((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Embed</span>
                    </button>
                    <a
                      href={spec.providerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition"
                    >
                      <span>Open Original Tour</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              )}

            </>
          ) : (
            <div
              className="w-full h-full flex flex-col items-center justify-center p-6 text-center gap-3"
              data-testid="panorama-unavailable"
            >
              <Orbit className="w-10 h-10 text-slate-500" />
              <div className="max-w-md space-y-1">
                <h3 className="text-base font-bold text-white">360° Tour Not Yet Available</h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  No verified 360° panorama asset is mapped for {location.shortName || location.name} yet.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-full text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 transition"
              >
                Return to Map
              </button>
            </div>
          )}
        </div>

        {/* Unobstructed Bottom Attribution & Gesture Bar */}
        {spec && (
          <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 bg-slate-900/95 border-t border-slate-800/90 text-[11px] text-slate-300 shrink-0">
            <div className="inline-flex items-center gap-2.5 shrink-0">
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <Move className="w-3 h-3 text-blue-400 shrink-0" />
                <span>Drag or touch to rotate</span>
              </span>
              <span className="text-slate-600 hidden sm:inline">·</span>
              <span className="hidden sm:inline-flex items-center gap-1 whitespace-nowrap">
                <ZoomIn className="w-3 h-3 text-blue-400 shrink-0" />
                <span>Scroll or + / - to zoom</span>
              </span>
            </div>
            <span className="text-[10px] text-slate-400 truncate max-w-full">
              {spec.attribution}
            </span>
          </footer>
        )}
      </div>
    </div>
  );
};
