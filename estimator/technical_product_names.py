"""Current product wording for Technical Library presentation and discovery."""
import re


_NAMES = re.compile(r'https?://[^\s<>"]+|\b(?:fyrebox|superstopper)\s+circular\b|\bfyrebox\b', re.I)
_CAPTIONS = ('title', 'subtitle', 'summary', 'configuration')
_DISPLAY_KEYS = frozenset((*_CAPTIONS, 'fields', 'label', 'value', 'columns', 'rows', 'table', 'tables',
                           'table_captions', 'table_links', 'field', 'images', 'caption', 'captions',
                           'sources', 'report_links', 'links', 'related_technical_records'))


def product_text(value):
    folded = value.lower()
    if 'fyrebox' not in folded and ('superstopper' not in folded or 'circular' not in folded):
        return value

    def replacement(match):
        name = match[0].lower()
        if name.startswith(('https://', 'http://')):
            return match[0]
        return 'SuperSTOPPER' if name == 'fyrebox' else 'SuperSTOPPER Transit Box'

    return _NAMES.sub(replacement, value)


def product_caption(record):
    return {**record, **{name: product_text(record[name]) for name in _CAPTIONS if name in record}}


def product_display(value):
    """Translate display text after reviews, keeping source identities and download URLs intact."""
    if isinstance(value, str):
        return product_text(value)
    if isinstance(value, list):
        return [product_display(item) for item in value]
    if isinstance(value, dict):
        if value.get('label') in {'ID', 'System ID', 'CLASSIFIRE System ID'}:
            return value
        return {key: product_display(item) if key in _DISPLAY_KEYS else item for key, item in value.items()}
    return value
