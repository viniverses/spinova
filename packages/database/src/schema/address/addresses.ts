import { pgTable, text, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

import { user } from "../auth/user.ts";

export const addresses = pgTable(
  "addresses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    label: varchar("label", { length: 50 }).notNull(),
    street: text("street").notNull(),
    number: varchar("number", { length: 30 }).notNull(),
    complement: text("complement"),
    neighborhood: text("neighborhood"),
    city: text("city").notNull(),
    state: varchar("state", { length: 100 }).notNull(),
    zipCode: varchar("zip_code", { length: 20 }).notNull(),
    country: varchar("country", { length: 2 }).default("BR").notNull(),
  },
  (table) => [uniqueIndex("addresses_user_id_uidx").on(table.userId)],
);

export type Address = typeof addresses.$inferSelect;
export type NewAddress = typeof addresses.$inferInsert;
