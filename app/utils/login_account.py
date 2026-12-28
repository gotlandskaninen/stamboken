"""Account creation after a person in the matrikel has proved control of a login address."""

import os
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from uuid import uuid4

import requests
from flask import current_app, session
from peewee import fn

from utils import data_access, login_code, matrikel, settings
from utils.database import DB_PROXY, AccountRulesSnapshot, Herd, HerdAccessGrant, Member, User
from utils.mail import address_hash

PENDING_FOR = timedelta(minutes=15)


class InvalidPending(Exception):
    """The proof has expired or its member, address or instance changed."""


class AccountConflict(Exception):
    """An account may already belong to this member."""


class RulesUnavailable(Exception):
    """The CMS has no readable published rules."""


class RulesChanged(Exception):
    """The current publication differs from the one displayed."""


def start_pending(person, row, epoch):
    """Replace any previous login with a short-lived proof in a fresh server-side session."""
    data_access.end_login(session)
    session.clear()
    session.update(
        pending_member_id=person.id,
        logout_epoch=epoch,
        pending_demo=settings.service.demo_instance,
        pending_until=(datetime.now(timezone.utc) + PENDING_FOR).timestamp(),
        pending_address=row.address_hash,
        pending_contact=address_hash(person.email),
    )
    current_app.session_interface.regenerate(session)


def pending_valid():
    return (
        not settings.service.demo_instance
        and session.get("pending_demo") is False
        and not session.get("user_id")
        and bool(session.get("pending_member_id"))
        and session.get("logout_epoch") == data_access.logout_epoch()
        and session.get("pending_until", 0) > datetime.now(timezone.utc).timestamp()
    )


def published_rules():
    """Read the current published version through the server-configured CMS endpoint."""
    origin = os.getenv("NEXT_INTERNAL_ORIGIN")
    if not origin:
        return None
    try:
        response = requests.get(
            f"{origin.rstrip('/')}/cms-api/kontoregler/version",
            timeout=3,
            allow_redirects=False,
            headers={"Cache-Control": "no-store"},
        )
        if response.status_code == 200 and isinstance(body := response.json(), dict):
            version, text = body.get("version"), body.get("text")
            if isinstance(version, str) and version.strip() and isinstance(text, str) and text.strip():
                return version, text
    except (requests.RequestException, ValueError):
        pass
    return None


def _existing_account(person, address):
    addresses = {a.strip().lower() for a in (person.email, address) if a}
    linked_accounts = Member.select(Member.user).where(Member.user.is_null(False))
    email, google = fn.LOWER(fn.BTRIM(User.email)), fn.LOWER(fn.BTRIM(User.google_email))
    mine = User.id.not_in(linked_accounts) & (email.in_(addresses) | google.in_(addresses))
    if workspace := (person.workspace_email or "").strip().lower():
        # Her provisioned Workspace address is her own sign-in, also on an account linked to someone else.
        mine |= (email == workspace) | (google == workspace)
    if User.select().where(mine).exists():
        return True

    herd_ids = {str(h.id) for h in Herd.select(Herd.id).where(Herd.membership == person.membership_id)}
    granted = {str(g.herd_id) for g in _grants(person)} - herd_ids
    owners = User.select(User._privileges).where(User._privileges.contains('"owner"'))
    unlinked = owners.where(User.id.not_in(linked_accounts))
    # The main member's own herds: an account linked to another active person of her membership, a keeper or family
    # member, is that person's (#316). Any other owner may be her: an account linked to an ended row from before she
    # rejoined, or to her row in another membership (migration 29 kept one link per account). Anyone else's, and a
    # granted herd of another membership: the linked accounts there are other people's, so only an unlinked owner.
    household = linked_accounts.where(Member.membership == person.membership_id, Member.end_date.is_null(True))
    maybe_hers = owners.where(User.id.not_in(household))
    return _owns(herd_ids, maybe_hers if person.role == "huvudmedlem" else unlinked) or _owns(granted, unlinked)


def _owns(herd_ids, accounts):
    # Older owner roles can have a herd id stored as a string.
    return bool(herd_ids) and any(
        isinstance(role, dict) and role.get("level") == "owner" and str(role.get("herd")).lstrip("0") in herd_ids
        for account in accounts
        for role in account.privileges
    )


def _grants(person):
    return HerdAccessGrant.select(HerdAccessGrant.herd).where(
        (HerdAccessGrant.member == person.id) & HerdAccessGrant.revoked_at.is_null(True)
    )


def _granted_outside(person):
    """A grant on another membership's herd: an address only the main member vouches for must not convey it."""
    return (
        _grants(person)
        .join(Herd)
        .where(Herd.membership.is_null(True) | (Herd.membership != person.membership_id))
        .exists()
    )


def _account_conflict(person, address):
    return (
        data_access.account_with_email(person.email) is not None
        or _existing_account(person, address)
        or (person.role != "huvudmedlem" and _granted_outside(person))
    )


def _new_account_prod_access():
    return os.getenv("SJALVSKAPAT_KONTO_PROD", "false").lower() == "true"


def leads_to_prod(person, address):
    """Could this invitation recipient use its delivery address to sign in to production?"""
    if not login_code.enabled():
        return False
    try:
        login_code.refuse_unsafe()
    except login_code.CodeRefused:
        return False
    address = login_code.request_address(address)
    if not address or not login_code.login_address(person, address_hash(address)):
        return False
    if person.user_id is not None:
        return bool(person.user.v2_promoted)
    return bool((person.email or "").strip()) and _new_account_prod_access() and not _account_conflict(person, address)


def create_pending_account(_displayed_version, displayed_sha256):
    """Recheck the proof and possible accounts under lock, then insert and link one new user atomically."""
    rules = published_rules()
    if rules is None:
        raise RulesUnavailable
    version, text = rules
    digest = sha256(text.encode("utf-8")).hexdigest()
    # A reseed can republish the same text under a new revision.
    if digest != displayed_sha256:
        raise RulesChanged

    with DB_PROXY.atomic():
        person_id = session["pending_member_id"]
        try:
            matrikel.lock_person_membership(person_id)
        except matrikel.LinkError as exc:
            raise InvalidPending from exc
        person = Member.select().where(Member.id == person_id).for_update().get()
        if person.user_id is not None:
            raise AccountConflict
        contact = (person.email or "").strip()
        if not contact or address_hash(contact) != session["pending_contact"]:
            raise InvalidPending
        login_code.lock_holder_addresses(person)  # includes the contact address used for the new account
        # Existing accounts can acquire an address or an owner role outside the registry.
        # Serialize the duplicate check and insert with all writes to hbuser, including new accounts.
        DB_PROXY.execute_sql("LOCK TABLE hbuser IN SHARE ROW EXCLUSIVE MODE")
        address = login_code.login_address(person, session["pending_address"])
        if not address:
            raise InvalidPending
        login_code.require_open()
        if not pending_valid():
            raise InvalidPending
        if _account_conflict(person, address):
            raise AccountConflict
        accepted_at = datetime.now(timezone.utc)
        AccountRulesSnapshot.get_or_create(
            sha256=digest, defaults={"text": text, "cms_version": version, "first_accepted_at": accepted_at}
        )
        user = User.create(
            uuid=uuid4(),
            email=contact,
            fullname=f"{person.first_name} {person.last_name}".strip(),
            privileges=[{"level": "viewer", "genebank": n} for n in (1, 2)],
            rules_version=version,
            rules_accepted_at=accepted_at,
            rules_snapshot=digest,
            v2_prod_access=_new_account_prod_access(),
        )
        try:
            _, conveyed = matrikel.link_member_user(
                person.id, user.id, actor=user, mode="matrikel_epost", invalidate=False
            )
        except matrikel.LinkError as exc:
            raise InvalidPending from exc
        generation = data_access.login_generation(user.uuid)
    matrikel._invalidate_genebanks(h["genebank_id"] for h in conveyed)
    return user, generation
