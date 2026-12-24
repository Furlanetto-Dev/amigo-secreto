import { z } from "zod";

const LIVEPIX_OAUTH_URL = "https://oauth.livepix.gg/oauth2/token";
const LIVEPIX_API_BASE = "https://api.livepix.gg";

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

const getPaymentResponseSchema = z.object({
  data: paymentItemSchema,
});

const listPaymentsResponseSchema = z.object({
  data: z.array(paymentItemSchema),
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

export interface LivePixClient {
  createPayment(input: {
    amountCents: number;
    redirectUrl: string;
    currency?: string;
  }): Promise<{ reference: string; redirectUrl: string }>;
  getPayment(paymentId: string): Promise<LivePixPayment | null>;
  findPaymentByReference(reference: string): Promise<LivePixPayment | null>;
  ensureWebhook(url: string): Promise<{ id: string; url: string; created: boolean }>;
}

export function createLivePixClient(options: {
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
}): LivePixClient {
  const fetchFn = options.fetchImpl ?? fetch;
  const tokenCache = new Map<string, { token: string; expiresAt: number }>();

  async function getAccessToken(scope: string): Promise<string> {
    const cached = tokenCache.get(scope);
    if (cached && cached.expiresAt > Date.now() + 60_000) {
      return cached.token;
    }

    const body = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: options.clientId,
      client_secret: options.clientSecret,
      scope,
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

    tokenCache.set(scope, {
      token: parsed.data.access_token,
      expiresAt: Date.now() + parsed.data.expires_in * 1000,
    });
    return parsed.data.access_token;
  }

  return {
    async createPayment({ amountCents, redirectUrl, currency = "BRL" }) {
      const token = await getAccessToken("payments:write");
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
        throw new LivePixError(`Não foi possível criar cobrança no LivePix (HTTP ${res.status}).`, 502);
      }

      const parsed = createPaymentResponseSchema.safeParse(await res.json().catch(() => null));
      if (!parsed.success) {
        throw new LivePixError("Formato inesperado ao criar cobrança no LivePix.", 502);
      }
      return parsed.data.data;
    },

    async getPayment(paymentId: string) {
      const token = await getAccessToken("payments:read");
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
      const token = await getAccessToken("payments:read");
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

    async ensureWebhook(url: string) {
      const token = await getAccessToken("webhooks");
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
