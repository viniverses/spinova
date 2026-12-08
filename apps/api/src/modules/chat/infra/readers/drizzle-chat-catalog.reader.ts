import {
  KNOWLEDGE_EMBEDDING_DIMENSIONS,
  albums,
  artists,
  categories,
  db,
  featuredItems,
  knowledgeChunks,
  productCategories,
  productImages,
  productTags,
  products,
} from "@spinova/database";
import {
  and,
  asc,
  cosineDistance,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  lt,
  lte,
  notInArray,
  or,
  sql,
  type SQL,
} from "@spinova/database/query";

import { RepositoryError } from "../../../../database/errors/repository.ts";
import {
  mapProductCatalogItem,
  primaryImageJoinCondition,
  productCatalogSelection,
} from "../../../../database/read-models/product-catalog.read-model.ts";
import type {
  CatalogSearchResult,
  ChatCatalogPort,
  FindByFiltersInput,
  FindRecommendationsInput,
  VectorCatalogSearchInput,
} from "../../application/chat.ports.ts";
import type {
  CatalogStructuredFilter,
  ChatRecommendedProduct,
} from "../../domain/chat.types.ts";

const DEFAULT_MIN_VECTOR_SIMILARITY = 0.55;
const VECTOR_CANDIDATE_POOL = 24;
const VECTOR_FILTERED_CANDIDATE_POOL = 48;
const MAX_PRICE_TIE_CAP = 6;
const MAX_SEARCH_TOKENS = 6;

const ACCENTED_CHARS = "áàâãäéèêëíìîïóòôõöúùûüçñ";
const PLAIN_CHARS = "aaaaaeeeeiiiiooooouuuucn";

const CATALOG_STOP_WORDS = new Set([
  "vinil",
  "vinis",
  "disco",
  "discos",
  "lp",
  "lps",
  "cd",
  "cds",
  "cassete",
  "cassetes",
  "album",
  "albuns",
  "musica",
  "musicas",
  "loja",
  "spinova",
  "de",
  "da",
  "do",
  "das",
  "dos",
  "em",
  "para",
  "com",
  "um",
  "uma",
  "uns",
  "umas",
  "os",
  "as",
  "o",
  "a",
  "e",
]);

const inStockRank = sql`CASE WHEN ${products.stockQuantity} > 0 THEN 1 ELSE 0 END`;

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, "\\$&");

export const foldAccents = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

export const extractCatalogSearchTokens = (query: string): string[] => {
  const folded = foldAccents(query).trim();
  if (!folded) return [];

  const rawTokens = folded
    .split(/[^a-z0-9&+]+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  if (rawTokens.length === 0) return [];

  const meaningful = rawTokens.filter(
    (token) =>
      !CATALOG_STOP_WORDS.has(token) &&
      (token.length >= 2 || /\d/.test(token)),
  );
  const selected = meaningful.length > 0 ? meaningful : rawTokens;

  return [...new Set(selected)].slice(0, MAX_SEARCH_TOKENS);
};

const foldColumnSql = (column: unknown): SQL =>
  sql`translate(lower(coalesce(${column}, '')), ${ACCENTED_CHARS}, ${PLAIN_CHARS})`;

const isPriceSort = (sortBy: CatalogStructuredFilter["sortBy"]): boolean =>
  sortBy === "price_asc" || sortBy === "price_desc";

export const applyPriceTiesAndSlice = (
  productsList: ChatRecommendedProduct[],
  limit: number,
  totalMatching: number,
  sortBy?: CatalogStructuredFilter["sortBy"],
  maxTieCap = MAX_PRICE_TIE_CAP,
): CatalogSearchResult => {
  if (productsList.length === 0 || limit <= 0) {
    return { products: [], totalMatching, hasMore: totalMatching > 0 };
  }

  let endIndex = Math.min(limit, productsList.length);
  let includedPriceTies = false;

  if (isPriceSort(sortBy)) {
    const extremePrice = Number(productsList[0]!.price);
    let extremeTieCount = 1;

    for (let i = 1; i < productsList.length; i += 1) {
      if (Number(productsList[i]!.price) === extremePrice) {
        extremeTieCount += 1;
      } else {
        break;
      }
    }

    if (extremeTieCount > 1) {
      includedPriceTies = true;
      const expandedEnd = Math.min(
        extremeTieCount,
        Math.max(limit, maxTieCap),
        productsList.length,
      );
      if (expandedEnd > endIndex) {
        endIndex = expandedEnd;
      }
    }
  }

  const sliced = productsList.slice(0, endIndex);
  const safeTotal = Math.max(totalMatching, sliced.length);

  return {
    products: sliced,
    totalMatching: safeTotal,
    hasMore: safeTotal > sliced.length,
    ...(includedPriceTies ? { includedPriceTies: true } : {}),
  };
};

export const buildFilterConditions = (
  filter: CatalogStructuredFilter | null | undefined,
  excludeProductIds: string[] = [],
): SQL[] => {
  const conditions: SQL[] = [];

  if (filter?.inStockOnly) conditions.push(gt(products.stockQuantity, 0));
  if (excludeProductIds.length > 0) {
    conditions.push(notInArray(products.id, excludeProductIds));
  }
  if (filter?.onSale) {
    conditions.push(
      isNotNull(products.compareAtPrice),
      gt(products.compareAtPrice, products.price),
    );
  }
  if (filter?.edition) conditions.push(eq(products.edition, filter.edition));
  if (filter?.format) conditions.push(eq(products.format, filter.format));
  if (filter?.isImported !== undefined) {
    conditions.push(eq(products.isImported, filter.isImported));
  }
  if (filter?.maxPrice !== undefined) {
    conditions.push(lte(products.price, filter.maxPrice.toFixed(2)));
  }
  if (filter?.minPrice !== undefined) {
    conditions.push(gte(products.price, filter.minPrice.toFixed(2)));
  }

  return conditions;
};

export const buildFilterOrderClauses = (
  sortBy: CatalogStructuredFilter["sortBy"],
): SQL[] => {
  switch (sortBy) {
    case "price_asc":
      return [asc(products.price), desc(inStockRank), desc(products.createdAt)];
    case "price_desc":
      return [
        desc(products.price),
        desc(inStockRank),
        desc(products.createdAt),
      ];
    case "release_desc":
      return [
        sql`${albums.releaseDate} DESC NULLS LAST`,
        desc(inStockRank),
        desc(products.createdAt),
      ];
    default:
      return [desc(inStockRank), desc(products.createdAt)];
  }
};

const buildTokenMatchCondition = (foldedTerm: string): SQL => {
  const pattern = `%${escapeLike(foldedTerm)}%`;
  const foldedTitle = foldColumnSql(albums.title);
  const foldedArtist = foldColumnSql(artists.name);
  const foldedGenre = foldColumnSql(albums.genre);
  const foldedDescription = foldColumnSql(albums.description);
  const foldedTag = foldColumnSql(productTags.tag);
  const foldedCategory = foldColumnSql(categories.name);

  const checks: SQL[] = [
    sql`${foldedTitle} LIKE ${pattern} ESCAPE '\\'`,
    sql`${foldedArtist} LIKE ${pattern} ESCAPE '\\'`,
    sql`${foldedGenre} LIKE ${pattern} ESCAPE '\\'`,
    sql`${foldedDescription} LIKE ${pattern} ESCAPE '\\'`,
    sql`EXISTS (SELECT 1 FROM ${productTags} WHERE ${productTags.productId} = ${products.id} AND ${foldedTag} LIKE ${pattern} ESCAPE '\\')`,
    sql`EXISTS (SELECT 1 FROM ${productCategories} INNER JOIN ${categories} ON ${categories.id} = ${productCategories.categoryId} WHERE ${productCategories.productId} = ${products.id} AND ${foldedCategory} LIKE ${pattern} ESCAPE '\\')`,
  ];

  if (foldedTerm.length >= 4) {
    checks.push(
      sql`${foldedTitle} %> ${foldedTerm}`,
      sql`${foldedArtist} %> ${foldedTerm}`,
    );
  }

  return or(...checks)!;
};

export const buildTextMatchCondition = (query: string): SQL => {
  const clean = query.trim();
  const foldedClean = foldAccents(clean);
  const tokens = extractCatalogSearchTokens(clean);
  const foldedCombined = sql`${foldColumnSql(artists.name)} || ' ' || ${foldColumnSql(albums.title)}`;

  const branches: SQL[] = [buildTokenMatchCondition(foldedClean)];

  if (foldedClean.length >= 4) {
    branches.push(sql`${foldedCombined} %> ${foldedClean}`);
  }

  if (
    tokens.length > 0 &&
    (tokens.length > 1 || tokens[0] !== foldedClean)
  ) {
    branches.push(and(...tokens.map(buildTokenMatchCondition))!);
  }

  return or(...branches)!;
};

const baseSelection = {
  ...productCatalogSelection,
  description: albums.description,
};

const countedSelection = {
  ...baseSelection,
  totalCount: sql<number>`count(*) over()::int`,
};

const selectCatalogProducts = () =>
  db
    .select(baseSelection)
    .from(products)
    .innerJoin(albums, eq(products.albumId, albums.id))
    .innerJoin(artists, eq(albums.artistId, artists.id))
    .leftJoin(productImages, primaryImageJoinCondition);

const selectCountedCatalogProducts = () =>
  db
    .select(countedSelection)
    .from(products)
    .innerJoin(albums, eq(products.albumId, albums.id))
    .innerJoin(artists, eq(albums.artistId, artists.id))
    .leftJoin(productImages, primaryImageJoinCondition);

const mapRow = (
  row: Parameters<typeof mapProductCatalogItem>[0] & {
    description: string | null;
  },
): ChatRecommendedProduct => ({
  ...mapProductCatalogItem(row),
  description: row.description,
});

export class DrizzleChatCatalogReader implements ChatCatalogPort {
  constructor(
    private readonly expectedEmbeddingDimensions = KNOWLEDGE_EMBEDDING_DIMENSIONS,
  ) {}

  async findByIds(productIds: string[]): Promise<ChatRecommendedProduct[]> {
    if (productIds.length === 0) return [];
    try {
      const rows = await selectCatalogProducts().where(
        inArray(products.id, productIds),
      );
      const byId = new Map(rows.map((row) => [row.id, mapRow(row)]));
      return productIds
        .map((id) => byId.get(id))
        .filter((item): item is ChatRecommendedProduct => item !== undefined);
    } catch (error) {
      throw new RepositoryError("findByIds", "products", error);
    }
  }

  async findByTextMatch(
    query: string,
    limit: number,
    filter?: CatalogStructuredFilter | null,
    excludeProductIds: string[] = [],
  ): Promise<CatalogSearchResult> {
    const clean = query.trim();
    if (!clean || limit <= 0) {
      return { products: [], totalMatching: 0, hasMore: false };
    }

    try {
      const foldedClean = foldAccents(clean);
      const tokens = extractCatalogSearchTokens(clean);
      const foldedTitle = foldColumnSql(albums.title);
      const foldedArtist = foldColumnSql(artists.name);
      const foldedCombined = sql`${foldedArtist} || ' ' || ${foldedTitle}`;

      const exactPattern = `%${escapeLike(foldedClean)}%`;
      const primaryTokenPattern =
        tokens.length > 0 ? `%${escapeLike(tokens[0]!)}%` : exactPattern;
      const directMatchRank = sql`CASE WHEN ${foldedTitle} LIKE ${exactPattern} ESCAPE '\\' OR ${foldedArtist} LIKE ${exactPattern} ESCAPE '\\' THEN 2 WHEN ${foldedCombined} LIKE ${primaryTokenPattern} ESCAPE '\\' THEN 1 ELSE 0 END`;
      const similarity = sql`GREATEST(word_similarity(${foldedClean}, ${foldedTitle}), word_similarity(${foldedClean}, ${foldedArtist}), word_similarity(${foldedClean}, ${foldedCombined}))`;

      const hasExplicitSort =
        filter?.sortBy === "price_asc" ||
        filter?.sortBy === "price_desc" ||
        filter?.sortBy === "release_desc";
      const fetchLimit = isPriceSort(filter?.sortBy)
        ? Math.max(limit, MAX_PRICE_TIE_CAP) + 1
        : limit;

      const rows = await selectCountedCatalogProducts()
        .where(
          and(
            buildTextMatchCondition(clean),
            ...buildFilterConditions(filter, excludeProductIds),
          ),
        )
        .orderBy(
          ...(hasExplicitSort
            ? buildFilterOrderClauses(filter?.sortBy)
            : [
                desc(directMatchRank),
                desc(similarity),
                desc(inStockRank),
                desc(products.createdAt),
              ]),
        )
        .limit(fetchLimit);

      const totalMatching = Number(rows[0]?.totalCount ?? 0);
      return applyPriceTiesAndSlice(
        rows.map(mapRow),
        limit,
        totalMatching,
        filter?.sortBy,
      );
    } catch (error) {
      throw new RepositoryError("findByTextMatch", "products", error);
    }
  }

  async findByFilters(input: FindByFiltersInput): Promise<CatalogSearchResult> {
    if (input.limit <= 0) {
      return { products: [], totalMatching: 0, hasMore: false };
    }

    try {
      const conditions = buildFilterConditions(
        input.filter,
        input.excludeProductIds,
      );
      const base = selectCountedCatalogProducts();
      const filtered =
        conditions.length > 0 ? base.where(and(...conditions)) : base;
      const fetchLimit = isPriceSort(input.filter.sortBy)
        ? Math.max(input.limit, MAX_PRICE_TIE_CAP) + 1
        : input.limit;

      const rows = await filtered
        .orderBy(...buildFilterOrderClauses(input.filter.sortBy))
        .limit(fetchLimit);

      const totalMatching = Number(rows[0]?.totalCount ?? 0);
      return applyPriceTiesAndSlice(
        rows.map(mapRow),
        input.limit,
        totalMatching,
        input.filter.sortBy,
      );
    } catch (error) {
      throw new RepositoryError("findByFilters", "products", error);
    }
  }

  async searchByVector(
    input: VectorCatalogSearchInput,
  ): Promise<ChatRecommendedProduct[]> {
    const {
      queryEmbedding,
      filter = null,
      excludeProductIds = [],
      minVectorSimilarity = DEFAULT_MIN_VECTOR_SIMILARITY,
      limit,
    } = input;

    if (limit <= 0 || queryEmbedding.length === 0) return [];
    if (queryEmbedding.length !== this.expectedEmbeddingDimensions) {
      console.warn(
        `[chat] Embedding dimension mismatch in catalog vector search: expected ${this.expectedEmbeddingDimensions}, received ${queryEmbedding.length}. Skipping vector search.`,
      );
      return [];
    }

    try {
      const distance = cosineDistance(
        knowledgeChunks.embedding,
        queryEmbedding,
      );
      const filterConditions = buildFilterConditions(filter, excludeProductIds);
      const hasSelectiveFilter =
        filterConditions.length > 0 ||
        filter?.sortBy === "price_asc" ||
        filter?.sortBy === "price_desc" ||
        filter?.sortBy === "release_desc";
      const candidatePool = Math.max(
        limit * 4,
        hasSelectiveFilter
          ? VECTOR_FILTERED_CANDIDATE_POOL
          : VECTOR_CANDIDATE_POOL,
      );

      // Step 1: Query knowledge_chunks directly so Postgres uses the partial HNSW index.
      const candidateRows = await db
        .select({
          sourceId: knowledgeChunks.sourceId,
          distance,
        })
        .from(knowledgeChunks)
        .where(
          and(
            eq(knowledgeChunks.sourceType, "product"),
            lt(distance, 1 - minVectorSimilarity),
          ),
        )
        .orderBy(asc(distance))
        .limit(candidatePool);

      if (candidateRows.length === 0) return [];

      const excludedSet = new Set(excludeProductIds);
      const distanceByProductId = new Map<string, number>();
      for (const row of candidateRows) {
        if (excludedSet.has(row.sourceId) || distanceByProductId.has(row.sourceId)) {
          continue;
        }
        distanceByProductId.set(row.sourceId, Number(row.distance));
      }

      const candidateIds = [...distanceByProductId.keys()];
      if (candidateIds.length === 0) return [];

      // Step 2: Hydrate matching products with structured SQL filters.
      const rows = await selectCatalogProducts().where(
        and(inArray(products.id, candidateIds), ...filterConditions),
      );

      const mapped = rows.map(mapRow);
      const stockTieBreak = (
        a: ChatRecommendedProduct,
        b: ChatRecommendedProduct,
      ) => Number(b.inStock) - Number(a.inStock);
      const distanceTieBreak = (
        a: ChatRecommendedProduct,
        b: ChatRecommendedProduct,
      ) =>
        (distanceByProductId.get(a.id) ?? 1) -
        (distanceByProductId.get(b.id) ?? 1);

      if (filter?.sortBy === "price_asc") {
        mapped.sort(
          (a, b) =>
            Number(a.price) - Number(b.price) ||
            stockTieBreak(a, b) ||
            distanceTieBreak(a, b),
        );
      } else if (filter?.sortBy === "price_desc") {
        mapped.sort(
          (a, b) =>
            Number(b.price) - Number(a.price) ||
            stockTieBreak(a, b) ||
            distanceTieBreak(a, b),
        );
      } else if (filter?.sortBy === "release_desc") {
        mapped.sort(
          (a, b) =>
            (b.releaseDate ?? "").localeCompare(a.releaseDate ?? "") ||
            stockTieBreak(a, b) ||
            distanceTieBreak(a, b),
        );
      } else {
        mapped.sort(
          (a, b) => distanceTieBreak(a, b) || stockTieBreak(a, b),
        );
      }

      return applyPriceTiesAndSlice(
        mapped,
        limit,
        mapped.length,
        filter?.sortBy,
      ).products;
    } catch (error) {
      throw new RepositoryError("searchByVector", "products", error);
    }
  }

  async findRecommendations(
    input: FindRecommendationsInput,
  ): Promise<ChatRecommendedProduct[]> {
    if (input.limit <= 0) return [];

    try {
      const seen = new Set(input.excludeProductIds);
      const results: ChatRecommendedProduct[] = [];

      const collect = (
        rows: Array<
          Parameters<typeof mapProductCatalogItem>[0] & {
            description: string | null;
          }
        >,
      ) => {
        for (const row of rows) {
          if (results.length >= input.limit) break;
          if (seen.has(row.id)) continue;
          seen.add(row.id);
          results.push(mapRow(row));
        }
      };

      const excludeCondition = () =>
        seen.size > 0 ? [notInArray(products.id, [...seen])] : [];

      if (input.preferredGenres.length > 0) {
        const genreRows = await selectCatalogProducts()
          .where(
            and(
              gt(products.stockQuantity, 0),
              inArray(albums.genre, input.preferredGenres),
              ...excludeCondition(),
            ),
          )
          .orderBy(
            sql`${albums.releaseDate} DESC NULLS LAST`,
            desc(products.createdAt),
          )
          .limit(input.limit);
        collect(genreRows);
      }

      if (results.length < input.limit) {
        const featuredRows = await selectCatalogProducts()
          .innerJoin(featuredItems, eq(featuredItems.productId, products.id))
          .where(and(gt(products.stockQuantity, 0), ...excludeCondition()))
          .orderBy(asc(featuredItems.position))
          .limit(input.limit - results.length);
        collect(featuredRows);
      }

      if (results.length < input.limit) {
        const recentRows = await selectCatalogProducts()
          .where(and(gt(products.stockQuantity, 0), ...excludeCondition()))
          .orderBy(
            sql`${albums.releaseDate} DESC NULLS LAST`,
            desc(products.createdAt),
          )
          .limit(input.limit - results.length);
        collect(recentRows);
      }

      return results;
    } catch (error) {
      throw new RepositoryError("findRecommendations", "products", error);
    }
  }
}
