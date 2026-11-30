"""Transient one-way driving estimates from the browser's current location to the site."""
import json
import os
import re
from collections import OrderedDict, deque
from contextlib import nullcontext
from http.client import HTTPException
from threading import BoundedSemaphore, Lock
from time import monotonic, sleep
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, build_opener

from .postal_localities import postal_text
from .postal_streets import _ROAD_TYPES
from .site_geocode import COUNTRY_SUFFIX, country_for_address, geocode
from .travel import NoRedirect, coordinates

GEOCODER = 'https://api.heigit.org/pelias/v1/search'
DIRECTIONS = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/json'
OSRM_DIRECTIONS = 'https://routing.openstreetmap.de/routed-car/route/v1/driving/'
MAX_SNAP_METRES = 500
USER_AGENT = 'CLASSIFIRE/1.0 (site routing; +https://github.com/Slayde91/estimator)'
KEY_ENV = 'OPENROUTESERVICE_API_KEY'


def _address(value):
    if not isinstance(value, str) or len(value) > 1200 or re.search(r'[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]', value):
        return ''
    parts = [' '.join(part.split()) for part in re.split(r'[,;\r\n]+', value) if part.strip()]
    query = ', '.join(parts)
    if len(query) <= 140:
        return query
    # Pelias truncates search text at 140 characters. Keep the complete street,
    # locality and postcode when a long company/building line precedes them.
    for i, part in enumerate(parts[1:], 1):
        if re.match(r'^\d[\w/–-]*\s+[^\W\d_]', part):
            suffix = ', '.join(parts[i:])
            if len(suffix) <= 140:
                return suffix
    return ''


def _number(value, low, high):
    return type(value) in (float, int) and low <= value <= high


def _street_words(value):
    return ' ' + ' '.join(_ROAD_TYPES.get(word, word) for word in postal_text(value).split()) + ' '


def _place(features, query, country):
    """Use a resolved street address or named venue, never a locality centroid."""
    if not isinstance(features, list):
        raise TypeError('Invalid geocoding response')
    street_words = _street_words(query)
    postcode = re.search(r'\b([0-9]{4})\s*[, ]*$', COUNTRY_SUFFIX.sub('', query)) if country in ('AUS', 'NZL') else None
    matches = []
    for feature in features:
        props = feature['properties']
        geometry = feature['geometry']
        if not isinstance(props, dict) or not isinstance(geometry, dict):
            raise TypeError('Invalid geocoding feature')
        coords = geometry['coordinates']
        if (geometry['type'] != 'Point' or not isinstance(coords, list) or len(coords) != 2
                or not _number(coords[0], -180, 180) or not _number(coords[1], -90, 90)):
            raise ValueError('Invalid geocoding coordinates')
        score = props.get('confidence')
        if (not _number(score, 0.8, 1) or props.get('match_type') == 'fallback'
                or (country and props.get('country_a') != country)):
            continue
        layer = props.get('layer')
        if layer == 'address':
            street, house = props.get('street'), props.get('housenumber')
            if not isinstance(street, str) or not street.strip() or not isinstance(house, str) or not house.strip():
                continue
            # In "4/70 Example Road" only 70 is the street number.
            name = f'{house} {street}'
        elif layer == 'venue':
            name = props.get('name')
        else:
            continue
        if not isinstance(name, str) or not name.strip():
            continue
        _, matched, area = street_words.partition(_street_words(name))
        if not matched:
            continue
        provider_postcode = props.get('postalcode')
        if postcode and provider_postcode and str(provider_postcode) != postcode[1]:
            continue
        # An incomplete entry such as "12 Queen Street" can yield a confident
        # match in several cities. A matching state alone is insufficient.
        places = (props.get(key) for key in ('postalcode', 'neighbourhood', 'borough', 'locality', 'localadmin'))
        if not any(isinstance(part, str) and part.strip() and _street_words(part) in ' ' + area for part in places):
            continue
        matches.append((score, tuple(coords)))
    if not matches:
        return None
    score, best = max(matches, key=lambda item: item[0])
    # Multiple sources can describe the same building. Equally plausible
    # matches on different sites cannot safely determine a travel estimate.
    for other_score, point in matches:
        if score - other_score < 0.05 and max(abs(point[i] - best[i]) for i in (0, 1)) > 0.0005:
            return None
    return best


class SiteRouteService:
    def __init__(self, *, key=None, opener=None, clock=monotonic):
        key = os.environ.get(KEY_ENV, '') if key is None else key
        self._key = key.strip() if isinstance(key, str) else ''
        if self._key and (not self._key.isascii() or not self._key.isprintable()):
            self._key = None
        self._open = opener or build_opener(NoRedirect()).open
        self._clock = clock
        self._cache = OrderedDict()
        self._lock = Lock()
        self._slots = BoundedSemaphore(3)
        self._osrm_lock = Lock()
        self._next_osrm_request = 0
        self._requests = deque()
        self._retry_at = 0

    def _json(self, url, body=None):
        with self._lock:
            now = self._clock()
            while self._requests and self._requests[0] <= now - 60:
                self._requests.popleft()
            if now < self._retry_at or len(self._requests) >= 40:
                raise ValueError('Route provider busy')
            self._requests.append(now)
        headers = {'User-Agent': USER_AGENT, 'Accept': 'application/json'}
        if self._key and urlsplit(url).netloc == 'api.heigit.org':
            headers['Authorization'] = self._key
        data = None
        if body is not None:
            headers['Content-Type'] = 'application/json'
            data = json.dumps(body).encode()
        request = Request(url, headers=headers, data=data)
        try:
            with self._open(request, timeout=5) as response:
                payload = response.read(65537)
        except HTTPError as error:
            if error.code in (401, 403, 429):
                delay = error.headers.get('Retry-After', '') if error.headers else ''
                seconds = min(int(delay), 3600) if re.fullmatch(r'[0-9]{1,6}', delay) else 60
                with self._lock:
                    self._retry_at = max(self._retry_at, self._clock() + max(1, seconds))
            error.close()
            raise
        if len(payload) > 65536:
            raise ValueError('Oversized routing response')
        return json.loads(payload)

    def _cached(self, key, load):
        with self._lock:
            entry = self._cache.get(key)
            if entry and entry[0] > self._clock():
                self._cache.move_to_end(key)
                return entry[1]
        value = load()
        with self._lock:
            ttl = 3600 if self._key else 86400
            if value is None:
                ttl = 300
            self._cache[key] = (self._clock() + ttl, value)
            self._cache.move_to_end(key)
            if len(self._cache) > 256:
                self._cache.popitem(last=False)
        return value

    def _point(self, address):
        def resolve():
            if not self._key:
                return geocode(address, self._json)
            country = country_for_address(address)
            params = {'text': address, 'size': 5, 'layers': 'address,venue'}
            if country:
                params['boundary.country'] = country
            return _place(self._json(GEOCODER + '?' + urlencode(params))['features'], address, country)
        return self._cached(('address', address.casefold()), resolve)

    def _osrm_summary(self, start, end):
        # Each service instance is shared by the local server's request threads.
        # The caller holds _osrm_lock through the entire request and cache fill.
        delay = self._next_osrm_request - self._clock()
        if delay > 0:
            sleep(delay)
        self._next_osrm_request = self._clock() + 1
        coordinates = ';'.join(f'{lon:.6f},{lat:.6f}' for lon, lat in (start, end))
        options = urlencode({'overview': 'false', 'steps': 'false', 'generate_hints': 'false',
                             'radiuses': f'{MAX_SNAP_METRES};{MAX_SNAP_METRES}'})
        result = self._json(f'{OSRM_DIRECTIONS}{coordinates}?{options}')
        if result['code'] != 'Ok':
            raise ValueError('No driving route')
        waypoints = result['waypoints']
        if (not isinstance(waypoints, list) or len(waypoints) != 2
                or not all(_number(point['distance'], 0, MAX_SNAP_METRES) for point in waypoints)):
            raise ValueError('Address is too far from a routable road')
        return result['routes'][0]

    def _drive(self, start, end):
        if start == end:
            return 0, 0
        if self._key:
            payload = self._json(DIRECTIONS, {'coordinates': [start, end], 'units': 'm',
                                             'instructions': False, 'geometry': False})
            summary = payload['routes'][0]['summary']
        else:
            summary = self._osrm_summary(start, end)
        distance, duration = summary['distance'], summary['duration']
        if not _number(distance, 0, 50_000_000) or not _number(duration, 0, 31_536_000):
            raise ValueError('Invalid routing summary')
        return distance, duration

    def lookup(self, origin, destination):
        live = coordinates(origin)
        start = (round(live['longitude'], 6), round(live['latitude'], 6))
        if destination == '':
            return {'status': 'missing_destination'}
        if self._key is None:
            return {'status': 'not_configured'}
        destination = _address(destination)
        if not destination:
            return {'status': 'address_not_found'}
        if not self._slots.acquire(blocking=False):
            return {'status': 'unavailable'}
        try:
            end = self._point(destination)
            if end is None:
                return {'status': 'address_not_found'}
            with nullcontext() if self._key else self._osrm_lock:
                distance, duration = self._cached(('drive', start, end), lambda: self._drive(start, end))
            result = {'status': 'ok', 'distance_m': distance, 'duration_s': duration,
                      'provider': 'openrouteservice' if self._key else 'osrm'}
            if not self._key:
                result['address_sources'] = [{'AUS': 'gnaf', 'NZL': 'linz'}[country_for_address(destination)]]
            return result
        except (HTTPException, OSError, ValueError, TypeError, KeyError, IndexError, RecursionError):
            return {'status': 'unavailable'}
        finally:
            self._slots.release()
