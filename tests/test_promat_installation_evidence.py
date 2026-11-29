import unittest

from estimator import promat_installation_evidence as review


class PromatInstallationEvidenceTests(unittest.TestCase):
    def record(self, family, **fields):
        report, text = review._FAMILIES[family]
        values = {'Report Number': report, 'Manufacturer': 'Promat', 'Installation Details': '1. ' + text,
                  **fields}
        return {'fields': [{'label': name, 'value': value} for name, value in values.items()]}

    @staticmethod
    def installation(result):
        return next(f['value'] for f in result['fields'] if f['label'] == 'Installation Details')

    def test_conditional_concrete_detail_applies_only_to_the_documented_geometry(self):
        data = {'_technical_variant_lineage': {'variant': {'parent_id': review._WALL_BATT}}}
        for wall, opening, expected in (
                ('Rigid Wall, ≥116', '500mm High x Infinite Width', '120 mm thick'),
                ('Rigid Wall, ≥128', '1000mm High x Any Width up to 1m2', '800 mm high'),
                ('Rigid Wall, ≥128', '500mm High x Infinite Width', 'If the wall is concrete or masonry')):
            with self.subTest(wall=wall, opening=opening):
                item = self.record(review._WALL_BATT, **{'Barrier Construction': wall, 'Maximum Opening Size': opening})
                output = self.installation(review.review_promat_installation(data, 'variant', item))
                self.assertIn(expected, output)
                self.assertEqual('friction-fit' in output, expected.startswith('If'))
                item['fields'][2]['value'] = 'A manually reviewed instruction.'
                self.assertIs(review.review_promat_installation(data, 'variant', item), item)

    def test_changed_report_unsupported_geometry_and_other_families_keep_their_fields(self):
        item = self.record(review._WALL_BATT, **{'Barrier Construction': 'Rigid Wall, ≥200',
                                                 'Maximum Opening Size': '500mm High x Infinite Width'})
        self.assertIs(review.review_promat_installation({}, review._WALL_BATT, item), item)
        item = self.record(review._FLOOR_BOARD, **{'Report Number': 'A different report'})
        self.assertIs(review.review_promat_installation({}, review._FLOOR_BOARD, item), item)
        self.assertIs(review.review_promat_installation({}, 'another-system', item), item)

    def test_board_and_collar_reviews_ask_for_the_missing_evidence(self):
        item = self.record(review._FLOOR_BOARD)
        outcome = review.review_promat_installation({}, review._FLOOR_BOARD, item)
        self.assertIn('whether this opening requires PROMASEAL pillows', self.installation(outcome))
        item = self.record(review._RAUPIANO, **{'Barrier Construction': 'Concrete Slab, ≥175',
                                                'Collar': 'PROMASEAL®-CIL100',
                                                'Service Size / Configuration': '100 mm cast-in stack.'})
        outcome = review.review_promat_installation({}, review._RAUPIANO, item)
        self.assertIn('90 mm and 110 mm', self.installation(outcome))
