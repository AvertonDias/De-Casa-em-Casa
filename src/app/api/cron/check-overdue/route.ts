import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { format } from 'date-fns';
import { initializeAdmin } from '@/lib/firebaseAdmin';
import { isTerritoryOverdue } from '@/lib/utils';
import { sendFcmToUser } from '@/lib/pushServer';

export const dynamic = 'force-dynamic';

// Exige CRON_SECRET no header Authorization: Bearer <CRON_SECRET> (fail closed).
// Configure CRON_SECRET nas variáveis de ambiente da Vercel; a Vercel envia o header
// automaticamente para os jobs configurados em vercel.json.
function isAuthorizedCronRequest(req: NextRequest): boolean {
  const expected = process.env.CRON_SECRET;
  if (!expected) {
    console.error('[Cron Overdue] CRON_SECRET não configurado no ambiente.');
    return false;
  }

  const authHeader = req.headers.get('authorization') || '';
  const provided = `Bearer ${expected}`;

  const a = Buffer.from(authHeader);
  const b = Buffer.from(provided);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function GET(req: NextRequest) {
  if (!isAuthorizedCronRequest(req)) {
    return NextResponse.json({ success: false, error: 'Não autorizado.' }, { status: 401 });
  }
  return handleCheckOverdue();
}

export async function POST(req: NextRequest) {
  if (!isAuthorizedCronRequest(req)) {
    return NextResponse.json({ success: false, error: 'Não autorizado.' }, { status: 401 });
  }
  return handleCheckOverdue();
}

async function handleCheckOverdue() {
  try {
    const { admin, error: initError, code: adminCode, userMessage, missingVars } = await initializeAdmin();
    if (!admin) {
      const msg =
        userMessage ||
        initError?.message ||
        'Servidor sem credencial do Firebase Admin: configure GOOGLE_APPLICATION_CREDENTIALS_JSON.';
      return NextResponse.json(
        {
          success: false,
          code: adminCode || 'FIREBASE_ADMIN_NOT_CONFIGURED',
          missingVars: missingVars || ['GOOGLE_APPLICATION_CREDENTIALS_JSON'],
          error: msg,
          reason: msg,
        },
        { status: 503 }
      );
    }

    const db = admin.firestore();
    const messaging = admin.messaging();

    const congregationsSnap = await db.collection('congregations').get();
    let checkedCount = 0;
    let overdueCount = 0;
    let skippedAlreadyNotified = 0;
    let pushSentCount = 0;
    let deliveredDevicesTotal = 0;
    let failedCount = 0;
    let noTokensCount = 0;
    let removedInvalidTokensCount = 0;

    for (const congDoc of congregationsSnap.docs) {
      const congId = congDoc.id;
      const territoriesSnap = await db
        .collection(`congregations/${congId}/territories`)
        .where('status', '==', 'designado')
        .get();

      for (const terrDoc of territoriesSnap.docs) {
        checkedCount++;
        const t = terrDoc.data();
        const territoryId = terrDoc.id;
        const assignment = t.assignment;

        if (!assignment || !assignment.uid || !assignment.dueDate) continue;

        const assignedUserId: string = assignment.uid;
        if (assignedUserId.startsWith('custom_')) continue;

        let dueDateObj: Date | null = null;
        if (assignment.dueDate.toDate && typeof assignment.dueDate.toDate === 'function') {
          dueDateObj = assignment.dueDate.toDate();
        } else if (assignment.dueDate._seconds) {
          dueDateObj = new Date(assignment.dueDate._seconds * 1000);
        } else if (typeof assignment.dueDate === 'string' || typeof assignment.dueDate === 'number') {
          dueDateObj = new Date(assignment.dueDate);
        }

        if (!dueDateObj || isNaN(dueDateObj.getTime())) continue;
        if (!isTerritoryOverdue(dueDateObj)) continue;

        overdueCount++;

        // Dedupe por ciclo de designação (território + data de devolução)
        const cycleKey = format(dueDateObj, 'yyyy-MM-dd');
        const notifId = `overdue_${territoryId}_${cycleKey}`;
        const notifRef = db.doc(`users/${assignedUserId}/notifications/${notifId}`);
        const notifSnap = await notifRef.get();

        // Só pula se já houve entrega push confirmada para este ciclo
        if (notifSnap.exists && notifSnap.data()?.pushDelivered === true) {
          skippedAlreadyNotified++;
          continue;
        }

        const userDoc = await db.doc(`users/${assignedUserId}`).get();
        if (!userDoc.exists) {
          failedCount++;
          continue;
        }

        const dateFormatted = format(dueDateObj, 'dd/MM/yyyy');
        const notifTitle = 'Território Atrasado! ⏰';
        const notifBody = `O prazo de devolução do território "${t.number} - ${t.name}" venceu em ${dateFormatted}. Por favor, faça a devolução.`;
        const notifLink = '/dashboard/meus-territorios';

        // 1. Tenta enviar o push primeiro; só marca como avisado se ao menos 1 envio for aceito pelo FCM
        const pushResult = await sendFcmToUser(db, admin, messaging, {
          userId: assignedUserId,
          userData: userDoc.data(),
          title: notifTitle,
          body: notifBody,
          link: notifLink,
          type: 'territory_overdue',
          notifId,
          tag: notifId,
          androidColor: '#d97706',
        });

        removedInvalidTokensCount += pushResult.removedInvalidCount;

        if (pushResult.totalTokens === 0) {
          noTokensCount++;
          continue;
        }

        if (pushResult.deliveredCount <= 0) {
          failedCount++;
          // Não marca pushDelivered=true para permitir nova tentativa no próximo cron
          continue;
        }

        // 2. Push aceito por pelo menos 1 dispositivo -> grava/marca o aviso deste ciclo sem duplicar
        const now = admin.firestore.FieldValue.serverTimestamp();
        const existingData = notifSnap.exists ? notifSnap.data() : null;

        await notifRef.set(
          {
            title: notifTitle,
            body: notifBody,
            link: notifLink,
            type: 'territory_overdue',
            territoryId,
            cycleKey,
            isRead: existingData?.isRead ?? false,
            createdAt: existingData?.createdAt ?? now,
            pushDelivered: true,
            pushDeliveredCount: pushResult.deliveredCount,
            pushSentAt: now,
          },
          { merge: true }
        );

        pushSentCount++;
        deliveredDevicesTotal += pushResult.deliveredCount;
      }
    }

    return NextResponse.json({
      success: true,
      timestamp: new Date().toISOString(),
      checkedCount,
      overdueCount,
      skippedAlreadyNotified,
      pushSentCount,
      deliveredDevicesTotal,
      noTokensCount,
      failedCount,
      removedInvalidTokensCount,
    });
  } catch (error: any) {
    console.error('[Cron Overdue] Erro ao verificar territórios atrasados:', error?.message || error);
    return NextResponse.json(
      { success: false, error: 'Erro interno ao verificar territórios atrasados.' },
      { status: 500 }
    );
  }
}