import {
  KNOWLEDGE_EMBEDDING_DIMENSIONS,
  albums,
  artists,
  db,
  featuredItems,
  knowledgeChunks,
  productImages,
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
  ilike,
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
const VECTOR_CANDIDATE_POOL = 20;
const inStockRank = sql`CASE WHEN ${products.stockQuantity} > 0 THEN 1 ELSE 0 END`;
const catalogFtsDocument = sql`(setweight(to_tsvector('portuguese', coalesce(${artists.name}, '') || ' ' || coalesce(${albums.title}, '')), 'A') || setweight(to_tsvector('portuguese', coalesce(${albums.genre}, '') || ' ' || coalesce(${albums.description}, '')), 'B'))`;

const escapeLike = (value: string): string => value.replace(/[\\%_]/g, "\\$&");

const isExplicitSort = (
  sortBy: CatalogStructuredFilter["sortBy"],
): boolean =>
  sortBy === "price_asc" ||
  sortBy === "price_desc" ||
  sortBy === "release_desc";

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

const baseSelection = {
  ...productCatalogSelection,
  description: albums.description,
};

const selectCatalogProducts = () =>
  db
    .select(baseSelection)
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
  ): Promise<ChatRecommendedProduct[]> {
    const clean = query.trim();
    if (!clean || limit <= 0) return [];

    try {
      const pattern = `%${escapeLike(clean)}%`;
      const combined = sql`${artists.name} || ' ' || ${albums.title}`;
      const tsQuery = sql`websearch_to_tsquery('portuguese', ${clean})`;
      const textMatch = or(
        ilike(albums.title, pattern),
        ilike(artists.name, pattern),
        ilike(albums.genre, pattern),
        sql`${combined} ILIKE ${pattern}`,
        sql`${catalogFtsDocument} @@ ${tsQuery}`,
        ...(clean.length >= 4
          ? [
              sql`${albums.title} %> ${clean}`,
              sql`${artists.name} %> ${clean}`,
              sql`${combined} %> ${clean}`,
            ]
          : []),
      );

      const similarity = sql`GREATEST(word_similarity(${clean}, ${albums.title}), word_similarity(${clean}, ${artists.name}), word_similarity(${clean}, ${combined}), ts_rank_cd(${catalogFtsDocument}, ${tsQuery}))`;

      const rows = await selectCatalogProducts()
        .where(
          and(textMatch, ...buildFilterConditions(filter, excludeProductIds)),
        )
        .orderBy(
          ...(isExplicitSort(filter?.sortBy)
            ? buildFilterOrderClauses(filter?.sortBy)
            : [desc(similarity), desc(inStockRank), desc(products.createdAt)]),
        )
        .limit(limit);

      return rows.map(mapRow);
    } catch (error) {
      throw new RepositoryError("findByTextMatch", "products", error);
    }
  }

  async findByFilters(
    input: FindByFiltersInput,
  ): Promise<ChatRecommendedProduct[]> {
    if (input.limit <= 0) return [];
    try {
      const conditions = buildFilterConditions(
        input.filter,
        input.excludeProductIds,
      );
      const base = selectCatalogProducts();
      const filtered =
        conditions.length > 0 ? base.where(and(...conditions)) : base;

      const rows = await filtered
        .orderBy(...buildFilterOrderClauses(input.filter.sortBy))
        .limit(input.limit);

      return rows.map(mapRow);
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
        `[chat] Embedding dimension mismatch: expected ${this.expectedEmbeddingDimensions}, received ${queryEmbedding.length}.`,
      );
      return [];
    }

    try {
      const distance = cosineDistance(
        knowledgeChunks.embedding,
        queryEmbedding,
      );
      const rows = await selectCatalogProducts()
        .innerJoin(
          knowledgeChunks,
          and(
            eq(knowledgeChunks.sourceType, "product"),
            eq(knowledgeChunks.sourceId, sql`${products.id}::text`),
          ),
        )
        .where(
          and(
            ...buildFilterConditions(filter, excludeProductIds),
            lt(distance, 1 - minVectorSimilarity),
          ),
        )
        .orderBy(asc(distance), desc(inStockRank))
        .limit(
          isExplicitSort(filter?.sortBy)
            ? Math.max(limit, VECTOR_CANDIDATE_POOL)
            : limit,
        );

      const mapped = rows.map(mapRow);
      if (filter?.sortBy === "price_asc") {
        mapped.sort((a, b) => Number(a.price) - Number(b.price));
      } else if (filter?.sortBy === "price_desc") {
        mapped.sort((a, b) => Number(b.price) - Number(a.price));
      } else if (filter?.sortBy === "release_desc") {
        mapped.sort((a, b) =>
          (b.releaseDate ?? "").localeCompare(a.releaseDate ?? ""),
        );
      }

      return mapped.slice(0, limit);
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
