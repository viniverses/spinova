import {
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
  HybridCatalogSearchInput,
} from "../../application/chat.ports.ts";
import {
  MIN_MATCH_SCORE,
  escapeLikePattern,
  escapeRegexPattern,
  extractLexicalSearchTerms,
  filterScoredCatalogMatches,
  isShortAlphanumericTerm,
  type LexicalSearchTerms,
} from "../../domain/catalog-lexical-search.ts";
import type {
  CatalogStructuredFilter,
  ChatRecommendedProduct,
} from "../../domain/chat.types.ts";

const RRF_K = 60;
const HYBRID_CANDIDATE_POOL = 20;
const DEFAULT_MIN_VECTOR_SIMILARITY = 0.55;

const inStockRank = sql`CASE WHEN ${products.stockQuantity} > 0 THEN 1 ELSE 0 END`;

export const buildFilterConditions = (
  filter: CatalogStructuredFilter | null | undefined,
  excludeProductIds: string[],
  defaultInStockOnly: boolean,
): SQL[] => {
  const conditions: SQL[] = [];

  if (
    filter?.inStockOnly === true ||
    (defaultInStockOnly && filter?.inStockOnly !== false)
  ) {
    conditions.push(gt(products.stockQuantity, 0));
  }

  if (excludeProductIds.length > 0) {
    conditions.push(notInArray(products.id, excludeProductIds));
  }

  if (filter?.onSale) {
    conditions.push(isNotNull(products.compareAtPrice));
    conditions.push(gt(products.compareAtPrice, products.price));
  }

  if (filter?.edition) {
    conditions.push(eq(products.edition, filter.edition));
  }

  if (filter?.format) {
    conditions.push(eq(products.format, filter.format));
  }

  if (filter?.isImported !== undefined) {
    conditions.push(eq(products.isImported, filter.isImported));
  }

  if (filter?.maxPrice !== undefined) {
    conditions.push(
      lte(sql`CAST(${products.price} AS numeric)`, filter.maxPrice),
    );
  }

  if (filter?.minPrice !== undefined) {
    conditions.push(
      gte(sql`CAST(${products.price} AS numeric)`, filter.minPrice),
    );
  }

  return conditions;
};

export const buildFilterOrderClauses = (
  sortBy: CatalogStructuredFilter["sortBy"],
): SQL[] => {
  switch (sortBy) {
    case "price_asc":
      return [
        asc(products.price),
        desc(inStockRank),
        desc(products.stockQuantity),
        desc(products.createdAt),
      ];
    case "price_desc":
      return [
        desc(products.price),
        desc(inStockRank),
        desc(products.stockQuantity),
        desc(products.createdAt),
      ];
    case "release_desc":
      return [
        sql`${albums.releaseDate} DESC NULLS LAST`,
        desc(inStockRank),
        desc(products.createdAt),
      ];
    default:
      return [
        desc(inStockRank),
        desc(products.createdAt),
        desc(products.stockQuantity),
      ];
  }
};

const buildExactTermCondition = (
  column: typeof albums.title | typeof artists.name,
  term: string,
): SQL => {
  if (isShortAlphanumericTerm(term)) {
    return sql`${column} ~* ${`\\m${escapeRegexPattern(term)}\\M`}`;
  }
  return ilike(column, `%${escapeLikePattern(term)}%`);
};

const maxWordSimilarity = (
  terms: string[],
  column: SQL | typeof albums.title | typeof artists.name,
): SQL => {
  const expressions = terms.map(
    (term) => sql`word_similarity(${term}, ${column})`,
  );
  if (expressions.length === 1) {
    return expressions[0]!;
  }
  return sql`GREATEST(${sql.join(expressions, sql`, `)})`;
};

export interface LexicalCatalogQueryParts {
  matchedAlbumIds: SQL;
  matchScore: SQL<number>;
}

export const buildLexicalCatalogQuery = (
  lexical: LexicalSearchTerms,
): LexicalCatalogQueryParts => {
  const { phrase, terms, genreTerms } = lexical;
  const albumConditions: SQL[] = [];
  const artistConditions: SQL[] = [];

  for (const term of terms) {
    albumConditions.push(buildExactTermCondition(albums.title, term));
    artistConditions.push(buildExactTermCondition(artists.name, term));

    if (term.length >= 4) {
      albumConditions.push(sql`${albums.title} %> ${term}`);
      artistConditions.push(sql`${artists.name} %> ${term}`);
    }
  }

  const genreCondition =
    genreTerms.length > 0
      ? inArray(sql`lower(${albums.genre})`, genreTerms)
      : null;

  if (genreCondition) {
    albumConditions.push(genreCondition);
  }

  const ftsDocument = sql`to_tsvector('portuguese', coalesce(${albums.title}, '') || ' ' || coalesce(${artists.name}, '') || ' ' || coalesce(${albums.genre}, '') || ' ' || coalesce(${albums.description}, ''))`;
  const ftsQuery = sql`websearch_to_tsquery('portuguese', ${phrase})`;
  const ftsMatch = sql`(${ftsDocument} @@ ${ftsQuery})`;
  const ftsScore = sql<number>`CASE WHEN ${ftsMatch} THEN 1.3 + (ts_rank_cd(${ftsDocument}, ${ftsQuery}) * 3.0) ELSE 0 END`;

  const unionBranches: SQL[] = [
    sql`SELECT ${albums.id} FROM ${albums} WHERE ${or(...albumConditions)}`,
    sql`SELECT ${albums.id} FROM ${albums} INNER JOIN ${artists} ON ${albums.artistId} = ${artists.id} WHERE ${or(...artistConditions)}`,
    sql`SELECT ${albums.id} FROM ${albums} INNER JOIN ${artists} ON ${albums.artistId} = ${artists.id} WHERE ${ftsMatch}`,
  ];

  if (genreTerms.length > 0) {
    unionBranches.push(
      sql`SELECT ${albums.id} FROM ${albums} INNER JOIN ${products} ON ${products.albumId} = ${albums.id} INNER JOIN ${productTags} ON ${productTags.productId} = ${products.id} WHERE ${inArray(sql`lower(${productTags.tag})`, genreTerms)}`,
      sql`SELECT ${albums.id} FROM ${albums} INNER JOIN ${products} ON ${products.albumId} = ${albums.id} INNER JOIN ${productCategories} ON ${productCategories.productId} = ${products.id} INNER JOIN ${categories} ON ${categories.id} = ${productCategories.categoryId} WHERE ${inArray(sql`lower(${categories.name})`, genreTerms)}`,
    );
  }

  const matchedAlbumIds = sql`(${sql.join(unionBranches, sql` UNION `)})`;

  const titlePhraseMatch = buildExactTermCondition(albums.title, phrase);
  const artistPhraseMatch = buildExactTermCondition(artists.name, phrase);
  const titleSimilarity = maxWordSimilarity(terms, albums.title);
  const artistSimilarity = maxWordSimilarity(terms, artists.name);
  const genreBonus = genreCondition
    ? sql`(CASE WHEN ${genreCondition} THEN 1.5 ELSE 0 END)`
    : sql`0`;
  const tagCategoryBonus =
    genreTerms.length > 0
      ? sql`(CASE WHEN EXISTS (
          SELECT 1 FROM ${productTags}
          WHERE ${productTags.productId} = ${products.id}
            AND ${inArray(sql`lower(${productTags.tag})`, genreTerms)}
        ) OR EXISTS (
          SELECT 1 FROM ${productCategories}
          INNER JOIN ${categories} ON ${categories.id} = ${productCategories.categoryId}
          WHERE ${productCategories.productId} = ${products.id}
            AND ${inArray(sql`lower(${categories.name})`, genreTerms)}
        ) THEN 1.5 ELSE 0 END)`
      : sql`0`;

  const matchScore = sql<number>`(
    (CASE WHEN ${titlePhraseMatch} THEN 4.0 ELSE 0 END)
    + (${titleSimilarity} * 2.5)
    + (CASE WHEN ${artistPhraseMatch} THEN 3.0 ELSE 0 END)
    + (${artistSimilarity} * 2.0)
    + ${ftsScore}
    + ${genreBonus}
    + ${tagCategoryBonus}
  )`;

  return { matchedAlbumIds, matchScore };
};

const baseCatalogSelection = {
  ...productCatalogSelection,
  description: albums.description,
};

const selectCatalogProductsWith = <TExtra extends Record<string, SQL<unknown>>>(
  extraSelect: TExtra,
) =>
  db
    .select({
      ...baseCatalogSelection,
      ...extraSelect,
    })
    .from(products)
    .innerJoin(albums, eq(products.albumId, albums.id))
    .innerJoin(artists, eq(albums.artistId, artists.id))
    .leftJoin(productImages, primaryImageJoinCondition);

const selectCatalogProducts = () => selectCatalogProductsWith({});

const mapRow = (
  row: Parameters<typeof mapProductCatalogItem>[0] & {
    description: string | null;
  },
): ChatRecommendedProduct => ({
  ...mapProductCatalogItem(row),
  description: row.description,
});

export class DrizzleChatCatalogReader implements ChatCatalogPort {
  async findByIds(productIds: string[]): Promise<ChatRecommendedProduct[]> {
    if (productIds.length === 0) return [];

    try {
      const rows = await selectCatalogProducts().where(
        inArray(products.id, productIds),
      );
      const byId = new Map(rows.map((row) => [row.id, mapRow(row)]));

      return productIds
        .map((id) => byId.get(id))
        .filter((item) => item !== undefined);
    } catch (error) {
      throw new RepositoryError("findByIds", "products", error);
    }
  }

  async findByTextMatch(
    query: string,
    limit: number,
    filter?: CatalogStructuredFilter | null,
  ): Promise<ChatRecommendedProduct[]> {
    const lexical = extractLexicalSearchTerms(query);
    if (lexical.terms.length === 0 || limit <= 0) return [];

    try {
      const { matchedAlbumIds, matchScore } = buildLexicalCatalogQuery(lexical);

      const hasExplicitSort =
        filter?.sortBy === "price_asc" ||
        filter?.sortBy === "price_desc" ||
        filter?.sortBy === "release_desc";

      const whereConditions: SQL[] = [
        sql`${albums.id} IN ${matchedAlbumIds}`,
        ...buildFilterConditions(filter, [], false),
        ...(hasExplicitSort ? [sql`${matchScore} >= ${MIN_MATCH_SCORE}`] : []),
      ];

      const orderClauses = hasExplicitSort
        ? buildFilterOrderClauses(filter?.sortBy)
        : [
            desc(matchScore),
            desc(inStockRank),
            desc(products.stockQuantity),
            desc(products.createdAt),
          ];

      const rows = await selectCatalogProductsWith({ matchScore })
        .where(and(...whereConditions))
        .orderBy(...orderClauses)
        .limit(limit);

      if (hasExplicitSort) {
        return rows.map(mapRow);
      }

      const scoredRows = rows.map((row) => ({
        ...row,
        matchScore: Number(row.matchScore),
      }));

      return filterScoredCatalogMatches(scoredRows, limit).map(mapRow);
    } catch (error) {
      throw new RepositoryError("findByTextMatch", "products", error);
    }
  }

  async findByFilters(
    input: FindByFiltersInput,
  ): Promise<ChatRecommendedProduct[]> {
    if (input.limit <= 0) return [];

    try {
      const { filter, excludeProductIds = [] } = input;
      const conditions = buildFilterConditions(filter, excludeProductIds, false);
      const orderClauses = buildFilterOrderClauses(filter.sortBy);

      const baseQuery = selectCatalogProducts();
      const filteredQuery =
        conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery;

      const rows = await filteredQuery
        .orderBy(...orderClauses)
        .limit(input.limit);

      return rows.map(mapRow);
    } catch (error) {
      throw new RepositoryError("findByFilters", "products", error);
    }
  }

  async searchHybrid(
    input: HybridCatalogSearchInput,
  ): Promise<ChatRecommendedProduct[]> {
    if (input.limit <= 0) return [];

    const {
      query,
      queryEmbedding = [],
      filter = null,
      excludeProductIds = [],
      minVectorSimilarity = DEFAULT_MIN_VECTOR_SIMILARITY,
      limit,
    } = input;

    const lexical = extractLexicalSearchTerms(query);
    const hasEmbedding = queryEmbedding.length > 0;
    const hasLexical = lexical.terms.length > 0;

    if (!hasLexical && !hasEmbedding) {
      return filter
        ? this.findByFilters({ filter, excludeProductIds, limit })
        : [];
    }

    try {
      const filterConditions = buildFilterConditions(
        filter,
        excludeProductIds,
        false,
      );
      const filterWhere =
        filterConditions.length > 0 ? and(...filterConditions) : undefined;

      const [vectorRanked, lexicalRanked] = await Promise.all([
        hasEmbedding
          ? (async () => {
              const distance = cosineDistance(
                knowledgeChunks.embedding,
                queryEmbedding,
              );
              const maxDistance = 1 - minVectorSimilarity;
              const rows = await db
                .select({
                  id: products.id,
                  distance,
                })
                .from(products)
                .innerJoin(albums, eq(products.albumId, albums.id))
                .innerJoin(artists, eq(albums.artistId, artists.id))
                .innerJoin(
                  knowledgeChunks,
                  and(
                    eq(knowledgeChunks.sourceType, "product"),
                    eq(knowledgeChunks.sourceId, sql`${products.id}::text`),
                  ),
                )
                .where(
                  filterWhere
                    ? and(filterWhere, lt(distance, maxDistance))
                    : lt(distance, maxDistance),
                )
                .orderBy(asc(distance))
                .limit(HYBRID_CANDIDATE_POOL);

              return rows.map((row, idx) => ({
                id: row.id,
                rank: idx + 1,
                similarity: Math.max(0, Math.min(1, 1 - Number(row.distance))),
              }));
            })()
          : Promise.resolve([]),

        hasLexical
          ? (async () => {
              const { matchedAlbumIds, matchScore } =
                buildLexicalCatalogQuery(lexical);

              const albumMatchCondition = sql`${albums.id} IN ${matchedAlbumIds}`;
              const rows = await db
                .select({
                  id: products.id,
                  lexicalScore: matchScore,
                })
                .from(products)
                .innerJoin(albums, eq(products.albumId, albums.id))
                .innerJoin(artists, eq(albums.artistId, artists.id))
                .where(
                  filterWhere
                    ? and(filterWhere, albumMatchCondition)
                    : albumMatchCondition,
                )
                .orderBy(desc(matchScore), desc(products.stockQuantity))
                .limit(HYBRID_CANDIDATE_POOL);

              return rows
                .map((row) => ({
                  id: row.id,
                  score: Number(row.lexicalScore),
                }))
                .filter((row) => row.score >= MIN_MATCH_SCORE)
                .map((row, idx) => ({
                  ...row,
                  rank: idx + 1,
                }));
            })()
          : Promise.resolve([]),
      ]);

      const rrfById = new Map<string, number>();
      for (const item of vectorRanked) {
        rrfById.set(
          item.id,
          (rrfById.get(item.id) ?? 0) + 1 / (RRF_K + item.rank),
        );
      }
      for (const item of lexicalRanked) {
        rrfById.set(
          item.id,
          (rrfById.get(item.id) ?? 0) + 1 / (RRF_K + item.rank),
        );
      }

      if (rrfById.size === 0) {
        return [];
      }

      const rankedIds = [...rrfById.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, HYBRID_CANDIDATE_POOL)
        .map(([id]) => id);

      const hydrated = await this.findByIds(rankedIds);

      if (filter?.sortBy === "price_asc") {
        hydrated.sort((a, b) => Number(a.price) - Number(b.price));
      } else if (filter?.sortBy === "price_desc") {
        hydrated.sort((a, b) => Number(b.price) - Number(a.price));
      } else if (filter?.sortBy === "release_desc") {
        hydrated.sort((a, b) => {
          if (!a.releaseDate && !b.releaseDate) return 0;
          if (!a.releaseDate) return 1;
          if (!b.releaseDate) return -1;
          return b.releaseDate.localeCompare(a.releaseDate);
        });
      } else {
        hydrated.sort((a, b) => {
          const scoreDiff = (rrfById.get(b.id) ?? 0) - (rrfById.get(a.id) ?? 0);
          if (Math.abs(scoreDiff) > 1e-6) return scoreDiff;
          return a.inStock === b.inStock ? 0 : a.inStock ? -1 : 1;
        });
      }

      return hydrated.slice(0, limit);
    } catch (error) {
      throw new RepositoryError("searchHybrid", "products", error);
    }
  }

  async findRecommendations(
    input: FindRecommendationsInput,
  ): Promise<ChatRecommendedProduct[]> {
    if (input.limit <= 0) return [];

    try {
      const collected: ChatRecommendedProduct[] = [];
      const seenIds = new Set<string>(input.excludeProductIds);
      const seenArtists = new Set<string>();

      const pushDiverse = (
        rows: Array<
          Parameters<typeof mapProductCatalogItem>[0] & {
            description: string | null;
          }
        >,
      ) => {
        const deferred: ChatRecommendedProduct[] = [];

        for (const row of rows) {
          if (collected.length >= input.limit) break;
          if (seenIds.has(row.id)) continue;
          const mapped = mapRow(row);
          if (seenArtists.has(mapped.artist.id)) {
            deferred.push(mapped);
            continue;
          }
          seenIds.add(mapped.id);
          seenArtists.add(mapped.artist.id);
          collected.push(mapped);
        }

        for (const item of deferred) {
          if (collected.length >= input.limit) break;
          if (seenIds.has(item.id)) continue;
          seenIds.add(item.id);
          collected.push(item);
        }
      };

      const queryInStock = async (
        extraCondition: SQL | undefined,
        orderClauses: SQL[],
        fetchLimit: number,
      ) => {
        const excludeAll = [...seenIds];
        const conditions = [
          gt(products.stockQuantity, 0),
          ...(excludeAll.length > 0
            ? [notInArray(products.id, excludeAll)]
            : []),
          ...(extraCondition ? [extraCondition] : []),
        ];

        const rows = await selectCatalogProducts()
          .where(and(...conditions))
          .orderBy(...orderClauses)
          .limit(fetchLimit);

        pushDiverse(rows);
      };

      if (input.preferredGenres.length > 0) {
        await queryInStock(
          inArray(albums.genre, input.preferredGenres),
          [sql`${albums.releaseDate} DESC NULLS LAST`, desc(products.createdAt)],
          input.limit * 2,
        );
      }

      if (collected.length < input.limit) {
        const excludeAll = [...seenIds];
        const featuredConditions = [
          gt(products.stockQuantity, 0),
          ...(excludeAll.length > 0
            ? [notInArray(products.id, excludeAll)]
            : []),
        ];
        const featuredRows = await selectCatalogProducts()
          .innerJoin(featuredItems, eq(featuredItems.productId, products.id))
          .where(and(...featuredConditions))
          .orderBy(asc(featuredItems.position))
          .limit((input.limit - collected.length) * 2);

        pushDiverse(featuredRows);
      }

      if (collected.length < input.limit) {
        await queryInStock(
          undefined,
          [
            sql`${albums.releaseDate} DESC NULLS LAST`,
            desc(products.stockQuantity),
            desc(products.createdAt),
          ],
          (input.limit - collected.length) * 3,
        );
      }

      return collected.slice(0, input.limit);
    } catch (error) {
      throw new RepositoryError("findRecommendations", "products", error);
    }
  }
}
