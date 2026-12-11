declare const process: { env: Record<string, string | undefined> };

import AsyncStorage from '@react-native-async-storage/async-storage';
import { FirebaseApp, getApp, getApps, initializeApp } from 'firebase/app';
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

const EMULATOR_HOST =
  process.env.EXPO_PUBLIC_FIREBASE_EMULATOR_HOST || '192.168.31.203';

const firebaseConfig = USE_FIREBASE_EMULATOR
  ? {
      apiKey: 'demo-api-key',
      authDomain: 'demo-cryptaf.firebaseapp.com',
      projectId: 'demo-cryptaf',
      storageBucket: 'demo-cryptaf.appspot.com',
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
  if (!isFirebaseConfigured) {
    return {
      app: null,
      auth: null,
      db: null,
      isConfigured: false,
      isEmulator: USE_FIREBASE_EMULATOR,
    };
  }

  if (!app) {
    app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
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
    if (firebaseConfig.projectId !== 'demo-cryptaf') {
      throw new Error('Emulator mode must only target demo-cryptaf.');
    }
    connectAuthEmulator(auth, `http://${EMULATOR_HOST}:9099`, {
      disableWarnings: true,
    });
    connectFirestoreEmulator(db, EMULATOR_HOST, 8080);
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
