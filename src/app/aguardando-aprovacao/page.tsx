"use client";

import { useState, useEffect } from 'react';
import { useUser } from "@/contexts/UserContext";
import { Loader, MailCheck, Users, MessageCircle } from "lucide-react";
import withAuth from "@/components/withAuth";
import { Button } from '@/components/ui/button';
import { authedFetch } from '@/lib/apiClient';
import { Footer } from '@/components/Footer';

interface Manager {
    uid: string;
    name: string;
    whatsapp?: string;
}

function AguardandoAprovacaoPage() {
    const { user, loading: userLoading, logout } = useUser();
    const [managers, setManagers] = useState<Manager[]>([]);
    const [loadingManagers, setLoadingManagers] = useState(true);
    const [congName, setCongName] = useState<string>('');
    const [pendingTemplate, setPendingTemplate] = useState<string | null>(null);

    useEffect(() => {
        if (user?.congregationId) {
            const fetchManagersAndCongregation = async () => {
                setLoadingManagers(true);
                try {
                    const res = await authedFetch('/api/users/waiting-contacts');
                    if (res.ok) {
                        const data = await res.json();
                        setCongName(typeof data.congregationName === 'string' ? data.congregationName : '');
                        setPendingTemplate(typeof data.pendingTemplate === 'string' ? data.pendingTemplate : null);
                        setManagers(Array.isArray(data.managers) ? data.managers : []);
                    }
                } catch (error) {
                    console.error("Erro ao buscar contatos:", error);
                } finally {
                    setLoadingManagers(false);
                }
            };
            fetchManagersAndCongregation();
        } else if (!userLoading) {
            setLoadingManagers(false);
        }
    }, [user, userLoading]);

    if (userLoading) {
        return (
            <div className="flex flex-col items-center justify-center min-h-screen bg-background text-foreground text-center p-4">
                <Loader className="animate-spin text-primary" size={48} />
                <p className="mt-4">Carregando seus dados...</p>
            </div>
        );
    }

    const handleWhatsAppClick = (whatsapp: string | undefined) => {
        if (!whatsapp || !user) return;
        
        const number = whatsapp.replace(/\D/g, '');
        
        const defaultTemplate = "Olá, sou [Nome do Usuário]. Acabei de solicitar acesso ao aplicativo De Casa em Casa para a congregação [Nome da Congregação]. Você poderia aprovar meu acesso, por favor?";
        const template = pendingTemplate || defaultTemplate;
        
        const message = template
          .replace('[Nome do Usuário]', user.name)
          .replace('[Nome da Congregação]', congName || '');

        const url = `https://wa.me/55${number}?text=${encodeURIComponent(message)}`;
        window.open(url, '_blank');
    };

    return (
        <div className="flex flex-col min-h-screen bg-background">
            <div className="flex-grow flex items-center justify-center p-4">
                <div className="w-full max-w-lg p-8 space-y-6 bg-card text-card-foreground rounded-xl shadow-lg">
                    <div className="text-center">
                        <MailCheck size={64} className="mx-auto text-primary" />
                        <h1 className="text-2xl font-bold mt-4">Solicitação Recebida!</h1>
                        <p className="text-muted-foreground mt-2">
                            Olá, <span className="font-semibold text-foreground">{user?.name}</span>!
                            Sua solicitação de acesso para a congregação <span className="font-semibold text-foreground">{congName || '...'}</span> foi enviada.
                        </p>
                    </div>

                    <div className="pt-4 border-t border-border">
                        <h2 className="text-center text-lg font-semibold flex items-center justify-center gap-2">
                            <Users size={20} />
                            Avise um dos Dirigentes abaixo
                        </h2>
                        
                        {loadingManagers ? (
                            <div className="pt-4 text-center">
                                <Loader className="animate-spin mx-auto text-primary" />
                                <p className="text-sm text-muted-foreground mt-2">Buscando contatos...</p>
                            </div>
                        ) : managers.length > 0 ? (
                            <div className="space-y-2 mt-4">
                                {managers.map((manager) => (
                                    <div key={manager.uid} className="flex items-center justify-between p-2 bg-muted/50 rounded-md">
                                        <span className="font-medium">{manager.name}</span>
                                        {manager.whatsapp ? (
                                            <Button size="sm" variant="ghost" onClick={() => handleWhatsAppClick(manager.whatsapp)} className="text-green-500 hover:text-green-600 hover:bg-green-500/10">
                                                <MessageCircle size={16} className="mr-2" /> WhatsApp
                                            </Button>
                                        ) : (
                                            <span className="text-xs text-muted-foreground">Sem contato</span>
                                        )}
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <p className="text-center text-sm text-muted-foreground mt-4">
                                Nenhum contato de dirigente encontrado para esta congregação. Por favor, aguarde a aprovação.
                            </p>
                        )}
                    </div>

                    <div className="pt-4 border-t border-border">
                        <Button
                            onClick={() => logout()}
                            variant="destructive"
                            className="w-full"
                        >
                            Sair
                        </Button>
                    </div>
                </div>
            </div>
            <Footer />
        </div>
    );
}

export default withAuth(AguardandoAprovacaoPage);
