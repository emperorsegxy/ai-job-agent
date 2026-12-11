import { JSDOM } from 'jsdom';

const clientEnvKeys = [
  'NEXT_PUBLIC_FIREBASE_API_KEY',
  'NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN',
  'NEXT_PUBLIC_FIREBASE_PROJECT_ID',
  'NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET',
  'NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID',
  'NEXT_PUBLIC_FIREBASE_APP_ID',
  'NEXT_PUBLIC_DEMO_AUTH',
];

for (const key of clientEnvKeys) {
  delete process.env[key];
}

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
});

const { window } = dom;

const globals = window as unknown as Record<string, unknown>;
const target = globalThis as unknown as Record<string, unknown>;

function installGlobal(key: string, value: unknown) {
  try {
    Object.defineProperty(target, key, {
      configurable: true,
      writable: true,
      value,
    });
    return;
  } catch {
    // Node owns some globals, such as navigator, and exposes them as non-configurable getters.
  }
  try {
    target[key] = value;
  } catch {
    // Leave the host global in place when it cannot be replaced.
  }
}

for (const key of [
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'HTMLElement',
  'Element',
  'Node',
  'DocumentFragment',
  'Text',
  'Comment',
  'SVGElement',
  'MutationObserver',
  'DOMParser',
  'NodeFilter',
  'Document',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLFormElement',
  'Event',
  'CustomEvent',
]) {
  installGlobal(key, globals[key]);
}

target.self = window;
target.getComputedStyle = window.getComputedStyle.bind(window);
target.requestAnimationFrame = (callback: FrameRequestCallback) => window.setTimeout(() => callback(Date.now()), 0);
target.cancelAnimationFrame = (id: number) => window.clearTimeout(id);
target.IS_REACT_ACT_ENVIRONMENT = true;

export {};
