
"use client";

import { useState } from 'react';
import type { AppUser } from '@/types/types';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { MoreVertical, Check, Trash2, XCircle, Edit, User, Clock } from 'lucide-react';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { getInitials } from '@/lib/utils';
import { formatDistanceToNow } from 'date-fns';
import { ptBR } from 'date-fns/locale';

export const UserListItem = ({ 
    user, 
    currentUser, 
    onUpdate, 
    onApprove,
    onReject,
    onDelete,
    onEdit
}: { 
    user: AppUser, 
    currentUser: AppUser, 
    onUpdate: (userId: string, data: object) => void, 
    onApprove: (userId: string, initialRole: AppUser['role']) => void,
    onReject: (userId: string) => void,
    onDelete: (userId: string, userName: string) => void,
    onEdit: (user: AppUser) => void
}) => {
  const isOnline = user.isOnline === true;
  const isAdmin = currentUser.role === 'Administrador';
  const [approveOpen, setApproveOpen] = useState(false);
  const [initialRole, setInitialRole] = useState<AppUser['role']>('Publicador');
  
  const canShowMenu = currentUser.uid !== user.uid && isAdmin;

  const handleConfirmApprove = () => {
    setApproveOpen(false);
    onApprove(user.uid, initialRole);
  };
  const handleDelete = () => onDelete(user.uid, user.name);
  const handleEdit = () => onEdit(user);

  const getStatusClass = (status: AppUser['status']) => {
    switch (status) {
      case 'ativo': return 'bg-green-500 text-white';
      case 'pendente': return 'bg-yellow-500 text-black';
      case 'rejeitado': return 'bg-red-500 text-white';
      case 'inativo': return 'bg-orange-500 text-white';
      case 'bloqueado': return 'bg-gray-700 text-white';
      default: return 'bg-gray-400 text-white';
    }
  };

  const getRoleClass = (role: string) => {
    switch (role) {
      case 'Administrador': return 'bg-purple-500 text-white';
      case 'Dirigente': return 'bg-blue-500 text-white';
      case 'Servo de Territórios': return 'bg-cyan-500 text-white';
      case 'Ajudante de Servo de Territórios': return 'bg-teal-500 text-white';
      default: return 'bg-gray-200 dark:bg-gray-600 text-gray-800 dark:text-gray-200';
    }
  };

  return (
    <li className={`p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b dark:border-gray-700 ${user.status === 'pendente' ? 'bg-yellow-500/10' : ''}`}>
      <div className="flex items-center flex-1 min-w-0">
        <div className="relative flex-shrink-0 mr-4">
          <Avatar className="border-2 border-primary">
            <AvatarFallback>
              {getInitials(user.name) || <User size={20} />}
            </AvatarFallback>
          </Avatar>
          <span 
            className={`absolute bottom-0 right-0 block h-3.5 w-3.5 rounded-full ring-2 ring-card 
              ${isOnline ? 'bg-green-500 animate-pulse' : 'bg-gray-500'}`} 
            title={isOnline ? 'Online' : 'Offline'}
          />
        </div>
        <div className="min-w-0 space-y-0.5">
            <p className="font-semibold text-gray-900 dark:text-white truncate">
              {user.name}
              {user.uid === currentUser.uid && <span className="text-purple-400 font-normal ml-2">(Você)</span>}
            </p>
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <Clock size={12} />
              <span>
                {isOnline ? 'Ativo agora' : (user.lastSeen?.toDate ? `Visto ${formatDistanceToNow(user.lastSeen.toDate(), { addSuffix: true, locale: ptBR })}` : 'Desconectado')}
              </span>
            </div>
        </div>
      </div>
      
      <div className="flex items-center justify-end gap-3 shrink-0">
        <div className="flex items-center justify-end gap-3 shrink-0">
          <span className={`px-3 py-1 text-xs font-medium rounded-full ${getStatusClass(user.status)}`}>
              {user.status.charAt(0).toUpperCase() + user.status.slice(1)}
          </span>
          <span className={`px-3 py-1 text-xs font-medium rounded-full ${getRoleClass(user.role)}`}>{user.role}</span>
        </div>
        
        {canShowMenu ? (
            <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button className="p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-700">
                    <MoreVertical size={20} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-56" align="end">
                    {user.status === 'pendente' && (
                      <>
                        <DropdownMenuItem onClick={() => { setInitialRole('Publicador'); setApproveOpen(true); }} className="text-green-600 dark:text-green-400 focus:bg-green-500 focus:text-white">
                          <Check className="mr-2 h-4 w-4"/>Aprovar...
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => onReject(user.uid)} className="text-red-500 dark:text-red-400 focus:bg-red-500 focus:text-white">
                          <XCircle className="mr-2 h-4 w-4"/>Rejeitar
                        </DropdownMenuItem>
                      </>
                    )}
                    {isAdmin && user.status !== 'pendente' && (
                        <DropdownMenuItem onClick={handleEdit} className="focus:bg-blue-500 focus:text-white">
                          <Edit className="mr-2 h-4 w-4"/>Editar Usuário
                        </DropdownMenuItem>
                    )}
                    {isAdmin && user.uid !== currentUser.uid && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={handleDelete} className="text-red-500 dark:text-red-400 focus:bg-red-500 focus:text-white">
                          <Trash2 className="mr-2 h-4 w-4"/>Excluir (Permanente)
                        </DropdownMenuItem>
                      </>
                    )}
                </DropdownMenuContent>
            </DropdownMenu>
        ) : (
          <div className="w-9 h-9" />
        )}
      </div>

      <Dialog open={approveOpen} onOpenChange={setApproveOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Aprovar {user.name}</DialogTitle>
            <DialogDescription>Escolha o papel inicial que este usuário terá na congregação.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-2">
            <Label htmlFor={`approve-role-${user.uid}`}>Papel inicial</Label>
            <Select value={initialRole} onValueChange={(v) => setInitialRole(v as AppUser['role'])}>
              <SelectTrigger id={`approve-role-${user.uid}`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Publicador">Publicador</SelectItem>
                <SelectItem value="Ajudante de Servo de Territórios">Ajudante de Servo de Territórios</SelectItem>
                <SelectItem value="Servo de Territórios">Servo de Territórios</SelectItem>
                <SelectItem value="Dirigente">Dirigente</SelectItem>
                <SelectItem value="Administrador">Administrador</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setApproveOpen(false)}>Cancelar</Button>
            <Button onClick={handleConfirmApprove}>Aprovar Usuário</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </li>
  );
};
