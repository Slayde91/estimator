import json
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

from estimator import au_business_lookup as au


NUMBER = '88000014675'
NAME = 'WOOLWORTHS GROUP LIMITED'
DETAIL = '''
    <h1>Current details for ABN 88 000 014 675<span>Version: 9</span></h1>
    <table><tr><th>Entity name:</th><td><span>WOOLWORTHS GROUP LIMITED</span></td></tr>
    <tr><th>ABN status:</th><td>Active from 01&nbsp;Nov 1999</td></tr>
    <tr><th>Main business location:</th><td>NSW 2153</td></tr></table>
    <table><tr><td>000 014 675 <a>View record on the ASIC website</a></td></tr></table>'''
NAMES = '''
    <h1>Search results</h1><table><tr><th>ABN</th><th>Name</th><th>Type</th><th>Location</th></tr>
    <tr><td><a>88 000 014 675</a><br><span>Active</span></td>
        <td>Woolworths</td><td>Business Name</td><td>2153 NSW</td></tr>
    <tr><td>88 000 014 675<br>Active</td><td>Another name</td><td>Entity Name</td><td>2153 NSW</td></tr>
    <tr><td>88 000 014 675<br>Cancelled</td><td>Former name</td><td>Entity Name</td><td>2153 NSW</td></tr>
    </table>'''


def lei_reply(register_id='RA000014', registered_as='000 014 675', license_status='ISSUED',
              name=NAME, street='1 Woolworths Way'):
    entity = {
        'registeredAt': {'id': register_id}, 'registeredAs': registered_as,
        'status': 'ACTIVE', 'jurisdiction': 'AU', 'legalName': {'name': name},
        'headquartersAddress': {'addressLines': [street, 'Bella Vista'], 'city': 'Sydney',
                                'country': 'AU', 'region': 'AU-NSW', 'postalCode': '2153'},
        'legalAddress': {'addressLines': ['Different registered address']},
    }
    return {'entity': entity, 'registration': {'status': license_status}}


def payload(*records):
    return json.dumps({'data': [{'attributes': row} for row in records],
                       'meta': {'pagination': {'total': len(records)}}})


class AustralianBusinessLookupTests(unittest.TestCase):
    def test_checksums_and_input_length_filter_before_network(self):
        with patch.object(au, '_fetch') as fetch:
            for query in ('88 000 014 674', '12', 'ABN', '123456789012', 'x' * 161):
                self.assertEqual(au.suggest(query), [])
            self.assertIsNone(au.resolve('1234'))
            fetch.assert_not_called()

    def test_name_search_keeps_a_single_candidate_per_active_abn(self):
        with patch.object(au, '_fetch', return_value=NAMES) as fetch:
            self.assertEqual(au.suggest('Trade & Partners'), [
                {'country': 'AU', 'name': 'Woolworths', 'number': NUMBER, 'locality': 'NSW 2153'}])
            self.assertEqual(parse_qs(urlsplit(fetch.call_args.args[0]).query), {'SearchText': ['Trade & Partners']})

    def test_partial_number_queries_open_asic_companies_and_validates_each_abn(self):
        response = json.dumps({'success': True, 'result': {'records': [
            {'ABN': NUMBER, 'Company Name': NAME}, {'ABN': None, 'Company Name': 'No ABN'},
            {'ABN': '88000014676', 'Company Name': 'Invalid identifier'}]}})
        with patch.object(au, '_fetch', return_value=response) as fetch:
            self.assertEqual(au.suggest('88 000 014', 3), [{'number': NUMBER, 'name': NAME, 'country': 'AU'}])
            sql = parse_qs(urlsplit(fetch.call_args.args[0]).query)['sql'][0]
            self.assertIn('"ABN" LIKE \'88000014%\'', sql)
            self.assertTrue(sql.endswith('LIMIT 3'))

    def test_full_number_suggestion_does_not_wait_on_optional_address_service(self):
        with patch.object(au, '_fetch', return_value=DETAIL) as fetch:
            self.assertEqual(au.suggest('ABN: 88 000 014 675'), [
                {'number': NUMBER, 'name': NAME, 'locality': 'NSW 2153', 'country': 'AU'}])
            fetch.assert_called_once()

    def test_exact_asic_or_abn_match_supplies_only_headquarters(self):
        for register, number in [('RA000013', '88 000 014 675'), ('RA000014', '000 014 675')]:
            with self.subTest(register=register), patch.object(au, '_fetch', side_effect=[DETAIL, payload(lei_reply(register, number))]):
                self.assertEqual(au.resolve(NUMBER), {'number': NUMBER, 'name': NAME, 'country': 'AU',
                    'locality': 'NSW 2153', 'business_address': '1 Woolworths Way, Bella Vista, Sydney, NSW 2153, Australia'})

    def test_address_requires_unambiguous_current_identified_entity(self):
        cases = [
            (DETAIL, payload(lei_reply('RA000003'))),
            (DETAIL, payload(lei_reply(registered_as='123456789'))),
            (DETAIL, payload(lei_reply(name='WOOLWORTHS SUBSIDIARY LIMITED'))),
            (DETAIL, payload(lei_reply(license_status='LAPSED'))),
            (DETAIL, payload(lei_reply(street='PO Box 1'))),
            (DETAIL, payload(lei_reply(), lei_reply(street='2 Another St'))),
            (DETAIL.replace('000 014 675 <a>', '123 456 789 <a>'), payload(lei_reply())),
            (DETAIL, TimeoutError()),
        ]
        for detail, response in cases:
            with self.subTest(response=response), patch.object(au, '_fetch', side_effect=[detail, response]):
                self.assertEqual(au.resolve(NUMBER), {'number': NUMBER, 'name': NAME, 'country': 'AU', 'locality': 'NSW 2153'})

    def test_absent_and_cancelled_differ_from_unavailable_or_wrong_entity(self):
        with patch.object(au, '_fetch', return_value='<h2>No matching names found</h2>'):
            self.assertEqual(au.suggest('zz_unknown_zz'), [])
        with patch.object(au, '_fetch', return_value='<h1>ABN not found</h1>'):
            self.assertIsNone(au.resolve(NUMBER))
        with patch.object(au, '_fetch', return_value=DETAIL.replace('Active from', 'Cancelled from')):
            self.assertIsNone(au.resolve(NUMBER))
        with patch.object(au, '_fetch', return_value=DETAIL.replace('88 000 014 675', '53 004 085 616')):
            with self.assertRaises(ValueError):
                au.resolve(NUMBER)
        with patch.object(au, '_fetch', return_value='<html>Temporarily unavailable</html>'):
            with self.assertRaises(ValueError):
                au.suggest('Woolworths')
        with patch.object(au, '_fetch', return_value='{"success":false}'):
            with self.assertRaises(ValueError):
                au.suggest('880000')
