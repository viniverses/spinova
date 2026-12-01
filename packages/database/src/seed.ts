import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { eq, inArray, notInArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { env } from "@spinova/env/server";
import { Pool } from "pg";

import {
  account,
  addresses,
  albums,
  artists,
  cartItems,
  categories,
  featuredItems,
  featuredSections,
  inventoryMovements,
  orderItems,
  orders,
  productCategories,
  productImages,
  productTags,
  products,
  reviews,
  user,
  type NewAddress,
  type NewAlbum,
  type NewArtist,
  type NewCategory,
  type NewFeaturedItem,
  type NewFeaturedSection,
  type NewInventoryMovement,
  type NewOrder,
  type NewOrderItem,
  type NewProduct,
  type NewProductImage,
  type NewReview,
} from "./schema/index.ts";

// ---------------------------------------------------------------------------
// Tipos do snapshot gerado por `pnpm --filter @spinova/database db:seed:generate`
// ---------------------------------------------------------------------------

interface SeedCatalogProduct extends Omit<NewProduct, "createdAt"> {
  createdAt?: string | Date;
}

interface SeedCatalogSnapshot {
  artists: NewArtist[];
  albums: NewAlbum[];
  products: SeedCatalogProduct[];
  productImages: NewProductImage[];
  categories: NewCategory[];
  productCategories: (typeof productCategories.$inferInsert)[];
  productTags: (typeof productTags.$inferInsert)[];
  inventoryMovements: NewInventoryMovement[];
  featuredSections: NewFeaturedSection[];
  featuredItems: NewFeaturedItem[];
}

// ---------------------------------------------------------------------------
// Entidades fixas de usuário/pedido/reviews de exemplo
// ---------------------------------------------------------------------------

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CATALOG_PATH = path.join(__dirname, "seed-catalog.json");

const ORDER = {
  seed_delivered: "223212ad-51c7-483c-9a78-c53e4289be7d",
} as const;

const ORDER_ITEM_IDS = [
  "e411a9be-e826-4f15-a89f-faddcde0019a",
  "2e3e4e95-ff07-41a8-a922-b40cf8185325",
  "ddb863d4-73c4-4c89-9654-d791c694d262",
  "4c15fb13-6053-42d7-847b-993ef7d4ca73",
] as const;

const SAMPLE_REVIEWS = [
  {
    id: "d544d826-a5fc-40eb-9e0c-4b8cf11d3190",
    rating: 5,
    comment: "Quiet pressing with excellent dynamics.",
  },
  {
    id: "831ca1ea-50ea-4358-b97a-5ec5a5699d9b",
    rating: 4,
    comment: "Great package and clean playback.",
  },
  {
    id: "3fd663a2-4be3-44c2-ad77-9caef2423ee7",
    rating: 5,
    comment:
      "A detailed pressing that makes the album's low end feel immense.",
  },
  {
    id: "774540b0-13a3-43b2-b040-6b907bb95664",
    rating: 4,
    comment: "Sounds balanced from start to finish.",
  },
] as const;

const ADDRESS = {
  collector_home: "fcdafb22-fb02-4e93-979f-585de9f0c03b",
} as const;

const ACCOUNT = {
  collector_credential: "seed_account_collector_credential",
} as const;

// user.id é text (Better Auth), não UUID
const USER_ID = "user_seed_collector";

const seedUsers = [
  {
    id: USER_ID,
    name: "Spinova Collector",
    email: "collector@spinova.local",
    emailVerified: true,
    lang: "pt-BR",
  },
] satisfies (typeof user.$inferInsert)[];

// Senha: Spinova@123 — hash gerado via `hashPassword` do better-auth/crypto (scrypt)
const COLLECTOR_PASSWORD_HASH =
  "a3ce55a95116dec8d53252f4f3186e7e:4197a827a5860781e4fb236d3edb66ff5693e862c63e0e32b12d0914ecd0b23405914af4ac1fa63227593a227b6fb9dace7679a8ef601fb2b034c9f7aefbc33a";

const seedAccounts = [
  {
    id: ACCOUNT.collector_credential,
    issuer: "local:credential",
    accountId: USER_ID,
    providerId: "credential",
    userId: USER_ID,
    password: COLLECTOR_PASSWORD_HASH,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
] satisfies (typeof account.$inferInsert)[];

const seedAddresses = [
  {
    id: ADDRESS.collector_home,
    userId: USER_ID,
    label: "Casa",
    street: "Rua dos Discos",
    number: "33",
    neighborhood: "República",
    city: "São Paulo",
    state: "SP",
    zipCode: "01000-000",
    country: "BR",
  },
] satisfies NewAddress[];

// ---------------------------------------------------------------------------

async function loadCatalogSnapshot(): Promise<SeedCatalogSnapshot> {
  const raw = await readFile(CATALOG_PATH, "utf8");
  const snapshot = JSON.parse(raw) as SeedCatalogSnapshot;

  const coverProductIds = new Set(
    snapshot.productImages
      .filter((image) => image.position === 0)
      .map((image) => image.productId),
  );
  const albumIdsWithCover = new Set(
    snapshot.products
      .filter((product) => product.id && coverProductIds.has(product.id))
      .map((product) => product.albumId),
  );
  const albumsWithoutCover = snapshot.albums.filter(
    (album) => album.id && !albumIdsWithCover.has(album.id),
  );

  if (albumsWithoutCover.length > 0) {
    throw new Error(
      `Every seeded album must have a cover. Missing covers for: ${albumsWithoutCover
        .map((album) => album.id)
        .join(", ")}`,
    );
  }

  return snapshot;
}

const pool = new Pool({ connectionString: env.DATABASE_URL });
const database = drizzle(pool);

async function seed() {
  const catalog = await loadCatalogSnapshot();

  const seedArtists = catalog.artists;
  const seedAlbums = catalog.albums;
  const seedProducts: NewProduct[] = catalog.products.map((product) => ({
    ...product,
    createdAt: product.createdAt ? new Date(product.createdAt) : new Date(),
  }));
  const seedProductImages = catalog.productImages;
  const seedCategories = catalog.categories;
  const seedProductCategories = catalog.productCategories;
  const seedProductTags = catalog.productTags;
  const seedInventoryMovements = catalog.inventoryMovements;
  const seedFeaturedSections = catalog.featuredSections;
  const seedFeaturedItems = catalog.featuredItems;

  const artistIds = seedArtists
    .map((artist) => artist.id)
    .filter((id): id is string => Boolean(id));
  const albumIds = seedAlbums
    .map((album) => album.id)
    .filter((id): id is string => Boolean(id));
  const productIds = seedProducts
    .map((product) => product.id)
    .filter((id): id is string => Boolean(id));
  const categoryIds = seedCategories
    .map((category) => category.id)
    .filter((id): id is string => Boolean(id));
  const sectionIds = seedFeaturedSections
    .map((section) => section.id)
    .filter((id): id is string => Boolean(id));

  const sampleProducts = seedProducts.slice(0, ORDER_ITEM_IDS.length);
  const seedOrderItems: NewOrderItem[] = sampleProducts.map((product, idx) => ({
    id: ORDER_ITEM_IDS[idx]!,
    orderId: ORDER.seed_delivered,
    productId: product.id!,
    quantity: Math.max(1, ORDER_ITEM_IDS.length - idx),
    unitPrice: product.price,
  }));

  const orderTotal = seedOrderItems
    .reduce(
      (sum, item) => sum + Number.parseFloat(item.unitPrice) * item.quantity,
      0,
    )
    .toFixed(2);

  const seedOrders: NewOrder[] =
    seedOrderItems.length > 0
      ? [
          {
            id: ORDER.seed_delivered,
            userId: USER_ID,
            status: "delivered",
            total: orderTotal,
            addressId: ADDRESS.collector_home,
            createdAt: new Date("2026-08-25T15:00:00.000Z"),
          },
        ]
      : [];

  const seedReviews: NewReview[] = sampleProducts.map((product, idx) => ({
    id: SAMPLE_REVIEWS[idx]!.id,
    productId: product.id!,
    userId: USER_ID,
    rating: SAMPLE_REVIEWS[idx]!.rating,
    comment: SAMPLE_REVIEWS[idx]!.comment,
  }));

  await database.transaction(async (transaction) => {
    // 1. Remove registros antigos do catálogo que não existem mais no snapshot
    // (respeitando FKs com onDelete: "restrict" e índices únicos de slug/sku)
    if (productIds.length > 0) {
      await transaction
        .delete(cartItems)
        .where(notInArray(cartItems.productId, productIds));
      await transaction
        .delete(orderItems)
        .where(notInArray(orderItems.productId, productIds));
      await transaction
        .delete(inventoryMovements)
        .where(notInArray(inventoryMovements.productId, productIds));
      await transaction
        .delete(products)
        .where(notInArray(products.id, productIds));
    } else {
      await transaction.delete(cartItems);
      await transaction.delete(orderItems);
      await transaction.delete(inventoryMovements);
      await transaction.delete(products);
    }

    if (albumIds.length > 0) {
      await transaction.delete(albums).where(notInArray(albums.id, albumIds));
    } else {
      await transaction.delete(albums);
    }

    if (artistIds.length > 0) {
      await transaction
        .delete(artists)
        .where(notInArray(artists.id, artistIds));
    } else {
      await transaction.delete(artists);
    }

    if (categoryIds.length > 0) {
      await transaction
        .delete(categories)
        .where(notInArray(categories.id, categoryIds));
    } else {
      await transaction.delete(categories);
    }

    // 2. Upsert do novo catálogo a partir do seed-catalog.json
    if (seedArtists.length > 0) {
      await transaction
        .insert(artists)
        .values(seedArtists)
        .onConflictDoUpdate({
          target: artists.id,
          set: {
            name: sql`excluded."name"`,
            slug: sql`excluded."slug"`,
            imageUrl: sql`excluded."image_url"`,
            bio: sql`excluded."bio"`,
          },
        });
    }

    if (seedAlbums.length > 0) {
      await transaction
        .insert(albums)
        .values(seedAlbums)
        .onConflictDoUpdate({
          target: albums.id,
          set: {
            title: sql`excluded."title"`,
            artistId: sql`excluded."artist_id"`,
            releaseDate: sql`excluded."release_date"`,
            genre: sql`excluded."genre"`,
            description: sql`excluded."description"`,
          },
        });
    }

    if (seedProducts.length > 0) {
      await transaction
        .insert(products)
        .values(seedProducts)
        .onConflictDoUpdate({
          target: products.id,
          set: {
            albumId: sql`excluded."album_id"`,
            sku: sql`excluded."sku"`,
            format: sql`excluded."format"`,
            edition: sql`excluded."edition"`,
            price: sql`excluded."price"`,
            compareAtPrice: sql`excluded."compare_at_price"`,
            stockQuantity: sql`excluded."stock_quantity"`,
            isImported: sql`excluded."is_imported"`,
            createdAt: sql`excluded."created_at"`,
          },
        });
    }

    if (seedProductImages.length > 0) {
      await transaction
        .insert(productImages)
        .values(seedProductImages)
        .onConflictDoUpdate({
          target: [productImages.productId, productImages.position],
          set: {
            url: sql`excluded."url"`,
            altText: sql`excluded."alt_text"`,
          },
        });
    }

    if (seedCategories.length > 0) {
      await transaction
        .insert(categories)
        .values(seedCategories)
        .onConflictDoUpdate({
          target: categories.id,
          set: {
            name: sql`excluded."name"`,
            slug: sql`excluded."slug"`,
            type: sql`excluded."type"`,
          },
        });
    }

    if (productIds.length > 0) {
      await transaction
        .delete(productCategories)
        .where(inArray(productCategories.productId, productIds));
      if (seedProductCategories.length > 0) {
        await transaction
          .insert(productCategories)
          .values(seedProductCategories);
      }

      await transaction
        .delete(productTags)
        .where(inArray(productTags.productId, productIds));
      if (seedProductTags.length > 0) {
        await transaction.insert(productTags).values(seedProductTags);
      }
    }

    if (seedInventoryMovements.length > 0) {
      await transaction
        .insert(inventoryMovements)
        .values(seedInventoryMovements)
        .onConflictDoUpdate({
          target: inventoryMovements.id,
          set: {
            productId: sql`excluded."product_id"`,
            type: sql`excluded."type"`,
            quantity: sql`excluded."quantity"`,
            reason: sql`excluded."reason"`,
          },
        });
    }

    if (seedFeaturedSections.length > 0) {
      await transaction
        .insert(featuredSections)
        .values(seedFeaturedSections)
        .onConflictDoUpdate({
          target: featuredSections.id,
          set: {
            slug: sql`excluded."slug"`,
            title: sql`excluded."title"`,
            type: sql`excluded."type"`,
            position: sql`excluded."position"`,
          },
        });
    }

    if (sectionIds.length > 0) {
      await transaction
        .delete(featuredItems)
        .where(inArray(featuredItems.sectionId, sectionIds));
      if (seedFeaturedItems.length > 0) {
        await transaction.insert(featuredItems).values(seedFeaturedItems);
      }
    }

    // 3. Usuário, conta, endereço, pedido e reviews de exemplo
    await transaction
      .insert(user)
      .values(seedUsers)
      .onConflictDoUpdate({
        target: user.id,
        set: {
          name: sql`excluded."name"`,
          email: sql`excluded."email"`,
          emailVerified: sql`excluded."email_verified"`,
          lang: sql`excluded."lang"`,
          updatedAt: sql`excluded."updated_at"`,
        },
      });

    await transaction
      .insert(account)
      .values(seedAccounts)
      .onConflictDoUpdate({
        target: account.id,
        set: {
          password: sql`excluded."password"`,
          updatedAt: sql`excluded."updated_at"`,
        },
      });

    await transaction
      .insert(addresses)
      .values(seedAddresses)
      .onConflictDoUpdate({
        target: addresses.id,
        set: {
          userId: sql`excluded."user_id"`,
          label: sql`excluded."label"`,
          street: sql`excluded."street"`,
          number: sql`excluded."number"`,
          complement: sql`excluded."complement"`,
          neighborhood: sql`excluded."neighborhood"`,
          city: sql`excluded."city"`,
          state: sql`excluded."state"`,
          zipCode: sql`excluded."zip_code"`,
          country: sql`excluded."country"`,
        },
      });

    await transaction
      .delete(orderItems)
      .where(eq(orderItems.orderId, ORDER.seed_delivered));

    if (seedOrders.length > 0) {
      await transaction
        .insert(orders)
        .values(seedOrders)
        .onConflictDoUpdate({
          target: orders.id,
          set: {
            userId: sql`excluded."user_id"`,
            status: sql`excluded."status"`,
            total: sql`excluded."total"`,
            addressId: sql`excluded."address_id"`,
            createdAt: sql`excluded."created_at"`,
          },
        });

      await transaction
        .insert(orderItems)
        .values(seedOrderItems)
        .onConflictDoUpdate({
          target: orderItems.id,
          set: {
            orderId: sql`excluded."order_id"`,
            productId: sql`excluded."product_id"`,
            quantity: sql`excluded."quantity"`,
            unitPrice: sql`excluded."unit_price"`,
          },
        });
    }

    if (seedReviews.length > 0) {
      await transaction
        .insert(reviews)
        .values(seedReviews)
        .onConflictDoUpdate({
          target: [reviews.userId, reviews.productId],
          set: {
            rating: sql`excluded."rating"`,
            comment: sql`excluded."comment"`,
          },
        });
    }
  });

  return {
    artists: seedArtists.length,
    albums: seedAlbums.length,
    products: seedProducts.length,
    categories: seedCategories.length,
    reviews: seedReviews.length,
  };
}

try {
  const counts = await seed();
  console.info(
    `Seed completed: ${counts.artists} artists, ${counts.albums} albums, ${counts.products} products, ${counts.categories} categories, and ${counts.reviews} reviews.`,
  );
} catch (error) {
  console.error("Failed to seed the database.", error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
