import "@/i18n";
import i18n from "i18next";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  MailFacts,
  SenderUnconfirmed,
  ForwardedBy,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/MailFacts";
import { MailThread } from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/MailThread";
import {
  senderText,
  type InboxDetail,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

afterEach(cleanup);
const t = i18n.getFixedT("sv");

const item = (detail: Record<string, unknown>) =>
  ({
    events: [{ id: 1, at: "", kind: "inkommen", user: null, detail }],
  }) as unknown as InboxDetail;

describe("MailFacts", () => {
  it("renders a response from an older API without the new mail fields", () => {
    const mail = item({ not_saved: ["bilaga.txt"] });
    mail.kind = "mail";
    mail.message = "Se bilagan.";
    render(
      <>
        <MailThread item={mail} userId={7} t={t} lang="sv" />
        <dl>
          <MailFacts item={mail} />
        </dl>
      </>,
    );
    expect(screen.getByText("Se bilagan.")).toBeVisible();
    expect(screen.getByText("bilaga.txt")).toBeVisible();
    expect(screen.queryByText("Ämne")).toBeNull();
    expect(screen.queryByText("Nämnda kaniner")).toBeNull();
  });

  it("links to the rabbits the reader may see", () => {
    render(
      <dl>
        <MailFacts item={{ ...item({}), mentioned_individuals: ["G1-2112"] }} />
      </dl>,
    );
    expect(screen.getByText("Nämnda kaniner")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "G1-2112" })).toHaveAttribute(
      "href",
      "/stamboken/individ/G1-2112",
    );
  });

  it("shows the case a reply may be about and the files not stored", () => {
    render(
      <dl>
        <MailFacts
          item={item({
            documents: 1,
            maybe_item: 12,
            not_saved: ["brev.docx", "stor.jpg"],
          })}
        />
      </dl>,
    );
    expect(screen.getByRole("link", { name: "Ärende 12" })).toHaveAttribute(
      "href",
      "/stamboken/inkorg/12",
    );
    expect(screen.getByText("Sparades inte")).toBeInTheDocument();
    expect(screen.getByText("brev.docx")).toBeInTheDocument();
    expect(screen.getByText("stor.jpg")).toBeInTheDocument();
  });

  it.each(["inkommen", "svar"])(
    "shows why a file in %s was skipped",
    (kind) => {
      const mail = item({
        not_saved: ["logo.png"],
        not_saved_reasons: [
          { name: "logo.png", reason: "Bilden är för liten." },
        ],
      });
      mail.events[0].kind = kind;
      render(
        <dl>
          <MailFacts item={mail} />
        </dl>,
      );
      expect(
        screen.getByText("logo.png – Bilden är för liten."),
      ).toBeInTheDocument();
    },
  );

  it("shows nothing for an upload", () => {
    const { container } = render(
      <dl>
        <MailFacts item={item({ documents: 2 })} />
      </dl>,
    );
    expect(container.querySelector("dt")).toBeNull();
  });
});

describe("ForwardedBy", () => {
  const arrived = (detail: object | null, user: object | null = null) =>
    ({
      events: [{ id: 1, at: "", kind: "inkommen", user, detail }],
    }) as unknown as InboxDetail;
  it("names who forwarded the mail, and stays when the account is gone", () => {
    const { rerender } = render(
      <ForwardedBy
        item={arrived({ forwarded: true }, { id: 7, name: "Handläggare" })}
      />,
    );
    expect(
      screen.getByText("Vidarebefordrat av Handläggare"),
    ).toBeInTheDocument();
    rerender(<ForwardedBy item={arrived({ forwarded: true })} />);
    expect(screen.getByText("Vidarebefordrat")).toBeInTheDocument();
  });
  it("leaves the original sender as the sender", () => {
    const worker = { id: 7, name: "Handläggare" };
    const mail = {
      ...arrived({ forwarded: true }, worker),
      kind: "mail",
      sender: null,
      sender_address: "medlem@example.org",
    } as InboxDetail;
    expect(senderText(mail)).toBe("medlem@example.org");
  });
  it("shows nothing for an upload, whose event has a user too, or an ordinary mail", () => {
    const { container, rerender } = render(
      <ForwardedBy item={arrived({}, { id: 7, name: "Uppladdare" })} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(<ForwardedBy item={arrived(null)} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("SenderUnconfirmed", () => {
  const sender = (sender_authenticated: boolean | null) =>
    ({ sender_authenticated }) as InboxDetail;
  it("says so, and that no mail goes to the address, when it is false", () => {
    render(<SenderUnconfirmed item={sender(false)} />);
    expect(
      screen.getByText("Avsändaren är inte bekräftad"),
    ).toBeInTheDocument();
    expect(screen.getByText(/Inget mejl skickas/)).toBeInTheDocument();
  });
  it.each([true, null])("shows nothing for %s", (value) => {
    const { container } = render(<SenderUnconfirmed item={sender(value)} />);
    expect(container).toBeEmptyDOMElement();
  });
});
