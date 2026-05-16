(function () {
  const vscode = acquireVsCodeApi();
  const accountsEl = document.getElementById("accounts");
  const settingsEl = document.getElementById("settings");

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    const action = target.dataset.action;
    if (!action) {
      return;
    }
    vscode.postMessage({ type: "action", action, accountId: target.dataset.accountId });
  });

  window.addEventListener("message", (event) => {
    const message = event.data;
    if (!message || message.type !== "snapshot") {
      return;
    }
    renderSettings(message.state.settings);
    renderAccounts(message.state.accounts);
  });

  function renderSettings(settings) {
    settingsEl.replaceChildren(
      setting("Auto switch", settings.autoSwitchEnabled ? "Enabled" : "Disabled"),
      setting("Threshold", settings.thresholdPercent + "%"),
      setting("Switch poll", settings.pollMinutes + " min"),
      setting("Quota refresh", settings.autoRefreshMinutes ? settings.autoRefreshMinutes + " min" : "Manual")
    );
  }

  function setting(label, value) {
    const node = document.createElement("div");
    node.className = "setting";
    node.append(text("div", label, "meta"), text("div", value, "email"));
    return node;
  }

  function renderAccounts(accounts) {
    accountsEl.replaceChildren();
    if (!accounts.length) {
      accountsEl.append(text("p", "No saved accounts yet. Add an account or import the current auth.json."));
      return;
    }
    for (const account of accounts) {
      accountsEl.append(accountCard(account));
    }
  }

  function accountCard(account) {
    const card = document.createElement("article");
    card.className = "account";
    const head = document.createElement("div");
    head.className = "account-head";
    const title = document.createElement("div");
    title.append(text("div", account.email, "email"));
    title.append(text("div", [account.planType || "unknown", account.accountId || ""].filter(Boolean).join(" · "), "meta"));
    head.append(title);
    if (account.isActive) {
      head.append(text("span", "Active", "badge active"));
    }
    card.append(head);
    card.append(text("div", quotaText(account), "quota"));
    if (account.tags && account.tags.length) {
      card.append(text("div", "Tags: " + account.tags.join(", "), "tags"));
    }
    if (account.quotaError) {
      card.append(text("div", account.quotaError, "error"));
    }
    const actions = document.createElement("div");
    actions.className = "row-actions";
    actions.append(
      actionButton("switch", account.id, "Switch", account.isActive),
      actionButton("refresh", account.id, "Refresh"),
      actionButton("reauthorize", account.id, "Reauth"),
      actionButton("tags", account.id, "Tags"),
      actionButton("remove", account.id, "Remove", false, "danger")
    );
    card.append(actions);
    return card;
  }

  function quotaText(account) {
    const quota = account.quota || {};
    const hourly = typeof quota.hourlyPercentage === "number" ? quota.hourlyPercentage + "%" : "--";
    const weekly = typeof quota.weeklyPercentage === "number" ? quota.weeklyPercentage + "%" : "--";
    const hourlyReset = formatReset(quota.hourlyResetTime);
    const weeklyReset = formatReset(quota.weeklyResetTime);
    const updated = quota.rawUpdatedAt ? new Date(quota.rawUpdatedAt).toLocaleString() : "never";
    return "5h remaining: " + hourly + " · resets: " + hourlyReset + " · 7d remaining: " + weekly + " · resets: " + weeklyReset + " · updated: " + updated;
  }

  function formatReset(epochSeconds) {
    if (typeof epochSeconds !== "number") {
      return "--";
    }
    return new Date(epochSeconds * 1000).toLocaleString();
  }

  function actionButton(action, accountId, label, disabled, extraClass) {
    const button = document.createElement("button");
    button.textContent = label;
    button.dataset.action = action;
    button.dataset.accountId = accountId;
    button.disabled = Boolean(disabled);
    if (extraClass) {
      button.className = extraClass;
    } else if (action !== "switch") {
      button.className = "secondary";
    }
    return button;
  }

  function text(tag, value, className) {
    const node = document.createElement(tag);
    node.textContent = value || "";
    if (className) {
      node.className = className;
    }
    return node;
  }
})();
