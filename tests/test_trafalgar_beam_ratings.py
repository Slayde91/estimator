from contextlib import closing
from copy import deepcopy
import sqlite3
from types import SimpleNamespace
import unittest

from estimator.firefly_reference_review import fingerprint
from estimator.technical_image_assignments import apply_image_assignments, ensure_assignment_schema
from estimator.technical_library_edits import TechnicalEdits
from estimator.trafalgar_beam_ratings import _DRAWING, _LEGACY, project_wrap_free_beams


def beam(size, frl, wall='Concrete wall', drawing=_DRAWING, **extra):
    fields = {'Service Size / Configuration': size, 'FRL': frl,
              'Assessment Scope': 'FAS210123 R2.0 Table 97 and FAS200363 R2.4. T000425. ' + _LEGACY,
              'Report Number': 'FAS 210123', 'Service Wrap': 'Wrap Free',
              'Service': 'Structural Elements', 'System Products': 'FyreBATT 50, FyreMASTIC A-R',
              'Barrier Construction': wall, 'Maximum Opening Size': '600 × 600 mm',
              'Seal Depth / Fillet Size': '13 mm', 'Installation Details': 'Install per T000425.'}
    return {'title': f'{size} — {wall} — {frl}', 'source_label': 'Trafalgar selector · FyreBATT 50',
            'fields': [{'label': name, 'value': value} for name, value in fields.items()],
            'sources': [{'sha256': drawing}], 'filter_values': {'frl': [frl], 'report': ['FAS 210123']}, **extra}


class TrafalgarBeamRatingsTests(unittest.TestCase):
    def test_report_links_follow_the_specific_assessment_scope(self):
        host = beam('Unwrapped universal beam 150UB14', '-/120/60')
        cited, uncited = beam('250UB31', '-/120/30'), beam('250UB31', '-/120/30')
        primary_link = {'label': 'FAS 210123', 'url': 'https://tfire.com.au/documents/FyreBATT-50-Assessment-Report'}
        for record in (cited, uncited):
            next(f for f in record['fields'] if f['label'] == 'Report Number')['report_links'] = [primary_link]
        cited_scope = next(f for f in cited['fields'] if f['label'] == 'Assessment Scope')
        cited_scope['value'] = cited_scope['value'].replace('FAS200363 R2.4', 'FAS200363R2.4')
        scope = next(f for f in uncited['fields'] if f['label'] == 'Assessment Scope')
        scope['value'] = scope['value'].replace(' and FAS200363 R2.4', '')
        records = {'host': host, 'cited': cited, 'uncited': uncited}
        data = {'_technical_public_records': records,
                '_technical_discovery': {k: deepcopy(r['filter_values']) for k, r in records.items()}}
        project_wrap_free_beams(data)
        report = next(f for f in records['cited']['fields'] if f['label'] == 'Report Number')
        self.assertEqual(report['report_links'], [primary_link, {
            'label': 'FAS 200363', 'url': 'https://tfire.com.au/documents/FyreBATT-50-Substrate-Bulkheads'}])
        uncited_report = next(f for f in records['uncited']['fields'] if f['label'] == 'Report Number')
        self.assertEqual(uncited_report['value'], 'FAS 210123')
        self.assertEqual(uncited_report['report_links'], [primary_link])
        self.assertEqual(data['_technical_discovery']['uncited']['report'], ['FAS 210123'])

    def test_existing_reviewed_drawing_survives_corrected_rating_and_subsequent_title_edit(self):
        source = beam('250UB31', '-/120/30')
        records = {'beam': source, 'host': beam('Unwrapped universal beam 150UB14', '-/120/60')}
        data = {'_technical_public_records': records, '_manual_technical_images': set(),
                '_technical_discovery': {k: deepcopy(r['filter_values']) for k, r in records.items()}}
        history = project_wrap_free_beams(data)
        before_correction, before_scope_removal = history['beam']
        self.assertEqual(before_correction, source)
        self.assertIn('page 164', next(f['value'] for f in before_scope_removal['fields']
                                       if f['label'] == 'Assessment Scope'))
        corrected = records['beam']
        with closing(sqlite3.connect(':memory:')) as db:
            edits = TechnicalEdits(SimpleNamespace(connect=lambda: db))
            db.execute('BEGIN IMMEDIATE')
            ensure_assignment_schema(db)
            db.execute('INSERT INTO technical_library_image_assignments VALUES (?,?,?,?,?,?,1)',
                       ('beam', fingerprint(before_scope_removal), '', 'technical-source-verified', '', 'T000425'))
            db.commit()
            self.assertEqual(apply_image_assignments(data, db, history), {'beam': corrected})
            self.assertIn('technical-source-verified', data['_manual_technical_images'])
            renamed = {**corrected, 'title': 'New descriptive title'}
            edits.save('beam', 0, 'source', renamed, retain_image_from=data['_technical_image_source_hashes']['beam'])
            stored = db.execute('SELECT record_sha256, revision FROM technical_library_image_assignments').fetchone()
            self.assertEqual(stored, (fingerprint(renamed), 2))

    def test_specific_beam_wall_and_drawing_with_matching_imported_rating(self):
        records = {
            'host': beam('Unwrapped universal beam 150UB14', '-/120/60'),
            'lower-host': beam('Unwrapped universal beam 150UB14', '-/60/60', 'Lower-rated wall'),
            'selected': beam('250UB31', '-/120/30'),
            'large': beam('610UB125', '-/120/30'),
            'lower': beam('250UB31', '-/60/30', 'Lower-rated wall'),
            'largelower': beam('610UB125', '-/60/30', 'Lower-rated wall'),
            'nonmatching': beam('250UB31', '-/90/30'),
            'override': beam('250UB31', '-/120/30', editable=True),
            'other-drawing': beam('250UB31', '-/120/30', drawing='different'),
            'unknown-wall': beam('250UB31', '-/120/30', wall='Unverified wall'),
            'unlisted': beam('410UB54', '-/120/30'),
            'different-facet': beam('250UB31', '-/120/30'),
            'other-supplier': beam('250UB31', '-/120/30', source_label='Other manufacturer'),
        }
        facets = {key: deepcopy(record['filter_values']) for key, record in records.items()}
        facets['different-facet']['frl'] = ['-/120/90']
        display = ('Beam — -/120/30', ('address',), {'title': 'Beam — -/120/30'})
        data = {'_technical_public_records': records, '_technical_discovery': facets,
                '_technical_variant_display': {'selected': display}}
        original = deepcopy(data)
        changed = project_wrap_free_beams(data)
        expected = {'host': '-/120/60', 'lower-host': '-/60/60', 'selected': '-/120/60',
                    'large': '-/120/45', 'lower': '-/60/60', 'largelower': '-/60/45'}
        self.assertEqual(set(changed), set(expected))
        for key, frl in expected.items():
            record = records[key]
            fields = {f['label']: f['value'] for f in record['fields']}
            self.assertEqual(changed[key][0], original['_technical_public_records'][key])
            self.assertEqual(fields['FRL'], frl)
            self.assertIn(frl, record['title'])
            self.assertEqual(record['filter_values']['frl'], [frl])
            self.assertEqual(facets[key]['frl'], [frl])
            self.assertNotIn('Assessment Scope', fields)
            self.assertEqual(fields['Report Number'].splitlines(), ['FAS 210123', 'FAS 200363'])
            self.assertEqual(record['filter_values']['report'], ['FAS 210123', 'FAS 200363'])
            self.assertEqual(facets[key]['report'], ['FAS 210123', 'FAS 200363'])
            self.assertEqual(record['sources'], original['_technical_public_records'][key]['sources'])
            self.assertEqual(fields['Installation Details'], 'Install per T000425.')
        for key in records.keys() - expected.keys():
            self.assertEqual(records[key], original['_technical_public_records'][key])
            self.assertEqual(facets[key], original['_technical_discovery'][key])
        self.assertEqual(data['_technical_variant_display']['selected'],
                         ('Beam — -/120/60', ('address',), {'title': 'Beam — -/120/60'}))
        self.assertEqual(project_wrap_free_beams(data), {})
