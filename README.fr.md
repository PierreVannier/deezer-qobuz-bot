# Deezer Qobuz Bot

<p align="center">
  <img src="assets/cover.png" alt="Couverture Deezer Qobuz Bot" width="720">
</p>

[![CI](https://github.com/PierreVannier/deezer-qobuz-bot/actions/workflows/ci.yml/badge.svg)](https://github.com/PierreVannier/deezer-qobuz-bot/actions/workflows/ci.yml)
[![Licence MIT](https://img.shields.io/badge/Licence-MIT-green.svg)](LICENSE)
[![Node.js >=20](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](package.json)

Un bot WhatsApp qui convertit les liens musicaux dans la plateforme utile à la conversation.

Collez un lien Deezer, Spotify, Apple Music ou Qobuz dans WhatsApp. Le bot répond dans le même fil avec les liens correspondants, les infos du titre ou de l'album, les infos hi-res Qobuz et, quand il existe, le livret numérique PDF Qobuz.

Basé sur [Baileys](https://github.com/WhiskeySockets/Baileys). Pas de Puppeteer, pas de Chromium, pas d'automatisation navigateur.

## Fonctionnalités

- Deezer vers Qobuz.
- Spotify vers Qobuz.
- Apple Music vers Qobuz.
- Qobuz vers Spotify et Apple Music.
- Titres et albums.
- Badge hi-res Qobuz, par exemple `24bit/96kHz`.
- Liens de livrets numériques Qobuz quand ils sont disponibles.
- Préférences de conversion par conversation WhatsApp.
- Appairage WhatsApp par QR code ou code d'appairage.
- Mode CLI pour tester rapidement.
- Déploiement Docker/Koyeb.

## Conversions

| Lien source | Réponse du bot |
|-------------|----------------|
| Titre/album Deezer | Lien Qobuz |
| Titre/album Spotify | Lien Qobuz |
| Titre/album Apple Music | Lien Qobuz |
| Titre/album Qobuz | Lien Spotify, lien Apple Music, livret PDF Qobuz optionnel |

## Démarrage rapide

```bash
git clone https://github.com/PierreVannier/deezer-qobuz-bot.git
cd deezer-qobuz-bot
npm ci
cp .env.example .env
```

Configurez `.env` :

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

Lancez le bot :

```bash
npm start
```

Sans `PHONE_NUMBER`, scannez le QR code affiché dans les logs. Avec `PHONE_NUMBER`, utilisez l'appairage par numéro :

```bash
PHONE_NUMBER=33612345678 npm start
```

Chemin WhatsApp :

```text
WhatsApp -> Appareils connectés -> Connecter un appareil
```

## Préférences Par Conversation

Par défaut, toutes les conversions supportées sont actives dans chaque conversation WhatsApp.
Chaque chat peut choisir ses conversions avec `!musicbot config`.

```text
!musicbot config
!musicbot only 1 4
!musicbot enable 2
!musicbot disable 3
!musicbot reset
```

Les conversions numérotées sont :

```text
1. Qobuz -> Spotify
2. Qobuz -> Apple Music
3. Spotify -> Qobuz
4. Apple Music -> Qobuz
5. Deezer -> Qobuz
```

Vous pouvez aussi utiliser les noms :

```text
!musicbot only qobuz>spotify apple>qobuz
```

Les préférences sont stockées par défaut dans `auth_baileys/chat_settings.json`, à côté des fichiers de session WhatsApp.

## Mode CLI

Le mode CLI permet de tester la conversion sans WhatsApp :

```bash
npm run check

node deezer-qobuz-bot.js "https://open.qobuz.com/track/9140029"
node deezer-qobuz-bot.js "https://open.spotify.com/track/5CMjjywI0eZMixPeqNd75R"
node deezer-qobuz-bot.js "https://music.apple.com/fr/album/lose-yourself-to-dance/617154241?i=617154363"
node deezer-qobuz-bot.js "https://www.deezer.com/track/66609426"
```

## Configuration

| Variable | Obligatoire | Défaut | Description |
|----------|-------------|--------|-------------|
| `PHONE_NUMBER` | Non | vide | Numéro WhatsApp avec indicatif pays, chiffres uniquement. Laisser vide pour le QR code. |
| `PORT` | Non | `8000` | Port du health check HTTP. |
| `SPOTIFY_CLIENT_ID` | Oui pour les recherches Spotify/Qobuz | vide | Client ID Spotify Developer. |
| `SPOTIFY_CLIENT_SECRET` | Oui pour les recherches Spotify/Qobuz | vide | Client secret Spotify Developer. |
| `SPOTIFY_MARKET` | Non | `FR` | Marché utilisé par la recherche Spotify. |
| `APPLE_COUNTRY` | Non | `FR` | Storefront Apple utilisé par l'iTunes Search API. |
| `AUTH_CREDS` | Non | vide | Credentials Baileys encodés en base64 pour les déploiements stateless. |
| `CHAT_SETTINGS_PATH` | Non | `auth_baileys/chat_settings.json` | Fichier JSON utilisé pour persister les préférences de conversion par conversation. |

Créez les credentials Spotify sur <https://developer.spotify.com/dashboard>.

## Déploiement

### Docker

```bash
docker build -t deezer-qobuz-bot .
docker run --env-file .env -p 8000:8000 deezer-qobuz-bot
```

### Koyeb

Le repo contient un `Dockerfile`, donc Koyeb peut le déployer directement depuis GitHub.

1. Créez un service Koyeb depuis ce repo GitHub.
2. Choisissez le builder Dockerfile.
3. Exposez le port `8000`.
4. Ajoutez les variables de `.env.example`.
5. Utilisez une seule instance pour une seule session WhatsApp.
6. Montez un volume persistant sur `/app/auth_baileys` si vous voulez garder la session WhatsApp entre deux redéploiements.

Sans volume persistant ni `AUTH_CREDS`, il faut ré-appairer WhatsApp après un redéploiement.

## Sécurité

Ne committez jamais :

- `.env`
- `auth_baileys/`
- `.wwebjs_auth/`
- `.wwebjs_cache/`
- `.claude/`
- `auth_creds_base64.txt`
- `chat_settings.json`

Si ces fichiers fuitent, régénérez les credentials Spotify et déconnectez l'appareil WhatsApp lié.

Voir [SECURITY.md](SECURITY.md).

## Contribuer

Les issues et pull requests sont bienvenues. Commencez par [CONTRIBUTING.md](CONTRIBUTING.md).

## Avertissement

Ce projet n'est pas affilié à Deezer, Qobuz, Spotify, Apple, WhatsApp ou Meta. Respectez les conditions d'utilisation de chaque plateforme.

## Licence

MIT. Voir [LICENSE](LICENSE).
