import { parentPort } from 'node:worker_threads';
import { auth, googleProvider, isDemoAuthEnabled, isFirebaseClientConfigured } from '../../src/config/firebase-client';

const report = {
  configured: isFirebaseClientConfigured,
  auth: auth ? 'present' : null,
  googleProvider: googleProvider ? 'present' : null,
  demo: isDemoAuthEnabled(),
};

if (parentPort) {
  parentPort.postMessage(report);
} else {
  console.log(JSON.stringify(report));
}
