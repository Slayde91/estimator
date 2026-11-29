"""Extract the reviewed Pyrocrete 60 steel-protection tables from a supplied BRANZ PDF.

Run with the private complete report. Only numerical data, their coordinates and
audit findings are written. The source PDF is never copied to the output directory.
Requires pdfplumber and pypdf (only when regenerating the dataset).
"""
import argparse
from collections import Counter
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile


REPORT_SHA256 = '757f7a04975ee2cfb05e2867a35b3bbd73248eec56bae630e9ea4813421a0274'
PERIODS = [15, 30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240]
TEMPERATURES = list(range(300, 751, 50))
CASES = [('R3', 'I/H', 'Beams'), ('R4', 'I/H', 'Columns'),
         ('H3', 'Hollow', 'Beams'), ('H4', 'Hollow', 'Columns')]
DECIMAL = re.compile(r'[1-9]\d*\.\d\Z')
OUTPUT = Path(__file__).resolve().parents[1] / 'data' / 'pyrocrete60_assessment.json'


def centered_cell(text, center, columns, tolerance):
    """Place the printed token at its actual column, including when earlier cells are empty."""
    if not DECIMAL.fullmatch(text):
        raise ValueError(f'Unexpected thickness notation {text!r}')
    index = min(range(len(columns)), key=lambda i: abs(columns[i] - center))
    if abs(columns[index] - center) > tolerance:
        raise ValueError(f'Thickness {text!r} is not centred in a period column')
    return index


def assign_token(row, index, value):
    if row[index] is not None:
        raise ValueError('Two source tokens occupy one thickness cell')
    row[index] = value


def geometric_rows(page, factors):
    words = sorted(page.extract_words(x_tolerance=1, y_tolerance=1), key=lambda w: w['top'])
    lines = []
    for word in words:
        if not lines or word['top'] - lines[-1][0]['top'] > 1.5:
            lines.append([])
        lines[-1].append(word)
    columns = []
    rows = {}
    for line in lines:
        line.sort(key=lambda w: w['x0'])
        tokens = [w['text'] for w in line]
        if tokens[-len(PERIODS):] == list(map(str, PERIODS)):
            if columns:
                raise ValueError('Duplicate period header')
            columns = [(w['x0'] + w['x1']) / 2 for w in line[-len(PERIODS):]]
            continue
        if not columns or not tokens[0].isdigit() or int(tokens[0]) not in factors:
            continue
        factor = int(tokens[0])
        if factor in rows or not 95 <= (line[0]['x0'] + line[0]['x1']) / 2 <= 116:
            raise ValueError(f'Ambiguous section factor {factor}')
        row = [None] * len(PERIODS)
        for word in line[1:]:
            index = centered_cell(word['text'], (word['x0'] + word['x1']) / 2, columns, 3)
            assign_token(row, index, word['text'])
        rows[factor] = row
    if list(rows) != factors:
        raise ValueError('Geometric section factors differ from the printed axis')
    return list(rows.values())


def layout_rows(page, factors):
    """Independent PDF engine and a text-column grid, with each printed decimal retained."""
    columns = []
    rows = {}
    for line in page.extract_text(extraction_mode='layout').splitlines():
        tokens = list(re.finditer(r'\S+', line))
        texts = [m.group() for m in tokens]
        if texts[-len(PERIODS):] == list(map(str, PERIODS)):
            if columns:
                raise ValueError('Repeated layout header')
            columns = [(m.start() + m.end()) / 2 for m in tokens[-len(PERIODS):]]
            continue
        if not columns or not texts or not texts[0].isdigit() or int(texts[0]) not in factors:
            continue
        factor = int(texts[0])
        if factor in rows:
            raise ValueError(f'Duplicate layout row {factor}')
        row = [None] * len(PERIODS)
        for match in tokens[1:]:
            index = centered_cell(match.group(), (match.start() + match.end()) / 2, columns, 3)
            assign_token(row, index, match.group())
        rows[factor] = row
    if list(rows) != factors:
        raise ValueError('Independent layout section factors differ from the printed axis')
    return list(rows.values())


def conflicts(tables):
    """Identify out-of-scope numbers and inversions relative to the criteria on pages 8–9."""
    cells = {}
    outside_limits = set()
    issues = {}
    for table in tables:
        case = table['case']
        low, high = (19.6, 53.5) if case.endswith('3') else (19.3, 51.0)
        for factor, row in zip(table['factors'], table['values']):
            for period, value in zip(PERIODS, row):
                if value is None:
                    continue
                key = case, table['temperature'], factor, period
                cells[key] = (value, table)
                if not low <= value <= high:
                    outside_limits.add(key)
                    issues[key] = ['thickness_outside_assessed_limits']

    def check(left, right, axis, ascending):
        if left not in cells or right not in cells or left in outside_limits or right in outside_limits:
            return
        a, b = cells[left][0], cells[right][0]
        if (ascending and a > b) or (not ascending and a < b):
            for key in (left, right):
                reason = f'printed_reversal_by_{axis}'
                if reason not in issues.setdefault(key, []):
                    issues[key].append(reason)

    for key in cells:
        case, temperature, factor, period = key
        check((case, temperature, factor - 5, period), key, 'factor', True)
        check((case, temperature - 50, factor, period), key, 'temperature', False)
        i = PERIODS.index(period)
        if i:
            check((case, temperature, factor, PERIODS[i - 1]), key, 'duration', True)
    flagged = []
    for key in sorted(issues, key=lambda k: (cells[k][1]['page'], k[2], k[3])):
        case, temp, factor, period = key
        value, table = cells[key]
        flagged.append(dict(case=case, temperature=temp, page=table['page'], table=table['table'],
                            factor=factor, period=period, printed_mm=value, reason=', '.join(issues[key])))
    return flagged


def extract_dataset(report):
    import pdfplumber
    from pypdf import PdfReader

    raw = Path(report).read_bytes()
    if sha256(raw).hexdigest() != REPORT_SHA256:
        raise ValueError('The PDF does not match the reviewed FC20361-01-3 assessment')
    independent = PdfReader(BytesIO(raw))
    tables = []
    with pdfplumber.open(BytesIO(raw)) as document:
        if len(document.pages) != 50 or len(independent.pages) != 50:
            raise ValueError('The source assessment must contain 50 pages')
        for case, family, member in CASES:
            factors = list(range(75 if member == 'Beams' else 70, 421, 5))
            for temp in TEMPERATURES:
                number = len(tables) + 4
                page_number = number + 7
                page = document.pages[page_number - 1]
                secondary = independent.pages[page_number - 1]
                tab_title = f'Table {number}: PYROCRETE 60 {family} Section {member} - {temp} °C'
                text = ' '.join(secondary.extract_text().split())
                if tab_title not in text or 'Thickness (mm) Required for an FRL/FRR of' not in text:
                    raise ValueError(f'Source title or units do not match on page {page_number}')
                primary = geometric_rows(page, factors)
                if primary != layout_rows(secondary, factors):
                    raise ValueError(f'Independent grid extraction differs on page {page_number}')
                # Every populated cell is printed to one decimal place, including trailing zeros.
                values = [[None if token is None else float(token) for token in row] for row in primary]
                tables.append(dict(case=case, temperature=temp, page=page_number, table=number,
                                   factors=factors, values=values))
                page.close()
    return {
        'schema_version': 1,
        'id': 'pyrocrete60-fc20361-01-3',
        'source': {'report': 'FC20361-01-3', 'date': '2026-02-24', 'sha256': REPORT_SHA256},
        'periods': PERIODS, 'temperatures': TEMPERATURES, 'tables': tables, 'conflicts': conflicts(tables),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', required=True, type=Path)
    parser.add_argument('--output', type=Path, default=OUTPUT)
    args = parser.parse_args()
    if args.output.resolve() == args.report.resolve():
        parser.error('The output must be separate from the source PDF.')
    data = extract_dataset(args.report)
    payload = (json.dumps(data, ensure_ascii=True, separators=(',', ':'), allow_nan=False) + '\n').encode()
    with NamedTemporaryFile(dir=args.output.parent, prefix=args.output.name + '.', delete=False) as tmp:
        draft = Path(tmp.name)
    try:
        draft.write_bytes(payload)
        draft.replace(args.output)
    finally:
        draft.unlink(missing_ok=True)
    counts = Counter(v is not None for t in data['tables'] for row in t['values'] for v in row)
    print(f"{len(data['tables'])} tables, {counts[True]} thicknesses, {counts[False]} blanks, "
          f"{len(data['conflicts'])} flagged cells, SHA256 {sha256(payload).hexdigest()}")


if __name__ == '__main__':
    main()
