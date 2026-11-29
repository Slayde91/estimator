"""Download the filtered Scheduler report using the viewer's scoped report rows."""
from collections import Counter
from datetime import datetime
from functools import lru_cache
from io import BytesIO
from itertools import chain
import json
from pathlib import Path

from .document_theme import document_canvas
from .scheduler import SchedulerError


@lru_cache(maxsize=12)
def _labels(locale):
    if locale not in {'zh-Hans', 'hi', 'es', 'ar', 'th', 'ko', 'tl', 'vi', 'fr', 'bn', 'ur'}:
        return {}
    directory = Path(__file__).resolve().parents[1] / 'static' / 'locale-packs'
    return json.loads((directory / (locale + '.json')).read_text(encoding='utf-8'))


def _clock(value):
    stamp = datetime.fromisoformat(value)
    return stamp.strftime('%d/%m/%Y ') + stamp.timetz().isoformat(timespec='seconds')


def export_report(store, token, options, extension):
    if set(options) - {'start', 'end', 'kind', 'member', 'project', 'job', 'language'} or options.get('kind') not in {'payroll', 'project'}:
        raise SchedulerError('Choose a valid Scheduler report.')
    report = store.read('reports', {key: options.get(key, '') for key in ('start', 'end')}, token)
    rows = [row for row in report['rows'] if all(not options.get(k) or row[k] == options[k] for k in ('member', 'project', 'job'))]
    if not rows:
        raise SchedulerError('No completed time entries match these filters.')
    labels = _labels(options.get('language'))
    def t(key):
        return labels.get(key, key)
    title = t('Payroll Report' if options['kind'] == 'payroll' else 'Project Report')
    first = rows[0]
    scope = ' · '.join(filter(None, [
        f"{options['start']} – {options['end']}", report['timezone'],
        report['members'].get(first['member']) if options.get('member') else '',
        first['project_label'] if options.get('project') else '', first['job_label'] if options.get('job') else '',
    ]))
    fields = [('elapsed', 'Clocked time'), ('paid', 'Paid time'), ('regular', 'Regular'),
              ('overtime', 'Overtime / penalty'), ('paid_break', 'Paid breaks'), ('unpaid_break', 'Unpaid breaks')]
    rules = [r for r in report['overtime_rules'] if any(row['overtime_by_rule'].get(r['id']) for row in rows)]
    names = [f"{r['name']} ({r['multiplier']}×)" for r in rules]
    duplicates = Counter(names)
    metrics = [t(label) for _, label in fields] + [name if duplicates[name] == 1 else f"{name} [{r['id']}]" for name, r in zip(names, rules)]
    header = [t(k) for k in ('Date', 'Team member', 'Project', 'Job', 'Clock in', 'Clock out')]
    header.extend(f"{name} ({t('hours')})" for name in metrics)
    members = report['members']
    rows.sort(key=lambda r: r['clock_in'])
    rows.sort(key=lambda r: r['day'], reverse=True)
    rows.sort(key=lambda r: members.get(r['member'], '').casefold())
    values = []
    classified = report['pay_status'] == 'calculated'
    for row in rows:
        values.append([datetime.fromisoformat(row['day']).strftime('%d/%m/%Y'), members.get(row['member']) or t('Unassigned'),
                       row['project_label'] or t('Unassigned'), row['job_label'] or t('Unassigned'),
                       _clock(row['clock_in']), _clock(row['clock_out']),
                       *(row[key] / 3600 if classified or key not in ('regular', 'overtime') else None for key, _ in fields),
                       *(row['overtime_by_rule'].get(rule['id'], 0) / 3600 if classified else None for rule in rules)])
    warnings = [*report['warnings']]
    if not classified:
        warnings.insert(0, t('Confirm pay rules before calculating pay.'))
    totals = [sum(numbers) if numbers else None for numbers in
              ([r[i] for r in values if r[i] is not None] for i in range(6, len(header)))]
    grouped = []
    if options['kind'] == 'project':
        for field, heading, label in [('job', 'Jobs', lambda row: row['job_chart_label']),
                                      ('project', 'Projects', lambda row: row['project_label']),
                                      ('member', 'Team members', lambda row: members.get(row['member']))]:
            paid = Counter()
            group_labels = {}
            for row in rows:
                paid[row[field]] += row['paid']
                group_labels[row[field]] = label(row) or t('Unassigned')
            grouped.append((t(heading), [(group_labels[key], seconds / 3600) for key, seconds in paid.most_common()]))
    if extension == 'xlsx':
        from openpyxl import Workbook
        from openpyxl.styles import Font, PatternFill
        from openpyxl.utils import get_column_letter
        book = Workbook()
        sheet = book.active
        sheet.title = 'Report'
        records = chain([[title], [scope]], ([warning] for warning in warnings), [header], values,
                        [[t('Total'), *([None] * 5), *totals]])
        for row_index, record in enumerate(records, 1):
            for column, value in enumerate(record, 1):
                if value is None:
                    continue
                cell = sheet.cell(row_index, column, value)
                if isinstance(value, str):
                    cell.data_type = 's'
                elif column > 6:
                    cell.number_format = '0.0000'
        heading = len(warnings) + 3
        for cell in sheet[heading]:
            cell.font = Font(bold=True, color='FFFFFF')
            cell.fill = PatternFill('solid', fgColor='B90A15')
            sheet.column_dimensions[get_column_letter(cell.column)].width = max(22, min(64, len(cell.value) + 3))
        sheet.freeze_panes = 'C' + str(heading + 1)
        sheet.auto_filter.ref = f'A{heading}:{get_column_letter(len(header))}{sheet.max_row - 1}'
        if grouped:
            summary = book.create_sheet('Summary')
            summary.column_dimensions['A'].width = 65
            summary.column_dimensions['B'].width = 22
            row_number = 1
            for label, entries in grouped:
                summary.cell(row_number, 1, label)
                summary.cell(row_number, 2, t('Paid time') + ' (' + t('hours') + ')')
                for name, amount in entries:
                    row_number += 1
                    summary.cell(row_number, 1, name).data_type = 's'
                    summary.cell(row_number, 2, amount).number_format = '0.0000'
                row_number += 2
        output = BytesIO()
        book.save(output)
        return output.getvalue(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.platypus import SimpleDocTemplate, Spacer
    from .report import _Report
    from .pdf_fonts import register_pdf_fonts
    register_pdf_fonts()
    output = BytesIO()
    document = SimpleDocTemplate(output, pagesize=landscape(A4), title=title,
                                 leftMargin=30, rightMargin=30, topMargin=30, bottomMargin=30)
    pdf = _Report({})
    pdf.story.extend([pdf.p(title, 'title'), pdf.p(scope), *[pdf.p(w) for w in warnings], Spacer(1, 8)])
    def hours(value):
        return '—' if value is None else f'{value:.4f}'
    pdf.story.append(pdf.table([t('Total'), t('hours')], [[pdf.p(name), pdf.p(hours(value))] for name, value in zip(metrics, totals)], [300, 95], compact=True))
    for label, entries in grouped:
        pdf.story.append(Spacer(1, 12))
        pdf.story.append(pdf.table([label, t('Paid time') + ' (' + t('hours') + ')'],
                                   [[pdf.p(name), pdf.p(hours(value))] for name, value in entries], [300, 95], compact=True))
    for offset in range(6, len(header), 3):
        end = min(len(header), offset + 3)
        pdf.story.append(Spacer(1, 12))
        body = [[pdf.p(v, 'cell') for v in row[:6] + [hours(v) for v in row[offset:end]]] for row in values]
        widths = [57, 95, 110, 100, 111, 111] + [(document.width - 12 - 584) / (end - offset)] * (end - offset)
        pdf.story.append(pdf.table(header[:6] + header[offset:end], body, widths, compact=True))
    document.build(pdf.story, canvasmaker=document_canvas)
    return output.getvalue(), 'application/pdf'
