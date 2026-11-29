"""Application boundary around the three immutable workbook calculation models."""

from copy import deepcopy
from functools import lru_cache
from hashlib import sha256
import json
import math
import re
from .calculation_work import EvaluationLock

from openpyxl.formula.translate import Translator

from .catalog import ROOT, ValidationError
from .excel_engine import WorkbookEngine, FormulaError, CellRange, coordinates, column_name, column_number, parse_formula, relative_formula, steel_criteria_matches
from .workbook_runtime import (DUCT_LOCATION_COLUMN, _application_catalog, list_application_catalogs,
                               application_editable_cells as editable_cells)
from .calculator_defaults import (default_calculator_inputs, yield_review,
                                  MONOKOTE_APPLICATION_BASIS_CELLS, MONOKOTE_APPLICATION_BASES)
from .ductwork_policy import canonical_ductwork_value, normalize_schedule_choices
from .assessment_references import (UNAVAILABLE_RESULT,
                                    schedule_report_references, schedule_result_available, steel_calculation_note)
from . import pyrocrete60


FYREWRAP_DIRECTION_NOTE = (
    'FyreWrap application FRLs preserve directional requirements: External exhaust means external '
    '120/120/-; Both adds internal 120/120/120. Stair pressurisation means external 120/120/60. '
    'Unresolved penetration wrap totals are withheld.'
)
FYREWRAP_SETTINGS_NOTE = (
    FYREWRAP_DIRECTION_NOTE + ' Exhaust local wrap follows the printed Tables 4–5; '
    'pressurisation penetrations need a matching detail, and the highest wall-size band needs review.'
)


# Source table headings outside the main schedules. See the per-page evidence
# in docs/CALCULATOR_PRESENTATION_MAPPING.md; these affect styling only.
_PRESENTATION_HEADERS = {
    'steel_vermiculite': {'CALCULATOR': [28], 'BAGS': [19],
                         'SETTINGS': [35, 54, 68, 86, 100, 123, 177, 196, 233, 259, 560, 572]},
    'steel_board': {'EXTRA BOARDS': [5], 'BOARD SUMMARY': [11], 'SETTINGS': [5]},
    'ductwork': {'SUMMARY': [8, 18, 30, 39],
                 'PRODUCT SETTINGS': [7, 36, 49, 74, 95, 116, 117, 123, 129, 136]},
}
_PRESENTATION_SECTIONS = {
    'steel_vermiculite': {'CALCULATOR': ['A5', 'H5', 'A26'], 'BAGS': ['A17'],
                         'SETTINGS': [f'A{row}' for row in (9, 17, 31, 64, 96, 173, 229, 270, 341, 356, 370, 559, 571)]},
    'steel_board': {'START': [f'A{row}' for row in (8, 15, 21, 25, 30, 34)]},
    'ductwork': {'SUMMARY': ['A17', 'A29', 'A38'],
                 'PRODUCT SETTINGS': ['A6', 'A48', 'A94', 'J94', 'J115', 'A153']},
}

# Presentation exclusions never remove cells from the calculation model or
# report data. In particular, SCHEDULE W still gates complete bag quantities.
_OMITTED_ROWS = {
    'steel_vermiculite': {
        'SETTINGS': [3, 4, 32, 33, 34, *range(46, 64), 65, 66, 67, *range(79, 96),
                     97, 98, 99, 174, 175, 176, 230, 231, 232,
                     *range(304, 308), *range(316, 320)],
        'SCHEDULE': [1, 2, 3, 8],
        'CALCULATOR': [3, *range(33, 42)],
    },
    'steel_board': {'START': [3, 5, 6, *range(34, 40)], 'CALCULATOR': [2, 5, 7]},
    'ductwork': {'CALCULATOR': [5, 6, 7, 9], 'PRODUCT SETTINGS': [3, 4, 71, 72, *range(153, 160)]},
}
_OMITTED_COLUMNS = {'steel_vermiculite': {'SCHEDULE': [22, 23, 24]},
                    'steel_board': {'EXTRA BOARDS': [14]},
                    'ductwork': {'CALCULATOR': [37, 38, 42, 43, 44]}}
# Duct AJ is followed by the still-calculated AN/AO volume and yield outputs.
# Column identities remain source coordinates; this order is browser-only.
_DISPLAY_COLUMN_ORDER = {'ductwork': {'CALCULATOR': [*range(1, 37), 40, 41, 37, 38, 39, 42, 43, 44]},
                         'steel_vermiculite': {'SCHEDULE': [26, 27, *range(1, 26)]}}
# User-facing register fields, including advanced inputs and material outputs.
# Worksheet flags, lookup keys, blank spacers and quantity helpers stay private.
# These coordinates do not change any formula, editable identity or saved map.
_REGISTER_COLUMNS = {
    'steel_vermiculite': [26, 27, *range(1, 26)],
    'steel_intumescent': [26, 27, *range(1, 26)],
    'steel_board': [*range(1, 7), 88, *range(7, 36)],
    'ductwork': [1, column_number(DUCT_LOCATION_COLUMN), *range(2, 5), 91, *range(5, 37), 40, 41, 37, 38, 39,
                 42, 43, 86, 87, 88],
}
_DISPLAY_TEXT = {
    'steel_vermiculite': {'BAGS': {'A1': 'MATERIAL QUANTITIES'},
                         'CALCULATOR': {'A1': 'QUICK CALCULATOR', 'L6': 'PUBLISHED VALUE'},
                         'SETTINGS': {**dict(zip(
                             ('A9', 'A17', 'A31', 'A64', 'A96', 'A173', 'A229', 'A270'),
                             ('GLOBAL SETTINGS', 'COMMON CALCULATION RULES', 'CAFCO 300',
                              'MANDOLITE CP2', 'FENDOLITE MII', 'PERLIFOC HP ECO+',
                              'MONOKOTE MK-6 HY', 'COMPLETE WORKBOOK OPERATING RULES'))),
                                      'A559': 'MONOKOTE Z106',
                                      'A255': 'MONOKOTE HOLLOW COVERAGE',
                                      'A256': 'MONOKOTE HOLLOW EXCLUSIONS',
                                      'D255': 'FAR4856 Issue 2 now governs fully exposed SHS, RHS and CHS columns for both MK-6 HY and Z106. Use the exact published temperature: 350, 400, 450, 500, 550, 600, 620, 650, 700 or 750 °C. Published decimal thicknesses are retained; the former named-section rounding rule is superseded.',
                                      'D256': 'Use the FAR4856 table for the exact fire period. The former named CHS 90-minute substitution is superseded for fully exposed columns. Unpublished cells and the unresolved 240 min / 650 °C / Hp/A 250 entry remain blocked.',
                                      'D261': '350–750 (discrete)',
                                      'E261': '30', 'F261': '365',
                                      'G261': '30, 60, 90, 120, 180, 240',
                                      'J261': 'FAR4856 Issue 2; Hp/A / converted',
                                      'L261': 'Columns only; check live result',
                                      'E260': 'Named only', 'F260': 'Named only',
                                      'L260': 'Named section at 620 °C; outside FAR4856 H4 scope',
                                      'E262': 'Named only', 'F262': 'Named only',
                                      'L262': 'Named section at 620 °C; no generic factor table',
                                      'D568': 'MK-6 HY technical coverage is shared, including FAR4856 Issue 2 for fully exposed hollow columns; see the MK-6 HY coverage table. Z106 bag quantities use its own settings.',
                                      'A356': 'IDEALISED HOLLOW GEOMETRY',
                                      'A370': 'FENDOLITE CASTELLATED SECTION',
                                      'A285': 'For Monokote MK-6 HY and Z106 fully exposed hollow columns (Hollow - 4 sides), FAR4856 Issue 2 governs thickness. Named members supply a retained section factor; Hp/A and ESA/M inputs use the same assessment tables. Other cases retain their named-member and factor-table rules.',
                                      'A289': 'Match the exposed sides, slab-contact face and engineer\'s critical temperature. Monokote Hollow - 4 sides covers fully exposed SHS, RHS and CHS columns only; missing assessment data and unresolved table entries block quantities. Three-sided Monokote hollow cases and channels against slabs keep their existing named-section rules. Promat sprays follow their current report limits; only CP2 includes the reviewed three-sided RHS/SHS route.'},
                         'SCHEDULE': {'Z9': 'Line', 'A4': 'TOTAL ENTERED SPRAY AREA (m²)',
                                      'G4': 'COATING VOLUME QUANTIFIED (m³)'}},
    'steel_board': {'START': {
                        'D9': 'Add schedule rows as needed, or import a schedule. Enter one member, or one group of identical members, per row. Enter the TOTAL lineal length for that row.',
                        'A28': 'Schedules support up to 1,000 rows. Every entered row is included in the calculations and purchasing totals, including rows outside the current view.'},
                    'CALCULATOR': {'A1': 'STRUCTURAL STEEL BOARD SCHEDULE'},
                    'BOARD SUMMARY': {'A1': 'BOARD SUMMARY'},
                    'EXTRA BOARDS': {'A1': 'EXTRA BOARDS'}},
    'ductwork': {'CALCULATOR': {
                    'A1': 'DUCT PROTECTION CALCULATOR',
                    'A3': 'For FyreWrap, Internal, External and Both use the exhaust application rules. Select pressurisation separately. Application FRLs retain the directional requirements shown above and in the reports. No waste is added.'},
                 'SUMMARY': {'A1': 'PRODUCT SUMMARY',
                             'A38': 'MAXILITE'},
                 'PRODUCT SETTINGS': {
                     'A22': 'Published CAFCO bag mass',
                     'A23': 'Historical theoretical coverage',
                     'A70': 'Published MK-6 HY bag mass',
                     'E20': 'RIR3.2, pp.16 and 18. Report installed density; the editable estimating density below is a separate bag-count assumption.',
                     'E21': 'Promat 2025 data sheet, p.4. Retained as a source reference; it no longer sets the uncalibrated yield.',
                     'E23': 'Promat data sheet, p.4, at 15 mm. Historical coverage reference; it no longer sets the uncalibrated yield.',
                     'E25': 'Calibrated uses the reference target. Uncalibrated uses editable CAFCO bag mass divided by estimating density.',
                     'E35': 'Choose the yield for all CAFCO rows. Report thickness and installed density do not change.',
                     'E66': 'Chart reference for the injection multiplier. Uncalibrated base yield uses editable bag mass and estimating density.',
                     'E69': 'Calibrated uses the reference target. Uncalibrated uses editable MK-6 bag mass divided by estimating density; injection still applies its selected multiplier.',
                     'E70': 'GCP data-sheet pack reference retained. Editable estimating mass below controls the Uncalibrated base yield.',
                     'E72': 'Published bag masses differ. Confirm the delivered bag and adjust estimating mass below; the calibrated bag count is unchanged.',
                     'B43': 'Calibrated uses the reference target. Uncalibrated uses editable bag mass and estimating density; both apply to CAFCO rows.',
                     'B89': 'Choose the base yield and injection separately. Calibrated keeps the reference target; uncalibrated uses editable bag mass and estimating density.',
                     'J94': 'FYREWRAP APPLICATION TABLE',
                     'J115': 'PENETRATION TAKEOFF',
                     'J95': 'Source application',
                     'J109': 'Schedule mapping: kitchen, diesel and other exhaust use Internal. Smoke, combined kitchen/smoke and stair relief use Both. External means exhaust external exposure, requiring 120/120/- in that direction. Pressurisation remains separate.',
                     'J112': 'Internal/External/Both exhaust uses calculate local wrap from Tables 4-5. Pressurisation penetrations require a matching detail; their wrap totals remain withheld. The highest wall-size band also requires review.',
                     'K137': 'Schedule choices are Internal, External, Both, Stair pressurisation and Other pressurisation. The full application FRL does not replace the actual directional requirements.',
                     'B145': 'Table 5 is referenced by the exhaust application footnote for local layers. Pressurisation/multilayer penetration guidance differs between the manual and assessment; those wrap totals require a matching detail. The highest wall-size band also remains unresolved.',
                     'B150': 'Internal/External/Both exhaust uses one continuous layer; External requires 120/120/- in that direction. Stair pressurisation uses two continuous layers and other pressurisation three. Local layers are separate from continuous-layer selection.'}},
}
# Browser-only spans and semantic corrections. Merged children are decorative
# blanks; source formulas, input identities and source merge records stay intact.
_DISPLAY_CELLS = {
    'steel_vermiculite': {
        'BAGS': {'H6': {'merge': 'H6:N10'},
                 **{f'A{row}': {'bold': True} for row in range(20, 27)}},
        'CALCULATOR': {'D10': {'control': 'select'},
                       'H6': {'align': 'left', 'suffix': ' mm', 'highlight': 'published-thickness'},
                       **{f'{column}{row}': {'align': 'center'} for row in range(28, 31) for column in 'ABCDEFGHI'}},
        'SCHEDULE': {**{f'C{row}': {'bold': False} for row in range(10, 1010)},
                     **{f'Y{row}': {'bold': False} for row in range(10, 1010)},
                     **{f'F{row}': {'control': 'select'} for row in range(10, 1010)}},
        'SETTINGS': {
            **{address: {'control': 'select'} for address in MONOKOTE_APPLICATION_BASIS_CELLS.values()},
            'D574': {'control_exact': True},
            **{f'A{row}': {'role': 'column_header'} for row in (48, 81, 113, 190, 246, 560)},
            **{f'D{row}': {'bold': False} for row in (42, 75, 107, 184, 240)},
            **{f'A{row}': {'bold': True} for row in (
                52, *range(55, 59), *range(87, 91), *range(117, 122), *range(124, 168),
                194, *range(197, 224), *range(250, 258), *range(260, 265))},
            **{f'D{row}': {'merge': f'D{row}:G{row}'} for row in (
                *range(346, 353), *range(358, 369), *range(372, 375))},
            'A371': {'merge': 'A371:G371', 'role': 'collapsed_spacer'},
        },
    },
    'steel_board': {'START': {'A1': {'role': 'compact_title'}},
                    'CALCULATOR': {**{f'{column}{row}': {'control': 'select'}
                                    for row in range(9, 1009) for column in 'CDHJ'},
                                  **{f'M{row}': {'bold': False} for row in range(9, 1009)}},
                    'EXTRA BOARDS': {f'{column}{row}': {'control': 'select'}
                                     for row in range(6, 46) for column in 'BC'},
                    'BOARD SUMMARY': {**{f'A{row}': {'bold': True} for row in range(12, 30)},
                                      **{f'{column}{row}': {'suffix': ' mm'}
                                         for row in range(12, 30) for column in 'BCD'},
                                      **{f'J{row}': {'suffix': ' m²'} for row in range(12, 30)}},
                    'SETTINGS': {**{f'A{row}': {'bold': True} for row in range(6, 35)},
                                 **{f'P{row}': {'bold': True} for row in range(6, 52)}}},
    'ductwork': {
        'CALCULATOR': {'A3': {'role': 'note'}, **{f'AM{row}': {'bold': False} for row in range(11, 1011)},
                       **{f'{column}{row}': {'control': 'select'}
                          for row in range(11, 1011) for column in 'CEI'},
                       **{f'H{row}': {'control': 'select', 'bold': False} for row in range(11, 1011)}},
        'SUMMARY': {'A1': {'role': 'compact_summary_title'},
                    'A17': {'merge': 'A17:L17'}, 'A29': {'merge': 'A29:L29'},
                    **{f'A{row}': {'bold': True} for row in (*range(9, 12), *range(19, 27), 31, 32)}},
        'PRODUCT SETTINGS': {
            'B35': {'control': 'select'},
            'B65': {'control': 'select'},
            'B73': {'control': 'select'},
            **{address: {'control_exact': True}
               for address in ('B96', 'B98', 'B99', 'B100', 'B111')},
            # First-column reference labels, excluding section headings, prose
            # and separator rows. These ranges follow the source tables.
            **{f'A{row}': {'bold': True} for row in (
                *range(8, 47), *range(50, 93), *range(96, 152), *range(161, 165))},
            **{f'J{row}': {'bold': True} for row in (*range(96, 114), *range(117, 150))},
            **{f'J{row}': {'bold': True, 'merge': f'J{row}:Q{row}'}
               for row in (105, 108, 111, 131, 136)},
        },
    },
}
# Short operating qualifications remain visible when the detailed source notes
# are moved out of the browser's settings panels.
_DUCT_SETTINGS_NOTES = {
    'A6': 'Use the assessed construction and fire direction. Duct steel, supports, barrier rating and fixings must match the report; estimating density changes bags, not the assessed installed density.',
    'A48': 'Check the assessed duct size, steel, supports, wall and floor details. Injection changes the selected yield; confirm the delivered bag mass for an uncalibrated estimate.',
    'A94': 'Use matching barrier, gap and fixing details. The listed wrap lengths apply to the printed width and height bands; unresolved pressurisation and largest wall details require review.',
    'J115': 'Counts cover standard four-sided details: wall board and angles on both faces; floor board and angles on both faces, with extra wrap above the floor only.',
}
_DUCT_SETTINGS_COLUMNS = {
    'A6': [1, 2, 3, 4], 'A48': [1, 2, 3, 4],
    'J94': [10, 13, 14, 15], 'J115': [10, 11, 12],
}
_DUCT_SETTINGS_ROW_LAYOUT: dict[str, dict[str, object]] = {
    # Browser order only. The cells keep their workbook addresses so formulas,
    # project files and exports continue to use the original references.
    'A6': {'header_row': 7, 'promote_rows': [35, 44, 45, 46, 161, 162, 25]},
    'A48': {'header_row': 49, 'promote_rows': [65, 73, 90, 91, 92, 163, 164, 68, 69]},
    'A94': {'move_after': [{'row': 100, 'rows': [111, 112]}]},
}

_SPRAY_SETTINGS_ROW_LAYOUT: dict[int, dict[str, object]] = {
    229: {'move_after': [{'row': 237, 'rows': [569]}]},
    559: {'move_after': [{'row': 564, 'rows': [570]}]},
    571: {'responsive_form': True},
}

# Sections are browser panels, not alternate calculation/input scopes. Their
# rectangles follow the original merged cells, including side-by-side tables.
_SETTINGS_SECTIONS: dict[tuple[str, str], list[dict[str, object]]] = {
    ('steel_vermiculite', 'SETTINGS'): [
        {'id': f'A{first}', 'title_address': f'A{first}',
         'ranges': [f'A{first}:N{last}', *({229: ['A569:N569'], 559: ['A570:N570']}.get(first, []))],
         **_SPRAY_SETTINGS_ROW_LAYOUT.get(first, {})}
        for first, last in ((9, 16), (17, 30), (31, 63), (64, 95), (96, 172),
                            (173, 228), (229, 269), (270, 340), (341, 355), (356, 369),
                            (370, 374), (559, 568), (571, 578))
    ],
    ('ductwork', 'PRODUCT SETTINGS'): [
        {'id': address, 'title_address': address, 'ranges': ranges,
         'note': _DUCT_SETTINGS_NOTES.get(address, ''),
         'display_columns': _DUCT_SETTINGS_COLUMNS.get(address, []),
         **_DUCT_SETTINGS_ROW_LAYOUT.get(address, {})}
        for address, ranges in (('A6', ['A6:H46', 'A161:H162']),
                                ('A48', ['A48:H92', 'A163:H164']),
                                ('A94', ['A94:H151']), ('J94', ['J94:Q113']),
                                ('J115', ['J115:Q149']))
    ],
    ('steel_board', 'SETTINGS'): [
        {'id': f'table-{index}', 'label': label, 'ranges': [region]}
        for index, (label, region) in enumerate((('GENERAL SETTINGS', 'A5:C34'),
                                               ('FIRE PERIODS AND TEMPERATURES', 'G5:N10'),
                                               ('DIAGNOSTIC MESSAGES', 'P5:Q51')))
    ],
}
# Browser tabs can project parts of one source worksheet. Source page names and
# input keys remain unchanged for validation, calculation, persistence and export.
_DISPLAY_PAGES = {
    'steel_vermiculite': [
        {'id': 'START', 'label': 'START', 'sheet': 'SETTINGS', 'section_ids': ['A270'],
         'section_mode': 'content', 'include_common': False,
         'intro_address': 'A7', 'intro_after_address': 'A270'},
        {'id': 'CALCULATOR', 'label': 'CALCULATOR', 'sheet': 'CALCULATOR'},
        {'id': 'SCHEDULE', 'label': 'SCHEDULE', 'sheet': 'SCHEDULE'},
        {'id': 'BAGS', 'label': 'SUMMARY', 'sheet': 'BAGS'},
        {'id': 'SETTINGS', 'label': 'SETTINGS', 'sheet': 'SETTINGS',
         'section_ids': ['A9', 'A17', 'A31', 'A64', 'A96', 'A173', 'A229', 'A559', 'A571'], 'include_common': True,
         'hidden_common_addresses': ['A7']},
        {'id': 'FACTOR CALCS', 'label': 'FACTOR CALCS', 'sheet': 'SETTINGS',
         'section_ids': ['A341', 'A356', 'A370'], 'include_common': False},
    ],
}
# SUMMARY has independent tables sharing source column letters. Their browser
# columns must be scoped to each table so hiding prose cannot hide quantities
# in a different table. Widths are presentation pixels, not business constants.
_PRESENTATION_TABLES = {
    'steel_vermiculite': {
        'CALCULATOR': [
            {'first_row': 5, 'last_row': 24, 'columns': list(range(1, 7)),
             'column_widths': [1, 1, 1, 1, 1, 1], 'width_mode': 'fit',
             'table_kind': 'form', 'title_address': 'A5', 'label': '01 INPUTS'},
            {'first_row': 5, 'last_row': 24, 'columns': list(range(8, 15)),
             'column_widths': [1, 1, 1, 1, 1, 1, 1], 'width_mode': 'fit',
             'table_kind': 'form', 'title_address': 'H5', 'label': '02 THICKNESS & QUANTITIES',
             'row_layouts': {'6': [{'address': 'L6', 'span': 3}, {'address': 'H6', 'span': 4}]}},
            {'first_row': 26, 'last_row': 30, 'columns': [1, 3, 5, 6, 7, 8, 9],
             'column_widths': [190, *([115] * 6)], 'table_kind': 'comparison',
             'title_address': 'A26', 'header_row': 28, 'label': '03 ALL PUBLISHED PERIODS FOR THIS INPUT'},
        ],
        'BAGS': [
            {'first_row': 1, 'last_row': 15, 'columns': [*range(1, 7), *range(8, 15)],
             'column_widths': [1] * 13,
             'width_mode': 'fit', 'table_kind': 'form', 'label': 'Manual material quantity',
             'title_address': 'A1', 'subtitle_address': 'A3'},
            {'first_row': 17, 'last_row': 25, 'columns': list(range(1, 10)),
             'column_widths': [19, 7, 9, 10, 8, 7, 11, 9, 20], 'width_mode': 'fit',
             'table_kind': 'order', 'title_address': 'A17', 'header_row': 19, 'label': 'PRODUCT ORDER SUMMARY'},
        ],
    },
    'steel_board': {'BOARD SUMMARY': [
        # Keep the overview totals at A6/E6/I6; hide intermediate quantities
        # and source identifiers only in the stock purchasing table.
        {'first_row': 11, 'last_row': 29, 'columns': [1, 2, 3, 4, 9, 10],
         'column_widths': [240, 150, 150, 150, 150, 150], 'label': 'Board purchasing totals'},
    ], 'SETTINGS': [
        {'first_row': 5, 'last_row': 34, 'columns': [1, 2, 3],
         'column_widths': [460, 180, 140], 'label': 'GENERAL SETTINGS'},
        {'first_row': 5, 'last_row': 10, 'columns': list(range(7, 15)),
         'column_widths': [140] * 8, 'label': 'FIRE PERIODS AND TEMPERATURES'},
        {'first_row': 5, 'last_row': 51, 'columns': [16, 17],
         'column_widths': [360, 620], 'label': 'DIAGNOSTIC MESSAGES'},
    ]},
    'ductwork': {'PRODUCT SETTINGS': [
        {'first_row': 94, 'last_row': 151, 'columns': list(range(1, 9)),
         'column_widths': [25, 14, 10, 10, 10, 10, 10, 11], 'width_mode': 'fit',
         'table_kind': 'form', 'title_address': 'A94', 'label': 'FYREWRAP'},
        {'first_row': 94, 'last_row': 113, 'columns': list(range(10, 18)),
         'column_widths': [196, 280, 133, 112, 161, 161, 84, 273],
         'table_kind': 'comparison', 'title_address': 'J94', 'header_row': 95,
         'label': 'FYREWRAP APPLICATION TABLE', 'note': FYREWRAP_SETTINGS_NOTE},
        {'first_row': 115, 'last_row': 149, 'columns': list(range(10, 18)),
         'column_widths': [30, 18, 12, 8, 8, 8, 8, 8], 'width_mode': 'fit',
         'table_kind': 'comparison', 'title_address': 'J115', 'header_row': 116,
         'label': 'PENETRATION TAKEOFF'},
    ], 'SUMMARY': [
        {'first_row': 8, 'last_row': 11, 'columns': list(range(1, 11)),
         'column_widths': [200, *([125] * 9)], 'label': 'Product totals'},
        {'first_row': 18, 'last_row': 26, 'columns': list(range(1, 7)),
         'column_widths': [200, 160, 160, 125, 200, 360], 'label': 'Penetration angle totals'},
        {'first_row': 30, 'last_row': 32, 'columns': [1, 2, 3],
         'column_widths': [200, 125, 180], 'label': 'Working yields'},
        {'first_row': 39, 'last_row': 41, 'columns': list(range(1, 8)),
         'column_widths': [200, *([125] * 6)], 'label': 'Maxilite cutting totals'},
    ]},
}
# Technical Basis is retained in source cells and worksheet responses, but is
# deliberately absent from the browser's panels and section chooser. These
# spans contain source interpretation, historical references and duplicate
# explanatory material; no editable or formula-fed values belong here.
_DUCT_TECHNICAL_BASIS = [
    {'section_id': 'A6', 'ranges': ['E7:H46', 'E161:H162', 'A21:H24', 'A33:H34', 'A36:H43']},
    {'section_id': 'A48', 'ranges': ['E49:H92', 'E163:H164', 'A70:H72', 'A83:H89']},
    {'section_id': 'A94', 'ranges': ['A123:H127', 'A142:H144', 'A146:H149']},
    {'section_id': 'J94', 'ranges': ['K95:L104', 'P95:Q104', 'J106:Q113']},
    {'section_id': 'J115', 'ranges': ['M116:Q125', 'J126:Q130', 'J132:Q149']},
]
_OMITTED_RANGES = {'steel_vermiculite': {'CALCULATOR': ['J28:N30', 'B28:B30', 'D28:D30', 'H23:N24']},
                   'ductwork': {'PRODUCT SETTINGS': ['J6:Q21', *(region for area in _DUCT_TECHNICAL_BASIS
                                                                   for region in area['ranges'])]},
                   'steel_board': {'SETTINGS': ['D5:D34', 'G12:N13'],
                                   'CALCULATOR': ['Y1:AI1', 'A6:L6']}}
_READ_ONLY_REFERENCES = frozenset({'D42', 'D75', 'D107', 'D184', 'D240'})
# Exact reviewed reference notes shipped before the 25 Sep 2026 startup-profile
# change (main b1bf9f1). Portable projects may retain them, but cannot use an
# arbitrary file-supplied note as its own allowlist.
_PREVIOUS_REVIEWED_REFERENCES = {
    'D42': '7cf1212b05b4a8e3dbc506b30e1b70c9e34fdf0566b53c7a5026879cda1cf1f3',
    'D75': 'c34f3a886eac776faf159b65a08e44b01d718f9a79c71a98c0275fce3e53a28c',
    'D107': '88e7dc5689246be90743e439ce085b920dc174ef90868b77d64be33fe0992835',
    'D184': '8cf610508f7bb0ba7fa205dd50f773410a79ed12a4f4fec9026ce3cbc16fb276',
    'D240': 'ad0f6efdd12eec484a81b6381f986a885597a178d380b80a5139fbb00b4e00ec',
}

_PRESENTATION_HEADERS['steel_intumescent'] = {'SUMMARY': [6, 21, 36]}
_PRESENTATION_SECTIONS['steel_intumescent'] = {'START': ['A4', 'A7', 'A10', 'A13']}
_DISPLAY_COLUMN_ORDER['steel_intumescent'] = {'SCHEDULE': [26, 27, *range(1, 26)]}
_OMITTED_ROWS['steel_intumescent'] = {'SCHEDULE': [1, 2, 3, 4, 5, 8]}
_OMITTED_COLUMNS['steel_intumescent'] = {'SCHEDULE': [22, 23, 24]}
_DISPLAY_CELLS['steel_intumescent'] = {
    'SCHEDULE': {f'Y{row}': {'bold': False} for row in range(10, 1010)}}
_PRESENTATION_TABLES['steel_intumescent'] = {'SETTINGS': [
    {'first_row': first, 'last_row': last, 'columns': [1, value_column],
     'column_widths': [70, 30], 'width_mode': 'fit', 'table_kind': 'form',
     'header_row': None, 'label': label}
    for first, last, value_column, label in (
        (4, 30, 4, 'Nullifire SC902 settings'),
        (34, 57, 6, 'FIRETEX FX5090 settings'),
        (64, 93, 8, 'FIRETEX FX6010 settings'))]}

_REQUIRED_SCHEDULE_COLUMNS = {
    'steel_vermiculite': frozenset(('E', 'C', 'D', 'B', 'H', 'I', 'J')),
    'steel_intumescent': frozenset(('E', 'C', 'D', 'B', 'H', 'I', 'J')),
    'steel_board': frozenset(('C', 'F', 'CJ', 'G', 'H', 'I', 'J')),
    'ductwork': frozenset(('CM',)),
}


def _schedule_definition(model):
    schedule = deepcopy(model['schedule'])
    required = _REQUIRED_SCHEDULE_COLUMNS.get(model['id'], ())
    for field in schedule['columns']:
        field['required'] = field['column'] in required
        if model['id'] in {'steel_vermiculite', 'steel_intumescent'} and field['column'] in {'I', 'J'}:
            field['required_unless_area_override'] = True
    schedule['requirements_note'] = (
        'Fields marked * are required. A valid area override replaces quantity and member length.'
        if model['id'] in {'steel_vermiculite', 'steel_intumescent'} else 'Fields marked * are required.')
    if model['id'] == 'ductwork':
        schedule['quantity_help'] = 'Quantity repeats the complete duct run, including its length, wall penetrations and floor penetrations. Enter penetration counts for one run; overlaps are calculated for each run.'
    elif model['id'] == 'steel_board':
        schedule['quantity_help'] = 'Quantity multiplies the lineal metres for this row. Existing saved rows without Quantity retain one; enter Quantity when editing a member.'
    return schedule


def _missing_schedule_fields(model, inputs):
    schedule = model['schedule']
    values = inputs.get(schedule['sheet'], {})
    rows = {coordinates(address)[0] for address, value in values.items() if value not in (None, '')}
    required = _REQUIRED_SCHEDULE_COLUMNS.get(model['id'], ())
    fields = {field['column']: field['label'] for field in schedule['columns']}
    missing = {}
    for row in rows:
        if not schedule['first_row'] <= row <= schedule['last_row']:
            continue
        area = values.get(f'L{row}') if model['id'] in {'steel_vermiculite', 'steel_intumescent'} else None
        area_valid = type(area) in (int, float) and math.isfinite(area) and area > 0
        named_pyrocrete = (model['id'] == 'steel_vermiculite' and pyrocrete60.is_product(values.get(f'B{row}'))
                           and values.get(f'F{row}'))
        columns = [column for column in required
                   if not (area_valid and column in {'I', 'J'})
                   and not (named_pyrocrete and column == 'E')
                   and not (column == schedule.get('quantity_column') and f'{column}{row}' not in values)
                   and values.get(f'{column}{row}') in (None, '')]
        if columns:
            missing[row] = [fields[column] for column in fields if column in columns]
    return missing


@lru_cache(maxsize=4)
def source_model(calculator_id):
    # Caller-owned model is private to this module and never mutated or exposed.
    return _application_catalog(calculator_id)


@lru_cache(maxsize=4)
def approved_formula_overrides(calculator_id):
    if calculator_id == 'steel_vermiculite':
        from .monokote_pfc import application_formula_overrides
        return application_formula_overrides(source_model(calculator_id))
    if calculator_id == 'steel_board':
        from .schedule_quantity import application_formula_overrides
        return application_formula_overrides(source_model(calculator_id))
    if calculator_id != 'ductwork':
        return {}
    model = source_model(calculator_id)
    sheet = next(sheet for sheet in model['sheets'] if sheet['name'] == 'CALCULATOR')
    master = '=' + sheet['cells']['AL11']['formula']
    # Explicit user-approved exception: translated references, unchanged fixed
    # wording. Original formulas stay intact in the imported source package.
    from .ductwork_rules import application_formula_overrides
    overrides = application_formula_overrides(model)
    translator = Translator(master, origin='AL11')
    overrides['CALCULATOR'].update({
        f'AL{row}': translator.translate_formula(f'AL{row}').lstrip('=')
        for row in range(12, model['schedule']['last_row'] + 1)})
    from .schedule_quantity import application_formula_overrides as quantity_overrides
    from .monokote_duct_assessment import application_formula_overrides as monokote_duct_overrides
    return monokote_duct_overrides(model, quantity_overrides(model, overrides))


def calculator_list():
    return {'calculators': list_application_catalogs()}


def _bounds(reference):
    parts = reference.split(':')
    return (*coordinates(parts[0]), *coordinates(parts[-1]))


def _contains(reference, row, column):
    r1, c1, r2, c2 = _bounds(reference)
    return r1 <= row <= r2 and c1 <= column <= c2


def _validation(sheet, address):
    row, column = coordinates(address)
    for validation in sheet.get('validations', []):
        if any(_contains(reference, row, column) for reference in validation.get('sqref', '').split()):
            return validation
    return None


@lru_cache(maxsize=4)
def _field_maps(calculator_id):
    model = source_model(calculator_id)
    return {(sheet, field['cell']): field for sheet, fields in model.get('fields', {}).items() for field in fields}


def input_field(calculator_id, sheet, address):
    model = source_model(calculator_id)
    found = _field_maps(calculator_id).get((sheet['name'], address))
    if found:
        if calculator_id == 'steel_vermiculite' and sheet['name'] == 'SETTINGS' and address in _READ_ONLY_REFERENCES:
            return {**found, 'multiline': True, 'read_only': True}
        return found
    row, column = coordinates(address)
    schedule = model['schedule']
    if sheet['name'] == schedule['sheet'] and schedule['first_row'] <= row <= schedule['last_row']:
        found = next((field for field in schedule['columns'] if column_number(field['column']) == column), None)
        if found:
            return found
    validation = _validation(sheet, address)
    cell = sheet['cells'].get(address, {})
    value = cell.get('value')
    kind = 'select' if validation and validation.get('type') == 'list' else 'number' if validation and validation.get('type') in ('decimal', 'whole') or isinstance(value, (int, float)) else 'text'
    header_row = 5 if sheet['name'] == 'EXTRA BOARDS' else 1
    label = sheet['cells'].get(column_name(column) + str(header_row), {}).get('value')
    return {'type': kind, 'label': label or 'Input', 'validation': validation}


def normalize_calculator_inputs(calculator_id, inputs=None):
    model = source_model(calculator_id)
    if inputs is None:
        inputs = {}
    if not isinstance(inputs, dict) or len(inputs) > len(model['sheets']):
        raise ValidationError('Calculator inputs must contain worksheet input values.')
    sheets = {sheet['name']: sheet for sheet in model['sheets']}
    normalized = {}
    for name, cells in inputs.items():
        if name not in sheets or not isinstance(cells, dict):
            raise ValidationError('Choose an available input worksheet.')
        allowed = editable_cells(calculator_id, name)
        if set(cells) - allowed:
            raise ValidationError('Only the workbook input and setting fields can be changed; calculated values and reference databases are read-only.')
        normalized[name] = {}
        for address, value in cells.items():
            if (calculator_id == 'steel_vermiculite' and name == 'SETTINGS'
                    and address in MONOKOTE_APPLICATION_BASIS_CELLS.values()):
                if not isinstance(value, str) or value not in MONOKOTE_APPLICATION_BASES:
                    raise ValidationError('Spray application basis: choose Injected or Uninjected.')
                normalized[name][address] = value
                continue
            # Clearing an input is an actual Excel blank, not a text formula "".
            if value is None or value == '':
                normalized[name][address] = None
                continue
            field = input_field(calculator_id, sheets[name], address)
            if isinstance(value, bool) or not isinstance(value, (str, int, float)):
                raise ValidationError(f"{field['label']}: enter text or a finite number.")
            if isinstance(value, (int, float)) and (abs(value) > 1e100 or not math.isfinite(value)):
                raise ValidationError(f"{field['label']}: enter a finite number within the supported range.")
            permitted_controls = '\r\n' if field.get('multiline') else ''
            if isinstance(value, str) and (len(value) > 2000 or any(ord(character) < 32 and character not in permitted_controls for character in value)):
                raise ValidationError(f"{field['label']}: text must be at most 2,000 characters without control characters.")
            if field['type'] == 'number' and not isinstance(value, (int, float)):
                raise ValidationError(f"{field['label']}: enter a number or leave the input blank.")
            if field.get('quantity'):
                from .schedule_quantity import validate_quantity
                validate_quantity(value)
            if calculator_id == 'ductwork' and name == model['schedule']['sheet']:
                value = canonical_ductwork_value(address.rstrip('0123456789'), value)
            normalized[name][address] = value
        if calculator_id == 'ductwork' and name == 'PRODUCT SETTINGS':
            wrap = normalized[name]
            for address in ('B96', 'B98'):
                if address in wrap and (not isinstance(wrap[address], (int, float)) or wrap[address] <= 0):
                    raise ValidationError(f"{input_field(calculator_id, sheets[name], address)['label']}: enter a positive number.")
            for address in ('B99', 'B111'):
                if address in wrap and (
                        not isinstance(wrap[address], (int, float)) or wrap[address] < 0):
                    raise ValidationError(f"{input_field(calculator_id, sheets[name], address)['label']}: enter zero or more.")
            defaults = sheets[name]['cells']
            overlap = wrap.get('B99', defaults['B99']['value'])
            width = wrap.get('B97', defaults['B97']['value'])
            length = wrap.get('B98', defaults['B98']['value'])
            if all(isinstance(item, (int, float)) for item in (overlap, width, length)) and overlap >= min(width, length):
                raise ValidationError('Required wrap overlap must be shorter than the selected roll width and length.')
    return normalize_schedule_choices(normalized, model) if calculator_id == 'ductwork' else normalized


def validate_calculator_edits(calculator_id, inputs, saved_inputs):
    """Enforce read-only references at user-facing calculation/save boundaries.

    The source evaluator must still reproduce historical saved inputs. Accept
    their exact references and the two known baselines (source and reviewed)
    so loading and resetting a calculator need no data migration.
    """
    normalized = normalize_calculator_inputs(calculator_id, inputs)
    if calculator_id != 'steel_vermiculite':
        return normalized
    source = next(sheet for sheet in source_model(calculator_id)['sheets'] if sheet['name'] == 'SETTINGS')['cells']
    defaults = default_calculator_inputs(calculator_id)['SETTINGS']
    saved = saved_inputs.get('SETTINGS', {})
    for address in _READ_ONLY_REFERENCES & normalized.get('SETTINGS', {}).keys():
        original = source.get(address, {}).get('value')
        allowed = (original, defaults[address], saved.get(address, original))
        value = normalized['SETTINGS'][address]
        reviewed = isinstance(value, str) and sha256(value.encode('utf-8')).hexdigest() == _PREVIOUS_REVIEWED_REFERENCES[address]
        if value not in allowed and not reviewed:
            raise ValidationError('Material basis/reference is read-only. Retain the saved reference or reset to the product defaults.')
    return normalized


def calculator_engine(calculator_id, normalized_inputs, *, assessment=None, perlifoc_assessment=None,
                      firetex_assessments=None, promat_assessment=None, pyrocrete_assessment=None):
    """One application evaluation path for the UI, PDF and XLSX projection."""
    model = source_model(calculator_id)
    overrides = approved_formula_overrides(calculator_id)
    from .schedule_quantity import quantity_engine_inputs
    engine_inputs = quantity_engine_inputs(model, normalized_inputs)
    missing = _missing_schedule_fields(model, normalized_inputs)
    new_board_missing = ({row: labels for row, labels in missing.items()
                          if f"{model['schedule']['quantity_column']}{row}" in normalized_inputs.get(model['schedule']['sheet'], {})}
                         if calculator_id == 'steel_board' else {})
    if new_board_missing:
        overrides = {**overrides, 'CALCULATOR': {**overrides.get('CALCULATOR', {})}}
        for row, labels in new_board_missing.items():
            review = 'Review required: ' + ', '.join(labels)
            for column in ('BR', 'AI'):
                overrides['CALCULATOR'][f'{column}{row}'] = '"' + review.replace('"', '""') + '"'
            overrides['CALCULATOR'][f'AR{row}'] = '"REVIEW REQUIRED"'
    if calculator_id == 'steel_intumescent':
        from .intumescent import IntumescentEngine
        from .sc902_assessment import load_assessment
        from .firetex_assessment import load_assessments
        engine = IntumescentEngine(model, normalized_inputs, overrides,
                                   assessment=load_assessment() if assessment is None else assessment,
                                   firetex_assessments=load_assessments() if firetex_assessments is None else firetex_assessments)
        engine.required_missing_by_row = {}
        engine.all_required_missing_by_row = missing
        return engine
    if calculator_id == 'steel_vermiculite':
        from .monokote_hollow import load_assessment
        from .perlifoc_assessment import load_assessment as load_perlifoc_assessment
        from .promat_spray_assessment import load_assessment as load_promat_assessment
        from .pyrocrete60 import load_assessment as load_pyrocrete_assessment
        from .steel_spray_engine import SteelSprayEngine
        engine = SteelSprayEngine(model, normalized_inputs, overrides,
                               assessment=load_assessment() if assessment is None else assessment,
                               perlifoc_assessment=load_perlifoc_assessment() if perlifoc_assessment is None else perlifoc_assessment,
                               promat_assessment=load_promat_assessment() if promat_assessment is None else promat_assessment,
                               pyrocrete_assessment=load_pyrocrete_assessment() if pyrocrete_assessment is None else pyrocrete_assessment)
    elif calculator_id == 'steel_board':
        from .promat_board_assessment import PromatBoardEngine
        engine = PromatBoardEngine(model, engine_inputs, overrides)
    else:
        engine = WorkbookEngine(model, engine_inputs, overrides)
    if calculator_id in ('steel_vermiculite', 'steel_board'):
        engine.criteria_matcher = steel_criteria_matches
    engine.required_missing_by_row = new_board_missing
    engine.all_required_missing_by_row = missing
    return engine


@lru_cache(maxsize=6)
def _session(calculator_id, serialized_inputs, assessment=None, perlifoc_assessment=None, firetex_assessments=None,
             promat_assessment=None, pyrocrete_assessment=None):
    return calculator_engine(calculator_id, json.loads(serialized_inputs), assessment=assessment,
                             perlifoc_assessment=perlifoc_assessment,
                             firetex_assessments=firetex_assessments,
                             promat_assessment=promat_assessment, pyrocrete_assessment=pyrocrete_assessment), EvaluationLock()


def calculator_session(calculator_id, inputs):
    normalized = normalize_calculator_inputs(calculator_id, inputs)
    assessment = perlifoc_assessment = firetex_assessments = promat_assessment = pyrocrete_assessment = None
    if calculator_id == 'steel_intumescent':
        from .sc902_assessment import load_assessment
        from .firetex_assessment import load_assessments
        assessment = load_assessment()
        firetex_assessments = load_assessments()
    if calculator_id == 'steel_vermiculite':
        from .monokote_hollow import load_assessment
        assessment = load_assessment()
        from .perlifoc_assessment import load_assessment as load_perlifoc_assessment
        perlifoc_assessment = load_perlifoc_assessment()
        from .promat_spray_assessment import load_assessment as load_promat_assessment
        promat_assessment = load_promat_assessment()
        from .pyrocrete60 import load_assessment as load_pyrocrete_assessment
        pyrocrete_assessment = load_pyrocrete_assessment()
    engine, lock = _session(calculator_id, json.dumps(normalized, sort_keys=True, ensure_ascii=False, allow_nan=False),
                             assessment, perlifoc_assessment, firetex_assessments, promat_assessment, pyrocrete_assessment)
    return normalized, engine, lock


def validation_options(engine, sheet, address, validation, cache=None):
    if not validation or validation.get('type') != 'list':
        return []
    formula = validation.get('formula1', '').lstrip('=')
    if formula.startswith('"') and formula.endswith('"'):
        items = formula[1:-1].replace('""', '"').split(',')
        return [float(value) if re.fullmatch(r'[+-]?\d+(?:\.\d+)?', value) else value for value in items]
    first = validation['sqref'].split()[0].split(':')[0].replace('$', '')
    translated = Translator('=' + formula, origin=first).translate_formula(address).lstrip('=')
    key = (sheet, translated)
    if engine.model['id'] == 'steel_vermiculite' and formula.casefold() in ('caselist', 'methodlist', 'templist', 'periodlist'):
        from . import pyrocrete60
        product = (engine.value('CALCULATOR', 'D6') if sheet == 'CALCULATOR'
                   else engine.value('SCHEDULE', f'B{coordinates(address)[0]}'))
        if pyrocrete60.is_product(product):
            return list({'caselist': pyrocrete60.EXPOSURES, 'methodlist': pyrocrete60.METHODS,
                         'templist': pyrocrete60.TEMPERATURES, 'periodlist': pyrocrete60.PERIODS}[formula.casefold()])
    if engine.model['id'] == 'steel_vermiculite' and formula.casefold() in ('templist', 'periodlist'):
        row = coordinates(address)[0]
        product = str(engine.value('CALCULATOR', 'D6') if sheet == 'CALCULATOR'
                      else engine.value('SCHEDULE', f'B{row}') or '').strip().upper()
        if product in {'CAFCO 300', 'MANDOLITE CP2', 'FENDOLITE MII'}:
            from .promat_spray_assessment import temperature_options, period_options
            temperature = (engine.value('CALCULATOR', 'D8') if sheet == 'CALCULATOR'
                           else engine.value('SCHEDULE', f'D{row}'))
            key += (product, temperature)
            if cache is not None and key in cache:
                return cache[key]
            choices = list(temperature_options(product) if formula.casefold() == 'templist'
                           else period_options(product, temperature))
            if cache is not None:
                cache[key] = choices
            return choices
    if formula.casefold() == 'periodlist' and engine.model['id'] == 'steel_vermiculite':
        product = engine.value('CALCULATOR', 'D6') if sheet == 'CALCULATOR' else engine.value('SCHEDULE', 'B' + str(coordinates(address)[0]))
        key += (str(product).casefold() == 'perlifoc hp eco+',)
    if cache is not None and key in cache:
        return cache[key]
    row, column = coordinates(address)
    result = engine.evaluate(parse_formula(relative_formula(translated, row, column)), sheet, row, column)
    items = list(result.values()) if isinstance(result, CellRange) else [result]
    unique = []
    for value in items:
        if value not in (None, '') and value not in unique:
            unique.append(value)
    if len(key) == 3 and not key[2]:
        unique = [value for value in unique if value != 360]
    if cache is not None:
        cache[key] = unique
    return unique


def _sheet_metadata(model, sheet):
    r1, c1, r2, c2 = _bounds(sheet['page_range'])
    widths, hidden = {}, set()
    for item in sheet['columns']:
        for column in range(int(item['min']), min(int(item['max']), c2) + 1):
            widths[column] = float(item.get('width', 12))
            if item.get('hidden') in ('1', True) or widths[column] <= 0:
                hidden.add(column)
            else:
                hidden.discard(column)
    schedule = model['schedule']
    labels = [{'column': column_number(field['column']), 'label': field['label'],
               'required': field['column'] in _REQUIRED_SCHEDULE_COLUMNS.get(model['id'], ())}
              for field in schedule['columns']] if sheet['name'] == schedule['sheet'] else []
    page = (model['id'], sheet['name'])
    settings_sections = deepcopy(_SETTINGS_SECTIONS.get(page, []))
    if page == ('steel_intumescent', 'SETTINGS'):
        from .intumescent import SETTINGS_BLOCKS
        settings_sections = deepcopy(list(SETTINGS_BLOCKS))
    for section in settings_sections:
        address = section.get('title_address')
        if address:
            section['label'] = _DISPLAY_TEXT.get(model['id'], {}).get(sheet['name'], {}).get(
                address, sheet['cells'][address].get('value', ''))
    display_text = dict(_DISPLAY_TEXT.get(model['id'], {}).get(sheet['name'], {}))
    if page == ('ductwork', 'PRODUCT SETTINGS'):
        from .monokote_duct_assessment import SETTINGS_DISPLAY_TEXT
        display_text.update(SETTINGS_DISPLAY_TEXT)
    return {'name': sheet['name'], 'max_row': r2, 'max_column': c2,
            **({'register_columns': list(_REGISTER_COLUMNS[model['id']])}
               if sheet['name'] == schedule['sheet'] else {}),
            **({'application_display_columns': list(sheet['application_display_columns'])}
               if 'application_display_columns' in sheet else {}),
            'navigation_mode': 'select' if settings_sections else 'hidden' if page in {
                ('steel_vermiculite', 'CALCULATOR'), ('steel_vermiculite', 'BAGS'),
                ('steel_board', 'START'), ('ductwork', 'SUMMARY')} else 'links',
            'settings_sections': settings_sections,
            'technical_basis': ({'label': 'TECHNICAL BASIS', 'visible': False,
                                 'sections': deepcopy(_DUCT_TECHNICAL_BASIS)}
                                if page == ('ductwork', 'PRODUCT SETTINGS') else None),
            'display_table_order': [1, 0] if page == ('steel_vermiculite', 'BAGS') else [],
            'schedule_heading': 'MEMBER SCHEDULE' if page in {('steel_vermiculite', 'SCHEDULE'), ('steel_intumescent', 'SCHEDULE')} else '',
            'expand_tables': page == ('steel_board', 'START'),
            'section_spacing': page == ('ductwork', 'SUMMARY'),
            'omitted_rows': list(_OMITTED_ROWS.get(model['id'], {}).get(sheet['name'], [])),
            'omitted_columns': list(_OMITTED_COLUMNS.get(model['id'], {}).get(sheet['name'], [])),
            'omitted_ranges': list(_OMITTED_RANGES.get(model['id'], {}).get(sheet['name'], [])),
            'display_column_order': list(_DISPLAY_COLUMN_ORDER.get(model['id'], {}).get(sheet['name'], [])),
            'display_text': display_text,
            'display_cells': deepcopy(_DISPLAY_CELLS.get(model['id'], {}).get(sheet['name'], {})),
            'presentation_tables': deepcopy(_PRESENTATION_TABLES.get(model['id'], {}).get(sheet['name'], [])),
            'table_layout': ('projected' if (model['id'], sheet['name']) in {
                ('steel_vermiculite', 'CALCULATOR'), ('steel_vermiculite', 'BAGS'), ('ductwork', 'PRODUCT SETTINGS')}
                else 'stacked' if model['id'] == 'steel_board' and sheet['name'] == 'SETTINGS' else 'inline'),
            'hidden_columns': sorted(hidden), 'hidden_rows': [int(row) for row, data in sheet['rows'].items()
                if data.get('hidden') in ('1', True) or float(data.get('ht', 15)) <= 0],
            'column_widths': widths, 'columns': labels, 'merges': sheet['merges'],
            'header_rows': [schedule['header_row']] if sheet['name'] == schedule['sheet'] else
                _PRESENTATION_HEADERS.get(model['id'], {}).get(sheet['name'], []),
            'section_cells': _PRESENTATION_SECTIONS.get(model['id'], {}).get(sheet['name'], []),
            'source_state': sheet['state']}


def calculator_definition(calculator_id, inputs=None, schedule_rows=None):
    from .schedule_rows import blank_schedule_defaults, empty_schedule_inputs, normalize_schedule_rows
    model = source_model(calculator_id)
    inputs = blank_schedule_defaults(calculator_id, inputs)
    documents_path = ROOT / 'data' / 'calculator_documents.json'
    documents = json.loads(documents_path.read_text(encoding='utf-8'))['sections'].get(calculator_id, []) if documents_path.exists() else []
    return {'id': calculator_id, 'title': model['title'], 'pages': model['pages'],
            'display_pages': deepcopy(_DISPLAY_PAGES.get(calculator_id, [
                {'id': name, 'label': name, 'sheet': name} for name in model['pages']])),
            'source': model['source'], 'schedule': _schedule_definition(model),
            'automatic_defaults': deepcopy(model.get('automatic_defaults', {})),
            'sheets': [_sheet_metadata(model, sheet) for sheet in model['sheets'] if sheet['name'] in model['pages']],
            'inputs': normalize_calculator_inputs(calculator_id, inputs), 'documents': documents,
            'schedule_rows': normalize_schedule_rows(calculator_id, inputs, schedule_rows),
            'defaults': empty_schedule_inputs(calculator_id), 'yield_review': yield_review(calculator_id)}


def calculate_page(calculator_id, inputs=None, sheet=None, start_row=1, row_count=25):
    model = source_model(calculator_id)
    if sheet is not None and not isinstance(sheet, str):
        raise ValidationError('Choose an available calculator page.')
    sheet = model['pages'][0] if sheet is None else sheet
    if sheet not in model['pages']:
        raise ValidationError('Choose an available calculator page.')
    for value in (start_row, row_count):
        if isinstance(value, bool) or not isinstance(value, int):
            raise ValidationError('Page bounds must be whole numbers.')
    if start_row < 1 or not 1 <= row_count <= 50:
        raise ValidationError('A calculator page can contain 1 to 50 rows.')
    source = next(item for item in model['sheets'] if item['name'] == sheet)
    metadata = _sheet_metadata(model, source)
    if start_row > metadata['max_row']:
        raise ValidationError('The requested row is outside this worksheet.')
    return _render_sheet(calculator_id, inputs, source, metadata, start_row,
                         min(metadata['max_row'], start_row + row_count - 1))


def calculate_worksheet(calculator_id, inputs=None, sheet=None, include_advanced=False, schedule_view=None):
    """Return a source page, optionally projecting one bounded schedule window.

    The extent comes from the imported workbook, never a caller-supplied size.
    Projection only limits display cells; the engine retains every input and
    complete formula ranges, including totals for rows outside the window.
    """
    model = source_model(calculator_id)
    if sheet is not None and not isinstance(sheet, str):
        raise ValidationError('Choose an available calculator page.')
    sheet = model['pages'][0] if sheet is None else sheet
    if sheet not in model['pages']:
        raise ValidationError('Choose an available calculator page.')
    if not isinstance(include_advanced, bool):
        raise ValidationError('Advanced columns must be enabled or disabled.')
    source = next(item for item in model['sheets'] if item['name'] == sheet)
    metadata = _sheet_metadata(model, source)
    window, selected_rows = None, None
    if schedule_view is not None:
        from .schedule_rows import schedule_window
        if sheet != model['schedule']['sheet']:
            raise ValidationError('Schedule windows are available only on the schedule worksheet.')
        window = schedule_window(calculator_id, normalize_calculator_inputs(calculator_id, inputs), schedule_view)
        selected_rows = [*range(1, window['first_row']),
                         *window['rows'][window['offset']:window['offset'] + window['limit']],
                         *range(window['last_row'] + 1, metadata['max_row'] + 1)]
        selected_set = set(selected_rows)
        metadata['display_cells'] = {address: value for address, value in metadata['display_cells'].items()
                                     if coordinates(address)[0] in selected_set}
    result = _render_sheet(calculator_id, inputs, source, metadata, 1,
                         metadata['max_row'], shared_options=True,
                         include_advanced=include_advanced, selected_rows=selected_rows)
    if window is not None:
        result['schedule_view'] = window
    return result


def _presentation(style, original, value, row, column, metadata, editable):
    """Translate source emphasis into semantic styling, without changing text."""
    font = {child['tag']: child.get('attributes', {}) for child in style.get('font', {}).get('children', [])}
    bold = 'b' in font and font['b'].get('val', '1') not in ('0', 'false')
    size = float(font.get('sz', {}).get('val', 11))
    white_heading = bold and font.get('color', {}).get('rgb', '').upper().endswith('FFFFFF')
    role = 'body'
    if row in metadata['header_rows']:
        role = 'column_header'
    elif isinstance(value, str) and value:
        if not editable and (row == 1 or row <= 3 and size >= 16):
            role = 'title'
        elif not editable and (column_name(column) + str(row) in metadata['section_cells'] or white_heading or bold and size >= 12):
            role = 'section'
        elif len(value) > 110 or '\n' in value:
            role = 'note'
        elif bold and not editable:
            role = 'label'
    elif 'formula' in original and not editable:
        role = 'output'
    role = metadata['display_cells'].get(column_name(column) + str(row), {}).get('role', role)
    return {'role': role, 'bold': bold}


def _board_product_totals(engine):
    """Read-only grouping of the source box areas and pooled stock quantities.

    AD is bare box girth times length, not steel-profile surface. BOARD SUMMARY
    G/I already include every board layer, valid extras, waste and stock-line
    rounding. Summing per-member AG would overstate the pooled sheet order.
    Reuse Excel SUMIF/COUNTIFS so case matching, blanks and errors follow the
    same semantics as the workbook. These expressions do not alter its graph.
    """
    products = list(dict.fromkeys(engine.value('BOARD SUMMARY', f'A{row}') for row in range(12, 30)))
    first, last = engine.model['schedule']['first_row'], engine.model['schedule']['last_row']

    def evaluate(formula):
        try:
            return engine.evaluate(parse_formula(relative_formula(formula, 1, 1)), 'CALCULATOR', 1, 1)
        except FormulaError as error:
            return error.code

    totals = []
    for product in products:
        # Product names come from the retained stock table; quote criteria as
        # literal Excel text, including wildcard characters if a source adds any.
        criterion = '"' + product.replace('~', '~~').replace('*', '~*').replace('?', '~?').replace('"', '""') + '"'
        totals.append({
            'product': product,
            'box_reference_area': evaluate(f'SUMIF(CALCULATOR!$C${first}:$C${last},{criterion},CALCULATOR!$AD${first}:$AD${last})'),
            'net_board_area': evaluate(f'SUMIF(\'BOARD SUMMARY\'!$A$12:$A$29,{criterion},\'BOARD SUMMARY\'!$G$12:$G$29)'),
            'whole_sheets': evaluate(f'SUMIF(\'BOARD SUMMARY\'!$A$12:$A$29,{criterion},\'BOARD SUMMARY\'!$I$12:$I$29)'),
            'incomplete_rows': evaluate(f'COUNTIFS(CALCULATOR!$C${first}:$C${last},{criterion},CALCULATOR!$BD${first}:$BD${last},1,CALCULATOR!$AR${first}:$AR${last},"<>CLADDING ESTIMATE")'),
            'incomplete_extra_rows': evaluate(f'COUNTIFS(\'EXTRA BOARDS\'!$B$6:$B$45,{criterion},\'EXTRA BOARDS\'!$M$6:$M$45,"<>ENTERED ALLOWANCE",\'EXTRA BOARDS\'!$M$6:$M$45,"<>")'),
        })
    return totals


def _render_sheet(calculator_id, inputs, source, metadata, start_row, end_row,
                  shared_options=False, include_advanced=True, selected_rows=None):
    model = source_model(calculator_id)
    sheet = source['name']
    normalized, engine, lock = calculator_session(calculator_id, inputs)
    rows, warnings = [], []
    styles = model['styles']['cell_styles']
    allowed = editable_cells(calculator_id, sheet)
    display_columns = (metadata['register_columns'] if include_advanced and metadata.get('register_columns')
                       else metadata.get('application_display_columns', range(1, metadata['max_column'] + 1)))
    columns = [column for column in display_columns
               if include_advanced or column not in metadata['hidden_columns']]
    schedule = model['schedule']
    entered_rows = ({coordinates(address)[0] for address, value in normalized.get(sheet, {}).items()
                     if value not in (None, '')}
                    if sheet == schedule['sheet'] else set())
    all_required_missing = _missing_schedule_fields(model, normalized)
    required_missing = all_required_missing if sheet == schedule['sheet'] else {}
    option_sets, option_keys, option_cache = {}, {}, {}
    with lock:
        if calculator_id == 'steel_intumescent' and sheet in ('SETTINGS', 'SUMMARY'):
            legacy_c = engine.value('SETTINGS', 'H74')
            if legacy_c is None or legacy_c == '' or type(legacy_c) in (int, float) and legacy_c == 0:
                metadata = {**metadata, 'omitted_rows': [*metadata['omitted_rows'], 74 if sheet == 'SETTINGS' else 47]}
        if calculator_id == 'steel_vermiculite' and sheet == 'SETTINGS' and engine.assessment.error:
            metadata = {**metadata, 'display_text': {**metadata['display_text'],
                        'L261': 'ASSESSMENT DATA UNAVAILABLE — H4 results blocked'}}
        if calculator_id == 'steel_vermiculite' and sheet == 'SETTINGS' and engine.perlifoc_assessment.error:
            metadata = {**metadata, 'display_text': {**metadata['display_text'],
                        **{f'L{row}': 'ASSESSMENT DATA UNAVAILABLE - Perlifoc results blocked' for row in range(197, 201)}}}
        perlifoc_active = calculator_id == 'steel_vermiculite' and sheet == 'CALCULATOR' and engine.perlifoc_scope_active(2)
        promat_active = calculator_id == 'steel_vermiculite' and sheet == 'CALCULATOR' and engine.promat_scope_active(2)
        pyrocrete_active = calculator_id == 'steel_vermiculite' and sheet == 'CALCULATOR' and engine.pyrocrete_scope_active(2)
        if calculator_id == 'steel_vermiculite' and sheet == 'BAGS' and engine.has_pyrocrete_schedule:
            metadata = deepcopy(metadata)
            metadata['presentation_tables'][1]['last_row'] = 26
        if calculator_id == 'steel_vermiculite' and sheet == 'CALCULATOR' and (engine.hollow_scope_active(2) or perlifoc_active or promat_active or pyrocrete_active):
            # The assessment replaces the formerly hidden manual citation.
            # Its scope and blocked outcomes must be visible with the result.
            metadata = {**metadata, 'omitted_ranges': [value for value in metadata['omitted_ranges']
                                                     if value != 'H23:N24']}
        if perlifoc_active or pyrocrete_active:
            metadata = deepcopy(metadata)
            metadata['merges'] = [value for value in metadata['merges'] if value != 'J28:N30']
            metadata['omitted_ranges'] = [value for value in metadata['omitted_ranges']
                                          if value not in ('J28:N30', 'B28:B30', 'D28:D30')]
            metadata['omitted_ranges'].append('N28:N30' if pyrocrete_active else 'K28:N30')
            comparison = metadata['presentation_tables'][2]
            comparison['columns'] = list(range(1, 14 if pyrocrete_active else 11))
            comparison['column_widths'] = [190, *([100] * (len(comparison['columns']) - 1))]
        for row in range(start_row, end_row + 1) if selected_rows is None else selected_rows:
            cells = []
            schedule_row = sheet == schedule['sheet'] and schedule['first_row'] <= row <= schedule['last_row']
            row_entered = schedule_row and row in entered_rows
            result_unavailable = row_entered and not schedule_result_available(calculator_id, engine, row)
            pyrocrete_schedule = (calculator_id == 'steel_vermiculite' and row_entered
                                  and str(engine.value(sheet, f'B{row}')).strip().upper() == 'PYROCRETE 60')
            area_override = normalized.get(sheet, {}).get(f'L{row}') if model['id'] in {'steel_vermiculite', 'steel_intumescent'} and schedule_row else None
            area_override_valid = type(area_override) in (int, float) and math.isfinite(area_override) and area_override > 0
            for column in columns:
                address = column_name(column) + str(row)
                original = source['cells'].get(address, {})
                value = engine.value(sheet, address)
                if pyrocrete_schedule and column == 5 and not value and engine.value(sheet, f'F{row}'):
                    value = 'Section'
                field = input_field(calculator_id, source, address) if address in allowed else {}
                if field.get('quantity') and not row_entered:
                    value = None
                editable = address in allowed and not field.get('read_only')
                style = styles[int(original.get('style', 0))]
                cell = {'column': column, 'address': address, 'value': value, 'editable': editable,
                        'type': field.get('type', 'number' if isinstance(value, (int, float)) else 'text'),
                        'number_format': style.get('number_format', 'General'), 'calculated': 'formula' in original}
                if (pyrocrete_schedule and column == 3) or (pyrocrete_active and address == 'D7'):
                    exposure = pyrocrete60.canonical_exposure(value)
                    if value != exposure:
                        cell.update(value=exposure, legacy_value=value)
                if ((pyrocrete_schedule and column in (15, 16))
                        or (pyrocrete_active and (address == 'H6' or row == 29 and 2 <= column <= 13))):
                    thickness = value
                    if pyrocrete_schedule and column == 15:
                        thickness = engine.value(sheet, f'P{row}')
                    elif pyrocrete_active and address == 'H6':
                        thickness = engine.pyrocrete_result(2).thickness
                    if pyrocrete60.number(thickness):
                        cell.update(number_format='0.0', display_value=f'{thickness:.1f}', display_type='number')
                if (result_unavailable and not editable and column_name(column) != schedule.get('line_id_column')
                        and not (calculator_id == 'ductwork' and column_name(column) == 'J')):
                    cell.update(display_value=UNAVAILABLE_RESULT, display_type='text')
                if editable and metadata['display_cells'].get(address, {}).get('control_exact'):
                    cell['control_exact'] = True
                if shared_options:
                    cell['presentation'] = _presentation(style, original, value, row, column, metadata, editable)
                if field.get('read_only'):
                    cell.update(read_only=True, output=True)
                if field:
                    cell['label'] = field.get('label', 'Input')
                    if field.get('quantity'):
                        cell['quantity'] = True
                    required = schedule_row and column_name(column) in _REQUIRED_SCHEDULE_COLUMNS.get(calculator_id, ())
                    if area_override_valid and column_name(column) in {'I', 'J'} and calculator_id in {'steel_vermiculite', 'steel_intumescent'}:
                        required = False
                    if pyrocrete_schedule and column == 5 and engine.value(sheet, f'F{row}'):
                        required = False
                    cell['required'] = required
                    cell['required_active'] = bool(required and row_entered)
                    cell['required_missing'] = bool(required and cell['label'] in required_missing.get(row, ()))
                    if field.get('multiline'):
                        cell['multiline'] = True
                    validation = _validation(source, address)
                    if validation:
                        cell['validation'] = {key: validation[key] for key in ('type', 'operator', 'formula1', 'formula2', 'errorStyle', 'allowBlank') if key in validation}
                        cell['error_style'] = validation.get('errorStyle', 'stop')
                        cell['allow_other'] = cell['error_style'] in ('warning', 'information') or validation.get('showErrorMessage') not in ('1', True)
                        try:
                            options = validation_options(engine, sheet, address, validation, option_cache)
                            if calculator_id == 'steel_board' and sheet == model['schedule']['sheet'] and column == 4:
                                from .promat_board_assessment import steel_id_choices
                                options = steel_id_choices(model)
                            if calculator_id == 'steel_board' and sheet == model['schedule']['sheet'] and column in (8, 10):
                                from .promat_board_assessment import canonical_product, PERIODS, TEMPERATURES
                                if canonical_product(engine.value(sheet, f'C{row}')) is not None:
                                    table_member = ('Beam' if engine.value(sheet, f'I{row}') == 'Beam'
                                                    and engine.value(sheet, f'G{row}') == 3 else 'Column')
                                    options = list(PERIODS if column == 8 else TEMPERATURES[table_member])
                            if calculator_id == 'steel_board' and sheet == 'EXTRA BOARDS' and column == 3:
                                from .promat_board_assessment import stock_choices
                                stock = stock_choices(engine.value(sheet, f'B{row}'))
                                if stock:
                                    options = list(stock)
                                    cell['strict_options'] = True
                            if calculator_id == 'steel_intumescent' and sheet == 'SCHEDULE' and column == 4:
                                options = list(engine.temperature_options(row))
                            if shared_options:
                                key = json.dumps(options, ensure_ascii=False, allow_nan=False)
                                if key not in option_keys:
                                    option_keys[key] = f'choices-{len(option_sets) + 1}'
                                    option_sets[option_keys[key]] = options
                                cell['options_ref'] = option_keys[key]
                            else:
                                cell['options'] = options
                        except FormulaError as error:
                            cell['options'] = []
                            cell['validation_issue'] = error.code
                if isinstance(value, str) and value in {'#N/A', '#VALUE!', '#DIV/0!', '#REF!', '#NUM!', '#NAME?', '#NULL!'}:
                    cell['error'] = value
                cells.append(cell)
            rendered_row = {'row': row, 'cells': cells}
            if schedule_row:
                rendered_row['result_unavailable'] = result_unavailable
                if calculator_id.startswith('steel_'):
                    rendered_row['calculation_notes'] = (steel_calculation_note(calculator_id, engine, row, not result_unavailable)
                                                         if row_entered else 'Choose a product and enter the member details.')
                rendered_row['report_references'] = (schedule_report_references(calculator_id, engine, row)
                                                     if row_entered and not result_unavailable else [])
            rows.append(rendered_row)
        # Read the workbook's existing pooled product totals, including its
        # blocked/invalid status and whole-bag rounding. Never sum rounded rows.
        product_totals = [
            {'product': engine.value('BAGS', f'A{row}'),
             'net_bags': engine.value('BAGS', f'E{row}'),
             'whole_bags': engine.value('BAGS', f'G{row}'),
             'status': engine.value('BAGS', f'I{row}')}
            for row in range(20, 27 if engine.has_pyrocrete_schedule else 26)
        ] if shared_options and calculator_id == 'steel_vermiculite' and sheet in ('SCHEDULE', 'BAGS') else None
        spray_schedule_totals = [
            {'label': engine.value('SCHEDULE', label), 'value': engine.value('SCHEDULE', value)}
            for label, value in (('A4', 'A5'), ('G4', 'G5'), ('S4', 'S5'))
        ] if shared_options and calculator_id == 'steel_vermiculite' and sheet == 'BAGS' else None
        board_product_totals = _board_product_totals(engine) if shared_options and calculator_id == 'steel_board' and sheet == 'CALCULATOR' else None
        intumescent_product_totals = (list(engine.product_totals().values())
                                     if shared_options and calculator_id == 'steel_intumescent' and sheet == 'SUMMARY' else None)
        board_steel_areas = None
        if shared_options and calculator_id == 'steel_board' and sheet == 'BOARD SUMMARY':
            from .board_steel_area import board_net_steel_areas
            board_steel_areas = board_net_steel_areas(engine)
    return {**metadata, 'sheet': sheet, 'start_row': start_row, 'end_row': end_row,
            'rows': rows, 'inputs': normalized, 'warnings': warnings,
            'required_review_rows': [{'row': row, 'fields': fields} for row, fields in sorted(all_required_missing.items())],
            **({'product_totals': product_totals} if product_totals is not None else {}),
            **({'spray_schedule_totals': spray_schedule_totals} if spray_schedule_totals is not None else {}),
            **({'board_product_totals': board_product_totals} if board_product_totals is not None else {}),
            **({'intumescent_product_totals': intumescent_product_totals} if intumescent_product_totals is not None else {}),
            **({'board_net_steel_areas': board_steel_areas} if board_steel_areas is not None else {}),
            **({'visible_columns': columns, 'option_sets': option_sets} if shared_options else {})}
