import { auth } from '@/lib/firebase';
import { getPushApiBaseUrl } from '@/lib/pushUtils';

export interface SendPushNotificationOptions {
  userId?: string;
  userIds?: string[];
  title: string;
  body: string;
  link?: string;
  type?: string;
  notifId?: string;
  saveNotification?: boolean;
}

export interface SendPushUserResult {
  userId: string;
  deliveredPush: boolean;
  deliveredCount: number;
  failedCount?: number;
  totalTokens: number;
  removedInvalidCount?: number;
  reason?: string;
}

export interface SendPushResult {
  success: boolean;
  disabled?: boolean;
  status?: number;
  totalDelivered: number;
  totalTokens: number;
  reason?: string;
  error?: string;
  results: SendPushUserResult[];
}

export async function sendPushNotification(
  options: SendPushNotificationOptions
): Promise<SendPushResult> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      return {
        success: false,
        totalDelivered: 0,
        totalTokens: 0,
        reason: 'Nenhum usuário autenticado.',
        error: 'Nenhum usuário autenticado.',
        results: [],
      };
    }

    const { baseUrl, missingNativeUrl } = getPushApiBaseUrl();
    if (missingNativeUrl) {
      return {
        success: false,
        totalDelivered: 0,
        totalTokens: 0,
        reason: 'Variável NEXT_PUBLIC_APP_URL não configurada para o aplicativo nativo.',
        error: 'Variável NEXT_PUBLIC_APP_URL não configurada para o aplicativo nativo.',
        results: [],
      };
    }

    const idToken = await currentUser.getIdToken();
    const res = await fetch(`${baseUrl}/api/notifications/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(options),
    });

    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object') {
      return {
        success: false,
        status: res.status,
        totalDelivered: 0,
        totalTokens: 0,
        reason: `Resposta inválida do servidor (HTTP ${res.status}).`,
        error: `Resposta inválida do servidor (HTTP ${res.status}).`,
        results: [],
      };
    }

    const results: SendPushUserResult[] = Array.isArray(data.results) ? data.results : [];
    const totalDelivered =
      typeof data.totalDelivered === 'number'
        ? data.totalDelivered
        : results.reduce((sum, r) => sum + (r.deliveredCount || 0), 0);
    const totalTokens =
      typeof data.totalTokens === 'number'
        ? data.totalTokens
        : results.reduce((sum, r) => sum + (r.totalTokens || 0), 0);

    const isSuccess = res.ok && data.success === true && totalDelivered > 0;
    const reason =
      data.reason ||
      data.error ||
      results.find((r) => r.reason)?.reason ||
      (!isSuccess ? `Falha ao enviar push (HTTP ${res.status}).` : undefined);

    return {
      success: isSuccess,
      disabled: Boolean(data.disabled),
      status: res.status,
      totalDelivered,
      totalTokens,
      reason,
      error: !isSuccess ? reason : undefined,
      results,
    };
  } catch (err: any) {
    console.warn('[Push Client] Erro ao disparar notificação push via API:', err?.message || err);
    const message = err?.message || 'Erro de conexão ao chamar a API de notificações.';
    return {
      success: false,
      totalDelivered: 0,
      totalTokens: 0,
      reason: message,
      error: message,
      results: [],
    };
  }
}

export interface RegisterPushDeviceOptions {
  deviceId: string;
  token: string;
  platform: 'web' | 'pwa' | 'capacitor_android' | 'capacitor_ios';
}

export interface RegisterPushDeviceResult {
  success: boolean;
  disabled?: boolean;
  status?: number;
  error?: string;
}

export async function registerPushDevice(
  options: RegisterPushDeviceOptions
): Promise<RegisterPushDeviceResult> {
  try {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      return { success: false, error: 'Nenhum usuário autenticado.' };
    }

    const { baseUrl, missingNativeUrl } = getPushApiBaseUrl();
    if (missingNativeUrl) {
      return {
        success: false,
        error: 'Variável NEXT_PUBLIC_APP_URL não configurada para o aplicativo nativo.',
      };
    }

    const idToken = await currentUser.getIdToken();
    const res = await fetch(`${baseUrl}/api/notifications/devices`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(options),
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      return {
        success: false,
        disabled: Boolean(data?.disabled),
        status: res.status,
        error: data?.error || `Falha ao registrar dispositivo (HTTP ${res.status}).`,
      };
    }

    return { success: true, status: res.status };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || 'Erro de conexão ao registrar dispositivo.',
    };
  }
}

export interface UnregisterPushDeviceOptions {
  deviceId?: string;
  token?: string;
  timeoutMs?: number;
}

export async function unregisterPushDevice(
  options: UnregisterPushDeviceOptions
): Promise<boolean> {
  const timeoutMs = options.timeoutMs ?? 2500;
  let timer: ReturnType<typeof setTimeout> | null = null;

  try {
    const currentUser = auth.currentUser;
    if (!currentUser || currentUser.isAnonymous) return false;
    if (!options.deviceId && !options.token) return false;

    const { baseUrl, missingNativeUrl } = getPushApiBaseUrl();
    if (missingNativeUrl) return false;

    const idToken = await currentUser.getIdToken();
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), timeoutMs);

    const res = await fetch(`${baseUrl}/api/notifications/devices`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        ...(options.deviceId ? { deviceId: options.deviceId } : {}),
        ...(options.token ? { token: options.token } : {}),
      }),
      signal: controller.signal,
    });

    return res.ok;
  } catch (err: any) {
    console.warn('[Push Client] Não foi possível desvincular dispositivo no logout:', err?.message || err);
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}