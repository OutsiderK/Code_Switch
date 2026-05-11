import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { AccountsRepository } from "../src/storage/accounts";
import { fakeJwt, MemorySecrets } from "./helpers";

const oldCodexHome = process.env["CODEX_HOME"];

afterEach(() => {
  if (oldCodexHome === undefined) {
    delete process.env["CODEX_HOME"];
  } else {
    process.env["CODEX_HOME"] = oldCodexHome;
  }
});

describe("AccountsRepository", () => {
  it("stores metadata in the index and tokens in secrets", async () => {
    const storage = await fs.mkdtemp(path.join(os.tmpdir(), "codex-switch-index-"));
    const repo = new AccountsRepository(storage, new MemorySecrets());
    const idToken = fakeJwt({ email: "a@example.com", "https://api.openai.com/auth": { chatgpt_account_id: "acct" } });
    await repo.upsertFromTokens({ idToken, accessToken: fakeJwt({}), refreshToken: "refresh" }, true);

    const rawIndex = await fs.readFile(path.join(storage, "accounts-index.json"), "utf8");
    expect(rawIndex).not.toContain("refresh");
    expect(rawIndex).not.toContain("accessToken");
    expect(await repo.getTokens("a@example.com::acct")).toMatchObject({ refreshToken: "refresh" });
  });

  it("switches accounts by writing auth.json", async () => {
    const storage = await fs.mkdtemp(path.join(os.tmpdir(), "codex-switch-index-"));
    const codexHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-home-"));
    process.env["CODEX_HOME"] = codexHome;
    const repo = new AccountsRepository(storage, new MemorySecrets());
    const idToken = fakeJwt({ email: "b@example.com", "https://api.openai.com/auth": { chatgpt_account_id: "acct_b" } });
    const account = await repo.upsertFromTokens({ idToken, accessToken: "access-b", refreshToken: "refresh-b" });

    await repo.switchAccount(account.id);
    const auth = await fs.readFile(path.join(codexHome, "auth.json"), "utf8");
    expect(auth).toContain("access-b");
    expect((await repo.getActiveAccount())?.id).toBe(account.id);
  });
});
