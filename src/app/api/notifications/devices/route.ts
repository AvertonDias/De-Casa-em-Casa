import { NextRequest, NextResponse } from 'next/server';
import { initializeAdmin } from '@/lib/firebaseAdmin';
import { buildCorsHeaders, handleCorsPreflight } from '@/lib/pushServer';
import { isValidDeviceId } from '@/lib/pushUtils';

export const dynamic = 'force-dynamic';

const ALLOWED_PLATFORMS = new Set(['web', 'pwa', 'capacitor_android', 'capacitor_ios']);

export async function OPTIONS(req: NextRequest) {
  return handleCorsPreflight(req);
}

export async function POST(req: NextRequest) {
  const corsHeaders = buildCorsHeaders(req);

  try {
    const authHeader = req.headers.get('authorization') || '';
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!idToken) {
      return NextResponse.json(
        { success: false, error: 'Não autenticado.' },
        { status: 401, headers: corsHeaders }
      );
    }

    const { admin, error: initError, code: adminCode, userMessage, missingVars } = await initializeAdmin();
    if (!admin) {
      const msg =
        userMessage ||
        initError?.message ||
        'Servidor sem credencial do Firebase Admin: configure GOOGLE_APPLICATION_CREDENTIALS_JSON.';
      return NextResponse.json(
        {
          success: false,
          disabled: true,
          code: adminCode || 'FIREBASE_ADMIN_NOT_CONFIGURED',
          missingVars: missingVars || ['GOOGLE_APPLICATION_CREDENTIALS_JSON'],
          error: msg,
        },
        { status: 503, headers: corsHeaders }
      );
    }

    let callerUid: string;
    try {
      const decoded = await admin.auth().verifyIdToken(idToken);
      if (decoded?.firebase?.sign_in_provider === 'anonymous') {
        return NextResponse.json(
          { success: false, error: 'Contas anônimas não podem registrar dispositivos.' },
          { status: 403, headers: corsHeaders }
        );
      }
      callerUid = decoded.uid;
    } catch {
      return NextResponse.json(
        { success: false, error: 'Token de autenticação inválido ou expirado.' },
        { status: 401, headers: corsHeaders }
      );
    }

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

    const now = admin.firestore.FieldValue.serverTimestamp();
    const deviceRef = db.doc(`users/${callerUid}/devices/${deviceId}`);

    // Grava o token por dispositivo (sem alterar regras do Firestore, via Admin SDK)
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

    // Mantém campos legados atualizados sem apagar tokens de outros dispositivos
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
