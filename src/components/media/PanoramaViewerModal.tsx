import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  X,
  Orbit,
  ExternalLink,
  AlertTriangle,
  RefreshCw,
  Move,
  ZoomIn,
  ShieldCheck,
  Globe,
} from 'lucide-react';
import { CampusLocation } from '../../types/location';
import {
  CampusPanoramaSpec,
  getPanoramaAvailabilityStatus,
  getVerifiedPanoramaForLocation,
  resolvePanoramaPermissionLabel,
} from '../../data/campusPanoramas';
import { EquirectangularPanoramaCanvas } from './EquirectangularPanoramaCanvas';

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
  const [selectedSceneId, setSelectedSceneId] = useState<string | undefined>(undefined);
  const [mediaState, setMediaState] = useState<'loading' | 'loaded' | 'error'>('loading');
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const isHistoryActiveRef = useRef<boolean>(false);
  const closedByPopStateRef = useRef<boolean>(false);

  const availability = location ? getPanoramaAvailabilityStatus(location.id) : null;
  const spec: CampusPanoramaSpec | null = location
    ? getVerifiedPanoramaForLocation(location.id, undefined, selectedSceneId)
    : null;
  const permissionBadge = spec ? resolvePanoramaPermissionLabel(spec) : null;

  // Reset per-open viewer state when opening, switching location, switching scene, or retrying
  useEffect(() => {
    if (!isOpen) {
      setSelectedSceneId(undefined);
      setMediaState('loading');
      setReloadNonce(0);
      return;
    }
    setMediaState('loading');
  }, [isOpen, location?.id, selectedSceneId, reloadNonce]);

  // Reset selectedSceneId cleanly when location ID changes
  useEffect(() => {
    setSelectedSceneId(undefined);
  }, [location?.id]);

  // Accessible focus management (focus Close on open; restore trigger focus on close)
  useEffect(() => {
    if (isOpen && typeof document !== 'undefined') {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const focusTimer = window.setTimeout(() => {
        closeButtonRef.current?.focus();
      }, 0);
      return () => {
        window.clearTimeout(focusTimer);
        if (previousFocusRef.current?.isConnected) {
          previousFocusRef.current.focus();
        }
        previousFocusRef.current = null;
      };
    }
  }, [isOpen]);

  // Escape key closes modal safely
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  // Browser / Android Back button closes modal without disturbing Router pathname or map state
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    isHistoryActiveRef.current = true;
    closedByPopStateRef.current = false;

    const currentState =
      window.history.state && typeof window.history.state === 'object'
        ? window.history.state
        : {};

    if (!currentState.lpuPanoramaModal) {
      window.history.pushState(
        { ...currentState, lpuPanoramaModal: true },
        '',
        window.location.href
      );
    }

    const handlePopState = () => {
      if (!isHistoryActiveRef.current) return;
      isHistoryActiveRef.current = false;
      closedByPopStateRef.current = true;
      onCloseRef.current();
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      isHistoryActiveRef.current = false;
      if (!closedByPopStateRef.current) {
        // Defer history.back slightly so React StrictMode remounts cleanly without phantom popstate
        window.setTimeout(() => {
          if (
            !isHistoryActiveRef.current &&
            window.history.state &&
            window.history.state.lpuPanoramaModal
          ) {
            window.history.back();
          }
        }, 0);
      }
    };
  }, [isOpen]);

  // Loading safety timeout for remote iframe / equirectangular media
  useEffect(() => {
    if (!isOpen || !spec || mediaState !== 'loading') return;
    const timeoutId = window.setTimeout(() => {
      setMediaState((current) => (current === 'loading' ? 'error' : current));
    }, 14000);
    return () => window.clearTimeout(timeoutId);
  }, [isOpen, spec, mediaState, reloadNonce]);

  const handleMediaLoad = useCallback(() => {
    setMediaState('loaded');
  }, []);

  const handleMediaError = useCallback(() => {
    setMediaState('error');
  }, []);

  if (!isOpen || !location) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 backdrop-blur-sm sm:p-4 md:p-6 animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={`360° Virtual Tour: ${location.shortName || location.name}`}
      data-testid="panorama-viewer-modal"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="relative w-full h-[100dvh] sm:h-[88vh] sm:max-w-5xl sm:rounded-3xl overflow-hidden bg-slate-950 border border-slate-800/80 shadow-2xl flex flex-col">
        {/* Clean Responsive Viewer Header */}
        <header className="flex items-center justify-between gap-2 px-3 py-2.5 sm:px-5 sm:py-3.5 pt-safe-top sm:pt-3.5 bg-slate-900/95 border-b border-slate-800/90 text-white shrink-0">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
            <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-blue-600/20 border border-blue-400/30 flex items-center justify-center shrink-0">
              <Orbit className="w-4 h-4 sm:w-5 sm:h-5 text-blue-400" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                <h2 className="text-xs sm:text-base font-bold tracking-tight text-white truncate max-w-full">
                  {location.shortName || location.name} — 360° View
                </h2>
                {permissionBadge && (
                  <span
                    data-testid="panorama-permission-badge"
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 border ${
                      permissionBadge.tone === 'emerald'
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-400/30'
                        : permissionBadge.tone === 'blue'
                        ? 'bg-blue-500/15 text-blue-300 border-blue-400/30'
                        : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                  >
                    {permissionBadge.isVerifiedPermission ? (
                      <ShieldCheck className="w-3 h-3" />
                    ) : (
                      <Globe className="w-3 h-3" />
                    )}
                    <span>{permissionBadge.label}</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-300 truncate mt-0.5">
                {spec
                  ? spec.sceneLabel
                  : availability?.message || '360° panorama unavailable'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {spec && spec.providerUrl && (
              <a
                href={spec.providerUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="open-full-tour-link"
                className="inline-flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] sm:text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition whitespace-nowrap"
                title="Open full virtual tour in a new tab"
              >
                <span className="sm:hidden">Full Tour</span>
                <span className="hidden sm:inline">Open Full Tour</span>
                <ExternalLink className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
              </a>
            )}
            <button
              ref={closeButtonRef}
              type="button"
              onClick={onClose}
              aria-label="Close 360° viewer"
              data-testid="close-360-view-btn"
              className="w-9 h-9 rounded-full bg-slate-800 hover:bg-slate-700 active:scale-95 text-slate-100 border border-slate-700 flex items-center justify-center transition focus:outline-none focus:ring-2 focus:ring-blue-400"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </header>

        {/* Optional Multi-Scene Selector Bar (shown only when a location has >1 verified scene) */}
        {spec && spec.scenes.length > 1 && (
          <div
            className="flex items-center gap-1.5 px-3 py-2 sm:px-5 bg-slate-900/90 border-b border-slate-800/80 overflow-x-auto no-scrollbar shrink-0"
            data-testid="panorama-scene-switcher"
          >
            {spec.scenes.map((scene) => {
              const isSelected = scene.sceneId === spec.activeScene.sceneId;
              return (
                <button
                  key={scene.sceneId}
                  type="button"
                  onClick={() => {
                    setSelectedSceneId(scene.sceneId);
                    setReloadNonce((n) => n + 1);
                  }}
                  className={`px-3 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition border ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-500'
                      : 'bg-slate-800/90 text-slate-300 border-slate-700 hover:bg-slate-700'
                  }`}
                >
                  {scene.sceneLabel}
                </button>
              );
            })}
          </div>
        )}

        {/* Main 360° Viewport */}
        <div className="relative flex-1 min-h-0 w-full bg-slate-950 overflow-hidden">
          {spec ? (
            <>
              {spec.renderType === 'iframe' ? (
                <iframe
                  key={`${spec.locationId}-${spec.activeScene.sceneId}-${reloadNonce}`}
                  src={spec.embedUrl}
                  title={spec.title}
                  allow="fullscreen; accelerometer; gyroscope"
                  allowFullScreen
                  referrerPolicy="no-referrer-when-downgrade"
                  onLoad={handleMediaLoad}
                  onError={handleMediaError}
                  className="w-full h-full border-0 block bg-slate-950"
                  data-testid="panorama-iframe"
                />
              ) : (
                <EquirectangularPanoramaCanvas
                  key={`${spec.locationId}-${spec.activeScene.sceneId}-${reloadNonce}`}
                  imageUrl={spec.embedUrl}
                  title={spec.title}
                  initialYaw={spec.activeScene.initialYaw}
                  initialPitch={spec.activeScene.initialPitch}
                  supportsDrag={spec.supportsDrag}
                  supportsZoom={spec.supportsZoom}
                  onLoad={handleMediaLoad}
                  onError={handleMediaError}
                />
              )}

              {mediaState === 'loading' && (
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

              {mediaState === 'error' && (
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
                        setMediaState('loading');
                        setReloadNonce((n) => n + 1);
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry</span>
                    </button>
                    {spec.providerUrl && (
                      <a
                        href={spec.providerUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 transition"
                      >
                        <span>Open Original Tour</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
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
                  {availability?.message ||
                    `No verified 360° panorama asset is mapped for ${location.shortName || location.name} yet.`}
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
          <footer className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2 sm:px-4 pb-safe-bottom sm:pb-2 bg-slate-900/95 border-t border-slate-800/90 text-[11px] text-slate-300 shrink-0">
            <div className="inline-flex items-center gap-2 sm:gap-2.5 shrink-0">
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
