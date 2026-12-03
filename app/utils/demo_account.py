"""
An account made in production after the demo's copy is added to the demo the first time its production session shows up
there (#364). Only the account row, the accepted rules it points to and the link from the member row are brought over,
and never a role.
"""

import json
import logging

from peewee import PostgresqlDatabase

import utils.matrikel as matrikel
import utils.settings as settings
from utils.database import DB_PROXY, AccountRulesSnapshot, Member, User

logger = logging.getLogger("herdbook.demo_account")


def read_source(user_uuid):
    """(account, accepted rules or None, (member id, created_at) or None) from production, or None. Reads only."""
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
        fields = [f for f in User._meta.sorted_fields if f is not User.id]
        row = User.select(User.id, *fields).where(User.uuid == user_uuid, User.is_active).bind(source).dicts().first()
        if row is None:
            return None
        source_id = row.pop("id")
        rules = None
        if row["rules_snapshot"]:
            query = AccountRulesSnapshot.select().where(AccountRulesSnapshot.sha256 == row["rules_snapshot"])
            rules = query.bind(source).dicts().get()
        member = Member.select(Member.id, Member.created_at).where(Member.user == source_id).bind(source).tuples()
        return row, rules, member.first()


def copy_missing_account(user_uuid):
    """
    Adds the production account to this database. Nothing happens when there is no such account, or when its member row
    is newer than the demo's copy: the demo then shows that the account is missing.
    """
    found = read_source(user_uuid)
    if found is None:
        return
    row, rules, source_member = found
    # Viewer is the only privilege that is not a role or a herd right.
    privileges = [p for p in json.loads(row["_privileges"] or "[]") if p.get("level") == "viewer"]
    row["_privileges"] = json.dumps(privileges)

    conveyed = []
    with DB_PROXY.atomic():
        member = None
        if source_member:
            # The demo has its own ids for rows made there, so the creation time says it is the same row.
            member_id, created_at = source_member
            member = Member.get_or_none(Member.id == member_id, Member.created_at == created_at)
            if member is None:
                return
            matrikel.lock_person_membership(member.id)
        if isinstance(DB_PROXY.obj, PostgresqlDatabase):  # two first requests at once would add the account twice
            DB_PROXY.execute_sql("LOCK TABLE hbuser IN SHARE ROW EXCLUSIVE MODE")
        if User.select().where(User.uuid == user_uuid).exists():
            return
        if rules:
            AccountRulesSnapshot.get_or_create(sha256=rules.pop("sha256"), defaults=rules)
        user = User.create(**row)
        if member:
            try:
                _, conveyed = matrikel.link_member_user(
                    member.id, user.id, actor=user, mode="testmiljo", invalidate=False
                )
            except matrikel.LinkError as exc:
                # The title only: the detail can name another member.
                logger.warning("Demo account id=%s added without member link: %s", user.id, exc.title)
        logger.info("Added a production account to the demo, id=%s", user.id)
    matrikel._invalidate_genebanks(h["genebank_id"] for h in conveyed)
