import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  PhoneCall,
  Navigation,
  Share2,
  ShieldAlert,
  HeartPulse,
  Flame,
  HandHelping,
  MapPin,
  Loader2,
  AlertTriangle,
  MessageSquare,
  Copy,
  Check,
  Clock,
  ExternalLink,
} from 'lucide-react';
import {
  EmergencyCategory,
  EmergencyContact,
  EMERGENCY_CATEGORY_META,
  PRIMARY_EMERGENCY_CONTACT,
  VERIFIED_EMERGENCY_CONTACTS,
} from '../../types/emergency';
import { CampusLocation, Coordinates } from '../../types/location';
import { CAMPUS_LOCATIONS } from '../../data/locations';
import {
  buildEmergencyShareMessage,
  buildGoogleMapsLocationLink,
  buildSmsHref,
  formatTelHref,
  requestCurrentEmergencyLocation,
  shareEmergencyLocation,
} from '../../services/sosService';

interface EmergencyModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentCoords: Coordinates | null;
  onNavigateToHospital: (hospitalLocation: CampusLocation) => void;
}

const CATEGORY_ORDER: EmergencyCategory[] = ['medical', 'security', 'fire', 'anti_ragging'];

export const EmergencyModal: React.FC<EmergencyModalProps> = ({
  isOpen,
  onClose,
  currentCoords,
  onNavigateToHospital,
}) => {
  const [activeCategory, setActiveCategory] = useState<'all' | EmergencyCategory>('all');
  const [sharedPosition, setSharedPosition] = useState<{
    coords: Coordinates;
    accuracyMeters?: number;
  } | null>(null);
  const [gpsStatus, setGpsStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [shareNotice, setShareNotice] = useState<string | null>(null);
  const [selectedSmsContactId, setSelectedSmsContactId] = useState<string>(
    PRIMARY_EMERGENCY_CONTACT.id
  );
  const [copiedMessage, setCopiedMessage] = useState<boolean>(false);

  // Clear ephemeral GPS share state when modal closes so location isn't stored unnecessarily
  useEffect(() => {
    if (!isOpen) {
      setSharedPosition(null);
      setGpsStatus('idle');
      setGpsError(null);
      setShareNotice(null);
      setCopiedMessage(false);
    }
  }, [isOpen]);

  const uniHospital = useMemo(
    () => CAMPUS_LOCATIONS.find((l: CampusLocation) => l.id === 'unihospital') || null,
    []
  );

  const activeCallableContacts = useMemo(
    () =>
      VERIFIED_EMERGENCY_CONTACTS.filter(
        (c): c is EmergencyContact & { phone: string } =>
          Boolean(c.phone) && !c.verificationPending
      ),
    []
  );

  const selectedSmsContact = useMemo(
    () =>
      activeCallableContacts.find((c) => c.id === selectedSmsContactId) ||
      PRIMARY_EMERGENCY_CONTACT,
    [activeCallableContacts, selectedSmsContactId]
  );

  const visibleCategories = useMemo(
    () => (activeCategory === 'all' ? CATEGORY_ORDER : [activeCategory]),
    [activeCategory]
  );

  if (!isOpen) return null;

  const handleShareMyLocation = async () => {
    setGpsStatus('loading');
    setGpsError(null);
    setShareNotice(null);
    setCopiedMessage(false);

    try {
      const freshPos = await requestCurrentEmergencyLocation();
      const coords: Coordinates = {
        lat: freshPos.coords.latitude,
        lng: freshPos.coords.longitude,
      };
      setSharedPosition({
        coords,
        accuracyMeters: Math.round(freshPos.coords.accuracy),
      });
      setGpsStatus('ready');

      const shareOutcome = await shareEmergencyLocation(coords);
      if (shareOutcome.method === 'web_share') {
        setShareNotice(
          'System share sheet opened. Review and confirm sending in your chosen app.'
        );
      } else if (shareOutcome.method === 'cancelled') {
        setShareNotice(
          'Share canceled. Your GPS link is ready below if you wish to send via SMS.'
        );
      } else {
        setShareNotice(
          'GPS coordinates retrieved. Choose a contact below to open your SMS app or copy the message.'
        );
      }
    } catch (err: any) {
      // If user already had a live foreground GPS fix passed from App but one-shot timed out, surface clear error rather than guessing unconsented coords
      if (currentCoords && err?.status === 'timeout') {
        setSharedPosition({ coords: currentCoords });
        setGpsStatus('ready');
        setGpsError(
          'Fresh GPS fix timed out; using your active live GPS coordinates instead.'
        );
        return;
      }
      setSharedPosition(null);
      setGpsStatus('error');
      setGpsError(
        err?.message ||
          'Unable to retrieve your live GPS location. Please allow location access over HTTPS and try again.'
      );
    }
  };

  const handleCopyMessage = async (msg: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedMessage(true);
      setTimeout(() => setCopiedMessage(false), 2500);
    } catch {
      // Clipboard write unavailable
    }
  };

  const emergencyMessage = sharedPosition
    ? buildEmergencyShareMessage(sharedPosition.coords)
    : null;
  const googleMapsLink = sharedPosition
    ? buildGoogleMapsLocationLink(sharedPosition.coords)
    : null;
  const smsHref =
    emergencyMessage && selectedSmsContact?.phone
      ? buildSmsHref(selectedSmsContact.phone, emergencyMessage)
      : null;

  const renderCategoryIcon = (category: EmergencyCategory, sizeClass = 'w-4 h-4') => {
    if (category === 'medical') return <HeartPulse className={`${sizeClass} text-rose-600`} />;
    if (category === 'fire') return <Flame className={`${sizeClass} text-orange-600`} />;
    if (category === 'anti_ragging') {
      return <HandHelping className={`${sizeClass} text-purple-600`} />;
    }
    return <ShieldAlert className={`${sizeClass} text-blue-600`} />;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/75 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sos-emergency-heading"
    >
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]">
        {/* Red SOS Emergency Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 bg-red-600 text-white shadow-md flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center flex-shrink-0">
              <ShieldAlert className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0">
              <h2 id="sos-emergency-heading" className="text-base font-bold leading-tight">
                SOS Emergency Assistance
              </h2>
              <p className="text-xs text-red-100 truncate">
                Verified LPU Campus Helpline Directory
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close emergency panel"
            className="p-2 rounded-full text-white/90 hover:text-white hover:bg-white/15 transition-colors flex-shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
          {/* Primary Urgent Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <a
              href={formatTelHref(PRIMARY_EMERGENCY_CONTACT.phone!)}
              data-testid="sos-call-emergency"
              className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-red-600 hover:bg-red-700 active:scale-[0.98] text-white font-bold text-xs sm:text-sm shadow-sm transition-all"
            >
              <PhoneCall className="w-4 h-4 flex-shrink-0" />
              <span>Call Emergency ({PRIMARY_EMERGENCY_CONTACT.displayPhone})</span>
            </a>

            <button
              type="button"
              onClick={handleShareMyLocation}
              disabled={gpsStatus === 'loading'}
              data-testid="sos-share-location"
              className="flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-70 active:scale-[0.98] text-white font-bold text-xs sm:text-sm shadow-sm transition-all"
            >
              {gpsStatus === 'loading' ? (
                <Loader2 className="w-4 h-4 animate-spin flex-shrink-0" />
              ) : (
                <Share2 className="w-4 h-4 flex-shrink-0" />
              )}
              <span>
                {gpsStatus === 'loading' ? 'Getting GPS Location...' : 'Share My Location'}
              </span>
            </button>
          </div>

          {/* Secondary Quick Hospital Navigation */}
          {uniHospital && (
            <button
              type="button"
              onClick={() => {
                onNavigateToHospital(uniHospital);
                onClose();
              }}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 font-semibold text-xs transition-all active:scale-[0.99]"
            >
              <Navigation className="w-3.5 h-3.5 text-rose-600" />
              <span>Navigate to UniHospital on Campus Map</span>
            </button>
          )}

          {/* GPS Location & Share Fallback Panel */}
          {gpsStatus === 'loading' && (
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center gap-3 text-xs text-slate-700">
              <Loader2 className="w-4 h-4 text-red-600 animate-spin flex-shrink-0" />
              <span>
                Requesting browser GPS permission and high-accuracy coordinates...
              </span>
            </div>
          )}

          {gpsError && (
            <div
              role="alert"
              className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Location Notice</p>
                  <p className="text-amber-800 mt-0.5">{gpsError}</p>
                </div>
              </div>
              {gpsStatus === 'error' && (
                <button
                  type="button"
                  onClick={handleShareMyLocation}
                  className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[11px] transition"
                >
                  Retry GPS Location
                </button>
              )}
            </div>
          )}

          {gpsStatus === 'ready' && sharedPosition && emergencyMessage && googleMapsLink && (
            <div
              data-testid="sos-location-share-card"
              className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <MapPin className="w-4 h-4 text-emerald-700 flex-shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-emerald-950">
                      Live GPS Coordinates Ready
                    </p>
                    <p className="text-[11px] font-mono text-emerald-800 break-all">
                      {sharedPosition.coords.lat.toFixed(6)},{' '}
                      {sharedPosition.coords.lng.toFixed(6)}
                      {sharedPosition.accuracyMeters
                        ? ` (±${sharedPosition.accuracyMeters}m)`
                        : ''}
                    </p>
                  </div>
                </div>
                <a
                  href={googleMapsLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 underline flex-shrink-0"
                >
                  <span>Map</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              {shareNotice && (
                <p className="text-[11px] text-emerald-900 bg-white/80 rounded-lg px-2.5 py-1.5 border border-emerald-200/70">
                  {shareNotice}
                </p>
              )}

              <div className="bg-white rounded-xl p-2.5 border border-emerald-200 text-[11px] text-slate-700 leading-relaxed break-words">
                {emergencyMessage}
              </div>

              {/* Recipient Selector & SMS Fallback */}
              <div className="space-y-2">
                <label
                  htmlFor="sos-sms-recipient"
                  className="block text-[11px] font-bold text-slate-700"
                >
                  Choose Emergency Contact for SMS:
                </label>
                <select
                  id="sos-sms-recipient"
                  value={selectedSmsContact?.id || ''}
                  onChange={(e) => setSelectedSmsContactId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-red-500/30"
                >
                  {activeCallableContacts.map((contact) => (
                    <option key={contact.id} value={contact.id}>
                      {contact.name} — {contact.displayPhone}
                    </option>
                  ))}
                </select>

                <div className="flex flex-wrap gap-2 pt-0.5">
                  {smsHref && (
                    <a
                      href={smsHref}
                      data-testid="sos-sms-fallback"
                      onClick={() =>
                        setShareNotice(
                          `Opened SMS draft for ${selectedSmsContact.name} (${selectedSmsContact.displayPhone}). Tap Send in your messaging app to deliver.`
                        )
                      }
                      className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs shadow-sm transition"
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Send SMS to {selectedSmsContact.displayPhone}</span>
                    </a>
                  )}

                  {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await shareEmergencyLocation(sharedPosition.coords);
                        if (res.method === 'web_share') {
                          setShareNotice(
                            'System share sheet opened. Review and confirm sending in your chosen app.'
                          );
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-900 text-white font-semibold text-xs transition"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Share Sheet</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => handleCopyMessage(emergencyMessage)}
                    className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-semibold text-xs transition"
                  >
                    {copiedMessage ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Category Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
            <button
              type="button"
              onClick={() => setActiveCategory('all')}
              className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition ${
                activeCategory === 'all'
                  ? 'bg-slate-900 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              All ({VERIFIED_EMERGENCY_CONTACTS.filter((c) => !c.verificationPending).length})
            </button>
            {CATEGORY_ORDER.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition ${
                  activeCategory === cat
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {EMERGENCY_CATEGORY_META[cat].shortLabel}
              </button>
            ))}
          </div>

          {/* Categorized Emergency Directory */}
          <div className="space-y-4">
            {visibleCategories.map((category) => {
              const items = VERIFIED_EMERGENCY_CONTACTS.filter((c) => c.category === category);
              const meta = EMERGENCY_CATEGORY_META[category];

              return (
                <section key={category} aria-label={meta.label} className="space-y-2">
                  <div className="flex items-center gap-2">
                    {renderCategoryIcon(category, 'w-4 h-4')}
                    <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                      {meta.label}
                    </h3>
                  </div>

                  <div className="space-y-2">
                    {items.map((c) => {
                      if (c.verificationPending || !c.phone) {
                        return (
                          <div
                            key={c.id}
                            className="flex items-center justify-between p-3 bg-amber-50/60 border border-dashed border-amber-300 rounded-2xl"
                          >
                            <div className="min-w-0 mr-2">
                              <div className="text-xs font-semibold text-amber-950">
                                {c.name}
                              </div>
                              <div className="text-[11px] text-amber-800 mt-0.5">
                                {c.note || c.role}
                              </div>
                            </div>
                            <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 text-[10px] font-bold uppercase tracking-wide flex-shrink-0">
                              Pending Verification
                            </span>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={c.id}
                          className={`flex items-center justify-between gap-2.5 p-3 rounded-2xl border transition-colors ${
                            c.isPrimaryEmergency
                              ? 'bg-red-50/70 border-red-200'
                              : 'bg-slate-50 hover:bg-slate-100/80 border-slate-200'
                          }`}
                        >
                          <div className="flex items-start gap-2.5 min-w-0">
                            <div className="w-8 h-8 rounded-xl bg-white border border-slate-200 flex items-center justify-center flex-shrink-0 mt-0.5 shadow-sm">
                              {renderCategoryIcon(c.category)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-xs font-bold text-slate-900">
                                  {c.name}
                                </span>
                                {c.is24x7 && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-red-100 text-red-700 text-[10px] font-extrabold tracking-tight">
                                    <Clock className="w-2.5 h-2.5" />
                                    24×7
                                  </span>
                                )}
                              </div>
                              <a
                                href={formatTelHref(c.phone)}
                                className="inline-block text-[11px] font-mono font-semibold text-red-700 hover:text-red-800 hover:underline mt-0.5"
                              >
                                {c.displayPhone}
                              </a>
                            </div>
                          </div>

                          <a
                            href={formatTelHref(c.phone)}
                            aria-label={`Call ${c.name} at ${c.displayPhone}`}
                            className="inline-flex items-center gap-1.5 py-2 px-3 rounded-xl bg-red-600 hover:bg-red-700 active:scale-95 text-white text-xs font-bold shadow-sm transition-all flex-shrink-0"
                          >
                            <PhoneCall className="w-3.5 h-3.5" />
                            <span>Call</span>
                          </a>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>

          {/* Safety Disclaimer */}
          <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-[11px] text-slate-600 leading-relaxed">
            <strong>Notice:</strong> Clicking a helpline opens your device dialer or SMS app
            directly. GPS coordinates are requested only when you tap{' '}
            <strong>Share My Location</strong> and are never sent automatically without your
            confirmation. For national civil emergencies, dial <strong>112</strong>.
          </div>
        </div>
      </div>
    </div>
  );
};
