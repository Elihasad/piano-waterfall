import { useEffect } from 'react';

interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
}

interface WakeLockApiLike {
  request(type: 'screen'): Promise<WakeLockSentinelLike>;
}

interface WindowWithAndroidWakeLock extends Window {
  AndroidWakeLock?: {
    setKeepScreenOn(keepOn: boolean): void;
  };
}

function setNativeAndroidKeepScreenOn(keepOn: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    (window as WindowWithAndroidWakeLock).AndroidWakeLock?.setKeepScreenOn(keepOn);
  } catch {
    // Ignore when running outside Capacitor Android WebView
  }
}

/**
 * Keeps the phone/tablet screen awake while playing or practicing hands-free:
 * 1. Native Capacitor Android bridge (`FLAG_KEEP_SCREEN_ON` on Activity Window)
 * 2. W3C Screen Wake Lock API (`navigator.wakeLock.request('screen')`) for Web PWA (Android Chrome & iOS Safari 16.4+)
 * Automatically re-acquires when returning to the tab and releases immediately when paused or leaving Player.
 */
export function useScreenWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active) {
      setNativeAndroidKeepScreenOn(false);
      return;
    }

    let cancelled = false;
    let sentinel: WakeLockSentinelLike | null = null;

    setNativeAndroidKeepScreenOn(true);

    const requestWebWakeLock = async () => {
      if (cancelled || typeof navigator === 'undefined') return;
      const wl = (navigator as unknown as { wakeLock?: WakeLockApiLike }).wakeLock;
      if (!wl || typeof wl.request !== 'function') return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        if (sentinel && !sentinel.released) return;
        const acquired = await wl.request('screen');
        if (cancelled) {
          void acquired.release().catch(() => {});
          return;
        }
        sentinel = acquired;
      } catch {
        // Ignore permission / low-battery / unsupported rejections gracefully
      }
    };

    void requestWebWakeLock();

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        setNativeAndroidKeepScreenOn(true);
        void requestWebWakeLock();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      cancelled = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      setNativeAndroidKeepScreenOn(false);
      if (sentinel && !sentinel.released) {
        void sentinel.release().catch(() => {});
      }
      sentinel = null;
    };
  }, [active]);
}
