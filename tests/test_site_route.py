"""Offline route-service tests for both the public default and keyed ORS."""
import json
import unittest
from functools import partial
from io import BytesIO
from unittest.mock import patch
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlsplit

from estimator.site_route import (
    DIRECTIONS,
    GEOCODER,
    MAX_SNAP_METRES,
    OSRM_DIRECTIONS,
    SiteRouteService,
)

ORIGIN = {'latitude': -33.1, 'longitude': 151.1}
SITE = '20 Example Road, Sydney NSW 2000, Australia'
SUMMARY = {'routes': [{'summary': {'distance': 12_345.5, 'duration': 870}}]}
OSRM_ROUTE = {'code': 'Ok', 'routes': [{'distance': 2420, 'duration': 300}],
              'waypoints': [{'distance': 3}, {'distance': 9}]}


def place(number, point, **properties):
    return {'geometry': {'type': 'Point', 'coordinates': point},
            'properties': {'layer': 'address', 'confidence': 1, 'match_type': 'exact',
                           'country_a': 'AUS', 'housenumber': number, 'street': 'Example Road',
                           'locality': 'Sydney', **properties}}


class Provider:
    def __init__(self, *responses):
        self.responses = list(responses)
        self.requests = []

    def __call__(self, request, timeout):
        self.requests.append((request, timeout))
        response = self.responses.pop(0)
        if isinstance(response, BaseException):
            raise response
        return BytesIO(response if isinstance(response, bytes) else json.dumps(response).encode())


class SiteRouteTests(unittest.TestCase):
    def test_end_to_end_geocoding_directions_and_address_reuse(self):
        site = {'features': [place('20', [151.2, -33.2])]}
        provider = Provider(site, SUMMARY, {'features': [place('30', [151.3, -33.3])]}, SUMMARY)
        clock = [1000]
        with patch.dict('os.environ', {'OPENROUTESERVICE_API_KEY': 'test-only'}):
            service = SiteRouteService(opener=provider, clock=lambda: clock[0])
        expected = {'status': 'ok', 'distance_m': 12_345.5, 'duration_s': 870, 'provider': 'openrouteservice'}
        self.assertEqual(service.lookup(ORIGIN, SITE), expected)
        self.assertEqual(service.lookup(ORIGIN, '  '+SITE.swapcase()+'  '), expected)
        self.assertEqual(len(provider.requests), 2)
        self.assertEqual(service.lookup(ORIGIN, SITE.replace('20 Example', '30 Example')), expected)
        self.assertEqual(len(provider.requests), 4)
        destination, directions = [row[0] for row in provider.requests[:2]]
        self.assertEqual(destination.full_url.partition('?')[0], GEOCODER)
        self.assertEqual(parse_qs(urlsplit(destination.full_url).query)['text'], [SITE])
        self.assertEqual(parse_qs(urlsplit(destination.full_url).query)['boundary.country'], ['AUS'])
        self.assertEqual(directions.full_url, DIRECTIONS)
        self.assertEqual(directions.get_method(), 'POST')
        self.assertEqual(json.loads(directions.data)['coordinates'], [[151.1, -33.1], [151.2, -33.2]])
        self.assertEqual(json.loads(directions.data)['units'], 'm')
        for request, timeout in provider.requests:
            self.assertLessEqual(timeout, 10)
            self.assertEqual(request.get_header('Authorization'), 'test-only')
            self.assertNotIn('test-only', request.full_url)
        provider.responses += [site, SUMMARY]
        clock[0] += 3601
        moved = {'latitude': -33.4, 'longitude': 151.4}
        self.assertEqual(service.lookup(moved, SITE), expected)
        self.assertEqual(json.loads(provider.requests[-1][0].data)['coordinates'], [[151.4, -33.4], [151.2, -33.2]])

    def test_nz_multiline_and_countryless_addresses_and_coincident_endpoints(self):
        current = {'longitude': 174.75, 'latitude': -41.3}
        found = {'features': [place('10', [174.75, -41.3], country_a='NZL', locality='Wellington')]}
        provider = Provider(found, found)
        service = SiteRouteService(key='test', opener=provider)
        for site in ('10 Example Rd\nWellington 6011\nNew Zealand', '10 Example Road, Wellington 6011'):
            result = service.lookup(current, site)
            self.assertEqual(result, {'status': 'ok', 'distance_m': 0, 'duration_s': 0, 'provider': 'openrouteservice'})
        self.assertEqual(len(provider.requests), 2)
        for request, _ in provider.requests:
            query = parse_qs(urlsplit(request.full_url).query)
            self.assertEqual(query['boundary.country'], ['NZL'])
            self.assertNotIn('\n', query['text'][0])

    def test_invalid_configuration_or_invalid_address_does_not_contact_provider(self):
        provider = Provider()
        self.assertEqual(SiteRouteService(key='invalid\nheader', opener=provider).lookup(ORIGIN, SITE),
                         {'status': 'not_configured'})
        for bad in ('  ', 'x'*501, [], '10 Example\x00Road', None):
            for key in ('', 'test'):
                self.assertEqual(SiteRouteService(key=key, opener=provider).lookup(ORIGIN, bad),
                                 {'status': 'address_not_found'})
        self.assertFalse(provider.requests)

    def test_unit_numbers_and_conflicting_postcodes_do_not_select_a_different_site(self):
        point = [151.4, -33.4]
        current = {'longitude': point[0], 'latitude': point[1]}
        for country, suburb, region, postcode, address in (
                ('AUS', 'Sydney', 'NSW', '2000', 'Unit 4/70 Example Rd, Sydney NSW 2000, Australia'),
                ('NZL', 'Wellington', 'Wellington Region', '6011', '4/70 Example Rd, Wellington 6011, New Zealand')):
            candidate = partial(place, point=point, country_a=country, locality=suburb,
                                region_a=region, postalcode=postcode)
            for wrong in (candidate('4'), candidate('70', postalcode='0000'), candidate('70', locality='Another Town', postalcode=None)):
                service = SiteRouteService(key='test', opener=Provider({'features':[wrong]}))
                self.assertEqual(service.lookup(current, address), {'status':'address_not_found'})
            service = SiteRouteService(key='test', opener=Provider({'features':[candidate('70')]}))
            self.assertEqual(service.lookup(current, address),
                             {'status':'ok', 'distance_m':0, 'duration_s':0, 'provider':'openrouteservice'})

    def test_without_a_key_public_address_points_feed_cached_driving_route(self):
        def official_address(number, longitude):
            return {'features': [{'geometry': {'x': longitude, 'y': -33.86},
                                  'attributes': {'NUMBER_FIRST': number, 'STREET_NAME': 'EXAMPLE',
                                                 'STREET_TYPE': 'ROAD', 'LOCALITY_NAME': 'SYDNEY',
                                                 'POSTCODE': '2000', 'STATE': 'NSW'}}]}

        provider = Provider(official_address(20, 151.22), OSRM_ROUTE, OSRM_ROUTE)
        clock = [1000]
        with patch.dict('os.environ', {}, clear=True):
            service = SiteRouteService(opener=provider, clock=lambda: clock[0])
        expected = {'status': 'ok', 'distance_m': 2420, 'duration_s': 300, 'provider': 'osrm',
                    'address_sources': ['gnaf']}
        self.assertEqual(service.lookup(ORIGIN, SITE), expected)
        clock[0] += 3601
        self.assertEqual(service.lookup(ORIGIN, SITE.swapcase()), expected)
        self.assertEqual(len(provider.requests), 2)
        request, _ = provider.requests[-1]
        url, _, query = request.full_url.partition('?')
        self.assertEqual(url, OSRM_DIRECTIONS + '151.100000,-33.100000;151.220000,-33.860000')
        self.assertEqual(parse_qs(query)['radiuses'], [f'{MAX_SNAP_METRES};{MAX_SNAP_METRES}'])
        moved = {'longitude': 151.23, 'latitude': -33.87}
        self.assertEqual(service.lookup(moved, SITE), expected)
        self.assertEqual(len(provider.requests), 3)
        self.assertIn('151.230000,-33.870000;151.220000,-33.860000', provider.requests[-1][0].full_url)
        for request, timeout in provider.requests:
            self.assertIsNone(request.get_header('Authorization'))
            self.assertIn('CLASSIFIRE', request.get_header('User-agent'))
            self.assertLessEqual(timeout, 10)

    def test_nz_public_routes_identify_linz_and_observe_the_router_interval(self):
        start = {'longitude': 174.70, 'latitude': -41.23}
        moved = {'longitude': 174.72, 'latitude': -41.25}
        end = '20 Example Road, Wellington, New Zealand'
        provider = Provider(OSRM_ROUTE, OSRM_ROUTE)
        clock = [1000]
        service = SiteRouteService(key='', opener=provider, clock=lambda: clock[0])
        def advance(seconds):
            clock[0] += seconds
        with patch('estimator.site_route.geocode', return_value=(174.79, -41.29)) as geocode, \
                patch('estimator.site_route.sleep', side_effect=advance) as delay:
            for origin in (start, moved, moved):
                self.assertEqual(service.lookup(origin, end)['address_sources'], ['linz'])
            geocode.assert_called_once()
        delay.assert_called_once_with(1)
        self.assertEqual(len(provider.requests), 2)

    def test_public_routing_rejects_unmatched_addresses_far_snaps_and_no_route(self):
        with patch('estimator.site_route.geocode', return_value=None):
            service = SiteRouteService(key='', opener=Provider())
            self.assertEqual(service.lookup(ORIGIN, SITE), {'status': 'address_not_found'})
        for invalid in ({'code': 'NoRoute'}, {**OSRM_ROUTE, 'waypoints': []},
                        {**OSRM_ROUTE, 'waypoints': [{'distance': 1}, {'distance': MAX_SNAP_METRES + 1}]},
                        {**OSRM_ROUTE, 'routes': [{'distance': float('inf'), 'duration': 2}]}):
            with self.subTest(response=invalid), patch('estimator.site_route.geocode',
                                                       side_effect=[(151.2, -33.8), (151.3, -33.9)]):
                self.assertEqual(SiteRouteService(key='', opener=Provider(invalid)).lookup(ORIGIN, SITE),
                                 {'status': 'unavailable'})

    def test_long_site_details_keep_the_full_street_and_locality_within_provider_limit(self):
        address = 'Example Building ' * 40 + '\n' + SITE
        provider = Provider({'features':[place('20', [151.1,-33.1])]})
        service = SiteRouteService(key='test', opener=provider)
        self.assertEqual(service.lookup(ORIGIN, address)['status'], 'ok')
        self.assertEqual(parse_qs(urlsplit(provider.requests[0][0].full_url).query)['text'], [SITE])
        for bad in ('x' * 145 + SITE, 'x' * 1200 + '\n' + SITE):
            self.assertEqual(service.lookup(ORIGIN, bad)['status'], 'address_not_found')
        self.assertEqual(len(provider.requests),1)

    def test_ambiguous_or_partial_results_are_not_routes_and_misses_are_cached(self):
        point = [151.4, -33.4]
        address = '10 Example Rd, Sydney NSW 2000, Australia'
        cases = (
            (address, []),
            (address, [place('10', point, layer='locality')]),
            (address, [place('11', point)]),
            (address, [place('10', point, street='Different Street')]),
            (address, [place('10', point, match_type='fallback')]),
            (address, [place('10', point, confidence=0.3)]),
            (address, [place('10', point, country_a='USA')]),
            ('10 Example Road', [place('10', point)]),
            (address, [place('10', point), place('10', [151.42, -33.42], confidence=0.99)]),
        )
        for address, results in cases:
            with self.subTest(address=address, results=results):
                provider = Provider({'features': results})
                service = SiteRouteService(key='test', opener=provider)
                for _ in range(2):
                    self.assertEqual(service.lookup(ORIGIN, address), {'status': 'address_not_found'})
                self.assertEqual(len(provider.requests), 1)

    def test_provider_failure_and_invalid_coordinates_or_totals_do_not_escape(self):
        site = {'features': [place('20', [151.2, -33.2])]}
        for bad in (URLError('private detail'), b'not-json', b' '*65537, {'features': {}},
                    {'features': [place('10', [181, 0])]}, {'features': [place('10', [7, True])]},
                    {'features': [{'properties': None, 'geometry': None}]}):
            with self.subTest(response=type(bad)):
                self.assertEqual(SiteRouteService(key='test', opener=Provider(bad)).lookup(ORIGIN, SITE),
                                 {'status': 'unavailable'})
        for invalid in ({'routes': []}, {'routes': [{'summary': {'distance': True, 'duration': 34}}]},
                        {'routes': [{'summary': {'distance': 350, 'duration': -1}}]}):
            self.assertEqual(SiteRouteService(key='test', opener=Provider(site, invalid)).lookup(ORIGIN, SITE),
                             {'status': 'unavailable'})

    def test_rejected_key_or_quota_response_pauses_requests(self):
        for code in (401, 403, 429):
            clock = [1000]
            provider = Provider(HTTPError(GEOCODER, code, 'private message', {'Retry-After': '10'}, BytesIO()),
                                {'features': []})
            service = SiteRouteService(key='test', opener=provider, clock=lambda clock=clock: clock[0])
            for _ in range(2):
                self.assertEqual(service.lookup(ORIGIN, SITE), {'status': 'unavailable'})
            self.assertEqual(len(provider.requests), 1)
            clock[0] += 11
            self.assertEqual(service.lookup(ORIGIN, SITE), {'status': 'address_not_found'})

    def test_unrelated_address_queries_cannot_exhaust_upstream_quota_in_a_burst(self):
        clock = [1000]
        provider = Provider(*[{'features': []} for _ in range(41)])
        service = SiteRouteService(key='test', opener=provider, clock=lambda: clock[0])
        for n in range(40):
            self.assertEqual(service.lookup(ORIGIN, f'{n} Example Rd, Sydney, Australia'), {'status':'address_not_found'})
        self.assertEqual(service.lookup(ORIGIN, SITE), {'status':'unavailable'})
        self.assertEqual(len(provider.requests), 40)
        clock[0] += 61
        self.assertEqual(service.lookup(ORIGIN, SITE), {'status':'address_not_found'})


if __name__ == '__main__':
    unittest.main()
