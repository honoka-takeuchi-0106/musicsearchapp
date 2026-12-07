const SONG_DB = window.SONG_DB || [];

// DOM Elements
const songInput = document.getElementById("songInput");
const clearInputBtn = document.getElementById("clearInputBtn");
const analyzeBtn = document.getElementById("analyzeBtn");
const suggestDropdown = document.getElementById("suggestDropdown");
const quickChips = document.querySelectorAll(".chip");
const disambigOverlay = document.getElementById("disambigOverlay");
const disambigList = document.getElementById("disambigList");
const disambigClose = document.getElementById("disambigClose");
const disambigSub = document.getElementById("disambigSub");

const cassetteBody = document.getElementById("cassetteBody");
const baseArtwork = document.getElementById("baseArtwork");
const baseArtist = document.getElementById("baseArtist");
const baseTitle = document.getElementById("baseTitle");
const baseBpm = document.getElementById("baseBpm");
const baseLyricist = document.getElementById("baseLyricist");
const baseComposer = document.getElementById("baseComposer");
const baseMood = document.getElementById("baseMood");
const baseSourceEl = document.getElementById("baseSource");
const baseElementsEl = document.getElementById("baseElements");
const tapeRibbonFill = document.getElementById("tapeRibbonFill");

const playBaseBtn = document.getElementById("playBaseBtn");
const playIcon = document.getElementById("playIcon");
const pauseIcon = document.getElementById("pauseIcon");
const statusPill = document.getElementById("statusPill");
const statusText = document.getElementById("statusText");

const axisButtons = document.querySelectorAll(".axis-btn");
const recommendListEl = document.getElementById("recommendList");
const recommendSummaryEl = document.getElementById("recommendSummary");
const resultsCountEl = document.getElementById("resultsCount");
const emptyStateEl = document.getElementById("emptyState");

// Audio & API Cache
const audioPlayer = new Audio();
const previewCache = new Map();
const mbCache = new Map();
let mbLastRequestAt = 0;

const state = {
  baseSong: SONG_DB[0] || {
    id: "default",
    title: "夜に駆ける",
    artist: "YOASOBI",
    lyricist: "Ayase",
    composer: "Ayase",
    year: 2019,
    bpm: 130,
    genre: "J-POP",
    mood: "切ない・疾走感",
    elements: ["ピアノ主軸", "4つ打ち", "転調", "疾走感"],
    neonA: "#00D9FF",
    neonB: "#FF2E93",
  },
  axis: "all",
  isPlaying: false,
  recommendations: [],
  externalRecommendations: [],
};

function normalizeText(text) {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u30a1-\u30f6]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
}

function hexToRgba(hex, alpha) {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function applyTheme(song) {
  const root = document.documentElement;
  root.style.setProperty("--neon-a", song.neonA);
  root.style.setProperty("--neon-b", song.neonB);
  root.style.setProperty("--neon-glow-a", hexToRgba(song.neonA, 0.28));
  root.style.setProperty("--neon-glow-b", hexToRgba(song.neonB, 0.22));
}

/**
 * Compute recommendations based on lyricist, composer, artist, elements, genre, and BPM
 */
function computeRecommendations(base, axis) {
  const baseComposerNorm = normalizeText(base.composer);
  const baseLyricistNorm = normalizeText(base.lyricist);
  const baseArtistNorm = normalizeText(base.artist);

  const scored = SONG_DB.filter((item) => item.id !== base.id).map((candidate) => {
    let creatorScore = 0;
    let elementScore = 0;
    const reasons = [];

    const candComposerNorm = normalizeText(candidate.composer);
    const candLyricistNorm = normalizeText(candidate.lyricist);
    const candArtistNorm = normalizeText(candidate.artist);

    if (baseComposerNorm && candComposerNorm && baseComposerNorm.includes(candComposerNorm)) {
      creatorScore += 45;
      reasons.push({ type: "creator", text: `同じ作曲: ${candidate.composer}` });
    }
    if (
      baseLyricistNorm &&
      candLyricistNorm &&
      baseLyricistNorm.includes(candLyricistNorm) &&
      candLyricistNorm !== candComposerNorm
    ) {
      creatorScore += 35;
      reasons.push({ type: "creator", text: `同じ作詞: ${candidate.lyricist}` });
    }
    if (baseArtistNorm && candArtistNorm && baseArtistNorm === candArtistNorm && creatorScore === 0) {
      creatorScore += 28;
      reasons.push({ type: "creator", text: "同じアーティスト" });
    }

    const sharedElements = candidate.elements.filter((el) => base.elements.includes(el));
    if (sharedElements.length > 0) {
      elementScore += sharedElements.length * 18;
      sharedElements.slice(0, 3).forEach((el) => {
        reasons.push({ type: "element", text: `共通要素: ${el}` });
      });
    }

    if (candidate.genre === base.genre) {
      elementScore += 12;
      reasons.push({ type: "meta", text: `ジャンル: ${candidate.genre}` });
    }

    if (base.bpm && candidate.bpm && Math.abs(candidate.bpm - base.bpm) <= 15) {
      elementScore += 10;
      reasons.push({ type: "meta", text: `近いテンポ (${candidate.bpm} BPM)` });
    }

    let totalScore = creatorScore + elementScore;
    if (axis === "creator") {
      totalScore = creatorScore;
    } else if (axis === "element") {
      totalScore = elementScore;
    }

    return {
      song: candidate,
      score: totalScore,
      matchPercent: Math.min(99, Math.max(42, Math.round(totalScore + 30))),
      reasons,
    };
  });

  return scored
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 10);
}

/**
 * JSONP helper for iTunes Search API to bypass browser CORS restrictions
 */
function fetchItunesJsonp(url, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const callbackName = `itunesCb_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const script = document.createElement("script");
    let settled = false;

    const cleanup = () => {
      if (script.parentNode) script.parentNode.removeChild(script);
      delete window[callbackName];
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("iTunes API タイムアウト"));
    }, timeoutMs);

    window[callbackName] = (data) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      resolve(data);
    };

    script.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanup();
      reject(new Error("iTunes API 接続エラー"));
    };

    const separator = url.includes("?") ? "&" : "?";
    script.src = `${url}${separator}callback=${callbackName}`;
    document.head.appendChild(script);
  });
}

/**
 * Pick the original track from iTunes results:
 * 1. Filter out covers, acoustic/jazz/piano arrangements, karaoke, BGM, and compilations
 * 2. Prefer exact title match without extra parentheses
 * 3. Prefer the earliest releaseDate (original release over later covers)
 */
function pickOriginalItunesTrack(results, queryTitle = "") {
  if (!Array.isArray(results) || results.length === 0) return null;

  const excludePattern =
    /(\bcover\b|カバー|歌ってみた|karaoke|カラオケ|off\s*vocal|instrumental|インスト|オルゴール|music\s*box|tribute|トリビュート|ピアノ|piano|acoustic|アコースティック|jazz|ジャズ|bossa|ボサノバ|lo-fi|lofi|\bbgm\b|吹奏楽|合唱|various\s*artists|オムニバス|カバーズ)/i;

  const filtered = results.filter((item) => {
    const text = `${item.trackName || ""} ${item.collectionName || ""} ${item.artistName || ""}`;
    return !excludePattern.test(text);
  });

  const pool = filtered.length > 0 ? filtered : results;
  const normalizedQuery = normalizeText(queryTitle).trim();

  const sorted = [...pool].sort((a, b) => {
    const aExact = normalizedQuery && normalizeText(a.trackName) === normalizedQuery ? 0 : 1;
    const bExact = normalizedQuery && normalizeText(b.trackName) === normalizedQuery ? 0 : 1;
    if (aExact !== bExact) return aExact - bExact;

    const aDate = a.releaseDate ? Date.parse(a.releaseDate) : Number.MAX_SAFE_INTEGER;
    const bDate = b.releaseDate ? Date.parse(b.releaseDate) : Number.MAX_SAFE_INTEGER;
    return aDate - bDate;
  });

  return sorted[0];
}

/**
 * Fetch artwork and 30s preview from iTunes Search API (via JSONP)
 */
async function enrichWithItunesPreview(song) {
  const cacheKey = `${song.artist} ${song.title}`;
  if (previewCache.has(cacheKey)) {
    return previewCache.get(cacheKey);
  }

  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(cacheKey)}&country=jp&media=music&entity=song&limit=10`;
    const data = await fetchItunesJsonp(url);
    const hit = pickOriginalItunesTrack(data.results, song.title);
    if (!hit) return null;

    const info = {
      artworkUrl: hit.artworkUrl100 ? hit.artworkUrl100.replace("100x100bb", "300x300bb") : "",
      previewUrl: hit.previewUrl || "",
    };
    previewCache.set(cacheKey, info);
    return info;
  } catch {
    return null;
  }
}

/**
 * Respect MusicBrainz 1 req/sec rate limit politely, with 1 retry on 503/429
 */
async function rateLimitedMbFetch(url) {
  const attempt = async () => {
    const now = Date.now();
    const waitMs = Math.max(0, 1100 - (now - mbLastRequestAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    mbLastRequestAt = Date.now();
    return fetch(url, { headers: { Accept: "application/json" } });
  };

  let res = await attempt();
  if (res.status === 503 || res.status === 429) {
    await new Promise((resolve) => setTimeout(resolve, 1300));
    res = await attempt();
  }
  return res;
}

/**
 * Fetch lyricist, composer, and musical tags from free MusicBrainz API
 */
async function fetchMusicBrainzInfo(title, artist) {
  const cacheKey = `${title}::${artist}`;
  if (mbCache.has(cacheKey)) {
    return mbCache.get(cacheKey);
  }

  try {
    const queries = artist
      ? [`recording:"${title}" AND artist:"${artist}"`, `recording:"${title}"`]
      : [`recording:"${title}"`];

    let recording = null;
    let lastStatus = 0;

    for (const q of queries) {
      const searchUrl = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(q)}&fmt=json&limit=3`;
      const searchRes = await rateLimitedMbFetch(searchUrl);
      lastStatus = searchRes.status;
      if (!searchRes.ok) continue;
      const searchData = await searchRes.json();
      if (searchData.recordings?.length > 0) {
        recording = searchData.recordings[0];
        break;
      }
    }

    if (!recording?.id) {
      return { lyricist: "", composer: "", tags: [], status: lastStatus === 503 ? "rate_limited" : "not_found" };
    }

    let tags = (recording.tags || []).map((t) => String(t.name || "").toLowerCase());
    let lyricist = "";
    let composer = "";

    // Step 2: Lookup recording details (keep Step 1 tags even if Step 2 fails)
    const detailUrl = `https://musicbrainz.org/ws/2/recording/${recording.id}?inc=tags+work-rels&fmt=json`;
    const detailRes = await rateLimitedMbFetch(detailUrl);

    if (detailRes.ok) {
      const detailData = await detailRes.json();
      if (detailData.tags?.length) {
        tags = detailData.tags.map((t) => String(t.name || "").toLowerCase());
      }

      const workRel = (detailData.relations || []).find((r) => r.work?.id);
      if (workRel?.work?.id) {
        const workUrl = `https://musicbrainz.org/ws/2/work/${workRel.work.id}?inc=artist-rels&fmt=json`;
        const workRes = await rateLimitedMbFetch(workUrl);
        if (workRes.ok) {
          const workData = await workRes.json();
          const rels = workData.relations || [];
          const lyricists = rels.filter((r) => r.type === "lyricist").map((r) => r.artist?.name).filter(Boolean);
          const composers = rels.filter((r) => r.type === "composer").map((r) => r.artist?.name).filter(Boolean);
          if (lyricists.length > 0) lyricist = Array.from(new Set(lyricists)).join(" / ");
          if (composers.length > 0) composer = Array.from(new Set(composers)).join(" / ");
        }
      }
    }

    const result = { lyricist, composer, tags, status: "ok" };
    mbCache.set(cacheKey, result);
    return result;
  } catch {
    return { lyricist: "", composer: "", tags: [], status: "error" };
  }
}

/**
 * Fetch real related tracks from iTunes Search API (via JSONP)
 */
async function fetchItunesRelatedTracks(artist, genreLabel, excludeTitle) {
  if (!artist) return [];
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(artist)}&country=jp&lang=ja_jp&media=music&entity=song&limit=8`;
    const data = await fetchItunesJsonp(url);
    const excludeNorm = normalizeText(excludeTitle);

    return (data.results || [])
      .filter((item) => item.trackName && normalizeText(item.trackName) !== excludeNorm)
      .slice(0, 4)
      .map((item, idx) => ({
        song: {
          id: `itunes-${item.trackId || idx}`,
          title: item.trackName,
          artist: item.artistName || artist,
          lyricist: `${item.artistName || artist} 関連`,
          composer: `${item.artistName || artist} 関連`,
          year: item.releaseDate ? Number(item.releaseDate.slice(0, 4)) : 2024,
          bpm: 120,
          genre: (item.primaryGenreName || genreLabel || "J-POP").toUpperCase(),
          mood: "iTunes 関連トラック",
          elements: inferElementsFromGenre((item.primaryGenreName || genreLabel || "J-POP").toUpperCase()),
          neonA: idx % 2 === 0 ? "#00D9FF" : "#7C3AED",
          neonB: idx % 2 === 0 ? "#FF2E93" : "#10F48B",
          artworkUrl: item.artworkUrl100 ? item.artworkUrl100.replace("100x100bb", "300x300bb") : "",
          previewUrl: item.previewUrl || "",
          sourceLabel: "iTunes API",
        },
        matchPercent: 88 - idx * 3,
        reasons: [
          { type: "creator", text: `同じアーティスト: ${item.artistName || artist}` },
          { type: "meta", text: `iTunes API リアルタイム取得` },
        ],
      }));
  } catch {
    return [];
  }
}

function mapTagsToElements(tags, genreUpper) {
  const mapped = new Set();
  const joined = tags.join(" ");

  if (joined.includes("city pop")) mapped.add("シティポップ");
  if (joined.includes("synth") || joined.includes("electronic")) mapped.add("シンセポップ");
  if (joined.includes("vocaloid")) mapped.add("ボカロ系譜");
  if (joined.includes("rock")) mapped.add("バンドサウンド");
  if (joined.includes("piano")) mapped.add("ピアノ主軸");
  if (joined.includes("funk") || joined.includes("disco")) mapped.add("ファンキーベース");
  if (joined.includes("r&b") || joined.includes("soul")) mapped.add("R&Bグルーヴ");
  if (joined.includes("hip hop") || joined.includes("rap")) mapped.add("ラップパート");
  if (joined.includes("ballad")) mapped.add("切ないメロディ");
  if (joined.includes("dance") || joined.includes("house")) mapped.add("4つ打ち");

  if (mapped.size < 2) {
    inferElementsFromGenre(genreUpper).forEach((el) => mapped.add(el));
  }
  return Array.from(mapped).slice(0, 5);
}

function inferElementsFromGenre(genreUpper) {
  if (genreUpper.includes("ROCK")) return ["バンドサウンド", "疾走感", "8ビート", "カッティングギター"];
  if (genreUpper.includes("HIP") || genreUpper.includes("RAP")) return ["ラップパート", "ミニマルビート", "反復フレーズ"];
  if (genreUpper.includes("ELECTRO") || genreUpper.includes("DANCE")) return ["シンセポップ", "4つ打ち", "転調"];
  if (genreUpper.includes("R&B") || genreUpper.includes("SOUL")) return ["R&Bグルーヴ", "ファルセット", "ベース主軸"];
  if (genreUpper.includes("ANIME")) return ["疾走感", "転調", "ピアノ主軸"];
  return ["ピアノ主軸", "4つ打ち", "切ないメロディ", "疾走感"];
}

function buildItunesCandidates(results, queryTitle = "") {
  if (!Array.isArray(results)) return [];
  const excludePattern =
    /(\bcover\b|カバー|歌ってみた|karaoke|カラオケ|off\s*vocal|instrumental|インスト|オルゴール|music\s*box|tribute|トリビュート|ピアノ|piano|acoustic|アコースティック|jazz|ジャズ|bossa|ボサノバ|lo-fi|lofi|\bbgm\b|吹奏楽|合唱|オムニバス|カバーズ)/i;
  const normalizedQuery = normalizeText(queryTitle).trim();
  const seen = new Set();
  const out = [];
  for (const item of results) {
    const title = item.trackName || "";
    const artist = item.artistName || "";
    if (!title) continue;
    const key = `${normalizeText(title)}|${normalizeText(artist)}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const text = `${title} ${item.collectionName || ""} ${artist}`;
    const isAlt = excludePattern.test(text);
    const exact = normalizedQuery && normalizeText(title) === normalizedQuery;
    out.push({ item, title, artist, isAlt, exact, year: item.releaseDate ? item.releaseDate.slice(0, 4) : "" });
  }
  out.sort((a, b) => {
    if (a.isAlt !== b.isAlt) return a.isAlt ? 1 : -1;
    if (a.exact !== b.exact) return a.exact ? -1 : 1;
    return (a.year || "9999").localeCompare(b.year || "9999");
  });
  return out.slice(0, 12);
}

function openDisambiguation(candidates, rawTitle) {
  if (!disambigOverlay || !disambigList) return;
  disambigSub.textContent = `「${rawTitle}」の候補が複数あります。アーティスト・年を確認して選択してください。`;
  disambigList.innerHTML = candidates
    .map((c, idx) => {
      const art = c.item.artworkUrl100 ? c.item.artworkUrl100.replace("100x100bb", "120x120bb") : "";
      const artHtml = art
        ? `<img class="disambig-art" src="${escapeHtml(art)}" alt="" loading="lazy" />`
        : `<span class="disambig-art disambig-art--placeholder">TAPE</span>`;
      const meta = [c.artist || "不明アーティスト", c.year, c.item.primaryGenreName].filter(Boolean).join(" · ");
      const badge = c.isAlt ? "別バージョン" : c.exact ? "タイトル一致" : "候補";
      return `
        <li>
          <button type="button" class="disambig-item" data-cand-idx="${idx}">
            ${artHtml}
            <span class="disambig-body">
              <span class="disambig-song-title">${escapeHtml(c.title)}</span>
              <span class="disambig-song-meta">${escapeHtml(meta)}</span>
            </span>
            <span class="disambig-badge">${escapeHtml(badge)}</span>
          </button>
        </li>`;
    })
    .join("");
  disambigOverlay.hidden = false;
  disambigOverlay._candidates = candidates;
  disambigOverlay._rawTitle = rawTitle;
}

function closeDisambiguation() {
  if (!disambigOverlay) return;
  disambigOverlay.hidden = true;
  disambigOverlay._candidates = null;
}

async function buildSongFromItunesHit(hit, resolvedTitleFallback, mbInfoOverride) {
  const resolvedTitle = hit?.trackName || resolvedTitleFallback;
  const resolvedArtist = hit?.artistName || "";
  const genreRaw = (hit?.primaryGenreName || "J-POP").toUpperCase();
  const mbInfo = mbInfoOverride || await fetchMusicBrainzInfo(resolvedTitle, resolvedArtist);
  const related = await fetchItunesRelatedTracks(resolvedArtist, genreRaw, resolvedTitle);
  const elements = mapTagsToElements(mbInfo?.tags || [], genreRaw);
  const sourceParts = [];
  if (hit) sourceParts.push("iTunes API");
  if (mbInfo?.status === "ok") sourceParts.push("MusicBrainz API");
  else if (mbInfo?.status === "rate_limited") sourceParts.push("MusicBrainz 制限中");
  else sourceParts.push("MusicBrainz 未登録");
  const song = {
    id: `custom-${hit?.trackId || `${normalizeText(resolvedTitle)}-${normalizeText(resolvedArtist)}`}`,
    title: resolvedTitle,
    artist: resolvedArtist || "Unknown Artist",
    lyricist: mbInfo?.lyricist || (resolvedArtist ? `${resolvedArtist} (推測)` : "情報なし"),
    composer: mbInfo?.composer || (resolvedArtist ? `${resolvedArtist} (推測)` : "情報なし"),
    year: hit?.releaseDate ? Number(hit.releaseDate.slice(0, 4)) : 2024,
    bpm: 120,
    genre: genreRaw.includes("ROCK") ? "J-ROCK" : genreRaw.includes("ANIME") ? "ANISONG" : genreRaw.includes("ELECTRONIC") ? "ELECTRO" : genreRaw.includes("HIP") ? "HIP-HOP" : "J-POP",
    mood: mbInfo?.status === "ok" ? "MusicBrainz 解析" : "サウンド類似解析",
    elements,
    neonA: "#00D9FF",
    neonB: "#FF2E93",
    artworkUrl: hit?.artworkUrl100 ? hit.artworkUrl100.replace("100x100bb", "300x300bb") : "",
    previewUrl: hit?.previewUrl || "",
    sourceLabel: sourceParts.join(" + "),
  };
  return { song, related };
}

/**
 * Resolve any song title: exact local DB match first, otherwise iTunes + MusicBrainz API
 */
async function analyzeCustomTitle(rawTitle) {
  const normalized = normalizeText(rawTitle).trim();
  if (!normalized) return;

  const exactMatches = SONG_DB.filter((s) => normalizeText(s.title) === normalized);
  if (exactMatches.length === 1) {
    state.externalRecommendations = [];
    setBaseSong(exactMatches[0]);
    return;
  }
  if (exactMatches.length > 1) {
    const localCands = exactMatches.map((s) => ({
      item: { trackName: s.title, artistName: s.artist, releaseDate: String(s.year || ""), primaryGenreName: s.genre, artworkUrl100: s.artworkUrl || "" },
      title: s.title, artist: s.artist, isAlt: false, exact: true, year: String(s.year || ""), localId: s.id,
    }));
    openDisambiguation(localCands, rawTitle);
    statusText.textContent = "READY";
    if (baseSourceEl) baseSourceEl.textContent = "候補を選択してください";
    return;
  }

  // local partial matches (title/artist) — disambiguate if multiple
  const localMatches = SONG_DB.filter(
    (s) => normalizeText(s.title).includes(normalized) || normalizeText(s.artist).includes(normalized)
  );
  if (localMatches.length > 1) {
    const localCands = localMatches.slice(0, 12).map((s) => ({
      item: { trackName: s.title, artistName: s.artist, releaseDate: String(s.year || ""), primaryGenreName: s.genre, artworkUrl100: s.artworkUrl || "" },
      title: s.title, artist: s.artist, isAlt: false, exact: normalizeText(s.title) === normalized,
      year: String(s.year || ""), localId: s.id,
    }));
    openDisambiguation(localCands, rawTitle);
    return;
  }
  if (localMatches.length === 1) {
    state.externalRecommendations = [];
    setBaseSong(localMatches[0]);
    return;
  }

  statusText.textContent = "ANALYZING";
  if (baseSourceEl) baseSourceEl.textContent = "API 照会中...";

  try {
    let data = null;
    let itunesError = "";
    try {
      const itunesUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(rawTitle)}&country=jp&lang=ja_jp&media=music&entity=song&limit=25`;
      data = await fetchItunesJsonp(itunesUrl);
    } catch (err) {
      itunesError = err.message || "iTunes 取得失敗";
    }

    const candidates = buildItunesCandidates(data?.results || [], rawTitle);
    if (candidates.length > 1) {
      // disambiguate when same title appears with different artists or multiple plausible hits
      openDisambiguation(candidates, rawTitle);
      statusText.textContent = "READY";
      if (baseSourceEl) baseSourceEl.textContent = "候補を選択してください";
      return;
    }

    const hit = candidates[0]?.item || pickOriginalItunesTrack(data?.results, rawTitle);
    const resolvedTitle = hit?.trackName || rawTitle;
    const resolvedArtist = hit?.artistName || "";

    // Check if resolved title matches our curated DB uniquely
    const resolvedMatches = SONG_DB.filter((s) => normalizeText(s.title) === normalizeText(resolvedTitle));
    if (resolvedMatches.length === 1) {
      state.externalRecommendations = [];
      setBaseSong(resolvedMatches[0]);
      return;
    }
    if (resolvedMatches.length > 1) {
      const localCands = resolvedMatches.map((s) => ({
        item: { trackName: s.title, artistName: s.artist, releaseDate: String(s.year || ""), primaryGenreName: s.genre, artworkUrl100: s.artworkUrl || "" },
        title: s.title, artist: s.artist, isAlt: false, exact: true, year: String(s.year || ""), localId: s.id,
      }));
      openDisambiguation(localCands, resolvedTitle);
      statusText.textContent = "READY";
      return;
    }

    const [mbInfo, related] = await Promise.all([
      fetchMusicBrainzInfo(resolvedTitle, resolvedArtist),
      fetchItunesRelatedTracks(resolvedArtist, (hit?.primaryGenreName || "J-POP").toUpperCase(), resolvedTitle),
    ]);

    if (!hit && mbInfo?.status !== "ok") {
      statusText.textContent = "NOT FOUND";
      if (baseSourceEl) baseSourceEl.textContent = itunesError ? `通信不可 (${itunesError})` : "該当曲が見つかりませんでした";
      return;
    }

    const { song } = await (async () => {
      // reuse fetched info by constructing directly
      const genreRaw = (hit?.primaryGenreName || "J-POP").toUpperCase();
      const elements = mapTagsToElements(mbInfo?.tags || [], genreRaw);
      const sourceParts = [];
      if (hit) sourceParts.push("iTunes API");
      if (mbInfo?.status === "ok") sourceParts.push("MusicBrainz API");
      else if (mbInfo?.status === "rate_limited") sourceParts.push("MusicBrainz 制限中");
      else sourceParts.push("MusicBrainz 未登録");
      return { song: {
        id: `custom-${hit?.trackId || Date.now()}`,
        title: resolvedTitle,
        artist: resolvedArtist || "Unknown Artist",
        lyricist: mbInfo?.lyricist || (resolvedArtist ? `${resolvedArtist} (推測)` : "情報なし"),
        composer: mbInfo?.composer || (resolvedArtist ? `${resolvedArtist} (推測)` : "情報なし"),
        year: hit?.releaseDate ? Number(hit.releaseDate.slice(0, 4)) : 2024,
        bpm: 120,
        genre: genreRaw.includes("ROCK") ? "J-ROCK" : genreRaw.includes("ANIME") ? "ANISONG" : genreRaw.includes("ELECTRONIC") ? "ELECTRO" : genreRaw.includes("HIP") ? "HIP-HOP" : "J-POP",
        mood: mbInfo?.status === "ok" ? "MusicBrainz 解析" : "サウンド類似解析",
        elements,
        neonA: "#00D9FF",
        neonB: "#FF2E93",
        artworkUrl: hit?.artworkUrl100 ? hit.artworkUrl100.replace("100x100bb", "300x300bb") : "",
        previewUrl: hit?.previewUrl || "",
        sourceLabel: sourceParts.join(" + "),
      }};
    })();

    state.externalRecommendations = related;
    setBaseSong(song, true);
  } catch (err) {
    const partial = SONG_DB.find((s) => normalizeText(s.title).includes(normalized) || normalizeText(s.artist).includes(normalized));
    if (partial) {
      state.externalRecommendations = [];
      setBaseSong({ ...partial, sourceLabel: `LOCAL (API通信不可: ${err.message})` });
      return;
    }
    statusText.textContent = "API ERROR";
    if (baseSourceEl) baseSourceEl.textContent = `通信エラー (${err.message || "CORS/オフライン"})`;
  }
}

function renderBaseSong() {
  const song = state.baseSong;
  applyTheme(song);

  baseTitle.textContent = song.title;
  baseArtist.textContent = song.artist;
  baseBpm.textContent = `${song.bpm} BPM // ${song.year}`;
  baseLyricist.textContent = song.lyricist;
  baseComposer.textContent = song.composer;
  baseMood.textContent = song.mood;
  if (baseSourceEl) {
    baseSourceEl.textContent = song.sourceLabel || "LOCAL CATALOG + iTunes";
  }

  baseElementsEl.innerHTML = song.elements
    .map((el) => `<span class="dna-tag">${escapeHtml(el)}</span>`)
    .join("");

  if (song.artworkUrl) {
    baseArtwork.src = song.artworkUrl;
    baseArtwork.alt = `${song.title} artwork`;
    baseArtwork.hidden = false;
  } else {
    baseArtwork.hidden = true;
    baseArtwork.removeAttribute("src");
  }

  cassetteBody.setAttribute("data-playing", String(state.isPlaying));
  playIcon.hidden = state.isPlaying;
  pauseIcon.hidden = !state.isPlaying;
  statusPill.classList.toggle("is-playing", state.isPlaying);
  statusText.textContent = state.isPlaying ? "PLAYING" : "READY";
}

function renderRecommendations() {
  const localRecs = computeRecommendations(state.baseSong, state.axis);
  const extRecs = state.axis === "element" ? [] : state.externalRecommendations;
  const recs = [...extRecs, ...localRecs].slice(0, 12);
  state.recommendations = recs;

  const axisLabel =
    state.axis === "creator"
      ? "作詞・作曲の共通点から提案"
      : state.axis === "element"
      ? "曲の要素・サウンド特性から提案"
      : "要素・作詞・作曲の共通点から提案";
  recommendSummaryEl.textContent = `「${state.baseSong.title}」の${axisLabel}`;
  resultsCountEl.textContent = `${recs.length} SONGS`;

  if (recs.length === 0) {
    recommendListEl.innerHTML = "";
    emptyStateEl.hidden = false;
    return;
  }

  emptyStateEl.hidden = true;
  recommendListEl.innerHTML = recs
    .map(({ song, matchPercent, reasons }) => {
      const reasonsHtml = reasons
        .slice(0, 4)
        .map((r) => {
          const cls =
            r.type === "creator"
              ? "reason-pill reason-pill--creator"
              : r.type === "element"
              ? "reason-pill reason-pill--element"
              : "reason-pill";
          return `<span class="${cls}">${escapeHtml(r.text)}</span>`;
        })
        .join("");

      return `
        <li
          class="rec-card"
          data-id="${escapeHtml(song.id)}"
          style="--card-neon-a: ${song.neonA}; --card-neon-b: ${song.neonB};"
          tabindex="0"
          role="button"
        >
          <div class="rec-top">
            <div class="mini-cassette" aria-hidden="true">
              <div class="mini-cassette-strip"></div>
              <div class="mini-cassette-reels">
                <span></span>
                <span></span>
              </div>
            </div>
            <div class="rec-info">
              <p class="rec-title">${escapeHtml(song.title)} — ${escapeHtml(song.artist)}</p>
              <p class="rec-credits">作詞: ${escapeHtml(song.lyricist)} / 作曲: ${escapeHtml(song.composer)}</p>
            </div>
            <span class="match-badge">MATCH ${matchPercent}%</span>
          </div>
          <div class="rec-reasons">${reasonsHtml}</div>
        </li>
      `;
    })
    .join("");
}

async function setBaseSong(song, skipEnrich = false) {
  audioPlayer.pause();
  state.isPlaying = false;
  tapeRibbonFill.style.width = "0%";
  state.baseSong = { ...song };

  quickChips.forEach((chip) => {
    chip.classList.toggle("is-active", chip.dataset.title === song.title);
  });

  renderBaseSong();
  renderRecommendations();

  if (!skipEnrich) {
    const info = await enrichWithItunesPreview(song);
    if (info && state.baseSong.id === song.id) {
      state.baseSong.artworkUrl = info.artworkUrl;
      state.baseSong.previewUrl = info.previewUrl;
      renderBaseSong();
    }
  }
}

function toggleBasePlayback() {
  const song = state.baseSong;
  if (!song.previewUrl) {
    statusText.textContent = "NO PREVIEW";
    return;
  }

  if (state.isPlaying) {
    audioPlayer.pause();
    state.isPlaying = false;
    renderBaseSong();
  } else {
    if (audioPlayer.src !== song.previewUrl) {
      audioPlayer.src = song.previewUrl;
    }
    audioPlayer
      .play()
      .then(() => {
        state.isPlaying = true;
        renderBaseSong();
      })
      .catch(() => {
        state.isPlaying = false;
        renderBaseSong();
      });
  }
}

audioPlayer.addEventListener("timeupdate", () => {
  if (!audioPlayer.duration) return;
  const pct = Math.min(100, (audioPlayer.currentTime / audioPlayer.duration) * 100);
  tapeRibbonFill.style.width = `${pct}%`;
});

audioPlayer.addEventListener("ended", () => {
  state.isPlaying = false;
  tapeRibbonFill.style.width = "0%";
  renderBaseSong();
});

// Autocomplete dropdown
function updateSuggestions() {
  const q = normalizeText(songInput.value).trim();
  clearInputBtn.hidden = songInput.value.length === 0;

  if (!q) {
    suggestDropdown.hidden = true;
    suggestDropdown.innerHTML = "";
    return;
  }

  const matches = SONG_DB.filter(
    (s) =>
      normalizeText(s.title).includes(q) ||
      normalizeText(s.artist).includes(q) ||
      normalizeText(s.composer).includes(q) ||
      normalizeText(s.lyricist).includes(q)
  ).slice(0, 8);

  if (matches.length === 0) {
    suggestDropdown.hidden = true;
    return;
  }

  suggestDropdown.hidden = false;
  suggestDropdown.innerHTML = matches
    .map(
      (s) => `
      <li class="suggest-item" data-id="${escapeHtml(s.id)}" role="option">
        <span class="suggest-title">${escapeHtml(s.title)}</span>
        <span class="suggest-meta">${escapeHtml(s.artist)} · 作曲 ${escapeHtml(s.composer)}</span>
      </li>
    `
    )
    .join("");
}

songInput.addEventListener("input", updateSuggestions);
songInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    suggestDropdown.hidden = true;
    analyzeCustomTitle(songInput.value);
  }
});

analyzeBtn.addEventListener("click", () => {
  suggestDropdown.hidden = true;
  analyzeCustomTitle(songInput.value);
});

clearInputBtn.addEventListener("click", () => {
  songInput.value = "";
  clearInputBtn.hidden = true;
  suggestDropdown.hidden = true;
  songInput.focus();
});

suggestDropdown.addEventListener("click", (e) => {
  const item = e.target.closest(".suggest-item");
  if (!item) return;
  const found = SONG_DB.find((s) => s.id === item.dataset.id);
  if (found) {
    songInput.value = found.title;
    clearInputBtn.hidden = false;
    suggestDropdown.hidden = true;
    // If multiple local songs share the same title, disambiguate
    const sameTitle = SONG_DB.filter((s) => normalizeText(s.title) === normalizeText(found.title));
    if (sameTitle.length > 1) {
      const localCands = sameTitle.map((s) => ({
        item: { trackName: s.title, artistName: s.artist, releaseDate: String(s.year || ""), primaryGenreName: s.genre, artworkUrl100: s.artworkUrl || "" },
        title: s.title, artist: s.artist, isAlt: false, exact: true, year: String(s.year || ""), localId: s.id,
      }));
      openDisambiguation(localCands, found.title);
      return;
    }
    setBaseSong(found);
  }
});

document.addEventListener("click", (e) => {
  if (!e.target.closest(".search-container")) {
    suggestDropdown.hidden = true;
  }
  if (disambigOverlay && !disambigOverlay.hidden && e.target === disambigOverlay) {
    closeDisambiguation();
  }
});

if (disambigClose) disambigClose.addEventListener("click", closeDisambiguation);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeDisambiguation();
});

if (disambigList) {
  disambigList.addEventListener("click", async (e) => {
    const btn = e.target.closest(".disambig-item");
    if (!btn || !disambigOverlay?._candidates) return;
    const cand = disambigOverlay._candidates[Number(btn.dataset.candIdx)];
    if (!cand) return;
    closeDisambiguation();
    // local catalog selection
    if (cand.localId) {
      const found = SONG_DB.find((s) => s.id === cand.localId);
      if (found) {
        songInput.value = found.title;
        clearInputBtn.hidden = false;
        state.externalRecommendations = [];
        setBaseSong(found);
      }
      return;
    }
    // iTunes selection: use selected hit's trackId as stable identity
    songInput.value = cand.title;
    clearInputBtn.hidden = false;
    statusText.textContent = "ANALYZING";
    if (baseSourceEl) baseSourceEl.textContent = "選択した曲を解析中...";
    try {
      const { song, related } = await buildSongFromItunesHit(cand.item, cand.title);
      // if it maps to local curated song, prefer curated
      const local = SONG_DB.find((s) => normalizeText(s.title) === normalizeText(song.title) && normalizeText(s.artist) === normalizeText(song.artist));
      if (local) {
        state.externalRecommendations = [];
        setBaseSong(local);
        return;
      }
      state.externalRecommendations = related;
      setBaseSong(song, true);
    } catch (err) {
      statusText.textContent = "API ERROR";
      if (baseSourceEl) baseSourceEl.textContent = `通信エラー (${err.message || "不明"})`;
    }
  });
}

quickChips.forEach((chip) => {
  chip.addEventListener("click", () => {
    const title = chip.dataset.title;
    const found = SONG_DB.find((s) => s.title === title);
    if (found) {
      songInput.value = found.title;
      clearInputBtn.hidden = false;
      setBaseSong(found);
    }
  });
});

axisButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    axisButtons.forEach((b) => {
      b.classList.remove("is-active");
      b.setAttribute("aria-selected", "false");
    });
    btn.classList.add("is-active");
    btn.setAttribute("aria-selected", "true");
    state.axis = btn.dataset.axis;
    renderRecommendations();
  });
});

recommendListEl.addEventListener("click", (e) => {
  const card = e.target.closest(".rec-card");
  if (!card) return;
  const foundLocal = SONG_DB.find((s) => s.id === card.dataset.id);
  if (foundLocal) {
    state.externalRecommendations = [];
    songInput.value = foundLocal.title;
    clearInputBtn.hidden = false;
    setBaseSong(foundLocal);
    return;
  }
  const foundExt = state.externalRecommendations.find((r) => r.song.id === card.dataset.id);
  if (foundExt) {
    songInput.value = foundExt.song.title;
    clearInputBtn.hidden = false;
    analyzeCustomTitle(`${foundExt.song.title} ${foundExt.song.artist}`);
  }
});

recommendListEl.addEventListener("keydown", (e) => {
  if (e.key !== "Enter" && e.key !== " ") return;
  const card = e.target.closest(".rec-card");
  if (!card) return;
  e.preventDefault();
  const found = SONG_DB.find((s) => s.id === card.dataset.id);
  if (found) {
    songInput.value = found.title;
    clearInputBtn.hidden = false;
    setBaseSong(found);
  }
});

playBaseBtn.addEventListener("click", toggleBasePlayback);

// Initialize with first song
if (SONG_DB.length > 0) {
  setBaseSong(SONG_DB[0]);
}
