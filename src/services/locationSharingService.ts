/**
 * Live Location Sharing & One-Time Pin Sharing Service
 *
 * Sync Modes:
 *   1. Cloud Firestore (when VITE_FIREBASE_* is configured)
 *   2. Shared Campus Backend API + SSE (/api/shares, /api/events/stream via Vite dev or VITE_BACKEND_API_URL)
 *   3. Portable Static One-Time Pin URL (?pin=lat,lng&exp=...) when no backend is configured
 *
 * Live GPS NEVER silently falls back to localStorage-only storage because localStorage
 * cannot synchronize coordinates across separate devices or browsers.
 */

import {
  LiveLocationShare,
  LiveLocationCoords,
  CreateLocationShareInput,
  ShareDurationMinutes,
} from '../types/locationSharing';
import { db, isFirebaseConfigured } from '../config/firebase';
import { doc, setDoc, updateDoc, onSnapshot, Unsubscribe } from 'firebase/firestore';
import { authService } from './authService';
import { shouldAttemptApiSync, getApiUrl } from './apiConfig';

const LOCATION_SHARES_COLLECTION = 'location_shares';
const ACTIVE_SHARE_STORAGE_KEY = 'lpu_active_my_location_share';
const SYNC_CHANNEL_NAME = 'lpu_location_sharing_sync';

export interface ShareCapabilityInfo {
  canLiveShareCrossDevice: boolean;
  backendKind: 'firebase' | 'api' | 'none';
  reason?: string;
}

export interface WhatsAppOpenResult {
  opened: boolean;
  url: string;
  message: string;
}

function isValidCoordinatePair(lat: number, lng: number): boolean {
  return (
    typeof lat === 'number' &&
    Number.isFinite(lat) &&
    lat >= -90 &&
    lat <= 90 &&
    typeof lng === 'number' &&
    Number.isFinite(lng) &&
    lng >= -180 &&
    lng <= 180
  );
}

export function buildAppBaseUrl(): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://rounakg834-droid.github.io';
  const rawBase = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || '/LPU-Map/';
  const normalizedBase = rawBase.startsWith('/') ? rawBase : `/${rawBase}`;
  const cleanBase = normalizedBase.endsWith('/') ? normalizedBase : `${normalizedBase}/`;
  return new URL(cleanBase, origin).toString();
}

export function parseStaticPinFromSearch(search: string): LiveLocationShare | null {
  try {
    const params = new URLSearchParams(search);
    const pinRaw = params.get('pin');
    if (!pinRaw) return null;
    const parts = pinRaw.split(',').map((s) => Number(s.trim()));
    if (parts.length !== 2 || !isValidCoordinatePair(parts[0], parts[1])) {
      return null;
    }

    const expMs = Number(params.get('exp'));
    if (!Number.isFinite(expMs)) return null;

    const accRaw = Number(params.get('acc'));
    const accuracy = Number.isFinite(accRaw) && accRaw >= 0 ? accRaw : 25;
    const createdAt = params.get('created') || new Date(Math.min(Date.now(), expMs)).toISOString();
    const isExpired = expMs <= Date.now();
    const creatorDisplayName = (params.get('name') || 'Campus Friend').slice(0, 40);
    const note = params.get('note')?.slice(0, 60) || undefined;
    const durParam = Number(params.get('dur'));
    const durationMinutes: ShareDurationMinutes =
      durParam === 15 || durParam === 60 || durParam === 480 ? durParam : 60;

    return {
      token: `pin_${expMs}_${parts[0].toFixed(5)}_${parts[1].toFixed(5)}`,
      creatorId: 'static_pin',
      creatorDisplayName,
      durationMinutes,
      isLive: false,
      coords: isExpired
        ? null
        : {
            lat: parts[0],
            lng: parts[1],
            accuracy,
            heading: null,
            speed: null,
            updatedAt: createdAt,
          },
      createdAt,
      expiresAt: new Date(expMs).toISOString(),
      revoked: isExpired,
      note,
      backendMode: 'static_pin',
    };
  } catch {
    return null;
  }
}

class LocationSharingService {
  private syncChannel: BroadcastChannel | null = null;
  private lastUpdateTimestamp = 0;
  private lastLat = 0;
  private lastLng = 0;

  constructor() {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        this.syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      } catch (e) {
        console.warn('BroadcastChannel not available for location sharing:', e);
      }
    }
  }

  public getShareCapability(): ShareCapabilityInfo {
    if (isFirebaseConfigured && db) {
      return { canLiveShareCrossDevice: true, backendKind: 'firebase' };
    }
    if (shouldAttemptApiSync()) {
      return { canLiveShareCrossDevice: true, backendKind: 'api' };
    }
    return {
      canLiveShareCrossDevice: false,
      backendKind: 'none',
      reason:
        'Cross-device Live GPS requires a connected realtime backend (Firebase Firestore or VITE_BACKEND_API_URL). Use One-Time Pin for static links or configure the live sync backend.',
    };
  }

  private generateSecureToken(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const randomBytes = new Uint8Array(24);
    if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
      window.crypto.getRandomValues(randomBytes);
    } else {
      for (let i = 0; i < 24; i++) randomBytes[i] = Math.floor(Math.random() * 256);
    }
    let result = 'lpu_loc_';
    for (let i = 0; i < 24; i++) {
      result += chars.charAt(randomBytes[i] % chars.length);
    }
    return result;
  }

  private persistLocalActiveShare(share: LiveLocationShare | null) {
    try {
      if (!share) {
        localStorage.removeItem(ACTIVE_SHARE_STORAGE_KEY);
      } else {
        localStorage.setItem(ACTIVE_SHARE_STORAGE_KEY, JSON.stringify(share));
      }
    } catch (e) {
      console.warn('Failed to persist active share state:', e);
    }
  }

  /**
   * Starts a Live GPS session or captures a fixed One-Time Pin share.
   */
  async createShare(
    input: CreateLocationShareInput,
    coords: { lat: number; lng: number; accuracy: number; heading?: number | null; speed?: number | null }
  ): Promise<LiveLocationShare> {
    if (!coords || !isValidCoordinatePair(coords.lat, coords.lng)) {
      throw new Error('Valid GPS coordinates are required before creating a share link.');
    }

    const capability = this.getShareCapability();
    if (input.isLive && !capability.canLiveShareCrossDevice) {
      throw new Error(capability.reason || 'Live GPS backend is not configured.');
    }

    const student = authService.getCurrentUser() || {
      uid: `std_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
      displayName: input.creatorDisplayName?.trim() || 'LPU Student',
    };

    const now = new Date();
    const expiresAt = new Date(now.getTime() + input.durationMinutes * 60 * 1000);
    const fixedCoords: LiveLocationCoords = {
      lat: Number(coords.lat),
      lng: Number(coords.lng),
      accuracy: Number.isFinite(Number(coords.accuracy)) ? Number(coords.accuracy) : 25,
      heading: typeof coords.heading === 'number' ? coords.heading : null,
      speed: typeof coords.speed === 'number' ? coords.speed : null,
      updatedAt: now.toISOString(),
    };

    // Static hosting fallback strictly for fixed One-Time Pin (never Live GPS)
    if (!input.isLive && !capability.canLiveShareCrossDevice) {
      const staticShare: LiveLocationShare = {
        token: this.generateSecureToken(),
        creatorId: student.uid,
        creatorDisplayName: student.displayName || 'LPU Student',
        durationMinutes: input.durationMinutes,
        isLive: false,
        coords: fixedCoords,
        createdAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
        revoked: false,
        note: input.note?.trim() || undefined,
        backendMode: 'static_pin',
      };
      this.persistLocalActiveShare(staticShare);
      return staticShare;
    }

    let creatorUid = student.uid;
    if (isFirebaseConfigured && db) {
      try {
        const fbUid = await authService.ensureAnonymousSession();
        if (fbUid) creatorUid = fbUid;
      } catch (err) {
        if (!shouldAttemptApiSync()) {
          throw new Error('Could not initialize Firebase authentication session for location sharing.');
        }
      }
    }

    const token = this.generateSecureToken();
    const share: LiveLocationShare = {
      token,
      creatorId: creatorUid,
      creatorDisplayName: student.displayName || 'LPU Student',
      durationMinutes: input.durationMinutes,
      isLive: input.isLive,
      coords: fixedCoords,
      createdAt: now.toISOString(),
      expiresAt: expiresAt.toISOString(),
      revoked: false,
      note: input.note?.trim() || undefined,
      backendMode: capability.backendKind === 'firebase' ? 'firebase' : 'api',
    };

    let persistedRemotely = false;
    let lastBackendError: Error | null = null;

    if (shouldAttemptApiSync()) {
      try {
        const response = await fetch(getApiUrl('/api/shares'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ share }),
        });
        if (!response.ok) {
          const errPayload = await response.json().catch(() => null);
          throw new Error(errPayload?.error || `Share server returned HTTP ${response.status}`);
        }
        persistedRemotely = true;
      } catch (err: any) {
        lastBackendError = err instanceof Error ? err : new Error('Failed to reach campus location server');
      }
    }

    if (isFirebaseConfigured && db) {
      try {
        const shareRef = doc(db, LOCATION_SHARES_COLLECTION, token);
        await setDoc(shareRef, share);
        persistedRemotely = true;
      } catch (err: any) {
        lastBackendError = err instanceof Error ? err : new Error('Failed to write location share to Firestore');
      }
    }

    if (!persistedRemotely) {
      if (input.isLive) {
        throw lastBackendError || new Error('Network error: Unable to register Live GPS session on server.');
      }
      // If backend temporarily failed for a fixed One-Time Pin, still allow self-contained static pin URL
      share.backendMode = 'static_pin';
    }

    this.persistLocalActiveShare(share);
    if (this.syncChannel && share.backendMode !== 'static_pin') {
      this.syncChannel.postMessage({ type: 'NEW_SHARE', share });
    }

    this.lastUpdateTimestamp = Date.now();
    this.lastLat = coords.lat;
    this.lastLng = coords.lng;

    return share;
  }

  /**
   * Updates coordinates of an active Live GPS broadcast (never mutates One-Time Pins).
   */
  async updateShareCoords(
    token: string,
    coords: { lat: number; lng: number; accuracy: number; heading?: number | null; speed?: number | null }
  ): Promise<void> {
    const active = this.getActiveBroadcast();
    if (!active || active.token !== token || active.revoked || !active.isLive) return;
    if (!isValidCoordinatePair(coords.lat, coords.lng)) return;

    if (new Date(active.expiresAt).getTime() <= Date.now()) {
      await this.revokeShare(token);
      return;
    }

    const now = Date.now();
    const elapsedMs = now - this.lastUpdateTimestamp;
    const dLat = Math.abs(coords.lat - this.lastLat);
    const dLng = Math.abs(coords.lng - this.lastLng);
    const movedSignificantly = dLat > 0.000025 || dLng > 0.000025; // ~2.5 meters

    if (elapsedMs < 2500 && !movedSignificantly) {
      return;
    }

    this.lastUpdateTimestamp = now;
    this.lastLat = coords.lat;
    this.lastLng = coords.lng;

    const updatedCoords: LiveLocationCoords = {
      lat: Number(coords.lat),
      lng: Number(coords.lng),
      accuracy: Number.isFinite(Number(coords.accuracy)) ? Number(coords.accuracy) : 25,
      heading: typeof coords.heading === 'number' ? coords.heading : null,
      speed: typeof coords.speed === 'number' ? coords.speed : null,
      updatedAt: new Date().toISOString(),
    };

    active.coords = updatedCoords;
    this.persistLocalActiveShare(active);

    if (this.syncChannel) {
      this.syncChannel.postMessage({ type: 'COORDS_UPDATE', token, coords: updatedCoords });
    }

    if (shouldAttemptApiSync()) {
      try {
        const res = await fetch(getApiUrl('/api/shares/coords'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, coords: updatedCoords }),
        });
        if (res.status === 410 || res.status === 404) {
          this.persistLocalActiveShare(null);
          return;
        }
      } catch (err) {
        console.warn('Coordinate sync network retry pending:', err);
      }
    }

    if (isFirebaseConfigured && db) {
      try {
        const shareRef = doc(db, LOCATION_SHARES_COLLECTION, token);
        await updateDoc(shareRef, { coords: updatedCoords });
      } catch (err) {
        console.warn('Failed to update coords in Firestore:', err);
      }
    }
  }

  /**
   * Stops/revokes an active share session and clears coordinates remotely.
   */
  async revokeShare(token: string): Promise<void> {
    const active = this.getActiveBroadcast();
    if (active && active.token === token) {
      this.persistLocalActiveShare(null);
    }

    if (this.syncChannel) {
      this.syncChannel.postMessage({ type: 'REVOKE_SHARE', token });
    }

    if (shouldAttemptApiSync()) {
      try {
        await fetch(getApiUrl('/api/shares/revoke'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token }),
        });
      } catch (err) {
        console.warn('Failed to notify share server of stop:', err);
      }
    }

    if (isFirebaseConfigured && db) {
      try {
        const shareRef = doc(db, LOCATION_SHARES_COLLECTION, token);
        await updateDoc(shareRef, { revoked: true, coords: null });
      } catch (err) {
        console.warn('Failed to revoke share in Firestore:', err);
      }
    }
  }

  getActiveBroadcast(): LiveLocationShare | null {
    try {
      const raw = localStorage.getItem(ACTIVE_SHARE_STORAGE_KEY);
      if (!raw) return null;
      const share: LiveLocationShare = JSON.parse(raw);
      if (share.revoked || new Date(share.expiresAt).getTime() <= Date.now()) {
        localStorage.removeItem(ACTIVE_SHARE_STORAGE_KEY);
        return null;
      }
      return share;
    } catch {
      return null;
    }
  }

  /**
   * Subscribes to a friend's shared location token across Firestore, SSE + polling, and BroadcastChannel.
   */
  subscribeToFriendShare(
    token: string,
    onUpdate: (share: LiveLocationShare | null) => void,
    onError: (errorMsg: string) => void
  ): () => void {
    let isCancelled = false;
    let firestoreUnsub: Unsubscribe | null = null;
    let eventSource: EventSource | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let currentShare: LiveLocationShare | null = null;

    const handleShareData = (data: LiveLocationShare | null) => {
      if (isCancelled) return;
      if (!data) {
        currentShare = null;
        onUpdate(null);
        return;
      }
      const expired = new Date(data.expiresAt).getTime() <= Date.now() || data.revoked;
      if (expired) {
        currentShare = { ...data, revoked: true, coords: null };
        onUpdate(currentShare);
        return;
      }
      currentShare = data;
      onUpdate(data);
    };

    const capability = this.getShareCapability();
    if (!capability.canLiveShareCrossDevice) {
      onError(
        'Live tracking backend is unavailable on this host, so cross-device share tokens cannot be fetched.'
      );
      onUpdate(null);
      return () => {};
    }

    const fetchLatestFromApi = async () => {
      if (!shouldAttemptApiSync() || isCancelled) return;
      try {
        const res = await fetch(getApiUrl(`/api/shares?token=${encodeURIComponent(token)}`));
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        if (isCancelled) return;
        if (data?.success) {
          handleShareData(data.share || null);
        }
      } catch {
        if (!currentShare && !isCancelled) {
          onError('Network error while checking shared location status.');
        }
      }
    };

    if (shouldAttemptApiSync()) {
      void fetchLatestFromApi();

      // SSE realtime push stream
      if (typeof window !== 'undefined' && 'EventSource' in window) {
        try {
          eventSource = new EventSource(getApiUrl('/api/events/stream'));
          eventSource.onmessage = (event) => {
            if (isCancelled || !event.data) return;
            try {
              const parsed = JSON.parse(event.data);
              if (parsed.type === 'SHARE_MUTATION') {
                const { action, share, token: evtToken, coords } = parsed.payload || {};
                if (action === 'create' && share && share.token === token) {
                  handleShareData(share);
                } else if (action === 'update_coords' && evtToken === token && coords) {
                  if (currentShare && currentShare.isLive && !currentShare.revoked) {
                    handleShareData({ ...currentShare, coords });
                  } else {
                    void fetchLatestFromApi();
                  }
                } else if (action === 'revoke' && evtToken === token) {
                  if (currentShare) {
                    handleShareData({ ...currentShare, revoked: true, coords: null });
                  } else {
                    void fetchLatestFromApi();
                  }
                }
              }
            } catch {
              // Ignore malformed SSE payload
            }
          };
          eventSource.onerror = () => {
            if (eventSource) {
              eventSource.close();
              eventSource = null;
            }
          };
        } catch (e) {
          console.warn('SSE subscription skipped for friend share:', e);
        }
      }

      // Polling backup every 3.5s while active & live (handles buffered proxies or closed SSE)
      pollTimer = setInterval(() => {
        if (currentShare && (!currentShare.isLive || currentShare.revoked)) return;
        void fetchLatestFromApi();
      }, 3500);
    }

    const channelHandler = (event: MessageEvent) => {
      if (isCancelled || !event.data) return;
      const { type, share, token: evtToken, coords } = event.data;
      if (type === 'NEW_SHARE' && share && share.token === token) {
        handleShareData(share);
      } else if (type === 'COORDS_UPDATE' && evtToken === token && coords) {
        if (currentShare && currentShare.isLive && !currentShare.revoked) {
          handleShareData({ ...currentShare, coords });
        }
      } else if (type === 'REVOKE_SHARE' && evtToken === token) {
        if (currentShare) {
          handleShareData({ ...currentShare, revoked: true, coords: null });
        }
      }
    };

    if (this.syncChannel) {
      this.syncChannel.addEventListener('message', channelHandler);
    }

    if (isFirebaseConfigured && db) {
      try {
        const shareRef = doc(db, LOCATION_SHARES_COLLECTION, token);
        firestoreUnsub = onSnapshot(
          shareRef,
          (snapshot) => {
            if (isCancelled) return;
            if (snapshot.exists()) {
              handleShareData(snapshot.data() as LiveLocationShare);
            } else {
              handleShareData(null);
            }
          },
          () => {
            onError('Could not reach cloud location stream. Check your network connection.');
          }
        );
      } catch (err) {
        console.warn('Error attaching Firestore share listener:', err);
      }
    }

    const expirationTicker = setInterval(() => {
      if (isCancelled || !currentShare) return;
      if (new Date(currentShare.expiresAt).getTime() <= Date.now()) {
        handleShareData({ ...currentShare, revoked: true, coords: null });
      }
    }, 3000);

    return () => {
      isCancelled = true;
      clearInterval(expirationTicker);
      if (pollTimer) clearInterval(pollTimer);
      if (this.syncChannel) {
        this.syncChannel.removeEventListener('message', channelHandler);
      }
      if (eventSource) {
        eventSource.close();
      }
      if (firestoreUnsub) {
        firestoreUnsub();
      }
    };
  }

  getShareUrl(share: LiveLocationShare): string {
    const base = buildAppBaseUrl();
    if (!share.isLive && share.backendMode === 'static_pin' && share.coords) {
      const params = new URLSearchParams({
        pin: `${share.coords.lat.toFixed(6)},${share.coords.lng.toFixed(6)}`,
        exp: String(new Date(share.expiresAt).getTime()),
        acc: String(Math.round(share.coords.accuracy)),
        dur: String(share.durationMinutes),
        created: share.createdAt,
        name: share.creatorDisplayName,
      });
      if (share.note) params.set('note', share.note);
      return `${base}?${params.toString()}`;
    }
    return `${base}?share=${encodeURIComponent(share.token)}`;
  }

  generateWhatsAppMessage(share: LiveLocationShare): string {
    const link = this.getShareUrl(share);
    const modeText = share.isLive ? 'Live GPS Location (moving)' : 'One-Time Location Pin';
    const durationLabel =
      share.durationMinutes >= 60
        ? `${share.durationMinutes / 60} hour(s)`
        : `${share.durationMinutes} minutes`;
    const notePart = share.note ? `\nNote: "${share.note}"` : '';

    return `Track my ${modeText} on LPU Smart Campus Navigator:\n${link}${notePart}\n\nValid for: ${durationLabel} (auto-expires). Only people with this link can view this location while active.`;
  }

  generateWhatsAppShareUrl(share: LiveLocationShare): string {
    const text = this.generateWhatsAppMessage(share);
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  openWhatsAppShare(share: LiveLocationShare): WhatsAppOpenResult {
    const url = this.generateWhatsAppShareUrl(share);
    const message = this.generateWhatsAppMessage(share);
    let opened = false;
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      try {
        const win = window.open(url, '_blank', 'noopener,noreferrer');
        opened = Boolean(win);
      } catch {
        opened = false;
      }
    }
    return { opened, url, message };
  }
}

export const locationSharingService = new LocationSharingService();
