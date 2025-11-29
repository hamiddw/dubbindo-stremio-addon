const { addonBuilder, serveHTTP } = require("stremio-addon-sdk");
const fetch = require("node-fetch");
const cheerio = require("cheerio");

const BASE_URL = "https://www.dubbindo.site";

/* ============================
   Manifest
   ============================ */

const manifest = {
  id: "community.dubb.indo.search",
  version: "0.0.1",
  name: "Dubbing Indonesia (with search)",
  description: "Kumpulan film, TV series, dan anime dubbing bahasa Indonesia dengan dukungan pencarian.",
  logo: "https://raw.githubusercontent.com/nexusdiscord/tv-logo/master/dubbindo.png",
  resources: ["catalog", "meta", "stream"],
  types: ["movie", "series"],
  idPrefixes: ["dubbindo_"],
  catalogs: [
    {
      type: "series",
      id: "tv_series",
      name: "TV Series (Dubbindo)",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false }
      ]
    },
    {
      type: "series",
      id: "anime_series",
      name: "Anime Series (Dubbindo)",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false }
      ]
    },
    {
      type: "movie",
      id: "hollywood_movies",
      name: "Movie (Dubbindo)",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false }
      ]
    },
    {
      type: "movie",
      id: "anime_movies",
      name: "Anime Movie (Dubbindo)",
      extra: [
        { name: "search", isRequired: false },
        { name: "skip", isRequired: false }
      ]
    }
  ],
  behaviorHints: {
    configurable: false,
    configurationRequired: false
  }
};

const builder = new addonBuilder(manifest);

/* ============================
   Helpers
   ============================ */

function fixUrl(url) {
  if (!url) return null;
  if (url.startsWith("http://") || url.startsWith("https://")) return url;
  if (!url.startsWith("/")) url = "/" + url;
  return BASE_URL + url;
}

function encodeId(url) {
  return "dubbindo_" + Buffer.from(url).toString("base64");
}

function decodeId(id) {
  return Buffer.from(id.replace("dubbindo_", ""), "base64").toString("utf8");
}

/* ============================
   Catalog handler
   ============================ */

builder.defineCatalogHandler(async (args) => {
  const { type, id: catalogId, extra } = args;
  const search = extra && extra.search ? extra.search.trim() : "";
  const skip = parseInt(extra && extra.skip ? extra.skip : "0", 10) || 0;

  console.log("Catalog request:", { type, catalogId, search, skip });

  try {
    let metas;

    if (search) {
      metas = await searchDubbindo(type, catalogId, search);
    } else {
      metas = await listDubbindoCatalog(type, catalogId, skip);
    }

    return { metas };
  } catch (err) {
    console.error("Catalog error:", err);
    return { metas: [] };
  }
});

/* ============================
   Meta handler
   ============================ */

builder.defineMetaHandler(async (args) => {
  const { type, id } = args;
  console.log("Meta request:", args);

  try {
    const meta = await getDubbindoMeta(type, id);
    return { meta };
  } catch (err) {
    console.error("Meta error:", err);
    return { meta: null };
  }
});

/* ============================
   Stream handler
   ============================ */

builder.defineStreamHandler(async (args) => {
  const { type, id } = args;
  console.log("Stream request:", args);

  try {
    const streams = await getDubbindoStreams(type, id);
    return { streams };
  } catch (err) {
    console.error("Stream error:", err);
    return { streams: [] };
  }
});

/* ============================
   Scraping logic
   ============================ */

// Map catalogId → category slug used by Dubbindo
const CATEGORY_MAP = {
  hollywood_movies: "1",      // Movie
  anime_movies: "4",          // Anime Movie
  tv_series: "3",             // TV Series
  anime_series: "5",          // Anime Series
  other: "other"
};

async function listDubbindoCatalog(type, catalogId, skip) {
  const metas = [];

  const categorySlug = CATEGORY_MAP[catalogId] || "1";
  const page = Math.floor(skip / 20) + 1;

  const url =
    categorySlug === "other"
      ? `${BASE_URL}/videos/category/other?page_id=${page}`
      : `${BASE_URL}/videos/category/${categorySlug}?page_id=${page}`;

  const res = await fetch(url);
  if (!res.ok) {
    console.error("Failed to fetch catalog page", res.status, url);
    return metas;
  }

  const html = await res.text();
  const $ = cheerio.load(html);

  // Kotlin: "div.videos-latest-list.pt_timeline_vids div.video-wrapper"
  $("div.videos-latest-list div.video-wrapper").each((_, el) => {
    const meta = elementToMeta($, el, type);
    if (meta) metas.push(meta);
  });

  return metas;
}

async function searchDubbindo(type, catalogId, query) {
  const metas = [];

  // Follow Dubbindo.kt: page_id 1..10 until no results
  for (let page = 1; page <= 10; page++) {
    const url = `${BASE_URL}/search?keyword=${encodeURIComponent(
      query
    )}&page_id=${page}`;

    const res = await fetch(url);
    if (!res.ok) {
      console.error("Failed to fetch search page", res.status, url);
      break;
    }

    const html = await res.text();
    const $ = cheerio.load(html);

    const pageMetas = [];
    $("div.videos-latest-list.row div.video-wrapper").each((_, el) => {
      const meta = elementToMeta($, el, type);
      if (meta) pageMetas.push(meta);
    });

    if (pageMetas.length === 0) break;

    metas.push(...pageMetas);
  }

  return metas;
}

function elementToMeta($, el, stremioType) {
  const title =
    $(el).find("h4, div.video-title").text().trim() || "";
  const href = $(el).find("a").attr("href");
  const img = $(el).find("img").attr("src");

  if (!title || !href) return null;

  const url = fixUrl(href);
  const poster = fixUrl(img);
  const id = encodeId(url);

  return {
    id,
    type: stremioType || "movie",
    name: title,
    poster,
    posterShape: "poster"
  };
}

async function getDubbindoMeta(type, id) {
  const pageUrl = decodeId(id);
  const res = await fetch(pageUrl);
  if (!res.ok) throw new Error("Failed to fetch meta page " + pageUrl);

  const html = await res.text();
  const $ = cheerio.load(html);

  const title =
    $("div.video-big-title h1").text().trim() || "Unknown title";
  const poster = fixUrl(
    $('meta[property="og:image"]').attr("content")
  );
  const description = $("div.watch-video-description p")
    .text()
    .trim();
  const tags = [];
  $("div.pt_categories li a").each((_, a) => {
    const t = $(a).text().trim();
    if (t) tags.push(t);
  });

  const recs = [];
  $("div.related-video-wrapper div.video-wrapper").each((_, el) => {
    const meta = elementToMeta($, el, type);
    if (meta) recs.push(meta);
  });

  return {
    id,
    type,
    name: title,
    poster,
    background: poster,
    description,
    genres: tags,
    videos: [], // we serve direct streams via streamHandler
    links: [],
    behaviorHints: {},
    // Stremio expects 'posterShape' sometimes
    posterShape: "poster",
    // Stremio uses 'popularities' etc. but optional
    popularity: 1,
    // recommendations
    behaviorHintsMeta: {
      related: recs
    }
  };
}

async function getDubbindoStreams(type, id) {
  const pageUrl = decodeId(id);
  const res = await fetch(pageUrl);
  if (!res.ok) throw new Error("Failed to fetch stream page " + pageUrl);

  const html = await res.text();
  const $ = cheerio.load(html);

  const streams = [];

  // Kotlin: document.select("video#my-video source")
  $("video#my-video source").each((_, el) => {
    const src = $(el).attr("src");
    if (!src) return;

    const typeAttr = $(el).attr("type") || "";
    const sizeAttr = $(el).attr("size") || "";

    // Only direct video formats
    if (
      typeAttr.includes("video/mp4") ||
      typeAttr.includes("video/x-msvideo") ||
      typeAttr.includes("video/x-matroska") ||
      src.endsWith(".mp4") ||
      src.endsWith(".mkv") ||
      src.endsWith(".avi")
    ) {
      let quality = parseInt(sizeAttr, 10);
      if (Number.isNaN(quality)) quality = 720;

      streams.push({
        title: `Dubbindo ${quality}p`,
        url: fixUrl(src),
        isFree: true
      });
    }
  });

  return streams;
}

/* ============================
   HTTP server
   ============================ */

const addonInterface = builder.getInterface();

serveHTTP(addonInterface, { port: process.env.PORT || 7000 });

console.log(
  "Dubbindo addon with search running on port",
  process.env.PORT || 7000
);