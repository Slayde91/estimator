"""Postal address search regression checks using an isolated directory and a simulated map service."""
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock, patch
from urllib.error import URLError
from urllib.parse import parse_qs, urlsplit

from tests import test_crm_access_boundary as access_fixtures
from estimator.address_search import AddressSearch, formatted_address, matching_addresses, search_input
from estimator.catalog import ValidationError
from estimator.contacts import ContactsStore


class AddressSearchTests(unittest.TestCase):
    def test_directory_cache_tracks_edits_and_retains_converted_lead_addresses(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'contacts.sqlite3'
            reader, writer = ContactsStore(path), ContactsStore(path)
            self.assertEqual(reader.address_suggestions('quay', 'AU'), [])
            fields = {'name': 'Test Lead', 'company': 'Example Company', 'email': 'test@example.test',
                      'phone': '0400', 'site_address': '7 Old Quay, Sydney NSW 2000',
                      'billing_address': '9 Wharf Quay, Wellington 6011'}
            saved = writer.save('leads', {'version': 0, 'fields': fields})
            self.assertEqual(reader.address_suggestions('quay', 'AU'), [fields['site_address']])
            fields['site_address'] = '8 New Quay, Sydney NSW 2000'
            updated = writer.save('leads', {'version': saved['version'], 'id': saved['id'], 'fields': fields})
            self.assertEqual(reader.address_suggestions('old quay', 'AU'), [])
            writer.convert({'version': updated['version'], 'id': saved['id']},
                           Mock(return_value={'project_no': 'PN-01', 'path': 'example.cf.json'}))
            directory = reader.list()
            self.assertEqual(directory['leads'], [])
            account = directory['accounts'][0]
            writer.save('accounts', {'version': directory['version'], 'id': account['id'],
                                     'fields': {'company': account['company'], 'billing_address': ''}})
            self.assertEqual(reader.address_suggestions('quay', 'AU'), [fields['site_address']])
            self.assertEqual(reader.address_suggestions('quay', 'NZ'), [fields['billing_address']])

    def test_query_validation_and_whitespace(self):
        self.assertEqual(search_input({'query': ' 12  Wharf\nRoad ', 'source': 'saved'}),
                         ('12 Wharf Road', 'saved'))
        for body in (None, [], {}, {'query': 'Wharf'}, {'query': 12, 'source': 'saved'},
                     {'query': 'a' * 251, 'source': 'online'}, {'query': 'Wharf', 'source': 'other'},
                     {'query': 'Wharf', 'source': 'saved', 'unexpected': True}):
            with self.subTest(body=body), self.assertRaises(ValidationError):
                search_input(body)

    def test_saved_streets_are_ranked_deduplicated_and_bounded(self):
        addresses = ['Unit 4, Wharf Road, Australia', 'Wharf Road\nSydney\nAustralia',
                     'wharf road\nsydney\naustralia', None, 'Other Street, Australia', 'Wharf Place, AU',
                     *[f'1{i} Wharf Lane, Australia' for i in range(8)]]
        result = matching_addresses('WHARF', addresses, 'AU')
        self.assertEqual(result[:2], ['Wharf Place, AU', 'Wharf Road, Sydney, Australia'])
        self.assertEqual(len(result), 6)
        self.assertEqual(len({address.casefold() for address in result}), 6)

    def test_saved_addresses_require_an_identifiable_matching_country(self):
        australian = ['1 Wharf Road, Sydney NSW 2000 Australia', '2 Wharf Road\nAUS']
        new_zealand = ['3 Wharf Road, Auckland 1010 NZ', '4 Wharf Road, New Zealand', '5 Wharf Road, NZL',
                       '9 Wharf Road, Auckland 1010']
        others = ['6 Wharf Road, Canada', '7 Wharf Road, Sydney', '8 Wharf Road, Australia, Canada',
                  '10 Wharf Road, New Zealand Street', None]
        addresses = australian + new_zealand + others
        self.assertCountEqual(matching_addresses('Wharf', addresses, 'AU'), [australian[0], '2 Wharf Road, AUS'])
        self.assertCountEqual(matching_addresses('Wharf', addresses, 'NZ'), new_zealand)
        self.assertEqual(matching_addresses('Wharf', addresses, None), [])

    def test_countryless_saved_addresses_use_locality_and_postal_evidence(self):
        cases = [
            ('18 Wharf Road\nSydney\nNew South Wales 2000', 'AU'),
            ('18 Wharf Road, sydney nsw', 'AU'),
            ('18 WHARF ROAD SYDNEY NSW 2000', 'AU'),
            ('18 Wharf Road, Hamilton NSW 2303', 'AU'),
            ('18 Wharf Road, Hamilton 2303, New South Wales', 'AU'),
            ('18 Wharf Road, Hamilton 3204, New South Wales', None),
            ('18 Wharf Road, Wellington 6011', 'NZ'),
            ('18 Wharf Road, Hamilton 3204', 'NZ'),
            ('18 Wharf Road, Ōrewa, Auckland 0931', 'NZ'),
            ('18 Wharf Road, Auckland', 'NZ'),
            ('18 Wharf Road, Hamilton', None),
            ('18 Wharf Road, NSW 2000', None),
            ('18 Wharf Road, Hamilton 9999', None),
            ('18 Wharf Road, Wellington 1010', None),
            ('18 Wharf Road, Sydney VIC 2000', None),
            ('18 Wharf Road, Auckland NSW 1010', None),
            ('18 Wharf Road, Wellington 6011, Canada', None),
            ('18 Wharf Road, Vancouver BC V6B 1A1', None),
            ('18 Sydney Wharf Road, 2000', None),
        ]
        for address, country in cases:
            display = ', '.join(address.splitlines())
            for active in ('AU', 'NZ'):
                with self.subTest(address=address, active=active):
                    self.assertEqual(matching_addresses('wharf', [address], active),
                                     [display] if active == country else [])
        orewa = '18 Wharf Road, Ōrewa 0931'
        self.assertEqual(matching_addresses('orewa', [orewa], 'NZ'), [orewa])
        plain = orewa.replace('Ō', 'O')
        self.assertEqual(matching_addresses('Ōrewa', [plain], 'NZ'), [plain])

    def test_street_only_matches_must_resolve_to_one_country_and_preserve_supplied_details(self):
        cases = [('Suite 2, 27 Macquarie St, Sydney', 'AU'), ('27 Macquarie St Sydney', 'AU'),
                 ('Unit 2/27 Lambton Quay, Wellington', 'NZ'), ('Lambton Quay Wellington', 'NZ'),
                 ('27 Queen St, Richmond', None),  # Street and locality exist in both national registers.
                 ('27 Lambton Avenue, Wellington', None), ('27 Lambton Quay, Wellington 1010', None),
                 ('27 Lambton Quay, Wellington, Canada', None)]
        for address, expected in cases:
            query = 'macquarie' if 'Macquarie' in address else 'queen' if 'Queen' in address else 'lambton'
            for country in ('AU', 'NZ'):
                with self.subTest(address=address, country=country):
                    self.assertEqual(matching_addresses(query, [address], country),
                                     [address] if expected == country else [])

    def test_map_uses_only_address_components_and_handles_missing_localities(self):
        properties = {'name': 'Wharf Road', 'housenumber': '12', 'street': 'Wharf Road',
                      'town': ' North  Wharf ', 'state': 'NSW', 'postcode': '2000',
                      'countrycode': 'au', 'country': 'Australia', 'phone': '000111', 'website': 'https://example.test'}
        self.assertEqual(formatted_address({'properties': properties}, 'AU'),
                         '12 Wharf Road, North Wharf, NSW 2000, Australia')
        self.assertEqual(formatted_address({'properties': {'name': 'Library', 'village': 'Mill Bay',
                                                           'countrycode': 'NZ'}}, 'NZ'),
                         'Library, Mill Bay, New Zealand')
        for feature in (None, [], {}, {'properties': None}, {'properties': {'phone': '000111'}}):
            with self.subTest(feature=feature):
                self.assertEqual(formatted_address(feature, 'AU'), '')

    def test_online_query_cache_is_case_insensitive_country_specific_and_expires(self):
        nz = {'properties': {'housenumber': '16', 'street': 'Bay & Hill Road', 'city': 'Auckland', 'countrycode': 'NZ'}}
        au = {'properties': {'street': 'Bay & Hill Road', 'city': 'Sydney', 'countrycode': 'au'}}
        us = {'properties': {'street': 'Bay & Hill Road', 'countrycode': 'US'}}
        unknown = {'properties': {'name': 'Bay & Hill Road', 'country': 'Australia'}}
        raw = json.dumps({'features': [us, unknown, nz, nz, None, au]}).encode()
        opener = Mock(side_effect=lambda request, timeout: BytesIO(raw))
        service = AddressSearch(opener=opener)
        self.assertEqual(service.online('Au', 'NZD'), {'addresses': []})
        self.assertEqual(service.online('Bay & Hill', 'USD'), {'addresses': []})
        opener.assert_not_called()
        result = {'addresses': ['16 Bay & Hill Road, Auckland, New Zealand']}
        query = 'Bay & Hill'
        with patch('estimator.address_search.monotonic', return_value=10) as clock:
            self.assertEqual(service.online(query, 'NZD'), result)
            self.assertEqual(service.online(query.upper(), 'NZD'), result)
            self.assertEqual(opener.call_count, 1)
            self.assertEqual(service.online(query, 'AUD'), {'addresses': ['Bay & Hill Road, Sydney, Australia']})
            self.assertEqual(opener.call_count, 2)
            clock.return_value += 301
            self.assertEqual(service.online(query, 'NZD'), result)
            self.assertEqual(opener.call_count, 3)
        params = [parse_qs(urlsplit(call.args[0].full_url).query) for call in opener.call_args_list]
        self.assertTrue(all(param['q'] == [query] for param in params))
        self.assertEqual([p['countrycode'] for p in params], [['NZ'], ['AU'], ['NZ']])

    def test_national_cache_is_scoped_to_source_and_country(self):
        service = AddressSearch(opener=Mock(return_value=BytesIO(b'{"features":[]}')))
        with patch('estimator.address_search.australian_addresses',
                   side_effect=[OSError(), ['AU result']]) as au, \
                patch('estimator.address_search.linz_addresses', return_value=['NZ result']) as nz:
            self.assertEqual(service.national('Ma', 'NZD'), {'addresses': []})
            self.assertEqual(service.national('Market', 'USD'), {'addresses': []})
            self.assertEqual(service.national('Market', 'AUD'), {'addresses': [], 'unavailable': True})
            self.assertEqual(service.national('Market', 'AUD'), {'addresses': ['AU result'], 'provider': 'gnaf'})
            self.assertEqual(service.national('MARKET', 'AUD'), {'addresses': ['AU result'], 'provider': 'gnaf'})
            self.assertEqual(service.national('Market', 'NZD'), {'addresses': ['NZ result'], 'provider': 'linz'})
            self.assertEqual(service.online('Market', 'AUD'), {'addresses': []})
            self.assertEqual(au.call_count, 2)
            nz.assert_called_once()
            service.open.assert_called_once()

    def test_failed_provider_is_retried_and_never_returns_broken_results(self):
        valid = json.dumps({'features': [{'properties': {'name': 'Mill Bay', 'countrycode': 'AU'}}]}).encode()
        for failure in (URLError('unavailable'), TimeoutError(), b'corrupt', b'{"features":{}}',
                        b'x' * 131073):
            with self.subTest(failure=type(failure).__name__):
                first = failure if isinstance(failure, Exception) else BytesIO(failure)
                opener = Mock(side_effect=[first, BytesIO(valid)])
                service = AddressSearch(opener=opener)
                self.assertEqual(service.online('Mill', 'AUD'), {'addresses': [], 'unavailable': True})
                self.assertEqual(service.online('Mill', 'AUD'), {'addresses': ['Mill Bay, Australia']})


class AddressSearchHTTPTests(unittest.TestCase):
    def setUp(self):
        self.open = Mock(side_effect=AssertionError('Unexpected online lookup'))
        with patch('estimator.server.AddressSearch', return_value=AddressSearch(opener=self.open)):
            self.fixture = access_fixtures.AccessBoundaryTests()
            self.addCleanup(self.fixture.doCleanups)
            self.fixture.setUp()
        self.admin = {'cookie': self.fixture.admin, 'member': self.fixture.admin_id}

    def test_saved_organization_company_and_lead_addresses_exclude_unrelated_contact_details(self):
        call = self.fixture.call
        version = call('/api/contacts/directory', **self.admin)[2]['version']
        status, _, account = call('/api/contacts/accounts', {
            'version': version, 'fields': {'company': 'Synthetic yard', 'billing_address': '5 Wharf Road, Australia'}},
            **self.admin)
        self.assertEqual(status, 200, account)
        status, _, lead = call('/api/contacts/leads', {
            'version': account['version'], 'fields': {'name': 'Crew', 'company': 'Field crew',
                'site_address': '16 Wharf Road, Sydney NSW 2000', 'billing_address': '7 Wharf Road, Wellington 6011',
                'email': 'wharf@example.test', 'phone': '123456789', 'description': 'Wharf private notes'}},
            **self.admin)
        self.assertEqual(status, 200, lead)
        _, _, company = call('/api/company-settings', **self.admin)
        company.update(business_address='18 Wharf Road\nSydney\nAustralia', postal_address='PO Box 15, Wharf, Canada')
        status, _, response = call('/api/company-settings', company, **self.admin)
        self.assertEqual(status, 200, response)
        route = '/api/addresses/search'
        query = {'query': ' Wharf ', 'source': 'saved'}
        for invalid in ({'query': 'Wharf', 'source': 'unused'}, {'query': [], 'source': 'online'}):
            with self.subTest(body=invalid):
                self.assertEqual(call(route, invalid, **self.admin)[0], 400)
        status, _, data = call(route, query, **self.admin)
        self.assertEqual(status, 200, data)
        self.assertCountEqual(data['addresses'], ['5 Wharf Road, Australia', '16 Wharf Road, Sydney NSW 2000',
                                                 '18 Wharf Road, Sydney, Australia'])
        self.assertCountEqual(call(route, {'query': 'wharf sydney', 'source': 'saved'}, **self.admin)[2]['addresses'],
                              ['16 Wharf Road, Sydney NSW 2000', '18 Wharf Road, Sydney, Australia'])
        self.assertEqual(call(route, {'query': 'Wharf 16', 'source': 'saved'}, **self.admin)[2],
                         {'addresses': ['16 Wharf Road, Sydney NSW 2000']})
        self.assertEqual(call(route, {'query': '123456789', 'source': 'saved'}, **self.admin)[2],
                         {'addresses': []})
        self.assertEqual(call(route, query)[0], 401)
        self.assertEqual(call(route, query, cookie=self.fixture.editor, member=self.fixture.admin_id)[0], 409)
        self.assertEqual(call('/api/currency-settings', {'currency': 'NZD'}, **self.admin)[0], 200)
        self.assertEqual(call(route, query, **self.admin)[2], {'addresses': ['7 Wharf Road, Wellington 6011']})

        # A signed-in scheduler-only member can type a map address, but has no local CRM directory.
        status, _, _ = call('/api/access/roles',
                            {'member_id': self.fixture.editor_id, 'role': 'none', 'version': 1}, **self.admin)
        self.assertEqual(status, 200)
        limited = {'cookie': self.fixture.editor, 'member': self.fixture.editor_id}
        status, _, data = call(route, query, **limited)
        self.assertEqual(status, 200)
        self.assertEqual(data, {'addresses': []})
        self.open.assert_not_called()
        self.open.side_effect = URLError('simulated offline')
        status, _, data = call(route, dict(query, source='online'), **limited)
        self.assertEqual(status, 200)
        self.assertEqual(data, {'addresses': [], 'unavailable': True})
        self.open.assert_called_once()
        with patch('estimator.address_search.linz_addresses', return_value=['23 Wharf Road, New Zealand']):
            national = dict(query, source='national')
            self.assertEqual(call(route, national)[0], 401)
            status, _, data = call(route, national, **limited)
            self.assertEqual(status, 200)
            self.assertEqual(data, {'addresses': ['23 Wharf Road, New Zealand'], 'provider': 'linz'})
