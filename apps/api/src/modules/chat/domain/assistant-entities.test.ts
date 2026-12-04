import { describe, expect, it } from "vitest";

import { extractAssistantEntities } from "./assistant-entities.ts";

describe("extractAssistantEntities", () => {
  it("ignores policy bold terms and parenthetical prose em-dashes", () => {
    expect(
      extractAssistantEntities(
        "Você tem **7 dias corridos** para solicitar a **devolução** por **arrependimento**.",
      ),
    ).toEqual([]);
    expect(
      extractAssistantEntities(
        "As caixas Mailing Armor — feitas sob medida — protegem o disco.",
      ),
    ).toEqual([]);
  });

  it("extracts bolded and inline title-artist pairs cleanly", () => {
    expect(
      extractAssistantEntities(
        "Recomendo **Flower Boy — Tyler, The Creator** e **Rumours**.",
      ),
    ).toEqual(["Flower Boy — Tyler, The Creator", "Rumours"]);

    expect(
      extractAssistantEntities(
        "Separei **LP1** — **FKA twigs** para você conhecer.",
      ),
    ).toEqual(["LP1 — FKA twigs"]);
  });
});
