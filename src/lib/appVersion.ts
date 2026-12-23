// Referência do bundle web e fallback seguro caso App.getInfo() falhe;
// NÃO representa necessariamente a versão realmente instalada no APK (quando server.url é remoto).
export const APK_CURRENT_VERSION = '1.0.5';

export function normalizeVersionTag(tag?: string | null): string {
  if (!tag) return '';
  return String(tag).trim().replace(/^v/i, '');
}

/**
 * Compara duas versões semânticas (ex.: "1.0.2" vs "1.0.1").
 * Retorna > 0 se `a > b`, < 0 se `a < b`, e 0 se equivalentes.
 */
export function compareVersions(a: string, b: string): number {
  const cleanA = normalizeVersionTag(a).split('-')[0];
  const cleanB = normalizeVersionTag(b).split('-')[0];
  if (!cleanA || !cleanB) return 0;

  const partsA = cleanA.split('.').map((n) => parseInt(n, 10));
  const partsB = cleanB.split('.').map((n) => parseInt(n, 10));
  if (partsA.some(Number.isNaN) || partsB.some(Number.isNaN)) return 0;

  const maxLen = Math.max(partsA.length, partsB.length);
  for (let i = 0; i < maxLen; i++) {
    const numA = partsA[i] ?? 0;
    const numB = partsB[i] ?? 0;
    if (numA > numB) return 1;
    if (numA < numB) return -1;
  }
  return 0;
}
