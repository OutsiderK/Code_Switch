import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { getCodexHome, readAuthFile, writeAuthFile } from "../src/codex/authFile";

const oldCodexHome = process.env["CODEX_HOME"];

afterEach(() => {
  if (oldCodexHome === undefined) {
    delete process.env["CODEX_HOME"];
  } else {
    process.env["CODEX_HOME"] = oldCodexHome;
  }
});

describe("authFile", () => {
  it("honors CODEX_HOME and writes a backup", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-switch-"));
    process.env["CODEX_HOME"] = dir;
    expect(getCodexHome()).toBe(dir);

    const authPath = path.join(dir, "auth.json");
    await fs.writeFile(authPath, JSON.stringify({ old: true }), "utf8");
    await writeAuthFile({ idToken: "id", accessToken: "access", refreshToken: "refresh", accountId: "acct" });

    const auth = await readAuthFile(authPath);
    expect(auth?.tokens).toMatchObject({
      id_token: "id",
      access_token: "access",
      refresh_token: "refresh",
      account_id: "acct"
    });
    expect(await fs.readFile(`${authPath}.bak`, "utf8")).toContain("old");
  });
});
