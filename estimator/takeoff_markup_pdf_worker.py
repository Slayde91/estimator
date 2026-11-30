"""Static vector drawing/markup composition; untrusted PDFs stay in this child."""
from copy import copy
from hashlib import sha256
from io import BytesIO
import json
import math
from pathlib import Path
import sys
import tempfile
import time
from xml.sax.saxutils import escape

if __package__:
    from . import takeoff_pdf_worker as limits
    from . import pdf_fonts
    from .monochrome_pdf import CompanyLogoReader, MonochromeCanvas
else:
    import importlib.util

    def _bundled_module(name):
        spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
        if spec is None or spec.loader is None:
            raise ImportError(f'Could not load the bundled {name} module.')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module

    limits = _bundled_module('takeoff_pdf_worker')
    pdf_fonts = _bundled_module('pdf_fonts')
    monochrome_pdf = _bundled_module('monochrome_pdf')
    CompanyLogoReader = monochrome_pdf.CompanyLogoReader
    MonochromeCanvas = monochrome_pdf.MonochromeCanvas

FONT_REGULAR = pdf_fonts.FONT_REGULAR
FONT_BOLD = pdf_fonts.FONT_BOLD
FONT_ITALIC = pdf_fonts.FONT_ITALIC
FONT_BOLD_ITALIC = pdf_fonts.FONT_BOLD_ITALIC

MAX_OUTPUT_BYTES = 256 * 1024 * 1024
MAX_CONTENT_BYTES = 32 * 1024 * 1024
MAX_PAGE_SIDE = 14400


def _publish_progress(temporary, destination):
    # Windows can deny replacement while the parent briefly reads progress.
    # Keep atomic publication and bound retries; other failures remain fatal.
    for attempt in range(25):
        try:
            temporary.replace(destination)
            return
        except PermissionError as error:
            if getattr(error, 'winerror', None) not in (5, 32, 33) or attempt == 24:
                raise
            time.sleep(.02)


def page_transform(metadata, bottom=0, left=0):
    """Original unrotated PDF space -> upright physical points, no resampling."""
    x0, y0, x1, y1 = metadata['view']; u = metadata['user_unit']; rotation = metadata['rotation']
    if rotation == 0: matrix = (u, 0, 0, u, -x0*u+left, -y0*u+bottom)
    elif rotation == 90: matrix = (0, -u, u, 0, -y0*u+left, x1*u+bottom)
    elif rotation == 180: matrix = (-u, 0, 0, -u, x1*u+left, y1*u+bottom)
    else: matrix = (0, u, -u, 0, y1*u+left, -x0*u+bottom)
    width, height = (x1-x0)*u, (y1-y0)*u
    if rotation in (90, 270): width, height = height, width
    return matrix, width, height


def transform(point, matrix):
    a, b, c, d, e, f = matrix
    return a*point[0]+c*point[1]+e, b*point[0]+d*point[1]+f


def _text(value):
    text = str(value) if value is not None else ''
    text = ''.join(character if ord(character) >= 32 or character in '\n\t' else ' ' for character in text)
    return escape(text)


def _addition_label(addition):
    value = addition['length_mm']
    length = str(int(value)) if value == int(value) else repr(value)
    return f'{"Rise" if addition["kind"] == "riser" else "Drop"} {length} mm'


def _legend_rows(items, width, style):
    from reportlab.platypus import Paragraph
    rows = []
    for item in items:
        if item['mode'] == 'penetrations':
            lines = item['physical_summary']
            for line_index, line in enumerate(lines):
                # Bound each paragraph so long descriptions use continuation
                # rows rather than clipping source facts or overflowing a page.
                for start in range(0, len(line), 600):
                    prefix = (f"<b>{item['legend_number']}. {_text(item['mark'])} - Unapproved draft</b>"
                              + f"<br/><font size='6'>{item['id']}</font><br/>") if line_index == 0 and start == 0 else ''
                    paragraph = Paragraph(prefix + _text(line[start:start+600]), style)
                    _, height = paragraph.wrap(width-48, 1000)
                    rows.append((item, paragraph, height+12))
            continue
        if item.get('purpose') == 'count-only': detail = 'Count-only item; no calculator transfer'
        elif item.get('purpose') == 'length-only': detail = 'Length measurement; no calculator transfer'
        elif item['mode'] == 'steel': detail = item.get('section') or 'Section unavailable'
        elif item['mode'] == 'duct':
            if item.get('shape') == 'circular': detail = f"Circular duct, diameter {item.get('diameter_mm') or 'unavailable'} mm"
            else: detail = f"Duct {item.get('width_mm') or 'unavailable'} x {item.get('height_mm') or 'unavailable'} mm"
        else: detail = item['mode'].title() + ' treatment surface'
        value = item.get('total_length_m')
        quantity = f'{value:.2f} m total' if isinstance(value, (int, float)) and math.isfinite(value) else 'Total length unavailable'
        if item['geometry'].get('kind') == 'count':
            length = item.get('manual_length_m')
            entered = f'{length:.2f} m manual length each' if isinstance(length, (int, float)) else 'Manual length unavailable'
            additions = item.get('additions_length_m', 0)
            if isinstance(additions, (int, float)) and additions > 0 and isinstance(length, (int, float)):
                entered = f'{length:.2f} m manual base + {additions:.2f} m explicit additions each'
            quantity = f"{item['quantity']} markers x {entered}; {quantity}"
        if item.get('purpose') == 'count-only':
            quantity = f"{item['quantity']} markers counted"
        if item['mode'] in ('wall', 'slab') and item.get('purpose') != 'length-only':
            value = item.get('net_area_m2'); quantity = f'{value:.2f} m2 net' if isinstance(value, (int, float)) and math.isfinite(value) else 'Net area unavailable'
            if 'layers' in item:
                total = item.get('total_area_m2')
                quantity += f" x {item['layers']} layers; " + (f'{total:.2f} m2 total' if isinstance(total, (int, float)) and math.isfinite(total) else 'Total area unavailable')
        text = (f"<b>{item['legend_number']}. {_text(item['mark'])}</b> | {_text(detail)} | {quantity} | "
                + ('Approved' if item['confirmed'] else '<b>Draft</b>')
                + f"<br/>{_text(item['linked_result'])}<br/><font size='6'>{item['id']}</font>")
        paragraph = Paragraph(text, style); _, height = paragraph.wrap(width-48, 1000)
        rows.append((item, paragraph, height+12))
        additions = item.get('length_additions', [])
        # Separate bounded paragraphs let the ordinary continuation-page flow
        # retain every explicit addition without creating one oversized row.
        for start in range(0, len(additions), 4):
            details = []
            for index, addition in enumerate(additions[start:start+4], start+1):
                anchor = addition.get('anchor')
                source = (f'control point {anchor["point_index"]+1}, PDF {anchor["point"]}' if anchor
                          else f'source {addition["document_id"]}, page {addition["page"]}, unanchored')
                details.append(f'{index}. {_addition_label(addition)}; {source}')
            text = (f'<b>{item["legend_number"]}. Rise/Drop additions per member</b><br/>'
                    + '<br/>'.join(_text(value) for value in details))
            paragraph = Paragraph(text, style); _, height = paragraph.wrap(width-48, 1000)
            rows.append((item, paragraph, height+12))
    return rows


def _filename_heading(spec, width):
    from reportlab.platypus import Paragraph
    from reportlab.lib.styles import ParagraphStyle
    company = spec.get('company') or {'name': 'CEASEFIRE', 'abn': '50 612 231 562', 'phone': '1300 92 62 88', 'email': 'sales@ceasefire.com.au'}
    registration = spec.get('registration_label', 'ABN')
    contacts = ' | '.join([company.get('name', '')] + [f'{label}: {company[key]}' for key, label in (('abn', registration), ('phone', 'Phone'), ('email', 'Email')) if company.get(key)])
    paragraph = Paragraph(_text(spec['document']['name']) + '<br/>' + _text(contacts), ParagraphStyle('Source', fontName=FONT_REGULAR, fontSize=7, leading=9))
    _, height = paragraph.wrap(width-36, 1000)
    return paragraph, height


def _paint_legend(pdf, rows, width, height, spec, page_number, *, continuation=False):
    from reportlab.lib.colors import HexColor
    logo = spec.get('_logo_image')
    if logo is None:
        from PIL import Image
        # This fixed branding asset is rendered at print resolution, once. No
        # source PDF images are resized, and the installed logo stays untouched.
        import base64
        from io import BytesIO
        company_logo = (spec.get('company') or {}).get('logo')
        source = BytesIO(base64.b64decode(company_logo.split(',', 1)[1])) if company_logo else spec['logo']
        with Image.open(source) as original_logo:
            rendered_logo = original_logo.convert('RGBA')
        rendered_logo.thumbnail((500, 167), Image.Resampling.LANCZOS)
        logo = spec['_logo_image'] = CompanyLogoReader(rendered_logo)
    lw, lh = logo.getSize(); ratio = min(120/lw, 28/lh)
    pdf.setFillColor(HexColor('#FFFFFF')); pdf.rect(0, 0, width, height, stroke=0, fill=1)
    pdf.drawImage(logo, 18, height-40, width=lw*ratio, height=lh*ratio, mask='auto')
    pdf.setFont(FONT_BOLD, 9); pdf.setFillColor(HexColor('#151515'))
    pdf.drawString(155, height-22, 'TAKEOFF LEGEND' + (' - CONTINUED' if continuation else ''))
    pdf.setFont(FONT_REGULAR, 7)
    pdf.drawString(155, height-35, f"Source page {page_number} of {len(spec['document']['pages'])} | {spec['mode'].title()} | Revision {spec['revision']}")
    filename, heading_height = _filename_heading(spec, width)
    filename.drawOn(pdf, 18, height-45-heading_height)
    separator = height-53-heading_height
    pdf.setStrokeColor(HexColor(spec.get('print_accent', '#BD0018'))); pdf.setLineWidth(1); pdf.line(18, separator, width-18, separator)
    y = separator-10
    annotation_count = sum(annotation['page'] == page_number for annotation in spec.get('annotations', []))
    signature_count = sum(signature['page'] == page_number for signature in spec.get('signatures', []))
    graphic_count = sum(graphic['page'] == page_number for graphic in spec.get('graphics', []))
    has_marks = any(item['geometry']['page'] == page_number for item in spec['items'])
    annotation_label = f"{annotation_count} free Call-out{'s' if annotation_count != 1 else ''} (drawing notes only)"
    signature_label = f"{signature_count} signature{'s' if signature_count != 1 else ''} (visual marks only)"
    graphic_label = f"{graphic_count} PDF markup{'s' if graphic_count != 1 else ''} (visual marks only)"
    visual_label = '; '.join(label for count, label in ((annotation_count, annotation_label), (signature_count, signature_label), (graphic_count, graphic_label)) if count)
    if not rows:
        pdf.drawString(20, y-10, 'Markup details continue on the following legend page.' if has_marks
                       else visual_label + '; no measurement markups.' if visual_label
                       else 'No visible markups of the selected takeoff type on this page.')
    for item, paragraph, row_height in rows:
        color = HexColor(item['appearance']['stroke_color']); pdf.setStrokeColor(color); pdf.setLineWidth(3)
        pdf.line(20, y-8, 34, y-8)
        paragraph.drawOn(pdf, 42, y-(row_height-12))
        y -= row_height
    if visual_label and has_marks:
        pdf.setFont(FONT_REGULAR, 7); pdf.setFillColor(HexColor('#151515'))
        pdf.drawString(18, 26, visual_label + '; excluded from measurement register.')
    pdf.setFont(FONT_REGULAR, 6); pdf.setFillColor(HexColor('#555555'))
    pdf.drawString(18, 14, 'Derived marked drawing. Original PDF retained unchanged. Unconfirmed marks are drafts; technical suitability requires separate assessment.')


def _paint_count_marker(pdf, center, style):
    """Independent physical-point symbols; no line can connect two members."""
    x, y = center
    radius = style['marker_size'] / 2
    fill = int(style['fill_enabled'])
    shape = style['marker_shape']
    if shape == 'circle':
        pdf.circle(x, y, radius, stroke=int(style.get('stroke_enabled', True)), fill=fill)
    elif shape == 'square':
        pdf.rect(x-radius, y-radius, 2*radius, 2*radius, stroke=int(style.get('stroke_enabled', True)), fill=fill)
    else:
        vertices = ([(x, y+radius), (x+radius, y-radius), (x-radius, y-radius)] if shape == 'triangle'
                    else [(x, y+radius), (x+radius, y), (x, y-radius), (x-radius, y)])
        path = pdf.beginPath()
        for index, vertex in enumerate(vertices):
            path.moveTo(*vertex) if index == 0 else path.lineTo(*vertex)
        path.close()
        pdf.drawPath(path, stroke=int(style.get('stroke_enabled', True)), fill=fill)


def _viewer_text(pdf, text, x, y, size, colour, halo):
    """Stroke behind the literal glyphs, matching the drawing label halo."""
    from reportlab.lib.colors import HexColor
    from reportlab.pdfbase.pdfmetrics import getFont
    if any(ord(character) not in getFont(FONT_BOLD).face.charToGlyph for character in text):
        raise ValueError('A drawing label contains a character unsupported by the bundled PDF font. Edit that character before exporting; the original label is retained.')
    pdf.saveState(); pdf.setFillAlpha(1); pdf.setStrokeAlpha(1)
    pdf.setFont(FONT_BOLD, size); pdf.setStrokeColor(HexColor('#ffffff')); pdf.setLineWidth(halo)
    stroke = pdf.beginText(x, y); stroke.setTextRenderMode(1); stroke.textOut(text)
    # Text rendering mode persists across BT/ET. Reset on this same object so
    # ReportLab emits an actual 0 Tr, rather than eliding a fresh object's
    # default zero while the PDF interpreter still retains stroke-only mode.
    stroke.setTextRenderMode(0); pdf.drawText(stroke)
    pdf.setFillColor(HexColor(colour))
    fill = pdf.beginText(x, y); fill.setTextRenderMode(0); fill.textOut(text); pdf.drawText(fill)
    pdf.restoreState()


def _paint_length_additions(pdf, item, matrix, drawing_bounds, viewer_zoom=None):
    """Label entered vertical lengths at transformed source anchors, never infer them."""
    from reportlab.pdfbase.pdfmetrics import stringWidth
    if viewer_zoom is not None:
        stacks = {}
        for addition in item.get('length_additions', []):
            index = (addition.get('anchor') or {}).get('point_index')
            if type(index) is not int or not 0 <= index < len(item['geometry']['points']):
                continue
            point = item['geometry']['points'][index]; x, y = transform(point, matrix)
            offset = stacks.get(index, 0); stacks[index] = offset+1
            value = addition['length_mm']
            # The viewer's addition formatter uses at most three decimal places;
            # the exact source numeric value remains unchanged in the draft.
            from decimal import Decimal, localcontext, ROUND_HALF_UP
            number = Decimal(str(value))
            with localcontext() as context:
                context.prec = max(28, number.adjusted()+8)
                formatted = format(number.quantize(Decimal('.001'), rounding=ROUND_HALF_UP), ',f').rstrip('0').rstrip('.')
            label = ('Rise' if addition['kind'] == 'riser' else 'Drop') + ' ' + formatted + ' mm'
            baseline = y-(17+offset*16)/viewer_zoom; arrow_x = x+14/viewer_zoom
            top, bottom = baseline+9/viewer_zoom, baseline+1/viewer_zoom
            head = top if addition['kind'] == 'riser' else bottom
            shoulder = head+(-3 if addition['kind'] == 'riser' else 3)/viewer_zoom
            from reportlab.lib.colors import HexColor
            pdf.saveState(); pdf.setLineCap(1); pdf.setLineJoin(1); pdf.setStrokeAlpha(1)
            for colour, width in (('#ffffff', 4), ('#1e3344', 1.5)):
                pdf.setStrokeColor(HexColor(colour)); pdf.setLineWidth(width/viewer_zoom)
                arrow = pdf.beginPath(); arrow.moveTo(arrow_x, top); arrow.lineTo(arrow_x, bottom)
                arrow.moveTo(arrow_x-3/viewer_zoom, shoulder); arrow.lineTo(arrow_x, head); arrow.lineTo(arrow_x+3/viewer_zoom, shoulder)
                pdf.drawPath(arrow, stroke=1, fill=0)
            pdf.restoreState()
            _viewer_text(pdf, label, x+22/viewer_zoom, baseline,
                         11/viewer_zoom, '#1e3344', 3/viewer_zoom)
        return
    grouped = {}
    for addition in item.get('length_additions', []):
        if 'anchor' not in addition:
            continue
        grouped.setdefault(tuple(addition['anchor']['point']), []).append(_addition_label(addition))
    pdf.setLineWidth(.7); pdf.setFont(FONT_REGULAR, 7)
    for point, labels in grouped.items():
        x, y = transform(point, matrix)
        label_x, label_y = x+10, y-14
        if len(labels) > 4 or drawing_bounds and 11*len(labels)+18 > drawing_bounds[3]-drawing_bounds[1]:
            labels = [f'{len(labels)} Rise/Drop additions (see legend)']
        if drawing_bounds:
            left, bottom, right, top = drawing_bounds
            width = max(stringWidth(label, FONT_REGULAR, 7) for label in labels)
            label_x = max(left+4, min(label_x, right-width-4))
            if label_y-11*(len(labels)-1) < bottom+4:
                label_y = min(top-9, y+12+11*(len(labels)-1))
        pdf.circle(x, y, 2, stroke=1, fill=1)
        pdf.line(x, y, label_x-3, label_y+2)
        for index, label in enumerate(labels):
            pdf.drawString(label_x, label_y-11*index, label)


def _paint_drawing_legends(pdf, legends, matrix, viewer=False):
    from reportlab.lib.colors import HexColor
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.platypus import Paragraph
    scale = math.hypot(matrix[0], matrix[1])
    for legend in legends:
        x, top = transform(legend['point'], matrix)
        width, height = legend['width'] * scale, legend['height'] * scale
        style = {'stroke_color': '#404040', 'fill_color': '#FFFFFF', 'font_color': '#202020',
                 'fill_enabled': True, 'stroke_width': 1, 'opacity': .94, **legend['appearance']}
        pdf.saveState(); pdf.setStrokeColor(HexColor(style['stroke_color']))
        pdf.setLineWidth(style['stroke_width'] * (scale if viewer else 1)); pdf.setFillColor(HexColor(style['fill_color']))
        pdf.setFillAlpha(style['opacity']); pdf.rect(x, top-height, width, height, stroke=int(style.get('stroke_enabled', True)), fill=int(style['fill_enabled']))
        groups = {}
        for row in legend['rows']:
            groups.setdefault(row['colour'], []).append(row['text'])
        lines = [(colour, '; '.join(texts)) for colour, texts in groups.items()]
        if viewer:
            font_size = 11*scale; wrapped = []
            for _ in range(45):
                wrapped = [(colour, _physical_lines([text], max(10*scale, width-30*scale), font_size)) for colour, text in lines]
                if (sum(len(values) for _, values in wrapped)+3)*font_size*1.3 < height-12*scale: break
                font_size *= .9
            pdf.setFillAlpha(1); pdf.setFillColor(HexColor(style['font_color'])); pdf.setFont(FONT_BOLD, font_size)
            pdf.drawString(x+8*scale, top-8*scale-font_size, legend['mode'].title() + ' Legend')
            y = top-8*scale-font_size*2.5
            for colour, values in wrapped:
                pdf.setFillColor(HexColor(colour)); pdf.rect(x+8*scale, y-font_size*.2, font_size, font_size, stroke=0, fill=1)
                pdf.setFillColor(HexColor(style['font_color'])); pdf.setFont(FONT_REGULAR, font_size)
                for value in values:
                    pdf.drawString(x+12*scale+font_size, y, value); y -= font_size*1.3
            pdf.restoreState(); continue
        font_size = 9 * scale; padding = min(8 * scale, width/10, height/10)
        for _ in range(40):
            paragraphs = [Paragraph(_text(text), ParagraphStyle('DrawingLegend', fontName=FONT_REGULAR,
                fontSize=font_size, leading=font_size*1.3, textColor=HexColor(style['font_color']))) for _, text in lines]
            sizes = [paragraph.wrap(max(.1, width-3*padding-font_size), height)[1] for paragraph in paragraphs]
            if sum(sizes) + font_size*2 + max(0, len(lines)-1)*font_size*.3 + padding*2 <= height:
                break
            font_size *= .9
        pdf.setFillAlpha(1); pdf.setFillColor(HexColor(style['font_color'])); pdf.setFont(FONT_BOLD, font_size)
        pdf.drawString(x+padding, top-padding-font_size, legend['mode'].title() + ' Legend')
        y = top-padding-font_size*2
        for (colour, _), paragraph, needed in zip(lines, paragraphs, sizes):
            pdf.setFillColor(HexColor(colour)); pdf.rect(x+padding, y-font_size, font_size, font_size, stroke=0, fill=1)
            paragraph.drawOn(pdf, x+2*padding+font_size, y-needed); y -= needed+font_size*.3
        pdf.restoreState()


def _physical_lines(summary, width, font_size):
    """Same word/character wrapping and first-line emphasis as the viewer."""
    from reportlab.pdfbase.pdfmetrics import stringWidth
    lines = []
    for paragraph in summary:
        if not paragraph:
            continue
        line = ''; font = FONT_REGULAR if lines else FONT_BOLD
        for word in paragraph.split():
            candidate = f'{line} {word}' if line else word
            if line and stringWidth(candidate, font, font_size) > width:
                lines.append(line); line = ''; font = FONT_REGULAR
            part = ''
            for character in word:
                if part and stringWidth(part+character, font, font_size) > width:
                    if line:
                        lines.append(line); line = ''
                    lines.append(part); part = ''
                part += character
            line += (' ' if line else '') + part
        if line:
            lines.append(line)
    return lines


def _paint_physical_callout(pdf, item, point, center, matrix, bounds, zoom):
    from reportlab.lib.colors import HexColor
    factor = max(zoom, 1.2)/zoom
    layout = item.get('callout')
    style = {'stroke_color':'#FF3300','fill_color':'#FFDD33','font_color':'#000000',
             'fill_enabled':True,'stroke_width':4,'opacity':.75,
             **(layout.get('appearance',{}) if layout else {})}
    if layout and 'offset' in layout:
        anchor = transform([point[0]+layout['offset'][0],point[1]+layout['offset'][1]],matrix)
        source_scale = math.hypot(matrix[0],matrix[1])
        width, height = layout['width']*source_scale, layout['height']*source_scale
        x,y = anchor[0],anchor[1]-height
    else:
        left,bottom,right,top = bounds
        width = min(238*factor, right-left)
        padding = min(6*factor, width/12)
        height = min((min(len(_physical_lines(item['physical_summary'],width-2*padding,9*factor)),30)*12+12)*factor,
                     top-bottom)
        x = max(left,min(center[0]+17*factor,right-width))
        y = center[1]-18*factor-height if center[1]-18*factor-height >= bottom else min(top-height,center[1]+18*factor)
    padding = min(6*factor,width/12,height/8)
    font_size = 9*factor
    lines = _physical_lines(item['physical_summary'],width-2*padding,font_size)
    for _ in range(30):
        if len(lines)*font_size*1.3 <= height-2*padding:
            break
        font_size *= .9
        lines = _physical_lines(item['physical_summary'],width-2*padding,font_size)
    if not (layout and 'offset' in layout) and (len(lines)*font_size*1.3 > height-2*padding):
        raise ValueError('The automatic physical call-out cannot display every line within the source drawing. Reduce its displayed details before exporting.')
    pdf.setStrokeAlpha(1);pdf.setFillAlpha(1)
    pdf.setStrokeColor(HexColor(style['stroke_color']));pdf.setLineWidth(style['stroke_width'])
    if style.get('stroke_enabled', True):
        pdf.line(center[0],center[1],max(x,min(center[0],x+width)),max(y,min(center[1],y+height)))
    pdf.setFillColor(HexColor(style['fill_color']));pdf.setFillAlpha(style['opacity'])
    pdf.roundRect(x,y,width,height,3*factor,stroke=int(style.get('stroke_enabled', True)),fill=int(style['fill_enabled']))
    pdf.setFillAlpha(1);pdf.setFillColor(HexColor(style['font_color']))
    for index,line in enumerate(lines):
        pdf.setFont(FONT_BOLD if index == 0 else FONT_REGULAR,font_size)
        pdf.drawString(x+padding,y+height-padding-font_size-index*font_size*1.3,line)


def _annotation_lines(content, width, font_size, label='free call-out'):
    """Wrap every literal character and retain supported marks without HTML."""
    from reportlab.pdfbase.pdfmetrics import getFont, stringWidth
    lines, widths, numbered = [], {}, 0
    for block in content['blocks']:
        numbered = numbered + 1 if block['kind'] == 'number' else 0
        prefix = '\u2022 ' if block['kind'] == 'bullet' else (f'{numbered}. ' if numbered else '')
        styled = [(character, False, False, False) for character in prefix]
        for run in block['runs']:
            styled.extend((character, run.get('bold', False), run.get('italic', False), run.get('underline', False))
                          for character in run['text'].replace('\r\n', '\n').replace('\r', '\n').replace('\t', '    '))
        line, used = [], 0
        for character, bold, italic, underline in styled:
            if character == '\n':
                lines.append(line); line, used = [], 0
                continue
            font = (FONT_BOLD_ITALIC if bold else FONT_ITALIC) if italic else (FONT_BOLD if bold else FONT_REGULAR)
            if ord(character) not in getFont(font).face.charToGlyph:
                raise ValueError(f'A {label} contains a character unsupported by the drawing PDF font. Edit that character before exporting; its original text is retained.')
            key = (character, font)
            advance = widths.setdefault(key, stringWidth(character, font, font_size))
            if advance > width:
                return None
            if line and used + advance > width:
                lines.append(line); line, used = [], 0
            line.append((character, font, italic, underline, advance)); used += advance
        lines.append(line)
    return lines


def _paint_annotations(pdf, annotations, matrix, bounds):
    from reportlab.lib.colors import HexColor
    scale = math.hypot(matrix[0], matrix[1])
    left, bottom, right, top = bounds
    for annotation in annotations:
        style = annotation['appearance']
        width, height = annotation['width'] * scale, annotation['height'] * scale
        if width > right-left or height > top-bottom:
            raise ValueError('A free call-out box exceeds the drawing bounds. Resize it before exporting.')
        anchor = transform(annotation['label_position'], matrix)
        x, y = max(left, min(anchor[0], right-width)), max(bottom, min(anchor[1]-height, top-height))
        padding = min(6 * scale, width / 12, height / 8)
        font_size = 10 * scale
        while True:
            lines = _annotation_lines(annotation['content'], width-2*padding, font_size)
            if lines is not None and len(lines) * font_size * 1.3 <= height-2*padding:
                break
            if font_size <= 4 * scale:
                if lines is None:
                    raise ValueError('A free call-out box is too narrow to display every character safely.')
                raise ValueError('A free call-out contains more text than its box can display safely. Enlarge the box or shorten the text before exporting.')
            font_size = max(4 * scale, font_size * .9)
        pdf.saveState()
        pdf.setStrokeColor(HexColor(style['stroke_color'])); pdf.setLineWidth(style['stroke_width'])
        pdf.setStrokeAlpha(1); pdf.setFillAlpha(1)
        center = transform(annotation['point'], matrix)
        if style.get('stroke_enabled', True):
            pdf.line(center[0], center[1], max(x, min(center[0], x+width)), max(y, min(center[1], y+height)))
        pdf.setFillColor(HexColor(style['fill_color'])); pdf.setFillAlpha(style['opacity'])
        pdf.roundRect(x, y, width, height, min(3*scale, height/8), stroke=int(style.get('stroke_enabled', True)), fill=int(style['fill_enabled']))
        pdf.setFillAlpha(1); pdf.setFillColor(HexColor(style['font_color']))
        for index, line in enumerate(lines):
            cursor, baseline = x+padding, y+height-padding-font_size-index*font_size*1.3
            for character, font, italic, underline, advance in line:
                pdf.saveState(); pdf.setFont(font, font_size)
                pdf.drawString(cursor, baseline, character)
                pdf.restoreState()
                if underline:
                    pdf.setStrokeColor(HexColor(style['font_color'])); pdf.setLineWidth(max(.25, font_size/18))
                    pdf.line(cursor, baseline-font_size*.12, cursor+advance, baseline-font_size*.12)
                cursor += advance
        # The original-coordinate point is a presentation anchor, not a Count.
        pdf.setFillColor(HexColor(style['stroke_color'])); pdf.circle(center[0], center[1], 3*scale, stroke=0, fill=1)
        pdf.restoreState()


def _paint_signatures(pdf, signatures, matrix):
    """Project original-PDF quad axes; source/view rotation never moves ink."""
    from reportlab.lib.colors import HexColor
    for signature in signatures:
        q0, q1, _, q3 = signature['quad_pdf']
        style = signature['appearance']
        pdf.saveState()
        pdf.setStrokeColor(HexColor(style['stroke_color']))
        pdf.setFillColor(HexColor(style['stroke_color']))
        pdf.setLineWidth(style['stroke_width'])
        pdf.setStrokeAlpha(style['opacity']); pdf.setFillAlpha(style['opacity'])
        pdf.setLineCap(1); pdf.setLineJoin(1)
        for stroke in signature['strokes']:
            placed = [transform([q0[axis] + x * (q1[axis] - q0[axis]) + y * (q3[axis] - q0[axis])
                                 for axis in (0, 1)], matrix) for x, y in stroke]
            if len(placed) == 1:
                pdf.circle(*placed[0], style['stroke_width'] / 2, stroke=0, fill=1)
                continue
            path = pdf.beginPath(); path.moveTo(*placed[0])
            for point in placed[1:]:
                path.lineTo(*point)
            pdf.drawPath(path, stroke=1, fill=0)
        pdf.restoreState()


def _graphic_text_lines(value, font, size, width):
    """Literal Unicode through the bundled font; no HTML interpretation or loss."""
    from reportlab.pdfbase.pdfmetrics import getFont, stringWidth
    lines, line, used = [], '', 0
    for character in value.replace('\r\n', '\n').replace('\r', '\n').replace('\t', '    '):
        if character == '\n':
            lines.append(line); line, used = '', 0
            continue
        if ord(character) not in getFont(font).face.charToGlyph:
            raise ValueError('A PDF markup contains a character unsupported by the drawing PDF font. Edit that character before exporting; its original text is retained.')
        advance = stringWidth(character, font, size)
        if advance > width:
            raise ValueError('A PDF markup box is too narrow for its text. Enlarge it or reduce the font size.')
        if line and used + advance > width:
            lines.append(line); line, used = '', 0
        line += character; used += advance
    return lines + [line]


def _cloud_path(pdf, width, height):
    # Lobes stay inside the supplied quad and have at most 256 cubic segments.
    radius = min(8, width/8, height/8)
    corners = [(radius, radius), (width-radius, radius),
               (width-radius, height-radius), (radius, height-radius)]
    path = pdf.beginPath(); path.moveTo(*corners[0])
    for a, b in zip(corners, corners[1:] + corners[:1]):
        dx, dy = b[0]-a[0], b[1]-a[1]
        length = math.hypot(dx, dy)
        count = max(1, min(64, math.ceil(length / (2*radius))))
        outward = (dy / length * radius, -dx / length * radius)
        for index in range(count):
            start, end = index/count, (index+1)/count
            p0 = (a[0]+dx*start, a[1]+dy*start)
            p2 = (a[0]+dx*end, a[1]+dy*end)
            control = (a[0]+dx*(start+end)/2+outward[0], a[1]+dy*(start+end)/2+outward[1])
            # Exact quadratic-to-cubic conversion matches the browser SVG Q.
            path.curveTo(p0[0]+2*(control[0]-p0[0])/3, p0[1]+2*(control[1]-p0[1])/3,
                         p2[0]+2*(control[0]-p2[0])/3, p2[1]+2*(control[1]-p2[1])/3,
                         *p2)
    path.close()
    return path


def _paint_graphics(pdf, graphics, matrix, bounds):
    """Paint independent drawing notes in source geometry, never measurement rows."""
    from reportlab.lib.colors import HexColor
    left, bottom, right, top = bounds
    for graphic in graphics:
        style, kind, geometry = graphic['appearance'], graphic['kind'], graphic['geometry']
        pdf.saveState()
        clip = pdf.beginPath(); clip.rect(left, bottom, right-left, top-bottom)
        pdf.clipPath(clip, stroke=0, fill=0)
        pdf.setStrokeColor(HexColor(style['stroke_color'])); pdf.setFillColor(HexColor(style['fill_color']))
        pdf.setLineWidth(style['stroke_width']); pdf.setLineCap(1); pdf.setLineJoin(1)
        pdf.setStrokeAlpha(style['opacity']); pdf.setFillAlpha(style['opacity'])
        if 'quad_pdf' in geometry:
            q0, q1, _, q3 = [transform(point, matrix) for point in geometry['quad_pdf']]
            width, height = math.dist(q0, q1), math.dist(q0, q3)
            # Local x follows TL->TR; local y points upward from BL. This keeps
            # text aligned with its semantic quad even on rotated/CropBox pages.
            pdf.transform((q1[0]-q0[0])/width, (q1[1]-q0[1])/width,
                          (q0[0]-q3[0])/height, (q0[1]-q3[1])/height, q3[0], q3[1])
            if kind == 'cloud':
                pdf.drawPath(_cloud_path(pdf, width, height), stroke=int(style.get('stroke_enabled', True)), fill=int(style['fill_enabled']))
            elif kind == 'circle':
                pdf.ellipse(0, 0, width, height, stroke=int(style.get('stroke_enabled', True)), fill=int(style['fill_enabled']))
            elif kind == 'stamp':
                pdf.roundRect(0, 0, width, height, 3, stroke=int(style.get('stroke_enabled', True)), fill=int(style['fill_enabled']))
            else:
                pdf.rect(0, 0, width, height, stroke=int(style.get('stroke_enabled', True)), fill=int(style['fill_enabled']))
            if kind == 'stamp' and 'stamp_image' in graphic:
                import base64
                from reportlab.lib.utils import ImageReader
                image = graphic['stamp_image']
                padding = min(6, width/8, height/8)
                ratio = min((width-2*padding)/image['width'], (height-2*padding)/image['height'])
                image_width, image_height = image['width']*ratio, image['height']*ratio
                pdf.drawImage(ImageReader(BytesIO(base64.b64decode(image['content_base64'], validate=True))),
                              (width-image_width)/2, (height-image_height)/2,
                              width=image_width, height=image_height, mask='auto')
            elif kind in ('textbox', 'stamp'):
                padding = min(6, width/8, height/8)
                font = FONT_BOLD if kind == 'stamp' else FONT_REGULAR
                # This worker also runs as an isolated standalone script.
                size = style['font_size'] * graphic['geometry'].get('text_scale', 1)
                rich = kind == 'textbox' and 'text_content' in graphic
                lines = (_annotation_lines(graphic['text_content'], width-2*padding, size, 'PDF markup')
                         if rich else _graphic_text_lines(graphic['text'], font, size, width-2*padding))
                if lines is None:
                    raise ValueError('A PDF markup box is too narrow for its text. Enlarge it or reduce the font size.')
                if kind == 'stamp' and len(lines) != 1:
                    raise ValueError('A Stamp must fit on one line. Enlarge its box, reduce the font size or shorten the text before exporting.')
                if len(lines) * size * 1.25 > height-2*padding:
                    raise ValueError('A PDF markup contains more text than its box can display. Enlarge the box, reduce the font size or shorten the text before exporting.')
                pdf.setFont(font, size); pdf.setFillColor(HexColor(style['font_color']))
                for index, line in enumerate(lines):
                    y = height-padding-size-index*size*1.25
                    if rich:
                        cursor = padding
                        for character, run_font, italic, underline, advance in line:
                            pdf.saveState(); pdf.setFont(run_font, size)
                            pdf.drawString(cursor, y, character)
                            pdf.restoreState()
                            if underline:
                                pdf.setStrokeColor(HexColor(style['font_color'])); pdf.setLineWidth(max(.25, size/18))
                                pdf.line(cursor, y-size*.12, cursor+advance, y-size*.12)
                            cursor += advance
                    elif kind == 'stamp':
                        pdf.drawCentredString(width/2, y, line)
                    else:
                        pdf.drawString(padding, y, line)
        elif kind == 'count':
            pdf.setFont(FONT_REGULAR, style['font_size'])
            names = geometry.get('item_names')
            for index, point in enumerate(geometry['points']):
                x, y = transform(point, matrix)
                pdf.setFillColor(HexColor(style['fill_color']))
                pdf.circle(x, y, 5, stroke=int(style.get('stroke_enabled', True)), fill=int(style['fill_enabled']))
                pdf.setFillColor(HexColor(style['font_color']))
                label = names[index] if names is not None else f"{geometry['lengths_m'][index]:,.2f} m"
                pdf.drawString(x+7, y+7, f'{index+1} · {label}')
        else:
            placed = [transform(point, matrix) for point in geometry['points']]
            path = pdf.beginPath(); path.moveTo(*placed[0])
            for point in placed[1:]:
                path.lineTo(*point)
            if kind in ('polygon', 'area'): path.close()
            for hole in geometry.get('exclusions', []):
                ring = [transform(point, matrix) for point in hole['points']]
                path.moveTo(*ring[0])
                for point in ring[1:]: path.lineTo(*point)
                path.close()
            # Even-odd fill removes explicit holes regardless of ring winding.
            pdf.drawPath(path, stroke=int(style.get('stroke_enabled', True)), fill=int(kind in ('polygon', 'area') and style['fill_enabled']), fillMode=0)
            if kind == 'arrow':
                a, tip = placed
                length = math.dist(a, tip); ux, uy = (tip[0]-a[0])/length, (tip[1]-a[1])/length
                size = min(length/3, max(8, style['stroke_width']*4))
                head = pdf.beginPath()
                head.moveTo(tip[0]-size*ux-size*.5*uy, tip[1]-size*uy+size*.5*ux)
                head.lineTo(*tip)
                head.lineTo(tip[0]-size*ux+size*.5*uy, tip[1]-size*uy-size*.5*ux)
                pdf.drawPath(head, stroke=int(style.get('stroke_enabled', True)), fill=0)
            elif kind in ('measure', 'area') and (kind == 'measure' or graphic['pdf_measure_result']['status'] != 'current' or graphic['pdf_measure_result']['label_point_pdf'] is not None):
                from decimal import Decimal, localcontext, ROUND_HALF_UP
                from reportlab.pdfbase.pdfmetrics import stringWidth
                result = graphic['pdf_measure_result']
                if result['status'] == 'current':
                    value = Decimal(str(result['net_area_m2'] if kind == 'area' else result['length_m']))
                    with localcontext() as context:
                        context.prec = max(28, value.adjusted()+8)
                        label = format(value.quantize(Decimal('.01'), rounding=ROUND_HALF_UP), ',f') + (' m²' if kind == 'area' else ' m')
                else:
                    label = 'Scale needs review'
                x, y = transform(result['label_point_pdf'], matrix) if kind == 'area' and result['label_point_pdf'] is not None else placed[len(placed)//2]
                size = style['font_size']; label_width = stringWidth(label, FONT_REGULAR, size)
                if label_width+4 > right-left or size+4 > top-bottom:
                    raise ValueError('The PDF measurement label does not fit the source page at the selected font size.')
                x = max(left+2, min(x-label_width/2, right-label_width-2))
                y = max(bottom+2, min(y+size*.5, top-size-2))
                pdf.setFillColor(HexColor('#FFFFFF')); pdf.setFillAlpha(1)
                pdf.rect(x-2, y-2, label_width+4, size+4, stroke=0, fill=1)
                pdf.setFillColor(HexColor(style['font_color'])); pdf.setFillAlpha(style['opacity']); pdf.setFont(FONT_REGULAR, size)
                pdf.drawString(x, y, label)
        pdf.restoreState()


def _paint_markups(pdf, items, matrix, drawing_bounds=None, physical_zoom=None, viewer_zoom=None):
    from reportlab.lib.colors import HexColor
    for item in items:
        geometry, style = item['geometry'], item['appearance']; points = geometry['points']
        area = geometry.get('kind') == 'polygon'
        if item.get('cited_region'):
            x0, y0 = points[0]; x1, y1 = points[-1]
            points = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
            area = True
        pdf.saveState(); pdf.setStrokeColor(HexColor(style['stroke_color'])); pdf.setFillColor(HexColor(style['fill_color']))
        pdf.setLineWidth(style['stroke_width']); pdf.setLineCap(1); pdf.setLineJoin(1)
        pdf.setStrokeAlpha(style['opacity']); pdf.setFillAlpha(style['opacity']*.12)
        if geometry.get('kind') in ('count', 'count-only'):
            pdf.setFillAlpha(style['opacity'])
            for point in points:
                center = transform(point, matrix)
                if item['mode'] == 'penetrations' and physical_zoom is not None:
                    physical_style = {**style,'marker_shape':'circle','marker_size':max(style['marker_size'],8/physical_zoom)}
                    pdf.saveState()
                    _paint_physical_callout(pdf,item,point,center,matrix,drawing_bounds,physical_zoom)
                    pdf.restoreState()
                    # The viewer paints the point in front of the callout.
                    _paint_count_marker(pdf,center,physical_style)
                    continue
                _paint_count_marker(pdf, center, style)
                pdf.setFillColor(HexColor(style['stroke_color'])); pdf.setFont(FONT_BOLD, 8)
                if item['mode'] == 'penetrations':
                    from reportlab.pdfbase.pdfmetrics import stringWidth
                    summary = item['physical_summary']
                    labels = list(summary)
                    layout = item.get('callout')
                    if layout and 'offset' in layout:
                        callout_style = {'stroke_color': '#FF3300', 'fill_color': '#FFDD33',
                            'font_color': '#000000', 'fill_enabled': True, 'stroke_width': 4, 'opacity': .75,
                            **layout.get('appearance', {})}
                        from reportlab.platypus import Paragraph
                        from reportlab.lib.styles import ParagraphStyle
                        offset = layout['offset']
                        anchor = transform([point[0]+offset[0], point[1]+offset[1]], matrix)
                        # The box stays upright, as it does in the viewer. Its
                        # stored dimensions are visual axes in PDF units;
                        # rotation affects the source anchor, not these axes.
                        source_scale = math.hypot(matrix[0], matrix[1])
                        width = source_scale*layout['width']
                        height = source_scale*layout['height']
                        left, bottom, right, top = drawing_bounds
                        width, height = min(width, right-left), min(height, top-bottom)
                        x = max(left, min(anchor[0], right-width))
                        y = max(bottom, min(anchor[1]-height, top-height))
                        padding = min(5, width/8, height/8)
                        font_size = 7
                        for _ in range(20):
                            paragraph = Paragraph('<br/>'.join(_text(label) for label in labels),
                                ParagraphStyle('PhysicalCallout', fontName=FONT_REGULAR, fontSize=font_size,
                                    leading=font_size*1.25, textColor=HexColor(callout_style['font_color'])))
                            _, needed = paragraph.wrap(max(.1, width-2*padding), max(.1, height-2*padding))
                            if needed <= height-2*padding:
                                break
                            font_size *= .75
                        pdf.setStrokeColor(HexColor(callout_style['stroke_color'])); pdf.setLineWidth(callout_style['stroke_width'])
                        pdf.setFillColor(HexColor(callout_style['fill_color'])); pdf.setFillAlpha(callout_style['opacity'])
                        pdf.roundRect(x, y, width, height, min(3, width/8, height/8), stroke=int(callout_style.get('stroke_enabled', True)), fill=int(callout_style['fill_enabled']))
                        pdf.setFillAlpha(style['opacity'])
                        if callout_style.get('stroke_enabled', True):
                            pdf.line(center[0], center[1], x, y+height)
                        paragraph.drawOn(pdf, x+padding, y+height-padding-needed)
                        pdf.setFillColor(HexColor(style['fill_color']))
                        continue
                    # Full descriptions remain in the legend. Keep the drawing
                    # callout inside the original drawing's visible bounds.
                    left, bottom, right, top = drawing_bounds
                    available = max(20, min(240, right-left-12))
                    fitted = []
                    for label in labels:
                        while label and stringWidth(label, FONT_REGULAR, 7) > available:
                            label = label[:-1]
                        fitted.append(label)
                    label_x = max(left+4, min(center[0]+12, right-available-4))
                    label_y = max(bottom+10*len(fitted), min(center[1]+12, top-12))
                    pdf.line(center[0], center[1], label_x, label_y)
                    pdf.setFont(FONT_REGULAR, 7)
                    for line_index, label in enumerate(fitted):
                        pdf.drawString(label_x, label_y-10*line_index, label)
                elif viewer_zoom is None:
                    pdf.drawString(center[0]+style['marker_size']/2+3, center[1]+3, str(item['legend_number']))
                pdf.setFillColor(HexColor(style['fill_color']))
            _paint_value_labels(pdf, item, matrix, drawing_bounds, viewer_zoom)
            pdf.restoreState()
            continue
        path = pdf.beginPath()
        for index, point in enumerate(points):
            xy = transform(point, matrix); path.moveTo(*xy) if index == 0 else path.lineTo(*xy)
        if area:
            path.close()
            for exclusion in geometry.get('exclusions', []):
                for index, point in enumerate(exclusion['points']):
                    xy = transform(point, matrix); path.moveTo(*xy) if index == 0 else path.lineTo(*xy)
                path.close()
        pdf.drawPath(path, stroke=int(style.get('stroke_enabled', True)), fill=int(area and style['fill_enabled']), fillMode=0)
        x, y = transform(points[0], matrix)
        pdf.setFillAlpha(style['opacity']); pdf.setFillColor(HexColor(style['stroke_color'])); pdf.setFont(FONT_BOLD, 8)
        # The complete human identifier remains in the wrapped legend. A compact
        # ordinal on the drawing avoids obscuring geometry with long identifiers.
        if viewer_zoom is None:
            pdf.drawString(x+4, y+4, str(item['legend_number']))
        else:
            _viewer_text(pdf, item['mark'], x+6/viewer_zoom, y+7/viewer_zoom, 11/viewer_zoom, '#1e3344', 3/viewer_zoom)
        _paint_length_additions(pdf, item, matrix, drawing_bounds, viewer_zoom)
        _paint_value_labels(pdf, item, matrix, drawing_bounds, viewer_zoom)
        pdf.restoreState()


def _paint_value_labels(pdf, item, matrix, bounds, viewer_zoom=None):
    from decimal import Decimal, localcontext, ROUND_HALF_UP
    from reportlab.lib.colors import HexColor
    from reportlab.pdfbase.pdfmetrics import stringWidth
    for label in item.get('value_labels', []):
        value = Decimal(str(label['value']))
        with localcontext() as context:
            context.prec = max(28, value.adjusted()+8)
            text = format(value.quantize(Decimal('.01'), rounding=ROUND_HALF_UP), ',f') + ' ' + label['unit']
        x, y = transform(label['point'], matrix)
        if viewer_zoom is not None:
            area = label['kind'] == 'area'; size = (13 if area else 12)/viewer_zoom
            if area: text = text.rsplit(' ', 1)[0] + ' Sqm'
            width = stringWidth(text, FONT_BOLD, size)
            x += item['appearance'].get('marker_size', 12)/2+5/viewer_zoom if label['kind'] == 'cited-count' else -width/2
            y += ((8 if label['kind'] == 'cited-count' else 10)/viewer_zoom if not area else 0) - size*.3
            _viewer_text(pdf, text, x, y, size, '#18384e' if area else item['appearance'].get('font_color', item['appearance']['stroke_color']), 4/viewer_zoom)
            continue
        width = stringWidth(text, FONT_BOLD, 8)
        x += item['appearance'].get('marker_size', 12)/2+5 if label['kind'] == 'cited-count' else -width/2
        y += 9
        if bounds:
            left, bottom, right, top = bounds
            x, y = max(left+2, min(x, right-width-2)), max(bottom+2, min(y, top-10))
        pdf.setFillAlpha(1); pdf.setFillColor(HexColor('#FFFFFF'))
        pdf.rect(x-1, y-1, width+2, 10, stroke=0, fill=1)
        pdf.setFillColor(HexColor(item['appearance'].get('font_color', item['appearance']['stroke_color']))); pdf.setFont(FONT_BOLD, 8)
        pdf.drawString(x, y, text)


def _invisible_link(annotation):
    """Only discard links whose normal appearance is explicitly empty."""
    annotation = annotation.get_object()
    if annotation.get('/Subtype') != '/Link' or annotation.get('/AP'):
        return False
    border = annotation.get('/Border', [0, 0, 1])
    if hasattr(border, 'get_object'): border = border.get_object()
    style = annotation.get('/BS')
    if hasattr(style, 'get_object'): style = style.get_object()
    width = style.get('/W', 1) if style else border[2] if len(border) >= 3 else 1
    return isinstance(width, (int, float)) and width == 0


def register_drawing_fonts(physical=False):
    """The identical layout/export glyph contract, without reading a PDF."""
    pdf_fonts.register_pdf_fonts()


def render_document(source, spec, output, *, writer=None, progress=None):
    from pypdf import PdfReader, PdfWriter
    from pypdf.generic import NameObject, RectangleObject
    from reportlab.pdfgen import canvas
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.colors import HexColor
    physical = bool(spec.get('physical_drawing'))
    viewer = 'viewer_rendering' in spec
    # Viewer copies reproduce saved markup colours. Only the generated report
    # and its legend use the document palette. Source pages are merged below.
    canvas_type = MonochromeCanvas if spec.get('monochrome') and not (physical or viewer) else canvas.Canvas
    register_drawing_fonts(physical)
    style = ParagraphStyle('Legend', fontName=FONT_REGULAR, fontSize=8, leading=10, textColor=HexColor('#151515'))
    reader = PdfReader(source, strict=True); shared_writer = writer is not None
    writer = writer if shared_writer else PdfWriter(); total_content = 0
    if reader.is_encrypted: raise ValueError('Encrypted source PDFs cannot be exported.')
    if len(reader.pages) != len(spec['document']['pages']): raise ValueError('Source PDF page count changed.')
    for index, original in enumerate(reader.pages):
        if viewer and index+1 not in spec['selected_pages']:
            continue
        annotations = original.get('/Annots', [])
        if hasattr(annotations, 'get_object'): annotations = annotations.get_object()
        if any(not _invisible_link(annotation) for annotation in annotations):
            raise ValueError('Source annotations or form widgets cannot yet be flattened faithfully. Export a plain drawing PDF; the original is unchanged.')
        metadata = dict(spec['document']['pages'][index])
        if physical or viewer:
            rendering = spec['viewer_rendering'] if viewer else spec['physical_rendering']
            metadata['rotation'] = (metadata['rotation']+rendering['rotations'].get(str(index+1),0))%360
        _, drawing_width, drawing_height = page_transform(metadata)
        if not 1 <= drawing_width <= MAX_PAGE_SIDE or not 1 <= drawing_height <= (MAX_PAGE_SIDE if physical or viewer else MAX_PAGE_SIDE-800):
            raise ValueError('This PDF page is outside the supported physical drawing export size.')
        contents = original.get_contents(); count = len(contents.get_data()) if contents is not None else 0
        total_content += count
        if count > MAX_CONTENT_BYTES or total_content > MAX_OUTPUT_BYTES:
            raise ValueError('Decoded PDF drawing content exceeds the safe export limit.')
        page_items = [item for item in spec['items'] if item['geometry']['page'] == index+1]
        for number, item in enumerate(page_items, 1): item['legend_number'] = number
        width = drawing_width if physical or viewer else max(595, drawing_width)
        first_rows, remaining, heading_height, legend_height = [], [], 0, 0
        if not physical and not viewer:
            rows = _legend_rows(page_items,width,style)
            _,heading_height = _filename_heading(spec,width)
            remaining,used = list(rows),95+heading_height
            while remaining and used+remaining[0][2] <= 380:
                row = remaining.pop(0);first_rows.append(row);used += row[2]
            legend_height = max(125,used+15)
        height = drawing_height + legend_height
        matrix, _, _ = page_transform(metadata, legend_height, (width-drawing_width)/2)
        page = writer.add_blank_page(width=width, height=height)
        drawing = copy(original)
        # The visible PDF.js box is the verified crop/media intersection. Keep
        # both merge clipping conventions tied to that view, never a print trim.
        for key in ('/CropBox', '/TrimBox'):
            drawing[NameObject(key)] = RectangleObject(metadata['view'])
        # Only page painting/resources are merged. Original page actions,
        # annotations, form widgets, JavaScript and document names are not
        # carried into this static derivative or connected to its new catalog.
        for key in ('/Annots', '/AA', '/OpenAction', '/Metadata', '/Rotate', '/UserUnit'):
            drawing.pop(NameObject(key), None)
        page.merge_transformed_page(drawing, matrix, over=True, expand=False)
        overlay = BytesIO(); pdf = canvas_type(overlay, pagesize=(width, height), pageCompression=1, invariant=True, initialFontName=FONT_REGULAR)
        drawing_left = (width-drawing_width)/2
        _paint_markups(pdf, page_items, matrix,
                       (drawing_left, legend_height, drawing_left+drawing_width, height),
                       spec['physical_rendering']['zoom'] if physical else None,
                       spec['viewer_rendering']['zoom'] if viewer else None)
        _paint_drawing_legends(pdf, [legend for legend in spec.get('drawing_legends', []) if legend['page'] == index+1], matrix, viewer)
        _paint_annotations(pdf, [annotation for annotation in spec.get('annotations', []) if annotation['page'] == index+1], matrix,
                           (drawing_left, legend_height, drawing_left+drawing_width, height))
        _paint_signatures(pdf, [signature for signature in spec.get('signatures', []) if signature['page'] == index+1], matrix)
        _paint_graphics(pdf, [graphic for graphic in spec.get('graphics', []) if graphic['page'] == index+1], matrix,
                        (drawing_left, legend_height, drawing_left+drawing_width, height))
        if not physical and not viewer:
            _paint_legend(pdf, first_rows, width, legend_height, spec, index+1)
        # Blank physical pages still need one overlay page after legends are removed.
        pdf.showPage(); pdf.save(); overlay.seek(0); page.merge_page(PdfReader(overlay).pages[0])
        page.compress_content_streams(level=9)
        while remaining:
            group, used = [], 95+heading_height
            while remaining and used+remaining[0][2] <= 810:
                row = remaining.pop(0); group.append(row); used += row[2]
            if not group: raise ValueError('A markup legend row is too long to fit safely.')
            overlay = BytesIO(); pdf = canvas_type(overlay, pagesize=(width, 842), pageCompression=1, invariant=True, initialFontName=FONT_REGULAR)
            _paint_legend(pdf, group, width, 842, spec, index+1, continuation=True); pdf.save(); overlay.seek(0)
            extra = writer.add_page(PdfReader(overlay).pages[0]); extra.compress_content_streams(level=9)
        if len(writer.pages) > 4000: raise ValueError('The marked PDF exceeds its output page limit.')
        if progress is not None: progress()
    # Clone only the optional-content configuration, using the same writer
    # translation table as merged resources so ON/OFF groups keep their identity.
    # The source document catalog, actions and embedded files are never cloned.
    layers = reader.trailer['/Root'].get('/OCProperties')
    if layers:
        cloned = layers.get_object().clone(writer)
        if shared_writer: _combine_layers(writer, cloned, spec['mode'])
        else: writer._root_object[NameObject('/OCProperties')] = cloned
    if shared_writer:
        return
    writer.add_metadata({'/Title': 'CEASEFIRE marked drawing', '/Subject': 'Static Takeoffs derivative; originals retained unchanged',
                         '/Creator': 'CEASEFIRE ESTIMATOR'})
    # Reuse repeated fonts/branding only when optional-content identity is not
    # involved. Distinct OCGs may have byte-identical dictionaries but different
    # ON/OFF membership; generic deduplication would change drawing visibility.
    # All page streams remain losslessly compressed in either case.
    writer.compress_identical_objects(remove_duplicates=not bool(layers), remove_unreferenced=True)
    _write_bounded(writer, output)


def _write_bounded(writer, output):
    class BoundedOutput:
        def __init__(self, stream): self.stream = stream
        def write(self, value):
            if self.stream.tell()+len(value) > MAX_OUTPUT_BYTES:
                raise ValueError('Marked PDF output exceeds its resource limit.')
            return self.stream.write(value)
        def __getattr__(self, name): return getattr(self.stream, name)
    with Path(output).open('xb') as stream:
        writer.write(BoundedOutput(stream))


def _combine_layers(writer, layers, scope):
    """Keep each reader's cloned OCG identity and its default visibility distinct."""
    from pypdf.generic import ArrayObject, DictionaryObject, NameObject, TextStringObject
    root = writer._root_object
    if '/OCProperties' not in root:
        root[NameObject('/OCProperties')] = DictionaryObject({NameObject('/OCGs'): ArrayObject(),
            NameObject('/D'): DictionaryObject({NameObject('/BaseState'): NameObject('/OFF'),
                NameObject('/ON'): ArrayObject(), NameObject('/OFF'): ArrayObject(), NameObject('/Order'): ArrayObject()})})
    combined = root['/OCProperties']; default = combined['/D']; source_default = layers.get('/D', {})
    if hasattr(source_default, 'get_object'): source_default = source_default.get_object()
    groups = list(layers.get('/OCGs', [])); on = list(source_default.get('/ON', [])); off = list(source_default.get('/OFF', []))
    combined['/OCGs'].extend(groups)
    for group in groups:
        enabled = group in on or group not in off and source_default.get('/BaseState', '/ON') != '/OFF'
        default['/ON' if enabled else '/OFF'].append(group)
    default['/Order'].append(ArrayObject([TextStringObject(scope), *source_default.get('/Order', groups)]))
    for name in ('/Locked', '/RBGroups', '/AS'):
        if name in source_default:
            default.setdefault(NameObject(name), ArrayObject()).extend(source_default[name])


def _verified_source(path, spec):
    """Use a private verified copy throughout parsing and composition."""
    checksum = sha256(); size = 0; source = tempfile.TemporaryFile(mode='w+b')
    try:
        with Path(path).open('rb') as original:
            while chunk := original.read(1024*1024):
                size += len(chunk)
                if size > limits.MAX_DOCUMENT_SIZE: raise ValueError('Source PDF exceeds its export limit.')
                checksum.update(chunk); source.write(chunk)
        if size != spec['document']['size'] or checksum.hexdigest() != spec['document']['sha256']:
            raise ValueError('The retained PDF changed before export.')
        source.seek(0); metadata = limits.parse_pdf_stream(source)
        if metadata['pages'] != spec['document']['pages']: raise ValueError('Source page geometry changed before export.')
        source.seek(0); return source
    except BaseException:
        source.close(); raise


def render_batch(manifest, output, progress_path):
    from pypdf import PdfWriter
    copies = manifest['copies']; writer = PdfWriter(); completed = 0
    if not isinstance(copies, list) or not 1 <= len(copies) <= 128: raise ValueError('Invalid drawing copy count.')
    total = sum(len(value['spec']['selected_pages']) for value in copies)
    if not 1 <= total <= 4000: raise ValueError('Invalid markup PDF page count.')
    def progress():
        nonlocal completed
        completed += 1
        temporary = Path(progress_path).with_suffix('.next')
        temporary.write_text(json.dumps({'completed': completed, 'total': total}), encoding='utf-8')
        _publish_progress(temporary, progress_path)
    for value in copies:
        with _verified_source(value['source'], value['spec']) as source:
            render_document(source, value['spec'], None, writer=writer, progress=progress)
    if completed != total or len(writer.pages) != total: raise ValueError('Incomplete markup PDF page coverage.')
    writer.add_metadata({'/Title': 'CLASSIFIRE Takeoff markups', '/Subject': 'Static viewer derivative; original documents and draft authority unchanged', '/Creator': 'CLASSIFIRE ESTIMATOR'})
    writer.compress_identical_objects(remove_duplicates='/OCProperties' not in writer._root_object, remove_unreferenced=True)
    _write_bounded(writer, output)


def main():
    try:
        limits.CPU_SECONDS = 60; limits.restrict_process()
        batch = len(sys.argv) == 5 and sys.argv[1] == '--batch'
        if not batch and len(sys.argv) != 4: raise ValueError('A retained PDF, bounded request and private output are required.')
        raw = Path(sys.argv[2]).read_bytes()
        if len(raw) > 16*1024*1024: raise ValueError('The marked PDF request exceeds its resource limit.')
        spec = json.loads(raw)
        if batch:
            render_batch(spec, sys.argv[3], sys.argv[4])
        else:
            with _verified_source(sys.argv[1], spec) as source:
                render_document(source, spec, sys.argv[3])
        output = Path(sys.argv[3])
        if not 0 < output.stat().st_size <= MAX_OUTPUT_BYTES: raise ValueError('Marked PDF output exceeds its resource limit.')
        from pypdf import PdfReader
        pages = len(PdfReader(output, strict=True).pages)
        result = {'sha256': sha256(output.read_bytes()).hexdigest(), 'size': output.stat().st_size, 'pages': pages}
    except Exception as error:
        message = str(error) if isinstance(error, (ValueError, RuntimeError)) else 'The marked PDF could not be composed safely.'
        result = {'error': message[:300]}
    sys.stdout.write(json.dumps(result, allow_nan=False, separators=(',', ':')))


if __name__ == '__main__': main()
