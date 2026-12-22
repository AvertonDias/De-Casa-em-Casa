"use client";

import { useState } from "react";
import { getStorage, ref, uploadBytes, getDownloadURL } from "firebase/storage";
import { app } from "@/lib/firebase";
import { useUser } from "@/contexts/UserContext";
import withAuth from "@/components/withAuth";

const storage = getStorage(app);

function UploadTestPage() {
  const { user } = useUser();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [feedback, setFeedback] = useState<string>('');

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files && event.target.files[0]) {
      setSelectedFile(event.target.files[0]);
      setFeedback('');
    }
  };

  const handleUpload = async () => {
    if (!selectedFile || !user?.congregationId) {
      setFeedback("Erro: Nenhum arquivo selecionado ou congregação inválida.");
      return;
    }

    if (!['image/png', 'image/jpeg', 'image/webp'].includes(selectedFile.type)) {
      setFeedback("Erro: Apenas imagens PNG, JPG ou WEBP são permitidas.");
      return;
    }
    if (selectedFile.size > 5 * 1024 * 1024) {
      setFeedback("Erro: Tamanho máximo permitido é 5MB.");
      return;
    }

    setIsUploading(true);
    setFeedback("Iniciando upload...");

    const safeName = selectedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const filePath = `congregations/${user.congregationId}/territories/_test/cards/${Date.now()}-${safeName}`;
    const storageRef = ref(storage, filePath);
    const metadata = { contentType: selectedFile.type };

    try {
      setFeedback("Enviando arquivo para o Storage...");
      const uploadTask = await uploadBytes(storageRef, selectedFile, metadata);
      
      setFeedback("Upload completo! Obtendo URL...");
      await getDownloadURL(uploadTask.ref);

      setFeedback(`SUCESSO! Arquivo enviado para o caminho protegido da congregação: ${filePath}`);

    } catch (error: any) {
      console.error("ERRO NO TESTE DE UPLOAD:", error?.code || 'erro');
      setFeedback(`FALHA: ${error?.code || 'erro'} - ${error?.message || 'Permissão negada'}`);
    } finally {
      setIsUploading(false);
    }
  };

  return (
    <div className="p-8 space-y-4">
      <h1 className="text-2xl font-bold">Página de Teste de Upload</h1>
      <p>Restrito a Administradores e Servos de Territórios. Testa o envio seguro para a pasta da congregação.</p>
      
      <div>
        <label htmlFor="file-input" className="block mb-2">1. Selecione um arquivo de imagem (PNG, JPG ou WEBP até 5MB):</label>
        <input id="file-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={handleFileChange} className="bg-card p-2 rounded-md" />
      </div>
      
      <button onClick={handleUpload} disabled={isUploading || !selectedFile} className="bg-primary text-white px-4 py-2 rounded-md disabled:opacity-50">
        {isUploading ? "Enviando..." : "2. Testar Upload"}
      </button>

      {feedback && (
        <div className="mt-4 p-4 bg-card rounded-md">
          <p className="font-mono text-sm">{feedback}</p>
        </div>
      )}
    </div>
  );
}

export default withAuth(UploadTestPage, ['Administrador', 'Servo de Territórios']);