import { initializeAppCheck, getToken, ReCaptchaV3Provider, type AppCheck } from 'firebase/app-check';
import { app } from './firebase';

const APP_CHECK_SITE_KEY = (import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY || '').trim();
const RECAPTCHA_SITE_KEY = (import.meta.env.VITE_RECAPTCHA_SITE_KEY || '').trim();

interface GrecaptchaInstance {
  ready: (cb: () => void) => void;
  execute: (siteKey: string, options: { action: string }) => Promise<string>;
}

declare global {
  interface Window {
    grecaptcha?: GrecaptchaInstance;
  }
}

let appCheckInstance: AppCheck | null = null;
let appCheckInitAttempted = false;
let recaptchaScriptPromise: Promise<boolean> | null = null;

function getOrInitAppCheck(): AppCheck | null {
  if (typeof window === 'undefined' || !APP_CHECK_SITE_KEY) return null;
  if (appCheckInitAttempted) return appCheckInstance;
  appCheckInitAttempted = true;
  try {
    appCheckInstance = initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(APP_CHECK_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn('Firebase App Check initialization skipped:', err);
    appCheckInstance = null;
  }
  return appCheckInstance;
}

function loadRecaptchaScript(siteKey: string): Promise<boolean> {
  if (typeof window === 'undefined' || !siteKey) return Promise.resolve(false);
  if (window.grecaptcha?.execute) return Promise.resolve(true);
  if (recaptchaScriptPromise) return recaptchaScriptPromise;

  recaptchaScriptPromise = new Promise<boolean>((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-recaptcha-v3="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.grecaptcha?.execute)), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = `https://www.google.com/recaptcha/api.js?render=${encodeURIComponent(siteKey)}`;
    script.async = true;
    script.defer = true;
    script.dataset.recaptchaV3 = 'true';
    script.onload = () => resolve(Boolean(window.grecaptcha?.execute));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return recaptchaScriptPromise;
}

async function getRecaptchaV3Token(action: string): Promise<string | undefined> {
  if (!RECAPTCHA_SITE_KEY) return undefined;
  const loaded = await loadRecaptchaScript(RECAPTCHA_SITE_KEY);
  if (!loaded || !window.grecaptcha) return undefined;

  return new Promise<string | undefined>((resolve) => {
    try {
      window.grecaptcha!.ready(() => {
        window
          .grecaptcha!.execute(RECAPTCHA_SITE_KEY, { action })
          .then((token) => resolve(token || undefined))
          .catch(() => resolve(undefined));
      });
    } catch {
      resolve(undefined);
    }
  });
}

/**
 * Returns anti-abuse headers (`X-Firebase-AppCheck`) and/or `recaptchaToken`
 * depending on which client site key env var is configured.
 */
export async function getAntiAbusePayload(action: string): Promise<{
  headers: Record<string, string>;
  recaptchaToken?: string;
}> {
  const headers: Record<string, string> = {};

  const ac = getOrInitAppCheck();
  if (ac) {
    try {
      const result = await getToken(ac, false);
      if (result.token) {
        headers['X-Firebase-AppCheck'] = result.token;
      }
    } catch (err) {
      console.warn('Unable to acquire Firebase App Check token:', err);
    }
  }

  const recaptchaToken = await getRecaptchaV3Token(action);
  return { headers, recaptchaToken };
}
