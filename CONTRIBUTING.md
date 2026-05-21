# Contributing

Thanks for helping make this bot better. The project is intentionally small: one Node.js entrypoint, no build step, Docker-friendly deployment, and focused support for music-link conversion.

## Development setup

```bash
git clone https://github.com/PierreVannier/deezer-qobuz-bot.git
cd deezer-qobuz-bot
npm ci
cp .env.example .env
```

Add Spotify credentials to `.env` when you need to test Spotify-powered conversions. Apple Music uses the public iTunes Search API and does not require a token.

## Useful commands

```bash
npm run check
npm test
node deezer-qobuz-bot.js "https://open.qobuz.com/track/9140029"
node deezer-qobuz-bot.js "https://open.spotify.com/track/5CMjjywI0eZMixPeqNd75R"
```

## Pull request guidelines

- Keep changes focused. Avoid unrelated formatting churn.
- Do not commit `.env`, WhatsApp auth state, chat preference files, pairing data, local agent settings, or personal exports.
- Add or update README/docs when behavior changes.
- Test both the CLI path and the WhatsApp path when touching message handling.
- Prefer precise platform identifiers when available: ISRC for tracks, UPC/EAN for albums.

## Commit style

Use short, imperative commit messages:

```text
Add Qobuz booklet links
Fix Apple Music album matching
Document Koyeb deployment
```

## Maintainer checklist

Before merging or releasing:

```bash
npm ci
npm test
git diff --check
```
