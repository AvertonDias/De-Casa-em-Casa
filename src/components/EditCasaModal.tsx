
"use client";

import { useState, useEffect, useRef } from 'react';
import { doc, updateDoc, runTransaction, collection, addDoc, serverTimestamp, Timestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { Casa } from '@/types/types';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter, DialogClose } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Trash2, Loader } from 'lucide-react';
import { errorEmitter } from '@/firebase/error-emitter';
import { FirestorePermissionError, type SecurityRuleContext } from '@/firebase/errors';
import { logEvent } from '@/lib/audit';
import { useUser } from '@/contexts/UserContext';
import { visitorFetch } from '@/lib/apiClient';


interface EditCasaModalProps {
  isOpen: boolean;
  onClose: () => void;
  casa: Casa;
  territoryId: string;
  quadraId: string;
  onCasaUpdated: () => void;
  congregationId: string;
  onDeleteRequest: (house: Casa) => void;
  territoryNumber?: string;
  quadraName?: string;
  isVisitorMode?: boolean;
  visitorName?: string;
}

export function EditCasaModal({ isOpen, onClose, casa, territoryId, quadraId, onCasaUpdated, congregationId, onDeleteRequest, territoryNumber, quadraName, isVisitorMode = false, visitorName: visitorNameProp }: EditCasaModalProps) {
  const { user } = useUser();
  const [formData, setFormData] = useState(casa);
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const numberInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setFormData(casa);
      setError('');
      setTimeout(() => {
        numberInputRef.current?.focus();
        numberInputRef.current?.select();
      }, 100);
    }
  }, [isOpen, casa]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const { id, value } = e.target;
    setFormData(prev => ({ ...prev, [id]: value }));
  };
  
  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');

    if (!congregationId) {
      setError("ID da congregação não encontrado. Ação bloqueada.");
      setIsLoading(false);
      return;
    }

    const casaRef = doc(db, 'congregations', congregationId, 'territories', territoryId, 'quadras', quadraId, 'casas', casa.id);
    
    // Calcular o que mudou para o log
    const changes: string[] = [];
    if (formData.number.toUpperCase() !== casa.number) 
        changes.push(`Nº: ${casa.number} -> ${formData.number.toUpperCase()}`);
    if (formData.observations !== (casa.observations || '')) 
        changes.push(`Obs: Alterada`);

    const detailText = `Editou a casa ${casa.number} na ${quadraName || 'quadra'} do território ${territoryNumber || territoryId}.${changes.length > 0 ? ` [${changes.join(' | ')}]` : ''}`;

    const rawName = visitorNameProp || user?.name || (typeof localStorage !== 'undefined' ? localStorage.getItem(`visitor_name_${congregationId}_${territoryId}`) || 'Visitante' : 'Visitante');
    const isVis = isVisitorMode || !user;
    const actorDisplayName = isVis ? (rawName.includes('(Visitante)') ? rawName : `${rawName} (Visitante)`) : rawName;

    if (isVisitorMode) {
      try {
        const res = await visitorFetch('/api/visitor/houses/action', congregationId, territoryId, {
          method: 'POST',
          body: JSON.stringify({
            congregationId,
            territoryId,
            quadraId,
            casaId: casa.id,
            action: 'edit',
            number: formData.number,
            observations: formData.observations,
            visitorName: rawName,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || 'Não foi possível salvar a casa.');
        }
        onCasaUpdated();
        onClose();
      } catch (err: any) {
        setError(err?.message || 'Erro ao salvar as alterações.');
      } finally {
        setIsLoading(false);
      }
      return;
    }

    const territoryRef = doc(db, 'congregations', congregationId, 'territories', territoryId);
    const activityHistoryRef = collection(territoryRef, 'activityHistory');

    updateDoc(casaRef, {
      number: formData.number.toUpperCase(),
      observations: formData.observations,
    }).then(async () => {
      try {
        await addDoc(activityHistoryRef, {
          type: 'edit',
          activityDate: Timestamp.now(),
          description: `Editou a casa ${casa.number} (da ${quadraName || 'quadra'})${changes.length > 0 ? ` [${changes.join(' | ')}]` : ''}.`,
          userId: user?.uid || '',
          userName: actorDisplayName,
          user: actorDisplayName,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn("Erro ao salvar no historico:", err);
      }

      if (user) {
        logEvent(congregationId, user.uid, user.name, 'HOUSE_EDITED', detailText, { 
            territoryId, 
            quadraId, 
            houseId: casa.id,
            territoryNumber: territoryNumber,
            quadraName: quadraName
        });
      }
      onClose();
      onCasaUpdated();
    }).catch(async (serverError) => {
      const permissionError = new FirestorePermissionError({
        path: casaRef.path,
        operation: 'update',
        requestResourceData: { number: formData.number.toUpperCase(), observations: formData.observations },
      } satisfies SecurityRuleContext);
      errorEmitter.emit('permission-error', permissionError);
    }).finally(() => {
      setIsLoading(false);
    });
  };
  
  const handleRequestDelete = () => {
    if (!casa) return;
    const congRef = doc(db, 'congregations', congregationId);

    runTransaction(db, async (transaction) => {
      const congDoc = await transaction.get(congRef);
      if (!congDoc.exists()) {
        throw "Documento da congregação não encontrado!";
      }
    }).then(() => {
        onDeleteRequest(casa);
        onClose();
    }).catch(async (serverError) => {
        const permissionError = new FirestorePermissionError({
            path: congRef.path,
            operation: 'update',
        } satisfies SecurityRuleContext);
        errorEmitter.emit('permission-error', permissionError);
    });
  };

  const hasChanges = casa && (formData.number !== casa.number || formData.observations !== (casa.observations || ''));
  
  if (!isOpen) return null;

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent onOpenAutoFocus={(e) => e.preventDefault()}>
            <DialogHeader>
              <DialogTitle>Editar Item</DialogTitle>
              <DialogDescription>
                Altere o número ou as observações deste item.
              </DialogDescription>
            </DialogHeader>
            
            <form id="edit-casa-form" onSubmit={handleUpdate} className="mt-4 space-y-4">
                <div>
                  <label htmlFor="number" className="text-sm font-medium text-muted-foreground">Número</label>
                  <Input 
                      id="number" 
                      ref={numberInputRef}
                      value={formData.number} 
                      onChange={handleChange} 
                      placeholder="Número" 
                      className="mt-1 uppercase"
                  />
                </div>
                <div>
                  <label htmlFor="observations" className="text-sm font-medium text-muted-foreground">Observações</label>
                  <Textarea 
                      id="observations" 
                      value={formData.observations} 
                      onChange={handleChange} 
                      placeholder="Ex: Casa de esquina na Rua dos Pioneiros" 
                      rows={3} 
                      className="w-full mt-1"
                  />
                </div>
                
                {error && <p className="text-destructive text-sm">{error}</p>}
                
            </form>
            <DialogFooter className="flex-row items-center justify-between gap-2 pt-4 border-t sm:justify-between">
                <Button 
                    type="button" 
                    variant="ghost"
                    size="sm"
                    onClick={handleRequestDelete}
                    disabled={isLoading}
                    className="h-8 px-2 text-xs text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Excluir
                </Button>
                <div className="flex items-center gap-2">
                    <DialogClose asChild>
                        <Button type="button" variant="secondary">Cancelar</Button>
                    </DialogClose>
                    <Button type="submit" form="edit-casa-form" disabled={isLoading || !hasChanges}>
                      {isLoading ? <><Loader className="mr-2 h-4 w-4 animate-spin"/> Salvando...</> : 'Salvar'}
                    </Button>
                </div>
            </DialogFooter>
        </DialogContent>
    </Dialog>
  );
}
