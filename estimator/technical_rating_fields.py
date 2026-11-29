"""Present the installed system rating, component qualifications and RISF once."""
import re
from .technical_table_navigation import field_tables


_MINUTES = r'(?:min(?:ute)?s?\.?)'
_CRITERION = r'(?:[-‐‑‒–—−]|\d+)'
_RATING = rf'{_CRITERION}\s*/\s*{_CRITERION}\s*/\s*{_CRITERION}'
_COMBINED = re.compile(
    rf'(?<![\w/])(?P<frl>{_RATING})\s*(?:[+\-‐‑‒–—−]|and\b)?\s*\(?\s*'
    rf'(?:(?P<before>\d+)\s*(?:{_MINUTES}\s*)?RISF\b|'
    rf'RISF\s*[:\-–]?\s*(?P<after>\d+)(?!\d)(?:\s*{_MINUTES}(?!\w))?)(?:\s*\))?', re.I)
_UP_TO_300 = re.compile(rf'up\s+to\s+300\s*{_MINUTES}', re.I)
_QUALIFICATION = 'Published rating qualification'


def split_rating(value):
    """Split only explicit, self-contained rating labels. Keep conditional prose intact."""
    combined = _COMBINED.fullmatch(value.strip()) if 'risf' in value.casefold() else None
    if combined:
        minutes = combined['before'] or combined['after']
        return combined['frl'], f'{minutes} minutes'
    if _UP_TO_300.fullmatch(value.strip()):
        return '-/300/300', ''
    return value, ''


def rating_caption(value):
    """A catalogue heading can embed the same rating between its descriptive segments."""
    if 'risf' in value.casefold():
        value = _COMBINED.sub(lambda match: match['frl'], value)
    if 'min' in value.casefold():
        parts = re.split(r'(\s+[—·]\s+)', value)
        value = ''.join(split_rating(part)[0] for part in parts)
    return value


def separate_rating_fields(fields, *, for_display=False):
    """Keep RISF independently editable and retain source qualifications in stored edits."""
    ratings = []
    result = []
    qualifications = []
    for field in fields:
        if for_display and field['label'].strip().casefold() == _QUALIFICATION.casefold():
            continue
        if field['label'] in {'FRL', 'Blank Seal FRL'}:
            original = field.get('value', '')
            value, risf = split_rating(original)
            if value != original:
                field = {**field, 'value': value}
                if not for_display and original.strip().casefold().startswith('up to'):
                    qualifications.append(original.strip())
            if risf and field['label'] == 'Blank Seal FRL':
                risf += ' for the blank seal.'
            if risf and risf not in ratings:
                ratings.append(risf)
        result.append(field)
    if ratings:
        for i, field in enumerate(result):
            if field['label'] in {'RISF', 'Source service RISF'}:
                existing = field.get('value', '').strip()
                if existing:
                    # Preserve an independently qualified source rating in full.
                    ratings = [r for r in ratings if not re.match(re.escape(r) + r'(?:\b|$)', existing, re.I)]
                result[i] = {**field, 'value': '\n'.join(filter(None, [existing, *ratings]))}
                break
        else:
            result.append({'label': 'RISF', 'value': '\n'.join(ratings)})
    if qualifications:
        label = _QUALIFICATION
        index = next((i for i, f in enumerate(result) if f['label'] == label), len(result))
        existing = result[index] if index < len(result) else {'label': label, 'value': ''}
        paragraphs = dict.fromkeys(filter(None, [*existing['value'].split('\n\n'), *qualifications]))
        result[index:index + 1] = [{**existing, 'value': '\n\n'.join(paragraphs)}]
    return result


_RISF_NOTE = re.compile(
    r'(\d+ minutes?)\. This is the source service/seal result; the selected supporting '
    r'construction and fire-direction conditions still apply\.')
_RISF_EXPOSURE = re.compile(
    r'(\d+ minutes?) (for fire from (?:above|below|either side|above and below|above or below)'
    r'(?: only)?)\.?', re.I)
_BASIS = re.compile(
    r'The system FRL is the lower of the service/seal and separating-element ratings\. '
    r'The service/seal rating is ([-\d]+/[-\d]+/[-\d]+); the selected supporting-element '
    r'rating and permitted fire direction are retained separately\.')
_RATING_STEPS = {
    'Determine the system FRL together with the FRL of the selected separating element. '
    'The lowest index between the service/seal FRL and the separating-element FRL governs the system.',
    'Use the lower of the blank-seal FRL and the separating-floor FRL for the permitted fire direction.',
}
_BLANK_RISF_STEP = re.compile(
    r'Blank-seal rating: RISF (\d+ minutes?)\. The printed blank-seal FRL applies to fire exposure '
    r'from either side; observe each separating element[’\']s fire-direction restrictions\.')
_FIELDS = {'Source service RISF', 'System rating basis', 'Blank Seal FRL', 'RISF'}
_SCALAR = {'label', 'value', 'source_labels'}


def _scoped_barrier_risf(fields, selected_ceiling_tables):
    """Present only a selected ceiling row or the matched blank-seal row compacted into the barrier."""
    by_label = {f['label']: f for f in fields}
    barrier = by_label.get('Barrier Construction', {})
    if not barrier or any(by_label.get(label, {}).get('value') for label in ('RISF', 'Source service RISF')):
        return fields
    blank = by_label.get('Blank Seal FRL', {}).get('value', '').strip()
    text = barrier.get('value', '')
    if blank and 'risf' in text.casefold():
        # The public blank-seal projection appends the complete matching row in parentheses.
        construction, marker, tail = text.rpartition(' (' + blank + ' ')
        if marker and tail.endswith(')'):
            clause = tail[:-1]
            duration = re.search(rf'\bRISF\s+(?:(between [^()\d]+?)\s+)?(\d+)\s*{_MINUTES}(?!\w)', clause, re.I)
            if duration:
                conditions = (clause[:duration.start()] + ' ' + clause[duration.end():]).strip()
                conditions = ' '.join(re.sub(r'\(\s*\)', '', conditions).strip(' .').split())
                scope = ' for the blank seal' + (' ' + duration[1] if duration[1] else '')
                risf = duration[2] + ' minutes' + scope + ('. ' + conditions if conditions else '.')
                if conditions:
                    construction += ' (' + blank + ' ' + conditions + ')'
                return [{**f, 'value': construction} if f is barrier else f for f in fields] + [
                    {'label': 'RISF', 'value': risf}]
    if len(selected_ceiling_tables) != 1:
        return fields
    tables = field_tables(barrier)
    primary = by_label.get('FRL', {}).get('value')
    index = selected_ceiling_tables[0]
    if not 0 <= index < len(tables):
        return fields
    table = tables[index]
    if table['columns'] != ['Ceiling Construction', 'FRL'] or len(table['rows']) != 1:
        return fields
    ceiling, original = table['rows'][0]
    frl, risf = split_rating(original)
    if not risf or frl != primary or not ceiling.strip():
        return fields
    tables[index] = {**table, 'rows': [[ceiling, frl]]}
    updated = {**barrier, 'table': tables[0]}
    if len(tables) > 1:
        updated['tables'] = tables[1:]
    return [updated if f is barrier else f for f in fields] + [
        {'label': 'RISF', 'value': f'{risf} for the selected ceiling construction ({ceiling}).'}]


def present_rating_fields(fields, *, selected_ceiling_tables=()):
    fields = separate_rating_fields(fields, for_display=True)
    fields = _scoped_barrier_risf(fields, selected_ceiling_tables)
    if not any(field['label'] in _FIELDS for field in fields):
        return fields
    by_label = {f['label']: f for f in fields}

    def value(label):
        return by_label.get(label, {}).get('value', '').strip()

    primary = value('FRL')
    blank = value('Blank Seal FRL')
    exposure = value('Fire exposure')
    risf = value('RISF') or value('Source service RISF')
    duration = _RISF_NOTE.fullmatch(risf)
    if duration and exposure:
        risf = duration[1]
    elif direction := _RISF_EXPOSURE.fullmatch(risf):
        if direction[2].casefold() == 'for ' + exposure.casefold():
            risf = direction[1]
    basis = _BASIS.fullmatch(value('System rating basis')) if primary and exposure else None

    result = []
    for field in fields:
        label, body = field['label'], field.get('value', '')
        # A field with its own evidence table, links or image is not just a scalar repeat.
        simple = field.keys() <= _SCALAR
        if label == 'FRL' and not primary and blank and simple:
            continue
        if label == 'Blank Seal FRL':
            if not blank and simple:
                continue
            if 'FRL' not in by_label or blank and not primary and by_label['FRL'].keys() <= _SCALAR:
                field = {**field, 'label': 'FRL'}
            elif simple and primary:
                continue
        elif label == 'RISF' and value('RISF') and body != risf:
            field = {**field, 'value': risf}
        elif label == 'Source service RISF':
            if 'RISF' not in by_label:
                field = {**field, 'label': 'RISF', 'value': risf}
            elif simple and (body == risf or (_RISF_NOTE.fullmatch(body) and body.startswith(risf + '.'))):
                continue
        elif label == 'System rating basis' and basis and simple:
            continue
        elif label == 'Installation Details' and risf:
            kept = []
            for line in body.splitlines():
                step = re.sub(r'^\d+\.\s+', '', line)
                if basis and step in _RATING_STEPS:
                    continue
                duplicate = _BLANK_RISF_STEP.fullmatch(step)
                if duplicate and duplicate[1] == risf and exposure:
                    continue
                kept.append(step)
            if len(kept) < len(body.splitlines()):
                field = {**field, 'value': '\n'.join(f'{i}. {step}' for i, step in enumerate(kept, 1))}
        result.append(field)
    return result
