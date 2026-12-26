import { describe, expect, it } from "vitest";
import { validateSlug } from "@/hooks/validateSlug";

const run = (slug: string) => (validateSlug as any)({ data: { slug } });

describe("validateSlug", () => {
  it.each(["G1274-2512", "g1274-2512", "M12-2301", "g1274-2512/"])(
    "refuses %s, the form of an individual number",
    (slug) => {
      expect(() => run(slug)).toThrow(/individual number/);
    },
  );

  it("refuses annonser, where the rabbit ads are", () => {
    expect(() => run("annonser")).toThrow(/reserved/);
  });

  it.each(["om-foreningen", "g1274", "g1274-2512-ny", "x1-2"])(
    "allows %s",
    (slug) => {
      expect(() => run(slug)).not.toThrow();
    },
  );
});
