"""
What a registration did to the rabbit and its litter (#429, ADR-0017): one individual_command row per registration,
written by register_rabbit in its transaction. Undoing a registration reads it and never guesses. Ids, numbers and
counts only: no name, no free text and no one's contact details, so there is nothing in it to purge.
"""

import uuid

from utils.database import HerdTracking, IndividualCommand, ht_not_voided

POST_COMMANDS = ("RegisterRabbit", "CorrectRegistration")


def posts_of(individual_id):
    """The registration posts of a rabbit, oldest first."""
    return list(
        IndividualCommand.select()
        .where(IndividualCommand.individual == individual_id, IndividualCommand.command.in_(POST_COMMANDS))
        .order_by(IndividualCommand.id)
    )


def tombstone(individual_id):
    """The number held by a released rabbit, outside the format of a registered number."""
    return f"VOID-{individual_id}"


def litter_values(breeding):
    """
    The litter's columns that a registration may write, or that tell whether someone has changed it since. Not its
    notes: a registration writes none.
    """
    return {
        "litter_size": breeding.litter_size,
        "litter_size6w": breeding.litter_size6w,
        "litter_size6w_preliminary": breeding.litter_size6w_preliminary,
        "litter_number": breeding.litter_number,
        "birth_date": breeding.birth_date.isoformat() if breeding.birth_date else None,
        "breed_date": breeding.breed_date.isoformat() if breeding.breed_date else None,
        "mother": breeding.mother_id,
        "father": breeding.father_id,
        "herd": breeding.breeding_herd_id_id,
    }


def write_post(
    individual,
    actor,
    *,
    litter,
    before,
    row,
    certificate_type,
    paper_number,
    source,
    correction_from=None,
    reason=None,
    released_litter=None,
):
    """
    The registration's row. `litter`: the Breeding as saved; `before`: its litter_values before the registration, or
    None when the registration created it. `row`: {"id", "fate"} of the kullista row before it took the rabbit, or
    None. `paper_number`: the number on the paper (number_check's), also when the rabbit got another. `source`: where
    the registration came from, as ids. On a correction, `correction_from` is the preceding registration's after.
    """
    birth = HerdTracking.get(HerdTracking.individual == individual.id, HerdTracking.kind == "BIRTH", ht_not_voided())
    after = {
        "number": individual.number,
        "origin_herd": individual.origin_herd_id,
        "certificate_type": certificate_type,
        "certificate": individual.certificate,
        "paper_number": paper_number,
        "birth_row": birth.id,
        "row": row,
        "litter": {
            "id": litter.id,
            "created": before is None,
            "birth_written": before is not None and before["birth_date"] is None,
            "before": before,
            "after": litter_values(litter),
        },
        "source": source,
    }
    changed = None
    if correction_from is not None:
        fields = ("number", "origin_herd", "certificate_type", "certificate", "paper_number", "row")
        changed = {key: correction_from[key] for key in fields if correction_from[key] != after[key]}
        if correction_from["litter"]["id"] != litter.id:
            changed["litter"] = {"id": correction_from["litter"]["id"]}
        if released_litter is not None:
            after["released_litter"] = released_litter
    IndividualCommand.create(
        operation_id=uuid.uuid4(),
        request_id=uuid.uuid4(),
        command="CorrectRegistration" if correction_from is not None else "RegisterRabbit",
        individual=individual,
        actor=actor.id,  # None for the report link, which signs with its access code
        access_code_id=getattr(actor, "access_code_id", None),
        before=changed,
        after=after,
        reason=reason,
    )
