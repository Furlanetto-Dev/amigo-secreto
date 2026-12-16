import { describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import {
  decryptEnvelope,
  deriveClientSecrets,
  encryptForRecipient,
  generateRsaKeyPair,
  importRsaPublicKey,
  randomSaltHex,
  unwrapPrivateKeyPem,
  wrapPrivateKeyPem,
} from "@/shared/crypto";
import type { ShippingProfilePayload } from "@/shared/types";

describe("E2EE hybrid crypto (RSA-OAEP-256 + AES-256-GCM)", () => {
  test("encrypts shipping profile with recipient public key and decrypts only with recipient private key", async () => {
    const maria = await generateRsaKeyPair();
    const joao = await generateRsaKeyPair();

    const payload: ShippingProfilePayload = {
      cep: "05410001",
      rua: "Avenida dos Leones",
      numero: "4563",
      semNumero: false,
      complemento: "Apto 201",
      bairro: "Pinheiros",
      cidade: "São Paulo",
      uf: "SP",
      referencia: "Entre ruas, portão preto, não tem campainha.",
      nomeCompleto: "João da Silva",
      telefone: "11961234567",
      tamanhoRoupa: "G",
      tamanhoCalcado: "42",
      observacaoEnvio: "Deixar na portaria 24h.",
      updatedAt: "2026-12-16T18:00:00.000Z",
    };

    // João cifra o endereço dele usando a chave pública da Maria
    const envelope = await encryptForRecipient(payload, maria.publicKeyPem);
    expect(envelope.recipientFingerprint).toBe(maria.fingerprint);
    expect(envelope.ciphertext).not.toContain("Avenida");
    expect(envelope.ciphertext).not.toContain("João");

    // Nem João consegue descriptografar o que ele mesmo cifrou para a Maria
    await expect(decryptEnvelope(envelope, joao.privateKeyPem)).rejects.toThrow();

    // Apenas a Maria descriptografa com a chave privada dela
    const decrypted = await decryptEnvelope<ShippingProfilePayload>(envelope, maria.privateKeyPem);
    expect(decrypted).toEqual(payload);
  });

  test("wraps and unwraps managed private key using split password derivation", async () => {
    const pair = await generateRsaKeyPair();
    const authSalt = randomSaltHex();
    const wrapSalt = randomSaltHex();

    const secrets = await deriveClientSecrets("minha-senha-simples", authSalt, wrapSalt);
    const wrapped = await wrapPrivateKeyPem(pair.privateKeyPem, secrets.keyWrapKey);

    // Re-deriva com a mesma senha
    const loginSecrets = await deriveClientSecrets("minha-senha-simples", authSalt, wrapSalt);
    expect(loginSecrets.authVerifier).toBe(secrets.authVerifier);
    const unwrapped = await unwrapPrivateKeyPem(wrapped, loginSecrets.keyWrapKey);
    expect(unwrapped).toBe(pair.privateKeyPem);

    // Senha errada não destranca
    const wrongSecrets = await deriveClientSecrets("senha-errada", authSalt, wrapSalt);
    expect(wrongSecrets.authVerifier).not.toBe(secrets.authVerifier);
    await expect(unwrapPrivateKeyPem(wrapped, wrongSecrets.keyWrapKey)).rejects.toThrow();
  });

  test("supports BYOK keys generated via OpenSSL/Node crypto and offline decryption", async () => {
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });

    const validated = await importRsaPublicKey(publicKey);
    expect(validated.fingerprint).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/);

    const envelope = await encryptForRecipient({ rua: "Rua BYOK", numero: "99" }, publicKey);

    // Descriptografia via Web Crypto (no navegador colando a chave)
    const viaWebCrypto = await decryptEnvelope<{ rua: string; numero: string }>(
      envelope,
      privateKey,
    );
    expect(viaWebCrypto).toEqual({ rua: "Rua BYOK", numero: "99" });

    // Descriptografia offline via node:crypto (mesma lógica do snippet exibido ao usuário BYOK)
    const aesKey = crypto.privateDecrypt(
      {
        key: privateKey,
        padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: "sha256",
      },
      Buffer.from(envelope.encryptedKey, "base64"),
    );
    const ct = Buffer.from(envelope.ciphertext, "base64");
    const tag = ct.subarray(ct.length - 16);
    const data = ct.subarray(0, ct.length - 16);
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      aesKey,
      Buffer.from(envelope.iv, "base64"),
    );
    decipher.setAuthTag(tag);
    const parsed = JSON.parse(
      Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"),
    );
    expect(parsed).toEqual({ rua: "Rua BYOK", numero: "99" });
  });
});
