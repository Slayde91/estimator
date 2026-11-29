"""Print accents for authored documents, isolated to the generating request."""
from contextlib import contextmanager
from contextvars import ContextVar

from reportlab.lib import colors

from .catalog import ValidationError


THEMES = {'ceasefire': '#bd0018', 'midnight': '#244a75', 'ocean': '#155e75',
          'forest': '#166534', 'slate': '#334155', 'cyberpunk': '#006970', 'monochrome': '#000000'}
CLASSIFIRE_RED = colors.HexColor(THEMES['ceasefire'])
_theme = ContextVar('document_theme', default=('ceasefire', False))


@contextmanager
def document_theme(name, *, custom_pdf_palette=False):
    if name not in THEMES:
        raise ValidationError('Choose a supported document colour theme.')
    token = _theme.set((name, custom_pdf_palette))
    try:
        yield
    finally:
        _theme.reset(token)


def accent_hex(default='BD0018'):
    name, _ = _theme.get()
    return default if name == 'ceasefire' else THEMES[name][1:].upper()


def pdf_accent(default='BD0018'):
    return colors.HexColor('#' + accent_hex(default))


def is_monochrome():
    return _theme.get()[0] == 'monochrome'


def document_canvas(*args, **kwargs):
    """Choose the canvas while rendering authored pages, before merging source PDFs."""
    from reportlab.pdfgen.canvas import Canvas
    if is_monochrome():
        from .monochrome_pdf import MonochromeCanvas
        return MonochromeCanvas(*args, **kwargs)
    return Canvas(*args, **kwargs)


def brand_accent():
    """Keep fixed brand elements red until a PDF palette is chosen explicitly."""
    return pdf_accent() if _theme.get()[1] else CLASSIFIRE_RED


def themed_label(style):
    """Adapt shared print styles per request without mutating their defaults."""
    if style.textColor == CLASSIFIRE_RED and _theme.get()[1]:
        return style.clone(style.name, textColor=brand_accent())
    return style
