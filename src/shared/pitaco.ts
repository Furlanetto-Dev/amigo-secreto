import type { PitacoGuessMap, PitacoRankingRow } from "@/shared/types";

export interface PitacoValidationContext {
  participantIds: string[];
  ownUserId: string;
  ownTargetId: string;
}

export function validatePitacoGuesses(
  guesses: PitacoGuessMap,
  ctx: PitacoValidationContext,
): { ok: true; normalized: PitacoGuessMap } | { ok: false; error: string } {
  const idSet = new Set(ctx.participantIds);
  const editableGivers = ctx.participantIds.filter((id) => id !== ctx.ownUserId);

  if (editableGivers.length === 0) {
    return { ok: false, error: "Participantes insuficientes para o Pitaco." };
  }

  const normalized: PitacoGuessMap = {};
  const usedReceivers = new Set<string>();

  for (const giverId of editableGivers) {
    const receiverId = guesses[giverId];
    if (!receiverId || typeof receiverId !== "string") {
      return { ok: false, error: "Preencha todos os pares antes de salvar o seu Pitaco." };
    }
    if (!idSet.has(receiverId)) {
      return { ok: false, error: "Um dos participantes selecionados não existe no sorteio." };
    }
    if (receiverId === giverId) {
      return { ok: false, error: "Ninguém pode tirar a si mesmo no sorteio." };
    }
    if (receiverId === ctx.ownTargetId) {
      return { ok: false, error: "Quem você tirou já está travado no seu próprio par." };
    }
    if (usedReceivers.has(receiverId)) {
      return { ok: false, error: "Cada participante só pode ser tirado por uma única pessoa." };
    }
    usedReceivers.add(receiverId);
    normalized[giverId] = receiverId;
  }

  // Garante que não há chaves extras desconhecidas
  for (const key of Object.keys(guesses)) {
    if (key === ctx.ownUserId) continue;
    if (!idSet.has(key)) {
      return { ok: false, error: "Chave de participante inválida nos palpites." };
    }
  }

  return { ok: true, normalized };
}

export function areGuessesEqual(
  a: PitacoGuessMap | null | undefined,
  b: PitacoGuessMap | null | undefined,
): boolean {
  if (!a || !b) return false;
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const k = keysA[i]!;
    if (k !== keysB[i] || a[k] !== b[k]) return false;
  }
  return true;
}

export function scorePitacoRanking(params: {
  entries: Array<{
    userId: string;
    username: string;
    guesses: PitacoGuessMap | null;
    guessesSavedAt: string | null;
  }>;
  officialDraws: Array<{ giverId: string; receiverId: string }>;
}): PitacoRankingRow[] {
  const drawMap = new Map(params.officialDraws.map((d) => [d.giverId, d.receiverId]));
  const totalPossible = Math.max(0, params.officialDraws.length - 1);

  const scored = params.entries.map((entry) => {
    let correctCount = 0;
    if (entry.guesses) {
      for (const [giverId, guessedReceiverId] of Object.entries(entry.guesses)) {
        if (giverId === entry.userId) continue;
        if (drawMap.get(giverId) === guessedReceiverId) {
          correctCount += 1;
        }
      }
    }
    return {
      userId: entry.userId,
      username: entry.username,
      correctCount,
      totalPossible,
      guessesSavedAt: entry.guessesSavedAt,
      hasGuesses: Boolean(entry.guesses && entry.guessesSavedAt),
      guesses: entry.guesses,
    };
  });

  // Ordena por:
  // 1) Quem enviou palpite vem antes de quem não enviou
  // 2) Maior número de acertos
  // 3) Desempate: quem salvou a versão vencedora primeiro (menor guessesSavedAt)
  scored.sort((a, b) => {
    if (a.hasGuesses !== b.hasGuesses) return a.hasGuesses ? -1 : 1;
    if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
    const tA = a.guessesSavedAt ? Date.parse(a.guessesSavedAt) : Number.POSITIVE_INFINITY;
    const tB = b.guessesSavedAt ? Date.parse(b.guessesSavedAt) : Number.POSITIVE_INFINITY;
    if (tA !== tB) return tA - tB;
    return a.username.localeCompare(b.username, "pt-BR");
  });

  return scored.map((row, idx) => ({
    rank: idx + 1,
    userId: row.userId,
    username: row.username,
    correctCount: row.correctCount,
    totalPossible: row.totalPossible,
    guessesSavedAt: row.guessesSavedAt,
    isWinner: idx === 0 && row.hasGuesses,
    guesses: row.guesses,
  }));
}

export function normalizePitacoNick(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/^@+/, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export function matchLivePixMessageToUser<T extends { id: string; username: string }>(
  msg: { username: string; message?: string },
  participants: T[],
): T | null {
  const senderNorm = normalizePitacoNick(msg.username || "");
  if (senderNorm) {
    const exact = participants.find((u) => normalizePitacoNick(u.username) === senderNorm);
    if (exact) return exact;
  }

  // Fallback: usuário digitou o próprio nick no corpo da mensagem
  const bodyNorm = normalizePitacoNick(msg.message || "");
  if (bodyNorm) {
    const exactBody = participants.find((u) => normalizePitacoNick(u.username) === bodyNorm);
    if (exactBody) return exactBody;

    // Palavra inteira única na mensagem (evita falsos positivos se bater com mais de 1 participante)
    const tokenMatches = participants.filter((u) => {
      const nick = normalizePitacoNick(u.username);
      if (nick.length < 2) return false;
      const escaped = nick.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(bodyNorm);
    });
    if (tokenMatches.length === 1) return tokenMatches[0]!;
  }

  return null;
}
