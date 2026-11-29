"""NZBN search from eInvoicing receivers, Charities Services and the Global LEI Index."""
from bisect import bisect_left
import csv
from functools import lru_cache
import gzip
from http.client import HTTPException
import json
import re
import unicodedata
from urllib.parse import quote, urlencode
from urllib.request import Request, build_opener

from .business_numbers import number_country
from .catalog import ROOT
from .travel import NoRedirect


_RECEIVERS = ROOT / 'data' / 'nz-business-receivers.tsv.gz'
_CHARITIES = 'https://www.odata.charities.govt.nz/Organisations'
_GLEIF = 'https://api.gleif.org/api/v1/lei-records'
_CHARITY_FIELDS = ('NZBNNumber', 'Name', 'RegistrationStatus', 'StreetAddressCity')
_ADDRESS_PARTS = ('Line1', 'Line2', 'Suburb', 'City', 'Postcode', 'Country')
_PUNCTUATION = re.compile(r'[^\w]+', re.UNICODE)


def _key(name):
    text = unicodedata.normalize('NFKD', name.casefold())
    return _PUNCTUATION.sub(' ', ''.join(c for c in text if not unicodedata.combining(c))).strip()


@lru_cache(maxsize=1)
def _directory(modified):
    rows, numbers, names = [], [], []
    with gzip.open(_RECEIVERS, 'rt', encoding='utf-8', newline='') as source:
        for number, name, trading, region in csv.reader(source, delimiter='\t'):
            rows.append((number, name, region))
            numbers.append(number)
            names.append((_key(name), _key(trading)))
    return rows, numbers, names


def _receiver_search(query, limit):
    # A newly built monthly file takes effect on the next lookup.
    rows, numbers, names = _directory(_RECEIVERS.stat().st_mtime_ns)
    if query.isascii() and query.isdigit():
        first = bisect_left(numbers, query)
        indices = [i for i in range(first, min(first + limit, len(numbers))) if numbers[i].startswith(query)]
    else:
        key = _key(query)
        if not key:
            return []
        exact, prefix, contains = [], [], []
        for i, (legal, trade) in enumerate(names):
            if key == legal or key == trade:
                exact.append(i)
            elif len(prefix) < limit and (legal.startswith(key) or trade.startswith(key)):
                prefix.append(i)
            elif len(contains) < limit and (key in legal or key in trade):
                contains.append(i)
        indices = (exact + prefix + contains)[:limit]
    results = []
    for i in indices:
        number, name, region = rows[i]
        record = {'country': 'NZ', 'number': number, 'name': name}
        if region:
            record['locality'] = region
        results.append(record)
    return results


def _charity_rows(query, limit, detail=False):
    literal = "'" + query.replace("'", "''") + "'"
    if detail:
        expression = 'NZBNNumber eq ' + literal
    elif query.isascii() and query.isdigit():
        expression = 'startswith(NZBNNumber,' + literal + ')'
    else:
        expression = 'substringof(' + literal + ',Name)'
    fields = list(_CHARITY_FIELDS)
    if detail:
        fields.extend(prefix + part for prefix in ('StreetAddress', 'PostalAddress') for part in _ADDRESS_PARTS
                      if prefix + part not in fields)
    params = {'$format': 'json', '$top': limit, '$select': ','.join(fields),
              '$filter': expression + " and RegistrationStatus eq 'Registered'"}
    url = _CHARITIES + '?' + urlencode(params, quote_via=quote, safe='$(),')
    payload = _get_json(url, 128 * 1024)
    if not isinstance(payload, dict) or not isinstance(payload.get('d'), list):
        raise ValueError('Unrecognised Charities Register response')
    return payload['d']


def _get_json(url, size_limit):
    request = Request(url, headers={'Accept': 'application/json', 'User-Agent': 'CLASSIFIRE/1.0 (business lookup)'})
    try:
        with build_opener(NoRedirect()).open(request, timeout=4) as response:
            raw = response.read(size_limit + 1)
    except HTTPException as exc:
        raise OSError('New Zealand business lookup unavailable') from exc
    if len(raw) > size_limit:
        raise ValueError('Oversized New Zealand business lookup response')
    return json.loads(raw)


def _text(row, field):
    value = row.get(field)
    return ' '.join(value.split()) if isinstance(value, str) else ''


def _address(row, prefix):
    line1, line2, suburb, city, postcode, country = (_text(row, prefix + p) for p in _ADDRESS_PARTS)
    if not (line1 or line2):
        return ''
    town = ' '.join(filter(None, (city, postcode)))
    return ', '.join(filter(None, (line1, line2, suburb, town, country)))


def _charities(query, limit, detail=False):
    records = []
    for row in _charity_rows(query, limit, detail):
        if not isinstance(row, dict) or row.get('RegistrationStatus') != 'Registered':
            continue
        number, name = _text(row, 'NZBNNumber'), _text(row, 'Name')
        if not name or number_country(number) != 'NZ' or (query.isdigit() and not number.startswith(query)):
            continue
        record = {'country': 'NZ', 'number': number, 'name': name}
        locality = _text(row, 'StreetAddressCity')
        if locality:
            record['locality'] = locality
        if detail:
            for field, prefix in (('business_address', 'StreetAddress'), ('postal_address', 'PostalAddress')):
                address = _address(row, prefix)
                if address:
                    record[field] = address
        records.append(record)
    return records


def _gleif(query, limit, detail=False):
    # The registeredAs filter is exact. It can also be a short company number,
    # so only a checksum-valid NZBN with a NZ registration authority is usable.
    if query.isdigit() and len(query) != 13:
        return []
    field = 'entity.registeredAs' if query.isdigit() else 'entity.legalName'
    params = {'filter[entity.legalAddress.country]': 'NZ', f'filter[{field}]': query, 'page[size]': limit}
    payload = _get_json(_GLEIF + '?' + urlencode(params), 512 * 1024)
    if not isinstance(payload, dict) or not isinstance(payload.get('data'), list):
        raise ValueError('Unrecognised GLEIF response')
    records = []
    for item in payload['data']:
        attributes = item.get('attributes') if isinstance(item, dict) else None
        if not isinstance(attributes, dict):
            raise ValueError('Unrecognised GLEIF record')
        entity, registration = attributes.get('entity'), attributes.get('registration')
        if not isinstance(entity, dict) or not isinstance(registration, dict):
            raise ValueError('Unrecognised GLEIF record')
        authority = entity.get('registeredAt') or {}
        if (entity.get('jurisdiction') != 'NZ' or entity.get('status') != 'ACTIVE'
                or not isinstance(authority, dict) or authority.get('id') not in ('RA000466', 'RA000749')
                or registration.get('status') != 'ISSUED' or registration.get('corroborationLevel') != 'FULLY_CORROBORATED'):
            continue
        legal_name = entity.get('legalName')
        number, name = _text(entity, 'registeredAs'), _text(legal_name, 'name') if isinstance(legal_name, dict) else ''
        if not name or number_country(number) != 'NZ' or (query.isdigit() and number != query):
            continue
        record = {'country': 'NZ', 'name': name, 'number': number}
        headquarters = entity.get('headquartersAddress')
        if not isinstance(headquarters, dict):
            headquarters = {}
        city = _text(headquarters, 'city')
        if city:
            record['locality'] = city
        if detail:
            lines = headquarters.get('addressLines')
            lines = [line.strip() for line in lines if isinstance(line, str) and line.strip()] if isinstance(lines, list) else []
            if lines and not any(re.search(r'\b(?:p\.?\s*o\.?\s*box|private bag)\b', line, re.I) for line in lines):
                town = ' '.join(filter(None, (city, _text(headquarters, 'postalCode'))))
                country = _text(headquarters, 'country')
                record['business_address'] = ', '.join(filter(None, (*lines, town, country if country != 'NZ' else '')))
        records.append(record)
    return records


def suggest(query, limit=8):
    query = ' '.join(query.split())
    limit = max(0, min(limit, 8))
    if len(query) < 3 or len(query) > 120 or not limit:
        return []
    if query.isdigit() and (len(query) > 13 or (len(query) == 13 and number_country(query) != 'NZ')):
        return []
    local = _receiver_search(query, limit)
    if len(local) == limit or (len(query) == 13 and query.isdigit() and local):
        return local
    by_number = {row['number']: row for row in local}
    error = None
    try:
        for row in _charities(query, limit):
            by_number.setdefault(row['number'], row)
    except (OSError, ValueError) as exc:
        error = exc
    if not by_number:
        for row in _gleif(query, limit):
            by_number.setdefault(row['number'], row)
    if not by_number and error:
        raise error
    return list(by_number.values())[:limit]


def resolve(number):
    if number_country(number) != 'NZ':
        return None
    receivers = _receiver_search(number, 1)
    base = receivers[0] if receivers else None
    error = None
    try:
        charities = _charities(number, 2, detail=True)
    except (OSError, ValueError) as exc:
        error, charities = exc, []
    if len(charities) == 1:
        # The matching NZBN identifies the entity. Preserve MBIE's legal name.
        return {**(base or {}), **charities[0], 'name': (base or charities[0])['name']}
    if len(charities) > 1 and not base:
        # Several charity registrations can use one NZBN. Do not choose an address.
        names = {record['name'] for record in charities}
        if len(names) == 1:
            return {'country': 'NZ', 'number': number, 'name': names.pop()}
    try:
        matches = _gleif(number, 2, detail=True)
    except (OSError, ValueError):
        if base:
            return base
        raise
    if len(matches) == 1:
        match = matches[0]
        if base and _key(base['name']) != _key(match['name']):
            return base
        return {**(base or {}), **match, 'name': (base or match)['name']}
    if not base and error:
        raise error
    return base
