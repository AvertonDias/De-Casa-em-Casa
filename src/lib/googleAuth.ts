import { Capacitor } from '@capacitor/core';
import { FirebaseAuthentication } from '@capacitor-firebase/authentication';
import {
  GoogleAuthProvider,
  signInWithCredential,
  signInWithPopup,
  type UserCredential,
} from 'firebase/auth';
import { auth } from '@/lib/firebase';

function isNativeCancelError(error: unknown): boolean {
  const err = error as { code?: string | number; message?: string } | null;
  const raw = `${err?.code ?? ''} ${err?.message ?? ''}`.toLowerCase();
  return (
    raw.includes('cancel') ||
    raw.includes('12501') ||
    raw.includes('popup-closed-by-user') ||
    raw.includes('dismissed')
  );
}

/**
 * Autentica com o Google e retorna o UserCredential do Firebase JS SDK.
 * - No app nativo (Capacitor Android/iOS): usa o plugin nativo (@capacitor-firebase/authentication)
 *   com skipNativeAuth: true e conclui a sessão no SDK web via signInWithCredential.
 * - Na Web/PWA: mantém signInWithPopup.
 */
export async function signInWithGoogle(): Promise<UserCredential> {
  if (Capacitor.isNativePlatform()) {
    if (!Capacitor.isPluginAvailable('FirebaseAuthentication')) {
      const unavailableErr = new Error(
        'Login com Google indisponível neste aplicativo (configuração Android do Firebase ausente). Entre com e-mail e senha.'
      ) as Error & { code: string };
      unavailableErr.code = 'auth/native-plugin-unavailable';
      throw unavailableErr;
    }

    try {
      const result = await FirebaseAuthentication.signInWithGoogle();
      const idToken = result?.credential?.idToken;
      const accessToken = result?.credential?.accessToken;

      if (!idToken && !accessToken) {
        const err = new Error(
          'Não foi possível obter o token de autenticação do Google.'
        ) as Error & { code: string };
        err.code = 'auth/missing-id-token';
        throw err;
      }

      const credential = GoogleAuthProvider.credential(idToken ?? null, accessToken ?? null);
      return await signInWithCredential(auth, credential);
    } catch (error) {
      if (isNativeCancelError(error)) {
        const cancelErr = new Error('Login cancelado pelo usuário.') as Error & {
          code: string;
        };
        cancelErr.code = 'auth/popup-closed-by-user';
        throw cancelErr;
      }

      const rawErr = error as { code?: string; message?: string } | null;
      const errText = `${rawErr?.code ?? ''} ${rawErr?.message ?? ''}`.toLowerCase();
      if (
        rawErr?.code === 'UNIMPLEMENTED' ||
        errText.includes('not implemented') ||
        errText.includes('default_web_client_id') ||
        errText.includes('will_be_overridden') ||
        errText.includes('firebaseapp is not initialized')
      ) {
        const configErr = new Error(
          'Login com Google indisponível neste aplicativo (configuração Android do Firebase ausente). Entre com e-mail e senha.'
        ) as Error & { code: string };
        configErr.code = 'auth/native-config-missing';
        throw configErr;
      }

      throw error;
    }
  }

  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  return signInWithPopup(auth, provider);
}
