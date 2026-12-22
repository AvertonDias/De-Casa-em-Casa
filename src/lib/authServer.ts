import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { initializeAdmin } from '@/lib/firebaseAdmin';

export const ALLOWED_ROLES = [
  'Administrador',
  'Servo de Territórios',
  'Dirigente',
  'Ancião',
  'Servo Ministerial',
  'Ajudante de Servo de Territórios',
  'Publicador',
] as const;

export const ASSIGNABLE_ROLES = [
  'Administrador',
  'Servo de Territórios',
  'Dirigente',
  'Ajudante de Servo de Territórios',
  'Publicador',
] as const;

export const ALLOWED_STATUSES = [
  'ativo',
  'pendente',
  'inativo',
  'bloqueado',
  'rejeitado',
] as const;

export function isAdminRole(role?: string | null): boolean {
  return role === 'Administrador';
}

export function isTerritoryServantRole(role?: string | null): boolean {
  return role === 'Administrador' || role === 'Servo de Territórios';
}

// Dirigente e aliases legados (Ancião, Servo Ministerial) têm o mesmo acesso
export function isLeaderRole(role?: string | null): boolean {
  return (
    role === 'Administrador' ||
    role === 'Servo de Territórios' ||
    role === 'Dirigente' ||
    role === 'Ancião' ||
    role === 'Servo Ministerial'
  );
}

export function isActiveMemberRole(role?: string | null): boolean {
  return (
    isLeaderRole(role) ||
    role === 'Ajudante de Servo de Territórios' ||
    role === 'Publicador'
  );
}

export function isSafeFirestoreId(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128) return false;
  if (trimmed === '.' || trimmed === '..') return false;
  return /^[a-zA-Z0-9_-]+$/.test(trimmed);
}

function getAllowedOrigins(): Set<string> {
  const origins = new Set<string>([
    'https://localhost',
    'http://localhost',
    'capacitor://localhost',
    'http://localhost:3000',
  ]);
  const candidates = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.APP_URL,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : undefined,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      origins.add(new URL(candidate).origin);
    } catch {
      // ignora URL inválida
    }
  }
  return origins;
}

export function buildApiCorsHeaders(req: NextRequest): Record<string, string> {
  const origin = req.headers.get('origin');
  if (!origin) return {};
  if (!getAllowedOrigins().has(origin)) {
    return { Vary: 'Origin' };
  }
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Visitor-Session',
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  };
}

export function apiOptionsResponse(req: NextRequest): NextResponse {
  return new NextResponse(null, { status: 204, headers: buildApiCorsHeaders(req) });
}

export function apiJson(req: NextRequest, body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...buildApiCorsHeaders(req),
    },
  });
}

export interface VerifiedCaller {
  admin: any;
  db: any;
  uid: string;
  email: string;
  emailVerified: boolean;
  signInProvider: string;
  userData: Record<string, any> | null;
}

export async function verifyCallerAuth(
  req: NextRequest,
  options: { requireProfile?: boolean; requireActive?: boolean } = {}
): Promise<{ ok: true; caller: VerifiedCaller } | { ok: false; response: NextResponse }> {
  const { requireProfile = true, requireActive = true } = options;

  const authHeader = req.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    return {
      ok: false,
      response: apiJson(req, { error: 'Autenticação necessária.' }, 401),
    };
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    return {
      ok: false,
      response: apiJson(req, { error: 'Token de autenticação inválido.' }, 401),
    };
  }

  const { admin, error: adminErr, code: adminCode, userMessage, missingVars } = await initializeAdmin();
  if (adminErr || !admin) {
    return {
      ok: false,
      response: apiJson(
        req,
        {
          error:
            userMessage ||
            'Servidor sem credencial do Firebase Admin: configure GOOGLE_APPLICATION_CREDENTIALS_JSON.',
          code: adminCode || 'FIREBASE_ADMIN_NOT_CONFIGURED',
          missingVars: missingVars || ['GOOGLE_APPLICATION_CREDENTIALS_JSON'],
        },
        503
      ),
    };
  }

  let decoded: any;
  try {
    decoded = await admin.auth().verifyIdToken(idToken);
  } catch {
    return {
      ok: false,
      response: apiJson(req, { error: 'Sessão inválida ou expirada.' }, 401),
    };
  }

  const signInProvider = String(decoded?.firebase?.sign_in_provider || '');
  if (!decoded?.uid || signInProvider === 'anonymous') {
    return {
      ok: false,
      response: apiJson(req, { error: 'Contas anônimas não têm acesso a este recurso.' }, 403),
    };
  }

  let db: any;
  let userData: Record<string, any> | null = null;
  try {
    db = admin.firestore();
    const userSnap = await db.doc(`users/${decoded.uid}`).get();
    userData = userSnap.exists ? (userSnap.data() as Record<string, any>) : null;
  } catch {
    return {
      ok: false,
      response: apiJson(
        req,
        {
          error: 'Erro interno ao verificar o perfil do usuário.',
          code: 'AUTH_PROFILE_LOOKUP_FAILED',
        },
        500
      ),
    };
  }

  if (requireProfile && !userData) {
    return {
      ok: false,
      response: apiJson(req, { error: 'Perfil de usuário não encontrado.' }, 403),
    };
  }

  if (requireActive && (!userData || userData.status !== 'ativo')) {
    return {
      ok: false,
      response: apiJson(req, { error: 'Sua conta não está ativa.' }, 403),
    };
  }

  return {
    ok: true,
    caller: {
      admin,
      db,
      uid: decoded.uid,
      email: String(decoded.email || '').toLowerCase(),
      emailVerified: Boolean(decoded.email_verified),
      signInProvider,
      userData,
    },
  };
}

// ============================================================================
// TOKENS SECRETOS DE VISITANTE (SHA-256 no banco + sessão HMAC assinada)
// ============================================================================

const DEV_EPHEMERAL_SECRET = crypto.randomBytes(32);

export function hasConfiguredVisitorSessionSecret(): boolean {
  const envSecret =
    process.env.VISITOR_SESSION_SECRET ||
    process.env.CRON_SECRET ||
    '';
  return envSecret.length >= 16;
}

function getSessionSecret(): Buffer {
  const envSecret =
    process.env.VISITOR_SESSION_SECRET ||
    process.env.CRON_SECRET ||
    '';
  if (envSecret && envSecret.length >= 16) {
    return crypto.createHash('sha256').update(envSecret).digest();
  }
  return DEV_EPHEMERAL_SECRET;
}

export function generateRawVisitorToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashVisitorToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function safeCompareHex(hexA: string, hexB: string): boolean {
  if (typeof hexA !== 'string' || typeof hexB !== 'string') return false;
  if (hexA.length !== hexB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(hexA, 'hex'), Buffer.from(hexB, 'hex'));
  } catch {
    return false;
  }
}

export const DEFAULT_VISITOR_TOKEN_DAYS = 30;
export const VISITOR_SESSION_COOKIE_NAME = 'dcec_visitor_session';
export const VISITOR_SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 horas

export interface VisitorSessionPayload {
  congregationId: string;
  territoryId: string;
  tokenId: string;
  exp: number; // unix seconds
}

export function signVisitorSession(payload: VisitorSessionPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyVisitorSessionString(tokenStr: string | null | undefined): VisitorSessionPayload | null {
  if (!tokenStr || typeof tokenStr !== 'string') return null;
  const parts = tokenStr.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecret())
    .update(encoded)
    .digest('base64url');

  const bufA = Buffer.from(sig, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as VisitorSessionPayload;
    if (
      !parsed ||
      !isSafeFirestoreId(parsed.congregationId) ||
      !isSafeFirestoreId(parsed.territoryId) ||
      !isSafeFirestoreId(parsed.tokenId) ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (parsed.exp <= nowSec) return null;
    return parsed;
  } catch {
    return null;
  }
}

export async function validateActiveVisitorTokenByRaw(
  db: any,
  congregationId: string,
  territoryId: string,
  rawToken: string
): Promise<{ valid: true; tokenId: string; tokenData: any } | { valid: false; reason: string; status: number }> {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.trim().length < 16 || rawToken.length > 256) {
    return { valid: false, reason: 'Link de visitante inválido ou sem token de acesso.', status: 401 };
  }

  const tokenHash = hashVisitorToken(rawToken.trim());
  const tokensRef = db.collection(`congregations/${congregationId}/visitorTokens`);
  const snap = await tokensRef.where('tokenHash', '==', tokenHash).limit(5).get();

  if (snap.empty) {
    return { valid: false, reason: 'Link de visitante inválido ou revogado.', status: 401 };
  }

  const matched = snap.docs.find((d: any) => safeCompareHex(String(d.data()?.tokenHash || ''), tokenHash));
  if (!matched) {
    return { valid: false, reason: 'Link de visitante inválido.', status: 401 };
  }

  const data = matched.data();
  if (data.congregationId !== congregationId || data.territoryId !== territoryId) {
    return { valid: false, reason: 'Este link não pertence a este território.', status: 403 };
  }

  if (data.revokedAt) {
    return { valid: false, reason: 'Este link de visitante foi revogado.', status: 403 };
  }

  const expiresMs =
    data.expiresAt?.toMillis?.() ??
    (typeof data.expiresAt?.seconds === 'number' ? data.expiresAt.seconds * 1000 : null);
  if (expiresMs !== null && expiresMs <= Date.now()) {
    return { valid: false, reason: 'Este link de visitante expirou. Solicite um novo QR Code.', status: 403 };
  }

  return { valid: true, tokenId: matched.id, tokenData: data };
}

export async function verifyVisitorRequest(
  req: NextRequest,
  expectedCongId?: string,
  expectedTerritoryId?: string
): Promise<{ ok: true; db: any; admin: any; session: VisitorSessionPayload } | { ok: false; response: NextResponse }> {
  const headerToken = req.headers.get('x-visitor-session')?.trim() || '';
  const cookieToken = req.cookies.get(VISITOR_SESSION_COOKIE_NAME)?.value || '';
  const rawSession = headerToken || cookieToken;

  const session = verifyVisitorSessionString(rawSession);
  if (!session) {
    return {
      ok: false,
      response: apiJson(req, { error: 'Sessão de visitante inválida ou expirada.' }, 401),
    };
  }

  if (expectedCongId && session.congregationId !== expectedCongId) {
    return {
      ok: false,
      response: apiJson(req, { error: 'Acesso negado fora do território autorizado.' }, 403),
    };
  }

  if (expectedTerritoryId && session.territoryId !== expectedTerritoryId) {
    return {
      ok: false,
      response: apiJson(req, { error: 'Acesso negado fora do território autorizado.' }, 403),
    };
  }

  const { admin, error: adminErr, code: adminCode, userMessage, missingVars } = await initializeAdmin();
  if (adminErr || !admin) {
    return {
      ok: false,
      response: apiJson(
        req,
        {
          error:
            userMessage ||
            'Servidor sem credencial do Firebase Admin: configure GOOGLE_APPLICATION_CREDENTIALS_JSON.',
          code: adminCode || 'FIREBASE_ADMIN_NOT_CONFIGURED',
          missingVars: missingVars || ['GOOGLE_APPLICATION_CREDENTIALS_JSON'],
        },
        503
      ),
    };
  }

  let db: any;
  let tokenSnap: any;
  try {
    db = admin.firestore();
    tokenSnap = await db
      .doc(`congregations/${session.congregationId}/visitorTokens/${session.tokenId}`)
      .get();
  } catch {
    return {
      ok: false,
      response: apiJson(
        req,
        {
          error: 'Erro interno ao validar o link de visitante.',
          code: 'VISITOR_TOKEN_LOOKUP_FAILED',
        },
        500
      ),
    };
  }

  if (!tokenSnap.exists) {
    return {
      ok: false,
      response: apiJson(req, { error: 'Link de visitante inválido ou removido.' }, 403),
    };
  }

  const tokenData = tokenSnap.data() || {};
  if (
    tokenData.revokedAt ||
    tokenData.congregationId !== session.congregationId ||
    tokenData.territoryId !== session.territoryId
  ) {
    return {
      ok: false,
      response: apiJson(req, { error: 'Este link de visitante foi revogado.' }, 403),
    };
  }

  const expiresMs =
    tokenData.expiresAt?.toMillis?.() ??
    (typeof tokenData.expiresAt?.seconds === 'number' ? tokenData.expiresAt.seconds * 1000 : null);
  if (expiresMs !== null && expiresMs <= Date.now()) {
    return {
      ok: false,
      response: apiJson(req, { error: 'Este link de visitante expirou.' }, 403),
    };
  }

  return { ok: true, db, admin, session };
}

export function buildVisitorSessionCookieHeader(sessionString: string): string {
  const isProd = process.env.NODE_ENV === 'production';
  const parts = [
    `${VISITOR_SESSION_COOKIE_NAME}=${encodeURIComponent(sessionString)}`,
    'Path=/',
    `Max-Age=${VISITOR_SESSION_TTL_SECONDS}`,
    'HttpOnly',
    isProd ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isProd) {
    parts.push('Secure', 'Partitioned');
  }
  return parts.join('; ');
}
