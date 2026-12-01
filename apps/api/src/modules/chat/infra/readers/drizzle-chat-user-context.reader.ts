import {
  albums,
  artists,
  db,
  orderItems,
  orders,
  products,
  wishlists,
} from "@spinova/database";
import { desc, eq, inArray } from "@spinova/database/query";

import { RepositoryError } from "../../../../database/errors/repository.ts";
import type { ChatUserContextPort } from "../../application/chat.ports.ts";
import type {
  ChatOrderSummary,
  ChatUserContext,
} from "../../domain/chat.types.ts";

const MAX_RECENT_ORDERS_SUMMARY = 5;
const MAX_HISTORY_ORDERS = 50;

const INACTIVE_ORDER_STATUSES = new Set<ChatOrderSummary["status"]>([
  "cancelled",
  "refunded",
]);

export class DrizzleChatUserContextReader implements ChatUserContextPort {
  async getUserContext(userId: string): Promise<ChatUserContext> {
    try {
      const [orderRows, wishlistRows] = await Promise.all([
        db
          .select({
            id: orders.id,
            status: orders.status,
            total: orders.total,
            createdAt: orders.createdAt,
          })
          .from(orders)
          .where(eq(orders.userId, userId))
          .orderBy(desc(orders.createdAt))
          .limit(MAX_HISTORY_ORDERS),
        db
          .select({
            productId: products.id,
            title: albums.title,
            artistName: artists.name,
            genre: albums.genre,
          })
          .from(wishlists)
          .innerJoin(products, eq(wishlists.productId, products.id))
          .innerJoin(albums, eq(products.albumId, albums.id))
          .innerJoin(artists, eq(albums.artistId, artists.id))
          .where(eq(wishlists.userId, userId))
          .orderBy(desc(wishlists.createdAt))
          .limit(8),
      ]);

      const orderStatusById = new Map(
        orderRows.map((row) => [row.id, row.status]),
      );
      const itemsByOrderId = new Map<string, ChatOrderSummary["items"]>();
      const purchasedProductIds = new Set<string>();
      const purchasedArtists = new Set<string>();
      const preferredGenres = new Set<string>();

      if (orderRows.length > 0) {
        const itemRows = await db
          .select({
            orderId: orderItems.orderId,
            productId: products.id,
            title: albums.title,
            artistName: artists.name,
            genre: albums.genre,
            quantity: orderItems.quantity,
          })
          .from(orderItems)
          .innerJoin(products, eq(orderItems.productId, products.id))
          .innerJoin(albums, eq(products.albumId, albums.id))
          .innerJoin(artists, eq(albums.artistId, artists.id))
          .where(
            inArray(
              orderItems.orderId,
              orderRows.map((row) => row.id),
            ),
          );

        for (const item of itemRows) {
          const list = itemsByOrderId.get(item.orderId) ?? [];
          list.push({
            productId: item.productId,
            title: item.title,
            artistName: item.artistName,
            genre: item.genre,
            quantity: item.quantity,
          });
          itemsByOrderId.set(item.orderId, list);

          const status = orderStatusById.get(item.orderId);
          if (status && !INACTIVE_ORDER_STATUSES.has(status)) {
            purchasedProductIds.add(item.productId);
            purchasedArtists.add(item.artistName);
            if (item.genre) preferredGenres.add(item.genre);
          }
        }
      }

      for (const row of wishlistRows) {
        if (row.genre) preferredGenres.add(row.genre);
      }

      const recentOrders: ChatOrderSummary[] = orderRows
        .slice(0, MAX_RECENT_ORDERS_SUMMARY)
        .map((row) => ({
          id: row.id,
          status: row.status,
          total: row.total,
          createdAt: row.createdAt.toISOString(),
          items: itemsByOrderId.get(row.id) ?? [],
        }));

      return {
        recentOrders,
        purchasedProductIds: [...purchasedProductIds],
        purchasedArtists: [...purchasedArtists],
        preferredGenres: [...preferredGenres],
        wishlist: wishlistRows,
      };
    } catch (error) {
      throw new RepositoryError("getUserContext", "orders", error);
    }
  }
}
