import { describe, expect, it } from "vitest";
import { buildAccountId, extractClaims, isJwtExpired } from "../src/utils/jwt";
import { fakeJwt } from "./helpers";

describe("jwt helpers", () => {
  it("extracts identity claims from Codex token payloads", () => {
    const token = fakeJwt({
      email: "USER@example.com",
      sub: "user_1",
      "https://api.openai.com/auth": {
        chatgpt_account_id: "acct_1",
        chatgpt_organization_id: "org_1",
        chatgpt_plan_type: "plus"
      }
    });

    expect(extractClaims(token)).toMatchObject({
      email: "USER@example.com",
      userId: "user_1",
      accountId: "acct_1",
      organizationId: "org_1",
      planType: "plus"
    });
  });

  it("detects expiration with skew", () => {
    expect(isJwtExpired(fakeJwt({ exp: Math.floor(Date.now() / 1000) - 1 }))).toBe(true);
    expect(isJwtExpired(fakeJwt({ exp: Math.floor(Date.now() / 1000) + 3600 }))).toBe(false);
  });

  it("builds deterministic account ids", () => {
    expect(buildAccountId("USER@example.com", "acct", "org")).toBe("user@example.com::acct::org");
  });
});
