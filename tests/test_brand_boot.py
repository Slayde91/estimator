"""Browser startup artwork and favicon contracts."""

from hashlib import sha256
import unittest

from PIL import Image

from estimator.catalog import ROOT
from estimator.edition import render_index
from scripts.make_classifire_icon import MARK_BOUNDS, SOURCE_SHA256, SIZES


class BrandBootTests(unittest.TestCase):
    def test_original_full_logo_and_legacy_assets_are_unchanged(self):
        expected = {'classifire-logo.png': SOURCE_SHA256,
            'ceasefire-logo.png': 'b390a843144556546558d166207f476d7e2197070ec35a1a23064fbbb7da9ac7',
            'ceasefire-app.ico': '4d8f4656d01f13dc6f0365fc0871c74c96e5efca597cd4e62d243674075bae1c',
            'ceasefire-app-icon.png': '7a383cfe5b84662b71e5bd11c56613352644fe5fcf7dbf0741607d15db3c2da8'}
        for name, digest in expected.items():
            self.assertEqual(sha256((ROOT / 'static' / name).read_bytes()).hexdigest(), digest)

    def test_icon_is_exact_original_mark_pixels_and_retains_alpha(self):
        with Image.open(ROOT / 'static/classifire-logo.png') as source, Image.open(ROOT / 'static/classifire-app-icon.png') as icon:
            self.assertEqual(icon.mode, 'RGBA')
            self.assertEqual(icon.tobytes(), source.crop(MARK_BOUNDS).tobytes())
            self.assertEqual(icon.getpixel((0, 0))[3], 0)
            self.assertGreater(icon.getchannel('A').histogram()[0], 1000)

    def test_ico_contains_all_windows_sizes_with_transparent_padding(self):
        with Image.open(ROOT / 'static/classifire-app.ico') as icon:
            self.assertEqual(icon.ico.sizes(), {(size, size) for size in SIZES})
            for size in SIZES:
                image = icon.ico.getimage((size, size))
                self.assertEqual(image.size, (size, size))
                self.assertEqual(image.getpixel((0, 0))[3], 0)

    def test_shared_boot_and_icon_assets_are_in_both_editions(self):
        for edition in ('full', 'standard'):
            html = render_index((ROOT / 'static/index.html').read_bytes(), edition).decode('utf-8')
            self.assertRegex(html, r'<title(?:\s[^>]*)?>CLASSIFIRE \| Passive Fire Intelligence</title>')
            self.assertIn('id="classifire-boot"', html)
            self.assertIn('href="/classifire-app.ico"', html)
            self.assertLess(html.index('src="/brand-boot.js"'), html.index('src="/app.js"'))


if __name__ == '__main__':
    unittest.main()
