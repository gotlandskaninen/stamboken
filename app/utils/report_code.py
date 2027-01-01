"""
The yearly report's personal link (step 3): one `report_access_code` per herd and round, its token and its validity.
The token is `mail.link_token("rapport", code.id)`: no code or hash of it is stored.
"""

from dataclasses import dataclass
from datetime import date, datetime, timezone

from peewee import JOIN, IntegrityError, fn

import utils.settings as settings
from utils.database import (
    DB_PROXY,
    Herd,
    Member,
    MemberPreviousAddress,
    Membership,
    ReportAccessCode,
    YearlyReportRound,
    YearlyReportRoundGenebank,
)
from utils.mail import link_token, verify_link


def invitation_members(now):
    """Main members with a login-valid address, preferring their current address."""
    current = (fn.COALESCE(fn.TRIM(Member.email), "") != "") & (
        Member.email_login_from.is_null() | (Member.email_login_from <= now)
    )
    previous = MemberPreviousAddress
    return (
        Member.select(
            Member,
            fn.COALESCE(previous.address, Member.email).alias("login_address"),
        )
        .join(Membership)
        .join_from(
            Member,
            previous,
            JOIN.LEFT_OUTER,
            on=(
                ~current
                & (previous.member == Member.id)
                & (previous.login_until > now)
                & (fn.TRIM(previous.address) != "")
            ),
        )
        .where(
            Member.role == "huvudmedlem",
            Member.end_date.is_null(),
            Membership.membership_status == "active",
            current | previous.id.is_null(False),
        )
        .order_by(Member.id, previous.id)
        .objects()
    )


def mail_addresses(member: Member, now) -> list[str]:
    """
    Where a mail to `member` may go now, the preferred first: the current address when it counts for login (no
    seven days' wait left, U8), then the earlier ones that still count. Only an address the login system gives to
    this member alone (login_code.login_holder: not an ended person, not a friexemplar's contact address, not one
    another member holds), and none for an inactive membership. Empty when none does: the mail is cancelled.
    """
    if member.end_date is not None or member.membership.membership_status == "inactive":
        return []
    current = (member.email or "").strip() and (member.email_login_from is None or member.email_login_from <= now)
    previous = MemberPreviousAddress.select(MemberPreviousAddress.address).where(
        MemberPreviousAddress.member == member.id,
        MemberPreviousAddress.login_until > now,
        fn.TRIM(MemberPreviousAddress.address) != "",
    )
    earlier = [row.address for row in previous.order_by(MemberPreviousAddress.id)]
    return [address for address in ([member.email] if current else []) + earlier if _owns(member, address)]


def _owns(member, address):
    from utils.login_code import login_holder  # pylint: disable=import-outside-toplevel  # it imports data_access

    holder = login_holder(address.strip().lower())
    return holder is not None and holder.id == member.id


def invitation_recipient(herd: Herd, *, now=None) -> Member | None:
    """
    FA11: who the herd's invitation goes to, and who a code must have been issued to: the active main member of the
    herd's membership (as inbox.herd_holder) with an address that counts for login now (its `login_address`). A
    pending or friexemplar membership, or one whose only address is still in its 7-day wait, gets no link.
    """
    return (
        invitation_members(now or datetime.now(timezone.utc))
        .join_from(Membership, Herd, on=(Herd.membership == Membership.id))
        .where(Herd.id == herd.id)
        .first()
    )


class StaleRecipient(Exception):
    """The member a code was to be issued to is not the herd's main member any more."""


_HERD_CODE_LOCK = 0x48424343  # "HBCC": classid of the advisory lock on a herd's access codes


def lock_herd_codes(herd: Herd) -> None:
    """
    Serializes issuing and replacing a herd's link (issue_code, new_link) until the transaction ends, taken before the
    recipient is read and before any revoke, so a stale selection cannot revoke the code of the member who replaced it.
    Lock order: this lock first, then code rows; the invitation job and new_link take the round row before it, as a
    moved end_date takes the row before the codes (arsrapport.follow_end_date). It is never taken under the report lock,
    and nothing holding it takes the report lock, so a submission (report lock, then FOR SHARE on its code row in
    _recheck_access) can wait for a revoke to commit but never form a cycle with it.
    """
    DB_PROXY.execute_sql("SELECT pg_advisory_xact_lock(%s, %s)", (_HERD_CODE_LOCK, herd.id))


def require_current(herd: Herd, member: Member) -> None:
    # Late import: inbox pulls in half the app, and arsrapport imports this module.
    import utils.inbox as inbox  # pylint: disable=import-outside-toplevel

    holder = inbox.herd_holder(herd.id)
    if holder is None or holder.id != member.id:
        raise StaleRecipient(f"member {member.id} is not herd {herd.id}'s main member")


def _active(herd, round_):
    return ReportAccessCode.get_or_none(
        ReportAccessCode.herd == herd.id, ReportAccessCode.round == round_.id, ReportAccessCode.revoked_at.is_null()
    )


def issue_code(herd: Herd, round_, member: Member, *, now: datetime) -> ReportAccessCode:
    """
    The herd's active code for the round, or a new one that expires on the round's end date. A code issued to an
    earlier main member is revoked and replaced, since refusal would reject it. Two calls at once: the partial unique
    index lets one insert win, and the other returns the winner's code.
    """
    with DB_PROXY.atomic():
        lock_herd_codes(herd)
        require_current(herd, member)  # before anything is revoked: a stale caller changes nothing
        code = _active(herd, round_)
        if code is not None and code.member_id != member.id:
            revoke(code, now=now)
            code = None
        if code is None:
            try:
                with DB_PROXY.atomic():  # a savepoint: the lost race leaves the transaction usable
                    code = ReportAccessCode.create(
                        herd=herd.id, round=round_.id, member=member.id, expires_at=round_.end_date, created_at=now
                    )
            except IntegrityError:
                code = _active(herd, round_)
                if code is None:
                    raise
        return code


def revoke(code: ReportAccessCode, *, now: datetime) -> None:
    ReportAccessCode.update(revoked_at=now).where(
        ReportAccessCode.id == code.id, ReportAccessCode.revoked_at.is_null()
    ).execute()
    code.revoked_at = code.revoked_at or now


def code_url(code: ReportAccessCode) -> str:
    return f"{settings.service.host.rstrip('/')}/rapport#{link_token('rapport', code.id)}"


def resolve(token: str) -> ReportAccessCode | None:
    code_id = verify_link("rapport", token)
    return ReportAccessCode.get_or_none(ReportAccessCode.id == code_id) if code_id else None


def _next_round_begun(round_, herd: Herd, today: date) -> bool:
    """A later round that the herd's genebank has activated has reached its first day."""
    return (
        YearlyReportRound.select()
        .join(YearlyReportRoundGenebank)
        .where(
            YearlyReportRoundGenebank.genebank == herd.genebank_id,
            YearlyReportRound.report_year > round_.report_year,
            YearlyReportRound.start_date <= today,
        )
        .exists()
    )


def refusal(code: ReportAccessCode, herd: Herd, *, today: date, for_read=False) -> str | None:
    """
    None when the code is valid (E4), else a reason for the log, never shown. Validity follows the round's end date
    (R10), not the column, and the recipient is the one the invitation would go to now (FA11). `for_read` asks whether
    the code opens the report to read: also after the end date, until the genebank's next round begins, and then
    also for a deactivated herd (#302). Never the answer to a write.
    """
    if code.revoked_at is not None:
        return "aterkallad"
    end_date = code.round.end_date
    closed = end_date is None or today > end_date
    reads = for_read and closed and end_date is not None and not _next_round_begun(code.round, herd, today)
    if closed and not reads:
        return "utgangen"
    if not herd.is_active and not reads:
        return "inaktiv"
    recipient = invitation_recipient(herd)
    if recipient is None:
        return "ingen_mottagare"
    if recipient.id != code.member_id:
        return "ny_huvudmedlem"
    return None


@dataclass(frozen=True)
class CodeActor:
    """A link standing in for a user wherever the report and the command layer name an actor."""

    code: ReportAccessCode
    id = None
    is_admin = False
    # frozensets, not tuples: roles_for does set arithmetic on them (R1, R1b).
    is_manager = frozenset()
    is_helper = frozenset()

    @property
    def access_code_id(self) -> int:
        return self.code.id

    @property
    def stand_in(self) -> int:
        """
        The account for a column that must hold one (buyer_contact.created_by_user_id). Never None for a write: a
        round without an activation is not open, so check() has refused it.
        """
        # imported here so the change also runs on v2.41.2, where the module does not import it
        from utils.database import (
            YearlyReportRoundGenebank,  # pylint: disable=import-outside-toplevel,redefined-outer-name,reimported
        )

        # shortcut: created_by_user_id får kontot som aktiverade rundan, byt till NULL när kolumnen får vara tom
        activations = YearlyReportRoundGenebank.select(YearlyReportRoundGenebank.activated_by).where(
            YearlyReportRoundGenebank.round == self.code.round_id,
            YearlyReportRoundGenebank.genebank == self.code.herd.genebank_id,
        )
        return activations.scalar()

    @property
    def username(self) -> str:
        return f"länk {self.code.herd.herd}/{self.code.round.report_year}"

    @property
    def accessible_genebanks(self) -> list[int]:
        """What number_check may name to the link: its herd's genebank, as for an owner of the herd (4b)."""
        return [self.code.herd.genebank_id]

    def owned_herd_ids(self) -> frozenset:
        return frozenset()

    def effective_herd_ids(self) -> frozenset:
        return frozenset()

    def can_edit(self, _) -> bool:
        return False


def actor_key(actor) -> tuple[str, int]:
    """R2: an actor is a user or a code, never compared by id alone."""
    code_id = getattr(actor, "access_code_id", None)
    return ("code", code_id) if code_id is not None else ("user", actor.id)
