// deezer-qobuz-bot.js — Bot WhatsApp Deezer/Spotify/Apple Music ↔ Qobuz (Baileys)
//
// npm install && node deezer-qobuz-bot.js
// Test : node deezer-qobuz-bot.js "https://open.qobuz.com/track/9140029"
//
// Env vars :
//   PHONE_NUMBER — numéro avec indicatif pays, chiffres uniquement (ex: 33612345678)
//   PORT         — port health check HTTP (défaut: 8000)
//   SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET — identifiants Spotify Web API
//   SPOTIFY_MARKET — marché Spotify de recherche (défaut: FR)
//   APPLE_COUNTRY — pays utilisé pour la recherche Apple Music (défaut: FR)
//   CHAT_SETTINGS_PATH — fichier JSON des préférences par conversation

const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  makeCacheableSignalKeyStore,
  fetchLatestWaWebVersion,
} = require("@whiskeysockets/baileys");
const pino = require("pino");
const http = require("http");
const fs = require("fs");
const path = require("path");

function loadEnvFile(filePath = path.join(__dirname, ".env")) {
  if (!fs.existsSync(filePath)) return;

  const content = fs.readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;

    const [, key, rawValue] = match;
    if (process.env[key] !== undefined) continue;

    let value = rawValue.trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

loadEnvFile();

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
const SPOTIFY_CLIENT_ID = process.env.SPOTIFY_CLIENT_ID || null;
const SPOTIFY_CLIENT_SECRET = process.env.SPOTIFY_CLIENT_SECRET || null;
const SPOTIFY_MARKET = process.env.SPOTIFY_MARKET || "FR";
const APPLE_COUNTRY = process.env.APPLE_COUNTRY || "FR";
const QOBUZ_FALLBACK_APP_ID = "712109809";
const CHAT_SETTINGS_PATH =
  process.env.CHAT_SETTINGS_PATH || path.join(AUTH_DIR, "chat_settings.json");

// Restore session from env var (for cloud deployment)
if (process.env.AUTH_CREDS) {
  const credsPath = path.join(AUTH_DIR, "creds.json");
  if (!fs.existsSync(credsPath)) {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
    fs.writeFileSync(credsPath, Buffer.from(process.env.AUTH_CREDS, "base64"));
    console.log("🔑 Session restaurée depuis AUTH_CREDS");
  }
}

const DEEZER_DOMAINS = ["deezer.com", "link.deezer.com", "deezer.page.link"];
const QOBUZ_DOMAINS = ["qobuz.com", "open.qobuz.com", "play.qobuz.com"];
const SPOTIFY_DOMAINS = ["spotify.com", "spotify.link"];
const APPLE_DOMAINS = ["music.apple.com"];
const PLATFORM_LABELS = {
  apple: "Apple Music",
  deezer: "Deezer",
  qobuz: "Qobuz",
  spotify: "Spotify",
};
const CONVERSION_OPTIONS = [
  { id: "1", key: "qobuz:spotify", source: "qobuz", target: "spotify", label: "Qobuz → Spotify" },
  { id: "2", key: "qobuz:apple", source: "qobuz", target: "apple", label: "Qobuz → Apple Music" },
  { id: "3", key: "spotify:qobuz", source: "spotify", target: "qobuz", label: "Spotify → Qobuz" },
  { id: "4", key: "apple:qobuz", source: "apple", target: "qobuz", label: "Apple Music → Qobuz" },
  { id: "5", key: "deezer:qobuz", source: "deezer", target: "qobuz", label: "Deezer → Qobuz" },
];
const DEFAULT_CONVERSION_KEYS = CONVERSION_OPTIONS.map((option) => option.key);
const CONVERSION_BY_KEY = new Map(
  CONVERSION_OPTIONS.map((option) => [option.key, option])
);

let qobuzAppId = null;
let qobuzAppIdTime = 0;
let spotifyToken = null;
let spotifyTokenExpiresAt = 0;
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
      if (SPOTIFY_DOMAINS.some((d) => domain === d || domain.endsWith("." + d)))
        return { url, source: "spotify" };
      if (APPLE_DOMAINS.some((d) => domain === d || domain.endsWith("." + d)))
        return { url, source: "apple" };
    } catch {
      continue;
    }
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════
// CONFIGURATION PAR CONVERSATION
// ═══════════════════════════════════════════════════════════════

function loadChatSettings() {
  try {
    if (!fs.existsSync(CHAT_SETTINGS_PATH)) return { chats: {} };
    const settings = JSON.parse(fs.readFileSync(CHAT_SETTINGS_PATH, "utf8"));
    return settings && typeof settings === "object"
      ? { chats: settings.chats && typeof settings.chats === "object" ? settings.chats : {} }
      : { chats: {} };
  } catch (error) {
    console.error(`⚠️  Chat settings ignorés: ${error.message}`);
    return { chats: {} };
  }
}

function saveChatSettings(settings) {
  fs.mkdirSync(path.dirname(CHAT_SETTINGS_PATH), { recursive: true });
  fs.writeFileSync(CHAT_SETTINGS_PATH, `${JSON.stringify(settings, null, 2)}\n`);
}

function normalizeConversionKeys(keys, fallback = DEFAULT_CONVERSION_KEYS) {
  if (!Array.isArray(keys)) return [...fallback];

  const normalized = [];
  for (const key of keys) {
    if (CONVERSION_BY_KEY.has(key) && !normalized.includes(key)) {
      normalized.push(key);
    }
  }
  return normalized;
}

function getChatEnabledConversionKeys(settings, jid) {
  return normalizeConversionKeys(settings.chats?.[jid]?.conversions);
}

function setChatEnabledConversionKeys(settings, jid, keys) {
  settings.chats ||= {};
  settings.chats[jid] = {
    conversions: normalizeConversionKeys(keys, []),
    updatedAt: new Date().toISOString(),
  };
  saveChatSettings(settings);
}

function resetChatSettings(settings, jid) {
  if (settings.chats?.[jid]) {
    delete settings.chats[jid];
    saveChatSettings(settings);
  }
}

function conversionTargetsForSource(source, enabledKeys) {
  const enabled = new Set(enabledKeys);
  return CONVERSION_OPTIONS.filter(
    (option) => option.source === source && enabled.has(option.key)
  );
}

function normalizeConversionToken(token) {
  return token
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/apple[\s_-]*music/g, "apple")
    .replace(/(?:->|=>|→|>)/g, ":")
    .replace(/[^a-z0-9:]/g, "");
}

function conversionKeyFromParts(source, target) {
  const key = `${source}:${target}`;
  return CONVERSION_BY_KEY.has(key) ? key : null;
}

function parseConversionSelection(args) {
  const raw = args.join(" ").trim();
  if (!raw) return { error: "Indique au moins une conversion." };

  const keys = new Set();
  const text = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/apple\s+music/g, "apple");

  if (/\b(all|tout|toutes)\b/.test(text)) {
    return { keys: [...DEFAULT_CONVERSION_KEYS] };
  }

  for (const match of text.matchAll(
    /\b(deezer|spotify|apple|qobuz)\s*(?:->|=>|→|>|:|vers|to)\s*(deezer|spotify|apple|qobuz)\b/g
  )) {
    const key = conversionKeyFromParts(match[1], match[2]);
    if (key) keys.add(key);
  }

  for (const token of raw.split(/[,\s]+/).filter(Boolean)) {
    const normalized = normalizeConversionToken(token);
    const byNumber = CONVERSION_OPTIONS.find((option) => option.id === normalized);
    if (byNumber) {
      keys.add(byNumber.key);
      continue;
    }

    const byKey = conversionKeyFromParts(
      normalized.split(":")[0],
      normalized.split(":")[1]
    );
    if (byKey) keys.add(byKey);
  }

  if (!keys.size) {
    return { error: "Conversion non reconnue. Utilise les numéros ou le format `qobuz>spotify`." };
  }
  return { keys: [...keys] };
}

function formatConversionRows(enabledKeys) {
  const enabled = new Set(enabledKeys);
  return CONVERSION_OPTIONS.map((option) => {
    const mark = enabled.has(option.key) ? "✅" : "⬜";
    return `${mark} ${option.id}. ${option.label}`;
  }).join("\n");
}

function formatChatConfig(settings, jid) {
  const enabledKeys = getChatEnabledConversionKeys(settings, jid);
  return `🎛️ *Configuration de ce chat*\n\n${formatConversionRows(enabledKeys)}\n\nCommandes :\n• \`!musicbot only 1 4\` — garde seulement Qobuz → Spotify et Apple Music → Qobuz\n• \`!musicbot enable 2\`\n• \`!musicbot disable 3\`\n• \`!musicbot reset\``;
}

function formatMusicBotHelp(settings, jid) {
  return `🎵 *Music bot*\n\nColle un lien Deezer, Spotify, Apple Music ou Qobuz, je réponds avec les plateformes activées pour ce chat.\n\n${formatConversionRows(getChatEnabledConversionKeys(settings, jid))}\n\nConfiguration : \`!musicbot config\``;
}

function handleMusicBotCommand(text, jid, settings) {
  const trimmed = text.trim();
  if (!/^!musicbot\b/i.test(trimmed)) return null;

  const parts = trimmed.split(/\s+/);
  const action = (parts[1] || "help").toLowerCase();
  const args = parts.slice(2);

  if (["help", "aide"].includes(action)) {
    return formatMusicBotHelp(settings, jid);
  }

  if (["config", "settings", "preferences", "préférences"].includes(action)) {
    return formatChatConfig(settings, jid);
  }

  if (["reset", "default", "defaults"].includes(action)) {
    resetChatSettings(settings, jid);
    return `♻️ Configuration réinitialisée pour ce chat.\n\n${formatChatConfig(settings, jid)}`;
  }

  if (["only", "set", "use"].includes(action)) {
    const selection = parseConversionSelection(args);
    if (selection.error) return `⚠️ ${selection.error}\n\n${formatChatConfig(settings, jid)}`;
    setChatEnabledConversionKeys(settings, jid, selection.keys);
    return `✅ Conversions remplacées pour ce chat.\n\n${formatChatConfig(settings, jid)}`;
  }

  if (["enable", "on", "add", "activer"].includes(action)) {
    const selection = parseConversionSelection(args);
    if (selection.error) return `⚠️ ${selection.error}\n\n${formatChatConfig(settings, jid)}`;
    const enabled = new Set(getChatEnabledConversionKeys(settings, jid));
    for (const key of selection.keys) enabled.add(key);
    setChatEnabledConversionKeys(settings, jid, [...enabled]);
    return `✅ Conversion activée.\n\n${formatChatConfig(settings, jid)}`;
  }

  if (["disable", "off", "remove", "desactiver", "désactiver"].includes(action)) {
    const selection = parseConversionSelection(args);
    if (selection.error) return `⚠️ ${selection.error}\n\n${formatChatConfig(settings, jid)}`;
    const enabled = new Set(getChatEnabledConversionKeys(settings, jid));
    for (const key of selection.keys) enabled.delete(key);
    setChatEnabledConversionKeys(settings, jid, [...enabled]);
    return `✅ Conversion désactivée.\n\n${formatChatConfig(settings, jid)}`;
  }

  return `⚠️ Commande inconnue.\n\n${formatChatConfig(settings, jid)}`;
}

function formatDisabledConversionMessage(source) {
  const available = CONVERSION_OPTIONS
    .filter((option) => option.source === source)
    .map((option) => option.label)
    .join(", ");
  return `⚙️ Les conversions depuis ${PLATFORM_LABELS[source] || source} sont désactivées dans ce chat.\n\nDisponibles : ${available}\n\nCommande : \`!musicbot config\``;
}

// ═══════════════════════════════════════════════════════════════
// RÉSOLUTION SHORT LINKS
// ═══════════════════════════════════════════════════════════════

async function resolveUrl(url) {
  const domain = new URL(url).hostname.replace(/^www\./, "");
  const isShort = ["link.deezer.com", "deezer.page.link", "spotify.link"].some(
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

function extractId(url, source = null) {
  const parsed = new URL(url);
  const p = parsed.pathname;

  if (source === "apple") {
    const trackId = parsed.searchParams.get("i");
    if (trackId) return { type: "track", id: trackId };

    const parts = p.split("/").filter(Boolean);
    const id = parts.at(-1);
    const kind = parts.at(-3);
    if (kind === "song" && id) return { type: "track", id };
    if (kind === "album" && id) return { type: "album", id };
    return { type: "unknown", id: null };
  }

  const track = p.match(/\/(?:(?:intl-[a-z]{2}|[a-z]{2}(?:-[a-z]{2})?)\/)?(?:browse\/)?track\/([A-Za-z0-9_-]+)/i);
  if (track) return { type: "track", id: track[1] };
  const album = p.match(/\/(?:(?:intl-[a-z]{2}|[a-z]{2}(?:-[a-z]{2})?)\/)?(?:browse\/)?album\/([^/?]+)/i);
  if (album) return { type: "album", id: album[1] };
  return { type: "unknown", id: null };
}

function cleanText(value) {
  return typeof value === "string" ? value.trim() : value;
}

function titleWithVersion(title, version) {
  const cleanedTitle = cleanText(title);
  const cleanedVersion = cleanText(version);
  if (!cleanedTitle || !cleanedVersion) return cleanedTitle;
  if (cleanedTitle.toLowerCase().includes(cleanedVersion.toLowerCase())) {
    return cleanedTitle;
  }
  return `${cleanedTitle} (${cleanedVersion})`;
}

function qobuzBookletFromGoodies(goodies) {
  if (!Array.isArray(goodies)) return null;
  const goodie = goodies.find((item) => {
    const url = item.url || item.original_url || "";
    return item.file_format_id === 21 || url.toLowerCase().endsWith(".pdf");
  });
  if (!goodie) return null;
  return {
    name: cleanText(goodie.name) || "Livret Qobuz",
    url: goodie.url || goodie.original_url,
  };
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
    const html = await (await fetch("https://open.qobuz.com/")).text();
    const bundlePath = html.match(/src="([^"]*\/main\.js)"/)?.[1];
    if (!bundlePath) throw new Error("main.js introuvable");

    const bundle = await (
      await fetch(new URL(bundlePath, "https://open.qobuz.com").toString())
    ).text();
    const appId =
      bundle.match(/app_id:"(\d{9,10})"/)?.[1] ||
      bundle.match(/appId:"(\d{9,10})"/)?.[1];
    if (!appId) throw new Error("app_id introuvable");

    qobuzAppId = appId;
    qobuzAppIdTime = Date.now();
    console.log(`✅ Qobuz app_id: ${appId}`);
    return appId;
  } catch (error) {
    console.error(`❌ Qobuz scrape: ${error.message}`);
    if (qobuzAppId) return qobuzAppId;
    console.warn(`⚠️  Qobuz app_id: fallback ${QOBUZ_FALLBACK_APP_ID}`);
    qobuzAppId = QOBUZ_FALLBACK_APP_ID;
    qobuzAppIdTime = Date.now();
    return qobuzAppId;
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
    title: cleanText(data.title),
    artist: cleanText(data.performer?.name || data.album?.artist?.name),
    album: cleanText(data.album?.title),
    isrc: data.isrc || null,
    booklet: qobuzBookletFromGoodies(data.album?.goodies),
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
    title: titleWithVersion(data.title, data.version),
    artist: cleanText(data.artist?.name || data.artists?.[0]?.name),
    album: titleWithVersion(data.title, data.version),
    upc: data.upc || null,
    isrc: null,
    booklet: qobuzBookletFromGoodies(data.goodies),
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
  return qobuzResultFromItem(items[0], type);
}

function qobuzResultFromItem(item, type = "track") {
  const hiRes =
    item.maximum_bit_depth > 16
      ? ` _(${item.maximum_bit_depth}bit/${item.maximum_sampling_rate}kHz)_`
      : "";
  return {
    url: `https://open.qobuz.com/${type}/${item.id}`,
    hiRes,
  };
}

async function qobuzSearchByIsrc(isrc) {
  if (!isrc) return null;
  const appId = await getQobuzAppId();
  const data = await (
    await fetch(
      `https://www.qobuz.com/api.json/0.2/track/search?query=${encodeURIComponent(isrc)}&limit=5&app_id=${appId}`
    )
  ).json();
  const items = data.tracks?.items || [];
  const item =
    items.find((candidate) => candidate.isrc?.toUpperCase() === isrc.toUpperCase()) ||
    items[0];
  return item ? qobuzResultFromItem(item, "track") : null;
}

async function qobuzSearchAlbumByUpc(upc) {
  if (!upc) return null;
  const candidates = [upc];
  if (/^\d{12}$/.test(upc)) candidates.push(`0${upc}`);

  const appId = await getQobuzAppId();
  for (const candidate of candidates) {
    const data = await (
      await fetch(
        `https://www.qobuz.com/api.json/0.2/album/search?query=${encodeURIComponent(candidate)}&limit=5&app_id=${appId}`
      )
    ).json();
    const items = data.albums?.items || [];
    const item = items.find((album) => candidates.includes(album.upc)) || items[0];
    if (item) return qobuzResultFromItem(item, "album");
  }
  return null;
}

async function qobuzFind(meta, type = "track") {
  let result = null;

  if (type === "track" && meta.isrc) {
    result = await qobuzSearchByIsrc(meta.isrc);
    if (result) return result;
  }

  if (type === "album" && meta.upc) {
    result = await qobuzSearchAlbumByUpc(meta.upc);
    if (result) return result;
  }

  return qobuzSearch(`${meta.artist || ""} ${meta.title || ""}`.trim(), type);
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
// SPOTIFY : WEB API
// ═══════════════════════════════════════════════════════════════

async function getSpotifyToken() {
  if (spotifyToken && Date.now() < spotifyTokenExpiresAt) return spotifyToken;

  if (!SPOTIFY_CLIENT_ID || !SPOTIFY_CLIENT_SECRET) {
    throw new Error("Identifiants Spotify manquants");
  }

  const credentials = Buffer.from(
    `${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`
  ).toString("base64");
  const resp = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${credentials}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error_description || data.error || "Erreur Spotify auth");
  }

  spotifyToken = data.access_token;
  spotifyTokenExpiresAt = Date.now() + (data.expires_in - 60) * 1000;
  return spotifyToken;
}

async function spotifySearch(query, type = "track") {
  const token = await getSpotifyToken();
  const params = new URLSearchParams({
    q: query,
    type,
    limit: "5",
    market: SPOTIFY_MARKET,
  });
  const resp = await fetch(`https://api.spotify.com/v1/search?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await resp.json();
  if (!resp.ok) {
    throw new Error(data.error?.message || "Erreur Spotify search");
  }

  const items = type === "album" ? data.albums?.items : data.tracks?.items;
  return items || [];
}

async function spotifyGetTrack(trackId) {
  const token = await getSpotifyToken();
  const params = new URLSearchParams({ market: SPOTIFY_MARKET });
  const resp = await fetch(`https://api.spotify.com/v1/tracks/${trackId}?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await resp.json();
  if (!resp.ok) return null;
  return {
    title: cleanText(data.name),
    artist: cleanText((data.artists || []).map((artist) => artist.name).join(", ")),
    album: cleanText(data.album?.name),
    isrc: data.external_ids?.isrc || null,
    upc: null,
  };
}

async function spotifyGetAlbum(albumId) {
  const token = await getSpotifyToken();
  const params = new URLSearchParams({ market: SPOTIFY_MARKET });
  const resp = await fetch(`https://api.spotify.com/v1/albums/${albumId}?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await resp.json();
  if (!resp.ok) return null;
  return {
    title: cleanText(data.name),
    artist: cleanText((data.artists || []).map((artist) => artist.name).join(", ")),
    album: cleanText(data.name),
    isrc: null,
    upc: data.external_ids?.upc || null,
  };
}

function normalizeText(value) {
  return (value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function scoreSpotifyItem(item, meta, type) {
  const wantedTitle = normalizeText(meta.title);
  const wantedArtist = normalizeText(meta.artist);
  const wantedAlbum = normalizeText(meta.album);
  const itemTitle = normalizeText(item.name);
  const itemArtists = normalizeText((item.artists || []).map((a) => a.name).join(" "));
  const itemAlbum = normalizeText(type === "track" ? item.album?.name : item.name);

  let score = 0;
  if (itemTitle === wantedTitle) score += 5;
  else if (itemTitle.includes(wantedTitle) || wantedTitle.includes(itemTitle)) score += 2;
  if (itemArtists.includes(wantedArtist) || wantedArtist.includes(itemArtists)) score += 4;
  if (wantedAlbum && itemAlbum === wantedAlbum) score += 3;
  else if (wantedAlbum && (itemAlbum.includes(wantedAlbum) || wantedAlbum.includes(itemAlbum))) score += 1;
  return score;
}

function bestSpotifyResult(items, meta, type) {
  if (!items.length) return null;
  return items
    .map((item) => ({ item, score: scoreSpotifyItem(item, meta, type) }))
    .sort((a, b) => b.score - a.score)[0].item;
}

async function spotifySearchByIsrc(isrc) {
  if (!isrc) return null;
  const items = await spotifySearch(`isrc:${isrc}`, "track");
  return (
    items.find((item) => item.external_ids?.isrc?.toUpperCase() === isrc.toUpperCase()) ||
    items[0] ||
    null
  );
}

async function spotifySearchAlbumByUpc(upc) {
  if (!upc) return null;
  const items = await spotifySearch(`upc:${upc}`, "album");
  return items[0] || null;
}

async function spotifyFind(meta, type = "track") {
  let item = null;

  if (type === "track" && meta.isrc) {
    item = await spotifySearchByIsrc(meta.isrc);
    if (item) return item.external_urls?.spotify || null;
  }

  if (type === "album" && meta.upc) {
    item = await spotifySearchAlbumByUpc(meta.upc);
    if (item) return item.external_urls?.spotify || null;
  }

  const query = `${meta.artist || ""} ${meta.title || ""}`.trim();
  item = bestSpotifyResult(await spotifySearch(query, type), meta, type);
  return item?.external_urls?.spotify || null;
}

// ═══════════════════════════════════════════════════════════════
// APPLE MUSIC : ITUNES SEARCH API PUBLIQUE
// ═══════════════════════════════════════════════════════════════

async function appleApi(path, params) {
  const query = new URLSearchParams({ country: APPLE_COUNTRY, ...params });
  const resp = await fetch(`https://itunes.apple.com/${path}?${query}`);
  const data = await resp.json();
  if (!resp.ok) throw new Error("Erreur Apple Music");
  return data;
}

function cleanAppleUrl(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete("uo");
    return parsed.toString();
  } catch {
    return url;
  }
}

async function appleLookup(id, type = "track") {
  const entity = type === "album" ? "album" : "song";
  const data = await appleApi("lookup", { id, entity });
  return data.results?.[0] || null;
}

async function appleGetTrack(trackId) {
  const item = await appleLookup(trackId, "track");
  if (!item || item.kind !== "song") return null;
  return {
    title: cleanText(item.trackName),
    artist: cleanText(item.artistName),
    album: cleanText(item.collectionName),
    isrc: null,
    upc: null,
  };
}

async function appleGetAlbum(albumId) {
  const item = await appleLookup(albumId, "album");
  if (!item || item.wrapperType !== "collection") return null;
  return {
    title: cleanText(item.collectionName),
    artist: cleanText(item.artistName),
    album: cleanText(item.collectionName),
    isrc: null,
    upc: null,
  };
}

async function appleSearch(query, type = "track") {
  const entity = type === "album" ? "album" : "song";
  const data = await appleApi("search", { term: query, entity, limit: "5" });
  return data.results || [];
}

function scoreAppleItem(item, meta, type) {
  const wantedTitle = normalizeText(meta.title);
  const wantedArtist = normalizeText(meta.artist);
  const wantedAlbum = normalizeText(meta.album);
  const itemTitle = normalizeText(type === "album" ? item.collectionName : item.trackName);
  const itemArtists = normalizeText([item.artistName, item.collectionArtistName].filter(Boolean).join(" "));
  const itemAlbum = normalizeText(item.collectionName);

  let score = 0;
  if (itemTitle === wantedTitle) score += 5;
  else if (itemTitle.includes(wantedTitle) || wantedTitle.includes(itemTitle)) score += 2;
  if (itemArtists.includes(wantedArtist) || wantedArtist.includes(itemArtists)) score += 4;
  if (wantedAlbum && itemAlbum === wantedAlbum) score += 3;
  else if (wantedAlbum && (itemAlbum.includes(wantedAlbum) || wantedAlbum.includes(itemAlbum))) score += 1;
  return score;
}

function bestAppleResult(items, meta, type) {
  if (!items.length) return null;
  return items
    .map((item) => ({ item, score: scoreAppleItem(item, meta, type) }))
    .sort((a, b) => b.score - a.score)[0].item;
}

async function appleFind(meta, type = "track") {
  const query = `${meta.artist || ""} ${meta.title || ""}`.trim();
  const item = bestAppleResult(await appleSearch(query, type), meta, type);
  if (!item) return null;
  return cleanAppleUrl(type === "album" ? item.collectionViewUrl : item.trackViewUrl);
}

// ═══════════════════════════════════════════════════════════════
// CONVERSION PRINCIPALE
// ═══════════════════════════════════════════════════════════════

async function convert(originalUrl, source, enabledConversions = DEFAULT_CONVERSION_KEYS) {
  const url = await resolveUrl(originalUrl);
  const { type, id } = extractId(url, source);
  if (!id) return { error: "Impossible d'extraire l'ID depuis l'URL" };

  console.log(`   📎 ${source} ${type} #${id}`);

  const requestedTargets = conversionTargetsForSource(source, enabledConversions).map(
    (option) => option.target
  );
  if (!requestedTargets.length) {
    return { error: `Aucune conversion active depuis ${PLATFORM_LABELS[source] || source}` };
  }

  let meta = null;
  let targetUrl = null;
  let appleUrl = null;
  let hiRes = "";
  const target = source === "qobuz" ? "spotify" : "qobuz";
  const targetErrors = {};

  if (source === "deezer") {
    meta = type === "album" ? await deezerGetAlbum(id) : await deezerGetTrack(id);
    if (!meta) return { error: "Track/album introuvable sur Deezer" };
    console.log(`   📋 ${meta.artist} — ${meta.title}`);
    const result = await qobuzFind(meta, type);
    if (result) { targetUrl = result.url; hiRes = result.hiRes || ""; }
  } else if (source === "qobuz") {
    meta = type === "album" ? await qobuzGetAlbum(id) : await qobuzGetTrack(id);
    if (!meta) return { error: "Track/album introuvable sur Qobuz" };
    hiRes = meta.bitDepth > 16 ? ` _(${meta.bitDepth}bit/${meta.sampleRate}kHz)_` : "";
    console.log(`   📋 ${meta.artist} — ${meta.title} (ISRC: ${meta.isrc || "—"})`);
    if (requestedTargets.includes("spotify")) {
      try {
        targetUrl = await spotifyFind(meta, type);
      } catch (error) {
        targetErrors.spotify = error.message;
      }
    }
    if (requestedTargets.includes("apple")) {
      try {
        appleUrl = await appleFind(meta, type);
      } catch (error) {
        targetErrors.apple = error.message;
        console.error(`❌ Apple Music: ${error.message}`);
      }
    }
  } else if (source === "spotify") {
    try {
      meta = type === "album" ? await spotifyGetAlbum(id) : await spotifyGetTrack(id);
    } catch (error) {
      return { error: `Spotify: ${error.message}` };
    }
    if (!meta) return { error: "Track/album introuvable sur Spotify" };
    console.log(`   📋 ${meta.artist} — ${meta.title} (ISRC: ${meta.isrc || "—"}, UPC: ${meta.upc || "—"})`);
    const result = await qobuzFind(meta, type);
    if (result) { targetUrl = result.url; hiRes = result.hiRes || ""; }
  } else if (source === "apple") {
    try {
      meta = type === "album" ? await appleGetAlbum(id) : await appleGetTrack(id);
    } catch (error) {
      return { error: `Apple Music: ${error.message}` };
    }
    if (!meta) return { error: "Track/album introuvable sur Apple Music" };
    console.log(`   📋 ${meta.artist} — ${meta.title}`);
    const result = await qobuzFind(meta, type);
    if (result) { targetUrl = result.url; hiRes = result.hiRes || ""; }
  }

  return {
    title: meta.title,
    artist: meta.artist,
    album: meta.album,
    source,
    sourceUrl: url,
    targetUrl,
    appleUrl,
    hiRes,
    type,
    target,
    targetErrors,
    requestedTargets,
    booklet: meta.booklet || null,
  };
}

// ═══════════════════════════════════════════════════════════════
// FORMATAGE MESSAGE WHATSAPP
// ═══════════════════════════════════════════════════════════════

function formatMessage(result) {
  if (result.error) return `❌ ${result.error}`;

  const {
    title,
    artist,
    album,
    source,
    sourceUrl,
    targetUrl,
    appleUrl,
    hiRes,
    target,
    targetErrors = {},
    requestedTargets = ["qobuz", "spotify", "apple"],
    booklet,
  } = result;
  let msg = "";
  const wantsSpotify = requestedTargets.includes("spotify");
  const wantsApple = requestedTargets.includes("apple");

  if (artist && title) {
    msg += `🎶 *${artist}* — _${title}_\n`;
    if (album && album !== title) msg += `   💿 ${album}\n`;
    msg += "\n";
  }

  if (source === "deezer") {
    msg += `💜 Deezer _(source)_\n${sourceUrl}\n\n`;
    msg += targetUrl ? `🎵 Qobuz${hiRes}\n${targetUrl}` : `🎵 Qobuz — ⚠️ non trouvé`;
  } else if (source === "qobuz") {
    msg += `🎵 Qobuz${hiRes} _(source)_\n${sourceUrl}\n\n`;
    const lines = [];
    if (wantsSpotify) {
      lines.push(
        targetUrl
          ? `🟢 Spotify\n${targetUrl}`
          : `🟢 ${target === "spotify" ? "Spotify" : "Deezer"} — ⚠️ ${targetErrors.spotify || "non trouvé"}`
      );
    }
    if (wantsApple) {
      lines.push(
        appleUrl
          ? `🍎 Apple Music\n${appleUrl}`
          : `🍎 Apple Music — ⚠️ ${targetErrors.apple || "non trouvé"}`
      );
    }
    msg += lines.join("\n\n");
    if (booklet?.url && wantsApple) {
      msg += `\n\n📖 ${booklet.name || "Livret Qobuz"}\n${booklet.url}`;
    }
  } else if (source === "spotify") {
    msg += `🟢 Spotify _(source)_\n${sourceUrl}\n\n`;
    msg += targetUrl ? `🎵 Qobuz${hiRes}\n${targetUrl}` : `🎵 Qobuz — ⚠️ non trouvé`;
  } else if (source === "apple") {
    msg += `🍎 Apple Music _(source)_\n${sourceUrl}\n\n`;
    msg += targetUrl ? `🎵 Qobuz${hiRes}\n${targetUrl}` : `🎵 Qobuz — ⚠️ non trouvé`;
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

  const chatSettings = loadChatSettings();
  const lastResponse = new Map();
  const logger = pino({ level: process.env.DEBUG ? "info" : "silent" });
  let reconnectTimer = null;
  let pairingCodeSent = false;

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
      const settingsDir = path.resolve(path.dirname(CHAT_SETTINGS_PATH));
      const authDir = path.resolve(AUTH_DIR);
      const settingsFile = path.basename(CHAT_SETTINGS_PATH);
      for (const file of fs.readdirSync(AUTH_DIR)) {
        if (settingsDir === authDir && file === settingsFile) continue;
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

    // Fetch latest WhatsApp Web version (prevents 405 rejections)
    let version;
    try {
      const info = await fetchLatestWaWebVersion({});
      version = info.version;
      console.log(`📡 WA Web version: ${version.join(".")}`);
    } catch {
      version = [2, 3000, 1036021366];
    }

    const sock = makeWASocket({
      version,
      auth: {
        creds: state.creds,
        keys: makeCacheableSignalKeyStore
          ? makeCacheableSignalKeyStore(state.keys, logger)
          : state.keys,
      },
      printQRInTerminal: false,
      logger,
      generateHighQualityLinkPreview: false,
      qrTimeout: 60_000,
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        console.log(`\n📱 Scannez ce QR avec WhatsApp :`);
        console.log(
          `https://api.qrserver.com/v1/create-qr-code/?size=300x300&data=${encodeURIComponent(qr)}`
        );
        console.log(
          "   WhatsApp → Appareils connectés → Connecter un appareil\n"
        );
      }

      if (connection === "close") {
        const statusCode = lastDisconnect?.error?.output?.statusCode;

        if (needsPairing && !state.creds.registered) {
          // During pairing: ALWAYS reconnect, NEVER clean auth
          // The pairing keys must survive across reconnects
          botStatus = "reconnecting";
          console.log(`⏳ Reconnexion (appairage, code=${statusCode})...`);
          reconnectTimer = setTimeout(startBot, 5000);
        } else if (statusCode === DisconnectReason.loggedOut) {
          botStatus = "logged_out";
          cleanAuthState();
          pairingCodeSent = false;
          console.log("🔌 Session expirée. Redémarrage dans 10s...");
          reconnectTimer = setTimeout(startBot, 10000);
        } else {
          botStatus = "reconnecting";
          console.log(`🔄 Reconnexion dans 3s... (code=${statusCode})`);
          reconnectTimer = setTimeout(startBot, 3000);
        }
      } else if (connection === "open") {
        botStatus = "connected";
        pairingCodeSent = false;
        console.log("✅ Bot connecté !");
        console.log("🎵 Deezer/Spotify/Apple Music ↔ Qobuz — en écoute...\n");
      } else if (connection === "connecting") {
        botStatus = "connecting";
      }
    });

    sock.ev.on("messages.upsert", async (upsert) => {
      const messages = upsert.messages || [];
      if (upsert.type !== "notify") return;

      for (const msg of messages) {
        try {
          if (!msg.message) continue;
          if (msg.key.remoteJid === "status@broadcast") continue;

          const text = getMessageText(msg);
          if (!text) continue;

          // Skip bot's own replies (contain "_(source)_") to avoid loops
          if (msg.key.fromMe && text.includes("_(source)_")) continue;

          const jid = msg.key.remoteJid;

          const commandReply = handleMusicBotCommand(text, jid, chatSettings);
          if (commandReply) {
            await sock.sendMessage(
              jid,
              { text: commandReply },
              { quoted: msg }
            );
            continue;
          }

          const link = detectLink(text);
          if (!link) continue;

          const enabledConversions = getChatEnabledConversionKeys(chatSettings, jid);
          if (!conversionTargetsForSource(link.source, enabledConversions).length) {
            await sock.sendMessage(
              jid,
              { text: formatDisabledConversionMessage(link.source) },
              { quoted: msg }
            );
            continue;
          }

          const last = lastResponse.get(jid);
          if (last && Date.now() - last < COOLDOWN_MS) continue;
          lastResponse.set(jid, Date.now());

          console.log(`\n🔄 ${link.source} → ...`);
          const result = await convert(link.url, link.source, enabledConversions);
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

    // Request pairing code only on first attempt (not on reconnects)
    if (needsPairing && !pairingCodeSent) {
      try {
        await sock.waitForSocketOpen();
        const code = await sock.requestPairingCode(PHONE_NUMBER);
        pairingCodeSent = true;
        console.log(`\n📱 Code d'appairage : ${code}`);
        console.log(
          "   WhatsApp → Appareils connectés → Connecter → Associer par numéro"
        );
        console.log(
          "   ⏳ Entrez le code MAINTENANT — le socket reste ouvert ~2min\n"
        );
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
