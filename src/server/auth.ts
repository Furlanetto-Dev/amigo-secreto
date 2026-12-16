import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { AppDb } from "@/server/db/client";
import { sessions } from "@/server/db/schema";

export const GATE_COOKIE = "hs_gate";
export const USER_COOKIE = "hs_session";
export const ADMIN_COOKIE = "hs_admin";

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function verifyPasswordAgainstSha256(plainPassword: string, expectedSha256Hex: string): boolean {
  const actual = Buffer.from(sha256Hex(plainPassword), "utf8");
  const expected = Buffer.from(expectedSha256Hex.toLowerCase(), "utf8");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(actual, expected);
}

export function deterministicDummySalts(usernameLower: string, serverSecretHash: string): {
  authSalt: string;
  keyWrapSalt: string;
} {
  const authSalt = createHash("sha256")
    .update(`dummy-auth:${serverSecretHash}:${usernameLower}`)
    .digest("hex")
    .slice(0, 32);
  const keyWrapSalt = createHash("sha256")
    .update(`dummy-wrap:${serverSecretHash}:${usernameLower}`)
    .digest("hex")
    .slice(0, 32);
  return { authSalt, keyWrapSalt };
}

export async function createSessionToken(
  db: AppDb,
  kind: "gate" | "user" | "admin",
  options: { userId?: string; ttlSeconds: number },
): Promise<string> {
  const rawToken = randomBytes(32).toString("base64url");
  const tokenHash = sha256Hex(rawToken);
  const expiresAt = new Date(Date.now() + options.ttlSeconds * 1000);

  await db.insert(sessions).values({
    id: tokenHash,
    kind,
    userId: options.userId ?? null,
    expiresAt,
  });

  return rawToken;
}

export async function findValidSession(
  db: AppDb,
  kind: "gate" | "user" | "admin",
  rawToken: string | undefined,
) {
  if (!rawToken) return null;
  const tokenHash = sha256Hex(rawToken);
  const [row] = await db
    .select()
    .from(sessions)
    .where(
      and(
        eq(sessions.id, tokenHash),
        eq(sessions.kind, kind),
        gt(sessions.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function revokeSessionToken(db: AppDb, rawToken: string | undefined): Promise<void> {
  if (!rawToken) return;
  const tokenHash = sha256Hex(rawToken);
  await db.delete(sessions).where(eq(sessions.id, tokenHash));
}

export function setAuthCookie(
  c: Context,
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure: boolean,
): void {
  setCookie(c, name, value, {
    httpOnly: true,
    sameSite: "Lax",
    secure,
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export function clearAuthCookie(c: Context, name: string, secure: boolean): void {
  deleteCookie(c, name, {
    path: "/",
    secure,
  });
}

export function readAuthCookie(c: Context, name: string): string | undefined {
  return getCookie(c, name);
}
