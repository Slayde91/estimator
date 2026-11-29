"""Match saved text to indexed AU/NZ street and locality pairs without looking up a house number."""
from functools import cache, lru_cache
from hashlib import blake2s
from io import BytesIO
import re
from zipfile import ZipFile

from .catalog import ROOT


_ROAD_TYPES = {
    'al': 'alley', 'arc': 'arcade', 'av': 'avenue', 'ave': 'avenue', 'blvd': 'boulevard',
    'bvd': 'boulevard', 'cct': 'circuit', 'cl': 'close', 'cr': 'crescent', 'cres': 'crescent',
    'ct': 'court', 'dr': 'drive', 'esp': 'esplanade', 'gdns': 'gardens', 'gr': 'grove',
    'hwy': 'highway', 'ln': 'lane', 'pde': 'parade', 'pkwy': 'parkway', 'pl': 'place',
    'rd': 'road', 'sq': 'square', 'st': 'street', 'tce': 'terrace', 'trl': 'trail',
}
_TYPE_WORDS = set(_ROAD_TYPES) | set(_ROAD_TYPES.values()) | {
    'way', 'walk', 'mews', 'track', 'rise', 'ridge', 'loop', 'point', 'brae', 'quay', 'lane',
}
_DIRECTIONS = {'n': 'north', 's': 'south', 'e': 'east', 'w': 'west',
               'ne': 'north east', 'nw': 'north west', 'se': 'south east', 'sw': 'south west'}
_DIRECTION_WORDS = set(_DIRECTIONS) | set(_DIRECTIONS.values())
_HOUSE = re.compile(r'^(?:(?:unit|suite|flat|shop|apartment)\s+[\w-]+[\s/]+)?'
                   r'\d+[a-z]?(?:\s*[-–/]\s*\d+[a-z]?)*\s+', re.IGNORECASE)


@cache
def _street_archive():
    # Keep the small compressed index in memory without pinning the installed file.
    return ZipFile(BytesIO((ROOT / 'data' / 'postal-streets.zip').read_bytes()))


@lru_cache(maxsize=48)
def _street_bucket(country, bucket):
    return frozenset(_street_archive().read(f'{country}/{bucket}.tsv').splitlines())


def _countries(street_words, locality):
    if not street_words or not locality:
        return set()
    words = street_words.copy()
    if len(words) > 1 and words[-2] in _TYPE_WORDS and words[-1] in _DIRECTION_WORDS:
        words[-1] = _DIRECTIONS.get(words[-1], words[-1])
        words[-2] = _ROAD_TYPES.get(words[-2], words[-2])
    words[-1] = _ROAD_TYPES.get(words[-1], words[-1])
    key = (locality + '\t' + ' '.join(words)).encode('utf-8')
    bucket = blake2s(locality.encode('utf-8'), digest_size=1).hexdigest()
    return {country.upper() for country in ('au', 'nz') if key in _street_bucket(country, bucket)}


def street_country(address, normalize):
    parts = [part.strip() for part in re.split(r'[,;\r\n]+', address) if part.strip()]
    if not parts:
        return None
    if len(parts) >= 2:
        street = normalize(_HOUSE.sub('', parts[-2])).split()
        countries = _countries(street, normalize(parts[-1]))
    else:
        # With no separator, try boundaries after the road type and any direction.
        words = normalize(_HOUSE.sub('', parts[0])).split()
        countries = set()
        for i in range(1, len(words) - 1):
            if words[i] in _TYPE_WORDS:
                countries.update(_countries(words[:i+1], ' '.join(words[i+1:])))
                if words[i+1] in _DIRECTION_WORDS:
                    countries.update(_countries(words[:i+2], ' '.join(words[i+2:])))
    return countries.pop() if len(countries) == 1 else None
