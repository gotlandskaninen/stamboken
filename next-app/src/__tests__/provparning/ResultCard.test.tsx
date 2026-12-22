import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ResultCard } from "@/components/provparning/ResultCard";

afterEach(cleanup);

const animal = { number: null, name: null, f: null, mk: null, pedigree: null };

describe("ResultCard", () => {
  it("opens Avelsråd in a new tab, so the test mating stays", () => {
    render(
      <ResultCard
        result={
          {
            male: animal,
            offspring_f: 1,
            verdict: "good",
            common_ancestors: [],
          } as never
        }
        maleFallback="Oregistrerad hane"
        testId="result"
        thresholds={{ good_max: 4, check_max: 6 }}
        femaleSummary={animal as never}
      />,
    );
    const link = screen.getByRole("link", { name: "Avelsråd" });
    expect(link).toHaveAttribute("href", "/stamboken/avelsrad");
    expect(link).toHaveAttribute("target", "_blank");
  });
});
