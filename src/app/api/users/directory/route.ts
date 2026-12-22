import { NextRequest } from 'next/server';
import {
  apiJson,
  apiOptionsResponse,
  isAdminRole,
  isLeaderRole,
  verifyCallerAuth,
} from '@/lib/authServer';

export async function OPTIONS(req: NextRequest) {
  return apiOptionsResponse(req);
}

export async function GET(req: NextRequest) {
  const authResult = await verifyCallerAuth(req, { requireProfile: true, requireActive: true });
  if (!authResult.ok) return authResult.response;
  const { caller } = authResult;

  const role = String(caller.userData?.role || '');
  const congId = String(caller.userData?.congregationId || '');

  // Publicador e Ajudante não têm acesso à listagem de usuários
  if (!congId || !isLeaderRole(role)) {
    return apiJson(req, { error: 'Permissão insuficiente para listar usuários.' }, 403);
  }

  const isAdmin = isAdminRole(role);

  try {
    const snap = await caller.db
      .collection('users')
      .where('congregationId', '==', congId)
      .get();

    const users = snap.docs.map((docSnap: any) => {
      const data = docSnap.data() || {};
      const lastSeenMs =
        data.lastSeen?.toMillis?.() ??
        (typeof data.lastSeen?.seconds === 'number' ? data.lastSeen.seconds * 1000 : null);

      // Dados mínimos: nunca retorna fcmToken/fcmTokens.
      // E-mail apenas para Administrador. WhatsApp apenas para liderança (designação).
      return {
        uid: docSnap.id,
        name: typeof data.name === 'string' ? data.name : '',
        role: typeof data.role === 'string' ? data.role : 'Publicador',
        status: typeof data.status === 'string' ? data.status : 'pendente',
        photoURL: typeof data.photoURL === 'string' ? data.photoURL : null,
        congregationId: congId,
        lastSeenMs,
        whatsapp: typeof data.whatsapp === 'string' ? data.whatsapp : '',
        ...(isAdmin ? { email: typeof data.email === 'string' ? data.email : '' } : {}),
      };
    });

    users.sort((a: any, b: any) => a.name.localeCompare(b.name));

    const pendingCount = users.filter((u: any) => u.status === 'pendente').length;

    return apiJson(req, { users, pendingCount }, 200);
  } catch (err) {
    console.error('[users/directory] Erro ao listar diretório.');
    return apiJson(req, { error: 'Não foi possível carregar os usuários.' }, 500);
  }
}
