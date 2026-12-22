import { NextRequest } from 'next/server';
import {
  apiJson,
  apiOptionsResponse,
  isAdminRole,
  isLeaderRole,
  isSafeFirestoreId,
  verifyCallerAuth,
} from '@/lib/authServer';

export async function OPTIONS(req: NextRequest) {
  return apiOptionsResponse(req);
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ tokenId: string }> | { tokenId: string } }
) {
  const authResult = await verifyCallerAuth(req, { requireProfile: true, requireActive: true });
  if (!authResult.ok) return authResult.response;
  const { caller } = authResult;

  const params = await Promise.resolve(context.params);
  const tokenId = params?.tokenId;
  if (!isSafeFirestoreId(tokenId)) {
    return apiJson(req, { error: 'Token inválido.' }, 400);
  }

  const congId = String(caller.userData?.congregationId || '');
  const role = String(caller.userData?.role || '');
  const callerName = String(caller.userData?.name || 'Usuário');

  if (!congId) {
    return apiJson(req, { error: 'Permissão insuficiente.' }, 403);
  }

  try {
    const tokenRef = caller.db.doc(`congregations/${congId}/visitorTokens/${tokenId}`);
    const snap = await tokenRef.get();
    if (!snap.exists) {
      return apiJson(req, { error: 'Link de visitante não encontrado.' }, 404);
    }

    const data = snap.data() || {};
    const isCreator = data.createdByUid === caller.uid;
    if (!isCreator && !isLeaderRole(role) && !isAdminRole(role)) {
      return apiJson(
        req,
        { error: 'Você só pode revogar links criados por você ou se for liderança.' },
        403
      );
    }

    const FieldValue = caller.admin.firestore.FieldValue;
    await tokenRef.update({
      revokedAt: FieldValue.serverTimestamp(),
      revokedByUid: caller.uid,
    });

    await caller.db.collection(`congregations/${congId}/auditLogs`).add({
      userId: caller.uid,
      userName: callerName,
      action: 'VISITOR_LINK_REVOKED',
      details: `Revogou um link de visitante do território ${data.territoryId || ''}.`,
      metadata: { territoryId: data.territoryId || '', tokenId },
      timestamp: FieldValue.serverTimestamp(),
    });

    return apiJson(req, { success: true }, 200);
  } catch (err) {
    console.error('[visitor/tokens DELETE] Erro ao revogar token.');
    return apiJson(req, { error: 'Erro ao revogar link de visitante.' }, 500);
  }
}
