"""
The genebank rule (#484): a litter's herd, its known mother and father and every rabbit in it belong to one genebank,
a rabbit by its origin herd. A refusal for every role, admin too. The database holds the same rule as a trigger for
the paths that do not call this (database.GENEBANK_GUARD_SQL).
"""

from utils.database import GENEBANK_MIXED_CODE, Breeding, Herd


def genebank_mixed(text):
    """The error envelope of a refusal: the text and the machine-readable code, a 409 on every path."""
    return {"status": "error", "message": text, "code": GENEBANK_MIXED_CODE, "problem_status": 409, "title": "Conflict"}


def mixed_text(role, rabbit_herd):
    """'Modern är en mellerudskanin. Raserna får aldrig blandas.' for a rabbit whose origin herd is `rabbit_herd`."""
    breed = "mellerudskanin" if rabbit_herd.herd.startswith("M") else "gotlandskanin"
    return f"{role} är en {breed}. Raserna får aldrig blandas."


def genebank_refusal(herd, mother=None, father=None, kits=()):
    """
    The refusal text for a litter born in `herd` to `mother` and `father` (None: unknown, allowed), or None. `kits`:
    rabbits that move into `herd`, checked as parents of litters of another genebank. Call under the locks of the
    rows decided.
    """
    for role, parent in (("Modern", mother), ("Fadern", father)):
        if parent is not None and parent.origin_herd.genebank_id != herd.genebank_id:
            return mixed_text(role, parent.origin_herd)
    for kit in kits:
        as_parent = (Breeding.mother == kit.id) | (Breeding.father == kit.id)
        if (
            Breeding.select()
            .join(Herd, on=(Breeding.breeding_herd_id == Herd.id))
            .where(as_parent, Herd.genebank != herd.genebank_id)
            .exists()
        ):
            return mixed_text("Kaninen", kit.origin_herd)
    return None
