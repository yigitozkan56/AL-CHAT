const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function bytesToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function base64ToBytes(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Compute deterministic SHA-256 hex digest of any UTF-8 string.
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function sha256Hex(text) {
  const digestBuffer = await crypto.subtle.digest('SHA-256', encoder.encode(String(text)));
  return bytesToHex(new Uint8Array(digestBuffer));
}

/**
 * Format a 64-char SHA-256 conversationHash into human-verifiable
 * 60-digit Security Code (12x5) and 30-digit Call Privacy Code (6x5).
 * @param {string} conversationHash
 * @returns {{ securityCode60: string, callCode30: string }}
 */
export function formatSecurityCodes(conversationHash) {
  const hex = String(conversationHash || '').padEnd(64, '0');
  const digits = [];
  for (let i = 0; i < 12; i += 1) {
    const slice = hex.slice(i * 5, i * 5 + 5);
    const num = parseInt(slice, 16) % 100000;
    digits.push(String(num).padStart(5, '0'));
  }
  return {
    securityCode60: digits.join(' '),
    callCode30: digits.slice(0, 6).join(' '),
  };
}

/**
 * Derive a deterministic SHA-256 conversation hash and AES-GCM key from two UIDs.
 * @param {string} uidA
 * @param {string} uidB
 * @returns {Promise<{ conversationHash: string, key: CryptoKey }>}
 */
export async function deriveConversationCrypto(uidA, uidB) {
  const pair = [uidA, uidB].sort().join(':');
  const digestBuffer = await crypto.subtle.digest('SHA-256', encoder.encode(pair));
  const conversationHash = bytesToHex(new Uint8Array(digestBuffer));

  const key = await crypto.subtle.importKey(
    'raw',
    digestBuffer,
    { name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt']
  );

  return { conversationHash, key };
}

/**
 * Generate a random 256-bit AES-GCM group key encoded as base64.
 * @returns {string}
 */
export function generateRawAesKeyBase64() {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  return bytesToBase64(raw);
}

/**
 * Import a base64 256-bit raw AES-GCM key for group messaging.
 * @param {string} b64
 * @returns {Promise<CryptoKey>}
 */
export async function importRawAesKeyBase64(b64) {
  const raw = base64ToBytes(b64);
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

/**
 * Encrypt UTF-8 plaintext with AES-GCM and a fresh 12-byte IV.
 * @param {CryptoKey} key
 * @param {string} plaintext
 * @returns {Promise<{ ciphertext: string, iv: string }>}
 */
export async function encryptMessage(key, plaintext) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(plaintext)
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
    iv: bytesToBase64(iv),
  };
}

/**
 * Decrypt a base64 AES-GCM ciphertext + IV back to UTF-8 plaintext.
 * @param {CryptoKey} key
 * @param {string} ciphertextB64
 * @param {string} ivB64
 * @returns {Promise<string>}
 */
export async function decryptMessage(key, ciphertextB64, ivB64) {
  const iv = base64ToBytes(ivB64);
  const ciphertext = base64ToBytes(ciphertextB64);
  const decryptedBuffer = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    ciphertext
  );
  return decoder.decode(decryptedBuffer);
}

async function derivePassphraseKey(passphrase, saltBytes) {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/**
 * Encrypt a backup JSON string using a user passphrase (PBKDF2 + AES-256-GCM).
 * @param {string} plaintext
 * @param {string} passphrase
 */
export async function encryptWithPassphrase(plaintext, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await derivePassphraseKey(passphrase, salt);
  const { ciphertext, iv } = await encryptMessage(key, plaintext);
  return {
    encrypted: true,
    kdf: 'PBKDF2-SHA256',
    iterations: 100000,
    salt: bytesToBase64(salt),
    iv,
    ciphertext,
  };
}

/**
 * Decrypt a passphrase-protected backup object.
 * @param {{ salt: string, iv: string, ciphertext: string }} encryptedObj
 * @param {string} passphrase
 */
export async function decryptWithPassphrase(encryptedObj, passphrase) {
  const salt = base64ToBytes(encryptedObj.salt);
  const key = await derivePassphraseKey(passphrase, salt);
  return decryptMessage(key, encryptedObj.ciphertext, encryptedObj.iv);
}
