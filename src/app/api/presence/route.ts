import { NextRequest } from 'next/server';
import { apiJson, apiOptionsResponse, isLeaderRole, verifyCallerAuth } from '@/lib/authServer';

export async function OPTIONS(req: NextRequest) {
  return apiOptionsResponse(req);
}

export async function GET(req: NextRequest) {
  const authResult = await verifyCallerAuth(req, { requireProfile: true, requireActive: true });
  if (!authResult.ok) return authResult.response;
  const { caller } = authResult;

  const role = String(caller.userData?.role || '');
  const congId = String(caller.userData?.congregationId || '');

  if (!congId || !isLeaderRole(role)) {
    return apiJson(req, { error: 'Permissão insuficiente.' }, 403);
  }

  try {
    const usersSnap = await caller.db
      .collection('users')
      .where('congregationId', '==', congId)
      .get();

    const allowedUids = usersSnap.docs.map((d: any) => d.id);
    if (allowedUids.length === 0) {
      return apiJson(req, { presence: {} }, 200);
    }

    let presence: Record<string, { state: string; last_changed?: number }> = {};
    try {
      const rtdb = caller.admin.database();
      const statusSnap = await rtdb.ref('status').once('value');
      const allStatuses = statusSnap.val() || {};
      for (const uid of allowedUids) {
        if (allStatuses[uid]) {
          presence[uid] = {
            state: allStatuses[uid].state === 'online' ? 'online' : 'offline',
            last_changed:
              typeof allStatuses[uid].last_changed === 'number'
                ? allStatuses[uid].last_changed
                : undefined,
          };
        }
      }
    } catch {
      // Se RTDB não estiver configurado no ambiente, retorna vazio sem quebrar a tela
      presence = {};
    }

    return apiJson(req, { presence }, 200);
  } catch (err) {
    console.error('[presence] Erro ao consultar presença.');
    return apiJson(req, { error: 'Erro ao consultar presença.' }, 500);
  }
}
