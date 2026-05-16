import * as vscode from "vscode";
import { AccountsRepository } from "../storage/accounts";
import { StoredAccount } from "../types";

export class StatusBar {
  private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);

  constructor(private readonly repo: AccountsRepository) {
    this.item.command = "codexSwitch.openDashboard";
  }

  dispose(): void {
    this.item.dispose();
  }

  async refresh(): Promise<void> {
    const accounts = await this.repo.listAccounts();
    const active = accounts.find((account) => account.isActive);
    if (!active) {
      this.item.text = "$(account) CodexSwitch";
      this.item.tooltip = "Open CodexSwitch dashboard";
      this.item.show();
      return;
    }
    this.item.text = `$(account) ${shortLabel(active)} ${quotaLabel(active)}`;
    this.item.tooltip = buildTooltip(active);
    this.item.show();
  }
}

function shortLabel(account: StoredAccount): string {
  return account.label?.trim() || account.email.split("@")[0] || account.email;
}

function quotaLabel(account: StoredAccount): string {
  const hourly = typeof account.quota?.hourlyPercentage === "number" ? `${account.quota.hourlyPercentage}%` : "--";
  const weekly = typeof account.quota?.weeklyPercentage === "number" ? `${account.quota.weeklyPercentage}%` : "--";
  return `H:${hourly} W:${weekly}`;
}

function buildTooltip(account: StoredAccount): string {
  const lines = [`CodexSwitch: ${account.email}`, quotaLabel(account)];
  if (typeof account.quota?.hourlyResetTime === "number") {
    lines.push(`5h resets: ${new Date(account.quota.hourlyResetTime * 1000).toLocaleString()}`);
  }
  if (typeof account.quota?.weeklyResetTime === "number") {
    lines.push(`7d resets: ${new Date(account.quota.weeklyResetTime * 1000).toLocaleString()}`);
  }
  if (account.quotaError) {
    lines.push(`Last quota error: ${account.quotaError}`);
  }
  lines.push("Click to open dashboard.");
  return lines.join("\n");
}
