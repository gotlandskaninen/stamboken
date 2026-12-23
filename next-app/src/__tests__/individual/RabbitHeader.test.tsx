import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@/i18n";
import type { RabbitAction } from "@/components/individual/MoreActions";
import { RabbitHeader } from "@/components/individual/RabbitHeader";
import type { Individual } from "@/redux/api/apiSlice";

afterEach(cleanup);

const rabbit = {
  id: 1,
  number: "G1-2301",
  name: "Saga",
  sex: "female",
  herd: { herd: "G1", herd_name: "Testgården", id: 1 },
  genebank_id: 1,
  birth_date: "2023-03-15",
  color: "Svart",
  color_id: 11,
  is_active: true,
  alive: true,
  rex: false,
} as Individual;

const show = (
  over: Partial<Individual> = {},
  props: Partial<React.ComponentProps<typeof RabbitHeader>> = {},
) =>
  render(
    <RabbitHeader
      rabbit={{ ...rabbit, ...over }}
      back={null}
      more={[]}
      {...props}
    />,
  );
const badges = () =>
  [...document.querySelectorAll(".sb-badge")].map((b) => b.textContent);
const sentence = () => document.querySelector("header p")?.textContent;

describe("RabbitHeader: vad kaninen är", () => {
  it("har födelsedatum, ålder och färg i en mening, och könet som märke", () => {
    show();
    expect(sentence()).toMatch(
      /^Född 2023-03-15 \(\d+ år( \d+ mån)?\), svart \(färg 11\)\.$/,
    );
    expect(badges()).toEqual(["♀Hona", "Aktiv"]);
  });

  it.each([
    [
      { digital_certificate: "100001", sex: "male" },
      ["♂Hane", "Aktiv", "✓ Intyg 100001"],
    ],
    [
      { certificate: "12", paper_certificate_checked: "2026-11-25T23:30:00Z" },
      ["♀Hona", "Aktiv", "Intyg 12", "Intyget kontrollerat"],
    ],
    [
      { origin_herd: { herd: "G2", herd_name: null, id: 2 } },
      ["♀Hona", "Aktiv", "Köpt · G2"],
    ],
    [
      { castration_date: "2024-09-01", is_active: false, sex: null },
      ["Okänt kön", "Inaktiv", "Kastrerad 2024-09-01"],
    ],
  ] as [Partial<Individual>, string[]][])("märken för %j", (over, expected) => {
    show(over);
    expect(badges()).toEqual(expected);
  });

  it("säger varför en kanin är inaktiv bara när servern har sagt det", () => {
    show({ is_active: false, inactive_reason: "herd" });
    expect(sentence()).toContain("Inaktiv: besättningen är inte aktiv.");
    cleanup();
    show({ is_active: false });
    expect(sentence()).not.toContain("Inaktiv");
  });

  it.each([
    [{ death_date: "2024-03-15" }, "(blev 1 år)", "Död 2024-03-15."],
    [
      { death_note: "2025, slaktad" },
      "(blev cirka 2 år",
      "Slaktad cirka 2025.",
    ],
    [{ death_note: "Rymde i juni" }, "Född 2023-03-15, svart", "Försvunnen."],
    [{ death_note: "Avlivad, sjuk" }, "Född 2023-03-15, svart", "Avlivad."],
  ] as [Partial<Individual>, string, string][])(
    "en död kanin: %j",
    (over, age, state) => {
      show({ ...over, alive: false, is_active: false });
      expect(sentence()).toContain(age);
      expect(sentence()).toContain(state);
      expect(badges()).not.toContain("Aktiv");
    },
  );

  it("har fotots tid som servern skrev den, så att server och webbläsare är överens", () => {
    show({ has_photo: true, updated_at: "2026-12-23T10:00:00" });
    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "/uppladdningar/kaniner/G1-2301.jpg?v=2026-12-23T10%3A00%3A00",
    );
    fireEvent.error(screen.getByRole("img"));
    expect(screen.getByText("Foto saknas")).toBeDefined();
  });
});

describe("RabbitHeader: vad man kan göra", () => {
  const provpara: RabbitAction = { label: "Provpara", href: "/provparning" };

  it("har Ändra uppgifter, Sälj och Rapportera död framme, inte i en meny", () => {
    const [onEdit, onSell, onReportDeath] = [vi.fn(), vi.fn(), vi.fn()];
    show({}, { onEdit, onSell, onReportDeath, more: [provpara] });
    fireEvent.click(screen.getByRole("button", { name: "Saga" }));
    fireEvent.click(screen.getByRole("button", { name: "Ändra uppgifter" }));
    expect(onEdit).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Sälj eller flytta" }));
    expect(onSell).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: "Rapportera död" }));
    expect(onReportDeath).toHaveBeenCalledOnce();
  });

  it("läsaren får sitt enda val som en länk, utan meny", () => {
    show({}, { more: [provpara] });
    expect(
      screen.getByRole("link", { name: "Provpara" }).getAttribute("href"),
    ).toBe("/provparning");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("flera val ligger under Mer", () => {
    const onClick = vi.fn();
    show({}, { more: [provpara, { label: "Ångra försäljning", onClick }] });
    fireEvent.click(screen.getByRole("button", { name: "Mer" }));
    expect(screen.getByRole("menuitem", { name: "Provpara" })).toBeDefined();
    fireEvent.click(
      screen.getByRole("menuitem", { name: "Ångra försäljning" }),
    );
    expect(onClick).toHaveBeenCalledOnce();
  });
});
