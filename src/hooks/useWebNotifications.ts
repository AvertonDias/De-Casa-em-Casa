"use client";

import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useUser } from '@/contexts/UserContext';
import { app, db, messaging, auth } from '@/lib/firebase';
import { doc, updateDoc, serverTimestamp, arrayUnion } from 'firebase/firestore';
import { useToast } from '@/hooks/use-toast';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { PushNotifications, type ActionPerformed, type PushNotificationSchema, type Token } from '@capacitor/push-notifications';
import { sendPushNotification, registerPushDevice, type SendPushResult } from '@/lib/sendPushNotification';
import {
  PUSH_ANDROID_CHANNEL_ID,
  PUSH_ANDROID_CHANNEL_NAME,
  getDevicePlatform,
  getOrCreateDeviceId,
  normalizeRelativeLink,
} from '@/lib/pushUtils';
import { errorEmitter } from '@/firebase/error-emitter';

export type NotificationPermissionState = 'granted' | 'denied' | 'default' | 'unsupported';

export interface UseWebNotificationsOptions {
  /**
   * Quando true, anexa os listeners globais (FCM onMessage / Capacitor PushNotifications)
   * e sincroniza/registra o token automaticamente ao abrir o app com permissão concedida.
   * Use true apenas em um único ponto montado (ex.: DashboardLayout) para evitar duplicidade.
   */
  attachListeners?: boolean;
}

const seenForegroundTags = new Set<string>();
const NATIVE_PUSH_DENIED_STORAGE_KEY = 'de_casa_em_casa_native_notif_denied_v1';
let nativeAutoPromptInFlight = false;

function markTagAsSeen(tag?: string): boolean {
  if (!tag) return false;
  if (seenForegroundTags.has(tag)) return true;
  seenForegroundTags.add(tag);
  if (seenForegroundTags.size > 100) {
    const first = seenForegroundTags.values().next().value;
    if (first) seenForegroundTags.delete(first);
  }
  return false;
}

async function ensureAndroidHighImportanceChannel(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;

  if (Capacitor.isPluginAvailable('PushNotifications')) {
    try {
      await PushNotifications.createChannel({
        id: PUSH_ANDROID_CHANNEL_ID,
        name: PUSH_ANDROID_CHANNEL_NAME,
        description: 'Notificações urgentes de designações e atrasos de território.',
        importance: 5,
        visibility: 1,
        sound: 'default',
        vibration: true,
        lights: true,
      });
    } catch (err) {
      console.warn('[Capacitor Push] Não foi possível criar canal PushNotifications:', err);
    }
  }

  try {
    await LocalNotifications.createChannel({
      id: PUSH_ANDROID_CHANNEL_ID,
      name: PUSH_ANDROID_CHANNEL_NAME,
      description: 'Notificações em primeiro plano de territórios.',
      importance: 5,
      visibility: 1,
      sound: 'default',
      vibration: true,
      lights: true,
    });
  } catch (err) {
    console.warn('[Capacitor Push] Não foi possível criar canal LocalNotifications:', err);
  }
}

async function persistTokenForCurrentDevice(userId: string, token: string): Promise<{ ok: boolean; error?: string }> {
  const cleanToken = token.trim();
  if (!cleanToken || !userId) {
    return { ok: false, error: 'Token ou usuário inválido.' };
  }

  const deviceId = getOrCreateDeviceId();
  const platform = getDevicePlatform();

  // 1. Grava em users/{uid}/devices/{deviceId} + mantém fcmToken/fcmTokens legados (via Admin SDK)
  const apiRes = await registerPushDevice({ deviceId, token: cleanToken, platform });
  if (apiRes.success) {
    return { ok: true };
  }

  // 2. Fallback seguro para os campos legados sem sobrescrever tokens de outros dispositivos
  try {
    await updateDoc(doc(db, 'users', userId), {
      fcmToken: cleanToken,
      fcmTokens: arrayUnion(cleanToken),
      pushNotificationsEnabled: true,
      notificationPromptHandled: true,
      pushSubscriptionUpdated: serverTimestamp(),
    });
    return {
      ok: true,
      error: apiRes.error,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: apiRes.error || err?.message || 'Falha ao salvar token do dispositivo.',
    };
  }
}

export function useWebNotifications(options: UseWebNotificationsOptions = {}) {
  const { attachListeners = false } = options;
  const router = useRouter();
  const { user } = useUser();
  const { toast } = useToast();
  const [permission, setPermission] = useState<NotificationPermissionState>('default');
  const [isSupported, setIsSupported] = useState(false);
  const [loadingPermission, setLoadingPermission] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);

  // Verificação inicial do suporte e permissão atual no navegador ou aplicativo nativo Capacitor
  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (Capacitor.isNativePlatform()) {
      setIsSupported(true);
      const checkLocalPermissions = () =>
        LocalNotifications.checkPermissions()
          .then((localStatus) => {
            if (localStatus.display === 'granted') setPermission('granted');
            else if (localStatus.display === 'denied') setPermission('denied');
            else setPermission('default');
          })
          .catch(() => setPermission('default'));

      if (Capacitor.isPluginAvailable('PushNotifications')) {
        PushNotifications.checkPermissions()
          .then((status) => {
            if (status.receive === 'granted') {
              setPermission('granted');
            } else if (status.receive === 'denied') {
              setPermission('denied');
            } else {
              setPermission('default');
            }
          })
          .catch(() => {
            void checkLocalPermissions();
          });
      } else {
        void checkLocalPermissions();
      }
    } else if ('Notification' in window) {
      setIsSupported(true);
      setPermission(Notification.permission as NotificationPermissionState);
    } else {
      setIsSupported(false);
      setPermission('unsupported');
    }
  }, []);

  // Exibir Notificação Local do Sistema via Capacitor Native ou Web Service Worker
  const showSystemNotification = useCallback((title: string, body: string, link?: string, tag?: string) => {
    if (typeof window === 'undefined') return;

    const targetUrl = normalizeRelativeLink(link);
    const notifTag = tag || `dcec-local-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    if (Capacitor.isNativePlatform()) {
      void ensureAndroidHighImportanceChannel().finally(() => {
        LocalNotifications.schedule({
          notifications: [
            {
              title: title || 'De Casa em Casa',
              body: body || 'Você possui uma nova notificação.',
              id: Math.floor(Math.random() * 1000000),
              channelId: PUSH_ANDROID_CHANNEL_ID,
              schedule: { at: new Date(Date.now() + 100) },
              extra: { url: targetUrl, link: targetUrl },
              actionTypeId: '',
            },
          ],
        }).catch((err) => {
          console.warn('[Capacitor Push] Erro ao exibir notificação local:', err?.message || err);
        });
      });
      return;
    }

    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

    const notifOptions: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
      body,
      icon: '/images/Logo_v3.png',
      badge: '/images/De casa em casa pb.png',
      vibrate: [200, 100, 200],
      data: { url: targetUrl, link: targetUrl },
      tag: notifTag,
      renotify: true,
    };

    const sendDirectNotification = () => {
      try {
        new Notification(title, notifOptions);
      } catch (e) {
        console.warn('[Web Push] Construtor direto de Notificação bloqueado:', e);
      }
    };

    if ('serviceWorker' in navigator) {
      void (async () => {
        try {
          let reg = await navigator.serviceWorker.getRegistration('/');
          if (!reg) {
            reg = await navigator.serviceWorker.getRegistration();
          }
          if (!reg) {
            reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
          }

          const readyPromise = navigator.serviceWorker.ready;
          const timeoutPromise = new Promise<null>((res) => setTimeout(() => res(null), 2000));
          const activeReg = (await Promise.race([readyPromise, timeoutPromise])) || reg;

          if (activeReg && 'showNotification' in activeReg) {
            await activeReg.showNotification(title, notifOptions);
            return;
          }
        } catch (err) {
          console.warn('[Web Push] Erro ao notificar via ServiceWorker:', err);
        }
        sendDirectNotification();
      })();
    } else {
      sendDirectNotification();
    }
  }, []);

  // Sincroniza/renova o token FCM na Web/PWA sem apagar tokens de outros dispositivos
  const syncWebFcmToken = useCallback(async (userId: string, showToasts: boolean = false) => {
    if (typeof window === 'undefined' || Capacitor.isNativePlatform()) return null;

    const vapidKey = process.env.NEXT_PUBLIC_FIREBASE_VAPID_KEY?.trim();
    if (!vapidKey) {
      errorEmitter.emit('fcm-token-error', {
        message: 'A variável de ambiente NEXT_PUBLIC_FIREBASE_VAPID_KEY não está configurada.',
        userId,
        context: 'syncWebFcmToken (VAPID ausente)',
        permission: 'Notification' in window ? Notification.permission : 'unsupported',
      });

      if (showToasts) {
        toast({
          title: 'Chave VAPID ausente',
          description: 'Configure NEXT_PUBLIC_FIREBASE_VAPID_KEY nas variáveis de ambiente para ativar push no navegador.',
          variant: 'destructive',
        });
      }
      return null;
    }

    try {
      if (!('serviceWorker' in navigator)) {
        if (showToasts) {
          toast({
            title: 'Navegador não suporta Service Worker',
            description: 'Este navegador não suporta notificações em segundo plano.',
            variant: 'destructive',
          });
        }
        return null;
      }

      const { isSupported: isMessagingSupported, getMessaging, getToken } = await import('firebase/messaging');
      const supported = await isMessagingSupported().catch(() => false);
      if (!supported) {
        if (showToasts) {
          toast({
            title: 'Notificações Indisponíveis',
            description: 'Seu navegador ou modo privado bloqueia o serviço de mensagens push do Firebase.',
            variant: 'destructive',
          });
        }
        return null;
      }

      const msgObj = messaging || getMessaging(app);

      let swRegistration = await navigator.serviceWorker.getRegistration('/');
      if (!swRegistration) {
        swRegistration = await navigator.serviceWorker.getRegistration();
      }
      if (!swRegistration) {
        swRegistration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      }

      const readyRegistration = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<undefined>((res) => setTimeout(() => res(undefined), 8000)),
      ]);

      const activeSw = readyRegistration || swRegistration;

      if (activeSw && !activeSw.active) {
        await new Promise<void>((resolve) => {
          const worker = activeSw.installing || activeSw.waiting;
          if (worker) {
            const stateChangeHandler = (e: Event) => {
              const target = e.target as ServiceWorker | null;
              if (target?.state === 'activated') {
                worker.removeEventListener('statechange', stateChangeHandler);
                resolve();
              }
            };
            worker.addEventListener('statechange', stateChangeHandler);
          } else {
            resolve();
          }
          setTimeout(resolve, 5000);
        });
      }

      let fcmToken: string | null = null;
      let lastError: any = null;
      let attempt = 0;
      while (!fcmToken && attempt < 3) {
        attempt++;
        try {
          fcmToken = await getToken(msgObj, {
            vapidKey,
            serviceWorkerRegistration: activeSw,
          });
        } catch (tokenErr) {
          lastError = tokenErr;
          if (attempt < 3) {
            await new Promise((res) => setTimeout(res, 1500));
          }
        }
      }

      if (fcmToken && userId) {
        const saved = await persistTokenForCurrentDevice(userId, fcmToken);
        if (!saved.ok) {
          errorEmitter.emit('fcm-token-error', {
            message: saved.error || 'Falha ao salvar o token do dispositivo no servidor.',
            userId,
            context: 'persistTokenForCurrentDevice',
          });
          if (showToasts) {
            toast({
              title: 'Erro ao salvar dispositivo',
              description: saved.error || 'O token foi gerado, mas não pôde ser salvo no servidor.',
              variant: 'destructive',
            });
          }
          return null;
        }

        if (showToasts) {
          toast({
            title: 'Dispositivo sincronizado!',
            description: saved.error
              ? `Token salvo em modo legado (aviso: ${saved.error}).`
              : 'Seu dispositivo está pronto para receber notificações push.',
          });
        }
        return fcmToken;
      }

      errorEmitter.emit('fcm-token-error', {
        message: lastError?.message || 'Não foi possível gerar o token FCM após 3 tentativas.',
        userId,
        error: lastError,
        context: 'syncWebFcmToken',
        permission: 'Notification' in window ? Notification.permission : 'unsupported',
      });

      if (showToasts) {
        toast({
          title: 'Não foi possível gerar o token FCM',
          description: lastError?.message || 'O Firebase não retornou um token para este navegador.',
          variant: 'destructive',
        });
      }
    } catch (fcmErr: any) {
      errorEmitter.emit('fcm-token-error', {
        message: fcmErr?.message || 'Exceção ao comunicar com o serviço de mensagens do Firebase.',
        userId,
        error: fcmErr,
        context: 'syncWebFcmToken (catch)',
        permission: 'Notification' in window ? Notification.permission : 'unsupported',
      });

      if (showToasts) {
        toast({
          title: 'Erro ao sincronizar token',
          description: fcmErr?.message || 'Falha ao comunicar com o serviço de mensagens do Firebase.',
          variant: 'destructive',
        });
      }
    }
    return null;
  }, [toast]);

  // Listeners nativos Capacitor (apenas uma instância global via attachListeners=true)
  useEffect(() => {
    if (!attachListeners || !Capacitor.isNativePlatform() || !user?.uid) return;
    const currentUid = user.uid;

    const handles: Array<{ remove: () => Promise<void> | void }> = [];
    let cancelled = false;

    const setupNativePush = async () => {
      await ensureAndroidHighImportanceChannel();

      try {
        const localActionHandle = await LocalNotifications.addListener(
          'localNotificationActionPerformed',
          (action) => {
            const extra = (action.notification?.extra || {}) as Record<string, string>;
            const targetUrl = normalizeRelativeLink(extra.url || extra.link);
            router.push(targetUrl);
          }
        );
        handles.push(localActionHandle);

        if (!Capacitor.isPluginAvailable('PushNotifications')) {
          return;
        }

        const regHandle = await PushNotifications.addListener('registration', async (token: Token) => {
          if (!token?.value) return;
          const saved = await persistTokenForCurrentDevice(currentUid, token.value);
          if (!saved.ok) {
            errorEmitter.emit('fcm-token-error', {
              message: saved.error || 'Falha ao salvar token nativo do Android.',
              userId: currentUid,
              context: 'Capacitor registration',
            });
          }
        });
        handles.push(regHandle);

        const regErrHandle = await PushNotifications.addListener('registrationError', (err) => {
          const message = err?.error || 'Falha ao registrar notificações push no Android.';
          console.warn('[Capacitor Push] registrationError:', message);
          errorEmitter.emit('fcm-token-error', {
            message,
            userId: currentUid,
            context: 'Capacitor registrationError',
          });
        });
        handles.push(regErrHandle);

        const receivedHandle = await PushNotifications.addListener(
          'pushNotificationReceived',
          (notification: PushNotificationSchema) => {
            const data = (notification.data || {}) as Record<string, string>;
            const tag = data.tag || (data.notifId ? `dcec-${data.notifId}` : notification.id);
            if (markTagAsSeen(tag)) return;

            const title = notification.title || data.title || 'De Casa em Casa';
            const body = notification.body || data.body || '';
            const link = normalizeRelativeLink(data.link || data.url || data.click_action);

            // Exibe uma única notificação em primeiro plano via canal de importância alta
            showSystemNotification(title, body, link, tag);
          }
        );
        handles.push(receivedHandle);

        const actionHandle = await PushNotifications.addListener(
          'pushNotificationActionPerformed',
          (action: ActionPerformed) => {
            const data = (action.notification?.data || {}) as Record<string, string>;
            const targetUrl = normalizeRelativeLink(data.link || data.url || data.click_action);
            router.push(targetUrl);
          }
        );
        handles.push(actionHandle);

        // No app nativo: se já concedida, reaproveita o registro a cada abertura;
        // se ainda não concedida e não houver recusa local, pede automaticamente na primeira abertura pós-login.
        if (!cancelled) {
          const permStatus = await PushNotifications.checkPermissions();
          if (permStatus.receive === 'granted') {
            if (typeof window !== 'undefined') {
              localStorage.removeItem(NATIVE_PUSH_DENIED_STORAGE_KEY);
            }
            setPermission('granted');
            await PushNotifications.register();
          } else {
            const hasDeniedLocally =
              typeof window !== 'undefined' &&
              localStorage.getItem(NATIVE_PUSH_DENIED_STORAGE_KEY) === 'true';

            if (hasDeniedLocally) {
              setPermission(permStatus.receive === 'denied' ? 'denied' : 'default');
            } else if (!nativeAutoPromptInFlight) {
              nativeAutoPromptInFlight = true;
              try {
                const requested = await PushNotifications.requestPermissions();
                if (!cancelled) {
                  if (requested.receive === 'granted') {
                    if (typeof window !== 'undefined') {
                      localStorage.removeItem(NATIVE_PUSH_DENIED_STORAGE_KEY);
                    }
                    setPermission('granted');
                    await PushNotifications.register();
                    await updateDoc(doc(db, 'users', currentUid), {
                      pushNotificationsEnabled: true,
                      notificationPromptHandled: true,
                      pushSubscriptionUpdated: serverTimestamp(),
                    }).catch(console.warn);
                  } else {
                    if (typeof window !== 'undefined') {
                      localStorage.setItem(NATIVE_PUSH_DENIED_STORAGE_KEY, 'true');
                    }
                    setPermission(requested.receive === 'denied' ? 'denied' : 'default');
                  }
                }
              } finally {
                nativeAutoPromptInFlight = false;
              }
            }
          }
        }
      } catch (err: any) {
        console.warn('[Capacitor Push] Erro ao configurar listeners nativos:', err?.message || err);
      }
    };

    void setupNativePush();

    return () => {
      cancelled = true;
      handles.forEach((h) => {
        try {
          void h.remove();
        } catch {
          // ignora erro na remoção
        }
      });
    };
  }, [attachListeners, user?.uid, router, showSystemNotification]);

  // Web/PWA: sincroniza token automaticamente ao abrir logado com permissão concedida
  // e escuta mensagens FCM em primeiro plano (fonte única, sem duplicar com Firestore onSnapshot).
  useEffect(() => {
    if (!attachListeners || typeof window === 'undefined' || Capacitor.isNativePlatform()) return;
    if (!user?.uid || permission !== 'granted') return;
    if (!auth.currentUser || auth.currentUser.isAnonymous || auth.currentUser.uid !== user.uid) return;

    void syncWebFcmToken(user.uid);

    let unsubscribeOnMessage: (() => void) | null = null;
    let cancelled = false;

    void (async () => {
      try {
        const { isSupported: isMessagingSupported, getMessaging, onMessage } = await import('firebase/messaging');
        const supported = await isMessagingSupported().catch(() => false);
        if (!supported || cancelled) return;

        const msgObj = messaging || getMessaging(app);
        unsubscribeOnMessage = onMessage(msgObj, (payload) => {
          const data = payload?.data || {};
          const tag =
            data.tag ||
            (data.notifId ? `dcec-${data.notifId}` : payload?.messageId || `dcec-fg-${Date.now()}`);
          if (markTagAsSeen(tag)) return;

          const title = payload?.notification?.title || data.title || 'De Casa em Casa';
          const body = payload?.notification?.body || data.body || '';
          const link = normalizeRelativeLink(data.link || data.click_action);

          showSystemNotification(title, body, link, tag);
        });
      } catch (err: any) {
        console.warn('[Web Push] Erro ao registrar listener onMessage:', err?.message || err);
      }
    })();

    return () => {
      cancelled = true;
      if (unsubscribeOnMessage) {
        unsubscribeOnMessage();
      }
    };
  }, [attachListeners, user?.uid, permission, syncWebFcmToken, showSystemNotification]);

  // Solicitar permissão de notificação no navegador ou Android APK
  const requestPermission = useCallback(async () => {
    if (!isSupported) {
      toast({
        title: 'Dispositivo não suportado',
        description: 'Seu sistema ou navegador atual não suporta notificações push.',
        variant: 'destructive',
      });
      return false;
    }

    setLoadingPermission(true);

    try {
      if (Capacitor.isNativePlatform()) {
        await ensureAndroidHighImportanceChannel();
        if (!Capacitor.isPluginAvailable('PushNotifications')) {
          const localOnlyPerm = await LocalNotifications.requestPermissions().catch(() => ({ display: 'prompt' as const }));
          setPermission(localOnlyPerm.display === 'granted' ? 'granted' : 'denied');
          toast({
            title: 'Push nativo indisponível neste APK',
            description: 'As notificações remotas exigem a configuração do Firebase no build Android.',
            variant: 'destructive',
          });
          return false;
        }
        const pushPerm = await PushNotifications.requestPermissions();
        const localPerm = await LocalNotifications.requestPermissions().catch(() => ({ display: 'prompt' as const }));

        if (pushPerm.receive === 'granted') {
          if (typeof window !== 'undefined') {
            localStorage.removeItem(NATIVE_PUSH_DENIED_STORAGE_KEY);
          }
          setPermission('granted');
          await PushNotifications.register();

          if (user?.uid) {
            await updateDoc(doc(db, 'users', user.uid), {
              pushNotificationsEnabled: true,
              notificationPromptHandled: true,
              pushSubscriptionUpdated: serverTimestamp(),
            }).catch(console.warn);
          }

          toast({
            title: 'Notificações no Android ativadas!',
            description: 'Você receberá alertas mesmo com o aplicativo fechado.',
          });
          return true;
        }

        if (typeof window !== 'undefined') {
          localStorage.setItem(NATIVE_PUSH_DENIED_STORAGE_KEY, 'true');
        }

        if (localPerm.display === 'granted') {
          setPermission('default');
          toast({
            title: 'Permissão de push pendente',
            description: 'Apenas notificações locais foram liberadas. Libere notificações push nas configurações do Android.',
            variant: 'destructive',
          });
          return false;
        }

        setPermission('denied');
        toast({
          title: 'Permissão negada no Android',
          description: 'Permita as notificações nas configurações do seu celular.',
          variant: 'destructive',
        });
        return false;
      }

      const result = await Notification.requestPermission();
      setPermission(result as NotificationPermissionState);

      if (result === 'granted') {
        let tokenGenerated = false;
        if (user?.uid) {
          const token = await syncWebFcmToken(user.uid, true);
          tokenGenerated = Boolean(token);
        }

        if (user?.uid && !tokenGenerated) {
          await updateDoc(doc(db, 'users', user.uid), {
            pushNotificationsEnabled: true,
            notificationPromptHandled: true,
            pushSubscriptionUpdated: serverTimestamp(),
          }).catch(console.warn);
          return false;
        }

        toast({
          title: 'Notificações ativadas!',
          description: 'Você receberá alertas sobre territórios vencidos e novas designações.',
        });
        return true;
      }

      if (result === 'denied') {
        if (user?.uid) {
          await updateDoc(doc(db, 'users', user.uid), {
            pushNotificationsEnabled: false,
            notificationPromptHandled: true,
          }).catch(console.warn);
        }

        toast({
          title: 'Notificações bloqueadas',
          description: 'A permissão foi negada no navegador. Reative nas configurações do site.',
          variant: 'destructive',
        });
        return false;
      }
    } catch (error: any) {
      console.error('Erro ao solicitar permissão de notificação:', error?.message || error);
      toast({
        title: 'Erro ao ativar notificações',
        description: 'Não foi possível obter a permissão no seu dispositivo.',
        variant: 'destructive',
      });
    } finally {
      setLoadingPermission(false);
    }
    return false;
  }, [isSupported, user?.uid, toast, syncWebFcmToken]);

  // Desativar notificações push no perfil do usuário
  const disableNotifications = useCallback(async () => {
    if (!user?.uid) return false;
    setLoadingPermission(true);
    try {
      await updateDoc(doc(db, 'users', user.uid), {
        pushNotificationsEnabled: false,
        notificationPromptHandled: true,
        pushSubscriptionUpdated: serverTimestamp(),
      });
      toast({
        title: 'Notificações desativadas',
        description: 'Você desativou os alertas push no aplicativo.',
      });
      return true;
    } catch (err) {
      console.error('Erro ao desativar notificações:', err);
      toast({
        title: 'Erro ao desativar',
        description: 'Não foi possível desativar as notificações no momento.',
        variant: 'destructive',
      });
      return false;
    } finally {
      setLoadingPermission(false);
    }
  }, [user?.uid, toast]);

  // Enviar uma notificação de teste REAL via API FCM e exibir resultado honesto
  const sendTestNotification = useCallback(async (): Promise<SendPushResult | null> => {
    if (permission !== 'granted') {
      await requestPermission();
      return null;
    }

    if (!user?.uid) {
      toast({
        title: 'Usuário não autenticado',
        description: 'Entre na sua conta antes de testar o envio push.',
        variant: 'destructive',
      });
      return null;
    }

    setSendingTest(true);
    try {
      const result = await sendPushNotification({
        userId: user.uid,
        title: 'Teste de notificação — De Casa em Casa',
        body: 'Se você recebeu este aviso, as notificações estão funcionando neste aparelho.',
        link: '/dashboard/notificacoes',
        type: 'general',
        saveNotification: false,
      });

      const deviceLabel = (count: number) => (count === 1 ? 'aparelho' : 'aparelhos');

      if (result.success && result.totalDelivered > 0) {
        const total = result.totalTokens || result.totalDelivered;
        toast({
          title: 'Teste enviado!',
          description: `Chegou em ${result.totalDelivered} de ${total} ${deviceLabel(total)}.`,
        });
      } else {
        const rawReason = (result.reason || result.error || '').trim();
        let failureReason = 'Não foi possível entregar o aviso.';
        if (/nenhum token|sem token/i.test(rawReason)) {
          failureReason = 'Nenhum aparelho está pronto para receber avisos ainda.';
        } else if (/inválid|expirad/i.test(rawReason)) {
          failureReason = 'Os aparelhos salvos expiraram. Reabra o aplicativo para atualizar.';
        } else if (/resposta inválida|http 5\d\d|servidor/i.test(rawReason)) {
          failureReason = 'O servidor não conseguiu concluir o envio agora. Tente novamente em instantes.';
        } else if (/fcm|push/i.test(rawReason)) {
          failureReason = 'Não foi possível entregar o aviso aos aparelhos.';
        } else if (rawReason) {
          failureReason = rawReason;
        }

        const deliveryInfo =
          typeof result.totalTokens === 'number' && result.totalTokens > 0
            ? ` Chegou em ${result.totalDelivered} de ${result.totalTokens} ${deviceLabel(result.totalTokens)}.`
            : '';

        toast({
          title: 'Não foi possível enviar o teste',
          description: `${failureReason}${deliveryInfo}`,
          variant: 'destructive',
        });
      }

      return result;
    } finally {
      setSendingTest(false);
    }
  }, [permission, requestPermission, user?.uid, toast]);

  return {
    permission,
    isSupported,
    loadingPermission,
    sendingTest,
    requestPermission,
    disableNotifications,
    syncWebFcmToken,
    sendTestNotification,
    showSystemNotification,
  };
}
