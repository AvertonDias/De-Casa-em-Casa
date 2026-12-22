import { NextRequest } from 'next/server';
import { initializeAdmin } from '@/lib/firebaseAdmin';
import { apiJson, apiOptionsResponse } from '@/lib/authServer';

// Rate limit simples em memória por IP (proteção contra enumeração em massa)
const lookupBuckets = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 25;

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const bucket = lookupBuckets.get(ip);
  if (!bucket || bucket.resetAt <= now) {
    lookupBuckets.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
  if (bucket.count >= MAX_PER_WINDOW) return false;
  bucket.count++;
  return true;
}

export async function OPTIONS(req: NextRequest) {
  return apiOptionsResponse(req);
}

export async function POST(req: NextRequest) {
  const ip = (req.headers.get('x-forwarded-for') || 'local').split(',')[0].trim();
  if (!checkRateLimit(ip)) {
    return apiJson(req, { error: 'Muitas consultas. Aguarde um instante e tente novamente.' }, 429);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return apiJson(req, { error: 'Requisição inválida.' }, 400);
  }

  const rawNumber = typeof body?.number === 'string' ? body.number.trim() : '';
  const cleanNumber = rawNumber.replace(/\D/g, '');
  if (!cleanNumber || cleanNumber.length > 12) {
    return apiJson(req, { error: 'Número da congregação inválido.' }, 400);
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
    const snap = await db
      .collection('congregations')
      .where('number', '==', cleanNumber)
      .limit(1)
      .get();

    if (snap.empty) {
      return apiJson(req, { exists: false }, 200);
    }

    const docSnap = snap.docs[0];
    const data = docSnap.data() || {};
    return apiJson(
      req,
      {
        exists: true,
        congregationId: docSnap.id,
        name: typeof data.name === 'string' ? data.name : '',
      },
      200
    );
  } catch (err) {
    console.error('[congregations/lookup] Erro na consulta.');
    return apiJson(req, { error: 'Erro ao consultar congregação.' }, 500);
  }
}
