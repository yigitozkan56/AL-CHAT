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

let recaptchaVerifier = null;
let confirmationResult = null;
let persistenceReady = false;
let pendingSignupUsername = '';
let pendingSignupDisplayName = '';
let pendingSignupExplicitUsername = false;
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
  return String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLocaleLowerCase('tr-TR')
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9ğüşıöç._-]/gi, '')
    .slice(0, 24);
}

export function validateUsername(raw) {
  const clean = sanitizeUsername(raw);
  if (clean.length < 3 || clean.length > 24) {
    throw new Error(
      'Kullanıcı adı en az 3, en fazla 24 karakter olmalıdır (harf, rakam, ., _, -).'
    );
  }
  return clean;
}

export function sanitizeDisplayName(raw, fallback = 'Kullanıcı') {
  const clean = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  return clean || fallback;
}

export function normalizeHandleKey(handleOrUsername) {
  return String(handleOrUsername || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/\s+/g, '')
    .toLocaleLowerCase('tr-TR');
}

export function normalizePhoneNumber(raw) {
  const cleaned = String(raw || '').replace(/[\s\-().]/g, '');
  if (!/^\+?\d{6,16}$/.test(cleaned)) return null;
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

async function claimUsernameHandle(
  uid,
  rawUsername,
  displayName,
  { pinHash = null, allowFallback = false } = {}
) {
  const cleanDisplay = sanitizeDisplayName(displayName, 'Kullanıcı');

  if (!allowFallback) {
    const username = validateUsername(rawUsername);
    const handleRef = doc(db, 'handles', username);
    const existing = await getDoc(handleRef);
    if (existing.exists() && existing.data()?.uid !== uid) {
      throw new Error(
        `"@${username}" kullanıcı adı zaten kullanılıyor. Başka bir kullanıcı adı seçin.`
      );
    }

    try {
      const alchatId = `@${username}`;
      await setDoc(handleRef, {
        handleKey: username,
        username,
        alchatId,
        uid,
        displayName: sanitizeDisplayName(cleanDisplay, username),
        createdAt: Date.now(),
        pinHash: pinHash || null,
      });
      return { username, alchatId, handleKey: username };
    } catch (err) {
      if (err?.code === 'permission-denied') {
        throw new Error(
          `"@${username}" kullanıcı adı zaten kullanılıyor. Başka bir kullanıcı adı seçin.`
        );
      }
      throw err;
    }
  }

  const sanitized = sanitizeUsername(rawUsername);
  const base = (sanitized.length >= 3 ? sanitized : 'kullanici').slice(0, 19);

  for (let attempt = 0; attempt < 11; attempt += 1) {
    const suffix =
      attempt === 0 ? '' : String(Math.floor(100 + Math.random() * 9000));
    const candidate = `${base}${suffix}`.slice(0, 24);
    const handleRef = doc(db, 'handles', candidate);
    const existing = await getDoc(handleRef);
    if (existing.exists() && existing.data()?.uid !== uid) {
      continue;
    }

    try {
      const alchatId = `@${candidate}`;
      await setDoc(handleRef, {
        handleKey: candidate,
        username: candidate,
        alchatId,
        uid,
        displayName: sanitizeDisplayName(cleanDisplay, candidate),
        createdAt: Date.now(),
        pinHash: pinHash || null,
      });
      return { username: candidate, alchatId, handleKey: candidate };
    } catch (err) {
      if (err?.code === 'permission-denied') {
        continue;
      }
      throw err;
    }
  }

  throw new Error('Uygun benzersiz kullanıcı adı üretilemedi. Lütfen tekrar deneyin.');
}

export async function ensureUserProfile(
  user,
  preferredUsername = '',
  providerLabel = '',
  preferredDisplayName = ''
) {
  if (!user) return null;

  const prevLock = profileLocks.get(user.uid) || Promise.resolve();
  const run = prevLock.then(() =>
    ensureUserProfileInner(
      user,
      preferredUsername,
      providerLabel,
      preferredDisplayName
    )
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
  providerLabel = '',
  preferredDisplayName = ''
) {
  const userRef = doc(db, 'users', user.uid);
  const existingSnap = await getDoc(userRef);
  const existing = existingSnap.exists() ? existingSnap.data() : null;

  const effectiveUsername = preferredUsername.trim() || pendingSignupUsername;
  const effectiveDisplayName =
    preferredDisplayName.trim() || pendingSignupDisplayName;
  const emailPrefix = user.email ? user.email.split('@')[0] : '';
  const phoneFallback = user.phoneNumber ? `tel${user.phoneNumber.slice(-4)}` : '';

  const displayName = sanitizeDisplayName(
    existing?.displayName ||
      effectiveDisplayName ||
      user.displayName ||
      effectiveUsername ||
      emailPrefix ||
      phoneFallback ||
      'Kullanıcı'
  );

  let username = existing?.username || '';

  if (!username) {
    const rawCandidate =
      effectiveUsername || emailPrefix || phoneFallback || displayName;
    const explicit =
      pendingSignupExplicitUsername || Boolean(preferredUsername.trim());
    const claimed = await claimUsernameHandle(
      user.uid,
      rawCandidate,
      displayName,
      { allowFallback: !explicit }
    );
    username = claimed.username;
    log('AUTH', 'Assigned unique username', { username, alchatId: `@${username}` });
  }

  const alchatId = `@${username}`;
  const handleSnap = await getDoc(doc(db, 'handles', username));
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
    username,
    phoneVerified,
  });

  if (phoneVerified && user.phoneNumber) {
    await setDoc(doc(db, 'phone_directory', user.phoneNumber), {
      phone: user.phoneNumber,
      uid: user.uid,
      displayName,
      username,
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
 * Update current user's Görünen Ad (displayName) without changing their username.
 */
export async function changeDisplayName(user, newDisplayNameRaw) {
  if (!user) throw new Error('Oturum açık değil.');
  const trimmed = String(newDisplayNameRaw || '').trim().replace(/\s+/g, ' ');
  if (!trimmed) {
    throw new Error('Görünen ad boş bırakılamaz.');
  }
  const cleanDisplayName = trimmed.slice(0, 60);

  const userRef = doc(db, 'users', user.uid);
  const existingSnap = await getDoc(userRef);
  const existing = existingSnap.exists() ? existingSnap.data() : null;
  const username = existing?.username ? normalizeHandleKey(existing.username) : '';
  const alchatId = username ? `@${username}` : existing?.alchatId || '';

  let pinHash = null;
  if (username) {
    const handleSnap = await getDoc(doc(db, 'handles', username));
    pinHash = handleSnap.exists() ? handleSnap.data()?.pinHash || null : null;
    if (handleSnap.exists()) {
      await updateDoc(doc(db, 'handles', username), {
        displayName: cleanDisplayName,
      });
    }
  }

  await updateProfile(user, { displayName: cleanDisplayName }).catch(() => {});

  const phoneVerified = Boolean(user.phoneNumber);
  const showPresence =
    typeof existing?.showPresence === 'boolean' ? existing.showPresence : true;

  const updatedProfile = {
    uid: user.uid,
    displayName: cleanDisplayName,
    username: username || existing?.username || '',
    alchatId,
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
      displayName: cleanDisplayName,
      username: updatedProfile.username,
      alchatId,
      createdAt: Date.now(),
    });
  }

  log('AUTH', 'Updated displayName', { displayName: cleanDisplayName, username });

  return {
    ...updatedProfile,
    pinHash,
  };
}

/**
 * Change current user's unique username, preserving displayName and any PIN hash.
 */
export async function changeUsername(user, newUsernameRaw) {
  if (!user) throw new Error('Oturum açık değil.');
  const newUsername = validateUsername(newUsernameRaw);

  const userRef = doc(db, 'users', user.uid);
  const existingSnap = await getDoc(userRef);
  const existing = existingSnap.exists() ? existingSnap.data() : null;
  const oldHandleKey = existing?.username
    ? normalizeHandleKey(existing.username)
    : existing?.alchatId
      ? normalizeHandleKey(existing.alchatId)
      : '';

  let oldPinHash = null;
  if (oldHandleKey) {
    const oldHandleSnap = await getDoc(doc(db, 'handles', oldHandleKey));
    oldPinHash = oldHandleSnap.exists() ? oldHandleSnap.data()?.pinHash || null : null;
  }

  if (oldHandleKey === newUsername && existing) {
    return {
      ...existing,
      alchatId: `@${newUsername}`,
      pinHash: oldPinHash,
    };
  }

  const preservedDisplayName = sanitizeDisplayName(
    existing?.displayName || user.displayName,
    newUsername
  );

  const claimed = await claimUsernameHandle(
    user.uid,
    newUsername,
    preservedDisplayName,
    { pinHash: oldPinHash, allowFallback: false }
  );

  const phoneVerified = Boolean(user.phoneNumber);
  const showPresence =
    typeof existing?.showPresence === 'boolean' ? existing.showPresence : true;

  const updatedProfile = {
    uid: user.uid,
    displayName: preservedDisplayName,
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
      displayName: preservedDisplayName,
      username: claimed.username,
      alchatId: claimed.alchatId,
      createdAt: Date.now(),
    });
  }

  if (oldHandleKey && oldHandleKey !== claimed.handleKey) {
    await deleteDoc(doc(db, 'handles', oldHandleKey)).catch(() => {});
  }

  log('AUTH', 'Updated unique username', {
    username: claimed.username,
    alchatId: claimed.alchatId,
  });

  return {
    ...updatedProfile,
    pinHash: oldPinHash,
  };
}

/**
 * Configure or clear the 4–6 digit Inbox Gate PIN ("Kapı Anahtarı") on handles/{username}.
 */
export async function setInboxPin(user, usernameOrAlchatId, pinRaw) {
  if (!user || !usernameOrAlchatId) {
    throw new Error('Kullanıcı adı bilgisi bulunamadı.');
  }
  const trimmed = String(pinRaw || '').trim();

  let pinHash = null;
  if (trimmed.length > 0) {
    if (!/^\d{4,6}$/.test(trimmed)) {
      throw new Error('Kapı Anahtarı (PIN) 4 ile 6 rakam arasında olmalıdır.');
    }
    pinHash = await sha256Hex(trimmed);
  }

  const handleKey = normalizeHandleKey(usernameOrAlchatId);
  await updateDoc(doc(db, 'handles', handleKey), { pinHash });
  log('AUTH', pinHash ? 'Enabled 4–6 digit Inbox PIN gate' : 'Cleared Inbox PIN gate', {
    username: handleKey,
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
 * Exact lookup for adding a contact to Rehber (handles/{username} or phone_directory/{phone}).
 */
export async function lookupUserForContact(queryInput) {
  const raw = String(queryInput || '').trim();
  if (!raw) {
    throw new Error(
      'Lütfen eklemek istediğiniz kişinin kullanıcı adını girin (ör. @yigitozkan veya yigitozkan).'
    );
  }

  const cleanedDigits = raw.replace(/[\s\-().]/g, '');
  if (raw.startsWith('+') || /^\d{6,16}$/.test(cleanedDigits)) {
    const phone = normalizePhoneNumber(raw);
    if (!phone) {
      throw new Error('Geçersiz telefon numarası biçimi.');
    }
    const snap = await getDoc(doc(db, 'phone_directory', phone));
    if (!snap.exists()) {
      throw new Error(
        `"${phone}" numarasına sahip telefon doğrulamalı bir kullanıcı bulunamadı.`
      );
    }
    const data = snap.data();
    const username = data.username || normalizeHandleKey(data.alchatId);
    log('FIRESTORE', 'Resolved contact via phone_directory/', {
      phone: data.phone,
      uid: data.uid,
    });
    return {
      uid: data.uid,
      displayName: data.displayName || username,
      username,
      alchatId: data.alchatId || `@${username}`,
      phoneNumber: data.phone,
      pinHash: null,
      addedVia: 'phone',
    };
  }

  const handleKey = normalizeHandleKey(raw);
  if (!handleKey || handleKey.length < 3) {
    throw new Error(
      'Geçerli bir kullanıcı adı girin (en az 3 karakter, ör. @yigitozkan veya yigitozkan).'
    );
  }

  const snap = await getDoc(doc(db, 'handles', handleKey));
  if (!snap.exists()) {
    throw new Error(`"@${handleKey}" kullanıcı adına sahip bir hesap bulunamadı.`);
  }
  const data = snap.data();
  const username = data.username || data.handleKey || handleKey;
  log('FIRESTORE', 'Resolved contact via handles/', {
    username,
    uid: data.uid,
    hasPin: Boolean(data.pinHash),
  });
  return {
    uid: data.uid,
    displayName: data.displayName || username,
    username,
    alchatId: data.alchatId || `@${username}`,
    phoneNumber: null,
    pinHash: data.pinHash || null,
    addedVia: 'username',
  };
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

export async function signUpWithEmail(
  email,
  password,
  displayNameInput = '',
  usernameInput = ''
) {
  await ensureSessionPersistence();
  const hasExplicitUsername = Boolean(usernameInput.trim());
  const cleanUser = hasExplicitUsername
    ? validateUsername(usernameInput)
    : sanitizeUsername(email.split('@')[0]);
  const cleanDisplay = sanitizeDisplayName(
    displayNameInput,
    cleanUser || email.split('@')[0] || 'Kullanıcı'
  );
  log('AUTH', 'Signing up with Email & Password...', {
    email,
    displayName: cleanDisplay,
    username: cleanUser,
  });

  pendingSignupUsername = cleanUser;
  pendingSignupDisplayName = cleanDisplay;
  pendingSignupExplicitUsername = hasExplicitUsername;
  try {
    const result = await createUserWithEmailAndPassword(auth, email, password);
    try {
      await updateProfile(result.user, { displayName: cleanDisplay }).catch(() => {});
      await ensureUserProfile(result.user, cleanUser, 'password', cleanDisplay);
    } catch (profileErr) {
      await result.user.delete().catch(() => {});
      throw profileErr;
    }
    log('AUTH', 'Email account created', { uid: result.user.uid, email });
    return result.user;
  } finally {
    pendingSignupUsername = '';
    pendingSignupDisplayName = '';
    pendingSignupExplicitUsername = false;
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

export async function verifyPhoneOtp(
  code,
  displayNameInput = '',
  usernameInput = ''
) {
  if (!confirmationResult) {
    throw new Error('Önce OTP kodu gönderin.');
  }

  const hasExplicitUsername = Boolean(usernameInput.trim());
  const cleanUser = hasExplicitUsername ? validateUsername(usernameInput) : '';
  const cleanDisplay = displayNameInput.trim()
    ? sanitizeDisplayName(displayNameInput)
    : '';

  log('AUTH', 'Verifying SMS OTP code...');
  const result = await confirmationResult.confirm(code);
  confirmationResult = null;
  clearRecaptcha();

  pendingSignupUsername = cleanUser;
  pendingSignupDisplayName = cleanDisplay;
  pendingSignupExplicitUsername = hasExplicitUsername;
  try {
    const effectiveDisplay = cleanDisplay || cleanUser;
    if (effectiveDisplay && !result.user.displayName) {
      await updateProfile(result.user, { displayName: effectiveDisplay }).catch(
        () => {}
      );
    }

    await ensureUserProfile(result.user, cleanUser, 'phone', cleanDisplay);
    log('AUTH', 'Signed in with Phone', {
      uid: result.user.uid,
      phoneNumber: result.user.phoneNumber,
    });
    return result.user;
  } finally {
    pendingSignupUsername = '';
    pendingSignupDisplayName = '';
    pendingSignupExplicitUsername = false;
  }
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
