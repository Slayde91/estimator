"""One workbook for spray quantities, with independent product assessment routes."""
from dataclasses import dataclass
from functools import cached_property

from .excel_engine import WorkbookEngine


@dataclass(frozen=True)
class ThicknessResult:
    status: str
    note: str
    thickness: float | str = ''
    actual_factor: float | str = ''
    table_factor: float | str = ''
    source: str = ''
    exact: bool = False


@dataclass(frozen=True)
class SprayResult(ThicknessResult):
    page: int | str = ''
    table: int | str = ''
    input_temperature: float | str = ''
    table_temperature: float | str = ''


class SteelSprayEngine(WorkbookEngine):
    """Evaluate each row with its own assessment and the shared Excel quantity formulas."""

    def __init__(self, model, inputs=None, formula_overrides=None, *, assessment=None,
                 perlifoc_assessment=None, promat_assessment=None, pyrocrete_assessment=None):
        super().__init__(model, inputs, formula_overrides)
        from .monokote_hollow import MonokoteHollowProjection
        from .perlifoc_assessment import PerlifocProjection
        from .promat_spray_assessment import PromatProjection
        from .pyrocrete60_engine import PyrocreteProjection

        self.assessment = assessment
        self.perlifoc_assessment = perlifoc_assessment
        self.promat_assessment = promat_assessment
        self.pyrocrete_assessment = pyrocrete_assessment
        self.monokote = MonokoteHollowProjection(self, assessment) if assessment is not None else None
        self.perlifoc = PerlifocProjection(self, perlifoc_assessment) if perlifoc_assessment is not None else None
        self.promat = PromatProjection(self, promat_assessment) if promat_assessment is not None else None
        self.pyrocrete = PyrocreteProjection(self, pyrocrete_assessment) if pyrocrete_assessment is not None else None
        self.projections = tuple(p for p in (self.monokote, self.perlifoc, self.promat, self.pyrocrete) if p is not None)
        self.output_columns = frozenset().union(*(p.output_columns for p in self.projections))
        self._routes = {}
        self.has_pyrocrete_schedule = bool(self.pyrocrete and self.pyrocrete.has_pyrocrete_schedule)

    # Read an original formula while allowing any referenced cells to use their own assessment.
    source_cell = WorkbookEngine.cell

    @cached_property
    def shared_factor_rows(self):
        rows = {}
        cells = self.sheets['SECTIONS']['cells']
        for row in range(986, 1934):
            key = cells.get(f'A{row}', {}).get('value')
            if isinstance(key, str):
                rows.setdefault(key.casefold(), []).append(row)
        return rows

    def projection_for(self, row):
        if row not in self._routes:
            product = self.source_cell('ENGINE', row, 1)
            self._routes[row] = next((p for p in self.projections if p.matches(product, row)), None)
        return self._routes[row]

    def hollow_scope_active(self, row):
        return self.monokote is not None and self.projection_for(row) is self.monokote

    def perlifoc_scope_active(self, row):
        return self.perlifoc is not None and self.projection_for(row) is self.perlifoc

    def promat_scope_active(self, row):
        return self.promat is not None and self.projection_for(row) is self.promat

    def pyrocrete_scope_active(self, row):
        return self.pyrocrete is not None and self.projection_for(row) is self.pyrocrete

    def pyrocrete_result(self, row, period=None):
        if not self.pyrocrete_scope_active(row):
            return SprayResult('UNAVAILABLE - SELECT PRODUCT', 'Select PYROCRETE 60.')
        return self.pyrocrete.result(row, period)

    def cell(self, sheet, row, column):
        sheet = self.sheet_names.get(sheet.casefold(), sheet)
        projection = None
        if sheet == 'ENGINE' and 2 <= row <= 1002 and column in self.output_columns:
            projection = self.projection_for(row)
        elif sheet == 'CALCULATOR' and ((row == 23 and column == 8) or (28 <= row <= 30 and 2 <= column <= 13)):
            projection = self.projection_for(2)
        elif sheet == 'BAGS' and (row, column) == (6, 8):
            projection = self.pyrocrete
        if projection is not None:
            value = projection.cell(sheet, row, column)
            if value is not NotImplemented:
                return value
        return self.source_cell(sheet, row, column)
