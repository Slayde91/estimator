"""Restore the patch placement shown on the individual BOSS system sheets."""

_OPENING_ONLY = ('1. Use the specified opening size of 21 mm.\n'
                 '2. Maintain an annular gap of 0 - 1 mm.')
_PENO = '60 mm BOSS PenoPatch on both sides.'
_DUO = '60 mm BOSS PenoPatch on both sides of the plasterbaord and also wrapped around the service.'
_PLACEMENTS = dict.fromkeys(('BF-2253-1', 'BF-2253-2', 'BF-2253-4', 'BF-2253-5'), _PENO)
_PLACEMENTS.update(dict.fromkeys(('BF-2254-1', 'BF-2254-4', 'BF-2254-5'), _DUO))


def complete_selector_installations(record):
    """Return the full assessed pipe placement while preserving unrelated changes and metadata."""
    system = record.get('source_code')
    note = _PLACEMENTS.get(system)
    if not note:
        return record
    fields = {field['label']: field for field in record.get('fields', ())}
    installation = fields.get('Installation Details', {})
    config = fields.get('Service Size / Configuration', {})
    if (installation.get('value') != _OPENING_ONLY or not config.get('value', '').endswith('\n' + note)
            or fields.get('Manufacturer', {}).get('value') != 'BOSS'
            or fields.get('Report Number', {}).get('value') != 'FTSL-Report-PF23031'):
        return record
    pipe = 'DuoPEX PEX-AL-PEX' if note == _DUO else 'PEX'
    detail = (f'1. Pass the 20 mm {pipe} pipe through a 21 mm opening, leaving a 0–1 mm annular gap.\n'
              '2. Press a 60 mm BOSS PenoPatch around the pipe on each face of the wall.')
    if note == _DUO:
        detail += ' Wrap the patch around the pipe where it meets each wall face.'
    citation = f'BOSS Fire system sheet {system} · specimen details and installation drawing'
    replacements = {
        'Installation Details': {**installation, 'value': detail,
            'source_labels': list(dict.fromkeys([*installation.get('source_labels', ()), citation]))},
        'Service Size / Configuration': {**config, 'value': config['value'].removesuffix('\n' + note)},
    }
    return {**record, 'fields': [replacements.get(f['label'], f) for f in record['fields']]}
