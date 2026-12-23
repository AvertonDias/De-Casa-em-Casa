"use client";

import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Download, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  APK_CURRENT_VERSION,
  compareVersions,
  normalizeVersionTag,
} from '@/lib/appVersion';

const LATEST_RELEASE_URL =
  'https://api.github.com/repos/AvertonDias/De-Casa-em-Casa/releases/latest';
const DISMISS_STORAGE_KEY = 'dcec_apk_update_dismissed_v1';
const REMIND_AFTER_MS = 3 * 24 * 60 * 60 * 1000; // 3 dias

interface DismissedUpdateRecord {
  version: string;
  dismissedAt: number;
}

interface AvailableUpdate {
  version: string;
  downloadUrl: string;
}

function readDismissedRecord(): DismissedUpdateRecord | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(DISMISS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DismissedUpdateRecord>;
    if (
      typeof parsed.version === 'string' &&
      typeof parsed.dismissedAt === 'number'
    ) {
      return {
        version: normalizeVersionTag(parsed.version),
        dismissedAt: parsed.dismissedAt,
      };
    }
  } catch {
    // ignora cache inválido
  }
  return null;
}

export function ApkUpdateBanner() {
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !Capacitor.isNativePlatform()) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    const checkForUpdate = async () => {
      try {
        // Obtém a versão real do APK instalado via @capacitor/app;
        // APK_CURRENT_VERSION serve apenas como fallback seguro se getInfo() falhar.
        let installedVersion = normalizeVersionTag(APK_CURRENT_VERSION);
        try {
          const { App } = await import('@capacitor/app');
          const info = await App.getInfo();
          const nativeVersion = normalizeVersionTag(info?.version);
          if (nativeVersion) {
            installedVersion = nativeVersion;
          }
        } catch {
          // mantém fallback APK_CURRENT_VERSION
        }

        const res = await fetch(LATEST_RELEASE_URL, {
          headers: { Accept: 'application/vnd.github+json' },
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok || cancelled) return;

        const data = (await res.json()) as {
          tag_name?: string;
          assets?: Array<{ name?: string; browser_download_url?: string }>;
        };

        const latestVersion = normalizeVersionTag(data?.tag_name);
        if (!latestVersion || compareVersions(latestVersion, installedVersion) <= 0) {
          return;
        }

        const apkAsset = Array.isArray(data?.assets)
          ? data.assets.find(
              (asset) =>
                typeof asset?.name === 'string' &&
                asset.name.toLowerCase().endsWith('.apk') &&
                typeof asset?.browser_download_url === 'string' &&
                asset.browser_download_url.startsWith('https://')
            )
          : undefined;

        if (!apkAsset?.browser_download_url || cancelled) {
          return;
        }

        const dismissed = readDismissedRecord();
        if (dismissed) {
          const isSameOrOlderThanDismissed =
            compareVersions(latestVersion, dismissed.version) <= 0;
          const withinCooldown = Date.now() - dismissed.dismissedAt < REMIND_AFTER_MS;
          if (isSameOrOlderThanDismissed && withinCooldown) {
            return;
          }
        }

        if (!cancelled) {
          setUpdate({
            version: latestVersion,
            downloadUrl: apkAsset.browser_download_url,
          });
        }
      } catch {
        // Falha de rede ou cancelamento: silêncio, sem erro para o usuário
      }
    };

    void checkForUpdate();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  if (!update) {
    return null;
  }

  const handleDismiss = () => {
    try {
      const payload: DismissedUpdateRecord = {
        version: update.version,
        dismissedAt: Date.now(),
      };
      localStorage.setItem(DISMISS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignora erro de storage
    }
    setUpdate(null);
  };

  return (
    <div className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-xl pb-[env(safe-area-inset-bottom)]">
      <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-primary/30 bg-card/95 backdrop-blur-md px-4 py-3 text-sm shadow-xl">
        <div className="flex items-start gap-3 pr-6 sm:pr-0">
          <div className="mt-0.5 rounded-lg bg-primary/15 p-2 text-primary shrink-0">
            <Download className="h-4 w-4" />
          </div>
          <div>
            <p className="font-semibold text-foreground">
              Nova versão do aplicativo disponível (v{update.version})
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Atualize o APK para aproveitar as melhorias mais recentes.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 pl-10 sm:pl-0">
          <Button asChild size="sm" className="h-8 gap-1.5 font-semibold">
            <a
              href={update.downloadUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Download className="h-3.5 w-3.5" />
              Baixar atualização
            </a>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleDismiss}
            className="h-8 text-xs text-muted-foreground hover:text-foreground"
          >
            Depois
          </Button>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Fechar aviso de atualização"
          className="absolute top-2.5 right-2.5 rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground sm:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
