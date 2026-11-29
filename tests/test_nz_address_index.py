"""Exercise real SQLite FTS and the LINZ CSV replacement path in a temporary directory."""

import csv
from io import BytesIO, StringIO
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock
from zipfile import ZipFile

from estimator.address_search import AddressSearch
from estimator.nz_address_index import local_linz_addresses
from scripts.import_linz_addresses import import_addresses


class LinzIndexTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.csv = self.root / 'nz-addresses.csv'
        self.db = self.root / 'national.sqlite3'

    def dataset(self, addresses, *, zip_file=False):
        buf = StringIO(newline='')
        writer = csv.writer(buf)
        writer.writerow(['address_id', 'full_address', 'address_lifecycle'])
        for i, (label, lifecycle) in enumerate(addresses, 10):
            writer.writerow([i, label, lifecycle])
        payload = buf.getvalue()
        if zip_file:
            path = self.root / 'nz-addresses.zip'
            with ZipFile(path, 'w') as archive:
                archive.writestr('nz-addresses.csv', payload.encode('utf-8-sig'))
            return path
        self.csv.write_text(payload, encoding='utf-8-sig', newline='')
        return self.csv

    def test_zip_import_utf8_macrons_and_exact_unit_and_house_numbers(self):
        source = self.dataset([
            ("2/55 Rākau Road, Ōtaki", 'Current'), ("55/2 Rākau Road, Ōtaki", 'Current'),
            ("55 Rākau Road, Ōtaki", 'Current'), ("155 Rākau Road, Ōtaki", 'Current'),
            ("9 Rākau Road, Ōtaki", 'Retired'), ("", 'Current'),
        ], zip_file=True)
        self.assertEqual(import_addresses(source, self.db), 4)
        self.assertEqual(local_linz_addresses("Flat 2, 55 Rakau Rd, Ota", self.db),
                         ["2/55 Rākau Road, Ōtaki, New Zealand"])
        self.assertEqual(local_linz_addresses("55 Rakau Rd Otaki", self.db), [
            "55 Rākau Road, Ōtaki, New Zealand", "2/55 Rākau Road, Ōtaki, New Zealand"])
        self.assertEqual(local_linz_addresses("9 Rākau", self.db), [])
        self.assertEqual(local_linz_addresses("2/55", self.db), [])

    def test_deduplicated_six_results_and_quoted_query_operators(self):
        labels = [(f"{n} Queen Street, Auckland", 'Current') for n in range(1,12)]
        import_addresses(self.dataset([labels[0]] * 120 + labels), self.db)
        results = local_linz_addresses("Queen St, NZ", self.db)
        self.assertEqual(len(results), 6)
        self.assertEqual(len(set(results)), 6)
        self.assertTrue(all('Queen Street, Auckland' in label for label in results))
        self.assertEqual(local_linz_addresses('Queen " OR xyz*', self.db), [])

    def test_corrupt_refresh_preserves_previous_index_and_successful_refresh_replaces_it(self):
        import_addresses(self.dataset([("1 Old Drive, Ōtaki", 'Current')]), self.db)
        before = self.db.read_bytes()
        for broken in ('alien,header\r\nx,y\r\n',
                       'full_address,address_lifecycle\r\n"2 New Drive, Nelson",Current\r\nmissing status\r\n',
                       'full_address,address_lifecycle\r\n"truncated text,end of file',
                       'full_address,address_lifecycle\r\n7 Old Drive,Retired\r\n'):
            self.csv.write_text(broken, encoding='utf-8')
            with self.subTest(broken=broken), self.assertRaises((ValueError, csv.Error)):
                import_addresses(self.csv, self.db)
            self.assertEqual(self.db.read_bytes(), before)
            self.assertFalse(list(self.root.glob('.linz-*')))
        self.assertEqual(import_addresses(self.dataset([("2 New Drive, Nelson", 'Current')]), self.db), 1)
        self.assertEqual(local_linz_addresses("1 Old Drive", self.db), [])
        self.assertEqual(local_linz_addresses("2 New Dr", self.db), ["2 New Drive, Nelson, New Zealand"])

    def test_index_miss_or_unavailable_falls_back_and_index_hit_stays_offline(self):
        for damaged in (False,True):
            if damaged:
                self.db.write_bytes(b'not a SQLite file')
            self.assertEqual(local_linz_addresses("55 Cable", self.db), [])
            opener = Mock(return_value=BytesIO(b'{"features":[{"attributes":{"full_address":"55 Cable Street, Te Aro, Wellington"}}]}'))
            result = AddressSearch(opener, linz_index=self.db).national("55 Cable", 'NZD')
            self.assertEqual(result['addresses'], ['55 Cable Street, Te Aro, Wellington, New Zealand'])
            opener.assert_called_once()
        import_addresses(self.dataset([('55 Cable Street, Te Aro, Wellington', 'Current')]), self.db)
        opener = Mock(side_effect=AssertionError('Index hit should stay offline'))
        result = AddressSearch(opener, linz_index=self.db).national('55 Cable St Wellington', 'NZD')
        self.assertEqual(result['addresses'], ['55 Cable Street, Te Aro, Wellington, New Zealand'])
        opener.assert_not_called()
