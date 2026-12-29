// Service Worker principal para PWA e Notificações Push do aplicativo De Casa em Casa

importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/10.12.2/firebase-messaging-compat.js");

const CACHE_NAME = 'de-casa-em-casa-cache-v14';
const STATIC_ASSETS = [
  '/',
  '/dashboard',
  '/dashboard/meus-territorios',
  '/dashboard/notificacoes',
  '/manifest.json',
  '/offline.html',
  '/images/Logo_v3.png',
  '/images/De casa em casa pb.png',
  '/images/De%20casa%20em%20casa%20ico%20sem%20nome.png',
  '/favicon.ico'
];

// 1. Configuração única do Firebase Cloud Messaging para segundo plano,
// alinhada com src/lib/firebase.ts (mantenha igual às variáveis NEXT_PUBLIC_FIREBASE_* em produção).
const firebaseConfig = {
  projectId: "appterritorios-e5bb5",
  appId: "1:83629039662:web:028e1dc87bdd41f73fffbf",
  apiKey: "AIzaSyBKW1da2xBNH0TCrW0AoSbbGgX8-HI8WSI",
  authDomain: "de-casa-em-casa.vercel.app",
  messagingSenderId: "83629039662",
  storageBucket: "appterritorios-e5bb5.firebasestorage.app",
};

if (firebase.apps.length === 0) {
  firebase.initializeApp(firebaseConfig);
}

const messaging = firebase.messaging();

function resolveSafeTargetUrl(notification) {
  const data = notification?.data || {};
  const rawUrl =
    data.url ||
    data.link ||
    data.FCM_MSG?.fcmOptions?.link ||
    data.FCM_MSG?.data?.link ||
    data.FCM_MSG?.data?.click_action ||
    data.click_action ||
    '/dashboard/notificacoes';

  try {
    const parsed = new URL(rawUrl, self.location.origin);
    if (
      parsed.origin === self.location.origin &&
      (parsed.protocol === 'https:' || parsed.protocol === 'http:')
    ) {
      return parsed.pathname + parsed.search + parsed.hash;
    }
  } catch (_err) {
    // fallback seguro abaixo
  }

  return '/dashboard/notificacoes';
}

// Único handler de push em segundo plano: delegamos ao FCM (sem addEventListener('push') duplicado).
messaging.onBackgroundMessage((payload) => {
  const notificationTitle = payload?.notification?.title || payload?.data?.title || "De Casa em Casa";
  const targetUrl = resolveSafeTargetUrl({
    data: {
      link: payload?.data?.link || payload?.notification?.click_action || payload?.fcmOptions?.link,
    },
  });
  const uniqueTag =
    payload?.notification?.tag ||
    payload?.data?.tag ||
    (payload?.data?.notifId ? `dcec-${payload.data.notifId}` : `dcec-${Date.now()}`);

  const notificationOptions = {
    body: payload?.notification?.body || payload?.data?.body || "",
    icon: payload?.notification?.icon || payload?.data?.icon || "/images/Logo_v3.png",
    badge: payload?.notification?.badge || payload?.data?.badge || "/images/De casa em casa pb.png",
    tag: uniqueTag,
    renotify: true,
    requireInteraction: true,
    data: {
      url: targetUrl,
      link: targetUrl,
    },
  };

  return self.registration.showNotification(notificationTitle, notificationOptions);
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath = resolveSafeTargetUrl(event.notification);
  const targetHref = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.focus().then((focusedClient) => {
            if (focusedClient && 'navigate' in focusedClient) {
              return focusedClient.navigate(targetHref);
            }
            if ('navigate' in client) {
              return client.navigate(targetHref);
            }
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetHref);
      }
    })
  );
});

// 2. Ciclo de Vida do Service Worker e Caching para Conexões Lentas/Instáveis

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn('[SW] Falha ao pré-carregar alguns assets:', err);
      });
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cache) => {
          if (cache !== CACHE_NAME) {
            return caches.delete(cache);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// 3. Estratégia de Fetch Interceptado (Network-first para navegação, Stale-while-revalidate para recursos)

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);

  // Ignorar requisições não GET
  if (request.method !== 'GET') {
    return;
  }

  // Ignorar rotas de API, Firebase / Google API / Chrome Extensions e runtime de desenvolvimento do webpack
  if (
    url.pathname.startsWith('/__/') || url.pathname.startsWith('/api/') ||
    url.hostname.includes('firestore.googleapis.com') ||
    url.hostname.includes('identitytoolkit.googleapis.com') ||
    url.hostname.includes('firebaseinstallations.googleapis.com') ||
    url.hostname.includes('fcmregistrations.googleapis.com') ||
    url.hostname.includes('firebaseio.com') ||
    url.protocol.startsWith('chrome-extension') ||
    url.pathname.includes('webpack.js') ||
    url.pathname.includes('_next/webpack-hmr') ||
    url.pathname.includes('react-refresh')
  ) {
    return;
  }

  // Para assets do Next.js (JS/CSS em /_next/static/): Estratégia Network First com fallback para cache
  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseToCache));
          }
          return networkResponse;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Para navegação de páginas (HTML): Estratégia Network First com Timeout de 3s
  if (request.mode === 'navigate' || request.headers.get('accept')?.includes('text/html')) {
    event.respondWith(
      new Promise((resolve) => {
        let isResolved = false;

        const timeoutId = setTimeout(async () => {
          if (!isResolved) {
            const cachedResponse = await caches.match(request);
            if (cachedResponse) {
              isResolved = true;
              resolve(cachedResponse);
            }
          }
        }, 3000);

        fetch(request)
          .then((networkResponse) => {
            clearTimeout(timeoutId);
            if (networkResponse && networkResponse.status === 200) {
              const responseToCache = networkResponse.clone();
              caches.open(CACHE_NAME).then((cache) => {
                cache.put(request, responseToCache);
              });
            }
            if (!isResolved) {
              isResolved = true;
              resolve(networkResponse);
            }
          })
          .catch(async () => {
            clearTimeout(timeoutId);
            if (!isResolved) {
              isResolved = true;
              const cachedResponse = await caches.match(request);
              if (cachedResponse) return resolve(cachedResponse);

              const dashboardCache = await caches.match('/dashboard');
              if (dashboardCache) return resolve(dashboardCache);

              const rootCache = await caches.match('/');
              if (rootCache) return resolve(rootCache);

              const offlinePage = await caches.match('/offline.html');
              resolve(offlinePage || new Response('Offline', { status: 503, statusText: 'Offline' }));
            }
          });
      })
    );
    return;
  }

  // Para outros assets estáticos (Imagens, Ícones, Fontes): Estratégia Stale-While-Revalidate
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, responseToCache);
            });
          }
          return networkResponse;
        })
        .catch(() => {});

      return cachedResponse || fetchPromise;
    })
  );
});
