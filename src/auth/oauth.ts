import * as crypto from "crypto";
import * as http from "http";
import type * as vscodeTypes from "vscode";
import {
  AUTH_ENDPOINT,
  OAUTH_CALLBACK_PATH,
  OAUTH_CALLBACK_PORT,
  OAUTH_CLIENT_ID,
  OAUTH_ORIGINATOR,
  OAUTH_SCOPES,
  TOKEN_ENDPOINT
} from "../config";
import { StoredTokens } from "../types";
import { isJwtExpired } from "../utils/jwt";
import { logDebug } from "../utils/log";
import { fetchJsonWithTimeout } from "../utils/network";

export interface OAuthSession {
  state: string;
  verifier: string;
  redirectUri: string;
  authUrl: string;
}

export function prepareOAuthSession(port = OAUTH_CALLBACK_PORT): OAuthSession {
  const verifier = randomBase64Url();
  const state = randomBase64Url();
  const challenge = sha256Base64Url(verifier);
  const redirectUri = `http://localhost:${port}${OAUTH_CALLBACK_PATH}`;
  const authUrl =
    `${AUTH_ENDPOINT}?response_type=code&client_id=${encodeURIComponent(OAUTH_CLIENT_ID)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${encodeURIComponent(OAUTH_SCOPES)}` +
    `&code_challenge=${encodeURIComponent(challenge)}` +
    `&code_challenge_method=S256&id_token_add_organizations=true` +
    `&codex_cli_simplified_flow=true&state=${encodeURIComponent(state)}` +
    `&originator=${encodeURIComponent(OAUTH_ORIGINATOR)}`;

  return { state, verifier, redirectUri, authUrl };
}

export async function loginWithOAuth(cancellationToken?: vscodeTypes.CancellationToken): Promise<StoredTokens> {
  const session = prepareOAuthSession();
  if (!(await canBindPort(Number(new URL(session.redirectUri).port)))) {
    return loginWithManualCallback(session);
  }

  const code = await waitForCallbackCode(session, cancellationToken);
  return exchangeCodeForTokens(code, session);
}

export async function refreshTokens(refreshToken: string): Promise<StoredTokens> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: OAUTH_CLIENT_ID
  }).toString();
  const { response, text, json } = await fetchJsonWithTimeout(
    TOKEN_ENDPOINT,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    },
    15000
  );
  logDebug("oauth.refresh", { status: response.status, ok: response.ok, bodyPreview: text });
  if (!response.ok) {
    throw new Error(`Token refresh failed: ${response.status}`);
  }
  return readTokenPayload(json, refreshToken);
}

export function needsTokenRefresh(tokens: Pick<StoredTokens, "idToken" | "accessToken">, skewSeconds = 60): boolean {
  return isJwtExpired(tokens.accessToken, skewSeconds) || isJwtExpired(tokens.idToken, skewSeconds);
}

export function extractCodeFromCallbackUrl(callbackUrl: string, session: OAuthSession): string {
  const url = new URL(callbackUrl.trim());
  const expected = new URL(session.redirectUri);
  if (url.origin !== expected.origin || url.pathname !== expected.pathname) {
    throw new Error(`Expected callback URL starting with ${session.redirectUri}`);
  }
  if (url.searchParams.get("state") !== session.state) {
    throw new Error("OAuth state mismatch");
  }
  const code = url.searchParams.get("code");
  if (!code) {
    throw new Error("OAuth callback is missing code");
  }
  return code;
}

async function loginWithManualCallback(session: OAuthSession): Promise<StoredTokens> {
  const vscode = loadVscode();
  await vscode.env.clipboard.writeText(session.authUrl);
  void vscode.env.openExternal(vscode.Uri.parse(session.authUrl));
  const callbackUrl = await vscode.window.showInputBox({
    title: "CodexSwitch OAuth callback",
    prompt: "The local callback port is unavailable. Paste the final browser callback URL here.",
    ignoreFocusOut: true,
    password: true
  });
  if (!callbackUrl) {
    throw new Error("OAuth login cancelled");
  }
  return exchangeCodeForTokens(extractCodeFromCallbackUrl(callbackUrl, session), session);
}

async function waitForCallbackCode(session: OAuthSession, cancellationToken?: vscodeTypes.CancellationToken): Promise<string> {
  const vscode = loadVscode();
  const server = http.createServer();
  let settled = false;
  let timeout: NodeJS.Timeout | undefined;
  let cancellation: vscodeTypes.Disposable | undefined;

  const cleanup = (): void => {
    if (settled) {
      return;
    }
    settled = true;
    if (timeout) {
      clearTimeout(timeout);
    }
    cancellation?.dispose();
    server.close();
  };

  const promise = new Promise<string>((resolve, reject) => {
    timeout = setTimeout(() => {
      cleanup();
      reject(new Error("OAuth login timed out"));
    }, 300000);

    cancellation = cancellationToken?.onCancellationRequested(() => {
      cleanup();
      reject(new Error("OAuth login cancelled"));
    });

    server.on("request", (req, res) => {
      try {
        if (!req.url) {
          res.writeHead(400);
          res.end("Missing URL");
          return;
        }
        const url = new URL(req.url, session.redirectUri);
        if (url.pathname !== OAUTH_CALLBACK_PATH) {
          res.writeHead(404);
          res.end("Not found");
          return;
        }
        const code = extractCodeFromCallbackUrl(url.toString(), session);
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><title>CodexSwitch</title><p>Authorization complete. You can close this tab.</p>");
        cleanup();
        resolve(code);
      } catch (error) {
        res.writeHead(400);
        res.end(error instanceof Error ? error.message : "OAuth failed");
      }
    });

    server.once("error", (error) => {
      cleanup();
      reject(error);
    });

    server.listen(Number(new URL(session.redirectUri).port), "127.0.0.1");
  });

  const opened = await vscode.env.openExternal(vscode.Uri.parse(session.authUrl));
  if (!opened) {
    cleanup();
    await vscode.env.clipboard.writeText(session.authUrl);
    throw new Error("Unable to open browser. Authorization URL copied to clipboard.");
  }

  return promise;
}

async function exchangeCodeForTokens(code: string, session: OAuthSession): Promise<StoredTokens> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: session.redirectUri,
    client_id: OAUTH_CLIENT_ID,
    code_verifier: session.verifier
  }).toString();
  const { response, text, json } = await fetchJsonWithTimeout(
    TOKEN_ENDPOINT,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body
    },
    15000
  );
  logDebug("oauth.exchange", { status: response.status, ok: response.ok, bodyPreview: text });
  if (!response.ok) {
    throw new Error(`OAuth token exchange failed: ${response.status}`);
  }
  return readTokenPayload(json);
}

function readTokenPayload(payload: unknown, fallbackRefreshToken?: string): StoredTokens {
  const record = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const idToken = readRequiredString(record, "id_token");
  const accessToken = readRequiredString(record, "access_token");
  const refreshToken = readOptionalString(record, "refresh_token") ?? fallbackRefreshToken;
  return { idToken, accessToken, refreshToken };
}

function readRequiredString(record: Record<string, unknown>, key: string): string {
  const value = readOptionalString(record, key);
  if (!value) {
    throw new Error(`OAuth response is missing ${key}`);
  }
  return value;
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

async function canBindPort(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = http.createServer();
    server.once("error", () => resolve(false));
    server.listen(port, "127.0.0.1", () => {
      server.close(() => resolve(true));
    });
  });
}

function randomBase64Url(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function sha256Base64Url(value: string): string {
  return crypto.createHash("sha256").update(value).digest("base64url");
}

function loadVscode(): typeof vscodeTypes {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("vscode") as typeof vscodeTypes;
}
