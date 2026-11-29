import unittest
from unittest.mock import patch

from estimator.reference_library import ReferenceLibrary
from estimator.technical_discovery import discovery_facets
from estimator.technical_service_classification import project_classifications
from estimator.technical_service_options import options
from estimator.library_filter_groups import grouped_filter_options


def classify(service, size, categories, services, former=None):
    record = {'id': 'original', 'fields': [{'label': 'Service', 'value': service},
                                         {'label': 'Service Size / Configuration', 'value': size}]}
    return project_classifications(record, {'category': categories, 'services': services},
                                   {} if former is None else former)


class TechnicalClassificationsTests(unittest.TestCase):
    def test_cable_filters_follow_the_named_cable_in_mixed_descriptions(self):
        cases = [
            ('Data pipes and power cable bundles', 'Power Cables', 'Data Cables'),
            ('Pipes - data; power cable bundles', 'Power Cables', 'Data Cables'),
            ('Power conduits and data cable bundles', 'Data Cables', 'Power Cables'),
            ('TPS pipes and coaxial cables', 'Coaxial Cables', 'TPS & Fire Alarm Cables'),
            ('CAT6 pipes and TPS power cables', 'TPS & Fire Alarm Cables', 'Data Cables'),
        ]
        for description, present, absent in cases:
            for heading, size in ((description, ''), ('Mixed Services', description)):
                with self.subTest(heading=heading, size=size):
                    item = {'id': 'example', 'fields': [
                        {'label': 'Service', 'value': heading},
                        {'label': 'Service Size / Configuration', 'value': size}]}
                    services = project_classifications(item, discovery_facets(item), {})['services']
                    self.assertIn(present, services)
                    self.assertNotIn(absent, services)

    def test_bundles_use_existing_types_and_mixed_stays_first(self):
        result = classify('Mixed Services', '', ['Electrical & Communications'],
                          ['Power Cable Bundles', 'Data Cable Bundles', 'Mixed Services',
                           'TPS & Fire Alarm Cable Bundles', 'Power Cables'])
        self.assertEqual(result['services'], ['Mixed Services', 'Cable Bundles', 'Communications Cables',
                                              'Data Cables', 'Power Cables',
                                              'TPS & Fire Alarm Cables'])

    def test_specific_cable_configurations_match_their_broader_services(self):
        power = {'D1 Power Cables', 'Power Cables'}
        comms = {'D2 Comms Cables', 'Communications Cables', 'Data Cables'}
        for service in (*power, *comms, 'Fibre Optic', 'Fibre Optic Cables', 'Coaxial Cables'):
            with self.subTest(service=service):
                expected = {'Cable Trays', service}
                if service == 'D1 Power Cables':
                    expected.update(power)
                if service == 'D2 Comms Cables':
                    expected.update(comms)
                if service == 'Data Cables' or service.startswith('Fibre Optic'):
                    expected.add('Communications Cables')
                result = classify('', '', ['Electrical & Communications'], ['Cable Trays', service])
                self.assertEqual(set(result['services']), expected)
                self.assertEqual(classify('', '', result['category'], result['services']), result)

    def test_a_documented_penetrant_under_a_bulkhead_replaces_legacy_na(self):
        result = classify('Copper pipe', '25 mm copper pipe', ['Bulkheads'], ['N/A'])
        self.assertEqual(result['services'], ['Copper Pipes'])
        self.assertEqual(result['category'], ['Bulkheads', 'Plumbing & Hydraulic'])

    def test_joint_category_and_historical_saved_selections(self):
        former = {}
        result = classify('Linear Joint', '', ['Blank Seal'], ['Linear Joints'], former)
        self.assertEqual(result, {'category': ['Linear Joints'], 'services': ['N/A']})
        self.assertEqual(classify('Linear Joint', '', result['category'], result['services']), result)
        library = ReferenceLibrary('.')
        with patch.object(library, '_load', return_value={
            '_technical_public_records': {'original': {}}, '_technical_former_classifications': former}):
            self.assertTrue(library.was_technical_classification('original', 'category', 'Blank Seal'))
            self.assertTrue(library.was_technical_classification('original', 'services', 'Linear Joints'))
            self.assertFalse(library.was_technical_classification('original', 'services', 'Blank Seal'))
            self.assertFalse(library.was_technical_classification('other', 'services', 'Linear Joints'))

    def test_fire_dampers_belong_to_hvac_including_legacy_joint_records(self):
        for category, services in [(['Blank Seal'], ['Fire Dampers']),
                                   (['Linear Joints'], ['Fire Dampers']),
                                   (['Plumbing & Hydraulic'], ['Fire Dampers', 'Flexible Ducts'])]:
            with self.subTest(category=category, services=services):
                result = classify('Linear Joint', '', category, services)
                self.assertEqual(result, {'category': ['HVAC & Mechanical'], 'services': services})
                self.assertEqual(classify('Linear Joint', '', result['category'], services), result)
        mixed = classify('Mixed Services', '', ['Linear Joints'], ['Copper Pipes', 'Fire Dampers'])
        self.assertEqual(mixed['category'], ['HVAC & Mechanical', 'Plumbing & Hydraulic'])

    def test_material_and_insulation_are_not_interchangeable(self):
        cases = [
            ('PE', 'Polyethylene pipe', ['Plastic Pipes', 'PE pipe'], ['PE pipe']),
            ('PE', 'High-density polyethylene pipe', ['Plastic Pipes'], ['HDPE pipe']),
            ('Insulated Iron Pipe', '', ['Lagged Pipes'], ['Lagged Iron Pipes']),
            ('Iron Pipe', '30 - 50 mm lagging', ['Lagged Pipes', 'Unlagged Iron Pipes'], ['Lagged Iron Pipes']),
            ('Iron Pipe', '50 mm OD', ['Unlagged Pipes', 'Unlagged Iron Pipes'], ['Unlagged Iron Pipes']),
            ('PEX AL', 'PEX-AL-PEX', ['Plastic Pipes', 'PEX pipe'], ['PEX-AL-PEX']),
            ('Kelox / Kekilit', '', ['Unlagged Pipes'], ['Kelox / KeKilit pipe']),
        ]
        for raw, size, old, expected in cases:
            with self.subTest(raw=raw, size=size):
                result = classify(raw, size, ['Plumbing & Hydraulic'], old)
                self.assertEqual(result['services'], expected)
                self.assertEqual(classify(raw, size, result['category'], expected), result)
        values = options(['PE pipe', 'Plastic Pipes', 'Power Cable Bundles'])
        listed = grouped_filter_options('services', [{'value': v, 'label': v} for v in values])
        self.assertEqual(next(row['group'] for row in listed if row['value']=='PE pipe'), 'Plastic pipes')
        self.assertNotIn('Plastic Pipes', values)

    def test_condensate_pipe_and_conduit_through_floorbox(self):
        pipe = classify('UPVC (Conduit)', 'Insulated uPVC condensate pipe', ['Plumbing & Hydraulic'],
                        ['Plastic Pipes', 'Conduits'])
        self.assertEqual(pipe['services'], ['uPVC pipe'])
        conduit = classify('UPVC (Conduit)', 'A uPVC conduit through a floorbox',
                           ['Electrical & Communications'], ['Conduits', 'Floor/Deck Boxes'])
        self.assertEqual(conduit['services'], ['Conduits'])
        floorbox = classify('GPO', 'Recessed electrical floorbox', ['Electrical & Communications'], ['Cable Bundles'])
        self.assertEqual(floorbox['services'], ['Electrical Floorboxes'])

    def test_gpo_uses_selected_boss_or_trafalgar_outlet_and_retains_other_services(self):
        for brand, service, size, selected, expected in [
            ('BOSS', 'GPO', 'Floorbox containing two 32 mm cable bundles.', ['Cable Bundles'],
             {'Electrical Floorboxes', 'Cable Bundles', 'GPO'}),
            ('BOSS', 'Wall Sockets — GPO', 'Steel wallbox', ['Wall Sockets'], {'Wall Sockets', 'GPO'}),
            ('Trafalgar', 'Cables - Power, Wall Socket - Power Point', '', ['Power Cables', 'Wall Sockets'],
             {'Power Cables', 'Wall Sockets', 'GPO'}),
            ('Trafalgar', 'Cables - Power, Wall Socket - Light Switch', '', ['Power Cables', 'Wall Sockets'],
             {'Power Cables', 'Wall Sockets'}),
            ('Trafalgar', 'Cables - Data & Comms, Wall Socket - Internet Port', '', ['Wall Sockets'], {'Wall Sockets'}),
            ('BOSS', 'UPVC (Conduit)', 'Conduits through a floorbox for a GPO', ['Conduits'], {'Conduits'}),
            ('Another manufacturer', 'Power outlet', '', ['Wall Sockets'], {'Wall Sockets'}),
        ]:
            with self.subTest(brand=brand, service=service):
                item = {'id': 'fixture', 'fields': [{'label': 'Service', 'value': service},
                        {'label': 'Service Size / Configuration', 'value': size},
                        {'label': 'Manufacturer', 'value': brand}]}
                facets = {'category': ['Electrical & Communications'], 'services': selected}
                assigned = project_classifications(item, facets, {})
                self.assertEqual(set(assigned['services']), expected)
                self.assertEqual(project_classifications(item, assigned, {}), assigned)

    def test_trafalgar_fyrepower_box_adds_gpo_to_switch_and_data_port_services(self):
        for system, service, size, selected in [
            ('CF-4191', 'Cables - Power, Wall Socket - Light Switch', 'Up to 5 x 1.5mm2 2C+ETPS cables',
             ['Power Cables', 'Wall Sockets']),
            ('CF-4192', 'Cables - Data & Comms, Wall Socket - Internet Port', 'Up to 2 x Cat6 cables',
             ['Communications Cables', 'Data Cables', 'Wall Sockets']),
        ]:
            with self.subTest(system=system):
                products = {'label': 'System Products', 'value': 'FyreFLEX Sealant, FyrePOWER GPO Box'}
                manufacturer = {'label': 'Manufacturer', 'value': 'Trafalgar'}
                item = {'id': system, 'fields': [manufacturer, products, {'label': 'Service', 'value': service},
                        {'label': 'Service Size / Configuration', 'value': size},
                        {'label': 'Installation Details', 'value': 'Refer to the FyrePOWER GPO Box detail.'}]}
                facets = {'category': ['Electrical & Communications'], 'services': selected}
                assigned = project_classifications(item, facets, {})
                self.assertEqual(set(assigned['services']), set(selected) | {'GPO'})
                self.assertEqual(project_classifications(item, assigned, {}), assigned)
                manufacturer['value'] = 'BOSS'
                self.assertEqual(set(project_classifications(item, facets, {})['services']), set(selected))
                manufacturer['value'] = 'Trafalgar'
                products['value'] = 'FyrePOWER GPO Box accessory'
                self.assertEqual(set(project_classifications(item, facets, {})['services']), set(selected))

    def test_only_a_cable_group_is_a_cable_bundle(self):
        cases = [
            ('Conduit Incl. Cables', '2 × 2.5 mm² TPS power cables per uPVC conduit, in a bundle of 2 × 25 mm uPVC condensate pipes.', False),
            ('HVAC Bundles', 'One paircoil with one TPS cable.', False),
            ('Cable tray', 'A 450 mm cable tray with 12 separate CAT6 cables.', False),
            ('Data cables', '8 CAT6 cables spaced apart and installed individually.', False),
            ('Fibre optic', 'Microduct bundle containing fibre optic cables.', False),
            ('GPO', 'Floorbox containing two 32 mm cable bundles.', True),
            ('Data Cables', 'Bundle of 6 × Cat6 cables.', True),
            ('10 × CAT6 Data Cables', 'One penetration hole, 42 mm diameter.', False),
            ('Power Cables', 'Up to 3 × TPS cables.', False),
            ('Data Cables', 'Two pairs of CAT6 cables in separate openings.', False),
            ('Data Cables', '10 × CAT6 cables strapped together.', True),
        ]
        for service, size, expected in cases:
            with self.subTest(service=service):
                values = classify(service, size, [], ['Data Cables', 'Cable Bundles'])
                self.assertEqual('Cable Bundles' in values['services'], expected)
        for label, wording in [('Local Protection', 'Cables are tied into a bundle and installed in the aperture.'),
                               ('Installation Details', 'For a power-cable bundle through a shaft wall, seal the gap.')]:
            record = {'id': 'cables', 'fields': [{'label': 'Service', 'value': 'Power cables'},
                                                  {'label': label, 'value': wording}]}
            self.assertIn('Cable Bundles', project_classifications(record, {'services': ['Power Cables']}, {})['services'])

    def test_mixed_assembly_gets_its_selected_components(self):
        record = {'id': 'entry', 'fields': [{'label': 'Assessment Scope', 'value':
                  'Up to 10 copper pipes with 32 mm nitrile lagging and up to 10 TPS cables.'}]}
        values = project_classifications(record, {'services': ['TPS & Fire Alarm Cables']}, {})
        self.assertEqual(set(values['services']), {'Mixed Services', 'Lagged Copper Pipes',
                                                   'Power Cables', 'TPS & Fire Alarm Cables'})
        self.assertEqual(project_classifications(record, values, {}), values)
        table = {'columns': ['Service Detail', 'FRL'], 'rows': [['PEX-AL-PEX pipe', '-/120/120'],
                                                                ['6 × CAT6 data cables', '-/60/60']]}
        record['fields'] = [{'label': 'Service', 'value': 'Mixed Services'},
                            {'label': 'Service Size / Configuration', 'value': '', 'table': table}]
        values = project_classifications(record, {'services': ['Mixed Services']}, {})
        self.assertEqual(set(values['services']), {'Mixed Services', 'PEX-AL-PEX',
                                                   'Data Cables', 'Communications Cables'})

    def test_only_a_mixed_scope_can_use_the_linked_approved_service_drawing(self):
        source = {'page': 2, 'sha256': '5305a7689b21e9eba004b6a6ce1c208ba0a0a386fa35fab914b1eef053db06b6'}
        size = {'label': 'Service Size / Configuration', 'value': 'Mixed service bundle, See Diagram for Approved Services'}
        record = {'id': 'mixed', 'sources': [source], 'fields': [size]}
        values = project_classifications(record, {'services': ['Mixed Services']}, {})
        self.assertTrue({'Lagged Copper Pipes', 'PEX-AL-PEX', 'Conduits', 'Fibre Optic', 'Cable Bundles'}
                        <= set(values['services']))
        individual = {**record, 'fields': [{'label': 'Service', 'value': 'HDPE pipe'}]}
        self.assertEqual(project_classifications(individual, {'services': ['HDPE pipe']}, {})['services'], ['HDPE pipe'])
        self.assertEqual(project_classifications({**record, 'sources': []}, {'services': ['Mixed Services']}, {})
                         ['services'], ['Mixed Services'])

    def test_boss_counted_cables_require_the_assessed_bundle_configuration(self):
        for service, size, report, expected in [
            ('CAT', 'Up to 38 x Cat6 data cables.', 'WF-FAS190335-R1.2', True),
            ('CAT', 'Up to 38 x Cat6 data cables (50 mm diam.).', 'WF-FAS190335-R1.2', True),
            ('TPS', 'Up to 22 × 2.5 mm², 2C+E TPS Power Cables.', 'WF-FAS190335-R1.2', True),
            ('TPS', 'Up to 4 × 0.75 mm², 2C+E TPS Power Cables.', 'WF-FAS190335-R1.2', False),
            ('CAT', 'Up to 38 x Cat6 data cables.', 'Different report', False),
        ]:
            with self.subTest(service=service, size=size, report=report):
                record = {'id': 'boss', 'source_label': 'BOSS Fire System Selector', 'fields': [
                    {'label': 'Service', 'value': service}, {'label': 'Service Size / Configuration', 'value': size},
                    {'label': 'Report Number', 'value': report}]}
                result = project_classifications(record, {'services': ['Cable Bundles']}, {})
                self.assertEqual('Cable Bundles' in result['services'], expected)

    def test_pvc_floorwastes_carry_both_services_for_the_selected_installation(self):
        expected = ['uPVC floorwaste', 'uPVC pipe']
        cases = [
            ('', '', {}, ['uPVC floorwaste'], expected),
            ('', '100 mm floor waste', {}, ['uPVC pipe'], expected),
            ('PVC FWG', '100 mm', {}, ['uPVC pipe'], expected),
            ('PVC-U DWV stack pipe or floor waste', 'DN65', {'Orientation': 'Horizontal'}, ['uPVC pipe'], expected),
            ('uPVC pipe', '100 mm, gully trap and security drain', {}, ['uPVC pipe'], expected),
            ('uPVC pipe', 'gully trap, 80 mm waste pipe', {}, ['uPVC pipe'], expected),
            ('PVC-DWV (SC)', '100 mm', {'Installation Type': 'Floor Waste & Shower - Retrofit'}, ['uPVC pipe'], expected),
            ('Pipes - PVC Floor Waste', '100 mm', {'Orientation': 'Horizontal'}, ['uPVC pipe'], expected),
            ('PVC-DWV (SC)', 'Also tested in a floorwaste configuration',
             {'Installation Type': 'Stack - Retrofit'}, ['uPVC pipe'], ['uPVC pipe']),
            ('Pipes - PVC Floor Waste, Pipes - PVC Stack', 'cPVC up to 60 mm',
             {'Orientation': 'Vertical'}, ['CPVC pipe'], ['CPVC pipe']),
            ('Pipes - PVC Floor Waste, Pipes - PVC Stack', 'DN100 stack with elbow',
             {'Orientation': 'Vertical'}, ['uPVC pipe'], ['uPVC pipe']),
            ('uPVC pipe', '40 mm copper floor waste and 50 mm uPVC pipe', {}, ['uPVC pipe'], ['uPVC pipe']),
            ('HDPE FWG', '100 mm', {'Installation Type': 'Floor waste'}, ['HDPE pipe'], ['HDPE pipe']),
            ('PVC pipe', 'DN80 stack', {'System Products': 'Floor Waste & Stack collar'}, ['uPVC pipe'], ['uPVC pipe']),
        ]
        for service, size, other_fields, old, wanted in cases:
            with self.subTest(service=service, size=size):
                fields = {'Service': service, 'Service Size / Configuration': size, **other_fields}
                record = {'id': 'pipe', 'fields': [{'label': label, 'value': value} for label, value in fields.items()]}
                values = project_classifications(record, {'category': ['Plumbing & Hydraulic'], 'services': old}, {})
                self.assertEqual(values['services'], wanted)
                self.assertEqual(project_classifications(record, values, {}), values)
