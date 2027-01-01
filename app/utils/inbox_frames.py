"""
Where each field of a paper certificate lies on its photo (#834), so that the work view can draw a frame around it.
Tesseract, on the server, reads the form's printed labels; a map of the form (data/inbox_forms.json) is fitted to them
and gives the boxes. Only the labels' words are kept of what is read, in memory; the handwriting is never looked at.
The scheduler's inbox_interpret reads one photo a run, before the image reading. Labels that fit badly give no boxes:
a frame in the wrong place is worse than none.
"""

import csv
import io
import json
import logging
import os
import re
import subprocess
import time
import unicodedata
from functools import cache
from pathlib import Path

import numpy as np
from PIL import Image

import utils.settings as settings
from utils.database import DB_PROXY, InboxDocument, InboxItem
from utils.inbox_interpreter import flattened, readable
from utils.inbox_paper import turned, turned_size

logger = logging.getLogger(__name__)

FORMS = Path(__file__).resolve().parent / "data" / "inbox_forms.json"
READ_SIDE = 2400  # pixels, the longest side of the photo Tesseract gets
TIMEOUT = 120  # seconds for a photo, all its turns together; then it is shown without frames
ENOUGH_LABELS = 12  # words of the form read this way up: the photo lies right, and no other turn is tried
ROW = 37  # the height of a row of the form, in the map's units, as all below
# The limits for a frame, set on 32 photos of real certificates, whole and cropped, tilted, darkened and shrunk, and on
# drawn forms with labels missing (#834): within them no box was wrong.
MAX_ERROR = 0.15 * ROW  # nine in ten labels lie this close to where the other labels put them
MIN_LABELS = 16  # that fit
MIN_SHARE = 0.75  # of the form's words read on the photo, those that fit
MIDDLE, MIN_SIDE = 460, 4  # that fit on each side of the form's middle: one column says nothing of where the other lies
MIN_HEIGHT = 320  # a quarter of the form, that those that fit span
STEADY = 0.2 * ROW  # a box moves less than this, whichever fifth of the labels is left out: no few labels decide it
# The rabbits of the pedigree have the same labels, so each needs its own heading read: another certificate that shows
# under a folded one fits as well, a generation off.
HEADINGS = {
    "father": "FAR",
    "mother": "MOR",
    "farfar": "FARFAR",
    "farmor": "FARMOR",
    "morfar": "MORFAR",
    "mormor": "MORMOR",
}
ALSO_ELSEWHERE = {"FAR", "MOR", "ANTAL", "EFTER"}  # once on the map, but read in other places too on real photos
FIRST_REACH, REACH, FITS = 16, 26, 8  # which label on the photo is which on the map, and whether it fits there


@cache
def forms():
    """{form: {"labels": [[word, x, y]], "fields": {field: [left, top, right, bottom]}}}, a label by its left middle."""
    return json.loads(FORMS.read_text(encoding="utf-8"))


@cache
def _words():
    return {word for form in forms().values() for word, _, _ in form["labels"]}


def _word(text):
    return re.sub("[^A-Z]", "", unicodedata.normalize("NFKD", text.upper()))


def read_labels(image, timeout):
    """The forms' words Tesseract reads on the upright image, [(word, x, y)] in its pixels; anything else is dropped."""
    buffer = io.BytesIO()
    Image.fromarray(flattened(image.convert("L")).astype(np.uint8)).save(buffer, "PPM")
    answer = subprocess.run(  # one at a time and on one thread: the server's memory and processors are the model's
        ["tesseract", "stdin", "stdout", "-l", "swe", "--psm", "11", "--dpi", "200", "tsv"],
        input=buffer.getvalue(),
        capture_output=True,
        timeout=timeout,
        check=True,
        env={"PATH": os.environ.get("PATH", os.defpath), "OMP_THREAD_LIMIT": "1"},
    )
    rows = csv.DictReader(io.StringIO(answer.stdout.decode("utf-8", "ignore")), delimiter="\t", quoting=csv.QUOTE_NONE)
    found = ((_word(row["text"] or ""), row) for row in rows)
    return [
        (word, int(row["left"]), int(row["top"]) + int(row["height"]) / 2) for word, row in found if word in _words()
    ]


def _project(matrix, points):
    """The points through one homography, or through each of several."""
    points = np.asarray(points, float)
    moved = np.column_stack([points, np.ones(len(points))]) @ np.swapaxes(matrix, -1, -2)
    with np.errstate(divide="ignore", invalid="ignore"):
        return moved[..., :2] / moved[..., 2:]


def _solve(source, target):
    """The homographies that take each set of four or more points to its targets: (sets, points, 2) in, 3x3 out."""

    def scaled(points):  # centred and about 1 in size, or the sums lose their digits
        middle = points.mean(axis=1, keepdims=True)
        size = np.maximum(np.abs(points - middle).mean(axis=(1, 2)), 1e-9)
        matrix = np.zeros((len(points), 3, 3))
        matrix[:, 0, 0] = matrix[:, 1, 1] = 1 / size
        matrix[:, :2, 2] = -middle[:, 0] / size[:, None]
        matrix[:, 2, 2] = 1
        return (points - middle) / size[:, None, None], matrix

    (a, from_source), (b, from_target) = scaled(source), scaled(target)
    one, none = np.ones(a.shape[:2]), np.zeros(a.shape[:2])
    x, y, u, v = a[..., 0], a[..., 1], b[..., 0], b[..., 1]
    rows = np.concatenate(
        [
            np.stack([x, y, one, none, none, none, -u * x, -u * y, -u], axis=-1),
            np.stack([none, none, none, x, y, one, -v * x, -v * y, -v], axis=-1),
        ],
        axis=1,
    )
    answer = np.linalg.svd(rows)[2][:, -1].reshape(-1, 3, 3)
    return np.linalg.inv(from_target) @ answer @ from_source


def _fit(source, target, reach):
    """The homography most of the pairs agree on within `reach` (RANSAC, the same every time), or None."""
    source, target = np.asarray(source, float), np.asarray(target, float)
    if len(source) < 5:
        return None
    picks = np.random.default_rng(834).random((400, len(source))).argsort(axis=1)[:, :4]
    fits = np.linalg.norm(_project(_solve(source[picks], target[picks]), source) - target, axis=-1) < reach
    best = fits[fits.sum(axis=1).argmax()]
    return _solve(source[None, best], target[None, best])[0] if best.sum() >= 5 else None


def _pairs(matrix, labels, form):
    """Each label read with the map's nearest of the same word, within REACH: (points read, points on the map)."""
    read, there = [], []
    for (word, x, y), at in zip(labels, _project(matrix, [label[1:] for label in labels]), strict=True):
        same = [label[1:] for label in form["labels"] if label[0] == word]
        nearest = min(same, key=lambda point, at=at: np.hypot(*(point - at)), default=None)
        if nearest is not None and np.hypot(*(nearest - at)) < REACH:
            read.append((x, y))
            there.append(nearest)
    return np.array(read), np.array(there)


def _fit_form(labels, form):
    """
    (homography from the photo to the map, the map's labels that fit, the homographies without each fifth of the
    labels, the error, whether it is this form for sure), or None. The error is held out: each fifth is measured
    against the fit without it.
    """
    on_map = [word for word, _, _ in form["labels"]]
    once = {word: (x, y) for word, x, y in form["labels"] if on_map.count(word) == 1}
    sure = [label for label in labels if label[0] in once]
    matrix = _fit([label[1:] for label in sure], [once[label[0]] for label in sure], FIRST_REACH)
    for _ in range(3):
        if matrix is None:
            return None
        read, there = _pairs(matrix, labels, form)
        if len(read) < MIN_LABELS:
            return None
        matrix = _fit(read, there, FITS)
    if matrix is None:
        return None
    errors, without, fold = [], [], np.arange(len(read)) % 5
    for part in range(5):
        others = _fit(read[fold != part], there[fold != part], FITS)
        if others is None:
            return None
        without.append(others)
        errors.extend(np.linalg.norm(_project(others, read[fold == part]) - there[fold == part], axis=1))
    held_by = there[np.linalg.norm(_project(matrix, read) - there, axis=1) < FITS]
    known = sum(word in on_map for word, _, _ in labels)
    error = np.percentile(errors, 90)
    sure = len(held_by) >= max(MIN_LABELS, MIN_SHARE * known) and error <= MAX_ERROR
    return matrix, held_by, without, error, sure


def _spread(held_by):
    """The labels that fit cover enough of the form to say where the rest of it lies."""
    left = np.count_nonzero(held_by[:, 0] < MIDDLE)
    return min(left, len(held_by) - left) >= MIN_SIDE and np.ptp(held_by[:, 1]) >= MIN_HEIGHT


def _twice(labels, form, matrix):
    """A word the form has once was read in two places: there is more than one certificate on the photo."""
    on_map = [word for word, _, _ in form["labels"]]
    once = {word for word in on_map if on_map.count(word) == 1} - ALSO_ELSEWHERE
    for word in once:
        places = _project(matrix, [label[1:] for label in labels if label[0] == word] or [(0, 0)])
        if np.ptp(places, axis=0).max() > ROW:
            return True
    return False


def _held(field, form, labels):
    """
    The heading was read, for a rabbit of the pedigree. And for every field:
    A label was read and fits in the field's own row, or in the rows on both sides of it. The forms differ by a row
    here and there, and a photo may show half a form: the fit says nothing of a row where nothing was read.
    """
    if field in HEADINGS:
        heading = next(label[1:] for label in form["labels"] if label[0] == HEADINGS[field])
        if not (labels == heading).all(axis=1).any():
            return False
    _, top, _, bottom = form["fields"][field]
    y = labels[:, 1]
    own = ((y > top - 5) & (y < bottom)).any()
    return bool(own or (((y > top - ROW) & (y < top)).any() and ((y >= bottom) & (y < bottom + ROW)).any()))


def _corners(matrix, box):
    left, top, right, bottom = box
    # pinv: labels on one line give a homography with no inverse, and then corners that are not steady
    return _project(np.linalg.pinv(matrix), [(left, top), (right, top), (right, bottom), (left, bottom)])


def place(labels):
    """
    (form, {field: its four corners on the image}) from the labels read on an image, or None. The form most labels fit
    is the one on the photo: when it is not sure there are no boxes, whatever another form says. A field is left out
    when a fifth of the labels would move it, when no label near it holds it in place, or when another form that also
    fits has it somewhere else, or not at all.
    """
    fits = [(name, *fit) for name, form in forms().items() if (fit := _fit_form(labels, form))]
    if not fits:
        return None
    fits.sort(key=lambda fit: (-len(fit[2]), fit[4]))  # the upper halves of two forms differ by a word or two
    name, matrix, held_by, without, _, sure = fits[0]
    form = forms()[name]
    if not sure or not _spread(held_by) or _twice(labels, form, matrix):
        return None
    boxes = {}
    for field, box in form["fields"].items():
        corners = _corners(matrix, box)

        def within(limit, against, there, corners=corners):
            return np.abs(_project(matrix, _corners(against, there)) - _project(matrix, corners)).max() < limit

        others = [(forms()[other]["fields"].get(field), against) for other, against, *_, sure in fits[1:] if sure]
        if (
            _held(field, form, held_by)
            and all(within(STEADY, against, box) for against in without)
            and all(there and within(ROW / 4, against, there) for there, against in others)
        ):
            boxes[field] = corners
    return (name, boxes) if boxes else None


def _turn(points, size, degrees, back=False):
    """
    Points on a photo of `size`, where they are on F, the photo turned `degrees` clockwise (inbox_paper.turned, before
    it is shrunk); `back`: points on F, where they are on the photo.
    """
    angle = np.radians(degrees)
    matrix = np.array([[np.cos(angle), -np.sin(angle)], [np.sin(angle), np.cos(angle)]])
    middle, full = np.array(size) / 2, np.array(turned_size(*size, degrees)) / 2
    points = np.asarray(points, float)
    return (points - full) @ matrix + middle if back else (points - middle) @ matrix.T + full


def find_fields(source, rotation=0, straighten=0, timeout=TIMEOUT):
    """
    {"form", "size", "boxes": {field: four corners}} in the pixels of the photo as it is stored (a path or a file), or
    None. The turn the handler gave it is tried first, then the other quarters: a photo mostly comes in unturned. A
    field that reaches outside the photo is left out: straightened, the photo has white corners that are not on it.
    """
    ends = time.monotonic() + timeout
    with Image.open(source) as original:
        size = original.size
        photo = original.convert("L")
    photo.thumbnail((READ_SIDE, READ_SIDE))
    for quarter in (rotation, *(quarter for quarter in (90, 270, 180, 0) if quarter != rotation)):
        image = turned(photo, quarter, straighten)
        labels = read_labels(image, max(ends - time.monotonic(), 0.1))
        if placed := place(labels):
            form, boxes = placed
            full = np.array(turned_size(*size, quarter + straighten))  # F, before it was shrunk to be read
            corners = {
                field: _turn(box / image.size * full, size, quarter + straighten, back=True).round(1)
                for field, box in boxes.items()
            }
            shown = {field: box.tolist() for field, box in corners.items() if ((box >= 0) & (box <= size)).all()}
            return {"form": form, "size": size, "boxes": shown} if shown else None
        if len(labels) >= ENOUGH_LABELS:
            return None
    return None


def frames(document):
    """
    What the API answers: {field: [[x, y] × 4]}, the corners in reading order from the top left, as fractions of the
    photo turned as the document says it is now; None without boxes, or once the original is gone.
    """
    found = document.field_frames
    if not found or document.original_path is None:
        return None
    size, degrees = found["size"], document.rotation + document.straighten
    full = np.array(turned_size(*size, degrees))
    return {
        field: (_turn(corners, size, degrees) / full).round(4).tolist() for field, corners in found["boxes"].items()
    }


def _lock_item(document):
    """The order of every write through the queue: the item is locked first, then its document is read or written."""
    InboxItem.select(InboxItem.id).where(InboxItem.id == document.item_id).for_update().first()


def _claim():
    """
    The document to read, as it is under the item's lock: turned or closed since it was chosen, it is read as it is
    now, or not at all. The one interpret_next takes next goes first: once its rabbit is saved, no photo is read.
    """
    waiting = InboxDocument.select().join(InboxItem).where(readable() & InboxDocument.field_frames.is_null())
    next_read = InboxDocument.interpretation_status == "vantar"
    with DB_PROXY.atomic():
        chosen = waiting.order_by(next_read.desc(), InboxDocument.id).first()
        if chosen is None:
            return None
        _lock_item(chosen)
        document = waiting.where(InboxDocument.id == chosen.id, InboxDocument.item == chosen.item_id).first()
        if document is not None:
            InboxDocument.update(field_frames={}).where(InboxDocument.id == document.id).execute()
        return document


def frame_next():
    """
    The scheduler's inbox_interpret, before the image reading and on its own thread, so never beside it: one
    certificate whose photo has not been tried gets its boxes. {} is stored first: tried, without boxes, so a photo
    that fails, takes too long or kills the process is not read again until the handler turns it or asks for "Tolka
    igen". No transaction is held while Tesseract reads. Returns the document's id, or None.
    """
    document = _claim()
    if document is None:
        return None
    DB_PROXY.close()
    started = time.monotonic()
    try:
        path = os.path.join(settings.service.private_upload_folder, document.original_path)
        found = find_fields(path, document.rotation, document.straighten)
    except Exception as exc:  # pylint: disable=broad-except  # the item is worked without frames
        logger.warning("Reading the labels of inbox document %s failed: %s", document.id, type(exc).__name__)
        found = None
    logger.info(
        "Labels of inbox document %s read in %.1f s: %s",
        document.id,
        time.monotonic() - started,
        f"{found['form']}, {len(found['boxes'])} fields" if found else "no frames",
    )
    if found:
        _store(document, found)
    return document.id


def _store(read, found):
    """
    The boxes are written under the lock of the item the document is in, which may be another by now (#412), and only
    while it has the original that was read: one purged meanwhile gets none.
    """
    same = (InboxDocument.id == read.id) & (InboxDocument.original_path == read.original_path)
    while document := InboxDocument.get_or_none(same):
        with DB_PROXY.atomic():
            _lock_item(document)
            here = same & (InboxDocument.item == document.item_id)  # not moved while the lock was awaited
            if InboxDocument.update(field_frames=found).where(here).execute():
                return
