import type { UserProfileData } from '../types/models';

/**
 * Industry-standard Web Crypto API primitives (PBKDF2-SHA256 + AES-256-GCM).
 * Works natively in modern browsers, Android WebView (Capacitor HTTPS scheme),
 * and Node/Vitest without custom crypto implementations.
 */

/** Cost of deriving a key from a password, as recommended by OWASP for PBKDF2-HMAC-SHA256 */
export const DEFAULT_PBKDF2_ITERATIONS = 600_000;

/**
 * Cost of a username hash. Lower than for passwords, because looking up a user has to hash the
 * name once for every profile on the device, and the hash does not help to decrypt anything.
 */
export const USERNAME_HASH_ITERATIONS = 150_000;

const SALT_BYTE_LENGTH = 16;
const IV_BYTE_LENGTH = 12;

export class InvalidCredentialsError extends Error {
  constructor(message = 'Invalid username or password') {
    super(message);
    this.name = 'InvalidCredentialsError';
  }
}

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

function getCrypto(): Crypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API is unavailable in this environment.');
  }
  return globalThis.crypto;
}

// Large enough to be fast, small enough to stay below engine limits on argument counts
const BASE64_CHUNK_BYTES = 0x8000;

/**
 * Converts in chunks because appending every byte separately dominated the time needed to
 * save large profiles.
 */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK_BYTES) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK_BYTES)));
  }
  return btoa(chunks.join(''));
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateRandomBase64(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  getCrypto().getRandomValues(bytes);
  return bytesToBase64(bytes);
}

/**
 * Generates a cryptographically strong UUID for profiles, meals, and food portions.
 */
export function generateId(): string {
  const cryptoApi = getCrypto();
  if (typeof cryptoApi.randomUUID === 'function') {
    return cryptoApi.randomUUID();
  }
  // Fallback RFC4122 v4 formatting if randomUUID is missing in older WebViews
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Hashes a normalized username with a per-record random salt using PBKDF2-SHA256.
 * This allows us to look up a user record and detect duplicate usernames during
 * registration without ever storing usernames in plaintext.
 */
export async function hashUsername(
  username: string,
  saltBase64?: string,
  iterations = USERNAME_HASH_ITERATIONS,
): Promise<{ hash: string; salt: string }> {
  const cryptoApi = getCrypto();
  const salt = saltBase64 ?? generateRandomBase64(SALT_BYTE_LENGTH);
  const normalized = normalizeUsername(username);
  const encoder = new TextEncoder();

  const baseKey = await cryptoApi.subtle.importKey(
    'raw',
    encoder.encode(normalized),
    'PBKDF2',
    false,
    ['deriveBits'],
  );

  const derivedBits = await cryptoApi.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(salt) as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    256,
  );

  return {
    hash: bytesToBase64(new Uint8Array(derivedBits)),
    salt,
  };
}

/**
 * Derives an AES-256-GCM key from the user's password and per-profile salt.
 * Because AES-GCM is authenticated encryption, decrypting with the wrong password
 * automatically fails integrity verification without storing any separate password hash.
 *
 * `extractable` defaults to `false` (non-extractable CryptoKey on web, structured-cloned
 * directly into IndexedDB for "Remember me"). On Android native builds it can be set to
 * `true` solely so the raw AES key can be sealed inside hardware-backed Android Keystore
 * for biometric unlock.
 */
export async function deriveEncryptionKey(
  password: string,
  saltBase64: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS,
  extractable = false,
): Promise<CryptoKey> {
  const cryptoApi = getCrypto();
  const encoder = new TextEncoder();

  const passwordKey = await cryptoApi.subtle.importKey(
    'raw',
    encoder.encode(password),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return cryptoApi.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: base64ToBytes(saltBase64) as BufferSource,
      iterations,
      hash: 'SHA-256',
    },
    passwordKey,
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Exports an extractable AES-256-GCM key as base64 bytes for sealing into Android Keystore.
 */
export async function exportEncryptionKey(key: CryptoKey): Promise<string> {
  const cryptoApi = getCrypto();
  const raw = await cryptoApi.subtle.exportKey('raw', key);
  return bytesToBase64(new Uint8Array(raw));
}

/**
 * Imports raw base64 AES-256-GCM key bytes (decrypted from Android Keystore via BiometricPrompt).
 */
export async function importEncryptionKey(
  rawKeyBase64: string,
  extractable = false,
): Promise<CryptoKey> {
  const cryptoApi = getCrypto();
  return cryptoApi.subtle.importKey(
    'raw',
    base64ToBytes(rawKeyBase64) as BufferSource,
    { name: 'AES-GCM', length: 256 },
    extractable,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Encrypts the entire user profile (username, preferences, meal history) with a fresh
 * 96-bit random IV. A fresh IV on every write is mandatory for AES-GCM security.
 */
export async function encryptProfileData(
  data: UserProfileData,
  key: CryptoKey,
): Promise<{ iv: string; ciphertext: string }> {
  const cryptoApi = getCrypto();
  const ivBytes = new Uint8Array(IV_BYTE_LENGTH);
  cryptoApi.getRandomValues(ivBytes);

  const encoded = new TextEncoder().encode(JSON.stringify(data));
  const encryptedBuffer = await cryptoApi.subtle.encrypt(
    { name: 'AES-GCM', iv: ivBytes as BufferSource },
    key,
    encoded,
  );

  return {
    iv: bytesToBase64(ivBytes),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };
}

/**
 * Decrypts an AES-256-GCM encrypted profile payload.
 * Throws `InvalidCredentialsError` if the password-derived key does not match the auth tag.
 */
export async function decryptProfileData(
  ciphertextBase64: string,
  ivBase64: string,
  key: CryptoKey,
): Promise<UserProfileData> {
  const cryptoApi = getCrypto();
  try {
    const decryptedBuffer = await cryptoApi.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: base64ToBytes(ivBase64) as BufferSource,
      },
      key,
      base64ToBytes(ciphertextBase64) as BufferSource,
    );
    const json = new TextDecoder().decode(decryptedBuffer);
    return JSON.parse(json) as UserProfileData;
  } catch {
    throw new InvalidCredentialsError();
  }
}

export function createSalt(): string {
  return generateRandomBase64(SALT_BYTE_LENGTH);
}
