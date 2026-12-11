import { initializeApp, getApps, getApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getAuth, GoogleAuthProvider, type Auth } from 'firebase/auth';

// Static process.env.NEXT_PUBLIC_* access so Next.js inlines these in the client bundle.
const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;
const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const storageBucket = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET;
const messagingSenderId = process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID;
const appId = process.env.NEXT_PUBLIC_FIREBASE_APP_ID;

function present(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

const hasFirebaseClientEnv =
  present(apiKey) && present(authDomain) && present(projectId) && present(appId);

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let googleProvider: GoogleAuthProvider | null = null;

if (hasFirebaseClientEnv) {
  try {
    const firebaseConfig: FirebaseOptions = {
      apiKey,
      authDomain,
      projectId,
      appId,
    };
    if (present(storageBucket)) firebaseConfig.storageBucket = storageBucket;
    if (present(messagingSenderId)) firebaseConfig.messagingSenderId = messagingSenderId;

    app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    auth = getAuth(app);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    googleProvider = provider;
  } catch (err) {
    console.warn('Firebase client SDK did not initialize:', err);
    app = null;
    auth = null;
    googleProvider = null;
  }
}

export const isFirebaseClientConfigured = auth != null && googleProvider != null;

/**
 * Local demo auth is explicit and dev-only. It stays off in production and
 * whenever the Firebase client SDK initialized from real NEXT_PUBLIC_FIREBASE_* values.
 */
export function isDemoAuthEnabled(): boolean {
  return (
    process.env.NEXT_PUBLIC_DEMO_AUTH === 'true' &&
    process.env.NODE_ENV !== 'production' &&
    !isFirebaseClientConfigured
  );
}

export { app, auth, googleProvider };
export default app;
