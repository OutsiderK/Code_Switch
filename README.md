# CodexSwitch

Secure, lightweight multi-account switching for the Codex VS Code extension.

## Features

- Add Codex accounts with OAuth.
- Import the currently active `~/.codex/auth.json`.
- Switch the active Codex account by writing the selected account to `auth.json`.
- View saved accounts and quota in a small dashboard.
- Optional low-quota automatic switching.
- Store saved account tokens only in VS Code `SecretStorage`.

## Security Notes

Codex itself reads the active account from `~/.codex/auth.json`, so the active
account must exist there in plain JSON. CodexSwitch keeps only the active
account in that file and stores other saved account tokens in VS Code
`SecretStorage`.

CodexSwitch does not write `~/.ai_deck`, does not export token-sharing JSON,
does not fetch remote announcements, and only sends authenticated requests to
`auth.openai.com` and `chatgpt.com`.

Quota data comes from ChatGPT backend endpoints used by Codex. These endpoints
are not public API contracts, so quota display may fail without breaking account
switching.

## Development

```bash
npm install
npm run verify
```

Press F5 in VS Code to start an Extension Development Host.
