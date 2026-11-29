"""Present reviewed ratings and their source conditions in library entries."""

from copy import deepcopy
import re

from .technical_rating_summary import summarize_ratings
from .library_facets import scoped_rating_cells


_DASHES = str.maketrans({char: '-' for char in '\u2010\u2011\u2012\u2013\u2014\u2212'})
_BARE_RATING = re.compile(
    r'\s*(?:FRL\s*:?\s*)?(?:-|[0-9]+)\s*/\s*(?:-|[0-9]+)\s*/\s*(?:-|[0-9]+)\s*\.?\s*',
    re.IGNORECASE,
)
_GENERATED_SUMMARY = re.compile(
    r'^(?P<ratings>.+?) — '
    r'(?:observed source service ratings|matched source barrier row|source substrate alternatives) '
    r'\((?:Service Size / Configuration|Barrier Construction) table [1-9][0-9]*[ ();].*$',
    re.IGNORECASE,
)
_PARAGRAPHS = re.compile(r'\r?\n[ \t]*\r?\n')

_CONDITIONS_REMINDER = re.compile(
    r'(?:Source configuration ratings remain subject to the stated|Source ratings subject to stated)'
    r' barrier construction and installation conditions\.?', re.I)
_SERVICE_FIELD = 'Service Size / Configuration'
_RATING_NOTE = re.compile(
    r'(?P<rating>[^\n]+?) — (?P<label>observed source service ratings|observed concrete-slab service ratings|'
    r'matched source barrier row|source substrate alternatives) \((?P<scope>.+)\)\.'
    r'(?P<separate> The entry selection remains separate\.)?', re.I)
_UNRESOLVED_NOTE = re.compile(r'Observed source service ratings \((.+)\): (.+)', re.I)
_SCOPE_LABELS = {
    'observed concrete-slab service ratings': 'Concrete-slab service ratings',
    'matched source barrier row': 'Selected barrier',
    'source substrate alternatives': 'Alternative substrate',
}


def compact_frl_wording(value):
    """Remove generated framing after selecting tables. Keep each rating in its original order and scope."""
    if 'source' not in value.casefold() and 'observed' not in value.casefold():
        return value
    competing = 'selector / previously recorded rating:' in value.casefold()
    original = _PARAGRAPHS.split(value)
    kept = []
    for paragraph in original:
        body = paragraph.strip()
        if _CONDITIONS_REMINDER.fullmatch(body):
            continue
        unresolved = _UNRESOLVED_NOTE.fullmatch(body)
        if unresolved:
            kept.append(f'{unresolved[1]}: {unresolved[2]}')
            continue
        note = _RATING_NOTE.fullmatch(body)
        if note:
            rating, label, scope = note['rating'], note['label'].casefold(), note['scope']
            if label == 'observed source service ratings':
                if competing:
                    rating = 'Service rating: ' + rating
                if scope.casefold() == _SERVICE_FIELD.casefold():
                    paragraph = rating
                elif column := re.fullmatch(re.escape(_SERVICE_FIELD) + r' \(([^()]+)\)', scope, re.I):
                    paragraph = f'{rating} ({column[1]})'
                else:
                    paragraph = f'{rating} ({scope})'
            else:
                paragraph = f"{rating} — {_SCOPE_LABELS[label]} ({scope})."
            if note['separate'] and label != 'source substrate alternatives':
                paragraph += note['separate']
        kept.append(paragraph)
    return value if kept == original else '\n\n'.join(kept)


def _bare_rating(value):
    if not _BARE_RATING.fullmatch(value.translate(_DASHES)):
        return None
    parsed = summarize_ratings([value])
    return parsed['ratings'][0] if parsed['kind'] == 'single' else None


def _explicit_summary_ratings(paragraph):
    match = _GENERATED_SUMMARY.fullmatch(paragraph.strip())
    if not match:
        return ()
    # Related source evidence cannot replace an entry's unqualified rating.
    lowered = paragraph.casefold()
    if 'applicability' in lowered and 'not established' in lowered:
        return ()
    parsed = summarize_ratings([match['ratings']])
    if parsed['kind'] not in {'single', 'range', 'distinct'}:
        return ()
    # Only actual printed triples count. Do not infer intermediate ratings
    # between endpoints, combine components, or reinterpret qualified cells.
    return parsed['ratings']


def normalize_frl_presentation(fields: list[dict]) -> list[dict]:
    """Return a copy with bare ratings already printed in summaries removed.

    A wholly bare FRL paragraph adds no display information when the same
    complete triple is explicitly repeated in a generated source summary.
    Attributed ratings, conditional prose, RISF and each source/table scope
    remain intact, even when they contain the same numbers. The summary is
    never recalculated or broadened here. A rating merely lying between two
    endpoints remains visible because it is additional observed information.
    """
    result = deepcopy(fields)
    for field in result:
        value = field.get('value', '')
        if field.get('label') != 'FRL' or not isinstance(value, str):
            continue
        paragraphs = _PARAGRAPHS.split(value)
        if len(paragraphs) < 2:
            continue
        repeated = {rating for paragraph in paragraphs
                    for rating in _explicit_summary_ratings(paragraph)}
        # This exact import note repeats the displayed rating; retain it when
        # the source table cannot support that rating or carries extra conditions.
        cells = scoped_rating_cells(field, result)
        supported = set(summarize_ratings(cells)['ratings'])
        other = repeated | {r for p in paragraphs if (r := _bare_rating(p))}
        clean = []
        for paragraph in paragraphs:
            note = re.fullmatch(r'Selector / previously recorded rating: (?:Up to )?(.+)', paragraph.strip(), re.I)
            rating = _bare_rating(note[1]) if note else None
            if rating and rating in supported and rating in other:
                continue
            clean.append(paragraph)
        if clean != paragraphs:
            paragraphs = clean
            field['value'] = '\n\n'.join(clean)
        if not repeated:
            continue
        keep = [paragraph for paragraph in paragraphs if _bare_rating(paragraph) not in repeated]
        if len(keep) != len(paragraphs):
            field['value'] = '\n\n'.join(keep)
    return result
