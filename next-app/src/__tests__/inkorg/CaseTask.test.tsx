import "@testing-library/jest-dom/vitest";
import "@/i18n";
import i18n from "i18next";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ModeProvider } from "@/lib/mode-context";
import { CaseTask } from "@/app/(app)/stamboken/(dashboard)/inkorg/CaseTask";
import {
  queueSubject,
  type InboxDetail,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

afterEach(cleanup);

const manager = { id: 1, is_manager: [1], is_admin: false };
const helper = { id: 2, is_manager: null, is_admin: false };
const photo = {
  id: 12,
  kind: "kontroll",
  ref_type: "individual",
  ref_id: 5,
  rabbit_number: "G1274-2511",
  genebank_id: 1,
  herd: "G9001",
  closed_at: null,
} as unknown as InboxDetail;
const item = (changes: Record<string, unknown>) =>
  ({ ...photo, ...changes }) as InboxDetail;
const notice = {
  ref_type: "kopanmalan",
  // renumbered since the notice: the sale opens on the number the rabbit has now
  ref_data: { number: "G1274-2510", from_herd: "G9002", date: "2026-05-14" },
};

const view = (
  changes: Record<string, unknown> = {},
  user: typeof manager | typeof helper = manager,
  myGenebanks = [1],
) =>
  render(
    <ModeProvider mode="prod">
      <CaseTask item={item(changes)} user={user} myGenebanks={myGenebanks} />
    </ModeProvider>,
  );

describe("queueSubject for a case (#697)", () => {
  const t = i18n.getFixedT("sv");
  it.each([
    ["individual", "Jämför intyget med G1274-2511", "Jämför ett pappersintyg"],
    ["kopanmalan", "Anmält köp: G1274-2511", "Anmält köp"],
    [
      "sale_proposal",
      "Försäljning i årsrapporten: G1274-2511",
      "Försäljning i årsrapporten",
    ],
    [
      "forsaljningsbegaran",
      "Försäljningsbegäran: G1274-2511",
      "Försäljningsbegäran",
    ],
  ])("%s names the case and the rabbit", (ref_type, title, bare) => {
    // a reply's subject never takes the title's place
    const row = { kind: "kontroll", subject: "Re: hej", ref_type };
    expect(queueSubject({ ...row, rabbit_number: "G1274-2511" }, t)).toBe(
      title,
    );
    expect(queueSubject({ ...row, rabbit_number: null }, t)).toBe(bare);
  });
});

describe("CaseTask", () => {
  it.each([
    [{}, /registrerat kaninen från ett foto/],
    [{ registered: { existing: true } }, /från kaninens sida/],
  ])("leaves a photo's button to the controls that take it: %o", (c, text) => {
    view(c);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it.each([
    [
      "a purchase",
      notice,
      /Registrera försäljningen\./,
      "Registrera försäljningen",
      "/stamboken/individ/G1274-2511?salj=1&till=G9001&datum=2026-05-14&miljo=prod",
    ],
    [
      "a purchase whose sale waits",
      { ...notice, report_year: 2025 },
      /säljarens försäljning väntar/,
      "Öppna statusvyn",
      "/stamboken/arsrapport/status/2025?genebank_id=1",
    ],
    [
      "an undone registration's photo",
      { rabbit_number: null },
      /finns inte längre/,
      "Öppna ärendet",
      "/stamboken/inkorg/12",
    ],
    [
      "a proposed sale",
      { ref_type: "sale_proposal", report_year: 2025 },
      /Godkänn eller avvisa den i statusvyn/,
      "Öppna statusvyn",
      "/stamboken/arsrapport/status/2025?genebank_id=1",
    ],
    [
      "a sale request",
      { ref_type: "forsaljningsbegaran", sale_request: { decides: true } },
      /Godkänn eller avvisa begäran/,
      "Öppna ärendet",
      "/stamboken/inkorg/12",
    ],
  ])("says what to do with %s", (_, changes, text, button, href) => {
    view(changes);
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: button })).toHaveAttribute(
      "href",
      href,
    );
  });

  it.each([
    [notice],
    [{ ...notice, report_year: 2025 }],
    [{ ref_type: "sale_proposal", report_year: 2025 }],
    [{ ref_type: "forsaljningsbegaran", sale_request: { decides: false } }],
  ])("leaves what is the manager's to the manager: %o", (changes) => {
    view(changes, helper);
    expect(screen.getByText(/Genbanksansvarig/)).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it.each([
    ["a closed case", { closed_at: "2026-11-24T10:00:00Z" }, [1]],
    ["one who only reads", {}, [2]],
    ["a mail", { kind: "mail", ref_type: null }, [1]],
  ])("asks nothing of %s", (_, changes, myGenebanks) => {
    const { container } = view(changes, helper, myGenebanks);
    expect(container).toBeEmptyDOMElement();
  });
});
