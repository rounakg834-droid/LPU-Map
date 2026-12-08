import { useState, useEffect, useCallback, useRef } from 'react';
import { GeolocationStatus, GeoPosition } from '../types/navigation';
import { geolocationService } from '../services/geolocation';

export function useGeolocation() {
  const [position, setPosition] = useState<GeoPosition | null>(null);
  const [status, setStatus] = useState<GeolocationStatus>('idle');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [isFollowing, setIsFollowing] = useState<boolean>(false);
  const watchIdRef = useRef<number | null>(null);

  const clearCurrentWatch = useCallback(() => {
    if (watchIdRef.current !== null) {
      geolocationService.stopTracking();
      watchIdRef.current = null;
    }
  }, []);

  const requestSinglePosition = useCallback(() => {
    setStatus('requesting');
    setErrorMessage(null);
    setWarningMessage(null);

    geolocationService.getCurrentPosition(
      (newPos) => {
        setPosition(newPos);
        setStatus('granted');
        setErrorMessage(null);
        if (newPos.coords.accuracy <= 50) {
          setWarningMessage(null);
        }
      },
      (errStatus, message) => {
        setStatus(errStatus);
        setErrorMessage(message);
      }
    );
  }, []);

  const startTracking = useCallback(() => {
    clearCurrentWatch();
    setStatus('requesting');
    setErrorMessage(null);
    setWarningMessage(null);

    const id = geolocationService.startTracking({
      onSuccess: (newPos) => {
        setPosition(newPos);
        setStatus('granted');
        setErrorMessage(null);
        if (newPos.coords.accuracy <= 50) {
          setWarningMessage(null);
        }
      },
      onError: (errStatus, message) => {
        setStatus(errStatus);
        setErrorMessage(message);
        // Only terminate watchPosition on permanent permission/environment errors;
        // keep watching on transient Android timeouts or temporary GPS loss so fixes recover automatically.
        if (errStatus === 'denied' || errStatus === 'insecure_context') {
          clearCurrentWatch();
        }
      },
      onWarning: (_warnStatus, message) => {
        setWarningMessage(message);
      },
    });

    watchIdRef.current = id;
  }, [clearCurrentWatch]);

  const stopTracking = useCallback(() => {
    clearCurrentWatch();
    setIsFollowing(false);
  }, [clearCurrentWatch]);

  const recenter = useCallback(() => {
    if (position) {
      setIsFollowing(true);
    } else {
      startTracking();
      setIsFollowing(true);
    }
  }, [position, startTracking]);

  // Clean up on component unmount
  useEffect(() => {
    return () => {
      clearCurrentWatch();
    };
  }, [clearCurrentWatch]);

  return {
    position,
    status,
    errorMessage,
    warningMessage,
    isFollowing,
    isTracking: watchIdRef.current !== null,
    startTracking,
    requestSinglePosition,
    stopTracking,
    setIsFollowing,
    recenter,
    clearError: () => setErrorMessage(null),
    clearWarning: () => setWarningMessage(null),
  };
}
