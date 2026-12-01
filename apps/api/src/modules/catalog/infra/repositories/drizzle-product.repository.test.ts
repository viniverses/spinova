import { describe, expect, it } from "vitest";

import { albums, products } from "@spinova/database";
import { buildOrderBy } from "./drizzle-product.repository.ts";

describe("buildOrderBy", () => {
  it("orders release_date_desc by albums.releaseDate descending with nulls last, then createdAt desc and id asc", () => {
    const clauses = buildOrderBy("release_date_desc");

    expect(clauses).toHaveLength(3);

    const [releaseClause, createdAtClause, idClause] = clauses;
    expect(releaseClause?.queryChunks).toContain(albums.releaseDate);
    expect(
      releaseClause?.queryChunks
        .map((chunk) =>
          typeof chunk === "object" && chunk !== null && "value" in chunk
            ? String((chunk as { value: unknown }).value)
            : "",
        )
        .join(""),
    ).toContain("desc nulls last");

    expect(createdAtClause?.queryChunks).toContain(products.createdAt);
    expect(idClause?.queryChunks).toContain(products.id);
  });
});
