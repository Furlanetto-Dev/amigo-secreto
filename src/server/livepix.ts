import { z } from "zod";

const LIVEPIX_OAUTH_URL = "https://oauth.livepix.gg/oauth2/token";
const LIVEPIX_API_BASE = "https://api.livepix.gg";
const COMBINED_SCOPES = "account:read messages:read payments:read payments:write webhooks";

export class LivePixError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "LivePixError";
    this.status = status;
  }
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive().optional().default(3600),
});

const accountResponseSchema = z.object({
  data: z.object({
    username: z.string().min(1),
    displayName: z.string().optional(),
  }),
});

const createPaymentResponseSchema = z.object({
  data: z.object({
    reference: z.string().min(1),
    redirectUrl: z.string().url(),
  }),
});

const paymentItemSchema = z.object({
  id: z.string().min(1),
  proof: z.string().optional().default(""),
  reference: z.string().min(1),
  amount: z.number().int().nonnegative(),
  currency: z.string().min(1),
  createdAt: z.string().optional(),
});

const messageItemSchema = z.object({
  id: z.string().min(1),
  proof: z.string().optional().default(""),
  reference: z.string().optional().default(""),
  username: z.string().optional().default(""),
  message: z.string().optional().default(""),
  amount: z.number().int().nonnegative(),
  fee: z.number().int().nonnegative().optional().default(0),
  coverFees: z.boolean().optional().default(false),
  currency: z.string().min(1),
  createdAt: z.string().optional(),
});

const getPaymentResponseSchema = z.object({
  data: paymentItemSchema,
});

const listPaymentsResponseSchema = z.object({
  data: z.array(paymentItemSchema),
});

const getMessageResponseSchema = z.object({
  data: messageItemSchema,
});

const listMessagesResponseSchema = z.object({
  data: z.array(messageItemSchema),
});

const listWebhooksResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string().min(1),
      url: z.string().url(),
      createdAt: z.string().optional(),
    }),
  ),
});

const createWebhookResponseSchema = z.object({
  data: z.object({
    id: z.string().min(1),
  }),
});

export type LivePixPayment = z.infer<typeof paymentItemSchema>;
export type LivePixMessage = z.infer<typeof messageItemSchema>;

export interface LivePixClient {
  getAccount(): Promise<{ username: string; displayName: string }>;
  createPayment(input: {
    amountCents: number;
    redirectUrl: string;
    currency?: string;
  }): Promise<{ reference: string; redirectUrl: string }>;
  getPayment(paymentId: string): Promise<LivePixPayment | null>;
  findPaymentByReference(reference: string): Promise<LivePixPayment | null>;
  getMessage(messageId: string): Promise<LivePixMessage | null>;
  listMessages(limit?: number): Promise<LivePixMessage[]>;
  ensureWebhook(url: string): Promise<{ id: string; url: string; created: boolean }>;
}

export function createLivePixClient(options: {
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}): LivePixClient {
  const fetchFn = options.fetchImpl ?? fetch;
  let cachedToken: { token: string; expiresAt: number } | null = null;
  let cachedAccount: { username: string; displayName: string } | null = null;

  async function getAccessToken(): Promise<string> {
    if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
      return cachedToken.token;
    }

    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: options.clientId,
      client_secret: options.clientSecret,
      scope: COMBINED_SCOPES,
    });

    const res = await fetchFn(LIVEPIX_OAUTH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    });

    if (!res.ok) {
      throw new LivePixError(`Falha na autenticação LivePix (HTTP ${res.status}).`, 502);
    }

    const parsed = tokenResponseSchema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      throw new LivePixError("Resposta OAuth inesperada do LivePix.", 502);
    }

    cachedToken = {
      token: parsed.data.access_token,
      expiresAt: Date.now() + parsed.data.expires_in * 1000,
    };
    return cachedToken.token;
  }

  return {
    async getAccount() {
      if (cachedAccount) return cachedAccount;
      const token = await getAccessToken();
      const res = await fetchFn(`${LIVEPIX_API_BASE}/v2/account`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new LivePixError(`Erro ao consultar conta LivePix (HTTP ${res.status}).`, 502);
      }
      const parsed = accountResponseSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) {
        throw new LivePixError("Resposta inesperada ao consultar conta LivePix.", 502);
      }
      cachedAccount = {
        username: parsed.data.data.username,
        displayName: parsed.data.data.displayName ?? parsed.data.data.username,
      };
      return cachedAccount;
    },

    async createPayment({ amountCents, redirectUrl, currency = "BRL" }) {
      const token = await getAccessToken();
      const res = await fetchFn(`${LIVEPIX_API_BASE}/v2/payments`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: amountCents,
          currency,
          redirectUrl,
        }),
      });

      if (!res.ok) {
        throw new LivePixError(
          `Não foi possível criar cobrança no LivePix (HTTP ${res.status}).`,
          502,
        );
      }

      const parsed = createPaymentResponseSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) {
        throw new LivePixError("Formato inesperado ao criar cobrança no LivePix.", 502);
      }
      return parsed.data.data;
    },

    async getPayment(paymentId: string) {
      const token = await getAccessToken();
      const res = await fetchFn(
        `${LIVEPIX_API_BASE}/v2/payments/${encodeURIComponent(paymentId)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (res.status === 404) return null;
      if (!res.ok) {
        throw new LivePixError(`Erro ao consultar pagamento no LivePix (HTTP ${res.status}).`, 502);
      }
      const parsed = getPaymentResponseSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) {
        throw new LivePixError("Resposta inesperada ao consultar pagamento no LivePix.", 502);
      }
      return parsed.data.data;
    },

    async findPaymentByReference(reference: string) {
      const token = await getAccessToken();
      const params = new URLSearchParams({
        reference,
        currency: "BRL",
        limit: "5",
      });
      const res = await fetchFn(`${LIVEPIX_API_BASE}/v2/payments?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new LivePixError(`Erro ao listar pagamentos no LivePix (HTTP ${res.status}).`, 502);
      }
      const parsed = listPaymentsResponseSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) {
        throw new LivePixError("Resposta inesperada ao buscar pagamento no LivePix.", 502);
      }
      return parsed.data.data.find((item) => item.reference === reference) ?? null;
    },

    async getMessage(messageId: string) {
      const token = await getAccessToken();
      const res = await fetchFn(
        `${LIVEPIX_API_BASE}/v2/messages/${encodeURIComponent(messageId)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (res.status === 404) return null;
      if (!res.ok) {
        throw new LivePixError(`Erro ao consultar mensagem no LivePix (HTTP ${res.status}).`, 502);
      }
      const parsed = getMessageResponseSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) {
        throw new LivePixError("Resposta inesperada ao consultar mensagem no LivePix.", 502);
      }
      return parsed.data.data;
    },

    async listMessages(limit = 50) {
      const token = await getAccessToken();
      const params = new URLSearchParams({
        currency: "BRL",
        limit: String(Math.min(100, Math.max(1, limit))),
      });
      const res = await fetchFn(`${LIVEPIX_API_BASE}/v2/messages?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new LivePixError(`Erro ao listar mensagens no LivePix (HTTP ${res.status}).`, 502);
      }
      const parsed = listMessagesResponseSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) {
        throw new LivePixError("Resposta inesperada ao listar mensagens no LivePix.", 502);
      }
      return parsed.data.data;
    },

    async ensureWebhook(url: string) {
      const token = await getAccessToken();
      const listRes = await fetchFn(`${LIVEPIX_API_BASE}/v2/webhooks`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!listRes.ok) {
        throw new LivePixError(`Erro ao listar webhooks do LivePix (HTTP ${listRes.status}).`, 502);
      }
      const listParsed = listWebhooksResponseSchema.safeParse(
        await listRes.json().catch(() => null),
      );
      if (listParsed.success) {
        const existing = listParsed.data.data.find((w) => w.url === url);
        if (existing) {
          return { id: existing.id, url: existing.url, created: false };
        }
      }

      const createRes = await fetchFn(`${LIVEPIX_API_BASE}/v2/webhooks`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url }),
      });
      if (!createRes.ok) {
        throw new LivePixError(
          `Erro ao registrar webhook no LivePix (HTTP ${createRes.status}).`,
          502,
        );
      }
      const createParsed = createWebhookResponseSchema.safeParse(
        await createRes.json().catch(() => null),
      );
      if (!createParsed.success) {
        throw new LivePixError("Resposta inesperada ao criar webhook no LivePix.", 502);
      }
      return { id: createParsed.data.data.id, url, created: true };
    },
  };
}
