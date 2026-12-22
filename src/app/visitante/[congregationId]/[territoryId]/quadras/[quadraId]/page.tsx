"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import { auth } from "@/lib/firebase";
import { Quadra, Casa } from "@/types/types";
import { ArrowLeft, Search, Loader, UserCheck, Edit2, Pencil, ArrowUpDown, HelpCircle, ShieldAlert } from "lucide-react";
import Link from 'next/link';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { ConfirmationModal } from "@/components/ConfirmationModal";
import { AddCasaModal } from "@/components/AddCasaModal";
import { EditCasaModal } from "@/components/EditCasaModal";
import { ReorderCasasModal } from "@/components/ReorderCasasModal";
import { ReorderTutorialGuidedTour } from "@/components/ReorderTutorialGuidedTour";
import { visitorFetch } from "@/lib/apiClient";
import { cn } from "@/lib/utils";

interface BasicTerritory {
  id: string;
  number: string | number;
  name: string;
}

export default function VisitorQuadraDetailPage() {
  const params = useParams();
  const congregationId = params.congregationId as string;
  const territoryId = params.territoryId as string;
  const quadraId = params.quadraId as string;

  const [territory, setTerritory] = useState<BasicTerritory | null>(null);
  const [quadra, setQuadra] = useState<Quadra | null>(null);
  const [allQuadras, setAllQuadras] = useState<Quadra[]>([]);
  const [casas, setCasas] = useState<Casa[]>([]);
  const [loading, setLoading] = useState(true);
  const [accessError, setAccessError] = useState<string | null>(null);
  const [searchTerm, setSearchTerm] = useState("");

  const [visitorName, setVisitorName] = useState("");
  const [isNameModalOpen, setIsNameModalOpen] = useState(false);
  const [tempName, setTempName] = useState("");
  const [statusAction, setStatusAction] = useState<{ casa: Casa; newStatus: boolean } | null>(null);

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isReorderModalOpen, setIsReorderModalOpen] = useState(false);
  const [selectedCasa, setSelectedCasa] = useState<Casa | null>(null);
  const [isConfirmDeleteOpen, setIsConfirmDeleteOpen] = useState(false);
  const [casaToDelete, setCasaToDelete] = useState<Casa | null>(null);
  const [showReorderTipBalloon, setShowReorderTipBalloon] = useState(false);
  const [isTutorialModalOpen, setIsTutorialModalOpen] = useState(false);

  const router = useRouter();
  const { toast } = useToast();

  useEffect(() => {
    if (auth.currentUser?.isAnonymous) {
      auth.currentUser.delete().catch(() => {});
    }

    const storedName = localStorage.getItem(`visitor_name_${congregationId}_${territoryId}`);
    if (storedName) {
      setVisitorName(storedName);
    } else {
      setIsNameModalOpen(true);
    }
  }, [congregationId, territoryId]);

  const loadQuadra = useCallback(async () => {
    if (!congregationId || !territoryId || !quadraId) return;
    try {
      const res = await visitorFetch(
        `/api/visitor/quadras/${encodeURIComponent(quadraId)}?congregationId=${encodeURIComponent(congregationId)}&territoryId=${encodeURIComponent(territoryId)}`,
        congregationId,
        territoryId
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.quadra) {
        throw new Error(data?.error || 'Acesso negado a esta quadra.');
      }
      setTerritory(data.territory || null);
      setQuadra(data.quadra);
      setAllQuadras(Array.isArray(data.allQuadras) ? data.allQuadras : []);
      setCasas(Array.isArray(data.casas) ? data.casas : []);
      setAccessError(null);
    } catch (err: any) {
      setAccessError(err?.message || 'Link de visitante inválido, expirado ou revogado.');
      setQuadra(null);
    } finally {
      setLoading(false);
    }
  }, [congregationId, territoryId, quadraId]);

  useEffect(() => {
    setLoading(true);
    loadQuadra();
  }, [loadQuadra]);

  const handleCasaAdded = () => {
    loadQuadra();
    const isDismissedLocal = typeof window !== 'undefined' && localStorage.getItem('has_dismissed_reorder_tip') === 'true';
    if (!isDismissedLocal) {
      setShowReorderTipBalloon(true);
    }
  };

  const handleDismissReorderTipForever = () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('has_dismissed_reorder_tip', 'true');
    }
  };

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tempName.trim()) {
      toast({ title: "Nome obrigatório", description: "Digite seu nome para continuar.", variant: "destructive" });
      return;
    }
    const trimmed = tempName.trim();
    localStorage.setItem(`visitor_name_${congregationId}_${territoryId}`, trimmed);
    setVisitorName(trimmed);
    setIsNameModalOpen(false);
  };

  const handleToggleCheckbox = (casa: Casa) => {
    if (!visitorName) {
      setIsNameModalOpen(true);
      return;
    }
    setStatusAction({ casa, newStatus: !casa.status });
  };

  const handleConfirmStatusChange = async () => {
    if (!statusAction) return;
    const { casa, newStatus } = statusAction;
    setStatusAction(null);

    setCasas((prev) => prev.map((c) => (c.id === casa.id ? { ...c, status: newStatus } : c)));
    setQuadra((prev) => prev ? { ...prev, housesDone: Math.max(0, (prev.housesDone || 0) + (newStatus ? 1 : -1)) } : null);

    try {
      const res = await visitorFetch('/api/visitor/houses/action', congregationId, territoryId, {
        method: 'POST',
        body: JSON.stringify({
          congregationId,
          territoryId,
          quadraId,
          casaId: casa.id,
          action: 'toggleStatus',
          newStatus,
          visitorName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Não foi possível salvar a alteração.');
      }
      toast({
        title: newStatus ? 'Casa marcada!' : 'Casa desmarcada',
        description: newStatus
          ? `A casa ${casa.number} foi registrada como trabalhada.`
          : `A casa ${casa.number} foi desmarcada.`,
      });
      await loadQuadra();
    } catch (err: any) {
      toast({
        title: 'Erro ao atualizar casa',
        description: err?.message || 'Verifique sua conexão e se o link ainda está válido.',
        variant: 'destructive',
      });
      await loadQuadra();
    }
  };

  const handleEditClick = (casa: Casa) => {
    if (!visitorName) {
      setIsNameModalOpen(true);
      return;
    }
    setSelectedCasa(casa);
    setIsEditModalOpen(true);
  };

  const handleDeleteRequestFromModal = (casa: Casa) => {
    setIsEditModalOpen(false);
    setCasaToDelete(casa);
    setIsConfirmDeleteOpen(true);
  };

  const executeDelete = async () => {
    if (!casaToDelete) return;
    const target = casaToDelete;
    setIsConfirmDeleteOpen(false);
    setCasaToDelete(null);

    try {
      const res = await visitorFetch('/api/visitor/houses/action', congregationId, territoryId, {
        method: 'POST',
        body: JSON.stringify({
          congregationId,
          territoryId,
          quadraId,
          casaId: target.id,
          action: 'delete',
          visitorName,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Não foi possível excluir a casa.');
      }
      toast({ title: 'Casa removida', description: `A casa ${target.number} foi excluída.` });
      await loadQuadra();
    } catch (err: any) {
      toast({ title: 'Erro ao excluir', description: err?.message || 'Tente novamente.', variant: 'destructive' });
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (accessError || !quadra) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="max-w-md w-full bg-card border border-border rounded-2xl p-8 text-center space-y-4 shadow-md">
          <ShieldAlert className="h-12 w-12 text-destructive mx-auto" />
          <h1 className="text-2xl font-bold">Acesso indisponível</h1>
          <p className="text-sm text-muted-foreground leading-relaxed">
            {accessError || 'Quadra não encontrada neste território.'}
          </p>
        </div>
      </div>
    );
  }

  const filteredCasas = casas.filter((c) =>
    !searchTerm.trim() ||
    c.number.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (c.observations || '').toLowerCase().includes(searchTerm.toLowerCase())
  );

  const currentIdx = allQuadras.findIndex((q) => q.id === quadraId);
  const prevQuadra = currentIdx > 0 ? allQuadras[currentIdx - 1] : null;
  const nextQuadra = currentIdx >= 0 && currentIdx < allQuadras.length - 1 ? allQuadras[currentIdx + 1] : null;

  return (
    <div className="min-h-screen bg-background pb-16">
      <div className="bg-primary text-primary-foreground py-3 px-4 shadow-md sticky top-0 z-20 flex flex-col sm:flex-row justify-between items-center gap-2">
        <div className="flex items-center gap-2">
          <UserCheck className="h-5 w-5" />
          <span className="text-sm font-medium">
            Modo Visitante — {territory ? `Território ${territory.number}` : 'Território'}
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

      <div className="p-4 md:p-8 space-y-6 max-w-4xl mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link href={`/visitante/${congregationId}/${territoryId}`}>
            <Button variant="ghost" size="sm" className="-ml-2">
              <ArrowLeft className="mr-2 h-4 w-4" /> Voltar ao Território
            </Button>
          </Link>
          <div className="flex gap-2">
            {prevQuadra && (
              <Button variant="outline" size="sm" onClick={() => router.push(`/visitante/${congregationId}/${territoryId}/quadras/${prevQuadra.id}`)}>
                Anterior
              </Button>
            )}
            {nextQuadra && (
              <Button variant="outline" size="sm" onClick={() => router.push(`/visitante/${congregationId}/${territoryId}/quadras/${nextQuadra.id}`)}>
                Próxima
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-bold">{quadra.name}</h1>
          {quadra.description && <p className="text-sm text-muted-foreground">{quadra.description}</p>}
          <p className="text-xs text-muted-foreground font-medium">
            {quadra.housesDone || 0} de {quadra.totalHouses || 0} casas feitas
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
          <div className="relative flex-grow">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Buscar número ou observação..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="pl-9"
            />
          </div>
          <div className="flex gap-2">
            <AddCasaModal
              territoryId={territoryId}
              quadraId={quadraId}
              congregationId={congregationId}
              territoryNumber={territory?.number !== undefined ? String(territory.number) : undefined}
              quadraName={quadra.name}
              onCasaAdded={handleCasaAdded}
              isVisitorMode={true}
              visitorName={visitorName}
            />
            <Button variant="outline" onClick={() => setIsReorderModalOpen(true)} className="gap-1.5">
              <ArrowUpDown className="h-4 w-4" /> Reordenar
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setIsTutorialModalOpen(true)}
              title="Ajuda para reordenar"
            >
              <HelpCircle className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="bg-card rounded-lg shadow-md border border-border">
          <ul className="divide-y divide-border">
            {filteredCasas.map((casa) => (
              <li
                key={casa.id}
                className="flex items-center p-3 transition-colors duration-300 hover:bg-muted/30"
              >
                <input
                  type="checkbox"
                  checked={casa.status}
                  onChange={() => handleToggleCheckbox(casa)}
                  className="w-6 h-6 rounded-md border-2 border-primary text-primary focus:ring-primary cursor-pointer"
                />
                <div
                  className="ml-4 flex-grow cursor-pointer"
                  onClick={() => handleToggleCheckbox(casa)}
                >
                  <p className={cn("font-bold text-lg", casa.status ? 'text-muted-foreground' : 'text-foreground')}>
                    {casa.number}
                  </p>
                  {casa.observations && (
                    <p className="text-sm text-muted-foreground">{casa.observations}</p>
                  )}
                </div>

                <button
                  onClick={(e) => { e.stopPropagation(); handleEditClick(casa); }}
                  className="p-2 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted"
                  title="Editar Casa"
                >
                  <Pencil size={18} />
                </button>
              </li>
            ))}

            {filteredCasas.length === 0 && (
              <li className="p-8 text-center text-muted-foreground">
                Nenhuma casa encontrada.
              </li>
            )}
          </ul>
        </div>
      </div>

      {selectedCasa && congregationId && (
        <EditCasaModal
          isOpen={isEditModalOpen}
          onClose={() => setIsEditModalOpen(false)}
          casa={selectedCasa}
          territoryId={territoryId}
          quadraId={quadraId}
          congregationId={congregationId}
          onCasaUpdated={loadQuadra}
          onDeleteRequest={handleDeleteRequestFromModal}
          territoryNumber={territory?.number !== undefined ? String(territory.number) : undefined}
          quadraName={quadra.name}
          isVisitorMode={true}
          visitorName={visitorName}
        />
      )}

      {congregationId && (
        <ReorderCasasModal
          isOpen={isReorderModalOpen}
          onClose={() => setIsReorderModalOpen(false)}
          casas={casas}
          territoryId={territoryId}
          quadraId={quadraId}
          congregationId={congregationId}
          territoryNumber={territory?.number !== undefined ? String(territory.number) : undefined}
          quadraName={quadra.name}
          isVisitorMode={true}
          visitorName={visitorName}
          onReordered={loadQuadra}
        />
      )}

      {casaToDelete && (
        <ConfirmationModal
          isOpen={isConfirmDeleteOpen}
          onClose={() => setIsConfirmDeleteOpen(false)}
          onConfirm={executeDelete}
          title="Excluir Casa"
          message={`Tem certeza que deseja excluir a casa de número "${casaToDelete.number}"?`}
          confirmText="Sim, Excluir"
          cancelText="Cancelar"
        />
      )}

      {statusAction && (
        <ConfirmationModal
          isOpen={true}
          onClose={() => setStatusAction(null)}
          onConfirm={handleConfirmStatusChange}
          title="Confirmar Alteração de Status"
          message={
            statusAction.newStatus
              ? `Tem certeza de que deseja marcar a casa "${statusAction.casa.number}" como trabalhada?`
              : `Tem certeza que deseja desmarcar a casa "${statusAction.casa.number}" como não trabalhada?`
          }
          confirmText="Confirmar"
          cancelText="Cancelar"
        />
      )}

      <Dialog open={isNameModalOpen} onOpenChange={(open) => { if (visitorName) setIsNameModalOpen(open); }}>
        <DialogContent className="sm:max-w-md" onPointerDownOutside={(e) => { if (!visitorName) e.preventDefault(); }}>
          <form onSubmit={handleSaveName}>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-xl">
                <UserCheck className="text-primary h-6 w-6" />
                Identificação do Visitante
              </DialogTitle>
              <DialogDescription>
                Digite seu nome para registrar quem marcou as casas.
              </DialogDescription>
            </DialogHeader>

            <div className="py-6 space-y-4">
              <div className="space-y-2">
                <Label htmlFor="visitor-name">Seu Nome</Label>
                <Input
                  id="visitor-name"
                  placeholder="Ex: Maria Souza"
                  value={tempName}
                  onChange={(e) => setTempName(e.target.value)}
                  autoFocus
                  required
                />
              </div>
            </div>

            <DialogFooter>
              <Button type="submit" className="w-full">
                Salvar e Continuar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ReorderTutorialGuidedTour
        showTipBalloon={showReorderTipBalloon}
        onCloseTipBalloon={() => setShowReorderTipBalloon(false)}
        onDismissForever={handleDismissReorderTipForever}
        onOpenReorderModal={() => setIsReorderModalOpen(true)}
        isTutorialOpen={isTutorialModalOpen}
        onTutorialOpenChange={setIsTutorialModalOpen}
      />
    </div>
  );
}
