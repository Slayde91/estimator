"""Validated company details shared by authored PDF exports, independent of UI theme."""
import base64
import binascii
from io import BytesIO

from PIL import Image

from .catalog import ROOT, ValidationError
from .currency import business_number_label
from .monochrome_pdf import CompanyLogoReader

DEFAULTS = {'name': 'SUPA HOT FIRE', 'abn': '00 000 000 000',
            'phone': '000 000 000', 'email': 'sales@supahot.com.au',
            'business_address': '', 'postal_address': '', 'website': '',
            'logo': 'data:image/png;base64,' + base64.b64encode((ROOT / 'static/default-company-logo.png').read_bytes()).decode('ascii'),
            'cover_pdf': None, 'cover_pdf_name': ''}
MAX_LOGO_BYTES = 2 * 1024 * 1024


def validate_company_settings(value):
    legacy = {'name', 'abn', 'phone', 'email', 'logo'}
    if not isinstance(value, dict) or not legacy <= set(value) or set(value) - set(DEFAULTS):
        raise ValidationError(f'Enter the company name, {business_number_label()}, phone, email and logo settings.')
    result = {}
    for key in ('name', 'abn', 'phone', 'email'):
        text = value[key]
        if not isinstance(text, str) or len(text) > 120 or any(ord(char) < 32 for char in text):
            label = business_number_label() if key == 'abn' else key
            raise ValidationError(f'Company {label} must be one line of text, at most 120 characters.')
        result[key] = text.strip()
    for key in ('business_address', 'postal_address', 'website'):
        text = value.get(key, '')
        limit = 2048 if key == 'website' else 1200
        if not isinstance(text, str) or len(text) > limit:
            raise ValidationError(f'Company {key.replace("_", " ")} must be text up to {limit} characters.')
        text = text.replace('\r\n', '\n')
        if any(ord(char) < 32 and not (key != 'website' and char == '\n') for char in text):
            raise ValidationError(f'Company {key.replace("_", " ")} contains unsupported characters.')
        result[key] = text.strip()
    logo = value['logo']
    if logo is not None:
        if not isinstance(logo, str) or len(logo) > MAX_LOGO_BYTES * 4 // 3 + 100:
            raise ValidationError('Choose a PNG or JPEG company logo smaller than 2 MB.')
        prefix, separator, encoded = logo.partition(',')
        if not separator or prefix not in ('data:image/png;base64', 'data:image/jpeg;base64'):
            raise ValidationError('Choose a PNG or JPEG company logo.')
        try:
            payload = base64.b64decode(encoded, validate=True)
            if len(payload) > MAX_LOGO_BYTES:
                raise ValueError('size')
            with Image.open(BytesIO(payload)) as image:
                if image.format not in ('PNG', 'JPEG') or image.width * image.height > 4_000_000 or getattr(image, 'n_frames', 1) != 1:
                    raise ValueError('dimensions')
                image.verify()
            # Fully decode before storing: malformed/truncated files cannot
            # become a persistent failure in every future report.
            with Image.open(BytesIO(payload)) as image:
                image.load()
        except (ValueError, OSError, binascii.Error, Image.DecompressionBombError) as error:
            raise ValidationError('The logo must be a valid PNG or JPEG, up to 2 MB and 4 million pixels.') from error
    result['logo'] = logo
    from .pdf_cover import validate_cover_pdf
    result['cover_pdf'], result['cover_pdf_name'] = validate_cover_pdf(value.get('cover_pdf'), value.get('cover_pdf_name', ''))
    return result


def classifire_logo():
    return CompanyLogoReader(str(ROOT / 'static/classifire-logo.png'))


def company_logo(company=None):
    logo = (company or DEFAULTS).get('logo')
    return CompanyLogoReader(BytesIO(base64.b64decode(logo.split(',', 1)[1]))) if logo else classifire_logo()


def contact_lines(company=None):
    value = company or DEFAULTS
    return [f'{label}: {value[key]}' for key, label in (('abn', business_number_label()), ('phone', 'Phone'), ('email', 'Email')) if value.get(key)]
