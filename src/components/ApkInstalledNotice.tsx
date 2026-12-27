'use client';

import { useEffect, useRef, useState } from 'react';

type RelatedAppsNavigator = Navigator & {
  getInstalledRelatedApps?: () => Promise<Array<{ id?: string; platform?: string }>>;
  standalone?: boolean;
};

// Aviso mostrado toda vez que o PWA (atalho) é aberto e o aplicativo
// (APK) já está instalado. Dispensar esconde só nesta abertura:
// não grava nada, então na próxima abertura o aviso volta.
export default function ApkInstalledNotice() {
  const [visible, setVisible] = useState(false);
  const dismissedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    try {
      Object.keys(localStorage)
        .filter((key) => key.toLowerCase().includes('apk-installed') || key.toLowerCase().includes('apkinstalled'))
        .forEach((key) => localStorage.removeItem(key));
    } catch {}
    const isPwa = () =>
      ['standalone', 'minimal-ui', 'fullscreen', 'window-controls-overlay'].some((mode) =>
        window.matchMedia(`(display-mode: ${mode})`).matches,
      ) || (navigator as RelatedAppsNavigator).standalone === true;
    const check = async () => {
      if (cancelled || dismissedRef.current || !isPwa()) return;
      if ((window as any).Capacitor?.isNativePlatform?.()) return;
      const nav = navigator as RelatedAppsNavigator;
      if (typeof nav.getInstalledRelatedApps !== 'function') return;
      try {
        const apps = await nav.getInstalledRelatedApps();
        if (!cancelled && !dismissedRef.current && apps.length > 0) setVisible(true);
      } catch {}
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') { dismissedRef.current = false; setVisible(false); }
      else void check();
    };
    const onPageShow = () => void check();
    void check();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('focus', onPageShow);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('focus', onPageShow);
    };
  }, []);

  if (!visible) return null;
  return (
    <div role="alert" style={{ position: 'fixed', left: 12, right: 12, bottom: 'calc(12px + env(safe-area-inset-bottom))', zIndex: 9999, maxWidth: 520, margin: '0 auto', padding: '14px 16px', borderRadius: 14, background: '#111827', color: '#fff', boxShadow: '0 10px 30px rgba(0,0,0,.35)', fontSize: 14, lineHeight: 1.45 }}>
      <strong style={{ display: 'block', marginBottom: 4 }}>Você já tem o aplicativo De Casa em Casa instalado</strong>
      <span>Este é só o atalho (PWA). Você pode desinstalar este atalho e usar só o aplicativo instalado neste aparelho.</span>
      <button type="button" onClick={() => { dismissedRef.current = true; setVisible(false); }} style={{ display: 'block', marginTop: 10, marginLeft: 'auto', padding: '8px 18px', border: 0, borderRadius: 999, background: '#fff', color: '#111827', fontWeight: 700, cursor: 'pointer' }}>Entendi</button>
    </div>
  );
}
