// deezer-qobuz-bot.js — Bot WhatsApp Deezer ↔ Qobuz (Baileys)
//
// npm install && node deezer-qobuz-bot.js
// Test : node deezer-qobuz-bot.js "https://open.qobuz.com/track/125637689"
//
// Env vars :
//   PHONE_NUMBER — numéro avec indicatif pays, chiffres uniquement (ex: 33612345678)
//   PORT         — port health check HTTP (défaut: 8000)

const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  makeCacheableSignalKeyStore,
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const http = require("http");
const fs = require("fs");
const path = require("path");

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
const AUTH_DIR = path.join(__dirname, "auth_baileys");
const PHONE_NUMBER = process.env.PHONE_NUMBER || null;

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
  const p = new URL(url).pathname;
  const track = p.match(/\/(?:browse\/)?track\/(\w+)/);
  if (track) return { type: "track", id: track[1] };
  const album = p.match(/\/(?:browse\/)?album\/([^/?]+)/);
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
    hiRes,
  };
}

// ═══════════════════════════════════════════════════════════════
// DEEZER : API PUBLIQUE
// ═══════════════════════════════════════════════════════════════

async function deezerGetTrack(trackId) {
  const data = await (await fetch(`https://api.deezer.com/track/${trackId}`)).json();
  if (data.error) return null;
  return { title: data.title, artist: data.artist?.name, album: data.album?.title, isrc: data.isrc || null };
}

async function deezerGetAlbum(albumId) {
  const data = await (await fetch(`https://api.deezer.com/album/${albumId}`)).json();
  if (data.error) return null;
  return { title: data.title, artist: data.artist?.name, album: data.title, isrc: null };
}

async function deezerSearchByIsrc(isrc) {
  const data = await (await fetch(`https://api.deezer.com/2.0/track/isrc:${isrc}`)).json();
  if (data.error) return null;
  return `https://www.deezer.com/track/${data.id}`;
}

async function deezerSearch(query, type = "track") {
  const suffix = type === "album" ? "/album" : "";
  const data = await (
    await fetch(`https://api.deezer.com/search${suffix}?q=${encodeURIComponent(query)}&limit=5`)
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
    meta = type === "album" ? await deezerGetAlbum(id) : await deezerGetTrack(id);
    if (!meta) return { error: "Track/album introuvable sur Deezer" };
    console.log(`   📋 ${meta.artist} — ${meta.title}`);
    const result = await qobuzSearch(`${meta.artist} ${meta.title}`, type);
    if (result) { targetUrl = result.url; hiRes = result.hiRes || ""; }
  } else {
    meta = type === "album" ? await qobuzGetAlbum(id) : await qobuzGetTrack(id);
    if (!meta) return { error: "Track/album introuvable sur Qobuz" };
    hiRes = meta.bitDepth > 16 ? ` _(${meta.bitDepth}bit/${meta.sampleRate}kHz)_` : "";
    console.log(`   📋 ${meta.artist} — ${meta.title} (ISRC: ${meta.isrc || "—"})`);
    if (meta.isrc) targetUrl = await deezerSearchByIsrc(meta.isrc);
    if (!targetUrl) targetUrl = await deezerSearch(`${meta.artist} ${meta.title}`, type);
  }

  return { title: meta.title, artist: meta.artist, album: meta.album, source, sourceUrl: url, targetUrl, hiRes, type };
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
    msg += targetUrl ? `🎵 Qobuz${hiRes}\n${targetUrl}` : `🎵 Qobuz — ⚠️ non trouvé`;
  } else {
    msg += `🎵 Qobuz${hiRes} _(source)_\n${sourceUrl}\n\n`;
    msg += targetUrl ? `💜 Deezer\n${targetUrl}` : `💜 Deezer — ⚠️ non trouvé`;
  }

  return msg;
}

// ═══════════════════════════════════════════════════════════════
// MODE CLI (test sans WhatsApp)
// ═══════════════════════════════════════════════════════════════

if (process.argv[2]) {
  const testUrl = process.argv[2];
  const link = detectLink(testUrl);
  if (!link) { console.log("❌ URL non reconnue"); process.exit(1); }
  console.log(`\n🔄 ${link.source} → ...`);
  convert(link.url, link.source)
    .then((result) => { console.log(`\n📱 Message :\n`); console.log(formatMessage(result)); })
    .catch(console.error);
} else {
  // ═════════════════════════════════════════════════════════════
  // HEALTH CHECK HTTP
  // ═════════════════════════════════════════════════════════════

  const PORT = process.env.PORT || 8000;
  http
    .createServer((_, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: botStatus, uptime: process.uptime() }));
    })
    .listen(PORT, () => console.log(`🩺 Health check sur port ${PORT}`));

  // ═════════════════════════════════════════════════════════════
  // BOT WHATSAPP (BAILEYS)
  // ═════════════════════════════════════════════════════════════

  const lastResponse = new Map();
  const logger = pino({ level: "silent" });
  let reconnectTimer = null;
  let savedPairingCode = null;
  let pairingAttempts = 0;
  const MAX_PAIRING_ATTEMPTS = 12; // 12 × 5s = 60s window to enter the code

  function getMessageText(msg) {
    return (
      msg.message?.conversation ||
      msg.message?.extendedTextMessage?.text ||
      msg.message?.imageMessage?.caption ||
      msg.message?.videoMessage?.caption ||
      ""
    );
  }

  function cleanAuthState() {
    try {
      if (!fs.existsSync(AUTH_DIR)) return;
      for (const file of fs.readdirSync(AUTH_DIR)) {
        fs.unlinkSync(path.join(AUTH_DIR, file));
      }
      console.log("🗑️  Auth state nettoyé");
    } catch (err) {
      console.error("⚠️  Erreur nettoyage auth:", err.message);
    }
  }

  async function startBot() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    const needsPairing = PHONE_NUMBER && !state.creds.registered;

    const sock = makeWASocket({
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore
          ? makeCacheableSignalKeyStore(state.keys, logger)
          : state.keys,
      },
      printQRInTerminal: !PHONE_NUMBER,
      logger,
      generateHighQualityLinkPreview: false,
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
      if (qr && !PHONE_NUMBER) {
        console.log(`\n📱 Scannez ce QR :`);
        console.log(
          `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(qr)}`
        );
        console.log(
          "   WhatsApp → Appareils connectés → Connecter un appareil\n"
        );
      }

      if (connection === "close") {
        const statusCode = lastDisconnect?.error?.output?.statusCode;

        if (statusCode === DisconnectReason.loggedOut) {
          botStatus = "logged_out";
          cleanAuthState();
          savedPairingCode = null;
          pairingAttempts = 0;
          console.log("🔌 Session expirée. Redémarrage dans 10s...");
          reconnectTimer = setTimeout(startBot, 10000);
        } else if (needsPairing && !state.creds.registered) {
          botStatus = "reconnecting";
          pairingAttempts++;

          if (savedPairingCode && pairingAttempts <= MAX_PAIRING_ATTEMPTS) {
            // Code was generated — KEEP auth keys, reconnect fast
            // The socket needs to be alive when user enters the code
            console.log(
              `⏳ En attente du code ${savedPairingCode}... (${pairingAttempts}/${MAX_PAIRING_ATTEMPTS})`
            );
            reconnectTimer = setTimeout(startBot, 5000);
          } else {
            // No code yet, or attempts exhausted — fresh start
            cleanAuthState();
            savedPairingCode = null;
            pairingAttempts = 0;
            console.log("🔄 Nouveau code dans 30s...");
            reconnectTimer = setTimeout(startBot, 30000);
          }
        } else {
          botStatus = "reconnecting";
          console.log(`🔄 Reconnexion dans 3s...`);
          reconnectTimer = setTimeout(startBot, 3000);
        }
      } else if (connection === "open") {
        botStatus = "connected";
        savedPairingCode = null;
        pairingAttempts = 0;
        console.log("✅ Bot connecté !");
        console.log("🎵 Deezer ↔ Qobuz — en écoute...\n");
      } else if (connection === "connecting") {
        botStatus = "connecting";
      }
    });

    sock.ev.on("messages.upsert", async (upsert) => {
      const messages = upsert.messages || [];
      if (upsert.type !== "notify") return;

      for (const msg of messages) {
        try {
          if (msg.key.fromMe) continue;
          if (!msg.message) continue;
          if (msg.key.remoteJid === "status@broadcast") continue;

          const text = getMessageText(msg);
          if (!text) continue;

          const jid = msg.key.remoteJid;

          if (text.toLowerCase().trim() === "!musicbot") {
            await sock.sendMessage(
              jid,
              {
                text: `🎵 *Deezer ↔ Qobuz*\n\nColle un lien Deezer ou Qobuz, je te donne l'équivalent sur l'autre plateforme.\n\n💜 Deezer → 🎵 Qobuz\n🎵 Qobuz → 💜 Deezer\n\nFonctionne avec les tracks et les albums.`,
              },
              { quoted: msg }
            );
            continue;
          }

          const link = detectLink(text);
          if (!link) continue;

          const last = lastResponse.get(jid);
          if (last && Date.now() - last < COOLDOWN_MS) continue;
          lastResponse.set(jid, Date.now());

          console.log(`\n🔄 ${link.source} → ...`);
          const result = await convert(link.url, link.source);
          await sock.sendMessage(
            jid,
            { text: formatMessage(result) },
            { quoted: msg }
          );
          console.log("✅ Envoyé\n");
        } catch (error) {
          console.error("❌", error.message);
        }
      }
    });

    // Request pairing code after listeners are set up
    if (needsPairing) {
      try {
        await sock.waitForSocketOpen();
        // Reuse saved code so user doesn't need a new one each reconnect
        const code = await sock.requestPairingCode(
          PHONE_NUMBER,
          savedPairingCode || undefined
        );
        if (!savedPairingCode) {
          savedPairingCode = code;
          console.log(`\n📱 Code d'appairage : ${code}`);
          console.log(
            "   WhatsApp → Appareils connectés → Connecter → Associer par numéro"
          );
          console.log("   ⏳ Vous avez ~60s pour entrer ce code\n");
        }
      } catch (err) {
        console.error("❌ Erreur pairing:", err.message);
      }
    }
  }

  console.log("🚀 Démarrage...");
  getQobuzAppId().catch(() =>
    console.warn("⚠️  Qobuz app_id: sera tenté au premier lien")
  );
  startBot().catch((error) => {
    console.error("❌ Init:", error.message);
    console.log("🔄 Nouvelle tentative dans 15s...");
    reconnectTimer = setTimeout(() => startBot().catch(console.error), 15000);
  });
}
