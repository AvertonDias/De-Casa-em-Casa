import { NextRequest } from 'next/server';
import {
  DEFAULT_VISITOR_TOKEN_DAYS,
  apiJson,
  apiOptionsResponse,
  generateRawVisitorToken,
  hasConfiguredVisitorSessionSecret,
  hashVisitorToken,
  isActiveMemberRole,
  isSafeFirestoreId,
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
  const territoryId = req.nextUrl.searchParams.get('territoryId') || '';

  if (!congId || !isActiveMemberRole(role)) {
    return apiJson(req, { error: 'Permissão insuficiente.' }, 403);
  }
  if (!isSafeFirestoreId(territoryId)) {
    return apiJson(req, { error: 'Território inválido.' }, 400);
  }

  try {
    const snap = await caller.db
      .collection(`congregations/${congId}/visitorTokens`)
      .where('territoryId', '==', territoryId)
      .get();

    const tokens = snap.docs
      .map((d: any) => {
        const data = d.data() || {};
        const createdAtMs =
          data.createdAt?.toMillis?.() ??
          (typeof data.createdAt?.seconds === 'number' ? data.createdAt.seconds * 1000 : null);
        const expiresAtMs =
          data.expiresAt?.toMillis?.() ??
          (typeof data.expiresAt?.seconds === 'number' ? data.expiresAt.seconds * 1000 : null);
        const revokedAtMs =
          data.revokedAt?.toMillis?.() ??
          (typeof data.revokedAt?.seconds === 'number' ? data.revokedAt.seconds * 1000 : null);

        // Nunca retorna token bruto ou hash
        return {
          tokenId: d.id,
          createdByName: typeof data.createdByName === 'string' ? data.createdByName : '',
          createdAtMs,
          expiresAtMs,
          revokedAtMs,
          active: !revokedAtMs && (expiresAtMs === null || expiresAtMs > Date.now()),
        };
      })
      .sort((a: any, b: any) => (b.createdAtMs || 0) - (a.createdAtMs || 0));

    return apiJson(req, { tokens }, 200);
  } catch (err) {
    console.error('[visitor/tokens GET] Erro ao listar tokens.');
    return apiJson(req, { error: 'Erro ao carregar links de visitante.' }, 500);
  }
}

export async function POST(req: NextRequest) {
  const authResult = await verifyCallerAuth(req, { requireProfile: true, requireActive: true });
  if (!authResult.ok) return authResult.response;
  const { caller } = authResult;

  const role = String(caller.userData?.role || '');
  const congId = String(caller.userData?.congregationId || '');
  const callerName = String(caller.userData?.name || 'Membro');

  if (!congId || !isActiveMemberRole(role)) {
    return apiJson(req, { error: 'Permissão insuficiente para gerar link de visitante.' }, 403);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return apiJson(req, { error: 'Requisição inválida.' }, 400);
  }

  const territoryId = body?.territoryId;
  if (!isSafeFirestoreId(territoryId)) {
    return apiJson(req, { error: 'Território inválido.' }, 400);
  }

  const requestedDays = Number(body?.expiresInDays);
  const expiresInDays =
    Number.isFinite(requestedDays) && requestedDays >= 1 && requestedDays <= 90
      ? Math.floor(requestedDays)
      : DEFAULT_VISITOR_TOKEN_DAYS;

  try {
    const territorySnap = await caller.db
      .doc(`congregations/${congId}/territories/${territoryId}`)
      .get();

    if (!territorySnap.exists) {
      return apiJson(req, { error: 'Território não encontrado na sua congregação.' }, 404);
    }

    const rawToken = generateRawVisitorToken();
    const tokenHash = hashVisitorToken(rawToken);
    const expiresAtDate = new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000);
    const FieldValue = caller.admin.firestore.FieldValue;
    const Timestamp = caller.admin.firestore.Timestamp;

    const tokenRef = caller.db.collection(`congregations/${congId}/visitorTokens`).doc();
    await tokenRef.set({
      tokenHash,
      congregationId: congId,
      territoryId,
      createdByUid: caller.uid,
      createdByName: callerName,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromDate(expiresAtDate),
      revokedAt: null,
      revokedByUid: null,
    });

    await caller.db.collection(`congregations/${congId}/auditLogs`).add({
      userId: caller.uid,
      userName: callerName,
      action: 'VISITOR_LINK_CREATED',
      details: `Gerou um link de visitante válido por ${expiresInDays} dias para o território ${territorySnap.data()?.number || territoryId}.`,
      metadata: { territoryId, tokenId: tokenRef.id },
      timestamp: FieldValue.serverTimestamp(),
    });

    const relativeUrl = `/visitante/${congId}/${territoryId}?t=${rawToken}`;

    const warningVars = hasConfiguredVisitorSessionSecret()
      ? []
      : ['VISITOR_SESSION_SECRET'];

    return apiJson(
      req,
      {
        tokenId: tokenRef.id,
        rawToken,
        relativeUrl,
        expiresAtMs: expiresAtDate.getTime(),
        expiresInDays,
        ...(warningVars.length > 0 ? { warningVars } : {}),
      },
      201
    );
  } catch (err) {
    console.error('[visitor/tokens POST] Erro ao gerar token.');
    return apiJson(req, { error: 'Erro ao gerar link de visitante.' }, 500);
  }
}
