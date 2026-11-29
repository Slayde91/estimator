"""Single-column descriptions and yields preserve estimator business inputs."""

from copy import copy, deepcopy
from hashlib import sha256
from io import BytesIO
import json
import unittest

from openpyxl import load_workbook

from estimator.calculator import calculate
from estimator.catalog import (baseline, effective_catalog, catalog_signature,
                               product_service_name, validate_catalog,
                               validate_configuration, ValidationError)
from estimator.pricing_workbook import (export_pricing_workbook, import_pricing_workbook,
    PRODUCT_SERVICE_VISIBLE_HEADERS, COLUMN_M_PRODUCT_SERVICE_HEADERS, LEGACY_PRODUCT_SERVICE_HEADERS,
    CONSOLIDATED_PRODUCT_SERVICE_VISIBLE_HEADERS, CONSOLIDATED_PRODUCT_SERVICE_HEADERS,
    POSITIONAL_PRODUCT_SERVICE_VISIBLE_HEADERS, POSITIONAL_PRODUCT_SERVICE_HEADERS,
    COMBINED_SHEET, PRICING_METADATA_HEADERS, PRICING_METADATA_SHEET, ROW_NOTE_PREFIX,
    _serialize_exact, _product_service_export)
from estimator.penetration_calculator import inventory_lists
import test_pricing_workbook as pricing_fixtures


def edit(payload, changes, *, ordinary_save=False):
    book = load_workbook(BytesIO(payload))
    try:
        sheet = book[COMBINED_SHEET]
        headers = {cell.value: cell.column for cell in sheet[1]}
        for identity, fields in changes:
            number = pricing_fixtures.product_service_row(sheet, headers, identity)
            for field, value in fields.items():
                if field == 'Saved values' and field not in headers:
                    cell = pricing_fixtures.product_service_saved_cell(sheet, headers, number)
                    key = sha256(value.encode('utf-8')).hexdigest()
                    cell.offset(column=-1).value = key
                    sheet.cell(number, 1).comment.text = ROW_NOTE_PREFIX + key
                else:
                    cell = sheet.cell(number, headers[field])
                cell.value = value
                if isinstance(value, str):
                    cell.data_type = 's'
        if ordinary_save:
            stream = BytesIO()
            book.save(stream)
            return stream.getvalue()
        return _serialize_exact(book, escape_text=True)
    finally:
        book.close()


class ProductServicePricingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.exported = export_pricing_workbook({})

    def imported(self, payload=None, current=None):
        return import_pricing_workbook(self.exported if payload is None else payload,
            'ceasefire-pricing.xlsx', {} if current is None else current)

    test_simplified_import_matches_216_native_excel_scenarios = pricing_fixtures.LegacyPricingWorkbookTests.test_unchanged_import_preserves_every_calculator_cell_and_reports_no_changes

    def test_bundled_default_import_uses_all_displayed_prices_exactly(self):
        from estimator.active_pricing import DEFAULT_PRICING_WORKBOOK

        payload = DEFAULT_PRICING_WORKBOOK.read_bytes()
        book = load_workbook(BytesIO(payload))
        try:
            sheet = book[COMBINED_SHEET]
            headers = {cell.value: cell.column for cell in sheet[1]}
            expected = {
                json.loads(saved.value)['product']['id']: tuple(
                    sheet.cell(row, headers[field]).value for field in ('Supplier price', 'Markup', 'Sell price')
                )
                for row, saved in pricing_fixtures.product_service_saved_cells(sheet, headers)
            }
        finally:
            book.close()

        current = import_pricing_workbook(payload, 'default.xlsx', {'catalog': baseline()},
                                          active_library=True)['configuration']
        for content in (payload, edit(payload, [('112', {'Manufacturer': 'Updated manufacturer'})])):
            result = import_pricing_workbook(content, 'renamed.xlsx', current, active_library=True)
            if content == payload:
                self.assertEqual(result['summary'], {kind: {'added': 0, 'removed': 0, 'updated': 0}
                                                     for kind in ('inventory', 'rates')})
            current = result['configuration']
            catalog = effective_catalog(current)
            actual = {p['id']: (p['supplier_price'], p['markup'], p['sales_price']) for p in catalog['inventory']}
            self.assertEqual(actual, expected)
            for group in catalog['rate_groups'].values():
                for rate in group:
                    self.assertEqual(rate['price'], expected[rate['inventory_id']][2])

    def test_custom_manual_basis_with_same_displayed_prices_as_default_survives_import(self):
        from estimator.active_pricing import default_pricing_configuration

        custom = default_pricing_configuration()
        product = next(item for item in custom['catalog']['inventory'] if item['id'] == '0')
        product.update(supplier_price=None, markup=.47, pricing_mode='manual')
        result = import_pricing_workbook(export_pricing_workbook(custom), 'custom.xlsx',
                                         default_pricing_configuration(), active_library=True)
        imported = next(item for item in result['configuration']['catalog']['inventory'] if item['id'] == '0')
        self.assertEqual((imported['supplier_price'], imported['markup'], imported['sales_price']), (None, .47, 0))

    def test_editing_default_price_fields_uses_the_original_visible_prices(self):
        from estimator.active_pricing import DEFAULT_PRICING_WORKBOOK, default_pricing_configuration

        payload = DEFAULT_PRICING_WORKBOOK.read_bytes()
        current = default_pricing_configuration()
        cost, markup = 388.12788, .3  # Product 204 in the distributed template.
        cases = (
            ({'Supplier price': 300}, (300, markup, 390)),
            ({'Markup': .2}, (cost, .2, cost * 1.2)),
            ({'Sell price': 600}, (cost, 600 / cost - 1, 600)),
            ({'Supplier price': 300, 'Markup': .2}, (300, .2, 360)),
            ({'Supplier price': 300, 'Sell price': 420}, (300, .4, 420)),
            ({'Markup': .25, 'Sell price': cost * 1.25}, (cost, .25, cost * 1.25)),
            ({'Supplier price': 300, 'Markup': .25, 'Sell price': 375}, (300, .25, 375)),
        )
        for changes, expected in cases:
            with self.subTest(changes=changes):
                result = import_pricing_workbook(edit(payload, [('204', changes)]), 'edited.xlsx', current, active_library=True)
                catalog = result['configuration']['catalog']
                product = next(item for item in catalog['inventory'] if item['id'] == '204')
                for key, value in zip(('supplier_price', 'markup', 'sales_price'), expected):
                    self.assertAlmostEqual(product[key], value)
                self.assertAlmostEqual(catalog['rate_groups']['primers'][0]['price'], expected[2])
        with self.assertRaisesRegex(ValidationError, 'Markup and Sell price must agree'):
            import_pricing_workbook(edit(payload, [('204', {'Markup': .2, 'Sell price': 600})]),
                                    'conflicting.xlsx', current, active_library=True)

    def test_older_mastics_assignment_imports_and_exports_as_mastic(self):
        current = self.imported(edit(self.exported, [('204', {'Firestopping groups': 'mastics;materials'})]))['configuration']
        product = next(item for item in current['catalog']['inventory'] if item['id'] == '204')
        self.assertEqual(product['firestopping_groups'], ['mastic', 'materials'])
        product['firestopping_groups'][0] = 'mastics'  # A previously saved project.
        self.assertIn(product['sales_description'], inventory_lists(current)[1]['S'])
        with BytesIO(export_pricing_workbook(current)) as output:
            book = load_workbook(output)
            try:
                sheet = book[COMBINED_SHEET]
                headers = {cell.value: cell.column for cell in sheet[1]}
                number = pricing_fixtures.product_service_row(sheet, headers, '204')
                self.assertEqual(sheet.cell(number, headers['Firestopping groups']).value, 'mastic;materials')
            finally:
                book.close()

    def test_export_exposes_calculation_inputs_and_omits_item_code(self):
        book = load_workbook(BytesIO(self.exported))
        try:
            sheet = book[COMBINED_SHEET]
            headers = {cell.value: cell.column for cell in sheet[1]}
            visible = [cell.value for cell in sheet[1] if not sheet.column_dimensions[cell.column_letter].hidden]
            self.assertEqual(tuple(visible), PRODUCT_SERVICE_VISIBLE_HEADERS)
            self.assertEqual(tuple(cell.value for cell in sheet[1]), PRODUCT_SERVICE_VISIBLE_HEADERS)
            self.assertEqual(sheet.max_column, 12)
            self.assertNotIn('M', sheet.column_dimensions)
            self.assertEqual(sheet.auto_filter.ref, 'A1:L418')
            self.assertTrue(sheet.print_area.endswith('$A$1:$L$418'))
            self.assertEqual(set(headers) & {'Item code', 'Weight', 'Price source', 'Sell rate',
                                            'Use yields', 'Inventory ID', 'Rate ID', 'Pricing mode', 'Rate overrides',
                                            'Saved values'}, set())
            metadata = book[PRICING_METADATA_SHEET]
            self.assertEqual(metadata.sheet_state, 'veryHidden')
            self.assertEqual(tuple(cell.value for cell in metadata[1]), PRICING_METADATA_HEADERS)
            saved_cells = dict(pricing_fixtures.product_service_saved_cells(sheet, headers))
            self.assertEqual(set(saved_cells), set(range(2, sheet.max_row + 1)))
            self.assertEqual(metadata.max_row, sheet.max_row)
            self.assertEqual(metadata.max_column, 2)
            for number, saved in saved_cells.items():
                key = sha256(saved.value.encode('utf-8')).hexdigest()
                self.assertEqual(sheet.cell(number, 1).comment.text, ROW_NOTE_PREFIX + key)
                self.assertEqual(saved.offset(column=-1).value, key)
            number = pricing_fixtures.product_service_row(sheet, headers, '204')
            self.assertEqual(sheet.cell(number, headers['Yield']).value, 142)
            self.assertEqual(sheet.cell(number, headers['Product/Service']).value,
                product_service_name(next(item for item in baseline()['inventory'] if item['id'] == '204')))
            collar = pricing_fixtures.product_service_row(sheet, headers, '207')
            self.assertIn('collars', sheet.cell(collar, headers['Firestopping groups']).value.split(';'))
        finally:
            book.close()

    def test_previous_column_m_template_can_still_be_edited_and_imported(self):
        previous = _product_service_export({}, PRODUCT_SERVICE_VISIBLE_HEADERS, COLUMN_M_PRODUCT_SERVICE_HEADERS)
        unchanged = self.imported(previous)
        current = self.imported()
        self.assertEqual(unchanged['summary'], current['summary'])
        old_catalog = effective_catalog(unchanged['configuration'])
        new_catalog = effective_catalog(current['configuration'])
        self.assertEqual(old_catalog['inventory'], new_catalog['inventory'])
        self.assertEqual(old_catalog['rate_groups'], new_catalog['rate_groups'])
        edited = self.imported(edit(previous, [('204', {'Product/Service': 'Renamed legacy product'})], ordinary_save=True))
        inventory = effective_catalog(edited['configuration'])['inventory']
        product = next(item for item in inventory if item['id'] == '204')
        self.assertEqual(product['product_service'], 'Renamed legacy product')

    def test_row_notes_follow_sorted_rows_and_catalog_order_stays_stable(self):
        def move_rows(book):
            sheet = book[COMBINED_SHEET]
            headers = {cell.value: cell.column for cell in sheet[1]}
            first = pricing_fixtures.product_service_row(sheet, headers, '204')
            second = pricing_fixtures.product_service_row(sheet, headers, '207')
            spare = sheet.max_row + 1
            sheet.move_range(f'A{first}:L{first}', rows=spare - first)
            sheet.move_range(f'A{second}:L{second}', rows=first - second)
            sheet.move_range(f'A{spare}:L{spare}', rows=second - spare)

        sorted_payload = pricing_fixtures.modify(self.exported, move_rows, normal_excel_precision=True)
        after = self.imported(sorted_payload)
        unchanged = self.imported()
        before = effective_catalog(unchanged['configuration'])
        after_catalog = effective_catalog(after['configuration'])
        self.assertEqual(after_catalog['inventory'], before['inventory'])
        self.assertEqual(after_catalog['rate_groups'], before['rate_groups'])
        self.assertEqual(after['summary'], unchanged['summary'])
        edited = self.imported(edit(sorted_payload, [
            ('204', {'Product/Service': 'Coating', 'Supplier price': 250, 'Markup': .2, 'Sell price': 300,
                     'Group': 'primers;topcoats', 'Firestopping groups': 'mastic', 'Yield': 17,
                     'Manufacturer': 'Precision Coatings', 'Width (mm)': 600, 'Length (mm)': 1200,
                     'Area (m²)': .72}),
            ('207', {'Product/Service': 'Coating'}),
        ], ordinary_save=True))
        edited_catalog = effective_catalog(edited['configuration'])
        old_product = next(item for item in before['inventory'] if item['id'] == '204')
        product = next(item for item in edited_catalog['inventory'] if item['id'] == '204')
        self.assertEqual(product['item_code'], old_product['item_code'])
        self.assertEqual(product['properties'], {**old_product['properties'], 'width_mm': 600, 'length_mm': 1200, 'sqm': .72})
        self.assertEqual((product['product_service'], product['manufacturer'], product['sales_price'], product['firestopping_groups']),
                         ('Coating', 'Precision Coatings', 300, ['mastic']))
        self.assertEqual([(group, rows[0]['id'], rows[0]['yield']) for group, rows in edited_catalog['rate_groups'].items()
                          if group in {'primers', 'topcoats'}],
                         [(group, f'{group}:1', 17) for group in before['rate_groups'] if group in {'primers', 'topcoats'}])

    def test_missing_or_duplicate_row_notes_cannot_silently_replace_existing_products(self):
        def change_note(book, change):
            sheet = book[COMBINED_SHEET]
            headers = {cell.value: cell.column for cell in sheet[1]}
            first = pricing_fixtures.product_service_row(sheet, headers, '204')
            second = pricing_fixtures.product_service_row(sheet, headers, '207')
            if change == 'sheet removed':
                del book[PRICING_METADATA_SHEET]
            elif change == 'note removed':
                sheet.cell(first, 1).comment = None
            elif change == 'duplicate note':
                sheet.cell(first, 1).comment = copy(sheet.cell(second, 1).comment)
            elif change == 'unmatched digest':
                saved = pricing_fixtures.product_service_saved_cell(sheet, headers, first)
                saved.value += ' '

        for change in ('sheet removed', 'note removed', 'duplicate note', 'unmatched digest'):
            with self.subTest(change=change), self.assertRaises(ValidationError):
                self.imported(pricing_fixtures.modify(self.exported, lambda book: change_note(book, change)))

    def test_clear_rows_and_add_new_items_in_the_same_file(self):
        def replace(book):
            sheet = book[COMBINED_SHEET]
            headers = {cell.value: cell.column for cell in sheet[1]}
            number = pricing_fixtures.product_service_row(sheet, headers, '204')
            for cell in sheet[number]:
                if not cell.protection.locked:
                    cell.value = None
            values = {'Product/Service': 'New standalone inventory', 'Supplier price': 15, 'Markup': .2}
            sheet.append([values.get(header) for header in headers])

        result = self.imported(pricing_fixtures.modify(self.exported, replace, normal_excel_precision=True))
        self.assertEqual(result['summary']['inventory'], {'added': 1, 'removed': 1, 'updated': 0})
        self.assertEqual(result['summary']['rates'], {'added': 0, 'removed': 2, 'updated': 0})
        catalog = effective_catalog(result['configuration'])
        self.assertFalse(any(item['id'] == '204' for item in catalog['inventory']))
        new_item = next(item for item in catalog['inventory'] if item.get('product_service') == 'New standalone inventory')
        self.assertEqual(new_item['sales_price'], 18)

    def test_full_row_deletion_without_additions_removes_only_that_row(self):
        def remove(book):
            sheet = book[COMBINED_SHEET]
            headers = {cell.value: cell.column for cell in sheet[1]}
            sheet.delete_rows(pricing_fixtures.product_service_row(sheet, headers, '204'))

        deleted = self.imported(pricing_fixtures.modify(self.exported, remove, normal_excel_precision=True))
        self.assertEqual(deleted['summary']['inventory'], {'added': 0, 'removed': 1, 'updated': 0})
        self.assertEqual(deleted['summary']['rates'], {'added': 0, 'removed': 2, 'updated': 0})

    def test_empty_catalog_export_requires_the_metadata_sheet(self):
        catalog = baseline()
        catalog['inventory'].clear()
        for rates in catalog['rate_groups'].values():
            rates.clear()
        config = {'catalog': catalog}
        payload = export_pricing_workbook(config)
        unchanged = self.imported(payload, config)
        self.assertEqual(unchanged['summary'], {'inventory': {'added': 0, 'removed': 0, 'updated': 0},
                                               'rates': {'added': 0, 'removed': 0, 'updated': 0}})
        stripped = pricing_fixtures.modify(payload, lambda book: book.remove(book[PRICING_METADATA_SHEET]))
        with self.assertRaises(ValidationError):
            self.imported(stripped, config)

    def test_firestopping_groups_round_trip_and_control_dropdowns(self):
        result = self.imported(edit(self.exported, [('207', {'Firestopping groups': 'wraps;materials'})]))
        catalog = effective_catalog(result['configuration'])
        product = next(item for item in catalog['inventory'] if item['id'] == '207')
        self.assertEqual(product['firestopping_groups'], ['wraps', 'materials'])
        lists = inventory_lists(result['configuration'])[1]
        self.assertNotIn(product['sales_description'], lists['B'])
        self.assertIn(product['sales_description'], lists['E'])
        self.assertIn(product['sales_description'], lists['AR'])

    def test_firestopping_dimensions_edit_without_losing_pricing_metadata(self):
        catalog = baseline()
        product = next(item for item in catalog['inventory'] if item['id'] == '223')
        original_area = 0.7200000000012345
        product['properties'].update(weight=4.175, thickness_mm=50, volume_ml='existing reference', sqm=original_area)
        current = {'catalog': catalog}
        exported = export_pricing_workbook(current)
        payload = edit(exported, [('223', {
            'Width (mm)': 620, 'Length (mm)': 1280, 'Area (m²)': float(format(original_area, '.15g')),
        })], ordinary_save=True)
        configuration = self.imported(payload, current)['configuration']
        edited = next(item for item in effective_catalog(configuration)['inventory'] if item['id'] == '223')
        self.assertEqual(edited['item_code'], product['item_code'])
        self.assertEqual(edited['properties'], {
            **product['properties'], 'width_mm': 620, 'length_mm': 1280,
        })
        values, selections = inventory_lists(configuration)
        row = selections['M'].index(product['sales_description']) + 1
        self.assertEqual(tuple(values[f'{column}{row}'] for column in 'OPQ'), (620, 1280, original_area))
        bad_dimensions = edit(exported, [('223', {'Length (mm)': 'unknown'})])
        with self.assertRaisesRegex(ValidationError, 'Length.*must contain a number'):
            self.imported(bad_dimensions, current)

    def test_previous_eight_column_template_remains_supported(self):
        book = load_workbook(BytesIO(pricing_fixtures.export_verbose_pricing_workbook({})))
        try:
            sheet = book[COMBINED_SHEET]
            sheet.delete_cols(10)  # Manufacturer was added after this template.
            sheet.delete_cols(7)
            self.assertEqual(tuple(cell.value for cell in sheet[1]), LEGACY_PRODUCT_SERVICE_HEADERS)
            payload = _serialize_exact(book, escape_text=True)
        finally:
            book.close()
        result = self.imported(payload)
        self.assertEqual(result['summary']['inventory']['updated'], 0)
        self.assertEqual(result['summary']['rates']['updated'], 0)

    def test_descriptive_choice_is_one_existing_label_and_has_stable_ties(self):
        product = {'name': 'Short', 'sales_description': 'A longer sales description'}
        rate = {'name': 'Other selection', 'display_name': 'Another'}
        self.assertEqual(product_service_name(product, [rate]), product['sales_description'])
        self.assertEqual(product_service_name({'name': 'Name', 'sales_description': 'Desc'}), 'Desc')
        self.assertEqual(product_service_name(product, [{**rate, 'product_service': 'Explicit rate'}]), 'Explicit rate')
        self.assertEqual(product_service_name({**product, 'product_service': 'Explicit product'}, [rate]), 'Explicit product')
        self.assertEqual(product_service_name(None, [{'name': '  standalone name  '}]), '  standalone name  ')

    def test_metadata_edit_does_not_change_identity_prices_yields_or_calculation(self):
        inputs = {'B20': 284, 'D20': '20kg SBR Latex - Promat', 'D4': '1 Team - 1x',
                  'B21': 142, 'D21': '20kg SBR Latex - Promat', 'D5': '1 Team - 1x'}
        before = effective_catalog({})
        renamed = {'inventory': {'204': {'product_service': 'SBR latex primer and topcoat, 20 kg'}}}
        after = effective_catalog(renamed)
        self.assertEqual(catalog_signature(before), catalog_signature(after))
        self.assertEqual(calculate(inputs, renamed)['cells'], calculate(inputs)['cells'])
        for group in ('primers', 'topcoats'):
            old, new = before['rate_groups'][group][0], after['rate_groups'][group][0]
            self.assertEqual(new['display_name'], renamed['inventory']['204']['product_service'])
            for key in ('id', 'name', 'price', 'yield', 'inventory_id'):
                self.assertEqual(new[key], old[key])

    def test_legacy_inventory_label_overrides_survive_noop_export_import(self):
        configuration = {'inventory': {'204': {'name': 'Legacy edited product',
                                                'sales_description': 'Legacy edited sales description'}}}
        before = effective_catalog(configuration)
        after = effective_catalog(self.imported(export_pricing_workbook(configuration), configuration)['configuration'])
        for group in ('primers', 'topcoats'):
            self.assertEqual(after['rate_groups'][group][0]['display_name'], before['rate_groups'][group][0]['display_name'])
            self.assertEqual(after['rate_groups'][group][0]['name'], before['rate_groups'][group][0]['name'])
        self.assertEqual(calculate(configuration=configuration)['cells'], calculate(configuration={'catalog': after})['cells'])

    def test_invalid_metadata_is_rejected_for_catalog_and_configuration(self):
        for value in ('', ' ', 'x' * 1001, 12, None, 'Bad\0label'):
            for category, identity in (('inventory', '204'), ('rates', 'primers:1')):
                with self.subTest(category=category, value=value), self.assertRaises(ValidationError):
                    validate_configuration({category: {identity: {'product_service': value}}})
        for kind in ('product', 'rate'):
            catalog = baseline()
            record = catalog['inventory'][0] if kind == 'product' else catalog['rate_groups']['primers'][0]
            record['product_service'] = 'Bad\0label'
            with self.assertRaises(ValidationError):
                validate_catalog(catalog)

    def test_excel_label_renames_all_linked_display_names_without_renaming_keys(self):
        label = '=Descriptive product; with "quotes" and _x000D_'
        result = self.imported(edit(self.exported, [('204', {'Product/Service': label})]))
        data = effective_catalog(result['configuration'])
        self.assertEqual(catalog_signature(data), catalog_signature())
        self.assertEqual(next(item['product_service'] for item in data['inventory'] if item['id'] == '204'), label)
        for group in ('primers', 'topcoats'):
            self.assertEqual(data['rate_groups'][group][0]['display_name'], label)
            self.assertEqual(data['rate_groups'][group][0]['name'], baseline()['rate_groups'][group][0]['name'])
        again = self.imported(export_pricing_workbook(result['configuration']), result['configuration'])
        self.assertEqual(again['summary']['inventory']['updated'], 0)
        self.assertEqual(again['summary']['rates']['updated'], 0)

    def test_standalone_label_and_sell_price_are_editable_and_remain_standalone(self):
        catalog = baseline()
        rate = catalog['rate_groups']['primers'][0]
        rate.update({'inventory_id': None, 'price_mode': 'override', 'product_service': 'Original independent coating'})
        original = {'catalog': catalog}
        payload = edit(export_pricing_workbook(original), [('primers:1', {
            'Product/Service': 'Independent primer service', 'Sell price': 444.125, 'Yield': 7.25})])
        result = self.imported(payload, original)['configuration']
        saved = effective_catalog(result)['rate_groups']['primers'][0]
        self.assertEqual((saved['inventory_id'], saved['name'], saved['display_name'], saved['price'], saved['yield']),
            (None, rate['name'], 'Independent primer service', 444.125, 7.25))
        # A different current library cannot replace the exported stable key or label.
        other = {'catalog': baseline(), 'rates': {'primers:1': {'price': 5, 'product_service': 'Different'}}}
        again = self.imported(export_pricing_workbook(result), other)['configuration']
        self.assertEqual(effective_catalog(again)['rate_groups']['primers'][0], saved)

    def test_active_import_uses_product_prices_in_current_and_legacy_templates(self):
        catalog = baseline()
        topcoat = catalog['rate_groups']['topcoats'][0]
        topcoat.update(price_mode='override', price=1)
        catalog['rate_groups']['topcoats'].append({
            **topcoat, 'id': 'independent-topcoat', 'name': 'Independent coating service',
            'inventory_id': None, 'price': 23, 'yield': 7.25,
        })
        previous = {'catalog': catalog, 'rates': {'primers:1': {'price': 401.25, 'yield': 71}}}
        current = export_pricing_workbook(previous)
        old = _product_service_export(previous, CONSOLIDATED_PRODUCT_SERVICE_VISIBLE_HEADERS,
                                      CONSOLIDATED_PRODUCT_SERVICE_HEADERS)
        for payload, extra in ((current, {}), (old, {'Rate overrides': 'primers = 10; topcoats = 0'})):
            with self.subTest(legacy=bool(extra)):
                payload = edit(payload, [('204', {'Supplier price': 300, 'Markup': .2, **extra})])
                imported = import_pricing_workbook(payload, 'pricing.xlsx', previous, active_library=True)
                data = effective_catalog(imported['configuration'])
                primer = next(rate for rate in data['rate_groups']['primers'] if rate['id'] == 'primers:1')
                topcoat = next(rate for rate in data['rate_groups']['topcoats'] if rate['id'] == 'topcoats:1')
                service = next(rate for rate in data['rate_groups']['topcoats'] if rate['id'] == 'independent-topcoat')
                self.assertEqual((primer['price_mode'], primer['price'], primer['yield']), ('inventory', 360, 71))
                self.assertEqual((topcoat['price_mode'], topcoat['price'], topcoat['yield']), ('inventory', 360, 142))
                self.assertEqual((service['inventory_id'], service['price'], service['yield']), (None, 23, 7.25))

    def test_legacy_overlays_and_named_yields_survive_noop_and_inventory_edit(self):
        config = {'rates': {'primers:1': {'price': 401.1234567890123, 'yield': 71.12345678901234},
                            'topcoats:1': {'yield': 142}}, 'inventory': {'204': {'product_service': 'Shared coating'}}}
        payload = export_pricing_workbook(config)
        book = load_workbook(BytesIO(payload))
        sheet = book[COMBINED_SHEET]
        headers = {cell.value: cell.column for cell in sheet[1]}
        row = pricing_fixtures.product_service_row(sheet, headers, '204')
        self.assertEqual(sheet.cell(row, headers['Yield']).value, 'primers = 71.12345678901234; topcoats = 142')
        snapshot = json.loads(pricing_fixtures.product_service_saved_cell(sheet, headers, row).value)
        self.assertEqual((snapshot['uses'][0]['rate']['price_mode'], snapshot['uses'][0]['rate']['price']),
            ('override', 401.1234567890123))
        book.close()
        unedited = self.imported(payload, config)
        self.assertEqual(unedited['summary']['rates']['updated'], 0)
        self.assertEqual(calculate(configuration=unedited['configuration']), calculate(configuration=config))
        copied = self.imported(payload, {'rates': {'primers:1': {'price': 900, 'yield': 1}}})['configuration']
        rates = effective_catalog(copied)['rate_groups']
        self.assertEqual((rates['primers'][0]['price'], rates['primers'][0]['yield']), (401.1234567890123, 71.12345678901234))
        self.assertEqual((rates['topcoats'][0]['price'], rates['topcoats'][0]['yield']), (384.93, 142))
        edited = self.imported(edit(payload, [('204', {'Supplier price': 300, 'Markup': .2})]), config)['configuration']
        rates = effective_catalog(edited)['rate_groups']
        self.assertEqual(rates['primers'][0]['price'], 401.1234567890123)
        self.assertEqual(rates['topcoats'][0]['price'], 360)

    def test_previous_nineteen_column_export_supports_edits_and_still_checks_id_columns(self):
        payload = _product_service_export({}, POSITIONAL_PRODUCT_SERVICE_VISIBLE_HEADERS, POSITIONAL_PRODUCT_SERVICE_HEADERS)
        unchanged = self.imported(payload)
        self.assertEqual(unchanged['summary']['inventory']['updated'], 0)
        self.assertEqual(unchanged['summary']['rates']['updated'], 0)
        updated = self.imported(edit(payload, [('204', {
            'Price source': 'Override;Inventory', 'Sell rate': '100;', 'Use yields': '71;142',
        })]))['configuration']
        rates = effective_catalog(updated)['rate_groups']
        self.assertEqual((rates['primers'][0]['price_mode'], rates['primers'][0]['price'],
                          rates['primers'][0]['yield']), ('override', 100, 71))
        broken = edit(payload, [('204', {'Rate ID': 'primers:1'})])
        with self.assertRaisesRegex(ValidationError, 'Keep the exported Inventory ID and Rate ID'):
            self.imported(broken)

    def test_repeated_group_overrides_and_yields_update_only_the_named_occurrence(self):
        catalog = baseline()
        original = catalog['rate_groups']['primers'][0]
        catalog['rate_groups']['primers'].insert(1, {**original, 'id': 'primer-alt', 'name': 'Second primer use'})
        config = {'catalog': catalog}
        payload = _product_service_export(config, CONSOLIDATED_PRODUCT_SERVICE_VISIBLE_HEADERS,
                                          CONSOLIDATED_PRODUCT_SERVICE_HEADERS)
        updated = self.imported(edit(payload, [('204', {
            'Rate overrides': 'primers #2 = 0', 'Yield': 'primers #2 = Empty text; topcoats = Blank',
        })]), config)['configuration']
        rates = effective_catalog(updated)['rate_groups']
        primary, second = rates['primers'][:2]
        self.assertEqual((primary['price_mode'], primary['price'], primary['yield']), ('inventory', 384.93, 142))
        self.assertEqual((second['id'], second['price_mode'], second['price'], second['yield']), ('primer-alt', 'override', 0, ''))
        self.assertIsNone(rates['topcoats'][0]['yield'])
        old_format = _product_service_export(updated, CONSOLIDATED_PRODUCT_SERVICE_VISIBLE_HEADERS,
                                             CONSOLIDATED_PRODUCT_SERVICE_HEADERS)
        restored = self.imported(edit(old_format, [('204', {
            'Rate overrides': None, 'Yield': None,
        })]), updated)['configuration']
        rates = effective_catalog(restored)['rate_groups']
        self.assertEqual((rates['primers'][1]['price_mode'], rates['primers'][1]['price']), ('inventory', 384.93))
        self.assertTrue(all(rate['yield'] is None for rate in [*rates['primers'][:2], rates['topcoats'][0]]))

    def test_new_export_keeps_hidden_empty_yields_during_other_edits(self):
        config = {'rates': {'primers:1': {'yield': ''}, 'topcoats:1': {'yield': 12}}}
        payload = export_pricing_workbook(config)
        book = load_workbook(BytesIO(payload))
        try:
            sheet = book[COMBINED_SHEET]
            headers = {cell.value: cell.column for cell in sheet[1]}
            number = pricing_fixtures.product_service_row(sheet, headers, '204')
            self.assertEqual(sheet.cell(number, headers['Yield']).value, 'primers = Blank; topcoats = 12')
        finally:
            book.close()
        edited = edit(payload, [('204', {'Yield': 'primers = Blank; topcoats = 15'})])
        rates = effective_catalog(self.imported(edited, config)['configuration'])['rate_groups']
        self.assertEqual((rates['primers'][0]['yield'], rates['topcoats'][0]['yield']), ('', 15))

    def test_edit_sell_price_back_calculates_markup_and_updates_inventory_rates(self):
        catalog = baseline()
        item = next(item for item in catalog['inventory'] if item['id'] == '204')
        item.update(supplier_price=250, markup=.2, sales_price=300, calculated_sell_price=300)
        catalog['rate_groups']['primers'][0].update(price=321, price_mode='override')
        config = {'catalog': catalog}
        payload = export_pricing_workbook(config)
        result = self.imported(edit(payload, [('204', {'Sell price': 375})]), config)['configuration']
        data = effective_catalog(result)
        changed = next(item for item in data['inventory'] if item['id'] == '204')
        self.assertEqual((changed['supplier_price'], changed['markup'], changed['sales_price']), (250, .5, 375))
        self.assertEqual((data['rate_groups']['primers'][0]['price'], data['rate_groups']['topcoats'][0]['price']), (321, 375))
        price_with_zero_supplier = edit(payload, [('204', {'Supplier price': 0, 'Sell price': 50})])
        result = self.imported(price_with_zero_supplier, config)['configuration']
        zero_supplier = next(item for item in effective_catalog(result)['inventory'] if item['id'] == '204')
        self.assertEqual((zero_supplier['supplier_price'], zero_supplier['markup'], zero_supplier['sales_price']), (50, 0, 50))
        conflicting = edit(payload, [('204', {'Sell price': 375, 'Markup': .1})])
        with self.assertRaisesRegex(ValidationError, 'Markup and Sell price must agree'):
            self.imported(conflicting, config)

    def test_scalar_yield_edit_updates_only_yield_bearing_uses_and_retains_precision(self):
        catalog = baseline()
        catalog['rate_groups']['labour_rates'][0]['inventory_id'] = '204'
        config = {'catalog': catalog}
        before = effective_catalog(config)
        value = 71.12345678901234
        result = self.imported(edit(export_pricing_workbook(config), [('204', {'Yield': value})]), config)['configuration']
        after = effective_catalog(result)
        self.assertEqual(after['rate_groups']['primers'][0]['yield'], value)
        self.assertEqual(after['rate_groups']['topcoats'][0]['yield'], value)
        self.assertEqual(after['rate_groups']['labour_rates'][0]['yield'], before['rate_groups']['labour_rates'][0]['yield'])
        saved = self.imported(edit(export_pricing_workbook(result), [], ordinary_save=True), result)['configuration']
        self.assertEqual(effective_catalog(saved)['rate_groups']['primers'][0]['yield'], value)

    def test_mixed_units_reject_shared_edits_without_rejecting_unchanged_file(self):
        catalog = baseline()
        catalog['rate_groups']['mastic'][0]['inventory_id'] = '204'
        config = {'catalog': catalog}
        payload = export_pricing_workbook(config)
        result = self.imported(payload, config)
        self.assertEqual(result['summary']['rates']['updated'], 0)
        with self.assertRaisesRegex(ValidationError, 'incompatible yield units'):
            self.imported(edit(payload, [('204', {'Yield': 7})]), config)
        added = self.imported(edit(self.exported, [('204', {'Group': 'primers;topcoats;mastic'})]))['configuration']
        rates = effective_catalog(added)['rate_groups']
        self.assertEqual(rates['primers'][0]['yield'], 142)
        self.assertIsNone(next(rate['yield'] for rate in rates['mastic'] if rate['inventory_id'] == '204'))

    def test_blank_empty_text_zero_and_differing_states_remain_exact(self):
        for first, second in ((None, None), ('', ''), (None, ''), (0, 0), (None, 0)):
            config = {'rates': {'primers:1': {'yield': first}, 'topcoats:1': {'yield': second}}}
            with self.subTest(values=(first, second)):
                result = self.imported(export_pricing_workbook(config), config)['configuration']
                rates = effective_catalog(result)['rate_groups']
                self.assertEqual((rates['primers'][0]['yield'], rates['topcoats'][0]['yield']), (first, second))
        zero = self.imported(edit(self.exported, [('204', {'Yield': 0})]))['configuration']
        self.assertEqual(effective_catalog(zero)['rate_groups']['primers'][0]['yield'], 0)

    def test_visible_group_changes_preserve_existing_keys_and_create_new_use(self):
        payload = edit(self.exported, [('204', {'Group': 'primers;boards', 'Yield': 142})])
        result = self.imported(payload)['configuration']
        rates = effective_catalog(result)['rate_groups']
        self.assertEqual(rates['primers'][0]['id'], 'primers:1')
        self.assertFalse(any(rate['id'] == 'topcoats:1' for rate in rates['topcoats']))
        new = next(rate for rate in rates['boards'] if rate['inventory_id'] == '204')
        self.assertEqual((new['price'], new['yield']), (384.93, 142))

    def test_new_linked_use_inherits_recalculated_price_and_future_supplier_changes(self):
        payload = edit(self.exported, [('204', {'Supplier price': 300, 'Markup': .2,
                                               'Group': 'primers;topcoats;boards'})])
        first = self.imported(payload)['configuration']
        rates = effective_catalog(first)['rate_groups']
        board = next(rate for rate in rates['boards'] if rate['inventory_id'] == '204')
        for rate in (rates['primers'][0], rates['topcoats'][0], board):
            self.assertEqual((rate['price'], rate['price_mode']), (360, 'inventory'))
        # A subsequent ordinary supplier edit must keep the new use linked.
        second_payload = edit(export_pricing_workbook(first), [('204', {'Supplier price': 400})])
        second = self.imported(second_payload, first)['configuration']
        rates = effective_catalog(second)['rate_groups']
        board_again = next(rate for rate in rates['boards'] if rate['id'] == board['id'])
        for rate in (rates['primers'][0], rates['topcoats'][0], board_again):
            self.assertEqual((rate['price'], rate['price_mode']), (480, 'inventory'))

    def test_new_uses_inherit_manual_edits_and_new_products_calculated_price(self):
        manual = self.imported(edit(self.exported, [('915', {'Sell price': 2222,
                                                           'Group': 'labour_rates;access_hire'})]))['configuration']
        rates = effective_catalog(manual)['rate_groups']
        self.assertEqual(next(rate['price'] for rate in rates['labour_rates'] if rate['inventory_id'] == '915'), 2222)
        new = next(rate for rate in rates['access_hire'] if rate['inventory_id'] == '915')
        self.assertEqual((new['price'], new['price_mode']), (2222, 'inventory'))
        book = load_workbook(BytesIO(self.exported))
        sheet = book[COMBINED_SHEET]
        values = {'Product/Service': 'New shared coating',
                  'Supplier price': 100, 'Markup': .25, 'Sell price': None,
                  'Group': 'primers;topcoats', 'Yield': 25}
        sheet.append([values.get(header) for header in PRODUCT_SERVICE_VISIBLE_HEADERS])
        payload = _serialize_exact(book, escape_text=True)
        book.close()
        added = effective_catalog(self.imported(payload)['configuration'])
        product = next(item for item in added['inventory'] if item.get('product_service') == 'New shared coating')
        self.assertEqual(product['item_code'], '')
        self.assertEqual(product['sales_price'], 125)
        for group in ('primers', 'topcoats'):
            rate = next(rate for rate in added['rate_groups'][group] if rate['inventory_id'] == product['id'])
            self.assertEqual((rate['price'], rate['price_mode'], rate['yield']), (125, 'inventory', 25))

    def test_malformed_snapshot_or_scalar_yield_is_rejected(self):
        for field, value in [('Saved values', '{bad'), ('Saved values', '[]'),
                             ('Saved values', json.dumps({'product': []})), ('Yield', '142;142'), ('Yield', -1)]:
            with self.subTest(field=field, value=value), self.assertRaises(ValidationError):
                self.imported(edit(self.exported, [('204', {field: value})]))
        book = load_workbook(BytesIO(self.exported))
        sheet = book[COMBINED_SHEET]
        headers = {cell.value: cell.column for cell in sheet[1]}
        number = pricing_fixtures.product_service_row(sheet, headers, '204')
        original = json.loads(pricing_fixtures.product_service_saved_cell(sheet, headers, number).value)
        book.close()
        for malformed in ('properties-list', 'properties-null', 'price-mode-number', 'group-object', 'bad-order', 'deep-source'):
            saved = deepcopy(original)
            if malformed.startswith('properties'):
                saved['product']['properties'] = [] if malformed.endswith('list') else None
            elif malformed == 'price-mode-number':
                saved['uses'][0]['rate']['price_mode'] = 42
            elif malformed == 'group-object':
                saved['uses'][0]['group'] = {}
            elif malformed == 'bad-order':
                saved['uses'][0]['order'] = 'first'
            else:
                nested = []
                for _ in range(400):
                    nested = [nested]
                saved['product']['source'] = {'nested': nested}
            with self.subTest(snapshot=malformed), self.assertRaises(ValidationError):
                self.imported(edit(self.exported, [('204', {'Saved values': json.dumps(saved), 'Group': 'topcoats;primers'})]))


if __name__ == '__main__':
    unittest.main()
