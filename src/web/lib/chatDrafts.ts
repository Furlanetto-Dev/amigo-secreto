import type { ChatChannel, ChatRiskLevel } from "@/shared/types";

export interface StoredChatPreview {
  original: string;
  rewritten: string;
  edited: string;
  riskLevel: ChatRiskLevel;
  warnings: string[];
}

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const DRAFT_PREFIX = "hs_chat_draft_v1";
const PREVIEW_PREFIX = "hs_chat_preview_v1";
const CHANNEL_PREFIX = "hs_chat_channel_v1";

function getStorage(override?: StorageLike): StorageLike | null {
  if (override) return override;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function draftKey(userId: string, channel: ChatChannel): string {
  return `${DRAFT_PREFIX}:${userId}:${channel}`;
}

function previewKey(userId: string): string {
  return `${PREVIEW_PREFIX}:${userId}:target`;
}

function channelKey(userId: string): string {
  return `${CHANNEL_PREFIX}:${userId}`;
}

export function loadChatDraft(
  userId: string,
  channel: ChatChannel,
  storage?: StorageLike,
): string {
  const store = getStorage(storage);
  if (!store) return "";
  try {
    return store.getItem(draftKey(userId, channel)) ?? "";
  } catch {
    return "";
  }
}

export function saveChatDraft(
  userId: string,
  channel: ChatChannel,
  value: string,
  storage?: StorageLike,
): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    if (value.length === 0) {
      store.removeItem(draftKey(userId, channel));
    } else {
      store.setItem(draftKey(userId, channel), value);
    }
  } catch {
    // localStorage indisponível ou cheio
  }
}

export function loadChatPreview(
  userId: string,
  storage?: StorageLike,
): StoredChatPreview | null {
  const store = getStorage(storage);
  if (!store) return null;
  try {
    const raw = store.getItem(previewKey(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredChatPreview>;
    if (
      typeof parsed.original !== "string" ||
      typeof parsed.rewritten !== "string" ||
      typeof parsed.edited !== "string" ||
      (parsed.riskLevel !== "low" &&
        parsed.riskLevel !== "medium" &&
        parsed.riskLevel !== "high") ||
      !Array.isArray(parsed.warnings)
    ) {
      return null;
    }
    return {
      original: parsed.original,
      rewritten: parsed.rewritten,
      edited: parsed.edited,
      riskLevel: parsed.riskLevel,
      warnings: parsed.warnings.filter((w): w is string => typeof w === "string"),
    };
  } catch {
    return null;
  }
}

export function saveChatPreview(
  userId: string,
  preview: StoredChatPreview | null,
  storage?: StorageLike,
): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    if (!preview) {
      store.removeItem(previewKey(userId));
    } else {
      store.setItem(previewKey(userId), JSON.stringify(preview));
    }
  } catch {
    // localStorage indisponível ou cheio
  }
}

export function loadLastChatChannel(
  userId: string,
  storage?: StorageLike,
): ChatChannel {
  const store = getStorage(storage);
  if (!store) return "target";
  try {
    const raw = store.getItem(channelKey(userId));
    return raw === "santa" ? "santa" : "target";
  } catch {
    return "target";
  }
}

export function saveLastChatChannel(
  userId: string,
  channel: ChatChannel,
  storage?: StorageLike,
): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    store.setItem(channelKey(userId), channel);
  } catch {
    // ignora
  }
}

export function clearUserChatDrafts(userId: string, storage?: StorageLike): void {
  const store = getStorage(storage);
  if (!store) return;
  try {
    store.removeItem(draftKey(userId, "target"));
    store.removeItem(draftKey(userId, "santa"));
    store.removeItem(previewKey(userId));
    store.removeItem(channelKey(userId));
  } catch {
    // ignora
  }
}
