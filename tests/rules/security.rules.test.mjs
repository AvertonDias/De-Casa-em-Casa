// Testes automatizados das Regras de Segurança (Firestore, Storage e Realtime Database)
// Requer Java (JDK 17+) e @firebase/rules-unit-testing instalado como devDependency.
// Execute com: npm run test:rules

import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  collection,
  getDocs,
  query,
  where,
  deleteField,
  arrayUnion,
} from 'firebase/firestore';
import { ref as storageRef, getBytes, uploadString, deleteObject } from 'firebase/storage';
import { ref as dbRef, get as dbGet, set as dbSet } from 'firebase/database';

const PROJECT_ID = 'dcec-rules-test';
const CONG_A = 'cong_a';
const CONG_B = 'cong_b';
const TERR_A1 = 'terr_a1';
const QUADRA_A1 = 'quadra_a1';
const CASA_A1 = 'casa_a1';
const TERR_B1 = 'terr_b1';

let testEnv;

function anonCtx(uid) {
  return testEnv.authenticatedContext(uid, {
    firebase: { sign_in_provider: 'anonymous' },
  });
}

function userCtx(uid, email, extraClaims = {}) {
  return testEnv.authenticatedContext(uid, {
    email,
    firebase: { sign_in_provider: 'password' },
    ...extraClaims,
  });
}

async function seedBaseData() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const fdb = ctx.firestore();
    await setDoc(doc(fdb, `congregations/${CONG_A}`), {
      name: 'Congregação Teste A',
      number: '99999',
      totalHouses: 1,
      totalHousesDone: 0,
    });
    await setDoc(doc(fdb, `congregations/${CONG_B}`), {
      name: 'Congregação Teste B',
      number: '88888',
      totalHouses: 1,
      totalHousesDone: 0,
    });

    const users = [
      ['admin_a', 'Administrador', 'ativo', CONG_A, 'admin_a@test.local'],
      ['servo_a', 'Servo de Territórios', 'ativo', CONG_A, 'servo_a@test.local'],
      ['dirigente_a', 'Dirigente', 'ativo', CONG_A, 'dirigente_a@test.local'],
      ['anciao_a', 'Ancião', 'ativo', CONG_A, 'anciao_a@test.local'],
      ['sm_a', 'Servo Ministerial', 'ativo', CONG_A, 'sm_a@test.local'],
      ['ajudante_a', 'Ajudante de Servo de Territórios', 'ativo', CONG_A, 'ajudante_a@test.local'],
      ['pub_a', 'Publicador', 'ativo', CONG_A, 'pub_a@test.local'],
      ['pend_a', 'Publicador', 'pendente', CONG_A, 'pend_a@test.local'],
      ['rej_a', 'Publicador', 'rejeitado', CONG_A, 'rej_a@test.local'],
      ['bloq_a', 'Publicador', 'bloqueado', CONG_A, 'bloq_a@test.local'],
      ['admin_b', 'Administrador', 'ativo', CONG_B, 'admin_b@test.local'],
    ];

    for (const [uid, role, status, congId, email] of users) {
      await setDoc(doc(fdb, `users/${uid}`), {
        uid,
        name: uid,
        email,
        whatsapp: '11999990000',
        role,
        status,
        congregationId: congId,
        fcmToken: 'secret-token-value',
      });
    }

    await setDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}`), {
      number: '1',
      name: 'Centro',
      status: 'disponivel',
      stats: { totalHouses: 1, housesDone: 0 },
      progress: 0,
    });
    await setDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}/quadras/${QUADRA_A1}`), {
      name: 'Quadra 1',
      totalHouses: 1,
      housesDone: 0,
    });
    await setDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}/quadras/${QUADRA_A1}/casas/${CASA_A1}`), {
      number: '10',
      order: 0,
      status: false,
    });
    await setDoc(doc(fdb, `congregations/${CONG_A}/auditLogs/log_1`), {
      userId: 'admin_a',
      action: 'TERRITORY_CREATED',
      details: 'Criou território 1',
    });
    await setDoc(doc(fdb, `congregations/${CONG_A}/visitorTokens/tok_1`), {
      tokenHash: 'hash_only',
      congregationId: CONG_A,
      territoryId: TERR_A1,
    });
    await setDoc(doc(fdb, `congregations/${CONG_B}/territories/${TERR_B1}`), {
      number: '1',
      name: 'Bairro B',
      status: 'disponivel',
      stats: { totalHouses: 1, housesDone: 0 },
      progress: 0,
    });
    await setDoc(doc(fdb, `feedbacks/fb_a`), {
      userId: 'pub_a',
      congregationId: CONG_A,
      message: 'Teste',
    });
    await setDoc(doc(fdb, `resetTokens/rt_1`), { token: 'x' });
    await setDoc(doc(fdb, `loginAttempts/test@test.local`), { attempts: 3 });

    // Notificações e território designado para testes de regressão dos caminhos reais
    await setDoc(doc(fdb, `users/pub_a/notifications/n_unread`), {
      title: 'Nova designação',
      type: 'territory_assigned',
      isRead: false,
      createdAt: new Date(),
    });
    await setDoc(doc(fdb, `congregations/${CONG_A}/territories/terr_a_owned`), {
      number: '2',
      name: 'Vila Nova',
      type: 'urban',
      status: 'designado',
      assignment: { uid: 'pub_a', name: 'pub_a' },
      assignmentHistory: [],
      stats: { totalHouses: 1, housesDone: 0 },
      progress: 0,
    });
    await setDoc(doc(fdb, `congregations/${CONG_A}/territories/terr_a_other`), {
      number: '3',
      name: 'Jardim Sul',
      type: 'urban',
      status: 'designado',
      assignment: { uid: 'dirigente_a', name: 'dirigente_a' },
      assignmentHistory: [],
      stats: { totalHouses: 1, housesDone: 0 },
      progress: 0,
    });

    // Storage seed
    const s = ctx.storage();
    await uploadString(storageRef(s, `congregations/${CONG_A}/territories/${TERR_A1}/cards/card.png`), 'pngdata', 'raw', {
      contentType: 'image/png',
    });
    await uploadString(storageRef(s, `territory_cards/legacy.png`), 'legacy', 'raw', {
      contentType: 'image/png',
    });

    // RTDB seed
    await dbSet(dbRef(ctx.database(), 'status/pub_a'), { state: 'online', last_changed: Date.now() });
    await dbSet(dbRef(ctx.database(), 'status/admin_b'), { state: 'online', last_changed: Date.now() });
  });
}

describe('Regras de Segurança — De Casa em Casa', () => {
  before(async () => {
    const cwd = process.cwd();
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules: fs.readFileSync(path.join(cwd, 'firestore.rules'), 'utf8') },
      storage: { rules: fs.readFileSync(path.join(cwd, 'storage.rules'), 'utf8') },
      database: { rules: fs.readFileSync(path.join(cwd, 'database.rules.json'), 'utf8') },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.clearDatabase();
    await seedBaseData();
  });

  after(async () => {
    await testEnv.cleanup();
  });

  it('bloqueia totalmente usuário sem login (Firestore, Storage e RTDB)', async () => {
    const unauth = testEnv.unauthenticatedContext();
    const fdb = unauth.firestore();
    await assertFails(getDoc(doc(fdb, `congregations/${CONG_A}`)));
    await assertFails(getDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}`)));
    await assertFails(getDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}/quadras/${QUADRA_A1}/casas/${CASA_A1}`)));
    await assertFails(updateDoc(doc(fdb, `congregations/${CONG_A}`), { name: 'Hack' }));
    await assertFails(deleteDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}/quadras/${QUADRA_A1}/casas/${CASA_A1}`)));
    await assertFails(getBytes(storageRef(unauth.storage(), `congregations/${CONG_A}/territories/${TERR_A1}/cards/card.png`)));
    await assertFails(getBytes(storageRef(unauth.storage(), 'territory_cards/legacy.png')));
    await assertFails(dbGet(dbRef(unauth.database(), 'status/pub_a')));
  });

  it('bloqueia usuário anônimo em todas as coleções internas, Storage e RTDB', async () => {
    const anon = anonCtx('anon_1');
    const fdb = anon.firestore();
    await assertFails(getDoc(doc(fdb, 'users/pub_a')));
    await assertFails(getDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}`)));
    await assertFails(getBytes(storageRef(anon.storage(), `congregations/${CONG_A}/territories/${TERR_A1}/cards/card.png`)));
    await assertFails(dbGet(dbRef(anon.database(), 'status/pub_a')));
    await assertFails(dbSet(dbRef(anon.database(), 'status/anon_1'), { state: 'online', last_changed: Date.now() }));
  });

  it('trava criação de perfil novo (somente Publicador pendente com campos permitidos)', async () => {
    const novo = userCtx('new_u', 'new@test.local');
    const fdb = novo.firestore();

    // Tentativa de nascer Administrador ativo -> BLOQUEADO
    await assertFails(setDoc(doc(fdb, 'users/new_u'), {
      uid: 'new_u',
      name: 'Atacante',
      email: 'new@test.local',
      whatsapp: '11999999999',
      congregationId: CONG_A,
      role: 'Administrador',
      status: 'ativo',
    }));

    // Tentativa de usar e-mail diferente do auth -> BLOQUEADO
    await assertFails(setDoc(doc(fdb, 'users/new_u'), {
      uid: 'new_u',
      name: 'Novo',
      email: 'outro@test.local',
      whatsapp: '11999999999',
      congregationId: CONG_A,
      role: 'Publicador',
      status: 'pendente',
    }));

    // Tentativa de criar congregação inexistente -> BLOQUEADO
    await assertFails(setDoc(doc(fdb, 'users/new_u'), {
      uid: 'new_u',
      name: 'Novo',
      email: 'new@test.local',
      whatsapp: '11999999999',
      congregationId: 'nao_existe',
      role: 'Publicador',
      status: 'pendente',
    }));

    // Solicitação legítima -> PERMITIDO
    await assertSucceeds(setDoc(doc(fdb, 'users/new_u'), {
      uid: 'new_u',
      name: 'Novo Publicador',
      email: 'new@test.local',
      whatsapp: '11999999999',
      congregationId: CONG_A,
      role: 'Publicador',
      status: 'pendente',
    }));
  });

  it('bloqueia usuários pendente, recusado e bloqueado de acessar territórios, casas e outros usuários', async () => {
    for (const [uid, email] of [
      ['pend_a', 'pend_a@test.local'],
      ['rej_a', 'rej_a@test.local'],
      ['bloq_a', 'bloq_a@test.local'],
    ]) {
      const fdb = userCtx(uid, email).firestore();
      await assertFails(getDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}`)));
      await assertFails(getDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}/quadras/${QUADRA_A1}/casas/${CASA_A1}`)));
      await assertFails(getDoc(doc(fdb, 'users/pub_a')));
      await assertSucceeds(getDoc(doc(fdb, `users/${uid}`)));
    }
  });

  it('permite Publicador e Ajudante trabalhar casas, mas bloqueia gestão, usuários, designação e histórico', async () => {
    for (const [uid, email] of [
      ['pub_a', 'pub_a@test.local'],
      ['ajudante_a', 'ajudante_a@test.local'],
    ]) {
      const fdb = userCtx(uid, email).firestore();
      await assertSucceeds(getDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}`)));
      await assertSucceeds(updateDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}/quadras/${QUADRA_A1}/casas/${CASA_A1}`), { status: true }));
      await assertSucceeds(updateDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}`), { progress: 1 }));
      // Sem leitura de outros usuários
      await assertFails(getDoc(doc(fdb, 'users/admin_a')));
      await assertFails(getDocs(query(collection(fdb, 'users'), where('congregationId', '==', CONG_A))));
      // Sem designação
      await assertFails(updateDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}`), { status: 'designado' }));
      // Sem criar/excluir território ou quadra
      await assertFails(deleteDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}/quadras/${QUADRA_A1}`)));
      // Sem ler Histórico (auditLogs)
      await assertFails(getDoc(doc(fdb, `congregations/${CONG_A}/auditLogs/log_1`)));
      // Sem alterar próprio role/status
      await assertFails(updateDoc(doc(fdb, `users/${uid}`), { role: 'Administrador' }));
    }
  });

  it('garante Dirigente (e aliases Ancião/Servo Ministerial): designa, mas não cria/exclui território nem lê Histórico nem aprova usuários', async () => {
    for (const [uid, email] of [
      ['dirigente_a', 'dirigente_a@test.local'],
      ['anciao_a', 'anciao_a@test.local'],
      ['sm_a', 'sm_a@test.local'],
    ]) {
      const fdb = userCtx(uid, email).firestore();
      await assertSucceeds(updateDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}`), { status: 'designado' }));
      await assertFails(setDoc(doc(fdb, `congregations/${CONG_A}/territories/novo`), { number: '2', name: 'Novo' }));
      await assertFails(deleteDoc(doc(fdb, `congregations/${CONG_A}/territories/${TERR_A1}`)));
      await assertFails(getDoc(doc(fdb, `congregations/${CONG_A}/auditLogs/log_1`)));
      await assertFails(updateDoc(doc(fdb, 'users/pend_a'), { status: 'ativo' }));
      await assertFails(deleteDoc(doc(fdb, 'users/pub_a')));
    }
  });

  it('garante Servo de Territórios: cria/edita/exclui território e quadra, mas não lê Histórico nem altera usuários', async () => {
    const fdb = userCtx('servo_a', 'servo_a@test.local').firestore();
    await assertSucceeds(setDoc(doc(fdb, `congregations/${CONG_A}/territories/t_new`), { number: '2', name: 'Novo' }));
    await assertSucceeds(setDoc(doc(fdb, `congregations/${CONG_A}/territories/t_new/quadras/q_new`), { name: 'Q1', totalHouses: 0, housesDone: 0 }));
    await assertSucceeds(deleteDoc(doc(fdb, `congregations/${CONG_A}/territories/t_new/quadras/q_new`)));
    await assertSucceeds(deleteDoc(doc(fdb, `congregations/${CONG_A}/territories/t_new`)));
    await assertFails(getDoc(doc(fdb, `congregations/${CONG_A}/auditLogs/log_1`)));
    await assertFails(updateDoc(doc(fdb, 'users/pend_a'), { status: 'ativo' }));
    await assertFails(deleteDoc(doc(fdb, 'users/pub_a')));
  });

  it('garante Administrador: lê Histórico/feedbacks da própria congregação, mas auditLogs é imutável e mutação de usuários é via servidor', async () => {
    const fdb = userCtx('admin_a', 'admin_a@test.local').firestore();
    await assertSucceeds(getDoc(doc(fdb, `congregations/${CONG_A}/auditLogs/log_1`)));
    await assertSucceeds(getDoc(doc(fdb, 'feedbacks/fb_a')));
    await assertSucceeds(getDoc(doc(fdb, 'users/pub_a')));
    await assertSucceeds(updateDoc(doc(fdb, `congregations/${CONG_A}`), { name: 'Novo Nome' }));
    // auditLogs imutável
    await assertFails(updateDoc(doc(fdb, `congregations/${CONG_A}/auditLogs/log_1`), { details: 'Editado' }));
    await assertFails(deleteDoc(doc(fdb, `congregations/${CONG_A}/auditLogs/log_1`)));
    // Troca de role/status e delete no cliente bloqueados (exige /api/users/manage com trava do último Admin)
    await assertFails(updateDoc(doc(fdb, 'users/admin_a'), { role: 'Publicador' }));
    await assertFails(deleteDoc(doc(fdb, 'users/admin_a')));
  });

  it('isola totalmente congregações entre si (inclusive Admin)', async () => {
    const adminB = userCtx('admin_b', 'admin_b@test.local').firestore();
    await assertFails(getDoc(doc(adminB, `congregations/${CONG_A}`)));
    await assertFails(getDoc(doc(adminB, `congregations/${CONG_A}/territories/${TERR_A1}`)));
    await assertFails(getDoc(doc(adminB, 'users/pub_a')));
    await assertFails(getDoc(doc(adminB, `congregations/${CONG_A}/auditLogs/log_1`)));
    await assertFails(getDoc(doc(adminB, 'feedbacks/fb_a')));
    await assertFails(setDoc(doc(adminB, 'users/pub_a/notifications/n_cross'), { title: 'Spam' }));
  });

  it('mantém visitorTokens, resetTokens e loginAttempts fechados ao cliente', async () => {
    const adminA = userCtx('admin_a', 'admin_a@test.local').firestore();
    await assertFails(getDoc(doc(adminA, `congregations/${CONG_A}/visitorTokens/tok_1`)));
    await assertFails(getDoc(doc(adminA, 'resetTokens/rt_1')));
    await assertFails(getDoc(doc(adminA, 'loginAttempts/test@test.local')));
  });

  it('valida regras do Storage (membro ativo lê, apenas Servo/Admin grava imagem <= 5MB, sem cross-cong)', async () => {
    const pubA = userCtx('pub_a', 'pub_a@test.local').storage();
    const servoA = userCtx('servo_a', 'servo_a@test.local').storage();
    const adminB = userCtx('admin_b', 'admin_b@test.local').storage();

    await assertSucceeds(getBytes(storageRef(pubA, `congregations/${CONG_A}/territories/${TERR_A1}/cards/card.png`)));
    await assertFails(uploadString(storageRef(pubA, `congregations/${CONG_A}/territories/${TERR_A1}/cards/new.png`), 'x', 'raw', { contentType: 'image/png' }));
    await assertSucceeds(uploadString(storageRef(servoA, `congregations/${CONG_A}/territories/${TERR_A1}/cards/new.png`), 'x', 'raw', { contentType: 'image/png' }));
    await assertFails(uploadString(storageRef(servoA, `congregations/${CONG_A}/territories/${TERR_A1}/cards/evil.html`), '<script>', 'raw', { contentType: 'text/html' }));
    await assertSucceeds(deleteObject(storageRef(servoA, `congregations/${CONG_A}/territories/${TERR_A1}/cards/new.png`)));
    await assertFails(getBytes(storageRef(adminB, `congregations/${CONG_A}/territories/${TERR_A1}/cards/card.png`)));
    await assertFails(getBytes(storageRef(pubA, 'territory_cards/legacy.png')));
  });

  it('valida regras do RTDB (escrita apenas do próprio status não anônimo, sem leitura alheia sem claim)', async () => {
    const pubA = userCtx('pub_a', 'pub_a@test.local').database();
    await assertSucceeds(dbSet(dbRef(pubA, 'status/pub_a'), { state: 'online', last_changed: Date.now() }));
    await assertFails(dbSet(dbRef(pubA, 'status/admin_b'), { state: 'offline', last_changed: Date.now() }));
    await assertFails(dbGet(dbRef(pubA, 'status/admin_b')));
    await assertSucceeds(dbGet(dbRef(pubA, 'status/pub_a')));
  });

  it('permite listeners reais (perfil, congregação, notificações e queries de territórios) inclusive sem claim firebase.sign_in_provider', async () => {
    const noProviderCtx = testEnv.authenticatedContext('pub_a', { email: 'pub_a@test.local' });
    const fdb = noProviderCtx.firestore();

    await assertSucceeds(getDoc(doc(fdb, 'users/pub_a')));
    await assertSucceeds(getDoc(doc(fdb, `congregations/${CONG_A}`)));
    await assertFails(getDocs(query(collection(fdb, 'congregations'), where('number', '==', '99999'))));

    // Query de notificações não lidas e limpeza (delete) do próprio usuário
    await assertSucceeds(getDocs(query(
      collection(fdb, 'users/pub_a/notifications'),
      where('isRead', '==', false),
      where('type', 'in', ['territory_assigned', 'territory_overdue', 'announcement', 'territory_returned', 'territory_available'])
    )));
    await assertSucceeds(updateDoc(doc(fdb, 'users/pub_a/notifications/n_unread'), { isRead: true }));
    await assertSucceeds(deleteDoc(doc(fdb, 'users/pub_a/notifications/n_unread')));

    // Queries de territórios (urbanos, vencidos e meus territórios)
    await assertSucceeds(getDocs(query(
      collection(fdb, `congregations/${CONG_A}/territories`),
      where('type', 'in', ['urban', null, ''])
    )));
    await assertSucceeds(getDocs(query(
      collection(fdb, `congregations/${CONG_A}/territories`),
      where('status', '==', 'designado'),
      where('assignment.uid', '==', 'pub_a')
    )));

    // Admin continua sem poder listar congregations no cliente
    const adminFdb = userCtx('admin_a', 'admin_a@test.local').firestore();
    await assertFails(getDocs(query(collection(adminFdb, 'congregations'), where('number', '==', '99999'))));
    await assertSucceeds(getDocs(query(
      collection(adminFdb, `congregations/${CONG_A}/territories`),
      where('status', '==', 'designado')
    )));
  });

  it('permite autodevolução apenas do próprio território designado e bloqueia devolução de território alheio', async () => {
    const pubFdb = userCtx('pub_a', 'pub_a@test.local').firestore();

    // Próprio território -> PERMITIDO
    await assertSucceeds(updateDoc(doc(pubFdb, `congregations/${CONG_A}/territories/terr_a_owned`), {
      status: 'disponivel',
      assignment: deleteField(),
      assignmentHistory: arrayUnion({ uid: 'pub_a', name: 'pub_a', isCompletion: true }),
    }));

    // Território de outra pessoa -> BLOQUEADO
    await assertFails(updateDoc(doc(pubFdb, `congregations/${CONG_A}/territories/terr_a_other`), {
      status: 'disponivel',
      assignment: deleteField(),
      assignmentHistory: arrayUnion({ uid: 'dirigente_a', name: 'dirigente_a', isCompletion: true }),
    }));
  });
});
