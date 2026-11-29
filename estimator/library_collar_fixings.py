"""Present the fixing schedules for a collar's internal diameter in its installation steps."""
import re

from .technical_table_navigation import CONFIGURATION_FIELD, field_tables
from .technical_table_presentation import _remove_table


_INSTALL = 'Installation Details'
_OWNERS = {'Collar', CONFIGURATION_FIELD}
_TABS = ('Internal Diameter of Collar', 'Number of Tabs on Collar')
_INCLUSIVE = ('Internal diameter of collar', 'Tabs on Collar')
_BRACKETS = ('Internal Collar Diameter', 'Number of Mounting Brackets')
_STRICT = 'The fixing schedule lists two tabs in total for internal collar diameters below 50 mm and three above 50 mm.'
_OMITTED = 'The schedule gives no tab count at exactly 50 mm.'
_COUNTS = {
    (_TABS, (('Less than 50mm', '2 tabs'), ('Greater than 50mm', '3 tabs'))): _STRICT,
    (_INCLUSIVE, (('Up to 50mm', '2'), ('Greater than 50mm', '3'))):
        'The drawing lists two tabs in total for internal collar diameters up to and including 50 mm and three above 50 mm.',
    (_INCLUSIVE, (('Up to 50mm', '5'), ('Greater than 50mm', '6'))):
        'The drawing lists five tabs in total for internal collar diameters up to and including 50 mm and six above 50 mm.',
    (_BRACKETS, (('40mm', '3x'), ('100mm', '4x'))):
        'For a 40 mm internal collar diameter, use three mounting brackets in total. '
        'For a 100 mm internal collar diameter, use four mounting brackets in total.',
}
_COLLAR_NOTICES = {'Conditional collar-diameter fixing table.',
                   'Conditional fixing table; select the applicable source condition.'}
_TAB_POINTER = 'Use the tab arrangement specified for the collar diameter.'
_BRACKET_POINTERS = ('Use the mounting brackets specified for the 40 mm or 100 mm internal collar, as applicable.',
                     'Use the mounting brackets specified for the collar.')
_EXISTING_STRICT = ('Use two tabs below 50 mm collar internal diameter and three above 50 mm.',
                    'Use two tabs below 50 mm internal collar diameter and three above 50 mm.')
_DIAMETER = re.compile(r'\b(?:internal (?:collar diameter|diameter of (?:the )?collar)|collar (?:internal )?diameters?)\b', re.I)
_COUNT = re.compile(r'\b(?:\d+|one|two|three|four|five|six)\s+(?:mounting )?(?:tabs?|brackets?)\b', re.I)
_SOURCE_CAPTION = re.compile(r'Source table: [^\r\n]+\.pdf, page \d+\. Collar diameter and fixing tabs\.')
_COPPER_DRAWING = 'trafalgar-doc-09f3fee08114eaf5f2200004'
_COPPER_SCOPE = ('For the copper-only installation, FCO-3527 Rev G, Table 11a specifies two tabs '
                 'only for internal collar diameters below 50 mm.')


def _instructions(text, collar_text, columns, count, row_ids):
    qualifications = []
    if columns == _TABS:
        qualifications.append(_OMITTED)
        # T00255 prints the general tab schedule. Its standalone copper-pipe
        # configuration is narrower than the mixed-service assessment on the same page.
        if row_ids and all(value.startswith(_COPPER_DRAWING + ':') for value in row_ids):
            qualifications.append(_COPPER_SCOPE)
    pointers = _BRACKET_POINTERS if columns == _BRACKETS else (_TAB_POINTER,)
    equivalents = (count, *_EXISTING_STRICT) if columns == _TABS else (count,)
    schedule = ' '.join([count, *qualifications])
    for existing in equivalents:
        if existing in text:
            addition = ' '.join(note for note in qualifications if note not in text)
            if addition:
                text = text.replace(existing, existing + ' ' + addition, 1)
            for pointer in pointers:
                text = text.replace(' ' + pointer, '')
            return text
    # A separately qualified diameter/count may narrow the source schedule.
    # Leave such a record for review instead of adding a competing instruction.
    if any(_DIAMETER.search(sentence) and _COUNT.search(sentence)
           for sentence in re.split(r'[.\n]', text + '\n' + collar_text)):
        return None
    for pointer in pointers:
        if pointer in text:
            return text.replace(pointer, schedule, 1)
    # Keep the count beside the action it qualifies. Other quantities in these
    # steps are the joining bracket, anchor size and steel ties securing the wrap.
    lines = text.splitlines()
    for index, line in enumerate(lines):
        if 'Space mounting tabs equally,' in line:
            lines[index] = line.replace('Space mounting tabs equally,', schedule + ' Space mounting tabs equally,', 1)
            return '\n'.join(lines)
        if 'Install the remaining mounting brackets,' in line:
            lines[index] = line.rstrip() + ' ' + schedule
            return '\n'.join(lines)
    # An unfamiliar method may have different hardware or a separate condition.
    return None


def move_collar_fixings(fields):
    """Convert a single known fixing schedule after the applicable service rows have been selected."""
    matches = []
    for owner in fields:
        if owner['label'] not in _OWNERS:
            continue
        for index, table in enumerate(field_tables(owner)):
            columns = tuple(table['columns'])
            if columns not in (_TABS, _INCLUSIVE, _BRACKETS):
                continue
            rows = tuple(tuple(row) for row in table['rows'])
            matches.append((owner, index, columns, _COUNTS.get((columns, rows))))
    if len(matches) != 1:
        return fields
    owner, index, columns, count = matches[0]
    captions = owner.get('table_captions', ())
    if count is None or (captions and not _SOURCE_CAPTION.fullmatch(captions[index])):
        return fields
    by_label = {field['label']: field for field in fields}
    installation = by_label.get(_INSTALL)
    if not installation or not installation.get('value') or len(by_label) != len(fields):
        return fields
    inventories = owner.get('table_row_ids', ())
    collar_text = by_label.get('Collar', {}).get('value', '')
    instructions = _instructions(installation['value'], collar_text, columns, count, inventories[index] if inventories else ())
    if instructions is None:
        return fields
    # _remove_table reindexes links and both aligned metadata arrays. Working
    # copies keep original evidence, assignment fingerprints and report links intact.
    updated = {label: dict(field) for label, field in by_label.items()}
    if not _remove_table(list(updated.values()), updated[owner['label']], index, {*_OWNERS, _INSTALL}):
        return fields
    updated[_INSTALL]['value'] = instructions
    collar = updated.get('Collar')
    if collar and collar.get('value') in _COLLAR_NOTICES and not field_tables(collar):
        collar['value'] = 'See Installation Details for the collar fixing counts.'
    return list(updated.values())
