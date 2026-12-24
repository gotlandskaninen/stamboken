"""
Several photos per rabbit (#703).

A row's JPEGs live under PRIVATE_UPLOAD_FOLDER/foton/<id>_{liten,stor,original}.jpg. The photo shown first is also
mirrored to the old public address, ``kaniner/{number}.jpg`` (+ ``_thumb.jpg``), by ``sync_mirror`` after the commit.
A row with ``stored`` false (from before #703) has no private files yet: the public ones are its only copy.

A photo shows on the rabbit when its herd holds the rabbit, or when it is the one shown first: the holder's
``is_first`` row, else the latest ``is_first`` row of an earlier herd, else the holder's oldest.
Lock order: the rabbit's row, then its number.
"""

import logging
import math
import os
import struct
import uuid
from datetime import datetime, timedelta, timezone

from PIL import Image, ImageOps

import utils.settings as settings
from utils.inbox import jpeg_bytes, private_path
from utils.number_assets import PHOTO_SUFFIXES, kaniner_path, lock_number

from utils.database import DB_PROXY, HerdTracking, Individual, RabbitPhoto, SchemaHistory  # isort: skip
from utils.database import ht_not_voided  # isort: skip
import utils.database as database  # isort: skip

logger = logging.getLogger(__name__)

MAX_PHOTOS = 8
SIDE = 1600
LARGE_SIDE = 4000
THUMB_SIDE = 400
TEXT_VERSION = "2026-12"
PHOTOGRAPHER_MAX = 80
KEEP_HIDDEN = timedelta(days=30)
ORPHAN_AGE = timedelta(days=1)  # younger private files may belong to a row that is not committed yet


class PhotoError(Exception):
    """A refused photo change: `status` and `detail` of the RFC 9457 problem."""

    def __init__(self, status, detail):
        super().__init__(detail)
        self.status, self.detail = status, detail


def photos(individual):
    """The photos the rabbit shows, the first one first."""
    return _visible(_rows(individual.id), individual.current_herd.id)


def own_hidden(individual, user):
    """The user's herds' photos that the rabbit no longer shows."""
    rows = _rows(individual.id)
    visible = _visible(rows, individual.current_herd.id)
    mine = user.effective_herd_ids()
    return [r for r in rows if r not in visible and r.herd_id in mine]


def path(photo, size):
    """The file of `size` ("liten", "stor" or "original"); the public one while the photo has no private copy."""
    if not photo.stored:
        number = Individual.get_by_id(photo.individual_id).number
        return _public(number)[1 if size == "liten" else 0]
    return private_path(f"foton/{photo.id}_{size}.jpg")


def ticker(photo):
    """Who may always take the tick back: the uploader; without one, whoever ticked."""
    return photo.uploaded_by_id or photo.allowed_by_id


def speaks_for(photo, user):
    """Who may tick and name the photographer: the uploader; without one, the photo's herd."""
    if photo.uploaded_by_id:
        return photo.uploaded_by_id == user.id
    return photo.herd_id in user.effective_herd_ids()


def add(individual, user, image, photo_id, allowed, photographer):
    """
    Adds `image` to the rabbit. The row's id is derived from the caller's `photo_id`, the user and the rabbit: a
    repeated call returns the photo it made the first time, and nobody can hit, or learn of, another's photo.
    """
    photo_id = uuid.uuid5(uuid.UUID(str(photo_id)), f"{user.id}:{individual.id}")
    photographer = _photographer(photographer)
    image = _upright(image)
    with DB_PROXY.atomic():
        ind, herd_id, rows = _locked(individual.id)
        require_may_change(user, ind)
        photo = RabbitPhoto.get_or_none(RabbitPhoto.id == photo_id)
        if photo is None:
            if len(_visible(rows, herd_id)) >= MAX_PHOTOS:
                raise PhotoError(409, "Kaninen har redan åtta bilder.")
            photo = RabbitPhoto(
                id=photo_id,
                individual=ind.id,
                herd=herd_id,
                is_first=_first(rows, herd_id) is None,
                uploaded_by=user.id,
                photographer=photographer,
                large=bool(allowed),
                **(_allowance(user) if allowed else {}),
            )
            _write_sizes(photo, image)
            photo.save(force_insert=True)
            _set_has_photo(ind, herd_id)
    _mirror(individual.id)
    return photo


def replace_first(individual, user, image, shown_number=None):
    """
    The old upload call: `image` takes the place of the holder's first photo, also when the rabbit is full.
    `shown_number` is the number the caller's page named the rabbit by: 409 if it has another one now.
    """
    image = _upright(image)
    replaced = None
    with DB_PROXY.atomic():
        ind, herd_id, rows = _locked(individual.id)
        if shown_number is not None and ind.number != shown_number:
            raise PhotoError(409, "Numret hör nu till en annan kanin. Ladda om sidan.")
        require_may_change(user, ind)
        old = _first(rows, herd_id)
        if old is not None and old.herd_id == herd_id:
            if not old.stored:
                _mark_public_as_going(ind)
            replaced = old.id
            old.delete_instance()
        elif old is not None:
            _copy_private(old, ind)  # an earlier herd's photo stays, hidden
        photo = RabbitPhoto(id=uuid.uuid4(), individual=ind.id, herd=herd_id, is_first=True, uploaded_by=user.id)
        _write_sizes(photo, image)
        photo.save(force_insert=True)
        _set_has_photo(ind, herd_id)
    if replaced:
        _remove_files(replaced)
    _mirror(individual.id)
    return photo


def change(photo, user, *, allowed=None, photographer=None, first=None):
    """Ticks or unticks the association's use, sets the photographer and/or makes the photo the first one."""
    if photographer is not None:
        photographer = _photographer(photographer) or ""
    with DB_PROXY.atomic():
        ind, herd_id, rows = _locked(photo.individual_id)
        photo = _among(rows, photo)
        rights = photo.herd_id in user.effective_herd_ids()
        # taking the tick back is as easy as giving it, also when the photo has followed the rabbit to a buyer
        own_untick = allowed is False and photographer is None and not first and ticker(photo) == user.id
        if own_untick:
            pass
        elif photo in _visible(rows, herd_id):
            require_may_change(user, ind)
        elif allowed or first or not (rights or (photographer is None and is_staff(user, ind))):
            # hidden: its herd may untick it, and so may the association, for someone who asks it to
            raise _forbidden()
        if allowed or photographer is not None:
            # only who uploaded it speaks for the photographer; a photo without an uploader, its herd
            if not speaks_for(photo, user):
                raise PhotoError(403, "Bara den som laddade upp bilden kan kryssa i rutan och ange fotograf.")
        if photographer and not photo.uploaded_by_id:
            # without an uploader the name is erased with the account that ticked, so it comes only with its tick
            ticks = allowed is not False and (photo.allowed_by_id == user.id or (allowed and not photo.allowed_at))
            if not ticks:
                raise PhotoError(400, "Fotografens namn kan bara anges tillsammans med ditt kryss.")
        if allowed and not photo.allowed_at:
            for field, value in _allowance(user).items():
                setattr(photo, field, value)
        elif allowed is False:
            photo.allowed_at = photo.allowed_by = photo.allowed_text = None
            photo.large = False
            if not photo.uploaded_by_id:
                photo.photographer = None
        if photographer is not None:
            photo.photographer = photographer or None
        photo.save()
        shown = _first(rows, herd_id)
        if first and photo != shown:
            if shown is not None:
                _copy_private(shown, ind)
            _make_first(photo)
            _set_has_photo(ind, herd_id)
    if allowed is False:
        _remove_files(photo.id, ("original",))
    _mirror(photo.individual_id)
    return photo


def remove(photo, user):
    """
    Removes the photo from the rabbit. Who has no right to the photo's herd (the buyer) only hides a ticked photo of an
    earlier herd: the association keeps it.
    """
    with DB_PROXY.atomic():
        ind, herd_id, rows = _locked(photo.individual_id)
        photo = _among(rows, photo)
        rights = photo.herd_id in user.effective_herd_ids()
        if photo in _visible(rows, herd_id):
            require_may_change(user, ind)
        elif not rights:
            raise _forbidden()
        if not photo.stored:
            _mark_public_as_going(ind)
        was_shown = photo == _first(rows, herd_id)
        was_first = photo.is_first
        keep = bool(photo.allowed_at) and photo.herd_id != herd_id and not rights and _copy_private(photo, ind)
        if keep:
            photo.is_first = False
            photo.save()
        else:
            photo.delete_instance()
        others = [r for r in _rows(ind.id) if r != photo]
        own = [r for r in others if r.herd_id == herd_id]
        if was_shown:
            if own:
                _make_first(own[0])
            else:  # a hidden photo never becomes the first
                RabbitPhoto.update(is_first=False).where(RabbitPhoto.individual == ind.id).execute()
        elif was_first and any(r.is_first for r in own):  # keeps that herd's order for an undone sale
            heirs = [r for r in others if r.herd_id == photo.herd_id]
            if heirs:
                _make_first(heirs[0])
        _set_has_photo(ind, herd_id)
    if not keep:
        _remove_files(photo.id)
    _mirror(photo.individual_id)


def sync_mirror(individual_id):
    """Makes the public files show the first photo. After the commit; safe to run again."""
    _sync(individual_id)


def follow_holders(individual_ids):
    """
    After the commit of a sale, void or correction (number_assets.finish): the public files of the rabbits with photo
    rows follow the new holder. A failure is left to the nightly job; the command has already succeeded.
    """
    if settings.service.demo_instance:
        return  # as nightly: the demo's rows say nothing about the shared public files
    try:
        # one query however many rabbits moved; a rabbit without rows may have a public file only it accounts for
        query = RabbitPhoto.select(RabbitPhoto.individual).where(RabbitPhoto.individual.in_(individual_ids)).distinct()
        for individual_id in [row.individual_id for row in query]:
            _mirror(individual_id)
    except Exception:  # pylint: disable=broad-except
        logger.exception("Photos of individuals %s not followed", individual_ids)


def _sync(individual_id, since=None):
    """
    sync_mirror. With `since` (the nightly job), a rabbit without photo rows loses only public files written after it;
    returns the number of older ones left.
    """
    kept = 0
    if DB_PROXY.transaction_depth() > 0:
        return kept  # never inside a caller's transaction; the nightly job catches up
    with DB_PROXY.atomic():
        database.lock_individuals([individual_id])
        ind = Individual.get_or_none(Individual.id == individual_id)
        if ind is None or not ind.number:
            return kept
        lock_number(ind.number, xact=True)
        if _unfinished_renumbering(ind.number):
            return kept
        herd_id = ind.current_herd.id
        rows = _rows(ind.id)
        shown = _first(rows, herd_id)
        if shown is not None and not shown.is_first:
            _make_first(shown)  # the holder's oldest stood in: marked, so that it follows the next sale
        changed = False
        if shown is None:
            for public in filter(os.path.exists, _public(ind.number)):
                # without a row, an older file may be a photo from before has_photo: nothing proves it is left over
                if rows or since is None or os.path.getmtime(public) > since:
                    os.remove(public)
                    changed = True
                else:
                    kept += 1
        elif shown.stored:
            for public, size in zip(_public(ind.number), ("stor", "liten"), strict=True):
                data = _read(path(shown, size))
                if not os.path.exists(public) or _read(public) != data:
                    _write(public, data)
                    changed = True
        if bool(ind.has_photo) != (shown is not None):
            _set_has_photo(ind, herd_id)
        elif changed:
            ind.save(only=[Individual.updated_at])  # the version in the public address, which nginx serves immutable
    return kept


def nightly(now):
    """
    Dates the photos that have become hidden, removes those hidden for 30 days without a tick, repairs the public
    files and removes files no row accounts for. Returns the number of photos removed. `now` is timezone-aware.
    """
    if settings.service.demo_instance:
        return 0  # the demo shares the public photos with production: its rows say nothing about them
    removed = kept = 0
    kept_ids = []
    since = _new_code_since()
    with_rows = {r.individual_id for r in RabbitPhoto.select(RabbitPhoto.individual).distinct()}
    for individual_id in sorted(with_rows | _left_public()):
        try:
            removed += _sweep_hidden(individual_id, now)
            older = _sync(individual_id, since)
            if older:
                kept += older
                kept_ids.append(individual_id)
        except Exception:  # pylint: disable=broad-except
            logger.exception("Photos of individual %s not tidied", individual_id)
    if kept:
        logger.warning(
            "%s public photo files of rabbits without photo rows may be from before #703; left. Rabbit ids: %s",
            kept,
            kept_ids,
        )
    _sweep_private(now)
    return removed


def erase_user(user_id):
    """The account is erased: its ticks, photographers' names and links go, the photos stay. Touches no files."""
    theirs = (RabbitPhoto.uploaded_by == user_id) | (RabbitPhoto.allowed_by == user_id)
    RabbitPhoto.update(allowed_at=None, allowed_by=None, allowed_text=None, photographer=None, large=False).where(
        theirs
    ).execute()
    RabbitPhoto.update(uploaded_by=None).where(RabbitPhoto.uploaded_by == user_id).execute()


def _rows(individual_id):
    query = RabbitPhoto.select().where(RabbitPhoto.individual == individual_id)
    return list(query.order_by(RabbitPhoto.created_at, RabbitPhoto.id))


def _first(rows, herd_id):
    """The holder's marked photo, else the latest marked one of an earlier holder, else the holder's oldest."""
    marked = [r for r in rows if r.is_first]
    own = [r for r in marked if r.herd_id == herd_id]
    if own:
        return own[-1]
    if marked:
        # a herd that held the rabbit only by a voided row has no say; a photo from before #703 has no uploader
        query = HerdTracking.select(HerdTracking.herd).where(
            HerdTracking.individual == marked[0].individual_id, ht_not_voided()
        )
        # the origin herd holds a rabbit without rows (current_herd), and its sale writes only the buyer's row
        held = {row.herd_id for row in query} | {Individual.get_by_id(marked[0].individual_id).origin_herd_id}
        earlier = [r for r in marked if r.uploaded_by_id is None or r.herd_id in held]
        if earlier:
            return earlier[-1]
    return next((r for r in rows if r.herd_id == herd_id), None)  # rows are oldest first


def _visible(rows, herd_id):
    first = _first(rows, herd_id)
    rest = [r for r in rows if r.herd_id == herd_id and r != first]
    return ([first] if first else []) + rest


def _locked(individual_id):
    """(rabbit, holding herd's id, photo rows), read under the rabbit's row lock."""
    database.lock_individuals([individual_id])
    ind = Individual.get_or_none(Individual.id == individual_id)
    if ind is None or ind.current_herd is None:
        raise PhotoError(404, "Kaninen finns inte.")
    return ind, ind.current_herd.id, _rows(ind.id)


def _among(rows, photo):
    for row in rows:
        if row == photo:
            return row
    raise PhotoError(404, "Bilden finns inte.")


def _forbidden():
    return PhotoError(403, "Du har inte behörighet att ändra bilderna för den här kaninen.")


def require_may_change(user, ind):
    if not user.can_transfer(ind.id):
        raise _forbidden()


def is_staff(user, ind):
    """An admin, or a manager of the genebank of the herd that holds the rabbit."""
    herd = ind.current_herd  # None for an old row without one: held nowhere known, nobody's to read
    return bool(herd and (user.is_admin or herd.genebank_id in (user.is_manager or [])))


def _allowance(user):
    return {"allowed_at": datetime.now(timezone.utc), "allowed_by": user.id, "allowed_text": TEXT_VERSION}


def _photographer(value):
    value = (value or "").strip()
    if "\0" in value:  # Postgres refuses it
        raise PhotoError(400, "Fotografens namn innehåller ett otillåtet tecken.")
    if len(value) > PHOTOGRAPHER_MAX:
        raise PhotoError(400, "Fotografens namn får vara högst 80 tecken.")
    return value or None


def _make_first(photo):
    RabbitPhoto.update(is_first=False).where(
        RabbitPhoto.individual == photo.individual_id, RabbitPhoto.herd == photo.herd_id
    ).execute()
    RabbitPhoto.update(is_first=True).where(RabbitPhoto.id == photo.id).execute()
    photo.is_first = True


def _set_has_photo(ind, herd_id):
    ind.has_photo = _first(_rows(ind.id), herd_id) is not None
    # Only this column: a full save would write back whatever changed since the rabbit was read.
    ind.save(only=[Individual.has_photo, Individual.updated_at])


def _new_code_since():
    """When migration 81 ran, as a timestamp: a public file written later is ours. Unknown: no file is."""
    row = SchemaHistory.get_or_none(SchemaHistory.version == 81)
    return row.applied.timestamp() if row and row.applied else math.inf


def _mark_public_as_going(ind):
    """
    Before a photo that is only at the public address is removed: a new mtime lets the nightly job remove the files
    if the mirror never does. Under the number lock, and not during an unfinished renumbering.
    """
    lock_number(ind.number, xact=True)
    if _unfinished_renumbering(ind.number):
        raise PhotoError(409, "Försök igen om en stund.")
    for public in filter(os.path.exists, _public(ind.number)):
        os.utime(public)


def _public(number):
    return [os.path.join(kaniner_path(), number + suffix) for suffix in PHOTO_SUFFIXES]


def _unfinished_renumbering(number):
    return any(os.path.exists(p) for p in _public("~" + number))


def _copy_private(photo, ind):
    """
    Gives a photo from before #703 its private copy, before another becomes first. False, with the row deleted, if
    the public file is gone: nothing is left of the photo.
    """
    if photo.stored:
        return True
    lock_number(ind.number, xact=True)
    if _unfinished_renumbering(ind.number):
        raise PhotoError(409, "Försök igen om en stund.")  # the public file may be another rabbit's
    source = _public(ind.number)[0]
    if not os.path.exists(source):
        logger.warning("Photo %s has no file; removed", photo.id)
        photo.delete_instance()
        return False
    photo.stored = True
    with Image.open(source) as image:
        small = image.convert("RGB")
    small.thumbnail((THUMB_SIDE, THUMB_SIDE))
    _write(path(photo, "liten"), jpeg_bytes(small))
    _write(path(photo, "stor"), _read(source))
    photo.save()
    return True


def _upright(image):
    """Turned as the camera held it, and RGB."""
    try:
        image = ImageOps.exif_transpose(image)
    except (SyntaxError, struct.error, ValueError, TypeError, OSError):
        pass  # damaged metadata, the pixels are fine (as blueprints/inbox.py)
    return image.convert("RGB")


def _write_sizes(photo, image):
    sizes = [("liten", THUMB_SIDE), ("stor", SIDE)] + ([("original", LARGE_SIDE)] if photo.large else [])
    for size, side in sizes:
        smaller = image.copy()
        smaller.thumbnail((side, side))
        _write(path(photo, size), jpeg_bytes(smaller))


def _read(file):
    with open(file, "rb") as source:
        return source.read()


def _write(file, data):
    os.makedirs(os.path.dirname(file), exist_ok=True)
    temporary = f"{file}.{uuid.uuid4().hex}.tmp"
    with open(temporary, "xb") as out:
        out.write(data)
    os.replace(temporary, file)


def _remove(file):
    try:
        os.remove(file)
    except FileNotFoundError:
        pass


def _remove_files(photo_id, sizes=("liten", "stor", "original")):
    """After the commit. A failure is logged: the nightly job removes the file."""
    if DB_PROXY.transaction_depth() > 0:
        return
    for size in sizes:
        try:
            _remove(private_path(f"foton/{photo_id}_{size}.jpg"))
        except OSError:
            logger.exception("Could not remove a file of photo %s", photo_id)


def _mirror(individual_id):
    try:
        sync_mirror(individual_id)
    except Exception:  # pylint: disable=broad-except
        # the change is committed: the nightly job repairs the public files
        logger.exception("Public photo of individual %s not updated", individual_id)


def _sweep_hidden(individual_id, now):
    gone = []
    with DB_PROXY.atomic():
        _, herd_id, rows = _locked(individual_id)
        visible = _visible(rows, herd_id)
        for row in rows:
            hidden_at = None if row in visible else row.hidden_at or now
            if hidden_at and not row.allowed_at and hidden_at <= now - KEEP_HIDDEN:
                row.delete_instance()
                gone.append(row.id)
            elif hidden_at != row.hidden_at:
                row.hidden_at = hidden_at
                row.save()
    for photo_id in gone:
        _remove_files(photo_id)
    return len(gone)


def _left_public():
    """Rabbits without a photo that still have a public file: a removal whose mirror failed, or an old upload."""
    try:
        names = os.listdir(kaniner_path())
    except FileNotFoundError:
        return set()
    numbers = [n[:-4].removesuffix("_thumb") for n in names if n.endswith(".jpg") and not n.startswith("~")]
    query = Individual.select(Individual.id).where(
        Individual.number.in_(numbers),
        Individual.has_photo.is_null(True) | (Individual.has_photo == False),  # noqa: E712
    )
    return {i.id for i in query}


def _sweep_private(now):
    folder = private_path("foton")
    try:
        entries = list(os.scandir(folder))
    except FileNotFoundError:
        return
    kept = {
        f"{row.id}_{size}.jpg"
        for row in RabbitPhoto.select().where(RabbitPhoto.stored == True)  # noqa: E712
        for size in ("liten", "stor") + (("original",) if row.large else ())
    }
    old = (now - ORPHAN_AGE).timestamp()
    for entry in entries:
        if entry.name not in kept and entry.stat().st_mtime < old:
            _remove(entry.path)
