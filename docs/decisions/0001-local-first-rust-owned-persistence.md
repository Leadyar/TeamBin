# 0001. Local-first app with Rust-owned persistence

- Status: Accepted
- Date: 2026-11-12

## Context

TeamBin holds sensitive people data (quality reviews, problems, evidence)
and must stay usable offline. It must later support more devices without a
rewrite, and run on desktop and mobile.

## Decision

- Build on Tauri 2 with a React + TypeScript frontend and a Rust backend.
- SQLite (via SQLx with ordered migrations) is the local source of truth;
  binary attachments live on the filesystem, content-addressed by SHA-256.
- React is presentation only. All SQL, filesystem access, credentials,
  validation, and integrations live in Rust behind explicit Tauri commands.
- Rust is layered: `commands` → `application` → `domain`, with
  `infrastructure` behind traits for external systems.
- Entities use UUIDs and carry `workspace_id`; timestamps are UTC with a
  per-workspace IANA timezone.
- No cloud service, account, or telemetry is required.

## Alternatives considered

- **Electron + Node backend:** larger footprint; weaker mobile story.
- **Cloud backend:** contradicts privacy and offline goals.
- **Frontend-side SQLite (plugin SQL from JS):** puts persistence rules and
  credentials in the WebView and makes invariants harder to enforce and test.

## Consequences

- Every feature needs a Rust command and a typed frontend adapter.
- Business rules are testable with temporary databases, independent of UI.
- UUIDs and UTC timestamps made device-to-device sync
  ([0004](0004-hybrid-lan-and-iroh-p2p-sync.md)) possible without a schema
  rewrite.
