import unittest

from estimator.technical_physical_fields import canonical_barrier_type, complete_physical_fields


class PhysicalFieldTests(unittest.TestCase):
    def test_manual_types_use_the_same_single_and_combined_vocabulary(self):
        self.assertEqual(canonical_barrier_type('floor and wall'), 'Walls / Floors')
        self.assertEqual(canonical_barrier_type('shaft wall'), 'Shaft Walls')
        self.assertEqual(canonical_barrier_type('Floors, ceilings'), 'Floors / Ceilings')
        self.assertEqual(canonical_barrier_type('floors or unknown'), '')
        self.assertEqual(canonical_barrier_type(''), '')

    def values(self, fields, substrates, labels=()):
        fields = [{'label': 'System Products', 'value': 'Original product'}, *fields]
        result = complete_physical_fields(fields, {}, {'substrate': substrates}, labels)
        return {field['label']: field['value'] for field in result}

    def test_nonpenetrated_support_does_not_introduce_a_second_barrier_type(self):
        fields = [{'label': 'Barrier Construction', 'value': 'Horizontal separating element — AAC floor. '
                   'Vertical non-penetrated support — concrete wall.'}]
        self.assertEqual(self.values(fields, ['AAC floor'])['Barrier Type'], 'Floors')
        fields[0]['value'] = 'Concrete basement combined wall/floor.'
        self.assertEqual(self.values(fields, ['Concrete wall', 'Concrete floor'])['Barrier Type'], 'Walls / Floors')

    def test_narrowed_shaft_detail_keeps_only_matching_selector_option(self):
        fields = [{'label': 'Barrier Type', 'value': 'Shaft Walls'}]
        labels = ('Hebel 75mm', 'Shaftliner (CH Stud 25mm + 2x16mm)', 'WALSC 75mm')
        self.assertEqual(self.values(fields, [], labels)['Barrier Construction'], labels[1])

    def test_linked_constructions_keep_their_distinct_ratings(self):
        fields = [{'label': 'Barrier Construction', 'value': '', 'table_links': [
                      {'field': 'Service Size / Configuration', 'table_index': 0}]},
                  {'label': 'Service Size / Configuration', 'value': '', 'table': {
                      'columns': ['Barrier Construction', 'FRL'],
                      'rows': [['Concrete Slab, ≥120', '120 - MASTERCLIMA'], ['Concrete Slab, ≥150', '-/90/90']]}}]
        self.assertEqual(self.values(fields, ['Concrete floor'])['Barrier Construction'],
                         'Concrete Slab, ≥120 (120 - MASTERCLIMA)\nConcrete Slab, ≥150 (-/90/90)')


if __name__ == '__main__':
    unittest.main()
