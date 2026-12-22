"use client";

import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { auth } from "@/lib/firebase";
import { Quadra } from "@/types/types";
import { LayoutGrid, Map, FileImage, BarChart, UserCheck, Edit2, Loader, Navigation, ShieldAlert } from "lucide-react";
import Link from 'next/link';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GoogleMapEmbed } from "@/components/GoogleMapEmbed";
import { useToast } from "@/hooks/use-toast";
import ImagePreviewModal from "@/components/ImagePreviewModal";
import QuadraListItem from "@/components/QuadraListItem";
import { resolveApiUrl, storeVisitorSession, visitorFetch, getStoredVisitorSession } from "@/lib/apiClient";

interface VisitorTerritoryData {
  id: string;
  number: string | number;
  name: string;
  description?: string;
  mapLink?: string;
  hasCard?: boolean;
  cardUrl?: string;
  stats?: { totalHouses: number; housesDone: number };
  progress?: number;
}

export default function VisitorTerritoryPage() {
  const params = useParams();
  const searchParams = useSearchParams();
  const congregationId = params.congregationId as string;
  const territoryId = params.territoryId as string;
  const urlToken = searchParams.get('t') || '';

  const [territory, setTerritory] = useState<VisitorTerritoryData | null>(null);
  const [quadras, setQuadras] = useState<Quadra[]>([]);
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState<string | null>(null);
  
  const [visitorName, setVisitorName] = useState("");
  const [isNameModalOpen, setIsNameModalOpen] = useState(false);
  const [tempName, setTempName] = useState("");
  
  const [isPreviewModalOpen, setIsPreviewModalOpen] = useState(false);
  const [selectedImageUrl, setSelectedImageUrl] = useState<string | null>(null);
  const [cardPreviewObjectUrl, setCardPreviewObjectUrl] = useState<string | null>(null);
  
  const { toast } = useToast();

  useEffect(() => {
    if (auth.currentUser?.isAnonymous) {
      auth.currentUser.delete().catch(() => {});
    }

    const storedName = localStorage.getItem(`visitor_name_${congregationId}_${territoryId}`);
    if (storedName) {
      setVisitorName(storedName);
    }
  }, [congregationId, territoryId]);

  useEffect(() => {
    if (!congregationId || !territoryId) return;
    let cancelled = false;
    let createdBlobUrl: string | null = null;

    const initVisitor = async () => {
      setLoading(true);
      setAccessError(null);
      try {
        // Se chegou com token na URL, troca por sessão escopada assinada
        if (urlToken) {
          const sessionRes = await fetch(resolveApiUrl('/api/visitor/session'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ congregationId, territoryId, token: urlToken }),
          });
          const sessionData = await sessionRes.json().catch(() => ({}));
          if (!sessionRes.ok || !sessionData?.sessionToken) {
            throw new Error(sessionData?.error || 'Link de visitante inválido, expirado ou revogado.');
          }
          storeVisitorSession(congregationId, territoryId, sessionData.sessionToken);
        } else if (!getStoredVisitorSession(congregationId, territoryId)) {
          // Sem ?t=... e sem sessão existente: link legado bloqueado
          throw new Error('Este link de visitante está incompleto ou desatualizado. Solicite um novo QR Code atualizado ao responsável.');
        }

        const terrRes = await visitorFetch(
          `/api/visitor/territory?congregationId=${encodeURIComponent(congregationId)}&territoryId=${encodeURIComponent(territoryId)}`,
          congregationId,
          territoryId
        );
        const terrData = await terrRes.json().catch(() => ({}));
        if (!terrRes.ok || !terrData?.territory) {
          throw new Error(terrData?.error || 'Acesso negado a este território.');
        }

        if (cancelled) return;
        setTerritory(terrData.territory);
        setQuadras(Array.isArray(terrData.quadras) ? terrData.quadras : []);

        if (!localStorage.getItem(`visitor_name_${congregationId}_${territoryId}`)) {
          setIsNameModalOpen(true);
        }

        // Busca imagem do cartão via endpoint autenticado pela sessão do visitante
        if (terrData.territory.hasCard && terrData.territory.cardUrl) {
          try {
            const cardRes = await visitorFetch(terrData.territory.cardUrl, congregationId, territoryId);
            if (cardRes.ok) {
              const blob = await cardRes.blob();
              createdBlobUrl = URL.createObjectURL(blob);
              if (!cancelled) setCardPreviewObjectUrl(createdBlobUrl);
            }
          } catch {
            // cartão opcional
          }
        }
      } catch (err: any) {
        if (!cancelled) {
          setTerritory(null);
          setAccessError(err?.message || 'Não foi possível validar o link de visitante.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    initVisitor();
    return () => {
      cancelled = true;
      if (createdBlobUrl) URL.revokeObjectURL(createdBlobUrl);
    };
  }, [congregationId, territoryId, urlToken]);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tempName.trim()) {
      toast({ title: "Nome obrigatório", description: "Por favor, digite seu nome para continuar.", variant: "destructive" });
      return;
    }
    const trimmed = tempName.trim();
    localStorage.setItem(`visitor_name_${congregationId}_${territoryId}`, trimmed);
    setVisitorName(trimmed);
    setIsNameModalOpen(false);
    toast({ title: `Bem-vindo(a), ${trimmed}!`, description: "Você já pode acessar e marcar as casas deste território." });
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <Loader className="h-8 w-8 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">Validando acesso de visitante...</p>
        </div>
      </div>
    );
  }

  if (accessError || !territory) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full bg-card border border-border rounded-2xl p-8 text-center space-y-4 shadow-md">
          <ShieldAlert className="h-12 w-12 text-destructive mx-auto" />
          <h1 className="text-2xl font-bold">Link inválido ou expirado</h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            {accessError || 'Este link de visitante não está mais disponível. Solicite um novo QR Code atualizado.'}
          </p>
        </div>
      </div>
    );
  }

  const totalHouses = territory.stats?.totalHouses || 0;
  const housesDone = territory.stats?.housesDone || 0;
  const progressPercentage = territory.progress ? Math.round(territory.progress * 100) : 0;

  return (
    <div className="min-h-screen bg-background pb-12">
      {/* Top Visitor Banner */}
      <div className="bg-primary text-primary-foreground py-3 px-4 shadow-md sticky top-0 z-20 flex flex-col sm:flex-row justify-between items-center gap-2">
        <div className="flex items-center gap-2">
          <UserCheck className="h-5 w-5" />
          <span className="text-sm font-medium">
            Modo Visitante — Território {territory.number}: <strong>{territory.name}</strong>
          </span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs bg-primary-foreground/20 px-3 py-1 rounded-full font-semibold">
            Visitante: {visitorName || "Convidado"}
          </span>
          <Button 
            variant="secondary" 
            size="sm" 
            onClick={() => { setTempName(visitorName); setIsNameModalOpen(true); }}
            className="h-7 text-xs"
          >
            <Edit2 className="h-3 w-3 mr-1" /> Alterar Nome
          </Button>
        </div>
      </div>

      <div className="p-4 md:p-8 space-y-6 max-w-5xl mx-auto">
        {/* Territory Header */}
        <div className="space-y-4">
          <div>
            <h1 className="text-3xl font-bold">{territory.number} - {territory.name}</h1>
            <p className="text-muted-foreground mt-1">{territory.description || "Sem observações adicionais."}</p>
          </div>
        </div>

        {/* Quadras List Section */}
        <div className="bg-card p-6 rounded-lg shadow-md border border-border">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
            <h2 className="text-2xl font-bold flex items-center"><LayoutGrid className="mr-3 text-primary" />Quadras</h2>
          </div>
          <div className="divide-y divide-border -mx-6 px-6">
            {quadras.map(q => (
              <Link key={q.id} href={`/visitante/${congregationId}/${territoryId}/quadras/${q.id}`} className="block">
                <QuadraListItem quadra={q} />
              </Link>
            ))}
            {quadras.length === 0 && (
              <p className="text-sm text-muted-foreground text-center py-8">Nenhuma quadra cadastrada neste território.</p>
            )}
          </div>
        </div>

        {/* Territory Card Image */}
        {cardPreviewObjectUrl && (
          <div className="bg-card p-6 rounded-lg shadow-md border border-border">
            <h2 className="text-xl font-bold mb-4 flex items-center gap-3">
              <FileImage className="text-primary" />
              Cartão do Território
            </h2>
            <div 
              className="cursor-pointer overflow-hidden rounded-lg border border-border/50 hover:opacity-90 transition-opacity"
              onClick={() => { setSelectedImageUrl(cardPreviewObjectUrl); setIsPreviewModalOpen(true); }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img 
                src={cardPreviewObjectUrl} 
                alt="Cartão do Mapa" 
                className="w-full h-auto max-h-[400px] object-contain mx-auto"
              />
            </div>
          </div>
        )}

        {/* Territory Map */}
        {territory.mapLink && (
          <div className="bg-card p-6 rounded-lg shadow-md border border-border">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-4 gap-4">
              <h2 className="text-xl font-bold flex items-center gap-3">
                <Map className="text-primary" />
                Mapa do Território
              </h2>
              <Button variant="outline" size="sm" asChild className="w-full sm:w-auto">
                <a href={territory.mapLink} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2">
                  <Navigation size={14} className="text-blue-500" />
                  <span>Usar GPS (Abrir App)</span>
                </a>
              </Button>
            </div>
            <div className="aspect-video w-full overflow-hidden rounded-lg border border-border/50 bg-muted">
              <GoogleMapEmbed mapLink={territory.mapLink} />
            </div>
            <p className="text-[10px] text-muted-foreground mt-2 text-center">
              Dica: Para ver sua localização em tempo real sobre o mapa, clique no botão acima e use o app oficial do Google Maps.
            </p>
          </div>
        )}

        {/* Progress Card */}
        <div className="bg-card p-6 rounded-lg shadow-md border border-border">
          <h2 className="text-xl font-bold mb-4 flex items-center"><BarChart className="mr-3 text-primary" />Progresso Geral</h2>
          <div className="grid grid-cols-4 gap-1 sm:gap-4 text-center">
            <div><p className="text-xs sm:text-sm text-muted-foreground">Total</p><p className="font-bold text-lg sm:text-2xl">{totalHouses}</p></div>
            <div><p className="text-xs sm:text-sm text-muted-foreground">Feitas</p><p className="font-bold text-lg sm:text-2xl text-green-400">{housesDone}</p></div>
            <div><p className="text-xs sm:text-sm text-muted-foreground">Pendentes</p><p className="font-bold text-lg sm:text-2xl text-yellow-400">{totalHouses - housesDone}</p></div>
            <div><p className="text-xs sm:text-sm text-muted-foreground">Progresso</p><p className="font-bold text-lg sm:text-2xl text-blue-400">{progressPercentage}%</p></div>
          </div>
          <div className="w-full bg-muted rounded-full h-2.5 mt-4">
            <div className="bg-blue-600 h-2.5 rounded-full transition-all duration-300" style={{ width: `${progressPercentage}%` }}></div>
          </div>
        </div>
      </div>

      {/* Name Input Modal */}
      <Dialog open={isNameModalOpen} onOpenChange={(open) => { if (visitorName) setIsNameModalOpen(open); }}>
        <DialogContent className="sm:max-w-md" onPointerDownOutside={(e) => { if (!visitorName) e.preventDefault(); }}>
          <form onSubmit={handleSaveName}>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-xl">
                <UserCheck className="text-primary h-6 w-6" />
                Identificação do Visitante
              </DialogTitle>
              <DialogDescription>
                Para ajudar no registro das casas trabalhadas, por favor digite seu nome completo ou apelido. Não é necessário cadastro.
              </DialogDescription>
            </DialogHeader>

            <div className="py-6 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="visitor-name">Seu Nome</Label>
                <Input
                  id="visitor-name"
                  placeholder="Ex: João da Silva"
                  value={tempName}
                  onChange={(e) => setTempName(e.target.value)}
                  autoFocus
                  required
                />
              </div>
            </div>

            <DialogFooter>
              <Button type="submit" className="w-full">
                Entrar no Território
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ImagePreviewModal 
        isOpen={isPreviewModalOpen} 
        onClose={() => setIsPreviewModalOpen(false)} 
        imageUrl={selectedImageUrl} 
      />
    </div>
  );
}
