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

  const { db, session } = check;

  try {
    const terrRef = db.doc(`congregations/${session.congregationId}/territories/${session.territoryId}`);
    const [terrSnap, quadrasSnap] = await Promise.all([
      terrRef.get(),
      terrRef.collection('quadras').get(),
    ]);

    if (!terrSnap.exists) {
      return apiJson(req, { error: 'Território não encontrado.' }, 404);
    }

    const t = terrSnap.data() || {};
    const hasCard = typeof t.cardUrl === 'string' && t.cardUrl.trim().length > 0;

    // Retorna somente campos seguros do território autorizado (sem dados de designação ou outros membros)
    const territory = {
      id: terrSnap.id,
      number: t.number ?? '',
      name: t.name ?? '',
      description: t.description ?? '',
      type: t.type ?? 'urban',
      mapLink: typeof t.mapLink === 'string' ? t.mapLink : '',
      hasCard,
      cardUrl: hasCard ? `/api/visitor/card?congregationId=${encodeURIComponent(session.congregationId)}&territoryId=${encodeURIComponent(session.territoryId)}` : '',
      stats: {
        totalHouses: Number(t.stats?.totalHouses || 0),
        housesDone: Number(t.stats?.housesDone || 0),
      },
      progress: Number(t.progress || 0),
      quadraCount: Number(t.quadraCount || quadrasSnap.size),
    };

    const quadras = quadrasSnap.docs
      .map((d: any) => {
        const q = d.data() || {};
        return {
          id: d.id,
          name: typeof q.name === 'string' ? q.name : '',
          description: typeof q.description === 'string' ? q.description : '',
          totalHouses: Number(q.totalHouses || 0),
          housesDone: Number(q.housesDone || 0),
        };
      })
      .sort((a: any, b: any) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

    return apiJson(req, { territory, quadras }, 200);
  } catch (err) {
    console.error('[visitor/territory] Erro ao ler território.');
    return apiJson(req, { error: 'Erro ao carregar o território.' }, 500);
  }
}
