"""Exact structural fire-resistance tables from BRANZ FC20361-01-3."""
from dataclasses import dataclass, field
from bisect import bisect_left
from functools import lru_cache
from hashlib import sha256
import json
import math

from .catalog import ROOT
from .steel_spray_engine import SprayResult

PRODUCT = 'PYROCRETE 60'
REPORT = 'FC20361-01-3'
REPORT_CAPTION = f'{REPORT}, Issue 03'
DATASET_ID = 'pyrocrete60-fc20361-01-3'
DATASET_FILENAME = 'pyrocrete60_assessment.json'
DATASET_SHA256 = '06e05a05e6c17f6ae4aa59789147ddc37ce6056593e096e98995bb998a778b2c'
REPORT_SHA256 = '757f7a04975ee2cfb05e2867a35b3bbd73248eec56bae630e9ea4813421a0274'
USER_CORRECTED_STATUS = 'ESTIMATE - USER CORRECTION'
UPPER_FACTOR_STATUS = 'ESTIMATE - NEXT HIGHER FACTOR'
# Pyrocrete 60 application manual, Structural Steel & Concrete Fire Protection
# Specification (supplied FINAL 16102626), printed p. 37. Powder consumption
# per applied volume is distinct from the wet paste and installed densities.
BAG_KG = 15
KG_PER_M2_AT_10_MM = 3.2
ESTIMATING_DENSITY_KG_M3 = KG_PER_M2_AT_10_MM / 0.010
THEORETICAL_YIELD_M3 = BAG_KG / ESTIMATING_DENSITY_KG_M3
WASTE_CELL = 'D576'
YIELD_BASIS = (f'Pyrocrete 60 bag estimates use theoretical consumption of {KG_PER_M2_AT_10_MM:g} kg/m² per 10 mm '
               f'and {BAG_KG} kg bags. Any project waste allowance is added before rounding. '
               'See the Pyrocrete 60 application manual, printed p. 37 (specification PDF p. 38).')
PERIODS = (15, 30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240)
TEMPERATURES = tuple(range(300, 751, 50))
METHODS = ('Section', 'Hp/A', 'ESA/M')
EXPOSURES = {
    'Re-entrant - 3 sides': 'R3',
    'Re-entrant - 4 sides': 'R4',
    'Hollow - 3 sides': 'H3',
    'Hollow - 4 sides': 'H4',
}
LEGACY_EXPOSURES = {
    'I/H or re-entrant beam - 3 sides, concrete slab': 'Re-entrant - 3 sides',
    'I/H or re-entrant beam - 4 sides': 'Re-entrant - 4 sides',
    'I/H or re-entrant column - 4 sides': 'Re-entrant - 4 sides',
    'RHS/SHS beam - 3 sides, concrete slab': 'Hollow - 3 sides',
    'RHS/SHS beam - 4 sides': 'Hollow - 4 sides',
    'RHS/SHS/CHS column - 4 sides': 'Hollow - 4 sides',
}
FACTOR_NOTE = 'The section factor is the heated steel profile perimeter divided by its cross-sectional area (Hp/A or A/V, m⁻¹) for the selected exposed faces.'
PREPARATION = 'The steel must be shot blasted and primed with treatment, application method and thickness comparable to the tested specimens.'


@dataclass(frozen=True)
class Correction:
    case: str
    temperature: int
    factor: int
    period: int
    table: int
    page: int
    printed_mm: float
    estimate_mm: float

    @property
    def coordinate(self) -> tuple[str, int, int, int]:
        return self.case, self.temperature, self.factor, self.period

    @property
    def caption(self) -> str:
        return f'Table {self.table} (p. {self.page})'

    @property
    def note(self) -> str:
        return f'User-corrected estimate {self.estimate_mm:.1f} mm. BRANZ printed {self.printed_mm:.1f} mm.'


USER_CORRECTIONS = (
    Correction('R4', 500, 225, 60, table=18, page=25, printed_mm=11.9, estimate_mm=19.9),
    Correction('H4', 500, 225, 60, table=38, page=45, printed_mm=14.6, estimate_mm=24.6),
    Correction('H4', 550, 95, 210, table=39, page=46, printed_mm=398.6, estimate_mm=39.6),
)
_CORRECTION_BY_COORDINATE = {correction.coordinate: correction for correction in USER_CORRECTIONS}


@dataclass(frozen=True)
class PyrocreteResult(SprayResult):
    correction: Correction | None = None
    calculator_note: str = ''


def is_product(value):
    return isinstance(value, str) and value.strip().upper() == PRODUCT


def canonical_exposure(value):
    if not isinstance(value, str):
        return value
    return LEGACY_EXPOSURES.get(value.removesuffix(' (web depth verified)'), value)


def is_user_corrected(result):
    return getattr(result, 'correction', None) is not None


def is_upper_factor(result):
    return result.status == UPPER_FACTOR_STATUS


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def material_basis(bag_kg, yield_m3):
    if bag_kg == BAG_KG and yield_m3 == THEORETICAL_YIELD_M3:
        return YIELD_BASIS
    if not number(yield_m3) or yield_m3 <= 0:
        return 'Pyrocrete 60 bag quantities require a positive yield in the material settings.'
    mass = f' ({bag_kg:g} kg/bag)' if number(bag_kg) and bag_kg > 0 else ''
    return (f'Pyrocrete 60 uses the project estimating yield of {yield_m3:g} m³/bag{mass}. '
            'Any project waste allowance is added before rounding.')


@dataclass(frozen=True)
class Assessment:
    digest: str
    source_sha256: str
    error: str
    tables: dict = field(default_factory=dict, compare=False, repr=False)
    conflicts: dict = field(default_factory=dict, compare=False, repr=False)


@lru_cache(maxsize=1)
def _verified(payload):
    digest = sha256(payload).hexdigest()
    if digest != DATASET_SHA256:
        return Assessment(digest, '', 'The assessment table file does not match the reviewed version.')
    raw = json.loads(payload)
    tables = {(table['case'], table['temperature']): table for table in raw['tables']}
    conflicts = {(c['case'], c['temperature'], c['factor'], c['period']): c['reason'] for c in raw['conflicts']}
    return Assessment(digest, raw['source']['sha256'], '', tables, conflicts)


def load_assessment():
    try:
        with (ROOT / 'data' / DATASET_FILENAME).open('rb') as stream:
            return _verified(stream.read(512 * 1024 + 1))
    except OSError:
        return Assessment('', '', 'The reviewed Pyrocrete 60 assessment file is unavailable.')


def scope_note(exposure, *, user_corrected=False):
    exposure = canonical_exposure(exposure)
    case = EXPOSURES.get(exposure)
    if not case:
        return 'Select the assessed steel family, beam or column, and exposed faces. ' + FACTOR_NOTE + ' ' + PREPARATION
    if case.startswith('R'):
        scope = ('The three-sided table covers beams beneath a concrete slab.' if case == 'R3'
                 else 'The four-sided table covers beams and columns.')
        scope += ' Maximum I/H web depth is 1.5 times the tested loaded-beam depth for beams and twice that depth for columns.'
    else:
        scope = ('The hollow-section table already includes the section-shape adjustment. ' if user_corrected
                 else 'The printed hollow-section thickness includes the correction. ')
        scope += 'The section shape must preserve the tested fixing method and physical performance of the protection.'
        scope += (' Three sides applies to RHS/SHS beams beneath a concrete slab.' if case == 'H3'
                  else ' Four sides applies to RHS/SHS beams and columns and to CHS columns.')
    return f'{exposure}. {scope} {PREPARATION} {FACTOR_NOTE}'


def lookup(assessment, factor, temperature, period, *, exposure):
    exposure = canonical_exposure(exposure)
    case = EXPOSURES.get(exposure)
    scope = scope_note(exposure)
    valid_factor = number(factor) and factor > 0
    details = {'source': REPORT_CAPTION, 'actual_factor': factor if valid_factor else '',
               'input_temperature': temperature if number(temperature) else ''}

    def hold(status, reason):
        return PyrocreteResult(status, f'{reason} {scope}', calculator_note=reason, **details)

    if assessment.error:
        return hold('ASSESSMENT DATA UNAVAILABLE', assessment.error)
    if not case:
        return hold('UNSUPPORTED MEMBER / EXPOSURE', 'The selected case has no designated Pyrocrete 60 table.')
    if not number(temperature) or temperature not in TEMPERATURES:
        return hold('UNAVAILABLE - DESIGN TEMPERATURE', 'Select an exact published design temperature.')
    table = assessment.tables[case, temperature]
    source = f'{REPORT_CAPTION}, Table {table["table"]}, p{table["page"]}'
    details.update(source=source, table=table['table'], page=table['page'], table_temperature=temperature)
    if not number(period) or period not in PERIODS:
        return hold('UNAVAILABLE - FIRE PERIOD', 'Select a published structural fire-resistance duration.')
    factors = table['factors']
    if not valid_factor:
        return hold('UNAVAILABLE - SECTION FACTOR', 'Select a steel section or enter a positive section factor.')
    if factor < factors[0] or factor > factors[-1]:
        return hold('UNAVAILABLE - FACTOR OUT OF RANGE',
                    f'Hp/A {factor} m⁻¹ is outside this table’s range of {factors[0]}–{factors[-1]} m⁻¹.')
    index = bisect_left(factors, factor)
    selected = factors[index]
    exact = selected == factor
    details['table_factor'] = selected
    details['source'] = f'{source} · {period:g} min FRL/FRR · structural fire resistance · {temperature:g} °C · {selected:g} m⁻¹'
    basis = '' if exact else f'Actual Hp/A {factor} m⁻¹ uses the next higher table factor of {selected} m⁻¹ for estimating.'
    if basis:
        details['source'] += ' · ' + basis
        scope = basis + ' ' + scope
    cell = table['values'][index][PERIODS.index(period)]
    if cell is None:
        return hold('UNAVAILABLE - BLANK REPORT CELL', 'The source prints no thickness for this combination.')
    coordinate = case, temperature, selected, period
    conflict = assessment.conflicts.get(coordinate)
    status = 'PUBLISHED - EXACT ASSESSMENT CELL'
    correction = _CORRECTION_BY_COORDINATE.get(coordinate)
    if correction:
        if (assessment.digest != DATASET_SHA256 or assessment.source_sha256 != REPORT_SHA256 or
                (table['table'], table['page'], cell) != (correction.table, correction.page, correction.printed_mm)
                or conflict != 'thickness_outside_assessed_limits'):
            return hold('UNAVAILABLE - CONFLICTING REPORT CELL', 'The source does not match the reviewed edition and printed cell.')
        cell, status = correction.estimate_mm, USER_CORRECTED_STATUS
        details['source'] += ' · ' + correction.note
        scope = ' '.join(filter(None, (basis, correction.note, scope_note(exposure, user_corrected=True))))
    elif conflict is not None and conflict != 'printed_reversal_by_factor':
        return hold('UNAVAILABLE - CONFLICTING REPORT CELL', 'The printed value conflicts with the assessment limits. Obtain clarification from the report issuer.')
    # Report §§3.4–3.7 use adjacent-factor behaviour to assess the regression.
    # The accepted printed results remain usable inside the application limits.
    low, high = (19.6, 53.5) if case.endswith('3') else (19.3, 51.0)
    if not low <= cell <= high:
        return hold('UNAVAILABLE - CONFLICTING REPORT CELL', 'The thickness falls outside the applicable coating limits. Obtain clarification from the report issuer.')
    calculator_note = '' if exact else f'Hp/A row {selected} m⁻¹.'
    if correction:
        calculator_note = f'Corrected to {cell:.1f} mm from {correction.printed_mm:.1f} mm.'
    return PyrocreteResult(status if exact else UPPER_FACTOR_STATUS,
                           scope + ' Bag estimates use the project yield and waste allowance from Pyrocrete 60 Settings.',
                           thickness=cell, exact=exact, correction=correction, calculator_note=calculator_note, **details)
