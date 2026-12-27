import { NextRequest, NextResponse } from 'next/server';

export const PUSH_ANDROID_CHANNEL_ID = 'de-casa-em-casa-high';

export function sanitizeInternalLink(rawLink?: string | null): string {
  const fallback = '/dashboard/notificacoes';
  if (!rawLink || typeof rawLink !== 'string') return fallback;

  const trimmed = rawLink.trim();
  if (!trimmed || !trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }

  return trimmed;
}

export function buildAbsoluteWebLink(relativePath: string): string | null {
  const safePath = sanitizeInternalLink(relativePath);
  const rawBase =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.APP_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : '') ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '');

  if (!rawBase) return null;

  try {
    const url = new URL(safePath, rawBase.replace(/\/+$/, ''));
    if (url.protocol !== 'https:') {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function isInvalidFcmTokenError(err: any): boolean {
  const code = String(err?.code || err?.errorInfo?.code || '');
  if (
    code === 'messaging/registration-token-not-registered' ||
    code === 'messaging/invalid-registration-token'
  ) {
    return true;
  }
  const message = String(err?.message || err?.errorInfo?.message || '');
  if (code === 'messaging/invalid-argument' && /registration token/i.test(message)) {
    return true;
  }
  return false;
}

function getAllowedCorsOrigins(): Set<string> {
  const origins = new Set<string>([
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
    'http://localhost:3000',
  ]);

  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ];

  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      origins.add(new URL(candidate).origin);
    } catch {
      // ignora URL inválida
    }
  }

  return origins;
}

export function buildCorsHeaders(req: NextRequest): HeadersInit {
  const origin = req.headers.get('origin');
  if (!origin) return {};

  const allowed = getAllowedCorsOrigins();
  if (!allowed.has(origin)) {
    return { Vary: 'Origin' };
  }

  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  };
}

export function handleCorsPreflight(req: NextRequest): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: buildCorsHeaders(req),
  });
}

export interface CollectedTokens {
  tokens: string[];
  tokenToDeviceIds: Map<string, string[]>;
}

export async function collectUserFcmTokens(
  db: any,
  userId: string,
  userData: any
): Promise<CollectedTokens> {
  const tokensSet = new Set<string>(); const deviceMeta = new Map<string, { platform: string; userAgent: string }>();
  const tokenToDeviceIds = new Map<string, string[]>();

  // 1. Subcoleção users/{uid}/devices (multi-dispositivo)
  try {
    const devicesSnap = await db.collection(`users/${userId}/devices`).get();
    devicesSnap.forEach((docSnap: any) => {
      const data = docSnap.data();
      const rawToken = typeof data?.token === 'string' ? data.token.trim() : '';
      if (!rawToken) return;
      tokensSet.add(rawToken); deviceMeta.set(rawToken, { platform: String(data?.platform || ''), userAgent: String(data?.userAgent || '') });
      const list = tokenToDeviceIds.get(rawToken) || [];
      list.push(docSnap.id);
      tokenToDeviceIds.set(rawToken, list);
    });
  } catch (err: any) {
    console.warn(`[Push Server] Erro ao ler devices do usuário ${userId}:`, err?.message || err);
  }

  // 2. Campos legados fcmToken / fcmTokens (compatibilidade com contas atuais)
  if (typeof userData?.fcmToken === 'string' && userData.fcmToken.trim().length > 0) {
    tokensSet.add(userData.fcmToken.trim());
  }
  if (Array.isArray(userData?.fcmTokens)) {
    for (const tk of userData.fcmTokens) {
      if (typeof tk === 'string' && tk.trim().length > 0) {
        tokensSet.add(tk.trim());
      }
    }
  }

  return {
    tokens: (() => { const all = Array.from(tokensSet); const hasNative = all.some((t) => /android|ios|capacitor/i.test(deviceMeta.get(t)?.platform || '')); return hasNative ? all.filter((t) => { const meta = deviceMeta.get(t); return !(meta && /web/i.test(meta.platform) && /android|iphone|ipad|mobile/i.test(meta.userAgent)); }) : all; })(),
    tokenToDeviceIds,
  };
}

export async function cleanupInvalidFcmTokens(
  db: any,
  admin: any,
  userId: string,
  userData: any,
  invalidTokens: string[],
  tokenToDeviceIds: Map<string, string[]>
): Promise<number> {
  if (invalidTokens.length === 0) return 0;

  let removedCount = 0;

  // Remove documentos de dispositivos com token inválido
  for (const token of invalidTokens) {
    const deviceIds = tokenToDeviceIds.get(token) || [];
    for (const deviceId of deviceIds) {
      try {
        await db.doc(`users/${userId}/devices/${deviceId}`).delete();
        removedCount++;
      } catch (err: any) {
        console.warn(`[Push Server] Falha ao remover device inválido (${deviceId}):`, err?.message || err);
      }
    }
  }

  // Atualiza campos legados no documento do usuário sem apagar tokens válidos
  const invalidSet = new Set(invalidTokens);
  const legacyUpdates: Record<string, any> = {};

  if (Array.isArray(userData?.fcmTokens) && userData.fcmTokens.some((t: any) => typeof t === 'string' && invalidSet.has(t.trim()))) {
    legacyUpdates.fcmTokens = admin.firestore.FieldValue.arrayRemove(...invalidTokens);
    removedCount++;
  }

  if (typeof userData?.fcmToken === 'string' && invalidSet.has(userData.fcmToken.trim())) {
    const remainingValid = Array.isArray(userData?.fcmTokens)
      ? userData.fcmTokens.find((t: any) => typeof t === 'string' && t.trim().length > 0 && !invalidSet.has(t.trim()))
      : null;

    if (remainingValid) {
      legacyUpdates.fcmToken = remainingValid.trim();
    } else {
      legacyUpdates.fcmToken = admin.firestore.FieldValue.delete();
    }
  }

  if (Object.keys(legacyUpdates).length > 0) {
    try {
      await db.doc(`users/${userId}`).update(legacyUpdates);
    } catch (err: any) {
      console.warn(`[Push Server] Falha ao limpar tokens legados do usuário ${userId}:`, err?.message || err);
    }
  }

  return removedCount;
}

export interface SendFcmToUserOptions {
  userId: string;
  userData: any;
  title: string;
  body: string;
  link?: string;
  type?: string;
  notifId?: string;
  tag?: string;
  androidColor?: string; excludeUserId?: string;
}

export interface SendFcmToUserResult {
  userId: string;
  deliveredPush: boolean;
  deliveredCount: number;
  failedCount: number;
  totalTokens: number;
  removedInvalidCount: number;
  reason?: string;
}

export async function sendFcmToUser(
  db: any,
  admin: any,
  messaging: any,
  options: SendFcmToUserOptions
): Promise<SendFcmToUserResult> {
  const {
    userId,
    userData,
    title,
    body,
    link,
    type = 'general',
    notifId,
    tag,
    androidColor = '#0d9488', excludeUserId,
  } = options;

  let { tokens, tokenToDeviceIds } = await collectUserFcmTokens(db, userId, userData); if (excludeUserId && excludeUserId !== userId) { try { const senderSnap = await db.doc(`users/${excludeUserId}`).get(); const senderTokens = senderSnap.exists ? (await collectUserFcmTokens(db, excludeUserId, senderSnap.data())).tokens : []; const excluded = tokens.filter((t) => senderTokens.includes(t)); if (excluded.length > 0) { tokens = tokens.filter((t) => !senderTokens.includes(t)); await cleanupInvalidFcmTokens(db, admin, userId, userData, excluded, tokenToDeviceIds); } } catch (err: any) { console.warn('[Push Server] Falha ao excluir tokens de quem enviou:', err?.message || err); } }

  if (tokens.length === 0) {
    return {
      userId,
      deliveredPush: false,
      deliveredCount: 0,
      failedCount: 0,
      totalTokens: 0,
      removedInvalidCount: 0,
      reason: 'Nenhum token FCM registrado para este usuário.',
    };
  }

  const safeLink = sanitizeInternalLink(link);
  const httpsLink = buildAbsoluteWebLink(safeLink);
  const effectiveTag = tag || (notifId ? `dcec-${notifId}` : `dcec-${Date.now()}-${Math.floor(Math.random() * 10000)}`);

  const dataPayload: Record<string, string> = {
    title: String(title),
    body: String(body || ''),
    link: safeLink,
    click_action: safeLink,
    type: String(type),
    tag: effectiveTag,
    icon: '/images/Logo_v3.png',
  };

  if (notifId) {
    dataPayload.notifId = String(notifId);
  }

  const pushPromises = tokens.map((token) => {
    const message: any = {
      token,
      notification: {
        title: String(title),
        body: String(body || ''),
      },
      data: dataPayload,
      webpush: {
        headers: { Urgency: 'high' },
        notification: {
          title: String(title),
          body: String(body || ''),
          icon: '/images/Logo_v3.png',
          badge: '/images/De casa em casa pb.png',
          tag: effectiveTag,
          renotify: true,
          requireInteraction: true,
          data: {
            url: safeLink,
            link: safeLink,
          },
        },
        ...(httpsLink ? { fcmOptions: { link: httpsLink } } : {}),
      },
      android: {
        priority: 'high' as const,
        notification: {
          title: String(title),
          body: String(body || ''),
          icon: 'ic_launcher',
          color: androidColor,
          channelId: PUSH_ANDROID_CHANNEL_ID,
          tag: effectiveTag,
        },
      },
    };

    return messaging.send(message);
  });

  const responses = await Promise.allSettled(pushPromises);
  let deliveredCount = 0;
  let failedCount = 0;
  const invalidTokens: string[] = [];
  const failureCodes = new Set<string>();

  responses.forEach((res, idx) => {
    if (res.status === 'fulfilled') {
      deliveredCount++;
    } else {
      failedCount++;
      const err: any = res.reason;
      const code = String(err?.code || err?.errorInfo?.code || 'unknown');
      failureCodes.add(code);
      if (isInvalidFcmTokenError(err)) {
        invalidTokens.push(tokens[idx]);
      }
      // Nunca logar o valor do token FCM
      console.warn(`[Push Server] Falha no envio FCM para usuário ${userId} (código: ${code}):`, err?.message || 'Erro desconhecido');
    }
  });

  const removedInvalidCount = await cleanupInvalidFcmTokens(
    db,
    admin,
    userId,
    userData,
    invalidTokens,
    tokenToDeviceIds
  );

  let reason: string | undefined;
  if (deliveredCount === 0) {
    if (invalidTokens.length === tokens.length) {
      reason = 'Todos os tokens registrados estavam inválidos ou expirados e foram removidos. Reabra o app para renovar.';
    } else if (failureCodes.size > 0) {
      reason = `Falha do FCM ao entregar (${Array.from(failureCodes).join(', ')}).`;
    } else {
      reason = 'Nenhum dispositivo aceitou o envio push.';
    }
  }

  return {
    userId,
    deliveredPush: deliveredCount > 0,
    deliveredCount,
    failedCount,
    totalTokens: tokens.length,
    removedInvalidCount,
    ...(reason ? { reason } : {}),
  };
}
