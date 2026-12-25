import type {
  AdminPitacoOverview,
  BuildMeta,
  ChatAnonymizeResponse,
  ChatChannel,
  ChatMessageDto,
  EncryptedEnvelope,
  EncryptedPrivateKeyBlob,
  EventPhase,
  GiftSentStatus,
  KeyMode,
  MeResponse,
  PitacoGuessMap,
  PitacoStateResponse,
  PublicParticipant,
} from "@/shared/types";

const WRAP_KEY_STORAGE_KEY = "hs_wrap_key_v1";

export function saveSessionWrapKey(b64: string): void {
  try {
    localStorage.setItem(WRAP_KEY_STORAGE_KEY, b64);
  } catch {
    // localStorage indisponível
  }
  try {
    sessionStorage.removeItem(WRAP_KEY_STORAGE_KEY);
  } catch {
    // ignora
  }
}

export function loadSessionWrapKey(): string | null {
  try {
    const persisted = localStorage.getItem(WRAP_KEY_STORAGE_KEY);
    if (persisted) return persisted;
  } catch {
    // localStorage indisponível
  }
  try {
    const legacy = sessionStorage.getItem(WRAP_KEY_STORAGE_KEY);
    if (legacy) {
      try {
        localStorage.setItem(WRAP_KEY_STORAGE_KEY, legacy);
        sessionStorage.removeItem(WRAP_KEY_STORAGE_KEY);
      } catch {
        // ignora
      }
      return legacy;
    }
  } catch {
    // sessionStorage indisponível
  }
  return null;
}

export function clearSessionWrapKey(): void {
  try {
    localStorage.removeItem(WRAP_KEY_STORAGE_KEY);
  } catch {
    // ignora
  }
  try {
    sessionStorage.removeItem(WRAP_KEY_STORAGE_KEY);
  } catch {
    // ignora
  }
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const data = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) {
    throw new ApiError(data?.error ?? `Erro HTTP ${res.status}`, res.status);
  }
  return data as T;
}

export const api = {
  getBuildMeta: () => request<BuildMeta>("/api/build-meta"),

  getStatus: () =>
    request<{
      gateUnlocked: boolean;
      authenticated: boolean;
      phase: EventPhase;
      countdownAt: string | null;
      revealAt: string | null;
      participantCount?: number;
    }>("/api/status"),

  unlockGate: (password: string) =>
    request<{ ok: true }>("/api/gate/unlock", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),

  lockGate: () =>
    request<{ ok: true }>("/api/gate/lock", {
      method: "POST",
    }),

  authChallenge: (username: string) =>
    request<{ authSalt: string; keyWrapSalt: string; keyMode: KeyMode }>("/api/auth/challenge", {
      method: "POST",
      body: JSON.stringify({ username }),
    }),

  register: (body: {
    username: string;
    authVerifier: string;
    authSalt: string;
    keyWrapSalt: string;
    keyMode: KeyMode;
    publicKeyPem: string;
    encryptedPrivateKey: EncryptedPrivateKeyBlob | null;
  }) =>
    request<{ ok: true; id: string; username: string }>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  login: (body: { username: string; authVerifier: string }) =>
    request<{ ok: true }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  logout: () =>
    request<{ ok: true }>("/api/auth/logout", {
      method: "POST",
    }),

  getPasswordResetInfo: (token: string) =>
    request<{
      username: string;
      keyMode: KeyMode;
      phase: EventPhase;
      expiresAt: string;
      publicKeyPem: string;
      encryptedPrivateKey: EncryptedPrivateKeyBlob | null;
    }>(`/api/auth/reset-password/${encodeURIComponent(token)}`),

  completePasswordReset: (body: {
    token: string;
    authVerifier: string;
    authSalt: string;
    keyWrapSalt: string;
    keyMode: KeyMode;
    publicKeyPem: string;
    encryptedPrivateKey: EncryptedPrivateKeyBlob | null;
  }) =>
    request<{ ok: true; username: string; phase: EventPhase }>("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(body),
    }),

  getMe: () => request<MeResponse>("/api/me"),

  saveDraftProfile: (envelope: EncryptedEnvelope) =>
    request<{ ok: true; draftUpdatedAt: string }>("/api/profile/draft", {
      method: "PUT",
      body: JSON.stringify(envelope),
    }),

  saveEncryptedProfile: (envelope: EncryptedEnvelope) =>
    request<{ ok: true; profileUpdatedAt: string }>("/api/profile/encrypted", {
      method: "PUT",
      body: JSON.stringify(envelope),
    }),

  updateGiftStatus: (body: { giftSentStatus?: GiftSentStatus; giftReceived?: boolean }) =>
    request<{ ok: true; giftSentStatus: GiftSentStatus; giftReceived: boolean }>("/api/me/status", {
      method: "PUT",
      body: JSON.stringify(body),
    }),

  getChat: (channel: ChatChannel) =>
    request<{ messages: ChatMessageDto[]; anonymizerEnabled?: boolean }>(`/api/chat/${channel}`),

  anonymizeTargetChatMessage: (body: string) =>
    request<ChatAnonymizeResponse>("/api/chat/target/anonymize", {
      method: "POST",
      body: JSON.stringify({ body }),
    }),

  sendChatMessage: (channel: ChatChannel, body: string) =>
    request<{ message: ChatMessageDto }>(`/api/chat/${channel}`, {
      method: "POST",
      body: JSON.stringify({ body }),
    }),

  getPitaco: () => request<PitacoStateResponse>("/api/pitaco"),

  createPitacoCheckout: () =>
    request<{ reference: string; checkoutUrl: string }>("/api/pitaco/checkout", {
      method: "POST",
    }),

  syncPitacoPayment: () =>
    request<{ paid: boolean }>("/api/pitaco/sync-payment", {
      method: "POST",
    }),

  savePitacoGuesses: (guesses: PitacoGuessMap) =>
    request<{ ok: true; guessesSavedAt: string | null }>("/api/pitaco/guesses", {
      method: "PUT",
      body: JSON.stringify({ guesses }),
    }),

  adminLogin: (password: string) =>
    request<{ ok: true }>("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({ password }),
    }),

  adminLogout: () =>
    request<{ ok: true }>("/api/admin/logout", {
      method: "POST",
    }),

  adminOverview: () =>
    request<{
      phase: EventPhase;
      drawnAt: string | null;
      countdownAt: string | null;
      revealAt: string | null;
      participants: PublicParticipant[];
      pitaco: AdminPitacoOverview;
    }>("/api/admin/overview"),

  adminGrantPitaco: (id: string) =>
    request<{ ok: true; username: string }>(`/api/admin/pitaco/participants/${id}/grant`, {
      method: "POST",
    }),

  adminRevokePitaco: (id: string) =>
    request<{ ok: true }>(`/api/admin/pitaco/participants/${id}/grant`, {
      method: "DELETE",
    }),

  adminSetPitacoLock: (locked: boolean) =>
    request<{ ok: true; lockedAt: string | null }>("/api/admin/pitaco/lock", {
      method: "POST",
      body: JSON.stringify({ locked }),
    }),

  adminSetPitacoReveal: (revealed: boolean, confirm?: string) =>
    request<{ ok: true; lockedAt: string | null; revealedAt: string | null }>(
      "/api/admin/pitaco/reveal",
      {
        method: "POST",
        body: JSON.stringify({ revealed, confirm }),
      },
    ),

  adminSetPitacoPot: (potCents: number | null) =>
    request<{
      ok: true;
      potCents: number;
      realPotCents: number;
      potOverrideCents: number | null;
    }>("/api/admin/pitaco/pot", {
      method: "PUT",
      body: JSON.stringify({ potCents }),
    }),

  adminRegisterLivePixWebhook: () =>
    request<{ ok: true; id: string; created: boolean; url: string }>(
      "/api/admin/pitaco/register-webhook",
      {
        method: "POST",
      },
    ),

  adminSetTimers: (body: { countdownAt?: string | null; revealAt?: string | null }) =>
    request<{ ok: true; countdownAt: string | null; revealAt: string | null }>(
      "/api/admin/countdown",
      {
        method: "PUT",
        body: JSON.stringify(body),
      },
    ),

  adminDeleteParticipant: (id: string) =>
    request<{ ok: true }>(`/api/admin/participants/${id}`, {
      method: "DELETE",
    }),

  adminCreateResetLink: (id: string) =>
    request<{
      token: string;
      username: string;
      path: string;
      expiresAt: string;
    }>(`/api/admin/participants/${id}/reset-link`, {
      method: "POST",
    }),

  adminDraw: () =>
    request<{ ok: true; count: number }>("/api/admin/draw", {
      method: "POST",
    }),

  adminReset: (confirm: string) =>
    request<{ ok: true }>("/api/admin/reset", {
      method: "POST",
      body: JSON.stringify({ confirm }),
    }),
};
