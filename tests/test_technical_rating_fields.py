from copy import deepcopy
import unittest

from estimator.technical_rating_fields import present_rating_fields, separate_rating_fields


def fields(**values):
    return [{'label': key, 'value': value} for key, value in values.items()]


class RatingFieldsTests(unittest.TestCase):
    def test_separates_both_risf_spellings_without_losing_source_qualifications(self):
        for raw, duration in [('-/90/90 - 45 RISF', '45 minutes'), ('-/90/90 - RISF 48 min', '48 minutes'),
                              ('-/90/90 and 60min RISF', '60 minutes'), ('-/90/90 +60 RISF', '60 minutes')]:
            source = fields(FRL=raw)
            projected = present_rating_fields(source)
            self.assertEqual(projected, fields(FRL='-/90/90', RISF=duration))
            self.assertEqual(present_rating_fields(projected), projected)
            self.assertEqual(source, fields(FRL=raw))
        original = fields(FRL='Up to 300 minutes')
        retained = separate_rating_fields(original)
        self.assertEqual(retained, fields(**{'FRL': '-/300/300', 'Published rating qualification': 'Up to 300 minutes'}))
        self.assertEqual(present_rating_fields(retained), fields(FRL='-/300/300'))
        self.assertEqual(present_rating_fields(original), fields(FRL='-/300/300'))
        self.assertEqual(present_rating_fields(fields(**{' PUBLISHED RATING QUALIFICATION ': 'Legacy qualification'})), [])
        self.assertEqual(present_rating_fields(fields(FRL='-/60/45')), fields(FRL='-/60/45'))

    def test_distinguishes_floor_and_seal_and_keeps_exposure_with_numbered_steps(self):
        source = fields(**{
            'FRL': '-/60/60',
            'Blank Seal FRL': '-/120/120',
            'Fire exposure': 'Fire from above only',
            'Source service RISF': '81 minutes. This is the source service/seal result; the selected '
                'supporting construction and fire-direction conditions still apply.',
            'System rating basis': 'The system FRL is the lower of the service/seal and separating-element '
                'ratings. The service/seal rating is -/120/120; the selected supporting-element rating and '
                'permitted fire direction are retained separately.',
            'Installation Details': '1. Cut the board.\n2. Use the lower of the blank-seal FRL and the '
                'separating-floor FRL for the permitted fire direction.\n3. Blank-seal rating: RISF 81 '
                'minutes. The printed blank-seal FRL applies to fire exposure from either side; observe '
                'each separating element’s fire-direction restrictions.\n4. Fit the board.',
        })
        original = deepcopy(source)
        projected = present_rating_fields(source)
        d = {f['label']: f['value'] for f in projected}
        self.assertEqual((d['FRL'], d['RISF'], d['Fire exposure']), ('-/60/60', '81 minutes', 'Fire from above only'))
        self.assertEqual(d['Installation Details'], '1. Cut the board.\n2. Fit the board.')
        self.assertNotIn('Published rating qualification', d)
        self.assertFalse({'Blank Seal FRL', 'System rating basis', 'Source service RISF'} & d.keys())
        self.assertEqual(present_rating_fields(projected), projected)
        self.assertEqual(original, source)

    def test_barrier_rating_keeps_the_blank_seal_and_selected_ceiling_scopes(self):
        original = fields(**{'Barrier Construction': 'CLT wall (-/120/120 (RISF between FIREFLYBatt and CLT 30 minutes))',
                             'Blank Seal FRL': '-/120/120', 'FRL': '-/60/60'})
        result = {f['label']: f['value'] for f in present_rating_fields(original)}
        self.assertEqual(result['FRL'], '-/60/60')
        self.assertEqual(result['RISF'], '30 minutes for the blank seal between FIREFLYBatt and CLT.')
        self.assertEqual(result['Barrier Construction'], 'CLT wall')
        table = {'columns': ['Ceiling Construction', 'FRL'], 'rows': [['Two ceiling layers', '-/90/90 + 60 RISF']]}
        source = [{'label': 'Barrier Construction', 'value': 'Two ceiling layers', 'table': table},
                  {'label': 'FRL', 'value': '-/90/90'}]
        self.assertEqual(present_rating_fields(source), source)
        projected = present_rating_fields(source, selected_ceiling_tables=[0])
        self.assertEqual(projected[0]['table']['rows'], [['Two ceiling layers', '-/90/90']])
        self.assertEqual(projected[-1], {'label': 'RISF', 'value': '60 minutes for the selected ceiling construction (Two ceiling layers).'})
        self.assertEqual(table['rows'][0][1], '-/90/90 + 60 RISF')

    def test_only_or_duplicate_blank_rating_and_independent_conditions(self):
        link = {'field': 'Barrier Construction', 'table_index': 0}
        self.assertEqual(present_rating_fields([
            {'label': 'Blank Seal FRL', 'value': '-/60/60', 'table_links': [link]}]),
            [{'label': 'FRL', 'value': '-/60/60', 'table_links': [link]}])
        self.assertEqual(present_rating_fields(fields(**{'FRL': '-/60/60', 'Blank Seal FRL': '-/60/60'})),
                         fields(FRL='-/60/60'))
        qualified = fields(**{'Source service RISF': '81 minutes for fire from below only.',
                              'Installation Details': '1. Protect the ceiling for exposure from below.'})
        self.assertEqual(present_rating_fields(qualified), [
            {'label': 'RISF', 'value': '81 minutes for fire from below only.'}, qualified[1]])

    def test_already_named_risf_and_empty_blank_rate(self):
        source = fields(**{
            'Fire exposure': 'Fire from above only',
            'Blank Seal FRL': '',
            'RISF': '81 minutes. This is the source service/seal result; the selected '
                    'supporting construction and fire-direction conditions still apply.',
        })
        self.assertEqual(present_rating_fields(source), fields(**{
            'Fire exposure': 'Fire from above only', 'RISF': '81 minutes'}))
