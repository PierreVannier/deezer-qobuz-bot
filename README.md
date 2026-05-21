# Deezer Qobuz Bot

<p align="center">
  <img src="assets/cover.png" alt="Deezer Qobuz Bot cover" width="720">
</p>

[![CI](https://github.com/PierreVannier/deezer-qobuz-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/PierreVannier/deezer-qobuz-bot/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](package.json)

A small WhatsApp bot that turns music links into the version your friends actually need.

Documentation in French: [README.fr.md](README.fr.md).

Paste a Deezer, Spotify, Apple Music, or Qobuz link in a WhatsApp conversation. The bot replies in the same thread with matching links, track or album metadata, hi-res Qobuz info, and Qobuz digital booklet PDFs when available.

Built with [Baileys](https://github.com/WhiskeySockets/Baileys). No browser automation, no Puppeteer, no Chromium.

## Features

- Deezer to Qobuz.
- Spotify to Qobuz.
- Apple Music to Qobuz.
- Qobuz to Spotify and Apple Music.
- Tracks and albums.
- Qobuz hi-res badge, for example `24bit/96kHz`.
- Qobuz digital booklet PDF links when available.
- Per-chat conversion preferences.
- WhatsApp pairing by QR code or pairing code.
- CLI mode for fast local testing.
- Docker-ready deployment.

## Conversion Matrix

| Source link | Bot reply |
|-------------|-----------|
| Deezer track/album | Qobuz link |
| Spotify track/album | Qobuz link |
| Apple Music track/album | Qobuz link |
| Qobuz track/album | Spotify link, Apple Music link, optional Qobuz booklet PDF |

## Example Reply

```text
🎶 *Yuja Wang* — _Rachmaninoff: The Piano Concertos & Paganini Rhapsody_

🎵 Qobuz _(24bit/96kHz)_ _(source)_
https://open.qobuz.com/album/i59fb6m9emafc

🟢 Spotify
https://open.spotify.com/album/...

🍎 Apple Music
https://music.apple.com/fr/album/...

📖 Livret Numérique
https://static.qobuz.com/goodies/97/000158479.pdf
```

## Requirements

- Node.js 20 or newer.
- A WhatsApp account for the bot session.
- Spotify Web API credentials for Spotify searches.

Apple Music conversion uses the public iTunes Search API and does not require Apple Developer credentials.

## Quick Start

```bash
git clone https://github.com/PierreVannier/deezer-qobuz-bot.git
cd deezer-qobuz-bot
npm ci
cp .env.example .env
```

Edit `.env`:

```env
PHONE_NUMBER=
PORT=8000
AUTH_CREDS=
CHAT_SETTINGS_PATH=
SPOTIFY_CLIENT_ID=your_client_id
SPOTIFY_CLIENT_SECRET=your_client_secret
SPOTIFY_MARKET=FR
APPLE_COUNTRY=FR
```

Start the bot:

```bash
npm start
```

Use the QR code shown in logs, or set `PHONE_NUMBER` to use WhatsApp pairing by phone number:

```bash
PHONE_NUMBER=33612345678 npm start
```

WhatsApp path:

```text
WhatsApp -> Linked devices -> Link a device
```

## Per-Chat Preferences

By default, every supported conversion is enabled in every WhatsApp conversation.
Each chat can choose its own active conversions with `!musicbot config`.

```text
!musicbot config
!musicbot only 1 4
!musicbot enable 2
!musicbot disable 3
!musicbot reset
```

The numbered conversions are:

```text
1. Qobuz -> Spotify
2. Qobuz -> Apple Music
3. Spotify -> Qobuz
4. Apple Music -> Qobuz
5. Deezer -> Qobuz
```

You can also use names, for example:

```text
!musicbot only qobuz>spotify apple>qobuz
```

Preferences are stored in `auth_baileys/chat_settings.json` by default, next to the WhatsApp session files.

## CLI Mode

CLI mode is useful for testing conversion logic without WhatsApp:

```bash
npm run check

node deezer-qobuz-bot.js "https://open.qobuz.com/track/9140029"
node deezer-qobuz-bot.js "https://open.spotify.com/track/5CMjjywI0eZMixPeqNd75R"
node deezer-qobuz-bot.js "https://music.apple.com/fr/album/lose-yourself-to-dance/617154241?i=617154363"
node deezer-qobuz-bot.js "https://www.deezer.com/track/66609426"
```

## Configuration

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `PHONE_NUMBER` | No | empty | WhatsApp pairing phone number with country code, digits only. Leave empty for QR pairing. |
| `PORT` | No | `8000` | HTTP health check port. |
| `SPOTIFY_CLIENT_ID` | Yes for Spotify/Qobuz lookup | empty | Spotify Developer app client ID. |
| `SPOTIFY_CLIENT_SECRET` | Yes for Spotify/Qobuz lookup | empty | Spotify Developer app client secret. |
| `SPOTIFY_MARKET` | No | `FR` | Spotify market used for catalog search. |
| `APPLE_COUNTRY` | No | `FR` | Apple storefront used by the iTunes Search API. |
| `AUTH_CREDS` | No | empty | Base64-encoded Baileys credentials for stateless cloud deployment. |
| `CHAT_SETTINGS_PATH` | No | `auth_baileys/chat_settings.json` | JSON file used to persist per-chat conversion preferences. |

Create Spotify credentials at <https://developer.spotify.com/dashboard>.

## Deploying

### Docker

```bash
docker build -t deezer-qobuz-bot .
docker run --env-file .env -p 8000:8000 deezer-qobuz-bot
```

### Koyeb

The repo includes a `Dockerfile`, so Koyeb can deploy it directly from GitHub.

1. Create a Koyeb service from this GitHub repository.
2. Select Dockerfile builder.
3. Expose port `8000`.
4. Add environment variables from `.env.example`.
5. Use one instance if the bot uses a single WhatsApp session.
6. Mount persistent storage at `/app/auth_baileys` if you want the WhatsApp session to survive redeploys.

Without persistent storage or `AUTH_CREDS`, you need to re-pair WhatsApp after redeploys.

## Security Notes

Do not commit:

- `.env`
- `auth_baileys/`
- `.wwebjs_auth/`
- `.wwebjs_cache/`
- `.claude/`
- `auth_creds_base64.txt`
- `chat_settings.json`

If credentials or WhatsApp session files leak, rotate Spotify credentials and unlink the WhatsApp device.

See [SECURITY.md](SECURITY.md).

## Project Layout

```text
deezer-qobuz-bot/
├── deezer-qobuz-bot.js
├── Dockerfile
├── package.json
├── .env.example
├── .github/
├── CONTRIBUTING.md
├── SECURITY.md
├── CODE_OF_CONDUCT.md
└── LICENSE
```

## Contributing

Issues and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

Keep the bot simple, fast, and useful in real WhatsApp conversations.

## Disclaimer

This project is not affiliated with Deezer, Qobuz, Spotify, Apple, WhatsApp, or Meta. It uses public APIs and user-provided credentials where required. Respect each platform's terms of service.

## License

MIT. See [LICENSE](LICENSE).
