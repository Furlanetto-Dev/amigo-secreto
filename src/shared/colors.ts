export const PERSON_COLORS = [
  "#f2a37a", // tangerina
  "#f09ac4", // chiclete
  "#6fd8b2", // menta
  "#efd27a", // sol
  "#7fbef2", // céu
  "#b9dc7c", // lima
  "#d9a8f2", // orquídea
  "#d9c3a3", // areia
] as const;

export function personColor(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % PERSON_COLORS.length;
  return PERSON_COLORS[index] ?? PERSON_COLORS[0];
}

export function personInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return (parts[0] ?? "?").slice(0, 2).toUpperCase();
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}
