import unittest
from urllib.parse import parse_qs, urlsplit
from unittest.mock import patch

from estimator import nz_business_lookup as nz


STEWART = '9429033345154'
RED_CROSS = '9429041910016'
CHARITY = {'NZBNNumber': RED_CROSS, 'Name': 'New Zealand Red Cross Incorporated',
           'RegistrationStatus': 'Registered', 'StreetAddressLine1': '69 Molesworth Street',
           'StreetAddressSuburb': 'Thorndon', 'StreetAddressCity': 'Wellington',
           'StreetAddressPostcode': '6011', 'PostalAddressLine1': 'PO Box 12140',
           'PostalAddressLine2': 'Thorndon', 'PostalAddressCity': 'Wellington',
           'PostalAddressPostcode': '6144'}


class NewZealandBusinessLookupTest(unittest.TestCase):
    def setUp(self):
        # Ordinary receiver/charity tests must never depend on a live LEI index.
        self.gleif = self.enterContext(patch.object(nz, '_gleif', return_value=[]))

    def test_receiver_name_prefix_and_offline_lookup(self):
        with patch.object(nz, '_charity_rows', side_effect=OSError('offline')):
            for query in ('Stewart Construction & Consultants', STEWART[:11], STEWART):
                self.assertEqual(nz.suggest(query)[0]['number'], STEWART)
            self.assertEqual(nz.resolve(STEWART), {
                'number': STEWART, 'name': 'STEWART CONSTRUCTION & CONSULTANTS LIMITED',
                'locality': 'Bay of Plenty', 'country': 'NZ'})
            result = nz.suggest('GROSVENOR MOTOR INN')[0]
            self.assertEqual((result['number'], result['name']), ('9429030080461', 'PURE LAND TOUR GROUP LIMITED'))

    def test_live_charity_outside_receiver_directory(self):
        with patch.object(nz, '_receiver_search', return_value=[]), patch.object(nz, '_charity_rows', return_value=[CHARITY]):
            for query in ('New Zealand Red Cross', RED_CROSS[:10]):
                matches = nz.suggest(query)
                self.assertEqual(matches, [{'country': 'NZ', 'name': CHARITY['Name'], 'number': RED_CROSS,
                                            'locality': 'Wellington'}])
            actual = nz.resolve(RED_CROSS)
            self.assertEqual(actual['business_address'], '69 Molesworth Street, Thorndon, Wellington 6011')
            self.assertEqual(actual['postal_address'], 'PO Box 12140, Thorndon, Wellington 6144')
            self.assertNotIn('billing_address', actual)

    def test_addresses_require_an_active_unique_record_and_address_lines(self):
        with patch.object(nz, '_receiver_search', return_value=[]):
            for row in (dict(CHARITY, RegistrationStatus='Deregistered'), dict(CHARITY, NZBNNumber=STEWART)):
                with patch.object(nz, '_charity_rows', return_value=[row]):
                    self.assertIsNone(nz.resolve(RED_CROSS))
            with patch.object(nz, '_charity_rows', return_value=[CHARITY, dict(CHARITY, PostalAddressLine1='Another box')]):
                self.assertNotIn('postal_address', nz.resolve(RED_CROSS))
            with patch.object(nz, '_charity_rows', return_value=[dict(CHARITY, PostalAddressLine1='', PostalAddressLine2='')]):
                self.assertNotIn('postal_address', nz.resolve(RED_CROSS))

    def test_no_match_unavailable_and_bad_checksum(self):
        self.assertEqual(nz.suggest(RED_CROSS[:-1] + '0'), [])
        self.assertIsNone(nz.resolve(RED_CROSS[:-1] + '0'))
        with patch.object(nz, '_receiver_search', return_value=[]):
            with patch.object(nz, '_charity_rows', return_value=[]):
                self.assertEqual(nz.suggest('Business with no match'), [])
                self.assertIsNone(nz.resolve(RED_CROSS))
            with patch.object(nz, '_charity_rows', side_effect=OSError('offline')):
                with self.assertRaises(OSError):
                    nz.suggest('Business with no match')
                with self.assertRaises(OSError):
                    nz.resolve(RED_CROSS)

    def test_charity_query_escapes_quotes_and_requests_only_public_organisation_fields(self):
        with patch.object(nz, 'build_opener') as opener:
            perform = opener.return_value.open
            perform.return_value.__enter__.return_value.read.return_value = b'{"d":[]}'
            self.assertEqual(nz._charity_rows("St Andrew's Trust", 8), [])
            params = parse_qs(urlsplit(perform.call_args.args[0].full_url).query)
            self.assertIn("substringof('St Andrew''s Trust',Name)", params['$filter'][0])
            self.assertNotIn('PostalAddressLine1', params['$select'][0])
            self.assertNotIn('Email', params['$select'][0])
            perform.return_value.__enter__.return_value.read.return_value = b'{"invalid":true}'
            with self.assertRaises(ValueError):
                nz._charity_rows('Cross', 8)


class GleifHeadquartersTest(unittest.TestCase):
    def test_verified_nzbn_company_matches_search_and_selection(self):
        number = '9429051036065'
        entity = {'legalName': {'name': 'MOBILE HEALTH GROUP LIMITED'}, 'registeredAs': number,
                  'jurisdiction': 'NZ', 'registeredAt': {'id': 'RA000466'}, 'status': 'ACTIVE',
                  'headquartersAddress': {'addressLines': ['Suite 4, 6h Sir William Pickering Drive'],
                                          'city': 'Christchurch', 'postalCode': '8053', 'country': 'NZ'},
                  'legalAddress': {'addressLines': ['Different service address']}}
        registration = {'status': 'ISSUED', 'corroborationLevel': 'FULLY_CORROBORATED'}
        reply = {'data': [{'attributes': {'entity': entity, 'registration': registration}}]}
        with patch.object(nz, '_get_json', return_value=reply), patch.object(nz, '_charities', return_value=[]), \
                patch.object(nz, '_receiver_search', return_value=[]):
            self.assertEqual(nz.suggest('Mobile Health Group')[0]['number'], number)
            self.assertEqual(nz.resolve(number), {
                'country': 'NZ', 'number': number, 'name': 'MOBILE HEALTH GROUP LIMITED', 'locality': 'Christchurch',
                'business_address': 'Suite 4, 6h Sir William Pickering Drive, Christchurch 8053'})
            self.assertIsNone(nz.resolve(STEWART))
            entity['registeredAs'] = '441010'
            self.assertEqual(nz.suggest('Mobile Health Group'), [])
            entity['registeredAs'] = number
            with patch.object(nz, '_receiver_search', return_value=[{'name': 'Different Name', 'number': number}]):
                self.assertNotIn('business_address', nz.resolve(number))
            with patch.object(nz, '_receiver_search', return_value=[{'name': 'Mobile Health Group Limited', 'number': number}]):
                self.assertEqual(nz.resolve(number)['name'], 'Mobile Health Group Limited')
            for broken in ('Missing details', {'addressLines': 'Not a list'}):
                entity['headquartersAddress'] = broken
                self.assertNotIn('business_address', nz.resolve(number))
            registration['status'] = 'LAPSED'
            self.assertIsNone(nz.resolve(number))


if __name__ == '__main__':
    unittest.main()
