# Roadmap

This page lists planned work and known gaps. Delivered work is recorded in
[`CHANGELOG.md`](../../CHANGELOG.md). Items are ordered by priority within each
section; none of them are implemented unless stated.

## Sync

See [Sync architecture](../architecture/sync.md) for the current design.

1. **Field-test cross-network P2P.** NAT hole-punching between separate live
   networks (home Wi-Fi ↔ mobile CGNAT) has not yet been verified.
2. **Real-time remote push.** Keep idle `iroh` connections to online peers and
   send a lightweight wake frame on local mutations so remote edits arrive in
   under a second instead of waiting for the 15-second tick.
3. **Decentralized discovery.** Evaluate `iroh` Mainline DHT and mDNS address
   lookup so discovery works without n0 DNS.
4. **Attachment transfer.** Wire `sync_attachments_state` into the
   `/teambin/sync/1` protocol with chunked QUIC streams so evidence files
   sync device-to-device. Today only evidence *metadata* syncs.
5. **Android foreground service** (optional) for continuous sync while the user
   switches apps during meetings.
6. **Interface selection on multi-homed hosts.** `iroh` advertises every local
   interface, including VPN and VM-bridge addresses. The offline tests stalled
   intermittently until they bound to loopback, which suggests real devices
   with a VPN active may also pick unroutable paths. Verify in the field and
   consider filtering advertised addresses.

## Product and UI

1. **Page consistency audit.** Bring History, Analytics/Reports, Integrations,
   Settings, and Workspaces fully in line with the
   [UI guidelines](../design/ui-guidelines.md), one page at a time, without
   changing command contracts.
2. **State coverage.** Add explicit loading, empty, error, disabled, and
   reduced-motion states where a page only has its happy path.
3. **Accessible UI verification.** Add automated UI checks for navigation, the
   More menu, the workspace switcher, the command palette, and core CRUD flows
   when a desktop test harness is available.

## Guardrails for roadmap work

- Keep Jira field ownership one-way unless bidirectional sync is explicitly
  approved (see [ADR 0003](../decisions/0003-jira-data-ownership.md)).
- Keep attachments content-addressed and backups verifiable.
- Put new integrations behind adapters with deterministic offline tests.
- A visual redesign must not change schema or persistence. Before redesigning a
  page, identify its primary task, screen ID, component, Tauri commands,
  persisted aggregates, required states (light/dark, RTL, responsive, focus,
  empty, error), and translation keys.
