"""Build the offline NZBN index from MBIE's public, monthly eInvoicing workbook."""
import argparse
import csv
import gzip
from html import unescape
from io import TextIOWrapper
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from estimator.business_numbers import number_country


def clean(value):
    return ' '.join(unescape(str(value or '')).split())


def build(source, output):
    book = load_workbook(source, read_only=True, data_only=True)
    try:
        rows = book.worksheets[0].iter_rows(values_only=True)
        header = next(rows)
        if (header[0] != 'NZBN' or not header[1].startswith('Legal Business Name')
                or not header[3].startswith('Trading Name') or header[5] != 'Region'):
            raise ValueError('Unrecognised NZBN receiver workbook columns')
        records = {}
        for row in rows:
            number, name, trade, region = (clean(row[i]) for i in (0, 1, 3, 5))
            if name and number_country(number) == 'NZ':
                records.setdefault(number, (number, name, trade if trade != name else '', region))
    finally:
        book.close()
    if not records:
        raise ValueError('Empty NZBN receiver workbook')
    with NamedTemporaryFile(dir=output.parent, delete=False) as temp:
        pending = Path(temp.name)
    try:
        with pending.open('wb') as raw, gzip.GzipFile(filename='', fileobj=raw, mode='wb', mtime=0) as compressed:
            with TextIOWrapper(compressed, encoding='utf-8', newline='') as stream:
                writer = csv.writer(stream, delimiter='\t', lineterminator='\n')
                writer.writerows(records[key] for key in sorted(records))
        pending.replace(output)
    finally:
        pending.unlink(missing_ok=True)
    print(f'{header[1]}: {len(records):,} NZBNs')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('workbook', type=Path)
    parser.add_argument('--output', type=Path, default=ROOT / 'data' / 'nz-business-receivers.tsv.gz')
    args = parser.parse_args()
    build(args.workbook, args.output)
