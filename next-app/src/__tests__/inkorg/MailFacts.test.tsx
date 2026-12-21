import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import {
  MailFacts,
  MailThread,
  SenderUnconfirmed,
  ForwardedBy,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/[id]/MailFacts";
import {
  senderText,
  type InboxDetail,
} from "@/app/(app)/stamboken/(dashboard)/inkorg/lib";

afterEach(cleanup);

const item = (detail: Record<string, unknown>) =>
  ({
    events: [{ id: 1, at: "", kind: "inkommen", user: null, detail }],
  }) as unknown as InboxDetail;

describe("MailThread: questions and answers", () => {
  it("shows whom each question went to, by whom, how far its mail got, and whether it was answered", () => {
    const at = "2026-12-04T09:00:00+00:00";
    const handler = { id: 7, name: "Handläggare" };
    const thread = {
      kind: "mail",
      message: "Två intyg.",
      events: [
        { id: 1, at, kind: "inkommen", user: null, detail: {} },
        {
          id: 2,
          at,
          kind: "fraga",
          user: handler,
          detail: { text: "Vilket år?", to: "avsandaren" },
          mail: { name: null, herd: null, status: "sent" },
        },
        {
          id: 3,
          at,
          kind: "fraga",
          user: handler,
          detail: { text: "Vem är fadern?" }, // before #377: to the holder
          mail: { name: "Test Innehavare", herd: "G1", status: "bounced" },
        },
        // The sender answers question 2 late, after question 3 went.
        {
          id: 4,
          at,
          kind: "svar",
          user: null,
          detail: { text: "2025.", question: 2 },
        },
        // A reply to another of our mails (a request to complete) answers no question.
        {
          id: 5,
          at,
          kind: "svar",
          user: null,
          detail: { text: "Här är fotot.", question: null },
        },
        {
          id: 6,
          at,
          kind: "fraga",
          user: handler,
          detail: { text: "Godkänns färgen?", to: "genbanksansvarig" },
          mail: {
            name: "Ansvarig Ett, Ansvarig Två",
            herd: "G1",
            status: "sent",
          },
        },
        // The sender replies to the receipt, found by the case number alone:
        // no answer to a question that went to the managers.
        {
          id: 7,
          at,
          kind: "svar",
          user: null,
          detail: { text: "Ja." },
          from: "Test Avsändare",
        },
      ],
    } as unknown as InboxDetail;
    render(<MailThread item={thread} />);
    expect(screen.getByText(/^Till avsändaren · /)).toBeVisible();
    expect(
      screen.getByText("Handläggare · skickat", { exact: true }),
    ).toBeVisible();
    expect(screen.getByText("2025.")).toBeVisible();
    expect(screen.getByText(/^Till Test Innehavare \(G1\) · /)).toBeVisible();
    expect(
      screen.getByText("Handläggare · studsade · inget svar ännu"),
    ).toBeVisible();
    // The managers by their role and names, not by the item's herd.
    expect(
      screen.getByText(/^Till genbanksansvarig, Ansvarig Ett, Ansvarig Två · /),
    ).toBeVisible();
    expect(
      screen.getByText("Handläggare · skickat · inget svar ännu"),
    ).toBeVisible();
    expect(screen.getByText(/^Svar från Test Avsändare · /)).toBeVisible();
  });
});

describe("MailThread: a question from before #377", () => {
  it("still counts a reply found by the case number alone as its answer", () => {
    const at = "2026-11-20T09:00:00+00:00";
    const handler = { id: 7, name: "Handläggare" };
    const thread = {
      kind: "mail",
      message: "Ett intyg.",
      events: [
        {
          id: 1,
          at,
          kind: "fraga",
          user: handler,
          detail: { text: "Vem är fadern?" }, // no `to`, and its answer no `question`
          mail: { name: "Test Innehavare", herd: "G1", status: "sent" },
        },
        { id: 2, at, kind: "svar", user: null, detail: { text: "G1-2001." } },
      ],
    } as unknown as InboxDetail;
    render(<MailThread item={thread} />);
    expect(
      screen.getByText("Handläggare · skickat", { exact: true }),
    ).toBeVisible();
  });
});

describe("MailFacts", () => {
  it("renders a response from an older API without the new mail fields", () => {
    const mail = item({ not_saved: ["bilaga.txt"] });
    mail.kind = "mail";
    mail.message = "Se bilagan.";
    render(
      <>
        <MailThread item={mail} />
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

describe("MailThread", () => {
  it("keeps each subject with its own message", () => {
    const mail = item({ subject: "Första ämnet" });
    mail.kind = "meddelande";
    mail.message = "Första raden.\nAndra raden.";
    mail.events.push({
      id: 2,
      kind: "svar",
      at: "2026-11-24T10:00:00Z",
      user: null,
      detail: { subject: "Komplettering", text: "Svar på frågan." },
    });
    render(<MailThread item={mail} />);
    const [first, reply] = screen.getAllByRole("article");
    expect(
      screen.getByRole("heading", { level: 2, name: "Mejl" }),
    ).toBeVisible();
    expect(first).toHaveTextContent("ÄmneFörsta ämnet");
    expect(first.querySelector("p")?.textContent).toBe(mail.message);
    expect(screen.getByRole("heading", { name: /^Svar · / })).toBeVisible();
    expect(reply).toHaveTextContent("ÄmneKomplettering");
    expect(reply).toHaveTextContent("Svar på frågan.");
  });

  it("shows a subject without a body and hides a purged message", () => {
    const { rerender } = render(
      <MailThread item={item({ subject: "Intyg" })} />,
    );
    expect(screen.getByText("Intyg")).toBeVisible();
    rerender(<MailThread item={item({ documents: 1 })} />);
    expect(screen.queryByRole("region")).toBeNull();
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
