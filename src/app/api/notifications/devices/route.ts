import { NextRequest, NextResponse } from 'next/server';
import { initializeAdmin } from '@/lib/firebaseAdmin';
import { buildCorsHeaders, handleCorsPreflight } from '@/lib/pushServer';
import { isValidDeviceId } from '@/lib/pushUtils';

export const dynamic = 'force-dynamic';

const ALLOWED_PLATFORMS = new Set(['web', 'pwa', 'capacitor_android', 'capacitor_ios']);

export async function OPTIONS(req: NextRequest) {
  return handleCorsPreflight(req);
}

async function authenticateRequest(req: NextRequest, corsHeaders: HeadersInit) {
  const authHeader = req.headers.get('authorization') || '';
  const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!idToken) {
    return {
      errorResponse: NextResponse.json(
        { success: false, error: 'Não autenticado.' },
        { status: 401, headers: corsHeaders }
      ),
    };
  }

  const { admin, error: initError, code: adminCode, userMessage, missingVars } = await initializeAdmin();
  if (!admin) {
    const msg =
      userMessage ||
      initError?.message ||
      'Servidor sem credencial do Firebase Admin: configure GOOGLE_APPLICATION_CREDENTIALS_JSON.';
    return {
      errorResponse: NextResponse.json(
        {
          success: false,
          disabled: true,
          code: adminCode || 'FIREBASE_ADMIN_NOT_CONFIGURED',
          missingVars: missingVars || ['GOOGLE_APPLICATION_CREDENTIALS_JSON'],
          error: msg,
        },
        { status: 503, headers: corsHeaders }
      ),
    };
  }

  try {
    const decoded = await admin.auth().verifyIdToken(idToken);
    if (decoded?.firebase?.sign_in_provider === 'anonymous') {
      return {
        errorResponse: NextResponse.json(
          { success: false, error: 'Contas anônimas não podem gerenciar dispositivos.' },
          { status: 403, headers: corsHeaders }
        ),
      };
    }
    return { admin, callerUid: decoded.uid as string };
  } catch {
    return {
      errorResponse: NextResponse.json(
        { success: false, error: 'Token de autenticação inválido ou expirado.' },
        { status: 401, headers: corsHeaders }
      ),
    };
  }
}

function buildLegacyTokenCleanupUpdate(
  admin: any,
  userData: Record<string, any> | undefined,
  tokensToRemove: string[]
): Record<string, any> {
  if (!userData || tokensToRemove.length === 0) return {};

  const removeSet = new Set(tokensToRemove);
  const updates: Record<string, any> = {};

  if (
    Array.isArray(userData.fcmTokens) &&
    userData.fcmTokens.some((t: unknown) => typeof t === 'string' && removeSet.has(t.trim()))
  ) {
    updates.fcmTokens = admin.firestore.FieldValue.arrayRemove(...tokensToRemove);
  }

  if (typeof userData.fcmToken === 'string' && removeSet.has(userData.fcmToken.trim())) {
    const remainingValid = Array.isArray(userData.fcmTokens)
      ? userData.fcmTokens.find(
          (t: unknown) => typeof t === 'string' && t.trim().length > 0 && !removeSet.has(t.trim())
        )
      : undefined;

    if (typeof remainingValid === 'string' && remainingValid.trim().length > 0) {
      updates.fcmToken = remainingValid.trim();
    } else {
      updates.fcmToken = admin.firestore.FieldValue.delete();
    }
  }

  return updates;
}

/**
 * Remove o mesmo token FCM de outros usuários (coleção devices e campos legados fcmToken/fcmTokens)
 * para evitar que troca de conta no mesmo aparelho entregue push para o usuário errado.
 * Best-effort: nunca bloqueia o registro do usuário atual; nunca loga o valor do token.
 */
async function detachTokenFromOtherUsers(
  db: any,
  admin: any,
  callerUid: string,
  cleanToken: string
): Promise<{ removedOtherDevices: number; updatedOtherUsers: number }> {
  let removedOtherDevices = 0;
  const affectedUserIds = new Set<string>();
  const otherUsersToUpdate = new Map<string, any>();

  // 1. Subcoleções users/{otherUid}/devices via collectionGroup
  try {
    const devicesSnap = await db
      .collectionGroup('devices')
      .where('token', '==', cleanToken)
      .get();

    const deletePromises: Promise<any>[] = [];
    devicesSnap.forEach((docSnap: any) => {
      const ownerUid = docSnap.ref.parent?.parent?.id;
      if (!ownerUid || ownerUid === callerUid) return;
      affectedUserIds.add(ownerUid);
      deletePromises.push(
        docSnap.ref
          .delete()
          .then(() => {
            removedOtherDevices++;
          })
          .catch((err: any) => {
            console.warn(
              `[Push Devices API] Falha ao remover device duplicado de outro usuário (${ownerUid}):`,
              err?.message || err
            );
          })
      );
    });

    await Promise.all(deletePromises);
  } catch (err: any) {
    console.warn(
      '[Push Devices API] Falha ao buscar collectionGroup(devices) para desduplicar token:',
      err?.message || err
    );
  }

  // 2. Campo legado users.fcmToken
  try {
    const legacySingleSnap = await db
      .collection('users')
      .where('fcmToken', '==', cleanToken)
      .get();

    legacySingleSnap.forEach((docSnap: any) => {
      if (docSnap.id === callerUid) return;
      otherUsersToUpdate.set(docSnap.id, docSnap);
    });
  } catch (err: any) {
    console.warn(
      '[Push Devices API] Falha ao buscar users.fcmToken para desduplicar token:',
      err?.message || err
    );
  }

  // 3. Campo legado users.fcmTokens
  try {
    const legacyArraySnap = await db
      .collection('users')
      .where('fcmTokens', 'array-contains', cleanToken)
      .get();

    legacyArraySnap.forEach((docSnap: any) => {
      if (docSnap.id === callerUid) return;
      otherUsersToUpdate.set(docSnap.id, docSnap);
    });
  } catch (err: any) {
    console.warn(
      '[Push Devices API] Falha ao buscar users.fcmTokens para desduplicar token:',
      err?.message || err
    );
  }

  let updatedOtherUsers = 0;
  for (const [otherUid, docSnap] of Array.from(otherUsersToUpdate.entries())) {
    const updates = buildLegacyTokenCleanupUpdate(admin, docSnap.data(), [cleanToken]);
    if (Object.keys(updates).length === 0) continue;
    try {
      await docSnap.ref.update(updates);
      updatedOtherUsers++;
      affectedUserIds.add(otherUid);
    } catch (err: any) {
      console.warn(
        `[Push Devices API] Falha ao limpar token legado de outro usuário (${otherUid}):`,
        err?.message || err
      );
    }
  }

  if (removedOtherDevices > 0 || updatedOtherUsers > 0) {
    console.info(
      `[Push Devices API] Token desvinculado de ${affectedUserIds.size} outro(s) usuário(s) ` +
        `(devices removidos: ${removedOtherDevices}, perfis limpos: ${updatedOtherUsers}).`
    );
  }

  return { removedOtherDevices, updatedOtherUsers };
}

export async function POST(req: NextRequest) {
  const corsHeaders = buildCorsHeaders(req);

  try {
    const authResult = await authenticateRequest(req, corsHeaders);
    if (authResult.errorResponse) return authResult.errorResponse;
    const { admin, callerUid } = authResult;

    let body: any;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'JSON inválido ou corpo vazio.' },
        { status: 400, headers: corsHeaders }
      );
    }

    const { deviceId, token, platform } = body || {};

    if (!isValidDeviceId(deviceId)) {
      return NextResponse.json(
        { success: false, error: 'Identificador de dispositivo inválido.' },
        { status: 400, headers: corsHeaders }
      );
    }

    if (typeof token !== 'string' || token.trim().length < 10) {
      return NextResponse.json(
        { success: false, error: 'Token push inválido.' },
        { status: 400, headers: corsHeaders }
      );
    }

    const cleanToken = token.trim();
    const safePlatform =
      typeof platform === 'string' && ALLOWED_PLATFORMS.has(platform) ? platform : 'web';

    const db = admin.firestore();
    const userRef = db.doc(`users/${callerUid}`);
    const userSnap = await userRef.get();
    if (!userSnap.exists) {
      return NextResponse.json(
        { success: false, error: 'Usuário não encontrado.' },
        { status: 404, headers: corsHeaders }
      );
    }

    // Desvincula este token de quaisquer outras contas antes de associar à conta atual
    await detachTokenFromOtherUsers(db, admin, callerUid, cleanToken);

    const now = admin.firestore.FieldValue.serverTimestamp();
    const deviceRef = db.doc(`users/${callerUid}/devices/${deviceId}`);

    // Grava o token por dispositivo (via Admin SDK)
    await deviceRef.set(
      {
        deviceId,
        token: cleanToken,
        platform: safePlatform,
        updatedAt: now,
        lastSeenAt: now,
      },
      { merge: true }
    );

    // Mantém campos legados atualizados sem apagar tokens de outros dispositivos do mesmo usuário
    await userRef.update({
      fcmToken: cleanToken,
      fcmTokens: admin.firestore.FieldValue.arrayUnion(cleanToken),
      pushNotificationsEnabled: true,
      notificationPromptHandled: true,
      pushSubscriptionUpdated: now,
    });

    return NextResponse.json(
      { success: true, deviceId, platform: safePlatform },
      { status: 200, headers: corsHeaders }
    );
  } catch (error: any) {
    console.error('[Push Devices API] Erro ao registrar dispositivo:', error?.message || error);
    return NextResponse.json(
      { success: false, error: 'Erro interno ao registrar dispositivo.' },
      { status: 500, headers: corsHeaders }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const corsHeaders = buildCorsHeaders(req);

  try {
    const authResult = await authenticateRequest(req, corsHeaders);
    if (authResult.errorResponse) return authResult.errorResponse;
    const { admin, callerUid } = authResult;

    let body: any = {};
    try {
      const text = await req.text();
      if (text.trim()) {
        body = JSON.parse(text);
      }
    } catch {
      body = {};
    }

    const deviceIdParam = body?.deviceId ?? req.nextUrl.searchParams.get('deviceId');
    const cleanDeviceId = isValidDeviceId(deviceIdParam) ? deviceIdParam : undefined;
    const cleanToken =
      typeof body?.token === 'string' && body.token.trim().length >= 10
        ? body.token.trim()
        : undefined;

    if (!cleanDeviceId && !cleanToken) {
      return NextResponse.json(
        { success: false, error: 'deviceId ou token é obrigatório.' },
        { status: 400, headers: corsHeaders }
      );
    }

    const db = admin.firestore();
    const tokensToRemoveSet = new Set<string>();
    if (cleanToken) {
      tokensToRemoveSet.add(cleanToken);
    }

    let removedDevices = 0;

    // 1. Remove o documento do device específico do callerUid (e descobre o token associado)
    if (cleanDeviceId) {
      const deviceRef = db.doc(`users/${callerUid}/devices/${cleanDeviceId}`);
      const deviceSnap = await deviceRef.get();
      if (deviceSnap.exists) {
        const storedToken = deviceSnap.data()?.token;
        if (typeof storedToken === 'string' && storedToken.trim().length > 0) {
          tokensToRemoveSet.add(storedToken.trim());
        }
        await deviceRef.delete();
        removedDevices++;
      }
    }

    const tokensToRemove = Array.from(tokensToRemoveSet);

    // 2. Remove quaisquer outros docs em users/${callerUid}/devices com o mesmo token
    if (tokensToRemove.length > 0) {
      for (const tk of tokensToRemove) {
        const dupSnap = await db
          .collection(`users/${callerUid}/devices`)
          .where('token', '==', tk)
          .get();

        for (const docSnap of dupSnap.docs) {
          await docSnap.ref.delete();
          removedDevices++;
        }
      }
    }

    // 3. Limpa campos legados fcmToken / fcmTokens apenas no documento do callerUid
    let removedLegacy = false;
    if (tokensToRemove.length > 0) {
      const userRef = db.doc(`users/${callerUid}`);
      const userSnap = await userRef.get();
      if (userSnap.exists) {
        const updates = buildLegacyTokenCleanupUpdate(admin, userSnap.data(), tokensToRemove);
        if (Object.keys(updates).length > 0) {
          await userRef.update(updates);
          removedLegacy = true;
        }
      }
    }

    return NextResponse.json(
      { success: true, removedDevices, removedLegacy },
      { status: 200, headers: corsHeaders }
    );
  } catch (error: any) {
    console.error('[Push Devices API] Erro ao desvincular dispositivo:', error?.message || error);
    return NextResponse.json(
      { success: false, error: 'Erro interno ao desvincular dispositivo.' },
      { status: 500, headers: corsHeaders }
    );
  }
}
