import { createHash, randomInt } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type {
  NewAlbum,
  NewArtist,
  NewCategory,
  NewFeaturedItem,
  NewFeaturedSection,
  NewInventoryMovement,
  NewProduct,
  NewProductImage,
} from "./schema/index.ts";

// ---------------------------------------------------------------------------
// Tipos de entrada e saída
// ---------------------------------------------------------------------------

type ProductFormat = NewProduct["format"];
type ProductEdition = NewProduct["edition"];
type FeaturedSectionSlug = "home-releases" | "home-recommendations";

interface AlbumInputObject {
  url: string;
  price?: string;
  compareAtPrice?: string | null;
  format?: ProductFormat;
  edition?: ProductEdition;
  stockQuantity?: number;
  isImported?: boolean;
  genre?: string | null;
  description?: string | null;
  artistBio?: string | null;
  tags?: string[];
  staffPick?: boolean;
  featuredIn?: FeaturedSectionSlug[];
}

type AlbumInputEntry = string | AlbumInputObject;

interface SpotifyArtistData {
  spotifyId: string | null;
  name: string;
  imageUrl: string | null;
}

interface SpotifyAlbumData {
  spotifyId: string;
  spotifyUrl: string;
  title: string;
  releaseDate: string | null;
  coverUrl: string;
  artists: SpotifyArtistData[];
  genres: string[];
  source: "spotify-api" | "spotify-public";
}

interface SeedProductCategory {
  productId: string;
  categoryId: string;
}

interface SeedProductTag {
  productId: string;
  tag: string;
}

interface SeedCatalogProduct extends Omit<NewProduct, "createdAt"> {
  createdAt: string;
}

interface SeedCatalogSnapshot {
  meta: {
    generatedAt: string;
    inputPath: string;
    totalAlbums: number;
    sources: string[];
  };
  artists: NewArtist[];
  albums: NewAlbum[];
  products: SeedCatalogProduct[];
  productImages: NewProductImage[];
  categories: NewCategory[];
  productCategories: SeedProductCategory[];
  productTags: SeedProductTag[];
  inventoryMovements: NewInventoryMovement[];
  featuredSections: NewFeaturedSection[];
  featuredItems: NewFeaturedItem[];
}

// ---------------------------------------------------------------------------
// Constantes alinhadas ao seed.ts atual
// ---------------------------------------------------------------------------

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_INPUT_PATH = path.join(__dirname, "seed-spotify-albums.json");
const DEFAULT_OUTPUT_PATH = path.join(__dirname, "seed-catalog.json");

// Namespace UUID fixo para geração determinística (UUID v5)
const SPINOVA_UUID_NAMESPACE = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

const SECTION_ID = {
  home_releases: "b0d71e1b-7d6f-450b-ba82-2912fbee0263",
  home_recommendations: "44430e26-4b40-4955-822f-6a892f542f5c",
} as const;

const STAFF_PICKS_CATEGORY_ID = "f5baf670-8e89-4c92-aa42-4591dcaedc75";

const MIN_PRICE_BRL = 180;
const MAX_PRICE_BRL = 280;

const REQUEST_DELAY_MS = 200;

function generateRandomPrice(): string {
  const reais = randomInt(MIN_PRICE_BRL, MAX_PRICE_BRL + 1);
  return reais === MAX_PRICE_BRL ? `${reais}.00` : `${reais}.90`;
}

// ---------------------------------------------------------------------------
// Utilitários determinísticos
// ---------------------------------------------------------------------------

function uuidToBytes(uuid: string): Buffer {
  return Buffer.from(uuid.replace(/-/g, ""), "hex");
}

function uuidv5(name: string, namespace = SPINOVA_UUID_NAMESPACE): string {
  const hash = createHash("sha1")
    .update(uuidToBytes(namespace))
    .update(name, "utf8")
    .digest();

  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8]! & 0x3f) | 0x80; // variant RFC 4122

  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function hashToInt(input: string): number {
  const digest = createHash("sha256").update(input, "utf8").digest();
  return digest.readUInt32BE(0);
}

function slugify(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 240);
}

function skuPart(value: string, maxLen: number): string {
  return (
    value
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "")
      .slice(0, maxLen) || "ITEM"
  );
}

function buildUniqueSku(
  format: ProductFormat,
  artistName: string,
  albumTitle: string,
  edition: ProductEdition,
  spotifyAlbumId: string,
  usedSkus: Set<string>,
): string {
  const editionCode =
    edition === "deluxe" ? "DLX" : edition === "colored" ? "CLR" : "STD";
  const base = `${format.toUpperCase()}-${skuPart(artistName, 14)}-${skuPart(albumTitle, 18)}-${editionCode}`;
  let candidate = base.slice(0, 100);
  if (usedSkus.has(candidate)) {
    const suffix = spotifyAlbumId.slice(0, 6).toUpperCase();
    candidate = `${base.slice(0, 93)}-${suffix}`;
  }
  usedSkus.add(candidate);
  return candidate;
}

function normalizeReleaseDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}$/.test(trimmed)) return `${trimmed}-01`;
  if (/^\d{4}$/.test(trimmed)) return `${trimmed}-01-01`;
  return null;
}

function titleCaseGenre(genre: string): string {
  return genre
    .trim()
    .split(/\s+/)
    .map((word) => {
      if (word.toLowerCase() === "r&b") return "R&B";
      if (word.toLowerCase() === "mpb") return "MPB";
      if (word.toLowerCase() === "edm") return "EDM";
      if (word.toLowerCase() === "uk") return "UK";
      if (word.toLowerCase() === "hip-hop") return "Hip-Hop";
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 10)),
    )
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    );
}

function extractSpotifyAlbumId(input: string): string {
  const trimmed = input.trim();

  const uriMatch = /^spotify:album:([A-Za-z0-9]{22})$/.exec(trimmed);
  if (uriMatch) return uriMatch[1]!;

  try {
    const parsed = new URL(trimmed);
    const match = /\/album\/([A-Za-z0-9]{22})(?:\/|$)/.exec(parsed.pathname);
    if (match) return match[1]!;
  } catch {
    // Fallback para ID cru de 22 caracteres
    if (/^[A-Za-z0-9]{22}$/.test(trimmed)) {
      return trimmed;
    }
  }

  throw new Error(`Link ou ID de álbum do Spotify inválido: "${input}"`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url: string,
  init?: RequestInit,
  attempts = 3,
): Promise<Response> {
  let lastError: unknown;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const response = await fetch(url, init);
      if (response.status === 429 && attempt < attempts) {
        const retryAfterSeconds = Number(
          response.headers.get("retry-after") ?? "2",
        );
        const waitMs = Math.max(1_000, retryAfterSeconds * 1_000);
        console.warn(
          `[spotify] 429 rate limit em ${url}. Aguardando ${waitMs}ms...`,
        );
        await sleep(waitMs);
        continue;
      }
      if (response.status >= 500 && attempt < attempts) {
        await sleep(500 * attempt);
        continue;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        await sleep(500 * attempt);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Falha ao buscar ${url}`);
}

// ---------------------------------------------------------------------------
// Spotify Web API (quando SPOTIFY_CLIENT_ID e SPOTIFY_CLIENT_SECRET existem)
// ---------------------------------------------------------------------------

interface SpotifyApiImage {
  url: string;
  width: number | null;
  height: number | null;
}

interface SpotifyApiArtistResponse {
  id: string;
  name: string;
  images?: SpotifyApiImage[];
  genres?: string[];
}

interface SpotifyApiAlbumResponse {
  id: string;
  name: string;
  release_date?: string;
  images?: SpotifyApiImage[];
  genres?: string[];
  external_urls?: { spotify?: string };
  artists?: Array<{ id: string; name: string }>;
}

async function getSpotifyAccessToken(
  clientId: string,
  clientSecret: string,
): Promise<string> {
  const credentials = Buffer.from(`${clientId}:${clientSecret}`).toString(
    "base64",
  );
  const response = await fetchWithRetry(
    "https://accounts.spotify.com/api/token",
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${credentials}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    },
  );

  if (!response.ok) {
    throw new Error(
      `Falha ao autenticar na Spotify API (${response.status}): ${await response.text()}`,
    );
  }

  const body = (await response.json()) as { access_token?: string };
  if (!body.access_token) {
    throw new Error("Spotify API não retornou access_token.");
  }
  return body.access_token;
}

function pickBestImage(images?: SpotifyApiImage[]): string | null {
  if (!images || images.length === 0) return null;
  const sorted = [...images].sort((a, b) => (b.width ?? 0) - (a.width ?? 0));
  return sorted[0]?.url ?? null;
}

async function fetchAlbumViaSpotifyApi(
  albumId: string,
  accessToken: string,
  artistCache: Map<string, SpotifyApiArtistResponse>,
): Promise<SpotifyAlbumData> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  const albumRes = await fetchWithRetry(
    `https://api.spotify.com/v1/albums/${albumId}`,
    { headers },
  );

  if (!albumRes.ok) {
    throw new Error(
      `Spotify API retornou ${albumRes.status} para álbum ${albumId}`,
    );
  }

  const album = (await albumRes.json()) as SpotifyApiAlbumResponse;
  const coverUrl = pickBestImage(album.images);
  if (!coverUrl) {
    throw new Error(`Álbum ${albumId} ("${album.name}") sem imagem de capa.`);
  }

  const genres = new Set<string>(album.genres ?? []);
  const artistsData: SpotifyArtistData[] = [];

  for (const simpleArtist of album.artists ?? []) {
    let fullArtist = artistCache.get(simpleArtist.id);
    if (!fullArtist) {
      await sleep(REQUEST_DELAY_MS);
      const artistRes = await fetchWithRetry(
        `https://api.spotify.com/v1/artists/${simpleArtist.id}`,
        { headers },
      );
      if (artistRes.ok) {
        fullArtist = (await artistRes.json()) as SpotifyApiArtistResponse;
        artistCache.set(simpleArtist.id, fullArtist);
      }
    }

    for (const genre of fullArtist?.genres ?? []) {
      genres.add(genre);
    }

    artistsData.push({
      spotifyId: simpleArtist.id,
      name: fullArtist?.name ?? simpleArtist.name,
      imageUrl: pickBestImage(fullArtist?.images),
    });
  }

  if (artistsData.length === 0) {
    throw new Error(`Álbum ${albumId} ("${album.name}") sem artista.`);
  }

  return {
    spotifyId: album.id,
    spotifyUrl:
      album.external_urls?.spotify ??
      `https://open.spotify.com/album/${album.id}`,
    title: album.name,
    releaseDate: normalizeReleaseDate(album.release_date),
    coverUrl,
    artists: artistsData,
    genres: [...genres],
    source: "spotify-api",
  };
}

// ---------------------------------------------------------------------------
// Fallback público (sem credenciais: página pública + embed do Spotify)
// ---------------------------------------------------------------------------

function extractMetaContents(html: string, key: string): string[] {
  const results: string[] = [];
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];

  for (const tag of metaTags) {
    const attrPattern = /(property|name)\s*=\s*["']([^"']+)["']/i;
    const contentPattern = /content\s*=\s*["']([^"']*)["']/i;
    const attrMatch = attrPattern.exec(tag);
    if (!attrMatch || attrMatch[2]?.toLowerCase() !== key.toLowerCase()) {
      continue;
    }
    const contentMatch = contentPattern.exec(tag);
    if (contentMatch) {
      results.push(decodeHtmlEntities(contentMatch[1]!));
    }
  }

  return results;
}

interface SpotifyEmbedEntity {
  name?: string;
  title?: string;
  subtitle?: string;
  releaseDate?: { isoString?: string } | string | null;
  visualIdentity?: {
    image?: Array<{ url: string; maxWidth?: number; maxHeight?: number }>;
  };
}

async function fetchPublicArtist(
  artistId: string,
  cache: Map<string, SpotifyArtistData>,
): Promise<SpotifyArtistData | null> {
  const cached = cache.get(artistId);
  if (cached) return cached;

  await sleep(REQUEST_DELAY_MS);
  const res = await fetchWithRetry(
    `https://open.spotify.com/artist/${artistId}`,
    { headers: { "user-agent": "Mozilla/5.0" } },
  );

  if (!res.ok) return null;
  const html = await res.text();
  const name = extractMetaContents(html, "og:title")[0]?.trim();
  const imageUrl = extractMetaContents(html, "og:image")[0]?.trim() ?? null;

  if (!name) return null;
  const artist: SpotifyArtistData = {
    spotifyId: artistId,
    name,
    imageUrl,
  };
  cache.set(artistId, artist);
  return artist;
}

async function fetchAlbumViaSpotifyPublic(
  albumId: string,
  artistCache: Map<string, SpotifyArtistData>,
): Promise<SpotifyAlbumData> {
  const [embedRes, pageRes] = await Promise.all([
    fetchWithRetry(`https://open.spotify.com/embed/album/${albumId}`, {
      headers: { "user-agent": "Mozilla/5.0" },
    }),
    fetchWithRetry(`https://open.spotify.com/album/${albumId}`, {
      headers: { "user-agent": "Mozilla/5.0" },
    }),
  ]);

  if (!embedRes.ok && !pageRes.ok) {
    throw new Error(
      `Falha ao consultar página pública do Spotify para álbum ${albumId} (embed=${embedRes.status}, page=${pageRes.status})`,
    );
  }

  let embedEntity: SpotifyEmbedEntity | undefined;
  if (embedRes.ok) {
    const embedHtml = await embedRes.text();
    const nextDataMatch =
      /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(
        embedHtml,
      );
    if (nextDataMatch) {
      const parsed = JSON.parse(nextDataMatch[1]!) as {
        props?: {
          pageProps?: { state?: { data?: { entity?: SpotifyEmbedEntity } } };
        };
      };
      embedEntity = parsed.props?.pageProps?.state?.data?.entity;
    }
  }

  const pageHtml = pageRes.ok ? await pageRes.text() : "";

  const ogTitle = extractMetaContents(pageHtml, "og:title")[0] ?? "";
  const ogImage = extractMetaContents(pageHtml, "og:image")[0] ?? "";
  const releaseMeta =
    extractMetaContents(pageHtml, "music:release_date")[0] ?? null;
  const musicianUrls = extractMetaContents(pageHtml, "music:musician");

  const title =
    embedEntity?.name?.trim() ||
    embedEntity?.title?.trim() ||
    ogTitle
      .replace(/^Listen to\s+/i, "")
      .replace(/\s*-\s*Album by .*$/i, "")
      .replace(/\s*\|\s*Spotify$/i, "")
      .trim();

  if (!title) {
    throw new Error(
      `Não foi possível extrair o título do álbum ${albumId} na página pública do Spotify.`,
    );
  }

  const embedImages = [...(embedEntity?.visualIdentity?.image ?? [])].sort(
    (a, b) => (b.maxWidth ?? 0) - (a.maxWidth ?? 0),
  );
  const coverUrl = ogImage || embedImages[0]?.url || "";
  if (!coverUrl) {
    throw new Error(`Não foi possível extrair a capa do álbum ${albumId}.`);
  }

  const embedRelease =
    typeof embedEntity?.releaseDate === "string"
      ? embedEntity.releaseDate
      : embedEntity?.releaseDate?.isoString;
  const releaseDate = normalizeReleaseDate(releaseMeta ?? embedRelease);

  const artistIds = musicianUrls
    .map((url) => /\/artist\/([A-Za-z0-9]{22})/.exec(url)?.[1])
    .filter((id): id is string => Boolean(id));

  const artistsData: SpotifyArtistData[] = [];
  for (const artistId of new Set(artistIds)) {
    const artist = await fetchPublicArtist(artistId, artistCache);
    if (artist) artistsData.push(artist);
  }

  if (artistsData.length === 0) {
    const fallbackArtistName =
      embedEntity?.subtitle?.trim() ||
      /Album by\s+(.+?)\s*\|/i.exec(ogTitle)?.[1]?.trim();

    if (!fallbackArtistName) {
      throw new Error(
        `Não foi possível extrair o artista do álbum ${albumId} ("${title}").`,
      );
    }

    artistsData.push({
      spotifyId: null,
      name: fallbackArtistName,
      imageUrl: null,
    });
  }

  return {
    spotifyId: albumId,
    spotifyUrl: `https://open.spotify.com/album/${albumId}`,
    title,
    releaseDate,
    coverUrl,
    artists: artistsData,
    genres: [],
    source: "spotify-public",
  };
}

// ---------------------------------------------------------------------------
// Leitura da entrada (CLI args, .json ou .txt)
// ---------------------------------------------------------------------------

interface CliOptions {
  inputPath: string;
  outputPath: string;
  inlineUrls: string[];
}

function parseCliArgs(argv: string[]): CliOptions {
  let inputPath = DEFAULT_INPUT_PATH;
  let outputPath = DEFAULT_OUTPUT_PATH;
  const inlineUrls: string[] = [];

  for (const arg of argv) {
    if (arg.startsWith("--input=")) {
      inputPath = path.resolve(process.cwd(), arg.slice("--input=".length));
    } else if (arg.startsWith("--output=")) {
      outputPath = path.resolve(process.cwd(), arg.slice("--output=".length));
    } else if (arg.startsWith("--")) {
      throw new Error(`Flag desconhecida: ${arg}`);
    } else {
      inlineUrls.push(arg);
    }
  }

  return { inputPath, outputPath, inlineUrls };
}

async function loadEntries(options: CliOptions): Promise<AlbumInputObject[]> {
  if (options.inlineUrls.length > 0) {
    return options.inlineUrls.map((url) => ({ url }));
  }

  const raw = await readFile(options.inputPath, "utf8");
  const trimmed = raw.trim();

  if (options.inputPath.endsWith(".json") || trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed) as AlbumInputEntry[];
    if (!Array.isArray(parsed)) {
      throw new Error(
        `O arquivo ${options.inputPath} precisa conter um array JSON de URLs ou objetos.`,
      );
    }
    return parsed.map((entry) =>
      typeof entry === "string" ? { url: entry } : entry,
    );
  }

  return trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((url) => ({ url }));
}

// ---------------------------------------------------------------------------
// Construção do snapshot seed-catalog.json
// ---------------------------------------------------------------------------

function buildSnapshot(
  resolved: Array<{ input: AlbumInputObject; spotify: SpotifyAlbumData }>,
  inputPath: string,
): SeedCatalogSnapshot {
  const artistByKey = new Map<string, NewArtist>();
  const usedArtistSlugs = new Set<string>();
  const categoryBySlug = new Map<string, NewCategory>();
  const usedSkus = new Set<string>();

  const seedAlbums: NewAlbum[] = [];
  const seedProducts: SeedCatalogProduct[] = [];
  const seedProductImages: NewProductImage[] = [];
  const seedProductCategories: SeedProductCategory[] = [];
  const seedProductTags: SeedProductTag[] = [];
  const seedInventoryMovements: NewInventoryMovement[] = [];

  const ensureCategory = (
    name: string,
    type: NewCategory["type"],
    fixedId?: string,
  ): NewCategory => {
    const slug = slugify(name);
    const existing = categoryBySlug.get(slug);
    if (existing) return existing;

    const category: NewCategory = {
      id: fixedId ?? uuidv5(`category:${slug}`),
      name,
      slug,
      type,
    };
    categoryBySlug.set(slug, category);
    return category;
  };

  const baseCreatedAtMs = Date.parse("2026-09-01T18:00:00.000Z");

  const entriesForFeatured: Array<{
    productId: string;
    releaseDate: string | null;
    explicitSections?: FeaturedSectionSlug[];
  }> = [];

  resolved.forEach(({ input, spotify }, index) => {
    const primaryArtists = spotify.artists;
    const isCollaborative = primaryArtists.length > 1;

    const artistKey = isCollaborative
      ? primaryArtists
          .map((a) => a.spotifyId ?? slugify(a.name))
          .sort()
          .join("+")
      : (primaryArtists[0]!.spotifyId ?? slugify(primaryArtists[0]!.name));

    const artistName = primaryArtists.map((a) => a.name).join(" & ");

    let artist = artistByKey.get(artistKey);
    if (!artist) {
      let artistSlug = slugify(artistName) || `artist-${index + 1}`;
      if (usedArtistSlugs.has(artistSlug)) {
        artistSlug = `${artistSlug}-${artistKey.slice(0, 6).toLowerCase()}`;
      }
      usedArtistSlugs.add(artistSlug);

      artist = {
        id: uuidv5(`artist:${artistKey}`),
        name: artistName,
        slug: artistSlug,
        imageUrl: primaryArtists[0]!.imageUrl,
        bio: input.artistBio ?? null,
      };
      artistByKey.set(artistKey, artist);
    }

    const rawGenre = input.genre ?? spotify.genres[0] ?? null;
    const genre = rawGenre ? titleCaseGenre(rawGenre) : null;

    const albumId = uuidv5(`album:${spotify.spotifyId}`);
    seedAlbums.push({
      id: albumId,
      title: spotify.title,
      artistId: artist.id!,
      releaseDate: spotify.releaseDate,
      genre,
      description: input.description ?? null,
    });

    const format: ProductFormat = input.format ?? "vinyl";
    const edition: ProductEdition = input.edition ?? "standard";
    const hash = hashToInt(spotify.spotifyId);

    const price = input.price ?? generateRandomPrice();
    const compareAtPrice =
      input.compareAtPrice !== undefined ? input.compareAtPrice : null;

    if (
      compareAtPrice !== null &&
      Number.parseFloat(compareAtPrice) <= Number.parseFloat(price)
    ) {
      throw new Error(
        `compareAtPrice (${compareAtPrice}) precisa ser maior que price (${price}) em "${spotify.title}".`,
      );
    }

    const stockQuantity = input.stockQuantity ?? 4 + (hash % 9);
    const isImported = input.isImported ?? true;
    const productId = uuidv5(
      `product:${spotify.spotifyId}:${format}:${edition}`,
    );
    const sku = buildUniqueSku(
      format,
      artistName,
      spotify.title,
      edition,
      spotify.spotifyId,
      usedSkus,
    );

    seedProducts.push({
      id: productId,
      albumId,
      sku,
      format,
      edition,
      price,
      compareAtPrice,
      stockQuantity,
      isImported,
      createdAt: new Date(baseCreatedAtMs - index * 3_600_000).toISOString(),
    });

    seedProductImages.push({
      id: uuidv5(`image:${productId}:0`),
      productId,
      url: spotify.coverUrl,
      position: 0,
      altText: `${spotify.title} by ${artistName} — album cover`,
    });

    const assignedCategoryIds = new Set<string>();
    if (genre) {
      const genreCategory = ensureCategory(genre, "genre");
      assignedCategoryIds.add(genreCategory.id!);
    }
    if (input.staffPick) {
      const staffPicks = ensureCategory(
        "Staff Picks",
        "curated",
        STAFF_PICKS_CATEGORY_ID,
      );
      assignedCategoryIds.add(staffPicks.id!);
    }
    for (const categoryId of assignedCategoryIds) {
      seedProductCategories.push({ productId, categoryId });
    }

    const tags = new Set<string>();
    for (const tag of input.tags ?? []) {
      const cleaned = tag.trim();
      if (cleaned.length > 0) tags.add(cleaned);
    }
    if (tags.size === 0 && genre) {
      tags.add(genre.toLowerCase());
    }
    if (edition === "colored") tags.add("colored vinyl");
    if (edition === "deluxe") tags.add("deluxe edition");
    if (compareAtPrice !== null) tags.add("on sale");
    if (stockQuantity === 0) tags.add("out of stock");

    for (const tag of tags) {
      seedProductTags.push({ productId, tag });
    }

    if (stockQuantity > 0) {
      seedInventoryMovements.push({
        id: uuidv5(`inventory:initial:${productId}`),
        productId,
        type: "inbound",
        quantity: stockQuantity,
        reason: "Initial seed stock",
      });
    }

    entriesForFeatured.push({
      productId,
      releaseDate: spotify.releaseDate,
      explicitSections: input.featuredIn,
    });
  });

  const featuredSections: NewFeaturedSection[] = [
    {
      id: SECTION_ID.home_releases,
      slug: "home-releases",
      title: "Lançamentos",
      type: "carousel",
      position: 0,
    },
    {
      id: SECTION_ID.home_recommendations,
      slug: "home-recommendations",
      title: "Recomendações",
      type: "carousel",
      position: 1,
    },
  ];

  const explicitReleases = entriesForFeatured
    .filter((entry) => entry.explicitSections?.includes("home-releases"))
    .map((entry) => entry.productId);

  const releaseProductIds =
    explicitReleases.length > 0
      ? explicitReleases
      : [...entriesForFeatured]
          .sort((a, b) =>
            (b.releaseDate ?? "0000-00-00").localeCompare(
              a.releaseDate ?? "0000-00-00",
            ),
          )
          .slice(0, Math.min(5, entriesForFeatured.length))
          .map((entry) => entry.productId);

  const explicitRecommendations = entriesForFeatured
    .filter((entry) => entry.explicitSections?.includes("home-recommendations"))
    .map((entry) => entry.productId);

  const releaseSet = new Set(releaseProductIds);
  const nonReleaseIds = entriesForFeatured
    .map((entry) => entry.productId)
    .filter((id) => !releaseSet.has(id));

  const recommendationProductIds =
    explicitRecommendations.length > 0
      ? explicitRecommendations
      : (nonReleaseIds.length > 0
          ? nonReleaseIds
          : entriesForFeatured.map((entry) => entry.productId)
        ).slice(0, 8);

  const featuredItems: NewFeaturedItem[] = [
    ...releaseProductIds.map((productId, position) => ({
      id: uuidv5(`featured:${SECTION_ID.home_releases}:${productId}`),
      sectionId: SECTION_ID.home_releases,
      productId,
      position,
    })),
    ...recommendationProductIds.map((productId, position) => ({
      id: uuidv5(`featured:${SECTION_ID.home_recommendations}:${productId}`),
      sectionId: SECTION_ID.home_recommendations,
      productId,
      position,
    })),
  ];

  const sources = [...new Set(resolved.map((item) => item.spotify.source))];

  return {
    meta: {
      generatedAt: new Date().toISOString(),
      inputPath: path.relative(process.cwd(), inputPath) || inputPath,
      totalAlbums: seedAlbums.length,
      sources,
    },
    artists: [...artistByKey.values()],
    albums: seedAlbums,
    products: seedProducts,
    productImages: seedProductImages,
    categories: [...categoryBySlug.values()],
    productCategories: seedProductCategories,
    productTags: seedProductTags,
    inventoryMovements: seedInventoryMovements,
    featuredSections,
    featuredItems,
  };
}

// ---------------------------------------------------------------------------
// Execução principal
// ---------------------------------------------------------------------------

async function main() {
  const options = parseCliArgs(process.argv.slice(2));
  const rawEntries = await loadEntries(options);

  if (rawEntries.length === 0) {
    throw new Error(
      `Nenhum link do Spotify encontrado em ${options.inputPath}.`,
    );
  }

  // Deduplica por Spotify Album ID preservando a ordem
  const uniqueEntries: Array<{ albumId: string; input: AlbumInputObject }> = [];
  const seenIds = new Set<string>();

  for (const entry of rawEntries) {
    const albumId = extractSpotifyAlbumId(entry.url);
    if (seenIds.has(albumId)) {
      console.warn(`[seed:generate] Álbum duplicado ignorado: ${albumId}`);
      continue;
    }
    seenIds.add(albumId);
    uniqueEntries.push({ albumId, input: entry });
  }

  const clientId = process.env.SPOTIFY_CLIENT_ID?.trim();
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET?.trim();
  let accessToken: string | null = null;

  if (clientId && clientSecret) {
    try {
      accessToken = await getSpotifyAccessToken(clientId, clientSecret);
      console.info(
        "[seed:generate] Usando Spotify Web API oficial (Client Credentials).",
      );
    } catch (error) {
      console.warn(
        "[seed:generate] Falha ao autenticar na Spotify API; usando fallback público:",
        error instanceof Error ? error.message : error,
      );
    }
  } else {
    console.info(
      "[seed:generate] SPOTIFY_CLIENT_ID/SECRET não configurados; usando metadados públicos do Spotify.",
    );
  }

  const apiArtistCache = new Map<string, SpotifyApiArtistResponse>();
  const publicArtistCache = new Map<string, SpotifyArtistData>();

  const resolved: Array<{ input: AlbumInputObject; spotify: SpotifyAlbumData }> =
    [];

  for (let i = 0; i < uniqueEntries.length; i++) {
    const { albumId, input } = uniqueEntries[i]!;
    if (i > 0) await sleep(REQUEST_DELAY_MS);

    let spotify: SpotifyAlbumData;
    if (accessToken) {
      try {
        spotify = await fetchAlbumViaSpotifyApi(
          albumId,
          accessToken,
          apiArtistCache,
        );
      } catch (error) {
        console.warn(
          `[seed:generate] Erro na API para ${albumId}, tentando fallback público:`,
          error instanceof Error ? error.message : error,
        );
        spotify = await fetchAlbumViaSpotifyPublic(albumId, publicArtistCache);
      }
    } else {
      spotify = await fetchAlbumViaSpotifyPublic(albumId, publicArtistCache);
    }

    console.info(
      `[seed:generate] (${i + 1}/${uniqueEntries.length}) ${spotify.artists.map((a) => a.name).join(" & ")} — ${spotify.title} (${spotify.releaseDate ?? "sem data"}) [${spotify.source}]`,
    );
    resolved.push({ input, spotify });
  }

  const snapshot = buildSnapshot(resolved, options.inputPath);
  await writeFile(
    options.outputPath,
    `${JSON.stringify(snapshot, null, 2)}\n`,
    "utf8",
  );

  console.info(
    `[seed:generate] Snapshot salvo em ${options.outputPath}: ${snapshot.artists.length} artista(s), ${snapshot.albums.length} álbum(ns), ${snapshot.products.length} produto(s).`,
  );
}

try {
  await main();
} catch (error) {
  console.error("[seed:generate] Erro:", error);
  process.exitCode = 1;
}
