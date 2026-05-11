import * as fs from "fs/promises";
import * as path from "path";
import type * as vscode from "vscode";
import { readAuthFile, writeAuthFile } from "../codex/authFile";
import { AccountsIndex, StoredAccount, StoredTokens } from "../types";
import { buildAccountId, extractClaims } from "../utils/jwt";

export interface SecretLike {
  get(key: string): PromiseLike<string | undefined>;
  store(key: string, value: string): PromiseLike<void>;
  delete(key: string): PromiseLike<void>;
}

const INDEX_FILE = "accounts-index.json";
const SECRET_PREFIX = "codexSwitch.account.";

export class AccountsRepository {
  private readonly indexPath: string;
  private indexCache: AccountsIndex | undefined;

  constructor(
    private readonly storageDir: string,
    private readonly secrets: SecretLike
  ) {
    this.indexPath = path.join(storageDir, INDEX_FILE);
  }

  static fromContext(context: vscode.ExtensionContext): AccountsRepository {
    return new AccountsRepository(context.globalStorageUri.fsPath, context.secrets);
  }

  async init(): Promise<void> {
    await fs.mkdir(this.storageDir, { recursive: true });
    await this.syncActiveFromAuthFile();
  }

  async listAccounts(): Promise<StoredAccount[]> {
    return (await this.readIndex()).accounts.map(cloneAccount);
  }

  async getAccount(accountId: string): Promise<StoredAccount | undefined> {
    return (await this.readIndex()).accounts.find((account) => account.id === accountId);
  }

  async getActiveAccount(): Promise<StoredAccount | undefined> {
    const index = await this.readIndex();
    return index.accounts.find((account) => account.id === index.currentAccountId);
  }

  async getTokens(accountId: string): Promise<StoredTokens | undefined> {
    const raw = await this.secrets.get(`${SECRET_PREFIX}${accountId}`);
    if (!raw) {
      return undefined;
    }
    return JSON.parse(raw) as StoredTokens;
  }

  async setTokens(accountId: string, tokens: StoredTokens): Promise<void> {
    await this.secrets.store(`${SECRET_PREFIX}${accountId}`, JSON.stringify(tokens));
  }

  async upsertFromTokens(tokens: StoredTokens, forceActive = false): Promise<StoredAccount> {
    const claims = extractClaims(tokens.idToken, tokens.accessToken);
    if (!claims.email) {
      throw new Error("Unable to extract email from tokens");
    }

    const id = buildAccountId(claims.email, claims.accountId ?? tokens.accountId, claims.organizationId);
    const index = await this.readIndex();
    const existing = index.accounts.find((account) => account.id === id);
    const now = Date.now();
    const account: StoredAccount = {
      id,
      email: claims.email.trim().toLowerCase(),
      accountId: claims.accountId ?? tokens.accountId,
      userId: claims.userId,
      organizationId: claims.organizationId,
      planType: claims.planType,
      label: existing?.label,
      tags: existing?.tags,
      isActive: forceActive || existing?.isActive === true,
      quota: existing?.quota,
      quotaError: existing?.quotaError,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      lastUsedAt: forceActive ? now : existing?.lastUsedAt
    };

    index.accounts = index.accounts.filter((item) => item.id !== id);
    index.accounts.push(account);
    index.accounts.sort((a, b) => a.email.localeCompare(b.email));
    if (account.isActive || forceActive) {
      markActive(index, id, now);
    }

    await this.setTokens(id, { ...tokens, accountId: account.accountId ?? tokens.accountId });
    await this.writeIndex(index);
    return cloneAccount(index.accounts.find((item) => item.id === id) ?? account);
  }

  async importCurrentAuth(): Promise<StoredAccount> {
    const auth = await readAuthFile();
    if (!auth) {
      throw new Error("Current Codex auth.json was not found or is invalid");
    }
    return this.upsertFromTokens(
      {
        idToken: auth.tokens.id_token,
        accessToken: auth.tokens.access_token,
        refreshToken: auth.tokens.refresh_token,
        accountId: auth.tokens.account_id
      },
      true
    );
  }

  async switchAccount(accountId: string): Promise<StoredAccount> {
    const index = await this.readIndex();
    const account = index.accounts.find((item) => item.id === accountId);
    if (!account) {
      throw new Error("Account not found");
    }
    const tokens = await this.getTokens(accountId);
    if (!tokens?.idToken || !tokens.accessToken) {
      throw new Error(`Tokens missing for ${account.email}`);
    }

    const now = Date.now();
    await writeAuthFile({ ...tokens, accountId: account.accountId ?? tokens.accountId });
    markActive(index, accountId, now);
    await this.writeIndex(index);
    return cloneAccount(index.accounts.find((item) => item.id === accountId) ?? account);
  }

  async removeAccount(accountId: string): Promise<void> {
    const index = await this.readIndex();
    const before = index.accounts.length;
    index.accounts = index.accounts.filter((item) => item.id !== accountId);
    if (index.currentAccountId === accountId) {
      index.currentAccountId = undefined;
    }
    if (index.accounts.length !== before) {
      await this.secrets.delete(`${SECRET_PREFIX}${accountId}`);
      await this.writeIndex(index);
    }
  }

  async updateQuota(accountId: string, quota: StoredAccount["quota"], quotaError?: string): Promise<void> {
    const index = await this.readIndex();
    const account = index.accounts.find((item) => item.id === accountId);
    if (!account) {
      throw new Error("Account not found");
    }
    account.quota = quota;
    account.quotaError = quotaError;
    account.updatedAt = Date.now();
    await this.writeIndex(index);
  }

  async updateTokens(accountId: string, tokens: StoredTokens): Promise<void> {
    const index = await this.readIndex();
    const account = index.accounts.find((item) => item.id === accountId);
    if (!account) {
      throw new Error("Account not found");
    }
    const effective = { ...tokens, accountId: account.accountId ?? tokens.accountId };
    await this.setTokens(accountId, effective);
    if (account.isActive) {
      await writeAuthFile(effective);
    }
  }

  async setTags(accountId: string, tags: string[]): Promise<StoredAccount> {
    const index = await this.readIndex();
    const account = index.accounts.find((item) => item.id === accountId);
    if (!account) {
      throw new Error("Account not found");
    }
    account.tags = normalizeTags(tags);
    account.updatedAt = Date.now();
    await this.writeIndex(index);
    return cloneAccount(account);
  }

  async syncActiveFromAuthFile(): Promise<void> {
    const auth = await readAuthFile();
    const index = await this.readIndex();
    if (!auth) {
      return;
    }
    const claims = extractClaims(auth.tokens.id_token, auth.tokens.access_token);
    if (!claims.email) {
      return;
    }
    const id = buildAccountId(claims.email, claims.accountId ?? auth.tokens.account_id, claims.organizationId);
    const account = index.accounts.find((item) => item.id === id);
    if (!account) {
      return;
    }
    markActive(index, id, Date.now());
    await this.setTokens(id, {
      idToken: auth.tokens.id_token,
      accessToken: auth.tokens.access_token,
      refreshToken: auth.tokens.refresh_token,
      accountId: auth.tokens.account_id ?? claims.accountId ?? account.accountId
    });
    await this.writeIndex(index);
  }

  private async readIndex(): Promise<AccountsIndex> {
    if (this.indexCache) {
      return cloneIndex(this.indexCache);
    }
    try {
      const raw = await fs.readFile(this.indexPath, "utf8");
      this.indexCache = normalizeIndex(JSON.parse(raw) as Partial<AccountsIndex>);
    } catch {
      this.indexCache = { version: 1, accounts: [] };
    }
    return cloneIndex(this.indexCache);
  }

  private async writeIndex(index: AccountsIndex): Promise<void> {
    const normalized = normalizeIndex(index);
    const serialized = `${JSON.stringify(normalized, null, 2)}\n`;
    if (serialized.includes("accessToken") || serialized.includes("refreshToken") || serialized.includes("idToken")) {
      throw new Error("Refusing to write tokens to account index");
    }
    await fs.mkdir(this.storageDir, { recursive: true });
    await fs.writeFile(`${this.indexPath}.tmp`, serialized, "utf8");
    await fs.rename(`${this.indexPath}.tmp`, this.indexPath);
    this.indexCache = cloneIndex(normalized);
  }
}

function markActive(index: AccountsIndex, accountId: string, now: number): void {
  index.currentAccountId = accountId;
  for (const account of index.accounts) {
    account.isActive = account.id === accountId;
    if (account.isActive) {
      account.lastUsedAt = now;
      account.updatedAt = now;
    }
  }
}

function normalizeIndex(input: Partial<AccountsIndex> | undefined): AccountsIndex {
  const accounts: StoredAccount[] = Array.isArray(input?.accounts)
    ? input.accounts.map(normalizeAccount).filter((account): account is StoredAccount => Boolean(account))
    : [];
  const activeId = input?.currentAccountId && accounts.some((account) => account.id === input.currentAccountId)
    ? input.currentAccountId
    : accounts.find((account) => account.isActive)?.id;
  for (const account of accounts) {
    account.isActive = Boolean(activeId && account.id === activeId);
  }
  return { version: 1, currentAccountId: activeId, accounts };
}

function normalizeAccount(input: Partial<StoredAccount>): StoredAccount | undefined {
  if (!input.id || !input.email || !input.createdAt || !input.updatedAt) {
    return undefined;
  }
  return {
    id: String(input.id),
    email: String(input.email).trim().toLowerCase(),
    accountId: optionalString(input.accountId),
    userId: optionalString(input.userId),
    organizationId: optionalString(input.organizationId),
    planType: optionalString(input.planType),
    label: optionalString(input.label),
    tags: normalizeTags(input.tags ?? []),
    isActive: input.isActive === true,
    quota: input.quota,
    quotaError: optionalString(input.quotaError),
    createdAt: Number(input.createdAt),
    updatedAt: Number(input.updatedAt),
    lastUsedAt: typeof input.lastUsedAt === "number" ? input.lastUsedAt : undefined
  };
}

function normalizeTags(tags: string[]): string[] | undefined {
  const normalized = Array.from(
    new Map(tags.map((tag) => tag.trim()).filter(Boolean).slice(0, 10).map((tag) => [tag.toLowerCase(), tag.slice(0, 24)])).values()
  );
  return normalized.length ? normalized : undefined;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function cloneIndex(index: AccountsIndex): AccountsIndex {
  return JSON.parse(JSON.stringify(index)) as AccountsIndex;
}

function cloneAccount(account: StoredAccount): StoredAccount {
  return JSON.parse(JSON.stringify(account)) as StoredAccount;
}
