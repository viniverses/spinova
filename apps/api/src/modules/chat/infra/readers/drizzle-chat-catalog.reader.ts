import {
  albums,
  artists,
  db,
  productImages,
  products,
} from "@spinova/database";
import {
  and,
  desc,
  eq,
  gt,
  ilike,
  inArray,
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

      const matchedAlbumIds = sql`(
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

      const matchScore = sql<number>`(
        (CASE WHEN ${titlePhraseMatch} THEN 4.0 ELSE 0 END)
        + (${titleSimilarity} * 2.5)
        + (CASE WHEN ${artistPhraseMatch} THEN 3.0 ELSE 0 END)
        + (${artistSimilarity} * 2.0)
        + ${genreBonus}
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

  async findRecommendations(
    input: FindRecommendationsInput,
  ): Promise<ChatRecommendedProduct[]> {
    if (input.limit <= 0) return [];

    try {
      const collected: ChatRecommendedProduct[] = [];
      const seenIds = new Set<string>(input.excludeProductIds);

      const queryInStock = async (
        extraCondition: ReturnType<typeof inArray> | undefined,
        limit: number,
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
          .orderBy(desc(products.createdAt))
          .limit(limit);

        for (const row of rows) {
          if (seenIds.has(row.id)) continue;
          seenIds.add(row.id);
          collected.push(mapRow(row));
        }
      };

      if (input.preferredGenres.length > 0) {
        await queryInStock(
          inArray(albums.genre, input.preferredGenres),
          input.limit,
        );
      }

      if (collected.length < input.limit) {
        await queryInStock(undefined, input.limit - collected.length);
      }

      return collected.slice(0, input.limit);
    } catch (error) {
      throw new RepositoryError("findRecommendations", "products", error);
    }
  }
}
