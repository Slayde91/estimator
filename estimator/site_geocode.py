"""Resolve AU/NZ street addresses to address points in the public G-NAF and LINZ layers."""
import re
from urllib.parse import urlencode

from . import au_addresses, nz_addresses
from .postal_localities import _AU_STATES, _reference, inferred_country, postal_text
from .postal_streets import _ROAD_TYPES

COUNTRY_SUFFIX = re.compile(r'\b(australia|new zealand|aotearoa|aus|nzl|au|nz)\.?$', re.IGNORECASE)
_STREET = re.compile(r'^(?:([a-z0-9-]+\s*/\s*))?(\d{1,7}[a-z]?(?:\s*[-–]\s*\d{1,7}[a-z]?)?)\s+(.+)$', re.IGNORECASE)
_UNIT = re.compile(r'^(?:unit|flat|apartment|suite|shop)\s+([a-z0-9-]+)[,\s/]+(?=\d)', re.IGNORECASE)
_AU_FIELDS = ('FLAT_NUMBER_PREFIX,FLAT_NUMBER,FLAT_NUMBER_SUFFIX,NUMBER_FIRST_PREFIX,NUMBER_FIRST,'
              'NUMBER_FIRST_SUFFIX,NUMBER_LAST_PREFIX,NUMBER_LAST,NUMBER_LAST_SUFFIX,STREET_NAME,'
              'STREET_TYPE,STREET_SUFFIX,LOCALITY_NAME,STATE,POSTCODE')
_NZ_FIELDS = 'full_address_number,full_road_name,suburb_locality,town_city'


def country_for_address(value):
    suffix = COUNTRY_SUFFIX.search(value)
    if suffix:
        return 'AUS' if suffix[1].lower() in ('australia', 'aus', 'au') else 'NZL'
    return {'AU': 'AUS', 'NZ': 'NZL'}.get(inferred_country(value))


def _normal(text):
    return ' '.join(_ROAD_TYPES.get(word, word) for word in postal_text(text).split())


def _number_text(row, name):
    if row.get(name) is None:
        return ''
    return f"{row.get(name + '_PREFIX') or ''}{row[name]}{row.get(name + '_SUFFIX') or ''}".lower()


def _au_match(row, number, rest, postcode):
    first, last = _number_text(row, 'NUMBER_FIRST'), _number_text(row, 'NUMBER_LAST')
    unit = _number_text(row, 'FLAT_NUMBER')
    official = (unit + '/' if unit else '') + first + ('-' + last if last else '')
    if number != official or (postcode and postcode != str(row.get('POSTCODE'))):
        return False
    street = ' '.join(row.get(key) or '' for key in ('STREET_NAME', 'STREET_TYPE', 'STREET_SUFFIX'))
    locality, state = row.get('LOCALITY_NAME') or '', row.get('STATE') or ''
    # A postcode can locate an address without a named locality. A state alone cannot.
    areas = [locality, f'{locality} {state}'] if locality else []
    if postcode:
        areas.extend(('', state))
    return any(rest == _normal(street + ' ' + area) for area in areas)


def _nz_match(row, number, rest, postcode):
    if number != str(row.get('full_address_number') or '').lower():
        return False
    road = row.get('full_road_name') or ''
    suburb, city = row.get('suburb_locality') or '', row.get('town_city') or ''
    areas = [area for area in (suburb, city, (suburb + ' ' + city).strip()) if area]
    if not any(rest == _normal(road + ' ' + area) for area in areas):
        return False
    if postcode:
        # LINZ describes physical addresses. Check any supplied postal code against the
        # bundled NZ locality directory, preferring the more specific suburb.
        places, _ = _reference()
        entries = [entry for entry in places.get(postal_text(suburb), ()) if entry[1] == 'NZ']
        if not entries:
            entries = [entry for entry in places.get(postal_text(city), ()) if entry[1] == 'NZ']
        return any(code == postcode for code, _, _ in entries)
    return True


def geocode(address, read_json):
    """Return one unambiguous WGS84 (longitude, latitude) point, or None for no match."""
    country = country_for_address(address)
    if not country:
        return None
    query = COUNTRY_SUFFIX.sub('', address).strip(' ,')
    # A company/building name may occupy its own line before the street.
    parts = query.split(',')
    for i in range(len(parts)):
        query = _UNIT.sub(r'\1/', ','.join(parts[i:]).strip())
        if _STREET.fullmatch(query):
            break
    else:
        return None
    postal = re.search(r'[,\s]+(\d{4})$', query)
    postcode = postal[1] if postal else None
    if postal:
        query = query[:postal.start()]
    if country == 'AUS':
        for long_state, state in _AU_STATES.items():
            query = re.sub(r'\b' + long_state + '$', state, query, flags=re.IGNORECASE)
    street = _STREET.fullmatch(query)
    if not street:
        return None
    number = re.sub(r'\s+', '', (street[1] or '') + street[2]).lower().replace('–', '-')
    rest = _normal(street[3])
    if country == 'AUS':
        where = au_addresses._address_filter(query)
        if not where:
            return None
        if not street[1]:
            where += ' AND FLAT_NUMBER IS NULL'
        if postcode:
            where += f" AND POSTCODE = '{postcode}'"
        endpoint, fields, match = au_addresses._LAYER, _AU_FIELDS, _au_match
    else:
        where = nz_addresses._address_filter(query)
        if not where:
            return None
        # LINZ autocomplete also returns every unit of a building. Restrict this
        # route lookup to the precise street or unit number before the row cap.
        where += f" AND UPPER(full_address_number) = '{number.upper()}'"
        endpoint, fields, match = nz_addresses._LAYER, _NZ_FIELDS, _nz_match
    params = {'f': 'json', 'where': where, 'outFields': fields, 'outSR': 4326,
              'returnGeometry': 'true', 'resultRecordCount': 24}
    response = read_json(endpoint + '?' + urlencode(params))
    if not isinstance(response, dict) or 'error' in response or not isinstance(response.get('features'), list):
        raise ValueError('Invalid address point response')
    if response.get('exceededTransferLimit'):
        return None
    found = set()
    for feature in response['features']:
        if not isinstance(feature, dict):
            raise TypeError('Invalid address point feature')
        row = feature.get('attributes')
        if not isinstance(row, dict) or not match(row, number, rest, postcode):
            continue
        point = feature.get('geometry')
        if not isinstance(point, dict):
            raise TypeError('Invalid address point geometry')
        x, y = point.get('x'), point.get('y')
        if type(x) not in (int, float) or type(y) not in (int, float) or not (-180 <= x <= 180 and -90 <= y <= 90):
            raise ValueError('Invalid address point coordinates')
        found.add((x, y))
    return found.pop() if len(found) == 1 else None
