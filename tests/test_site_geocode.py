import unittest
from urllib.parse import parse_qs, urlsplit

from estimator.site_geocode import geocode

AU = {'NUMBER_FIRST': 483, 'STREET_NAME': 'GEORGE', 'STREET_TYPE': 'STREET',
      'LOCALITY_NAME': 'SYDNEY', 'STATE': 'NSW', 'POSTCODE': '2000'}
NZ = {'full_address_number': '55', 'full_road_name': 'Cable Street',
      'suburb_locality': 'Te Aro', 'town_city': 'Wellington'}


def point(row, x=151.2, y=-33.87):
    return {'attributes': row, 'geometry': {'x': x, 'y': y}}


class AddressPointTests(unittest.TestCase):
    def result(self, address, *features, **extra):
        def read(url):
            self.query = parse_qs(urlsplit(url).query)
            return {'features': list(features), **extra}
        return geocode(address, read)

    def test_au_exact_street_locality_state_and_postcode(self):
        address = 'Sydney Town Hall, 483 George St, Sydney, New South Wales, 2000, Australia'
        self.assertEqual(self.result(address, point(AU)), (151.2, -33.87))
        self.assertEqual(self.query['outSR'], ['4326'])
        self.assertIn('FLAT_NUMBER IS NULL', self.query['where'][0])
        for other in ['North Sydney NSW 2000', 'Sydney VIC 2000', 'Sydney NSW 2001', 'NSW']:
            self.assertIsNone(self.result('483 George Street, ' + other + ', Australia', point(AU)))

    def test_au_unit_ranges_and_suffixes_must_match(self):
        address = 'Unit 8, 483A-485 George Street, Sydney NSW 2000, Australia'
        row = dict(AU, FLAT_NUMBER=8, NUMBER_FIRST_SUFFIX='A', NUMBER_LAST=485)
        self.assertEqual(self.result(address, point(row)), (151.2, -33.87))
        for overrides in ({'FLAT_NUMBER': 9}, {'NUMBER_FIRST_SUFFIX': None}, {'NUMBER_LAST': 487}):
            self.assertIsNone(self.result(address, point(dict(row, **overrides))))

    def test_nz_address_with_postcode_and_country_inferred(self):
        self.assertEqual(self.result('55 Cable St, Te Aro, Wellington 6011', point(NZ)), (151.2, -33.87))
        self.assertNotIn('6011', self.query['where'][0])
        self.assertEqual(self.result('55 Cable Street, Wellington, New Zealand', point(NZ)), (151.2, -33.87))

    def test_nz_postcode_suburb_and_house_must_agree(self):
        for other in ('55 Cable Street, Te Aro, Wellington 1010', '55 Cable Street, Thorndon, Wellington',
                      '55 Cable St', '55A Cable Street, Wellington', '56 Cable Street, Wellington'):
            self.assertIsNone(self.result(other + ', New Zealand', point(NZ)))

    def test_incomplete_truncated_or_ambiguous_results(self):
        address = '483 George Street, Sydney NSW 2000, Australia'
        self.assertIsNone(self.result(address, point(AU), exceededTransferLimit=True))
        self.assertIsNone(self.result(address, point(AU), point(AU, 150, -34)))
        self.assertEqual(self.result(address, point(AU), point(AU)), (151.2, -33.87))
        self.assertIsNone(self.result('483 George Street, Australia', point(AU)))
        self.assertIsNone(geocode('Sydney NSW, Australia', lambda _: self.fail('Unexpected network request')))

    def test_invalid_geometries_and_service_failures(self):
        address = '483 George Street, Sydney NSW 2000, Australia'
        for x in (True, float('nan'), 360, '151.2'):
            with self.assertRaises(ValueError):
                self.result(address, point(AU, x))
        for malformed in (None, {'attributes': AU, 'geometry': 'invalid'}):
            with self.assertRaises(TypeError):
                self.result(address, malformed)
        with self.assertRaises(ValueError):
            geocode(address, lambda _: {'error': {'code': 500}})
