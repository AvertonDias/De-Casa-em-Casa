"use client";

import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';

export default function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return;
    if (!('serviceWorker' in navigator)) return;

    // Remove eventual registration antiga do SW duplicado (firebase-messaging-sw.js)
    navigator.serviceWorker.getRegistrations().then((registrations) => {
      registrations.forEach((reg) => {
        const scriptUrl = reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
        if (scriptUrl.includes('firebase-messaging-sw.js')) {
          reg.unregister().catch(() => {});
        }
      });
    }).catch(() => {});

    const hadController = Boolean(navigator.serviceWorker.controller);

    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .then((registration) => {
        registration.update().catch(() => {});
      })
      .catch((err) => {
        console.warn('Registro de /sw.js falhou:', err);
      });

    let refreshing = false;
    const handleControllerChange = () => {
      if (!hadController || refreshing) return;
      refreshing = true;
      window.location.reload();
    };

    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
    return () => {
      navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
    };
  }, []);

  return null;
}
