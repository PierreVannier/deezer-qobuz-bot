# 🎵 Bot WhatsApp Deezer/Spotify/Apple Music ↔ Qobuz

Bot WhatsApp qui convertit automatiquement les liens Deezer, Spotify et Apple Music en Qobuz, et les liens Qobuz en Spotify + Apple Music. Quand un album Qobuz contient un livret numérique PDF, le lien du livret est ajouté à la réponse.
Basé sur [Baileys](https://github.com/WhiskeySockets/Baileys) — pas de Puppeteer, pas de Chromium, ~50 Mo de RAM.

## Test CLI

```bash
npm install
SPOTIFY_CLIENT_ID=xxx SPOTIFY_CLIENT_SECRET=yyy node deezer-qobuz-bot.js "https://open.qobuz.com/track/9140029"   # Qobuz → Spotify
node deezer-qobuz-bot.js "https://open.spotify.com/track/5CMjjywI0eZMixPeqNd75R"                                  # Spotify → Qobuz
node deezer-qobuz-bot.js "https://music.apple.com/fr/album/lose-yourself-to-dance/617154241?i=617154363"          # Apple Music → Qobuz
node deezer-qobuz-bot.js "https://link.deezer.com/s/xxx"            # Deezer → Qobuz
```

## Lancer le bot localement

```bash
# Option 1 : QR code dans le terminal
node deezer-qobuz-bot.js

# Option 2 : Code d'appairage (pas de QR)
PHONE_NUMBER=33612345678 node deezer-qobuz-bot.js
```

WhatsApp → Appareils connectés → Connecter un appareil → Associer par numéro.

## Déploiement sur Koyeb

### 1. Push sur GitHub

```bash
git add -A
git commit -m "baileys v2"
git push
```

### 2. Créer le service sur Koyeb

Dans le dashboard Koyeb (app.koyeb.com) :

1. **Create Service** → **Docker**
2. **Source** : connecter le repo GitHub `deezer-qobuz-bot`
3. **Builder** : Dockerfile (détecté automatiquement)
4. **Instance type** : **Free** (eco-small, 512 Mo RAM — largement suffisant)
5. **Region** : Frankfurt
6. **Port** : `8000` (health check)
7. **Scaling** : 1 instance fixe

### 3. Variables d'environnement

| Variable | Valeur | Description |
|----------|--------|-------------|
| `PHONE_NUMBER` | `33612345678` | Numéro WhatsApp avec indicatif pays, chiffres uniquement |
| `PORT` | `8000` | Port du health check (défaut) |
| `SPOTIFY_CLIENT_ID` | `...` | Client ID d'une app Spotify Developer |
| `SPOTIFY_CLIENT_SECRET` | `...` | Client secret d'une app Spotify Developer |
| `SPOTIFY_MARKET` | `FR` | Marché utilisé pour la recherche Spotify |
| `APPLE_COUNTRY` | `FR` | Pays utilisé pour la recherche Apple Music |

### 4. Volume persistant (recommandé)

Monter un volume sur `/app/auth_baileys` pour que la session WhatsApp survive aux redéploiements.

Sans volume, il faudra re-saisir le code d'appairage à chaque redéploiement.

### 5. Premier lancement

```bash
koyeb logs deezer-qobuz-bot -t runtime
```

Le code d'appairage apparaît dans les logs. Le saisir dans WhatsApp (Appareils connectés → Associer par numéro).

## Fichiers

```
deezer-qobuz-bot/
├── deezer-qobuz-bot.js   # Bot + conversion Deezer/Spotify/Apple Music ↔ Qobuz
├── package.json
├── Dockerfile
├── .dockerignore
└── .gitignore
```
