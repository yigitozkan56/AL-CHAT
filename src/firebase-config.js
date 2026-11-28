import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';

// Firebase Web App Config
export const firebaseConfig = {
  apiKey: 'YOUR_API_KEY',
  authDomain: 'YOUR_PROJECT_ID.firebaseapp.com',
  projectId: 'YOUR_PROJECT_ID',
  storageBucket: 'YOUR_PROJECT_ID.firebasestorage.app',
  messagingSenderId: 'YOUR_MESSAGING_SENDER_ID',
  appId: 'YOUR_APP_ID',
};

export const FIRESTORE_DATABASE_ID = '(default)';
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

/**
 * Verify that placeholder Firebase config values have been replaced.
 * @returns {boolean}
 */
export function isFirebaseConfigured() {
  const { apiKey, projectId, authDomain, appId } = firebaseConfig;
  const required = [apiKey, projectId, authDomain, appId];
  return required.every(
    (val) => typeof val === 'string' && val.trim().length > 0 && !val.includes('YOUR_')
  );
}

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, FIRESTORE_DATABASE_ID);

/**
 * Create a GoogleAuthProvider requesting hidden Drive appDataFolder scope.
 * @returns {GoogleAuthProvider}
 */
export function createGoogleProvider() {
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_SCOPE);
  provider.setCustomParameters({ prompt: 'consent' });
  return provider;
}