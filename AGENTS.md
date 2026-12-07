# Public source and deployment checks

- Never commit API keys, tokens, private keys, service credentials, or populated cloud configuration, including Firebase web API keys. Keep configuration as empty placeholders and inject required values at runtime on the server.
- A live HTML response can contain injected configuration. Never copy it into this repository without restoring its source placeholders first. Prefer the original source branch.
- Before every GitHub write or deployment, run `node scripts/check-public-credentials.mjs` and review the changed files. A successful scan is required but does not replace review for unfamiliar credential formats.
- Do not print matched values in messages, diffs, logs, test output, or reports. Report only the kind, path, and line.
- For command-line commits, enable this repository's hook with `git config core.hooksPath .githooks`. Connector writes bypass local hooks, so run the scanner explicitly before using them.
- Preserve existing save formats, authentication and runtime configuration when changing game visuals.
