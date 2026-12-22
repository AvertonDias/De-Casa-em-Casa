import { NextRequest } from 'next/server';
import { apiJson, apiOptionsResponse, verifyCallerAuth } from '@/lib/authServer';

export async function OPTIONS(req: NextRequest) {
  return apiOptionsResponse(req);
}

export async function POST(req: NextRequest) {
  // Permite usuário autenticado não anônimo sem perfil ainda (ou recusado sem vínculo ativo)
  const authResult = await verifyCallerAuth(req, { requireProfile: false, requireActive: false });
  if (!authResult.ok) return authResult.response;
  const { caller } = authResult;

  if (caller.userData && caller.userData.congregationId) {
    return apiJson(
      req,
      { error: 'Esta conta já está vinculada a uma congregação.' },
      409
    );
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return apiJson(req, { error: 'Requisição inválida.' }, 400);
  }

  const congNumber = typeof body?.congregationNumber === 'string'
    ? body.congregationNumber.replace(/\D/g, '').trim()
    : '';
  const congName = typeof body?.congregationName === 'string' ? body.congregationName.trim() : '';
  const userName = typeof body?.userName === 'string' ? body.userName.trim() : '';
  const whatsapp = typeof body?.whatsapp === 'string' ? body.whatsapp.trim() : '';
  const acceptedLGPD = Boolean(body?.acceptedLGPD);

  if (!congNumber || congNumber.length > 12) {
    return apiJson(req, { error: 'Número da congregação inválido.' }, 400);
  }
  if (congName.length < 2 || congName.length > 120) {
    return apiJson(req, { error: 'Nome da congregação inválido.' }, 400);
  }
  if (userName.length < 2 || userName.length > 120) {
    return apiJson(req, { error: 'Nome do usuário inválido.' }, 400);
  }
  if (whatsapp.length > 30) {
    return apiJson(req, { error: 'WhatsApp inválido.' }, 400);
  }
  if (!acceptedLGPD) {
    return apiJson(req, { error: 'É necessário aceitar os termos de uso.' }, 400);
  }
  if (!caller.email) {
    return apiJson(req, { error: 'A conta precisa ter um e-mail associado.' }, 400);
  }

  const { db, admin } = caller;
  const FieldValue = admin.firestore.FieldValue;

  try {
    const existingCong = await db
      .collection('congregations')
      .where('number', '==', congNumber)
      .limit(1)
      .get();

    if (!existingCong.empty) {
      return apiJson(
        req,
        { error: 'Já existe uma congregação cadastrada com este número.' },
        409
      );
    }

    const congRef = db.collection('congregations').doc();
    const userRef = db.doc(`users/${caller.uid}`);
    const auditRef = congRef.collection('auditLogs').doc();

    await db.runTransaction(async (tx: any) => {
      const userSnap = await tx.get(userRef);
      if (userSnap.exists && userSnap.data()?.congregationId) {
        throw new Error('USER_ALREADY_LINKED');
      }

      const dupCheck = await tx.get(
        db.collection('congregations').where('number', '==', congNumber).limit(1)
      );
      if (!dupCheck.empty) {
        throw new Error('CONG_EXISTS');
      }

      tx.set(congRef, {
        number: congNumber,
        name: congName,
        totalHouses: 0,
        totalHousesDone: 0,
        territoryCount: 0,
        ruralTerritoryCount: 0,
        createdByUid: caller.uid,
        createdAt: FieldValue.serverTimestamp(),
        lastUpdate: FieldValue.serverTimestamp(),
      });

      tx.set(userRef, {
        uid: caller.uid,
        name: userName,
        email: caller.email,
        whatsapp,
        congregationId: congRef.id,
        role: 'Administrador',
        status: 'ativo',
        acceptedLGPD: true,
        acceptedLGPDAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        lastSeen: FieldValue.serverTimestamp(),
      });

      tx.set(auditRef, {
        userId: caller.uid,
        userName,
        action: 'CONGREGATION_CREATED',
        details: `Criou a congregação ${congName} (Nº ${congNumber}).`,
        timestamp: FieldValue.serverTimestamp(),
      });
    });

    return apiJson(
      req,
      {
        success: true,
        congregationId: congRef.id,
        role: 'Administrador',
        status: 'ativo',
      },
      201
    );
  } catch (err: any) {
    if (err?.message === 'USER_ALREADY_LINKED') {
      return apiJson(req, { error: 'Esta conta já está vinculada a uma congregação.' }, 409);
    }
    if (err?.message === 'CONG_EXISTS') {
      return apiJson(req, { error: 'Já existe uma congregação cadastrada com este número.' }, 409);
    }
    console.error('[congregations/create] Erro ao criar congregação.');
    return apiJson(req, { error: 'Não foi possível criar a congregação agora.' }, 500);
  }
}
