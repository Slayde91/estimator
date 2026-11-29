"""Display abbreviations preserve product identity, conditions and raw evidence."""
import json
from pathlib import Path
import re
import unittest

from estimator.technical_display import compact_technical_text, readable_technical_text, technical_field_text


class TechnicalDisplayTests(unittest.TestCase):
    def test_exported_rating_keeps_table_citation_and_qualifications(self):
        text = '-/60/60 — Selected barrier (Barrier Construction table 1; Minimum thickness: 130mm).'
        for label in ('FRL', 'Source FRL', 'FRL - Wrap Free'):
            self.assertEqual(technical_field_text(label, text), text)

    def test_reading_prose_repairs_joined_source_text_and_preserves_identifiers(self):
        entries = json.loads((Path(__file__).parent / 'fixtures/technical-reading-display.json').read_text(encoding='utf-8'))
        for entry in entries:
            with self.subTest(source=entry['source']):
                self.assertEqual(readable_technical_text(entry['source']), entry['display'])
                self.assertEqual(readable_technical_text(entry['display']), entry['display'])
                self.assertEqual(re.findall(r'\d+', entry['source']), re.findall(r'\d+', entry['display']))

    def test_reading_mode_depends_on_field_label_or_identifiable_spacing_error(self):
        source = 'With FyreFLEX per Table 15 (see Figure 6).'
        for label in ('Installation Details', 'Seal Depth / Fillet Size', 'Barrier Construction', 'Separating Element'):
            self.assertEqual(technical_field_text(label, source), source)
        self.assertEqual(technical_field_text('Service Wrap', source), compact_technical_text(source))
        self.assertEqual(technical_field_text('Service Wrap', 'No wrap;one Unicorn collar layer'),
                         'No wrap; one Unicorn collar layer')
        self.assertIsNone(readable_technical_text(None))

    def test_page_prefix_is_omitted_without_removing_installation_numbers(self):
        source = 'Page 1, 2, 3: 1. Cut board with 100mm overlap.\n\nPage 2: Seal to 60mm. See Pages 2-3 for details.'
        expected = '1. Cut board w/ 100mm overlap.\n\nSeal to 60mm.'
        self.assertEqual(compact_technical_text(source), expected)
        self.assertEqual(compact_technical_text('Page 2 mm: retain this dimension'), 'Page 2 mm: retain this dimension')

    def test_page_locators_are_removed_but_actual_installation_conditions_remain(self):
        vectors = json.loads((Path(__file__).parent / 'fixtures/technical-page-display.json').read_text(encoding='utf-8'))
        for entry in vectors:
            with self.subTest(source=entry['source']):
                self.assertEqual(compact_technical_text(entry['source']), entry['display'])
                self.assertEqual(compact_technical_text(entry['display']), entry['display'])

    def test_authorized_display_vectors_preserve_every_numeric_token(self):
        vectors = json.loads((Path(__file__).parent / 'fixtures/technical-compact-display.json').read_text(encoding='utf-8'))
        for entry in vectors:
            with self.subTest(source=entry['source']):
                self.assertEqual(compact_technical_text(entry['source']), entry['display'])
                self.assertEqual(re.findall(r'-?\d+(?:\.\d+)?', entry['source']),
                                 re.findall(r'-?\d+(?:\.\d+)?', entry['display']))
                self.assertEqual(compact_technical_text(entry['display']), entry['display'])

    def test_nontext_source_values_are_not_coerced_or_modified(self):
        for value in (None, 0, 2.125, True, ['minimum 50 mm'], {'with': 2}):
            self.assertIs(compact_technical_text(value), value)

    def test_requested_cross_reference_cleanup_retains_actual_installation_conditions(self):
        vectors = json.loads((Path(__file__).parent / 'fixtures/technical-reference-display.json').read_text(encoding='utf-8'))
        for entry in vectors:
            with self.subTest(source=entry['source']):
                self.assertEqual(compact_technical_text(entry['source']), entry['display'])
                self.assertEqual(compact_technical_text(entry['display']), entry['display'])

    def test_equal_diameter_display_requires_exact_values_units_and_complete_lines(self):
        vectors = json.loads((Path(__file__).parent / 'fixtures/technical-diameter-display.json').read_text(encoding='utf-8'))
        for entry in vectors:
            with self.subTest(source=entry['source']):
                self.assertEqual(compact_technical_text(entry['source']), entry['display'])
                self.assertEqual(compact_technical_text(entry['display']), entry['display'])
