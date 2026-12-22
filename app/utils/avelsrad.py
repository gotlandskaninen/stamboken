"""Avelsråden: the association's breeding advice, one Markdown file that ops put on the server."""

import logging

import utils.inbox as inbox

logger = logging.getLogger(__name__)

# Under PRIVATE_UPLOAD_FOLDER, behind login and never in the repo (docs/blanketter.md).
FIL = "avelsrad/avelsrad.md"


def las_avelsrad():
    """The text; None when there is none, and also an error in the log when it cannot be read."""
    try:
        with open(inbox.private_path(FIL), encoding="utf-8-sig") as f:
            return f.read().strip() or None
    except FileNotFoundError:
        return None
    except (OSError, UnicodeDecodeError) as error:
        logger.error("The breeding advice cannot be read: %s", type(error).__name__)
        return None
