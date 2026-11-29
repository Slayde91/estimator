"""Combined project PDFs from captured drafts, using the existing report engines."""

from dataclasses import dataclass
from io import BytesIO
from hashlib import sha256

from pypdf import PdfReader, PdfWriter

from .calculator_report import build_calculator_report, build_calculator_summary_report
from .catalog import ValidationError
from .penetration_calculator import calculate as calculate_penetration, definition
from .penetration_report import render_penetration_pdf, render_penetration_summary_pdf
from .project_file import CALCULATOR_IDS
from .schedule_rows import blank_schedule_defaults, populated_schedule_rows
from .workbook_calculators import validate_calculator_edits


CALCULATORS = CALCULATOR_IDS
TITLES = {'steel_vermiculite': 'Steel spray', 'steel_board': 'Steel board',
          'ductwork': 'Ductwork', 'steel_intumescent': 'Steel intumescent'}


@dataclass
class QuoteOpeningSchedule:
    title: str
    story: list
    following: list
    metadata: dict

    def with_introduction(self, first_pdf):
        return _join_reports([(self.title, first_pdf), *self.following], self.metadata)


def build_project_report(calculators, penetration, configuration, project_details, *, materials=False, library=None, company=None, saved_calculators=None, report_origin=None, portrait=True, quote_scope=False, scope_intro=None, flow_quote_opening=False):
    """Include entered schedules, even partial ones; never include source examples."""
    if not isinstance(calculators, dict) or set(calculators) - set(CALCULATORS):
        raise ValidationError('Choose the available project calculators.')
    parts = []
    report_title = 'FULL PRODUCT SUMMARY' if materials else 'FIRE PROTECTION SCHEDULE'
    builder = build_calculator_summary_report if materials else build_calculator_report
    for key in CALCULATORS:
        supplied = calculators.get(key, {})
        if not isinstance(supplied, dict) or set(supplied) - {'inputs'}:
            raise ValidationError('Include only the calculator input snapshots.')
        inputs = validate_calculator_edits(key, blank_schedule_defaults(key, supplied.get('inputs', {})), (saved_calculators or {}).get(key, {}))
        if populated_schedule_rows(key, inputs):
            options = {'include_project_details': not parts, 'project_report_title': report_title if not parts else None,
                       'report_footer': 'FULL PRODUCT SUMMARY' if materials else 'CALCULATORS | FULL SCHEDULE'}
            if materials:
                options['include_references'] = False
            else:
                options['portrait'] = portrait
                options['quote_scope'] = quote_scope
                options['scope_intro'] = scope_intro if not parts else None
                if flow_quote_opening and not parts:
                    options['return_story'] = True
            parts.append((TITLES[key], builder(key, inputs, project_details=project_details, company=company, **options)))
    if penetration is not None:
        result = calculate_penetration(penetration, configuration)
        if result['rows']:
            fire_builder = render_penetration_summary_pdf if materials else render_penetration_pdf
            options = {'include_project_details': not parts, 'project_report_title': report_title if not parts else None,
                       'report_footer': 'FULL PRODUCT SUMMARY' if materials else 'CALCULATORS | FULL SCHEDULE'}
            if materials:
                options['include_prices'] = False
            else:
                options['report_origin'] = report_origin
                options['portrait'] = portrait
                options['quote_scope'] = quote_scope
                options['scope_intro'] = scope_intro if not parts else None
                if flow_quote_opening and not parts:
                    options['return_story'] = True
            parts.append(('Firestopping', fire_builder(result, definition(configuration), project_details, library=library, company=company, **options)))
    if not parts:
        raise ValidationError('Enter at least one schedule row before downloading this report.')
    metadata = {'/Title': report_title, '/Author': 'CLASSIFIRE'}
    if quote_scope and scope_intro and scope_intro.get('source_scope'):
        # Bind this generated scope's preamble decision to the exact saved
        # source. Direct PDF renderer callers can then preserve other prose.
        metadata['/ClassifireScopeSHA256'] = sha256(scope_intro['source_scope'].encode('utf-8')).hexdigest()
    if flow_quote_opening:
        return QuoteOpeningSchedule(*parts[0], parts[1:], metadata)
    return _join_reports(parts, metadata)


def _join_reports(parts, metadata):
    writer = PdfWriter()
    for title, payload in parts:
        writer.append(PdfReader(BytesIO(payload)), outline_item=title)
    writer.add_metadata(metadata)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()
