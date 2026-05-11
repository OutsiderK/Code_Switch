export const EXTENSION_ID = "codexSwitch";

export const AUTH_ENDPOINT = "https://auth.openai.com/oauth/authorize";
export const TOKEN_ENDPOINT = "https://auth.openai.com/oauth/token";
export const CODEX_API_BASE = "https://chatgpt.com";
export const QUOTA_USAGE_URL = `${CODEX_API_BASE}/backend-api/wham/usage`;

export const OAUTH_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
export const OAUTH_SCOPES = "openid profile email offline_access";
export const OAUTH_ORIGINATOR = "codex_vscode";
export const OAUTH_CALLBACK_PORT = 1455;
export const OAUTH_CALLBACK_PATH = "/auth/callback";

export const ALLOWED_NETWORK_HOSTS = new Set(["auth.openai.com", "chatgpt.com"]);

export function getSetting<T>(key: string, fallback: T): T {
  try {
    // Lazy require keeps this helper usable in unit tests without loading vscode.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const vscode = require("vscode") as typeof import("vscode");
    return vscode.workspace.getConfiguration(EXTENSION_ID).get<T>(key, fallback);
  } catch {
    return fallback;
  }
}
