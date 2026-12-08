# Stash

An offline vault for `.env` secrets, API keys, and passwords. Paste a `.env` file and Stash splits
it into masked `KEY=VALUE` rows, grouped by project and environment (dev, staging, prod). Every
value is encrypted (AES-256-GCM, Argon2id) in a local SQLite vault, stays hidden until you reveal
it, and is wiped from your clipboard after 30 seconds. No accounts, no sync, no network: ever.

Stash runs on Windows, macOS, and Linux. It is open source under GPL-3.0.

> **Status:** pre-release. No third-party security audit has been done. See
> [SECURITY.md](SECURITY.md) for what Stash does and does not protect against.

## What it does

- **`.env` first.** Paste a whole `.env` and it is parsed into rows. Diff two environments, move a
  KEY between them, and copy any environment back out as a formatted `.env` block.
- **Logins and notes too.** Logins with optional TOTP codes, Markdown secure notes (code blocks,
  checklists for recovery codes), and a password generator.
- **Keyboard first.** Ctrl+K searches the whole vault; a global hotkey opens Stash from any app.
- **Locks itself.** Auto-lock after idle time (1 to 60 minutes, never off) with a 30-second warning,
  and on OS lock or suspend.
- **Recoverable.** A printable recovery code, daily and event-driven backups (7 kept), and
  export and import.
- **No knobs to get wrong.** There is no cipher, KDF, or network setting.

## Install

There are no published releases yet. Build from source:

```sh
pnpm install
pnpm dist          # all targets for the current OS, into dist/
pnpm dist:linux    # AppImage and .deb only
pnpm checksums     # writes dist/SHA256SUMS
```

Verify a download against the release's checksums:

```sh
sha256sum -c SHA256SUMS --ignore-missing
```

### Unsigned builds

The first releases are not code-signed (macOS builds are ad-hoc signed). Your OS will warn you:

- **macOS:** right-click Stash.app, choose **Open**, then confirm.
- **Windows:** in the SmartScreen dialog choose **More info**, then **Run anyway**.

Only do this for a build whose checksum matches the published `SHA256SUMS`, or one you built
yourself.

## Develop

Requires Node.js 26 and pnpm.

```sh
pnpm dev                # run with hot reload
pnpm test               # unit tests
pnpm typecheck && pnpm lint
pnpm test:e2e           # Playwright end-to-end tests (builds first)
pnpm test:e2e:netlog    # proves the app makes zero outside network requests
pnpm license:check      # production dependencies must be GPL-3.0 compatible
```

Built with Electron, React, TypeScript, Tailwind CSS, and shadcn/ui. Secrets and keys live only
in the main process; the sandboxed renderer sees a secret only while you reveal it.

## Security

Read [SECURITY.md](SECURITY.md) for the threat model, the crypto design, known limitations, and how
to report a vulnerability.

## License

[GPL-3.0-only](https://www.gnu.org/licenses/gpl-3.0.html)
