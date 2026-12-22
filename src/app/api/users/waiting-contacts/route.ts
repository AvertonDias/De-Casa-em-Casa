import { NextRequest } from 'next/server';
import { apiJson, apiOptionsResponse, isLeaderRole, verifyCallerAuth } from '@/lib/authServer';

export async function OPTIONS(req: NextRequest) {
  return apiOptionsResponse(req);
}

export async function GET(req: NextRequest) {
  // Permitido apenas ao próprio usuário autenticado com perfil pendente
  const authResult = await verifyCallerAuth(req, { requireProfile: true, requireActive: false });
  if (!authResult.ok) return authResult.response;
  const { caller } = authResult;

  const status = String(caller.userData?.status || '');
  const congId = String(caller.userData?.congregationId || '');

  if (!congId || !['pendente', 'ativo'].includes(status)) {
    return apiJson(req, { error: 'Acesso não permitido.' }, 403);
  }

  try {
    const congSnap = await caller.db.doc(`congregations/${congId}`).get();
    const congData = congSnap.exists ? congSnap.data() || {} : {};

    const usersSnap = await caller.db
      .collection('users')
      .where('congregationId', '==', congId)
      .where('status', '==', 'ativo')
      .get();

    const managers = usersSnap.docs
      .map((docSnap: any) => {
        const d = docSnap.data() || {};
        return {
          uid: docSnap.id,
          name: typeof d.name === 'string' ? d.name : '',
          role: typeof d.role === 'string' ? d.role : '',
          whatsapp: typeof d.whatsapp === 'string' ? d.whatsapp : '',
        };
      })
      .filter((u: any) => isLeaderRole(u.role) && (u.role === 'Administrador' || u.role === 'Dirigente' || u.role === 'Ancião'))
      .map((u: any) => ({
        uid: u.uid,
        name: u.name,
        whatsapp: u.whatsapp || undefined,
      }));

    return apiJson(
      req,
      {
        congregationName: typeof congData.name === 'string' ? congData.name : '',
        pendingTemplate:
          typeof congData.whatsappTemplates?.pendingApproval === 'string'
            ? congData.whatsappTemplates.pendingApproval
            : null,
        managers,
      },
      200
    );
  } catch (err) {
    console.error('[users/waiting-contacts] Erro ao buscar contatos.');
    return apiJson(req, { error: 'Não foi possível buscar os contatos da congregação.' }, 500);
  }
}
