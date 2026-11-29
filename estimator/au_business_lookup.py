"""Search current public ABN records without registering or downloading a dataset.

The ABR publishes only the state and postcode of the main business location.
Use those as a suggestion hint, never as a street, postal or billing address.
On selection, an exactly matched, current GLEIF headquarters may supply the
business address. Most ABN holders do not have an LEI.
"""
import json
import re
from html.parser import HTMLParser
from http.client import HTTPException
from urllib.parse import urlencode
from urllib.request import Request, build_opener

from .travel import NoRedirect


_ABR = 'https://abr.business.gov.au'
# ASIC Company Dataset – Current, published weekly on data.gov.au.
_ASIC_RESOURCE = '5c3914e6-413e-4a2c-b890-bf8efe3eabf2'
_DATASTORE = 'https://data.gov.au/data/api/3/action/datastore_search_sql'
_MAX_BYTES = 768 * 1024
_NUMBER = re.compile(r'(ABN|ACN)?\s*[:#]?\s*([0-9][0-9\s-]*)', re.IGNORECASE)
_ABN = re.compile(r'[0-9]{11}')
_ABN_WEIGHTS = (10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19)


def valid_abn(number):
    if not isinstance(number, str) or not _ABN.fullmatch(number):
        return False
    return (sum(int(digit) * weight for digit, weight in zip(number, _ABN_WEIGHTS)) - 10) % 89 == 0


def _fetch(url, accept, timeout=5):
    request = Request(url, headers={'Accept': accept, 'User-Agent': 'CLASSIFIRE/1.0 (business lookup)'})
    try:
        with build_opener(NoRedirect()).open(request, timeout=timeout) as reply:
            raw = reply.read(_MAX_BYTES + 1)
    except HTTPException as exc:
        raise OSError('Australian business register unavailable') from exc
    if len(raw) > _MAX_BYTES:
        raise ValueError('Oversized Australian business register response')
    return raw.decode('utf-8-sig')


class _RegisterPage(HTMLParser):
    """Read the public register's table cells and its explicit no-match headings."""

    def __init__(self, html):
        super().__init__()
        self.rows = []
        self.headings = []
        self.row = self.cell = self.heading = None
        self.feed(html)
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag in ('h1', 'h2'):
            self.heading = []
        elif tag == 'tr':
            self.row = []
        elif tag in ('td', 'th') and self.row is not None:
            self.cell = []

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data)
        if self.heading is not None:
            self.heading.append(data)

    def handle_endtag(self, tag):
        if tag in ('h1', 'h2') and self.heading is not None:
            self.headings.append(' '.join(' '.join(self.heading).split()))
            self.heading = None
        elif tag in ('td', 'th') and self.cell is not None:
            self.row.append(' '.join(' '.join(self.cell).split()))
            self.cell = None
        elif tag == 'tr' and self.row is not None:
            self.rows.append(self.row)
            self.row = self.cell = None

    def detail(self, expected=None):
        if any(h.startswith(('ABN not found', 'Invalid ABN', 'No record found matching ABN')) for h in self.headings):
            return None
        title = next((h for h in self.headings if h.startswith('Current details for ABN ')), '')
        match = re.match(r'Current details for ABN ([0-9]{2} [0-9]{3} [0-9]{3} [0-9]{3})\b', title)
        number = match[1].replace(' ', '') if match else ''
        details = {row[0]: row[1] for row in self.rows if len(row) == 2 and row[0].endswith(':')}
        if not valid_abn(number) or (expected and number != expected) or not details.get('ABN status:') or not details.get('Entity name:'):
            raise ValueError('Unexpected ABN Lookup detail response')
        if not details['ABN status:'].startswith('Active'):
            return None
        return {'number': number, 'name': details['Entity name:'], 'country': 'AU',
                'locality': details.get('Main business location:', '')}

    def names(self, limit):
        if any(h.startswith('Current details for ABN ') for h in self.headings):
            record = self.detail()
            return [record] if record else []
        if any('No matching names found' in h for h in self.headings):
            return []
        if ['ABN', 'Name', 'Type', 'Location'] not in self.rows:
            raise ValueError('Unexpected ABN Lookup search response')
        records = {}
        for row in self.rows:
            if len(row) != 4 or not row[1]:
                continue
            match = re.fullmatch(r'([0-9]{2} [0-9]{3} [0-9]{3} [0-9]{3}) Active', row[0])
            if not match:
                continue
            number = match[1].replace(' ', '')
            if valid_abn(number):
                locality = re.sub(r'^([0-9]{4}) ([A-Z]{2,3})$', r'\2 \1', row[3])
                records.setdefault(number, {'number': number, 'name': row[1], 'country': 'AU', 'locality': locality})
            if len(records) == limit:
                break
        return list(records.values())

    def asic_number(self):
        for row in self.rows:
            if len(row) == 1:
                match = re.fullmatch(r'([0-9]{3} [0-9]{3} [0-9]{3}) View record on the ASIC website', row[0], re.I)
                if match:
                    return match[1].replace(' ', '')
        return ''


def _headquarters(record, asic_number):
    # GLEIF authority RA000013 is the Australian Business Register and
    # RA000014 is ASIC's Register of Companies. The ASIC number must come
    # from the ABR record itself; it cannot be assumed from the ABN suffix.
    number = record['number']
    numbers = {'RA000013': number}
    variants = [number, f'{number[:2]} {number[2:5]} {number[5:8]} {number[8:]}']
    if asic_number:
        numbers['RA000014'] = asic_number
        variants.extend([asic_number, ' '.join(re.findall(r'.{3}', asic_number))])
    url = 'https://api.gleif.org/api/v1/lei-records?' + urlencode({
        'filter[entity.registeredAs]': ','.join(variants), 'page[size]': 12})
    payload = json.loads(_fetch(url, 'application/vnd.api+json', timeout=3))
    items = payload.get('data') if isinstance(payload, dict) else None
    if not isinstance(items, list) or len(items) != (payload.get('meta', {}).get('pagination', {}).get('total')):
        return ''
    addresses = set()
    legal_name = re.findall(r'\w+', record['name'].casefold())
    for item in items:
        fields = item['attributes']
        entity = fields['entity']
        authority = entity.get('registeredAt', {}).get('id')
        if (authority not in numbers or re.sub(r'\s+', '', entity.get('registeredAs') or '') != numbers[authority]
                or fields['registration']['status'] != 'ISSUED' or entity['status'] != 'ACTIVE'
                or entity['jurisdiction'].split('-')[0] != 'AU'
                or re.findall(r'\w+', entity['legalName']['name'].casefold()) != legal_name):
            continue
        address = entity.get('headquartersAddress') or {}
        lines = address.get('addressLines')
        if not isinstance(lines, list) or address.get('country') != 'AU':
            continue
        street = [line.strip() for line in lines if isinstance(line, str) and line.strip()]
        if not street or any(re.search(r'\b(?:P\.?\s*O\.?|GPO)\s*BOX\b|\bLOCKED BAG\b', line, re.I) for line in street):
            continue
        city = (address.get('city') or '').strip()
        if city and city.casefold() not in [line.casefold() for line in street]:
            street.append(city)
        region = (address.get('region') or '').removeprefix('AU-')
        locality = ' '.join(filter(None, (region, address.get('postalCode'))))
        addresses.add(', '.join(filter(None, (*street, locality, 'Australia'))))
    return addresses.pop() if len(addresses) == 1 else ''


def _by_prefix(digits, limit, acn=False):
    # ABN Lookup accepts complete numbers. ASIC's open DataStore also supports
    # prefix searches on the ABNs of Australian registered companies.
    field = '"ACN"' if acn else '"ABN"'
    condition = f"{field} LIKE '{digits}%'"
    if len(digits) == 9 and not acn:
        condition = f'''({condition} OR "ACN" = '{digits}')'''
    sql = (f'''SELECT "ABN", "Company Name" FROM "{_ASIC_RESOURCE}" '''
           f'''WHERE {condition} AND "Current Name Indicator" = 'Y' AND "Status" = 'REGD' '''
           f'''AND "ABN" IS NOT NULL LIMIT {limit}''')
    data = json.loads(_fetch(_DATASTORE + '?' + urlencode({'sql': sql}), 'application/json'))
    result = data.get('result') if isinstance(data, dict) and data.get('success') is True else None
    rows = result.get('records') if isinstance(result, dict) else None
    if not isinstance(rows, list):
        raise ValueError('Unexpected ASIC company search response')
    found = {}
    for item in rows:
        if not isinstance(item, dict):
            continue
        number, name = item.get('ABN'), item.get('Company Name')
        if valid_abn(number) and isinstance(name, str) and name.strip():
            found.setdefault(number, {'number': number, 'name': name.strip(), 'country': 'AU'})
    return list(found.values())


def suggest(query, limit=8):
    text = ' '.join(query.split())
    if len(text) < 3 or len(text) > 160 or limit < 1:
        return []
    limit = min(12, int(limit))
    parsed = _NUMBER.fullmatch(text)
    if not parsed:
        if re.match(r'^(?:ABN|ACN)\s*[:#]?\s*$', text, re.I):
            return []
        page = _RegisterPage(_fetch(_ABR + '/Search/ResultsActive?' + urlencode({'SearchText': text}), 'text/html'))
        return page.names(limit)
    prefix = (parsed[1] or '').upper()
    digits = re.sub(r'[\s-]', '', parsed[2])
    if len(digits) == 11 and prefix != 'ACN':
        if not valid_abn(digits):
            return []
        row = _detail_page(digits).detail(digits)
        return [row] if row else []
    if len(digits) < 3 or len(digits) > (9 if prefix == 'ACN' else 10):
        return []
    return _by_prefix(digits, limit, acn=prefix == 'ACN')


def _detail_page(digits):
    return _RegisterPage(_fetch(_ABR + '/ABN/View?' + urlencode({'abn': digits}), 'text/html'))


def resolve(number):
    digits = re.sub(r'[\s-]', '', number)
    if not valid_abn(digits):
        return None
    page = _detail_page(digits)
    record = page.detail(digits)
    if record:
        try:
            address = _headquarters(record, page.asic_number())
        except (OSError, ValueError, TypeError, AttributeError, KeyError):
            address = ''
        if address:
            record['business_address'] = address
    return record
