import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { and, asc, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { Hono, type Context } from "hono";
import {
  AnonymizerError,
  createGeminiAnonymizer,
  createUserRateLimiter,
  type AnonymizeMessageFn,
} from "@/server/anonymizer";
import {
  createLivePixClient,
  LivePixError,
  type LivePixClient,
  type LivePixMessage,
} from "@/server/livepix";
import {
  ADMIN_COOKIE,
  clearAuthCookie,
  createSessionToken,
  deterministicDummySalts,
  findValidSession,
  GATE_COOKIE,
  readAuthCookie,
  revokeSessionToken,
  setAuthCookie,
  sha256Hex,
  USER_COOKIE,
  verifyPasswordAgainstSha256,
} from "@/server/auth";
import type { AppConfig } from "@/server/config";
import type { AppDb } from "@/server/db/client";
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
import { importRsaPublicKey } from "@/shared/crypto";
import { generateDerangement } from "@/shared/draw";
import {
  areGuessesEqual,
  matchLivePixMessageToUser,
  scorePitacoRanking,
  validatePitacoGuesses,
} from "@/shared/pitaco";
import {
  adminCountdownSchema,
  adminLoginSchema,
  adminPitacoLockSchema,
  adminPitacoPotSchema,
  adminPitacoRevealSchema,
  chatMessageBodySchema,
  encryptedEnvelopeSchema,
  gateUnlockSchema,
  giftStatusBodySchema,
  livepixWebhookBodySchema,
  loginBodySchema,
  loginChallengeSchema,
  passwordResetCompleteSchema,
  pitacoGuessesBodySchema,
  registerBodySchema,
} from "@/shared/schemas";
import type {
  AdminPitacoOverview,
  BuildMeta,
  ChatChannel,
  ChatMessageDto,
  MeResponse,
  PitacoStateResponse,
  PublicParticipant,
} from "@/shared/types";

const GATE_TTL = 60 * 60 * 24 * 30; // 30 dias
const USER_TTL = 60 * 60 * 24 * 14; // 14 dias
const ADMIN_TTL = 60 * 60 * 12; // 12 horas
const RESET_TOKEN_TTL = 60 * 60 * 24; // 24 horas

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".json": "application/json; charset=utf-8",
};

function readBuildMeta(): BuildMeta {
  const path = resolve(process.cwd(), "dist/build-meta.json");
  if (!existsSync(path)) {
    return { commit: null, builtAt: null };
  }
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<BuildMeta>;
    return {
      commit: typeof parsed.commit === "string" ? parsed.commit : null,
      builtAt: typeof parsed.builtAt === "string" ? parsed.builtAt : null,
    };
  } catch {
    return { commit: null, builtAt: null };
  }
}

async function getEventStateRow(db: AppDb) {
  const [row] = await db.select().from(eventState).where(eq(eventState.id, 1)).limit(1);
  if (row) return row;
  const [created] = await db
    .insert(eventState)
    .values({ id: 1, phase: "open" })
    .onConflictDoNothing({ target: eventState.id })
    .returning();
  if (created) return created;
  const [fallback] = await db.select().from(eventState).where(eq(eventState.id, 1)).limit(1);
  return fallback!;
}

async function listPublicParticipants(db: AppDb): Promise<PublicParticipant[]> {
  const rows = await db
    .select({
      id: users.id,
      username: users.username,
      keyMode: users.keyMode,
      draftEncryptedProfile: users.draftEncryptedProfile,
      encryptedProfile: users.encryptedProfile,
      giftSentStatus: users.giftSentStatus,
      giftReceived: users.giftReceived,
      createdAt: users.createdAt,
    })
    .from(users)
    .orderBy(asc(users.createdAt));

  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    keyMode: r.keyMode,
    hasDraftProfile: r.draftEncryptedProfile !== null,
    hasSubmittedProfile: r.encryptedProfile !== null,
    giftSentStatus: r.giftSentStatus,
    giftReceived: r.giftReceived,
    createdAt: r.createdAt.toISOString(),
  }));
}

export function createApp(deps: {
  db: AppDb;
  config: AppConfig;
  webDistDir?: string;
  anonymizeMessage?: AnonymizeMessageFn;
  livepixClient?: LivePixClient;
}) {
  const { db, config } = deps;
  const webDistDir = deps.webDistDir ?? resolve(process.cwd(), "dist/web");
  const buildMeta = readBuildMeta();
  const anonymizeMessage: AnonymizeMessageFn | null =
    deps.anonymizeMessage ??
    (config.geminiApiKey
      ? createGeminiAnonymizer({
          apiKey: config.geminiApiKey,
          model: config.geminiModel,
        })
      : null);
  const livepixClient: LivePixClient | null =
    deps.livepixClient ??
    (config.livepixClientId && config.livepixClientSecret
      ? createLivePixClient({
          clientId: config.livepixClientId,
          clientSecret: config.livepixClientSecret,
        })
      : null);
  const anonymizeRateLimiter = createUserRateLimiter({
    maxRequests: 20,
    windowMs: 60_000,
  });

  function resolvePublicBaseUrl(c: Context): string {
    if (config.publicBaseUrl) return config.publicBaseUrl;
    const origin = c.req.header("origin")?.trim();
    if (origin && /^https?:\/\//i.test(origin)) return origin.replace(/\/+$/, "");
    const proto = c.req.header("x-forwarded-proto") || "http";
    const host = c.req.header("x-forwarded-host") || c.req.header("host") || `localhost:${config.port}`;
    return `${proto}://${host}`;
  }

  async function resolveLivePixPageUrl(): Promise<string | null> {
    if (config.livepixPageUrl) return config.livepixPageUrl;
    if (!livepixClient) return null;
    try {
      const account = await livepixClient.getAccount();
      return `https://livepix.gg/${encodeURIComponent(account.username)}`;
    } catch {
      return null;
    }
  }

  function isLivePixMessageEligible(
    msg: LivePixMessage,
    state: typeof eventState.$inferSelect,
  ): boolean {
    if (msg.currency.toUpperCase() !== "BRL") return false;
    if (msg.amount < config.pitacoEntryFeeCents) return false;
    if (msg.createdAt) {
      const msgTime = Date.parse(msg.createdAt);
      if (Number.isFinite(msgTime)) {
        const minTime = state.drawnAt
          ? state.drawnAt.getTime() - 5 * 60_000
          : Date.now() - 48 * 60 * 60_000;
        if (msgTime < minTime) return false;
      }
    }
    return true;
  }

  async function tryGrantUserFromLivePixMessage(params: {
    msg: LivePixMessage;
    state: typeof eventState.$inferSelect;
    candidates: Array<{ id: string; username: string }>;
  }): Promise<{ grantedUserId: string | null }> {
    if (!isLivePixMessageEligible(params.msg, params.state)) {
      return { grantedUserId: null };
    }

    const matched = matchLivePixMessageToUser(
      { username: params.msg.username, message: params.msg.message },
      params.candidates,
    );
    if (!matched) {
      return { grantedUserId: null };
    }

    // Evita reutilizar a mesma transação do LivePix em duas contas diferentes ou reativar Pix revogado
    const [alreadyUsed] = await db
      .select({ userId: pitacoEntries.userId })
      .from(pitacoEntries)
      .where(eq(pitacoEntries.livepixPaymentId, params.msg.id))
      .limit(1);
    if (alreadyUsed) {
      return { grantedUserId: alreadyUsed.userId === matched.id ? matched.id : null };
    }
    const [alreadyConsumedPayment] = await db
      .select({ id: pitacoPayments.id })
      .from(pitacoPayments)
      .where(eq(pitacoPayments.livepixPaymentId, params.msg.id))
      .limit(1);
    if (alreadyConsumedPayment) {
      return { grantedUserId: null };
    }

    const now = new Date();
    await db
      .insert(pitacoEntries)
      .values({
        userId: matched.id,
        paidAt: now,
        paymentSource: "livepix",
        paymentAmountCents: config.pitacoEntryFeeCents,
        livepixPaymentId: params.msg.id,
        livepixReference: params.msg.reference || null,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: pitacoEntries.userId });

    return { grantedUserId: matched.id };
  }

  async function markLivePixPaymentPaid(params: {
    paymentRow: typeof pitacoPayments.$inferSelect;
    livepixPaymentId: string;
    livepixProof: string;
    amountCents: number;
  }) {
    const now = new Date();
    await db.transaction(async (tx) => {
      await tx
        .update(pitacoPayments)
        .set({
          status: "paid",
          livepixPaymentId: params.livepixPaymentId,
          livepixProof: params.livepixProof || null,
          paidAt: now,
        })
        .where(eq(pitacoPayments.id, params.paymentRow.id));

      await tx
        .insert(pitacoEntries)
        .values({
          userId: params.paymentRow.userId,
          paidAt: now,
          paymentSource: "livepix",
          paymentAmountCents: params.amountCents,
          livepixPaymentId: params.livepixPaymentId,
          livepixReference: params.paymentRow.reference,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: pitacoEntries.userId });
    });
  }

  const app = new Hono();

  // Cabeçalhos de segurança básicos
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Referrer-Policy", "no-referrer");
  });

  // Health & Build Meta (públicos para Dokploy e auditoria)
  app.get("/api/health", async (c) => {
    await db.execute(sql`SELECT 1`);
    return c.json({ ok: true });
  });

  app.get("/api/build-meta", (c) => {
    return c.json(buildMeta);
  });

  // Status geral (sem vazar dados sensíveis antes do gate)
  app.get("/api/status", async (c) => {
    const gateSession = await findValidSession(db, "gate", readAuthCookie(c, GATE_COOKIE));
    const userSession = gateSession
      ? await findValidSession(db, "user", readAuthCookie(c, USER_COOKIE))
      : null;
    const state = await getEventStateRow(db);

    if (!gateSession) {
      return c.json({
        gateUnlocked: false,
        authenticated: false,
        phase: state.phase,
        countdownAt: state.countdownAt?.toISOString() ?? null,
        revealAt: state.revealAt?.toISOString() ?? null,
      });
    }

    const [countRow] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(users);

    return c.json({
      gateUnlocked: true,
      authenticated: Boolean(userSession?.userId),
      phase: state.phase,
      countdownAt: state.countdownAt?.toISOString() ?? null,
      revealAt: state.revealAt?.toISOString() ?? null,
      participantCount: countRow?.count ?? 0,
    });
  });

  // Gate global (senha grandona)
  app.post("/api/gate/unlock", async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = gateUnlockSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Dados inválidos." }, 400);
    }

    const ok = verifyPasswordAgainstSha256(parsed.data.password, config.sitePasswordHash);
    if (!ok) {
      return c.json({ error: "Senha de acesso incorreta." }, 401);
    }

    const token = await createSessionToken(db, "gate", { ttlSeconds: GATE_TTL });
    setAuthCookie(c, GATE_COOKIE, token, GATE_TTL, config.cookieSecure);
    return c.json({ ok: true });
  });

  app.post("/api/gate/lock", async (c) => {
    await revokeSessionToken(db, readAuthCookie(c, GATE_COOKIE));
    await revokeSessionToken(db, readAuthCookie(c, USER_COOKIE));
    clearAuthCookie(c, GATE_COOKIE, config.cookieSecure);
    clearAuthCookie(c, USER_COOKIE, config.cookieSecure);
    return c.json({ ok: true });
  });

  // Helper interno para exigir gate
  async function requireGate(c: Context) {
    const gate = await findValidSession(db, "gate", readAuthCookie(c, GATE_COOKIE));
    return gate;
  }

  async function requireUser(c: Context) {
    const gate = await requireGate(c);
    if (!gate) return { error: c.json({ error: "Acesso ao site bloqueado." }, 403), user: null };
    const sess = await findValidSession(db, "user", readAuthCookie(c, USER_COOKIE));
    if (!sess?.userId) {
      return { error: c.json({ error: "Sessão expirada. Faça login novamente." }, 401), user: null };
    }
    const [user] = await db.select().from(users).where(eq(users.id, sess.userId)).limit(1);
    if (!user) {
      return { error: c.json({ error: "Usuário não encontrado." }, 401), user: null };
    }
    return { error: null, user };
  }

  // Auth: desafio de salt (permite derivação PBKDF2 local antes do login)
  app.post("/api/auth/challenge", async (c) => {
    if (!(await requireGate(c))) {
      return c.json({ error: "Acesso ao site bloqueado." }, 403);
    }
    const raw = await c.req.json().catch(() => null);
    const parsed = loginChallengeSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Informe o usuário." }, 400);
    }
    const lower = parsed.data.username.toLowerCase();
    const [user] = await db
      .select({
        authSalt: users.authSalt,
        keyWrapSalt: users.keyWrapSalt,
        keyMode: users.keyMode,
      })
      .from(users)
      .where(eq(users.usernameLower, lower))
      .limit(1);

    if (!user) {
      const dummy = deterministicDummySalts(lower, config.sitePasswordHash);
      return c.json({ ...dummy, keyMode: "managed" });
    }
    return c.json(user);
  });

  // Auth: cadastro (somente na fase 'open')
  app.post("/api/auth/register", async (c) => {
    if (!(await requireGate(c))) {
      return c.json({ error: "Acesso ao site bloqueado." }, 403);
    }
    const state = await getEventStateRow(db);
    if (state.phase !== "open") {
      return c.json({ error: "O sorteio já foi realizado. Novos cadastros estão fechados." }, 409);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = registerBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Dados de cadastro inválidos." }, 400);
    }

    const data = parsed.data;
    const usernameLower = data.username.toLowerCase();

    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.usernameLower, usernameLower))
      .limit(1);
    if (existing) {
      return c.json({ error: "Esse nome de usuário já está em uso." }, 409);
    }

    let validatedKey: { normalizedPem: string; fingerprint: string };
    try {
      const imported = await importRsaPublicKey(data.publicKeyPem);
      validatedKey = {
        normalizedPem: imported.normalizedPem,
        fingerprint: imported.fingerprint,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Chave pública RSA inválida.";
      return c.json({ error: message }, 400);
    }

    const authHash = await Bun.password.hash(data.authVerifier, {
      algorithm: "argon2id",
    });

    const [created] = await db
      .insert(users)
      .values({
        username: data.username,
        usernameLower,
        authHash,
        authSalt: data.authSalt,
        keyWrapSalt: data.keyWrapSalt,
        keyMode: data.keyMode,
        publicKeyPem: validatedKey.normalizedPem,
        publicKeyFingerprint: validatedKey.fingerprint,
        encryptedPrivateKey: data.encryptedPrivateKey,
      })
      .returning({ id: users.id, username: users.username });

    const token = await createSessionToken(db, "user", {
      userId: created!.id,
      ttlSeconds: USER_TTL,
    });
    setAuthCookie(c, USER_COOKIE, token, USER_TTL, config.cookieSecure);

    return c.json({ ok: true, id: created!.id, username: created!.username }, 201);
  });

  // Auth: login simples (sem JWT)
  app.post("/api/auth/login", async (c) => {
    if (!(await requireGate(c))) {
      return c.json({ error: "Acesso ao site bloqueado." }, 403);
    }
    const raw = await c.req.json().catch(() => null);
    const parsed = loginBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Credenciais inválidas." }, 400);
    }

    const lower = parsed.data.username.toLowerCase();
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.usernameLower, lower))
      .limit(1);

    if (!user) {
      return c.json({ error: "Usuário ou senha incorretos." }, 401);
    }

    const valid = await Bun.password.verify(parsed.data.authVerifier, user.authHash);
    if (!valid) {
      return c.json({ error: "Usuário ou senha incorretos." }, 401);
    }

    const token = await createSessionToken(db, "user", {
      userId: user.id,
      ttlSeconds: USER_TTL,
    });
    setAuthCookie(c, USER_COOKIE, token, USER_TTL, config.cookieSecure);

    return c.json({
      ok: true,
      user: {
        id: user.id,
        username: user.username,
        keyMode: user.keyMode,
      },
    });
  });

  app.post("/api/auth/logout", async (c) => {
    await revokeSessionToken(db, readAuthCookie(c, USER_COOKIE));
    clearAuthCookie(c, USER_COOKIE, config.cookieSecure);
    return c.json({ ok: true });
  });

  // Auth: validar link de redefinição de senha (uso único, sem exigir gate)
  app.get("/api/auth/reset-password/:token", async (c) => {
    const rawToken = c.req.param("token")?.trim();
    if (!rawToken || rawToken.length < 20 || rawToken.length > 128) {
      return c.json(
        { error: "Link de redefinição inválido ou expirado. Peça um novo link ao organizador." },
        404,
      );
    }

    const tokenHash = sha256Hex(rawToken);
    const now = new Date();
    const [row] = await db
      .select({
        userId: passwordResetTokens.userId,
        expiresAt: passwordResetTokens.expiresAt,
        username: users.username,
        keyMode: users.keyMode,
        publicKeyPem: users.publicKeyPem,
        encryptedPrivateKey: users.encryptedPrivateKey,
      })
      .from(passwordResetTokens)
      .innerJoin(users, eq(users.id, passwordResetTokens.userId))
      .where(
        and(
          eq(passwordResetTokens.tokenHash, tokenHash),
          isNull(passwordResetTokens.usedAt),
          gt(passwordResetTokens.expiresAt, now),
        ),
      )
      .limit(1);

    if (!row) {
      return c.json(
        {
          error:
            "Link de redefinição inválido, expirado ou já utilizado. Peça um novo ao organizador.",
        },
        404,
      );
    }

    const state = await getEventStateRow(db);
    return c.json({
      username: row.username,
      keyMode: row.keyMode,
      phase: state.phase,
      expiresAt: row.expiresAt.toISOString(),
      publicKeyPem: row.publicKeyPem,
      encryptedPrivateKey: row.encryptedPrivateKey,
    });
  });

  // Auth: concluir redefinição de senha + rotação de chave RSA mantendo id, sorteio e chat
  app.post("/api/auth/reset-password", async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = passwordResetCompleteSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        { error: parsed.error.issues[0]?.message ?? "Dados de redefinição inválidos." },
        400,
      );
    }

    const data = parsed.data;
    let validatedKey: { normalizedPem: string; fingerprint: string };
    try {
      const imported = await importRsaPublicKey(data.publicKeyPem);
      validatedKey = {
        normalizedPem: imported.normalizedPem,
        fingerprint: imported.fingerprint,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : "Chave pública RSA inválida.";
      return c.json({ error: message }, 400);
    }

    const authHash = await Bun.password.hash(data.authVerifier, {
      algorithm: "argon2id",
    });
    const tokenHash = sha256Hex(data.token);
    const now = new Date();

    const updated = await db.transaction(async (tx) => {
      const [tokenRow] = await tx
        .select({
          id: passwordResetTokens.id,
          userId: passwordResetTokens.userId,
          username: users.username,
          publicKeyFingerprint: users.publicKeyFingerprint,
        })
        .from(passwordResetTokens)
        .innerJoin(users, eq(users.id, passwordResetTokens.userId))
        .where(
          and(
            eq(passwordResetTokens.tokenHash, tokenHash),
            isNull(passwordResetTokens.usedAt),
            gt(passwordResetTokens.expiresAt, now),
          ),
        )
        .limit(1);

      if (!tokenRow) return null;

      await tx
        .update(passwordResetTokens)
        .set({ usedAt: now })
        .where(eq(passwordResetTokens.id, tokenRow.id));

      const sameKey = validatedKey.fingerprint === tokenRow.publicKeyFingerprint;

      await tx
        .update(users)
        .set({
          authHash,
          authSalt: data.authSalt,
          keyWrapSalt: data.keyWrapSalt,
          keyMode: data.keyMode,
          publicKeyPem: validatedKey.normalizedPem,
          publicKeyFingerprint: validatedKey.fingerprint,
          encryptedPrivateKey: data.encryptedPrivateKey,
          ...(sameKey
            ? {}
            : {
                draftEncryptedProfile: null,
                draftUpdatedAt: null,
              }),
        })
        .where(eq(users.id, tokenRow.userId));

      await tx.delete(sessions).where(eq(sessions.userId, tokenRow.userId));
      return tokenRow;
    });

    if (!updated) {
      return c.json(
        {
          error:
            "Link de redefinição inválido, expirado ou já utilizado. Peça um novo ao organizador.",
        },
        404,
      );
    }

    // Libera gate + cria sessão autenticada diretamente para o participante
    const gateToken = await createSessionToken(db, "gate", { ttlSeconds: GATE_TTL });
    setAuthCookie(c, GATE_COOKIE, gateToken, GATE_TTL, config.cookieSecure);

    const userToken = await createSessionToken(db, "user", {
      userId: updated.userId,
      ttlSeconds: USER_TTL,
    });
    setAuthCookie(c, USER_COOKIE, userToken, USER_TTL, config.cookieSecure);

    const state = await getEventStateRow(db);
    return c.json({
      ok: true,
      username: updated.username,
      phase: state.phase,
    });
  });

  // Dados da sessão logada (participantes, quem tirou, chave pública anônima de quem o tirou)
  app.get("/api/me", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;
    const currentUser = auth.user;

    const state = await getEventStateRow(db);
    const participants = await listPublicParticipants(db);

    let target: MeResponse["target"] = null;
    let secretSantaPublicKeyPem: string | null = null;
    let secretSantaKeyFingerprint: string | null = null;

    if (state.phase === "drawn") {
      const [myDraw] = await db
        .select()
        .from(draws)
        .where(eq(draws.giverId, currentUser.id))
        .limit(1);

      if (myDraw) {
        const [receiver] = await db
          .select({
            id: users.id,
            username: users.username,
            encryptedProfile: users.encryptedProfile,
            profileUpdatedAt: users.profileUpdatedAt,
          })
          .from(users)
          .where(eq(users.id, myDraw.receiverId))
          .limit(1);

        if (receiver) {
          target = {
            id: receiver.id,
            username: receiver.username,
            hasSubmittedProfile: receiver.encryptedProfile !== null,
            encryptedProfile: receiver.encryptedProfile,
            profileUpdatedAt: receiver.profileUpdatedAt?.toISOString() ?? null,
          };
        }
      }

      // Chave pública ANÔNIMA de quem tirou o usuário atual (nunca retorna id ou username do giver!)
      const [santaDraw] = await db
        .select({ giverId: draws.giverId })
        .from(draws)
        .where(eq(draws.receiverId, currentUser.id))
        .limit(1);

      if (santaDraw) {
        const [santa] = await db
          .select({
            publicKeyPem: users.publicKeyPem,
            publicKeyFingerprint: users.publicKeyFingerprint,
          })
          .from(users)
          .where(eq(users.id, santaDraw.giverId))
          .limit(1);

        if (santa) {
          secretSantaPublicKeyPem = santa.publicKeyPem;
          secretSantaKeyFingerprint = santa.publicKeyFingerprint;
        }
      }
    }

    const needsProfileReencrypt = Boolean(
      state.phase === "drawn" &&
        currentUser.encryptedProfile !== null &&
        secretSantaKeyFingerprint !== null &&
        currentUser.encryptedProfile.recipientFingerprint !== secretSantaKeyFingerprint,
    );

    const payload: MeResponse = {
      user: {
        id: currentUser.id,
        username: currentUser.username,
        keyMode: currentUser.keyMode,
        publicKeyPem: currentUser.publicKeyPem,
        publicKeyFingerprint: currentUser.publicKeyFingerprint,
        keyWrapSalt: currentUser.keyWrapSalt,
        encryptedPrivateKey: currentUser.encryptedPrivateKey,
        draftEncryptedProfile: currentUser.draftEncryptedProfile,
        draftUpdatedAt: currentUser.draftUpdatedAt?.toISOString() ?? null,
        hasSubmittedProfile: currentUser.encryptedProfile !== null,
        needsProfileReencrypt,
        profileUpdatedAt: currentUser.profileUpdatedAt?.toISOString() ?? null,
        giftSentStatus: currentUser.giftSentStatus,
        giftReceived: currentUser.giftReceived,
      },
      phase: state.phase,
      drawnAt: state.drawnAt?.toISOString() ?? null,
      countdownAt: state.countdownAt?.toISOString() ?? null,
      revealAt: state.revealAt?.toISOString() ?? null,
      participants,
      target,
      secretSantaPublicKeyPem,
      secretSantaKeyFingerprint,
    };

    return c.json(payload);
  });

  // Atualizar status público do presente (sem revelar pares)
  app.put("/api/me/status", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;

    const state = await getEventStateRow(db);
    if (state.phase !== "drawn") {
      return c.json({ error: "Os status de presente só abrem após o sorteio." }, 409);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = giftStatusBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Status inválido." }, 400);
    }

    const nextSent = parsed.data.giftSentStatus ?? auth.user.giftSentStatus;
    const nextReceived = parsed.data.giftReceived ?? auth.user.giftReceived;

    await db
      .update(users)
      .set({
        giftSentStatus: nextSent,
        giftReceived: nextReceived,
      })
      .where(eq(users.id, auth.user.id));

    return c.json({
      ok: true,
      giftSentStatus: nextSent,
      giftReceived: nextReceived,
    });
  });

  // Salvar rascunho de endereço antes do sorteio (cifrado com a PRÓPRIA chave pública do usuário)
  app.put("/api/profile/draft", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;

    const raw = await c.req.json().catch(() => null);
    const parsed = encryptedEnvelopeSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Pacote criptografado de rascunho inválido." }, 400);
    }

    if (parsed.data.recipientFingerprint !== auth.user.publicKeyFingerprint) {
      return c.json(
        { error: "O rascunho deve ser criptografado com a sua própria chave pública." },
        400,
      );
    }

    const now = new Date();
    await db
      .update(users)
      .set({
        draftEncryptedProfile: parsed.data,
        draftUpdatedAt: now,
      })
      .where(eq(users.id, auth.user.id));

    return c.json({ ok: true, draftUpdatedAt: now.toISOString() });
  });

  // Salvar/sobrescrever o pacote criptografado de endereço + tamanhos do usuário logado
  app.put("/api/profile/encrypted", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;

    const state = await getEventStateRow(db);
    if (state.phase !== "drawn") {
      return c.json({ error: "Aguarde o sorteio antes de enviar seus dados de envio." }, 409);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = encryptedEnvelopeSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Pacote criptografado inválido." }, 400);
    }

    // Confirma que foi criptografado para a chave pública correta de quem tirou este usuário
    const [santaDraw] = await db
      .select({ giverId: draws.giverId })
      .from(draws)
      .where(eq(draws.receiverId, auth.user.id))
      .limit(1);
    if (!santaDraw) {
      return c.json({ error: "Sorteio não encontrado para este participante." }, 404);
    }

    const [santa] = await db
      .select({ publicKeyFingerprint: users.publicKeyFingerprint })
      .from(users)
      .where(eq(users.id, santaDraw.giverId))
      .limit(1);

    if (!santa || parsed.data.recipientFingerprint !== santa.publicKeyFingerprint) {
      return c.json(
        { error: "Fingerprint da chave pública não confere com quem tirou você." },
        400,
      );
    }

    const now = new Date();
    await db
      .update(users)
      .set({
        encryptedProfile: parsed.data,
        profileUpdatedAt: now,
      })
      .where(eq(users.id, auth.user.id));

    return c.json({ ok: true, profileUpdatedAt: now.toISOString() });
  });

  // Chat anônimo (canal 'target' = quem eu tirei; canal 'santa' = quem me tirou)
  async function resolveChatThread(userId: string, channel: ChatChannel) {
    if (channel === "target") {
      const [draw] = await db
        .select({ id: draws.id })
        .from(draws)
        .where(eq(draws.giverId, userId))
        .limit(1);
      return draw ? { drawId: draw.id, myRole: "giver" as const } : null;
    }
    const [draw] = await db
      .select({ id: draws.id })
      .from(draws)
      .where(eq(draws.receiverId, userId))
      .limit(1);
    return draw ? { drawId: draw.id, myRole: "receiver" as const } : null;
  }

  app.get("/api/chat/:channel", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;

    const channel = c.req.param("channel");
    if (channel !== "target" && channel !== "santa") {
      return c.json({ error: "Canal de chat inválido." }, 400);
    }

    const state = await getEventStateRow(db);
    const anonymizerEnabled = channel === "target" && anonymizeMessage !== null;
    if (state.phase !== "drawn") {
      return c.json({ messages: [], anonymizerEnabled });
    }

    const thread = await resolveChatThread(auth.user.id, channel);
    if (!thread) {
      return c.json({ error: "Conversa não encontrada." }, 404);
    }

    const rows = await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.drawId, thread.drawId))
      .orderBy(asc(chatMessages.createdAt));

    const messages: ChatMessageDto[] = rows.map((row) => ({
      id: row.id,
      senderRole: row.senderRole,
      isMine: row.senderRole === thread.myRole,
      body: row.body,
      createdAt: row.createdAt.toISOString(),
    }));

    return c.json({ messages, anonymizerEnabled });
  });

  app.post("/api/chat/target/anonymize", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;

    const state = await getEventStateRow(db);
    if (state.phase !== "drawn") {
      return c.json({ error: "O chat só abre após o sorteio." }, 409);
    }

    if (!anonymizeMessage) {
      return c.json(
        { error: "Anonimizador por IA não está configurado neste servidor." },
        503,
      );
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = chatMessageBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Mensagem inválida." }, 400);
    }

    const thread = await resolveChatThread(auth.user.id, "target");
    if (!thread) {
      return c.json({ error: "Conversa não encontrada." }, 404);
    }

    if (!anonymizeRateLimiter.consume(auth.user.id)) {
      return c.json(
        { error: "Muitas análises seguidas. Aguarde alguns segundos ou envie a original." },
        429,
      );
    }

    try {
      const result = await anonymizeMessage(parsed.data.body);
      return c.json(result, 200);
    } catch (err) {
      if (err instanceof AnonymizerError) {
        return c.json({ error: err.message }, err.status as 502 | 503);
      }
      return c.json(
        {
          error:
            "Não foi possível analisar com a IA agora. Você pode enviar a mensagem original se preferir.",
        },
        502,
      );
    }
  });

  app.post("/api/chat/:channel", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;

    const channel = c.req.param("channel");
    if (channel !== "target" && channel !== "santa") {
      return c.json({ error: "Canal de chat inválido." }, 400);
    }

    const state = await getEventStateRow(db);
    if (state.phase !== "drawn") {
      return c.json({ error: "O chat só abre após o sorteio." }, 409);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = chatMessageBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Mensagem inválida." }, 400);
    }

    const thread = await resolveChatThread(auth.user.id, channel);
    if (!thread) {
      return c.json({ error: "Conversa não encontrada." }, 404);
    }

    const [created] = await db
      .insert(chatMessages)
      .values({
        drawId: thread.drawId,
        senderRole: thread.myRole,
        body: parsed.data.body,
      })
      .returning();

    const message: ChatMessageDto = {
      id: created!.id,
      senderRole: created!.senderRole,
      isMine: true,
      body: created!.body,
      createdAt: created!.createdAt.toISOString(),
    };

    return c.json({ message }, 201);
  });

  // --- Bolão do Pitaco (/api/pitaco/* e webhook LivePix) ---

  app.get("/api/pitaco", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;
    const currentUser = auth.user;

    const state = await getEventStateRow(db);
    if (state.phase !== "drawn") {
      return c.json({ error: "O Pitaco abre assim que o sorteio for realizado." }, 409);
    }

    const entries = await db.select().from(pitacoEntries);
    const myEntry = entries.find((e) => e.userId === currentUser.id) ?? null;

    let pendingCheckoutUrl: string | null = null;
    if (!myEntry) {
      const [pending] = await db
        .select({ checkoutUrl: pitacoPayments.checkoutUrl })
        .from(pitacoPayments)
        .where(
          and(
            eq(pitacoPayments.userId, currentUser.id),
            eq(pitacoPayments.status, "pending"),
          ),
        )
        .orderBy(desc(pitacoPayments.createdAt))
        .limit(1);
      pendingCheckoutUrl = pending?.checkoutUrl ?? null;
    }

    let reveal: PitacoStateResponse["reveal"] = null;
    if (state.pitacoRevealedAt) {
      const allUsers = await db
        .select({ id: users.id, username: users.username })
        .from(users)
        .orderBy(asc(users.createdAt));
      const nameMap = new Map(allUsers.map((u) => [u.id, u.username]));
      const allDraws = await db.select().from(draws);

      const officialPairs = allDraws
        .map((d) => ({
          giverId: d.giverId,
          giverUsername: nameMap.get(d.giverId) ?? "?",
          receiverId: d.receiverId,
          receiverUsername: nameMap.get(d.receiverId) ?? "?",
        }))
        .sort((a, b) => a.giverUsername.localeCompare(b.giverUsername, "pt-BR"));

      const ranking = scorePitacoRanking({
        entries: entries.map((e) => ({
          userId: e.userId,
          username: nameMap.get(e.userId) ?? "?",
          guesses: e.guesses,
          guessesSavedAt: e.guessesSavedAt?.toISOString() ?? null,
        })),
        officialDraws: allDraws.map((d) => ({
          giverId: d.giverId,
          receiverId: d.receiverId,
        })),
      });

      reveal = { officialPairs, ranking };
    }

    const { potCents } = computePitacoPot(entries, state.pitacoPotOverrideCents);
    const submittedGuessesCount = entries.filter((e) => e.guesses !== null).length;
    const livepixPageUrl = await resolveLivePixPageUrl();

    const payload: PitacoStateResponse = {
      entryFeeCents: config.pitacoEntryFeeCents,
      livepixConfigured: livepixClient !== null,
      livepixPageUrl,
      potCents,
      paidUserIds: entries.map((e) => e.userId),
      submittedGuessesCount,
      lockedAt: state.pitacoLockedAt?.toISOString() ?? null,
      revealedAt: state.pitacoRevealedAt?.toISOString() ?? null,
      me: {
        hasPaid: myEntry !== null,
        paymentSource: myEntry?.paymentSource ?? null,
        paidAt: myEntry?.paidAt.toISOString() ?? null,
        pendingCheckoutUrl,
        guesses: myEntry?.guesses ?? null,
        guessesSavedAt: myEntry?.guessesSavedAt?.toISOString() ?? null,
      },
      reveal,
    };

    return c.json(payload);
  });

  app.post("/api/pitaco/checkout", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;
    const currentUser = auth.user;

    const state = await getEventStateRow(db);
    if (state.phase !== "drawn") {
      return c.json({ error: "O Pitaco abre assim que o sorteio for realizado." }, 409);
    }
    if (state.pitacoRevealedAt) {
      return c.json({ error: "O Pitaco já foi revelado." }, 409);
    }

    const [existingEntry] = await db
      .select({ userId: pitacoEntries.userId })
      .from(pitacoEntries)
      .where(eq(pitacoEntries.userId, currentUser.id))
      .limit(1);
    if (existingEntry) {
      return c.json({ error: "Seu acesso ao Pitaco já está liberado." }, 409);
    }

    if (!livepixClient) {
      return c.json(
        {
          error:
            "O checkout automático do LivePix ainda não foi configurado. Peça ao organizador para liberar seu acesso no painel.",
        },
        503,
      );
    }

    const redirectUrl = `${resolvePublicBaseUrl(c)}/?tab=pitaco&pitaco=paid`;
    try {
      const created = await livepixClient.createPayment({
        amountCents: config.pitacoEntryFeeCents,
        currency: "BRL",
        redirectUrl,
      });

      await db.insert(pitacoPayments).values({
        userId: currentUser.id,
        reference: created.reference,
        checkoutUrl: created.redirectUrl,
        amountCents: config.pitacoEntryFeeCents,
        status: "pending",
      });

      return c.json(
        {
          reference: created.reference,
          checkoutUrl: created.redirectUrl,
        },
        201,
      );
    } catch (err) {
      if (err instanceof LivePixError) {
        return c.json({ error: err.message }, err.status as 502);
      }
      throw err;
    }
  });

  app.post("/api/pitaco/sync-payment", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;
    const currentUser = auth.user;

    const [existingEntry] = await db
      .select({ userId: pitacoEntries.userId })
      .from(pitacoEntries)
      .where(eq(pitacoEntries.userId, currentUser.id))
      .limit(1);
    if (existingEntry) {
      return c.json({ paid: true });
    }

    if (!livepixClient) {
      return c.json({ paid: false });
    }

    const state = await getEventStateRow(db);

    // 1) Verifica mensagens recentes da página pública LivePix batendo o nick cadastrado
    try {
      const recentMessages = await livepixClient.listMessages(50);
      const allUsers = await db
        .select({ id: users.id, username: users.username })
        .from(users);
      for (const msg of recentMessages) {
        const res = await tryGrantUserFromLivePixMessage({
          msg,
          state,
          candidates: allUsers,
        });
        if (res.grantedUserId === currentUser.id) {
          return c.json({ paid: true });
        }
      }
    } catch (err) {
      if (err instanceof LivePixError) {
        return c.json({ error: err.message }, err.status as 502);
      }
      throw err;
    }

    // 2) Fallback: verifica eventuais checkouts diretos pendentes por reference
    const pendingRows = await db
      .select()
      .from(pitacoPayments)
      .where(
        and(
          eq(pitacoPayments.userId, currentUser.id),
          eq(pitacoPayments.status, "pending"),
        ),
      )
      .orderBy(desc(pitacoPayments.createdAt))
      .limit(5);

    for (const row of pendingRows) {
      try {
        const found = await livepixClient.findPaymentByReference(row.reference);
        if (
          found &&
          found.currency.toUpperCase() === "BRL" &&
          found.amount >= row.amountCents
        ) {
          await markLivePixPaymentPaid({
            paymentRow: row,
            livepixPaymentId: found.id,
            livepixProof: found.proof,
            amountCents: found.amount,
          });
          return c.json({ paid: true });
        }
      } catch (err) {
        if (err instanceof LivePixError) {
          return c.json({ error: err.message }, err.status as 502);
        }
        throw err;
      }
    }

    return c.json({ paid: false });
  });

  app.put("/api/pitaco/guesses", async (c) => {
    const auth = await requireUser(c);
    if (auth.error || !auth.user) return auth.error!;
    const currentUser = auth.user;

    const state = await getEventStateRow(db);
    if (state.phase !== "drawn") {
      return c.json({ error: "O Pitaco só funciona após o sorteio." }, 409);
    }
    if (state.pitacoLockedAt || state.pitacoRevealedAt) {
      return c.json({ error: "Os palpites do Pitaco já estão travados." }, 409);
    }

    const [entry] = await db
      .select()
      .from(pitacoEntries)
      .where(eq(pitacoEntries.userId, currentUser.id))
      .limit(1);
    if (!entry) {
      return c.json({ error: "Você precisa confirmar a entrada no Pitaco antes de palpitar." }, 403);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = pitacoGuessesBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Formato de palpites inválido." }, 400);
    }

    const [myDraw] = await db
      .select({ receiverId: draws.receiverId })
      .from(draws)
      .where(eq(draws.giverId, currentUser.id))
      .limit(1);
    if (!myDraw) {
      return c.json({ error: "Sorteio não encontrado para sua conta." }, 404);
    }

    const allUsers = await db.select({ id: users.id }).from(users);
    const checked = validatePitacoGuesses(parsed.data.guesses, {
      participantIds: allUsers.map((u) => u.id),
      ownUserId: currentUser.id,
      ownTargetId: myDraw.receiverId,
    });
    if (!checked.ok) {
      return c.json({ error: checked.error }, 400);
    }

    const now = new Date();
    const hasAnyGuess = Object.keys(checked.normalized).length > 0;
    const nextGuesses = hasAnyGuess ? checked.normalized : null;
    const unchanged =
      nextGuesses === null
        ? entry.guesses === null
        : areGuessesEqual(entry.guesses, nextGuesses);
    const nextSavedAt =
      nextGuesses === null
        ? null
        : unchanged && entry.guessesSavedAt
          ? entry.guessesSavedAt
          : now;

    await db
      .update(pitacoEntries)
      .set({
        guesses: nextGuesses,
        guessesSavedAt: nextSavedAt,
        updatedAt: now,
      })
      .where(eq(pitacoEntries.userId, currentUser.id));

    return c.json({
      ok: true,
      guessesSavedAt: nextSavedAt?.toISOString() ?? null,
    });
  });

  // Webhook oficial LivePix (valida secret opcional + clientId + confirmação via GET /v2/payments/{id})
  app.post("/api/webhooks/livepix", async (c) => {
    if (config.livepixWebhookSecret) {
      const provided = c.req.query("secret") ?? "";
      const a = Buffer.from(provided, "utf8");
      const b = Buffer.from(config.livepixWebhookSecret, "utf8");
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        return c.json({ error: "Segredo de webhook inválido." }, 401);
      }
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = livepixWebhookBodySchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Payload de webhook inválido." }, 400);
    }

    const evt = parsed.data;
    if (config.livepixClientId && evt.clientId !== config.livepixClientId) {
      return c.json({ error: "clientId não corresponde à aplicação." }, 403);
    }

    if (evt.event !== "new") {
      return c.json({ message: "Event ignored" }, 200);
    }

    if (!livepixClient) {
      return c.json({ error: "Cliente LivePix não configurado." }, 503);
    }

    // Fluxo 1: Doação/mensagem na página pública do LivePix -> bate pelo nick cadastrado
    if (evt.resource.type === "message") {
      let msg: LivePixMessage | null;
      try {
        msg = await livepixClient.getMessage(evt.resource.id);
      } catch (err) {
        if (err instanceof LivePixError) {
          return c.json({ error: err.message }, 502);
        }
        throw err;
      }
      if (!msg) {
        return c.json({ message: "Message not found" }, 200);
      }
      const state = await getEventStateRow(db);
      if (state.phase === "drawn") {
        const allUsers = await db
          .select({ id: users.id, username: users.username })
          .from(users);
        await tryGrantUserFromLivePixMessage({
          msg,
          state,
          candidates: allUsers,
        });
      }
      return c.json({ message: "Event processed successfully" }, 200);
    }

    if (evt.resource.type !== "payment") {
      return c.json({ message: "Event ignored" }, 200);
    }

    const [paymentRow] = await db
      .select()
      .from(pitacoPayments)
      .where(eq(pitacoPayments.reference, evt.resource.reference))
      .limit(1);

    if (!paymentRow) {
      // Pagamento recebido na conta LivePix que não pertence ao Pitaco (ex.: doação comum)
      return c.json({ message: "Reference not tracked" }, 200);
    }

    if (paymentRow.status === "paid") {
      return c.json({ message: "Event processed successfully" }, 200);
    }

    let verified;
    try {
      verified = await livepixClient.getPayment(evt.resource.id);
    } catch (err) {
      if (err instanceof LivePixError) {
        return c.json({ error: err.message }, 502);
      }
      throw err;
    }

    if (
      !verified ||
      verified.reference !== paymentRow.reference ||
      verified.currency.toUpperCase() !== "BRL" ||
      verified.amount < paymentRow.amountCents
    ) {
      return c.json({ error: "Pagamento não pôde ser confirmado na API LivePix." }, 400);
    }

    await markLivePixPaymentPaid({
      paymentRow,
      livepixPaymentId: verified.id,
      livepixProof: verified.proof,
      amountCents: verified.amount,
    });

    return c.json({ message: "Event processed successfully" }, 200);
  });

  // --- Admin (/api/admin/*) sem spoilers ---

  app.post("/api/admin/login", async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = adminLoginSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Informe a senha de admin." }, 400);
    }
    const ok = verifyPasswordAgainstSha256(parsed.data.password, config.adminPasswordHash);
    if (!ok) {
      return c.json({ error: "Senha de admin incorreta." }, 401);
    }
    const token = await createSessionToken(db, "admin", { ttlSeconds: ADMIN_TTL });
    setAuthCookie(c, ADMIN_COOKIE, token, ADMIN_TTL, config.cookieSecure);
    return c.json({ ok: true });
  });

  app.post("/api/admin/logout", async (c) => {
    await revokeSessionToken(db, readAuthCookie(c, ADMIN_COOKIE));
    clearAuthCookie(c, ADMIN_COOKIE, config.cookieSecure);
    return c.json({ ok: true });
  });

  const canOverridePitacoPot =
    Boolean(config.publicBaseUrl?.includes("staging.")) ||
    config.pitacoEntryFeeCents < 2000 ||
    config.nodeEnv !== "production";

  function computePitacoPot(
    entries: Array<{ paymentAmountCents: number }>,
    overrideCents: number | null,
  ) {
    const realPotCents = entries.reduce((sum, e) => sum + e.paymentAmountCents, 0);
    const potOverrideCents = canOverridePitacoPot ? overrideCents : null;
    return {
      realPotCents,
      potOverrideCents,
      potCents: potOverrideCents ?? realPotCents,
    };
  }

  async function requireAdmin(c: Context) {
    return findValidSession(db, "admin", readAuthCookie(c, ADMIN_COOKIE));
  }

  app.get("/api/admin/overview", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }
    const state = await getEventStateRow(db);
    const participants = await listPublicParticipants(db);
    const entries = await db.select().from(pitacoEntries);
    const { potCents, realPotCents, potOverrideCents } = computePitacoPot(
      entries,
      state.pitacoPotOverrideCents,
    );

    const pitaco: AdminPitacoOverview = {
      entryFeeCents: config.pitacoEntryFeeCents,
      livepixConfigured: livepixClient !== null,
      potCents,
      realPotCents,
      potOverrideCents,
      canOverridePot: canOverridePitacoPot,
      paidCount: entries.length,
      submittedGuessesCount: entries.filter((e) => e.guesses !== null).length,
      lockedAt: state.pitacoLockedAt?.toISOString() ?? null,
      revealedAt: state.pitacoRevealedAt?.toISOString() ?? null,
      paidUsers: entries.map((e) => ({
        userId: e.userId,
        paymentSource: e.paymentSource,
        paidAt: e.paidAt.toISOString(),
        hasGuesses: e.guesses !== null,
      })),
    };

    return c.json({
      phase: state.phase,
      drawnAt: state.drawnAt?.toISOString() ?? null,
      countdownAt: state.countdownAt?.toISOString() ?? null,
      revealAt: state.revealAt?.toISOString() ?? null,
      participants,
      pitaco,
    });
  });

  app.put("/api/admin/pitaco/pot", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }
    if (!canOverridePitacoPot) {
      return c.json({ error: "Ajuste manual do pote só está disponível em staging." }, 403);
    }
    const raw = await c.req.json().catch(() => null);
    const parsed = adminPitacoPotSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Valor do pote inválido." }, 400);
    }

    await db
      .update(eventState)
      .set({ pitacoPotOverrideCents: parsed.data.potCents, updatedAt: new Date() })
      .where(eq(eventState.id, 1));

    const entries = await db.select().from(pitacoEntries);
    const pot = computePitacoPot(entries, parsed.data.potCents);
    return c.json({ ok: true, ...pot });
  });

  app.post("/api/admin/pitaco/participants/:id/grant", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }
    const state = await getEventStateRow(db);
    if (state.phase !== "drawn") {
      return c.json({ error: "O Pitaco só abre após o sorteio." }, 409);
    }

    const id = c.req.param("id");
    const [user] = await db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    if (!user) {
      return c.json({ error: "Participante não encontrado." }, 404);
    }

    const now = new Date();
    await db
      .insert(pitacoEntries)
      .values({
        userId: user.id,
        paidAt: now,
        paymentSource: "manual",
        paymentAmountCents: config.pitacoEntryFeeCents,
        updatedAt: now,
      })
      .onConflictDoNothing({ target: pitacoEntries.userId });

    return c.json({ ok: true, username: user.username });
  });

  app.delete("/api/admin/pitaco/participants/:id/grant", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }
    const state = await getEventStateRow(db);
    if (state.pitacoRevealedAt) {
      return c.json({ error: "Não é possível remover participante após revelar o Pitaco." }, 409);
    }

    const id = c.req.param("id");
    await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(pitacoEntries)
        .where(eq(pitacoEntries.userId, id))
        .limit(1);

      // Marca eventual transação LivePix como revogada para não re-liberar automaticamente na próxima checagem
      if (existing?.livepixPaymentId) {
        await tx
          .insert(pitacoPayments)
          .values({
            userId: id,
            reference: `revoked:${existing.livepixPaymentId}`,
            checkoutUrl: "revoked",
            amountCents: existing.paymentAmountCents,
            status: "revoked",
            livepixPaymentId: existing.livepixPaymentId,
          })
          .onConflictDoNothing({ target: pitacoPayments.livepixPaymentId });
      }
      await tx
        .update(pitacoPayments)
        .set({ status: "revoked" })
        .where(eq(pitacoPayments.userId, id));

      await tx.delete(pitacoEntries).where(eq(pitacoEntries.userId, id));
    });
    return c.json({ ok: true });
  });

  app.post("/api/admin/pitaco/lock", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }
    const state = await getEventStateRow(db);
    if (state.phase !== "drawn") {
      return c.json({ error: "O sorteio ainda não foi realizado." }, 409);
    }
    const raw = await c.req.json().catch(() => null);
    const parsed = adminPitacoLockSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Parâmetro inválido." }, 400);
    }
    if (!parsed.data.locked && state.pitacoRevealedAt) {
      return c.json({ error: "Oculte a revelação antes de destravar os palpites." }, 409);
    }

    const nextLockedAt = parsed.data.locked ? new Date() : null;
    await db
      .update(eventState)
      .set({ pitacoLockedAt: nextLockedAt, updatedAt: new Date() })
      .where(eq(eventState.id, 1));

    return c.json({ ok: true, lockedAt: nextLockedAt?.toISOString() ?? null });
  });

  app.post("/api/admin/pitaco/reveal", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }
    const state = await getEventStateRow(db);
    if (state.phase !== "drawn") {
      return c.json({ error: "O sorteio ainda não foi realizado." }, 409);
    }
    const raw = await c.req.json().catch(() => null);
    const parsed = adminPitacoRevealSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: "Parâmetro inválido." }, 400);
    }

    if (parsed.data.revealed) {
      if (parsed.data.confirm !== "REVELAR") {
        return c.json({ error: 'Confirme enviando {"revealed":true,"confirm":"REVELAR"}.' }, 400);
      }
      const now = new Date();
      const lockedAt = state.pitacoLockedAt ?? now;
      await db
        .update(eventState)
        .set({ pitacoLockedAt: lockedAt, pitacoRevealedAt: now, updatedAt: now })
        .where(eq(eventState.id, 1));

      return c.json({
        ok: true,
        lockedAt: lockedAt.toISOString(),
        revealedAt: now.toISOString(),
      });
    }

    await db
      .update(eventState)
      .set({ pitacoRevealedAt: null, updatedAt: new Date() })
      .where(eq(eventState.id, 1));

    return c.json({
      ok: true,
      lockedAt: state.pitacoLockedAt?.toISOString() ?? null,
      revealedAt: null,
    });
  });

  app.post("/api/admin/pitaco/register-webhook", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }
    if (!livepixClient) {
      return c.json({ error: "LIVEPIX_CLIENT_ID e LIVEPIX_CLIENT_SECRET não configurados." }, 503);
    }
    const baseUrl = resolvePublicBaseUrl(c);
    const secretQuery = config.livepixWebhookSecret
      ? `?secret=${encodeURIComponent(config.livepixWebhookSecret)}`
      : "";
    const webhookUrl = `${baseUrl}/api/webhooks/livepix${secretQuery}`;

    try {
      const result = await livepixClient.ensureWebhook(webhookUrl);
      return c.json({
        ok: true,
        id: result.id,
        created: result.created,
        url: `${baseUrl}/api/webhooks/livepix`,
      });
    } catch (err) {
      if (err instanceof LivePixError) {
        return c.json({ error: err.message }, err.status as 502);
      }
      throw err;
    }
  });

  app.put("/api/admin/countdown", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }
    const raw = await c.req.json().catch(() => null);
    const parsed = adminCountdownSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: parsed.error.issues[0]?.message ?? "Data inválida." }, 400);
    }

    const current = await getEventStateRow(db);
    const nextCountdown =
      parsed.data.countdownAt !== undefined
        ? parsed.data.countdownAt
          ? new Date(parsed.data.countdownAt)
          : null
        : current.countdownAt;
    const nextReveal =
      parsed.data.revealAt !== undefined
        ? parsed.data.revealAt
          ? new Date(parsed.data.revealAt)
          : null
        : current.revealAt;

    await db
      .update(eventState)
      .set({
        countdownAt: nextCountdown,
        revealAt: nextReveal,
        updatedAt: new Date(),
      })
      .where(eq(eventState.id, 1));

    return c.json({
      ok: true,
      countdownAt: nextCountdown?.toISOString() ?? null,
      revealAt: nextReveal?.toISOString() ?? null,
    });
  });

  app.delete("/api/admin/participants/:id", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }
    const state = await getEventStateRow(db);
    if (state.phase !== "open") {
      return c.json({ error: "Não é possível remover participantes após o sorteio." }, 409);
    }

    const id = c.req.param("id");
    await db.delete(sessions).where(eq(sessions.userId, id));
    const deleted = await db
      .delete(users)
      .where(eq(users.id, id))
      .returning({ id: users.id });

    if (deleted.length === 0) {
      return c.json({ error: "Participante não encontrado." }, 404);
    }
    return c.json({ ok: true });
  });

  app.post("/api/admin/participants/:id/reset-link", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }

    const id = c.req.param("id");
    const [user] = await db
      .select({ id: users.id, username: users.username })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);

    if (!user) {
      return c.json({ error: "Participante não encontrado." }, 404);
    }

    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = sha256Hex(rawToken);
    const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL * 1000);

    await db.transaction(async (tx) => {
      await tx
        .delete(passwordResetTokens)
        .where(
          and(
            eq(passwordResetTokens.userId, user.id),
            isNull(passwordResetTokens.usedAt),
          ),
        );
      await tx.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash,
        expiresAt,
      });
    });

    return c.json(
      {
        token: rawToken,
        username: user.username,
        path: `/reset/${rawToken}`,
        expiresAt: expiresAt.toISOString(),
      },
      201,
    );
  });

  app.post("/api/admin/draw", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }

    try {
      const count = await db.transaction(async (tx) => {
        const [state] = await tx
          .select()
          .from(eventState)
          .where(eq(eventState.id, 1))
          .limit(1);

        if (state?.phase === "drawn") {
          throw new Error("ALREADY_DRAWN");
        }

        const allUsers = await tx
          .select({ id: users.id })
          .from(users)
          .orderBy(asc(users.createdAt));

        if (allUsers.length < 2) {
          throw new Error("NOT_ENOUGH_USERS");
        }

        const pairs = generateDerangement(allUsers.map((u) => u.id));
        await tx.insert(draws).values(pairs);
        await tx
          .insert(eventState)
          .values({ id: 1, phase: "drawn", drawnAt: new Date(), updatedAt: new Date() })
          .onConflictDoUpdate({
            target: eventState.id,
            set: { phase: "drawn", drawnAt: new Date(), updatedAt: new Date() },
          });

        return pairs.length;
      });

      return c.json({ ok: true, count });
    } catch (err) {
      if (err instanceof Error && err.message === "ALREADY_DRAWN") {
        return c.json({ error: "O sorteio já foi realizado." }, 409);
      }
      if (err instanceof Error && err.message === "NOT_ENOUGH_USERS") {
        return c.json({ error: "Cadastre pelo menos 2 participantes antes de sortear." }, 400);
      }
      throw err;
    }
  });

  app.post("/api/admin/reset", async (c) => {
    if (!(await requireAdmin(c))) {
      return c.json({ error: "Não autenticado como admin." }, 401);
    }
    const raw = (await c.req.json().catch(() => null)) as { confirm?: string } | null;
    if (raw?.confirm !== "RESETAR") {
      return c.json({ error: 'Confirme enviando {"confirm":"RESETAR"}.' }, 400);
    }

    await db.transaction(async (tx) => {
      await tx.delete(chatMessages);
      await tx.delete(pitacoPayments);
      await tx.delete(pitacoEntries);
      await tx.delete(draws);
      await tx
        .update(users)
        .set({
          encryptedProfile: null,
          profileUpdatedAt: null,
          giftSentStatus: "none",
          giftReceived: false,
        });
      await tx
        .update(eventState)
        .set({
          phase: "open",
          drawnAt: null,
          pitacoLockedAt: null,
          pitacoRevealedAt: null,
          pitacoPotOverrideCents: null,
          updatedAt: new Date(),
        })
        .where(eq(eventState.id, 1));
    });

    return c.json({ ok: true });
  });

  // Arquivos estáticos do frontend (produção) + fallback SPA
  app.get("*", async (c) => {
    if (c.req.path.startsWith("/api/")) {
      return c.json({ error: "Rota não encontrada." }, 404);
    }
    const reqPath = c.req.path === "/" ? "index.html" : c.req.path.replace(/^\/+/, "");
    const candidate = resolve(webDistDir, reqPath);

    if (candidate.startsWith(webDistDir) && existsSync(candidate) && !candidate.endsWith("/")) {
      const file = Bun.file(candidate);
      if (await file.exists()) {
        const mime = MIME_TYPES[extname(candidate)] ?? "application/octet-stream";
        const isAsset = reqPath.startsWith("assets/");
        return new Response(file, {
          headers: {
            "Content-Type": mime,
            "Cache-Control": isAsset ? "public, max-age=31536000, immutable" : "no-cache",
          },
        });
      }
    }

    const indexPath = join(webDistDir, "index.html");
    if (existsSync(indexPath)) {
      return new Response(Bun.file(indexPath), {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-cache",
        },
      });
    }

    return c.text("Frontend não compilado. Execute `bun run dev` ou `bun run build`.", 404);
  });

  return app;
}
