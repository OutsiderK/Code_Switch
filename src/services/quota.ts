import { QUOTA_USAGE_URL } from "../config";
import { refreshTokens, needsTokenRefresh } from "../auth/oauth";
import { AccountsRepository } from "../storage/accounts";
import { QuotaSummary, StoredAccount, StoredTokens } from "../types";
import { logDebug } from "../utils/log";
import { fetchJsonWithTimeout } from "../utils/network";

export async function refreshAccountQuota(repo: AccountsRepository, account: StoredAccount): Promise<QuotaSummary> {
  let tokens = await repo.getTokens(account.id);
  if (!tokens) {
    throw new Error(`Tokens missing for ${account.email}`);
  }
  tokens = await refreshTokensIfNeeded(repo, account, tokens);
  const quota = await requestQuota(tokens.accessToken, account.accountId ?? tokens.accountId);
  await repo.updateQuota(account.id, quota);
  return quota;
}

export async function refreshAllQuotas(repo: AccountsRepository): Promise<{ success: number; failed: number }> {
  const accounts = await repo.listAccounts();
  let success = 0;
  let failed = 0;
  for (const account of accounts) {
    try {
      await refreshAccountQuota(repo, account);
      success += 1;
    } catch (error) {
      failed += 1;
      await repo.updateQuota(account.id, account.quota, error instanceof Error ? error.message : String(error));
    }
  }
  return { success, failed };
}

export async function refreshTokensIfNeeded(
  repo: AccountsRepository,
  account: StoredAccount,
  tokens: StoredTokens,
  skewSeconds = 600
): Promise<StoredTokens> {
  if (!needsTokenRefresh(tokens, skewSeconds)) {
    return tokens;
  }
  if (!tokens.refreshToken) {
    throw new Error("Token expired and no refresh token is available");
  }
  const refreshed = await refreshTokens(tokens.refreshToken);
  const effective = { ...refreshed, accountId: refreshed.accountId ?? account.accountId ?? tokens.accountId };
  await repo.updateTokens(account.id, effective);
  return effective;
}

export async function requestQuota(accessToken: string, accountId?: string): Promise<QuotaSummary> {
  const headers = new Headers({
    Authorization: `Bearer ${accessToken}`,
    Accept: "application/json"
  });
  if (accountId) {
    headers.set("ChatGPT-Account-Id", accountId);
  }

  const { response, text, json } = await fetchJsonWithTimeout(
    QUOTA_USAGE_URL,
    {
      method: "GET",
      headers
    },
    15000
  );
  logDebug("quota", { status: response.status, ok: response.ok, accountId, bodyPreview: text });
  if (!response.ok) {
    throw new Error(`Quota request failed: ${response.status}`);
  }
  return parseQuota(json);
}

export function parseQuota(payload: unknown, now = Date.now()): QuotaSummary {
  const usage = asRecord(payload);
  const rateLimit = asRecord(usage["rate_limit"] ?? usage["rateLimit"]);
  const primary = asRecord(
    rateLimit["primary_window"] ??
      rateLimit["primaryWindow"] ??
      rateLimit["primary"] ??
      rateLimit["five_hour_limit"] ??
      rateLimit["fiveHourLimit"]
  );
  const secondary = asRecord(
    rateLimit["secondary_window"] ??
      rateLimit["secondaryWindow"] ??
      rateLimit["secondary"] ??
      rateLimit["weekly_limit"] ??
      rateLimit["weeklyLimit"]
  );
  const rootPrimary = asRecord(
    usage["primary_window"] ??
      usage["primaryWindow"] ??
      usage["primary"] ??
      usage["five_hour_limit"] ??
      usage["fiveHourLimit"]
  );
  const rootSecondary = asRecord(
    usage["secondary_window"] ??
      usage["secondaryWindow"] ??
      usage["secondary"] ??
      usage["weekly_limit"] ??
      usage["weeklyLimit"]
  );
  const windows = [primary, secondary, rootPrimary, rootSecondary].filter((window) => Object.keys(window).length > 0);
  const percentScale = windows.some((window) => {
    const value = readNumber(window, "used_percent", "usedPercent");
    return typeof value === "number" && value > 1;
  })
    ? "percent"
    : "ratio";

  const hourly = pickWindow(windows, "hour");
  const weekly = pickWindow(windows, "week");
  return {
    hourlyPercentage: remainingPercentage(hourly, percentScale),
    hourlyResetTime: resetTime(hourly, now),
    weeklyPercentage: remainingPercentage(weekly, percentScale),
    weeklyResetTime: resetTime(weekly, now),
    rawUpdatedAt: now
  };
}

export function quotaIsLow(quota: QuotaSummary | undefined, threshold: number): boolean {
  if (!quota) {
    return false;
  }
  const values = [quota.hourlyPercentage, quota.weeklyPercentage].filter((value): value is number => typeof value === "number");
  return values.length > 0 && values.some((value) => value <= threshold);
}

export function quotaIsSafe(quota: QuotaSummary | undefined, threshold: number): boolean {
  if (!quota) {
    return false;
  }
  const values = [quota.hourlyPercentage, quota.weeklyPercentage].filter((value): value is number => typeof value === "number");
  return values.length > 0 && values.every((value) => value > threshold);
}

function pickWindow(windows: Record<string, unknown>[], kind: "hour" | "week"): Record<string, unknown> | undefined {
  const minuteMin = kind === "hour" ? 1 : 24 * 60;
  const minuteMax = kind === "hour" ? 12 * 60 : 8 * 24 * 60;
  const matches = (window: Record<string, unknown>): boolean => {
    const minutes = windowMinutes(window);
    if (typeof minutes === "number") {
      return minutes >= minuteMin && minutes <= minuteMax;
    }
    const name = String(window["name"] ?? window["window"] ?? window["type"] ?? "").toLowerCase();
    return kind === "hour" ? name.includes("hour") || name.includes("5h") : name.includes("week");
  };
  const explicit = windows.find(matches);
  if (explicit) {
    return explicit;
  }
  const fallback = windows[kind === "hour" ? 0 : 1];
  if (!fallback) {
    return undefined;
  }
  const minutes = windowMinutes(fallback);
  if (typeof minutes === "number" && (minutes < minuteMin || minutes > minuteMax)) {
    return undefined;
  }
  return fallback;
}

function windowMinutes(window: Record<string, unknown>): number | undefined {
  const minutes = readNumber(window, "window_minutes", "windowMinutes", "bucket_minutes", "bucketMinutes");
  if (typeof minutes === "number") {
    return minutes;
  }
  const seconds = readNumber(window, "limit_window_seconds", "limitWindowSeconds", "window_seconds", "windowSeconds");
  return typeof seconds === "number" ? seconds / 60 : undefined;
}

function remainingPercentage(window: Record<string, unknown> | undefined, scale: "percent" | "ratio"): number | undefined {
  if (!window) {
    return undefined;
  }
  const remaining = readNumber(window, "remaining_percent", "remainingPercent");
  if (typeof remaining === "number") {
    return clampPercentage(scale === "ratio" && remaining <= 1 ? remaining * 100 : remaining);
  }
  const used = readNumber(window, "used_percent", "usedPercent");
  if (typeof used === "number") {
    const normalizedUsed = scale === "ratio" && used <= 1 ? used * 100 : used;
    return clampPercentage(100 - normalizedUsed);
  }
  const left = readNumber(window, "remaining", "requests_left", "requestsLeft");
  const limit = readNumber(window, "limit", "requests_limit", "requestsLimit");
  if (typeof left === "number" && typeof limit === "number" && limit > 0) {
    return clampPercentage((left / limit) * 100);
  }
  return undefined;
}

function resetTime(window: Record<string, unknown> | undefined, now: number): number | undefined {
  const absolute = readNumber(window, "reset_at", "resetAt", "reset_time", "resetTime");
  if (typeof absolute === "number") {
    return absolute > 10_000_000_000 ? Math.round(absolute / 1000) : absolute;
  }
  const relative = readNumber(window, "reset_after_seconds", "resetAfterSeconds", "resets_in_seconds", "resetsInSeconds");
  if (typeof relative === "number") {
    return Math.round(now / 1000 + relative);
  }
  return undefined;
}

function clampPercentage(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function readNumber(record: Record<string, unknown> | undefined, ...keys: string[]): number | undefined {
  if (!record) {
    return undefined;
  }
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return undefined;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
