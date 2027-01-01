import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@/i18n";
import { RabbitFacts } from "@/components/individual/RabbitFacts";
import type { Individual } from "@/redux/api/apiSlice";

afterEach(cleanup);

const rabbit = { id: 1, number: "G1-2301", alive: true } as Individual;
const rows = () =>
  [...document.querySelectorAll("dl > div")].map((row) =>
    [...row.children].map((cell) => cell.textContent).join(": "),
  );

describe("RabbitFacts", () => {
  it("säger att intyget är fel, och att en försäljning utan intyg inte är verifierad (#870)", () => {
    const facts = (over: Partial<Individual>) => {
      render(
        <RabbitFacts
          rabbit={
            {
              ...rabbit,
              herd: { herd: "G1", herd_name: "", id: 1 },
              origin_herd: { herd: "G1", herd_name: "", id: 1 },
              ...over,
            } as Individual
          }
          certificate={null}
        />,
      );
      const [first] = rows();
      cleanup();
      return first;
    };
    const wrong = "Pappersintyget är fel. Vi väntar på ett rättat intyg.";
    const unverified =
      " Försäljningen är registrerad, men inte verifierad förrän intyget är rättat.";
    const sold = { origin_herd: { herd: "G2", herd_name: "", id: 2 } };
    expect(facts({ paper_certificate_warning: "vantar" })).toBe(
      `Intyg: Inget intyg${wrong}`,
    );
    expect(facts({ paper_certificate_warning: "vantar", ...sold })).toBe(
      `Intyg: Inget intyg${wrong}${unverified}`,
    );
    expect(
      facts({
        paper_certificate_warning: "vantar",
        certificate: "12",
        ...sold,
      }),
    ).toBe(`Intyg: Pappersintyg 12${wrong}`);
    expect(facts({ paper_certificate_warning: "fel" })).toBe(
      "Intyg: Inget intygPappersintyget var fel och är inte rättat.",
    );
    expect(facts(sold)).toBe("Intyg: Inget intyg");
    // sold outside the genebank, where no certificate is needed
    expect(
      facts({
        paper_certificate_warning: "vantar",
        ...sold,
        herd: { herd: "GX1", herd_name: "", id: 3 },
      }),
    ).toBe(`Intyg: Inget intyg${wrong}`);
  });

  it("säger åt uppfödaren, och bara uppfödaren, att skicka in ett rättat intyg (#870)", () => {
    const own = {
      ...rabbit,
      herd: { herd: "G2" },
      origin_herd: { herd: "G2" },
    } as Individual;
    const wrong = { ...own, paper_certificate_warning: "vantar" } as const;
    render(<RabbitFacts rabbit={wrong} certificate={null} />);
    expect(screen.queryByText(/Rätta det/)).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    cleanup();
    render(<RabbitFacts rabbit={wrong} certificate={null} myHerds={["G2"]} />);
    screen.getByText(
      /^Pappersintyget är fel\. Rätta det och skicka in ett nytt foto\.$/,
    );
    expect(
      screen
        .getByRole("link", { name: "Ladda upp intyg" })
        .getAttribute("href"),
    ).toBe("/stamboken/inskick/ny?herd=G2");
    cleanup();
    // sold: the paper went with it, so only the breeder is told to agree with the buyer
    const sold = {
      ...wrong,
      herd: { herd: "G3" },
      origin_herd: { herd: "G2" },
    } as Individual;
    render(<RabbitFacts rabbit={sold} certificate={null} myHerds={["G2"]} />);
    screen.getByText(
      /^Något på pappersintyget är fel\. Köparen har originalet\. Svara på vårt mejl om vad som är rätt\. Försäljningen är registrerad, men inte verifierad förrän intyget är rättat\.$/,
    );
    cleanup();
    // the breeder has answered, and the one who has the paper knows what to correct
    render(
      <RabbitFacts
        rabbit={{ ...sold, paper_certificate_told: true }}
        certificate={null}
        myHerds={["G2"]}
      />,
    );
    screen.getByText(
      /^Pappersintyget är fel\. Vi väntar på ett rättat intyg\./,
    );
    expect(screen.queryByRole("link")).toBeNull(); // #879: the breeder has no paper to send in
    cleanup();
    render(<RabbitFacts rabbit={sold} certificate={null} />);
    expect(screen.queryByText(/Köparen har originalet/)).toBeNull();
    cleanup();
    const sent = { ...own, paper_certificate_warning: "kontrolleras" };
    render(
      <RabbitFacts
        rabbit={sent as Individual}
        certificate={null}
        myHerds={["G2"]}
      />,
    );
    screen.getByText("Ett rättat intyg har kommit in. Vi kontrollerar det.");
    expect(screen.queryByRole("link")).toBeNull();
    cleanup();
    // sent from this page, and not compared yet: nothing more to send
    const waits = {
      ...own,
      paper_certificate_warning: "fel",
      paper_certificate_photo: "vantar",
    } as Individual;
    render(<RabbitFacts rabbit={waits} certificate={null} myHerds={["G2"]} />);
    screen.getByText("Pappersintyget var fel och är inte rättat.");
    expect(screen.queryByRole("link")).toBeNull();
    cleanup();
    render(<RabbitFacts rabbit={own} certificate={null} myHerds={["G2"]} />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("säger åt den som har köpt kaninen att vänta, och sedan att rätta originalet (#879)", () => {
    const facts = (over: Partial<Individual>) => {
      cleanup();
      const sold = {
        ...rabbit,
        certificate: "12",
        herd: { herd: "G3" },
        origin_herd: { herd: "G2" },
        ...over,
      } as Individual;
      render(<RabbitFacts rabbit={sold} certificate={null} myHerds={["G3"]} />);
      return rows()[0];
    };
    expect(facts({ paper_certificate_warning: "vantar" })).toContain(
      "Något på pappersintyget är fel. Vi frågar uppfödaren vad som är rätt. Vänta med att rätta: vi mejlar dig när vi vet.",
    );
    expect(screen.queryByRole("link")).toBeNull();
    // the case is closed: nobody asks the breeder any more
    expect(facts({ paper_certificate_warning: "fel" })).toContain(
      "Pappersintyget var fel och är inte rättat.",
    );
    for (const warning of ["vantar", "fel"] as const) {
      expect(
        facts({
          paper_certificate_warning: warning,
          paper_certificate_told: true,
        }),
      ).toContain(
        "Rätta originalet så som det står i vårt mejl. Ladda sedan upp ett foto av det.",
      );
      expect(
        screen
          .getByRole("link", { name: "Ladda upp intyg" })
          .getAttribute("href"),
      ).toBe("/stamboken/inskick/ny?herd=G3");
    }
    expect(
      facts({
        paper_certificate_warning: "kontrolleras",
        paper_certificate_told: true,
      }),
    ).toContain("Ett rättat intyg har kommit in. Vi kontrollerar det.");
  });

  it("visar bara det som är ifyllt, inga tomma rader", () => {
    render(<RabbitFacts rabbit={rabbit} certificate={null} />);
    expect(rows()).toEqual(["Intyg: Inget intyg"]);
    cleanup();
    render(
      <RabbitFacts
        rabbit={
          {
            ...rabbit,
            certificate: "12",
            paper_certificate_checked: "2026-11-25T23:30:00+00:00", // the 26th in Sweden
            death_note: "Ålder",
            eye_color: "Brun",
            hair_notes: "Lång",
            weights: [
              { date: "2023-09-01", weight: 2.8 },
              { date: "2024-03-15", weight: 3.2 },
            ],
            bodyfat: [{ date: "2024-03-15", bodyfat: "low" }],
            notes: "Snäll",
          } as Individual
        }
        certificate={null}
      />,
    );
    expect(rows()).toEqual([
      "Intyg: Pappersintyg 12Kontrollerat 2026-11-26",
      "Anteckningar: Snäll",
      "Dödsorsak: Ålder",
      "Ögonfärg: Brun",
      "Hårlag: Lång",
      "Vikt: 3.2 kg (2024-03-15)",
      "Hull: Mager (2024-03-15)",
    ]);
  });

  it("öppnar formuläret vid det första som saknas, och räknar inte hårlag och färganteckning", () => {
    const onFillIn = vi.fn();
    render(
      <RabbitFacts
        rabbit={{ ...rabbit, eye_color: "Brun" }}
        certificate={null}
        onFillIn={onFillIn}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Fyll i 2 uppgifter som saknas" }),
    );
    expect(onFillIn).toHaveBeenCalledWith("claw_color");
  });

  it.each([
    ["en läsare", rabbit, undefined],
    ["en död kanin", { ...rabbit, alive: false }, vi.fn()],
  ])("tjatar inte på %s om det som saknas", (_, shown, onFillIn) => {
    render(
      <RabbitFacts rabbit={shown} certificate={null} onFillIn={onFillIn} />,
    );
    expect(screen.queryByRole("button", { name: /^Fyll i/ })).toBeNull();
  });

  it("har anteckningarna direkt under intyget, också när det inte står något där (drift #234)", () => {
    const onFillIn = vi.fn();
    render(
      <RabbitFacts rabbit={rabbit} certificate={null} onFillIn={onFillIn} />,
    );
    expect(rows()[1]).toBe("Anteckningar: Skriv en anteckning");
    fireEvent.click(
      screen.getByRole("button", { name: "Skriv en anteckning" }),
    );
    expect(onFillIn).toHaveBeenCalledWith("notes");
    cleanup();
    render(<RabbitFacts rabbit={rabbit} certificate={null} />); // a reader
    expect(rows()).toEqual(["Intyg: Inget intyg"]);
  });

  it("a digital certificate whose number was lost is still a certificate", () => {
    const current = { verification_token: "t", issued_at: "2026-01-01" };
    render(
      <RabbitFacts
        rabbit={{ ...rabbit, certificate: null, current_certificate: current }}
        certificate={null}
      />,
    );
    expect(screen.getByText("Digitalt intyg, numret saknas")).toBeDefined();
  });
});
