import './helpers/install-dom.ts';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { isDemoAuthEnabled, isFirebaseClientConfigured } from '../src/config/firebase-client';
import { AuthView } from '../src/components/auth/auth-view';
import Dashboard from '../src/app/page';
import {
  AuthProvider,
  DEMO_PASSWORD_RESET_MESSAGE,
  DEMO_USER_STORAGE_KEY,
  FIREBASE_NOT_CONFIGURED_MESSAGE,
  __setAuthRuntimeForTests,
  mapAuthError,
  useAuth,
  type AuthRuntime,
} from '../src/context/auth-context';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const originalNodeEnv = process.env.NODE_ENV;
const cleanups: Array<() => Promise<void>> = [];

type AuthSnapshot = ReturnType<typeof useAuth>;

function firebaseError(code: string, message = `Firebase: Error (${code}).`) {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function configuredRuntime(overrides: Partial<AuthRuntime> = {}): AuthRuntime {
  return {
    configured: true,
    demo: false,
    subscribe(onUser) {
      onUser(null);
      return () => {};
    },
    async signInWithEmailAndPassword() {
      throw firebaseError('auth/invalid-credential', 'Firebase: Error (auth/invalid-credential).');
    },
    async createUserWithEmailAndPassword() {
      throw firebaseError('auth/email-already-in-use');
    },
    async updateProfile() {},
    async signInWithPopup() {
      throw firebaseError('auth/popup-closed-by-user');
    },
    async sendPasswordResetEmail() {
      throw firebaseError('auth/invalid-email');
    },
    async signOut() {},
    ...overrides,
  };
}

function Probe({ onReady }: { onReady: (ctx: AuthSnapshot) => void }) {
  const ctx = useAuth();
  onReady(ctx);
  return (
    <div>
      <span data-testid="loading">{String(ctx.loading)}</span>
      <span data-testid="user">{ctx.user?.email ?? ''}</span>
      <span data-testid="error">{ctx.error ?? ''}</span>
      <span data-testid="demo">{String(ctx.demoMode)}</span>
    </div>
  );
}

async function mount(children: React.ReactNode) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root: Root = createRoot(container);
  await act(async () => {
    root.render(children);
  });
  let unmounted = false;
  const unmount = async () => {
    if (unmounted) return;
    unmounted = true;
    await act(async () => {
      root.unmount();
    });
    container.remove();
  };
  cleanups.push(unmount);
  return { container, unmount };
}

async function mountAuth(children?: React.ReactNode) {
  let current: AuthSnapshot | null = null;
  const view = await mount(
    <AuthProvider>
      {children}
      <Probe onReady={(ctx) => { current = ctx; }} />
    </AuthProvider>
  );
  assert.ok(current);
  return {
    ...view,
    get auth() {
      if (!current) throw new Error('Auth context was not captured');
      return current;
    },
  };
}

function catchBlocks(source: string): string[] {
  const blocks: string[] = [];
  let index = 0;
  while (index < source.length) {
    const start = source.indexOf('catch', index);
    if (start === -1) break;
    const brace = source.indexOf('{', start);
    if (brace === -1) break;
    let depth = 0;
    let cursor = brace;
    for (; cursor < source.length; cursor += 1) {
      const char = source[cursor];
      if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          blocks.push(source.slice(brace + 1, cursor));
          break;
        }
      }
    }
    index = cursor + 1;
  }
  return blocks;
}

function walkSource(dir: string, hits: string[]) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkSource(full, hits);
    else if (/\.(ts|tsx|js|jsx|css)$/.test(entry.name)) hits.push(full);
  }
  return hits;
}

function probeEnv(overrides: Record<string, string | undefined>) {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of [
    'NEXT_PUBLIC_FIREBASE_API_KEY',
    'NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN',
    'NEXT_PUBLIC_FIREBASE_PROJECT_ID',
    'NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET',
    'NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID',
    'NEXT_PUBLIC_FIREBASE_APP_ID',
    'NEXT_PUBLIC_DEMO_AUTH',
  ]) {
    delete env[key];
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
    else env[key] = value;
  }
  return env;
}

function runProbe(overrides: Record<string, string | undefined>) {
  return new Promise<{
    configured: boolean;
    auth: string | null;
    googleProvider: string | null;
    demo: boolean;
  }>((resolve, reject) => {
    const worker = new Worker(new URL('./helpers/firebase-client-probe.ts', import.meta.url), {
      env: probeEnv(overrides),
      execArgv: ['--import', 'tsx'],
      stderr: true,
    });
    const errors: string[] = [];
    let settled = false;
    worker.on('message', (message) => {
      settled = true;
      resolve(message);
    });
    worker.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
    worker.stderr?.on('data', (chunk) => errors.push(String(chunk)));
    worker.on('exit', (code) => {
      if (settled) return;
      settled = true;
      reject(new Error(`firebase probe exited ${code} without a result\n${errors.join('')}`));
    });
  });
}

test.beforeEach(() => {
  __setAuthRuntimeForTests(null);
  localStorage.clear();
  delete process.env.NEXT_PUBLIC_DEMO_AUTH;
  process.env.NODE_ENV = 'test';
});

test.afterEach(async () => {
  while (cleanups.length > 0) {
    const cleanup = cleanups.pop();
    if (cleanup) await cleanup();
  }
  __setAuthRuntimeForTests(null);
  localStorage.clear();
  delete process.env.NEXT_PUBLIC_DEMO_AUTH;
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
});

test('source removes demo fallbacks and placeholder Firebase config', () => {
  const authSource = fs.readFileSync(path.join(repoRoot, 'src/context/auth-context.tsx'), 'utf8');
  const clientSource = fs.readFileSync(path.join(repoRoot, 'src/config/firebase-client.ts'), 'utf8');
  assert.equal(authSource.includes('isApiKeyIssue'), false);
  assert.equal(authSource.includes("includes('invalid')"), false);
  assert.equal(authSource.includes('includes("invalid")'), false);
  assert.match(clientSource, /process\.env\.NEXT_PUBLIC_FIREBASE_API_KEY\b/);
  assert.match(clientSource, /process\.env\.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN\b/);
  assert.match(clientSource, /process\.env\.NEXT_PUBLIC_FIREBASE_PROJECT_ID\b/);
  assert.match(clientSource, /process\.env\.NEXT_PUBLIC_FIREBASE_APP_ID\b/);
  assert.match(clientSource, /process\.env\.NEXT_PUBLIC_DEMO_AUTH\b/);
  assert.doesNotMatch(clientSource, /process\.env\[/);

  for (const block of catchBlocks(authSource)) {
    assert.equal(block.includes('localStorage.setItem'), false, block);
    assert.equal(block.includes('writeStoredDemoUser'), false, block);
    assert.equal(block.includes('createDemoUser'), false, block);
    assert.equal(block.includes('DEMO_USER_STORAGE_KEY'), false, block);
  }

  const forbidden = ['sharp-planck', 'AIzaSyFakeKeyForDevFallbackOnly12345'];
  const files = walkSource(path.join(repoRoot, 'src'), []);
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const needle of forbidden) {
      assert.equal(text.includes(needle), false, `${path.relative(repoRoot, file)} contains ${needle}`);
    }
  }
});

test('mapAuthError returns clear messages and does not describe a demo fallback', () => {
  const cases: Array<[string, RegExp]> = [
    ['auth/invalid-credential Firebase: Error (auth/invalid-credential).', /Invalid email or password/],
    ['auth/wrong-password', /Invalid email or password/],
    ['auth/user-not-found', /Invalid email or password/],
    ['auth/invalid-email', /valid email address/],
    ['auth/email-already-in-use', /already exists/],
    ['auth/weak-password', /at least 6 characters/],
    ['auth/popup-closed-by-user', /popup was closed/],
    ['auth/popup-blocked', /popup was blocked/],
    ['auth/network-request-failed', /Network connection error/],
    ['auth/api-key-not-valid', /rejected the API key/],
  ];
  for (const [input, pattern] of cases) {
    const message = mapAuthError(input);
    assert.match(message, pattern);
    assert.doesNotMatch(message, /demo|localStorage|ai_agent_dev_user/i);
  }
  assert.equal(mapAuthError('something invalid happened'), 'An authentication error occurred. Please try again.');
  assert.equal(mapAuthError(''), 'An authentication error occurred. Please try again.');
});

test('demo auth flag is explicit, dev-only, and off when Firebase initialized', async () => {
  assert.equal(isFirebaseClientConfigured, false);

  process.env.NODE_ENV = 'development';
  delete process.env.NEXT_PUBLIC_DEMO_AUTH;
  assert.equal(isDemoAuthEnabled(), false);

  process.env.NEXT_PUBLIC_DEMO_AUTH = 'true';
  assert.equal(isDemoAuthEnabled(), true);

  process.env.NODE_ENV = 'production';
  process.env.NEXT_PUBLIC_DEMO_AUTH = 'true';
  assert.equal(isDemoAuthEnabled(), false);

  const unset = await runProbe({ NODE_ENV: 'development' });
  assert.deepEqual(unset, { configured: false, auth: null, googleProvider: null, demo: false });

  const partial = await runProbe({
    NODE_ENV: 'development',
    NEXT_PUBLIC_FIREBASE_API_KEY: 'only-the-api-key',
    NEXT_PUBLIC_DEMO_AUTH: 'true',
  });
  assert.equal(partial.configured, false);
  assert.equal(partial.auth, null);
  assert.equal(partial.demo, true);

  const whitespace = await runProbe({
    NODE_ENV: 'development',
    NEXT_PUBLIC_FIREBASE_API_KEY: '   ',
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'test-project.firebaseapp.com',
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'test-project',
    NEXT_PUBLIC_FIREBASE_APP_ID: '1:123:web:abc',
  });
  assert.equal(whitespace.configured, false);
  assert.equal(whitespace.auth, null);

  const production = await runProbe({ NODE_ENV: 'production', NEXT_PUBLIC_DEMO_AUTH: 'true' });
  assert.equal(production.configured, false);
  assert.equal(production.demo, false);

  const configured = await runProbe({
    NODE_ENV: 'development',
    NEXT_PUBLIC_DEMO_AUTH: 'true',
    NEXT_PUBLIC_FIREBASE_API_KEY: 'test-api-key-not-a-placeholder',
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'test-project.firebaseapp.com',
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'test-project',
    NEXT_PUBLIC_FIREBASE_APP_ID: '1:1234567890:web:abcdef',
  });
  assert.equal(configured.configured, true);
  assert.equal(configured.auth, 'present');
  assert.equal(configured.googleProvider, 'present');
  assert.equal(configured.demo, false);
});

test('signInWithEmail rejects Firebase auth errors and does not write a demo user', async () => {
  const codes = [
    ['auth/invalid-credential', 'Firebase: Error (auth/invalid-credential).', /Invalid email or password/],
    ['auth/wrong-password', 'Firebase: Error (auth/wrong-password).', /Invalid email or password/],
    ['auth/user-not-found', 'Firebase: Error (auth/user-not-found).', /Invalid email or password/],
    ['auth/invalid-email', 'Firebase: Error (auth/invalid-email).', /valid email address/],
    ['auth/api-key-not-valid', 'Firebase: Error (auth/api-key-not-valid). The API key is invalid.', /rejected the API key/],
    ['auth/network-request-failed', 'Firebase: Error (auth/network-request-failed).', /Network connection error/],
  ] as const;

  let nextCode: string = codes[0][0];
  let nextMessage: string = codes[0][1];
  __setAuthRuntimeForTests(configuredRuntime({
    demo: true,
    async signInWithEmailAndPassword() {
      throw firebaseError(nextCode, nextMessage);
    },
  }));
  localStorage.setItem(DEMO_USER_STORAGE_KEY, JSON.stringify({ uid: 'preexisting', email: 'old@example.com' }));

  const view = await mountAuth(<AuthView />);
  assert.equal(view.auth.loading, false);
  assert.equal(view.auth.user, null);
  assert.equal(view.auth.demoMode, false);
  assert.equal(view.container.textContent?.includes('Local demo auth is on'), false);

  for (const [code, message, pattern] of codes) {
    nextCode = code;
    nextMessage = message;
    await act(async () => {
      await assert.rejects(
        () => view.auth.signInWithEmail('person@example.com', 'wrong-password'),
        (err: unknown) => err instanceof Error && pattern.test(err.message)
      );
    });
    assert.equal(view.auth.user, null);
    assert.match(view.auth.error ?? '', pattern);
    assert.match(view.container.textContent ?? '', pattern);
    assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), JSON.stringify({ uid: 'preexisting', email: 'old@example.com' }));
  }
});

test('signUp, Google sign-in, and password reset reject Firebase errors without a mock session', async () => {
  const calls: string[] = [];
  let signUpError = firebaseError('auth/weak-password', 'Firebase: Error (auth/weak-password).');
  let googleError = firebaseError('auth/popup-blocked', 'Firebase: Error (auth/popup-blocked).');
  let resetError = firebaseError('auth/invalid-email', 'Firebase: Error (auth/invalid-email).');
  __setAuthRuntimeForTests(configuredRuntime({
    async createUserWithEmailAndPassword() {
      calls.push('signUp');
      throw signUpError;
    },
    async signInWithPopup() {
      calls.push('google');
      throw googleError;
    },
    async sendPasswordResetEmail() {
      calls.push('reset');
      throw resetError;
    },
  }));

  const view = await mountAuth();
  await act(async () => {
    await assert.rejects(
      () => view.auth.signUpWithEmail('new@example.com', 'short', 'New User'),
      /at least 6 characters/
    );
  });
  assert.equal(view.auth.user, null);
  assert.match(view.auth.error ?? '', /at least 6 characters/);
  assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), null);

  signUpError = firebaseError('auth/email-already-in-use', 'Firebase: Error (auth/email-already-in-use).');
  await act(async () => {
    await assert.rejects(() => view.auth.signUpWithEmail('used@example.com', 'long-enough'), /already exists/);
  });
  assert.equal(view.auth.user, null);
  assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), null);

  googleError = firebaseError('auth/popup-closed-by-user', 'Firebase: popup closed, invalid session');
  await act(async () => {
    await assert.rejects(() => view.auth.signInWithGoogle(), /popup was closed/);
  });
  assert.equal(view.auth.user, null);
  assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), null);

  googleError = firebaseError('auth/popup-blocked', 'Firebase: Error (auth/popup-blocked).');
  await act(async () => {
    await assert.rejects(() => view.auth.signInWithGoogle(), /popup was blocked/);
  });
  assert.equal(view.auth.user, null);

  await act(async () => {
    await assert.rejects(() => view.auth.sendPasswordReset('bad-email'), /valid email address/);
  });
  assert.equal(view.auth.user, null);
  assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), null);

  resetError = firebaseError('auth/network-request-failed');
  await act(async () => {
    await assert.rejects(() => view.auth.sendPasswordReset('person@example.com'), /Network connection error/);
  });
  assert.equal(view.auth.user, null);
  assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), null);
  assert.deepEqual(calls, ['signUp', 'signUp', 'google', 'google', 'reset', 'reset']);
});

test('configured auth ignores a stored demo user when Firebase reports signed out', async () => {
  const stored = JSON.stringify({ uid: 'user_fake', email: 'fake@example.com', displayName: 'Fake' });
  localStorage.setItem(DEMO_USER_STORAGE_KEY, stored);
  const reads: string[] = [];
  const originalGetItem = localStorage.getItem.bind(localStorage);
  localStorage.getItem = (key: string) => {
    reads.push(String(key));
    return originalGetItem(key);
  };

  let unsubscribeCount = 0;
  let signOutCount = 0;
  __setAuthRuntimeForTests(configuredRuntime({
    demo: true,
    subscribe(onUser) {
      onUser(null);
      return () => {
        unsubscribeCount += 1;
      };
    },
    async signOut() {
      signOutCount += 1;
      throw new Error('sign out failed');
    },
  }));

  try {
    const view = await mountAuth();
    assert.equal(view.auth.loading, false);
    assert.equal(view.auth.user, null);
    assert.equal(view.auth.demoMode, false);
    assert.equal(reads.includes(DEMO_USER_STORAGE_KEY), false);
    assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), stored);

    await act(async () => {
      await view.auth.logout();
    });
    assert.equal(view.auth.user, null);
    assert.equal(signOutCount, 1);
    assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), null);
    await view.unmount();
    assert.equal(unsubscribeCount, 1);
  } finally {
    localStorage.getItem = originalGetItem;
  }
});

test('unconfigured app renders landing and auth, and sign-in fails closed', async () => {
  process.env.NODE_ENV = 'production';
  process.env.NEXT_PUBLIC_DEMO_AUTH = 'true';
  assert.equal(isDemoAuthEnabled(), false);

  const view = await mountAuth(
    <>
      <Dashboard />
      <AuthView />
    </>
  );

  assert.equal(view.auth.loading, false);
  assert.equal(view.auth.user, null);
  assert.equal(view.auth.demoMode, false);
  const text = view.container.textContent ?? '';
  assert.equal(text.includes('Initializing security session'), false);
  assert.match(text, /Discover & Win High-Match Roles/);
  assert.match(text, /Welcome Back/);
  assert.equal(text.includes('Local demo auth is on'), false);

  for (const attempt of [
    () => view.auth.signInWithEmail('person@example.com', 'secret12'),
    () => view.auth.signUpWithEmail('person@example.com', 'secret12', 'Person'),
    () => view.auth.signInWithGoogle(),
    () => view.auth.sendPasswordReset('person@example.com'),
  ]) {
    await act(async () => {
      await assert.rejects(attempt, new RegExp(FIREBASE_NOT_CONFIGURED_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    });
    assert.equal(view.auth.user, null);
    assert.equal(view.auth.error, FIREBASE_NOT_CONFIGURED_MESSAGE);
    assert.match(view.container.textContent ?? '', /Firebase Authentication is not configured/);
    assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), null);
  }
});

test('explicit local demo auth signs in and logout clears the session', async () => {
  process.env.NODE_ENV = 'development';
  process.env.NEXT_PUBLIC_DEMO_AUTH = 'true';
  assert.equal(isDemoAuthEnabled(), true);
  __setAuthRuntimeForTests(null);

  const first = await mountAuth(<AuthView />);
  assert.equal(first.auth.loading, false);
  assert.equal(first.auth.demoMode, true);
  assert.match(first.container.textContent ?? '', /Local demo auth is on/);

  await act(async () => {
    await assert.rejects(() => first.auth.sendPasswordReset('person@example.com'), new RegExp(DEMO_PASSWORD_RESET_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  });
  assert.equal(first.auth.user, null);
  assert.equal(first.auth.error, DEMO_PASSWORD_RESET_MESSAGE);
  assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), null);
  assert.match(first.container.textContent ?? '', /Password reset emails are not sent in local demo auth/);

  await act(async () => {
    await first.auth.signUpWithEmail('new@example.com', 'secret12', 'New User');
  });
  assert.equal(first.auth.user?.email, 'new@example.com');
  assert.equal(first.auth.user?.displayName, 'New User');
  assert.equal(first.auth.user?.uid.startsWith('user_'), true);
  const storedSignup = localStorage.getItem(DEMO_USER_STORAGE_KEY);
  assert.ok(storedSignup?.includes('new@example.com'));

  await act(async () => {
    await first.auth.signInWithGoogle();
  });
  assert.equal(first.auth.user?.email, 'alex.morgan@gmail.com');
  assert.equal(first.auth.user?.displayName, 'Alex Morgan');
  assert.match(localStorage.getItem(DEMO_USER_STORAGE_KEY) ?? '', /alex\.morgan@gmail\.com/);

  await act(async () => {
    await first.auth.signInWithEmail('person@example.com', 'secret12');
  });
  assert.equal(first.auth.user?.email, 'person@example.com');
  assert.equal(first.auth.error, null);
  const stored = localStorage.getItem(DEMO_USER_STORAGE_KEY);
  assert.ok(stored?.includes('person@example.com'));
  await first.unmount();

  const restored = await mountAuth();
  assert.equal(restored.auth.loading, false);
  assert.equal(restored.auth.user?.email, 'person@example.com');
  assert.equal(restored.auth.demoMode, true);

  await act(async () => {
    await restored.auth.logout();
  });
  assert.equal(restored.auth.user, null);
  assert.equal(localStorage.getItem(DEMO_USER_STORAGE_KEY), null);
  await restored.unmount();

  const afterLogout = await mountAuth();
  assert.equal(afterLogout.auth.loading, false);
  assert.equal(afterLogout.auth.user, null);
});
