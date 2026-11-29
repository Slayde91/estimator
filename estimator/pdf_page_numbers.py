"""Stamp authored pages after assembling a document of known length."""
from io import BytesIO

from pypdf import PdfReader

from .document_theme import document_canvas
from .pdf_fonts import FONT_REGULAR


def add_page_numbers(writer, *, prefix, font_size, colour, y, left=None, excluded=()):
    pages = writer.pages
    count = len(pages)
    stream = BytesIO()
    overlay = document_canvas(stream)
    numbered = []
    for index, page in enumerate(pages):
        if index in excluded:
            continue
        width, height = float(page.mediabox.width), float(page.mediabox.height)
        overlay.setPageSize((width, height))
        overlay.setFont(FONT_REGULAR, font_size)
        overlay.setFillColor(colour)
        label = f'{prefix}Page {index + 1} of {count}'
        if left is None:
            overlay.drawCentredString(width / 2, y, label)
        else:
            overlay.drawString(left, y, label)
        overlay.showPage()
        numbered.append(page)
    if numbered:
        # A single source PDF lets the writer reuse the embedded font on every page.
        overlay.save()
        for page, footer in zip(numbered, PdfReader(stream).pages):
            page.merge_page(footer)
