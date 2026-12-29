import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();
googleAuthProvider.setCustomParameters({ prompt: 'select_account' });

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const logOut = () => signOut(auth);

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('لازم تسجّل دخول الأول.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const method = (init.method ?? 'GET').toUpperCase();
  let res = await fetch(input, { ...init, headers });

  if (res.status === 401) {
    try {
      const refreshedToken = await user.getIdToken(true);
      const retryHeaders = new Headers(init.headers);
      retryHeaders.set('Authorization', `Bearer ${refreshedToken}`);
      if (typeof init.body === 'string' && !retryHeaders.has('Content-Type')) {
        retryHeaders.set('Content-Type', 'application/json');
      }
      res = await fetch(input, { ...init, headers: retryHeaders });
    } catch {
      // Return original 401 response if token refresh fails
    }
  } else if (
    (method === 'GET' || method === 'HEAD') &&
    (res.status === 502 || res.status === 503 || res.status === 504)
  ) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    res = await fetch(input, { ...init, headers });
  }
  return res;
}

export async function readApiJson<T = any>(
  res: Response,
  fallbackMessage = 'حصل رد غير متوقع من السيرفر. جرّب تاني بعد ثواني.',
): Promise<T> {
  const text = await res.text();
  if (!text) {
    if (!res.ok) {
      throw new Error(fallbackMessage);
    }
    return {} as T;
  }
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error('الاتصال بالسيرفر قطع لحظة أو لسه بيحمّل. جرّب تاني بعد ثواني.');
    }
    if (res.status === 413) {
      throw new Error('حجم الطلب أو الملف أكبر من المسموح.');
    }
    throw new Error(fallbackMessage);
  }
}
