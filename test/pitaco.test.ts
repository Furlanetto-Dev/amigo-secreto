import { describe, expect, test } from "bun:test";
import { createLivePixClient } from "@/server/livepix";
import {
  areGuessesEqual,
  matchLivePixMessageToUser,
  scorePitacoRanking,
  validatePitacoGuesses,
} from "@/shared/pitaco";

describe("Pitaco validation and scoring", () => {
  const ids = ["u1", "u2", "u3", "u4"];

  test("validates full and partial guesses excluding own draw", () => {
    const full = validatePitacoGuesses(
      { u2: "u3", u3: "u4", u4: "u1" },
      { participantIds: ids, ownUserId: "u1", ownTargetId: "u2" },
    );
    expect(full.ok).toBe(true);
    if (full.ok) {
      expect(full.normalized).toEqual({ u2: "u3", u3: "u4", u4: "u1" });
    }

    const partial = validatePitacoGuesses(
      { u2: "u3" },
      { participantIds: ids, ownUserId: "u1", ownTargetId: "u2" },
    );
    expect(partial.ok).toBe(true);
    if (partial.ok) {
      expect(partial.normalized).toEqual({ u2: "u3" });
    }

    const empty = validatePitacoGuesses(
      {},
      { participantIds: ids, ownUserId: "u1", ownTargetId: "u2" },
    );
    expect(empty.ok).toBe(true);
    if (empty.ok) {
      expect(empty.normalized).toEqual({});
    }
  });

  test("rejects self-draw, duplicate receiver, and assigning own target", () => {
    const selfDraw = validatePitacoGuesses(
      { u2: "u2", u3: "u4", u4: "u1" },
      { participantIds: ids, ownUserId: "u1", ownTargetId: "u2" },
    );
    expect(selfDraw.ok).toBe(false);

    const dup = validatePitacoGuesses(
      { u2: "u4", u3: "u4", u4: "u1" },
      { participantIds: ids, ownUserId: "u1", ownTargetId: "u2" },
    );
    expect(dup.ok).toBe(false);

    const ownTarget = validatePitacoGuesses(
      { u2: "u3", u3: "u2", u4: "u1" },
      { participantIds: ids, ownUserId: "u1", ownTargetId: "u2" },
    );
    expect(ownTarget.ok).toBe(false);
  });

  test("areGuessesEqual detects identical maps regardless of key order", () => {
    expect(areGuessesEqual({ a: "1", b: "2" }, { b: "2", a: "1" })).toBe(true);
    expect(areGuessesEqual({ a: "1", b: "2" }, { a: "1", b: "3" })).toBe(false);
  });

  test("scores ranking accurately and breaks ties by earliest guessesSavedAt", () => {
    const officialDraws = [
      { giverId: "u1", receiverId: "u2" },
      { giverId: "u2", receiverId: "u3" },
      { giverId: "u3", receiverId: "u4" },
      { giverId: "u4", receiverId: "u1" },
    ];

    const ranking = scorePitacoRanking({
      officialDraws,
      entries: [
        {
          userId: "u2",
          username: "Maria",
          guesses: { u1: "u2", u3: "u4", u4: "u1" }, // 3/3 hits, saved later
          guessesSavedAt: "2026-12-23T15:00:00.000Z",
        },
        {
          userId: "u1",
          username: "Jorge",
          guesses: { u2: "u3", u3: "u4", u4: "u1" }, // 3/3 hits, saved earlier -> wins tie
          guessesSavedAt: "2026-12-23T14:00:00.000Z",
        },
        {
          userId: "u3",
          username: "Moltt",
          guesses: { u1: "u4", u2: "u1", u4: "u2" }, // 0/3 hits
          guessesSavedAt: "2026-12-23T13:00:00.000Z",
        },
        {
          userId: "u4",
          username: "Ana",
          guesses: null,
          guessesSavedAt: null,
        },
      ],
    });

    expect(ranking.map((r) => [r.rank, r.username, r.correctCount, r.isWinner])).toEqual([
      [1, "Jorge", 3, true],
      [2, "Maria", 3, false],
      [3, "Moltt", 0, false],
      [4, "Ana", 0, false],
    ]);
  });

  test("matchLivePixMessageToUser matches by normalized nick or unique mention in message", () => {
    const users = [
      { id: "1", username: "Jorge" },
      { id: "2", username: "Letícia" },
      { id: "3", username: "Moltt" },
    ];
    expect(matchLivePixMessageToUser({ username: "  @jorge  " }, users)?.id).toBe("1");
    expect(matchLivePixMessageToUser({ username: "leticia" }, users)?.id).toBe("2");
    expect(
      matchLivePixMessageToUser({ username: "anonimo", message: "pix do moltt pro bolao" }, users)
        ?.id,
    ).toBe("3");
    expect(
      matchLivePixMessageToUser({ username: "desconhecido", message: "oi" }, users),
    ).toBeNull();
  });
});

describe("createLivePixClient", () => {
  test("authenticates via OAuth client_credentials, creates checkout, fetches payment and ensures webhook", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      calls.push({ url, method });

      if (url.includes("oauth.livepix.gg/oauth2/token")) {
        return new Response(JSON.stringify({ access_token: "tok-123", expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url.endsWith("/v2/payments") && method === "POST") {
        const body = JSON.parse(String(init?.body)) as { amount: number; currency: string };
        expect(body.amount).toBe(2000);
        expect(body.currency).toBe("BRL");
        return new Response(
          JSON.stringify({
            data: { reference: "ref-abc", redirectUrl: "https://checkout.livepix.gg/ref-abc" },
          }),
          { status: 201 },
        );
      }
      if (url.includes("/v2/payments/pay-1")) {
        return new Response(
          JSON.stringify({
            data: {
              id: "pay-1",
              proof: "E123",
              reference: "ref-abc",
              amount: 2000,
              currency: "BRL",
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith("/v2/webhooks") && method === "GET") {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (url.endsWith("/v2/webhooks") && method === "POST") {
        return new Response(JSON.stringify({ data: { id: "wh-1" } }), { status: 201 });
      }
      return new Response("Not found", { status: 404 });
    }) as typeof fetch;

    const client = createLivePixClient({
      clientId: "cid-1",
      clientSecret: "csec-1",
      fetchImpl: mockFetch,
    });

    const created = await client.createPayment({
      amountCents: 2000,
      redirectUrl: "https://amigosecreto.furlanetto.me/?tab=pitaco&pitaco=paid",
    });
    expect(created.reference).toBe("ref-abc");

    const payment = await client.getPayment("pay-1");
    expect(payment?.amount).toBe(2000);

    const wh = await client.ensureWebhook("https://amigosecreto.furlanetto.me/api/webhooks/livepix");
    expect(wh.id).toBe("wh-1");
    expect(wh.created).toBe(true);
    expect(calls.length).toBeGreaterThanOrEqual(5);
  });
});
