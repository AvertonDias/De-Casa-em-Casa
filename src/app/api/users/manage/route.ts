import { NextRequest } from 'next/server';
import {
  ALLOWED_STATUSES,
  ASSIGNABLE_ROLES,
  apiJson,
  apiOptionsResponse,
  isAdminRole,
  isSafeFirestoreId,
  verifyCallerAuth,
} from '@/lib/authServer';

export async function OPTIONS(req: NextRequest) {
  return apiOptionsResponse(req);
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

async function countOtherActiveAdmins(tx: any, db: any, congId: string, excludeUid: string): Promise<number> {
  const adminsQuery = db
    .collection('users')
    .where('congregationId', '==', congId)
    .where('role', '==', 'Administrador')
    .where('status', '==', 'ativo');
  const snap = await tx.get(adminsQuery);
  return snap.docs.filter((d: any) => d.id !== excludeUid).length;
}

export async function POST(req: NextRequest) {
  const authResult = await verifyCallerAuth(req, { requireProfile: true, requireActive: true });
  if (!authResult.ok) return authResult.response;
  const { caller } = authResult;

  const callerRole = String(caller.userData?.role || '');
  const congId = String(caller.userData?.congregationId || '');
  const callerName = String(caller.userData?.name || 'Administrador');

  if (!congId || !isAdminRole(callerRole)) {
    return apiJson(
      req,
      { error: 'Somente Administradores ativos da congregação podem gerenciar usuários.' },
      403
    );
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return apiJson(req, { error: 'Requisição inválida.' }, 400);
  }

  const action = String(body?.action || '');
  const { db, admin } = caller;
  const FieldValue = admin.firestore.FieldValue;

  if (action === 'cleanup_inactive') {
    try {
      const snap = await db.collection('users').where('congregationId', '==', congId).get();
      const cutoffMs = Date.now() - 365 * MS_PER_DAY;
      const deletedNames: string[] = [];

      for (const docSnap of snap.docs) {
        if (docSnap.id === caller.uid) continue;
        const data = docSnap.data() || {};
        // Nunca exclui automaticamente um Administrador ativo
        if (data.role === 'Administrador' && data.status === 'ativo') continue;

        const lastSeenMs =
          data.lastSeen?.toMillis?.() ??
          (typeof data.lastSeen?.seconds === 'number' ? data.lastSeen.seconds * 1000 : null) ??
          data.createdAt?.toMillis?.() ??
          (typeof data.createdAt?.seconds === 'number' ? data.createdAt.seconds * 1000 : null);

        const isOver365 = lastSeenMs !== null ? lastSeenMs < cutoffMs : data.status === 'inativo';
        if (!isOver365) continue;

        try {
          await deleteUserSubcollectionsAndAuth(db, admin, docSnap.id, data.email);
          await db.doc(`users/${docSnap.id}`).delete();
          await db.collection(`congregations/${congId}/auditLogs`).add({
            userId: caller.uid,
            userName: callerName,
            action: 'AUTO_CLEANUP_INACTIVE_USERS',
            details: `Exclusão automática de usuário inativo há mais de 365 dias: ${data.name || docSnap.id}.`,
            metadata: { deletedUserId: docSnap.id, reason: 'inactive_over_365_days' },
            timestamp: FieldValue.serverTimestamp(),
          });
          deletedNames.push(String(data.name || 'Sem nome'));
        } catch (delErr) {
          console.warn('[users/manage] Falha na limpeza de um usuário inativo.');
        }
      }

      return apiJson(req, { success: true, deletedNames }, 200);
    } catch (err) {
      console.error('[users/manage] Erro na limpeza de inativos.');
      return apiJson(req, { error: 'Falha ao executar limpeza de inativos.' }, 500);
    }
  }

  const targetUserId = body?.userId;
  if (!isSafeFirestoreId(targetUserId)) {
    return apiJson(req, { error: 'Identificador de usuário inválido.' }, 400);
  }

  const targetRef = db.doc(`users/${targetUserId}`);
  const auditRef = db.collection(`congregations/${congId}/auditLogs`).doc();

  try {
    if (action === 'approve') {
      const requestedRole = String(body?.role || 'Publicador');
      if (!ASSIGNABLE_ROLES.includes(requestedRole as any)) {
        return apiJson(req, { error: 'Papel inicial inválido.' }, 400);
      }

      const result = await db.runTransaction(async (tx: any) => {
        const snap = await tx.get(targetRef);
        if (!snap.exists) throw Object.assign(new Error('NOT_FOUND'), { code: 404 });
        const data = snap.data() || {};
        if (data.congregationId !== congId) {
          throw Object.assign(new Error('CROSS_CONG'), { code: 403 });
        }

        tx.update(targetRef, {
          status: 'ativo',
          role: requestedRole,
          approvedByUid: caller.uid,
          approvedByName: callerName,
          approvedAt: FieldValue.serverTimestamp(),
          roleUpdatedByUid: caller.uid,
          roleUpdatedByName: callerName,
          roleUpdatedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(auditRef, {
          userId: caller.uid,
          userName: callerName,
          action: 'USER_APPROVED',
          details: `Aprovou o acesso de ${data.name || targetUserId} com papel ${requestedRole}.`,
          metadata: { editedUserId: targetUserId, newRole: requestedRole },
          timestamp: FieldValue.serverTimestamp(),
        });

        return { name: data.name || '', role: requestedRole };
      });

      return apiJson(req, { success: true, ...result }, 200);
    }

    if (action === 'reject') {
      await db.runTransaction(async (tx: any) => {
        const snap = await tx.get(targetRef);
        if (!snap.exists) throw Object.assign(new Error('NOT_FOUND'), { code: 404 });
        const data = snap.data() || {};
        if (data.congregationId !== congId) {
          throw Object.assign(new Error('CROSS_CONG'), { code: 403 });
        }
        if (data.status !== 'pendente') {
          throw Object.assign(new Error('ONLY_PENDING'), { code: 400 });
        }

        tx.update(targetRef, {
          status: 'rejeitado',
          approvedByUid: caller.uid,
          approvedByName: callerName,
          approvedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(auditRef, {
          userId: caller.uid,
          userName: callerName,
          action: 'USER_REJECTED',
          details: `Recusou a solicitação de acesso de ${data.name || targetUserId}.`,
          metadata: { editedUserId: targetUserId },
          timestamp: FieldValue.serverTimestamp(),
        });
      });

      return apiJson(req, { success: true }, 200);
    }

    if (action === 'update') {
      const updatesInput = body?.data && typeof body.data === 'object' ? body.data : {};
      const nextName = updatesInput.name !== undefined ? String(updatesInput.name).trim() : undefined;
      const nextWhatsapp = updatesInput.whatsapp !== undefined ? String(updatesInput.whatsapp).trim() : undefined;
      const nextEmail = updatesInput.email !== undefined ? String(updatesInput.email).trim().toLowerCase() : undefined;
      const nextRole = updatesInput.role !== undefined ? String(updatesInput.role) : undefined;
      const nextStatus = updatesInput.status !== undefined ? String(updatesInput.status) : undefined;

      if (nextName !== undefined && (nextName.length < 2 || nextName.length > 120)) {
        return apiJson(req, { error: 'Nome inválido.' }, 400);
      }
      if (nextWhatsapp !== undefined && nextWhatsapp.length > 30) {
        return apiJson(req, { error: 'WhatsApp inválido.' }, 400);
      }
      if (nextEmail !== undefined && (nextEmail.length < 5 || nextEmail.length > 160 || !nextEmail.includes('@'))) {
        return apiJson(req, { error: 'E-mail inválido.' }, 400);
      }
      if (nextRole !== undefined && !ASSIGNABLE_ROLES.includes(nextRole as any)) {
        return apiJson(req, { error: 'Papel inválido.' }, 400);
      }
      if (nextStatus !== undefined && !ALLOWED_STATUSES.includes(nextStatus as any)) {
        return apiJson(req, { error: 'Status inválido.' }, 400);
      }

      await db.runTransaction(async (tx: any) => {
        const snap = await tx.get(targetRef);
        if (!snap.exists) throw Object.assign(new Error('NOT_FOUND'), { code: 404 });
        const data = snap.data() || {};
        if (data.congregationId !== congId) {
          throw Object.assign(new Error('CROSS_CONG'), { code: 403 });
        }

        const effectiveRole = nextRole ?? data.role;
        const effectiveStatus = nextStatus ?? data.status;

        const wasActiveAdmin = data.role === 'Administrador' && data.status === 'ativo';
        const willRemainActiveAdmin = effectiveRole === 'Administrador' && effectiveStatus === 'ativo';

        if (wasActiveAdmin && !willRemainActiveAdmin) {
          const otherAdmins = await countOtherActiveAdmins(tx, db, congId, targetUserId);
          if (otherAdmins < 1) {
            throw Object.assign(new Error('LAST_ADMIN'), { code: 409 });
          }
        }

        const patch: Record<string, any> = {
          updatedAt: FieldValue.serverTimestamp(),
        };
        const changes: string[] = [];

        if (nextName !== undefined && nextName !== data.name) {
          patch.name = nextName;
          changes.push('nome');
        }
        if (nextWhatsapp !== undefined && nextWhatsapp !== data.whatsapp) {
          patch.whatsapp = nextWhatsapp;
          changes.push('whatsapp');
        }
        if (nextEmail !== undefined && nextEmail !== data.email) {
          patch.email = nextEmail;
          changes.push('e-mail');
        }
        if (nextRole !== undefined && nextRole !== data.role) {
          patch.role = nextRole;
          patch.roleUpdatedByUid = caller.uid;
          patch.roleUpdatedByName = callerName;
          patch.roleUpdatedAt = FieldValue.serverTimestamp();
          changes.push(`papel: ${data.role} -> ${nextRole}`);
        }
        if (nextStatus !== undefined && nextStatus !== data.status) {
          patch.status = nextStatus;
          if (nextStatus === 'ativo' && data.status === 'pendente') {
            patch.approvedByUid = caller.uid;
            patch.approvedByName = callerName;
            patch.approvedAt = FieldValue.serverTimestamp();
          }
          changes.push(`status: ${data.status} -> ${nextStatus}`);
        }

        tx.update(targetRef, patch);
        tx.set(auditRef, {
          userId: caller.uid,
          userName: callerName,
          action: data.status === 'pendente' && effectiveStatus === 'ativo' ? 'USER_APPROVED' : 'USER_EDITED',
          details: `Alterou ${data.name || targetUserId}${changes.length ? ` [${changes.join(' | ')}]` : ''}.`,
          metadata: { editedUserId: targetUserId },
          timestamp: FieldValue.serverTimestamp(),
        });
      });

      return apiJson(req, { success: true }, 200);
    }

    if (action === 'delete') {
      if (targetUserId === caller.uid) {
        return apiJson(req, { error: 'Você não pode excluir a própria conta por aqui.' }, 400);
      }

      const deletedMeta = await db.runTransaction(async (tx: any) => {
        const snap = await tx.get(targetRef);
        if (!snap.exists) throw Object.assign(new Error('NOT_FOUND'), { code: 404 });
        const data = snap.data() || {};
        if (data.congregationId !== congId) {
          throw Object.assign(new Error('CROSS_CONG'), { code: 403 });
        }

        if (data.role === 'Administrador' && data.status === 'ativo') {
          const otherAdmins = await countOtherActiveAdmins(tx, db, congId, targetUserId);
          if (otherAdmins < 1) {
            throw Object.assign(new Error('LAST_ADMIN'), { code: 409 });
          }
        }

        tx.delete(targetRef);
        tx.set(auditRef, {
          userId: caller.uid,
          userName: callerName,
          action: 'USER_DELETED',
          details: `Excluiu permanentemente o usuário ${data.name || targetUserId}.`,
          metadata: { deletedUserId: targetUserId },
          timestamp: FieldValue.serverTimestamp(),
        });

        return { email: typeof data.email === 'string' ? data.email : '' };
      });

      await deleteUserSubcollectionsAndAuth(db, admin, targetUserId, deletedMeta.email);
      return apiJson(req, { success: true }, 200);
    }

    return apiJson(req, { error: 'Ação inválida.' }, 400);
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') {
      return apiJson(req, { error: 'Usuário não encontrado.' }, 404);
    }
    if (err?.message === 'CROSS_CONG') {
      return apiJson(req, { error: 'Você não pode gerenciar usuários de outra congregação.' }, 403);
    }
    if (err?.message === 'LAST_ADMIN') {
      return apiJson(
        req,
        { error: 'Não é permitido rebaixar, desativar ou excluir o último Administrador ativo da congregação.' },
        409
      );
    }
    if (err?.message === 'ONLY_PENDING') {
      return apiJson(req, { error: 'Apenas solicitações pendentes podem ser recusadas.' }, 400);
    }
    console.error('[users/manage] Erro ao gerenciar usuário.');
    return apiJson(req, { error: 'Erro ao atualizar usuário.' }, 500);
  }
}

async function deleteUserSubcollectionsAndAuth(db: any, admin: any, uid: string, email?: string) {
  try {
    const devicesSnap = await db.collection(`users/${uid}/devices`).get();
    const batch = db.batch();
    devicesSnap.docs.forEach((d: any) => batch.delete(d.ref));
    if (!devicesSnap.empty) await batch.commit();
  } catch {
    // continua limpeza
  }
  try {
    const notifsSnap = await db.collection(`users/${uid}/notifications`).get();
    const batch = db.batch();
    notifsSnap.docs.forEach((d: any) => batch.delete(d.ref));
    if (!notifsSnap.empty) await batch.commit();
  } catch {
    // continua limpeza
  }
  if (email) {
    try {
      await db.doc(`loginAttempts/${email.toLowerCase().trim()}`).delete();
    } catch {
      // ignora
    }
  }
  try {
    await admin.auth().deleteUser(uid);
  } catch {
    // ignora se usuário já foi removido do Auth
  }
}
