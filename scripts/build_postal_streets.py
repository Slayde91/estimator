"""Build the offline street index from local G-NAF and Open NZ Postcodes releases.

Supply the extracted G-NAF root (Standard and Authority Code tables can be
in subdirectories) and the Open NZ Postcodes street_postcodes directory.
See data/postal-streets-NOTICE.txt for the source releases and licences.
"""

import argparse
from collections import defaultdict
import csv
from hashlib import blake2s
from pathlib import Path
import string
import sys
from tempfile import NamedTemporaryFile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from estimator.postal_localities import postal_text


def gnaf_rows(directory, filename):
    matches = list(directory.rglob(filename))
    if len(matches) != 1:
        raise ValueError(f'Expected one {filename} under {directory}, found {len(matches)}')
    with matches[0].open(encoding='utf-8-sig', newline='') as source:
        yield from csv.DictReader(source, delimiter='|')


def australian_pairs(directory):
    suffixes = {row['CODE']: row['NAME']
                for row in gnaf_rows(directory, 'Authority_Code_STREET_SUFFIX_AUT_psv.psv')}
    for state in ('ACT', 'NSW', 'NT', 'OT', 'QLD', 'SA', 'TAS', 'VIC', 'WA'):
        localities = {row['LOCALITY_PID']: postal_text(row['LOCALITY_NAME'])
                      for row in gnaf_rows(directory, f'{state}_LOCALITY_psv.psv')
                      if not row['DATE_RETIRED']}
        for row in gnaf_rows(directory, f'{state}_STREET_LOCALITY_psv.psv'):
            area = localities.get(row['LOCALITY_PID'])
            if row['DATE_RETIRED'] or not area or not row['STREET_NAME'].strip():
                continue
            suffix = suffixes[row['STREET_SUFFIX_CODE']] if row['STREET_SUFFIX_CODE'] else ''
            street = ' '.join((row['STREET_NAME'], row['STREET_TYPE_CODE'], suffix))
            yield area, postal_text(street)


def nz_pairs(directory):
    for part in '0' + string.ascii_lowercase:
        with (directory / f'{part}.csv').open(encoding='utf-8-sig', newline='') as source:
            for row in csv.DictReader(source):
                street = postal_text(row['name'])
                for area in (row['locality'], row['city']):
                    if area and ',' not in area and '/' not in area:
                        yield postal_text(area), street


def add_member(archive, filename, content):
    # Fixed timestamps and permissions make repeated builds byte-identical.
    member = ZipInfo(filename, date_time=(1980, 1, 1, 0, 0, 0))
    member.create_system = 3
    member.external_attr = 0o100644 << 16
    archive.writestr(member, content, compress_type=ZIP_DEFLATED, compresslevel=6)


def add_country(archive, country, pairs):
    streets_by_area = defaultdict(set)
    for area, street in pairs:
        if area and street:
            streets_by_area[area].add(street)
    buckets = [bytearray() for _ in range(256)]
    for area, streets in sorted(streets_by_area.items()):
        bucket = blake2s(area.encode('utf-8'), digest_size=1).digest()[0]
        for street in sorted(streets):
            buckets[bucket].extend(f'{area}\t{street}\n'.encode('utf-8'))
    for number, content in enumerate(buckets):
        add_member(archive, f'{country}/{number:02x}.tsv', content)
    print(f'{country.upper()} {sum(map(len, streets_by_area.values())):,} pairs in {len(streets_by_area):,} localities/cities')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--gnaf', required=True, type=Path)
    parser.add_argument('--nz', required=True, type=Path)
    parser.add_argument('--output', type=Path, default=ROOT / 'data' / 'postal-streets.zip')
    args = parser.parse_args()
    with NamedTemporaryFile(dir=args.output.parent, suffix='.tmp', delete=False) as temp:
        pending = Path(temp.name)
    try:
        with ZipFile(pending, 'w') as archive:
            add_country(archive, 'au', australian_pairs(args.gnaf))
            add_country(archive, 'nz', nz_pairs(args.nz))
            notice = (ROOT / 'data' / 'postal-streets-NOTICE.txt').read_text(encoding='utf-8')
            add_member(archive, 'SOURCES.txt', notice.encode('utf-8'))
        pending.replace(args.output)
    finally:
        pending.unlink(missing_ok=True)


if __name__ == '__main__':
    main()
