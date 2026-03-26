# 🎵 Bot WhatsApp Deezer ↔ Qobuz

## Déploiement sur Koyeb (étape par étape)

### 1. Créer le repo GitHub

```bash
mkdir deezer-qobuz-bot && cd deezer-qobuz-bot
git init
# Copier les fichiers : deezer-qobuz-bot.js, package.json, Dockerfile, .dockerignore, .gitignore
git add -A
git commit -m "initial"
gh repo create deezer-qobuz-bot --private --push
```

### 2. Tester en local d'abord (optionnel)

```bash
npm install
node deezer-qobuz-bot.js "https://open.qobuz.com/track/125637689"
# Doit afficher : Nick Drake — Pink Moon → lien Deezer
```

### 3. Déployer sur Koyeb

Dans le dashboard Koyeb (app.koyeb.com) :

1. **Create Service** → **Docker**
2. **Source** : connecter ton repo GitHub `deezer-qobuz-bot`
3. **Builder** : Dockerfile (détecté automatiquement)
4. **Instance type** : **Free** (eco-small, 512 Mo RAM)
5. **Region** : Frankfurt (le plus proche)
6. **Port** : **supprimer le port** (ce n'est pas un serveur web, c'est un process background)
7. **Health check** : désactiver (pas de HTTP)
8. **Scaling** : 1 instance fixe (pas d'autoscale)
9. **Deploy**

### 4. Scanner le QR code

```bash
# Dans le terminal, une fois le service lancé :
koyeb logs deezer-qobuz-bot -t runtime
```

Le QR code apparaît dans les logs. Le scanner avec WhatsApp depuis le téléphone dédié au bot (Appareils connectés → Connecter un appareil).

Alternative : dans le dashboard Koyeb, onglet **Runtime logs** du service.

### 5. C'est parti

Le bot tourne. Ton PC peut être éteint. Le bot répond 24/7 depuis Koyeb.

---

## Point important : la session WhatsApp

La session est stockée dans `/app/.wwebjs_auth/` dans le container. Si Koyeb redéploie le container (mise à jour, restart), la session est perdue et il faut rescanner le QR.

**Solutions :**
- **Redéploiements manuels uniquement** : désactiver l'auto-deploy sur push GitHub
- **Volume persistant** : Koyeb supporte les volumes, monter `/app/.wwebjs_auth` sur un volume pour que la session survive aux restarts

---

## Fichiers

```
deezer-qobuz-bot/
├── deezer-qobuz-bot.js   # Tout le code (bot + conversion)
├── package.json
├── Dockerfile
├── .dockerignore
├── .gitignore
└── README.md
```

## Test CLI

```bash
node deezer-qobuz-bot.js "https://link.deezer.com/s/xxx"    # Deezer → Qobuz
node deezer-qobuz-bot.js "https://open.qobuz.com/track/xxx"  # Qobuz → Deezer
```
