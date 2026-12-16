export interface DrawPair<T extends string = string> {
  giverId: T;
  receiverId: T;
}

function secureRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const maxUint32 = 0xffffffff;
  const limit = maxUint32 - ((maxUint32 + 1) % maxExclusive);
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    const val = buf[0] ?? 0;
    if (val <= limit) {
      return val % maxExclusive;
    }
  }
}

/**
 * Gera um sorteio criptograficamente aleatório sem auto-atribuição (derangement).
 * Usa Fisher-Yates com rejection sampling para distribuição uniforme sobre todos os derangements.
 */
export function generateDerangement<T extends string>(ids: readonly T[]): DrawPair<T>[] {
  if (ids.length < 2) {
    throw new Error("É necessário pelo menos 2 participantes para realizar o sorteio.");
  }
  const unique = new Set(ids);
  if (unique.size !== ids.length) {
    throw new Error("IDs de participantes duplicados.");
  }

  for (let attempt = 0; attempt < 2000; attempt += 1) {
    const shuffled = [...ids];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = secureRandomInt(i + 1);
      const tmp = shuffled[i]!;
      shuffled[i] = shuffled[j]!;
      shuffled[j] = tmp;
    }

    let valid = true;
    for (let i = 0; i < ids.length; i += 1) {
      if (ids[i] === shuffled[i]) {
        valid = false;
        break;
      }
    }

    if (valid) {
      return ids.map((giverId, idx) => ({
        giverId,
        receiverId: shuffled[idx]!,
      }));
    }
  }

  // Fallback garantido (Sattolo): ciclo único válido caso rejection sampling dê azar extremo
  const cycle = [...ids];
  for (let i = cycle.length - 1; i > 0; i -= 1) {
    const j = secureRandomInt(i);
    const tmp = cycle[i]!;
    cycle[i] = cycle[j]!;
    cycle[j] = tmp;
  }
  return ids.map((giverId, idx) => ({
    giverId,
    receiverId: cycle[idx]!,
  }));
}
