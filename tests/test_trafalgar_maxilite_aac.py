import unittest
from unittest.mock import patch

from estimator.firefly_reference_review import fingerprint
from estimator.trafalgar_maxilite_aac import aac_alternative_key, aac_effective_fields, aac_installation_steps
from estimator.trafalgar_remaining_early import _REVIEWED, _maxilite_installation, project_narrowed_maxilite


class MaxiliteAacTests(unittest.TestCase):
    def test_assessed_limits_in_properties_and_instructions_for_all_48_records(self):
        service_limits = {
            'Cables - Aluminium': ('four 120 mm² cables', '300 mm'),
            'Cables - Fibre Optic': ('NBN-grade fibre-optic cable', '300 mm'),
            'Cables - Fire': ('twelve 2.5 mm²', '300 mm'),
            'Cables - Power': ('D1 Group A', '600 mm'),
            'Cables - Data & Comms': ('D2 Group B', '450 mm'),
            'Paircoil Bundle': ('20 mm of fire-rated insulation', '300 mm'),
            'Pipes - Insulated': ('38 mm thick rockwool', '300 mm'),
            'Pipes - Copper': ('NB50 (50 mm OD maximum)', '300 mm'),
            'Pipes - Steel': ('NB50 (60 mm OD maximum)', '300 mm'),
            'Cable Trays': ('D1 Group A power cables only', '600 mm'),
            'Mixed Service Penetration': ('one to three RG6 coaxial', '300 mm'),
            'Pipes - PVC Floor Waste, Pipes - PVC Stack': ('NB50 (60 mm OD maximum)', '300 mm'),
        }
        for wall in ('Hebel', 'WALSC'):
            for casing in ('Mini', 'Maxi'):
                for service, (loading, wrap) in service_limits.items():
                    with self.subTest(wall=wall, casing=casing, service=service):
                        values = {'Barrier Construction': f'{wall} 75mm',
                                  'System Products': f'FyreBOARD Maxilite, SuperSTOPPER {casing}',
                                  'Service': service}
                        fields = aac_effective_fields(values)
                        text = _maxilite_installation(values)
                        lines = text.splitlines()
                        self.assertEqual([line.partition('. ')[0] for line in lines],
                                         ['1', '2', '3', '4', '5', '6'])
                        casing_name = 'Square Mini' if casing == 'Mini' else 'Maxi'
                        self.assertTrue(lines[0].startswith(f'1. Cut the board for the {casing_name}'))
                        self.assertEqual(fields['FRL'], '-/90/30')
                        self.assertIn(f'single-mesh {wall} AAC', fields['Barrier Construction'])
                        self.assertNotIn('rated with the opening', text)
                        self.assertNotIn('Use the listed loading', text)
                        self.assertNotRegex(' '.join([text, *fields.values()]).lower(),
                                            r'\b(?:tables?|figs?|figures?|pages?|appendix|sections?|'
                                            r'manual|reports?|t-card|fco|branz|fc10266)\b|\bpp?\.\s*\d|§')
                        self.assertIn('exposed casing, flanges and services', text)
                        self.assertIn('outer board edge and inner opening edge', text)
                        self.assertIn('40 mm intumescent foam end plugs', text)
                        self.assertIn('10g × 100 mm', text)
                        self.assertIn('15 × 15 mm', text)
                        self.assertIn('steel cable ties', text)
                        self.assertIn('inner perimeter', fields['Seal Depth / Fillet Size'])
                        self.assertIn(loading, fields['Service Size / Configuration'])
                        self.assertIn(wrap, fields['Service Wrap'])
                        self.assertIn(wrap, text)
                        if service in ('Cables - Power', 'Cables - Data & Comms', 'Cable Trays'):
                            self.assertIn('loose, foil-free', fields['Service Wrap'])
                        if service == 'Mixed Service Penetration':
                            self.assertIn('bare copper pipe up to NB25', fields['Service Size / Configuration'])
                            self.assertIn('without a tray', fields['Service Size / Configuration'])
                        if service == 'Cable Trays':
                            self.assertIn('1000 mm', fields['Service Size / Configuration'])
                            self.assertIn('between the tray and foam', text)

    def test_sprinkler_pipe_is_the_selected_service_and_drainage_is_a_separate_record(self):
        for wall, key in (('Hebel', 'trafalgar-selector-4775'), ('WALSC', 'trafalgar-selector-4778')):
            values = {'Barrier Construction': f'{wall} 75mm', 'System Products': 'SuperSTOPPER Maxi',
                      'Service': 'Pipes - PVC Floor Waste, Pipes - PVC Stack'}
            self.assertEqual(aac_effective_fields(values)['Service'], 'cPVC sprinkler pipe')
            steps = aac_installation_steps(values)
            self.assertIn('cPVC fire sprinkler pipe', aac_effective_fields(values)['Service Size / Configuration'])
            self.assertEqual(aac_alternative_key(values), key)
            self.assertNotIn('FyreCOLLAR', ' '.join(steps))

    def test_direct_mount_alternative_uses_local_id_for_matching_casing_and_wall(self):
        values = {'Barrier Construction': 'Hebel 75mm', 'System Products': 'SuperSTOPPER Mini',
                  'Service': 'Pipes - Steel'}
        self.assertEqual(aac_alternative_key(values), 'trafalgar-selector-3491')
        self.assertNotIn('CF-', ' '.join(aac_installation_steps(values)))
        self.assertEqual(aac_effective_fields(values)['FRL'], '-/90/30')
        values['System Products'] = 'SuperSTOPPER Maxi'
        self.assertEqual(aac_alternative_key(values), 'trafalgar-selector-3291')
        values['Barrier Construction'] = 'WALSC 75mm'
        self.assertIsNone(aac_alternative_key(values))

    def test_reviewed_alternative_is_a_related_record_only_when_visible(self):
        parent_key = 'trafalgar-selector-test'
        alternative = 'trafalgar-selector-3496'
        direct = 'existing-direct-alternative'
        fields = [{'label': label, 'value': value} for label, value in (
            ('Barrier Construction', 'Hebel 75mm'), ('Orientation', 'Vertical'), ('Service', 'Pipes - Insulated'),
            ('System Products', 'FyreBOARD Maxilite, SuperSTOPPER Mini'), ('FRL', '-/90/90'),
            ('Report Number', 'FC10266-01-5'))]
        parent = {'id': parent_key, 'source_label': 'Trafalgar selector · Service Penetrations',
                  'fields': fields, 'filter_values': {}}
        for visible in (False, True):
            with self.subTest(visible=visible), patch.dict(_REVIEWED, {'test': fingerprint(fields)}, clear=True):
                records = {parent_key: parent}
                if visible:
                    records[alternative] = {'id': alternative}
                data = {'_technical_public_records': records, '_manual_technical_sources': {},
                        '_technical_discovery': {parent_key: {}}, '_technical_related_records': {parent_key: [direct]},
                        '_technical_public_ids': {alternative: 'CF-1155'} if visible else {},
                        '_technical_id_lookup': {'CF-1155': alternative} if visible else {}}
                project_narrowed_maxilite(data)
                projected = data['_technical_public_records'][parent_key]['fields']
                self.assertNotIn('Alternative System', [field['label'] for field in projected])
                self.assertEqual(data['_technical_related_records'][parent_key], [direct, alternative] if visible else [direct])
