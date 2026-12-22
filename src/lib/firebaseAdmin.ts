// src/lib/firebaseAdmin.ts
// Usa imports modulares do firebase-admin v13+ (compatíveis com CJS e ESM),
// Next.js, Cloud Run/AI Studio e Vercel — sem depender de namespace `admin.credential`.
import {
  initializeApp,
  getApp,
  getApps,
  cert,
  applicationDefault,
  type App,
} from "firebase-admin/app";
import { getAuth, type Auth } from "firebase-admin/auth";
import {
  getFirestore,
  FieldValue,
  Timestamp,
  type Firestore,
} from "firebase-admin/firestore";
import { getDatabase, type Database } from "firebase-admin/database";
import { getMessaging, type Messaging } from "firebase-admin/messaging";
import { getStorage, type Storage } from "firebase-admin/storage";

export type FirebaseAdminErrorCode =
  | "FIREBASE_ADMIN_NOT_CONFIGURED"
  | "FIREBASE_ADMIN_INVALID_CREDENTIALS"
  | "FIREBASE_ADMIN_INIT_FAILED";

type FirestoreFactory = ((...args: [App?]) => Firestore) & {
  FieldValue: typeof FieldValue;
  Timestamp: typeof Timestamp;
};

export interface FirebaseAdminCompat {
  apps: App[];
  app: App;
  auth: () => Auth;
  firestore: FirestoreFactory;
  database: () => Database;
  messaging: () => Messaging;
  storage: () => Storage;
}

export interface FirebaseAdminInitResult {
  admin: FirebaseAdminCompat | null;
  error: Error | null;
  code: FirebaseAdminErrorCode | null;
  userMessage: string | null;
  missingVars: string[];
}

interface AdminCacheState {
  envSignature: string;
  result: FirebaseAdminInitResult | null;
  loggedOnce: boolean;
}

const GLOBAL_CACHE_KEY = "__dcecFirebaseAdminState__";

function getCacheState(): AdminCacheState {
  const g = globalThis as Record<string, any>;
  if (!g[GLOBAL_CACHE_KEY]) {
    g[GLOBAL_CACHE_KEY] = {
      envSignature: "",
      result: null,
      loggedOnce: false,
    } satisfies AdminCacheState;
  }
  return g[GLOBAL_CACHE_KEY] as AdminCacheState;
}

function buildAdminCompat(app: App): FirebaseAdminCompat {
  const firestoreFn = Object.assign(() => getFirestore(app), {
    FieldValue,
    Timestamp,
  }) as FirestoreFactory;

  return {
    get apps() {
      return getApps();
    },
    app,
    auth: () => getAuth(app),
    firestore: firestoreFn,
    database: () => getDatabase(app),
    messaging: () => getMessaging(app),
    storage: () => getStorage(app),
  };
}

function readCredentialEnv(): { name: string; value: string } | null {
  const envCandidates = [
    "GOOGLE_APPLICATION_CREDENTIALS_JSON",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "FIREBASE_SERVICE_ACCOUNT_JSON",
    "FIREBASE_SERVICE_ACCOUNT",
  ];
  for (const name of envCandidates) {
    const val = process.env[name];
    if (typeof val === "string" && val.trim().length > 0) {
      return { name, value: val.trim() };
    }
  }
  return null;
}

function getEnvSignature(): string {
  const cred = readCredentialEnv();
  // Nunca armazena nem registra o valor do segredo — apenas presença, nome e tamanho.
  const credSig = cred ? `${cred.name}:${cred.value.length}` : "none";
  const dbSig = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL ? "db:1" : "db:0";
  const adcSig = process.env.USE_FIREBASE_ADC === "true" ? "adc:1" : "adc:0";
  const projSig = process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT || "";
  return `${credSig}|${dbSig}|${adcSig}|${projSig ? "proj:1" : "proj:0"}`;
}

function parseTargetProjectId(): string | null {
  if (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID) {
    return process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID.trim();
  }
  if (process.env.FIREBASE_CONFIG) {
    try {
      const cfg = JSON.parse(process.env.FIREBASE_CONFIG);
      if (typeof cfg?.projectId === "string" && cfg.projectId.trim()) {
        return cfg.projectId.trim();
      }
    } catch {
      // ignora JSON inválido
    }
  }
  return "appterritorios-e5bb5";
}

function canSafelyUseAdc(): boolean {
  if (process.env.VERCEL) return false;
  if (process.env.USE_FIREBASE_ADC === "true") return true;

  // Só usa ADC automaticamente quando o projeto do ambiente coincide com o projeto Firebase do app
  // (evita autenticar no projeto interno do contêiner da prévia do AI Studio).
  const targetProject = parseTargetProjectId();
  const envProject = (
    process.env.GOOGLE_CLOUD_PROJECT ||
    process.env.GCLOUD_PROJECT ||
    ""
  ).trim();

  if (envProject && targetProject && envProject === targetProject) {
    return true;
  }

  if (process.env.FIREBASE_CONFIG) {
    try {
      const cfg = JSON.parse(process.env.FIREBASE_CONFIG);
      if (cfg?.projectId && cfg.projectId === targetProject) {
        return true;
      }
    } catch {
      // ignora
    }
  }

  return false;
}

function logOnce(
  state: AdminCacheState,
  level: "warn" | "error",
  message: string
) {
  if (state.loggedOnce) return;
  state.loggedOnce = true;
  if (level === "warn") {
    console.warn(message);
  } else {
    console.error(message);
  }
}

/**
 * Inicializa o SDK Admin do Firebase (uma única vez por processo/configuração).
 * Suporta GOOGLE_APPLICATION_CREDENTIALS_JSON em JSON puro, Base64 ou caminho de arquivo .json.
 */
export async function initializeAdmin(): Promise<FirebaseAdminInitResult> {
  const state = getCacheState();
  const signature = getEnvSignature();

  if (state.result && state.envSignature === signature) {
    return state.result;
  }

  // Se o ambiente mudou (ex.: variável configurada), permite nova tentativa limpa.
  if (state.envSignature !== signature) {
    state.envSignature = signature;
    state.result = null;
    state.loggedOnce = false;
  }

  const existingApps = getApps();
  if (existingApps.length > 0) {
    const result: FirebaseAdminInitResult = {
      admin: buildAdminCompat(getApp()),
      error: null,
      code: null,
      userMessage: null,
      missingVars: [],
    };
    state.result = result;
    return result;
  }

  const databaseURL = process.env.NEXT_PUBLIC_FIREBASE_DATABASE_URL || undefined;
  const credEnv = readCredentialEnv();

  if (!credEnv) {
    if (!canSafelyUseAdc()) {
      const userMessage =
        "Servidor sem credencial do Firebase Admin: configure GOOGLE_APPLICATION_CREDENTIALS_JSON (nos segredos do AI Studio para a prévia ou nas variáveis de ambiente da Vercel para produção).";
      const err = new Error(userMessage);
      logOnce(
        state,
        "warn",
        "[FirebaseAdmin] Credencial ausente (GOOGLE_APPLICATION_CREDENTIALS_JSON). APIs de servidor responderão 503 até ser configurada."
      );
      const result: FirebaseAdminInitResult = {
        admin: null,
        error: err,
        code: "FIREBASE_ADMIN_NOT_CONFIGURED",
        userMessage,
        missingVars: ["GOOGLE_APPLICATION_CREDENTIALS_JSON"],
      };
      state.result = result;
      return result;
    }

    try {
      const app = initializeApp({
        credential: applicationDefault(),
        ...(databaseURL ? { databaseURL } : {}),
      });
      const result: FirebaseAdminInitResult = {
        admin: buildAdminCompat(app),
        error: null,
        code: null,
        userMessage: null,
        missingVars: [],
      };
      state.result = result;
      return result;
    } catch (adcErr: any) {
      const userMessage =
        "Não foi possível inicializar o Firebase Admin com credencial padrão do ambiente. Configure GOOGLE_APPLICATION_CREDENTIALS_JSON.";
      logOnce(
        state,
        "error",
        `[FirebaseAdmin] Falha ao inicializar via Application Default Credentials: ${adcErr?.message || adcErr}`
      );
      const result: FirebaseAdminInitResult = {
        admin: null,
        error: adcErr instanceof Error ? adcErr : new Error(String(adcErr)),
        code: "FIREBASE_ADMIN_INIT_FAILED",
        userMessage,
        missingVars: ["GOOGLE_APPLICATION_CREDENTIALS_JSON"],
      };
      state.result = result;
      return result;
    }
  }

  try {
    let rawValue = credEnv.value.trim();
    if (
      (rawValue.startsWith('"') && rawValue.endsWith('"')) ||
      (rawValue.startsWith("'") && rawValue.endsWith("'"))
    ) {
      rawValue = rawValue.slice(1, -1).trim();
    }

    // Caso 1: caminho para arquivo .json em disco
    if (!rawValue.startsWith("{") && rawValue.endsWith(".json")) {
      const app = initializeApp({
        credential: applicationDefault(),
        ...(databaseURL ? { databaseURL } : {}),
      });
      const result: FirebaseAdminInitResult = {
        admin: buildAdminCompat(app),
        error: null,
        code: null,
        userMessage: null,
        missingVars: [],
      };
      state.result = result;
      return result;
    }

    // Caso 2: JSON puro ou codificado em Base64
    let serviceAccount: any;
    if (rawValue.startsWith("{")) {
      serviceAccount = JSON.parse(rawValue);
    } else {
      const decoded = Buffer.from(rawValue, "base64").toString("utf8").trim();
      serviceAccount = JSON.parse(decoded);
    }

    const requiredKeys = ["project_id", "private_key", "client_email"];
    const missingKeys = requiredKeys.filter((k) => !serviceAccount?.[k]);
    if (missingKeys.length > 0) {
      const userMessage = `Credencial do Firebase Admin (${credEnv.name}) incompleta: faltam os campos ${missingKeys.join(", ")}.`;
      logOnce(state, "error", `[FirebaseAdmin] ${userMessage}`);
      const result: FirebaseAdminInitResult = {
        admin: null,
        error: new Error(userMessage),
        code: "FIREBASE_ADMIN_INVALID_CREDENTIALS",
        userMessage,
        missingVars: [credEnv.name],
      };
      state.result = result;
      return result;
    }

    // Corrige quebras de linha escapadas ('\\n') comuns em variáveis de ambiente na Vercel
    if (typeof serviceAccount.private_key === "string") {
      serviceAccount.private_key = serviceAccount.private_key.replace(/\\n/g, "\n");
    }

    const app = initializeApp({
      credential: cert(serviceAccount),
      ...(databaseURL ? { databaseURL } : {}),
    });

    const result: FirebaseAdminInitResult = {
      admin: buildAdminCompat(app),
      error: null,
      code: null,
      userMessage: null,
      missingVars: [],
    };
    state.result = result;
    return result;
  } catch (error: any) {
    const userMessage = `Falha ao interpretar/inicializar ${credEnv.name}. Verifique se o valor é um JSON válido da conta de serviço (ou Base64).`;
    logOnce(
      state,
      "error",
      `[FirebaseAdmin] ${userMessage} Detalhe técnico: ${error?.code || error?.name || "erro"}`
    );
    const result: FirebaseAdminInitResult = {
      admin: null,
      error: error instanceof Error ? error : new Error(String(error)),
      code: "FIREBASE_ADMIN_INVALID_CREDENTIALS",
      userMessage,
      missingVars: [credEnv.name],
    };
    state.result = result;
    return result;
  }
}
