"""Present selected substrate fixing rows alongside the board installation procedure."""
import re


_CAPTION = re.compile(
    r'Complete source fixing alternatives by substrate; fixing rows do not establish approved wall or floor types\. '
    r'Source: [^\r\n]+\.pdf, page \d+\. Substrate fixing alternatives\.(?: (.*))?')
_BOARD_STEP = re.compile(r'^\d+\. Install 2x layers of 50mm thick Ryan(?:\s*502)?\s*Batts?\b', re.I)
_CLT_PAIR = 'Ryanfire 502 Board to CLT wall — surface mounted on both faces, 100 mm overlap'
_CLT_FIXING = ('Minimum 4.2 mm × 75 mm screws with Ø 25 mm washers; nominally 165 mm between fixings '
               'and nominally 50 mm from board edges. FAS200363 R2.4, Table 5; Figure 9.')


def _fixing_text(text):
    # Normalise typography and transcription spelling without supplying a missing unit or changing a limit.
    text = re.sub(r'\bmin(?:imum)?\.?\s*(?=\d|M\d)', 'minimum ', text, flags=re.I)
    text = re.sub(r'\bmax(?:imum)?\.?\s*(?=\d)', 'maximum ', text, flags=re.I)
    text = re.sub(r'(?<=[\dg])\s*x\s*(?=\d)', ' × ', text, flags=re.I)
    text = re.sub(r'(?<=\d)\s*mm\b', ' mm', text, flags=re.I)
    for original, replacement in (('svrews', 'screws'), ('aprture', 'aperture'), ('frop', 'from'),
                                  ('pig tail', 'pigtail'), ('self drilling', 'self-drilling')):
        text = re.sub(re.escape(original), replacement, text, flags=re.I)
    return text.strip().rstrip('.')


def _reviewed_steps(values, instructions, rows, caption):
    if rows == [[_CLT_PAIR, _CLT_FIXING]]:
        marker = '(FAS200363 R2.4 and Figure 9; Table 14)'
        complete = '(FAS200363 R2.4, Tables 5 and 14, Figure 9)'
        if ('Fix each board into the CLT using minimum 4.2 mm × 75 mm screws with Ø 25 mm washers, '
                'nominally 165 mm between fixings and nominally 50 mm from the board edges' in instructions
                and (marker in instructions or complete in instructions)
                and 'each face of the wall with a 100 mm overlap' in instructions):
            return instructions.replace(marker, complete)
        clt_step = ('Fix each layer into the CLT with screws at least 4.2 × 75 mm and 25 mm diameter washers. '
                    'Space fixings at approximately 165 mm centres, approximately 50 mm from the board edges.')
        cited = clt_step[:-1] + ' (FAS200363 R2.4, Table 5, Figure 9).'
        if (clt_step in instructions or cited in instructions) and 'Overlap each edge of the opening by 100 mm' in instructions:
            return instructions.replace(clt_step, cited)

    # T00186 lists fixings for several mounting options. Its reviewed blank-seal procedures
    # identify the actual board arrangement, including layouts that only use a friction fit.
    if (values.get('Service') != 'Blank Opening' or 'D-5ed1f0734a10eda0.pdf, page 1.' not in caption
            or values.get('Report Number', '').splitlines() != ['FAS 200363', 'FAS 210123']):
        return None
    if rows == [['RyanBATT 502 to Plasterboard', 'Min. 6gx75mm Plasterboard screws with washers of Max.165mm centres']]:
        if ('Friction-fit one 50 mm FyreBATT layer flush with each wall face.' in instructions or
                'Friction-fit two 50 mm FyreBATT layers back-to-back in the centre of the wall.' in instructions):
            return instructions
        lining = 'Fix each layer through the lining with 75 mm plasterboard screws and 25 mm washers'
        specified = lining.replace('75 mm plasterboard screws', 'minimum 4.2 mm × 75 mm plasterboard screws')
        if (lining in instructions or specified in instructions) and 'allowing 100 mm overlap around the opening.' in instructions:
            # FAS200363 R2.4 Table 5 item 5 gives the diameter for this surface mount.
            return instructions.replace(lining, specified)
    masonry = 'Fix each batt layer to the wall with M6 × 75 mm masonry anchors and washers'
    specified = masonry.replace('M6 ×', 'minimum M6 ×')
    if (len(rows) == 1 and rows[0][0] == 'RyanBATT 502 to Concrete/Masonry'
            and _fixing_text(rows[0][1]).casefold() == 'minimum m6 × 75 mm masonry anchors with washers at maximum 165 mm centres'
            and (masonry in instructions or specified in instructions) and 'at no more than 165 mm centres' in instructions):
        return instructions.replace(masonry, specified)
    if (rows == [['RyanBATT 502 to Korok/Speedpanel', 'Min. 6gx75mm self drilling screws with washers at Max 165mm centres'],
                 ['RyanBATT 502 to RyanBATT 502 (required for Speedpanel & Korok only)',
                  'Min. 100mm pig tail screws at Max 200mm centres (200mm frop top and bottom of aperture only)']]
            and ((values.get('Barrier Construction') == 'Korok 51mm'
                  and 'Fit the second layer on the unexposed face with 100 mm overlap on every edge.' in instructions
                  and 'Fix the outer layer to the KOROK panel' in instructions) or
                 (values.get('Barrier Construction') == 'Korok 78mm'
                  and 'Overlap the 900 × 900 mm opening by 50 mm on all sides.' in instructions
                  and '75 mm self-drilling screws with penny washers at no more than 200 mm centres.' in instructions))):
        return instructions
    return None


def substrate_fixing_steps(table, caption, values, instructions):
    """Return the revised steps, or None when the table contains more than a fixing schedule."""
    headers = [col.strip().casefold() for col in table['columns']]
    if headers not in (['substrate to substrate', 'fixings & centres'], ['substrate to substate', 'fixings & centres']):
        return None
    rows = table['rows']
    if not rows or any(len(row) != 2 or not all(cell.strip() for cell in row) for row in rows):
        return None
    source = _CAPTION.fullmatch(caption) if caption else None
    if caption and not source:  # A custom caption may qualify the entire schedule.
        return None
    reviewed = _reviewed_steps(values, instructions, rows, caption)
    if reviewed is not None:
        return reviewed

    notes = []
    for pair, fixing in rows:
        pair = ' '.join(pair.split())
        spec = _fixing_text(' '.join(fixing.split()))
        note = f'{pair} — {spec}.'
        if source and source[1] and (
                ('pig-tail' in source[1] and 'pigtail' in spec.casefold())
                or ('omits the unit' in source[1] and 'concrete' in pair.casefold())):
            note = f'The drawing lists {pair} — {spec}.'
        if note not in instructions and note not in notes:
            notes.append(note)
    if source and source[1]:
        # These notes describe what the drawing prints. Keep them attached to its
        # fixing values, even when another field or variant supplies additional limits.
        if source[1] not in instructions:
            notes.append(source[1])
    if not notes:
        return instructions
    text = ' '.join(notes)
    steps = instructions.splitlines()
    for i, step in enumerate(steps):
        if _BOARD_STEP.match(step):
            steps[i] = step.rstrip('. ') + '. ' + text
            return '\n'.join(steps)
    if all(step.startswith(f'{i}. ') for i, step in enumerate(steps, 1)):
        return '\n'.join([*steps, f'{len(steps) + 1}. {text}'])
    return instructions.rstrip() + '\n\n' + text
