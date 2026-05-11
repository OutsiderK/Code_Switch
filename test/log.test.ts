import { describe, expect, it } from "vitest";
import { redactText } from "../src/utils/log";

describe("log redaction", () => {
  it("redacts emails and jwt-looking tokens", () => {
    const input = "user@example.com eyJabc.def.ghi account-abcdef123456";
    const redacted = redactText(input);
    expect(redacted).not.toContain("user@example.com");
    expect(redacted).not.toContain("eyJabc");
  });
});
