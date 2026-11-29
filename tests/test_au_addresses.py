"""G-NAF default and self-hosted provider contracts."""

import os
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

from estimator.au_addresses import australian_addresses


class AustralianAddressesTests(unittest.TestCase):
    def setUp(self):
        clean = patch.dict(os.environ, {'CLASSIFIRE_GNAF_URL': '', 'CLASSIFIRE_GNAF_API_KEY': ''})
        clean.start()
        self.addCleanup(clean.stop)

    def test_national_layer_queries_units_street_ranges_and_localities(self):
        fetch = Mock(return_value={'features': [
            {'attributes': {'COMPLETE_ADDRESS': 'UNIT 7B, 10A-14 ROCK ROAD, SYDNEY, NSW, 2000'}},
            {'attributes': {'COMPLETE_ADDRESS': 'UNIT 7B, 10A-14 ROCK ROAD, SYDNEY, NSW, 2000'}},
            {'attributes': {}}, None,
        ]})
        self.assertEqual(australian_addresses('Unit 7B, 10A-14 Rock Rd, Syd', fetch),
                         ['UNIT 7B, 10A-14 ROCK ROAD, SYDNEY NSW 2000, Australia'])
        url = urlsplit(fetch.call_args.args[0])
        self.assertEqual(url.scheme, 'https')
        self.assertEqual(url.hostname, 'services-ap1.arcgis.com')
        params = parse_qs(url.query)
        self.assertEqual(params['outFields'], ['COMPLETE_ADDRESS'])
        self.assertEqual(params['returnGeometry'], ['false'])
        self.assertTrue(all(term in params['where'][0] for term in (
            'DATE_RETIRED IS NULL', 'NUMBER_FIRST = 10', "NUMBER_FIRST_SUFFIX = 'A'",
            'NUMBER_LAST = 14', 'FLAT_NUMBER = 7', "FLAT_NUMBER_SUFFIX = 'B'",
            "STREET_NAME LIKE 'ROCK%'", "COMPLETE_ADDRESS LIKE '%ROCK% ROAD% SYD%'",
        )))

    def test_abbreviations_quotes_and_punctuation(self):
        fetch = Mock(return_value={'features': []})
        self.assertEqual(australian_addresses("O’Connell%_ St, Sydney NSW 2000, Australia", fetch), [])
        where = parse_qs(urlsplit(fetch.call_args.args[0]).query)['where'][0]
        self.assertIn("STREET_NAME LIKE 'O''CONNELL%'", where)
        self.assertIn("LIKE '%O''CONNELL% ST% SYDNEY% NSW% 2000%'", where)
        self.assertNotIn('%_', where)
        self.assertNotIn('NUMBER_FIRST', where)
        for query in ('12', '2/12', '%%%', ''):
            self.assertEqual(australian_addresses(query, fetch), [])
        self.assertEqual(fetch.call_count, 1)

    def test_response_errors_and_limit(self):
        for payload in (None, {'error': {'code': 429}, 'features': []}, {'features': {}}):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                australian_addresses('Smith', Mock(return_value=payload))
        values = [None, 'x' * 501, '', *[f'{n} SMITH ST, TOWN, NT, 0800' for n in range(10)]]
        fetch = Mock(return_value={'features': [{'attributes': {'COMPLETE_ADDRESS': s}} for s in values]})
        self.assertEqual(australian_addresses('Smith', fetch),
                         [f'{n} SMITH ST, TOWN NT 0800, Australia' for n in range(6)])

    def test_named_service_uses_its_documented_endpoint_and_auth_header(self):
        fetch = Mock(return_value={'results': [
            {'display': '12 MAIN ST, SYDNEY NSW 2000'}, {'foo': None}, None,
        ]})
        with patch.dict(os.environ, {'CLASSIFIRE_GNAF_URL': 'http://127.0.0.1:8000/suggest/',
                                     'CLASSIFIRE_GNAF_API_KEY': 'test-only'}):
            self.assertEqual(australian_addresses('12 main st', fetch),
                             ['12 MAIN ST, SYDNEY NSW 2000, Australia'])
        url = urlsplit(fetch.call_args.args[0])
        self.assertEqual(url.path, '/suggest')
        self.assertEqual(parse_qs(url.query), {'q': ['12 main st'], 'limit': ['6']})
        self.assertEqual(fetch.call_args.kwargs, {'headers': {'X-API-Key': 'test-only'}})
        with patch.dict(os.environ, {'CLASSIFIRE_GNAF_API_KEY': 'test-only'}):
            australian_addresses('x' * 214, fetch)
        url = urlsplit(fetch.call_args.args[0])
        self.assertEqual((url.hostname, url.path), ('gnaf.lst97.dev', '/suggest'))
        self.assertEqual(parse_qs(url.query)['q'], ['x' * 200])

    def test_invalid_service_configuration_never_transmits_key(self):
        fetch = Mock()
        for url in ('http://example.org', 'https://x@y.test', 'file:///invalid', 'https://y.test?a=b'):
            with self.subTest(url=url), patch.dict(os.environ, {'CLASSIFIRE_GNAF_URL': url,
                                                                'CLASSIFIRE_GNAF_API_KEY': 'test-only'}):
                with self.assertRaises(ValueError):
                    australian_addresses('12 main', fetch)
        fetch.assert_not_called()
