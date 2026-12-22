import { Capacitor } from '@capacitor/core';

export const PUSH_ANDROID_CHANNEL_ID = 'de-casa-em-casa-high';
export const PUSH_ANDROID_CHANNEL_NAME = 'Alertas de Território';
const DEVICE_ID_STORAGE_KEY = 'dcec_push_device_id';

export function normalizeRelativeLink(rawLink?: string | null): string {
  const fallback = '/dashboard/notificacoes';
  if (!rawLink || typeof rawLink !== 'string') return fallback;

  const trimmed = rawLink.trim();
  if (!trimmed) return fallback;

  // Bloqueia esquemas inseguros (javascript:, data:, etc.)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return fallback;
      }
      if (typeof window !== 'undefined' && parsed.origin !== window.location.origin) {
        return fallback;
      }
      return `${parsed.pathname}${parsed.search}${parsed.hash}` || fallback;
    } catch {
      return fallback;
    }
  }

  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }

  return trimmed;
}

export function getPushApiBaseUrl(): { baseUrl: string; missingNativeUrl: boolean } {
  if (!Capacitor.isNativePlatform()) {
    return { baseUrl: '', missingNativeUrl: false };
  }

  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configured) {
    return { baseUrl: '', missingNativeUrl: true };
  }

  try {
    const parsed = new URL(configured);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { baseUrl: '', missingNativeUrl: true };
    }
    return { baseUrl: configured.replace(/\/+$/, ''), missingNativeUrl: false };
  } catch {
    return { baseUrl: '', missingNativeUrl: true };
  }
}

export function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') {
    return 'server-unknown';
  }

  try {
    const existing = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9._:-]{6,128}$/.test(existing)) {
      return existing;
    }
  } catch {
    // localStorage indisponível
  }

  let newId = '';
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      newId = `dev_${crypto.randomUUID()}`;
    }
  } catch {
    // fallback abaixo
  }

  if (!newId) {
    newId = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  }

  try {
    window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, newId);
  } catch {
    // ignora falha de escrita no storage
  }

  return newId;
}

export function getDevicePlatform(): 'web' | 'pwa' | 'capacitor_android' | 'capacitor_ios' {
  if (typeof window === 'undefined') return 'web';
  if (Capacitor.isNativePlatform()) {
    const platform = Capacitor.getPlatform();
    return platform === 'ios' ? 'capacitor_ios' : 'capacitor_android';
  }

  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    (window.navigator as { standalone?: boolean }).standalone === true;

  return isStandalone ? 'pwa' : 'web';
}

export function isValidDeviceId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._:-]{6,128}$/.test(value);
}
