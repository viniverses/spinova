import {
  albums,
  artists,
  categories,
  db,
  featuredItems,
  productCategories,
  productImages,
  productTags,
  products,
} from "@spinova/database";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNotNull,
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
} from "../../application/chat.ports.ts";
import type { ChatRecommendedProduct } from "../../domain/chat.types.ts";
import {
  escapeLikePattern,
  escapeRegexPattern,
  extractLexicalSearchTerms,
  filterScoredCatalogMatches,
  isShortAlphanumericTerm,
} from "./catalog-lexical-search.ts";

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
  ): Promise<ChatRecommendedProduct[]> {
    const { phrase, terms, genreTerms } = extractLexicalSearchTerms(query);
    if (terms.length === 0 || limit <= 0) return [];

    try {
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

      const matchedAlbumIds =
        genreTerms.length > 0
          ? sql`(
              SELECT ${albums.id}
              FROM ${albums}
              WHERE ${or(...albumConditions)}
              UNION
              SELECT ${albums.id}
              FROM ${albums}
              INNER JOIN ${artists} ON ${albums.artistId} = ${artists.id}
              WHERE ${or(...artistConditions)}
              UNION
              SELECT ${albums.id}
              FROM ${albums}
              INNER JOIN ${products} ON ${products.albumId} = ${albums.id}
              INNER JOIN ${productTags} ON ${productTags.productId} = ${products.id}
              WHERE ${inArray(sql`lower(${productTags.tag})`, genreTerms)}
              UNION
              SELECT ${albums.id}
              FROM ${albums}
              INNER JOIN ${products} ON ${products.albumId} = ${albums.id}
              INNER JOIN ${productCategories} ON ${productCategories.productId} = ${products.id}
              INNER JOIN ${categories} ON ${categories.id} = ${productCategories.categoryId}
              WHERE ${inArray(sql`lower(${categories.name})`, genreTerms)}
            )`
          : sql`(
              SELECT ${albums.id}
              FROM ${albums}
              WHERE ${or(...albumConditions)}
              UNION
              SELECT ${albums.id}
              FROM ${albums}
              INNER JOIN ${artists} ON ${albums.artistId} = ${artists.id}
              WHERE ${or(...artistConditions)}
            )`;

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
        + ${genreBonus}
        + ${tagCategoryBonus}
      )`;
      const inStockRank = sql`CASE WHEN ${products.stockQuantity} > 0 THEN 1 ELSE 0 END`;

      const rows = await selectCatalogProductsWith({ matchScore })
        .where(sql`${albums.id} IN ${matchedAlbumIds}`)
        .orderBy(
          desc(matchScore),
          desc(inStockRank),
          desc(products.stockQuantity),
          desc(products.createdAt),
        )
        .limit(limit);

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
      const conditions: SQL[] = [];

      if (filter.inStockOnly !== false) {
        conditions.push(gt(products.stockQuantity, 0));
      }

      if (excludeProductIds.length > 0) {
        conditions.push(notInArray(products.id, excludeProductIds));
      }

      if (filter.onSale) {
        conditions.push(isNotNull(products.compareAtPrice));
        conditions.push(gt(products.compareAtPrice, products.price));
      }

      if (filter.edition) {
        conditions.push(eq(products.edition, filter.edition));
      }

      if (filter.format) {
        conditions.push(eq(products.format, filter.format));
      }

      if (filter.isImported !== undefined) {
        conditions.push(eq(products.isImported, filter.isImported));
      }

      if (filter.maxPrice !== undefined) {
        conditions.push(
          lte(sql`CAST(${products.price} AS numeric)`, filter.maxPrice),
        );
      }

      if (filter.minPrice !== undefined) {
        conditions.push(
          gte(sql`CAST(${products.price} AS numeric)`, filter.minPrice),
        );
      }

      const orderClauses =
        filter.sortBy === "price_asc"
          ? [asc(products.price), desc(products.stockQuantity)]
          : filter.sortBy === "price_desc"
            ? [desc(products.price), desc(products.stockQuantity)]
            : filter.sortBy === "release_desc"
              ? [
                  sql`${albums.releaseDate} DESC NULLS LAST`,
                  desc(products.createdAt),
                ]
              : [desc(products.createdAt), desc(products.stockQuantity)];

      const rows = await selectCatalogProducts()
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(...orderClauses)
        .limit(input.limit);

      return rows.map(mapRow);
    } catch (error) {
      throw new RepositoryError("findByFilters", "products", error);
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
