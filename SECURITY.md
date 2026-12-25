# Security Policy

## How TeamBin protects your data

TeamBin is local-first: the SQLite database, evidence files, backups, and
credentials stay in the app data directory on your device. There is no
TeamBin server.

- Jira and calendar credentials are stored in an AES-256-GCM encrypted local
  vault and never reach the UI or logs.
- Evidence files are content-addressed and verified with SHA-256.
- Backups can be encrypted (AES-256-GCM, PBKDF2 passphrase or stored key) and
  are validated before restore.
- Device sync payloads are end-to-end encrypted with a per-pair secret.

The full model, including current limitations, is in
[docs/architecture/security.md](docs/architecture/security.md).

## Reporting a vulnerability

Please **do not** report security vulnerabilities in public GitHub issues.

Use GitHub **Private Vulnerability Reporting** ("Report a vulnerability" under
the Security tab) or contact the maintainers directly, and include:

1. A description of the vulnerability and the affected component (`src/`,
   `src-tauri/src/`, capabilities, sync protocol, or backup format).
2. Steps to reproduce.
3. Potential impact and, if known, a suggested fix.

We aim to acknowledge reports within 72 hours and to coordinate a fix before
public disclosure.
