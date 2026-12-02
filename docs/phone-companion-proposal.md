# Proposal: Local Wi-Fi Phone Companion Mode (Architecture & Security Design)

> **Status:** Design proposal only — **not implemented**. No networking servers, pairing endpoints, or architectural changes have been added to Eave.

## 1. Problem & Potential Benefits

Desktop OS screen-capture exclusion has hard platform limits:
- **Linux (GNOME Wayland / X11)**: Electron cannot hide windows from full-monitor PipeWire or X11 capture.
- **macOS 14+ (ScreenCaptureKit)**: Modern browsers, Zoom, and OBS can still capture windows marked `NSWindowSharingNone` during full-display shares.

A **Local Wi-Fi Phone Companion Mode** would mirror Eave's live transcript and suggested answers onto a user's smartphone or tablet on the same local network, offering:
- **Physical screen isolation**: Zero pixels of Eave appear on the shared computer display, guaranteeing capture privacy regardless of OS, compositor, or meeting client.
- **Glanceable second display**: The user can place their phone beside or below their webcam for natural reading ergonomics during full-screen coding or slide presentations.
- **Remote trigger controls**: Optional one-tap **Answer now**, **Shorter**, **Regenerate**, or **Scroll** controls from the phone without moving the desktop cursor or switching windows.

## 2. Proposed Architecture (High-Level)

- **Opt-in desktop host inside Electron Main Process**: Disabled by default. Only starts when the user explicitly toggles Phone Companion Mode on, and binds strictly to a chosen local LAN interface (never `0.0.0.0` blindly when multiple untrusted interfaces exist, and never exposed to the public internet).
- **Transport**: Local HTTPS + WebSocket Secure (`wss://`) served from the desktop main process on an ephemeral port, streaming a minimal read-only projection of `OverlaySyncPayload` (status, active question, streamed answer tokens, optional redacted transcript).
- **Zero-install mobile client**: A lightweight static HTML/JS companion view served directly by the desktop host to the phone's mobile browser (Safari / Chrome), requiring no App Store install or cloud relay.
- **Strict key isolation**: API keys, raw audio buffers, Whisper models, and Settings mutations **never** leave the desktop or cross the LAN.

## 3. Threat Model & Security Considerations

Local networks (offices, coworking spaces, hotels, cafés, shared apartments) must be treated as **hostile networks**.

| Threat | Risk | Required Mitigation Before Implementation |
| --- | --- | --- |
| **Passive LAN eavesdropping** | Plaintext `http://` / `ws://` exposes live interview answers, resume details, and call transcripts to anyone on the Wi-Fi. | Mandatory encrypted transport: local TLS (`https://` + `wss://`) with ephemeral self-signed certificate pinned via QR fingerprint, or application-layer end-to-end encryption (e.g. X25519 + AES-GCM / ChaCha20-Poly1305 derived from a QR-scanned 256-bit shared secret, avoiding mobile browser self-signed cert friction). |
| **Unauthorized LAN client / port scanning** | Another device on the subnet discovers the open port and connects to read answers or trigger paid LLM calls. | Short-lived, single-use pairing QR code containing a high-entropy 256-bit session token + explicit **desktop confirmation prompt** (comparing a 6-digit Short Authentication String / PIN before admitting a device). |
| **CSRF, Cross-Origin WebSocket hijacking & DNS rebinding** | A malicious website open in a browser tab tries to connect to `localhost` or the LAN IP. | Strict `Origin` & `Host` validation, opaque bearer/HMAC token authentication on WebSocket handshake (not cookies), and explicit non-wildcard CORS refusal. |
| **Persistent / forgotten pairing** | Old paired device silently receives transcripts days later. | Ephemeral per-session pairing by default, visible **"1 phone connected"** indicator in Eave's header with 1-click **Disconnect & revoke**, and automatic shutdown when the live session ends or Eave quits. |
| **Abuse of LLM quota via phone actions** | Compromised or accidental taps repeatedly trigger LLM requests. | Read-only mode by default; remote trigger actions (`Answer now` / `Shorter`) opt-in and rate-limited in the main process. |
| **Sensitive transcript retention on phone** | Answers stay cached in mobile browser history or screenshots. | `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, in-memory state only (no `localStorage`/`IndexedDB`), and automatic blanking when disconnected. |

## 4. Practical Limitations

- **Client / AP isolation**: Corporate, university, hotel, and public Wi-Fi networks frequently enable AP isolation, blocking peer-to-peer phone-to-laptop traffic completely. (USB tethering or a personal mobile hotspot works as a fallback.)
- **Host firewall prompts**: Windows Defender Firewall, macOS Application Firewall, and Linux `ufw`/`firewalld` may block inbound LAN ports until explicitly allowed.
- **TLS UX on mobile browsers**: Plain self-signed HTTPS certs trigger alarming interstitial warnings on iOS Safari / Android Chrome; application-layer encryption (WebCrypto ECDH + AES-GCM over local WS bootstrapped via QR secret, or pairing over a trusted local mechanism) must be designed carefully so users are never trained to click through browser certificate warnings.
- **Eye-gaze & battery ergonomics**: Looking down at a phone during a video call can still be noticeable unless positioned directly beneath the webcam; prolonged screen-on streaming drains phone battery.
- **Latency on congested Wi-Fi**: Slight jitter compared to local IPC to the desktop overlay.

## 5. Recommended Future Rollout (Only When Approved)

1. **Spec & Crypto Review**: Finalize the pairing protocol (QR-bootstrapped ephemeral key exchange, SAS confirmation, revocation, and WebCrypto framing) and document threat sign-off.
2. **Read-Only Companion Prototype**: Local-only server behind an explicit Settings toggle, single connected device limit, clear active-connection banner in the main header, and automated security tests (unauthenticated rejection, bad Origin rejection, token expiry, disconnect cleanup).
3. **Optional Controls & Diagnostics**: Opt-in remote trigger actions plus clear LAN/AP-isolation diagnostics when the phone cannot reach the desktop.
