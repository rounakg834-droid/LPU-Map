import { Coordinates } from '../types/location';
import { GeoPosition, GeolocationStatus } from '../types/navigation';
import { geolocationService } from './geolocation';

export interface SosShareResult {
  method: 'web_share' | 'sms_fallback' | 'cancelled';
  message: string;
  mapLink: string;
}

/**
 * Formats a phone string into a safe tel: URI suitable for mobile dialers.
 */
export function formatTelHref(phone: string): string {
  const normalized = phone.trim().replace(/[^\d+]/g, '');
  if (!normalized) {
    throw new Error('Cannot create tel: link for empty phone number');
  }
  return `tel:${normalized}`;
}

/**
 * Generates a standard Google Maps coordinate URL for emergency sharing.
 */
export function buildGoogleMapsLocationLink(coords: Coordinates): string {
  const lat = coords.lat.toFixed(6);
  const lng = coords.lng.toFixed(6);
  return `https://maps.google.com/?q=${lat},${lng}`;
}

/**
 * Builds an explicit user-reviewed SOS alert message containing coordinates and Google Maps link.
 */
export function buildEmergencyShareMessage(coords: Coordinates): string {
  const lat = coords.lat.toFixed(6);
  const lng = coords.lng.toFixed(6);
  const mapLink = buildGoogleMapsLocationLink(coords);
  return `EMERGENCY! I need help at my current location. My location: ${mapLink} (Coordinates: ${lat}, ${lng}). Please contact me immediately.`;
}

/**
 * Builds an SMS fallback URI prefilled with the emergency message and optional recipient number.
 */
export function buildSmsHref(phone: string | null | undefined, message: string): string {
  const cleanPhone = phone ? phone.trim().replace(/[^\d+]/g, '') : '';
  const encodedBody = encodeURIComponent(message);
  return cleanPhone ? `sms:${cleanPhone}?body=${encodedBody}` : `sms:?body=${encodedBody}`;
}

/**
 * Requests a single explicit live GPS fix using HTTPS/localhost-validated browser Geolocation.
 * Never returns synthetic fallback coordinates or silently transmits user location.
 */
export function requestCurrentEmergencyLocation(): Promise<GeoPosition> {
  return new Promise((resolve, reject) => {
    geolocationService.getCurrentPosition(
      (pos) => resolve(pos),
      (status: GeolocationStatus, message: string) => {
        const err = new Error(message) as Error & { status?: GeolocationStatus };
        err.status = status;
        reject(err);
      }
    );
  });
}

/**
 * Triggers native Web Share API where supported, or signals SMS/copy fallback without claiming delivery.
 */
export async function shareEmergencyLocation(
  coords: Coordinates,
  navigatorObj: Partial<Navigator> | undefined = typeof navigator !== 'undefined' ? navigator : undefined
): Promise<SosShareResult> {
  const mapLink = buildGoogleMapsLocationLink(coords);
  const message = buildEmergencyShareMessage(coords);

  if (navigatorObj && typeof navigatorObj.share === 'function') {
    try {
      await navigatorObj.share({
        title: 'LPU Emergency SOS Location',
        text: message,
        url: mapLink,
      });
      return {
        method: 'web_share',
        message,
        mapLink,
      };
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return {
          method: 'cancelled',
          message,
          mapLink,
        };
      }
      // Fall through cleanly to SMS/manual fallback on Web Share unavailability/error
    }
  }

  return {
    method: 'sms_fallback',
    message,
    mapLink,
  };
}
