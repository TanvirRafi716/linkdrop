# LinkDrop

**Direct peer-to-peer file and text sharing between devices — no cloud storage, end-to-end encrypted.**

Live App: **[linkdrop-rafi716.netlify.app](https://linkdrop-rafi716.netlify.app)**

![LinkDrop Desktop UI](./desktop.png)

## Features

- **Nearby Mode (LAN):** Fast direct transfers over your local Wi-Fi or hotspot using WebRTC with a lightweight local Node helper for QR / 6-digit code pairing.
- **Worldwide Mode (Internet P2P):** Connect devices across different networks with automatic Cloudflare TURN relay fallback when networks block direct peer-to-peer routes.
- **Host-Protected Worldwide Access:** Optional server-verified access code (`RELAY_ACCESS`) locks Worldwide hosting per session so only authorized hosts can create invitations while guests join seamlessly with the 6-digit pairing code.
- **Large File Streaming (1 GB – 200 GB+):**
  - 64 KB WebRTC chunking with `bufferedAmount` backpressure and 8 MB sliding window
  - 4 MB batched disk writes via the File System Access API (`Save to disk` on desktop Chrome/Edge)
  - Offset-based **Resume file** support if a long transfer is interrupted
  - Automatic **Screen Wake Lock** while transfers are active
- **Private by Design:** End-to-end encrypted in transit (WebRTC DTLS), zero cloud file storage, and same-origin protection on the relay endpoint.
- **Responsive Night & Day Theme:** Works smoothly on desktop and mobile with keyboard navigation and drag-and-drop support.

<details>
<summary>Mobile Preview</summary>

![LinkDrop Mobile UI](./mobile.png)

</details>

## Tech Stack

- **Frontend:** React 19, Vite, Astryx Design System, Lucide Icons, QRCode
- **Networking:** WebRTC DataChannels, PeerJS signaling, WebSocket local helper (`ws`)
- **Relay Function:** Netlify Functions + Cloudflare Realtime TURN API

## Quick Start (Local)

```bash
npm install
npm run build
npm start
```

Open `http://localhost:4173` on the host computer, click **Pair device**, and scan the QR code or enter the 6-digit code on another device on the same Wi-Fi.

## Deploy to Netlify (Worldwide + Cloudflare TURN)

1. Connect this repository to **Netlify** (build command: `npm run build`, publish directory: `dist`).
2. Create a TURN key in **Cloudflare Dashboard → Realtime → TURN Server**.
3. Add the following **Secret Environment Variables** in Netlify (**Site configuration → Environment variables**):

| Variable | Required | Description |
| --- | --- | --- |
| `TURN_KEY_ID` | For Worldwide TURN | Cloudflare TURN Token ID |
| `TURN_KEY_API_TOKEN` | For Worldwide TURN | Cloudflare TURN API Token |
| `RELAY_ACCESS` | Optional (recommended) | Private passcode (6+ chars) required to host Worldwide sessions |

4. Trigger a production deploy.

> Never commit API tokens or access codes to Git. Store them strictly in Netlify Environment Variables.

## Tests

```bash
npm test            # Local helper & LAN transfer test
npm run test:world  # Worldwide pairing & file transfer test
npm run test:relay  # Relay access-control test
```
