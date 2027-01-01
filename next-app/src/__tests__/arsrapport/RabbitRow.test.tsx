import React from "react";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  RabbitRow,
  type RabbitRowProps,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/RabbitRow";
import {
  EMPTY_ENTRY,
  PENDING_SALE_TEXT,
} from "@/app/(app)/stamboken/(dashboard)/arsrapport/lib";
import styles from "@/app/(app)/stamboken/(dashboard)/arsrapport/arsrapport.module.css";
import { rabbit } from "./fixtures";

afterEach(cleanup);

const props = (over: Partial<RabbitRowProps> = {}): RabbitRowProps => ({
  r: rabbit(1),
  entry: undefined,
  ending: false,
  year: 2026,
  canSell: true,
  done: false,
  onChange: vi.fn(),
  onSell: vi.fn(),
  onNextWeight: vi.fn(),
  ...over,
});

describe("RabbitRow", () => {
  it.each([
    ["Välj varför kaninen inte är vägd.", "", "Hann inte väga"],
    ["Vuxna kaniner behöver vikt eller Ej vägd.", null, "Vikt"],
  ])(
    "points a waiting rabbit, which has no `adult`, at what %s asks for (#654)",
    (error, ej_vagd, target) => {
      const { adult, ...waiting } = rabbit(1);
      void adult;
      const { container } = render(
        <RabbitRow
          {...props({
            r: waiting as RabbitRowProps["r"],
            entry: { ...EMPTY_ENTRY, val: "kvar", ej_vagd },
            error,
          })}
        />,
      );
      const need = container.querySelector("[data-need]");
      expect(need).toBe(
        target === "Vikt"
          ? screen.getByLabelText("Vikt")
          : screen.getByRole("button", { name: target }),
      );
    },
  );

  it("says a sale outside the genebank lacks its buyer only where Ändra can reach it (Opus on fynd G)", () => {
    const needs = "Fyll i köparen, eller välj såld utanför genbanken.";
    const entry = {
      ...EMPTY_ENTRY,
      val: "sald" as const,
      sald: { till: "utanfor", ar: 2026, manad: 6, dag: null, kopare: null },
    };
    render(<RabbitRow {...props({ entry, needsBuyer: true })} />);
    expect(screen.getByText(needs)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ändra" })).toBeTruthy();
    cleanup();
    render(
      <RabbitRow {...props({ entry, needsBuyer: true, canSell: false })} />,
    );
    expect(screen.queryByRole("button", { name: "Ändra" })).toBeNull();
    expect(screen.queryByText(needs)).toBeNull();
  });
  it("is a fieldset named by its heading with the number and the name, with three unchosen radios", () => {
    render(<RabbitRow {...props()} />);
    const group = screen.getByRole("group", { name: "G9001-1 Kanin1" });
    expect(group.tagName).toBe("FIELDSET");
    const radios = screen.getAllByRole("radio") as HTMLInputElement[];
    expect(radios.map((r) => r.parentElement?.textContent)).toEqual([
      "Finns kvar",
      "Död",
      "Såld",
    ]);
    expect(radios.some((r) => r.checked)).toBe(false);
  });

  it("shows a later death given without its day as its month only", () => {
    const later = { death_date: "2027-01-10", death_day_known: false };
    render(<RabbitRow {...props({ r: rabbit(1, later) })} />);
    expect(screen.getByText("Dödsfall registrerat januari 2027")).toBeTruthy();
    cleanup();
    render(
      <RabbitRow
        {...props({ r: rabbit(1, { ...later, death_day_known: true }) })}
      />,
    );
    expect(
      screen.getByText("Dödsfall registrerat 10 januari 2027"),
    ).toBeTruthy();
    cleanup();
    const yearOnly = { ...later, death_month_known: false }; // #167
    render(<RabbitRow {...props({ r: rabbit(1, yearOnly) })} />);
    expect(screen.getByText("Dödsfall registrerat 2027")).toBeTruthy();
  });

  it("opens the date for Död with no year chosen (Jonas 2026-12-05)", () => {
    const onChange = vi.fn();
    const { rerender } = render(<RabbitRow {...props({ onChange })} />);
    fireEvent.click(screen.getByLabelText("Död"));
    const patch = onChange.mock.calls[0][1];
    expect(patch.val).toBe("dod");
    expect(patch.dod.ar).toBeNull();
    rerender(<RabbitRow {...props({ entry: { ...EMPTY_ENTRY, ...patch } })} />);
    expect((screen.getByLabelText("År") as HTMLSelectElement).value).toBe("");
    expect(screen.getByLabelText("Månad (frivillig)")).toBeTruthy();
    expect(screen.getByText("Slaktad")).toBeTruthy();
  });

  it("offers every death year from the birth, with the month optional (#167)", () => {
    const dod = {
      ar: 2026,
      manad: null,
      dag: null,
      slaktad: false,
      anteckning: "",
    };
    const entry = { ...EMPTY_ENTRY, val: "dod" as const, dod };
    const years = () =>
      Array.from(
        (screen.getByLabelText("År") as HTMLSelectElement).options,
        (o) => o.value,
      );
    render(<RabbitRow {...props({ entry })} />); // born 2022
    expect(years()).toEqual([
      "",
      "2022",
      "2023",
      "2024",
      "2025",
      "2026",
      "2027",
    ]);

    expect(
      (screen.getByLabelText("Månad (frivillig)") as HTMLSelectElement).value,
    ).toBe("");
    cleanup();
    const young = rabbit(1, { birth_date: "2026-04-01" });
    render(<RabbitRow {...props({ entry, r: young })} />);
    expect(years()).toEqual(["", "2026", "2027"]);
    cleanup();
    const unknown = rabbit(1, {
      birth_date: null,
      last_reported: "2021-12-31",
    });
    render(<RabbitRow {...props({ entry, r: unknown })} />);
    expect(years()[1]).toBe("2021"); // after "Välj år"
    const day = () =>
      screen.getByLabelText("Dag (frivillig)") as HTMLInputElement;
    expect(day().disabled).toBe(true); // a day goes with its month
    cleanup();
    render(
      <RabbitRow
        {...props({ entry: { ...entry, dod: { ...dod, dag: 12 } } })}
      />,
    );
    expect(day().disabled).toBe(false); // an older draft's day can still be cleared
    cleanup();
    // a broken draft's year is shown first, not a list from it
    render(
      <RabbitRow {...props({ entry: { ...entry, dod: { ...dod, ar: 0 } } })} />,
    );
    expect(years()).toEqual([
      "",
      "0",
      "2022",
      "2023",
      "2024",
      "2025",
      "2026",
      "2027",
    ]);
  });

  it("clears the day with the month", () => {
    const onChange = vi.fn();
    const dod = { ar: 2026, manad: 3, dag: 4, slaktad: false, anteckning: "" };
    render(
      <RabbitRow
        {...props({ onChange, entry: { ...EMPTY_ENTRY, val: "dod", dod } })}
      />,
    );
    fireEvent.change(screen.getByLabelText("Månad (frivillig)"), {
      target: { value: "" },
    });
    expect(onChange.mock.calls[0][1].dod).toMatchObject({
      manad: null,
      dag: null,
    });
  });

  it("offers the weight, Ej vägd with its reasons, and the gram and range hints", () => {
    const onChange = vi.fn();
    render(
      <RabbitRow
        {...props({
          onChange,
          entry: { ...EMPTY_ENTRY, val: "kvar", vikt: "2800" },
        })}
      />,
    );
    expect(screen.getByText("Menade du 2,8 kg?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ja, 2,8 kg" }));
    expect(onChange).toHaveBeenCalledWith(1, { vikt: "2,8" });
    cleanup();
    render(
      <RabbitRow
        {...props({
          onChange,
          entry: { ...EMPTY_ENTRY, val: "kvar", vikt: "72" },
        })}
      />,
    );
    expect(screen.getByText("Menade du 7,2 kg?")).toBeTruthy();
    expect(screen.queryByText("Stämmer 72 kg?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Ja, 7,2 kg" }));
    expect(onChange).toHaveBeenLastCalledWith(1, { vikt: "7,2" });
    cleanup();
    render(
      <RabbitRow
        {...props({ entry: { ...EMPTY_ENTRY, val: "kvar", vikt: "7,2" } })}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ja, det stämmer" }));
    expect(screen.queryByText("Stämmer 7,2 kg?")).toBeNull();
    cleanup();
    render(
      <RabbitRow
        {...props({ entry: { ...EMPTY_ENTRY, val: "kvar", ej_vagd: "" } })}
      />,
    );
    for (const t of [
      "Hann inte väga",
      "Har ingen våg",
      "Dräktig eller digivande",
      "Annat …",
    ])
      expect(screen.getByRole("button", { name: t })).toBeTruthy();
  });

  it("shows Ej vägd and the chosen reason as chosen, not only in aria-pressed", () => {
    // vitest loads no CSS: the page's rules go in by hand, with the module's class names
    const css = fs.readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        "../../app/(app)/stamboken/(dashboard)/arsrapport/arsrapport.module.css",
      ),
      "utf8",
    );
    const sheet = document.createElement("style");
    sheet.textContent = css.replace(
      /\.([a-zA-Z][\w-]*)/g,
      (_, name: string) => `.${(styles as Record<string, string>)[name]}`,
    );
    document.head.append(sheet);
    render(
      <RabbitRow
        {...props({
          entry: { ...EMPTY_ENTRY, val: "kvar", ej_vagd: "Har ingen våg" },
        })}
      />,
    );
    const rules = [...sheet.sheet!.cssRules].filter(
      (r): r is CSSStyleRule => r instanceof CSSStyleRule,
    );
    sheet.remove();
    const styledBy = (name: string) => {
      const button = screen.getByRole("button", { name });
      return rules
        .filter((r) => {
          try {
            return button.matches(r.selectorText);
          } catch {
            return false; // :global() and the like
          }
        })
        .map((r) => r.selectorText);
    };
    // the chosen ones get a rule of their own, and it is the pressed one
    const unchosen = styledBy("Hann inte väga");
    for (const name of ["Ej vägd", "Har ingen våg"]) {
      const own = styledBy(name).filter((s) => !unchosen.includes(s));
      expect(own.length).toBeGreaterThan(0);
      for (const s of own) expect(s).toContain('[aria-pressed="true"]');
    }
  });

  it("shows an Annat reason that comes after the mount, as a local copy does", () => {
    const onChange = vi.fn();
    const at = (ej_vagd: string | null) =>
      props({ onChange, entry: { ...EMPTY_ENTRY, val: "kvar", ej_vagd } });
    const { rerender } = render(<RabbitRow {...at(null)} />);
    rerender(<RabbitRow {...at("Sjuk")} />);
    expect(
      screen
        .getByRole("button", { name: "Annat …" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    const field = screen.getByLabelText("Annat skäl") as HTMLInputElement;
    expect(field.value).toBe("Sjuk");
    // emptied to type another reason, the field stays
    fireEvent.change(field, { target: { value: "" } });
    rerender(<RabbitRow {...at(onChange.mock.lastCall![1].ej_vagd)} />);
    expect(screen.getByLabelText("Annat skäl")).toBeTruthy();
  });

  it("closes Annat when a later entry brings a preset reason", () => {
    // Codex on #436: mounted with "Sjuk", then a draft with "Har ingen våg"
    const at = (ej_vagd: string | null) =>
      props({ entry: { ...EMPTY_ENTRY, val: "kvar", ej_vagd } });
    const { rerender } = render(<RabbitRow {...at("Sjuk")} />);
    rerender(<RabbitRow {...at("Har ingen våg")} />);
    const pressed = screen
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-pressed") === "true")
      .map((b) => b.textContent);
    expect(pressed).toEqual(["Ej vägd", "Har ingen våg"]);
    expect(screen.queryByLabelText("Annat skäl")).toBeNull();
  });

  it("keeps the Annat field while the text typed in it matches a preset", () => {
    // Opus on #436: "Har ingen våg hemma" passes "Har ingen våg" on the way
    const onChange = vi.fn();
    const at = (ej_vagd: string | null) =>
      props({ onChange, entry: { ...EMPTY_ENTRY, val: "kvar", ej_vagd } });
    const { rerender } = render(<RabbitRow {...at("")} />);
    fireEvent.click(screen.getByRole("button", { name: "Annat …" }));
    rerender(<RabbitRow {...at("")} />);
    fireEvent.change(screen.getByLabelText("Annat skäl"), {
      target: { value: "Har ingen våg" },
    });
    rerender(<RabbitRow {...at(onChange.mock.lastCall![1].ej_vagd)} />);
    expect(screen.getByLabelText("Annat skäl")).toBeTruthy();
    // Codex on #436: only Annat is chosen, not the preset with the same words
    expect(
      screen
        .getByRole("button", { name: "Har ingen våg" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
    // a weight ends Annat: a later draft with the preset shows the preset
    fireEvent.change(screen.getByLabelText("Vikt"), {
      target: { value: "3" },
    });
    rerender(<RabbitRow {...at(null)} />);
    rerender(<RabbitRow {...at("Har ingen våg")} />);
    expect(screen.queryByLabelText("Annat skäl")).toBeNull();
  });

  it("sends Enter in the weight field on to the next one", () => {
    const onNextWeight = vi.fn();
    render(
      <RabbitRow
        {...props({ onNextWeight, entry: { ...EMPTY_ENTRY, val: "kvar" } })}
      />,
    );
    fireEvent.keyDown(screen.getByLabelText("Vikt"), { key: "Enter" });
    expect(onNextWeight).toHaveBeenCalledWith(1);
  });

  it("offers Ändra for a waiting sale, and not for one the link may not change", () => {
    const onSell = vi.fn();
    render(<RabbitRow {...props({ canSell: false, onSell })} />);
    fireEvent.click(screen.getByLabelText("Såld"));
    expect(onSell).toHaveBeenCalledWith(1);
    cleanup();
    const sold = {
      ...EMPTY_ENTRY,
      val: "sald" as const,
      sald: { till: "G9002", ar: 2026, manad: 10, dag: 3, kopare: null },
    };
    render(
      <RabbitRow
        {...props({ canSell: false, proposal: true, onSell, entry: sold })}
      />,
    );
    expect(screen.getByText(PENDING_SALE_TEXT)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ändra" }));
    expect(onSell).toHaveBeenCalledTimes(2);
    cleanup();
    // FB5: a sale the owner registered is not the link's to change
    render(<RabbitRow {...props({ canSell: false, entry: sold })} />);
    expect(screen.getByText("Såld till G9002, 3 oktober 2026")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ändra" })).toBeNull();
    expect(screen.queryByText(PENDING_SALE_TEXT)).toBeNull();
  });

  it("shows a kept ej_angiven and a rabbit counted by its move without asking", () => {
    render(
      <RabbitRow
        {...props({ entry: { ...EMPTY_ENTRY, val: "ej_angiven" } })}
      />,
    );
    expect(screen.getByText("Ej angiven på blanketten")).toBeTruthy();
    cleanup();
    render(
      <RabbitRow
        {...props({
          r: rabbit(2, {
            state: "via_flytt",
            later: { kind: "TRANSFER", date: "2027-01-03" },
          }),
        })}
      />,
    );
    expect(screen.getByText(/räknas via flytten/)).toBeTruthy();
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
  });

  it("shows a move the sale dialog gave without its day by its month", () => {
    const moved = (day_known: boolean) =>
      rabbit(2, {
        state: "via_flytt",
        later: { kind: "TRANSFER", date: "2027-01-31", day_known },
      });
    render(<RabbitRow {...props({ r: moved(false) })} />);
    expect(screen.getByText(/Flyttad januari 2027/)).toBeTruthy();
    cleanup();
    render(<RabbitRow {...props({ r: moved(true) })} />);
    expect(screen.getByText(/Flyttad 31 januari 2027/)).toBeTruthy();
  });

  it("marks a rabbit bought during the year, with the seller in the title (4a Task 5)", () => {
    render(
      <RabbitRow
        {...props({
          r: rabbit(1, { kopt: { datum: "2026-05-14", fran: "G9002" } }),
        })}
      />,
    );
    const badge = screen.getByText("Köpt 14 maj");
    expect(badge.getAttribute("title")).toBe("Köpt från besättning G9002");
    cleanup();
    render(
      <RabbitRow
        {...props({
          r: rabbit(1, { kopt: { datum: "2026-01-02", fran: "GX1" } }),
        })}
      />,
    );
    expect(screen.getByText("Köpt 2 januari").getAttribute("title")).toBe(
      "Köpt tillbaka från någon utanför genbanken",
    );
    cleanup();
    render(<RabbitRow {...props()} />);
    expect(screen.queryByText(/^Köpt/)).toBeNull();
  });
});

it("takes the typed kg out of the field on blur, which has its own (#562)", () => {
  const onChange = vi.fn();
  const entry = { ...EMPTY_ENTRY, val: "kvar" as const, vikt: "2,8 kg" };
  render(<RabbitRow {...props({ entry, onChange })} />);
  fireEvent.blur(screen.getByLabelText("Vikt"));
  expect(onChange).toHaveBeenCalledWith(1, { vikt: "2,8" });
});

it("holds the note for a half typed decimal until the field is left (#562)", () => {
  const entry = { ...EMPTY_ENTRY, val: "kvar" as const, vikt: "2," };
  render(<RabbitRow {...props({ entry })} />);
  const note = () =>
    screen.queryByText("Ange vikten i kilo, till exempel 2,8.");
  const input = screen.getByLabelText("Vikt");
  fireEvent.focus(input);
  expect(note()).toBeNull();
  fireEvent.blur(input);
  expect(note()).toBeTruthy();
});

it("says at the row why a weight cannot be read (#562)", () => {
  const entry = { ...EMPTY_ENTRY, val: "kvar" as const, vikt: "ca 3" };
  render(<RabbitRow {...props({ entry })} />);
  const input = screen.getByLabelText("Vikt");
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(input.getAttribute("aria-describedby")).toBeTruthy();
  expect(
    screen.getByText("Ange vikten i kilo, till exempel 2,8."),
  ).toBeTruthy();
});
