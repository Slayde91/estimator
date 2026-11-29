import unittest

from estimator.installation_step_format import format_installation_steps


class InstallationStepFormatTests(unittest.TestCase):
    def test_cut_wrap_and_fix_are_actions_and_qualifications_stay_with_them(self):
        text = ('Cut the board to 12.5 mm. Fit the ties at nom. 50 mm from each end. '
                'Apply the 30 × 30 mm fillet (min. 25 mm). '
                'If the floor is exposed from below, seal the underside only. '
                'Use the additional wrap in that case.')
        self.assertEqual(format_installation_steps(text).splitlines(), [
            '1. Cut the board to 12.5 mm.',
            '2. Fit the ties at nom. 50 mm from each end.',
            '3. Apply the 30 × 30 mm fillet (min. 25 mm).',
            '4. If the floor is exposed from below, seal the underside only. Use the additional wrap in that case.',
        ])

    def test_preserve_optional_actions_and_recast_compulsory_passive(self):
        text = ('The collar must be fixed with four screws. A wrap may be installed only on the exposed side. '
                'FIREFLY HP is applied at both faces.')
        self.assertEqual(format_installation_steps(text).splitlines(), [
            '1. Fix the collar with four screws. A wrap may be installed only on the exposed side.',
            '2. Apply FIREFLY HP at both faces.',
        ])

    def test_numbered_repeats_remain_stable_and_wrapped_units_and_subconditions_stay_attached(self):
        text = ('1. Cut the batt. Fit it flush.\n'
                '2. Secure using stainless steel cable ties, nom. 50\nmm from each end and at 100 mm centres.\n'
                '3. Seal the opening:\n• For a 0–5 mm gap, apply to the face;\n'
                '• for a 6–15 mm gap, fill to a depth of 30 mm.\n'
                '4. Repeat steps 2–3 on the other side.')
        expected = [
            '1. Cut the batt. Fit it flush.',
            '2. Secure using stainless steel cable ties, nom. 50 mm from each end and at 100 mm centres.',
            '3. Seal the opening: For a 0–5 mm gap, apply to the face; for a 6–15 mm gap, fill to a depth of 30 mm.',
            '4. Repeat steps 2–3 on the other side.',
        ]
        result = format_installation_steps(text)
        self.assertEqual(result.splitlines(), expected)
        self.assertEqual(format_installation_steps(result), result)

    def test_missing_line_breaks_and_duplicate_extracted_markers(self):
        text = ('1. Allow a max. 2.5 mm gap. '
                '2. Apply the sealant to the full depth. 3. Fit the collar.\n'
                '4. 4. Tighten the screws.')
        self.assertEqual(format_installation_steps(text).splitlines(), [
            '1. Allow a max. 2.5 mm gap.', '2. Apply the sealant to the full depth.',
            '3. Fit the collar.', '4. Tighten the screws.',
        ])

    def test_source_passage_does_not_turn_permissions_or_prohibitions_into_commands(self):
        self.assertEqual(format_installation_steps(
            'The paircoil bundle passes through a concrete or masonry wall, with FyrePEX HP sealing the annular gap.'),
            '1. Pass the paircoil bundle through a concrete or masonry wall and seal the annular gap with FyrePEX HP.')
        for condition in ('The pipe must not pass through this wall.', 'The pipe may use the optional collar.'):
            self.assertEqual(format_installation_steps(condition), '1. ' + condition)

    def test_source_wrapping_keeps_dimensions_and_component_headings_together(self):
        text = ('A1 – PVC/PVC 5mm x 1.5mm² - Approx.\nDia 14mm\n'
                'Fixings: Screws 6 x 40mm, 3 Clips\n3 Clips')
        self.assertEqual(format_installation_steps(text).splitlines(), [
            '1. A1 – PVC/PVC 5mm x 1.5mm² - Approx. Dia 14mm',
            '2. Fixings: Screws 6 x 40mm, 3 Clips',
        ])

    def test_repeat_in_scope_only_and_support_step_applies_to_all_branches(self):
        text = ('Wrap only\n\n1. Fit one layer.\n2. Secure it.\n\n'
                'Four-sided wrap through the body of the FIREFLYBatt seal\n\n'
                '1. Pack the web.\n2. Fix the wrap.\n\nSupport the services independently.')
        self.assertEqual(format_installation_steps(text).splitlines(), [
            '1. Wrap only: Fit one layer.', '2. Wrap only: Secure it.',
            '3. Four-sided wrap through the body of the FIREFLYBatt seal: Pack the web.',
            '4. Four-sided wrap through the body of the FIREFLYBatt seal: Fix the wrap.',
            '5. Support the services independently.',
        ])

    def test_preserve_alternative_labels_and_restrictions(self):
        text = ('Choose one arrangement.\n1. (A) Fit 50 mm batt, or,\n'
                '2. (B) Fit the 50 × 50 mm fillet only if the specified interface is sealed.')
        result = format_installation_steps(text)
        self.assertTrue(result.startswith('1. Choose one arrangement.'))
        self.assertIn('(A) Fit 50 mm batt, or,', result)
        self.assertIn('(B) Fit the 50 × 50 mm fillet only if', result)
        self.assertEqual(format_installation_steps(result), result)

    def test_kroc_shs_wall_includes_panel_and_service_details_once(self):
        source = (
            'Reinforce the aperture perimeter with steel angles, fixed to the panels at approximately 300mm '
            'centres and bedded and sealed with Ryanfire Mastic. Coat the aperture and all cut board edges '
            'with Ryanfire Brush Grade Mastic. Fit two layers of Ryanfire 502 Board by friction fit, with '
            'the first layer flush with the unexposed wall face and a serpentine Ryanfire Mastic bead between '
            'the layers. Fit steel pigtail screws on the exposed face at 200mm centres, approximately 100mm '
            'from the aperture edge. Seal exposed board joints with a nominal 5mm Ryanfire Mastic bead.\n\n'
            'Fit Ryanfire 502 Board tightly around the service and mount the boards to the opening in the '
            'wall-specific arrangement.\nSeal exposed board edges with Ryanfire Brush Grade Mastic. Apply a '
            'nominal 5 mm bead of Ryanfire Mastic to all exposed and unexposed mating edges.\n'
            'Install two layers of Ryanfire ServoWrap around the SHS, extending 500 mm from the 502 Board '
            'face on each side, with 100 mm overlap at the mating join. Cover the horizontal exposed overlap '
            'across the full wrap width with Ryanfire Foil Tape. Fix the wrap with stainless-steel cable ties '
            '50 mm from each edge and a third tie centred between them. Apply a 30 × 30 mm Ryanfire Mastic '
            'fillet at the ServoWrap-to-board junction.')
        result = format_installation_steps(source)
        for number, line in enumerate(result.splitlines(), 1):
            self.assertTrue(line.startswith(f'{number}. '))
        for term in ('approximately 300 mm', 'all cut and exposed board edges', 'unexposed wall face',
                     'serpentine', '200 mm centres', 'approximately 100 mm', 'nominal 5 mm',
                     'all exposed and unexposed mating edges', 'two layers of Ryanfire ServoWrap',
                     '500 mm', 'on each side', '100 mm overlap', 'full wrap width', 'Ryanfire Foil Tape',
                     '50 mm from each edge', 'third tie centred', '30 × 30 mm'):
            self.assertIn(term, result)
        self.assertEqual(result.count('Ryanfire Brush Grade Mastic'), 1)
        self.assertEqual(format_installation_steps(result), result)

    def test_historical_only_record_keeps_installation_on_hold(self):
        self.assertEqual(format_installation_steps(
            'The linked source drawings are retained as historical evidence. '
            'No installation detail is verified for this record.'),
            '1. Obtain verified installation details before installing this system. '
            'The linked drawings are historical evidence only.')
