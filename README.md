<div align="center">

# LinkDrop

**Direct peer-to-peer file and text transfer across devices — zero cloud storage, end-to-end encrypted.**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-linkdrop--rafi716.netlify.app-6C63FF?style=for-the-badge&logo=netlify&logoColor=white)](https://linkdrop-rafi716.netlify.app)
[![React](https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev)
[![WebRTC](https://img.shields.io/badge/WebRTC-P2P%20DTLS-333333?style=for-the-badge&logo=webrtc&logoColor=white)](https://webrtc.org)

[Features](#key-features) • [Architecture](#architecture) • [Security](#security-model) • [Quick Start](#quick-start) • [Deployment](#deployment-netlify--cloudflare-turn) • [Testing](#testing)

<br />

<img src="./desktop.png" alt="LinkDrop Desktop Interface" width="100%" />

</div>

---

## Overview

**LinkDrop** is a browser-based peer-to-peer transfer utility built for moving files and text directly between computers and phones—without uploading anything to a cloud server.

- **Nearby Mode** pairs devices on the same Wi-Fi or hotspot over a local WebSocket helper and transfers directly over LAN WebRTC.
- **Worldwide Mode** connects devices across different networks using PeerJS signaling, fast STUN servers, and an optional **Cloudflare Realtime TURN** relay protected by a server-verified host passcode.
- **Large-File Engine** streams multi-gigabyte files directly to disk with batched writes, backpressure control, screen wake lock, and offset-based resume.

---

## Key Features

| Capability | Nearby (LAN) | Worldwide (Internet) |
| --- | --- | --- |
| **Pairing** | QR code or 6-digit code via local Node helper | Invite link, QR code, or 6-digit code + 4-digit check |
| **Transport** | Direct LAN WebRTC DataChannel | Direct P2P (STUN) with automatic Cloudflare TURN fallback |
| **Encryption** | End-to-end encrypted (WebRTC DTLS) | End-to-end encrypted (WebRTC DTLS) |
| **Cloud Storage** | None | None |
| **Host Access Gate** | Open on trusted LAN | Optional server-enforced passcode (`RELAY_ACCESS`) per session |
| **Large Files (1 GB – 200 GB+)** | 4 MB batched disk streaming + Resume + Wake Lock | 4 MB batched disk streaming + Resume + Wake Lock |

### Large-File Streaming Engine

Designed to handle massive files reliably without exhausting browser memory:

- **Zero Full-File RAM Buffering:** Senders slice files on demand in `64 KB` chunks using `File.slice()`.
- **Flow Control & Backpressure:** `8 MB` sliding window paired with `RTCDataChannel.bufferedAmountLowThreshold` (`1 MB` / `4 MB`) prevents buffer bloat on high-latency links.
- **Batched Disk Writes:** Receivers using **Save to disk** (File System Access API on desktop Chrome/Edge) accumulate incoming chunks and flush in `4 MB` batches—cutting disk I/O calls by 64×.
- **Offset-Based Resume:** If a long transfer disconnects, re-pair and choose **Resume file** to pick the partial file on disk and continue from its exact byte offset (`writer.seek(offset)`).
- **Screen Wake Lock:** Automatically requests `navigator.wakeLock` during active transfers so devices stay awake until completion.

---

## Architecture

```mermaid
flowchart LR
    Host["Host Device\n(Browser)"]
    Guest["Guest Device\n(Browser)"]
    RelayFn["Netlify Function\n/.netlify/functions/relay"]
    CFTurn["Cloudflare Realtime\nTURN Server"]
    PeerJS["PeerJS Signaling\n(Metadata Only)"]

    Host -- "1. Verify Host Access Code\n(Server-Side)" --> RelayFn
    RelayFn -- "2. Generate Short-Lived\nTURN Credentials" --> CFTurn
    CFTurn -- "ICE Servers" --> RelayFn
    RelayFn -- "TURN Credentials\n(Host Only)" --> Host

    Host <--> |"3. 6-Digit Pairing & SDP"| PeerJS
    Guest <--> |"3. 6-Digit Pairing & SDP"| PeerJS

    Host <== "4. End-to-End Encrypted\nWebRTC DataChannel\n(Direct P2P or TURN Fallback)" ==> Guest
```

---

## Security Model

- **End-to-End Encryption:** All file chunks and text messages travel over WebRTC DataChannels encrypted with DTLS. Neither signaling servers nor TURN relays can read file contents.
- **Server-Only Secrets:** `TURN_KEY_ID`, `TURN_KEY_API_TOKEN`, and `RELAY_ACCESS` exist strictly as encrypted Netlify environment variables—never bundled into client JavaScript or committed to Git.
- **Host-Only Worldwide Lock:** When `RELAY_ACCESS` is configured, only an authorized host can unlock Worldwide pairing (verified server-side with `crypto.timingSafeEqual`). Guests join using only the temporary 5-minute 6-digit code and never receive the host passcode or TURN API secrets.
- **Per-Session Re-Lock:** Host credentials are never persisted to `localStorage` or `sessionStorage`; closing the invite or disconnecting immediately re-locks Worldwide hosting.
- **Origin Protection:** The relay endpoint enforces same-origin validation (`Origin` / `Sec-Fetch-Site`) and strict HTTP security headers (`Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`).

---

## Mobile Preview

<div align="center">
  <img src="./mobile.png" alt="LinkDrop Mobile Interface" width="320" />
</div>

---

## Project Structure

```text
├── Shell.jsx                   # React UI, modals, drag-and-drop, and transfer controls
├── Sky.jsx                     # Animated day/night landscape backdrop
├── sky.css                     # Theme styles and responsive layout
├── connect.js                  # Session controller (Nearby LAN vs Worldwide mode)
├── online.js                   # PeerJS signaling, STUN/TURN setup, and host access gate
├── transfer.js                 # Chunked P2P engine, 4 MB write batching, resume, Wake Lock
├── helper.mjs                  # Local LAN HTTP + WebSocket pairing server
├── netlify/functions/relay.mjs # Serverless Cloudflare TURN credential issuer
├── netlify.toml                # Netlify build config and security headers
├── test.mjs                    # Local LAN end-to-end test
├── worldwide.test.mjs          # Worldwide Playwright end-to-end test
└── relay.test.mjs              # Relay authentication and access-control test
```

---

## Quick Start

### Prerequisites

- **Node.js 20+**

### Run Locally (LAN + Development)

```bash
git clone https://github.com/TanvirRafi716/linkdrop.git
cd linkdrop
npm install
npm run build
npm start
```

Open `http://localhost:4173` on the host computer, click **Pair device**, and scan the QR code or enter the 6-digit code on another device connected to the same Wi-Fi.

---

## Deployment (Netlify + Cloudflare TURN)

1. **Deploy to Netlify:** Connect the repository in Netlify (or run `netlify deploy --prod`). Build settings are preconfigured in [`netlify.toml`](./netlify.toml):
   - **Build command:** `npm run build`
   - **Publish directory:** `dist`
2. **Create a Cloudflare TURN Key:** In **Cloudflare Dashboard → Realtime → TURN Server**, create a new TURN key and copy the **TURN Token ID** and **API Token**.
3. **Configure Secret Environment Variables** in **Netlify → Site configuration → Environment variables** (Production context):

| Variable | Required | Description |
| --- | --- | --- |
| `TURN_KEY_ID` | Recommended | Cloudflare Realtime TURN Token ID |
| `TURN_KEY_API_TOKEN` | Recommended | Cloudflare Realtime TURN API Token |
| `RELAY_ACCESS` | Optional | Private host passcode (6+ characters) to lock Worldwide hosting |

4. **Redeploy** to activate the environment variables on the serverless function.

---

## Testing

```bash
npm test            # Verify local LAN helper & P2P transfer
npm run test:world  # Verify Worldwide pairing, file integrity, text, and disconnect
npm run test:relay  # Verify relay authentication & error handling
```

---

<div align="center">
  Built with React, Vite, WebRTC, and Cloudflare Realtime TURN.
</div>
