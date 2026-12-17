# Deploy

Requirements: Node.js >= 22. No Python, no local download binaries.

Downloads (.song, .video, .tiktok, .instagram, .facebook, .twitter,
.spotify, .download, .ytsearch) run through tayyab-bot-api
(https://tayyab-bot-api.tayyab03417.workers.dev). Set these environment
variables in the panel:

| Variable | Required | Notes |
| --- | --- | --- |
| `TAYYAB_API_KEY` | yes, for downloads | API key for tayyab-bot-api |
| `TAYYAB_API_BASE` | no | override the API base URL |

Without the key, download commands reply with a clear configuration error
and the rest of the bot works normally.

Start: `npm start` (prestart installs missing npm dependencies via
bootstrap.js), or `node bootstrap.js` on a fresh host.

Health check from WhatsApp (owner): `.dlstatus` pings the download API.
