import type { EncryptedEnvelope, EncryptedPrivateKeyBlob } from "@/shared/types";

export const PBKDF2_ITERATIONS = 250_000;
export const RSA_MODULUS_LENGTH = 2048;

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64.replace(/\s+/g, ""));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function randomSaltHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function wrapPem(label: string, derBytes: Uint8Array): string {
  const b64 = bytesToBase64(derBytes);
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----`;
}

function unwrapPem(pem: string, expectedLabel: string): Uint8Array {
  const trimmed = pem.trim();
  const header = `-----BEGIN ${expectedLabel}-----`;
  const footer = `-----END ${expectedLabel}-----`;
  if (!trimmed.includes(header) || !trimmed.includes(footer)) {
    throw new Error(`Formato PEM inválido. Esperado bloco ${expectedLabel}.`);
  }
  const body = trimmed
    .slice(trimmed.indexOf(header) + header.length, trimmed.indexOf(footer))
    .replace(/\s+/g, "");
  return base64ToBytes(body);
}

export async function publicKeyFingerprintFromDer(spkiDer: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", toArrayBuffer(spkiDer)));
  const hex = bytesToHex(hash.slice(0, 8)).toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}`;
}

export async function importRsaPublicKey(publicKeyPem: string): Promise<{
  key: CryptoKey;
  normalizedPem: string;
  fingerprint: string;
}> {
  const der = unwrapPem(publicKeyPem, "PUBLIC KEY");
  const key = await crypto.subtle.importKey(
    "spki",
    toArrayBuffer(der),
    { name: "RSA-OAEP", hash: "SHA-256" },
    true,
    ["encrypt"],
  );
  const alg = key.algorithm as RsaHashedKeyAlgorithm;
  if (alg.modulusLength < 2048) {
    throw new Error("A chave RSA deve ter no mínimo 2048 bits.");
  }
  const normalizedDer = new Uint8Array(await crypto.subtle.exportKey("spki", key));
  return {
    key,
    normalizedPem: wrapPem("PUBLIC KEY", normalizedDer),
    fingerprint: await publicKeyFingerprintFromDer(normalizedDer),
  };
}

export async function importRsaPrivateKey(privateKeyPem: string): Promise<CryptoKey> {
  const der = unwrapPem(privateKeyPem, "PRIVATE KEY");
  return crypto.subtle.importKey(
    "pkcs8",
    toArrayBuffer(der),
    { name: "RSA-OAEP", hash: "SHA-256" },
    false,
    ["decrypt"],
  );
}

export async function generateRsaKeyPair(): Promise<{
  publicKeyPem: string;
  privateKeyPem: string;
  fingerprint: string;
}> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: RSA_MODULUS_LENGTH,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["encrypt", "decrypt"],
  );

  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));

  return {
    publicKeyPem: wrapPem("PUBLIC KEY", spki),
    privateKeyPem: wrapPem("PRIVATE KEY", pkcs8),
    fingerprint: await publicKeyFingerprintFromDer(spki),
  };
}

/**
 * Deriva dois segredos independentes a partir da senha de login no navegador:
 * - authVerifier: enviado ao servidor para autenticação (nunca deriva keyWrapKey)
 * - keyWrapKey: mantida apenas no navegador para cifrar/decifrar a chave privada
 */
export async function deriveClientSecrets(
  password: string,
  authSaltHex: string,
  keyWrapSaltHex: string,
): Promise<{ authVerifier: string; keyWrapKey: CryptoKey }> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits", "deriveKey"],
  );

  const authBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: enc.encode(`hype-secreto:auth:v1:${authSaltHex}`),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    256,
  );

  const keyWrapKey = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: enc.encode(`hype-secreto:wrap:v1:${keyWrapSaltHex}`),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );

  return {
    authVerifier: bytesToBase64(new Uint8Array(authBits)),
    keyWrapKey,
  };
}

export async function exportKeyWrapKeyBase64(key: CryptoKey): Promise<string> {
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", key));
  return bytesToBase64(raw);
}

export async function importKeyWrapKeyBase64(b64: string): Promise<CryptoKey> {
  const raw = base64ToBytes(b64);
  return crypto.subtle.importKey(
    "raw",
    toArrayBuffer(raw),
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
}

export async function wrapPrivateKeyPem(
  privateKeyPem: string,
  keyWrapKey: CryptoKey,
): Promise<EncryptedPrivateKeyBlob> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(privateKeyPem);
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv) },
      keyWrapKey,
      toArrayBuffer(plaintext),
    ),
  );
  return {
    v: 1,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(encrypted),
  };
}

export async function unwrapPrivateKeyPem(
  blob: EncryptedPrivateKeyBlob,
  keyWrapKey: CryptoKey,
): Promise<string> {
  const iv = base64ToBytes(blob.iv);
  const ciphertext = base64ToBytes(blob.ciphertext);
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    keyWrapKey,
    toArrayBuffer(ciphertext),
  );
  return new TextDecoder().decode(decrypted);
}

export async function encryptForRecipient<T>(
  payload: T,
  recipientPublicKeyPem: string,
): Promise<EncryptedEnvelope> {
  const { key: rsaPublicKey, fingerprint } = await importRsaPublicKey(recipientPublicKeyPem);

  const aesKey = await crypto.subtle.generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);

  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(encoded),
    ),
  );

  const rawAesKey = new Uint8Array(await crypto.subtle.exportKey("raw", aesKey));
  const encryptedKey = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "RSA-OAEP" },
      rsaPublicKey,
      toArrayBuffer(rawAesKey),
    ),
  );

  return {
    v: 1,
    alg: "RSA-OAEP-256+AES-256-GCM",
    recipientFingerprint: fingerprint,
    encryptedKey: bytesToBase64(encryptedKey),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(ciphertext),
  };
}

export async function decryptEnvelope<T>(
  envelope: EncryptedEnvelope,
  privateKeyPem: string,
): Promise<T> {
  const rsaPrivateKey = await importRsaPrivateKey(privateKeyPem);
  const encryptedKeyBytes = base64ToBytes(envelope.encryptedKey);
  const rawAesKey = await crypto.subtle.decrypt(
    { name: "RSA-OAEP" },
    rsaPrivateKey,
    toArrayBuffer(encryptedKeyBytes),
  );

  const aesKey = await crypto.subtle.importKey(
    "raw",
    rawAesKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );

  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  const plaintext = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(ciphertext),
  );

  return JSON.parse(new TextDecoder().decode(plaintext)) as T;
}

export function buildOfflineDecryptSnippet(envelope: EncryptedEnvelope): string {
  const json = JSON.stringify(envelope);
  return [
    "# Salve sua chave privada em ./privada.pem e rode com Bun ou Node 20+:",
    `node -e '`,
    `const fs = require("node:fs");`,
    `const crypto = require("node:crypto");`,
    `const env = ${json};`,
    `const priv = fs.readFileSync("./privada.pem", "utf8");`,
    `const aesKey = crypto.privateDecrypt({ key: priv, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(env.encryptedKey, "base64"));`,
    `const ct = Buffer.from(env.ciphertext, "base64");`,
    `const tag = ct.subarray(ct.length - 16);`,
    `const data = ct.subarray(0, ct.length - 16);`,
    `const dec = crypto.createDecipheriv("aes-256-gcm", aesKey, Buffer.from(env.iv, "base64"));`,
    `dec.setAuthTag(tag);`,
    `console.log(JSON.parse(Buffer.concat([dec.update(data), dec.final()]).toString("utf8")));`,
    `'`,
  ].join("\n");
}
