'use client';

import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';

const APPLICATION_ID = 'com.decasaemcasa.app';
const DISMISS_KEY = 'apk-installed-notice-dismissed-until';
const DISMISS_MS = 30 * 24 * 60 * 60 * 1000;

type RelatedApplication = {
  platform?: string;
  id?: string;
};

type NavigatorWithRelatedApps = Navigator & {
  getInstalledRelatedApps?: () => Promise<RelatedApplication[]>;
};

export default function ApkInstalledNotice() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function checkInstalledApp() {
      try {
        if (Capacitor.isNativePlatform()) return;
        if (!window.matchMedia('(display-mode: standalone)').matches) return;

        const dismissedUntil = Number(localStorage.getItem(DISMISS_KEY) || 0);
        if (dismissedUntil > Date.now()) return;

        const nav = navigator as NavigatorWithRelatedApps;
        if (typeof nav.getInstalledRelatedApps !== 'function') return;

        const relatedApps = await nav.getInstalledRelatedApps();
        const apkInstalled = relatedApps.some(
          (app) => app.id === APPLICATION_ID && (!app.platform || app.platform === 'play'),
        );

        if (!cancelled && apkInstalled) setVisible(true);
      } catch {
        // API indisponível ou bloqueada: não mostra o aviso.
      }
    }

    checkInstalledApp();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, String(Date.now() + DISMISS_MS));
    } catch {
      // Sem acesso ao localStorage, apenas fecha o aviso.
    }
    setVisible(false);
  };

  return (
    <div
      role="status"
      className="fixed inset-x-3 bottom-3 z-[100] mx-auto flex max-w-md items-start gap-3 rounded-2xl border border-gray-300 bg-white p-4 text-gray-900 shadow-lg dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
    >
      <p className="flex-1 text-sm leading-relaxed">
        Você já tem o aplicativo instalado neste aparelho. Pode remover este atalho da tela inicial para não ficar duplicado.
      </p>
      <button
        type="button"
        onClick={dismiss}
        className="shrink-0 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white"
      >
        Fechar
      </button>
    </div>
  );
}
