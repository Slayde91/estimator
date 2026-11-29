"""Resolve countryless postal addresses against bundled Australian and New Zealand localities."""
from collections import defaultdict
from functools import cache, lru_cache
import re
import unicodedata

from .catalog import ROOT
from .postal_streets import street_country


_AU_STATES = {
    'australian capital territory': 'act', 'new south wales': 'nsw', 'northern territory': 'nt',
    'queensland': 'qld', 'south australia': 'sa', 'tasmania': 'tas', 'victoria': 'vic',
    'western australia': 'wa',
}
_STREET_END = re.compile(
    r'\b(?:st(?:reet)?|r(?:oa)?d|ave(?:nue)?|ln|lane|dr(?:ive)?|pl(?:ace)?|c(?:our)?t|cres(?:cent)?|'
    r'tce|terrace|way|pde|parade|hwy|highway|cct|circuit|cl(?:ose)?|grove|gr|quay|sq(?:uare)?|'
    r'esplanade|blvd|boulevard|walk|mews|gardens|track|trail|rise|ridge|loop|point|brae)'
    r'(?: (?:north|south|east|west))?$|\b(?:po box|private bag|rd) \d+$'
)


def postal_text(value):
    plain = unicodedata.normalize('NFKD', value.casefold())
    plain = ''.join(c for c in plain if not unicodedata.combining(c) and c not in ".’'")
    return ' '.join(re.findall(r'[^\W_]+', plain))


@cache
def _reference():
    places = defaultdict(set)
    regions = {name: ('AU', code) for name, code in _AU_STATES.items()}
    for country in ('AU', 'NZ'):
        with (ROOT / 'data' / f'postal-{country.lower()}.tsv').open(encoding='utf-8') as rows:
            for row in rows:
                if row.startswith('#') or not row.strip():
                    continue
                postcode, name, region = row.rstrip('\r\n').split('\t')
                region = postal_text(region).removesuffix(' region')
                places[postal_text(name)].add((postcode, country, region))
                if region:
                    regions[region] = (country, region)
    regions['manawatu whanganui'] = ('NZ', 'manawatu wanganui')
    return places, regions


def _locality(line, places):
    if line in places:
        return line
    # Single-line addresses can run directly from the street into the suburb.
    # Only split at a street ending, so "North Sydney" cannot collapse to "Sydney".
    words = line.split()
    for i in range(1, len(words)):
        name = ' '.join(words[i:])
        if name in places and _STREET_END.search(' '.join(words[:i])):
            return name
    return None


def _split_region(line, regions):
    words = line.removesuffix(' region').split()
    for i in range(len(words)):
        region = regions.get(' '.join(words[i:]))
        if region:
            return ' '.join(words[:i]), region
    return line, None


def _take_postcode(lines):
    if lines and (match := re.search(r'(?:^| )([0-9]{4})$', lines[-1])):
        prefix = lines.pop()[:match.start()]
        if prefix:
            lines.append(prefix)
        return match[1]
    return None


@lru_cache(maxsize=2048)
def inferred_country(address):
    lines = [text for part in re.split(r'[,;\r\n]+', address) if (text := postal_text(part))]
    postcode = _take_postcode(lines)
    if not lines:
        return None

    places, regions = _reference()
    last = lines[-1]
    remainder, region = _split_region(last, regions)
    if region:
        before_region = lines[:-1] + ([remainder] if remainder else [])
        regional_postcode = postcode or _take_postcode(before_region)
        locality = _locality(before_region[-1], places) if before_region else None
        if locality:
            return _matching_country(places[locality], regional_postcode, region)
    # Auckland and Wellington, for example, can be either a region or the city itself.
    if not postcode:
        return street_country(address, postal_text)
    locality = _locality(last, places)
    if not locality:
        return None
    country = _matching_country(places[locality], postcode)
    if country and len(lines) > 1 and (suburb := _locality(lines[-2], places)):
        if _matching_country(places[suburb], postcode) != country:
            return None
    return country


def _matching_country(entries, postcode, region=None):
    countries = {country for code, country, area in entries
                 if (postcode is None or code == postcode) and (region is None or (country, area) == region)}
    return countries.pop() if len(countries) == 1 else None
