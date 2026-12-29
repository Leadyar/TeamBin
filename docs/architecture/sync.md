# Sync

TeamBin keeps one person's devices (for example a laptop and an Android
phone) in step without a TeamBin server. Each device keeps its own SQLite
database and exchanges only the rows that changed. The transport choice is
explained in [ADR 0004](../decisions/0004-hybrid-lan-and-iroh-p2p-sync.md).

## Transports

```text
 Desktop (SQLite + changelog)                     Android (SQLite + changelog)
          │                                                   │
 Tier 1   ├──── LAN HTTP :48731 + UDP beacon :48732 ──────────┤  same network
          │                                                   │
 Tier 2   ├──── iroh QUIC (hole-punched, n0 relay fallback) ──┤  different networks
          │                                                   │
 Tier 3   └──► user-configured HTTP relay (/v1/sync/push|pull) ◄┘  asynchronous mailbox
```

Each sync cycle tries, in order: **active LAN peer → stale LAN URL probe
(1.5 s timeout) → iroh P2P → optional HTTP relay**. All tiers carry the same
AES-256-GCM-encrypted batches, so a relay never sees plaintext.

| Tier | Code | Notes |
| --- | --- | --- |
| LAN | `infrastructure/sync_transport.rs` | HTTP server on preferred port `48731`; UDP broadcast beacon on `48732` for discovery. |
| P2P | `infrastructure/sync_p2p.rs` | `iroh` endpoint, ALPN `/teambin/sync/1`, 10 s connect / 15 s RPC timeouts. Records `last_p2p_path` (`direct` or `relay`). |
| Relay | `infrastructure/sync_transport.rs` (`push_to_relay`, `pull_from_relay`) | Optional; URL and token set with `sync_relay_config_save`. |

The coordinator is `application/sync.rs` (`run_sync_cycle_with_progress`).
`lib.rs` runs it every 15 s, or 250 ms after a local mutation wakes
`sync_notify`. A cycle drains up to 50 pages of 250 records each way.

## When the network services run

The LAN listener, the beacon, and the `iroh` endpoint run only while this device
has an active peer or a pairing code that is still valid. An installation that
never pairs opens no port and contacts nobody.

- `reconcile_sync_network` (`application/sync.rs`) starts or stops them. The sync
  loop calls it before each cycle; revoking a peer and changing the P2P mode call
  it at once.
- `hold_sync_network` starts them for `sync_pair_create` and `sync_pair_accept`
  and keeps them until the guard is dropped, because the device that enters a
  code has nothing stored yet.

## Change capture

- SQL triggers (created with each synced table) append a row to
  `sync_changelog` for every insert, update, and delete on the tables listed in
  `SYNCED_TABLES` (`src-tauri/src/infrastructure/sync.rs`).
- When a remote batch is applied, `sync_internal_flags.suppress_triggers` is set
  so incoming changes do not echo back into the changelog.
- `sync_peers.last_pushed_seq` / `last_pulled_seq` are per-peer cursors.

Synced: workspaces, teams, people, templates, checklist and task instances,
task and postponement events, observations, reviews, evidence metadata,
follow-ups, labels, Jira connections/projects/users/issues/links/status
mappings, task–Jira links, calendar connections and events, meeting notes,
1:1 cadences, analyses, competencies and scores, post-mortems, meeting
attachment metadata, time off, hourly leave, holidays, work schedules,
work locations, workspace preferences,
KPI definitions, analytics settings (working hours and report thresholds),
notifications, and notification group preferences.

Not synced: KPI and report snapshots, saved reports, backups, Jira sync runs,
the document library, evidence and meeting **file content** (planned),
per-device notification deliveries, and credentials.

## Conflict resolution

- **Append-only tables** (`task_events`, `postponement_events`,
  `follow_up_updates`) merge by event ID with insert-or-ignore.
- **Mutable tables** use last-write-wins on the hybrid UTC timestamp stored in
  `sync_row_versions`, with `device_id` as a deterministic tie-breaker.
- **Deletes** are tombstones (`sync_row_versions.deleted = 1`) so a row deleted
  on one device is not resurrected by another.
- **Rows from before change tracking** (seeded defaults, data created before
  sync existed) are queued by `backfill_existing_rows_for_sync` with the lowest
  possible version (`BACKFILL_HLC`, 1970). Their real edit time is unknown, so
  any tracked edit wins: pairing a fresh install never replaces another
  device's settings with its defaults.

## Devices on different versions

Each batch carries the sender's database version. A device refuses a batch from
a newer version, because it would skip tables and columns it does not know and
the sender would never send them again. Its cursor stays, so everything arrives
after the update. Batches from an older version are applied: only the columns
they contain change. The older device's own send cursor waits too, because an
exchange counts only when both directions succeed; it sends the same first 250
changes again until it is updated.

## Pairing

1. Device A calls `sync_pair_create`, which returns a `TPSYNC1:<base64>` bundle
   (shown as a QR code and text). It contains device ID and name, platform, LAN
   URLs, the `iroh` endpoint ID, relay URL, and a fresh shared secret.
2. Device B scans or pastes it and calls `sync_pair_accept`, which sends an
   encrypted hello to A (LAN first, then P2P; 8 s timeout per address). The
   peer is stored on **both** sides only after A accepts the hello, so a failed
   attempt leaves nothing half-paired.
3. A pairing code is **single-use and expires after 15 minutes**
   (`PENDING_PAIRING_TTL_MINUTES`). A accepts hellos only for codes inside the
   window and deletes the code once a device pairs with it; a retried hello from
   that same device is still answered OK. Expired codes are pruned on start-up,
   when a code is created, and when a hello arrives.
4. Sync starts automatically. `sync_preview_peer` shows what the other device
   holds (per-workspace counts).
5. `sync_peer_revoke` marks a peer revoked (after a confirmation in the UI); its
   requests are rejected. Data already synced stays on both devices.

Treat the pairing code as a secret while it is valid.

## Device identity and names

- Each installation owns one sync identity (`sync_device_state`). A marker file
  next to the database (`sync-device-id`) records which device ID belongs to
  this installation. If the database carries another ID (a backup restored
  from another device), or comes from another platform, start-up calls
  `reset_device_identity`: new device ID and P2P key, old pairings deactivated
  (kept, not deleted), user data untouched. The same check runs after an
  in-app restore.
- New devices are named after the host (macOS computer name, Windows/Linux
  host name, Android manufacturer and model). Devices still called
  "TeamBin Device" are renamed on start-up. `sync_device_rename` changes the
  name; paired devices pick it up on the next exchange.

## Protecting local data

Before changes from another device are written for the first time (first sync
with a newly paired device, and otherwise at most once a day),
`apply_remote_batch` copies the whole database to
`<app data>/backups/pre-sync-<UTC time>/teambin.sqlite3`. The newest five
copies are kept; nothing else in the backups folder is touched.

## Security layers

1. **Transport:** `iroh` authenticates the peer's Ed25519 `EndpointId` during
   the QUIC TLS 1.3 handshake. The LAN tier is plain HTTP and relies on layer 2.
2. **Application:** every pairing, preview, and exchange payload is encrypted
   with AES-256-GCM using the pair's shared secret
   (`infrastructure/crypto.rs`).

Secrets are sealed at rest in SQLite with a key from the credential vault; see
[Security › Sync secrets](security.md#sync-secrets).

## P2P mode (`sync_device_state.p2p_mode`)

| Mode | Behavior |
| --- | --- |
| `direct_with_relay_fallback` (default) | n0 preset: DNS/Pkarr discovery, direct hole-punching, public n0 relay only when direct UDP fails. |
| `direct_only` | Relay disabled. Fails behind symmetric NAT or UDP-filtering firewalls. |
| `disabled` | No `iroh` socket; LAN and custom relay only. |

## Status in the UI

`sync_status_get` returns a `SyncStatusSnapshot` with a mode of `lan`,
`p2pDirect`, `p2pRelay`, `relay`, `syncing`, `offline`, or `error`, the pending
change count, and the last sync time. `SyncStatusPill` shows it in the header.
The Sync & devices screen (`src/components/sync/SettingsSyncSection.tsx`) has
four parts: this device (rename, sync now), paired devices (plain-language
state, confirmed removal), add a device ("Show code" / "Scan or enter code"),
and collapsed advanced settings (internet mode, private relay, technical IDs).

- "Last synced" is the newest per-device sync time; it only changes when data
  was actually exchanged with a device.
- A device that cannot be reached is shown as offline, not as an error. Errors
  are reserved for devices that answered and refused (for example this device
  was removed there) or for local failures.
- Remote changes arrive one page at a time; the backend coalesces the
  per-page refresh, and the UI coalesces `sync://updated` reloads
  (`src/lib/coalesce.ts`), so a large first sync does not trigger dozens of full
  reloads.

## Operational limits

- Tiers 1 and 2 need both devices running at the same time. Changes queue in
  `sync_changelog` and flush when both are online.
- Android Doze restricts background sockets with the screen off. Sync is
  designed for foreground use with catch-up on launch and resume.
- Free n0 discovery and relays have no SLA and are rate-limited when relaying.
- Cross-network hole-punching has been verified only in offline localhost
  tests, not across separate live networks.

## Tests

`src-tauri/src/tests/sync.rs` covers pairing bundles, P2P identity persistence,
an offline end-to-end `iroh` pairing/preview/bidirectional sync on loopback
with relays disabled, draining more than 250 records in one cycle, secret
sealing at rest, sealing of legacy plaintext, recovery when sealed secrets
cannot be opened, single-use and expiring pairing codes, no half-paired state
after a failed handshake, identity reset for copied databases, device naming
and renames, "last synced" only after a real exchange, pre-sync safety copies,
fresh-install defaults losing to real settings, and network services that run
only for a peer or a valid pairing code.

Planned work (remote push, DHT discovery, attachment transfer, foreground
service) is tracked in the [roadmap](../product/roadmap.md#sync).
