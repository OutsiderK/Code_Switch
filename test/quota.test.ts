import { describe, expect, it } from "vitest";
import { parseQuota, quotaIsLow, quotaIsSafe } from "../src/services/quota";

describe("quota parsing", () => {
  it("parses used percentages from primary and secondary windows", () => {
    const quota = parseQuota({
      rate_limit: {
        primary: { used_percent: 25, window_minutes: 300, reset_at: 100 },
        secondary: { used_percent: 80, window_minutes: 10080, reset_at: 200 }
      }
    });
    expect(quota.hourlyPercentage).toBe(75);
    expect(quota.hourlyResetTime).toBe(100);
    expect(quota.weeklyPercentage).toBe(20);
    expect(quota.weeklyResetTime).toBe(200);
  });

  it("parses ratio percentages and remaining counts", () => {
    const quota = parseQuota({
      rate_limit: {
        primary: { used_percent: 0.1, window_minutes: 300 },
        secondary: { remaining: 3, limit: 10, window_minutes: 10080 }
      }
    });
    expect(quota.hourlyPercentage).toBe(90);
    expect(quota.weeklyPercentage).toBe(30);
  });

  it("classifies low and safe quota", () => {
    expect(quotaIsLow({ hourlyPercentage: 20, weeklyPercentage: 80, rawUpdatedAt: 1 }, 20)).toBe(true);
    expect(quotaIsSafe({ hourlyPercentage: 21, weeklyPercentage: 80, rawUpdatedAt: 1 }, 20)).toBe(true);
    expect(quotaIsSafe({ hourlyPercentage: 21, rawUpdatedAt: 1 }, 20)).toBe(true);
  });

  it("parses real /wham/usage shape with primary_window + limit_window_seconds", () => {
    const quota = parseQuota({
      rate_limit: {
        primary_window: { used_percent: 67, limit_window_seconds: 604800, reset_at: 1779010527 },
        secondary_window: null
      }
    });
    expect(quota.weeklyPercentage).toBe(33);
    expect(quota.weeklyResetTime).toBe(1779010527);
    expect(quota.hourlyPercentage).toBeUndefined();
  });

  it("parses reset_after_seconds and limit aliases used by newer responses", () => {
    const quota = parseQuota(
      {
        rate_limit: {
          five_hour_limit: { used_percent: 100, limit_window_seconds: 18000, reset_after_seconds: 7200 },
          weekly_limit: { remaining_percent: 100, limit_window_seconds: 604800, reset_after_seconds: 3600 }
        }
      },
      1778898062319
    );
    expect(quota.hourlyPercentage).toBe(0);
    expect(quota.hourlyResetTime).toBe(1778905262);
    expect(quota.weeklyPercentage).toBe(100);
    expect(quota.weeklyResetTime).toBe(1778901662);
  });

  it("does not bleed weekly window into hourly slot when only weekly is present", () => {
    const quota = parseQuota({
      rate_limit: {
        primary_window: { used_percent: 50, limit_window_seconds: 604800 }
      }
    });
    expect(quota.hourlyPercentage).toBeUndefined();
    expect(quota.weeklyPercentage).toBe(50);
  });
});
