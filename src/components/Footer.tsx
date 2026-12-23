'use client';

import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { ExternalLink, MessageCircle } from 'lucide-react';
import { APK_CURRENT_VERSION } from '@/lib/appVersion';

/**
 * Linha discreta de versão: no APK mostra a versão realmente instalada
 * (App.getInfo); no site/PWA, a versão do bundle.
 */
function AppVersionLine() {
  const [version, setVersion] = useState(APK_CURRENT_VERSION);

  useEffect(() => {
    let cancelled = false;
    if (Capacitor.isNativePlatform()) {
      App.getInfo()
        .then((info) => {
          if (!cancelled && info?.version) setVersion(info.version);
        })
        .catch(() => {
          // mantém a versão do bundle
        });
    }
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <p className="text-[10px] sm:text-[11px] text-muted-foreground/70 text-center mt-2">
      Versão do aplicativo: {version}
    </p>
  );
}

export function Footer() {
  const whatsappMessage = encodeURIComponent("Olá! Gostaria de tirar uma dúvida sobre o aplicativo De Casa em Casa.");
  const whatsappUrl = `https://wa.me/5535991210466?text=${whatsappMessage}`;

  return (
    <footer className="w-full py-6 px-4 border-t border-border/40 mt-auto bg-background/50 backdrop-blur-sm">
      <div className="max-w-4xl mx-auto flex flex-row items-center justify-center gap-4 sm:gap-8 text-[10px] sm:text-sm text-muted-foreground text-center">
        <a
          href="https://aplicativos-ton.vercel.app/"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1.5 hover:text-primary transition-colors group whitespace-nowrap"
        >
          <ExternalLink size={14} className="group-hover:scale-110 transition-transform" />
          Conheça meus aplicativos
        </a>
        <a
          href={whatsappUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-1.5 hover:text-green-500 transition-colors group whitespace-nowrap"
        >
          <MessageCircle size={14} className="group-hover:scale-110 transition-transform text-green-500" />
          Suporte
        </a>
      </div>
      <AppVersionLine />
    </footer>
  );
}
