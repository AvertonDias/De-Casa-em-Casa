import { NextRequest, NextResponse } from 'next/server';
import { initializeAdmin } from '@/lib/firebaseAdmin';
import {
  VISITOR_SESSION_TTL_SECONDS,
  apiJson,
  apiOptionsResponse,
  buildApiCorsHeaders,
  buildVisitorSessionCookieHeader,
  isSafeFirestoreId,
  signVisitorSession,
  validateActiveVisitorTokenByRaw,
} from '@/lib/authServer';

export async function OPTIONS(req: NextRequest) {
  return apiOptionsResponse(req);
}

export async function POST(req: NextRequest) {
  let body: any;
  try {
    body = await req.json();
  } catch {
    return apiJson(req, { error: 'Requisição inválida.' }, 400);
  }

  const congregationId = body?.congregationId;
  const territoryId = body?.territoryId;
  const rawToken = typeof body?.token === 'string' ? body.token.trim() : '';

  if (!isSafeFirestoreId(congregationId) || !isSafeFirestoreId(territoryId)) {
    return apiJson(req, { error: 'Endereço de território inválido.' }, 400);
  }

  const { admin, error: adminErr, code: adminCode, userMessage, missingVars } = await initializeAdmin();
  if (adminErr || !admin) {
    return apiJson(
      req,
      {
        error:
          userMessage ||
          'Servidor sem credencial do Firebase Admin: configure GOOGLE_APPLICATION_CREDENTIALS_JSON.',
        code: adminCode || 'FIREBASE_ADMIN_NOT_CONFIGURED',
        missingVars: missingVars || ['GOOGLE_APPLICATION_CREDENTIALS_JSON'],
      },
      503
    );
  }

  try {
    const db = admin.firestore();
    const validation = await validateActiveVisitorTokenByRaw(db, congregationId, territoryId, rawToken);
    if (!validation.valid) {
      return apiJson(req, { error: validation.reason }, validation.status);
    }

    const exp = Math.floor(Date.now() / 1000) + VISITOR_SESSION_TTL_SECONDS;
    const sessionToken = signVisitorSession({
      congregationId,
      territoryId,
      tokenId: validation.tokenId,
      exp,
    });

    const response = NextResponse.json(
      {
        valid: true,
        sessionToken,
        expiresAtMs: exp * 1000,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
          ...buildApiCorsHeaders(req),
        },
      }
    );
    response.headers.append('Set-Cookie', buildVisitorSessionCookieHeader(sessionToken));
    return response;
  } catch (err) {
    console.error('[visitor/session] Erro ao validar sessão de visitante.');
    return apiJson(req, { error: 'Não foi possível validar o link de visitante.' }, 500);
  }
}
