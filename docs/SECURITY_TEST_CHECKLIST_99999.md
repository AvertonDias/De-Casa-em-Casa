# Checklist Manual de Validação de Segurança — Congregação de Teste `99999`

Execute este roteiro **apenas** na congregação de teste `99999` (e em uma segunda congregação fictícia de apoio, se disponível) após publicar a versão compatível do aplicativo e antes de encerrar a janela de publicação. **Não teste exclusões ou alterações em dados de congregações reais.**

---

## Pré-requisitos
- [ ] Variável `VISITOR_SESSION_SECRET` configurada no ambiente (Vercel) antes de testar visitante.
- [ ] `GOOGLE_APPLICATION_CREDENTIALS_JSON` e `NEXT_PUBLIC_APP_URL` confirmadas.
- [ ] Testes automatizados de emulador executados localmente (`npm i -D @firebase/rules-unit-testing` + JDK 17+ + `npm run test:rules`).
- [ ] Contas de teste separadas dentro da congregação `99999` (sem usar dados pessoais reais).
- [ ] Login anônimo ainda ativado no Firebase Console (só desativar no último passo).

---

## 1. Estranho (sem login)
- [ ] Não consegue ler documentos de `congregations`, `territories`, `quadras`, `casas`, `activityHistory`, `auditLogs`, `users` ou `feedbacks`.
- [ ] Não consegue alterar, criar ou excluir territórios, quadras, casas ou congregações.
- [ ] Não consegue listar ou baixar arquivos do Firebase Storage.
- [ ] Não consegue ler nem gravar `/status/*` ou `/presence/*` no Realtime Database.
- [ ] No cadastro (`/cadastro`), busca o número `99999` apenas via `/api/congregations/lookup` (retorna somente `exists`, `congregationId`, `name`).
- [ ] Chamadas sem token para `/api/users/directory`, `/api/users/manage`, `/api/presence`, `/api/visitor/tokens` e `/api/notifications/*` retornam `401`.

## 2. Conta anônima (enquanto o provedor ainda estiver ligado)
- [ ] Tentativa de ler `users`, `congregations`, `territories`, `quadras`, `casas` ou `feedbacks` é negada.
- [ ] Tentativa de criar perfil em `users/{uid}` é negada.
- [ ] Tentativa de ler/gravar/excluir no Storage é negada.
- [ ] Tentativa de ler/gravar no Realtime Database é negada.
- [ ] Chamadas às APIs internas (`/api/users/*`, `/api/presence`, `/api/visitor/tokens`, `/api/notifications/devices`, `/api/notifications/send`, `/api/congregations/create`) retornam `403`.

## 3. Usuário pendente, recusado e bloqueado
- [ ] Novo cadastro em `/cadastro` grava somente campos permitidos com `role: 'Publicador'` e `status: 'pendente'`.
- [ ] Tentativa adulterada de criar perfil com `role: 'Administrador'` ou `status: 'ativo'` (via console/SDK) é negada pelas regras.
- [ ] Usuário `pendente` é direcionado para `/aguardando-aprovacao` e vê apenas o nome da congregação e contatos mínimos da liderança (via `/api/users/waiting-contacts`).
- [ ] Usuário `pendente`, `rejeitado` ou `bloqueado` não consegue ler territórios, quadras, casas, usuários ou arquivos do Storage, nem chamar `/api/users/directory`.
- [ ] Usuário `pendente`, `rejeitado` ou `bloqueado` consegue apenas sair da conta.

## 4. Publicador e Ajudante (de Servo de Territórios)
- [ ] Consegue visualizar territórios, quadras e casas da congregação `99999`.
- [ ] Consegue marcar/desmarcar casa (desmarque cria evento `type: 'unmark'` em `activityHistory`, sem apagar histórico), adicionar/editar/remover número e reordenar casas.
- [ ] Consegue gerar link/QR Code de visitante e revogar o próprio link.
- [ ] **Não** vê nem acessa menus de `Usuários`, `Designar`, `Estatísticas`, `Disponíveis`, `S-13`, `Histórico` ou configurações da congregação.
- [ ] **Não** consegue criar, editar ou excluir território ou quadra.
- [ ] **Não** consegue listar `/api/users/directory` (`403`) nem consultar `/api/presence` (`403`).
- [ ] **Não** consegue enviar push/notificação para outro usuário via `/api/notifications/send` (`403`), mas consegue testar push para si mesmo.
- [ ] **Não** consegue revogar link de visitante criado por outro usuário (`403`).
- [ ] **Não** consegue alterar o próprio `role`, `status` ou `congregationId` no Firestore.

## 5. Dirigente (e aliases legados `Ancião` e `Servo Ministerial`)
- [ ] Tem todo o acesso do Publicador.
- [ ] Acessa `Designar`, `Estatísticas`, `Disponíveis` e `S-13`.
- [ ] Consegue designar, devolver e cobrar territórios da congregação `99999`.
- [ ] Consegue listar usuários via `/api/users/directory` **sem** receber `email`, `fcmToken` ou `fcmTokens` (apenas dados mínimos + `whatsapp` para designação).
- [ ] Consegue consultar presença online filtrada via `/api/presence` (somente membros da congregação `99999`).
- [ ] Consegue enviar notificação de designação para membro da congregação `99999`.
- [ ] Consegue revogar links de visitante da congregação `99999`.
- [ ] **Não** consegue aprovar, recusar, mudar papel/status ou excluir usuários (`/api/users/manage` retorna `403`).
- [ ] **Não** consegue criar/editar/excluir territórios ou quadras.
- [ ] **Não** consegue ler `auditLogs` (`Histórico`) nem reverter ações.

## 6. Servo de Territórios
- [ ] Tem todo o acesso do Dirigente.
- [ ] Consegue criar, editar e excluir territórios e quadras na congregação `99999`.
- [ ] Consegue enviar e excluir cartão de território no Storage em `congregations/99999/territories/{territoryId}/cards/{fileName}` (`png`, `jpeg` ou `webp`, até 5 MB).
- [ ] Upload acima de 5 MB ou com tipo não permitido (ex.: PDF/SVG/HTML) é bloqueado no Storage.
- [ ] **Não** consegue aprovar/promover/excluir usuários (`/api/users/manage` retorna `403`).
- [ ] **Não** consegue ler `auditLogs` (`Histórico`) nem reverter ações.

## 7. Administrador e proteção do último Administrador
- [ ] Tem todo o acesso do Servo de Territórios na congregação `99999`.
- [ ] Ao aprovar um pendente, consegue escolher o papel inicial na tela; grava `approvedByUid`, `approvedByName`, `approvedAt`, `roleUpdatedByUid`, `roleUpdatedByName`, `roleUpdatedAt` e evento `USER_APPROVED` em `auditLogs`.
- [ ] Ao mudar papel/status ou excluir usuário, o servidor registra auditoria e, na exclusão, remove `devices`, `notifications`, `loginAttempts` e conta Auth.
- [ ] Consegue ver `email` no diretório (`/api/users/directory`), mas **não** recebe `fcmToken`/`fcmTokens`.
- [ ] Consegue editar configurações da congregação `99999` e ler `feedbacks` apenas da congregação `99999`.
- [ ] Consegue visualizar `Histórico` (`auditLogs`) e reverter exclusão ou `TERRITORY_RESET` — confirmar que a reversão cria um **novo** registro `REVERT_ACTION` e que registros antigos não podem ser editados nem apagados.
- [ ] **Último Administrador:** com apenas 1 Administrador ativo na `99999`, tentar rebaixá-lo, desativá-lo/bloqueá-lo ou excluí-lo via `/api/users/manage` retorna `409` e é bloqueado.
- [ ] Com 2 Administradores ativos na `99999`, rebaixar um funciona normalmente; depois, o remanescente volta a estar protegido.
- [ ] Fluxo de criar nova congregação (`/nova-congregacao`) cria a nova congregação via servidor e torna o criador Administrador ativo **somente** daquela nova congregação.
- [ ] Exclusão direta de documento em `users/{uid}` pelo cliente continua bloqueada (`allow delete: if false`).

## 8. Isolamento entre congregações (outra congregação)
- [ ] Mesmo como `Administrador` de outra congregação, tentar ler/editar `users`, `congregations/99999`, territórios, quadras, casas, `auditLogs` ou `feedbacks` da `99999` é negado.
- [ ] Tentar chamar `/api/users/manage` para usuário de outra congregação retorna `403`.
- [ ] Tentar enviar notificação via `/api/notifications/send` para usuário de outra congregação retorna falha com motivo `"Usuário fora da sua congregação."`.
- [ ] `/api/presence` não retorna UIDs de outra congregação.
- [ ] Tentativa de revogar token de visitante de outra congregação falha (`404`/`403`).

## 9. Visitante (válido, expirado, revogado e link antigo sem token)
- [ ] **Válido:** ao abrir `/visitante/99999/{territoryId}?t=...`, **não** cria usuário anônimo no Auth; cria sessão assinada em cookie `HttpOnly` (com fallback `X-Visitor-Session`); carrega apenas o território autorizado, suas quadras, casas e cartão (via `/api/visitor/card`).
- [ ] **Ações permitidas:** visitante válido consegue marcar/desmarcar, adicionar/editar/remover número e reordenar casas **somente** nesse território (gravando `activityHistory` com `isVisitor: true` e `visitorTokenId`).
- [ ] **Escopo travado:** visitante não consegue acessar outro território, usuários, designações, exclusão de quadra/território ou `auditLogs`.
- [ ] **Expirado:** token com `expiresAt` no passado é recusado em `/api/visitor/session` e nas rotas `/api/visitor/*`.
- [ ] **Revogado:** após clicar em **Revogar** no modal de QR Code, o link/sessão deixa de funcionar imediatamente (`403`) e grava `VISITOR_LINK_REVOKED` em `auditLogs`.
- [ ] **Sem token (link antigo):** abrir `/visitante/99999/{territoryId}` sem `?t=` e sem sessão ativa é bloqueado com mensagem clara pedindo novo QR Code.
- [ ] **QR Code visual:** logo `De casa em casa ico sem nome.png` permanece centralizada e nítida sobre o QR Code (incluindo no download PNG em 1024px) e a leitura pela câmera funciona.

## 10. Membro ativo + notificações push
- [ ] Ao abrir o app logado com permissão concedida, o token do dispositivo é registrado via `/api/notifications/devices` (gravando em `users/{uid}/devices/{deviceId}` sem apagar outros dispositivos).
- [ ] Ativar/desativar notificações no perfil atualiza `pushNotificationsEnabled`, `notificationPromptHandled` e `pushSubscriptionUpdated` sem erro `permission-denied`.
- [ ] Botão **Enviar Teste** aguarda `/api/notifications/send` e exibe o resultado real (quantidade de dispositivos entregues ou motivo da falha).
- [ ] Designação cria uma única notificação interna (`notifId`) e dispara o push sem duplicar o documento.
- [ ] Usuário consegue ler, marcar como lida (`isRead`, `readAt`) e apagar apenas as próprias notificações.
- [ ] Push em segundo plano (app fechado) chega corretamente no PWA/navegador e no Android (se `google-services.json` estiver configurado).
- [ ] `/api/cron/check-overdue` sem `Authorization: Bearer <CRON_SECRET>` retorna `401`.

## 11. Tokens de push e WhatsApp ocultos
- [ ] Nenhum token FCM (`fcmToken`, `fcmTokens`, `users/{uid}/devices`) aparece na resposta de `/api/users/directory` (nem para `Administrador`), nem em logs do console.
- [ ] `whatsapp` **não** é acessível para `Publicador`, `Ajudante`, `pendente`, `rejeitado`, `bloqueado` ou `visitante` (exceto o próprio perfil e, na tela de aguardando aprovação, apenas contatos mínimos de liderança da congregação pedida).
- [ ] `email` de outros membros aparece **somente** para `Administrador` ativo da mesma congregação.
- [ ] `visitorTokens`, `resetTokens` e `loginAttempts` permanecem totalmente fechados no cliente.

## 12. Arquivo de outra congregação no Storage
- [ ] Membro ativo (incluindo `Administrador`) da congregação `99999` **não** consegue ler, gravar nem excluir arquivos em `congregations/{outraCong}/territories/.../cards/...` nem em `congregations/{outraCong}/avatars/...`.
- [ ] Caminhos legados `territory_cards/` e `debug_uploads/` estão negados para todos os clientes.
- [ ] Avatar em `congregations/99999/avatars/{uid}/{fileName}` só pode ser gravado/excluído pelo próprio `uid` (`png`/`jpeg`/`webp`, até 2 MB).
- [ ] `/api/visitor/card` recusa qualquer `cardUrl` fora de `data:image/...` ou do prefixo `congregations/{congId}/territories/{territoryId}/cards/`.
