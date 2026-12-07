import {
  albums,
  artists,
  cartItems,
  carts,
  db,
  orderItems,
  orders,
  products,
  wishlists,
} from "@spinova/database";
import { asc, desc, eq, inArray } from "@spinova/database/query";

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
  async getOrders(userId: string): Promise<{
    recentOrders: ChatOrderSummary[];
    purchasedProductIds: string[];
    purchasedArtists: string[];
    preferredGenres: string[];
  }> {
    try {
      const orderRows = await db
        .select({
          id: orders.id,
          status: orders.status,
          total: orders.total,
          createdAt: orders.createdAt,
        })
        .from(orders)
        .where(eq(orders.userId, userId))
        .orderBy(desc(orders.createdAt))
        .limit(MAX_HISTORY_ORDERS);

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
      };
    } catch (error) {
      throw new RepositoryError("getOrders", "orders", error);
    }
  }

  async getWishlist(userId: string): Promise<ChatUserContext["wishlist"]> {
    try {
      return await db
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
        .limit(8);
    } catch (error) {
      throw new RepositoryError("getWishlist", "wishlists", error);
    }
  }

  async getCart(userId: string): Promise<NonNullable<ChatUserContext["cart"]>> {
    try {
      return await db
        .select({
          productId: products.id,
          title: albums.title,
          artistName: artists.name,
          genre: albums.genre,
          quantity: cartItems.quantity,
          price: products.price,
        })
        .from(carts)
        .innerJoin(cartItems, eq(cartItems.cartId, carts.id))
        .innerJoin(products, eq(cartItems.productId, products.id))
        .innerJoin(albums, eq(products.albumId, albums.id))
        .innerJoin(artists, eq(albums.artistId, artists.id))
        .where(eq(carts.userId, userId))
        .orderBy(asc(albums.title), asc(products.id))
        .limit(10);
    } catch (error) {
      throw new RepositoryError("getCart", "carts", error);
    }
  }

  async getUserContext(userId: string): Promise<ChatUserContext> {
    try {
      const [orderData, wishlistRows, cartRows] = await Promise.all([
        this.getOrders(userId),
        this.getWishlist(userId),
        this.getCart(userId),
      ]);

      const preferredGenres = new Set(orderData.preferredGenres);
      for (const row of wishlistRows) {
        if (row.genre) preferredGenres.add(row.genre);
      }
      for (const row of cartRows) {
        if (row.genre) preferredGenres.add(row.genre);
      }

      return {
        recentOrders: orderData.recentOrders,
        purchasedProductIds: orderData.purchasedProductIds,
        purchasedArtists: orderData.purchasedArtists,
        preferredGenres: [...preferredGenres],
        wishlist: wishlistRows,
        cart: cartRows,
      };
    } catch (error) {
      if (error instanceof RepositoryError) throw error;
      throw new RepositoryError("getUserContext", "orders", error);
    }
  }
}
