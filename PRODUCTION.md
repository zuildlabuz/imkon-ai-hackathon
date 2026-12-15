# Imkon AI — imkon.terantrade.uz

The HTTPS reverse proxy already forwards this subdomain to 127.0.0.1:4068. Keep the Cloudflare DNS record and the other virtual hosts intact. The proxy must overwrite Host, X-Forwarded-For (one client IP from the trusted proxy chain) and X-Forwarded-Proto (https). Disable response buffering for the live room streams. Use at least 75 seconds for the read timeout. The client targets 32 kbit/s and splits longer voice recordings to fit the existing 330 KiB body limit.

Run one Node 24 process per deployment. A restart drops active rooms. The login cookie requires HTTPS. The root HTML, camera, avatar, room API, and streaming events are served from one origin. A separate TURN relay is used for calls across networks.

## Build and check

Use an isolated checkout to keep an existing local server running.

```sh
npm ci
npm test
npm run build
```

Copy only dist/client, package.json, worker/index.js, worker/rooms.js, scripts/lan-server.mjs, scripts/serve-production.mjs, Dockerfile.imkon, Dockerfile.imkon.dockerignore and compose.imkon.yaml into a fresh release directory. Verify file checksums after transfer. Keep the production environment file outside the release and the Docker build context, readable only by the deployment account.

Required environment values are ACCOUNT_USERNAME, ACCOUNT_PASSWORD_SHA256, an independent SESSION_SECRET of at least 32 random characters and ELEVENLABS_API_KEY. For cross-network voice supply TURN_SECRET with TURN_URLS matching the external relay. Only temporary credentials go to voice participants. Never put these values in a browser build or in Git.

## Stage and release

Set IMKON_RELEASE to a unique image tag and IMKON_ENV_FILE to the absolute path of the server environment file. From the release directory run the following.

```sh
export IMKON_PORT=4072
docker compose -p imkon-ai-candidate -f compose.imkon.yaml build
docker compose -p imkon-ai-candidate -f compose.imkon.yaml up -d --no-build --wait
curl -fsS http://127.0.0.1:4072/healthz
```

Verify the staged app behind the expected proxy headers, including login, new room, join, events and leave. Before switching, record the previous deployment and confirm the running container owns only the Imkon upstream. Avoid interrupting active calls. Release the loopback port only when the new image is ready.

```sh
export IMKON_PORT=4068
docker compose -p imkon-ai -f compose.imkon.yaml up -d --no-build --wait
curl -fsS http://127.0.0.1:4068/healthz
curl -fsS https://imkon.terantrade.uz/
```

Verify the exact index script name, anonymous session rejection, sign and voice playback, chat, relay traffic, and room reconnect over public HTTPS. Stop the candidate once verified. For rollback, stop only the new app on port 4068 and restart the saved previous container or its pinned Compose release with its own configuration. Keep its volumes and image intact.

## Live call regression test

The optional `scripts/test-production-call.mjs` uses three isolated Chromium contexts on the public domain. It opens a private test room, joins by link and by manual code in a mobile viewport, checks all six relay audio directions, then verifies the surviving call and chat after one participant leaves. Microphones are simulated. Speech provider requests are blocked during this test. It is excluded from `npm test`.

Use a machine with Chrome and `playwright-core` (tested with 1.63.0). Install the latter only in the QA environment. Set `IMKON_QA_USERNAME` and `IMKON_QA_PASSWORD_FILE` to an authorized username and the path of its private password file outside the checkout. Supply the exact index script filename of the release. The script checks the public origin and script before signing in, and never logs the invite code, session cookies or relay credentials.

```sh
node scripts/test-production-call.mjs "$(basename dist/client/assets/index-*.js)"
```

Set `IMKON_QA_TRANSPORT=tcp` to test TCP relay fallback or `udp` for UDP only. The browser test does not replace checks with physical microphones, cameras and different network operators.

### Test three independent pairs

The optional Python 3 script below runs for five minutes using three temporary rooms. It checks sender and message isolation, replay of missed messages, reconnects and simulated playback receipts. It sends no microphone or camera recordings to a provider. Pass the exact release filename as the first argument. On the server, omit `--live` to check the candidate on loopback port 4072.

```sh
python3 scripts/test-room-pairs.py "$IMKON_QA_ASSET" --live --username "$IMKON_QA_USERNAME" < "$IMKON_QA_PASSWORD_FILE"
```

### Six browser sessions with real voice

Run `scripts/test-live-pairs.mjs` only against a local Imkon build on `http://127.0.0.1:4178` with an approved speech provider account. It uses actual voice generation and transcription quota. Set the QA login and release filename as above, and set `IMKON_QA_AUDIO` to a short test recording of “Assalomu alaykum. Iltimos, kitobni oching.” Use Chrome, playwright-core and FFmpeg in the QA environment. The script never opens a physical microphone or camera.

```sh
node scripts/test-live-pairs.mjs "$IMKON_QA_ASSET"
```

The script creates three rooms, submits the same audio with clean, +20 and +10 dB synthetic noise profiles, sends sign messages at the point after recognition, then checks avatar activity, playback completion, both chat histories, authorship and the transcript. A mismatched transcript fails the check even if transport and playback are healthy.
