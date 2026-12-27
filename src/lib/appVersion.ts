// Referência do bundle web e fallback seguro caso App.getInfo() falhe;
// NÃO representa necessariamente a versão realmente instalada no APK (quando server.url é remoto).
export const APK_CURRENT_VERSION = '1.0.10'; // Regra: incrementar sempre o ultimo numero (1.0.9 -> 1.0.10 -> 1.0.11); versionCode sempre aumenta. export const APK_CURRENT_VERSION = '1.0.10';

export const GITHUB_REPO_SLUG = 'AvertonDias/De-Casa-em-Casa';
export const APK_LATEST_RELEASE_API_URL = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases/latest`;

export function normalizeVersionTag(tag?: string | null): string {
  if (!tag) return '';
  return String(tag).trim().replace(/^v/i, '');
}

/**
 * Monta o nome exato do asset publicado por .github/workflows/android-apk.yml.
 */
export function getApkAssetFileName(version: string): string {
  const clean = normalizeVersionTag(version);
  return `de-casa-em-casa-v${clean}.apk`;
}

/**
 * Monta a URL direta de download do APK para a versão informada.
 */
export function getApkDownloadUrl(version: string): string {
  const clean = normalizeVersionTag(version);
  return `https://github.com/${GITHUB_REPO_SLUG}/releases/download/v${clean}/${getApkAssetFileName(clean)}`;
}

/**
 * URL da página da Release no GitHub (fallback secundário).
 */
export function getReleasePageUrl(version: string): string {
  const clean = normalizeVersionTag(version);
  return `https://github.com/${GITHUB_REPO_SLUG}/releases/tag/v${clean}`;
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
