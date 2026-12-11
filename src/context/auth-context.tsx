'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  User,
  UserCredential,
  onAuthStateChanged as subscribeToAuthState,
  signInWithEmailAndPassword as firebaseSignInWithEmail,
  createUserWithEmailAndPassword as firebaseCreateUserWithEmail,
  signInWithPopup as firebaseSignInWithPopup,
  sendPasswordResetEmail as firebaseSendPasswordResetEmail,
  signOut as firebaseSignOut,
  updateProfile as firebaseUpdateProfile,
} from 'firebase/auth';
import { auth, googleProvider, isDemoAuthEnabled, isFirebaseClientConfigured } from '../config/firebase-client';

export const DEMO_USER_STORAGE_KEY = 'ai_agent_dev_user';

export const FIREBASE_NOT_CONFIGURED_MESSAGE =
  'Firebase Authentication is not configured. Set NEXT_PUBLIC_FIREBASE_API_KEY, NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN, NEXT_PUBLIC_FIREBASE_PROJECT_ID, and NEXT_PUBLIC_FIREBASE_APP_ID, or set NEXT_PUBLIC_DEMO_AUTH=true for local development only.';

export const DEMO_PASSWORD_RESET_MESSAGE =
  'Password reset emails are not sent in local demo auth. Configure Firebase Authentication to reset passwords.';

export interface AuthRuntime {
  configured: boolean;
  demo: boolean;
  subscribe: (
    onUser: (user: User | null) => void,
    onError: (error: unknown) => void
  ) => () => void;
  signInWithEmailAndPassword: (email: string, password: string) => Promise<UserCredential>;
  createUserWithEmailAndPassword: (email: string, password: string) => Promise<UserCredential>;
  updateProfile: (user: User, profile: { displayName?: string | null }) => Promise<void>;
  signInWithPopup: () => Promise<UserCredential>;
  sendPasswordResetEmail: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  error: string | null;
  demoMode: boolean;
  signInWithEmail: (email: string, password: string) => Promise<UserCredential>;
  signUpWithEmail: (email: string, password: string, displayName?: string) => Promise<UserCredential>;
  signInWithGoogle: () => Promise<UserCredential>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

let runtimeOverride: AuthRuntime | null = null;

/** Test-only seam. Ignored in production so a bundled call cannot swap in demo auth. */
export function __setAuthRuntimeForTests(runtime: AuthRuntime | null): void {
  if (process.env.NODE_ENV === 'production') return;
  runtimeOverride = runtime;
}

function defaultRuntime(): AuthRuntime {
  const firebaseAuth = auth;
  const provider = googleProvider;
  const configured = Boolean(isFirebaseClientConfigured && firebaseAuth && provider);

  return {
    configured,
    demo: isDemoAuthEnabled(),
    subscribe(onUser, onError) {
      if (!firebaseAuth) {
        onUser(null);
        return () => {};
      }
      return subscribeToAuthState(firebaseAuth, onUser, onError);
    },
    async signInWithEmailAndPassword(email, password) {
      if (!firebaseAuth) throw new Error(FIREBASE_NOT_CONFIGURED_MESSAGE);
      return firebaseSignInWithEmail(firebaseAuth, email, password);
    },
    async createUserWithEmailAndPassword(email, password) {
      if (!firebaseAuth) throw new Error(FIREBASE_NOT_CONFIGURED_MESSAGE);
      return firebaseCreateUserWithEmail(firebaseAuth, email, password);
    },
    async updateProfile(user, profile) {
      await firebaseUpdateProfile(user, profile);
    },
    async signInWithPopup() {
      if (!firebaseAuth || !provider) throw new Error(FIREBASE_NOT_CONFIGURED_MESSAGE);
      return firebaseSignInWithPopup(firebaseAuth, provider);
    },
    async sendPasswordResetEmail(email) {
      if (!firebaseAuth) throw new Error(FIREBASE_NOT_CONFIGURED_MESSAGE);
      await firebaseSendPasswordResetEmail(firebaseAuth, email);
    },
    async signOut() {
      if (!firebaseAuth) return;
      await firebaseSignOut(firebaseAuth);
    },
  };
}

function resolveRuntime(): AuthRuntime {
  return runtimeOverride ?? defaultRuntime();
}

function usesDemo(active: AuthRuntime): boolean {
  return active.demo && !active.configured;
}

function hashString(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function createDemoUser(email: string, displayName?: string, uidPrefix = 'user_'): User {
  const trimmed = email.trim();
  const localPart = trimmed.split('@')[0] || 'demo';
  return {
    uid: `${uidPrefix}${hashString(trimmed.toLowerCase())}`,
    email: trimmed,
    displayName: displayName || localPart,
    photoURL: null,
  } as unknown as User;
}

function readStoredDemoUser(): User | null {
  try {
    const raw = localStorage.getItem(DEMO_USER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uid?: unknown; email?: unknown };
    if (!parsed || typeof parsed.uid !== 'string' || typeof parsed.email !== 'string') return null;
    return parsed as User;
  } catch {
    return null;
  }
}

function writeStoredDemoUser(user: User): void {
  localStorage.setItem(DEMO_USER_STORAGE_KEY, JSON.stringify(user));
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const demoMode = usesDemo(resolveRuntime());

  useEffect(() => {
    const active = resolveRuntime();

    if (!active.configured) {
      setUser(usesDemo(active) ? readStoredDemoUser() : null);
      setLoading(false);
      return;
    }

    let unsubscribe = () => {};
    try {
      unsubscribe = active.subscribe(
        (currentUser) => {
          setUser(currentUser ?? null);
          setLoading(false);
        },
        (err) => {
          console.warn('Firebase Auth State listener notice:', err);
          setUser(null);
          setLoading(false);
        }
      );
    } catch (err) {
      console.warn('Firebase Auth State listener notice:', err);
      setUser(null);
      setLoading(false);
    }

    return () => unsubscribe();
  }, []);

  const clearError = () => setError(null);

  const fail = (message: string): never => {
    setError(message);
    throw new Error(message);
  };

  const requireMode = (active: AuthRuntime): 'firebase' | 'demo' => {
    if (active.configured) return 'firebase';
    if (usesDemo(active)) return 'demo';
    return fail(FIREBASE_NOT_CONFIGURED_MESSAGE);
  };

  const signInWithEmail = async (email: string, password: string): Promise<UserCredential> => {
    setError(null);
    const active = resolveRuntime();
    if (requireMode(active) === 'demo') {
      const mockUser = createDemoUser(email);
      writeStoredDemoUser(mockUser);
      setUser(mockUser);
      return { user: mockUser } as UserCredential;
    }

    try {
      const cred = await active.signInWithEmailAndPassword(email, password);
      setUser(cred.user);
      return cred;
    } catch (err: unknown) {
      return fail(mapAuthError(readAuthError(err)));
    }
  };

  const signUpWithEmail = async (email: string, password: string, displayName?: string): Promise<UserCredential> => {
    setError(null);
    const active = resolveRuntime();
    if (requireMode(active) === 'demo') {
      const mockUser = createDemoUser(email, displayName);
      writeStoredDemoUser(mockUser);
      setUser(mockUser);
      return { user: mockUser } as UserCredential;
    }

    try {
      const cred = await active.createUserWithEmailAndPassword(email, password);
      if (displayName && cred.user) {
        await active.updateProfile(cred.user, { displayName });
      }
      setUser(cred.user);
      return cred;
    } catch (err: unknown) {
      return fail(mapAuthError(readAuthError(err)));
    }
  };

  const signInWithGoogle = async (): Promise<UserCredential> => {
    setError(null);
    const active = resolveRuntime();
    if (requireMode(active) === 'demo') {
      const mockUser = createDemoUser('alex.morgan@gmail.com', 'Alex Morgan', 'google_user_');
      writeStoredDemoUser(mockUser);
      setUser(mockUser);
      return { user: mockUser } as UserCredential;
    }

    try {
      const cred = await active.signInWithPopup();
      setUser(cred.user);
      return cred;
    } catch (err: unknown) {
      return fail(mapAuthError(readAuthError(err)));
    }
  };

  const sendPasswordReset = async (email: string): Promise<void> => {
    setError(null);
    const active = resolveRuntime();
    if (requireMode(active) === 'demo') {
      return fail(DEMO_PASSWORD_RESET_MESSAGE);
    }

    try {
      await active.sendPasswordResetEmail(email);
    } catch (err: unknown) {
      return fail(mapAuthError(readAuthError(err)));
    }
  };

  const logout = async (): Promise<void> => {
    setError(null);
    const active = resolveRuntime();
    try {
      if (active.configured) {
        await active.signOut();
      }
    } catch (err) {
      console.warn('Sign out notice:', err);
    } finally {
      localStorage.removeItem(DEMO_USER_STORAGE_KEY);
      setUser(null);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        error,
        demoMode,
        signInWithEmail,
        signUpWithEmail,
        signInWithGoogle,
        sendPasswordReset,
        logout,
        clearError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

function readAuthError(err: unknown): string {
  if (typeof err === 'string') return err;
  if (!err || typeof err !== 'object') return '';
  const record = err as { code?: unknown; message?: unknown };
  const code = typeof record.code === 'string' ? record.code : '';
  const message = typeof record.message === 'string' ? record.message : '';
  return `${code} ${message}`.trim();
}

export function mapAuthError(codeOrMsg: string | undefined | null): string {
  const raw = codeOrMsg || '';
  if (
    raw.includes('auth/invalid-credential') ||
    raw.includes('auth/wrong-password') ||
    raw.includes('auth/user-not-found') ||
    raw.includes('auth/invalid-login-credentials')
  ) {
    return 'Invalid email or password. Please check your credentials.';
  }
  if (raw.includes('auth/email-already-in-use')) {
    return 'An account with this email address already exists.';
  }
  if (raw.includes('auth/weak-password')) {
    return 'Password is too weak. Please use at least 6 characters.';
  }
  if (raw.includes('auth/invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (raw.includes('auth/popup-closed-by-user') || raw.includes('auth/cancelled-popup-request')) {
    return 'Google sign-in popup was closed before completing.';
  }
  if (raw.includes('auth/popup-blocked')) {
    return 'Google sign-in popup was blocked by your browser. Please allow popups.';
  }
  if (raw.includes('auth/network-request-failed')) {
    return 'Network connection error. Please check your internet connection.';
  }
  if (
    raw.includes('auth/api-key-not-valid') ||
    raw.includes('auth/invalid-api-key') ||
    raw.includes('api-key') ||
    raw.includes('api key')
  ) {
    return 'Firebase Authentication rejected the API key. Check your NEXT_PUBLIC_FIREBASE_* configuration.';
  }
  return 'An authentication error occurred. Please try again.';
}
