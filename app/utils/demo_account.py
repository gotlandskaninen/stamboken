"""
An account made in production after the demo's copy is added to the demo the first time its production session shows up
there (#364). Only the account row, the accepted rules it points to and the link from the member row are brought over,
and never a role.
"""

import json
import logging

from peewee import PostgresqlDatabase

import utils.data_access as da
import utils.matrikel as matrikel
import utils.settings as settings
from utils.database import DB_PROXY, AccountRulesSnapshot, Member, User
from utils.login_code import lock_addresses

logger = logging.getLogger("herdbook.demo_account")


def read_source(user_uuid):
    """(account, accepted rules or None, (member id, created_at, role, end_date) or None) from production, or None."""
    source = PostgresqlDatabase(
        settings.service.demo_source_db,
        host=settings.postgres.host,
        port=int(settings.postgres.port),
        user=settings.postgres.user,
        password=settings.postgres.password,
        connect_timeout=3,
        options="-c default_transaction_read_only=on",
    )
    with source.connection_context():
        # The demo can run a newer release than production: only the columns both have.
        columns = {column.name for column in source.get_columns(User._meta.table_name)}
        fields = [f for f in User._meta.sorted_fields if f is not User.id and f.column_name in columns]
        row = User.select(User.id, *fields).where(User.uuid == user_uuid, User.is_active).bind(source).dicts().first()
        if row is None:
            return None
        source_id = row.pop("id")
        rules = None
        if row.get("rules_snapshot"):
            query = AccountRulesSnapshot.select().where(AccountRulesSnapshot.sha256 == row["rules_snapshot"])
            rules = query.bind(source).dicts().get()
        member = Member.select(Member.id, Member.created_at, Member.role, Member.end_date)
        member = member.where(Member.user == source_id).bind(source).tuples()
        return row, rules, member.first()


class _Revoked(Exception):
    """The session was revoked while the account was being added."""


def _production_refuses(row, stamps):
    """The role rule as herdbook._session_revoked applies it in production, on production's roles."""
    password_override = stamps["auth_method"] != "kod"
    if stamps["auth_method"] == "google" and stamps.get("google_domain"):
        return False
    if password_override and settings.service.allow_role_password_login:
        return False
    return da.holds_role(User(_privileges=row["_privileges"]), password_override=password_override)


def copy_missing_account(stamps):
    """
    Adds the account of a production session (`stamps`) to this database. Nothing happens when production would refuse
    the session, the address already has an account here, or the member row is newer than the demo's copy: the demo
    then shows that the account is missing.
    """
    user_uuid = stamps["user_id"]
    found = read_source(user_uuid)
    if found is None or _production_refuses(found[0], stamps):
        return
    row, rules, source_member = found
    # Viewer is the only privilege that is not a role or a herd right.
    privileges = [p for p in json.loads(row["_privileges"] or "[]") if p.get("level") == "viewer"]
    row["_privileges"] = json.dumps(privileges)
    row["validated"] = True  # as the nightly copy sets every account (scripts/sync-demo-db.sh)

    conveyed = []
    with DB_PROXY.atomic():
        member = None
        if source_member:
            # The demo has its own ids for rows made there, so the creation time says it is the same row.
            member_id, created_at, role, end_date = source_member
            member = Member.get_or_none(Member.id == member_id, Member.created_at == created_at)
            if member is None:
                return
            matrikel.lock_person_membership(member.id)
            member = Member.get_by_id(member.id)
        if isinstance(DB_PROXY.obj, PostgresqlDatabase):
            lock_addresses([row["email"]])  # as registration, so one address never gets two accounts
            # Two first requests at once would add the account twice.
            DB_PROXY.execute_sql("LOCK TABLE hbuser IN SHARE ROW EXCLUSIVE MODE")
        if User.select().where(User.uuid == user_uuid).exists() or da.account_with_email(row["email"] or ""):
            return
        if rules:
            AccountRulesSnapshot.get_or_create(sha256=rules.pop("sha256"), defaults=rules)
        user = User.create(**row)
        # A role or end date changed since the copy would give the account herds production no longer gives it.
        if member and (member.role, member.end_date) == (role, end_date):
            try:
                _, conveyed = matrikel.link_member_user(
                    member.id, user.id, actor=user, mode="testmiljo", invalidate=False
                )
            except matrikel.LinkError as exc:
                # The title only: the detail can name another member.
                logger.warning("Demo account id=%s added without member link: %s", user.id, exc.title)
        if not da.session_holds(stamps):
            raise _Revoked  # rolls everything back: an erased account's details must not stay here
        logger.info("Added a production account to the demo, id=%s", user.id)
    matrikel._invalidate_genebanks(h["genebank_id"] for h in conveyed)
