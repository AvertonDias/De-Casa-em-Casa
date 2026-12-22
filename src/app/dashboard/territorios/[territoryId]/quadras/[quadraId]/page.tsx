"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { doc, collection, query, orderBy, onSnapshot, runTransaction, serverTimestamp, Timestamp, deleteField } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { Search, ArrowLeft, Loader, Pencil, X, ArrowUpDown, AlertCircle, HelpCircle } from 'lucide-react';
import { AddCasaModal } from '@/components/AddCasaModal';
import { EditCasaModal } from '@/components/EditCasaModal';
import { ReorderCasasModal } from '@/components/ReorderCasasModal';
import { ReorderTutorialGuidedTour } from '@/components/ReorderTutorialGuidedTour';
import { useUser } from '@/contexts/UserContext';
import { ConfirmationModal } from '@/components/ConfirmationModal';
import { type Casa, type Quadra, type Territory } from '@/types/types';
import withAuth from '@/components/withAuth';
import { useRouter, useParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { errorEmitter } from '@/firebase/error-emitter';
import { FirestorePermissionError, type SecurityRuleContext } from '@/firebase/errors';
import { TutorialButton } from '@/components/TutorialButton';
import { TUTORIAL_IDS } from '@/lib/tutorials';
import { logEvent } from '@/lib/audit';
import { cn } from '@/lib/utils';
import { enqueuePendingHouseAction } from '@/lib/offlineHouseQueue';
import { OfflineHouseSyncBanner } from '@/components/OfflineHouseSyncBanner';


interface QuadraDetailPageProps {
  params?: any;
}

function QuadraDetailPage({ params }: QuadraDetailPageProps) {
  const { user, loading: userLoading, congregation, updateUser } = useUser();
  const routeParams = useParams();
  const territoryId = (routeParams?.territoryId as string) || params?.territoryId;
  const quadraId = (routeParams?.quadraId as string) || params?.quadraId;
  const [territory, setTerritory] = useState<Territory | null>(null);
  const [quadra, setQuadra] = useState<Quadra | null>(null);
  const [allQuadras, setAllQuadras] = useState<Quadra[]>([]);
  const [casas, setCasas] = useState<Casa[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const router = useRouter();
  
  const isCampaignActive = !!congregation?.activeCampaign;

  // Estados para modais
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isReorderModalOpen, setIsReorderModalOpen] = useState(false);
  const [selectedCasa, setSelectedCasa] = useState<Casa | null>(null);
  const [isConfirmDeleteOpen, setIsConfirmDeleteOpen] = useState(false);
  const [casaToDelete, setCasaToDelete] = useState<Casa | null>(null);
  const [statusAction, setStatusAction] = useState<{ casa: Casa; newStatus: boolean; } | null>(null);
  
  const [highlightedHouseId, setHighlightedHouseId] = useState<string | null>(null);
  const [showReorderTipBalloon, setShowReorderTipBalloon] = useState(false);
  const [isTutorialModalOpen, setIsTutorialModalOpen] = useState(false);

  const handleCasaAdded = () => {
    const isDismissedLocal = typeof window !== 'undefined' && localStorage.getItem('has_dismissed_reorder_tip') === 'true';
    const isDismissedDb = user?.hasDismissedReorderTip;
    if (!isDismissedLocal && !isDismissedDb) {
      setShowReorderTipBalloon(true);
    }
  };

  const handleDismissReorderTipForever = async () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('has_dismissed_reorder_tip', 'true');
    }
    if (user?.uid && updateUser) {
      try {
        await updateUser({ hasDismissedReorderTip: true });
      } catch (err) {
        console.error("Erro ao salvar no banco de dados:", err);
      }
    }
  };


  useEffect(() => {
    if (userLoading || !user?.congregationId || !territoryId || !quadraId) {
        if(!userLoading) setLoading(false);
        return;
    }

    const congregationId = user.congregationId;
    const territoryRef = doc(db, 'congregations', congregationId, 'territories', territoryId);
    const quadrasRef = collection(territoryRef, 'quadras');

    const unsubTerritory = onSnapshot(territoryRef, (snap) => {
      if (snap.exists()) {
        setTerritory(snap.data() as Territory);
      }
    });

    const qQuadras = query(quadrasRef, orderBy('name'));
    const unsubAllQuadras = onSnapshot(qQuadras, (snapshot) => {
        setAllQuadras(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() } as Quadra)));
    });

    const quadraRef = doc(db, `congregations/${congregationId}/territories/${territoryId}/quadras/${quadraId}`);
    const unsubQuadra = onSnapshot(quadraRef, (docSnap) => {
      if (docSnap.exists()) {
        setOriginalQuadra(docSnap.data() as Quadra);
      } else {
        setOriginalQuadra(null); 
      }
      setLoading(false);
    }, (error) => {
      console.error("Erro ao ouvir o documento da quadra:", error);
      setLoading(false);
    });

    // Função interna para setar quadra com ID
    const setOriginalQuadra = (data: any) => {
        if (!data) { setQuadra(null); return; }
        setQuadra({ ...data, id: quadraId });
    };
    
    const casasRef = collection(quadraRef, 'casas');
    const q = query(casasRef, orderBy('order'));
    
    const unsubCasas = onSnapshot(q, (casasSnap) => {
        const fetchedCasas = casasSnap.docs.map(docSnap => ({
          id: docSnap.id,
          order: 0,
          status: false,
          ...docSnap.data(),
        })) as Casa[];
        setCasas(fetchedCasas);
    }, (error) => {
      console.error("Erro ao ouvir as atualizações das casas:", error);
    });

    return () => {
      unsubTerritory();
      unsubQuadra();
      unsubCasas();
      unsubAllQuadras();
    };
  }, [user, userLoading, territoryId, quadraId]);
  
  useEffect(() => {
    if (!loading && quadra === null && territoryId) {
      router.replace(`/dashboard/territorios/${territoryId}`);
    }
  }, [loading, quadra, router, territoryId]);

  useEffect(() => {
    if (allQuadras.length > 0 && territoryId && router && typeof window !== 'undefined' && navigator.onLine) {
      allQuadras.forEach((q) => {
        try {
          router.prefetch(`/dashboard/territorios/${territoryId}/quadras/${q.id}`);
        } catch (_) {
          // ignore offline prefetch error
        }
      });
      try {
        router.prefetch(`/dashboard/territorios/${territoryId}`);
      } catch (_) {}
    }
  }, [allQuadras, territoryId, router]);

  useEffect(() => {
    if (highlightedHouseId) {
      requestAnimationFrame(() => {
        const element = document.querySelector(`[data-id="${highlightedHouseId}"]`);
        if (element) {
          element.scrollIntoView({ behavior: 'smooth', block: 'center' });
          element.classList.add('bg-primary/30', 'dark:bg-primary/50');
          setTimeout(() => {
            element.classList.remove('bg-primary/30', 'dark:bg-primary/50');
          }, 1500); 
        }
      });
      setHighlightedHouseId(null);
    }
  }, [highlightedHouseId]);
  

  const stats = {
      total: quadra?.totalHouses || 0,
      feitos: quadra?.housesDone || 0,
      pendentes: (quadra?.totalHouses || 0) - (quadra?.housesDone || 0),
      progresso: (quadra?.totalHouses || 0) > 0 ? Math.round(((quadra?.housesDone || 0) / (quadra?.totalHouses || 1)) * 100) : 0,
  }

  const handleToggleCheckbox = (casa: Casa) => {
    if (isCampaignActive) return;
    setStatusAction({ casa, newStatus: !casa.status });
  };
  
  const handleConfirmStatusChange = async () => {
    if (!statusAction || !user?.uid || !user?.congregationId || !territoryId || !quadraId) return;

    const { casa, newStatus } = statusAction;
    const congregationId = user.congregationId;

    // Atualização Otimista Local Imediata
    setCasas(prev => prev.map(c => c.id === casa.id ? { ...c, status: newStatus } : c));
    setQuadra(prev => prev ? { ...prev, housesDone: Math.max(0, (prev.housesDone || 0) + (newStatus ? 1 : -1)) } : null);
    setStatusAction(null);

    // Se estiver offline, salva direto na fila do IndexedDB
    if (typeof window !== 'undefined' && !navigator.onLine) {
      await enqueuePendingHouseAction({
        congregationId,
        territoryId,
        quadraId,
        casaId: casa.id,
        casaNumber: casa.number,
        actionType: 'toggleStatus',
        newStatus,
        userName: user.name,
        userUid: user.uid,
      });
      return;
    }

    const congRef = doc(db, 'congregations', congregationId);
    const territoryRef = doc(congRef, 'territories', territoryId);
    const quadraRef = doc(territoryRef, 'quadras', quadraId);
    const casaRef = doc(quadraRef, 'casas', casa.id);
    const activityHistoryRef = collection(territoryRef, 'activityHistory');

    runTransaction(db, async (transaction) => {
        const congDoc = await transaction.get(congRef);
        const territoryDoc = await transaction.get(territoryRef);
        const quadraDoc = await transaction.get(quadraRef);
        const casaDoc = await transaction.get(casaRef);

        if (!congDoc.exists() || !territoryDoc.exists() || !quadraDoc.exists() || !casaDoc.exists()) {
            throw new Error("Um dos documentos necessários não foi encontrado.");
        }

        const wasDone = casaDoc.data().status === true;
        if (wasDone === newStatus) return; 

        const incrementAmount = newStatus ? 1 : -1;

        transaction.update(quadraRef, { housesDone: Math.max(0, (quadraDoc.data().housesDone || 0) + incrementAmount) });
        
        const newTerritoryHousesDone = Math.max(0, (territoryDoc.data().stats?.housesDone || 0) + incrementAmount);
        const territoryTotalHouses = territoryDoc.data().stats?.totalHouses || 0;
        const newTerritoryProgress = territoryTotalHouses > 0 ? newTerritoryHousesDone / territoryTotalHouses : 0;
        
        const territoryUpdateData: any = {
            "stats.housesDone": newTerritoryHousesDone,
            progress: newTerritoryProgress,
            lastUpdate: serverTimestamp()
        };
        if(newStatus){
            territoryUpdateData.lastWorkedAt = serverTimestamp();
        }
        transaction.update(territoryRef, territoryUpdateData);
        
        transaction.update(congRef, { totalHousesDone: Math.max(0, (congDoc.data().totalHousesDone || 0) + incrementAmount) });

        if (newStatus) {
            const newActivityRef = doc(activityHistoryRef);
            transaction.set(newActivityRef, {
                type: "work",
                activityDate: Timestamp.now(),
                description: `Casa ${casa.number} (da ${quadraDoc.data().name}) foi feita.`,
                userId: user.uid,
                userName: user.name,
                createdAt: serverTimestamp(),
            });
            
            transaction.update(casaRef, { 
                status: true,
                lastWorkedBy: { uid: user.uid, name: user.name },
                activityLogId: newActivityRef.id 
            });

        } else {
            const newActivityRef = doc(activityHistoryRef);
            transaction.set(newActivityRef, {
                type: "unmark",
                activityDate: Timestamp.now(),
                description: `Desmarcou a casa ${casa.number} (da ${quadraDoc.data().name}).`,
                userId: user.uid,
                userName: user.name,
                createdAt: serverTimestamp(),
            });

            transaction.update(casaRef, {
                status: false,
                activityLogId: deleteField() 
            });
        }
    }).then(() => {
        const actionLabel = newStatus ? 'HOUSE_COMPLETED' : 'HOUSE_UNMARKED';
        const detailText = newStatus 
          ? `Marcou a casa ${casa.number} como feita na ${quadra?.name || 'quadra'} do território ${territory?.number || territoryId}.` 
          : `Desmarcou a casa ${casa.number} na ${quadra?.name || 'quadra'} do território ${territory?.number || territoryId}.`;

        logEvent(
            congregationId,
            user.uid,
            user.name,
            actionLabel,
            detailText,
            { territoryId, quadraId, houseId: casa.id, territoryNumber: territory?.number, quadraName: quadra?.name }
        );
    }).catch(async (error) => {
        console.warn("Transação no Firestore falhou (possível queda de rede). Salvando no IndexedDB:", error);
        await enqueuePendingHouseAction({
          congregationId,
          territoryId,
          quadraId,
          casaId: casa.id,
          casaNumber: casa.number,
          actionType: 'toggleStatus',
          newStatus,
          userName: user.name,
          userUid: user.uid,
        });
    });
  };

  const handleEditClick = (casa: Casa) => {
    setSelectedCasa(casa);
    setIsEditModalOpen(true);
  };

  const handleDeleteRequestFromModal = (house: Casa) => {
    setCasaToDelete(house);
    setIsConfirmDeleteOpen(true);
  };

  const executeDelete = async () => {
    if (!casaToDelete || !user?.congregationId || !territoryId || !quadraId) return;
    const congregationId = user.congregationId;

    runTransaction(db, async (transaction) => {
        const congRef = doc(db, 'congregations', congregationId);
        const territoryRef = doc(congRef, 'territories', territoryId);
        const quadraRef = doc(territoryRef, 'quadras', quadraId);
        const casaRef = doc(quadraRef, 'casas', casaToDelete.id);
        
        const quadraDoc = await transaction.get(quadraRef);
        const territoryDoc = await transaction.get(territoryRef);
        const casaDoc = await transaction.get(casaRef);
        const congDoc = await transaction.get(congRef);

        if (!quadraDoc.exists() || !territoryDoc.exists() || !casaDoc.exists() || !congDoc.exists()) {
            throw new Error("Documento não encontrado para a transação de exclusão.");
        }

        transaction.delete(casaRef);
        
        const wasDone = casaDoc.data().status === true;
        const quadraTotal = quadraDoc.data().totalHouses || 0;
        const quadraDone = quadraDoc.data().housesDone || 0;
        transaction.update(quadraRef, {
            totalHouses: quadraTotal - 1,
            housesDone: wasDone ? quadraDone - 1 : quadraDone
        });
        
        const territoryTotal = territoryDoc.data().stats.totalHouses || 0;
        const territoryDone = territoryDoc.data().stats.housesDone || 0;
        const newTerritoryTotal = territoryTotal - 1;
        const newTerritoryDone = wasDone ? territoryDone - 1 : territoryDone;
        const newProgress = newTerritoryTotal > 0 ? newTerritoryDone / newTerritoryTotal : 0;
        transaction.update(territoryRef, {
            "stats.totalHouses": newTerritoryTotal,
            "stats.housesDone": newTerritoryDone,
            progress: newProgress
        });

        const congTotalHouses = congDoc.data().totalHouses || 0;
        const congTotalHousesDone = congDoc.data().totalHousesDone || 0;
        transaction.update(congRef, {
            totalHouses: congTotalHouses - 1,
            totalHousesDone: wasDone ? congTotalHousesDone - 1 : congTotalHousesDone
        });

        const rawName = user?.name || 'Publicador';
        const activityHistoryRef = collection(territoryRef, 'activityHistory');
        const newActivityRef = doc(activityHistoryRef);

        transaction.set(newActivityRef, {
          type: "delete",
          activityDate: Timestamp.now(),
          description: `Excluiu a casa ${casaToDelete.number} (da ${quadraDoc.data().name || 'quadra'}).`,
          userId: user.uid,
          userName: rawName,
          user: rawName,
          createdAt: serverTimestamp(),
        });
    }).then(() => {
        logEvent(congregationId, user.uid, user.name, 'HOUSE_DELETED', `Excluiu a casa ${casaToDelete.number} da ${quadra?.name} do território ${territory?.number}.`, { 
            territoryId, 
            quadraId, 
            houseId: casaToDelete.id, 
            territoryNumber: territory?.number, 
            quadraName: quadra?.name,
            revertData: casaToDelete 
        });
    }).catch(async (error) => {
        const permissionError = new FirestorePermissionError({
            path: `congregations/${congregationId}/territories/${territoryId}/quadras/${quadraId}/casas/${casaToDelete.id}`,
            operation: 'delete',
        } satisfies SecurityRuleContext);
        errorEmitter.emit('permission-error', permissionError);
    });

    setIsConfirmDeleteOpen(false);
    setCasaToDelete(null);
  };

  const handleHouseClick = (houseId: string) => {
    if (!searchTerm) return;
    setSearchTerm('');
    setHighlightedHouseId(houseId);
  };

  const filteredCasas = casas.filter(c => 
    c.number.toLowerCase().includes(searchTerm.toLowerCase()) || 
    (c.observations && c.observations.toLowerCase().includes(searchTerm.toLowerCase()))
  );

  const currentQuadraIndex = allQuadras.findIndex(q => q.id === quadraId);
  const prevQuadra = currentQuadraIndex > 0 ? allQuadras[currentQuadraIndex - 1] : null;
  const nextQuadra = currentQuadraIndex < allQuadras.length - 1 ? allQuadras[currentQuadraIndex + 1] : null;

  
  if (userLoading || loading) {
    return <div className="flex h-full w-full items-center justify-center"><Loader className="animate-spin text-purple-600" size={48} /></div>;
  }
  
  if (!quadra || !territoryId) {
    return (
        <div className="flex flex-col items-center justify-center h-full text-center p-8">
            <h1 className="text-2xl font-bold text-destructive">Quadra Excluída</h1>
            <p className="text-muted-foreground mt-2">Esta quadra não existe mais. Você será redirecionado...</p>
        </div>
    );
  }

  if (!user || !user.congregationId) {
    return <div className="text-center p-10 text-red-500">Erro: Usuário não associado a uma congregação. Contate o administrador.</div>;
  }
  
  return (
    <>
      <div className="p-4 md:p-8 min-h-full">
        <OfflineHouseSyncBanner />
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-6 gap-4">
            <div>
              <Link href={`/dashboard/territorios/${territoryId}`} className="text-sm text-blue-600 hover:text-blue-800 dark:text-purple-400 dark:hover:text-purple-300 flex items-center mb-2">
                <ArrowLeft className="h-4 w-4 mr-2" />
                Voltar para {territory ? `${territory.number} - ${territory.name}` : 'o Território'}
              </Link>
              <div className="flex items-center gap-2">
                <Button variant="secondary" size="icon" asChild disabled={!prevQuadra}>
                  <Link href={prevQuadra ? `/dashboard/territorios/${territoryId}/quadras/${prevQuadra.id}` : '#'}>
                    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M13 15V19a1 1 0 0 1-1.81.75l-6.837-6.836a1.207 1.207 0 0 1 0-1.707L11.189 4.37A1 1 0 0 1 13 5.061V9a1 1 0 0 0 1 1h7a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-7a1 1 0 0 0-1 1z"/></svg>
                  </Link>
                </Button>
                <h1 className="text-xl sm:text-3xl font-bold text-gray-800 dark:text-white text-center">
                  {quadra.name || 'Detalhes da Quadra'}
                </h1>
                <Button variant="secondary" size="icon" asChild disabled={!nextQuadra}>
                   <Link href={nextQuadra ? `/dashboard/territorios/${territoryId}/quadras/${nextQuadra.id}` : '#'}>
                     <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 9a1 1 0 0 0 1-1V5.061a1 1 0 0 1 1.811-.75l6.836 6.836a1.207 1.207 0 0 1 0 1.707L12.812 19.63A1 1 0 0 1 11 18.938V15a1 1 0 0 0-1-1H3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h7z"/></svg>
                  </Link>
                </Button>
              </div>
            </div>
            <TutorialButton 
              videoId={TUTORIAL_IDS.MANAGE_HOUSES} 
              label="Como gerenciar números" 
            />
        </div>
        
        {isCampaignActive && (
          <div className="mb-6 p-4 bg-primary/10 border border-primary/20 rounded-lg flex items-center gap-3">
            <AlertCircle className="text-primary" />
            <p className="text-sm font-semibold">A campanha está ativa. A marcação de casas foi desativada temporariamente.</p>
          </div>
        )}

        <div className="bg-card p-4 rounded-lg shadow-md mb-6">
            <div className="grid grid-cols-4 gap-1 sm:gap-4 text-center">
                <div><p className="text-xs sm:text-sm text-muted-foreground">Total</p><p className="font-bold text-lg sm:text-2xl">{stats.total}</p></div>
                <div><p className="text-xs sm:text-sm text-muted-foreground">Feitos</p><p className="font-bold text-lg sm:text-2xl text-green-400">{stats.feitos}</p></div>
                <div><p className="text-xs sm:text-sm text-muted-foreground">Pendentes</p><p className="font-bold text-lg sm:text-2xl text-yellow-400">{stats.pendentes}</p></div>
                <div><p className="text-xs sm:text-sm text-muted-foreground">Progresso</p><p className="font-bold text-lg sm:text-2xl text-blue-400">{stats.progresso}%</p></div>
            </div>
             <div className="w-full bg-muted rounded-full h-2.5 mt-2">
                <div className="bg-blue-600 h-2.5 rounded-full" style={{ width: `${stats.progresso}%` }}></div>
            </div>
        </div>

        <div className="space-y-4">
            <div className="flex flex-col sm:flex-row gap-4 justify-between">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={20} />
                <input 
                  type="text" 
                  placeholder="Buscar número ou observação..." 
                  value={searchTerm} 
                  onChange={(e) => setSearchTerm(e.target.value)} 
                  className="w-full bg-card border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary pl-10 pr-10 py-2"
                />
                 {searchTerm && (
                  <button 
                    onClick={() => setSearchTerm('')} 
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    <X size={20} />
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <AddCasaModal 
                    territoryId={territoryId} 
                    quadraId={quadraId} 
                    congregationId={user.congregationId} 
                    onCasaAdded={handleCasaAdded} 
                    territoryNumber={territory?.number}
                    quadraName={quadra.name}
                />
                <Button onClick={() => setIsReorderModalOpen(true)} variant="info">
                  <ArrowUpDown className="h-4 w-4 mr-2" />
                  Reordenar
                </Button>
                <Button
                  onClick={() => setIsTutorialModalOpen(true)}
                  variant="outline"
                  size="icon"
                  title="Como reordenar os números?"
                  className="shrink-0 border-blue-500/30 text-blue-600 dark:text-blue-400 hover:bg-blue-500/10"
                >
                  <HelpCircle className="h-4 w-4" />
                </Button>
              </div>
            </div>
          
            <div className="bg-card rounded-lg shadow-md">
              <ul className="divide-y divide-border">
                {filteredCasas.map((casa) => (
                  <li 
                    key={casa.id}
                    onClick={() => handleHouseClick(casa.id)}
                    data-id={casa.id}
                    className="flex items-center p-3 transition-colors duration-300 hover:bg-muted/30"
                  >
                    
                    <input
                      type="checkbox"
                      checked={casa.status}
                      onChange={() => handleToggleCheckbox(casa)}
                      disabled={isCampaignActive}
                      className={cn(
                        "w-6 h-6 rounded-md border-2 border-primary text-primary focus:ring-primary cursor-pointer",
                        isCampaignActive && "opacity-50 cursor-not-allowed border-muted"
                      )}
                    />
                    <div className="ml-4 flex-grow cursor-pointer">
                      <p className={cn(
                        "font-bold text-lg",
                        casa.status ? 'text-muted-foreground' : 'text-foreground'
                      )}>{casa.number}</p>
                      {casa.observations && <p className="text-sm text-muted-foreground">{casa.observations}</p>}
                    </div>
                    
                    <button onClick={(e) => { e.stopPropagation(); handleEditClick(casa); }} className="p-2 rounded-full text-muted-foreground hover:text-foreground hover:bg-muted">
                        <Pencil size={18}/>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
        </div>
      </div>
      
      {selectedCasa && user.congregationId && (
        <EditCasaModal 
          isOpen={isEditModalOpen} 
          onClose={() => setIsEditModalOpen(false)} 
          casa={selectedCasa}
          territoryId={territoryId}
          quadraId={quadraId}
          congregationId={user.congregationId}
          onCasaUpdated={() => {}}
          onDeleteRequest={handleDeleteRequestFromModal}
          territoryNumber={territory?.number}
          quadraName={quadra.name}
        />
      )}

      {user.congregationId && (
        <ReorderCasasModal
          isOpen={isReorderModalOpen}
          onClose={() => setIsReorderModalOpen(false)}
          casas={casas}
          territoryId={territoryId}
          quadraId={quadraId}
          congregationId={user.congregationId}
          territoryNumber={territory?.number}
          quadraName={quadra.name}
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
            confirmText="Sim, confirmar"
            cancelText="Cancelar"
            variant="default"
        />
      )}

      <ReorderTutorialGuidedTour
        showTipBalloon={showReorderTipBalloon}
        onCloseTipBalloon={() => setShowReorderTipBalloon(false)}
        onDismissForever={handleDismissReorderTipForever}
        onOpenReorderModal={() => setIsReorderModalOpen(true)}
        isTutorialOpen={isTutorialModalOpen}
        onTutorialOpenChange={setIsTutorialModalOpen}
      />
    </>
  );
}

export default withAuth(QuadraDetailPage);
