"""The national NZ register uses physical addresses, including unit and Māori names."""

import unittest
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit

from estimator.nz_addresses import linz_addresses


class LinzAddressesTests(unittest.TestCase):
    def test_street_number_unit_macrons_and_compact_current_results(self):
        get = Mock(return_value={'features': [
            {'attributes': {'full_address': '3/27 Rākau Road, Ōtaki'}},
            {'attributes': {'full_address': '3/27 RĀKAU ROAD, ŌTAKI'}},
            {'attributes': {'full_address': None}}, None,
        ]})
        self.assertEqual(linz_addresses('Unit 3, 27 Rākau Rd Ōta', get),
                         ['3/27 Rākau Road, Ōtaki, New Zealand'])
        url = urlsplit(get.call_args.args[0])
        self.assertEqual(url.hostname, 'services.arcgis.com')
        params = parse_qs(url.query)
        self.assertEqual(params['outFields'], ['full_address'])
        self.assertEqual(params['returnGeometry'], ['false'])
        self.assertIn("address_lifecycle = 'Current'", params['where'][0])
        self.assertIn('address_number = 27', params['where'][0])
        self.assertIn("LIKE '3/27 RAKAU% ROAD% OTA%'", params['where'][0])

    def test_wildcards_and_apostrophes_do_not_become_query_syntax(self):
        get = Mock(return_value={'features': []})
        self.assertEqual(linz_addresses("O’Connell%_ St, Auckland", get), [])
        where = parse_qs(urlsplit(get.call_args.args[0]).query)['where'][0]
        self.assertIn("LIKE 'O''CONNELL%'", where)
        self.assertNotIn('%_', where)
        self.assertNotIn('address_number =', where)

    def test_only_numbers_and_punctuation_do_not_request_an_unbounded_address_list(self):
        get = Mock()
        for query in ('', '123', '12/77', '%%?', '   '):
            with self.subTest(query=query):
                self.assertEqual(linz_addresses(query, get), [])
        get.assert_not_called()

    def test_upstream_error_is_distinct_from_a_valid_empty_list(self):
        for reply in (None, [], {'error': {'code': 429}}, {'features': {}}, {'features': [], 'error': {}}):
            with self.subTest(reply=reply), self.assertRaises(ValueError):
                linz_addresses('55 Cable', Mock(return_value=reply))
        self.assertEqual(linz_addresses('55 Cable', Mock(return_value={'features': []})), [])

    def test_bounded_distinct_results_and_house_number_suffix(self):
        get = Mock(return_value={'features': [
            {'attributes': {'full_address': 'z' * 500}},
            *({'attributes': {'full_address': f'9A Test Street, Town {n}'}} for n in range(10))
        ]})
        self.assertEqual(linz_addresses('9A Test, NZ', get),
                         [f'9A Test Street, Town {n}, New Zealand' for n in range(6)])
        where = parse_qs(urlsplit(get.call_args.args[0]).query)['where'][0]
        self.assertIn('address_number = 9', where)
        self.assertIn("LIKE '9A TEST%'", where)
