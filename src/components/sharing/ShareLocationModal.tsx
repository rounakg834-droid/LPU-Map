import React, { useState, useEffect } from 'react';
import {
  X,
  Share2,
  Clock,
  Radio,
  MapPin,
  Copy,
  Check,
  AlertTriangle,
  StopCircle,
  ExternalLink,
  ShieldCheck,
  Smartphone,
  RefreshCw,
  Crosshair,
} from 'lucide-react';
import { ShareDurationMinutes, LiveLocationShare } from '../../types/locationSharing';
import { GeolocationStatus } from '../../types/navigation';
import { locationSharingService } from '../../services/locationSharingService';

interface ShareLocationModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentCoords: {
    lat: number;
    lng: number;
    accuracy: number;
    heading?: number | null;
    speed?: number | null;
  } | null;
  gpsStatus: GeolocationStatus;
  gpsError: string | null;
  gpsWarning?: string | null;
  onRequestGps: () => void;
  onShareStarted: (share: LiveLocationShare) => void;
  onShareStopped: () => void;
  activeShare: LiveLocationShare | null;
}

export const ShareLocationModal: React.FC<ShareLocationModalProps> = ({
  isOpen,
  onClose,
  currentCoords,
  gpsStatus,
  gpsError,
  gpsWarning,
  onRequestGps,
  onShareStarted,
  onShareStopped,
  activeShare,
}) => {
  const [durationMinutes, setDurationMinutes] = useState<ShareDurationMinutes>(60);
  const [isLive, setIsLive] = useState<boolean>(true);
  const [note, setNote] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [copiedMessage, setCopiedMessage] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const capability = locationSharingService.getShareCapability();

  useEffect(() => {
    if (isOpen && !activeShare && !currentCoords && gpsStatus === 'idle') {
      onRequestGps();
    }
  }, [isOpen, activeShare, currentCoords, gpsStatus, onRequestGps]);

  useEffect(() => {
    if (!isOpen) {
      setError(null);
      setStatusNotice(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (copied) {
      const timer = setTimeout(() => setCopied(false), 2500);
      return () => clearTimeout(timer);
    }
  }, [copied]);

  useEffect(() => {
    if (copiedMessage) {
      const timer = setTimeout(() => setCopiedMessage(false), 2500);
      return () => clearTimeout(timer);
    }
  }, [copiedMessage]);

  if (!isOpen) return null;

  const handleSelectMode = (liveMode: boolean) => {
    setIsLive(liveMode);
    setError(null);
    setStatusNotice(null);
    if (!currentCoords || liveMode) {
      if (gpsStatus !== 'granted' && gpsStatus !== 'requesting') {
        onRequestGps();
      }
    }
  };

  const handleStartShare = async () => {
    setError(null);
    setStatusNotice(null);

    if (!currentCoords) {
      onRequestGps();
      setError(
        gpsError ||
          'GPS coordinates have not been captured yet. Allow location access in your browser and tap Retry GPS.'
      );
      return;
    }

    if (isLive && !capability.canLiveShareCrossDevice) {
      setError(capability.reason || 'Live GPS backend is not configured.');
      return;
    }

    try {
      setIsSubmitting(true);
      const share = await locationSharingService.createShare(
        {
          durationMinutes,
          isLive,
          note,
        },
        currentCoords
      );
      onShareStarted(share);

      const waResult = locationSharingService.openWhatsAppShare(share);
      if (waResult.opened) {
        setStatusNotice('WhatsApp opened with your tracking link.');
      } else {
        setStatusNotice(
          'Link created. Your browser blocked automatic popup opening — tap "Share on WhatsApp" below or use Other Apps / Copy.'
        );
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to generate location share link. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStopShare = async () => {
    if (!activeShare) return;
    try {
      setIsSubmitting(true);
      setError(null);
      await locationSharingService.revokeShare(activeShare.token);
      setStatusNotice('Location sharing stopped.');
      onShareStopped();
    } catch (err: any) {
      setError(err?.message || 'Failed to stop sharing.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCopyText = async (text: string, isFullMessage = false) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        if (isFullMessage) {
          setCopiedMessage(true);
          setStatusNotice('WhatsApp message and link copied to clipboard.');
        } else {
          setCopied(true);
          setStatusNotice('Share link copied to clipboard.');
        }
      } else {
        setError('Clipboard API is unavailable in this browser. Copy the link manually from the box above.');
      }
    } catch {
      setError('Could not copy to clipboard. Copy the link manually from the box above.');
    }
  };

  const handleNativeShare = async (share: LiveLocationShare) => {
    const link = locationSharingService.getShareUrl(share);
    const message = locationSharingService.generateWhatsAppMessage(share);
    if (navigator.share) {
      try {
        await navigator.share({
          title: share.isLive ? 'My Live Campus Location' : 'My Campus Location Pin',
          text: message,
          url: link,
        });
        setStatusNotice('Shared via device share menu.');
      } catch (err: any) {
        if (err?.name !== 'AbortError') {
          await handleCopyText(message, true);
        }
      }
    } else {
      await handleCopyText(message, true);
    }
  };

  const activeShareUrl = activeShare ? locationSharingService.getShareUrl(activeShare) : '';
  const activeWhatsAppUrl = activeShare ? locationSharingService.generateWhatsAppShareUrl(activeShare) : '';
  const activeMessage = activeShare ? locationSharingService.generateWhatsAppMessage(activeShare) : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-location-title"
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92dvh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100 bg-slate-50/50">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shadow-sm">
              <Share2 className="w-5 h-5" />
            </div>
            <div>
              <h2 id="share-location-title" className="text-base font-bold text-slate-800">
                Share Campus Location
              </h2>
              <p className="text-xs text-slate-500">Share via WhatsApp link or One-Time Pin</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share location modal"
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 p-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-xs"
            >
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <div className="flex-1 space-y-1.5">
                <p>{error}</p>
                {!currentCoords && (
                  <button
                    type="button"
                    onClick={onRequestGps}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-600 text-white font-semibold text-[11px] hover:bg-red-700 transition"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry GPS
                  </button>
                )}
              </div>
            </div>
          )}

          {statusNotice && !error && (
            <div
              role="status"
              className="flex items-start gap-2 p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs"
            >
              <Check className="w-4 h-4 flex-shrink-0 mt-0.5 text-emerald-600" />
              <span>{statusNotice}</span>
            </div>
          )}

          {/* Active Share State */}
          {activeShare ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="relative flex h-3 w-3">
                      {activeShare.isLive && (
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                      )}
                      <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
                    </span>
                    <span className="text-xs font-bold uppercase tracking-wider text-emerald-800">
                      {activeShare.isLive ? 'Live GPS Sharing Active' : 'One-Time Pin Ready'}
                    </span>
                  </div>
                  <span className="text-xs font-medium text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                    {activeShare.isLive ? 'Live Moving' : 'Fixed Pin'}
                  </span>
                </div>

                <div className="text-xs text-slate-600 space-y-1">
                  {activeShare.coords && (
                    <p className="font-mono text-[11px] text-slate-700">
                      {activeShare.coords.lat.toFixed(6)}, {activeShare.coords.lng.toFixed(6)} (±
                      {Math.round(activeShare.coords.accuracy)}m)
                    </p>
                  )}
                  <p>
                    Expires at:{' '}
                    <span className="font-semibold text-slate-800">
                      {new Date(activeShare.expiresAt).toLocaleTimeString('en-IN', {
                        timeZone: 'Asia/Kolkata',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}{' '}
                      IST
                    </span>
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {activeShare.isLive
                      ? 'Recipients opening this link see your live updates until stopped or expired.'
                      : 'Recipients opening this link see this exact pinned location only.'}
                  </p>
                </div>

                {/* Share Link Field */}
                <div className="flex items-center gap-2 p-2 bg-white rounded-xl border border-emerald-200">
                  <input
                    type="text"
                    readOnly
                    value={activeShareUrl}
                    aria-label="Generated share link"
                    className="flex-1 text-xs font-mono text-slate-600 bg-transparent outline-none truncate"
                  />
                  <button
                    type="button"
                    onClick={() => handleCopyText(activeShareUrl, false)}
                    className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
                    title="Copy Link"
                    aria-label="Copy share link"
                  >
                    {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>

                {/* Action Buttons */}
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <a
                    href={activeWhatsAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="share-whatsapp-link"
                    onClick={() => setStatusNotice('Opening WhatsApp with your location link...')}
                    className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs shadow-sm transition-all"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Share on WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => handleNativeShare(activeShare)}
                    className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-semibold text-xs shadow-sm transition-all"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    Other Apps
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyText(activeMessage, true)}
                  className="w-full py-2 px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-semibold text-xs flex items-center justify-center gap-1.5 transition"
                >
                  {copiedMessage ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedMessage ? 'Copied Full WhatsApp Message' : 'Copy Full WhatsApp Message'}
                </button>
              </div>

              {/* Stop Button */}
              <button
                type="button"
                onClick={handleStopShare}
                disabled={isSubmitting}
                data-testid="stop-location-share"
                className="w-full flex items-center justify-center gap-2 py-3 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 font-semibold text-xs border border-rose-200 transition-colors"
              >
                <StopCircle className="w-4 h-4" />
                {activeShare.isLive ? 'Stop Sharing Live Location' : 'Clear Active Pin Session'}
              </button>
            </div>
          ) : (
            /* Create Share Form */
            <div className="space-y-4">
              {/* Type Toggle: Live vs Pin */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => handleSelectMode(true)}
                  className={`flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold transition-all ${
                    isLive ? 'bg-white text-emerald-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Radio className="w-3.5 h-3.5" />
                  Live GPS (Moving)
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectMode(false)}
                  className={`flex items-center justify-center gap-2 py-2 rounded-lg text-xs font-bold transition-all ${
                    !isLive ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <MapPin className="w-3.5 h-3.5" />
                  One-Time Pin
                </button>
              </div>

              {/* Live GPS Capture Status */}
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                    <Crosshair className="w-3.5 h-3.5 text-blue-600" />
                    <span>
                      {currentCoords
                        ? 'GPS Location Captured'
                        : gpsStatus === 'requesting'
                        ? 'Acquiring GPS Location...'
                        : 'GPS Permission Required'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onRequestGps}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 font-semibold text-[11px] transition"
                  >
                    <RefreshCw className={`w-3 h-3 ${gpsStatus === 'requesting' ? 'animate-spin' : ''}`} />
                    {currentCoords ? 'Refresh GPS' : 'Enable GPS'}
                  </button>
                </div>

                {currentCoords ? (
                  <p className="font-mono text-[11px] text-emerald-700" data-testid="share-gps-ready">
                    {currentCoords.lat.toFixed(6)}, {currentCoords.lng.toFixed(6)} (±
                    {Math.round(currentCoords.accuracy)}m)
                  </p>
                ) : gpsError ? (
                  <p className="text-[11px] text-red-600">{gpsError}</p>
                ) : (
                  <p className="text-[11px] text-slate-500">
                    Browser location permission is needed to capture your exact coordinates.
                  </p>
                )}

                {gpsWarning && <p className="text-[11px] text-amber-700">{gpsWarning}</p>}
              </div>

              {/* Honest Backend Capability Warning for Static Builds */}
              {isLive && !capability.canLiveShareCrossDevice && (
                <div
                  role="alert"
                  className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-[11px] space-y-2"
                >
                  <p className="font-bold">Cross-Device Live GPS Backend Unavailable</p>
                  <p className="leading-snug">
                    This static build has no configured Firestore or live share backend (`VITE_FIREBASE_*` or
                    `VITE_BACKEND_API_URL`), so continuous live updates cannot sync between separate devices.
                  </p>
                  <button
                    type="button"
                    onClick={() => handleSelectMode(false)}
                    className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[11px] transition"
                  >
                    Switch to One-Time Pin
                  </button>
                </div>
              )}

              {/* Duration Options */}
              <div className="space-y-2">
                <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-slate-500" />
                  Auto-Expiry Duration
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { val: 15, label: '15 Minutes', sub: 'Quick meetup' },
                    { val: 60, label: '1 Hour', sub: 'Class/Lunch' },
                    { val: 480, label: '8 Hours', sub: 'Full day' },
                  ].map((dur) => (
                    <button
                      key={dur.val}
                      type="button"
                      onClick={() => setDurationMinutes(dur.val as ShareDurationMinutes)}
                      className={`p-2.5 rounded-xl border text-center transition-all ${
                        durationMinutes === dur.val
                          ? 'border-emerald-500 bg-emerald-50/70 text-emerald-800 ring-2 ring-emerald-500/20'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <div className="text-xs font-bold">{dur.label}</div>
                      <div className="text-[10px] text-slate-500">{dur.sub}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Optional Note */}
              <div className="space-y-1.5">
                <label className="text-xs font-bold text-slate-700">
                  Meeting Note <span className="text-[10px] font-normal text-slate-400">(Optional)</span>
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. Waiting at UniMall Cafe ground floor"
                  className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-transparent text-slate-800"
                />
              </div>

              {/* Honest Privacy Notice (no false encryption claims) */}
              <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-xl space-y-1 text-[11px] text-blue-900">
                <div className="flex items-center gap-1.5 font-bold text-blue-800">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Link Access & Expiry Control
                </div>
                <p className="text-blue-700 leading-relaxed">
                  Anyone with this unguessable link can view the shared coordinates until the selected expiry time or
                  until you tap Stop Sharing.
                </p>
              </div>

              {/* Background GPS Limitation Honesty Note */}
              {isLive && (
                <div className="p-2.5 bg-amber-50/70 border border-amber-200 rounded-xl flex items-start gap-2 text-[10px] text-amber-900 leading-snug">
                  <Smartphone className="w-3.5 h-3.5 text-amber-600 flex-shrink-0 mt-0.5" />
                  <p>
                    <strong>Browser Notice:</strong> Mobile browsers pause continuous GPS updates when the screen
                    locks or the tab is backgrounded.
                  </p>
                </div>
              )}

              {/* Generate & Open WhatsApp Button */}
              <button
                type="button"
                onClick={handleStartShare}
                disabled={isSubmitting}
                data-testid="generate-whatsapp-share"
                className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md shadow-emerald-600/20 disabled:opacity-60 transition-all flex items-center justify-center gap-2"
              >
                <Share2 className="w-4 h-4" />
                {isSubmitting ? 'Generating Share Link...' : 'Generate WhatsApp Share Link'}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
