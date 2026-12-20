"""
The certificate state of an individual, and the writes that move it between states.

The state is derived, never stored: `Individual.certificate` (paper number), `Individual.digital_certificate`
(digital number) and whether a `DigitalCertificateV2` row is current. Every writer derives the state before and
after its write and calls `check`; anything without a row in TRANSITIONS is refused (deny by default).
Pure module: no database imports, so the table can be tested and rendered on its own
(`python -m utils.certificate_lifecycle`).
"""

from dataclasses import dataclass
from enum import StrEnum


class CertState(StrEnum):
    NONE = "none"
    PAPER = "paper"
    DIGITAL_NUMBER = "digital_number"  # a digital number and no current PDF row: v1 certificates
    DIGITAL = "digital"  # a digital number and a current PDF row


class Event(StrEnum):
    REGISTER_WITH_PAPER = "register_with_paper"  # the paper number written when the rabbit is created
    ASSIGN_PAPER = "assign_paper"  # AssignPaperCertificate; retires the digital certificate
    CLEAR_PAPER = "clear_paper"  # AssignPaperCertificate with a blank number, as the legacy form sends it
    ISSUE_NUMBER = "issue_number"  # IssueDigitalCertificate / assign_certificate_number; clears the paper number
    ISSUE_PDF = "issue_pdf"  # generate_and_store: the new current row; first issue and re-issue alike
    REVOKE = "revoke"  # UndoRegistration: the current PDF row is retired, the digital number stays
    REINSTATE = "reinstate"  # undo_correction: the row a correction replaced is current again (#593)


@dataclass(frozen=True)
class Transition:
    source: CertState
    event: Event
    target: CertState


S = CertState
TRANSITIONS: tuple[Transition, ...] = (
    Transition(S.NONE, Event.REGISTER_WITH_PAPER, S.PAPER),
    *[Transition(s, Event.ASSIGN_PAPER, S.PAPER) for s in S],
    # A blank number removes a paper number and nothing else: a digital certificate stays as it is.
    Transition(S.PAPER, Event.CLEAR_PAPER, S.NONE),
    *[Transition(s, Event.CLEAR_PAPER, s) for s in (S.NONE, S.DIGITAL_NUMBER, S.DIGITAL)],
    Transition(S.NONE, Event.ISSUE_NUMBER, S.DIGITAL_NUMBER),
    Transition(S.PAPER, Event.ISSUE_NUMBER, S.DIGITAL_NUMBER),
    Transition(S.DIGITAL_NUMBER, Event.ISSUE_PDF, S.DIGITAL),
    Transition(S.DIGITAL, Event.ISSUE_PDF, S.DIGITAL),
    Transition(S.DIGITAL, Event.REVOKE, S.DIGITAL_NUMBER),
    Transition(S.DIGITAL, Event.REINSTATE, S.DIGITAL),
)

# Event -> (what writes it, who may trigger it), for the rendered document.
_ISSUERS = (
    "den som har tillgång till uppfödarbesättningen (ägare, huvudmedlem, familj, skötare); inte manager eller admin"
)
EVENTS = {
    Event.REGISTER_WITH_PAPER: ("POST /api/v2/individual med pappersintyg", "den som registrerar kaninen"),
    Event.ASSIGN_PAPER: (
        "`AssignPaperCertificate` (PATCH /api/individual, PATCH /api/individual/{number})",
        "manager, admin; ägare bara utan intyg",
    ),
    Event.CLEAR_PAPER: (
        "`AssignPaperCertificate` med tomt nummer (samma anrop)",
        "manager, admin; ägare bara utan intyg",
    ),
    Event.ISSUE_NUMBER: (
        "`IssueDigitalCertificate`, `assign_certificate_number`",
        _ISSUERS,
    ),
    Event.ISSUE_PDF: (
        "`generate_and_store` (POST /api/v2/certificates/issue, PATCH .../update, POST .../correct)",
        f"{_ISSUERS}; en rättelse (POST .../correct, #375): genbanksansvarig för genbanken och admin, med uppfödaren"
        " kvar som intygare",
    ),
    Event.REVOKE: (
        "`UndoRegistration` (POST /api/v2/individual/{id}/undo-registration)",
        "den som registrerade inom 7 dagar; genbanksansvarig och admin med skäl",
    ),
    Event.REINSTATE: (
        "`undo_correction` (POST /api/v2/certificates/correct/{number}/undo, #593)",
        "den som rättade inom 7 dagar; genbanksansvarig för genbanken och admin med skäl",
    ),
}


def state_of(certificate, digital_certificate, has_current_v2) -> CertState:
    """The state of the three columns; raises on a combination no state allows."""
    paper, digital = bool(certificate), digital_certificate is not None
    if paper and digital:
        raise ValueError("Both a paper and a digital certificate number are set")
    if has_current_v2 and not digital:
        raise ValueError("A current digital certificate row without a digital certificate number")
    if paper:
        return CertState.PAPER
    if digital:
        return CertState.DIGITAL if has_current_v2 else CertState.DIGITAL_NUMBER
    return CertState.NONE


def next_state(state: CertState, event: Event) -> CertState:
    """The state after `event`; raises when the table has no row for it."""
    for row in TRANSITIONS:
        if row.source == state and row.event == event:
            return row.target
    raise ValueError(f"{event} is not allowed from the certificate state {state}")


def check(before: CertState | None, event: Event, after: CertState | None) -> None:
    """A writer's own check: the state it left must be the one the table gives. A mismatch is a programming error.

    `None` is a combination no state allows: both numbers (the old backend), or a current PDF row whose number
    was lost. The table cannot say where a writer that starts there ends, so it is not judged; a writer that
    starts in a state must end in one.
    """
    if before is not None and (after is None or next_state(before, event) != after):
        raise AssertionError(f"{event} took the certificate from {before} to {after}")


def render_mermaid() -> str:
    """The table as a markdown document with one Mermaid state diagram, parallel edges merged."""
    edges: dict[tuple[CertState, CertState], list[Event]] = {}
    for row in TRANSITIONS:
        edges.setdefault((row.source, row.target), []).append(row.event)
    lines = [
        "# Intygets tillstånd för en individ",
        "",
        "Genererad av `python -m utils.certificate_lifecycle` ur `TRANSITIONS` i "
        "`app/utils/certificate_lifecycle.py`. Ändra inte för hand.",
        "",
        "```mermaid",
        "stateDiagram-v2",
        f"    [*] --> {CertState.NONE}",
        *[f"    {src} --> {dst}: {', '.join(events)}" for (src, dst), events in edges.items()],
        "```",
        "",
        "| Händelse | Skrivs av | Vem |",
        "|---|---|---|",
        *[f"| `{event}` | {writer} | {who} |" for event, (writer, who) in EVENTS.items()],
    ]
    return "\n".join(lines) + "\n"


if __name__ == "__main__":
    print(render_mermaid(), end="")
