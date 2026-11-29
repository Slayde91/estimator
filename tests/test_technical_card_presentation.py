import unittest

from estimator.technical_card_presentation import technical_card_lines


def card(values, facets=None, code='CF-12', variant=None):
    key = 'supplier-record'
    item = {'fields': [{'label': label, 'value': value} for label, value in values.items()],
            'filter_values': facets or {}}
    data = {'_technical_public_records': {key: item}, '_technical_public_ids': {key: code}}
    if variant:
        data['_technical_variant_display'] = {key: variant}
    return technical_card_lines(data, key)


class TechnicalCardPresentationTests(unittest.TestCase):
    def test_selected_boss_fields_form_three_lines(self):
        result = card({'ID': 'internal', 'Service': 'PPR', 'Service Size / Configuration':
                       'Diameter Up to 110 mm. Minimum diameter 0 mm. Maximum diameter 110 mm\n'
                       'Up to 110 mm PPR pipe with 2.7 mm - 10.0 mm wall thickness.',
                       'Barrier Construction': 'Pronto Panel wall with local build-up',
                       'System Products': '• MaxiCollars™\n• FireMastic-300™',
                       'FRL': '-/120/120', 'Report Number': 'WF FAS 210203'},
                      {'manufacturer': ['BOSS'], 'orientation': ['Vertical']}, 'BF-2706-18')
        self.assertEqual(result, {'title': 'BF-2706-18 — BOSS — PPR · Up to 110 mm',
                                  'subtitle': 'Pronto Panel wall with local build-up · Vertical · FRL -/120/120',
                                  'summary': 'MaxiCollars™, FireMastic-300™ · WF FAS 210203'})

    def test_diameter_bounds_and_discrete_sizes(self):
        for source, size in [
                ('Up to 40 mm. Minimum diameter 40 mm. Maximum diameter 40 mm', '40 mm'),
                ('Up to 50 mm. Minimum diameter 35 mm. Maximum diameter 50 mm', '35–50 mm'),
                ('63, 75 and 90 mm. Minimum diameter 63 mm. Maximum diameter 90 mm', '63, 75 and 90 mm')]:
            with self.subTest(source=source):
                result = card({'Service': 'Pipe', 'Service Size / Configuration': 'Diameter ' + source})
                self.assertEqual(result['title'], 'CF-12 — Pipe · ' + size)

    def test_aperture_and_fitting_dimensions_are_not_service_sizes(self):
        for source, size in [('40 mm. Fitting allowed: No. Assessed pipe wall thickness 2 mm.', '40 mm'),
                             ('20 mm nominal; nominal pipe wall 2.7 mm; opening 30 mm', '20 mm nominal')]:
            with self.subTest(source=source):
                result = card({'Service': 'Pipe', 'Service Size / Configuration': source,
                               'Maximum Opening Size': '1500 mm'})
                self.assertEqual(result['title'], 'CF-12 — Pipe · ' + size)

    def test_beam_and_qualified_rating_are_shown_once(self):
        result = card({'Service': 'Steel universal beam 150 UB 14', 'Service Size / Configuration': '150 UB 14',
                       'FRL': '-/180/180 (vertical FIREFLYBatt only)', 'Report Number': 'FAS190234\nFAS190235'},
                      {'manufacturer': ['Firefly'], 'services': ['N/A'], 'orientation': ['Vertical']}, 'V62')
        self.assertEqual(result['title'], 'V62 — Firefly — Steel universal beam 150 UB 14')
        self.assertEqual(result['subtitle'], 'Vertical · FRL -/180/180 (vertical FIREFLYBatt only)')
        self.assertEqual(result['summary'], 'FAS190234, FAS190235')

    def test_blank_seal_uses_category_and_its_own_rating(self):
        result = card({'Blank Seal FRL': '-/120/120'}, {'category': ['Blank Seal'], 'services': ['N/A']})
        self.assertEqual(result['title'], 'CF-12 — Blank Seal')
        self.assertEqual(result['subtitle'], 'FRL -/120/120')

    def test_complex_service_specifications_never_become_an_individual_components_diameter(self):
        description = 'Cable bundle:\n' + '\n'.join(f'• {i} × cable with {i} mm OD' for i in range(1, 10))
        result = card({'Service': 'Cable bundle', 'Service Size / Configuration': description})
        self.assertEqual(result['title'], 'CF-12 — Cable bundle · See service configuration')
        result = card({'Service': 'Brass pipes', 'Service Size / Configuration':
                       'Brass pipes, up to DN100:\n• DN6 at 0.71 mm\n• DN100 at 1.22 mm'})
        self.assertEqual(result['title'], 'CF-12 — Brass pipes, up to DN100')

    def test_discovery_and_supplier_variant_fallbacks(self):
        result = card({'ID': 'general supplier code', 'FRL': 'Not specified'},
                      {'manufacturer': ['Trafalgar', 'Ryanfire'], 'substrate': ['Timber wall'],
                       'services': ['Data cables'], 'frl': ['-/90/90'], 'report': ['FAS 123']},
                      code=None, variant=('older heading', (), {'source_code': 'selected row'}))
        self.assertEqual(result, {'title': 'selected row — Trafalgar / Ryanfire — Data cables',
                                  'subtitle': 'Timber wall · FRL Not specified', 'summary': 'FAS 123'})

    def test_selected_sibling_conditions_precede_orientation_and_rating(self):
        fields = [{'label': 'Service', 'value': 'Steel pipe'}, {'label': 'FRL', 'value': '-/120/120'},
                  {'label': 'Service Wrap', 'value': '', 'table': {
                      'columns': ['Pipe', 'Wrap option'], 'rows': [['Steel', 'Only wrapped below the slab']]}}]
        data = {'_technical_public_records': {'key': {'fields': fields, 'filter_values': {
                    'orientation': ['Horizontal'], 'substrate': ['Concrete slab']}}},
                '_technical_variant_display': {'key': ('old', [('Service Wrap', 0, 'Wrap option')],
                                                       {'source_code': 'row 2'})}}
        self.assertEqual(technical_card_lines(data, 'key')['subtitle'],
                         'Concrete slab · Wrap option: Only wrapped below the slab · Horizontal · FRL -/120/120')

    def test_firefly_v17_options_use_the_selected_installation_gap(self):
        for maximum in ('30', '40'):
            with self.subTest(maximum=maximum):
                result = card({'Service': 'CPVC fire sprinkler pipe', 'Barrier Construction': 'Masonry wall',
                               'Installation Details': f'1. Annular gap - min. 10 mm, max. {maximum} mm.\n2. Seal.',
                               'FRL': '-/120/120'}, {'manufacturer': ['Firefly'], 'report': ['FAS190236'],
                                                      'orientation': ['Vertical']}, 'V17')
                self.assertEqual(result['subtitle'],
                                 f'Masonry wall · Annular gap 10–{maximum} mm · Vertical · FRL -/120/120')

    def test_decking_name_uses_public_spelling(self):
        self.assertEqual(card({'Barrier Construction': 'Bondeck slab'})['subtitle'], 'Bondek slab')

    def test_construction_prose_rejoins_wrapped_report_text(self):
        result = card({'Barrier Construction': 'Concrete or AAC block\nwall (Item\n22).'})
        self.assertEqual(result['subtitle'], 'Concrete or AAC block wall.')
