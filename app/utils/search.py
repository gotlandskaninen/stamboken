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


def as_number(word):
    """The word as a member or account number, or None. ASCII digits only
    (isdigit() alone accepts "²", which int() rejects), bounded to int4."""
    if word.isascii() and word.isdigit() and len(word) <= 10 and int(word) <= 2_147_483_647:
        return int(word)
    return None


def words_or_number(words, text_match, number_field):
    """Every word matches as text (`text_match(words)`), or one word is the row's
    number and the other words match as text: "Anna 6" finds Anna in member 6."""
    match = text_match(words)
    for i, word in enumerate(words):
        number = as_number(word)
        if number is None:
            continue
        rest = words[:i] + words[i + 1 :]
        match |= ((number_field == number) & text_match(rest)) if rest else (number_field == number)
    return match


def every_word_in(words, *texts):
    """The same rule in Python, for a list filtered outside SQL."""
    texts = [(t or "").lower() for t in texts]
    return all(any(w in t for t in texts) for w in words)
