"""Illustration derivatives cannot replace or bypass verified source evidence."""
from copy import deepcopy
import hashlib
from io import BytesIO
import json
from pathlib import Path
import tempfile
import unittest

from PIL import Image

from estimator.catalog import ValidationError
from estimator.firestopping_library import FirestoppingLibrary
from estimator.reference_library import ReferenceLibrary, ReferenceNotFound
from estimator.storage import Store
from test_reference_library import sample_library


class ReplicaTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name) / 'library'
        self.data, _, self.source = sample_library(self.root)
        self.library = ReferenceLibrary(self.root)
        self.replica = b'\x89PNG\r\n\x1a\nSynthetic reviewed derivative'
        self.folder = self.root / 'replicas'
        self.folder.mkdir()
        self.hash = hashlib.sha256(self.replica).hexdigest()
        self.file = self.folder / (self.hash + '.png')
        self.file.write_bytes(self.replica)
        self.entry = {'source_sha256': hashlib.sha256(self.source).hexdigest(),
            'file': self.file.name, 'sha256': self.hash, 'review': 'visual_review_passed'}
        self.write()

    def write(self):
        (self.folder / 'index.json').write_text(json.dumps({'version': 1, 'images': {'diagram-a': self.entry}}), encoding='utf-8')

    def test_reviewed_replica_and_original_have_separate_verified_endpoints(self):
        before = (self.root / 'library.json').read_bytes()
        detail = deepcopy(self.library.detail('penetration', 'pkb-001'))
        self.assertEqual(self.library.image_replicas(), {'diagram-a': self.entry})
        self.assertEqual(self.library.replica_asset('diagram-a')[:2], (self.replica, 'image/png'))
        self.assertEqual(self.library.display_asset('diagram-a')[0], self.replica)
        self.assertEqual(self.library.asset('diagram-a', False)[0], self.source)
        self.assertEqual(self.library.detail('penetration', 'pkb-001'), detail)
        self.assertEqual((self.root / 'library.json').read_bytes(), before)

    def test_thumbnail_uses_reviewed_replica_after_original_was_cached(self):
        def png(color):
            buffer = BytesIO()
            Image.new('RGB', (48, 48), color).save(buffer, format='PNG')
            return buffer.getvalue()

        original, replica = png('blue'), png('white')
        (self.root / 'images/diagram-a.png').write_bytes(original)
        source_hash = hashlib.sha256(original).hexdigest()
        self.data['images'][0]['sha256'] = source_hash
        (self.root / 'library.json').write_text(json.dumps(self.data), encoding='utf-8')
        (self.folder / 'index.json').unlink()
        library = FirestoppingLibrary(self.root, Store(self.root.parent / 'state.sqlite3'))
        original_thumbnail = library.image_thumbnail('diagram-a')

        replica_hash = hashlib.sha256(replica).hexdigest()
        filename = replica_hash + '.png'
        (self.folder / filename).write_bytes(replica)
        self.entry.update(source_sha256=source_hash, file=filename, sha256=replica_hash)
        self.write()

        thumbnail = library.image_thumbnail('diagram-a')
        self.assertNotEqual(thumbnail, original_thumbnail)
        with Image.open(BytesIO(thumbnail)) as image:
            self.assertEqual(image.getpixel((image.width // 2, image.height // 2)), (255, 255, 255))
        self.assertEqual(library.asset('diagram-a', False)[0], original)

    def test_unreviewed_stale_source_and_unsafe_entries_are_not_published(self):
        for change in ({'review': 'generated'}, {'source_sha256': '0' * 64},
                       {'file': '../source.png'}, {'sha256': 'bad'}):
            with self.subTest(change=change):
                original = deepcopy(self.entry)
                self.entry.update(change); self.write()
                self.assertEqual(self.library.image_replicas(), {})
                self.assertEqual(self.library.display_asset('diagram-a')[0], self.source)
                with self.assertRaises(ReferenceNotFound):
                    self.library.replica_asset('diagram-a')
                self.entry = original

    def test_changed_original_or_derivative_bytes_are_rejected(self):
        self.file.write_bytes(self.replica + b'changed')
        with self.assertRaisesRegex(ValidationError, 'changed after visual review'):
            self.library.replica_asset('diagram-a')
        self.file.write_bytes(self.replica)
        (self.root / 'images/diagram-a.png').write_bytes(self.source + b'changed')
        with self.assertRaisesRegex(ValidationError, 'source has changed'):
            self.library.replica_asset('diagram-a')

    def test_optional_missing_or_broken_registry_keeps_original_available(self):
        (self.folder / 'index.json').write_text('{invalid', encoding='utf-8')
        self.assertEqual(self.library.image_replicas(), {})
        self.assertEqual(self.library.asset('diagram-a', False)[0], self.source)
        self.assertEqual(self.library.display_asset('diagram-a')[0], self.source)
        (self.folder / 'index.json').unlink()
        self.assertEqual(self.library.image_replicas(), {})

    def test_archived_source_remains_verified_when_images_contains_sketch(self):
        archive = self.root / 'images_old'
        archive.mkdir()
        original = self.root / 'images/diagram-a.png'
        original.rename(archive / original.name)
        original.write_bytes(self.replica)
        self.assertEqual(self.library.asset('diagram-a', False)[0], self.source)
        self.assertEqual(self.library.replica_asset('diagram-a')[0], self.replica)
        (archive / original.name).write_bytes(self.source + b'changed')
        with self.assertRaisesRegex(ValidationError, 'source has changed'):
            self.library.replica_asset('diagram-a')

    def test_batch_installer_reuses_outputs_and_rejects_changed_sources_before_writing(self):
        from scripts.install_library_replicas import install
        manifest = self.root.parent / 'batch.json'
        job = {'status': 'generated_visual_review_passed', 'source_sha256': self.entry['source_sha256'],
            'aliases': ['diagram-a'], 'output': {'path': str(self.file), 'sha256': self.hash},
            'review': {'result': 'visual_review_passed', 'technical_approval': False,
                       'no_text': True, 'no_branding': True}}
        manifest.write_text(json.dumps({'jobs': [job]}), encoding='utf-8')
        before = (self.root / 'library.json').read_bytes()
        first = install(manifest, self.root)
        self.assertEqual((self.root / 'images/diagram-a.png').read_bytes(), self.replica)
        self.assertEqual((self.root / 'images_old/diagram-a.png').read_bytes(), self.source)
        self.assertEqual(self.library.asset('diagram-a', False)[0], self.source)
        self.assertEqual(install(manifest, self.root), first)
        self.assertEqual(first, {'registered_source_ids': 1, 'unique_replica_files': 1})
        self.assertEqual((self.root / 'library.json').read_bytes(), before)
        registry_before = (self.folder / 'index.json').read_bytes()
        for field in ('no_text', 'no_branding'):
            for value in (None, False, 'true', 1):
                with self.subTest(field=field, value=value):
                    job['review'][field] = value
                    manifest.write_text(json.dumps({'jobs': [job]}), encoding='utf-8')
                    with self.assertRaisesRegex(ValidationError, 'no text and no branding'):
                        install(manifest, self.root)
                    self.assertEqual((self.folder / 'index.json').read_bytes(), registry_before)
            job['review'][field] = True
        job['source_sha256'] = '0' * 64
        manifest.write_text(json.dumps({'jobs': [job]}), encoding='utf-8')
        with self.assertRaisesRegex(ValidationError, 'source changed'):
            install(manifest, self.root)
        self.assertEqual((self.folder / 'index.json').read_bytes(), registry_before)

    def test_sync_published_backfills_images_without_new_approval_or_evidence_change(self):
        from scripts.install_library_replicas import synchronize_images
        before = (self.root / 'library.json').read_bytes()
        registry_before = (self.folder / 'index.json').read_bytes()
        result = synchronize_images(self.root)
        self.assertEqual(result['images_updated'], 1)
        self.assertEqual(result['originals_archived'], 1)
        self.assertEqual((self.root / 'images/diagram-a.png').read_bytes(), self.replica)
        self.assertEqual(self.library.asset('diagram-a', False)[0], self.source)
        self.assertEqual(synchronize_images(self.root)['already_current'], 1)
        self.assertEqual((self.root / 'library.json').read_bytes(), before)
        self.assertEqual((self.folder / 'index.json').read_bytes(), registry_before)

    def test_sync_rejects_changed_output_before_moving_any_original(self):
        from scripts.install_library_replicas import synchronize_images
        self.file.write_bytes(self.replica + b'corrupt')
        with self.assertRaisesRegex(ValidationError, 'changed after visual review'):
            synchronize_images(self.root)
        self.assertFalse((self.root / 'images_old').exists())
        self.assertEqual((self.root / 'images/diagram-a.png').read_bytes(), self.source)

    def test_sync_jpeg_source_keeps_png_output_extension(self):
        from scripts.install_library_replicas import synchronize_images
        jpeg = b'\xff\xd8\xffSynthetic original JPEG'
        (self.root / 'images/diagram-a.png').unlink()
        (self.root / 'images/diagram-a.jpg').write_bytes(jpeg)
        fingerprint = hashlib.sha256(jpeg).hexdigest()
        self.data['images'][0].update(extension='.jpg', filename='image1.jpg', sha256=fingerprint)
        (self.root / 'library.json').write_text(json.dumps(self.data), encoding='utf-8')
        self.entry['source_sha256'] = fingerprint
        self.write()
        synchronize_images(self.root)
        self.assertEqual((self.root / 'images_old/diagram-a.jpg').read_bytes(), jpeg)
        self.assertFalse((self.root / 'images/diagram-a.jpg').exists())
        self.assertEqual((self.root / 'images/diagram-a.png').read_bytes(), self.replica)
        self.assertEqual(self.library.asset('diagram-a', False)[:2], (jpeg, 'image/jpeg'))

    def test_sync_rejects_changed_original_before_publishing(self):
        from scripts.install_library_replicas import synchronize_images
        changed = self.source + b'changed'
        (self.root / 'images/diagram-a.png').write_bytes(changed)
        with self.assertRaisesRegex(ValidationError, 'original image changed'):
            synchronize_images(self.root)
        self.assertFalse((self.root / 'images_old').exists())
        self.assertEqual((self.root / 'images/diagram-a.png').read_bytes(), changed)

    def test_installer_preserves_approved_jpeg_bytes_without_reencoding(self):
        from scripts.install_library_replicas import install
        jpeg = b'\xff\xd8\xffSynthetic approved JPEG render'
        output = self.root.parent / 'approved.jpg'
        output.write_bytes(jpeg)
        manifest = self.root.parent / 'approved-jpeg.json'
        manifest.write_text(json.dumps({'jobs': [{
            'status': 'generated_visual_review_passed', 'aliases': ['diagram-a'],
            'source_sha256': self.entry['source_sha256'],
            'output': {'path': str(output), 'sha256': hashlib.sha256(jpeg).hexdigest()},
            'review': {'result': 'visual_review_passed', 'technical_approval': False,
                       'no_text': True, 'no_branding': True}}]}), encoding='utf-8')
        install(manifest, self.root)
        self.assertEqual((self.root / 'images/diagram-a.jpg').read_bytes(), jpeg)
        self.assertEqual((self.root / 'images_old/diagram-a.png').read_bytes(), self.source)
        self.assertEqual(self.library.replica_asset('diagram-a')[:2], (jpeg, 'image/jpeg'))

    def test_sync_keeps_previous_presentation_and_verified_original(self):
        from scripts.install_library_replicas import synchronize_images
        synchronize_images(self.root)
        old = self.replica + b'previous presentation'
        (self.root / 'images/diagram-a.png').write_bytes(old)
        result = synchronize_images(self.root)
        self.assertEqual(result['previous_preserved'], 1)
        self.assertEqual((self.root / 'images/diagram-a.png').read_bytes(), self.replica)
        self.assertEqual((self.root / 'replicas/previous' / (hashlib.sha256(old).hexdigest() + '.png')).read_bytes(), old)
        self.assertEqual(self.library.asset('diagram-a', False)[0], self.source)

    def test_publishing_after_original_restore_does_not_archive_source_as_replica(self):
        from scripts.install_library_replicas import synchronize_images
        synchronize_images(self.root)
        (self.root / 'images/diagram-a.png').write_bytes(self.source)
        result = synchronize_images(self.root)
        self.assertEqual(result['previous_preserved'], 0)
        self.assertFalse((self.root / 'replicas/previous').exists())
        self.assertEqual((self.root / 'images/diagram-a.png').read_bytes(), self.replica)
        self.assertEqual((self.root / 'images_old/diagram-a.png').read_bytes(), self.source)
