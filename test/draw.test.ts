import { describe, expect, test } from "bun:test";
import { generateDerangement } from "@/shared/draw";

describe("generateDerangement", () => {
  test("throws when fewer than 2 participants", () => {
    expect(() => generateDerangement([])).toThrow();
    expect(() => generateDerangement(["a"])).toThrow();
  });

  test("handles exactly 2 participants", () => {
    const pairs = generateDerangement(["maria", "joao"]);
    expect(pairs).toEqual([
      { giverId: "maria", receiverId: "joao" },
      { giverId: "joao", receiverId: "maria" },
    ]);
  });

  test("always creates a valid bijection with zero self-assignments across 200 runs", () => {
    const ids = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];
    for (let run = 0; run < 200; run += 1) {
      const pairs = generateDerangement(ids);
      expect(pairs.length).toBe(ids.length);
      const givers = new Set(pairs.map((p) => p.giverId));
      const receivers = new Set(pairs.map((p) => p.receiverId));
      expect(givers.size).toBe(ids.length);
      expect(receivers.size).toBe(ids.length);
      for (const pair of pairs) {
        expect(pair.giverId).not.toBe(pair.receiverId);
      }
    }
  });
});
