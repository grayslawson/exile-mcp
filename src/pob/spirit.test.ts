import { describe, expect, it } from "vitest";
import { solveSpiritKnapsack } from "./spirit.js";

describe("solveSpiritKnapsack over-reserved builds", () => {
  it("accounts for spirit_deficit in next_breakpoint calculations", () => {
    const res = solveSpiritKnapsack({
      maxSpirit: 100,
      reservedSpirit: 130,
      skills: [
        {
          name: "Ghost Dance",
          cost: 30,
          dpsValue: 0,
          ehpValue: 26,
          category: "aura",
        },
      ],
    });

    expect(res.spirit_deficit).toBe(30);
    expect(res.next_breakpoint).not.toBeNull();
    expect(res.next_breakpoint?.additional_spirit_needed).toBe(60);
    expect(res.next_breakpoint?.spirit_needed_total).toBe(160);
  });
});
