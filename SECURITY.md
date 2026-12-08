# Security

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub's
[private vulnerability reporting](https://github.com/julianver200/Stash/security/advisories/new),
not in a public issue. Include the version or commit, your OS, and steps to reproduce.

You can expect an acknowledgement within 7 days. Fixes for confirmed issues ship in a new release;
the advisory is published once a fixed build is available. Stash has no auto-update, so the
advisory will say which version to install.

No third-party security audit has been done yet.

## Threat model

**Stash protects against:**

- Someone who copies or steals your `vault.db`, a backup, or an export and tries to read it
  offline.
- Tampering with the vault file: editing, swapping, or moving rows between entries.
- Secrets leaking through plaintext `.env` files left in project folders.
- Copied secrets lingering on the clipboard or in clipboard history.
- A compromised renderer (for example, malicious Markdown in a note) reading keys or sending data
  out.

**Stash does not protect against:**

- Malware or another person running as your OS user **while the vault is unlocked**. They can read
  process memory, take screenshots (on Linux), or log keystrokes.
- The OS, its administrator, or anyone with root.
- Anyone holding your current recovery code. It gives full access by design.
- Rolling back the vault to an older copy. An attacker with disk write access can restore an older
  `vault.db` undetected.

## Crypto design

```
master password ─Argon2id─▶ KEK ─AES-256-GCM wrap─▶ DEK (random, 32 bytes)
DEK ─HKDF-SHA256─▶ K_meta, K_secret, K_header
each entry: AES-256-GCM(K_part, random 96-bit nonce, AAD = vault_id, item_id, part, format)
recovery code ─HPKE (X25519)─▶ sealed copy of the DEK
```

- **KDF:** Argon2id calibrated on the creating machine to at least 400 ms, never below 64 MiB,
  3 passes, 4 lanes, with a 32-byte random salt. KDF parameters read from a file are bounded before
  use, so a crafted file cannot hang the app.
- **Per-entry encryption:** metadata and secrets are sealed separately under different subkeys.
  The AAD binds each blob to its vault, entry, and part, so blobs cannot be moved or swapped.
  Plaintexts are padded (Padmé) so short secrets all encrypt to the same length.
- **Header integrity:** an HMAC covers every header field not already bound to the KEK.
- **Rotation:** changing the password or regenerating the recovery code rotates the DEK and
  re-encrypts every entry and kept backup. A counter forces rotation long before the random-nonce
  limit.
- **No password verifier is stored.** A wrong password is detected only by the AES-GCM tag on the
  wrapped DEK.

## Process and platform hardening

- **Zero network.** Every renderer request outside `app://stash` is blocked, the CSP sets
  `connect-src 'none'`, spellcheck downloads and proxy discovery are disabled, and the main process
  is barred from network APIs. An end-to-end test (`pnpm test:e2e:netlog`) records a Chromium
  netlog and fails on any outside host.
- **Renderer isolation.** Sandboxed renderers, `contextIsolation`, a strict CSP, an in-memory
  session, and Zod validation of every IPC call in the main process. Keys never reach the
  renderer; a secret does only while revealed.
- **Electron Fuses.** Packaged builds turn off `RunAsNode`, `NODE_OPTIONS`, and `--inspect`
  arguments, and only load app code from the asar archive (integrity-checked on macOS and
  Windows). This stops the Stash binary being reused as a Node runtime or debugged to read an
  unlocked vault.
- **Clipboard.** Copies happen in the main process, carry the OS "concealed" marker so clipboard
  managers skip them, and are cleared after 30 seconds, on lock, and on quit, but only if the
  clipboard still holds the value Stash wrote.
- **Memory.** Keys are held in `Buffer`s and zeroed on lock, suspend, and quit.
- **SQLite.** `secure_delete`, `trusted_schema = OFF`, defensive mode, and an exact schema check
  before any file is read.

## Known limitations

- **Strings cannot be wiped.** The master password, the recovery code, and revealed values are
  JavaScript strings and may stay in memory until the vault locks.
- **No memory locking.** Keys can reach swap or a hibernation file while unlocked.
- **Deleted data below SQLite.** Freed pages are zeroed inside `vault.db`, but filesystem
  snapshots, SSD wear-levelling, and other backups may keep old ciphertext.
- **TOTP in the same vault** as the password turns two factors into one for anyone who opens it.
- **Platform verification.** Zero-network and clipboard-history exclusion are verified on Linux
  X11 only. Windows, macOS, and Wayland still need the same checks before a release there.
- **Linux gaps.** No screen-capture protection, no `lock-screen` event, and the global hotkey may
  not register on Wayland.
- **Unsigned builds and no auto-update.** Verify checksums, and install new releases to get
  Electron security fixes.
