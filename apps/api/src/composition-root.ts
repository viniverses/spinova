import { createAiClient } from "@spinova/ai";
import { auth } from "@spinova/auth";
import { KNOWLEDGE_EMBEDDING_DIMENSIONS } from "@spinova/database";

import { createApp } from "./app.ts";
import {
  createAuthPlugin,
  type AuthPlugin,
} from "./http/plugins/better-auth.ts";
import {
  CreateAddressUseCase,
  DeleteAddressUseCase,
  GetAddressUseCase,
  UpdateAddressUseCase,
  createAddressRoutes,
} from "./modules/address/index.ts";
import { DrizzleAddressOrderLookup } from "./modules/address/infra/readers/drizzle-address-order.lookup.ts";
import { DrizzleAddressRepository } from "./modules/address/infra/repositories/drizzle-address.repository.ts";
import {
  AddToCartUseCase,
  GetCartUseCase,
  UpdateCartQuantityUseCase,
  createCartRoutes,
} from "./modules/cart/index.ts";
import { DrizzleCartRepository } from "./modules/cart/infra/repositories/drizzle-cart.repository.ts";
import { DrizzleCartReader } from "./modules/cart/infra/readers/drizzle-cart.reader.ts";
import { DrizzleCartCheckoutStore } from "./modules/cart/infra/transaction/drizzle-cart-checkout.store.ts";
import { DrizzleProductStockReader } from "./modules/cart/infra/readers/drizzle-product-stock.reader.ts";
import {
  CheckoutCartUseCase,
  createCheckoutRoutes,
  type CheckoutTransactionContext,
} from "./modules/checkout/index.ts";
import { DrizzleCheckoutTransaction } from "./modules/checkout/infra/transaction/drizzle-checkout-transaction.ts";
import {
  FindOrderByIdUseCase,
  ListOrdersUseCase,
  createOrderRoutes,
} from "./modules/order/index.ts";
import { DrizzleOrderRepository } from "./modules/order/infra/repositories/drizzle-order.repository.ts";
import { DrizzleOrderWriter } from "./modules/order/infra/transaction/drizzle-order.writer.ts";
import { DrizzleInventoryReservation } from "./modules/inventory/infra/transaction/drizzle-inventory.reservation.ts";
import { DrizzleDeliveryAddressReader } from "./modules/address/infra/readers/drizzle-delivery-address.reader.ts";
import type { DatabaseTransaction } from "./database/transaction.ts";
import { DefaultPricingPolicy } from "./modules/pricing/index.ts";
import {
  FindProductByIdUseCase,
  ListProductsUseCase,
  createProductRoutes,
} from "./modules/catalog/index.ts";
import { DrizzleProductRepository } from "./modules/catalog/infra/repositories/drizzle-product.repository.ts";
import {
  AddToWishlistUseCase,
  GetWishlistUseCase,
  RemoveFromWishlistUseCase,
  createWishlistRoutes,
} from "./modules/wishlist/index.ts";
import { DrizzleWishlistRepository } from "./modules/wishlist/infra/repositories/drizzle-wishlist.repository.ts";
import {
  ManageChatThreadsUseCase,
  StreamChatMessageUseCase,
  createChatRoutes,
} from "./modules/chat/index.ts";
import { SpinovaAiAdapter } from "./modules/chat/infra/ai/spinova-ai.adapter.ts";
import { ZodChatToolRegistry } from "./modules/chat/infra/ai/zod-chat-tool.registry.ts";
import { DrizzleChatThreadRepository } from "./modules/chat/infra/repositories/drizzle-chat-thread.repository.ts";
import { DrizzleKnowledgeRetriever } from "./modules/chat/infra/repositories/drizzle-knowledge.retriever.ts";
import { DrizzleChatUserContextReader } from "./modules/chat/infra/readers/drizzle-chat-user-context.reader.ts";
import { DrizzleChatCatalogReader } from "./modules/chat/infra/readers/drizzle-chat-catalog.reader.ts";

export const createCheckoutContext = (tx: DatabaseTransaction): CheckoutTransactionContext => {
  const cart = new DrizzleCartCheckoutStore(tx);
  const address = new DrizzleDeliveryAddressReader(tx);
  const inventory = new DrizzleInventoryReservation(tx);
  const order = new DrizzleOrderWriter(tx);
  return {
    getCartForUpdate: (userId) => cart.getCartForUpdate(userId),
    clearCart: (cartId) => cart.clearCart(cartId),
    getDeliveryAddress: (userId) => address.getDeliveryAddress(userId),
    reserveStock: (items) => inventory.reserveStock(items),
    recordInventoryMovements: (orderId, items) => inventory.recordInventoryMovements(orderId, items),
    createOrder: (input) => order.createOrder(input),
  };
};

export const createRouteModules = (
  authPlugin: AuthPlugin = createAuthPlugin(({ headers }) =>
    auth.api.getSession({ headers }),
  ),
) => {
  const productRepository = new DrizzleProductRepository();
  const wishlistRepository = new DrizzleWishlistRepository();
  const cartRepository = new DrizzleCartRepository();
  const cartReader = new DrizzleCartReader();
  const productStockReader = new DrizzleProductStockReader();
  const orderRepository = new DrizzleOrderRepository();
  const addressRepository = new DrizzleAddressRepository();
  const addressOrderLookup = new DrizzleAddressOrderLookup();
  const pricingCalculator = new DefaultPricingPolicy();
  const checkoutTransaction = new DrizzleCheckoutTransaction(createCheckoutContext);

  const listProducts = new ListProductsUseCase(productRepository);
  const findProductById = new FindProductByIdUseCase(productRepository);

  const getWishlist = new GetWishlistUseCase(wishlistRepository);
  const addToWishlist = new AddToWishlistUseCase(wishlistRepository);
  const removeFromWishlist = new RemoveFromWishlistUseCase(wishlistRepository);

  const getCart = new GetCartUseCase(cartReader, pricingCalculator);
  const addToCart = new AddToCartUseCase(cartRepository, productStockReader);
  const updateCartQuantity = new UpdateCartQuantityUseCase(
    cartRepository,
    productStockReader,
  );

  const listOrders = new ListOrdersUseCase(orderRepository);
  const findOrderById = new FindOrderByIdUseCase(orderRepository);

  const checkoutCart = new CheckoutCartUseCase(
    checkoutTransaction,
    pricingCalculator,
  );

  const getAddress = new GetAddressUseCase(addressRepository);
  const createAddress = new CreateAddressUseCase(addressRepository);
  const updateAddress = new UpdateAddressUseCase(addressRepository);
  const deleteAddress = new DeleteAddressUseCase(
    addressRepository,
    addressOrderLookup,
  );

  const aiClient = createAiClient();
  const aiAdapter = new SpinovaAiAdapter(aiClient);
  const chatToolRegistry = new ZodChatToolRegistry();
  const knowledgeRetriever = new DrizzleKnowledgeRetriever();
  const chatUserContext = new DrizzleChatUserContextReader();
  const chatCatalog = new DrizzleChatCatalogReader();
  const chatThreadRepository = new DrizzleChatThreadRepository();
  const manageChatThreads = new ManageChatThreadsUseCase(
    chatThreadRepository,
    chatCatalog,
  );
  const streamChatMessage = new StreamChatMessageUseCase({
    embedding: aiAdapter,
    knowledgeRetriever,
    userContext: chatUserContext,
    catalog: chatCatalog,
    llmChat: aiAdapter,
    toolRegistry: chatToolRegistry,
    threadStore: chatThreadRepository,
    expectedEmbeddingDimensions: KNOWLEDGE_EMBEDDING_DIMENSIONS,
  });

  return {
    productRoutes: createProductRoutes({
      listProducts,
      findProductById,
    }),
    wishlistRoutes: createWishlistRoutes({
      authPlugin,
      getWishlist,
      addToWishlist,
      removeFromWishlist,
    }),
    cartRoutes: createCartRoutes({
      authPlugin,
      getCart,
      addToCart,
      updateCartQuantity,
    }),
    orderRoutes: createOrderRoutes({
      authPlugin,
      listOrders,
      findOrderById,
    }),
    checkoutRoutes: createCheckoutRoutes({
      authPlugin,
      checkoutCart,
    }),
    addressRoutes: createAddressRoutes({
      authPlugin,
      getAddress,
      createAddress,
      updateAddress,
      deleteAddress,
    }),
    chatRoutes: createChatRoutes({
      authPlugin,
      streamChatMessage,
      manageChatThreads,
    }),
  };
};

export const createProductionApp = () => {
  const authPlugin = createAuthPlugin(({ headers }) =>
    auth.api.getSession({ headers }),
  );

  return createApp({
    authHandler: auth.handler,
    routeModules: createRouteModules(authPlugin),
  });
};
