"""One search rule for the lists of members, herds and accounts (#467).

Every word of the search must match, in any order: "Anna Lindqvist" finds a
person with first name Anna and last name Lindqvist, and "Lindqvist Anna" finds
the same person.
"""

import operator
from functools import reduce

# Typed by hand: more words than this add SQL, not precision.
MAX_WORDS = 6


def search_words(search):
    """The lower-cased words of a search, at most MAX_WORDS."""
    return (search or "").lower().split()[:MAX_WORDS]


def like_pattern(text):
    """A LIKE pattern for `text` anywhere in a value; % _ and \\ in it match themselves."""
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def every_word(words, *fields):
    """A peewee condition: each word occurs, case ignored, in at least one of `fields`."""
    return reduce(operator.and_, [reduce(operator.or_, [f ** like_pattern(w) for f in fields]) for w in words])


def every_word_in(words, *texts):
    """The same rule in Python, for a list filtered outside SQL."""
    texts = [(t or "").lower() for t in texts]
    return all(any(w in t for t in texts) for w in words)
