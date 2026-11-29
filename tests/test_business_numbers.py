"""Company suggestions keep one entity's identity and address types together."""
import json
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
import unittest
from unittest.mock import patch

from estimator.business_numbers import BusinessNumbers, number_country, split_query
from estimator.catalog import ValidationError
from estimator.server import create_server
from feature_client import StaffConnection


AU = '88000014675'
NZ = '9429041910016'


class BusinessNumberTests(unittest.TestCase):
    def test_formatted_numbers_override_currency_and_preserve_explicit_country_for_prefixes(self):
        self.assertEqual(split_query('88 000 014 675', 'NZ'), (AU, 'AU'))
        self.assertEqual(split_query('NZBN: 9429-0419-10016', 'AU'), (NZ, 'NZ'))
        self.assertEqual(split_query('NZBN 94290', 'AU'), ('94290','NZ'))
        self.assertEqual(split_query('ABN AMRO', 'NZ'), ('ABN AMRO','NZ'))
        for invalid in ('0'*13, AU[:-1]+'6', NZ[:-1]+'7', '88000014', ''):
            self.assertIsNone(number_country(invalid))

    def test_saved_company_profile_merge_and_private_ids(self):
        store = BusinessNumbers()
        rows = [{'number':AU, 'name':'Company', 'account_id':'a', 'billing_address':'Billing A'},
                {'number':NZ, 'name':'Company NZ','account_id':'b'}]
        profile = {'number':'88 000 014 675', 'name':'Company', 'postal_address':'PO Box A', 'business_address':'Suite A'}
        value = store.lookup({'query':'Com','country':'AU','source':'saved'},lambda:rows,lambda:profile)
        self.assertEqual(value['items'],[dict(country='AU',number=AU,name='Company',account_id='a',saved_number=AU,
                                              billing_address='Billing A',postal_address='PO Box A',business_address='Suite A')])
        new = store.lookup({'query':'9429','country':'NZ','source':'saved'},lambda:rows,None)['items'][0]
        self.assertEqual(new['account_id'], 'b')
        self.assertNotIn('billing_address',new)

    def test_public_results_are_bounded_cached_and_details_require_exact_identity(self):
        store = BusinessNumbers()
        body = {'country':'AU', 'source':'register', 'query':'Woolworths'}
        with patch('estimator.au_business_lookup.suggest', return_value=[
            {'country':'AU','number':AU,'name':'Woolworths','locality':'NSW 2153','account_id':'untrusted'},
            {'number':AU,'name':'Repeated row'}, {'number':NZ,'name':'Wrong register'}]) as call:
            response = store.lookup(body,None,None)
            self.assertEqual(response['items'],[{'country':'AU','number':AU,'name':'Woolworths','locality':'NSW 2153'}])
            self.assertEqual(store.lookup(body,None,None),response)
            call.assert_called_once()
        with patch('estimator.au_business_lookup.resolve',return_value={'number':'51824753556','name':'Other entity'}):
            self.assertEqual(store.lookup(dict(body,source='detail',query=AU),None,None),{'items':[]})
        with self.assertRaises(ValidationError):
            store.lookup(dict(body,source='detail',query='88000'),None,None)
        with patch('estimator.au_business_lookup.suggest',side_effect=OSError):
            self.assertTrue(store.lookup(dict(body,query='new query'),None,None)['unavailable'])

    def test_name_search_includes_local_companies_without_a_register_number(self):
        rows = [{'account_id':'legacy','name':'Branch One','number':'Client reference','billing_address':'PO Box 1'},
                {'account_id':'blank','name':'Branch Two','number':''},
                {'account_id':'nz','name':'Branch NZ','number':NZ}]
        query = {'source':'saved','country':'AU','query':'branch'}
        service = BusinessNumbers()
        self.assertFalse(service.lookup(query,lambda:rows,None)['items'])
        result = service.lookup(dict(query,field='name'),lambda:rows,None)['items']
        entries = {row['account_id']:row for row in result}
        self.assertEqual(set(entries), {'legacy','blank','nz'})
        self.assertEqual(entries['legacy']['saved_number'], 'Client reference')
        self.assertEqual(entries['legacy']['number'], '')
        self.assertEqual(entries['legacy']['billing_address'], 'PO Box 1')
        self.assertEqual(entries['nz']['country'], 'NZ')
        with self.assertRaises(ValidationError):
            service.lookup(dict(query,field='name',source='register'),None,None)

    def test_office_http_lookup_finds_saved_company_without_modifying_it(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            server = create_server(0, root/'fixture.sqlite3', library_directory=root/'library')
            worker = Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                route = '/api/contacts/business-numbers'
                search = {'country':'NZ','source':'saved','query':'ABN 88 000'}
                def request(path,body=None,anonymous=False):
                    conn = HTTPConnection(*server.server_address) if anonymous else StaffConnection(server)
                    try:
                        conn.request('POST' if body else 'GET',path,json.dumps(body) if body else None,
                                     {'Content-Type':'application/json'})
                        result = conn.getresponse()
                        return result.status, json.loads(result.read())
                    finally:
                        conn.close()
                self.assertEqual(request(route,search,anonymous=True)[0],401)
                register = '/api/contacts/directory'
                version = request(register)[1]['version']
                status, created = request('/api/contacts/accounts',{'version':version,'fields':{
                    'company':'Fixture Company','abn_acn':'88 000 014 675','billing_address':'Billing address only'}})
                self.assertEqual(status,200,created)
                code,value = request(route,search)
                self.assertEqual(code,200)
                self.assertEqual(value['items'],[{'account_id':created['id'],'name':'Fixture Company','saved_number':'88 000 014 675',
                    'number':AU,'billing_address':'Billing address only','country':'AU'}])
                self.assertEqual(request(register)[1]['version'],created['version'])
            finally:
                server.shutdown()
                server.server_close()
                worker.join()
