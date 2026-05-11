import * as vscode from "vscode";
import { getSetting } from "../config";
import { AccountsRepository } from "../storage/accounts";
import { AutoSwitchResult, StoredAccount } from "../types";
import { quotaIsLow, quotaIsSafe, refreshAccountQuota } from "./quota";
import { rotateAfter } from "./autoSwitchPolicy";

export class AutoSwitchService {
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private warnedNoCandidate = false;

  constructor(
    private readonly repo: AccountsRepository,
    private readonly onChanged: () => void
  ) {}

  start(context: vscode.ExtensionContext): void {
    const apply = (): void => {
      this.stop();
      if (!getSetting("autoSwitch.enabled", false)) {
        return;
      }
      const minutes = getSetting("autoSwitch.pollMinutes", 10);
      this.timer = setInterval(() => {
        void this.run();
      }, Math.max(1, minutes) * 60 * 1000);
      void this.run();
    };

    apply();
    const disposable = vscode.workspace.onDidChangeConfiguration((event) => {
      if (
        event.affectsConfiguration("codexSwitch.autoSwitch.enabled") ||
        event.affectsConfiguration("codexSwitch.autoSwitch.pollMinutes") ||
        event.affectsConfiguration("codexSwitch.autoSwitch.thresholdPercent")
      ) {
        apply();
      }
    });
    context.subscriptions.push(disposable, { dispose: () => this.stop() });
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async run(): Promise<AutoSwitchResult> {
    if (this.running) {
      return { switched: false, reason: "auto-switch already running" };
    }
    this.running = true;
    try {
      const threshold = getSetting("autoSwitch.thresholdPercent", 20);
      const accounts = await this.repo.listAccounts();
      const active = accounts.find((account) => account.isActive);
      if (!active) {
        return { switched: false, reason: "no active account" };
      }

      const activeQuota = await refreshAccountQuotaSafely(this.repo, active);
      if (!quotaIsLow(activeQuota, threshold)) {
        this.warnedNoCandidate = false;
        this.onChanged();
        return { switched: false, fromAccountId: active.id, reason: "active quota is not low" };
      }

      for (const candidate of rotateAfter(accounts, active.id)) {
        const quota = await refreshAccountQuotaSafely(this.repo, candidate);
        if (!quotaIsSafe(quota, threshold)) {
          continue;
        }
        await this.repo.switchAccount(candidate.id);
        this.warnedNoCandidate = false;
        this.onChanged();
        void vscode.window.showInformationMessage(`CodexSwitch switched to ${candidate.email} because quota is low.`);
        return { switched: true, fromAccountId: active.id, toAccountId: candidate.id, reason: "candidate quota is safe" };
      }

      if (!this.warnedNoCandidate) {
        this.warnedNoCandidate = true;
        void vscode.window.showWarningMessage("CodexSwitch found low quota but no saved account with safe quota.");
      }
      this.onChanged();
      return { switched: false, fromAccountId: active.id, reason: "no safe candidate" };
    } finally {
      this.running = false;
    }
  }
}

async function refreshAccountQuotaSafely(repo: AccountsRepository, account: StoredAccount) {
  try {
    return await refreshAccountQuota(repo, account);
  } catch (error) {
    await repo.updateQuota(account.id, account.quota, error instanceof Error ? error.message : String(error));
    return undefined;
  }
}
