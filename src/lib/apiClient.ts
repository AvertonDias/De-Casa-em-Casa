import { auth } from '@/lib/firebase';
import { getPushApiBaseUrl } from '@/lib/pushUtils';

export function resolveApiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const { baseUrl } = getPushApiBaseUrl();
  return baseUrl ? `${baseUrl}${cleanPath}` : cleanPath;
}

export async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.isAnonymous) {
    throw new Error('Usuário não autenticado.');
  }
  const idToken = await currentUser.getIdToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${idToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(resolveApiUrl(path), {
    ...init,
    headers,
    credentials: 'include',
  });
}

export function getVisitorSessionKey(congregationId: string, territoryId: string): string {
  return `dcec_visitor_session_${congregationId}_${territoryId}`;
}

export function getStoredVisitorSession(congregationId: string, territoryId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage.getItem(getVisitorSessionKey(congregationId, territoryId));
  } catch {
    return null;
  }
}

export function storeVisitorSession(congregationId: string, territoryId: string, token: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(getVisitorSessionKey(congregationId, territoryId), token);
  } catch {
    // ignora erro de storage
  }
}

export async function visitorFetch(
  path: string,
  congregationId: string,
  territoryId: string,
  init: RequestInit = {}
): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const sessionToken = getStoredVisitorSession(congregationId, territoryId);
  if (sessionToken) {
    headers.set('X-Visitor-Session', sessionToken);
  }
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(resolveApiUrl(path), {
    ...init,
    headers,
    credentials: 'include',
  });
}

export async function lookupCongregationByNumber(
  cleanNumber: string
): Promise<{ exists: boolean; congregationId?: string; name?: string }> {
  const res = await fetch(resolveApiUrl('/api/congregations/lookup'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ number: cleanNumber }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data?.error || 'Não foi possível verificar o número da congregação.');
  }
  return res.json();
}
