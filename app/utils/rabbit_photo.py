"""
Several photos per rabbit (#703), and per litter (#60).

A row's JPEGs live under PRIVATE_UPLOAD_FOLDER/foton/<id>_{liten,stor,original}.jpg. The photo shown first is also
mirrored to the old public address, ``kaniner/{number}.jpg`` (+ ``_thumb.jpg``), by ``sync_mirror`` after the commit.
A row with ``stored`` false (from before #703) has no private files yet: the public ones are its only copy.

The rabbit shows all its photos, whoever holds it: the ``is_first`` row first (else the oldest), then oldest first.
A litter's photo has `breeding` in place of `individual`: always `stored`, never public, seen and changed by the
litter's herd.

Lock order: the rabbit's row, then its number. A litter's photos take only the litter's row (FOR NO KEY UPDATE, which
a registration or an undo waits for), and nothing after it that another writer holds.
"""

import contextlib
import functools
import io
import logging
import math
import os
import struct
import uuid
from datetime import datetime, timedelta, timezone

from peewee import fn
from PIL import Image, ImageOps

import utils.number_assets as number_assets
import utils.settings as settings
from utils.inbox import jpeg_bytes, private_path
from utils.number_assets import PHOTO_SUFFIXES, kaniner_path, lock_number

from utils.database import DB_PROXY, Breeding, Individual, RabbitPhoto, SchemaHistory, User  # isort: skip
import utils.database as database  # isort: skip

logger = logging.getLogger(__name__)

MAX_PHOTOS = 8
SIDE = 1600
LARGE_SIDE = 4000
THUMB_SIDE = 400
TEXT_VERSION = "2026-12"
PHOTOGRAPHER_MAX = 80
ORPHAN_AGE = timedelta(days=1)  # younger private files may belong to a row that is not committed yet


class PhotoError(Exception):
    """A refused photo change: `status` and `detail` of the RFC 9457 problem."""

    def __init__(self, status, detail):
        super().__init__(detail)
        self.status, self.detail = status, detail


def photos(individual):
    """The rabbit's photos, the profile photo first."""
    rows = [row for row in _rows(individual.id) if not _gone(row, individual.number)]
    first = _first(rows)
    return sorted(rows, key=lambda row: row != first)


def litter_photos(breeding_id):
    """The litter's photos, the first one first."""
    rows = _litter_rows(breeding_id)
    first = _first(rows)
    return sorted(rows, key=lambda row: row != first)


def counts(individual_ids):
    """{rabbit id: how many photos}, only for those with any: what a sale dialog says follows the rabbit (#841)."""
    query = RabbitPhoto.select(RabbitPhoto.individual, fn.COUNT(RabbitPhoto.id)).where(
        RabbitPhoto.individual.in_(list(individual_ids))
    )
    return dict(query.group_by(RabbitPhoto.individual).tuples())


def may_change_litter(user, litter):
    """Only the litter's herd: admins and the genebank's managers read."""
    return user.owns_herd_of(litter.breeding_herd_id)


def sees_litter(user, litter):
    return may_change_litter(user, litter) or _staff_of(user, litter.breeding_herd_id)


def path(photo, size):
    """The file of `size` ("liten", "stor" or "original"); the public one while the photo has no private copy."""
    if not photo.stored:
        number = Individual.get_by_id(photo.individual_id).number
        if _unfinished_renumbering(number):
            raise FileNotFoundError(number)  # the public file may be another rabbit's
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


def source(photo, size):
    """
    The bytes a "stor" or "liten" of the photo is made of: its private file of that size, else (`stored` false) the
    main public file, for `jpeg`. Read that one under the rabbit's row lock: its address is built of the number.
    """
    return _read(path(photo, size if photo.stored else "stor"))


def jpeg(data, size):
    """A "stor" or "liten" JPEG without metadata of a public file's bytes."""
    with Image.open(io.BytesIO(data)) as image:
        return _sized(_upright(image), SIDE if size == "stor" else THUMB_SIDE)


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
            if len(rows) >= MAX_PHOTOS:
                raise PhotoError(409, "Kaninen har redan åtta bilder.")
            owner = {"individual": ind.id, "herd": herd_id, "is_first": not rows}
            photo = _create(photo_id, user, image, allowed, photographer, **owner)
            _set_has_photo(ind)
    _mirror(individual.id)
    return photo


def add_litter(breeding_id, user, image, photo_id, allowed, photographer):
    """`add` for a litter."""
    photo_id = uuid.uuid5(uuid.UUID(str(photo_id)), f"{user.id}:kull:{breeding_id}")
    photographer = _photographer(photographer)
    image = _upright(image)
    with DB_PROXY.atomic():
        litter, rows = _locked_litter(breeding_id)
        require_may_change_litter(user, litter)
        photo = RabbitPhoto.get_or_none(RabbitPhoto.id == photo_id)
        if photo is None:
            if len(rows) >= MAX_PHOTOS:
                raise PhotoError(409, "Kullen har redan åtta bilder.")
            owner = {"breeding": litter.id, "herd": litter.breeding_herd_id_id, "is_first": not rows}
            photo = _create(photo_id, user, image, allowed, photographer, **owner)
    return photo


def _require_account(user):
    """The account, shared: an erasure waits for the write, or came first. After the rabbit's or the litter's lock."""
    query = User.select(User.id).where(User.id == user.id, User.is_active == True)  # noqa: E712
    if query.for_update("FOR KEY SHARE").first() is None:
        raise PhotoError(409, "Kontot är avslutat. Ladda om sidan.")


def _create(photo_id, user, image, allowed, photographer, **owner):
    _require_account(user)
    photo = RabbitPhoto(
        id=photo_id,
        uploaded_by=user.id,
        photographer=photographer,
        large=bool(allowed) and max(image.size) > SIDE,  # else no more than "stor"
        **owner,
        **(_allowance(user) if allowed else {}),
    )
    _write_sizes(photo, image)
    photo.save(force_insert=True)
    return photo


def replace_first(individual, user, image, shown_number=None):
    """
    The old upload call: `image` takes the place of the profile photo, also when the rabbit is full.
    `shown_number` is the number the caller's page named the rabbit by: 409 if it has another one now.
    """
    image = _upright(image)
    replaced = None
    with DB_PROXY.atomic():
        ind, herd_id, rows = _locked(individual.id)
        if shown_number is not None and ind.number != shown_number:
            raise PhotoError(409, "Numret hör nu till en annan kanin. Ladda om sidan.")
        require_may_change(user, ind)
        old = _first(rows)
        if old is not None:
            if not old.stored:
                _mark_public_as_going(ind)
            replaced = old.id
            old.delete_instance()
        photo = RabbitPhoto(id=uuid.uuid4(), individual=ind.id, herd=herd_id, uploaded_by=user.id)
        _write_sizes(photo, image)
        photo.save(force_insert=True)
        _make_first(photo)
        _set_has_photo(ind)
    if replaced:
        _remove_files(replaced)
    _mirror(individual.id)
    return photo


def change(photo, user, *, allowed=None, photographer=None, first=None):
    """Ticks or unticks the association's use, sets the photographer and/or makes the photo the first one."""
    if photographer is not None:
        photographer = _photographer(photographer) or ""
    litter_id = photo.breeding_id
    with DB_PROXY.atomic():
        if litter_id:
            litter, rows = _locked_litter(litter_id)
        else:
            ind, _, rows = _locked(photo.individual_id)
        photo = _among(rows, photo)
        # taking the tick back is as easy as giving it, also when the uploader no longer holds the rabbit
        # and the association may always say no to a photo it was given
        untick = allowed is False and photographer is None and not first
        staff = litter_id and _staff_of(user, litter.breeding_herd_id)
        if not (untick and (staff or ticker(photo) == user.id)):
            require_may_change_litter(user, litter) if litter_id else require_may_change(user, ind)
        if allowed or photographer is not None:
            # only who uploaded it speaks for the photographer; a photo without an uploader, its herd
            if not speaks_for(photo, user):
                raise PhotoError(403, "Bara den som laddade upp bilden kan kryssa i rutan och ange fotograf.")
            _require_account(user)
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
        shown = _first(rows)
        if first and photo != shown:
            if not litter_id:
                _copy_private(shown, ind)
            _make_first(photo)
            if not litter_id:
                _set_has_photo(ind)
    if allowed is False:
        _remove_files(photo.id, ("original",))
    if not litter_id:
        _mirror(photo.individual_id)
    return photo


def remove(photo, user):
    """Removes the photo and its files, also a ticked one and another's."""
    if photo.breeding_id:
        with DB_PROXY.atomic():
            litter, rows = _locked_litter(photo.breeding_id)
            photo = _among(rows, photo)
            require_may_change_litter(user, litter)
            photo.delete_instance()
        _remove_files(photo.id)
        return
    with DB_PROXY.atomic():
        ind, _, rows = _locked(photo.individual_id)
        photo = _among(rows, photo)
        require_may_change(user, ind)
        if not photo.stored:
            _mark_public_as_going(ind)
        photo.delete_instance()
        _set_has_photo(ind)
    _remove_files(photo.id)
    _mirror(photo.individual_id)


def remove_all(individual):
    """
    The registration is undone (Jonas 2026-12-25): the rows go in the caller's transaction, the files after its
    commit. Call while the rabbit still has its number.
    """
    ids = [row.id for row in _rows(individual.id)]
    RabbitPhoto.delete().where(RabbitPhoto.individual == individual.id).execute()
    individual.has_photo = False
    if settings.service.demo_instance:
        return  # its rows are copies and the public files are production's
    # a new mtime, kept by the move: nightly takes what a failed removal leaves. Not without a row: after a rollback
    # only the age of such a file keeps the nightly job off it
    with contextlib.suppress(OSError):
        for public in filter(os.path.exists, _public(individual.number) if ids else []):
            os.utime(public)
    number_assets.after_move(functools.partial(_remove_undone, individual.id, individual.number, ids))


def _remove_undone(individual_id, number, ids):
    ind = Individual.get_by_id(individual_id)
    if not ind.voided or _rows(individual_id):
        return  # the undo was rolled back
    for photo_id in ids:
        _remove_files(photo_id)
    with DB_PROXY.atomic():
        for name in (number, ind.number, "~" + ind.number):  # "~": staged, if the move stopped
            lock_number(name, xact=True)
            if name == number and Individual.select().where(Individual.number == name).exists():
                continue  # another rabbit has the number by now
            for public in _public(name):
                try:
                    _remove(public)
                except OSError:
                    logger.exception("Could not remove a public photo of individual %s", individual_id)


def sync_mirror(individual_id):
    """Makes the public files show the first photo. After the commit; safe to run again."""
    _sync(individual_id)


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
        shown = _first(_rows(ind.id))
        if shown is not None and _gone(shown, ind.number):
            logger.warning("Photo %s has no file; public photos left for it", shown.id)
            return kept
        changed = False
        if shown is None:
            for public in filter(os.path.exists, _public(ind.number)):
                # without a row, an older file may be a photo from before has_photo: nothing proves it is left over
                if since is None or os.path.getmtime(public) > since:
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
        # a flag set by hand on a file that was left may be an old photo: it stays
        if bool(ind.has_photo) != (shown is not None) and not kept:
            _set_has_photo(ind)
        elif changed:
            ind.save(only=[Individual.updated_at])  # the version in the public address, which nginx serves immutable
    return kept


def nightly(now):
    """Repairs the public files and removes private files no row accounts for. `now` is timezone-aware."""
    if settings.service.demo_instance:
        return  # the demo shares the public photos with production: its rows say nothing about them
    kept = 0
    kept_ids = []
    since = _new_code_since()
    of_rabbits = RabbitPhoto.individual.is_null(False)  # a litter's photos have no public files
    with_rows = {r.individual_id for r in RabbitPhoto.select(RabbitPhoto.individual).where(of_rabbits).distinct()}
    for individual_id in sorted(with_rows | _left_public()):
        try:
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


def _litter_rows(breeding_id):
    query = RabbitPhoto.select().where(RabbitPhoto.breeding == breeding_id)
    return list(query.order_by(RabbitPhoto.created_at, RabbitPhoto.id))


def _locked_litter(breeding_id):
    """(litter, photo rows), read under the litter's row lock."""
    litter = Breeding.select().where(Breeding.id == breeding_id).for_update("FOR NO KEY UPDATE").first()
    if litter is None:
        raise PhotoError(404, "Kullen finns inte.")
    return litter, _litter_rows(breeding_id)


def _first(rows):
    """The marked photo, else the oldest (`rows` are oldest first); None without photos."""
    return next((r for r in rows if r.is_first), rows[0] if rows else None)


def _locked(individual_id):
    """(rabbit, holding herd's id, photo rows), read under the rabbit's row lock."""
    database.lock_individuals([individual_id])
    ind = Individual.get_or_none(Individual.id == individual_id)
    if ind is None or ind.current_herd is None:
        raise PhotoError(404, "Kaninen finns inte.")
    return ind, ind.current_herd.id, _rows(ind.id)


def _gone(row, number):
    """A photo from before #703 whose only file is not there."""
    return not row.stored and not os.path.exists(_public(number)[0])


def _among(rows, photo):
    for row in rows:
        if row == photo:
            return row
    raise PhotoError(404, "Bilden finns inte.")


def _forbidden():
    return PhotoError(403, "Du har inte behörighet att ändra bilderna för den här kaninen.")


def require_may_change(user, ind):
    if ind.voided:
        raise PhotoError(404, "Kaninen finns inte.")
    if not user.can_transfer(ind.id):
        raise _forbidden()


def require_may_change_litter(user, litter):
    if not may_change_litter(user, litter):
        raise PhotoError(403, "Du har inte behörighet att ändra bilderna på den här kullen.")


def is_staff(user, ind):
    """An admin, or a manager of the genebank of the herd that holds the rabbit."""
    return _staff_of(user, ind.current_herd)  # None for an old row without one: held nowhere known, nobody's to read


def _staff_of(user, herd):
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
    # never `== None`, which peewee turns into IS NULL: every litter's photos
    if photo.breeding_id:
        same_owner = RabbitPhoto.breeding == photo.breeding_id
    else:
        same_owner = RabbitPhoto.individual == photo.individual_id
    RabbitPhoto.update(is_first=False).where(same_owner).execute()
    RabbitPhoto.update(is_first=True).where(RabbitPhoto.id == photo.id).execute()
    photo.is_first = True


def _set_has_photo(ind):
    ind.has_photo = bool(_rows(ind.id))
    # Only this column: a full save would write back whatever changed since the rabbit was read.
    ind.save(only=[Individual.has_photo, Individual.updated_at])


def _new_code_since():
    """
    When migration 81 ran, as a timestamp: a public file written later is ours. Unknown: no file is. A database
    created after 81 has only its first version's row.
    """
    applied = SchemaHistory.select(fn.MIN(SchemaHistory.applied)).where(SchemaHistory.version >= 81).scalar()
    return applied.timestamp() if applied else math.inf


def _mark_public_as_going(ind):
    """
    Before a photo that is only at the public address is removed: a new mtime lets the nightly job remove the files
    if the mirror never does. Under the number lock; not during an unfinished renumbering, nor while the file is
    away: the row would go and the file come back public.
    """
    lock_number(ind.number, xact=True)
    if _unfinished_renumbering(ind.number) or not os.path.exists(_public(ind.number)[0]):
        raise PhotoError(409, "Försök igen om en stund.")
    for public in filter(os.path.exists, _public(ind.number)):
        os.utime(public)


def _public(number):
    return [os.path.join(kaniner_path(), number + suffix) for suffix in PHOTO_SUFFIXES]


def _unfinished_renumbering(number):
    return any(os.path.exists(p) for p in _public("~" + number))


def _copy_private(photo, ind):
    """Gives a photo from before #703 its private copy, before another becomes first."""
    if photo.stored:
        return
    lock_number(ind.number, xact=True)
    source = _public(ind.number)[0]
    # during a renumbering the public file may be another rabbit's; missing here, the folder is not mounted
    if _unfinished_renumbering(ind.number) or not os.path.exists(source):
        raise PhotoError(409, "Försök igen om en stund.")
    data = _read(source)
    # A JPEG cut before its end marker can decode black, without an error: WeasyPrint sets LOAD_TRUNCATED_IMAGES for the
    # whole process. Its file is the only one, so it stays.
    if data.rfind(b"\xff\xd9") < data.rfind(b"\xff\xda"):
        raise PhotoError(409, "Den nuvarande profilbilden är skadad. Ta bort den först, eller behåll den.")
    photo.stored = True
    with Image.open(io.BytesIO(data)) as image:
        upright = _upright(image)
    small = upright.copy()
    small.thumbnail((THUMB_SIDE, THUMB_SIDE))
    _write(path(photo, "liten"), jpeg_bytes(small))
    # encoded anew, as nothing the phone put in the file may follow, but in full size: no larger copy is kept
    _write(path(photo, "stor"), jpeg_bytes(upright))
    photo.save()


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
        _write(path(photo, size), _sized(image, side))


def _sized(image, side):
    smaller = image.copy()
    smaller.thumbnail((side, side))
    return jpeg_bytes(smaller)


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


def _left_public():
    """Rabbits without a photo that still have a public file: a removal whose mirror failed, or an old upload."""
    try:
        names = os.listdir(kaniner_path())
    except FileNotFoundError:
        return set()
    numbers = [n[:-4].removesuffix("_thumb") for n in names if n.endswith(".jpg") and not n.startswith("~")]
    # not by has_photo: the old form sets it by hand
    query = Individual.select(Individual.id).where(
        Individual.number.in_(numbers),
        # a NULL in the list, from a litter's photo, would match no rabbit at all
        Individual.id.not_in(RabbitPhoto.select(RabbitPhoto.individual).where(RabbitPhoto.individual.is_null(False))),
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
