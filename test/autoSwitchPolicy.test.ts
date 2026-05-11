import { describe, expect, it } from "vitest";
import { pickNextSafeAccount, rotateAfter, shouldSwitchActive } from "../src/services/autoSwitchPolicy";
import { StoredAccount } from "../src/types";

describe("auto switch policy", () => {
  const base = (id: string, hourly: number, weekly = 100): StoredAccount => ({
    id,
    email: `${id}@example.com`,
    isActive: false,
    quota: { hourlyPercentage: hourly, weeklyPercentage: weekly, rawUpdatedAt: 1 },
    createdAt: 1,
    updatedAt: 1
  });

  it("rotates candidates after the active account", () => {
    expect(rotateAfter([base("a", 1), base("b", 1), base("c", 1)], "b").map((item) => item.id)).toEqual(["c", "a"]);
  });

  it("selects the first account whose known windows are above threshold", () => {
    const accounts = [base("a", 5), base("b", 10), base("c", 80)];
    expect(pickNextSafeAccount(accounts, "a", 20)?.id).toBe("c");
  });

  it("detects low active quota", () => {
    expect(shouldSwitchActive(base("a", 20), 20)).toBe(true);
    expect(shouldSwitchActive(base("a", 21), 20)).toBe(false);
  });
});
