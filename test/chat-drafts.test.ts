import { describe, expect, test } from "bun:test";
import {
  clearUserChatDrafts,
  loadChatDraft,
  loadChatPreview,
  loadLastChatChannel,
  saveChatDraft,
  saveChatPreview,
  saveLastChatChannel,
} from "@/web/lib/chatDrafts";

function createMemoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

describe("chatDrafts storage", () => {
  test("isola rascunhos por usuário e por canal, e remove quando vazio", () => {
    const store = createMemoryStorage();

    saveChatDraft("user-a", "target", "oi amigo", store);
    saveChatDraft("user-a", "santa", "valeu!", store);
    saveChatDraft("user-b", "target", "outra pessoa", store);

    expect(loadChatDraft("user-a", "target", store)).toBe("oi amigo");
    expect(loadChatDraft("user-a", "santa", store)).toBe("valeu!");
    expect(loadChatDraft("user-b", "target", store)).toBe("outra pessoa");

    saveChatDraft("user-a", "target", "", store);
    expect(loadChatDraft("user-a", "target", store)).toBe("");
    expect(loadChatDraft("user-a", "santa", store)).toBe("valeu!");
  });

  test("persiste prévia da IA, último canal ativo e limpa tudo no logout", () => {
    const store = createMemoryStorage();

    saveLastChatChannel("user-a", "santa", store);
    expect(loadLastChatChannel("user-a", store)).toBe("santa");
    expect(loadLastChatChannel("user-b", store)).toBe("target");

    const preview = {
      original: "fala mano",
      rewritten: "Olá.",
      edited: "Olá, tudo bem?",
      riskLevel: "medium" as const,
      warnings: ["Gíria removida."],
    };
    saveChatPreview("user-a", preview, store);
    expect(loadChatPreview("user-a", store)).toEqual(preview);

    saveChatDraft("user-a", "target", "fala mano", store);
    clearUserChatDrafts("user-a", store);

    expect(loadChatDraft("user-a", "target", store)).toBe("");
    expect(loadChatPreview("user-a", store)).toBeNull();
    expect(loadLastChatChannel("user-a", store)).toBe("target");
  });
});
