'use client';
import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { ExternalLink, MessageCircle } from 'lucide-react';
import { APK_CURRENT_VERSION } from '@/lib/appVersion';

export function Footer() {
  const [version, setVersion] = useState(APK_CURRENT_VERSION);
  const whatsappUrl = `https://wa.me/5535991210466?text=${encodeURIComponent('Olá! Gostaria de tirar uma dúvida sobre o aplicativo De Casa em Casa.')}`;

  useEffect(() => {
    let cancelled = false;
    if (Capacitor.isNativePlatform()) {
      App.getInfo().then((info) => { if (!cancelled && info?.version) setVersion(info.version); }).catch(() => {});
    }
    return () => { cancelled = true; };
  }, []);

  return (
    <footer className="w-full py-6 px-4 border-t border-border/40 mt-auto bg-background/50 backdrop-blur-sm print:hidden">
      <div className="mx-auto flex max-w-4xl flex-col items-center gap-3 text-sm text-muted-foreground">
        <div className="flex flex-wrap items-center justify-center gap-3">
          <a href="https://aplicativos-ton.vercel.app/" target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 font-medium hover:text-primary transition-colors">
            <ExternalLink className="h-4 w-4" />
            Conheça meus aplicativos
          </a>
          <span>|</span>
          <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 font-medium hover:text-primary transition-colors">
            <MessageCircle className="h-4 w-4 text-emerald-500" />
            Suporte
          </a>
        </div>
        <p>© {new Date().getFullYear()} De Casa em Casa • v{version}</p>
      </div>
    </footer>
  );
}
