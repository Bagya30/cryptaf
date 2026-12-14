declare const process: { env: Record<string, string | undefined> };

import AsyncStorage from '@react-native-async-storage/async-storage';
import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import {
  Auth,
  connectAuthEmulator,
  getAuth,
  // @ts-expect-error firebase/auth react-native persistence export
  getReactNativePersistence,
  initializeAuth,
} from 'firebase/auth';
import {
  Firestore,
  connectFirestoreEmulator,
  getFirestore,
} from 'firebase/firestore';

export const USE_FIREBASE_EMULATOR =
  process.env.EXPO_PUBLIC_USE_FIREBASE_EMULATOR === 'true';

export const IS_ACADEMIC_REVIEW = process.env.EXPO_PUBLIC_CRYPTAF_ACADEMIC_REVIEW === 'true';
export const IS_UNIFIED_VAULT = process.env.EXPO_PUBLIC_CRYPTAF_UNIFIED_VAULT === 'true';
export const IS_PROVIDER_STAGING = IS_UNIFIED_VAULT || IS_ACADEMIC_REVIEW || process.env.EXPO_PUBLIC_CRYPTAF_PROVIDER_STAGING === 'true';

const EMULATOR_HOST = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST || '127.0.0.1';
const EMULATOR_PROJECT = process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_PROJECT || 'demo-cryptaf';
const AUTH_PORT = Number(process.env.EXPO_PUBLIC_FIREBASE_AUTH_EMULATOR_PORT || 9099);
const FIRESTORE_PORT = Number(process.env.EXPO_PUBLIC_FIRESTORE_EMULATOR_PORT || 8080);

function assertEmulatorTarget(): void {
  const octets = EMULATOR_HOST.split('.').map(Number);
  const [first, second] = octets;
  const privateAddress = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(EMULATOR_HOST) &&
    octets.every((part) => part >= 0 && part <= 255) &&
    (first === 127 || first === 10 || (first === 172 && second >= 16 && second <= 31) ||
      (first === 192 && second === 168));
  if (!/^demo-cryptaf(?:-[a-z0-9]+)*$/.test(EMULATOR_PROJECT) ||
      (EMULATOR_HOST !== 'localhost' && !privateAddress) ||
      ![AUTH_PORT, FIRESTORE_PORT].every((port) => Number.isInteger(port) && port > 0 && port <= 65535) ||
      AUTH_PORT === FIRESTORE_PORT) {
    throw new Error('Use a Cryptaf demo project and distinct local emulator ports.');
  }
}

const firebaseConfig = USE_FIREBASE_EMULATOR
  ? {
      apiKey: 'demo-api-key',
      authDomain: EMULATOR_PROJECT + '.firebaseapp.com',
      projectId: EMULATOR_PROJECT,
      storageBucket: EMULATOR_PROJECT + '.appspot.com',
      messagingSenderId: '000000000000',
      appId: '1:000000000000:web:democryptaf',
    }
  : {
      apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || '',
      authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || '',
      projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || '',
      storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || '',
      messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || '',
      appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID || '',
    };

export function stagingProjectId(): string {
  const { projectId, apiKey, appId, messagingSenderId, authDomain, storageBucket } = firebaseConfig;
  if (USE_FIREBASE_EMULATOR || projectId !== process.env.EXPO_PUBLIC_CRYPTAF_STAGING_PROJECT ||
      !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) ||
      ((IS_ACADEMIC_REVIEW || IS_UNIFIED_VAULT) ? projectId !== 'cryptaf-36296' : projectId === 'cryptaf-36296') || projectId.startsWith('demo-') ||
      !/^AIza[A-Za-z0-9_-]{20,}$/.test(apiKey) ||
      !/^[0-9]+$/.test(messagingSenderId) ||
      !new RegExp(`^1:${messagingSenderId}:web:[0-9a-f]+$`).test(appId) ||
      authDomain !== `${projectId}.firebaseapp.com` || storageBucket) {
    throw new Error('A separate staging Firebase Web configuration is required.');
  }
  return projectId;
}

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId && firebaseConfig.appId
);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
let emulatorsConnected = false;

export function getFirebaseServices(): {
  app: FirebaseApp | null;
  auth: Auth | null;
  db: Firestore | null;
  isConfigured: boolean;
  isEmulator: boolean;
} {
  if (IS_PROVIDER_STAGING) stagingProjectId();
  if (!isFirebaseConfigured) {
    return {
      app: null,
      auth: null,
      db: null,
      isConfigured: false,
      isEmulator: USE_FIREBASE_EMULATOR,
    };
  }

  if (USE_FIREBASE_EMULATOR) assertEmulatorTarget();

  if (!app) {
    const existing = getApps().find((candidate) => candidate.name === '[DEFAULT]');
    if (existing && (existing.options.projectId !== firebaseConfig.projectId ||
        existing.options.appId !== firebaseConfig.appId ||
        existing.options.apiKey !== firebaseConfig.apiKey ||
        existing.options.authDomain !== firebaseConfig.authDomain)) {
      throw new Error('The existing Firebase app is configured for a different target.');
    }
    app = existing ?? initializeApp(firebaseConfig);
  }

  if (!auth) {
    try {
      auth = initializeAuth(app, {
        persistence: getReactNativePersistence(AsyncStorage),
      });
    } catch {
      auth = getAuth(app);
    }
  }

  if (!db) {
    db = getFirestore(app);
  }

  if (USE_FIREBASE_EMULATOR && !emulatorsConnected && auth && db) {
    connectAuthEmulator(auth, `http://${EMULATOR_HOST}:${AUTH_PORT}`, {
      disableWarnings: true,
    });
    connectFirestoreEmulator(db, EMULATOR_HOST, FIRESTORE_PORT);
    emulatorsConnected = true;
  }

  return {
    app,
    auth,
    db,
    isConfigured: true,
    isEmulator: USE_FIREBASE_EMULATOR,
  };
}
