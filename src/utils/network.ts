import { ALLOWED_NETWORK_HOSTS } from "../config";

export async function fetchJsonWithTimeout(
  input: string,
  init: RequestInit = {},
  timeoutMs = 15000
): Promise<{ response: Response; text: string; json: unknown }> {
  assertAllowedUrl(input);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    const text = await response.text();
    return { response, text, json: parseJson(text) };
  } finally {
    clearTimeout(timer);
  }
}

export function assertAllowedUrl(input: string): void {
  const url = new URL(input);
  if (url.protocol !== "https:" || !ALLOWED_NETWORK_HOSTS.has(url.hostname)) {
    throw new Error(`Blocked network request to ${url.origin}`);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
