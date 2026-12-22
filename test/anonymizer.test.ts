import { describe, expect, test } from "bun:test";
import {
  AnonymizerError,
  createGeminiAnonymizer,
  createUserRateLimiter,
  DEFAULT_GEMINI_MODEL,
} from "@/server/anonymizer";

describe("createGeminiAnonymizer", () => {
  test("envia cabeçalho x-goog-api-key, encapsula mensagem e valida JSON retornado", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;

    const fakeFetch = async (input: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      rewritten: "Olá. Você prefere camiseta preta ou branca?",
                      riskLevel: "high",
                      warnings: [
                        "Nome próprio removido.",
                        "Gírias removidas.",
                        "Emojis removidos.",
                        "Aviso extra que deve ser truncado.",
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const anonymize = createGeminiAnonymizer({
      apiKey: "test-key-123",
      fetchImpl: fakeFetch,
    });

    const result = await anonymize("  fala mano kkk camiseta preta ou branca? ass: paulo 🔥 ");

    expect(capturedUrl).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${DEFAULT_GEMINI_MODEL}:generateContent`,
    );
    expect(capturedUrl).not.toContain("test-key-123");
    expect((capturedInit?.headers as Record<string, string>)["x-goog-api-key"]).toBe("test-key-123");
    const sentBody = JSON.parse(String(capturedInit?.body));
    expect(sentBody.contents[0].parts[0].text).toBe(
      "<mensagem>\nfala mano kkk camiseta preta ou branca? ass: paulo 🔥\n</mensagem>",
    );

    expect(result).toEqual({
      original: "fala mano kkk camiseta preta ou branca? ass: paulo 🔥",
      rewritten: "Olá. Você prefere camiseta preta ou branca?",
      riskLevel: "high",
      warnings: ["Nome próprio removido.", "Gírias removidas.", "Emojis removidos."],
    });
  });

  test("lança AnonymizerError 502 quando a API retorna erro HTTP ou JSON inválido", async () => {
    const errorFetch = async () =>
      new Response(JSON.stringify({ error: { message: "quota" } }), { status: 429 });

    const anonymizeErr = createGeminiAnonymizer({
      apiKey: "test-key",
      fetchImpl: errorFetch,
    });

    await expect(anonymizeErr("oi")).rejects.toBeInstanceOf(AnonymizerError);

    const badJsonFetch = async () =>
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "nao-eh-json" }] } }],
        }),
        { status: 200 },
      );

    const anonymizeBadJson = createGeminiAnonymizer({
      apiKey: "test-key",
      fetchImpl: badJsonFetch,
    });

    await expect(anonymizeBadJson("oi")).rejects.toBeInstanceOf(AnonymizerError);
  });
});

describe("createUserRateLimiter", () => {
  test("bloqueia após atingir o limite dentro da janela e libera depois", () => {
    let now = 10_000;
    const limiter = createUserRateLimiter({
      maxRequests: 2,
      windowMs: 60_000,
      now: () => now,
    });

    expect(limiter.consume("u1")).toBe(true);
    expect(limiter.consume("u1")).toBe(true);
    expect(limiter.consume("u1")).toBe(false);
    expect(limiter.consume("u2")).toBe(true);

    now += 61_000;
    expect(limiter.consume("u1")).toBe(true);
  });
});
