import unittest
from copy import deepcopy

from estimator.illustration_contacts import CONTACT_CAPTION, manufacturer_contact_url, present_illustration_contacts


class IllustrationContactTests(unittest.TestCase):
    def test_shared_drawing_uses_entry_owner_in_every_slot(self):
        image = {'id': 'shared', 'caption': 'Original figure', 'captions': ['Figure 1']}
        source = {'images': [image], 'fields': [{'label': 'Artistic Illustration', 'value': 'Figure 1',
                                                'images': [image]}]}
        for owner, url in [('TBA Firefly', 'https://tbafirefly.com.au/contact/'),
                           ('Allproof', 'https://allproof.com.au/contact/')]:
            item = present_illustration_contacts({**deepcopy(source), 'manufacturers': [owner]})
            self.assertEqual(item['illustration_contact_url'], url)
            self.assertEqual(item['fields'][0]['label'], 'Illustration')
            self.assertEqual(item['fields'][0]['value'], '')
            for img in item['images'] + item['fields'][0]['images']:
                self.assertEqual(img, {'id': 'shared', 'caption': CONTACT_CAPTION, 'caption_url': url})
        self.assertEqual(image['caption'], 'Original figure')

    def test_contact_uses_system_publisher_for_dual_brand(self):
        field = {'label': 'Manufacturer', 'value': 'Trafalgar\nRyanfire'}
        item = {'fields': [field], 'source_label': 'Trafalgar selector · Service Penetrations'}
        self.assertEqual(manufacturer_contact_url(item), 'https://tfire.com.au/contact-us/')
        self.assertIsNone(manufacturer_contact_url({'fields': [field]}))
        self.assertIsNone(manufacturer_contact_url({'manufacturers': ['unrecognised']}))

    def test_editor_retains_original_field_for_lossless_saves(self):
        field = {'label': 'Diagrams & Figures', 'value': 'Retained source evidence', 'images': [{'id': 'art'}]}
        item = {'fields': [field], 'filter_values': {'manufacturer': ['SNAP']}}
        present_illustration_contacts(item, for_editor=True)
        self.assertEqual((field['label'], field['value']), ('Diagrams & Figures', 'Retained source evidence'))
        self.assertEqual(field['images'][0]['caption_url'], 'https://www.snapcollars.com.au/#:~:text=1300%2076%2046%2026')

    def test_plural_legacy_heading_has_no_figure_description(self):
        field = {'label': ' Source Diagrams ', 'value': 'Previous caption', 'images': [{'id': 'drawing'}]}
        present_illustration_contacts({'fields': [field], 'manufacturers': ['BOSS']})
        self.assertEqual((field['label'], field['value']), ('Illustration', ''))
        self.assertEqual(field['images'][0]['caption_url'], 'https://bossfire.com/contact-us/')
