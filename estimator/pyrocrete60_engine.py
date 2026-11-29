"""Product-specific workbook projections for PYROCRETE 60."""
from copy import deepcopy
from dataclasses import replace
from decimal import Decimal, localcontext
import math
import re

from openpyxl.formula.translate import Translator

from . import pyrocrete60 as policy
from .excel_engine import CellRange, column_name, column_number
from .steel_spray_engine import SteelSprayEngine as PyrocreteEngine

_STANDARD_PERIODS = (15, 30, 45, 60, 90, 120, 180, 240)
_PERIOD_COLUMNS = dict(zip(('AV', 'AW', 'AX', 'AY', 'AZ', 'BA', 'BB', 'BC'), _STANDARD_PERIODS))
_FLAG_COLUMNS = dict(zip(('BD', 'BE', 'BF', 'BG', 'BH', 'BI', 'BJ', 'BK'), _STANDARD_PERIODS))
_OUTPUTS = frozenset(column_number(c) for c in (
    'B', 'D', 'R', 'X', 'Y', 'AA', 'AB', 'AC', 'AD', 'AK',
    'AL', 'AM', 'AO', 'AQ', 'AR', 'AS', 'AT', 'AU', *_PERIOD_COLUMNS, *_FLAG_COLUMNS))
_OPEN_FAMILIES = {'UB', 'UC', 'WB', 'WC', 'UBP', 'TFB', 'TFC', 'PFC', 'BT', 'CT', 'EA', 'UA'}


def _hp_a_from_esa(esa, density):
    if not policy.number(esa) or esa <= 0 or not policy.number(density) or density <= 0:
        return ''
    # The workbook's ESA/M is in m²/t and steel density in kg/m³.
    # Preserve decimal inputs and recognise exact conversions back from Hp/A.
    with localcontext() as context:
        context.prec = 40
        converted = Decimal(str(esa)) * Decimal(str(density)) / 1000
    factor = float(converted)
    if not math.isfinite(factor) or not density / 1000:
        return ''
    nearest = round(factor)
    if nearest / (density / 1000) == esa:
        return nearest
    if factor == nearest and converted != nearest:
        # A genuinely off-grid decimal may fall within half a float unit
        # of a printed integer. Keep it on the original side of the row.
        return math.nextafter(factor, math.inf if converted > nearest else -math.inf)
    return factor


class PyrocreteProjection:
    """Pyrocrete 60 assessment and workbook outputs."""
    output_columns = _OUTPUTS

    def __init__(self, workbook, assessment):
        self.workbook = workbook
        self.pyrocrete_assessment = assessment
        self._pyrocrete_results = {}
        self._pyrocrete_bases = {}
        self.has_pyrocrete_schedule = any(address.startswith('B') and address[1:].isdigit() and policy.is_product(value)
                                          for address, value in self.workbook.inputs.get('SCHEDULE', {}).items())
        self._pyrocrete_present = self.has_pyrocrete_schedule or policy.is_product(self.workbook.inputs.get('CALCULATOR', {}).get('D6'))

    def matches(self, product, row):
        return self._pyrocrete_present and policy.is_product(product)

    def _source_inputs(self, row):
        if row == 2:
            return 'CALCULATOR', 'D7', 'D10'
        schedule = self.workbook.model['schedule']
        first, last = schedule['first_row'], schedule['last_row']
        ids = CellRange(self.workbook, 'SCHEDULE', first, 26, last, 26)
        index = self.workbook.lookup_index(ids, False)[1][('number', row - 2)]
        return 'SCHEDULE', f'C{first + index}', f'F{first + index}'

    def _exposure(self, row):
        sheet, case, _ = self._source_inputs(row)
        return policy.canonical_exposure(self.workbook.value(sheet, case))

    def _section_record(self, section_id, exposure, saved_exposure):
        sections = CellRange(self.workbook, 'SECTIONS', 6, 1, 560, 1)
        index = self.workbook.lookup_index(sections, False)[1].get(('text', section_id.casefold()))
        if index is None:
            return None, 'Select a recognised steel section from the catalogue.'
        row = index + 6
        if str(self.workbook.value('SECTIONS', f'AM{row}')).startswith(('EXCLUDED', 'REFERENCE ONLY')):
            return None, 'The selected catalogue identity is excluded or reference only.'
        family = self.workbook.value('SECTIONS', f'B{row}')
        case = policy.EXPOSURES[exposure]
        if family == 'CHS' and (case != 'H4' or saved_exposure == 'RHS/SHS beam - 4 sides'):
            return None, 'Circular hollow sections require a four-sided column.'
        allowed = _OPEN_FAMILIES if case.startswith('R') else {'RHS', 'SHS', 'CHS'}
        if family not in allowed:
            return None, 'The entered section family does not match the selected member/exposure.'
        return row, ''

    def _catalogue_factor(self, section, row, case):
        records = self.workbook.shared_factor_rows.get(f'{case}|{section}'.casefold(), [])
        if len(records) > 1:
            return '', '', 'More than one catalogue factor matches this steel section and exposure.'
        esa_basis = ''
        if records:
            record = records[0]
            cell = f'E{record}'
            formula = self.workbook.sheets['SECTIONS']['cells'][cell].get('formula')
            if formula == f'D{record}*SETTINGS!$D$13/1000':
                esa = self.workbook.value('SECTIONS', f'D{record}')
                density = self.workbook.value('SETTINGS', 'D13')
                factor = _hp_a_from_esa(esa, density)
                esa_basis = f'catalogue ESA/M {esa} m²/t at {density} kg/m³ gives Hp/A'
            else:
                factor = self.workbook.value('SECTIONS', cell)
            source = self.workbook.value('SECTIONS', f'F{record}')
        else:
            eligibility = str(self.workbook.value('SECTIONS', f'AE{row}'))
            if eligibility != 'DERIVED - ESTIMATE' and not eligibility.startswith('Eligible for nominal geometry'):
                return '', '', 'The catalogue has no applicable section factor for this exposure.'
            # X/Y are the exposed profile perimeter / cross-sectional area.
            column = 'X' if case.endswith('3') else 'Y'
            factor = self.workbook.value('SECTIONS', f'{column}{row}')
            source = f'Section geometry, {self.workbook.value("SECTIONS", f"AB{row}")}'
        if not policy.number(factor) or factor <= 0:
            return '', '', 'The catalogue has no applicable section factor for this exposure.'
        basis = esa_basis or 'catalogue Hp/A'
        note = f'{section}, {case[-1]}-side {basis} {factor} m⁻¹. Source {source}.'
        return factor, note, ''

    def _factor_basis(self, row, exposure):
        method = str(self.workbook.value('ENGINE', f'D{row}')).strip().casefold()
        sheet, case_address, address = self._source_inputs(row)
        supplied = self.workbook.inputs.get(sheet, {}).get(address)
        # The imported workbook contains a sample member in its first schedule
        # row. A new/partial schedule selection must not inherit that identity.
        if method == 'section' and sheet == 'SCHEDULE' and not supplied:
            return '', '', 'Select a steel section from the catalogue.'
        if method == 'section' or supplied:
            section = str(self.workbook.value('ENGINE', f'AN{row}'))
            record, issue = self._section_record(section, exposure, self.workbook.value(sheet, case_address))
            if issue:
                return '', '', issue
            if method == 'section':
                return self._catalogue_factor(section, record, policy.EXPOSURES[exposure])
        entered = self.workbook.value('ENGINE', f'F{row}')
        if method == 'hp/a':
            return entered, '', ''
        if method == 'esa/m':
            density = self.workbook.value('SETTINGS', 'D13')
            factor = _hp_a_from_esa(entered, density)
            if not policy.number(factor) or factor <= 0:
                return '', '', 'Enter a positive ESA/M in m²/t and steel density in kg/m³.'
            note = f'ESA/M {entered} m²/t at {density:g} kg/m³ gives Hp/A {factor} m⁻¹.'
            return factor, note, ''
        return '', '', 'Select Section, Hp/A or ESA/M as the input method.'

    def result(self, row, period=None):
        period = self.workbook.value('ENGINE', f'G{row}') if period is None else period
        key = row, period
        if key not in self._pyrocrete_results:
            exposure = self._exposure(row)
            factor, note, issue = '', '', ''
            if not self.pyrocrete_assessment.error and exposure in policy.EXPOSURES:
                if row not in self._pyrocrete_bases:
                    self._pyrocrete_bases[row] = self._factor_basis(row, exposure)
                factor, note, issue = self._pyrocrete_bases[row]
            result = policy.lookup(self.pyrocrete_assessment, factor, self.workbook.value('ENGINE', f'C{row}'), period, exposure=exposure)
            if issue:
                result = replace(result, status='UNAVAILABLE - SECTION BASIS', calculator_note=issue,
                                 note=issue + ' ' + policy.scope_note(exposure))
            elif note:
                result = replace(result, note=note + ' ' + result.note)
            self._pyrocrete_results[key] = result
        return self._pyrocrete_results[key]

    def cell(self, sheet, row, column):
        if sheet == 'ENGINE' and 2 <= row <= 1002 and column in _OUTPUTS:
            name = column_name(column)
            if name == 'B':
                return policy.EXPOSURES.get(self._exposure(row), '')
            if name == 'D':
                method = self.workbook.source_cell(sheet, row, column)
                if str(method or '').casefold() in ('hp/a', 'esa/m') and self.workbook.value('ENGINE', f'F{row}') in (None, ''):
                    input_sheet, _, section = self._source_inputs(row)
                    if self.workbook.inputs.get(input_sheet, {}).get(section):
                        return 'Section'
                if not method:
                    input_sheet, _, section = self._source_inputs(row)
                    if self.workbook.inputs.get(input_sheet, {}).get(section):
                        return 'Section'
                return method
            if name in ('X', 'AR', 'AT'):
                return ''
            if name == 'AU':
                return 'Next higher (estimate)'
            if name in _PERIOD_COLUMNS or name in _FLAG_COLUMNS:
                result = self.result(row, (_PERIOD_COLUMNS | _FLAG_COLUMNS)[name])
                return result.thickness if name in _PERIOD_COLUMNS else ('' if result.exact else result.status)
            result = self.result(row)
            if name == 'AK':
                return self.workbook.source_cell(sheet, row, column) if policy.number(result.thickness) else result.status
            if name == 'AA' and (policy.is_user_corrected(result) or policy.is_upper_factor(result)):
                # AA feeds the published thickness. AD carries the estimate.
                return ''
            return {'R': result.actual_factor, 'Y': result.table_factor, 'AA': result.thickness,
                    'AB': '' if result.exact else result.status, 'AC': result.status, 'AD': result.thickness,
                    'AL': result.source, 'AM': result.note, 'AO': result.exact, 'AQ': result.note,
                    'AS': result.page}[name]
        if sheet == 'CALCULATOR' and self._pyrocrete_present:
            if 28 <= row <= 30 and 2 <= column <= 13:
                period = policy.PERIODS[column - 2]
                if row == 28:
                    return period
                result = self.result(2, period)
                return result.thickness if row == 29 else result.status
            if row == 23 and column == 8:
                return self.result(2).calculator_note
        if sheet == 'BAGS' and (row, column) == (6, 8) and policy.is_product(self.workbook.value('BAGS', 'D6')):
            return 'Enter the coating area and thickness. Bags use the yield and waste allowance in Pyrocrete 60 Settings.'
        return NotImplemented


def apply_model_metadata(model):
    sheets = {sheet['name']: sheet for sheet in model['sheets']}
    settings, bags = sheets['SETTINGS']['cells'], sheets['BAGS']
    settings['P12'] = {**settings['P11'], 'value': policy.PRODUCT}
    for column, address in (('Q', 'D573'), ('R', 'D574'), ('S', 'D575'), ('T', 'D577')):
        settings[f'{column}12'] = {'data_type': 'n', 'style': settings[f'{column}11']['style'],
                                   'formula': f'IF(ISNUMBER({address}),{address},"")'}
    settings['U12'] = {'data_type': 'n', 'style': settings['U11']['style'],
                       'formula': f'IF({policy.WASTE_CELL}="",0,{policy.WASTE_CELL})'}
    model['defined_names']['ProductList'] = 'SETTINGS!$P$6:$P$12'
    for record in model.get('defined_name_records', []):
        if record.get('attributes', {}).get('name', record.get('name')) == 'ProductList':
            record['formula'] = model['defined_names']['ProductList']
    # Extend the native bag formulas to the seventh product's settings row.
    quantity_range = re.compile(r'(SETTINGS!\$([P-U])\$6:\$\2\$)11\b')
    for sheet in ('ENGINE', 'BAGS', 'CALCULATOR'):
        for cell in sheets[sheet]['cells'].values():
            formula = cell.get('formula', '')
            if 'SETTINGS!$' in formula:
                extended = quantity_range.sub(r'\g<1>12', formula)
                if formula != extended:
                    cell['formula'] = extended
                    cell.pop('cached_value', None)
    for column in 'ABCDEFGHI':
        cell = deepcopy(bags['cells'][f'{column}25'])
        cell.pop('cached_value', None)
        if column == 'A':
            cell['value'] = policy.PRODUCT
        else:
            cell['formula'] = Translator('=' + cell['formula'], origin=f'{column}25').translate_formula(f'{column}26')[1:]
            if column in 'CDE':
                source = {'C': 'R', 'D': 'S', 'E': 'T'}[column]
                quantities = f'SCHEDULE!${source}$10:${source}$1009'
                cell['formula'] = f'IF(COUNTIFS(SCHEDULE!$B$10:$B$1009,A26,{quantities},">0"),{cell["formula"]},"")'
        bags['cells'][f'{column}26'] = cell
    bags['rows']['26'] = {**bags['rows']['25'], 'r': '26'}
