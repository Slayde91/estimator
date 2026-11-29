import gzip
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from estimator.scope_review_publication import PUBLICATION, apply_publication, evidence_key, revised_fields


class ScopePublicationTests(unittest.TestCase):
    def test_invalid_type_rejects_release_before_any_entries_change(self):
        with TemporaryDirectory() as temp:
            directory = Path(temp)
            (directory / 'reviews').mkdir()
            for invalid in ([], ['Core hole', 'Oversized core hole'], ['Unknown']):
                with self.subTest(invalid=invalid):
                    decisions = {'first': {'facets': {'type': ['Core hole']}},
                                 'second': {'facets': {'type': invalid}}}
                    with gzip.open(directory / 'reviews' / PUBLICATION, 'wt', encoding='utf-8') as f:
                        json.dump({'version': 1, 'entries': decisions, 'digest': 'test'}, f)
                    data = {}
                    with self.assertRaisesRegex(ValueError, 'second must assign exactly one opening Type'):
                        apply_publication(data, directory)
                    self.assertEqual(data, {})

    def test_withdrawal_only_records_the_empty_review_status(self):
        data = {'_visible': {'technical': ['restored']}, '_technical_id_lookup': {'CF-01': 'restored'}}
        with TemporaryDirectory() as temp:
            directory = Path(temp)
            (directory / 'reviews').mkdir()
            with gzip.open(directory / 'reviews' / PUBLICATION, 'wt', encoding='utf-8') as f:
                json.dump({'version': 1, 'entries': {}, 'digest': 'withdrawn'}, f)
            apply_publication(data, directory)
        self.assertEqual(data, {
            '_visible': {'technical': ['restored']}, '_technical_id_lookup': {'CF-01': 'restored'},
            '_scope_review_status': dict(reviewed=0, held=0, pending=0, drifted=0, release='withdrawn'),
        })

    def test_replacing_a_table_drops_obsolete_links_and_retains_images(self):
        fields = [
            {'label':'Assessment Scope','value':'Former note'},
            {'label':'Barrier Construction','table':{'columns':['Option'], 'rows':[['old']]},
             'table_captions':['Former caption'], 'images':[{'id':'original-image'}]},
            {'label':'FRL','value':'-/60/60','table_links':[{'field':'Barrier Construction','table_index':0}]},
        ]
        table={'columns':['Named assembly option'], 'rows':[['H1-1']]}
        result={f['label']:f for f in revised_fields(fields,{'remove':['Assessment Scope'],'tables':{'Barrier Construction':[table]}})}
        self.assertNotIn('Assessment Scope',result)
        self.assertNotIn('table',result['Barrier Construction'])
        self.assertEqual(result['Barrier Construction']['tables'],[table])
        self.assertEqual(result['Barrier Construction']['images'],[{'id':'original-image'}])
        self.assertFalse(result['FRL'].get('table_links'))
        self.assertTrue(fields[2]['table_links'])

    def test_release_holds_only_the_selected_ids_and_fails_closed_if_evidence_changes(self):
        records={k:{'id':k,'title':k,'fields':[{'label':'Service','value':'Pipe'}]} for k in ('ok','review','changed','other')}
        data={'_visible':{'technical':list(records)},'_technical_public_records':dict(records),
              '_links':{'penetration':{'p':[{'id':k} for k in records]}},
              '_technical_related_records':{'ok':['review','other']},'_technical_id_lookup':{'CF-01':'review'},
              '_technical_discovery':{k:{} for k in records},'_technical_relevance_fields':{},'_searches':{'technical':{}}}
        decisions={k:{'guard':evidence_key(records[k]),'hold':k=='review','pending':k=='review',
                      'remove':['Assessment Scope'],'tables':{},'set':{'Service':'Copper pipe'}} for k in ('ok','review','changed')}
        records['changed']['fields'][0]['value']='Revised'
        with TemporaryDirectory() as temp:
            directory=Path(temp); (directory/'reviews').mkdir()
            with gzip.open(directory/'reviews'/PUBLICATION,'wt',encoding='utf-8') as f:
                json.dump({'entries':decisions,'version':1,'digest':'test'},f)
            apply_publication(data,directory)
        self.assertEqual(data['_visible']['technical'],['ok','other'])
        self.assertEqual(data['_technical_related_records']['ok'],['other'])
        self.assertEqual(data['_links']['penetration']['p'],[{'id':'ok'},{'id':'other'}])
        self.assertEqual(data['_scope_review_status']['drifted'],1)
        self.assertEqual(data['_scope_review_status']['pending'],2)
        self.assertFalse(data['_technical_id_lookup'])
        self.assertEqual(records['ok']['fields'][0]['value'],'Pipe')
