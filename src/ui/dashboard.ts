import * as vscode from "vscode";
import { getSetting } from "../config";
import { AccountsRepository } from "../storage/accounts";
import { StoredAccount } from "../types";

type DashboardAction =
  | "add"
  | "import"
  | "refreshAll"
  | "switch"
  | "refresh"
  | "remove"
  | "reauthorize"
  | "tags"
  | "openAuth";

export class Dashboard {
  private panel: vscode.WebviewPanel | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly repo: AccountsRepository
  ) {}

  open(): void {
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel("codexSwitchDashboard", "CodexSwitch", vscode.ViewColumn.Active, {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, "media")]
      });
      this.panel.webview.html = this.renderShell(this.panel.webview);
      this.panel.onDidDispose(() => {
        this.panel = undefined;
      });
      this.panel.webview.onDidReceiveMessage((message: { type?: string; action?: DashboardAction; accountId?: string }) => {
        void this.handleMessage(message);
      });
    } else {
      this.panel.reveal();
    }
    void this.refresh();
  }

  async refresh(): Promise<void> {
    if (!this.panel) {
      return;
    }
    const accounts = await this.repo.listAccounts();
    await this.panel.webview.postMessage({
      type: "snapshot",
      state: {
        accounts,
        settings: {
          autoSwitchEnabled: getSetting("autoSwitch.enabled", false),
          thresholdPercent: getSetting("autoSwitch.thresholdPercent", 20),
          pollMinutes: getSetting("autoSwitch.pollMinutes", 10),
          autoRefreshMinutes: getSetting("quota.autoRefreshMinutes", 0)
        }
      }
    });
  }

  private async handleMessage(message: { type?: string; action?: DashboardAction; accountId?: string }): Promise<void> {
    if (message.type !== "action" || !message.action) {
      return;
    }
    switch (message.action) {
      case "add":
        await vscode.commands.executeCommand("codexSwitch.addAccount");
        break;
      case "import":
        await vscode.commands.executeCommand("codexSwitch.importCurrentAuth");
        break;
      case "refreshAll":
        await vscode.commands.executeCommand("codexSwitch.refreshAllQuotas");
        break;
      case "openAuth":
        await vscode.commands.executeCommand("codexSwitch.openCodexHome");
        break;
      case "switch":
        await commandWithAccount("codexSwitch.switchAccount", message.accountId);
        break;
      case "refresh":
        await commandWithAccount("codexSwitch.refreshQuota", message.accountId);
        break;
      case "remove":
        await commandWithAccount("codexSwitch.removeAccount", message.accountId);
        break;
      case "reauthorize":
        await commandWithAccount("codexSwitch.reauthorizeAccount", message.accountId);
        break;
      case "tags":
        if (message.accountId) {
          await this.editTags(message.accountId);
        }
        break;
    }
    await this.refresh();
  }

  private async editTags(accountId: string): Promise<void> {
    const account = await this.repo.getAccount(accountId);
    if (!account) {
      return;
    }
    const value = await vscode.window.showInputBox({
      title: `Tags for ${account.email}`,
      value: account.tags?.join(", ") ?? "",
      prompt: "Comma-separated tags, max 10 tags.",
      ignoreFocusOut: true
    });
    if (value === undefined) {
      return;
    }
    await this.repo.setTags(accountId, value.split(","));
  }

  private renderShell(webview: vscode.Webview): string {
    const css = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "media", "dashboard.css"));
    const js = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "media", "dashboard.js"));
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; script-src ${webview.cspSource};">
  <link rel="stylesheet" href="${css}">
  <title>CodexSwitch</title>
</head>
<body>
  <main class="shell">
    <header class="toolbar">
      <div>
        <h1>CodexSwitch</h1>
        <p>Secure local account switching for Codex.</p>
      </div>
      <div class="toolbar-actions">
        <button data-action="add">Add OAuth</button>
        <button data-action="import">Import auth.json</button>
        <button data-action="refreshAll">Refresh All</button>
      </div>
    </header>
    <section class="settings" id="settings"></section>
    <section class="accounts" id="accounts"></section>
  </main>
  <script src="${js}"></script>
</body>
</html>`;
  }
}

async function commandWithAccount(command: string, accountId?: string): Promise<void> {
  if (!accountId) {
    return;
  }
  await vscode.commands.executeCommand(command, accountId);
}

export function accountDisplayName(account: StoredAccount): string {
  return account.label?.trim() || account.email;
}
