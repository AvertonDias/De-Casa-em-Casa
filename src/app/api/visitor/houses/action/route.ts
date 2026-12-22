import { NextRequest } from 'next/server';
import {
  apiJson,
  apiOptionsResponse,
  isSafeFirestoreId,
  verifyVisitorRequest,
} from '@/lib/authServer';

export async function OPTIONS(req: NextRequest) {
  return apiOptionsResponse(req);
}

function sanitizeVisitorName(raw: unknown): string {
  const clean = typeof raw === 'string' ? raw.trim().slice(0, 60) : '';
  if (!clean) return 'Visitante (Visitante)';
  return clean.includes('(Visitante)') ? clean : `${clean} (Visitante)`;
}

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return apiJson(req, { error: 'Requisição inválida.' }, 400);
  }

  const congParam = typeof body?.congregationId === 'string' ? body.congregationId : undefined;
  const terrParam = typeof body?.territoryId === 'string' ? body.territoryId : undefined;
  const quadraId = body?.quadraId;
  const action = String(body?.action || '');

  if (!isSafeFirestoreId(quadraId)) {
    return apiJson(req, { error: 'Quadra inválida.' }, 400);
  }

  const check = await verifyVisitorRequest(req, congParam, terrParam);
  if (!check.ok) return check.response;

  const { db, admin, session } = check;
  const FieldValue = admin.firestore.FieldValue;
  const Timestamp = admin.firestore.Timestamp;

  const visitorLabel = sanitizeVisitorName(body?.visitorName);
  const visitorActorId = `visitor_${session.tokenId}`;

  const congRef = db.doc(`congregations/${session.congregationId}`);
  const terrRef = congRef.collection('territories').doc(session.territoryId);
  const quadraRef = terrRef.collection('quadras').doc(quadraId);
  const casasRef = quadraRef.collection('casas');
  const historyRef = terrRef.collection('activityHistory');

  try {
    if (action === 'toggleStatus') {
      const casaId = body?.casaId;
      const newStatus = Boolean(body?.newStatus);
      if (!isSafeFirestoreId(casaId)) {
        return apiJson(req, { error: 'Casa inválida.' }, 400);
      }

      const result = await db.runTransaction(async (tx: any) => {
        const [congSnap, terrSnap, quadraSnap, casaSnap] = await Promise.all([
          tx.get(congRef),
          tx.get(terrRef),
          tx.get(quadraRef),
          tx.get(casasRef.doc(casaId)),
        ]);

        if (!terrSnap.exists || !quadraSnap.exists || !casaSnap.exists) {
          throw Object.assign(new Error('NOT_FOUND'), { code: 404 });
        }

        const casaData = casaSnap.data() || {};
        const oldStatus = Boolean(casaData.status);
        if (oldStatus === newStatus) {
          return { unchanged: true, status: oldStatus };
        }

        const delta = newStatus ? 1 : -1;
        const terrData = terrSnap.data() || {};
        const qData = quadraSnap.data() || {};
        const cData = congSnap.exists ? congSnap.data() || {} : {};

        const newQuadraDone = Math.max(0, Number(qData.housesDone || 0) + delta);
        const newTerrDone = Math.max(0, Number(terrData.stats?.housesDone || 0) + delta);
        const newTerrTotal = Number(terrData.stats?.totalHouses || 0);

        const casaPatch: Record<string, any> = { status: newStatus };
        let activityLogId: string | null = null;

        if (newStatus) {
          const newActRef = historyRef.doc();
          activityLogId = newActRef.id;
          tx.set(newActRef, {
            type: 'work',
            activityDate: Timestamp.now(),
            description: `Casa ${casaData.number || ''} do território ${terrData.number || ''} foi feita.`,
            userId: visitorActorId,
            userName: visitorLabel,
            isVisitor: true,
            visitorTokenId: session.tokenId,
            createdAt: FieldValue.serverTimestamp(),
          });
          casaPatch.lastWorkedBy = { uid: visitorActorId, name: visitorLabel };
          casaPatch.activityLogId = newActRef.id;
        } else {
          casaPatch.lastWorkedBy = FieldValue.delete();
          casaPatch.activityLogId = FieldValue.delete();
          const newActRef = historyRef.doc();
          tx.set(newActRef, {
            type: 'unmark',
            activityDate: Timestamp.now(),
            description: `Desmarcou a casa ${casaData.number || ''} na ${qData.name || 'quadra'}.`,
            userId: visitorActorId,
            userName: visitorLabel,
            isVisitor: true,
            visitorTokenId: session.tokenId,
            createdAt: FieldValue.serverTimestamp(),
          });
        }

        tx.update(casasRef.doc(casaId), casaPatch);
        tx.update(quadraRef, { housesDone: newQuadraDone, lastUpdate: FieldValue.serverTimestamp() });
        tx.update(terrRef, {
          'stats.housesDone': newTerrDone,
          progress: newTerrTotal > 0 ? newTerrDone / newTerrTotal : 0,
          lastUpdate: FieldValue.serverTimestamp(),
          ...(newStatus ? { lastWorkedAt: FieldValue.serverTimestamp() } : {}),
        });
        if (congSnap.exists) {
          tx.update(congRef, {
            totalHousesDone: Math.max(0, Number(cData.totalHousesDone || 0) + delta),
            lastUpdate: FieldValue.serverTimestamp(),
          });
        }

        return { status: newStatus, activityLogId };
      });

      return apiJson(req, { success: true, ...result }, 200);
    }

    if (action === 'add') {
      const number = String(body?.number || '').trim().toUpperCase().slice(0, 30);
      const observations = String(body?.observations || '').trim().slice(0, 300);
      const status = Boolean(body?.status);

      if (!number) {
        return apiJson(req, { error: 'Informe o número da casa.' }, 400);
      }

      const result = await db.runTransaction(async (tx: any) => {
        const [congSnap, terrSnap, quadraSnap] = await Promise.all([
          tx.get(congRef),
          tx.get(terrRef),
          tx.get(quadraRef),
        ]);

        if (!terrSnap.exists || !quadraSnap.exists) {
          throw Object.assign(new Error('NOT_FOUND'), { code: 404 });
        }

        const terrData = terrSnap.data() || {};
        const qData = quadraSnap.data() || {};
        const cData = congSnap.exists ? congSnap.data() || {} : {};
        const newCasaRef = casasRef.doc();

        const casaDoc: Record<string, any> = {
          number,
          observations,
          status,
          order: Number(qData.totalHouses || 0),
          createdAt: FieldValue.serverTimestamp(),
        };

        if (status) {
          const newActRef = historyRef.doc();
          tx.set(newActRef, {
            type: 'work',
            activityDate: Timestamp.now(),
            description: `Casa ${number} do território ${terrData.number || ''} foi adicionada e feita.`,
            userId: visitorActorId,
            userName: visitorLabel,
            isVisitor: true,
            visitorTokenId: session.tokenId,
            createdAt: FieldValue.serverTimestamp(),
          });
          casaDoc.lastWorkedBy = { uid: visitorActorId, name: visitorLabel };
          casaDoc.activityLogId = newActRef.id;
        }

        tx.set(newCasaRef, casaDoc);

        const newQuadraTotal = Number(qData.totalHouses || 0) + 1;
        const newQuadraDone = Number(qData.housesDone || 0) + (status ? 1 : 0);
        const newTerrTotal = Number(terrData.stats?.totalHouses || 0) + 1;
        const newTerrDone = Number(terrData.stats?.housesDone || 0) + (status ? 1 : 0);

        tx.update(quadraRef, {
          totalHouses: newQuadraTotal,
          housesDone: newQuadraDone,
          lastUpdate: FieldValue.serverTimestamp(),
        });
        tx.update(terrRef, {
          'stats.totalHouses': newTerrTotal,
          'stats.housesDone': newTerrDone,
          progress: newTerrTotal > 0 ? newTerrDone / newTerrTotal : 0,
          lastUpdate: FieldValue.serverTimestamp(),
          ...(status ? { lastWorkedAt: FieldValue.serverTimestamp() } : {}),
        });
        if (congSnap.exists) {
          tx.update(congRef, {
            totalHouses: Number(cData.totalHouses || 0) + 1,
            totalHousesDone: Number(cData.totalHousesDone || 0) + (status ? 1 : 0),
            lastUpdate: FieldValue.serverTimestamp(),
          });
        }

        return { id: newCasaRef.id };
      });

      return apiJson(req, { success: true, ...result }, 201);
    }

    if (action === 'edit') {
      const casaId = body?.casaId;
      const number = String(body?.number || '').trim().toUpperCase().slice(0, 30);
      const observations = String(body?.observations || '').trim().slice(0, 300);

      if (!isSafeFirestoreId(casaId) || !number) {
        return apiJson(req, { error: 'Dados da casa inválidos.' }, 400);
      }

      const casaRef = casasRef.doc(casaId);
      const [casaSnap, quadraSnap] = await Promise.all([casaRef.get(), quadraRef.get()]);
      if (!casaSnap.exists || !quadraSnap.exists) {
        return apiJson(req, { error: 'Casa não encontrada nesta quadra.' }, 404);
      }

      const prev = casaSnap.data() || {};
      await casaRef.update({ number, observations });

      await historyRef.add({
        type: 'edit',
        activityDate: Timestamp.now(),
        description: `Editou a casa ${prev.number || number} (${quadraSnap.data()?.name || 'quadra'}).`,
        userId: visitorActorId,
        userName: visitorLabel,
        isVisitor: true,
        visitorTokenId: session.tokenId,
        createdAt: FieldValue.serverTimestamp(),
      });

      return apiJson(req, { success: true }, 200);
    }

    if (action === 'delete') {
      const casaId = body?.casaId;
      if (!isSafeFirestoreId(casaId)) {
        return apiJson(req, { error: 'Casa inválida.' }, 400);
      }

      await db.runTransaction(async (tx: any) => {
        const [congSnap, terrSnap, quadraSnap, casaSnap] = await Promise.all([
          tx.get(congRef),
          tx.get(terrRef),
          tx.get(quadraRef),
          tx.get(casasRef.doc(casaId)),
        ]);

        if (!terrSnap.exists || !quadraSnap.exists || !casaSnap.exists) {
          throw Object.assign(new Error('NOT_FOUND'), { code: 404 });
        }

        const casaData = casaSnap.data() || {};
        const wasDone = Boolean(casaData.status);
        const terrData = terrSnap.data() || {};
        const qData = quadraSnap.data() || {};
        const cData = congSnap.exists ? congSnap.data() || {} : {};

        tx.delete(casasRef.doc(casaId));

        const newQuadraTotal = Math.max(0, Number(qData.totalHouses || 0) - 1);
        const newQuadraDone = Math.max(0, Number(qData.housesDone || 0) - (wasDone ? 1 : 0));
        const newTerrTotal = Math.max(0, Number(terrData.stats?.totalHouses || 0) - 1);
        const newTerrDone = Math.max(0, Number(terrData.stats?.housesDone || 0) - (wasDone ? 1 : 0));

        tx.update(quadraRef, {
          totalHouses: newQuadraTotal,
          housesDone: newQuadraDone,
          lastUpdate: FieldValue.serverTimestamp(),
        });
        tx.update(terrRef, {
          'stats.totalHouses': newTerrTotal,
          'stats.housesDone': newTerrDone,
          progress: newTerrTotal > 0 ? newTerrDone / newTerrTotal : 0,
          lastUpdate: FieldValue.serverTimestamp(),
        });
        if (congSnap.exists) {
          tx.update(congRef, {
            totalHouses: Math.max(0, Number(cData.totalHouses || 0) - 1),
            totalHousesDone: Math.max(0, Number(cData.totalHousesDone || 0) - (wasDone ? 1 : 0)),
            lastUpdate: FieldValue.serverTimestamp(),
          });
        }

        const newActRef = historyRef.doc();
        tx.set(newActRef, {
          type: 'delete',
          activityDate: Timestamp.now(),
          description: `Removeu a casa ${casaData.number || ''} da ${qData.name || 'quadra'}.`,
          userId: visitorActorId,
          userName: visitorLabel,
          isVisitor: true,
          visitorTokenId: session.tokenId,
          createdAt: FieldValue.serverTimestamp(),
        });
      });

      return apiJson(req, { success: true }, 200);
    }

    if (action === 'reorder') {
      const orderedIds: unknown[] = Array.isArray(body?.orderedIds) ? body.orderedIds : [];
      if (orderedIds.length === 0 || orderedIds.length > 1000) {
        return apiJson(req, { error: 'Lista de ordem inválida.' }, 400);
      }
      if (!orderedIds.every((id) => isSafeFirestoreId(id))) {
        return apiJson(req, { error: 'Identificadores de casa inválidos.' }, 400);
      }

      const [quadraSnap, existingCasasSnap] = await Promise.all([
        quadraRef.get(),
        casasRef.get(),
      ]);
      if (!quadraSnap.exists) {
        return apiJson(req, { error: 'Quadra não encontrada.' }, 404);
      }

      const validIds = new Set(existingCasasSnap.docs.map((d: any) => d.id));
      const batch = db.batch();
      let orderIdx = 0;
      for (const id of orderedIds as string[]) {
        if (!validIds.has(id)) continue;
        batch.update(casasRef.doc(id), { order: orderIdx++ });
      }
      batch.set(historyRef.doc(), {
        type: 'reorder',
        activityDate: Timestamp.now(),
        description: `Reordenou a sequência de casas na ${quadraSnap.data()?.name || 'quadra'}.`,
        userId: visitorActorId,
        userName: visitorLabel,
        isVisitor: true,
        visitorTokenId: session.tokenId,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();

      return apiJson(req, { success: true }, 200);
    }

    return apiJson(req, { error: 'Ação não permitida para visitante.' }, 403);
  } catch (err: any) {
    if (err?.message === 'NOT_FOUND') {
      return apiJson(req, { error: 'Registro não encontrado neste território.' }, 404);
    }
    console.error('[visitor/houses/action] Erro na operação.');
    return apiJson(req, { error: 'Não foi possível concluir a ação.' }, 500);
  }
}
