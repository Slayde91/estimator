"""Australian G-NAF suggestions from Digital Atlas or a configured gnaf-autocomplete server."""

import ipaddress
import os
import re
from urllib.parse import urlencode, urlsplit

from .postal_streets import _ROAD_TYPES


_LAYER = ('https://services-ap1.arcgis.com/ypkPEy1AmwPKGNNv/arcgis/rest/services/'
          'national_address_points/FeatureServer/0/query')
_HOSTED = 'https://gnaf.lst97.dev'
_NUMBER = r'([0-9]{1,7})([A-Z]?)'
_HOUSE = re.compile(r'^(?:' + _NUMBER + r'\s*/\s*)?' + _NUMBER
                    + r'(?:\s*-\s*' + _NUMBER + r')?(?=\s|,|$)')
_WORDS = re.compile(r"[^\W_]+(?:['-][^\W_]+)*")


def _digit_filter(field, digits, suffix):
    conditions = [f'{field} = {int(digits)}']
    if suffix:
        conditions.append(f"{field}_SUFFIX = '{suffix}'")
    return conditions


def _address_filter(query):
    plain = query.strip().upper().replace('’', "'").replace('–', '-')
    plain = re.sub(r'[,\s]+(?:AUSTRALIA|AUS|AU)\.?$', '', plain)
    plain = re.sub(r'^(?:UNIT|FLAT|APARTMENT|SUITE|SHOP)\s+(\d+[A-Z]?)[,\s/]+(?=\d)', r'\1/', plain)
    conditions = ['DATE_RETIRED IS NULL']
    house = _HOUSE.match(plain)
    if house:
        unit, unit_suffix, first, first_suffix, last, last_suffix = house.groups()
        conditions.extend(_digit_filter('NUMBER_FIRST', first, first_suffix))
        if unit:
            conditions.extend(_digit_filter('FLAT_NUMBER', unit, unit_suffix))
        if last:
            conditions.extend(_digit_filter('NUMBER_LAST', last, last_suffix))
        plain = plain[house.end():]
    words = _WORDS.findall(plain)
    if not words or not any(letter.isalpha() for letter in words[0]):
        return ''

    # G-NAF stores street types in full. Leave possible street names such as
    # "St Georges" alone; expand suffixes like "Rd" which cannot match "Road".
    for index in range(1, len(words)):
        word = words[index]
        expanded = _ROAD_TYPES.get(word.lower(), word).upper()
        if not expanded.startswith(word):
            words[index] = expanded
    words = [word.replace("'", "''") for word in words]
    conditions.append(f"STREET_NAME LIKE '{words[0]}%'")
    if len(words) > 1:
        phrase = '% '.join(words)
        conditions.append(f"COMPLETE_ADDRESS LIKE '%{phrase}%'")
    return ' AND '.join(conditions)


def _suggest_endpoint(base):
    url = urlsplit(base)
    host = url.hostname or ''
    try:
        local = ipaddress.ip_address(host).is_loopback
    except ValueError:
        local = host.lower() == 'localhost'
    if (not host or url.username is not None or url.password is not None or url.query or url.fragment
            or (url.scheme != 'https' and not (url.scheme == 'http' and local))):
        raise ValueError('Invalid Australian address service URL')
    root = base.rstrip('/')
    return root if url.path.rstrip('/').endswith('/suggest') else root + '/suggest'


def _display_values(values):
    found = {}
    for value in values:
        if not isinstance(value, str):
            continue
        address = ' '.join(value.split())
        address = re.sub(r',\s*(ACT|NSW|NT|OT|QLD|SA|TAS|VIC|WA),\s*(\d{4})$', r' \1 \2', address)
        if address and not address.casefold().endswith(', australia'):
            address += ', Australia'
        if address and len(address) <= 500:
            found.setdefault(address.casefold(), address)
        if len(found) == 6:
            break
    return list(found.values())


def australian_addresses(query, fetch_json):
    """Use the keyless national layer by default or an operator's gnaf-autocomplete service."""
    base = os.environ.get('CLASSIFIRE_GNAF_URL', '').strip()
    key = os.environ.get('CLASSIFIRE_GNAF_API_KEY', '').strip()
    if base or key:
        endpoint = _suggest_endpoint(base or _HOSTED)
        params = urlencode({'q': query[:200], 'limit': 6})
        reply = fetch_json(endpoint + '?' + params, headers={'X-API-Key': key} if key else {})
        if not isinstance(reply, dict) or 'error' in reply or not isinstance(reply.get('results'), list):
            raise ValueError('Invalid gnaf-autocomplete response')
        return _display_values(row.get('display') for row in reply['results'] if isinstance(row, dict))

    where = _address_filter(query)
    if not where:
        return []
    params = {'f': 'json', 'where': where, 'outFields': 'COMPLETE_ADDRESS',
              'returnGeometry': 'false', 'resultRecordCount': 24}
    reply = fetch_json(_LAYER + '?' + urlencode(params))
    if not isinstance(reply, dict) or 'error' in reply or not isinstance(reply.get('features'), list):
        raise ValueError('Invalid G-NAF feature response')
    rows = (feature.get('attributes') for feature in reply['features'] if isinstance(feature, dict))
    return _display_values(row.get('COMPLETE_ADDRESS') for row in rows if isinstance(row, dict))
