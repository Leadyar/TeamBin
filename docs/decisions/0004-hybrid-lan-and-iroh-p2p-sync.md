# 0004. Hybrid LAN + `iroh` P2P + optional relay sync

- Status: Accepted
- Date: 2026-12-01

## Context

The user works on a laptop and an Android phone, often in meetings where the
devices are on different networks (office Wi-Fi and mobile CGNAT). Full
backup/restore between devices is too slow. Plain HTTP between devices cannot
accept inbound connections across home NAT or carrier-grade NAT, and the
project must not require a TeamBin-operated server.

## Decision

Exchange row-level deltas captured by SQL triggers in `sync_changelog`, merged
with last-write-wins plus tombstones, over three tiers behind one coordinator:

1. **LAN:** direct HTTP with UDP broadcast discovery, woken immediately on
   local writes (250 ms debounce).
2. **Internet P2P with `iroh`:** QUIC with NAT hole-punching and free
   Pkarr/DNS discovery; n0 public relays only as a fallback, configurable to
   direct-only or disabled.
3. **Optional HTTP relay:** a user-configured mailbox for when the devices are
   not online at the same time.

All tiers carry the same AES-256-GCM payloads keyed by the pair's shared
secret, so relays only see ciphertext.

## Alternatives considered

| Option | Why not chosen |
| --- | --- |
| WebRTC with public Nostr/MQTT signaling | Heavy `webrtc-rs` stack or breaks the WebView CSP boundary; WebView WebRTC is throttled on Android; no free TURN for strict NATs. |
| Tailscale / WireGuard | Requires a separate VPN app and account on every device. |
| Cloud object store or Cloudflare Worker relay only | Requires an always-on service and adds latency when devices are online together. |

`iroh` is pure Rust, compiles for `aarch64-linux-android`, uses the existing
`ring` crypto stack, and supports multiplexed streams for future attachment
transfer.

## Consequences

- Direct P2P needs both devices running; changes queue until then.
- Android background limits mean sync is foreground-oriented with catch-up on
  resume.
- `iroh` requires installing the `ring` rustls provider at startup.
- Public n0 infrastructure has no SLA; direct-only mode trades reach for
  privacy.
- Follow-ups (remote push, DHT discovery, attachment transfer) are on the
  [roadmap](../product/roadmap.md#sync).
