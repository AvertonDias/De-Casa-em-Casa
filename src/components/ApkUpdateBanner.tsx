"use client";

import { useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Check, Copy, Download, ExternalLink, Share2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  
  APK_LATEST_RELEASE_API_URL,
  compareVersions,
  getApkAssetFileName,
  getApkDownloadUrl,
  normalizeVersionTag,
} from '@/lib/appVersion';

const DISMISS_STORAGE_KEY = 'dcec_apk_update_dismissed_v1';
const REMIND_AFTER_MS = 7 * 24 * 60 * 60 * 1000; // 7 dias
const EXTERNAL_OPEN_DETECT_MS = 900;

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

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // tenta fallback via execCommand
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function ApkUpdateBanner() {
  const [update, setUpdate] = useState<AvailableUpdate | null>(null);
  const [showFallback, setShowFallback] = useState(false);
  const [copied, setCopied] = useState(false);
  const [canShareLink, setCanShareLink] = useState(false);
  const fallbackTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const cleanupListenersRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !Capacitor.isNativePlatform()) {
      return;
    }

    setCanShareLink(Capacitor.isPluginAvailable('Share'));

    let cancelled = false;
    const controller = new AbortController();

    const checkForUpdate = async () => {
      try {
        // Obtém a versão real do APK instalado via @capacitor/app;
        // Se getInfo() falhar, NAO usar APK_CURRENT_VERSION: o bundle web e remoto e ja traz a versao mais nova, o que esconderia o banner em APK antigo.
        let installedVersion = '0.0.0';
        try {
          const { App } = await import('@capacitor/app');
          const info = await App.getInfo();
          const nativeVersion = normalizeVersionTag(info?.version);
          if (nativeVersion) {
            installedVersion = nativeVersion;
          }
        } catch {
          // mantem 0.0.0: sem versao nativa confirmada, o banner aparece (dispensa de 7 dias continua valendo)
        }

        const res = await fetch(APK_LATEST_RELEASE_API_URL, {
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

        const expectedFileName = getApkAssetFileName(latestVersion).toLowerCase();
        const assets = Array.isArray(data?.assets) ? data.assets : [];
        const matchedApkAsset =
          assets.find(
            (asset) =>
              typeof asset?.name === 'string' &&
              asset.name.toLowerCase() === expectedFileName &&
              typeof asset?.browser_download_url === 'string' &&
              asset.browser_download_url.startsWith('https://')
          ) ??
          assets.find(
            (asset) =>
              typeof asset?.name === 'string' &&
              asset.name.toLowerCase().endsWith('.apk') &&
              typeof asset?.browser_download_url === 'string' &&
              asset.browser_download_url.startsWith('https://')
          );

        if (!matchedApkAsset?.browser_download_url || cancelled) {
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

        // Usa a URL direta canônica do asset da versão anunciada quando o nome confere com o workflow;
        // caso contrário mantém a URL HTTPS real publicada no asset da release.
        const isCanonicalName =
          matchedApkAsset.name?.toLowerCase() === expectedFileName;
        const downloadUrl = isCanonicalName
          ? getApkDownloadUrl(latestVersion)
          : matchedApkAsset.browser_download_url;

        if (!cancelled) {
          setUpdate({
            version: latestVersion,
            downloadUrl,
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
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
      if (cleanupListenersRef.current) {
        cleanupListenersRef.current();
        cleanupListenersRef.current = null;
      }
    };
  }, []);

  if (!update) {
    return null;
  }

  const clearPendingDetection = () => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    if (cleanupListenersRef.current) {
      cleanupListenersRef.current();
      cleanupListenersRef.current = null;
    }
  };

  const handleDismiss = () => {
    clearPendingDetection();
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

  const handleOpenDownload = () => {
    clearPendingDetection();

    if (!Capacitor.isNativePlatform()) {
      return;
    }

    let didLeavePage = false;
    const markLeft = () => {
      didLeavePage = true;
      clearPendingDetection();
    };

    const handleVisibility = () => {
      if (document.hidden || document.visibilityState === 'hidden') {
        markLeft();
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', markLeft);
    window.addEventListener('blur', markLeft);
    cleanupListenersRef.current = () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', markLeft);
      window.removeEventListener('blur', markLeft);
    };

    // O próprio clique em <a href={url} target="_blank" rel="noopener noreferrer">
    // aciona Intent.ACTION_VIEW em APKs v1.0.6+ (sem allowNavigation='*' e com DownloadListener).
    // Em APKs antigos com allowNavigation:['*'] embutido e sem DownloadListener, o WebView
    // descarta o download do .apk silenciosamente sem sair da tela; exibimos ações que já
    // funcionam no APK antigo (copiar link e compartilhar via @capacitor/share).
    fallbackTimerRef.current = window.setTimeout(() => {
      if (!didLeavePage && document.visibilityState === 'visible') {
        setShowFallback(true);
      }
      clearPendingDetection();
    }, EXTERNAL_OPEN_DETECT_MS);
  };

  const handleCopyLink = async () => {
    const ok = await copyTextToClipboard(update.downloadUrl);
    if (ok) {
      setCopied(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 2500);
    }
  };

  const handleShareLink = async () => {
    try {
      if (!Capacitor.isPluginAvailable('Share')) {
        await handleCopyLink();
        return;
      }
      const { Share } = await import('@capacitor/share');
      await Share.share({
        title: `De Casa em Casa v${update.version}`,
        text: `Link para baixar a atualização v${update.version} do app De Casa em Casa (abra no navegador):`,
        url: update.downloadUrl,
        dialogTitle: 'Abrir ou compartilhar link da atualização',
      });
    } catch {
      // usuário cancelou ou plugin indisponível: copia como fallback
      await handleCopyLink();
    }
  };

  return (
    <div className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-xl pb-[env(safe-area-inset-bottom)]">
      <div className="relative flex flex-col gap-3 rounded-xl border border-primary/30 bg-card/95 backdrop-blur-md px-4 py-3 text-sm shadow-xl">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 pr-6 sm:pr-0">
            <div className="mt-0.5 rounded-lg bg-primary/15 p-2 text-primary shrink-0">
              <Download className="h-4 w-4" />
            </div>
            <div>
              <p className="font-semibold text-foreground">
                Nova versão do aplicativo disponível (v{update.version})
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                Atualize o aplicativo para aproveitar as melhorias mais recentes.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 pl-10 sm:pl-0">
            <Button asChild size="sm" className="h-8 gap-1.5 font-semibold">
              <a
                href={update.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleOpenDownload}
              >
                <ExternalLink className="h-3.5 w-3.5" />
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
        </div>

        {showFallback && (
          <div className="rounded-lg border border-border/80 bg-muted/60 px-3 py-2.5 text-xs space-y-2">
            <p className="text-foreground/90">
              Se o navegador não abriu automaticamente nesta versão antiga do app,
              copie ou compartilhe o link abaixo e abra no navegador:
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleCopyLink()}
                className="h-7 gap-1.5 text-xs font-medium"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Link copiado
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copiar link
                  </>
                )}
              </Button>
              {canShareLink && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleShareLink()}
                  className="h-7 gap-1.5 text-xs font-medium"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Abrir/compartilhar
                </Button>
              )}
            </div>
            <p className="break-all text-[11px] text-muted-foreground select-all">
              {update.downloadUrl}
            </p>
          </div>
        )}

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
