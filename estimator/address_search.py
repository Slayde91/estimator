"""Country-scoped address suggestions from national registers and Photon."""
import json
import re
from collections import OrderedDict
from http.client import HTTPException
from threading import BoundedSemaphore, Lock
from time import monotonic
from urllib.error import URLError
from urllib.parse import urlencode
from urllib.request import Request, build_opener

from .catalog import ValidationError
from .au_addresses import australian_addresses
from .nz_addresses import linz_addresses
from .nz_address_index import local_linz_addresses
from .postal_localities import inferred_country, postal_text
from .travel import NoRedirect


COUNTRY_BY_CURRENCY = {'AUD': 'AU', 'NZD': 'NZ'}
COUNTRY_NAMES = {'AU': 'Australia', 'NZ': 'New Zealand'}


def search_input(body):
    if not isinstance(body, dict) or set(body) != {'query', 'source'} or body['source'] not in ('saved', 'national', 'online'):
        raise ValidationError('Choose an address search source and enter an address.')
    query = body['query']
    if not isinstance(query, str) or len(query) > 250:
        raise ValidationError('Search for an address up to 250 characters long.')
    return ' '.join(query.split()), body['source']


def address_terms(query):
    return postal_text(query).split()


_SAVED_COUNTRY = re.compile(
    r'(?:^|[,;\n]\s*|\b\d{4}\s+)(australia|aus?|new zealand|aotearoa(?: new zealand)?|nzl?)\.?\s*$',
    re.IGNORECASE,
)


def saved_address_matches(address, terms, country):
    """Use the written country first, then check the address against domestic postal localities."""
    if not terms or country not in COUNTRY_NAMES or not isinstance(address, str):
        return False
    folded = address.casefold()
    if not all(term in folded for term in terms):
        if address.isascii() and "'" not in address and '.' not in address:
            return False
        normalized = postal_text(address)
        if not all(term in normalized for term in terms):
            return False
    suffix = _SAVED_COUNTRY.search(folded.strip())
    if not suffix:
        return inferred_country(address) == country
    address_country = 'AU' if suffix[1] in ('australia', 'aus', 'au') else 'NZ'
    return address_country == country


def matching_addresses(query, addresses, country):
    terms = address_terms(query)
    if not terms:
        return []
    found = {}
    for address in addresses:
        if saved_address_matches(address, terms, country):
            value = ', '.join(line.strip() for line in address.splitlines() if line.strip())
            key = value.casefold()
            found.setdefault(key, value)
    return sorted(found.values(), key=lambda s: (not s.casefold().startswith(query.casefold()), s.casefold()))[:6]


def formatted_address(feature, country_code):
    props = feature.get('properties') if isinstance(feature, dict) else None
    if not isinstance(props, dict):
        return ''

    def part(key):
        value = props.get(key)
        return ' '.join(value.split()) if isinstance(value, str) else ''

    if part('countrycode').upper() != country_code:
        return ''
    street = part('street')
    number = part('housenumber')
    name = part('name')
    road = ' '.join(filter(None, (number, street)))
    locality = part('city') or part('town') or part('village') or part('district')
    region = ' '.join(filter(None, (part('state'), part('postcode'))))
    parts = []
    for value in (name if name not in (number, street) else '', road, locality, region):
        if value and value.casefold() not in {p.casefold() for p in parts}:
            parts.append(value)
    if parts and parts[-1].casefold() != COUNTRY_NAMES[country_code].casefold():
        parts.append(COUNTRY_NAMES[country_code])
    return ', '.join(parts)


class AddressSearch:
    def __init__(self, opener=None, *, linz_index=None):
        self.open = opener or build_opener(NoRedirect()).open
        self.linz_index = linz_index
        self.cache = OrderedDict()
        self.lock = Lock()
        self.slots = {source: BoundedSemaphore(3) for source in ('national', 'online')}

    def _fetch_json(self, url, *, headers=None):
        request = Request(url, headers={'Accept': 'application/json', 'User-Agent': 'CLASSIFIRE-Estimator/1.0 (address search)', **(headers or {})})
        with self.open(request, timeout=5) as reply:
            raw = reply.read(131073)
        if len(raw) > 131072:
            raise ValueError('Oversized address response')
        return json.loads(raw)

    def _photon(self, query, country):
        params = {'q': query, 'lang': 'en', 'limit': 6, 'countrycode': country}
        payload = self._fetch_json('https://photon.komoot.io/api/?' + urlencode(params))
        if not isinstance(payload, dict) or not isinstance(payload.get('features'), list):
            raise ValueError('Invalid Photon response')
        return [formatted_address(row, country) for row in payload['features']]

    def online(self, query, currency):
        return self._suggest(query, currency, 'online')

    def national(self, query, currency):
        return self._suggest(query, currency, 'national')

    def _suggest(self, query, currency, source):
        country = COUNTRY_BY_CURRENCY.get(currency)
        if not country or len(query) < 3:
            return {'addresses': []}
        key = (source, country, query.casefold())
        with self.lock:
            cached = self.cache.get(key)
            if cached and monotonic() < cached[0]:
                self.cache.move_to_end(key)
                return cached[1]
        if not self.slots[source].acquire(blocking=False):
            return {'addresses': [], 'unavailable': True}
        try:
            if source == 'online':
                values = self._photon(query, country)
            elif country == 'AU':
                values = australian_addresses(query, self._fetch_json)
            else:
                values = local_linz_addresses(query, self.linz_index)
                if not values:
                    values = linz_addresses(query, self._fetch_json)
            addresses = list(dict.fromkeys(value for value in values if value and len(value) <= 500))[:6]
            result = {'addresses': addresses}
            if addresses and source == 'national':
                result['provider'] = 'gnaf' if country == 'AU' else 'linz'
            with self.lock:
                self.cache[key] = (monotonic() + 300, result)
                self.cache.move_to_end(key)
                if len(self.cache) > 128:
                    self.cache.popitem(last=False)
            return result
        except (HTTPException, URLError, TimeoutError, OSError, ValueError):
            return {'addresses': [], 'unavailable': True}
        finally:
            self.slots[source].release()
