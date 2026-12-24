import { createHash } from "node:crypto";

export interface AppConfig {
  port: number;
  nodeEnv: string;
  databaseUrl: string;
  sitePasswordHash: string;
  adminPasswordHash: string;
  cookieSecure: boolean;
  geminiApiKey?: string;
  geminiModel?: string;
  livepixClientId?: string;
  livepixClientSecret?: string;
  livepixWebhookSecret?: string;
  livepixPageUrl?: string;
  publicBaseUrl?: string;
  pitacoEntryFeeCents: number;
}

function normalizePasswordHash(hashEnv: string | undefined, plainEnv: string | undefined, name: string): string {
  const trimmedHash = hashEnv?.trim().toLowerCase();
  if (trimmedHash) {
    if (!/^[0-9a-f]{64}$/.test(trimmedHash)) {
      throw new Error(`${name}_HASH deve ser um SHA-256 hexadecimal de 64 caracteres.`);
    }
    return trimmedHash;
  }
  const trimmedPlain = plainEnv?.trim();
  if (trimmedPlain) {
    return createHash("sha256").update(trimmedPlain).digest("hex");
  }
  throw new Error(`Defina ${name}_HASH (SHA-256 hex) ou ${name} no ambiente.`);
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL não definida.");
  }
  const nodeEnv = env.NODE_ENV?.trim() || "development";
  const port = Number(env.PORT || 8812);
  const cookieSecure =
    env.COOKIE_SECURE !== undefined
      ? env.COOKIE_SECURE === "true"
      : nodeEnv === "production";

  const entryFeeRaw = Number(env.PITACO_ENTRY_FEE_CENTS || 2000);
  const pitacoEntryFeeCents =
    Number.isFinite(entryFeeRaw) && entryFeeRaw >= 100 ? Math.round(entryFeeRaw) : 2000;

  return {
    port: Number.isFinite(port) && port > 0 ? port : 8812,
    nodeEnv,
    databaseUrl,
    sitePasswordHash: normalizePasswordHash(
      env.SITE_PASSWORD_HASH,
      env.SITE_PASSWORD,
      "SITE_PASSWORD",
    ),
    adminPasswordHash: normalizePasswordHash(
      env.ADMIN_PASSWORD_HASH,
      env.ADMIN_PASSWORD,
      "ADMIN_PASSWORD",
    ),
    cookieSecure,
    geminiApiKey: env.GEMINI_API_KEY?.trim() || undefined,
    geminiModel: env.GEMINI_MODEL?.trim() || undefined,
    livepixClientId: env.LIVEPIX_CLIENT_ID?.trim() || undefined,
    livepixClientSecret: env.LIVEPIX_CLIENT_SECRET?.trim() || undefined,
    livepixWebhookSecret: env.LIVEPIX_WEBHOOK_SECRET?.trim() || undefined,
    livepixPageUrl: env.LIVEPIX_PAGE_URL?.trim().replace(/\/+$/, "") || undefined,
    publicBaseUrl: env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") || undefined,
    pitacoEntryFeeCents,
  };
}
