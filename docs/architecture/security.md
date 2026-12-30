# Security model

This page describes how TeamBin protects data today. To report a
vulnerability, follow [`SECURITY.md`](../../SECURITY.md).

## Trust boundaries

| Boundary | Rule |
| --- | --- |
| WebView ↔ Rust | React calls explicit commands only. It never receives secrets, SQL, or filesystem paths outside DTOs. The CSP limits `connect-src` to Tauri IPC. |
| Capabilities | `src-tauri/capabilities/default.json` grants `core:default` and `core:webview:allow-print` to the `main`, `tray-popover`, `quick-hud`, and `mini-widget` windows. Add permissions only when a feature needs them. |
| Rust ↔ remote services | Jira, calendar, relay, and n0 traffic is made from Rust with rustls. Responses are not logged in full. |
| Device ↔ device | Sync payloads are AES-256-GCM encrypted with a per-pair shared secret (see [Sync](sync.md#security-layers)). |

## What leaves the device

There is no TeamBin server and no telemetry. The app contacts:

- **GitHub, for updates:** at the start and once a day, the list of TeamBin
  releases. GitHub sees the IP address, as with any request. **Settings ›
  General › Updates** turns it off. An update is downloaded only after the user
  agrees, and installed only if it is signed with the release key
  ([ADR 0022](../decisions/0022-updates-from-github-releases.md)).
- **Services you connect:** Jira, calendars, mail, and an optional sync relay.
- **The local network, only for sync:** a UDP broadcast every five seconds with
  the device's name, ID, platform, and sync port, and an HTTP listener for
  paired devices (port 48731).
- **n0's public discovery and relay servers, only for sync:** `iroh` registers
  this device's public key and address there so that paired devices can find each
  other over the internet. **Sync & devices › Advanced**, internet mode
  *Disabled*, turns it off.

  Both run only while a device is paired or a pairing code is valid (15
  minutes). See [Sync › When the network services run](sync.md#when-the-network-services-run).
- **Hugging Face, only for transcripts:** the first recording in a language
  downloads its speech model from a pinned revision. The file is used only when
  its SHA-256 matches the one in the app. Speech is recognized on the device; no
  audio or text is sent.
- **Anthropic, only with consent:** AI features run through the user's own
  Claude Code (see [ADR 0009](../decisions/0009-document-agent-through-claude-code-cli.md)).

## Credentials

Jira Personal Access Tokens and calendar credentials are stored by
`EncryptedVaultCredentialStore` (`src-tauri/src/infrastructure/credentials.rs`)
on every platform:

- Secrets are encrypted with AES-256-GCM in `.secrets.vault` in the app data
  directory. The 256-bit key is in `.secrets.key` with `0600` permissions on
  Unix.
- Decrypted values are cached in memory so repeated reads do not prompt the OS.
- On desktop, a secret missing from the vault is looked up once in the OS
  keychain (`keyring`) and migrated into the vault (legacy data).
- SQLite stores only a `credential_ref`; the frontend never sees the secret.

**Limitation:** the vault key sits next to the vault, so the protection is
equivalent to file-permission protection of the data directory, not
hardware- or OS-keychain-backed protection. Anyone with read access to the
user's app data directory can recover stored tokens.

## Backups

`backup_create` supports three protection modes:

| Mode | Protection |
| --- | --- |
| `plain` | No encryption; integrity hashes only. |
| `passphrase` | AES-256-GCM with a key from PBKDF2-HMAC-SHA256 (100,000 iterations). |
| `os_keychain` | AES-256-GCM with a random key stored in the credential store as `backup-key:<id>` (despite the name, this is the encrypted vault described above). |

Every backup has a manifest with SHA-256 hashes for the database and each
attachment. `backup_validate` and `backup_restore` verify all hashes and run
SQLite `PRAGMA integrity_check` before touching live data; restore takes a
safety snapshot first.

## Evidence integrity

Attachments are content-addressed by SHA-256. `evidence_read` verifies the
hash on read, and `evidence_verify` checks a whole workspace's attachment
store.

## Sync secrets

- The pairing code (`TPSYNC1:…`) contains the shared secret. Anyone who sees
  the QR code or text can pair; show it only to your own device.
- The device's `iroh` private key, peer shared secrets, pending pairing
  secrets, and the relay token are **sealed at rest**: SQLite stores
  `sealed:v1:<base64>` AES-256-GCM ciphertext, and the sealing key
  (`sync-secret-sealing-key`) lives in the credential vault. Database copies
  and plain backups therefore contain no usable sync secrets.
- Plaintext values from older databases or backups are sealed at start-up and
  after a restore (`seal_legacy_sync_secrets`).
- If a database is restored on a device whose vault lacks the sealing key, the
  sealed values cannot be opened: the device gets a new P2P identity, peers
  must pair again, and the relay token must be re-entered. Nothing fails hard.
- The LAN tier uses plain HTTP; confidentiality and integrity come from the
  application-layer encryption. P2P additionally uses QUIC TLS 1.3 with
  authenticated endpoint IDs.
- `sync_peer_revoke` stops accepting requests from a revoked device.

## Transport security

Every outgoing TLS connection (the shared HTTP client for Jira, calendars,
mail, and the relay, plus IMAP) uses one rustls configuration from
`src-tauri/src/infrastructure/tls.rs`:

- Certificates are verified against the system trust store plus the bundled
  Mozilla roots, so a company CA installed on the computer is honoured.
- A certificate that fails verification (for example an internal Exchange
  server with a self-signed certificate) is refused and remembered for the
  session with its host and SHA-256 fingerprint. The UI shows a banner and
  lists it in **Settings → Certificates**.
- The user may trust that exact certificate for that host after comparing its
  fingerprint. Only a certificate a server actually presented can be trusted
  (`tls_certificate_trust` rejects any other fingerprint), and nothing is
  trusted automatically.
- A trusted certificate is accepted even if its name or dates do not verify,
  but the handshake signature is always checked, so a pin cannot be satisfied
  without the certificate's private key. A different certificate from the
  same host is refused again.
- Trusted certificates live in the local-only `tls_trusted_certificates`
  table: they are not synced, because each device decides what it trusts.
  They are reloaded at start-up and after a restore.

## Logging

Never log credentials, tokens, pairing codes, shared secrets, or complete Jira
or calendar responses. Errors returned to the UI use safe `AppError` messages.
