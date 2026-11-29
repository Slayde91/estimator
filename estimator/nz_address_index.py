"""Search an installed LINZ NZ Addresses CSV using SQLite FTS5."""
import re
import sqlite3
from contextlib import closing

from .postal_localities import postal_text
from .postal_streets import _ROAD_TYPES


_HOUSE = re.compile(r'^((?:[a-z0-9-]+/)?\d+[a-z]?(?:-\d+[a-z]?)?)(?:\s*,\s*|\s+|$)', re.I)


def local_linz_addresses(query, path):
    if path is None:
        return []
    query = re.sub(r'(?:,\s*|\s+)(?:new zealand|nz)\s*$', '', query.strip(), flags=re.I)
    query = re.sub(r'^(?:unit|flat|apartment)\s+([a-z0-9-]+)[\s,/]+(?=\d)', r'\1/', query, flags=re.I)
    house = _HOUSE.match(query)
    street = query[house.end():] if house else query
    terms = re.findall(r'[^\W_]+', street.casefold())
    if not terms or not any(c.isalpha() for term in terms for c in term):
        return []
    words = []
    for index, term in enumerate(terms):
        last = index == len(terms) - 1 and not term.isdigit()
        word = f'"{term}"' + ('*' if last else '')
        expanded = _ROAD_TYPES.get(term)
        if index and expanded and not (last and expanded.startswith(term)):
            word = f'({word} OR "{expanded}")'
        words.append(word)
    sql = 'SELECT DISTINCT address COLLATE NOCASE FROM addresses WHERE addresses MATCH ?'
    parameters = []
    if house:
        number = house[1]
        words.extend(f'"{part}"' for part in re.findall(r'[a-zA-Z0-9]+', number))
        # FTS treats "2/55" and "55/2" as the same words. Verify the actual number
        # in LINZ's formatted label and include numbered units at an unqualified house.
        if '/' in number:
            sql += ' AND address LIKE ?'
            parameters.append(number + ' %')
        else:
            sql += ' AND (address LIKE ? OR address LIKE ?)'
            parameters.extend((number + ' %', '%/' + number + ' %'))
    try:
        with closing(sqlite3.connect(path.resolve().as_uri() + '?mode=ro', uri=True, timeout=0.25)) as db:
            # A common road name can match thousands of addresses. Bound ranking work on each keystroke.
            rows = db.execute(sql + ' LIMIT 100', [' AND '.join(words), *parameters]).fetchall()
    except (OSError, sqlite3.Error):
        return []
    prefix = postal_text(query)
    number_prefix = house[1].casefold() + ' ' if house else ''
    labels = sorted((row[0] for row in rows if isinstance(row[0], str) and 0 < len(row[0]) <= 480),
                    key=lambda label: (not label.casefold().startswith(number_prefix),
                                       not postal_text(label).startswith(prefix), label.casefold()))
    return [label + ', New Zealand' for label in labels[:6]]
