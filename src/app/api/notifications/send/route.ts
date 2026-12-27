import { NextRequest, NextResponse } from 'next/server';
import { initializeAdmin } from '@/lib/firebaseAdmin';
import {
  buildCorsHeaders,
  handleCorsPreflight,
  sanitizeInternalLink,
  sendFcmToUser,
  type SendFcmToUserResult,
} from '@/lib/pushServer';
import { isLeaderRole } from '@/lib/authServer';

export const dynamic = 'force-dynamic';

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
          totalDelivered: 0,
          totalTokens: 0,
          reason: msg,
          error: msg,
          results: [],
        },
        { status: 503, headers: corsHeaders }
      );
    }

    let callerUid: string;
    try {
      const decoded = await admin.auth().verifyIdToken(idToken);
      if (decoded?.firebase?.sign_in_provider === 'anonymous') {
        return NextResponse.json(
          { success: false, error: 'Contas anônimas não podem enviar notificações.' },
          { status: 403, headers: corsHeaders }
        );
      }
      callerUid = decoded.uid;
    } catch {
      return NextResponse.json(
        { success: false, error: 'Token inválido ou expirado.' },
        { status: 401, headers: corsHeaders }
      );
    }

    const db = admin.firestore();
    const messaging = admin.messaging();

    const callerDoc = await db.doc(`users/${callerUid}`).get();
    if (!callerDoc.exists) {
      return NextResponse.json(
        { success: false, error: 'Usuário não encontrado.' },
        { status: 403, headers: corsHeaders }
      );
    }

    const callerData = callerDoc.data();
    const callerCongregationId: string | undefined = callerData?.congregationId;
    if (callerData?.status !== 'ativo' || !callerCongregationId) {
      return NextResponse.json(
        { success: false, error: 'Usuário sem permissão para enviar notificações.' },
        { status: 403, headers: corsHeaders }
      );
    }

    let reqBody: any;
    try {
      reqBody = await req.json();
    } catch {
      return NextResponse.json(
        { success: false, error: 'JSON inválido ou corpo vazio no request.' },
        { status: 400, headers: corsHeaders }
      );
    }

    const {
      userId,
      userIds,
      title,
      message,
      body: messageBody,
      link,
      type,
      notifId,
      saveNotification,
    } = reqBody || {};

    const contentBody = typeof (message || messageBody) === 'string' ? (message || messageBody) : '';
    const targetLink = sanitizeInternalLink(link);
    const requestedRaw: unknown[] = Array.isArray(userIds)
      ? userIds
      : typeof userId === 'string' && userId.trim()
        ? [userId.trim()]
        : [];

    const requestedTargets = Array.from(
      new Set(requestedRaw.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).map((id) => id.trim()))
    );

    if (requestedTargets.length === 0 || typeof title !== 'string' || !title.trim()) {
      return NextResponse.json(
        { success: false, error: 'userId/userIds e title são obrigatórios.' },
        { status: 400, headers: corsHeaders }
      );
    }

    const cleanTitle = title.trim();
    const cleanNotifId = typeof notifId === 'string' && notifId.trim().length > 0 ? notifId.trim() : undefined;
    const notifType = typeof type === 'string' && type.trim().length > 0 ? type.trim() : 'general';

    // Padronização de escrita única:
    // Se o cliente já gravou a notificação interna e enviou notifId (ou pediu saveNotification: false),
    // a API apenas envia o push e NÃO duplica o documento na subcoleção notifications.
    const shouldWriteFirestore = !cleanNotifId && saveNotification !== false;

    const callerIsLeader = isLeaderRole(String(callerData?.role || ''));
    const results: SendFcmToUserResult[] = [];
    let forbiddenCount = 0;

    for (const targetUserId of requestedTargets) {
      if (targetUserId !== callerUid && !callerIsLeader) {
        forbiddenCount++;
        results.push({
          userId: targetUserId,
          deliveredPush: false,
          deliveredCount: 0,
          failedCount: 0,
          totalTokens: 0,
          removedInvalidCount: 0,
          reason: 'Permissão insuficiente para enviar notificações para outros usuários.',
        });
        continue;
      }

      try {
        const targetDoc = await db.doc(`users/${targetUserId}`).get();
        if (!targetDoc.exists) {
          results.push({
            userId: targetUserId,
            deliveredPush: false,
            deliveredCount: 0,
            failedCount: 0,
            totalTokens: 0,
            removedInvalidCount: 0,
            reason: 'Usuário alvo não encontrado.',
          });
          continue;
        }

        const targetData = targetDoc.data();
        if (targetData?.congregationId !== callerCongregationId) {
          results.push({
            userId: targetUserId,
            deliveredPush: false,
            deliveredCount: 0,
            failedCount: 0,
            totalTokens: 0,
            removedInvalidCount: 0,
            reason: 'Usuário fora da sua congregação.',
          });
          continue;
        }

        let effectiveNotifId = cleanNotifId;

        if (shouldWriteFirestore) {
          const notifDocRef = await db.collection(`users/${targetUserId}/notifications`).add({
            title: cleanTitle,
            body: contentBody,
            message: contentBody,
            link: targetLink,
            type: notifType,
            isRead: false,
            read: false,
            createdAt: admin.firestore.FieldValue.serverTimestamp(),
          });
          effectiveNotifId = notifDocRef.id;
        }

        const pushResult = await sendFcmToUser(db, admin, messaging, {
          userId: targetUserId,
          userData: targetData,
          title: cleanTitle,
          body: contentBody,
          link: targetLink,
          type: notifType,
          notifId: effectiveNotifId, excludeUserId: callerUid,
        });

        results.push(pushResult);
      } catch (userErr: any) {
        console.warn(`[Push API] Erro ao processar para o usuário ${targetUserId}:`, userErr?.message || userErr);
        results.push({
          userId: targetUserId,
          deliveredPush: false,
          deliveredCount: 0,
          failedCount: 0,
          totalTokens: 0,
          removedInvalidCount: 0,
          reason: 'Erro interno no processamento do usuário.',
        });
      }
    }

    const totalDelivered = results.reduce((sum, r) => sum + (r.deliveredCount || 0), 0);
    const totalTokens = results.reduce((sum, r) => sum + (r.totalTokens || 0), 0);
    const success = totalDelivered > 0;

    if (!success) {
      const firstReason =
        results.find((r) => r.reason)?.reason ||
        (totalTokens === 0
          ? 'Nenhum dispositivo registrado para receber push.'
          : 'Nenhum dispositivo aceitou o envio push.');

      const status =
        forbiddenCount === requestedTargets.length
          ? 403
          : totalTokens === 0
            ? 422
            : 502;

      return NextResponse.json(
        {
          success: false,
          totalDelivered,
          totalTokens,
          reason: firstReason,
          error: firstReason,
          results,
        },
        { status, headers: corsHeaders }
      );
    }

    return NextResponse.json(
      {
        success: true,
        totalDelivered,
        totalTokens,
        results,
      },
      { status: 200, headers: corsHeaders }
    );
  } catch (error: any) {
    console.error('[Push API] Erro ao processar endpoint de notificação:', error?.message || error);
    return NextResponse.json(
      {
        success: false,
        totalDelivered: 0,
        totalTokens: 0,
        error: 'Erro interno ao processar notificação.',
        results: [],
      },
      { status: 500, headers: corsHeaders }
    );
  }
}
