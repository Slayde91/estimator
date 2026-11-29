from copy import deepcopy
import unittest

from estimator.ryanfire_installation_fields import present_ryanfire_fields


BOARD = ('Install the two-layer Ryanfire 502 Board aperture seal. Use the fixings, restraint and overlap '
         'specified for the selected floor or wall construction.')
SUPPORT = ('Support the penetrating services independently. Use the local service sealant and protection '
           'specified for this configuration.')
SUMMARY = ('Both pigtail fixing and100mm overlap conditions;C-track joint treatment per§4.4.5.  '
           'RyanfireHP-X;annular gap10–15mm;24SFR00068specimen3. Printed20mm pigtail interval onTCard conflicts with '
           'corresponding primary base fixing and must be replaced by exact applicable base installation,not extrapolated. '
           'Aperture maximum:900mm high×900mm wide. The lower service/base/separating-element FRL governs.')
CONDUIT = ('Apply Ryanfire HP-X between the Anaconda conduit bundle and the Ryan 502 Batts (T00196, instruction 4). '
           'Use a 10–15 mm annular gap (FAS210123 R2, Table 93, p. 155). Neither source specifies an additional '
           'numerical seal depth or fillet size.')
FLOOR_SEAL = ('Apply Ryanfire HP-X over the PE backing rod to a depth of 10 mm from the underside of the Ryan '
              '502 Batts (T00169, detail G, instruction 3). Use the annular gap in the selected row of FAS210123 '
              'Table 105. Fix the Unicorn collar with the specified tabs/bolts and penny washers.')


class RyanfireInstallationFieldTests(unittest.TestCase):
    def fields(self, barrier, installation, *, wrap='', size='', seal=''):
        pairs = [('Barrier Construction', barrier), ('Installation Details', installation),
                 ('Maximum Opening Size', '900mm high×900mm wide'), ('Service Wrap', wrap),
                 ('Service Size / Configuration', size), ('Seal Depth / Fillet Size', seal)]
        original = [{'label': k, 'value': v} for k, v in pairs]
        original.append({'label': 'Report Number', 'value': '24SFR00068',
                         'report_links': [{'label': '24SFR00068', 'url': 'test'}]})
        initial = deepcopy(original)
        presented = present_ryanfire_fields(original)
        self.assertEqual(present_ryanfire_fields(presented), presented)
        self.assertEqual(original, initial)
        self.assertEqual(original[-1], presented[-1])
        return {f['label']: f['value'] for f in presented}

    def test_korok_conduit_wrap_and_annular_gap(self):
        values = self.fields('78mm KOROK wall;Two-layer surface mount,both faces,100mm overlap',
                             f'1. Coat the board.\n2. {BOARD}\n3. Seal the joints.\n4. {SUPPORT}\n5. {SUMMARY}',
                             wrap='Servowrap300mm both sides,symmetrical', seal=CONDUIT)
        self.assertEqual(values['Seal Depth / Fillet Size'], 'Apply Ryanfire HP-X between the Anaconda conduit bundle '
                         'and the Ryan 502 Batts. Use a 10–15 mm annular gap.')
        steps = values['Installation Details'].splitlines()
        self.assertEqual(steps[-1], '5. Wrap the conduit bundle with 300 mm of ServoWrap on each side of the batts. '
                         'On each side, secure the wrap with stainless-steel cable ties 50 mm from each end and one midway.')
        self.assertIn('100 mm overlap', steps[1])
        self.assertIn('C-track joint', values['Barrier Construction'])

    def test_edited_conditions_survive(self):
        for summary in (SUMMARY.replace('900mm high', '850mm high'), SUMMARY.replace('Both pigtail', 'Different pigtail')):
            text = f'1. Coat.\n2. {BOARD}\n3. Seal.\n4. {SUPPORT}\n5. {summary}'
            values = self.fields('78mm KOROK wall;Two-layer surface mount,both faces,100mm overlap', text,
                                 wrap='Servowrap300mm both sides,symmetrical')
            self.assertEqual(values['Installation Details'], text)

    def test_preserve_stud_depth_and_renumber(self):
        barrier = 'Framed wall with one 16 mm fire-rated plasterboard layer per face, minimum 90 mm overall'
        method = ('1. Use an overall wall thickness of at least 90 mm, steel studs at least 64 mm deep or timber '
                  'studs at least 70 mm deep, and one 16 mm fire-rated plasterboard layer on each side.\n'
                  '2. Friction-fit the batts.\n3. Install the service wrap.')
        values = self.fields(barrier, method)
        self.assertEqual(values['Barrier Construction'], barrier + '. Use steel studs at least 64 mm deep or timber studs '
                         'at least 70 mm deep.')
        self.assertEqual(values['Installation Details'], '1. Friction-fit the batts.\n2. Install the service wrap.')
        self.assertEqual(self.fields(barrier.replace('16 mm', '13 mm'), method)['Installation Details'], method)

    def test_pipe_specific_gap_and_collar_fixings(self):
        values = self.fields('CLT floor minimum130mm;two-layer surface mount bottom side;100mm overlap',
                             f'1. Coat.\n2. {BOARD}\n3. Seal.\n4. {SUPPORT}\n5. Use FAS200363 timber screw fixings.',
                             wrap='No wrap;one Unicorn collar layer', size='50mm;nominal wall2mm', seal=FLOOR_SEAL)
        self.assertIn('nominal annular gap of 6–8 mm', values['Seal Depth / Fillet Size'])
        self.assertIn('timber screw fixings', values['Installation Details'])
        self.assertIn('penny washers', values['Installation Details'])
        self.assertIn('10 mm from the underside', values['Installation Details'])
        self.assertNotIn('T00169', values['Seal Depth / Fillet Size'])

    def test_external_fillet_only_for_600_mm_dn100_copper_case(self):
        seal = ('Apply Trafalgar FyreFLEX to the full depth of the Ryan 502 Batts. Form a 15 × 15 mm fillet onto '
                'the bare pipe and a 25 × 25 mm fillet around the Servowrap-to-batt interface. Follow instructions '
                '4 and 6 in T00203/T00204. Use the annular gap specified for the selected specimen.')
        copper = self.fields('Wall', '1. Seal the pipe.', size='DN100;wall2mm',
                             wrap='Servowrap600mm per source specimen3', seal=seal)
        self.assertIn('50 × 50 mm external fillet', copper['Seal Depth / Fillet Size'])
        alternative = self.fields('Wall', '1. Seal the pipe.', size='DN100;wall2mm',
                                  wrap='Two Servowrap layers;300mm exposed/600mm unexposed,asymmetrical', seal=seal)
        self.assertIn('25 × 25 mm fillet', alternative['Seal Depth / Fillet Size'])
