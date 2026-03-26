// deezer-qobuz-bot.js — Bot WhatsApp Deezer ↔ Qobuz (Baileys, sans Chromium)
//
// Local :  npm install && node deezer-qobuz-bot.js
// Test :   node deezer-qobuz-bot.js "https://open.qobuz.com/track/125637689"
//
// Connexion : le bot affiche un code à 8 chiffres dans les logs.
// Sur WhatsApp → Appareils connectés → Connecter un appareil → Connecter par numéro de téléphone
// Taper le code affiché. C'est tout.
//
// Variable d'environnement requise : PHONE_NUMBER (format international sans +, ex: 33612345678)

const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  Browsers,
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const http = require("http");

// ═══════════════════════════════════════════════════════════════
// PROTECTION CRASH
// ═══════════════════════════════════════════════════════════════

process.on("unhandledRejection", (reason) => {
  console.error("⚠️  Unhandled rejection:", reason);
});

process.on("uncaughtException", (error) => {
  console.error("⚠️  Uncaught exception:", error.message);
});

// ═══════════════════════════════════════════════════════════════
// CONFIGURATION
// ═══════════════════════════════════════════════════════════════

const COOLDOWN_MS = 3000;
const QOBUZ_REFRESH_MS = 24 * 60 * 60 * 1000;
const PHONE_NUMBER = process.env.PHONE_NUMBER || "";
const AUTH_DIR = process.env.AUTH_DIR || "./auth_baileys";

const DEEZER_DOMAINS = ["deezer.com", "link.deezer.com", "deezer.page.link"];
const QOBUZ_DOMAINS = ["qobuz.com", "open.qobuz.com", "play.qobuz.com"];

let qobuzAppId = null;
let qobuzAppIdTime = 0;
let botStatus = "starting";

// ═══════════════════════════════════════════════════════════════
// DÉTECTION DE LIENS
// ═══════════════════════════════════════════════════════════════

function detectLink(text) {
  const urls = text.match(/https?:\/\/[^\s<>"']+/gi);
  if (!urls) return null;

  for (const url of urls) {
    try {
      const domain = new URL(url).hostname.replace(/^www\./, "");
      if (DEEZER_DOMAINS.some((d) => domain === d || domain.endsWith("." + d)))
        return { url, source: "deezer" };
      if (QOBUZ_DOMAINS.some((d) => domain === d || domain.endsWith("." + d)))
        return { url, source: "qobuz" };
    } catch {
      continue;
    }
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════
// RÉSOLUTION SHORT LINKS
// ═══════════════════════════════════════════════════════════════

async function resolveUrl(url) {
  const domain = new URL(url).hostname.replace(/^www\./, "");
  const isShort = ["link.deezer.com", "deezer.page.link"].some(
    (d) => domain === d
  );
  if (!isShort) return url;

  try {
    const resp = await fetch(url, { redirect: "manual" });
    const location = resp.headers.get("location");
    if (!location) return url;

    try {
      const dest = new URL(location).searchParams.get("dest");
      if (dest) {
        const parsed = new URL(dest);
        return `${parsed.origin}${parsed.pathname}`;
      }
    } catch {}

    return resolveUrl(location);
  } catch {
    return url;
  }
}

function extractId(url) {
  const path = new URL(url).pathname;
  const track = path.match(/\/(?:browse\/)?track\/(\w+)/);
  if (track) return { type: "track", id: track[1] };
  const album = path.match(/\/(?:browse\/)?album\/([^/?]+)/);
  if (album) return { type: "album", id: album[1] };
  return { type: "unknown", id: null };
}

// ═══════════════════════════════════════════════════════════════
// QOBUZ : SCRAPE APP_ID + API
// ═══════════════════════════════════════════════════════════════

async function getQobuzAppId() {
  if (qobuzAppId && Date.now() - qobuzAppIdTime < QOBUZ_REFRESH_MS) {
    return qobuzAppId;
  }

  console.log("🔍 Extraction app_id Qobuz...");
  try {
    const html = await (await fetch("https://play.qobuz.com/login")).text();
    const bundlePath = html.match(/src="([^"]*bundle[^"]*\.js)"/)?.[1];
    if (!bundlePath) throw new Error("bundle.js introuvable");

    const bundle = await (
      await fetch(`https://play.qobuz.com${bundlePath}`)
    ).text();
    const appId = bundle.match(/appId:"(\d{9,10})"/)?.[1];
    if (!appId) throw new Error("app_id introuvable");

    qobuzAppId = appId;
    qobuzAppIdTime = Date.now();
    console.log(`✅ Qobuz app_id: ${appId}`);
    return appId;
  } catch (error) {
    console.error(`❌ Qobuz scrape: ${error.message}`);
    if (qobuzAppId) return qobuzAppId;
    throw error;
  }
}

async function qobuzGetTrack(trackId) {
  const appId = await getQobuzAppId();
  const data = await (
    await fetch(
      `https://www.qobuz.com/api.json/0.2/track/get?track_id=${trackId}&app_id=${appId}`
    )
  ).json();
  if (data.status === "error") return null;

  return {
    title: data.title,
    artist: data.performer?.name,
    album: data.album?.title,
    isrc: data.isrc || null,
    duration: data.duration,
    bitDepth: data.maximum_bit_depth,
    sampleRate: data.maximum_sampling_rate,
  };
}

async function qobuzGetAlbum(albumId) {
  const appId = await getQobuzAppId();
  const data = await (
    await fetch(
      `https://www.qobuz.com/api.json/0.2/album/get?album_id=${albumId}&app_id=${appId}`
    )
  ).json();
  if (data.status === "error") return null;

  return {
    title: data.title,
    artist: data.artist?.name,
    album: data.title,
    isrc: null,
    bitDepth: data.maximum_bit_depth,
    sampleRate: data.maximum_sampling_rate,
  };
}

async function qobuzSearch(query, type = "track") {
  const appId = await getQobuzAppId();
  const endpoint = type === "album" ? "album/search" : "track/search";
  const data = await (
    await fetch(
      `https://www.qobuz.com/api.json/0.2/${endpoint}?query=${encodeURIComponent(query)}&limit=5&app_id=${appId}`
    )
  ).json();

  const items = type === "album" ? data.albums?.items : data.tracks?.items;
  if (!items?.length) return null;

  const item = items[0];
  const hiRes =
    item.maximum_bit_depth > 16
      ? ` _(${item.maximum_bit_depth}bit/${item.maximum_sampling_rate}kHz)_`
      : "";

  return {
    url: `https://open.qobuz.com/${type}/${item.id}`,
    title: item.title,
    artist: item.performer?.name || item.artist?.name,
    hiRes,
  };
}

// ═══════════════════════════════════════════════════════════════
// DEEZER : API PUBLIQUE
// ═══════════════════════════════════════════════════════════════

async function deezerGetTrack(trackId) {
  const data = await (
    await fetch(`https://api.deezer.com/track/${trackId}`)
  ).json();
  if (data.error) return null;
  return {
    title: data.title,
    artist: data.artist?.name,
    album: data.album?.title,
    isrc: data.isrc || null,
  };
}

async function deezerGetAlbum(albumId) {
  const data = await (
    await fetch(`https://api.deezer.com/album/${albumId}`)
  ).json();
  if (data.error) return null;
  return {
    title: data.title,
    artist: data.artist?.name,
    album: data.title,
    isrc: null,
  };
}

async function deezerSearchByIsrc(isrc) {
  const data = await (
    await fetch(`https://api.deezer.com/2.0/track/isrc:${isrc}`)
  ).json();
  if (data.error) return null;
  return `https://www.deezer.com/track/${data.id}`;
}

async function deezerSearch(query, type = "track") {
  const suffix = type === "album" ? "/album" : "";
  const data = await (
    await fetch(
      `https://api.deezer.com/search${suffix}?q=${encodeURIComponent(query)}&limit=5`
    )
  ).json();
  if (!data.data?.length) return null;
  const item = data.data[0];
  return type === "album"
    ? `https://www.deezer.com/album/${item.id}`
    : `https://www.deezer.com/track/${item.id}`;
}

// ═══════════════════════════════════════════════════════════════
// CONVERSION PRINCIPALE
// ═══════════════════════════════════════════════════════════════

async function convert(originalUrl, source) {
  const url = await resolveUrl(originalUrl);
  const { type, id } = extractId(url);
  if (!id) return { error: "Impossible d'extraire l'ID depuis l'URL" };

  console.log(`   📎 ${source} ${type} #${id}`);

  let meta = null;
  let targetUrl = null;
  let hiRes = "";

  if (source === "deezer") {
    meta =
      type === "album" ? await deezerGetAlbum(id) : await deezerGetTrack(id);
    if (!meta) return { error: "Track/album introuvable sur Deezer" };

    console.log(`   📋 ${meta.artist} — ${meta.title}`);

    const result = await qobuzSearch(`${meta.artist} ${meta.title}`, type);
    if (result) {
      targetUrl = result.url;
      hiRes = result.hiRes || "";
    }
  } else {
    meta =
      type === "album" ? await qobuzGetAlbum(id) : await qobuzGetTrack(id);
    if (!meta) return { error: "Track/album introuvable sur Qobuz" };

    hiRes =
      meta.bitDepth > 16
        ? ` _(${meta.bitDepth}bit/${meta.sampleRate}kHz)_`
        : "";

    console.log(
      `   📋 ${meta.artist} — ${meta.title} (ISRC: ${meta.isrc || "—"})`
    );

    if (meta.isrc) targetUrl = await deezerSearchByIsrc(meta.isrc);
    if (!targetUrl)
      targetUrl = await deezerSearch(`${meta.artist} ${meta.title}`, type);
  }

  return {
    title: meta.title,
    artist: meta.artist,
    album: meta.album,
    source,
    sourceUrl: url,
    targetUrl,
    hiRes,
    type,
  };
}

// ═══════════════════════════════════════════════════════════════
// FORMATAGE MESSAGE WHATSAPP
// ═══════════════════════════════════════════════════════════════

function formatMessage(result) {
  if (result.error) return `❌ ${result.error}`;

  const { title, artist, album, source, sourceUrl, targetUrl, hiRes } = result;
  let msg = "";

  if (artist && title) {
    msg += `🎶 *${artist}* — _${title}_\n`;
    if (album && album !== title) msg += `   💿 ${album}\n`;
    msg += "\n";
  }

  if (source === "deezer") {
    msg += `💜 Deezer _(source)_\n${sourceUrl}\n\n`;
    msg += targetUrl
      ? `🎵 Qobuz${hiRes}\n${targetUrl}`
      : `🎵 Qobuz — ⚠️ non trouvé`;
  } else {
    msg += `🎵 Qobuz${hiRes} _(source)_\n${sourceUrl}\n\n`;
    msg += targetUrl
      ? `💜 Deezer\n${targetUrl}`
      : `💜 Deezer — ⚠️ non trouvé`;
  }

  return msg;
}

// ═══════════════════════════════════════════════════════════════
// MODE CLI (test sans WhatsApp)
// ═══════════════════════════════════════════════════════════════

if (process.argv[2]) {
  const testUrl = process.argv[2];
  const link = detectLink(testUrl);

  if (!link) {
    console.log("❌ URL non reconnue comme Deezer ou Qobuz");
    process.exit(1);
  }

  console.log(`\n🔄 ${link.source} → ...`);
  convert(link.url, link.source)
    .then((result) => {
      console.log(`\n📱 Message :\n`);
      console.log(formatMessage(result));
    })
    .catch(console.error);
} else {
  // ═════════════════════════════════════════════════════════════
  // HEALTH CHECK HTTP (requis par Koyeb)
  // ═════════════════════════════════════════════════════════════

  const PORT = process.env.PORT || 8000;

  http
    .createServer((_, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: botStatus, uptime: process.uptime() }));
    })
    .listen(PORT, () => {
      console.log(`🩺 Health check sur port ${PORT}`);
    });

  // ═════════════════════════════════════════════════════════════
  // BOT WHATSAPP (BAILEYS)
  // ═════════════════════════════════════════════════════════════

  const lastResponse = new Map();
  let pairingCodeRequested = false;

  async function startBot() {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

    const sock = makeWASocket({
      auth: state,
      printQRInTerminal: false,
      browser: Browsers.windows("Chrome"),
      logger: pino({ level: "silent" }),
    });

    // Sauvegarde des credentials à chaque mise à jour
    sock.ev.on("creds.update", saveCreds);

    // Gestion de la connexion
    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      // Pairing code : demander un code au lieu de scanner un QR
      if (!pairingCodeRequested && !sock.authState.creds.registered) {
        if (connection === "connecting" || qr) {
          if (!PHONE_NUMBER) {
            console.log("\n❌ Variable PHONE_NUMBER non définie !");
            console.log(
              "   Définir : PHONE_NUMBER=33612345678 (format international sans +)\n"
            );
            // Fallback QR
            if (qr) {
              console.log("📱 QR de secours :");
              console.log(
                `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(qr)}`
              );
            }
            return;
          }

          pairingCodeRequested = true;
          try {
            // Petit délai pour que la connexion WS soit stable
            await new Promise((r) => setTimeout(r, 3000));
            const code = await sock.requestPairingCode(PHONE_NUMBER);
            console.log("\n══════════════════════════════════════");
            console.log(`   📱 CODE DE JUMELAGE : ${code}`);
            console.log("══════════════════════════════════════");
            console.log(
              "\nSur WhatsApp → Appareils connectés → Connecter un appareil"
            );
            console.log(
              '→ Cliquer "Connecter plutôt avec un numéro de téléphone"'
            );
            console.log(`→ Taper le code : ${code}\n`);
          } catch (error) {
            console.error("❌ Erreur pairing code:", error.message);
            pairingCodeRequested = false;
          }
        }
      }

      if (connection === "close") {
        botStatus = "disconnected";
        const statusCode =
          lastDisconnect?.error?.output?.statusCode ||
          lastDisconnect?.error?.output?.payload?.statusCode;

        console.log("🔌 Déconnecté, code:", statusCode);

        // Si logged out → supprimer la session et reconnecter
        if (statusCode === DisconnectReason.loggedOut) {
          console.log("🗑️  Session expirée, reconnexion propre...");
          const fs = require("fs");
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          pairingCodeRequested = false;
        }

        // Reconnexion automatique
        console.log("🔄 Reconnexion dans 5s...");
        setTimeout(startBot, 5000);
      } else if (connection === "open") {
        botStatus = "connected";
        console.log("✅ Bot connecté !");
        console.log("🎵 Deezer ↔ Qobuz — en écoute...\n");
      }
    });

    // Écoute des messages
    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      // Ignorer les notifications et les messages historiques
      if (type !== "notify") return;

      for (const msg of messages) {
        try {
          // Ignorer ses propres messages
          if (msg.key.fromMe) continue;

          // Extraire le texte du message
          const text =
            msg.message?.conversation ||
            msg.message?.extendedTextMessage?.text ||
            "";

          if (!text) continue;

          const chatId = msg.key.remoteJid;

          // Commande !musicbot
          if (text.toLowerCase().trim() === "!musicbot") {
            await sock.sendMessage(chatId, {
              text: `🎵 *Deezer ↔ Qobuz*\n\nColle un lien Deezer ou Qobuz, je te donne l'équivalent sur l'autre plateforme.\n\n💜 Deezer → 🎵 Qobuz\n🎵 Qobuz → 💜 Deezer\n\nFonctionne avec les tracks et les albums.`,
            });
            continue;
          }

          // Détecter un lien musical
          const link = detectLink(text);
          if (!link) continue;

          // Cooldown
          const last = lastResponse.get(chatId);
          if (last && Date.now() - last < COOLDOWN_MS) continue;
          lastResponse.set(chatId, Date.now());

          console.log(`\n🔄 ${link.source} → ...`);
          const result = await convert(link.url, link.source);
          const response = formatMessage(result);

          // Répondre en citation
          await sock.sendMessage(chatId, { text: response }, { quoted: msg });
          console.log("✅ Envoyé\n");
        } catch (error) {
          console.error("❌ Message handling:", error.message);
        }
      }
    });
  }

  console.log("🚀 Démarrage...");
  getQobuzAppId().catch(() =>
    console.warn("⚠️  Qobuz app_id: sera tenté au premier lien")
  );
  startBot().catch((error) => {
    console.error("❌ Erreur démarrage:", error.message);
    console.log("🔄 Nouvelle tentative dans 15s...");
    setTimeout(() => startBot().catch(console.error), 15000);
  });
}
