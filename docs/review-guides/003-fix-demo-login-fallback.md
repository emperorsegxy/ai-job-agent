# Review Guide 003: Remove wrong-password demo login and silent Firebase auth fallback

Repo: emperorsegxy/ai-job-agent (default branch) | Status: written BEFORE implementation. "Done" = every MUST item below verified with evidence.

Likely files (confirm in the repo; do not treat this list as exhaustive):
- `src/context/auth-context.tsx`
- `src/config/firebase-client.ts`
- `src/components/auth-view.tsx` (or whichever UI handles sign-in / demo mode notice)
- `src/app/page.tsx` (only if auth-context surface changes)
- `.env.template` / `README.md` (if documenting explicit demo-mode opt-in or Firebase client env vars)
- tests added for this change

## 1. Problem

Two related auth bugs in the client auth layer let anyone bypass sign-in or silently enter a fake session:

A. Wrong password logs you in as a demo user (C2). In `src/context/auth-context.tsx`, `isApiKeyIssue(err)` checks `message.includes('invalid')`. Firebase Auth errors for wrong password or bad email (`auth/invalid-credential`, `auth/invalid-email`, etc.) contain the word `invalid`, so catching them triggers the fallback that creates a mock user in `localStorage` (`ai_agent_dev_user`) and signs the visitor in instead of rejecting the login. The same catch path also silently succeeds on `signUpWithEmail`, `signInWithGoogle`, and `sendPasswordReset`.

B. Silent fallback to demo auth and hardcoded Firebase config (H4). `src/config/firebase-client.ts` falls back to hardcoded placeholder values (`sharp-planck.firebaseapp.com`, fake API key) when `NEXT_PUBLIC_FIREBASE_*` is missing. In `AuthProvider`:
- When Firebase client config is missing, sign-in / sign-up / Google sign-in silently fabricate a local user even in production, with no explicit opt-in.
- On mount, `AuthProvider` restores `localStorage.getItem('ai_agent_dev_user')` unconditionally and refuses to clear `user` when `onAuthStateChanged` returns `null` if `savedUser` exists — so any browser with that `localStorage` key bypasses real Firebase Auth.

This change does **not** add server-side API route authentication or per-user Firestore partitioning. That is Step 3 (tracked separately).

## 2. Intended behaviour

A. Real Firebase Auth errors are never converted into a demo login. Wrong password (`auth/invalid-credential`, `auth/wrong-password`), unknown user (`auth/user-not-found`), invalid email (`auth/invalid-email`), weak password, email-in-use, popup closed/blocked, network errors, and even bad/invalid API key errors all fail visibly with a clear error message and leave `user === null`.

B. Demo / offline local auth is **explicit opt-in for development only** (for example, gated on `process.env.NEXT_PUBLIC_DEMO_AUTH === 'true'` and never active in production unless explicitly designed as dev-only, or disabled whenever `isFirebaseClientConfigured` is true). Pick the cleanest explicit opt-in design and document it in `.env.template` and `README.md`.
- When real Firebase IS configured: `ai_agent_dev_user` in `localStorage` is ignored (or cleared) and never overrides `onAuthStateChanged`.
- When Firebase is NOT configured and demo auth is NOT explicitly opted in: auth actions fail clearly with a configuration error message rather than silently logging the user in.
- When demo auth IS explicitly enabled for local dev: it works intentionally and predictably (e.g., clearly flagged in state/UI if helpful, and sign-out clears it).

C. Remove hardcoded third-party/placeholder project identifiers (`sharp-planck`, fake API key) from `src/config/firebase-client.ts` so the Firebase client SDK is only initialized when real `NEXT_PUBLIC_FIREBASE_*` config is present (guarding `auth` / `googleProvider` cleanly when unconfigured so the app still builds and renders without crashing).

D. `sendPasswordReset` does not silently succeed when Firebase is unconfigured or returns an error; it surfaces the error (or returns a clear demo-mode message if explicitly in demo mode).

## 3. Scope limits (MUST NOT)

- Do not add server-side Firebase Admin token verification on API routes or per-user profiles. That is Step 3.
- Do not change JobSpy, profile validation, scoring, scraping, or cron logic.
- Do not break the landing page or `yarn build` when `NEXT_PUBLIC_FIREBASE_*` env vars are unset (build and SSR/client render must still succeed cleanly without crashing).
- Do not merge any pull request.
- Branch from the repository default branch (`master`).
- No unrelated refactors or formatting churn.
- Git commits must not include AI co-author attribution (no `Co-authored-by:` trailer for Cursor, Claude, Copilot, or any AI).

## 4. Checklist (MUST unless marked SHOULD)

Code
- [ ] 1. `isApiKeyIssue` (and any error-to-demo fallback inside `signInWithEmail`, `signUpWithEmail`, `signInWithGoogle`, `sendPasswordReset`) is removed. No catch block ever creates a mock user or writes `ai_agent_dev_user`.
- [ ] 2. `src/config/firebase-client.ts` has no hardcoded fallback Firebase project/API key (`sharp-planck`, `AIzaSyFakeKeyForDevFallbackOnly12345`). Firebase client SDK initializes only when required `NEXT_PUBLIC_FIREBASE_*` values are provided, and exports safe null/guarded handles when unconfigured.
- [ ] 3. When Firebase is configured, `AuthProvider` never reads or trusts `localStorage.getItem('ai_agent_dev_user')`, and `onAuthStateChanged(null)` always sets `user` to `null`.
- [ ] 4. Demo/mock auth only works when explicitly opted in (and never silently in production). When Firebase is unconfigured and demo auth is not opted in, auth actions reject with a clear error message and keep `user === null`.
- [ ] 5. `mapAuthError` (or equivalent) returns clear messages for `auth/invalid-credential`, `auth/wrong-password`, `auth/user-not-found`, `auth/invalid-email`, `auth/email-already-in-use`, `auth/weak-password`, popup errors, and network errors, and does not leak raw fallback behavior.
- [ ] 6. SHOULD: `.env.template` and `README.md` document the `NEXT_PUBLIC_FIREBASE_*` variables and any explicit local demo-auth flag accurately.

Behaviour (verify via unit/integration tests; browser check if applicable)
- [ ] 7. Calling `signInWithEmail` when Firebase rejects with `auth/invalid-credential` (whose message contains `"invalid"`), `auth/wrong-password`, `auth/user-not-found`, `auth/invalid-email`, or `auth/api-key-not-valid` rejects with an error, sets `error`, leaves `user === null`, and writes nothing to `localStorage`.
- [ ] 8. Same for `signUpWithEmail`, `signInWithGoogle`, and `sendPasswordReset`: Firebase errors reject and never create a mock session.
- [ ] 9. With Firebase configured and a pre-seeded `ai_agent_dev_user` in `localStorage`, mounting `AuthProvider` when `onAuthStateChanged` reports `null` leaves `user === null` (does not restore the fake user).
- [ ] 10. With Firebase unconfigured and demo auth NOT opted in: the app renders the landing/auth view without crashing, and attempting sign-in/sign-up/Google fails with a clear configuration error and leaves `user === null`.
- [ ] 11. With Firebase unconfigured and explicit local dev demo auth opted in: sign-in/sign-up works as a local dev session and `logout()` clears both state and `localStorage`.

Quality gates
- [ ] 12. Production build (`yarn build`) and typecheck (`yarn tsc --noEmit --incremental false`) pass both with no Firebase env vars set and cleanly without regressions.
- [ ] 13. All existing tests (`yarn test`) pass, plus new tests covering items 7–11.
- [ ] 14. Diff reviewed: only files needed for this fix (plus this guide under `docs/review-guides/`). No drive-by edits.
- [ ] 15. PR description lists each checklist item with PASS / FAIL / NOT VERIFIED and evidence.
- [ ] 16. Commits have no AI co-author trailers.

## 5. Known risks to re-check

- Next.js inlines `process.env.NEXT_PUBLIC_*` at build time only when accessed statically (`process.env.NEXT_PUBLIC_FIREBASE_API_KEY`, not `process.env[name]`). Keep static property access so client bundles receive the values.
- `getAuth(app)` throws if `initializeApp` was never called; make sure importing `firebase-client.ts` during `next build` / SSR / tests with unset env vars never throws at module-load time.
- Remember PR #1's polling fix in `src/app/page.tsx` depends on `user?.uid` and `authLoading` from `useAuth()`. Ensure `loading` still transitions to `false` when Firebase is unconfigured so the landing page renders instead of spinning forever.

## 6. Done definition

All MUST items PASS with evidence recorded in the PR. Any item that could not be verified is reported explicitly as NOT VERIFIED with the reason, never silently skipped. Open a pull request against `master`. Do not merge it.
