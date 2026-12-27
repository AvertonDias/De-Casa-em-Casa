"use client";
import { useEffect } from "react";
// Sentry (plano gratis): so erros, sem dados pessoais e sem session replay.
// O DSN e publico; NEXT_PUBLIC_SENTRY_DSN na Vercel tem prioridade sobre o padrao.
const DSN = process.env.NEXT_PUBLIC_SENTRY_DSN || "https://3936e9b92c14d2a3235de9f1ec88cf84@o4511995325841408.ingest.us.sentry.io/4512673801175040";
export function SentryInit() {
  useEffect(() => {
    const w = window as any;
    if (w.__sentryInit || !DSN) return;
    w.__sentryInit = true;
    w.Sentry = w.Sentry || {};
    w.Sentry.onLoad = function () {
      w.Sentry.init({ dsn: DSN, sendDefaultPii: false, tracesSampleRate: 0, replaysSessionSampleRate: 0, replaysOnErrorSampleRate: 0, beforeSend(event: any) { delete event.user; if (event.request) { delete event.request.headers; delete event.request.cookies; delete event.request.data; if (event.request.url) event.request.url = String(event.request.url).split("?")[0]; } if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.filter((b: any) => !["console", "xhr", "fetch"].includes(b.category)); return event; } });
    };
    const key = DSN.split("@")[0].split("//")[1];
    const s = document.createElement("script");
    s.src = "https://js.sentry-cdn.com/" + key + ".min.js";
    s.crossOrigin = "anonymous";
    s.async = true;
    document.head.appendChild(s);
  }, []);
  return null;
}
export default SentryInit;
























