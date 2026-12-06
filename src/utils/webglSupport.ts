export interface WebGLSupportStatus {
  supported: boolean;
  version: 'webgl2' | 'webgl' | null;
  reason?: string;
}

/**
 * Probes WebGL2 / WebGL1 availability on the current device and browser.
 * Ensures graceful fallback when hardware acceleration or WebGL is blocked.
 */
export function getWebGLStatus(): WebGLSupportStatus {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { supported: false, version: null, reason: 'Browser environment unavailable.' };
  }

  try {
    const canvas = document.createElement('canvas');
    const gl2 = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
    if (gl2 && !gl2.isContextLost()) {
      return { supported: true, version: 'webgl2' };
    }

    const gl1 = (canvas.getContext('webgl') ||
      canvas.getContext('experimental-webgl')) as WebGLRenderingContext | null;
    if (gl1 && !gl1.isContextLost()) {
      return { supported: true, version: 'webgl' };
    }

    return {
      supported: false,
      version: null,
      reason: 'WebGL rendering context could not be initialized on this device or browser.',
    };
  } catch {
    return {
      supported: false,
      version: null,
      reason: 'WebGL hardware acceleration is disabled or blocked by browser settings.',
    };
  }
}

/**
 * Utility to verify WebGL capability on the current device and browser.
 * Ensures graceful fallback to 2D mode on low-end or restricted devices.
 */
export function isWebGLSupported(): boolean {
  return getWebGLStatus().supported;
}
