import type * as vscodeTypes from "vscode";
import { getSetting } from "../config";

let output: vscodeTypes.OutputChannel | undefined;

export function registerLogger(context: vscodeTypes.ExtensionContext): void {
  const vscode = loadVscode();
  output ??= vscode.window.createOutputChannel("CodexSwitch");
  context.subscriptions.push(output);
}

export function logDebug(scope: string, detail: Record<string, unknown>): void {
  if (!getSetting("security.debugNetwork", false)) {
    return;
  }
  const vscode = loadVscode();
  output ??= vscode.window.createOutputChannel("CodexSwitch");
  output.appendLine(`[${new Date().toISOString()}] ${scope}`);
  for (const [key, value] of Object.entries(detail)) {
    output.appendLine(`${key}: ${redactValue(key, value)}`);
  }
  output.appendLine("");
}

function loadVscode(): typeof vscodeTypes {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("vscode") as typeof vscodeTypes;
}

export function redactText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/\beyJ[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+){1,2}\b/g, "[redacted-token]")
    .replace(/\b(?:eyJ|sk-)[A-Za-z0-9._-]{12,}\b/g, "[redacted-token]")
    .replace(/\b(?:user|account|org|workspace)[-_]?[a-z0-9]{6,}\b/gi, "[redacted-id]");
}

function redactValue(key: string, value: unknown): string {
  const normalizedKey = key.toLowerCase().replace(/[-_\s]/g, "");
  if (
    normalizedKey.includes("token") ||
    normalizedKey.includes("authorization") ||
    normalizedKey.includes("email") ||
    normalizedKey.includes("userid") ||
    normalizedKey.includes("accountid")
  ) {
    return "[redacted]";
  }

  if (typeof value === "string") {
    return redactText(value);
  }

  try {
    return redactText(JSON.stringify(value));
  } catch {
    return "[unserializable]";
  }
}
