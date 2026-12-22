import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  ChatSenderRole,
  EncryptedEnvelope,
  EncryptedPrivateKeyBlob,
  EventPhase,
  GiftSentStatus,
  KeyMode,
} from "@/shared/types";

export const eventState = pgTable("event_state", {
  id: integer("id").primaryKey(),
  phase: text("phase").$type<EventPhase>().notNull().default("open"),
  drawnAt: timestamp("drawn_at", { withTimezone: true }),
  countdownAt: timestamp("countdown_at", { withTimezone: true }),
  revealAt: timestamp("reveal_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  username: text("username").notNull(),
  usernameLower: text("username_lower").notNull().unique(),
  authHash: text("auth_hash").notNull(),
  authSalt: text("auth_salt").notNull(),
  keyWrapSalt: text("key_wrap_salt").notNull(),
  keyMode: text("key_mode").$type<KeyMode>().notNull().default("managed"),
  publicKeyPem: text("public_key_pem").notNull(),
  publicKeyFingerprint: text("public_key_fingerprint").notNull(),
  encryptedPrivateKey: jsonb("encrypted_private_key").$type<EncryptedPrivateKeyBlob | null>(),
  draftEncryptedProfile: jsonb("draft_encrypted_profile").$type<EncryptedEnvelope | null>(),
  draftUpdatedAt: timestamp("draft_updated_at", { withTimezone: true }),
  encryptedProfile: jsonb("encrypted_profile").$type<EncryptedEnvelope | null>(),
  profileUpdatedAt: timestamp("profile_updated_at", { withTimezone: true }),
  giftSentStatus: text("gift_sent_status").$type<GiftSentStatus>().notNull().default("none"),
  giftReceived: boolean("gift_received").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const draws = pgTable(
  "draws",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    giverId: uuid("giver_id")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    receiverId: uuid("receiver_id")
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("draws_no_self_draw", sql`${table.giverId} <> ${table.receiverId}`)],
);

export const chatMessages = pgTable(
  "chat_messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    drawId: uuid("draw_id")
      .notNull()
      .references(() => draws.id, { onDelete: "cascade" }),
    senderRole: text("sender_role").$type<ChatSenderRole>().notNull(),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("chat_messages_draw_created_idx").on(table.drawId, table.createdAt)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    kind: text("kind").$type<"gate" | "user" | "admin">().notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("sessions_expires_at_idx").on(table.expiresAt),
    index("sessions_user_id_idx").on(table.userId),
  ],
);

export const passwordResetTokens = pgTable(
  "password_reset_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("password_reset_tokens_user_idx").on(table.userId)],
);
