import {
  albums,
  artists,
  db,
  productImages,
  products,
} from "@spinova/database";
import { and, desc, eq, gt, inArray, notInArray, sql } from "@spinova/database/query";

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

const ACCENT_FROM = "áàâãäéèêëíìîïóòôõöúùûüçñýÿ";
const ACCENT_TO = "aaaaaeeeeiiiiooooouuuucnyy";

const normalizeSearchText = (text: string): string =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9$]+/g, " ")
    .trim();

const selectCatalogProducts = () =>
  db
    .select({
      ...productCatalogSelection,
      description: albums.description,
    })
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
    const normalizedQuery = normalizeSearchText(query);
    if (normalizedQuery.length < 2 || limit <= 0) return [];

    try {
      const normTitle = sql`trim(regexp_replace(translate(lower(${albums.title}), ${ACCENT_FROM}, ${ACCENT_TO}), '[^a-z0-9$]+', ' ', 'g'))`;
      const normArtist = sql`trim(regexp_replace(translate(lower(${artists.name}), ${ACCENT_FROM}, ${ACCENT_TO}), '[^a-z0-9$]+', ' ', 'g'))`;
      const normGenre = sql`trim(regexp_replace(translate(lower(coalesce(${albums.genre}, '')), ${ACCENT_FROM}, ${ACCENT_TO}), '[^a-z0-9$]+', ' ', 'g'))`;
      const paddedQuery = ` ${normalizedQuery} `;

      const titleMatch = sql`(length(${normTitle}) >= 2 AND strpos(${paddedQuery}, ' ' || ${normTitle} || ' ') > 0)`;
      const artistMatch = sql`(length(${normArtist}) >= 2 AND strpos(${paddedQuery}, ' ' || ${normArtist} || ' ') > 0)`;
      const genreMatch = sql`(length(${normGenre}) >= 3 AND strpos(${paddedQuery}, ' ' || ${normGenre} || ' ') > 0)`;

      const matchScore = sql`(CASE WHEN ${titleMatch} THEN 4 ELSE 0 END) + (CASE WHEN ${artistMatch} THEN 2 ELSE 0 END) + (CASE WHEN ${genreMatch} THEN 1 ELSE 0 END)`;
      const inStockRank = sql`CASE WHEN ${products.stockQuantity} > 0 THEN 1 ELSE 0 END`;

      const rows = await selectCatalogProducts()
        .where(sql`(${titleMatch} OR ${artistMatch} OR ${genreMatch})`)
        .orderBy(
          desc(matchScore),
          desc(inStockRank),
          desc(products.stockQuantity),
          desc(products.createdAt),
        )
        .limit(limit);

      return rows.map(mapRow);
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
          ...(excludeAll.length > 0 ? [notInArray(products.id, excludeAll)] : []),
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
