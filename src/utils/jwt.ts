import { AuthClaims } from "../types";

export function decodeJwtPayload(token: string): Record<string, unknown> {
  const [, payload] = token.split(".");
  if (!payload) {
    return {};
  }

  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    return JSON.parse(Buffer.from(padded, "base64").toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function extractClaims(idToken: string, accessToken?: string): AuthClaims {
  const idPayload = decodeJwtPayload(idToken);
  const accessPayload = accessToken ? decodeJwtPayload(accessToken) : {};
  const idAuth = readRecord(idPayload["https://api.openai.com/auth"]);
  const accessAuth = readRecord(accessPayload["https://api.openai.com/auth"]);

  return {
    email: readString(idPayload, "email") ?? readString(accessPayload, "email"),
    userId:
      readString(idAuth, "chatgpt_user_id") ??
      readString(accessAuth, "chatgpt_user_id") ??
      readString(idPayload, "sub") ??
      readString(accessPayload, "sub"),
    accountId:
      readString(idAuth, "chatgpt_account_id") ??
      readString(accessAuth, "chatgpt_account_id") ??
      readString(idPayload, "chatgpt_account_id") ??
      readString(accessPayload, "chatgpt_account_id"),
    organizationId:
      readString(idAuth, "chatgpt_organization_id") ??
      readString(accessAuth, "chatgpt_organization_id") ??
      readString(idPayload, "org_id") ??
      readString(accessPayload, "org_id"),
    planType:
      readString(idAuth, "chatgpt_plan_type") ??
      readString(accessAuth, "chatgpt_plan_type") ??
      readString(idPayload, "chatgpt_plan_type") ??
      readString(accessPayload, "chatgpt_plan_type")
  };
}

export function isJwtExpired(token: string, skewSeconds = 60): boolean {
  const payload = decodeJwtPayload(token);
  const exp = payload["exp"];
  if (typeof exp !== "number") {
    return false;
  }
  return exp <= Math.floor(Date.now() / 1000) + skewSeconds;
}

export function buildAccountId(email: string, accountId?: string, organizationId?: string): string {
  return [email.trim().toLowerCase(), accountId?.trim(), organizationId?.trim()].filter(Boolean).join("::");
}

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function readString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
