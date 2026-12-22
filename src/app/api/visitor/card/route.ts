import { NextRequest, NextResponse } from 'next/server';
import {
  apiJson,
  apiOptionsResponse,
  buildApiCorsHeaders,
  isSafeFirestoreId,
  verifyVisitorRequest,
} from '@/lib/authServer';

export async function OPTIONS(req: NextRequest) {
  return apiOptionsResponse(req);
}

export async function GET(req: NextRequest) {
  const congParam = req.nextUrl.searchParams.get('congregationId') || undefined;
  const terrParam = req.nextUrl.searchParams.get('territoryId') || undefined;

  if (congParam && !isSafeFirestoreId(congParam)) {
    return apiJson(req, { error: 'Congregação inválida.' }, 400);
  }
  if (terrParam && !isSafeFirestoreId(terrParam)) {
    return apiJson(req, { error: 'Território inválido.' }, 400);
  }

  const check = await verifyVisitorRequest(req, congParam, terrParam);
  if (!check.ok) return check.response;

  const { db, admin, session } = check;

  try {
    const terrSnap = await db
      .doc(`congregations/${session.congregationId}/territories/${session.territoryId}`)
      .get();

    if (!terrSnap.exists) {
      return apiJson(req, { error: 'Território não encontrado.' }, 404);
    }

    const cardUrl = String(terrSnap.data()?.cardUrl || '').trim();
    if (!cardUrl) {
      return apiJson(req, { error: 'Cartão não disponível.' }, 404);
    }

    // Caso 1: imagem armazenada como data URL (padrão atual de AddTerritoryModal/EditTerritoryModal)
    if (cardUrl.startsWith('data:image/')) {
      const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i.exec(cardUrl);
      if (!match) {
        return apiJson(req, { error: 'Formato de imagem inválido.' }, 400);
      }
      const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
      const buffer = Buffer.from(match[2], 'base64');
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Cache-Control': 'private, max-age=300',
          ...buildApiCorsHeaders(req),
        },
      });
    }

    // Caso 2: caminho no Firebase Storage estritamente escopado ao território autorizado
    const expectedPrefix = `congregations/${session.congregationId}/territories/${session.territoryId}/cards/`;
    if (cardUrl.startsWith(expectedPrefix) && !cardUrl.includes('..')) {
      const bucket = admin.storage().bucket();
      const file = bucket.file(cardUrl);
      const [exists] = await file.exists();
      if (!exists) {
        return apiJson(req, { error: 'Cartão não encontrado no armazenamento.' }, 404);
      }
      const [buffer] = await file.download();
      const [metadata] = await file.getMetadata();
      const mime = String(metadata?.contentType || 'image/png');
      if (!mime.startsWith('image/')) {
        return apiJson(req, { error: 'Arquivo inválido.' }, 400);
      }
      return new NextResponse(buffer, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Cache-Control': 'private, max-age=300',
          ...buildApiCorsHeaders(req),
        },
      });
    }

    return apiJson(req, { error: 'Cartão indisponível para acesso de visitante.' }, 403);
  } catch (err) {
    console.error('[visitor/card] Erro ao carregar cartão.');
    return apiJson(req, { error: 'Erro ao carregar o cartão.' }, 500);
  }
}
