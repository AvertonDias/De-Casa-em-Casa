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

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ quadraId: string }> | { quadraId: string } }
) {
  const params = await Promise.resolve(context.params);
  const quadraId = params?.quadraId;
  if (!isSafeFirestoreId(quadraId)) {
    return apiJson(req, { error: 'Quadra inválida.' }, 400);
  }

  const congParam = req.nextUrl.searchParams.get('congregationId') || undefined;
  const terrParam = req.nextUrl.searchParams.get('territoryId') || undefined;

  const check = await verifyVisitorRequest(req, congParam, terrParam);
  if (!check.ok) return check.response;

  const { db, session } = check;

  try {
    const terrRef = db.doc(`congregations/${session.congregationId}/territories/${session.territoryId}`);
    const quadraRef = terrRef.collection('quadras').doc(quadraId);

    const [terrSnap, allQuadrasSnap, quadraSnap, casasSnap] = await Promise.all([
      terrRef.get(),
      terrRef.collection('quadras').get(),
      quadraRef.get(),
      quadraRef.collection('casas').get(),
    ]);

    if (!terrSnap.exists || !quadraSnap.exists) {
      return apiJson(req, { error: 'Quadra não encontrada neste território.' }, 404);
    }

    const t = terrSnap.data() || {};
    const q = quadraSnap.data() || {};

    const casas = casasSnap.docs
      .map((d: any) => {
        const c = d.data() || {};
        return {
          id: d.id,
          number: typeof c.number === 'string' ? c.number : String(c.number ?? ''),
          order: typeof c.order === 'number' ? c.order : 0,
          status: Boolean(c.status),
          observations: typeof c.observations === 'string' ? c.observations : '',
          lastWorkedBy: c.lastWorkedBy?.name
            ? { uid: String(c.lastWorkedBy.uid || ''), name: String(c.lastWorkedBy.name) }
            : undefined,
          activityLogId: typeof c.activityLogId === 'string' ? c.activityLogId : undefined,
        };
      })
      .sort((a: any, b: any) => a.order - b.order);

    const allQuadras = allQuadrasSnap.docs
      .map((d: any) => ({
        id: d.id,
        name: String(d.data()?.name || ''),
        description: String(d.data()?.description || ''),
        totalHouses: Number(d.data()?.totalHouses || 0),
        housesDone: Number(d.data()?.housesDone || 0),
      }))
      .sort((a: any, b: any) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));

    return apiJson(
      req,
      {
        territory: {
          id: terrSnap.id,
          number: t.number ?? '',
          name: t.name ?? '',
        },
        quadra: {
          id: quadraSnap.id,
          name: typeof q.name === 'string' ? q.name : '',
          description: typeof q.description === 'string' ? q.description : '',
          totalHouses: Number(q.totalHouses || 0),
          housesDone: Number(q.housesDone || 0),
        },
        casas,
        allQuadras,
      },
      200
    );
  } catch (err) {
    console.error('[visitor/quadras GET] Erro ao carregar quadra.');
    return apiJson(req, { error: 'Erro ao carregar a quadra.' }, 500);
  }
}
