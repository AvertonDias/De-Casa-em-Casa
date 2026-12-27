"use client";
import { useEffect, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
const AppUpdate = registerPlugin<any>("AppUpdate");
const AppInfo = registerPlugin<any>("App");
const REPO = "AvertonDias/De-Casa-em-Casa";
function isOlder(a: string, b: string) { const x = a.split(".").map(Number), y = b.split(".").map(Number); for (let i = 0; i < 3; i++) { if ((x[i]||0) < (y[i]||0)) return true; if ((x[i]||0) > (y[i]||0)) return false; } return false; }
export function ApkUpdateBanner() {
  const [info, setInfo] = useState<{version:string;url:string}|null>(null);
  const [busy, setBusy] = useState(false); const [progress, setProgress] = useState(0); const [dismissed, setDismissed] = useState(false);
  useEffect(() => { if (!Capacitor.isNativePlatform()) return; (async () => { try {
    const installed = (await AppInfo.getInfo()).version;
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`); if (!r.ok) return;
    const rel = await r.json(); const latest = String(rel.tag_name||"").replace(/^v/,"");
    const asset = (rel.assets||[]).find((a:any)=>String(a.name).endsWith(".apk"));
    if (latest && asset && isOlder(installed, latest)) setInfo({version:latest,url:asset.browser_download_url});
  } catch {} })(); }, []);
  if (!info || dismissed) return null;
  const update = async () => { setBusy(true); setProgress(0); try {
    await AppUpdate.addListener("downloadProgress", (e:any)=>setProgress(e.progress||0));
    await AppUpdate.downloadAndInstall({url: info.url});
  } catch (e:any) { const m=String(e?.message||e||""); if(/not implemented|unavailable/i.test(m)) window.open(info.url,"_system"); else alert(m||"Não foi possível atualizar por dentro do app."); } finally { setBusy(false); } };
  return (<div style={{position:"fixed",left:12,right:12,bottom:12,zIndex:9999,background:"#111827",color:"#fff",borderRadius:16,padding:16,boxShadow:"0 10px 30px rgba(0,0,0,.35)",fontFamily:"sans-serif"}}>
    <div style={{fontWeight:700}}>Nova versão disponível: {info.version}</div>
    <div style={{fontSize:14,opacity:.85,marginTop:4}}>{busy ? `Baixando atualização… ${progress}%` : "Atualize por dentro do app, sem abrir o navegador."}</div>
    <div style={{display:"flex",gap:8,marginTop:12}}>
      <button onClick={update} disabled={busy} style={{flex:1,background:"#16a34a",color:"#fff",border:0,borderRadius:10,padding:12,fontWeight:700}}>{busy?"Baixando…":"Atualizar agora"}</button>
      <button onClick={()=>setDismissed(true)} disabled={busy} style={{background:"transparent",color:"#fff",border:"1px solid #4b5563",borderRadius:10,padding:12}}>Depois</button>
    </div></div>);
}
export { ApkUpdateBanner as UpdateBanner };
export default ApkUpdateBanner;
