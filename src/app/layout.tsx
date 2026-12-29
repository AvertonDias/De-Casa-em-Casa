import { ThemeProvider } from '@/components/ThemeProvider';
import { UserProvider } from '@/contexts/UserContext';
import { FontSizeProvider } from '@/contexts/FontSizeContext';
import { ModalProvider } from '@/contexts/ModalContext';
import type { Metadata, Viewport } from "next";
import { Toaster } from "@/components/ui/toaster";
import { SpeedInsights } from "@vercel/speed-insights/next"
import { PT_Sans } from 'next/font/google'; // Importar a fonte
import "./globals.css";
import ServiceWorkerRegistrar from '@/components/ServiceWorkerRegistrar';
import { FirebaseErrorListener } from '@/components/FirebaseErrorListener';
import { OfflineBanner } from '@/components/OfflineBanner';
import { ApkUpdateBanner } from '@/components/ApkUpdateBanner';
import ApkInstalledNotice from '@/components/ApkInstalledNotice'; import { SentryInit } from '@/components/sentry-init';

// Configurar a fonte
const ptSans = PT_Sans({
  subsets: ['latin'],
  weight: ['400', '700'],
  variable: '--font-pt-sans', // Definir uma variável CSS
});

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: "De Casa em Casa",
  description: "Painel de Controle de Territórios",
  manifest: "/manifest.json?v=4",
  icons: {
    icon: [
      { url: "/favicon.ico?v=3", sizes: "any" },
      { url: "/icons/icon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/icon-192x192.png", sizes: "192x192", type: "image/png" },
    ],
    shortcut: "/favicon.ico?v=3",
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "De Casa em Casa",
  },
  other: {
    "mobile-web-app-capable": "yes",
  }
};

export const viewport: Viewport = {
  themeColor: "#0f172a",
};

export default function RootLayout({ children }: { children: React.ReactNode; }) {
  return (
    <html lang="pt-BR" className={ptSans.variable} suppressHydrationWarning>
      <body className="font-body antialiased" suppressHydrationWarning>
        <SentryInit /><UserProvider>
          <ThemeProvider 
            attribute="class" 
            defaultTheme="system" 
            enableSystem 
            disableTransitionOnChange
          >
            <ModalProvider>
              <FontSizeProvider>
                <OfflineBanner />
                <ApkUpdateBanner />
                <script dangerouslySetInnerHTML={{ __html: "window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__pwaInstallPrompt=e;});" }} /><ApkInstalledNotice />
                <ServiceWorkerRegistrar />
                <FirebaseErrorListener />
                {children}
                <Toaster />
              </FontSizeProvider>
            </ModalProvider>
          </ThemeProvider>
        </UserProvider>
        <SpeedInsights/>
      </body>
    </html>
  );
}
