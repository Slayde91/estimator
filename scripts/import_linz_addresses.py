"""Build or refresh the desktop NZ autocomplete index from a LINZ layer 123113 CSV export."""
import argparse
from contextlib import ExitStack, closing
import csv
from io import TextIOWrapper
import os
from pathlib import Path
import sqlite3
from tempfile import NamedTemporaryFile
from zipfile import ZipFile


DEFAULT_INDEX = Path(__file__).resolve().parents[1] / '.runtime' / 'linz-addresses.sqlite3'


def current_labels(reader):
    for row in reader:
        if None in row or row['full_address'] is None or row['address_lifecycle'] is None:
            raise ValueError(f'Incomplete LINZ address at CSV line {reader.line_num}.')
        if row['address_lifecycle'].strip().casefold() == 'current':
            label = ' '.join(row['full_address'].split())
            if 0 < len(label) <= 480:
                yield (label,)


def import_addresses(source, destination=DEFAULT_INDEX):
    destination = Path(destination)
    source = Path(source)
    if destination.resolve() == source.resolve():
        raise ValueError('Choose different input and index files.')
    destination.parent.mkdir(parents=True, exist_ok=True)
    with ExitStack() as stack:
        if source.suffix.casefold() == '.zip':
            archive = stack.enter_context(ZipFile(source))
            members = [n for n in archive.namelist() if n.casefold().endswith('.csv')]
            if len(members) != 1:
                raise ValueError('Choose a ZIP containing one NZ Addresses CSV or supply the CSV directly.')
            stream = stack.enter_context(TextIOWrapper(archive.open(members[0]), encoding='utf-8-sig', newline=''))
        else:
            stream = stack.enter_context(source.open(encoding='utf-8-sig', newline=''))
        reader = csv.DictReader(stream, strict=True)
        if not {'full_address', 'address_lifecycle'} <= set(reader.fieldnames or ()):
            raise ValueError('The LINZ export must include full_address and address_lifecycle.')
        with NamedTemporaryFile(dir=destination.parent, prefix='.linz-', suffix='.sqlite3', delete=False) as temp:
            staged = Path(temp.name)
        try:
            with closing(sqlite3.connect(staged)) as db:
                db.execute("CREATE VIRTUAL TABLE addresses USING fts5(address, tokenize='unicode61 remove_diacritics 2')")
                db.executemany('INSERT INTO addresses(address) VALUES (?)', current_labels(reader))
                count = db.execute('SELECT count(*) FROM addresses').fetchone()[0]
                if not count:
                    raise ValueError('The export contains no current addresses.')
                db.execute("INSERT INTO addresses(addresses) VALUES ('optimize')")
                db.commit()
            os.replace(staged, destination)
            return count
        finally:
            staged.unlink(missing_ok=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--output', type=Path, default=DEFAULT_INDEX)
    args = parser.parse_args()
    print(f'Indexed {import_addresses(args.source, args.output):,} current LINZ addresses.')
