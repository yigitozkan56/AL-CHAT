import {
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithPopup,
  RecaptchaVerifier,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { sha256Hex } from './crypto.js';
import { auth, createGoogleProvider, db } from './firebase-config.js';
import { log } from './logger.js';

const DRIVE_TOKEN_KEY = 'alchat_drive_token';
const TAG_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

let recaptchaVerifier = null;
let confirmationResult = null;
let persistenceReady = false;
let pendingSignupUsername = '';
const profileLocks = new Map();

const AUTH_ERROR_MESSAGES = {
  'auth/configuration-not-found':
    'Firebase Authentication bu projede başlatılmamış. Konsoldan Authentication → Get started açılmalı.',
  'auth/operation-not-allowed':
    'Bu giriş yöntemi (E-posta/Telefon/Google) Firebase projesinde şu an etkin değil.',
  'auth/email-already-in-use':
    'Bu e-posta adresiyle zaten kayıtlı bir hesap var. Giriş Yap butonunu kullanın.',
  'auth/weak-password': 'Şifre en az 6 karakter olmalıdır.',
  'auth/invalid-credential': 'E-posta veya şifre hatalı.',
  'auth/wrong-password': 'Şifre hatalı.',
  'auth/user-not-found': 'Bu e-posta ile kayıtlı kullanıcı bulunamadı. Önce Kayıt Olun.',
  'auth/invalid-email': 'Geçerli bir e-posta adresi girin.',
  'auth/unauthorized-domain':
    'Bu alan adı Firebase Authorized Domains listesinde yetkili değil.',
  'auth/popup-blocked':
    'Tarayıcı açılır pencereyi (popup) engelledi. İzin verip tekrar deneyin.',
  'auth/popup-closed-by-user': 'Google penceresi giriş tamamlanmadan kapatıldı.',
  'auth/too-many-requests':
    'Çok fazla deneme yapıldı. Lütfen kısa süre sonra tekrar deneyin.',
  'auth/credential-already-in-use':
    'Bu Google hesabı başka bir Firebase kullanıcısına zaten bağlı.',
  'auth/invalid-phone-number':
    'Telefon numarası E.164 formatında olmalı (ör. +905551234567).',
  'auth/invalid-verification-code': 'Doğrulama (OTP) kodu hatalı.',
};

export function formatAuthError(err) {
  const code = err && typeof err === 'object' ? err.code : '';
  if (code && AUTH_ERROR_MESSAGES[code]) {
    return `${AUTH_ERROR_MESSAGES[code]} (${code})`;
  }
  if (err instanceof Error) {
    return err.message;
  }
  return String(err || 'Bilinmeyen kimlik doğrulama hatası.');
}

async function ensureSessionPersistence() {
  if (persistenceReady) return;
  await setPersistence(auth, browserSessionPersistence);
  persistenceReady = true;
}

export function getDriveAccessToken() {
  return sessionStorage.getItem(DRIVE_TOKEN_KEY) || '';
}

export function setDriveAccessToken(token) {
  if (token) {
    sessionStorage.setItem(DRIVE_TOKEN_KEY, token);
  }
}

export function clearDriveAccessToken() {
  sessionStorage.removeItem(DRIVE_TOKEN_KEY);
}

export function hasGoogleProviderLinked(user) {
  if (!user || !Array.isArray(user.providerData)) return false;
  return user.providerData.some((p) => p.providerId === 'google.com');
}

function clearRecaptcha(containerId = 'recaptcha-container') {
  if (recaptchaVerifier) {
    try {
      recaptchaVerifier.clear();
    } catch {
      // Ignore cleanup errors
    }
    recaptchaVerifier = null;
  }
  const container = document.getElementById(containerId);
  if (container) {
    container.innerHTML = '';
  }
}

export function sanitizeUsername(raw) {
  const cleaned = String(raw || '')
    .trim()
    .toLocaleLowerCase('tr-TR')
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9ğüşıöç._-]/gi, '');
  return (cleaned || 'kullanici').slice(0, 24);
}

export function generateRandomTag(length = 5) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += TAG_ALPHABET[bytes[i] % TAG_ALPHABET.length];
  }
  return out;
}

export function normalizeHandleKey(alchatId) {
  return String(alchatId || '')
    .trim()
    .replace(/\s+/g, '')
    .toLocaleLowerCase('tr-TR');
}

export function normalizePhoneNumber(raw) {
  const cleaned = String(raw || '').replace(/[\s\-().]/g, '');
  if (!/^\+?\d{6,16}$/.test(cleaned)) return null;
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

async function claimUniqueHandle(uid, rawUsername, displayName, pinHash = null) {
  const username = sanitizeUsername(rawUsername);

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const tag = generateRandomTag(5);
    const alchatId = `${username}#${tag}`;
    const handleKey = normalizeHandleKey(alchatId);
    const handleRef = doc(db, 'handles', handleKey);

    const existing = await getDoc(handleRef);
    if (existing.exists()) {
      continue;
    }

    try {
      await setDoc(handleRef, {
        handleKey,
        alchatId,
        uid,
        displayName: (displayName || username).slice(0, 100),
        createdAt: Date.now(),
        pinHash: pinHash || null,
      });
      return { username, alchatId, handleKey };
    } catch (err) {
      if (err?.code === 'permission-denied') {
        continue;
      }
      throw err;
    }
  }

  throw new Error('Uygun benzersiz AL-Chat ID üretilemedi. Lütfen tekrar deneyin.');
}

export async function ensureUserProfile(
  user,
  preferredUsername = '',
  providerLabel = ''
) {
  if (!user) return null;

  const prevLock = profileLocks.get(user.uid) || Promise.resolve();
  const run = prevLock.then(() =>
    ensureUserProfileInner(user, preferredUsername, providerLabel)
  );
  profileLocks.set(
    user.uid,
    run.catch(() => {})
  );
  return run;
}

async function ensureUserProfileInner(
  user,
  preferredUsername = '',
  providerLabel = ''
) {
  const userRef = doc(db, 'users', user.uid);
  const existingSnap = await getDoc(userRef);
  const existing = existingSnap.exists() ? existingSnap.data() : null;

  const effectivePreferred = preferredUsername.trim() || pendingSignupUsername;
  const fallbackRaw =
    effectivePreferred ||
    user.displayName ||
    (user.email ? user.email.split('@')[0] : '') ||
    (user.phoneNumber ? `tel${user.phoneNumber.slice(-4)}` : '') ||
    'kullanici';

  const displayName = (
    user.displayName ||
    effectivePreferred ||
    fallbackRaw
  ).slice(0, 100);

  let username = existing?.username || '';
  let alchatId = existing?.alchatId || '';

  if (!username || !alchatId) {
    const claimed = await claimUniqueHandle(user.uid, fallbackRaw, displayName);
    username = claimed.username;
    alchatId = claimed.alchatId;
    log('AUTH', 'Assigned unique AL-Chat ID', { alchatId });
  }

  const handleSnap = await getDoc(doc(db, 'handles', normalizeHandleKey(alchatId)));
  const pinHash = handleSnap.exists() ? handleSnap.data()?.pinHash || null : null;

  const provider =
    providerLabel ||
    existing?.provider ||
    user.providerData?.[0]?.providerId ||
    'unknown';

  const phoneVerified = Boolean(user.phoneNumber);
  const phoneNumber = user.phoneNumber || existing?.phoneNumber || null;
  const showPresence =
    typeof existing?.showPresence === 'boolean' ? existing.showPresence : true;
  const lastActiveAt = Date.now();

  const profilePayload = {
    uid: user.uid,
    displayName,
    username,
    alchatId,
    phoneVerified,
    phoneNumber,
    provider,
    showPresence,
    lastActiveAt,
    updatedAt: serverTimestamp(),
  };

  await setDoc(userRef, profilePayload);
  log('FIRESTORE', 'Saved user profile in users/', {
    uid: user.uid,
    displayName,
    alchatId,
    phoneVerified,
  });

  if (phoneVerified && user.phoneNumber) {
    await setDoc(doc(db, 'phone_directory', user.phoneNumber), {
      phone: user.phoneNumber,
      uid: user.uid,
      displayName,
      alchatId,
      createdAt: Date.now(),
    });
  }

  return {
    ...profilePayload,
    pinHash,
  };
}

/**
 * Change current user's username and assign a brand-new random #Tag, preserving any PIN hash.
 */
export async function changeUsername(user, newUsernameRaw) {
  if (!user) throw new Error('Oturum açık değil.');
  const userRef = doc(db, 'users', user.uid);
  const existingSnap = await getDoc(userRef);
  const existing = existingSnap.exists() ? existingSnap.data() : null;
  const oldHandleKey = existing?.alchatId
    ? normalizeHandleKey(existing.alchatId)
    : '';

  let oldPinHash = null;
  if (oldHandleKey) {
    const oldHandleSnap = await getDoc(doc(db, 'handles', oldHandleKey));
    oldPinHash = oldHandleSnap.exists() ? oldHandleSnap.data()?.pinHash || null : null;
  }

  const cleanDisplay = sanitizeUsername(newUsernameRaw);
  const claimed = await claimUniqueHandle(
    user.uid,
    newUsernameRaw,
    cleanDisplay,
    oldPinHash
  );

  await updateProfile(user, { displayName: cleanDisplay }).catch(() => {});

  const phoneVerified = Boolean(user.phoneNumber);
  const showPresence =
    typeof existing?.showPresence === 'boolean' ? existing.showPresence : true;

  const updatedProfile = {
    uid: user.uid,
    displayName: cleanDisplay,
    username: claimed.username,
    alchatId: claimed.alchatId,
    phoneVerified,
    phoneNumber: user.phoneNumber || existing?.phoneNumber || null,
    provider: existing?.provider || user.providerData?.[0]?.providerId || 'unknown',
    showPresence,
    lastActiveAt: Date.now(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(userRef, updatedProfile);

  if (phoneVerified && user.phoneNumber) {
    await setDoc(doc(db, 'phone_directory', user.phoneNumber), {
      phone: user.phoneNumber,
      uid: user.uid,
      displayName: cleanDisplay,
      alchatId: claimed.alchatId,
      createdAt: Date.now(),
    });
  }

  if (oldHandleKey && oldHandleKey !== claimed.handleKey) {
    await deleteDoc(doc(db, 'handles', oldHandleKey)).catch(() => {});
  }

  log('AUTH', 'Updated username and assigned new AL-Chat ID', {
    alchatId: claimed.alchatId,
  });

  return {
    ...updatedProfile,
    pinHash: oldPinHash,
  };
}

/**
 * Configure or clear the 4–6 digit Inbox Gate PIN ("Kullanıcı Adı Anahtarı") on handles/{handleKey}.
 */
export async function setInboxPin(user, alchatId, pinRaw) {
  if (!user || !alchatId) throw new Error('Kullanıcı ID bilgisi bulunamadı.');
  const trimmed = String(pinRaw || '').trim();

  let pinHash = null;
  if (trimmed.length > 0) {
    if (!/^\d{4,6}$/.test(trimmed)) {
      throw new Error('Kapı Anahtarı (PIN) 4 ile 6 rakam arasında olmalıdır.');
    }
    pinHash = await sha256Hex(trimmed);
  }

  const handleKey = normalizeHandleKey(alchatId);
  await updateDoc(doc(db, 'handles', handleKey), { pinHash });
  log('AUTH', pinHash ? 'Enabled 4–6 digit Inbox PIN gate' : 'Cleared Inbox PIN gate', {
    alchatId,
  });
  return pinHash;
}

export async function verifyPinAgainstHash(pin, expectedHash) {
  if (!expectedHash) return true;
  const computed = await sha256Hex(String(pin || '').trim());
  return computed === expectedHash;
}

/**
 * Update lazy presence heartbeat & visibility preference on users/{uid}.
 */
export async function updatePresenceHeartbeat(user, showPresence = true) {
  if (!user) return;
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      lastActiveAt: Date.now(),
      showPresence: Boolean(showPresence),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore transient offline errors on heartbeat
  }
}

/**
 * Exact lookup for adding a contact to Rehber (handles/{handleKey} or phone_directory/{phone}).
 */
export async function lookupUserForContact(queryInput) {
  const raw = String(queryInput || '').trim();
  if (!raw) {
    throw new Error('Lütfen bir AL-Chat ID (ör. yiğitözkan#1B3a5) veya telefon numarası girin.');
  }

  if (raw.includes('#')) {
    const handleKey = normalizeHandleKey(raw);
    if (!handleKey || handleKey.startsWith('#') || handleKey.endsWith('#')) {
      throw new Error('Geçersiz AL-Chat ID biçimi. Örnek: yiğitözkan#1B3a5');
    }

    const snap = await getDoc(doc(db, 'handles', handleKey));
    if (!snap.exists()) {
      throw new Error(`"${raw}" ID'sine sahip bir kullanıcı bulunamadı.`);
    }
    const data = snap.data();
    log('FIRESTORE', 'Resolved contact via handles/', {
      alchatId: data.alchatId,
      uid: data.uid,
      hasPin: Boolean(data.pinHash),
    });
    return {
      uid: data.uid,
      displayName: data.displayName,
      alchatId: data.alchatId,
      phoneNumber: null,
      pinHash: data.pinHash || null,
      addedVia: 'id',
    };
  }

  const phone = normalizePhoneNumber(raw);
  if (phone) {
    const snap = await getDoc(doc(db, 'phone_directory', phone));
    if (!snap.exists()) {
      throw new Error(
        `"${phone}" numarasına sahip telefon doğrulamalı bir kullanıcı bulunamadı.`
      );
    }
    const data = snap.data();
    log('FIRESTORE', 'Resolved contact via phone_directory/', {
      phone: data.phone,
      uid: data.uid,
    });
    return {
      uid: data.uid,
      displayName: data.displayName,
      alchatId: data.alchatId,
      phoneNumber: data.phone,
      pinHash: null,
      addedVia: 'phone',
    };
  }

  throw new Error(
    'Geçerli bir AL-Chat ID (ör. yiğitözkan#1B3a5) veya telefon numarası (+90...) girin.'
  );
}

export async function fetchUserProfileByUid(uid) {
  if (!uid) return null;
  const snap = await getDoc(doc(db, 'users', uid));
  return snap.exists() ? snap.data() : null;
}

export async function signInWithGoogle() {
  await ensureSessionPersistence();
  log('AUTH', 'Starting Google Sign-In popup (with drive.appdata scope)...');

  const result = await signInWithPopup(auth, createGoogleProvider());
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const accessToken = credential?.accessToken || '';

  if (accessToken) {
    setDriveAccessToken(accessToken);
    log('DRIVE', 'Captured Google OAuth access token from Sign-In', {
      tokenLength: accessToken.length,
    });
  } else {
    log('AUTH', 'Google Sign-In succeeded but no OAuth accessToken returned');
  }

  await ensureUserProfile(result.user, '', 'google.com');
  log('AUTH', 'Signed in with Google', { uid: result.user.uid });
  return result.user;
}

export async function signUpWithEmail(email, password, usernameInput = '') {
  await ensureSessionPersistence();
  const cleanUser = sanitizeUsername(usernameInput || email.split('@')[0]);
  log('AUTH', 'Signing up with Email & Password...', { email, username: cleanUser });

  pendingSignupUsername = cleanUser;
  try {
    const result = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(result.user, { displayName: cleanUser }).catch(() => {});

    await ensureUserProfile(result.user, cleanUser, 'password');
    log('AUTH', 'Email account created', { uid: result.user.uid, email });
    return result.user;
  } finally {
    pendingSignupUsername = '';
  }
}

export async function signInWithEmail(email, password) {
  await ensureSessionPersistence();
  log('AUTH', 'Signing in with Email & Password...', { email });

  const result = await signInWithEmailAndPassword(auth, email, password);
  await ensureUserProfile(result.user, '', 'password');
  log('AUTH', 'Signed in with Email', { uid: result.user.uid, email });
  return result.user;
}

export async function sendPhoneOtp(phoneNumber, recaptchaContainerId = 'recaptcha-container') {
  await ensureSessionPersistence();
  clearRecaptcha(recaptchaContainerId);

  log('AUTH', 'Initializing invisible reCAPTCHA and sending OTP...', { phoneNumber });
  recaptchaVerifier = new RecaptchaVerifier(auth, recaptchaContainerId, {
    size: 'invisible',
  });

  confirmationResult = await signInWithPhoneNumber(auth, phoneNumber, recaptchaVerifier);
  log('AUTH', 'SMS verification code sent (or test number accepted)', { phoneNumber });
  return true;
}

export async function verifyPhoneOtp(code, usernameInput = '') {
  if (!confirmationResult) {
    throw new Error('Önce OTP kodu gönderin.');
  }

  log('AUTH', 'Verifying SMS OTP code...');
  const result = await confirmationResult.confirm(code);
  confirmationResult = null;
  clearRecaptcha();

  const cleanUser = usernameInput.trim() ? sanitizeUsername(usernameInput) : '';
  if (cleanUser && !result.user.displayName) {
    await updateProfile(result.user, { displayName: cleanUser }).catch(() => {});
  }

  await ensureUserProfile(result.user, cleanUser, 'phone');
  log('AUTH', 'Signed in with Phone', {
    uid: result.user.uid,
    phoneNumber: result.user.phoneNumber,
  });
  return result.user;
}

export async function linkGoogleForDrive() {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Önce giriş yapmalısınız.');
  }

  const provider = createGoogleProvider();
  const alreadyLinked = hasGoogleProviderLinked(user);

  log(
    'DRIVE',
    alreadyLinked
      ? 'Google already linked; re-authenticating to refresh Drive access token...'
      : 'Linking Google account for Drive appDataFolder access...'
  );

  try {
    const result = alreadyLinked
      ? await reauthenticateWithPopup(user, provider)
      : await linkWithPopup(user, provider);

    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken || '';

    if (!accessToken) {
      throw new Error('Google OAuth başarılı oldu ancak access token alınamadı.');
    }

    setDriveAccessToken(accessToken);
    await ensureUserProfile(
      result.user,
      '',
      result.user.providerData?.[0]?.providerId || 'google.com'
    );
    log('DRIVE', 'Google Drive OAuth token authorized', { tokenLength: accessToken.length });
    return accessToken;
  } catch (err) {
    if (err?.code === 'auth/credential-already-in-use') {
      log(
        'ERROR',
        'That Google account is already linked to a different Firebase user. Use a different Google account or sign in with Google directly.'
      );
    }
    throw err;
  }
}

export function subscribeAuthState(callback) {
  ensureSessionPersistence().catch((err) => {
    log('ERROR', 'Failed to set browserSessionPersistence', err);
  });
  return onAuthStateChanged(auth, callback);
}

export async function signOutUser() {
  clearDriveAccessToken();
  clearRecaptcha();
  confirmationResult = null;
  await signOut(auth);
  log('AUTH', 'Signed out');
}
