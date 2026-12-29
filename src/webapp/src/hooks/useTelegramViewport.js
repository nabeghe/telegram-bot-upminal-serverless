import { useCallback, useEffect, useState } from 'react';

const FS_PREF_KEY = 'upminal_admin_fullscreen_pref';
const DESKTOP_PLATFORMS = new Set(['tdesktop', 'macos', 'weba', 'web', 'webk']);

function getWebApp() {
  return typeof window !== 'undefined' ? window?.Telegram?.WebApp : null;
}

function supportsTelegramFullscreen(wa) {
  if (!wa) return false;
  try {
    return (
      typeof wa.requestFullscreen === 'function' &&
      typeof wa.exitFullscreen === 'function' &&
      (typeof wa.isVersionAtLeast !== 'function' || wa.isVersionAtLeast('8.0'))
    );
  } catch {
    return false;
  }
}

function supportsBrowserFullscreen() {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.fullscreenEnabled &&
      typeof document.documentElement?.requestFullscreen === 'function',
  );
}

/**
 * Manages Telegram WebApp lifecycle, chrome colors, BackButton, and Fullscreen mode
 * (Telegram WebApp 8.0+ native fullscreen with Browser Fullscreen API fallback).
 */
export function useTelegramViewport({ tab, onBackHome }) {
  const wa = getWebApp();
  const platform = wa?.platform || 'unknown';
  const isDesktopPlatform = DESKTOP_PLATFORMS.has(platform);
  const hasTgFs = supportsTelegramFullscreen(wa);
  const hasBrowserFs = supportsBrowserFullscreen();
  const canFullscreen = hasTgFs || hasBrowserFs;

  const [isFullscreen, setIsFullscreen] = useState(() => {
    if (hasTgFs) return Boolean(wa?.isFullscreen);
    if (typeof document !== 'undefined') return Boolean(document.fullscreenElement);
    return false;
  });

  // Init Telegram WebApp chrome & auto-fullscreen on desktop if preferred
  useEffect(() => {
    const webApp = getWebApp();
    if (!webApp) return undefined;

    try {
      webApp.ready();
      webApp.expand();
      webApp.setHeaderColor?.('#09090b');
      webApp.setBackgroundColor?.('#09090b');
    } catch {
      // Older clients may ignore color methods
    }

    const onFsChanged = () => {
      setIsFullscreen(Boolean(webApp.isFullscreen));
    };

    const onFsFailed = (ev) => {
      if (ev?.error === 'ALREADY_FULLSCREEN') {
        setIsFullscreen(true);
      } else {
        setIsFullscreen(Boolean(webApp.isFullscreen));
      }
    };

    webApp.onEvent?.('fullscreenChanged', onFsChanged);
    webApp.onEvent?.('fullscreenFailed', onFsFailed);

    // Auto-enter fullscreen on desktop Telegram clients unless user explicitly exited before
    if (supportsTelegramFullscreen(webApp) && DESKTOP_PLATFORMS.has(webApp.platform || '')) {
      let savedPref = null;
      try {
        savedPref = window.localStorage.getItem(FS_PREF_KEY);
      } catch {
        savedPref = null;
      }
      if (savedPref !== 'off' && !webApp.isFullscreen) {
        try {
          webApp.requestFullscreen();
        } catch {
          // Graceful fallback to expand() already called above
        }
      }
    }

    return () => {
      webApp.offEvent?.('fullscreenChanged', onFsChanged);
      webApp.offEvent?.('fullscreenFailed', onFsFailed);
    };
  }, []);

  // Sync browser fullscreen state when using Browser Fullscreen API fallback
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    const onDocFsChange = () => {
      const webApp = getWebApp();
      if (!supportsTelegramFullscreen(webApp)) {
        setIsFullscreen(Boolean(document.fullscreenElement));
      }
    };
    document.addEventListener('fullscreenchange', onDocFsChange);
    return () => document.removeEventListener('fullscreenchange', onDocFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    const webApp = getWebApp();

    if (supportsTelegramFullscreen(webApp)) {
      try {
        if (webApp.isFullscreen) {
          webApp.exitFullscreen();
          try {
            window.localStorage.setItem(FS_PREF_KEY, 'off');
          } catch {
            // ignore storage errors
          }
          setIsFullscreen(false);
        } else {
          webApp.requestFullscreen();
          try {
            window.localStorage.setItem(FS_PREF_KEY, 'on');
          } catch {
            // ignore storage errors
          }
          setIsFullscreen(true);
        }
        return;
      } catch {
        // Fall through to browser fullscreen if Telegram rejects
      }
    }

    if (supportsBrowserFullscreen()) {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
          setIsFullscreen(false);
        } else {
          await document.documentElement.requestFullscreen();
          setIsFullscreen(true);
        }
      } catch {
        // Ignore user-gesture or iframe policy errors
      }
    }
  }, []);

  // Wire Telegram's native BackButton when inside a sub-page
  useEffect(() => {
    const backBtn = getWebApp()?.BackButton;
    if (!backBtn) return undefined;
    if (tab !== 'dashboard') {
      backBtn.show();
      backBtn.onClick(onBackHome);
    } else {
      backBtn.hide();
    }
    return () => {
      backBtn.offClick(onBackHome);
    };
  }, [tab, onBackHome]);

  return {
    isFullscreen,
    canFullscreen,
    toggleFullscreen,
    isDesktopPlatform,
    platform,
  };
}
