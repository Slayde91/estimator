"""Offline application languages stay separate from project and source data."""
import ast
import hashlib
from html.parser import HTMLParser
import json
from pathlib import Path
import runpy
import re
import tempfile
import threading
import unittest

from feature_client import StaffConnection
from estimator.server import DEFAULT_CONTENT_SECURITY_POLICY, create_server

ROOT = Path(__file__).resolve().parents[1]

class LanguageAssetsTests(unittest.TestCase):
    def test_work_order_tracking_copy_covers_every_offline_language(self):
        # These dynamic captions, signature controls and server errors do not
        # all appear in the static HTML-marker coverage below.
        expected = (
            '% completed', '% claimed', '% completed {0}', '% claimed {0}',
            'Progress signed by', 'Progress signed by name',
            'Sign Progress signed by', 'Change Progress signed by',
            'Clear Progress signed by', 'Delete Progress signed by',
            'Closed by name', 'Sign Closed by', 'Change Closed by',
            'Clear Closed by', 'Delete Closed by', 'Previous notes',
            'Certification issued', 'Certification not issued', 'Completed',
            'Ongoing', 'On hold', 'Not completed',
            'Select an issued Quote to track work.',
            'The original issued Quote rows are unavailable.',
            'Record a completed percentage before signing work progress.',
            'Enter a percentage from 1 to 100, or leave it blank.',
            'Work tracking uses an unsupported format.',
            'Choose the issued Quote rows for this Work Order.',
            'Work tracking rows contain unsupported fields.',
            'Work tracking row identities are invalid.',
            'The issued Quote row snapshot changed. Reopen this Work Order.',
            'Work tracking belongs to a Work Order.',
            'Work tracking belongs to a different project.',
            "Work tracking must use this Work Order's linked issued Quote.",
            'Reload this application before editing tracked work.',
            'The original issued Quote rows are unavailable or changed. Reopen this Work Order.',
            'Choose a listed certification or completion status.',
            'Works in Progress', 'Work Order Claim', 'Work Order Completion',
            'Certification details', 'Closed by', 'Product / Service', 'Unit price',
        )
        builder = runpy.run_path(str(ROOT / 'scripts/build_language_catalog.py'))
        payload, _ = builder['build']()
        messages = json.loads(payload.split('Object.freeze(', 1)[1].rsplit(');', 1)[0])
        for source in expected:
            with self.subTest(source=source):
                self.assertIn(source, messages)
                builder['validate_translations'](Path('tracking copy'), source, messages[source], builder['LANGUAGES'])

    def test_catalog_is_complete_deterministic_and_current(self):
        builder = runpy.run_path(str(ROOT / 'scripts/build_language_catalog.py'))
        payload, count = builder['build']()
        self.assertGreater(count, 500)
        self.assertEqual((ROOT / 'static/language-catalog.js').read_text(encoding='utf-8'), payload)
        messages = {}
        for path in (ROOT / 'static/locales').glob('*.json'):
            base = builder['read_catalog'](path)
            additions = builder['read_catalog'](path.parent / 'additions' / path.name)
            self.assertEqual(set(base), set(additions), path.name)
            for source, translations in base.items():
                self.assertEqual(len(translations), 5)
                self.assertEqual(len(additions[source]), 3)
                messages[source] = translations + additions[source]
        for key in ['Language', 'Application language', 'Home', 'Settings', 'Document', 'Recalculate']:
            self.assertIn(key, messages)
            self.assertEqual(len(messages[key]), 8)
        self.assertEqual(builder['LANGUAGES'], ('zh-Hans', 'hi', 'es', 'ar', 'th', 'ko', 'tl', 'vi', 'fr', 'bn', 'ur'))
        for locale in builder['EXTRA_LANGUAGES']:
            extra = builder['read_catalog'](ROOT / f'static/locales/extra/{locale}.json')
            self.assertEqual(set(extra), set(messages))
            for source, translation in extra.items():
                builder['validate_translations'](ROOT / f'{locale}.json', source, [translation], [locale])
        compiled = json.loads(payload.split('Object.freeze(', 1)[1].rsplit(');', 1)[0])
        self.assertTrue(all(len(translations) == 11 for translations in compiled.values()))
        for source, original_translations in messages.items():
            self.assertEqual(compiled[source][:8], original_translations)
        class Markers(HTMLParser):
            def handle_starttag(inner, tag, attrs):
                for name, value in attrs:
                    if name.startswith('data-i18n'):
                        self.assertIn(value, messages, f'Missing static translation: {value}')
        for page in (ROOT / 'static').glob('*.html'):
            with self.subTest(page=page.name):
                Markers().feed(page.read_text(encoding='utf-8'))

    def test_duplicate_keys_and_placeholder_multiplicity_are_rejected(self):
        builder = runpy.run_path(str(ROOT / 'scripts/build_language_catalog.py'))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'duplicate.json'
            path.write_text('{"Home":["a"],"Home":["b"]}', encoding='utf-8')
            with self.assertRaisesRegex(ValueError, 'duplicate source message'):
                builder['read_catalog'](path)
            with self.assertRaisesRegex(ValueError, 'placeholders changed'):
                builder['validate_translations'](path, '{0} + {0} = {1}', ['{0} = {1}'], ['ko'])
            with self.assertRaisesRegex(ValueError, 'missing languages'):
                builder['validate_translations'](path, 'Home', ['홈'], ['ko', 'tl', 'vi'])

    def test_missing_additional_message_cannot_be_published_as_complete(self):
        builder = runpy.run_path(str(ROOT / 'scripts/build_language_catalog.py'))
        build = builder['build']
        original_root = build.__globals__['ROOT']
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            locales = root / 'static/locales'
            (locales / 'additions').mkdir(parents=True)
            (locales / 'test.json').write_text(json.dumps({'Home': ['一', 'एक', 'Uno', 'واحد', 'หนึ่ง']}), encoding='utf-8')
            (locales / 'additions/test.json').write_text('{}', encoding='utf-8')
            try:
                build.__globals__['ROOT'] = root
                with self.assertRaisesRegex(ValueError, 'source keys differ'):
                    build()
                (locales / 'additions/test.json').write_text(json.dumps({'Home': ['홈', 'Simula', 'Trang chủ']}), encoding='utf-8')
                (locales / 'extra').mkdir()
                for locale, translation in [('fr', 'Accueil'), ('bn', 'হোম'), ('ur', 'ہوم')]:
                    (locales / f'extra/{locale}.json').write_text(json.dumps({'Home': translation}), encoding='utf-8')
                self.assertEqual(build()[1], 1)
                (locales / 'extra/ur.json').write_text('{}', encoding='utf-8')
                with self.assertRaisesRegex(ValueError, 'source keys differ'):
                    build()
            finally:
                build.__globals__['ROOT'] = original_root

    def test_exact_assets_in_both_editions_preserve_security_and_database(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            for edition in ['full', 'standard']:
                server = create_server(0, folder / f'{edition}.sqlite3', library_directory=folder / f'library-{edition}', edition=edition)
                thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
                database = folder / f'{edition}.sqlite3'
                before = hashlib.sha256(database.read_bytes()).hexdigest()
                def get(route):
                    connection = StaffConnection(server, timeout=30)
                    try:
                        connection.request('GET', route); response = connection.getresponse()
                        return response.status, dict(response.getheaders()), response.read()
                    finally: connection.close()
                try:
                    for name, mime in [('language.js', 'text/javascript; charset=utf-8'), ('language-catalog.js', 'text/javascript; charset=utf-8'), ('language.css', 'text/css; charset=utf-8')]:
                        status, headers, body = get('/' + name)
                        self.assertEqual(status, 200)
                        self.assertEqual(headers['Content-Type'], mime)
                        self.assertEqual(headers['Content-Security-Policy'], DEFAULT_CONTENT_SECURITY_POLICY)
                        self.assertEqual(headers['X-Content-Type-Options'], 'nosniff')
                        self.assertEqual(body, (ROOT / 'static' / name).read_bytes())
                        self.assertEqual(get('/' + name + '/extra')[0], 404)
                    status, _, body = get('/')
                    self.assertEqual(status, 200)
                    self.assertIn(b'id="application-language"', body)
                    self.assertNotIn(b'src="/language-catalog.js"', body)
                    status, headers, french = get('/locale-packs/fr.json')
                    self.assertEqual(status, 200)
                    self.assertEqual(headers['Content-Type'], 'application/json; charset=utf-8')
                    self.assertEqual(french, (ROOT / 'static/locale-packs/fr.json').read_bytes())
                    class Picker(HTMLParser):
                        def __init__(inner):
                            super().__init__()
                            inner.inside = False
                            inner.options = []
                        def handle_starttag(inner, tag, attrs):
                            attrs = dict(attrs)
                            if tag == 'select':
                                inner.inside = attrs.get('id') == 'application-language'
                            elif tag == 'option' and inner.inside:
                                inner.options.append(attrs)
                        def handle_endtag(inner, tag):
                            if tag == 'select':
                                inner.inside = False
                    picker = Picker(); picker.feed(body.decode('utf-8'))
                    runtime = (ROOT / 'static/language.js').read_text(encoding='utf-8')
                    runtime_locales = ast.literal_eval(re.search(r'const languages = Object.freeze\((\[[^\n]+\])\)', runtime)[1])
                    builder = runpy.run_path(str(ROOT / 'scripts/build_language_catalog.py'))
                    expected = ['en', *builder['LANGUAGES']]
                    self.assertEqual(runtime_locales, expected, 'Runtime indexes must match the compiled translation order')
                    self.assertEqual([option['value'] for option in picker.options], expected,
                                     'Every supported translation must be selectable in both editions')
                    for code in ('fr', 'bn', 'ur'):
                        option = next(option for option in picker.options if option['value'] == code)
                        self.assertEqual(option['lang'], code)
                        self.assertEqual(option.get('dir', 'ltr'), 'rtl' if code == 'ur' else 'ltr')
                    if edition == 'standard': self.assertNotIn(b'/takeoffs.js', body)
                    self.assertEqual(before, hashlib.sha256(database.read_bytes()).hexdigest())
                finally:
                    server.shutdown(); server.server_close(); thread.join()
