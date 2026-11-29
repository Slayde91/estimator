"""Values-only pricing workbooks: editable lists, with no executable spreadsheet logic.

An import is a proposed complete catalogue replacement. Persistence belongs to
the caller; parsing never writes configuration or saved quotes.
"""

from copy import deepcopy
from functools import lru_cache
import csv
import hashlib
import json
from io import BytesIO, StringIO
import math
import posixpath
import re
from uuid import uuid4
import xml.etree.ElementTree as ET
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile

from openpyxl import Workbook, load_workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill, Protection
from openpyxl.utils import column_index_from_string, coordinate_to_tuple, get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.views import Selection

from .document_theme import accent_hex
from .currency import current_currency
from .catalog import (FIRESTOPPING_GROUPS, ValidationError, canonical_firestopping_group, currency_sell_price, effective_catalog,
                      validate_catalog, validate_configuration, yield_unit,
                      product_service_name)
from .penetration_calculator import firestopping_group_keys


MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_EXPANDED_BYTES = 20 * 1024 * 1024
MAX_ROWS = 5000
MAX_PARTS = 200
HEADER_COLOUR = '8D1726'
XML_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
_TEXT_ESCAPE = re.compile(r"_x([0-9A-Fa-f]{4})_")
PROPERTY_HEADERS = {
    "Weight": "weight", "Width (mm)": "width_mm", "Length (mm)": "length_mm",
    "Thickness (mm)": "thickness_mm", "Area (m²)": "sqm", "Diameter (mm)": "diameter_mm",
    "Metres per tube": "metres_per_tube", "Area per box (m²)": "sqm_per_box",
    "Area per drum (m²)": "sqm_per_drum", "Volume (L)": "volume_litres",
    "Volume (mL)": "volume_ml",
}
INVENTORY_HEADERS = (
    "Inventory ID", "Item code", "Product name", "Sales description", "Pricing mode",
    "Supplier price", "Markup", "Sell price", *PROPERTY_HEADERS,
)
RATE_HEADERS = (
    "Rate ID", "Group", "Inventory ID", "Rate name", "Price source",
    "Unit sell rate", "Yield type", "Yield",
)
COMBINED_SHEET = "Inventory & Rates"
COMBINED_HEADERS = (
    "Row type", "Name", "Item code", "Group", "Supplier price", "Markup",
    "Sell price / rate", "Price source", "Yield type", "Yield", "Pricing mode",
    "Sales description", "Inventory ID", "Rate ID", "Use order", *PROPERTY_HEADERS,
)
LEGACY_COMPACT_HEADERS = (
    "Item code", "Product name", "Supplier price", "Markup", "Sell price",
    "Group", "Selection name", "Price source", "Sell rate", "Yield type", "Yield",
    "Pricing mode", "Sales description", "Inventory ID", "Rate ID", "Use order", *PROPERTY_HEADERS,
)
COMPACT_HEADERS = (*LEGACY_COMPACT_HEADERS[:11], "Yield unit", *LEGACY_COMPACT_HEADERS[11:])
LEGACY_PRODUCT_SERVICE_VISIBLE_HEADERS = ("Item code", "Product/Service", "Supplier price", "Markup", "Sell price", "Group", "Yield", "Yield unit")
LEGACY_PRODUCT_SERVICE_HEADERS = (*LEGACY_PRODUCT_SERVICE_VISIBLE_HEADERS,
    "Product name", "Selection name", "Price source", "Sell rate", "Yield type", "Use yields",
    "Pricing mode", "Sales description", "Inventory ID", "Rate ID", "Use order", *PROPERTY_HEADERS, "Saved values")
PRE_MANUFACTURER_PRODUCT_SERVICE_VISIBLE_HEADERS = ("Item code", "Product/Service", "Supplier price", "Markup", "Sell price", "Group", "Firestopping groups", "Yield", "Yield unit")
PRE_MANUFACTURER_PRODUCT_SERVICE_HEADERS = (*PRE_MANUFACTURER_PRODUCT_SERVICE_VISIBLE_HEADERS,
    "Product name", "Selection name", "Price source", "Sell rate", "Yield type", "Use yields",
    "Pricing mode", "Sales description", "Inventory ID", "Rate ID", "Use order", *PROPERTY_HEADERS, "Saved values")
VERBOSE_PRODUCT_SERVICE_VISIBLE_HEADERS = (*PRE_MANUFACTURER_PRODUCT_SERVICE_VISIBLE_HEADERS, "Manufacturer")
VERBOSE_PRODUCT_SERVICE_HEADERS = (*VERBOSE_PRODUCT_SERVICE_VISIBLE_HEADERS,
    "Product name", "Selection name", "Price source", "Sell rate", "Yield type", "Use yields",
    "Pricing mode", "Sales description", "Inventory ID", "Rate ID", "Use order", *PROPERTY_HEADERS, "Saved values")
CALCULATOR_PROPERTY_HEADERS = ("Width (mm)", "Length (mm)", "Area (m²)")
EDITABLE_USE_HEADERS = ("Price source", "Sell rate", "Use yields")
POSITIONAL_PRODUCT_SERVICE_VISIBLE_HEADERS = (*VERBOSE_PRODUCT_SERVICE_VISIBLE_HEADERS[1:], "Pricing mode",
    *EDITABLE_USE_HEADERS, *CALCULATOR_PROPERTY_HEADERS)
POSITIONAL_PRODUCT_SERVICE_HEADERS = (*POSITIONAL_PRODUCT_SERVICE_VISIBLE_HEADERS, "Inventory ID", "Rate ID", "Saved values")
CONSOLIDATED_PRODUCT_SERVICE_VISIBLE_HEADERS = (*VERBOSE_PRODUCT_SERVICE_VISIBLE_HEADERS[1:], "Pricing mode",
    "Rate overrides", *CALCULATOR_PROPERTY_HEADERS)
CONSOLIDATED_PRODUCT_SERVICE_HEADERS = (*CONSOLIDATED_PRODUCT_SERVICE_VISIBLE_HEADERS, "Saved values")
PRODUCT_SERVICE_VISIBLE_HEADERS = (*VERBOSE_PRODUCT_SERVICE_VISIBLE_HEADERS[1:], *CALCULATOR_PROPERTY_HEADERS)
PRODUCT_SERVICE_HEADERS = PRODUCT_SERVICE_VISIBLE_HEADERS
COLUMN_M_PRODUCT_SERVICE_HEADERS = (*PRODUCT_SERVICE_HEADERS, "Saved values")
PRICING_METADATA_SHEET = "CLASSIFIRE Metadata"
PRICING_METADATA_HEADERS = ("Row key", "Saved values")
ROW_NOTE_PREFIX = "CLASSIFIRE row reference\n"
_ROW_KEY = re.compile(r"[0-9a-f]{64}\Z")
# Fingerprint of the former 392-row template's metadata keys, including its
# single unused note. Sorting makes identification independent of sheet order.
_PRE_CLEANUP_TEMPLATE = "da3358e226f088ff0a60c956526475b43dae0001237d5968d74fb91b4cedbe03"
_PRE_CLEANUP_ORPHAN = "6d0017c3979d4ed7efc355e2723b0cae1bde73ca7411f4864663869cf72d8b8c"
LEGACY_USE_VECTOR_HEADERS = ("Group", "Selection name", "Price source", "Sell rate", "Yield type", "Yield", "Rate ID", "Use order")
USE_VECTOR_HEADERS = (*LEGACY_USE_VECTOR_HEADERS, "Yield unit")
# All layouts feed the same existing pricing parser. Product values have one
# owner; a use links to that owner explicitly, never by its physical position.
_INVENTORY_COLUMNS = {name: {"Product name": "Name", "Sell price": "Sell price / rate"}.get(name, name)
                      for name in INVENTORY_HEADERS}
_USE_COLUMNS = {name: {"Rate name": "Name", "Unit sell rate": "Sell price / rate"}.get(name, name)
                for name in RATE_HEADERS}
_COMPACT_USE_COLUMNS = {name: {"Rate name": "Selection name", "Unit sell rate": "Sell rate"}.get(name, name)
                        for name in RATE_HEADERS if name != "Inventory ID"}


def _pack_uses(values):
    """One native scalar, or a positional semicolon CSV record without rounding."""
    if not values:
        return None
    if len(values) == 1 and not isinstance(values[0], str):
        return values[0]
    buffer = StringIO(newline="")
    csv.writer(buffer, delimiter=";", lineterminator="\r\n").writerow(values)
    value = buffer.getvalue()[:-2]
    if len(value) > 32767:
        raise ValidationError("A product's use list exceeds Excel's 32,767-character cell limit.")
    return value


def _unpack_uses(value, label):
    if value in (None, ""):
        return [None]
    if not isinstance(value, str):
        return [value]
    if len(value) > 32767:
        raise ValidationError(f"{label}: a use list must have at most 32,767 characters.")
    # csv.reader accepts quotes embedded in bare fields. Reject those as well
    # as unterminated quotes so malformed lists cannot shift use associations.
    field = r'(?:"(?:[^"]|"")*"|[^";\r\n]*)'
    if not re.fullmatch(field + r'(?:;' + field + r')*', value):
        raise ValidationError(f"{label}: use valid semicolon-separated CSV with doubled quotes inside quoted entries.")
    try:
        rows = list(csv.reader(StringIO(value, newline=""), delimiter=";", strict=True))
    except csv.Error as error:
        raise ValidationError(f"{label}: invalid semicolon-separated CSV.") from error
    if len(rows) != 1:
        raise ValidationError(f"{label}: a use list must contain one CSV record.")
    return rows[0]


def _use_number(value, label):
    if value in (None, "") or isinstance(value, str) and not value.strip():
        return None
    if isinstance(value, str):
        if not re.fullmatch(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?', value.strip()):
            raise ValidationError(f"{label}: each entry must be a number or an empty slot.")
        try:
            return float(value)
        except ValueError as error:
            raise ValidationError(f"{label}: invalid numeric entry.") from error
    return value


def _text(value, label, *, optional=False, limit=1000):
    if optional and value in (None, ""):
        return ""
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValidationError(f"{label} must be nonempty text of at most {limit} characters.")
    if any(ord(character) < 32 and character not in "\n\r\t" for character in value):
        raise ValidationError(f"{label} contains unsupported control characters.")
    return value


def _excel_precision(value, previous):
    """Excel saves 15 significant digits; preserve unchanged stored precision."""
    if (isinstance(value, (int, float)) and not isinstance(value, bool)
            and isinstance(previous, (int, float)) and not isinstance(previous, bool)
            and format(value, ".15g") == format(previous, ".15g")):
        return previous
    return value


def _property(value, label):
    if isinstance(value, str):
        if len(value) > 1000:
            raise ValidationError(f"{label} must be at most 1000 characters.")
        return value
    return _number(value, label, optional=True)


def _number(value, label, *, optional=False, minimum=0):
    if optional and value in (None, ""):
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValidationError(f"{label} must contain a number, not text or a formula.")
    if not math.isfinite(value) or abs(value) > 1e12 or value < minimum:
        raise ValidationError(f"{label} must be finite, at least {minimum}, and at most 1 trillion.")
    return value


def _identifier(value, label, prefix, seen):
    if value in (None, ""):
        value = f"{prefix}_{uuid4().hex}"
    if isinstance(value, int) and not isinstance(value, bool):
        value = str(value)
    value = _text(value, label, limit=120)
    if not re.fullmatch(r"[A-Za-z0-9_.:-]+", value):
        raise ValidationError(f"{label} may use letters, digits, underscores, dots, colons and hyphens only.")
    if value in seen:
        raise ValidationError(f"Duplicate {label}: {value}.")
    seen.add(value)
    return value


def _rate_mode(rate, configuration):
    if "price" in configuration.get("rates", {}).get(rate["id"], {}):
        return "override"
    return rate.get("price_mode", "inventory" if rate.get("inventory_id") else "override")


def _yield_type(value, uses_yield):
    if not uses_yield:
        return "Not used"
    return "Blank" if value is None else "Empty text" if value == "" else "Number"


def _format_sheet(sheet, headers, widths, numeric_columns=(), percent_columns=(), *, freeze_panes="E2"):
    # Reassigning a two-axis freeze in openpyxl retains the former pane
    # selections. Start clean and place each selection inside its actual pane.
    view = sheet.sheet_view
    view.pane = None
    view.selection = [Selection()]
    sheet.freeze_panes = freeze_panes
    row, column = coordinate_to_tuple(freeze_panes)
    if row > 1 and column > 1:
        positions = (("topRight", f"{get_column_letter(column)}1"),
                     ("bottomLeft", f"A{row}"), ("bottomRight", freeze_panes))
    elif row > 1:
        positions = (("bottomLeft", freeze_panes),)
    elif column > 1:
        positions = (("topRight", freeze_panes),)
    else:
        positions = ((None, "A1"),)
    view.selection = [Selection(pane=pane, activeCell=cell, sqref=cell) for pane, cell in positions]
    sheet.auto_filter.ref = sheet.dimensions
    sheet.sheet_view.showGridLines = False
    sheet.row_dimensions[1].height = 36
    # Styles are immutable once assigned. Reuse them across cells instead of
    # constructing tens of thousands of identical validated style objects.
    header_fill = PatternFill("solid", fgColor=accent_hex(HEADER_COLOUR))
    header_font = Font(name="Calibri", bold=True, color="FFFFFF")
    body_font = Font(name="Calibri", size=11, color="174D8D")
    centred = Alignment(horizontal="center", vertical="center", wrap_text=True)
    band_fills = {0: PatternFill("solid", fgColor="F0F5FA"), 1: PatternFill("solid", fgColor="FFFFFF")}
    for cell in sheet[1]:
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = centred
    for column, width in widths.items():
        sheet.column_dimensions[column].width = width
    for row in sheet.iter_rows(min_row=2):
        sheet.row_dimensions[row[0].row].height = 31
        for cell in row:
            cell.font = body_font
            cell.alignment = centred
            cell.fill = band_fills[cell.row % 2]
            if cell.column in numeric_columns:
                cell.number_format = '#,##0.00;[Red](#,##0.00);0.00'
            if cell.column in percent_columns:
                cell.number_format = '0.00%;[Red](0.00%);0.00%'
    sheet.sheet_properties.pageSetUpPr.fitToPage = True
    sheet.page_setup.orientation = "landscape"
    sheet.page_setup.paperSize = sheet.PAPERSIZE_A3
    sheet.page_setup.fitToWidth = 1
    sheet.page_setup.fitToHeight = 0
    sheet.print_title_rows = "1:1"


def _validation(sheet, column, choices, *, max_rows=MAX_ROWS, allow_blank=True):
    validation = DataValidation(type="list", formula1='"' + ",".join(choices) + '"', allow_blank=allow_blank)
    validation.errorTitle = "Choose a listed value"
    validation.error = "Use one of the values shown in the dropdown."
    validation.showErrorMessage = True
    validation.errorStyle = "stop"
    sheet.add_data_validation(validation)
    validation.add(f"{column}2:{column}{max_rows + 1}")


def _serialize_exact(workbook, *, escape_text=False):
    """Retain binary-float round trips instead of openpyxl's 16-digit formatting.

    Cells remain ordinary numeric OOXML cells. Excel can display fewer digits;
    importing the generated file directly must preserve the estimator's values.
    Stored strings also retain their exact line breaks with either XML writer.
    """
    stream = BytesIO()
    workbook.save(stream)
    numbers = {
        f"xl/worksheets/sheet{index}.xml": {
            cell.coordinate: repr(cell.value)
            for row in sheet for cell in row
            if isinstance(cell.value, (int, float)) and not isinstance(cell.value, bool)
        }
        for index, sheet in enumerate(workbook, 1)
    }
    strings = {
        f"xl/worksheets/sheet{index}.xml": {
            cell.coordinate: cell.value for row in sheet for cell in row
            if cell.data_type == "s" and isinstance(cell.value, str)
        }
        for index, sheet in enumerate(workbook, 1)
    }
    output = BytesIO()
    with ZipFile(stream) as source, ZipFile(output, "w", ZIP_DEFLATED) as target:
        for item in source.infolist():
            content = source.read(item.filename)
            if item.filename in numbers:
                root = ET.fromstring(content)
                for cell in root.iter(f"{{{XML_NS}}}c"):
                    if cell.attrib.get("r") in numbers[item.filename]:
                        cell.find(f"{{{XML_NS}}}v").text = numbers[item.filename][cell.attrib["r"]]
                    text = cell.find(f"{{{XML_NS}}}is/{{{XML_NS}}}t")
                    if text is not None and cell.attrib.get("r") in strings[item.filename]:
                        # Without lxml, openpyxl emits literal CR characters.
                        # Restore text from the workbook before escaping it:
                        # the XML parse above has already normalized raw CR.
                        value = strings[item.filename][cell.attrib["r"]]
                        # Pricing reads Excel's ST_Xstring escapes. Protect
                        # literal escape-looking text before Excel reads it.
                        # Other users of this shared serializer keep their
                        # existing text contract unless they opt in.
                        text.text = _TEXT_ESCAPE.sub(lambda match: "_x005F_" + match[0][1:], value) if escape_text else value
                # XML normalizes literal CR to LF on read. Preserve carriage
                # returns in quoted use names as character references.
                content = ET.tostring(root, encoding="utf-8", xml_declaration=True).replace(b"\r", b"&#13;")
            target.writestr(item.filename, content)
    return output.getvalue()


def _legacy_pricing_workbook(configuration):
    """Export one row per product with parallel use lists, including draft edits."""
    data = effective_catalog(configuration)
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = COMBINED_SHEET
    sheet.append(COMPACT_HEADERS)
    uses = {}
    for group, rates in data["rate_groups"].items():
        for order, rate in enumerate(rates, 1):
            uses.setdefault(rate.get("inventory_id"), []).append((group, order, rate))

    def append(product, records):
        vectors = {header: [] for header in USE_VECTOR_HEADERS}
        for group, order, rate in records:
            value = rate.get("yield")
            use = {"Selection name": rate["name"], "Group": group,
                   "Sell rate": rate["price"], "Price source": _rate_mode(rate, configuration).title(),
                   "Yield type": _yield_type(value, bool(data["rate_group_rules"][group]["yield_column"])),
                   "Yield": value if isinstance(value, (int, float)) else None,
                   "Yield unit": yield_unit(group, rate),
                   "Rate ID": rate["id"], "Use order": order}
            for header in USE_VECTOR_HEADERS:
                vectors[header].append(use[header])
        values = {**product, **{header: _pack_uses(values) for header, values in vectors.items()}}
        # This derived display is not one of the editable positional vectors.
        # A product with two area-based uses only needs one unit label.
        units = dict.fromkeys(unit for unit in vectors["Yield unit"] if unit)
        values["Yield unit"] = "; ".join(units) or None
        sheet.append([values.get(header) for header in COMPACT_HEADERS])

    for item in data["inventory"]:
        append({"Product name": item["name"], "Item code": item.get("item_code", ""),
                "Supplier price": item.get("supplier_price"), "Markup": item["markup"],
                "Sell price": item["sales_price"],
                "Pricing mode": "Supplier markup" if item["pricing_mode"] == "supplier_markup" else "Manual",
                "Sales description": item["sales_description"], "Inventory ID": item["id"],
                **{header: item.get("properties", {}).get(key) for header, key in PROPERTY_HEADERS.items()}},
               uses.get(item["id"], []))
    for group, order, rate in uses.get(None, []):
        append({}, [(group, order, rate)])

    widths = dict(zip("ABCDEFGHIJKLMNOPQ", (15, 43, 17, 14, 19, 26, 43, 20, 20, 21, 20, 24, 21, 48, 21, 28, 18)))
    widths.update({get_column_letter(column): 19 for column in range(18, 29)})
    _format_sheet(sheet, COMPACT_HEADERS, widths, numeric_columns=(3, 4, 5, 9, 11, *range(18, 29)), percent_columns=(4,), freeze_panes="C2")
    sheet.sheet_properties.outlinePr.summaryRight = False
    use_fill = PatternFill("solid", fgColor="F0F5FA")
    inventory_fill = PatternFill("solid", fgColor="FFF0DE")
    unused_fill = PatternFill("solid", fgColor="ECECEC")
    product_fonts = {bold: Font(name="Calibri", size=11, color="174D8D", bold=bold) for bold in (True, False)}
    editable = Protection(locked=False)
    readonly = Protection(locked=True)
    unit_font = Font(name="Calibri", size=11, color="536271")
    # Column defaults also unlock cells in new product rows. Existing cells
    # have explicit styles, so apply their protection individually below.
    for column, header in enumerate(COMPACT_HEADERS, 1):
        sheet.column_dimensions[get_column_letter(column)].protection = readonly if header == "Yield unit" else editable
    # Optional dimensions share one editable column style, including new rows.
    sheet.column_dimensions.group("R", "AB", outline_level=1, hidden=True)
    sheet.column_dimensions["Q"].collapsed = True
    sheet.protection.sheet = True
    sheet.protection.autoFilter = False
    sheet.protection.sort = False
    sheet.protection.insertRows = False
    sheet.protection.deleteRows = False
    sheet.protection.formatRows = False
    sheet.protection.formatColumns = False
    sheet.protection.selectLockedCells = False
    sheet.protection.selectUnlockedCells = False
    for row in sheet.iter_rows(min_row=2):
        inventory = row[14].value is not None
        has_uses = row[5].value is not None
        for header, cell in zip(COMPACT_HEADERS, row):
            cell.protection = readonly if header == "Yield unit" else editable
            use_cell = header in USE_VECTOR_HEADERS
            cell.fill = use_fill if use_cell else inventory_fill
            if use_cell and not has_uses or not use_cell and not inventory:
                cell.fill = unused_fill
            if header == "Product name":
                cell.font = product_fonts[inventory]
            if header == "Yield unit":
                cell.font = unit_font
        # Multi-use CSV remains visible at normal zoom; account for explicit
        # newlines and conservative text width without changing stored values.
        lines = max(sum(max(1, math.ceil(len(line) / max(1, widths[cell.column_letter] - 3)))
                        for line in str(cell.value or "").splitlines() or [""])
                    for cell in row[:17])
        sheet.row_dimensions[row[0].row].height = min(409, max(31, 16 * lines + 8))
        sheet.cell(row[0].row, 17).number_format = "0"
    comments = {
        "F": "The eight editable use columns are parallel semicolon-separated lists. First entries belong together, then second entries, and so on. Keep every editable list the same length, including empty slots. Yield unit is read-only.",
        "G": 'Quote entries containing semicolons, quotes or newlines. Double quotes inside quoted entries: "Name; with ""quotes""". Spaces are significant; do not add separator padding.',
        "I": "Editing a sell rate creates an Override. Set its matching Price source to Inventory to restore the linked product price.",
        "J": "Number requires its matching Yield. Blank and Empty text preserve distinct empty-value behavior. Not used applies to groups without yields. Two empty yield slots are a single semicolon.",
        "L": "Read-only calculation unit: m² / unit for area coverage, m / unit for mastic, and blank for groups without yields. Repeated units appear once. This is not a positional use list; units follow Group on import.",
        "O": "Keep existing Inventory IDs. A new product with a blank ID receives one shared by its uses in this row. Standalone rates leave all product fields, including Inventory ID, blank.",
        "P": "Keep existing Rate IDs in their matching positions. An empty slot creates a new use identity; row order does not identify rates.",
        "Q": "Use unique positive integers within each Group. Empty slots append new choices; clear or update the matching slot when moving a use to another Group.",
    }
    for column, text in comments.items():
        sheet[f"{column}1"].comment = Comment(text, "Ceasefire")
    _validation(sheet, "M", ("Supplier markup", "Manual"), max_rows=2 * MAX_ROWS, allow_blank=True)

    instructions = workbook.create_sheet("Instructions")
    for row in [
        ["CEASEFIRE INVENTORY & RATES", "How to update the combined pricing library"],
        ["Save changes", "Import previews this entire workbook. Review additions, removals and updates, then Save pricing in ESTIMATOR. Existing saved quotes retain their own products and prices."],
        ["One row per product", "Product fields appear once. Group, Selection name, Price source, Sell rate, Yield type, Yield, Rate ID and Use order contain eight editable parallel semicolon-separated use lists. Keep their entry counts aligned. Yield unit is read-only and follows Group on import. Optional product properties are in columns R:AB."],
        ["Editing use lists", 'First entries belong to the first use, second entries to the second use. Preserve empty slots: two blank yields are ; . Quote entries containing semicolons, quotes or newlines, and double quotes inside quoted entries. Example: "Name; with ""quotes""";Second name. Spaces are preserved; do not add padding.'],
        ["Complete replacement", "Keep the sheet and exact headers. To remove a use, remove its entry from all eight editable lists. To remove a product, clear its editable cells in A:K and M:AB; leave the locked unit cell. Filtered or hidden rows still import. Keep existing IDs; Use order preserves dropdown order."],
        ["Add products and uses", "Add a product row with its pricing and aligned use lists. Blank Inventory ID allocates one product identity linked to all uses on that row; blank Rate ID slots allocate new uses. For standalone rates leave every product field blank and use Override pricing. Selection name supplies the standalone label."],
        ["Supplier markup", "On product rows enter supplier price and markup (30% means 0.30). Changing either recalculates sell price as supplier × (1 + markup). Unchanged inputs retain the existing stored sell price exactly."],
        ["Manual pricing", "Choose Manual to enter the product Sell price directly. Supplier price may be blank; markup remains information. Each use's Price source is Inventory for its linked price or Override for an independent price."],
        ["Rates and yields", "Price source is Inventory or Override per entry. Editing a Sell rate creates an Override; choose Inventory to restore its link. Yield type Number requires a nonnegative Yield; Blank and Empty text retain distinct empty values; Not used applies to groups without yields. Yield unit is locked, shows each distinct calculation unit once and follows Group on import."],
        ["Names and groups", "Selection name is the Estimator dropdown choice. Group places it in the existing calculation category. Names must be unique within a Group. These categories reproduce the original selections; they do not establish technical suitability."],
        ["Values only", "Use values, not formulas, macros or external links. Single numeric entries are numbers; multiple entries use exact numeric text separated by semicolons. Prices are a snapshot; ESTIMATOR evaluates edits on import. Earlier Inventory/Use-row and separate Inventory/Rates templates remain supported."],
        ["Limits", f"Maximum {MAX_ROWS:,} products and {MAX_ROWS:,} uses after expansion, 5 MB file, 32,767 characters per cell and numeric magnitude up to 1 trillion. Prices/yields cannot be negative; markup cannot be below -100%. All use cells blank means no uses."],
        ["Group keys", "Use these exact Group keys. New group definitions are not introduced by importing a pricing file."],
        *[[group, "Yield required" if rule["yield_column"] else "Yield not used"]
          for group, rule in data["rate_group_rules"].items()],
    ]:
        instructions.append(row)
    _format_sheet(instructions, (), {"A": 29, "B": 115}, freeze_panes="A2")
    for row in range(2, 13):
        instructions.row_dimensions[row].height = 61
    instructions.auto_filter.ref = None
    # Never allow a product label beginning '=' to become an Excel formula.
    for page in workbook:
        for row in page:
            for cell in row:
                if isinstance(cell.value, str):
                    cell.data_type = "s"
    return workbook


def _shared_yield(records):
    applicable = [(group, rate) for group, _, rate in records if yield_unit(group, rate)]
    if not applicable:
        return None
    values = [rate.get("yield") for _, rate in applicable]
    if len({yield_unit(group, rate) for group, rate in applicable}) > 1 or any(value != values[0] for value in values[1:]):
        return "Mixed"
    return "Empty text" if values[0] == "" else values[0]


def _format_nzd_prices(sheet, headers):
    price_columns = [headers.index(header) for header in ("Supplier price", "Sell price")]
    for row in sheet.iter_rows(min_row=2):
        for column in price_columns:
            row[column].number_format = '"NZ$"#,##0.00'


def _format_template_preferences(workbook, headers):
    if current_currency() == "NZD":
        _format_nzd_prices(workbook[COMBINED_SHEET], headers)
    accent = accent_hex(HEADER_COLOUR)
    if accent != HEADER_COLOUR:
        header_fill = PatternFill("solid", fgColor="FF" + accent)
        for sheet in (workbook[COMBINED_SHEET], workbook["Instructions"]):
            for cell in sheet[1]:
                colour = cell.fill.fgColor
                if colour.type == "rgb" and colour.rgb[-6:] == HEADER_COLOUR:
                    cell.fill = header_fill


def export_pricing_workbook(configuration):
    """Expose editable calculation inputs while preserving saved catalogue metadata."""
    from .active_pricing import DEFAULT_PRICING_WORKBOOK, default_pricing_configuration
    configuration = validate_configuration(configuration)
    if (configuration.get("catalog") and not configuration["inventory"] and not configuration["rates"]
            and configuration["catalog"] == default_pricing_configuration()["catalog"]):
        if current_currency() != "NZD" and accent_hex(HEADER_COLOUR) == HEADER_COLOUR:
            return DEFAULT_PRICING_WORKBOOK.read_bytes()
        workbook = load_workbook(DEFAULT_PRICING_WORKBOOK, keep_links=False)
        _format_template_preferences(workbook, PRODUCT_SERVICE_HEADERS)
        return _serialize_exact(workbook)
    return _product_service_export(configuration, PRODUCT_SERVICE_VISIBLE_HEADERS, PRODUCT_SERVICE_HEADERS,
                                   template=DEFAULT_PRICING_WORKBOOK)


def _public_use_values(product, rates):
    return {
        "Price source": _pack_uses([rate["price_mode"].title() for rate in rates]) if product else None,
        "Sell rate": _pack_uses([rate["price"] if rate["price_mode"] == "override" else None for rate in rates])
        if product else None,
        "Use yields": _pack_uses(["Empty text" if rate.get("yield") == "" else rate.get("yield") for rate in rates]),
    }


def _group_use_keys(groups):
    counts = {}
    for group in groups:
        count = counts[group] = counts.get(group, 0) + 1
        yield group if count == 1 else f"{group} #{count}"


def _use_value_text(value):
    if value is None:
        return "Blank"
    if value == "":
        return "Empty text"
    return str(value).removesuffix(".0")


def _consolidated_yield(records, *, hide_empty=False):
    shared = _shared_yield(records)
    if shared != "Mixed":
        return None if hide_empty and shared == "Empty text" else shared
    keys = _group_use_keys(group for group, _, _ in records)
    entries = []
    for key, (group, _, rate) in zip(keys, records):
        if not yield_unit(group, rate):
            continue
        value = rate.get("yield")
        entries.append(f"{key} = {_use_value_text(None if hide_empty and value == '' else value)}")
    return "; ".join(entries)


def _consolidated_overrides(records, product):
    if not product:
        return None
    keys = _group_use_keys(group for group, _, _ in records)
    entries = [f"{key} = {_use_value_text(rate['price'])}" for key, (_, _, rate) in zip(keys, records)
               if rate["price_mode"] == "override"]
    return "; ".join(entries) or None


def _pricing_basis(supplier, markup, sell):
    """Display a historical sale through the current pricing inputs."""
    if supplier is not None and (math.isclose(supplier * (1 + markup), sell, rel_tol=1e-13, abs_tol=1e-12)
                                 or (supplier == round(supplier, 2) and currency_sell_price(supplier, markup) == sell)):
        return supplier, markup
    if supplier:
        implied_markup = sell / supplier - 1
        if math.isfinite(implied_markup) and abs(implied_markup) <= 1e12:
            return supplier, implied_markup
    return sell, 0


def _edited_product_prices(row, previous, saved_sell, label, template_prices=None):
    supplier = _number(row["Supplier price"], f"{label} Supplier price", optional=True)
    markup = _number(row["Markup"], f"{label} Markup", optional=True, minimum=-1)
    sell = _number(row["Sell price"], f"{label} Sell price", optional=True)
    old_markup = None
    if previous is not None:
        old_supplier, old_markup = _pricing_basis(previous.get("supplier_price"), previous.get("markup", 0), saved_sell)
        historical_prices = (old_supplier, old_markup, saved_sell)
        if template_prices is not None:
            old_supplier, old_markup, saved_sell = template_prices
        supplier = _excel_precision(supplier, old_supplier)
        markup = _excel_precision(markup, old_markup)
        sell = _excel_precision(sell, saved_sell)
        if (supplier, markup, sell) == (old_supplier, old_markup, saved_sell):
            return None if historical_prices == (supplier, markup, sell) else template_prices
    if previous is None and supplier is None and sell is None:
        raise ValidationError(f"{label}: Enter Supplier price or Sell price.")
    markup_changed = markup is not None and markup != old_markup
    supplier, markup = supplier or 0, markup or 0
    if sell is not None and (previous is None or sell != saved_sell):
        if supplier == 0 and sell > 0:
            supplier, markup = sell, 0
        elif supplier:
            if markup_changed:
                if not math.isclose(supplier * (1 + markup), sell, rel_tol=1e-13, abs_tol=1e-12):
                    raise ValidationError(f"{label}: Markup and Sell price must agree. Enter a matching Sell price or clear it to recalculate.")
            else:
                markup = _number(sell / supplier - 1, f"{label} calculated Markup", minimum=-1)
    sell = _number(supplier * (1 + markup), f"{label} calculated Sell price")
    return supplier, markup, sell


def _saved_row_key(saved):
    return hashlib.sha256(saved.encode("utf-8")).hexdigest()


def _product_service_export(configuration, visible, headers, *, template=None):
    data = effective_catalog(configuration)
    workbook = _legacy_pricing_workbook(configuration)
    old_sheet = workbook[COMBINED_SHEET]
    legacy_rows = list(old_sheet.values)[1:]
    if template is not None:
        workbook = load_workbook(template, keep_links=False)
        sheet = workbook[COMBINED_SHEET]
        row_styles = [tuple(cell._style for cell in sheet[number]) for number in (2, 3)]
        widths = {column: dimension.width for dimension in sheet.column_dimensions.values()
                  for column in range(dimension.min, dimension.max + 1)}
        metadata = workbook[PRICING_METADATA_SHEET]
        for page in (sheet, metadata):
            page.delete_rows(2, page.max_row - 1)
            for number in list(page.row_dimensions):
                if number > 1:
                    del page.row_dimensions[number]
    else:
        workbook.remove(old_sheet)
        sheet = workbook.create_sheet(COMBINED_SHEET, 0)
        sheet.append(headers)
        metadata = None
    current_layout = headers in (PRODUCT_SERVICE_HEADERS, COLUMN_M_PRODUCT_SERVICE_HEADERS)
    if headers == PRODUCT_SERVICE_HEADERS and metadata is None:
        metadata = workbook.create_sheet(PRICING_METADATA_SHEET)
        metadata.sheet_state = "veryHidden"
        metadata.protection.sheet = True
        metadata.append(PRICING_METADATA_HEADERS)
    products = {item["id"]: item for item in data["inventory"]}
    uses = {}
    for group, rates in data["rate_groups"].items():
        for order, source in enumerate(rates, 1):
            rate = deepcopy(source)
            rate["price_mode"] = _rate_mode(rate, configuration)
            uses[rate["id"]] = (group, order, rate)
    for number, row in enumerate(legacy_rows, 2):
        values = dict(zip(COMPACT_HEADERS, row))
        product = products.get(values["Inventory ID"])
        records = [uses[identity] for identity in _unpack_uses(values["Rate ID"], "Rate ID") if identity]
        label = product_service_name(product, records)
        scalar_yield = _shared_yield(records)
        sell_price = product["sales_price"] if product else records[0][2]["price"]
        snapshot = {"product": product, "uses": [{"group": group, "order": order, "rate": rate}
                    for group, order, rate in records], "label": label, "yield": scalar_yield,
                    "sell_price": sell_price}
        saved = json.dumps(snapshot, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if len(saved) > 32767:
            raise ValidationError("A product's saved use data exceeds Excel's cell limit; reduce its number of uses before exporting.")
        values.update({"Product/Service": label, "Use yields": values["Yield"],
                       "Manufacturer": (product if product is not None else records[0][2]).get("manufacturer", ""),
                       "Firestopping groups": _pack_uses(firestopping_group_keys(product)) if product else None,
                       "Yield": scalar_yield, "Sell price": sell_price, "Saved values": saved})
        if current_layout:
            price_owner = product if product is not None else records[0][2]
            values["Supplier price"], values["Markup"] = _pricing_basis(
                price_owner.get("supplier_price"), price_owner.get("markup", 0), sell_price)
            values["Yield"] = _consolidated_yield(records, hide_empty=True)
        elif headers == CONSOLIDATED_PRODUCT_SERVICE_HEADERS:
            values["Yield"] = _consolidated_yield(records)
            values["Rate overrides"] = _consolidated_overrides(records, product)
        elif headers == POSITIONAL_PRODUCT_SERVICE_HEADERS:
            values.update(_public_use_values(product, [rate for _, _, rate in records]))
        sheet.append([values.get(header) for header in headers])
        if metadata is not None:
            key = _saved_row_key(saved)
            metadata.append((key, saved))
            sheet.cell(number, 1).comment = Comment(ROW_NOTE_PREFIX + key, "CLASSIFIRE", width=280, height=70)
        if template is not None:
            cells = [sheet.cell(number, column) for column in range(1, len(headers) + 1)]
            for cell, style in zip(cells, row_styles[number % 2]):
                cell._style = style
                if isinstance(cell.value, str):
                    cell.data_type = "s"
            # Wrap the current product's text using the template's column widths.
            lines = max(sum(max(1, math.ceil(len(line) / max(1, widths[cell.column] - 3)))
                            for line in str(cell.value or "").splitlines() or [""]) for cell in cells)
            sheet.row_dimensions[number].height = min(409, max(31, 16 * lines + 8))
    if template is not None:
        _format_template_preferences(workbook, headers)
        sheet.auto_filter.ref = sheet.dimensions
        sheet.print_area = sheet.dimensions
        return _serialize_exact(workbook, escape_text=True)
    widths_by_header = {"Product/Service": 64, "Manufacturer": 27, "Group": 29, "Firestopping groups": 34,
                        "Yield": 25, "Rate overrides": 27}
    widths = {get_column_letter(index): widths_by_header.get(header, 19) for index, header in enumerate(headers, 1)}
    numeric = tuple(headers.index(header) + 1 for header in ("Supplier price", "Sell price", "Yield"))
    modern = current_layout or headers in (CONSOLIDATED_PRODUCT_SERVICE_HEADERS, POSITIONAL_PRODUCT_SERVICE_HEADERS)
    _format_sheet(sheet, headers, widths, numeric_columns=numeric, percent_columns=(headers.index("Markup") + 1,),
                  freeze_panes="B2" if modern else "C2")
    last_visible = get_column_letter(len(visible))
    # The hidden snapshot must move with its row when ordering the catalogue.
    last_filter = get_column_letter(len(headers)) if current_layout or headers == CONSOLIDATED_PRODUCT_SERVICE_HEADERS else last_visible
    sheet.auto_filter.ref = f"A1:{last_filter}{sheet.max_row}"
    sheet.print_area = f"A1:{last_visible}{sheet.max_row}"
    editable, readonly = Protection(locked=False), Protection(locked=True)
    # Excel prevents sorting a protected range that includes a locked cell.
    # The current template keeps its metadata on a protected, hidden sheet.
    sheet.protection.sheet = metadata is None
    for flag in ("autoFilter", "sort", "insertRows", "deleteRows", "formatRows", "formatColumns", "selectLockedCells", "selectUnlockedCells"):
        setattr(sheet.protection, flag, False)
    protected = {"Yield unit", *headers[len(visible):]} if modern else {"Yield unit"}
    for column, header in enumerate(headers, 1):
        dimension = sheet.column_dimensions[get_column_letter(column)]
        dimension.protection = readonly if header in protected else editable
        dimension.hidden = column > len(visible)
    for row in sheet.iter_rows(min_row=2):
        for header, cell in zip(headers, row):
            cell.protection = readonly if header in protected else editable
        row[headers.index("Product/Service")].font = Font(name="Calibri", size=11, color="174D8D", bold=True)
        # Stored snapshots do not affect the visible row height.
        lines = max(sum(max(1, math.ceil(len(line) / max(1, widths[cell.column_letter] - 3)))
                        for line in str(cell.value or "").splitlines() or [""])
                    for cell in row[:len(visible)])
        sheet.row_dimensions[row[0].row].height = min(409, max(31, 16 * lines + 8))
    instructions = workbook["Instructions"]
    instructions.delete_rows(1, instructions.max_row)
    saved_values_instructions = (
        "Keep the CLASSIFIRE note on each existing Product/Service cell so the hidden record follows its row. "
        "Edit the cells in place or sort the entire table. To remove an entry, clear its editable values and keep its note. "
        "Enter new items in blank rows without copying notes."
        if metadata is not None else
        "Keep the hidden Saved values cell with its row. It preserves inventory and rate identities, source labels, item codes and other stored properties."
    )
    pricing_instructions = (
        "Sell price is Supplier price × (1 + Markup). If only Sell price changes, import works out Markup. "
        "For a positive Sell price with zero or blank Supplier price, the Sell price becomes Supplier price and Markup becomes 0%. "
        "If you also change Markup, enter a matching Sell price or leave Sell price blank to recalculate it."
        if current_layout else
        "Supplier markup recalculates Sell price from Supplier price and Markup. Choose Manual to enter Sell price directly. Standalone services use Sell price directly."
    )
    yield_instructions = (
        "A single nonnegative number applies to all uses with the same yield unit. Enter group = value entries for different yields or units. "
        "Use Blank to clear a group. For a second use of a group, use group #2. Omitted groups retain their yields in a named edit."
        if current_layout else
        "A single nonnegative number applies to all uses with the same yield unit. For different yields or units, enter group = value entries separated by semicolons. Use Blank or Empty text to preserve the distinct empty states. Omitted groups retain their yields in a named edit. Clear the whole cell to clear the yields."
    )
    for row in [
        ["CEASEFIRE PRICING LIBRARY", "Edit products and services"],
        ["Save changes", "Import previews this complete library. Review the changes, then Save pricing. Saved projects retain their own prices."],
        ["Product/Service", "One editable description supplies the displayed product and Estimator selection label."],
        ["Manufacturer", "Editable product metadata only. Linked uses follow their owning product. Clearing a previously entered manufacturer preserves an explicit blank; prices, quantities and yields are unchanged."],
        ["Prices", pricing_instructions],
        ["Yield", yield_instructions],
        ["Yield unit", "The estimator derives this reference from the group. Area coverage uses m² / unit and mastic uses m / unit. Groups without a yield remain blank."],
        ["Group", "Separate Estimates group keys with semicolons. Every linked use takes the product's Sell price. Existing uses retain their names, order and yields. A new use takes the Product/Service name and inherits a shared yield when its unit matches. Names must be unique within each group."],
        ["Firestopping groups", "Firestopping Calculator group keys are separated by semicolons. These assignments control which product dropdowns contain the item. Leave blank to remove the product from all Firestopping dropdowns."],
        ["Width, Length and Area", "Firestopping uses these product dimensions and area directly. Values are millimetres and square metres."],
        ["Add or remove", "Add a new product with Product/Service and its pricing and groups. To remove an entry, clear its visible editable cells."],
        ["Saved values", saved_values_instructions],
        ["Compatibility", "Earlier workbook formats can still be imported. Linked uses take the product's Sell price. Use values only. Formulas, macros and external links are rejected."],
        ["Group keys", "Use the exact supported group keys below."],
        *[[group, "Yield required" if rule["yield_column"] else "Yield not used"]
          for group, rule in data["rate_group_rules"].items()],
        ["Firestopping group keys", "Use the exact key in the first column; the second column is its dropdown label."],
        *[[group["key"], group["label"]] for group in FIRESTOPPING_GROUPS],
    ]:
        instructions.append(row)
    _format_sheet(instructions, (), {"A": 29, "B": 115}, freeze_panes="A2")
    for row in range(2, 14):
        instructions.row_dimensions[row].height = 61
    instructions.auto_filter.ref = None
    for page in workbook:
        for row in page:
            for cell in row:
                if isinstance(cell.value, str):
                    cell.data_type = "s"
    return _serialize_exact(workbook, escape_text=True)


def _preflight(payload, filename):
    if not isinstance(filename, str) or not filename.lower().endswith(".xlsx"):
        raise ValidationError("Import an .xlsx pricing workbook exported by ESTIMATOR.")
    if not isinstance(payload, bytes) or not payload or len(payload) > MAX_FILE_BYTES:
        raise ValidationError("Pricing workbooks must be nonempty and no larger than 5 MB.")
    try:
        with ZipFile(BytesIO(payload)) as archive:
            entries = archive.infolist()
            names = [entry.filename for entry in entries]
            if len(entries) > MAX_PARTS or len(names) != len(set(names)):
                raise ValidationError("Workbook has too many or duplicate ZIP parts.")
            if sum(entry.file_size for entry in entries) > MAX_EXPANDED_BYTES:
                raise ValidationError("Workbook expands beyond the 20 MB limit.")
            if "xl/workbook.xml" not in names or "[Content_Types].xml" not in names:
                raise ValidationError("This is not an Excel .xlsx workbook.")
            workbook_xml = archive.read("xl/workbook.xml")
            if b"\x00" in workbook_xml or b"<!DOCTYPE" in workbook_xml.upper() or b"<!ENTITY" in workbook_xml.upper():
                raise ValidationError("XML declarations with entities are not supported.")
            sheet_names = {element.attrib.get("name") for element in ET.fromstring(workbook_xml).iter()
                           if element.tag.rsplit("}", 1)[-1] == "sheet"}
            max_rows = 2 * MAX_ROWS if COMBINED_SHEET in sheet_names else MAX_ROWS
            for entry in entries:
                name = entry.filename.lower()
                if entry.flag_bits & 1 or ".." in name.split("/") or name.startswith(("/", "\\")):
                    raise ValidationError("Encrypted or unsafe workbook ZIP parts are not supported.")
                if any(part in name for part in ("vbaproject", "macrosheet", "externallink", "activex", "embeddings/")):
                    raise ValidationError("Macros, embedded objects and external links are not allowed in pricing workbooks.")
                if not name.endswith((".xml", ".rels")):
                    continue
                content = archive.read(entry)
                if b"\x00" in content or b"<!DOCTYPE" in content.upper() or b"<!ENTITY" in content.upper():
                    raise ValidationError("XML declarations with entities are not supported.")
                root = ET.fromstring(content)
                worksheet_rows = 0
                for element in root.iter():
                    local = element.tag.rsplit("}", 1)[-1]
                    if local == "Relationship":
                        target = element.attrib.get("Target", "")
                        relation = element.attrib.get("Type", "").lower()
                        if element.attrib.get("TargetMode", "").lower() == "external" or "://" in target or target.startswith("//"):
                            raise ValidationError("External links are not allowed in pricing workbooks.")
                        if any(token in relation for token in ("vbaproject", "macrosheet", "oleobject", "activex")):
                            raise ValidationError("Macros and embedded objects are not supported.")
                    if local in {"Override", "Default"} and any(token in element.attrib.get("ContentType", "").lower() for token in ("macroenabled", "vba", "macrosheet")):
                        raise ValidationError("Macro-enabled workbooks are not supported.")
                    if local == "f":
                        raise ValidationError("Excel formulas are not supported. Replace formulas with values before importing.")
                    if name.startswith("xl/worksheets/") and local == "row":
                        worksheet_rows += 1
                        row_index = element.attrib.get("r", str(worksheet_rows))
                        if (worksheet_rows > max_rows + 1 or not row_index.isdigit()
                                or not 1 <= int(row_index) <= max_rows + 1):
                            raise ValidationError(f"A pricing sheet must have at most {max_rows:,} rows.")
                    if name.startswith("xl/worksheets/") and local == "c":
                        address = element.attrib.get("r", "")
                        match = re.fullmatch(r"([A-Z]{1,3})([1-9][0-9]*)", address)
                        # Schedule imports share this ZIP/XML check and can use
                        # columns through Z. Each importer validates its own
                        # exact headers after this broad resource bound.
                        max_columns = len(VERBOSE_PRODUCT_SERVICE_HEADERS) if COMBINED_SHEET in sheet_names else 26
                        if not match or int(match.group(2)) > max_rows + 1 or column_index_from_string(match.group(1)) > max_columns:
                            raise ValidationError(f"A pricing sheet must have at most {max_rows:,} rows and only the provided columns.")
    except ValidationError:
        raise
    except (BadZipFile, ET.ParseError, KeyError, RuntimeError, ValueError, OSError, NotImplementedError) as error:
        raise ValidationError("The workbook is damaged or is not a supported .xlsx file.") from error


def _decode_excel_text(value):
    # Decode once: _x005F_x000D_ means literal "_x000D_", not CR.
    value = _TEXT_ESCAPE.sub(lambda match: chr(int(match[1], 16)), value)
    if any(0xD800 <= ord(character) <= 0xDFFF for character in value):
        try:
            value = value.encode("utf-16-le", errors="surrogatepass").decode("utf-16-le")
        except UnicodeError as error:
            raise ValidationError("Workbook text contains an invalid Unicode escape.") from error
    if any((ord(character) < 32 and character not in "\n\r\t") or ord(character) in (0xFFFE, 0xFFFF)
           for character in value):
        raise ValidationError("Workbook text contains unsupported control characters.")
    return value


def _pricing_row_notes(archive, sheet_path, namespace, text_value):
    directory, filename = posixpath.split(sheet_path)
    relationships_path = posixpath.join(directory, "_rels", filename + ".rels")
    if relationships_path not in archive.namelist():
        return {}
    relationships = ET.fromstring(archive.read(relationships_path))
    targets = [relation.attrib["Target"] for relation in relationships
               if relation.attrib.get("Type", "").endswith("/comments")]
    if not targets:
        return {}
    if len(targets) != 1:
        raise ValidationError("The pricing sheet must have only one set of Excel notes.")
    path = posixpath.normpath(posixpath.join(directory, targets[0])).lstrip("/")
    if not path.startswith("xl/") or not path.lower().endswith(".xml"):
        raise ValidationError("The pricing sheet has an invalid Excel notes file.")
    document = ET.fromstring(archive.read(path))
    row_keys = {}
    for note in document.findall(namespace + "commentList/" + namespace + "comment"):
        contents = note.find(namespace + "text")
        value = text_value(contents).replace("\r\n", "\n") if contents is not None else ""
        if not value.startswith(ROW_NOTE_PREFIX):
            continue
        address = re.fullmatch(r"A([1-9][0-9]{0,4})", note.attrib.get("ref", ""))
        key = value.removeprefix(ROW_NOTE_PREFIX).strip()
        if address is None or not _ROW_KEY.fullmatch(key):
            raise ValidationError("A CLASSIFIRE row note was altered or moved outside its Product/Service cell.")
        number = int(address[1])
        if not 2 <= number <= 2 * MAX_ROWS + 1 or number in row_keys:
            raise ValidationError("A CLASSIFIRE row note has an invalid or duplicate cell address.")
        row_keys[number] = key
    return row_keys


def _pricing_text_cells(payload):
    """Read raw text before openpyxl removes some shared-string escapes.

    This runs only after ZIP/XML preflight. Numbers, formulas and worksheet
    structure remain the responsibility of openpyxl and the existing parser.
    """
    namespace = f"{{{XML_NS}}}"
    relationship_id = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"

    def text_value(container):
        # Rich-text runs are displayed text; phonetic annotations are not.
        pieces = []
        for child in container:
            if child.tag == namespace + "t":
                pieces.append(_decode_excel_text(child.text or ""))
            elif child.tag == namespace + "r":
                pieces.extend(_decode_excel_text(text.text or "") for text in child if text.tag == namespace + "t")
        return "".join(pieces)

    with ZipFile(BytesIO(payload)) as archive:
        relationships = ET.fromstring(archive.read("xl/_rels/workbook.xml.rels"))
        parts = {relation.attrib["Id"]: (
            relation.attrib.get("Type", ""),
            posixpath.normpath(posixpath.join("xl", relation.attrib["Target"])).lstrip("/"))
            for relation in relationships}
        shared = []
        for kind, path in parts.values():
            if kind.endswith("/sharedStrings"):
                shared = [text_value(item) for item in ET.fromstring(archive.read(path))
                          if item.tag == namespace + "si"]
        result, row_keys = {}, {}
        document = ET.fromstring(archive.read("xl/workbook.xml"))
        sheets = document.findall(namespace + "sheets/" + namespace + "sheet")
        has_metadata = any(sheet.attrib["name"] == PRICING_METADATA_SHEET for sheet in sheets)
        for sheet in sheets:
            kind, path = parts[sheet.attrib[relationship_id]]
            if not kind.endswith("/worksheet"):
                continue
            values, seen = {}, set()
            for cell in ET.fromstring(archive.read(path)).iter(namespace + "c"):
                address = cell.attrib["r"]
                if address in seen:
                    raise ValidationError("A pricing sheet must not contain duplicate cell addresses.")
                seen.add(address)
                if cell.attrib.get("t") == "s":
                    index = cell.find(namespace + "v")
                    if index is not None:
                        if not re.fullmatch(r"[0-9]+", index.text or "") or int(index.text) >= len(shared):
                            raise ValidationError("Workbook contains an invalid shared text reference.")
                        values[address] = shared[int(index.text)]
                elif cell.attrib.get("t") == "inlineStr":
                    inline = cell.find(namespace + "is")
                    if inline is not None:
                        values[address] = text_value(inline)
                elif cell.attrib.get("t") == "str":
                    text = cell.find(namespace + "v")
                    if text is not None:
                        values[address] = _decode_excel_text(text.text or "")
            name = sheet.attrib["name"]
            result[name] = values
            if name == COMBINED_SHEET and has_metadata:
                row_keys = _pricing_row_notes(archive, path, namespace, text_value)
        return result, row_keys


def _text_rows(sheet, text_cells):
    for number, row in enumerate(sheet.iter_rows(values_only=True), 1):
        yield tuple(text_cells.get(f"{get_column_letter(column)}{number}", value)
                    for column, value in enumerate(row, 1))


def _rows(sheet, headers, *, max_rows=MAX_ROWS, text_cells=None):
    # The optional OOXML dimension is absent in some valid editors' output,
    # and may be stale after a list edit. Derive it from actual bounded cells
    # so a missing dimension cannot fail or a small one silently truncate data.
    sheet.reset_dimensions()
    try:
        sheet.calculate_dimension(force=True)
    except (UnboundLocalError, IndexError) as error:
        raise ValidationError(f"{sheet.title} must contain the exported template headers.") from error
    if sheet.max_row > max_rows + 1 or sheet.max_column > len(headers):
        raise ValidationError(f"{sheet.title} has too many rows or unexpected columns.")
    rows = _text_rows(sheet, text_cells or {})
    actual = tuple(next(rows, ()))
    if actual != tuple(headers):
        raise ValidationError(f"{sheet.title} headers must match the exported template exactly.")
    for row_number, values in enumerate(rows, 2):
        if all(value in (None, "") for value in values):
            continue
        yield row_number, dict(zip(headers, values))


@lru_cache(maxsize=1)
def _bundled_pricing_rows():
    """Identify the distributed workbook's visible prices and unused row notes."""
    from .active_pricing import DEFAULT_PRICING_WORKBOOK

    workbook = load_workbook(DEFAULT_PRICING_WORKBOOK, keep_links=False)
    try:
        prices = {
            label.comment.text.removeprefix(ROW_NOTE_PREFIX): (supplier.value, markup.value, sell.value)
            for label, supplier, markup, sell in workbook[COMBINED_SHEET].iter_rows(min_row=2, max_col=4)
            if label.comment is not None
        }
        keys = {key for (key,) in workbook[PRICING_METADATA_SHEET].iter_rows(min_row=2, max_col=1, values_only=True)}
        return prices, keys - prices.keys()
    finally:
        workbook.close()


def _pricing_saved_rows(sheet, text_cells, row_keys):
    snapshots = {}
    for position, row in _rows(sheet, PRICING_METADATA_HEADERS, max_rows=2 * MAX_ROWS, text_cells=text_cells):
        key, raw = row["Row key"], row["Saved values"]
        if (not isinstance(key, str) or not _ROW_KEY.fullmatch(key)
                or not isinstance(raw, str) or len(raw) > 32767
                or _saved_row_key(raw) != key or key in snapshots):
            raise ValidationError(f"{PRICING_METADATA_SHEET} row {position}: Invalid or duplicate saved values.")
        snapshots[key] = (position, raw)

    saved_rows, used_keys = {}, set()
    for number, key in row_keys.items():
        if key not in snapshots or key in used_keys:
            raise ValidationError(f"{COMBINED_SHEET} row {number}: Unknown or duplicate CLASSIFIRE row note.")
        saved_rows[number] = snapshots[key]
        used_keys.add(key)
    unused_keys = snapshots.keys() - used_keys
    template_prices = {}
    prices, bundled_unused = _bundled_pricing_rows()
    # Use the distributed template's original visible prices to detect edits.
    if snapshots.keys() == prices.keys() | bundled_unused and bundled_unused <= unused_keys:
        template_prices = {number: prices[key] for number, key in row_keys.items() if key in prices}
        unused_keys -= bundled_unused
    elif _PRE_CLEANUP_ORPHAN in unused_keys and hashlib.sha256(
        "".join(sorted(snapshots)).encode("ascii")
    ).hexdigest() == _PRE_CLEANUP_TEMPLATE:
        from .active_pricing import retired_pricing_template_prices

        retired_prices = retired_pricing_template_prices()
        for number, key in row_keys.items():
            if key in prices:
                template_prices[number] = prices[key]
            else:
                # The user may have assigned a formerly unused product to a
                # group or edited its price before importing the earlier file.
                product_id = json.loads(snapshots[key][1])["product"]["id"]
                if product_id in retired_prices:
                    template_prices[number] = tuple(retired_prices[product_id])
        unused_keys.discard(_PRE_CLEANUP_ORPHAN)
    return saved_rows, bool(unused_keys), template_prices


def _pricing_rows(workbook, text_cells, row_keys):
    """Adapt supported file layouts to the existing business parser."""
    names = set(workbook.sheetnames)
    if {"Inventory", "Rates"}.issubset(names) and not names - {"Inventory", "Rates", "Instructions"}:
        return (list(_rows(workbook["Inventory"], INVENTORY_HEADERS, text_cells=text_cells.get("Inventory"))),
                list(_rows(workbook["Rates"], RATE_HEADERS, text_cells=text_cells.get("Rates"))))
    if COMBINED_SHEET not in names or names - {COMBINED_SHEET, "Instructions", PRICING_METADATA_SHEET}:
        raise ValidationError("Use the Inventory & Rates sheet, or the earlier Inventory and Rates sheets, with only an optional Instructions sheet.")
    sheet = workbook[COMBINED_SHEET]
    sheet.reset_dimensions()
    sheet_text = text_cells.get(COMBINED_SHEET, {})
    headers = tuple(next(_text_rows(sheet, sheet_text), ()))
    if headers == PRODUCT_SERVICE_HEADERS:
        if PRICING_METADATA_SHEET not in names:
            raise ValidationError("This pricing workbook is missing the CLASSIFIRE Metadata sheet. Re-export the workbook and keep all sheets.")
        saved_rows, missing_row_notes, template_prices = _pricing_saved_rows(
            workbook[PRICING_METADATA_SHEET], text_cells.get(PRICING_METADATA_SHEET), row_keys)
        return _product_service_rows(sheet, sheet_text, headers, saved_rows=saved_rows,
                                     missing_row_notes=missing_row_notes, template_prices=template_prices)
    if PRICING_METADATA_SHEET in names:
        raise ValidationError("Inventory & Rates headers must match the exported CLASSIFIRE template.")
    if headers in (COLUMN_M_PRODUCT_SERVICE_HEADERS, CONSOLIDATED_PRODUCT_SERVICE_HEADERS,
                   POSITIONAL_PRODUCT_SERVICE_HEADERS, VERBOSE_PRODUCT_SERVICE_HEADERS,
                   PRE_MANUFACTURER_PRODUCT_SERVICE_HEADERS, LEGACY_PRODUCT_SERVICE_HEADERS):
        return _product_service_rows(sheet, sheet_text, headers)
    if headers in (COMPACT_HEADERS, LEGACY_COMPACT_HEADERS):
        return _compact_rows(sheet, sheet_text, headers)
    inventory, uses, orders = [], [], set()
    for number, row in _rows(workbook[COMBINED_SHEET], COMBINED_HEADERS, max_rows=2 * MAX_ROWS, text_cells=sheet_text):
        kind = row["Row type"]
        if kind not in ("Inventory", "Use"):
            raise ValidationError(f"{COMBINED_SHEET} row {number}: Row type must be Inventory or Use.")
        mapping = _INVENTORY_COLUMNS if kind == "Inventory" else _USE_COLUMNS
        allowed = {"Row type", *mapping.values()} | ({"Use order"} if kind == "Use" else set())
        unexpected = [header for header, value in row.items() if header not in allowed and value not in (None, "")]
        if unexpected:
            raise ValidationError(f"{COMBINED_SHEET} row {number}: {', '.join(unexpected)} must be blank on an {kind} row.")
        record = {header: row[column] for header, column in mapping.items()}
        if kind == "Inventory":
            inventory.append((number, record))
        else:
            order = row["Use order"]
            if order not in (None, ""):
                order = _number(order, f"{COMBINED_SHEET} row {number} Use order", minimum=1)
                if order != int(order) or order > MAX_ROWS:
                    raise ValidationError(f"{COMBINED_SHEET} row {number}: Use order must be a whole number from 1 to {MAX_ROWS}.")
                key = (row["Group"], order)
                if key in orders:
                    raise ValidationError(f"{COMBINED_SHEET} row {number}: Duplicate Use order in {row['Group']}.")
                orders.add(key)
            else:
                order = None
            uses.append((order, number, record))
        if len(inventory) > MAX_ROWS or len(uses) > MAX_ROWS:
            raise ValidationError(f"The library must have at most {MAX_ROWS:,} Inventory rows and {MAX_ROWS:,} Use rows.")
    # Each group keeps its own sequence. Blank orders append in file order;
    # this permits new uses without renumbering existing choices.
    uses.sort(key=lambda item: (item[0] is None, item[0] or 0, item[1]))
    return inventory, [(number, row) for _, number, row in uses]


def _compact_rows(sheet, text_cells, headers=COMPACT_HEADERS):
    return _expand_compact_rows(_rows(sheet, headers, max_rows=2 * MAX_ROWS, text_cells=text_cells))


def _expand_compact_rows(rows):
    inventory, uses, orders = [], [], set()
    # Yield unit is an output column, including in older editable-unit files.
    # Ignore it rather than requiring edits to locked cells when uses change.
    vector_headers = LEGACY_USE_VECTOR_HEADERS
    for number, row in rows:
        label = f"{COMBINED_SHEET} row {number}"
        has_product = any(row[header] not in (None, "") for header in INVENTORY_HEADERS)
        has_uses = any(row[header] not in (None, "") for header in vector_headers)
        record = {header: row[header] for header in INVENTORY_HEADERS}
        if has_product:
            # A compact row declares this product and its own uses together;
            # generate one shared identity, never infer links to another row.
            if has_uses and record["Inventory ID"] in (None, ""):
                record["Inventory ID"] = f"inv_{uuid4().hex}"
            inventory.append((number, record))
        if len(inventory) > MAX_ROWS:
            raise ValidationError(f"The library must have at most {MAX_ROWS:,} products and {MAX_ROWS:,} uses after expansion.")
        if not has_uses:
            continue
        vectors = {header: _unpack_uses(row[header], f"{label} {header}") for header in vector_headers}
        counts = {header: len(values) for header, values in vectors.items()}
        if len(set(counts.values())) != 1:
            details = ", ".join(f"{header}={count}" for header, count in counts.items())
            raise ValidationError(f"{label}: all use lists must have the same number of entries, including empty slots ({details}).")
        count = counts["Group"]
        if len(uses) + count > MAX_ROWS:
            raise ValidationError(f"The library must have at most {MAX_ROWS:,} products and {MAX_ROWS:,} uses after expansion.")
        for index in range(count):
            use_label = f"{label} use {index + 1}"
            use = {header: vectors[column][index] for header, column in _COMPACT_USE_COLUMNS.items()}
            for header in ("Group", "Price source", "Yield type", "Rate ID"):
                if isinstance(use[header], str):
                    use[header] = use[header].strip()
            use["Inventory ID"] = record["Inventory ID"] if has_product else None
            for header in ("Unit sell rate", "Yield"):
                use[header] = _use_number(use[header], f"{use_label} {header}")
            order = _use_number(vectors["Use order"][index], f"{use_label} Use order")
            if order is not None:
                order = _number(order, f"{use_label} Use order", minimum=1)
                if order != int(order) or order > MAX_ROWS:
                    raise ValidationError(f"{use_label}: Use order must be a whole number from 1 to {MAX_ROWS}.")
                key = (use["Group"], order)
                if key in orders:
                    raise ValidationError(f"{use_label}: Duplicate Use order in {use['Group']}.")
                orders.add(key)
            uses.append((order, number, index, use))
    uses.sort(key=lambda item: (item[0] is None, item[0] or 0, item[1], item[2]))
    return inventory, [(number, row) for _, number, _, row in uses]


def _saved_values_object(pairs):
    value = {}
    for key, child in pairs:
        if key in value:
            raise ValidationError("Saved pricing values contain duplicate JSON fields.")
        value[key] = child
    return value


def _validate_saved_tree(value):
    # Leave room for the surrounding estimate/configuration in a portable
    # project, whose total nesting is bounded at 32 levels.
    pending = [(value, 0)]
    while pending:
        item, depth = pending.pop()
        if depth > 24:
            raise ValidationError("Saved pricing values contain excessively nested data.")
        if isinstance(item, dict):
            pending.extend((child, depth + 1) for child in item.values())
            pending.extend((key, depth + 1) for key in item)
        elif isinstance(item, list):
            pending.extend((child, depth + 1) for child in item)
        elif isinstance(item, float) and not math.isfinite(item):
            raise ValidationError("Saved pricing values must contain finite numbers.")
        elif isinstance(item, str) and any(0xD800 <= ord(character) <= 0xDFFF for character in item):
            raise ValidationError("Saved pricing values contain invalid Unicode.")


def _edited_use_columns(row, product, uses, count, label):
    """Compare visible vectors with their exported snapshot before applying group edits."""
    expected = _public_use_values(product, [use["rate"] for use in uses])
    edits = {}
    for header in EDITABLE_USE_HEADERS:
        values = _unpack_uses(row[header], f"{label} {header}")
        original = _unpack_uses(expected[header], f"{label} saved {header}")
        if header != "Price source":
            def number(value):
                return value if header == "Use yields" and value == "Empty text" else _use_number(value, f"{label} {header}")
            values = [number(value) for value in values]
            original = [number(value) for value in original]
        for index, original_value in enumerate(original[:len(values)]):
            values[index] = _excel_precision(values[index], original_value)
        if values == original:
            continue
        if values == [None]:
            values = [None] * count
        if len(values) != count:
            raise ValidationError(f"{label}: {header} needs one entry per Group, including empty slots.")
        edits[header] = values
    return edits


def _yield_cell_value(value, label):
    token = value.strip().casefold() if isinstance(value, str) else value
    if token == "empty text":
        return "Empty text"
    if token in (None, "", "blank"):
        return None
    return _number(_use_number(value, label), label)


def _named_use_values(value, label, *, for_yield=False):
    if value in (None, ""):
        return {}
    if not isinstance(value, str):
        raise ValidationError(f"{label}: Enter group = value for each use.")
    result = {}
    for entry in value.split(";"):
        key, separator, raw_value = entry.partition("=")
        match = re.fullmatch(r"([a-z][a-z0-9_-]*)(?:\s+#([1-9][0-9]*))?", key.strip().lower())
        if not separator or not raw_value.strip() or not match:
            raise ValidationError(f"{label}: Enter group = value, separated by semicolons. Use group #2 for a second use.")
        group, occurrence = match.groups()
        key = group if occurrence in (None, "1") else f"{group} #{occurrence}"
        if key in result:
            raise ValidationError(f"{label}: {key} is listed more than once.")
        value_label = f"{label} ({key})"
        raw = raw_value.strip()
        result[key] = (_yield_cell_value(raw, value_label) if for_yield
                       else _number(_use_number(raw, value_label), value_label))
    return result


def _named_use_changes(values, previous, allowed, label):
    if values == previous:
        return None
    if values.keys() - allowed:
        raise ValidationError(f"{label}: Use only groups on this row that support the field.")
    return values


def _consolidated_use_edits(row, product, uses, groups, rules, label, *, hide_empty=False):
    records = [(use["group"], use["order"], use["rate"]) for use in uses]
    keys = list(_group_use_keys(groups))
    override_edits = None
    if "Rate overrides" in row:
        override_label = f"{label} Rate overrides"
        overrides = _named_use_values(row["Rate overrides"], override_label)
        if uses and product is None and overrides:
            raise ValidationError(f"{override_label}: Edit Sell price for a standalone service.")
        original_overrides = _named_use_values(_consolidated_overrides(records, product), override_label)
        override_edits = _named_use_changes(overrides, original_overrides, set(keys), override_label)
    entered = row["Yield"]
    original = _consolidated_yield(records, hide_empty=hide_empty)
    yield_label = f"{label} Yield"
    if isinstance(entered, str) and "=" in entered:
        named = _named_use_values(entered, yield_label, for_yield=True)
        original_named = (_named_use_values(original, yield_label, for_yield=True)
                          if isinstance(original, str) and "=" in original else {})
        allowed = {key for key, group in zip(keys, groups) if rules[group]["yield_column"]}
        yield_edits = _named_use_changes(named, original_named, allowed, yield_label)
        if hide_empty and yield_edits is not None:
            source_keys = _group_use_keys(group for group, _, _ in records)
            original_empty = {key for key, (group, _, rate) in zip(source_keys, records)
                              if yield_unit(group, rate) and rate.get("yield") == ""}
            yield_edits = {key: value for key, value in yield_edits.items()
                           if key not in original_empty or value is not None}
        return keys, override_edits, yield_edits, None, False
    scalar = _yield_cell_value(entered, yield_label)
    changed = _excel_precision(scalar, original) != original
    return keys, override_edits, None, scalar, changed


def _product_service_rows(sheet, text_cells, headers, *, saved_rows=None, missing_row_notes=False, template_prices=None):
    """Expand the simple view using hidden per-use data as its lossless base."""
    prepared, metadata = [], {}
    reference = effective_catalog({})
    rules = reference["rate_group_rules"]
    snapshots = {**reference, "inventory": [], "rate_groups": {group: [] for group in rules}}
    rows = []
    current_layout = headers in (PRODUCT_SERVICE_HEADERS, COLUMN_M_PRODUCT_SERVICE_HEADERS)
    consolidated = current_layout or headers == CONSOLIDATED_PRODUCT_SERVICE_HEADERS
    positional = headers == POSITIONAL_PRODUCT_SERVICE_HEADERS
    modern = consolidated or positional
    editable = set(headers) - {"Yield unit", "Saved values", "Inventory ID", "Rate ID"} if modern else set(headers) - {"Yield unit"}
    for number, row in _rows(sheet, headers, max_rows=2 * MAX_ROWS, text_cells=text_cells):
        if all(row[header] in (None, "") for header in editable):
            continue
        label = f"{COMBINED_SHEET} row {number}"
        raw_saved = row.get("Saved values")
        if saved_rows is not None:
            stored = saved_rows.get(number)
            if stored is None and missing_row_notes:
                raise ValidationError(f"{label}: CLASSIFIRE row notes are missing. Keep the note on each existing "
                                      "Product/Service cell. To remove an entry when adding new rows, clear its values "
                                      "and keep its note.")
            raw_saved = stored[1] if stored is not None else None
        if raw_saved not in (None, ""):
            if not isinstance(raw_saved, str) or len(raw_saved) > 32767:
                raise ValidationError(f"{label}: Invalid saved values.")
            try:
                saved = json.loads(raw_saved, object_pairs_hook=_saved_values_object)
            except (ValueError, RecursionError) as error:
                raise ValidationError(f"{label}: Invalid saved values.") from error
            _validate_saved_tree(saved)
            if (not isinstance(saved, dict) or set(saved) != {"product", "uses", "label", "yield", "sell_price"}
                    or saved["product"] is not None and not isinstance(saved["product"], dict)
                    or not isinstance(saved["uses"], list) or len(saved["uses"]) > MAX_ROWS
                    or any(not isinstance(use, dict) or set(use) != {"group", "order", "rate"}
                           or not isinstance(use["rate"], dict) for use in saved["uses"])):
                raise ValidationError(f"{label}: Invalid saved product or use data.")
        else:
            saved = {"product": None, "uses": [], "label": None, "yield": None, "sell_price": None}
        if raw_saved not in (None, ""):
            _text(saved["label"], f"{label} saved Product/Service")
            _number(saved["sell_price"], f"{label} saved Sell price")
            if saved["yield"] not in (None, "Empty text", "Mixed"):
                _number(saved["yield"], f"{label} saved Yield")
            if saved["product"] is not None:
                snapshots["inventory"].append(saved["product"])
            for use in saved["uses"]:
                if not isinstance(use["group"], str) or use["group"] not in rules:
                    raise ValidationError(f"{label}: Invalid saved Group.")
                order = _number(use["order"], f"{label} saved Use order", minimum=1)
                if order != int(order) or order > MAX_ROWS:
                    raise ValidationError(f"{label}: Invalid saved Use order.")
                snapshots["rate_groups"][use["group"]].append(use["rate"])
        rows.append((number, row, saved))
    # Source snapshots are untrusted file data too. Validate the complete set
    # before accessing nested properties or reconciling any visible edits.
    validate_catalog(snapshots)
    for number, row, saved in rows:
        label = f"{COMBINED_SHEET} row {number}"
        source_product = saved["product"]
        existing_uses = saved["uses"]
        if positional and row["Saved values"] not in (None, ""):
            inventory_id = source_product["id"] if source_product else None
            rate_ids = [use["rate"]["id"] for use in existing_uses] or [None]
            if (row["Inventory ID"] != inventory_id
                    or _unpack_uses(row["Rate ID"], f"{label} Rate ID") != rate_ids):
                raise ValidationError(f"{label}: Keep the exported Inventory ID and Rate ID cells with their saved row.")
        legacy = {header: row.get(header) for header in COMPACT_HEADERS}
        legacy["Yield"] = None if modern else row["Use yields"]
        product_label = _text(row["Product/Service"] or product_service_name(source_product,
                    [use["rate"] for use in existing_uses]) or row.get("Product name"), f"{label} Product/Service")
        standalone = bool(existing_uses) and source_product is None
        unchanged_template_prices = None
        if current_layout:
            previous = existing_uses[0]["rate"] if standalone else source_product
            original_prices = template_prices.get(number) if template_prices else None
            prices = _edited_product_prices(row, previous, saved["sell_price"], label,
                                           original_prices)
            if original_prices and (prices is None or prices == original_prices):
                unchanged_template_prices = original_prices
            if prices is None:
                legacy["Supplier price"] = previous.get("supplier_price")
                legacy["Markup"] = previous.get("markup", 0)
                legacy["Sell price"] = saved["sell_price"]
                if source_product is not None:
                    legacy["Pricing mode"] = ("Manual" if source_product["pricing_mode"] == "manual" else "Supplier markup")
            else:
                legacy["Supplier price"], legacy["Markup"], legacy["Sell price"] = prices
                legacy["Pricing mode"] = "Supplier markup"
        else:
            prices = None
        manufacturer = None
        if "Manufacturer" in row:
            entered_manufacturer = _text(row["Manufacturer"], f"{label} Manufacturer", optional=True, limit=200)
            manufacturer_owner = source_product if source_product is not None else (existing_uses[0]["rate"] if existing_uses else {})
            if entered_manufacturer or "manufacturer" in manufacturer_owner:
                manufacturer = entered_manufacturer
        if standalone:
            # Its single visible price belongs to the rate, not to a new product.
            legacy["Sell price"] = None
            if modern:
                for header in ("Supplier price", "Markup", "Pricing mode", *CALCULATOR_PROPERTY_HEADERS):
                    legacy[header] = None
        elif modern and source_product:
            legacy.update({"Item code": source_product.get("item_code", ""), "Product name": source_product["name"],
                           "Sales description": source_product["sales_description"], "Inventory ID": source_product["id"]})
        elif source_product is None and (modern or all(row[key] in (None, "") for key in ("Product name", "Inventory ID", "Pricing mode"))):
            legacy.update({"Product name": product_label, "Sales description": product_label,
                           "Pricing mode": legacy["Pricing mode"] or ("Supplier markup" if legacy["Supplier price"] is not None else "Manual"),
                           "Markup": 0 if legacy["Markup"] is None else legacy["Markup"]})
        groups = [value.strip() if isinstance(value, str) else value
                  for value in _unpack_uses(row["Group"], f"{label} Group")]
        if groups == [None] or groups == [""]:
            groups = []
        if any(group not in rules for group in groups):
            raise ValidationError(f"{label}: Unknown Group; use an exact group key from Instructions.")
        firestopping_groups = None
        if "Firestopping groups" in row:
            firestopping_groups = [canonical_firestopping_group(value.strip()) if isinstance(value, str) else value
                                   for value in _unpack_uses(row["Firestopping groups"], f"{label} Firestopping groups")]
            if firestopping_groups in ([None], [""]):
                firestopping_groups = []
            supported = {group["key"] for group in FIRESTOPPING_GROUPS}
            if any(group not in supported for group in firestopping_groups):
                raise ValidationError(f"{label}: Unknown Firestopping group; use an exact key from Instructions.")
            if len(set(firestopping_groups)) != len(firestopping_groups):
                raise ValidationError(f"{label}: Firestopping groups must not contain duplicates.")
            if standalone and firestopping_groups:
                raise ValidationError(f"{label}: Firestopping groups require an inventory product.")
        prior_groups = [use["group"] for use in existing_uses]
        hidden_uses = not modern and any(row[key] not in (None, "") for key in ("Selection name", "Rate ID", "Price source"))
        edits = _edited_use_columns(row, source_product, existing_uses, len(groups), label) if positional else {}
        if consolidated:
            keys, override_edits, yield_edits, scalar, changed_yield = _consolidated_use_edits(
                row, source_product, existing_uses, groups, rules, label, hide_empty=current_layout)
        else:
            scalar = row["Yield"]
            changed_yield = _excel_precision(scalar, saved["yield"]) != saved["yield"]
        if changed_yield:
            if "Use yields" in edits:
                raise ValidationError(f"{label}: Edit either Yield or Use yields, using one method per row.")
            if scalar == "Mixed":
                raise ValidationError(f"{label}: Mixed preserves existing differing yields; enter a number or clear Yield to change it.")
            units = {yield_unit(group, {"uses_yield": bool(rules[group]["yield_column"])}) for group in groups}
            units.discard("")
            incompatible_units = len(units) > 1 and (not consolidated or isinstance(scalar, (int, float)))
            if incompatible_units:
                guidance = "Enter separate group = value entries in Yield." if consolidated else "Edit each value in Use yields."
                raise ValidationError(f"{label}: These uses have incompatible yield units. {guidance}")
            if not units and scalar not in (None, ""):
                raise ValidationError(f"{label}: These groups do not use a yield.")
            if scalar not in (None, "", "Empty text"):
                _number(scalar, f"{label} Yield")
        if existing_uses and groups != prior_groups or not hidden_uses:
            remaining = list(existing_uses)
            vectors = {header: [] for header in LEGACY_USE_VECTOR_HEADERS}
            for index, group in enumerate(groups):
                original = next((use for use in remaining if use["group"] == group), None)
                if original:
                    remaining.remove(original)
                    rate = original["rate"]
                    values = {"Group": group, "Selection name": rate["name"], "Price source": rate["price_mode"].title(),
                              "Sell rate": rate["price"], "Yield type": _yield_type(rate.get("yield"), bool(rules[group]["yield_column"])),
                              "Yield": rate.get("yield") if isinstance(rate.get("yield"), (int, float)) else None,
                              "Rate ID": rate["id"], "Use order": original["order"]}
                else:
                    inherited_yield = scalar
                    needs_yield = bool(rules[group]["yield_column"])
                    existing_units = {yield_unit(use["group"], use["rate"]) for use in existing_uses}
                    existing_units.discard("")
                    new_unit = yield_unit(group, {"uses_yield": needs_yield})
                    if needs_yield and existing_units and new_unit not in existing_units:
                        # Area coverage cannot become linear coverage merely
                        # because the user adds a new estimator category.
                        inherited_yield = None
                    if needs_yield and inherited_yield == "Mixed":
                        raise ValidationError(f"{label}: Enter a shared Yield before adding a yield-bearing use.")
                    values = {"Group": group, "Selection name": product_label,
                              "Price source": "Override" if standalone else "Inventory",
                              # Linked uses inherit the product's recalculated
                              # price, not the exported Sell price snapshot.
                              "Sell rate": (prices[2] if prices else row["Sell price"]) if standalone else None, "Yield type": _yield_type(
                                  "" if inherited_yield == "Empty text" else inherited_yield, needs_yield),
                              "Yield": inherited_yield if needs_yield and isinstance(inherited_yield, (int, float)) else None,
                              "Rate ID": None, "Use order": None}
                if consolidated:
                    key = keys[index]
                    if override_edits is not None:
                        values["Price source"] = "Override" if key in override_edits else "Inventory"
                        values["Sell rate"] = override_edits.get(key)
                    if yield_edits is not None and key in yield_edits:
                        value = yield_edits[key]
                        values["Yield type"] = _yield_type("" if value == "Empty text" else value, True)
                        values["Yield"] = value if isinstance(value, (int, float)) else None
                if edits:
                    if "Price source" in edits:
                        mode = edits["Price source"][index]
                        if mode not in (None, "", "Inventory", "Override") or standalone and mode == "Inventory":
                            raise ValidationError(f"{label}: Choose Inventory or Override for each Price source.")
                        if mode:
                            values["Price source"] = mode
                            if mode == "Inventory":
                                values["Sell rate"] = None
                    if "Sell rate" in edits and edits["Sell rate"][index] is not None:
                        if values["Price source"] != "Override":
                            raise ValidationError(f"{label}: Set Price source to Override before entering an independent Sell rate.")
                        values["Sell rate"] = edits["Sell rate"][index]
                    if "Use yields" in edits:
                        value = edits["Use yields"][index]
                        needs_yield = bool(rules[group]["yield_column"])
                        if not needs_yield and value is not None:
                            raise ValidationError(f"{label}: {group} does not use a yield.")
                        values["Yield type"] = _yield_type("" if value == "Empty text" else value, needs_yield)
                        values["Yield"] = value if isinstance(value, (int, float)) else None
                for header in LEGACY_USE_VECTOR_HEADERS:
                    vectors[header].append(values[header])
            for header in LEGACY_USE_VECTOR_HEADERS:
                legacy[header] = _pack_uses(vectors[header])
        metadata[number] = {"saved": saved, "product_label": product_label,
                            "rename": product_label != saved["label"], "standalone": standalone,
                            "yield_changed": changed_yield, "yield": scalar, "sell_price": row["Sell price"],
                            "unchanged_template_prices": unchanged_template_prices,
                            "standalone_prices": prices if standalone else None,
                            "firestopping_groups": firestopping_groups, "manufacturer": manufacturer,
                            "manufacturer_column": "Manufacturer" in row}
        prepared.append((number, legacy))
    inventory, rates = _expand_compact_rows(prepared)
    if saved_rows is not None:
        # A spreadsheet sort must not change which inventory item a calculator finds first.
        inventory.sort(key=lambda item: (0, saved_rows[item[0]][0]) if item[0] in saved_rows else (1, item[0]))
    for number, item in inventory:
        meta = metadata[number]
        source = meta["saved"]["product"]
        item["_original"] = source if source and source.get("id") == item["Inventory ID"] else None
        item["_unchanged_template_prices"] = meta["unchanged_template_prices"]
        if modern:
            item["_property_headers"] = CALCULATOR_PROPERTY_HEADERS
        item["_product_service"] = (meta["product_label"] if meta["rename"] else
                                    (source or {}).get("product_service"))
        entered_groups = meta["firestopping_groups"]
        if meta["manufacturer"] is not None:
            item["_manufacturer"] = meta["manufacturer"]
        item["_manufacturer_column"] = meta["manufacturer_column"]
        if entered_groups is not None and (source is None or list(firestopping_group_keys(source)) != entered_groups):
            item["_firestopping_groups"] = entered_groups
    for number, rate in rates:
        meta = metadata[number]
        source = next((use for use in meta["saved"]["uses"] if use["rate"].get("id") == rate["Rate ID"]), None)
        rate["_original"] = source["rate"] if source else None
        rate["_original_product"] = meta["saved"]["product"]
        if meta["standalone"] and meta["manufacturer"] is not None:
            rate["_manufacturer"] = meta["manufacturer"]
        if meta["standalone"]:
            rate["_manufacturer_column"] = meta["manufacturer_column"]
        rate["_product_service"] = (meta["product_label"] if meta["standalone"] and meta["rename"] else
                                    (source["rate"] if source else {}).get("product_service"))
        if meta["yield_changed"] and rules[rate["Group"]]["yield_column"]:
            scalar = meta["yield"]
            rate["Yield type"] = "Empty text" if scalar == "Empty text" else "Blank" if scalar in (None, "") else "Number"
            rate["Yield"] = scalar if rate["Yield type"] == "Number" else None
        if meta["standalone_prices"] is not None:
            supplier, markup, sell = meta["standalone_prices"]
            rate["Unit sell rate"] = sell
            rate["_price_basis"] = supplier, markup
        elif meta["standalone"] and _excel_precision(meta["sell_price"], meta["saved"]["sell_price"]) != meta["saved"]["sell_price"]:
            rate["Unit sell rate"] = _number(meta["sell_price"], f"{COMBINED_SHEET} row {number} Sell price")
    return inventory, rates


def _inventory_comparison(item):
    return {key: item.get(key) for key in (
        "id", "item_code", "name", "sales_description", "pricing_mode", "supplier_price",
        "markup", "sales_price", "properties", "product_service", "firestopping_groups", "manufacturer",
    )}


def _rate_comparison(group, item, configuration):
    return {"group": group, **{key: item.get(key) for key in ("name", "inventory_id", "price", "yield", "product_service", "manufacturer")},
            "price_mode": _rate_mode(item, configuration), "yield_unit": yield_unit(group, item)}


def _changes(before, after):
    return {"added": len(after.keys() - before.keys()), "removed": len(before.keys() - after.keys()),
            "updated": sum(before[key] != after[key] for key in before.keys() & after.keys())}


def _import_manufacturer(record, row, current):
    if "_manufacturer" in row:
        record["manufacturer"] = row["_manufacturer"]
    elif ("_manufacturer_column" in row and "manufacturer" not in record
          and current is not None and "manufacturer" in current):
        # Historical templates/snapshots cannot express a manufacturer clear.
        # Preserve the exact current identity's explicit metadata when the
        # column is absent. A present, blank new column is authoritative.
        record["manufacturer"] = "" if row["_manufacturer_column"] else current["manufacturer"]


def import_pricing_workbook(payload, filename, current_configuration, *, active_library=False):
    """Validate a workbook and return a replacement configuration without saving."""
    _preflight(payload, filename)
    if active_library:
        from .active_pricing import active_configuration
        current_configuration = active_configuration(current_configuration)
    current = effective_catalog(current_configuration)
    previous_inventory = {item["id"]: item for item in current["inventory"]}
    previous_rates = {rate["id"]: (group, rate) for group, rows in current["rate_groups"].items() for rate in rows}
    try:
        text_cells, row_keys = _pricing_text_cells(payload)
        workbook = load_workbook(BytesIO(payload), read_only=True, data_only=False, keep_links=False)
    except ValidationError:
        raise
    except Exception as error:
        raise ValidationError("The workbook could not be read. Export a fresh .xlsx template and try again.") from error
    try:
        inventory_rows, rate_rows = _pricing_rows(workbook, text_cells, row_keys)
        proposed = deepcopy(current)
        proposed["sources"]["pricing_import"] = {
            "filename": filename.replace("\\", "/").rsplit("/", 1)[-1],
            "sha256": hashlib.sha256(payload).hexdigest(),
        }
        proposed["inventory"] = []
        proposed["rate_groups"] = {group: [] for group in current["rate_groups"]}
        inventory_ids = set()
        for row_number, row in inventory_rows:
            label = f"Inventory row {row_number}"
            identity = _identifier(row["Inventory ID"], "Inventory ID", "inv", inventory_ids)
            old = row["_original"] if "_original" in row else previous_inventory.get(identity)
            mode = {"Supplier markup": "supplier_markup", "Manual": "manual"}.get(row["Pricing mode"])
            if mode is None:
                raise ValidationError(f"{label}: Pricing mode must be Supplier markup or Manual.")
            item = deepcopy(old) if old else {"source": {}, "status": "Active", "inventory_type": "Untracked"}
            item_code = row["Item code"]
            if item_code is None:
                item_code = ""
            if item_code is not None and (isinstance(item_code, bool) or not isinstance(item_code, (str, int, float))):
                raise ValidationError(f"{label}: Item code must be text or a number.")
            if isinstance(item_code, str) and len(item_code) > 120 and (not old or item_code != old.get("item_code")):
                raise ValidationError(f"{label}: Item code is too long.")
            if isinstance(item_code, (int, float)) and (not old or item_code != old.get("item_code")):
                _number(item_code, f"{label} Item code")
            description = row["Sales description"]
            if description is None:
                description = ""
            if not isinstance(description, str):
                raise ValidationError(f"{label}: Sales description must contain text.")
            property_headers = row.get("_property_headers", PROPERTY_HEADERS)
            properties = deepcopy(item.get("properties", {})) if "_property_headers" in row else {}
            for header in property_headers:
                key = PROPERTY_HEADERS[header]
                previous = properties.get(key)
                raw = _excel_precision(row[header], previous)
                if "_property_headers" in row and raw != previous:
                    value = _number(raw, f"{label} {header}", optional=True)
                else:
                    value = _property(raw, f"{label} {header}")
                if value is not None or key in properties or "_property_headers" not in row:
                    properties[key] = value
            item.update({"id": identity, "item_code": item_code,
                         "name": _text(row["Product name"], f"{label} Product name"),
                         "sales_description": description,
                         "pricing_mode": mode,
                         "supplier_price": _number(row["Supplier price"], f"{label} Supplier price", optional=mode == "manual"),
                         "markup": _number(row["Markup"], f"{label} Markup", minimum=-1),
                         "properties": properties})
            if "_product_service" in row:
                if row["_product_service"] is None:
                    item.pop("product_service", None)
                else:
                    item["product_service"] = row["_product_service"]
            if "_firestopping_groups" in row:
                item["firestopping_groups"] = row["_firestopping_groups"]
            _import_manufacturer(item, row, previous_inventory.get(identity))
            entered_sell = _number(row["Sell price"], f"{label} Sell price", optional=mode == "supplier_markup")
            if old:
                for field in ("supplier_price", "markup"):
                    item[field] = _excel_precision(item[field], old.get(field))
                entered_sell = _excel_precision(entered_sell, old["sales_price"])
                for key, value in item["properties"].items():
                    item["properties"][key] = _excel_precision(value, old.get("properties", {}).get(key))
            if mode == "supplier_markup":
                unchanged = old and all(item[key] == old.get(key) for key in ("pricing_mode", "supplier_price", "markup"))
                if unchanged:
                    if entered_sell is not None and entered_sell != old["sales_price"]:
                        raise ValidationError(f"{label}: Sell price is calculated. Edit Supplier price or Markup, or choose Manual pricing.")
                    item["sales_price"] = old["sales_price"]
                else:
                    item["sales_price"] = _number(item["supplier_price"] * (1 + item["markup"]), f"{label} calculated Sell price")
                item["calculated_sell_price"] = item["sales_price"] if not unchanged else old.get("calculated_sell_price", item["sales_price"])
            else:
                item["sales_price"] = entered_sell
            prices = row.get("_unchanged_template_prices")
            if active_library and prices:
                # Preserve the exact original cell even if Excel rounded on save
                # or computing supplier × (1 + markup) differs by a floating-point bit.
                supplier, markup, sell = prices
                if None not in prices and math.isclose(supplier * (1 + markup), sell, rel_tol=1e-13, abs_tol=1e-12):
                    if mode == "supplier_markup" and item["sales_price"] != sell:
                        item["calculated_sell_price"] = sell
                    item.update(supplier_price=supplier, markup=markup, sales_price=sell)
            proposed["inventory"].append(item)

        inventory = {item["id"]: item for item in proposed["inventory"]}
        rate_ids = set()
        group_names = {group: set() for group in proposed["rate_groups"]}
        for row_number, row in rate_rows:
            label = f"Rates row {row_number}"
            identity = _identifier(row["Rate ID"], "Rate ID", "rate", rate_ids)
            group = row["Group"]
            if group not in proposed["rate_groups"]:
                raise ValidationError(f"{label}: Unknown Group; use an exact group key from Instructions.")
            name = _text(row["Rate name"], f"{label} Rate name")
            if name.casefold() in group_names[group]:
                raise ValidationError(f"{label}: Duplicate rate name {name!r} in {group}.")
            group_names[group].add(name.casefold())
            linked_id = row["Inventory ID"]
            if isinstance(linked_id, int) and not isinstance(linked_id, bool):
                linked_id = str(linked_id)
            if linked_id in (None, ""):
                linked_id = None
            if linked_id is not None and linked_id not in inventory:
                raise ValidationError(f"{label}: Inventory ID {linked_id!r} is missing. Restore the product, change the link, or remove this rate.")
            price_mode = {"Inventory": "inventory", "Override": "override"}.get(row["Price source"])
            if price_mode is None or (price_mode == "inventory" and linked_id is None):
                raise ValidationError(f"{label}: Choose Inventory with a valid Inventory ID, or Override for an independent rate.")
            entered_price = _number(row["Unit sell rate"], f"{label} Unit sell rate", optional=price_mode == "inventory")
            old_pair = previous_rates.get(identity)
            old = row["_original"] if "_original" in row else old_pair[1] if old_pair else None
            if old:
                entered_price = _excel_precision(entered_price, old["price"])
            if price_mode == "inventory":
                price = inventory[linked_id]["sales_price"]
                old_mode = (old.get("price_mode") if "_original" in row else _rate_mode(old, current_configuration)) if old else None
                old_product = row.get("_original_product") if "_original" in row else previous_inventory.get(linked_id)
                if old and old_mode == "inventory":
                    if entered_price is not None and entered_price != old["price"]:
                        price_mode, price = "override", entered_price
                    elif (linked_id == old.get("inventory_id") and old_product
                          and inventory[linked_id]["sales_price"] == old_product["sales_price"]):
                        price = old["price"]
                elif not old and entered_price is not None and entered_price != price:
                    price_mode, price = "override", entered_price
            else:
                price = entered_price
            uses_yield = bool(current["rate_group_rules"][group]["yield_column"])
            yield_type = row["Yield type"]
            if not uses_yield and yield_type != "Not used":
                raise ValidationError(f"{label}: {group} uses Yield type Not used.")
            if uses_yield and yield_type not in {"Number", "Blank", "Empty text"}:
                raise ValidationError(f"{label}: Choose Yield type Number, Blank or Empty text.")
            if yield_type == "Number":
                yield_value = _number(row["Yield"], f"{label} Yield")
                if old:
                    yield_value = _excel_precision(yield_value, old.get("yield"))
            else:
                if row["Yield"] not in (None, ""):
                    raise ValidationError(f"{label}: Clear Yield when Yield type is {yield_type}.")
                yield_value = "" if yield_type == "Empty text" else None
            rate = deepcopy(old) if old else {"source": {}}
            rate.update({"id": identity, "name": name, "inventory_id": linked_id,
                         "price": price, "price_mode": price_mode,
                         "yield": yield_value, "uses_yield": uses_yield})
            if old and price != old["price"]:
                # A legacy workbook sell-rate edit starts a new zero-markup
                # supplier basis rather than retaining stale cost metadata.
                rate.pop("supplier_price", None)
                rate.pop("markup", None)
            if "_price_basis" in row:
                rate["supplier_price"], rate["markup"] = row["_price_basis"]
            if "_product_service" in row:
                if row["_product_service"] is None:
                    rate.pop("product_service", None)
                else:
                    rate["product_service"] = row["_product_service"]
            _import_manufacturer(rate, row, old_pair[1] if old_pair else None)
            if not uses_yield:
                # A use can move out of a yield category. Older descriptive
                # metadata is then inapplicable, while numeric rules stay put.
                rate.pop("yield_unit", None)
            if old and old["name"] != name:
                rate.pop("display_name", None)
            proposed["rate_groups"][group].append(rate)

        configuration = validate_configuration({"catalog": proposed, "inventory": {}, "rates": {}})
        if active_library:
            configuration = active_configuration(configuration)
            # Compare the same view on both sides. Linked uses inherit the owner's
            # manufacturer, even when their historical snapshot stores another value.
            proposed = effective_catalog(configuration)
            inventory = {item["id"]: item for item in proposed["inventory"]}
        summary = {
            "inventory": _changes({key: _inventory_comparison(item) for key, item in previous_inventory.items()},
                                  {key: _inventory_comparison(item) for key, item in inventory.items()}),
            "rates": _changes({key: _rate_comparison(group, item, current_configuration)
                               for key, (group, item) in previous_rates.items()},
                              {item["id"]: _rate_comparison(group, item, {})
                               for group, rows in proposed["rate_groups"].items() for item in rows}),
        }
        return {"configuration": configuration, "summary": summary}
    except ValidationError:
        raise
    except (ValueError, TypeError, KeyError, IndexError, OverflowError, ET.ParseError) as error:
        # Read-only workbooks decode cells lazily during iteration. Malformed
        # numeric cells and XML must fail as a rejected import, not a server 500.
        raise ValidationError("The workbook contains malformed cells. Export a fresh template and copy valid values into it.") from error
    finally:
        workbook.close()
