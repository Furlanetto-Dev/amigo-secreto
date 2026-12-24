import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { createApp } from "@/server/app";
import { sha256Hex } from "@/server/auth";
import type { AppConfig } from "@/server/config";
import { createDbClient } from "@/server/db/client";
import { runMigrations } from "@/server/db/migrate";
import {
  chatMessages,
  draws,
  eventState,
  passwordResetTokens,
  pitacoEntries,
  pitacoPayments,
  sessions,
  users,
} from "@/server/db/schema";
import type { LivePixClient } from "@/server/livepix";
import {
  decryptEnvelope,
  deriveClientSecrets,
  encryptForRecipient,
  generateRsaKeyPair,
  randomSaltHex,
  unwrapPrivateKeyPem,
  wrapPrivateKeyPem,
} from "@/shared/crypto";
import type {
  ChatMessageDto,
  MeResponse,
  PitacoStateResponse,
  ShippingProfilePayload,
} from "@/shared/types";

const TEST_DB_URL = process.env.TEST_DATABASE_URL;

function extractCookies(res: Response, jar: Map<string, string>) {
  const setCookies = res.headers.getSetCookie();
  for (const header of setCookies) {
    const first = header.split(";")[0];
    if (!first) continue;
    const eqIdx = first.indexOf("=");
    if (eqIdx === -1) continue;
    const name = first.slice(0, eqIdx).trim();
    const val = first.slice(eqIdx + 1).trim();
    if (val === "") {
      jar.delete(name);
    } else {
      jar.set(name, val);
    }
  }
}

function cookieHeader(jar: Map<string, string>): string {
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

async function reqJson(
  app: ReturnType<typeof createApp>,
  jar: Map<string, string>,
  method: string,
  path: string,
  body?: unknown,
) {
  const headers = new Headers();
  const ck = cookieHeader(jar);
  if (ck) headers.set("Cookie", ck);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const res = await app.request(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  extractCookies(res, jar);
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

describe.skipIf(!TEST_DB_URL)("Full Postgres API E2E flow", () => {
  const SITE_PASS = "super-long-group-passphrase-2026-hype-secreto";
  const ADMIN_PASS = "admin-pass-2026";
  let client: ReturnType<typeof createDbClient>;
  let app: ReturnType<typeof createApp>;

  const paidRefs = new Map<string, { id: string; reference: string; amount: number }>();

  beforeAll(async () => {
    await runMigrations(TEST_DB_URL!);
    client = createDbClient(TEST_DB_URL!);
    const config: AppConfig = {
      port: 8812,
      nodeEnv: "test",
      databaseUrl: TEST_DB_URL!,
      sitePasswordHash: sha256Hex(SITE_PASS),
      adminPasswordHash: sha256Hex(ADMIN_PASS),
      cookieSecure: false,
      livepixClientId: "lp-client-1",
      livepixWebhookSecret: "lp-wh-secret",
      pitacoEntryFeeCents: 2000,
    };
    const mockLivePix: LivePixClient = {
      async getAccount() {
        return { username: "devfurlaneto", displayName: "devfurlaneto" };
      },
      async createPayment({ amountCents }) {
        const ref = `ref-${crypto.randomUUID().slice(0, 8)}`;
        paidRefs.set(ref, { id: `pay-${ref}`, reference: ref, amount: amountCents });
        return { reference: ref, redirectUrl: `https://checkout.livepix.gg/${ref}` };
      },
      async getPayment(paymentId) {
        for (const item of paidRefs.values()) {
          if (item.id === paymentId) {
            return { ...item, proof: "E2EPROOF", currency: "BRL" };
          }
        }
        return null;
      },
      async findPaymentByReference(reference) {
        const item = paidRefs.get(reference);
        return item ? { ...item, proof: "E2EPROOF", currency: "BRL" } : null;
      },
      async getMessage(messageId) {
        if (messageId === "msg-pedro-1") {
          return {
            id: "msg-pedro-1",
            proof: "E2EMSG",
            reference: "ref-msg-1",
            username: "  pedro ",
            message: "pitaco",
            amount: 2000,
            fee: 0,
            coverFees: false,
            currency: "BRL",
            createdAt: new Date().toISOString(),
          };
        }
        return null;
      },
      async listMessages() {
        return [];
      },
      async ensureWebhook(url) {
        return { id: "wh-e2e-1", url, created: true };
      },
    };
    app = createApp({
      db: client.db,
      config,
      anonymizeMessage: async (message) => ({
        original: message.trim(),
        rewritten: "Você prefere cor escura ou clara?",
        riskLevel: "medium",
        warnings: ["Gírias removidas."],
      }),
      livepixClient: mockLivePix,
    });

    await client.db.delete(chatMessages);
    await client.db.delete(pitacoPayments);
    await client.db.delete(pitacoEntries);
    await client.db.delete(draws);
    await client.db.delete(passwordResetTokens);
    await client.db.delete(sessions);
    await client.db.delete(users);
    await client.db
      .insert(eventState)
      .values({ id: 1, phase: "open", drawnAt: null })
      .onConflictDoUpdate({
        target: eventState.id,
        set: { phase: "open", drawnAt: null },
      });
  });

  afterAll(async () => {
    await client.db.delete(chatMessages);
    await client.db.delete(draws);
    await client.db.delete(passwordResetTokens);
    await client.db.delete(sessions);
    await client.db.delete(users);
    await client.sqlClient.end({ timeout: 5 });
  });

  test("complete lifecycle: gate -> managed + BYOK register -> admin draw -> E2EE shipping -> anonymous chat -> reset", async () => {
    // 1. Health
    const health = await reqJson(app, new Map(), "GET", "/api/health");
    expect(health.status).toBe(200);
    expect(health.data.ok).toBe(true);

    // 2. Gate blocks unauthenticated access
    const mariaJar = new Map<string, string>();
    const joaoJar = new Map<string, string>();
    const pedroJar = new Map<string, string>();
    const adminJar = new Map<string, string>();

    const badGate = await reqJson(app, mariaJar, "POST", "/api/gate/unlock", {
      password: "wrong",
    });
    expect(badGate.status).toBe(401);

    for (const jar of [mariaJar, joaoJar, pedroJar]) {
      const okGate = await reqJson(app, jar, "POST", "/api/gate/unlock", {
        password: SITE_PASS,
      });
      expect(okGate.status).toBe(200);
    }

    // 3. Register Maria (managed), Joao (managed), Pedro (BYOK via node:crypto)
    async function registerManaged(jar: Map<string, string>, username: string, pass: string) {
      const authSalt = randomSaltHex();
      const keyWrapSalt = randomSaltHex();
      const secrets = await deriveClientSecrets(pass, authSalt, keyWrapSalt);
      const pair = await generateRsaKeyPair();
      const wrapped = await wrapPrivateKeyPem(pair.privateKeyPem, secrets.keyWrapKey);
      const res = await reqJson(app, jar, "POST", "/api/auth/register", {
        username,
        authVerifier: secrets.authVerifier,
        authSalt,
        keyWrapSalt,
        keyMode: "managed",
        publicKeyPem: pair.publicKeyPem,
        encryptedPrivateKey: wrapped,
      });
      expect(res.status).toBe(201);
      return { pass, pair, secrets };
    }

    const maria = await registerManaged(mariaJar, "Maria", "senha-maria");
    const joao = await registerManaged(joaoJar, "Joao", "senha-joao");

    const pedroKeys = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const pedroAuthSalt = randomSaltHex();
    const pedroWrapSalt = randomSaltHex();
    const pedroSecrets = await deriveClientSecrets("senha-pedro", pedroAuthSalt, pedroWrapSalt);
    const pedroReg = await reqJson(app, pedroJar, "POST", "/api/auth/register", {
      username: "Pedro",
      authVerifier: pedroSecrets.authVerifier,
      authSalt: pedroAuthSalt,
      keyWrapSalt: pedroWrapSalt,
      keyMode: "byok",
      publicKeyPem: pedroKeys.publicKey,
      encryptedPrivateKey: null,
    });
    expect(pedroReg.status).toBe(201);

    // 3b. Maria salva rascunho de endereco ANTES do sorteio cifrado com a PROPRIA chave publica dela
    const mariaDraftPayload: ShippingProfilePayload = {
      cep: "05410001",
      rua: "Rua Rascunho Maria",
      numero: "42",
      semNumero: false,
      complemento: "Casa",
      bairro: "Pinheiros",
      cidade: "São Paulo",
      uf: "SP",
      referencia: "Portão verde",
      nomeCompleto: "Maria Sobrenome",
      tamanhoRoupa: "M",
      tamanhoCalcado: "38",
      observacaoEnvio: "Rascunho pré-sorteio",
      updatedAt: new Date().toISOString(),
    };
    const mariaDraftEnv = await encryptForRecipient(mariaDraftPayload, maria.pair.publicKeyPem);
    const saveDraftRes = await reqJson(app, mariaJar, "PUT", "/api/profile/draft", mariaDraftEnv);
    expect(saveDraftRes.status).toBe(200);

    // 4. Admin login + overview (no spoilers!) + draw
    const adminLogin = await reqJson(app, adminJar, "POST", "/api/admin/login", {
      password: ADMIN_PASS,
    });
    expect(adminLogin.status).toBe(200);

    const overviewBefore = await reqJson(app, adminJar, "GET", "/api/admin/overview");
    expect(overviewBefore.status).toBe(200);
    expect(overviewBefore.data.phase).toBe("open");
    expect(overviewBefore.data.participants.length).toBe(3);

    // Admin configura timer do sorteio e timer da revelacao
    const futureDrawIso = "2026-12-20T20:30:00.000Z";
    const futureRevealIso = "2026-12-25T21:00:00.000Z";
    const setTimer = await reqJson(app, adminJar, "PUT", "/api/admin/countdown", {
      countdownAt: futureDrawIso,
      revealAt: futureRevealIso,
    });
    expect(setTimer.status).toBe(200);
    expect(setTimer.data.countdownAt).toBe(futureDrawIso);
    expect(setTimer.data.revealAt).toBe(futureRevealIso);

    const statusWithTimer = await reqJson(app, mariaJar, "GET", "/api/status");
    expect(statusWithTimer.data.countdownAt).toBe(futureDrawIso);
    expect(statusWithTimer.data.revealAt).toBe(futureRevealIso);

    const drawRes = await reqJson(app, adminJar, "POST", "/api/admin/draw");
    expect(drawRes.status).toBe(200);
    expect(drawRes.data.count).toBe(3);
    expect(drawRes.data.pairs).toBeUndefined();

    // Registration now blocked
    const lateReg = await reqJson(app, mariaJar, "POST", "/api/auth/register", {
      username: "Atrasado",
      authVerifier: "x".repeat(44),
      authSalt: randomSaltHex(),
      keyWrapSalt: randomSaltHex(),
      keyMode: "byok",
      publicKeyPem: pedroKeys.publicKey,
      encryptedPrivateKey: null,
    });
    expect(lateReg.status).toBe(409);

    // 5. Each participant fetches /api/me and encrypts shipping profile for their anonymous secret santa
    const sessionsByUser = [
      { name: "Maria", jar: mariaJar, privPem: maria.pair.privateKeyPem, pass: maria.pass },
      { name: "Joao", jar: joaoJar, privPem: joao.pair.privateKeyPem, pass: joao.pass },
      { name: "Pedro", jar: pedroJar, privPem: pedroKeys.privateKey, pass: "senha-pedro" },
    ];

    const meMap = new Map<string, MeResponse>();
    for (const u of sessionsByUser) {
      const meRes = await reqJson(app, u.jar, "GET", "/api/me");
      expect(meRes.status).toBe(200);
      const meData = meRes.data as MeResponse;
      expect(meData.phase).toBe("drawn");
      expect(meData.target).not.toBeNull();
      expect(meData.target!.username).not.toBe(u.name);
      expect(meData.secretSantaPublicKeyPem).toContain("-----BEGIN PUBLIC KEY-----");
      // Garante que a API NUNCA expõe publicKeyFingerprint/publicKeyPem de outros participantes
      for (const participant of meData.participants) {
        expect("publicKeyFingerprint" in participant).toBe(false);
        expect("publicKeyPem" in participant).toBe(false);
      }
      expect("publicKeyFingerprint" in meData.target!).toBe(false);
      meMap.set(u.name, meData);

      const shipping: ShippingProfilePayload = {
        cep: "05410001",
        rua: `Rua de ${u.name}`,
        numero: "100",
        semNumero: false,
        complemento: "Apto 12",
        bairro: "Pinheiros",
        cidade: "São Paulo",
        uf: "SP",
        referencia: "Portão cinza",
        nomeCompleto: `${u.name} Sobrenome`,
        tamanhoRoupa: "G",
        tamanhoCalcado: "41",
        observacaoEnvio: `Entrega para ${u.name}`,
        updatedAt: new Date().toISOString(),
      };

      const env = await encryptForRecipient(shipping, meData.secretSantaPublicKeyPem!);
      const saveRes = await reqJson(app, u.jar, "PUT", "/api/profile/encrypted", env);
      expect(saveRes.status).toBe(200);
    }

    // 6. Each participant decrypts their drawn target's shipping profile!
    for (const u of sessionsByUser) {
      const meRes = await reqJson(app, u.jar, "GET", "/api/me");
      const meData = meRes.data as MeResponse;
      expect(meData.target?.encryptedProfile).not.toBeNull();

      let privKeyPem = u.privPem;
      if (meData.user.keyMode === "managed") {
        const rederived = await deriveClientSecrets(u.pass, "unused", meData.user.keyWrapSalt);
        privKeyPem = await unwrapPrivateKeyPem(
          meData.user.encryptedPrivateKey!,
          rederived.keyWrapKey,
        );
      }

      const decrypted = await decryptEnvelope<ShippingProfilePayload>(
        meData.target!.encryptedProfile!,
        privKeyPem,
      );
      expect(decrypted.rua).toBe(`Rua de ${meData.target!.username}`);
      expect(decrypted.tamanhoRoupa).toBe("G");
      expect(decrypted.tamanhoCalcado).toBe("41");
    }

    // 7. Anonymous chat roundtrip between Maria (giver) and whoever Maria drew (receiver)
    const mariaMe = meMap.get("Maria")!;
    const targetName = mariaMe.target!.username;
    const targetSession = sessionsByUser.find((u) => u.name === targetName)!;

    const mariaTargetBefore = await reqJson(app, mariaJar, "GET", "/api/chat/target");
    expect(mariaTargetBefore.status).toBe(200);
    expect(mariaTargetBefore.data.anonymizerEnabled).toBe(true);

    const anonymizeRes = await reqJson(app, mariaJar, "POST", "/api/chat/target/anonymize", {
      body: "eai mano kkk prefere cor escura ou clara??",
    });
    expect(anonymizeRes.status).toBe(200);
    expect(anonymizeRes.data.rewritten).toBe("Você prefere cor escura ou clara?");
    expect(anonymizeRes.data.riskLevel).toBe("medium");

    const sentByMaria = await reqJson(app, mariaJar, "POST", "/api/chat/target", {
      body: "Oi! Prefere cor escura ou clara?",
    });
    expect(sentByMaria.status).toBe(201);

    const targetReadsSanta = await reqJson(app, targetSession.jar, "GET", "/api/chat/santa");
    expect(targetReadsSanta.status).toBe(200);
    expect(targetReadsSanta.data.anonymizerEnabled).toBe(false);
    const msgs = targetReadsSanta.data.messages as ChatMessageDto[];
    expect(msgs.length).toBe(1);
    expect(msgs[0]?.body).toBe("Oi! Prefere cor escura ou clara?");
    expect(msgs[0]?.isMine).toBe(false);

    const targetReplies = await reqJson(app, targetSession.jar, "POST", "/api/chat/santa", {
      body: "Escura, valeu!",
    });
    expect(targetReplies.status).toBe(201);

    const mariaReadsTarget = await reqJson(app, mariaJar, "GET", "/api/chat/target");
    expect((mariaReadsTarget.data.messages as ChatMessageDto[]).length).toBe(2);
    expect((mariaReadsTarget.data.messages as ChatMessageDto[])[1]?.body).toBe("Escura, valeu!");

    // 7b. Public gift status update on home page (no spoilers)
    const mariaStatusRes = await reqJson(app, mariaJar, "PUT", "/api/me/status", {
      giftSentStatus: "sent",
      giftReceived: true,
    });
    expect(mariaStatusRes.status).toBe(200);
    expect(mariaStatusRes.data.giftSentStatus).toBe("sent");
    expect(mariaStatusRes.data.giftReceived).toBe(true);

    const joaoSeesWall = await reqJson(app, joaoJar, "GET", "/api/me");
    const mariaOnWall = (joaoSeesWall.data as MeResponse).participants.find(
      (p) => p.username === "Maria",
    );
    expect(mariaOnWall?.giftSentStatus).toBe("sent");
    expect(mariaOnWall?.giftReceived).toBe(true);

    // 7c. Admin password reset link preserves draw & chat, rotates keys, and is single-use
    const resetLinkRes = await reqJson(
      app,
      adminJar,
      "POST",
      `/api/admin/participants/${mariaMe.user.id}/reset-link`,
    );
    expect(resetLinkRes.status).toBe(201);
    expect(resetLinkRes.data.username).toBe("Maria");
    const resetToken = resetLinkRes.data.token as string;

    const resetInfoRes = await reqJson(app, new Map(), "GET", `/api/auth/reset-password/${resetToken}`);
    expect(resetInfoRes.status).toBe(200);
    expect(resetInfoRes.data.username).toBe("Maria");
    expect(resetInfoRes.data.phase).toBe("drawn");

    const newAuthSalt = randomSaltHex();
    const newKeyWrapSalt = randomSaltHex();
    const newSecrets = await deriveClientSecrets("nova-senha-maria", newAuthSalt, newKeyWrapSalt);
    const newKeys = await generateRsaKeyPair();
    const newEncryptedPriv = await wrapPrivateKeyPem(newKeys.privateKeyPem, newSecrets.keyWrapKey);

    const freshMariaJar = new Map<string, string>();
    const resetCompleteRes = await reqJson(app, freshMariaJar, "POST", "/api/auth/reset-password", {
      token: resetToken,
      authVerifier: newSecrets.authVerifier,
      authSalt: newAuthSalt,
      keyWrapSalt: newKeyWrapSalt,
      keyMode: "managed",
      publicKeyPem: newKeys.publicKeyPem,
      encryptedPrivateKey: newEncryptedPriv,
    });
    expect(resetCompleteRes.status).toBe(200);

    // Token cannot be reused
    const reuseRes = await reqJson(app, new Map(), "GET", `/api/auth/reset-password/${resetToken}`);
    expect(reuseRes.status).toBe(404);

    // Maria is logged in, still paired with the exact same target and chat history
    const mariaAfterReset = await reqJson(app, freshMariaJar, "GET", "/api/me");
    expect(mariaAfterReset.status).toBe(200);
    expect((mariaAfterReset.data as MeResponse).target?.username).toBe(targetName);
    const mariaChatAfterReset = await reqJson(app, freshMariaJar, "GET", "/api/chat/target");
    expect((mariaChatAfterReset.data.messages as ChatMessageDto[]).length).toBe(2);

    // Target automatically receives needsProfileReencrypt=true (without revealing who reset)
    const targetAfterMariaReset = await reqJson(app, targetSession.jar, "GET", "/api/me");
    expect(targetAfterMariaReset.status).toBe(200);
    const targetMeAfterReset = targetAfterMariaReset.data as MeResponse;
    expect(targetMeAfterReset.user.needsProfileReencrypt).toBe(true);
    expect(targetMeAfterReset.secretSantaPublicKeyPem).toContain("-----BEGIN PUBLIC KEY-----");

    // Once target re-encrypts with the updated secretSantaPublicKeyPem, flag clears and Maria can decrypt
    const resyncedEnv = await encryptForRecipient(
      {
        cep: "05410001",
        rua: `Rua de ${targetName}`,
        numero: "100",
        semNumero: false,
        complemento: "Apto 12",
        bairro: "Pinheiros",
        cidade: "São Paulo",
        uf: "SP",
        referencia: "Portão cinza",
        nomeCompleto: `${targetName} Sobrenome`,
        tamanhoRoupa: "G",
        tamanhoCalcado: "41",
        observacaoEnvio: `Entrega para ${targetName}`,
        updatedAt: new Date().toISOString(),
      },
      targetMeAfterReset.secretSantaPublicKeyPem!,
    );
    const resyncSave = await reqJson(app, targetSession.jar, "PUT", "/api/profile/encrypted", resyncedEnv);
    expect(resyncSave.status).toBe(200);

    const targetAfterResync = await reqJson(app, targetSession.jar, "GET", "/api/me");
    expect((targetAfterResync.data as MeResponse).user.needsProfileReencrypt).toBe(false);

    const mariaAfterResync = await reqJson(app, freshMariaJar, "GET", "/api/me");
    const decryptedWithNewKey = await decryptEnvelope<ShippingProfilePayload>(
      (mariaAfterResync.data as MeResponse).target!.encryptedProfile!,
      newKeys.privateKeyPem,
    );
    expect(decryptedWithNewKey.rua).toBe(`Rua de ${targetName}`);

    // 7d. Pitaco full E2E: LivePix checkout -> webhook verification -> save guesses -> admin lock -> reveal ranking
    const mariaPitacoBefore = await reqJson(app, freshMariaJar, "GET", "/api/pitaco");
    expect(mariaPitacoBefore.status).toBe(200);
    expect((mariaPitacoBefore.data as PitacoStateResponse).me.hasPaid).toBe(false);
    expect((mariaPitacoBefore.data as PitacoStateResponse).livepixPageUrl).toBe(
      "https://livepix.gg/devfurlaneto",
    );

    // LivePix message webhook matches Pedro by normalized username and unlocks automatically!
    const msgWh = await reqJson(app, new Map(), "POST", "/api/webhooks/livepix?secret=lp-wh-secret", {
      userId: "lp-owner",
      clientId: "lp-client-1",
      event: "new",
      resource: { id: "msg-pedro-1", reference: "ref-msg-1", type: "message" },
    });
    expect(msgWh.status).toBe(200);
    const pedroPitacoAfterMsg = await reqJson(app, pedroJar, "GET", "/api/pitaco");
    expect((pedroPitacoAfterMsg.data as PitacoStateResponse).me.hasPaid).toBe(true);

    const checkoutRes = await reqJson(app, freshMariaJar, "POST", "/api/pitaco/checkout");
    expect(checkoutRes.status).toBe(201);
    const payRef = checkoutRes.data.reference as string;

    // Webhook with invalid secret is rejected
    const badWh = await reqJson(app, new Map(), "POST", "/api/webhooks/livepix?secret=wrong", {
      userId: "lp-owner",
      clientId: "lp-client-1",
      event: "new",
      resource: { id: `pay-${payRef}`, reference: payRef, type: "payment" },
    });
    expect(badWh.status).toBe(401);

    // Valid webhook unlocks Maria in Pitaco
    const okWh = await reqJson(app, new Map(), "POST", "/api/webhooks/livepix?secret=lp-wh-secret", {
      userId: "lp-owner",
      clientId: "lp-client-1",
      event: "new",
      resource: { id: `pay-${payRef}`, reference: payRef, type: "payment" },
    });
    expect(okWh.status).toBe(200);

    // Admin grants manual access to Joao
    const joaoMe = meMap.get("Joao")!;
    const manualGrant = await reqJson(
      app,
      adminJar,
      "POST",
      `/api/admin/pitaco/participants/${joaoMe.user.id}/grant`,
    );
    expect(manualGrant.status).toBe(200);

    // Maria submits exact guesses for the remaining 2 pairs (derangement of 3 users -> unique remaining pairs!)
    const pedroMe = meMap.get("Pedro")!;
    const all3 = [
      { id: mariaMe.user.id, targetId: mariaMe.target!.id },
      { id: joaoMe.user.id, targetId: joaoMe.target!.id },
      { id: pedroMe.user.id, targetId: pedroMe.target!.id },
    ];
    const mariaGuesses: Record<string, string> = {};
    for (const item of all3) {
      if (item.id !== mariaMe.user.id) mariaGuesses[item.id] = item.targetId;
    }

    const saveGuessesRes = await reqJson(app, freshMariaJar, "PUT", "/api/pitaco/guesses", {
      guesses: mariaGuesses,
    });
    expect(saveGuessesRes.status).toBe(200);

    // Admin locks & reveals Pitaco
    const revealPitacoRes = await reqJson(app, adminJar, "POST", "/api/admin/pitaco/reveal", {
      revealed: true,
      confirm: "REVELAR",
    });
    expect(revealPitacoRes.status).toBe(200);

    // Edits are now blocked
    const blockedEdit = await reqJson(app, freshMariaJar, "PUT", "/api/pitaco/guesses", {
      guesses: mariaGuesses,
    });
    expect(blockedEdit.status).toBe(409);

    // Ranking shows Maria as winner with 2/2 hits and R$ 60 pot (3 paid: Pedro via message, Maria via payment, Joao manual)
    const revealedState = await reqJson(app, freshMariaJar, "GET", "/api/pitaco");
    expect(revealedState.status).toBe(200);
    const pData = revealedState.data as PitacoStateResponse;
    expect(pData.potCents).toBe(6000);
    expect(pData.reveal?.ranking[0]?.username).toBe("Maria");
    expect(pData.reveal?.ranking[0]?.correctCount).toBe(2);
    expect(pData.reveal?.ranking[0]?.isWinner).toBe(true);

    // 8. Admin reset reopens event while keeping participants
    const resetRes = await reqJson(app, adminJar, "POST", "/api/admin/reset", {
      confirm: "RESETAR",
    });
    expect(resetRes.status).toBe(200);
    const overviewAfter = await reqJson(app, adminJar, "GET", "/api/admin/overview");
    expect(overviewAfter.data.phase).toBe("open");
    expect(overviewAfter.data.participants.length).toBe(3);
    expect(overviewAfter.data.participants.every((p: { hasSubmittedProfile: boolean; giftSentStatus: string; giftReceived: boolean }) => !p.hasSubmittedProfile && p.giftSentStatus === "none" && !p.giftReceived)).toBe(true);
  });
});
