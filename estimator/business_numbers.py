"""Read-only company number suggestions for the office directory and public registers."""
from collections import OrderedDict
from http.client import HTTPException
from itertools import chain
import re
from threading import BoundedSemaphore, Lock
from time import monotonic

from .catalog import ValidationError


PREFIX = re.compile(r'^(NZBN|ABN)(?=\s*[:#]|[\s.-]*[0-9])\s*[:#]?\s*', re.I)
NUMBER = re.compile(r'[0-9][0-9\s.-]*')
ADDRESS_FIELDS = ('business_address', 'postal_address', 'billing_address', 'locality')


def split_query(value, country):
    value = ' '.join(value.split())
    prefix = PREFIX.match(value)
    if prefix:
        country = 'NZ' if prefix[1].upper() == 'NZBN' else 'AU'
        value = value[prefix.end():]
    if NUMBER.fullmatch(value):
        value = re.sub(r'\D', '', value)
        if not prefix:
            country = number_country(value) or ('NZ' if len(value) == 12 else country)
    return value, country


def number_country(number):
    if not re.fullmatch('[0-9]+', number) or not number.strip('0'):
        return None
    digits = [int(n) for n in number]
    if len(digits) == 11:
        digits[0] -= 1
        weights = (10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19)
        if sum(digit * weight for digit, weight in zip(digits, weights)) % 89 == 0:
            return 'AU'
    if len(digits) == 13 and (sum(digits[::2]) + 3 * sum(digits[1::2])) % 10 == 0:
        return 'NZ'
    return None


def record(raw, country):
    if not isinstance(raw, dict) or not isinstance(raw.get('number'), str):
        return None
    number, _ = split_query(raw['number'], country)
    name = raw.get('name')
    if number_country(number) != country or not isinstance(name, str) or not name.strip():
        return None
    result = {'country': country, 'number': number, 'name': name.strip()}
    for key in ADDRESS_FIELDS:
        value = raw.get(key)
        if isinstance(value, str) and value.strip():
            result[key] = value.strip()
    return result


def saved_companies(query, country, accounts, profile, by_name=False):
    matches = {}
    terms = query.casefold().split()
    for row in chain(accounts, (profile,) if profile else ()):
        saved_number = row.get('number') or ''
        local_country = country
        if by_name:
            normal_number, _ = split_query(saved_number, country)
            local_country = number_country(normal_number) or country
        result = record(row, local_country)
        if not result and by_name and row.get('account_id') and row.get('name'):
            result = {'country': local_country, 'name': row['name'], 'number': ''}
            if row.get('billing_address'):
                result['billing_address'] = row['billing_address']
        if not result:
            continue
        name = result['name'].casefold()
        if not (result['number'].startswith(query) or all(term in name for term in terms)
                or (by_name and query.casefold() in saved_number.casefold())):
            continue
        if row.get('account_id'):
            result['account_id'] = row['account_id']
            result['saved_number'] = saved_number
        same = matches.setdefault((result['number'], name), result)
        for key, value in result.items():
            same.setdefault(key, value)
    def match_order(row):
        name = row['name'].casefold()
        return row['number'] != query, not name.startswith(query.casefold()), name

    return sorted(matches.values(), key=match_order)[:30 if by_name else 8]


class BusinessNumbers:
    def __init__(self):
        self.cache = OrderedDict()
        self.lock = Lock()
        self.slots = {'AU': BoundedSemaphore(3), 'NZ': BoundedSemaphore(3)}

    def lookup(self, body, directory, profile):
        if not isinstance(body, dict) or set(body) - {'field'} != {'country', 'query', 'source'}:
            raise ValidationError('Invalid business number search.')
        country, query, source = body['country'], body['query'], body['source']
        if 'field' in body and (body['field'] != 'name' or source != 'saved'):
            raise ValidationError('Invalid business number search.')
        if (country not in ('AU', 'NZ') or source not in ('saved', 'register', 'detail')
                or not isinstance(query, str) or len(query) > 120):
            raise ValidationError('Invalid business number search.')
        query, country = split_query(query, country)
        if source == 'detail' and number_country(query) != country:
            raise ValidationError('Invalid business number.')
        if len(query) < (2 if source == 'saved' else 3) or (query.isdecimal() and len(query) > 13):
            return {'items': []}
        if source == 'saved':
            return {'items': saved_companies(query, country, directory(), profile() if profile else None, by_name='field' in body)}
        key = (country, source, query.casefold())
        with self.lock:
            cached = self.cache.get(key)
            if cached and cached[0] > monotonic():
                self.cache.move_to_end(key)
                return {'items': cached[1]}
        slot = self.slots[country]
        if not slot.acquire(blocking=False):
            return {'items': [], 'unavailable': True}
        try:
            if country == 'AU':
                from . import au_business_lookup as provider
            else:
                from . import nz_business_lookup as provider
            rows = [provider.resolve(query)] if source == 'detail' else provider.suggest(query, limit=8)
            items = []
            seen = set()
            for raw in rows:
                item = record(raw, country)
                if not item or item['number'] in seen or (source == 'detail' and item['number'] != query):
                    continue
                items.append(item)
                seen.add(item['number'])
                if len(items) == 8:
                    break
            with self.lock:
                self.cache[key] = (monotonic() + 300, items)
                self.cache.move_to_end(key)
                if len(self.cache) > 256:
                    self.cache.popitem(last=False)
            return {'items': items}
        except (OSError, HTTPException, ValueError):
            return {'items': [], 'unavailable': True}
        finally:
            slot.release()
