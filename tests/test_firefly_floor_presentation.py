import unittest

from estimator.firefly_floor_presentation import floor_caption, floor_fields, selected_floor


class FireflyFloorPresentationTest(unittest.TestCase):
    def record(self, number=2, minutes=60, mixed=True, ceiling=None):
        table = 9
        top = ('1 × 19 mm plywood or particleboard + 1 × 19 mm INEX>FLOOR19'
               if mixed else '2 × 19 mm INEX>FLOOR19')
        if ceiling is None:
            ceiling = ('Ceiling lining (underside): 2 × 16 mm fire-rated plasterboard directly fixed to the '
                       'underside of the structure or on an approved furring channel system; '
                       'see requirements in Table 9 ID 7. ')
        rating = '/'.join([str(minutes)] * 3)
        barrier = (f'Table {table} ID {number}. Floor lining (topside): {top}. {ceiling}'
                   f'Joists: Solid timber joist, beam, purlin or truss. Separating element must achieve {rating} '
                   'for the stated fire direction.')
        return {'source_label': 'FAS190236 RIR1.25A', 'fields': [
            {'label': 'Barrier Construction', 'value': barrier},
            {'label': 'Fire exposure', 'value': 'Fire from above only' if minutes == 180 else 'Fire from above and below'},
            {'label': 'FRL', 'value': '-/60/60'}]}

    def test_mixed_floor_channel_conditions_and_headings(self):
        record = self.record()
        floor = selected_floor(record)
        for detail in ('60/60/60', 'fire from above or below', '19 mm', 'solid timber joists',
                       '2 × 16 mm', '0.42 mm Siniat', '600 mm centres', '140 mm deep × 45 mm wide'):
            self.assertIn(detail, floor.construction)
        self.assertEqual(floor_fields(record['fields'], floor)[-1]['value'], '-/60/60')
        label = 'Firefly: H294 — steel pipe · Table 9 ID 2. Floor lining (topside): 1 × 19 mm plywood… · -/60/60'
        caption = floor_caption(label, floor)
        self.assertNotIn('Table', caption)
        self.assertIn('Solid timber framing', caption)
        self.assertTrue(caption.endswith('· -/60/60'))

    def test_channel_limit_depends_on_board_layers_and_floor_rating(self):
        for number, minutes, mixed, channel in ((1, 120, True, False), (1, 180, True, False),
                                                (4, 90, False, True), (5, 120, False, True)):
            with self.subTest(minutes=minutes, mixed=mixed):
                floor = selected_floor(self.record(number, minutes, mixed))
                self.assertEqual('resilient furring channels' in floor.construction, channel)
                self.assertIn('fixed directly to the framing', floor.construction)

    def test_unknown_construction_and_source_edits_remain_visible(self):
        record = self.record()
        record['fields'][0]['value'] = record['fields'][0]['value'].replace('the underside', 'the specially treated underside')
        self.assertIsNone(selected_floor(record))
        record = self.record()
        record['source_label'] = 'Different report revision'
        self.assertIsNone(selected_floor(record))

    def test_particleboard_step_is_scoped_and_remaining_steps_are_numbered(self):
        original = ('1. Fit the wrap.\n2. For supporting construction 1 – 3: The particleboard layer around '
                    'the service must be replaced with INEX floor 19. The layer of INEX floor 19 must extend '
                    'at least 50 mm from all sides of the service for exposure from above only and 100 mm '
                    'from all sides of the service for exposure from below.\n3. Seal the service.')
        fields = [{'label': 'Installation Details', 'value': original}]
        tests = [(self.record(), '100 mm'), (self.record(1, 180), '50 mm'), (self.record(5, 120, False), '')]
        for record, margin in tests:
            text = floor_fields(fields, selected_floor(record))[0]['value']
            self.assertNotIn('supporting construction', text)
            if margin:
                self.assertIn(margin, text)
                self.assertTrue(text.endswith('3. Seal the service.'))
            else:
                self.assertEqual(text, '1. Fit the wrap.\n2. Seal the service.')
        self.assertEqual(fields[0]['value'], original)
