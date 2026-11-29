"""Keyless autocomplete against the official LINZ NZ Addresses feature layer."""

import re
import unicodedata
from urllib.parse import urlencode

from .postal_streets import _ROAD_TYPES


_LAYER = ('https://services.arcgis.com/xdsHIIxuCWByZiCB/arcgis/rest/services/'
          'LINZ_NZ_Addresses/FeatureServer/0/query')
_HOUSE = re.compile(r'(?:[a-z0-9-]+/)?(\d{1,7})(?:[a-z]|-\d{1,7}[a-z]?)?')


def _address_filter(query):
    plain = unicodedata.normalize('NFKD', query.casefold().replace('’', "'"))
    plain = ''.join(c for c in plain if not unicodedata.combining(c))
    plain = re.sub(r'^(?:unit|flat|apartment)\s+([a-z0-9-]+)[\s,/]+(?=\d)', r'\1/', plain)
    plain = re.sub(r'(?:,?\s+)(?:new zealand|nz)\.?$', '', plain)
    words = re.findall(r"[a-z0-9]+(?:['/-][a-z0-9]+)*", plain)
    if not words:
        return ''
    house = _HOUSE.fullmatch(words[0])
    conditions = ["address_lifecycle = 'Current'"]
    if house:
        number = words.pop(0)
        if not words:
            return ''
        conditions.append(f'address_number = {int(house[1])}')
    if not any(c.isalpha() for word in words for c in word):
        return ''

    # The ASCII columns ignore macrons in the query; the returned label retains them.
    # Escape apostrophes as SQL literals. Percent signs below are our prefix operators.
    road = words[0].upper().replace("'", "''")
    conditions.append(f"UPPER(full_road_name_ascii) LIKE '{road}%'")
    # "St" is already a prefix of "Street", but can also be part of "St Johns".
    # Only expand abbreviations such as "Rd" that cannot match the full word as a prefix.
    for index in range(1, len(words)):
        word = words[index]
        expanded = _ROAD_TYPES.get(word, word)
        if not expanded.startswith(word):
            words[index] = expanded
    phrase = '% '.join(word.upper().replace("'", "''") for word in words) + '%'
    if house:
        start = number.upper() + ' ' + phrase
        # Include units at this street number unless the user explicitly selected a unit.
        address = f"UPPER(full_address_ascii) LIKE '{start}'"
        if '/' not in number:
            address = f"({address} OR UPPER(full_address_ascii) LIKE '%/{start}')"
        conditions.append(address)
    elif len(words) > 1:
        conditions.append(f"UPPER(full_address_ascii) LIKE '% {phrase}'")
    return ' AND '.join(conditions)


def linz_addresses(query, open_json):
    """Return up to six current physical addresses, using the shared bounded JSON reader."""
    where = _address_filter(query)
    if not where:
        return []
    parameters = {'f': 'json', 'where': where, 'outFields': 'full_address',
                  'returnGeometry': 'false', 'resultRecordCount': 12}
    reply = open_json(_LAYER + '?' + urlencode(parameters))
    if not isinstance(reply, dict) or 'error' in reply or not isinstance(reply.get('features'), list):
        raise ValueError('Invalid LINZ address response')
    found = {}
    for feature in reply['features']:
        attributes = feature.get('attributes') if isinstance(feature, dict) else None
        value = attributes.get('full_address') if isinstance(attributes, dict) else None
        if isinstance(value, str):
            address = ' '.join(value.split())
            if address and len(address) <= 487:
                found.setdefault(address.casefold(), address + ', New Zealand')
        if len(found) == 6:
            break
    return list(found.values())
