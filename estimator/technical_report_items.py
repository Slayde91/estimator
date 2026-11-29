"""Remove report item coordinates from published prose while keeping named requirements."""
import re


_NUMBER = r'\d+(?:[a-z]|[ \t]+[a-z]\b)?'
_ITEM = rf'items?\s*{_NUMBER}(?:\s+(?:or|and)\s+{_NUMBER})*'
_PARENTHETICAL = re.compile(
    rf'[ \t]*\(\s*(?:see\s+)?(?:table\s+\d+[a-z]?\s*,?\s*)?{_ITEM}\s*\)', re.I)
_UNCLOSED_AT_END = re.compile(rf'[ \t]*\(\s*{_ITEM}\s*$', re.I)
_TABLE_ITEM = re.compile(rf'(\btable\s+\d+[a-z]?)[ \t]*,?[ \t]+{_ITEM}\b', re.I)
_ASSESSED_DETAIL = re.compile(r'[ \t]*\bsee item \d+ for the assessed detail\.', re.I)
_NAMED_PRODUCT = re.compile(r'\bcites item \d+ \((FIREFLYMastic(?: HP)?)\)', re.I)
_COLLAR_STEP = re.compile(
    r'(FIREFLY FRF\d+ Fire Collar) \(Item[ \t]*\r?\n(\d+\. )Secured using ', re.I)
_SEALANT_STEP = re.compile(
    r' FIREFLY HP \(item[ \t]*\r?\n(\d+\. )is then applied to annular gap ', re.I)


def without_report_items(value):
    if 'item' not in value.casefold() or _PARENTHETICAL.fullmatch(value.strip()):
        return value
    # Earlier saved instructions treated the second line of a wrapped locator
    # as a numbered step. Restore the action and keep the existing step number.
    result = _COLLAR_STEP.sub(r'\1.\n\2Secure the collar using ', value)
    result = _SEALANT_STEP.sub(r'\n\1Apply FIREFLY HP to the annular gap ', result)
    result = _PARENTHETICAL.sub('', result)
    result = _UNCLOSED_AT_END.sub('', result)
    result = _TABLE_ITEM.sub(r'\1', result)
    result = _ASSESSED_DETAIL.sub('', result)
    return _NAMED_PRODUCT.sub(r'cites \1', result)
