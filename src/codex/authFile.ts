import * as fs from "fs/promises";
import * as os from "os";
import * as path from "path";
import { CodexAuthFile, StoredTokens } from "../types";

export function getCodexHome(): string {
  const envHome = process.env["CODEX_HOME"]?.trim();
  if (envHome) {
    return envHome.replace(/^['"]|['"]$/g, "");
  }
  return path.join(os.homedir(), ".codex");
}

export function getAuthJsonPath(): string {
  return path.join(getCodexHome(), "auth.json");
}

export async function readAuthFile(filePath = getAuthJsonPath()): Promise<CodexAuthFile | undefined> {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw) as CodexAuthFile;
    if (!parsed.tokens?.id_token || !parsed.tokens.access_token) {
      return undefined;
    }
    return parsed;
  } catch {
    return undefined;
  }
}

export async function writeAuthFile(tokens: StoredTokens, filePath = getAuthJsonPath()): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await backupAuthFile(filePath);
  const next: CodexAuthFile = {
    OPENAI_API_KEY: null,
    tokens: {
      id_token: tokens.idToken,
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      account_id: tokens.accountId
    },
    last_refresh: new Date().toISOString()
  };
  await fs.writeFile(filePath, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

async function backupAuthFile(filePath: string): Promise<void> {
  try {
    await fs.copyFile(filePath, `${filePath}.bak`);
  } catch {
    // No existing auth.json is fine.
  }
}
