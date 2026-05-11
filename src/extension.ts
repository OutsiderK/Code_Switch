import * as path from "path";
import * as vscode from "vscode";
import { loginWithOAuth } from "./auth/oauth";
import { getAuthJsonPath } from "./codex/authFile";
import { getSetting } from "./config";
import { refreshAllQuotas, refreshAccountQuota } from "./services/quota";
import { AutoSwitchService } from "./services/autoSwitch";
import { AccountsRepository } from "./storage/accounts";
import { Dashboard } from "./ui/dashboard";
import { StatusBar } from "./ui/statusBar";
import { registerLogger } from "./utils/log";
import { buildAccountId, extractClaims } from "./utils/jwt";

let runtime: ExtensionRuntime | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  runtime = new ExtensionRuntime(context);
  await runtime.activate();
}

export function deactivate(): void {
  runtime?.dispose();
  runtime = undefined;
}

class ExtensionRuntime {
  private readonly repo: AccountsRepository;
  private readonly statusBar: StatusBar;
  private readonly dashboard: Dashboard;
  private readonly autoSwitch: AutoSwitchService;
  private autoRefreshTimer: NodeJS.Timeout | undefined;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.repo = AccountsRepository.fromContext(context);
    this.statusBar = new StatusBar(this.repo);
    this.dashboard = new Dashboard(context, this.repo);
    this.autoSwitch = new AutoSwitchService(this.repo, () => {
      void this.refreshViews();
    });
  }

  async activate(): Promise<void> {
    registerLogger(this.context);
    await this.repo.init();
    this.registerCommands();
    this.registerAuthWatcher();
    this.registerAutoRefresh();
    this.autoSwitch.start(this.context);
    this.context.subscriptions.push(this.statusBar);
    await this.refreshViews();
  }

  dispose(): void {
    if (this.autoRefreshTimer) {
      clearInterval(this.autoRefreshTimer);
    }
    this.statusBar.dispose();
    this.autoSwitch.stop();
  }

  private registerCommands(): void {
    this.context.subscriptions.push(
      vscode.commands.registerCommand("codexSwitch.openDashboard", () => {
        this.dashboard.open();
      }),
      vscode.commands.registerCommand("codexSwitch.addAccount", () => this.addAccount()),
      vscode.commands.registerCommand("codexSwitch.importCurrentAuth", () => this.importCurrentAuth()),
      vscode.commands.registerCommand("codexSwitch.switchAccount", (accountId?: string) => this.switchAccount(accountId)),
      vscode.commands.registerCommand("codexSwitch.refreshQuota", (accountId?: string) => this.refreshQuota(accountId)),
      vscode.commands.registerCommand("codexSwitch.refreshAllQuotas", () => this.refreshAllQuotas()),
      vscode.commands.registerCommand("codexSwitch.removeAccount", (accountId?: string) => this.removeAccount(accountId)),
      vscode.commands.registerCommand("codexSwitch.reauthorizeAccount", (accountId?: string) => this.reauthorizeAccount(accountId)),
      vscode.commands.registerCommand("codexSwitch.openCodexHome", () => this.openCodexHome())
    );
  }

  private registerAuthWatcher(): void {
    const authPath = getAuthJsonPath();
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(path.dirname(authPath), path.basename(authPath))
    );
    let timer: NodeJS.Timeout | undefined;
    const schedule = (): void => {
      if (timer) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        void this.repo.syncActiveFromAuthFile().then(() => this.refreshViews());
      }, 300);
    };
    watcher.onDidChange(schedule, null, this.context.subscriptions);
    watcher.onDidCreate(schedule, null, this.context.subscriptions);
    watcher.onDidDelete(schedule, null, this.context.subscriptions);
    this.context.subscriptions.push(watcher);
  }

  private registerAutoRefresh(): void {
    const apply = (): void => {
      if (this.autoRefreshTimer) {
        clearInterval(this.autoRefreshTimer);
        this.autoRefreshTimer = undefined;
      }
      const minutes = getSetting("quota.autoRefreshMinutes", 0);
      if (minutes <= 0) {
        return;
      }
      this.autoRefreshTimer = setInterval(() => {
        void this.refreshAllQuotas(true);
      }, minutes * 60 * 1000);
    };
    apply();
    this.context.subscriptions.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("codexSwitch.quota.autoRefreshMinutes")) {
          apply();
        }
      })
    );
  }

  private async addAccount(): Promise<void> {
    try {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: "CodexSwitch: adding account", cancellable: true },
        async (_progress, token) => {
          const tokens = await loginWithOAuth(token);
          const account = await this.repo.upsertFromTokens(tokens, false);
          await refreshAccountQuota(this.repo, account).catch((error) =>
            this.repo.updateQuota(account.id, account.quota, error instanceof Error ? error.message : String(error))
          );
          void vscode.window.showInformationMessage(`CodexSwitch added ${account.email}`);
        }
      );
    } catch (error) {
      void vscode.window.showErrorMessage(errorMessage("Add account failed", error));
    } finally {
      await this.refreshViews();
    }
  }

  private async importCurrentAuth(): Promise<void> {
    try {
      const account = await this.repo.importCurrentAuth();
      await refreshAccountQuota(this.repo, account).catch((error) =>
        this.repo.updateQuota(account.id, account.quota, error instanceof Error ? error.message : String(error))
      );
      void vscode.window.showInformationMessage(`CodexSwitch imported ${account.email}`);
    } catch (error) {
      void vscode.window.showErrorMessage(errorMessage("Import failed", error));
    } finally {
      await this.refreshViews();
    }
  }

  private async switchAccount(accountId?: string): Promise<void> {
    const account = accountId ? await this.repo.getAccount(accountId) : await this.pickAccount("Switch Codex account");
    if (!account) {
      return;
    }
    if (account.isActive) {
      void vscode.window.showInformationMessage(`${account.email} is already active.`);
      return;
    }
    try {
      const switched = await this.repo.switchAccount(account.id);
      await this.refreshViews();
      const choice = await vscode.window.showInformationMessage(
        `CodexSwitch switched to ${switched.email}. Reload VS Code so Codex re-reads auth.json?`,
        "Reload",
        "Later"
      );
      if (choice === "Reload") {
        await vscode.commands.executeCommand("workbench.action.reloadWindow");
      }
    } catch (error) {
      void vscode.window.showErrorMessage(errorMessage("Switch failed", error));
    }
  }

  private async refreshQuota(accountId?: string): Promise<void> {
    const account = accountId ? await this.repo.getAccount(accountId) : await this.pickAccount("Refresh quota");
    if (!account) {
      return;
    }
    try {
      await refreshAccountQuota(this.repo, account);
      void vscode.window.showInformationMessage(`CodexSwitch refreshed quota for ${account.email}`);
    } catch (error) {
      await this.repo.updateQuota(account.id, account.quota, error instanceof Error ? error.message : String(error));
      void vscode.window.showWarningMessage(errorMessage("Quota refresh failed", error));
    } finally {
      await this.refreshViews();
    }
  }

  private async refreshAllQuotas(silent = false): Promise<void> {
    const result = await refreshAllQuotas(this.repo);
    await this.refreshViews();
    if (!silent) {
      void vscode.window.showInformationMessage(`CodexSwitch refreshed ${result.success}; failed ${result.failed}.`);
    }
  }

  private async removeAccount(accountId?: string): Promise<void> {
    const account = accountId ? await this.repo.getAccount(accountId) : await this.pickAccount("Remove account");
    if (!account) {
      return;
    }
    const confirmed = await vscode.window.showWarningMessage(`Remove ${account.email} from CodexSwitch?`, { modal: true }, "Remove");
    if (confirmed !== "Remove") {
      return;
    }
    await this.repo.removeAccount(account.id);
    await this.refreshViews();
  }

  private async reauthorizeAccount(accountId?: string): Promise<void> {
    const account = accountId ? await this.repo.getAccount(accountId) : await this.pickAccount("Reauthorize account");
    if (!account) {
      return;
    }
    try {
      const tokens = await loginWithOAuth();
      const claims = extractClaims(tokens.idToken, tokens.accessToken);
      const authorizedId = claims.email ? buildAccountId(claims.email, claims.accountId ?? tokens.accountId, claims.organizationId) : undefined;
      if (authorizedId !== account.id) {
        throw new Error(`Authorized account does not match ${account.email}`);
      }
      await this.repo.upsertFromTokens(tokens, account.isActive);
      await this.refreshQuota(account.id);
    } catch (error) {
      void vscode.window.showErrorMessage(errorMessage("Reauthorization failed", error));
    } finally {
      await this.refreshViews();
    }
  }

  private async openCodexHome(): Promise<void> {
    await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(getAuthJsonPath()));
  }

  private async pickAccount(placeHolder: string) {
    const accounts = await this.repo.listAccounts();
    const selected = await vscode.window.showQuickPick(
      accounts.map((account) => ({
        label: account.email,
        description: `${account.planType ?? "unknown"}${account.isActive ? " · active" : ""}`,
        account
      })),
      { placeHolder, matchOnDescription: true }
    );
    return selected?.account;
  }

  private async refreshViews(): Promise<void> {
    await Promise.all([this.statusBar.refresh(), this.dashboard.refresh()]);
  }
}

function errorMessage(prefix: string, error: unknown): string {
  return `${prefix}: ${error instanceof Error ? error.message : String(error)}`;
}
