"""Two-colour print rendering for CLASSIFIRE-authored artwork."""
from weakref import WeakKeyDictionary

from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas


class CompanyLogoReader(ImageReader):
    """Identify a logo placement so its original colours survive monochrome printing."""


def monochrome_fill(value):
    red, green, blue = colors.toColor(value).rgb()
    return colors.white if .299 * red + .587 * green + .114 * blue > .6 else colors.black


def monochrome_image(image):
    # Dither the print copy so that photos and fine lines retain their detail.
    ink = image.convert('L').convert('1')
    if 'A' in image.getbands() or 'transparency' in image.info:
        ink = ink.convert('L')
        ink.putalpha(image.convert('RGBA').getchannel('A'))
    return ink


class MonochromeCanvas(Canvas):
    def __init__(self, *args, **kwargs):
        kwargs['enforceColorSpace'] = monochrome_fill
        super().__init__(*args, **kwargs)
        self._print_images = WeakKeyDictionary()

    def setStrokeColor(self, value, alpha=None):
        # Pale table borders and rules still need to print on white paper.
        ink = colors.white if colors.toColor(value).rgb() == (1, 1, 1) else colors.black
        super().setStrokeColor(ink, alpha)

    def drawImage(self, image, *args, **kwargs):
        if isinstance(image, CompanyLogoReader):
            return super().drawImage(image, *args, **kwargs)
        source = image if isinstance(image, ImageReader) else ImageReader(image)
        printed = self._print_images.get(source)
        if printed is None:
            # ImageReader keeps the decoded PIL image, including any transparency.
            ink = monochrome_image(source._image)
            printed = self._print_images[source] = ImageReader(ink.convert('L') if ink.mode == '1' else ink)
        return super().drawImage(printed, *args, **kwargs)
