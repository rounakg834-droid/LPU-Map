import { useState, useEffect, useCallback, useRef } from 'react';

function normalizeDegrees(angle: number): number {
  return ((angle % 360) + 360) % 360;
}

export function useDeviceOrientation() {
  const [heading, setHeading] = useState<number | null>(null);
  const [isSupported, setIsSupported] = useState<boolean>(false);
  const smoothedHeadingRef = useRef<number | null>(null);

  const handleOrientation = useCallback((event: Event) => {
    const e = event as DeviceOrientationEvent;
    const iosEvent = e as unknown as { webkitCompassHeading?: number };
    let rawHeading: number | null = null;

    if (
      typeof iosEvent.webkitCompassHeading === 'number' &&
      Number.isFinite(iosEvent.webkitCompassHeading)
    ) {
      rawHeading = normalizeDegrees(iosEvent.webkitCompassHeading);
    } else if (
      e.alpha !== null &&
      e.alpha !== undefined &&
      Number.isFinite(e.alpha) &&
      (event.type === 'deviceorientationabsolute' || e.absolute === true)
    ) {
      // Only use North-referenced readings; ignore relative alpha events that cause arbitrary jumps
      const screenAngle =
        typeof window !== 'undefined' && typeof window.screen?.orientation?.angle === 'number'
          ? window.screen.orientation.angle
          : 0;
      rawHeading = normalizeDegrees(360 - e.alpha + screenAngle);
    }

    if (rawHeading === null) return;
    setIsSupported(true);

    // Exponential circular smoothing with 2-degree deadband to avoid jitter
    const prev = smoothedHeadingRef.current;
    if (prev === null) {
      smoothedHeadingRef.current = rawHeading;
      setHeading(Math.round(rawHeading));
      return;
    }

    const shortestDelta = ((rawHeading - prev + 540) % 360) - 180;
    const smoothed = normalizeDegrees(prev + shortestDelta * 0.3);
    smoothedHeadingRef.current = smoothed;
    const rounded = Math.round(smoothed) % 360;

    setHeading((current) => {
      if (current !== null) {
        const diff = Math.abs(((rounded - current + 540) % 360) - 180);
        if (diff < 2) return current;
      }
      return rounded;
    });
  }, []);

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined') return false;

    const winRecord = window as unknown as Record<string, unknown>;
    const DeviceOrientation = winRecord.DeviceOrientationEvent as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    } | undefined;

    if (typeof DeviceOrientation?.requestPermission === 'function') {
      try {
        const response = await DeviceOrientation.requestPermission();
        if (response === 'granted') {
          window.addEventListener('deviceorientation', handleOrientation, true);
          return true;
        }
        return false;
      } catch {
        return false;
      }
    } else {
      if ('ondeviceorientationabsolute' in winRecord) {
        window.addEventListener('deviceorientationabsolute' as unknown as keyof WindowEventMap, handleOrientation, true);
      } else if ('ondeviceorientation' in winRecord) {
        window.addEventListener('deviceorientation', handleOrientation, true);
      }
      return true;
    }
  }, [handleOrientation]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const winRecord = window as unknown as Record<string, unknown>;
    const DeviceOrientation = winRecord.DeviceOrientationEvent as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    } | undefined;

    if (typeof DeviceOrientation?.requestPermission !== 'function') {
      if ('ondeviceorientationabsolute' in winRecord) {
        window.addEventListener('deviceorientationabsolute' as unknown as keyof WindowEventMap, handleOrientation, true);
      } else if ('ondeviceorientation' in winRecord) {
        window.addEventListener('deviceorientation', handleOrientation, true);
      }
    }

    return () => {
      window.removeEventListener('deviceorientationabsolute' as unknown as keyof WindowEventMap, handleOrientation, true);
      window.removeEventListener('deviceorientation', handleOrientation, true);
    };
  }, [handleOrientation]);

  return { heading, isSupported, requestPermission };
}
