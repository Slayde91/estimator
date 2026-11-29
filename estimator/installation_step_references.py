"""Make Installation Details independent of document coordinates, after evidence projection."""
import re


# Some documents identify products such as P40-MAK. Only treat abbreviated
# page markers as references when the surrounding wording identifies a document.
_MARKER = re.compile(r'\b(?:tables?|figures?|figs?\.?|pages?)\b|(?:table|figure|page)s?\d|\bpp\.?\s*\d|\bp\.\s*\d|\bon p\d|\bp\d+\b', re.I)
_BASE_REF = r'(?:[Tt]ables?|[Ff]igures?|[Ff]igs?\.?)\s*'
_ID = r'\d+[a-z]?(?![\da-z])'
# A following measurement or component count starts a new requirement, not
# another document coordinate ("Figure 2 and 3 anchors at 150 mm centres").
_NEXT_ID = _ID + r'(?!\s*(?:mm|cm|m\b|kg|°|%|anchors?|fixings?|screws?|brackets?|layers?|ties|strips?|cables?|pipes?)(?:\b|$))'
_LIST = _ID + r'(?:(?:\s*[-–/]\s*|,\s*|\s+(?:and|or)\s+)' + _NEXT_ID + r')*'
_REF = _BASE_REF + _LIST
_PAGE = r'(?:[Pp]ages?\s*|\bpp\.?\s*|\bp\.\s*|\bp(?=\d))' + _LIST
_REPORT = r'(?:FC10266(?:-01-5)?|FCO\s*2586(?: Rev(?:ision)? I)?|FAS200363(?: R2\.4)?|FAS210123(?: R2\.0)?|FCO3426(?: Rev H)?|FCO3520(?: Rev D)?)'

# These phrases carry installation conditions that cannot be removed with their
# citations. Keep the assessment identifier where it identifies a particular method.
_WORDING = (
    ('Form the deck opening to suit FCO3426 Figures 16–19.', 'Form the deck opening to suit the selected collar and deck profile in FCO3426.'),
    ('Follow the beam-side pipe routing and reinforcement shown in FCO3426 Figure 14.',
     'Use the beam-side pipe route and reinforcement specified in FCO3426.'),
    ('Use the exact tested wrap assembly identified in FAS210123 R2.0 Table 97.',
     'Use the tested FAS210123 R2.0 wrap assembly for this steel section.'),
    ('shown in FAS200363 R2.4 Table 1, page 7', 'specified in FAS200363 R2.4'),
    ('the assessed 50 mm board overlap and Figure 12', 'a 50 mm board overlap'),
    ('use Figure 10 or 11 and the corresponding board fixing option in §4.4.5.2',
     'use the board fixings specified for the mixed mounting in FAS200363 R2.4'),
    ('with 50 mm board overlap and mechanical fastening between layers, as shown in Figure 13 except for the tested 50 mm overlap',
     'with the tested 50 mm board overlap and mechanical fastening between layers'),
    (' as described in Figure 14 and Table 1', ''),
    (' in FAS200363 R2.4 Table 1, page 9, §9.3.1 and Appendix A.26', ' specified for this panel in FAS200363 R2.4'),
    (' as shown in the applicable report figure', ' in the assessed arrangement'),
    ('Apply the explicitly applicable report table and all footnotes; this proposal does not authorize an unlisted pipe material or supporting element.',
     'Use only the listed pipe material and supporting element. Apply all conditions for the selected configuration.'),
    ('Cut and joint to FCO 2586 Rev I figs. 9a–9b.', 'Cut and joint the board to the assessed Maxilite layout.'),
    ('Mount the 60 mm Maxilite on the top face to FCO 2586 Rev I fig. 18 and Table 17.',
     'Mount the 60 mm Maxilite on the top face.'),
    ('(Table 19 and the Maxilite horizontal-board drawing)', 'in the Maxilite horizontal-board arrangement'),
    ('FCO 2586 Rev I Table 20b gives -/120/- at the fig. 54 perimeter before this wrap is applied.',
     'The unwrapped casing perimeter is rated -/120/-.'),
    ('separating-element FRL in Table 7', 'FRL of the selected separating element'),
    ('For Table 7 separating elements 1–3', 'For separating-element constructions 1–3 in Barrier Construction'),
    (' as Figure 24', ' in the assessed arrangement'),
    ('Use material/dimension/wall-thickness limits and wrap fixing in the cited report table.',
     'Use the material, dimensions, wall thickness and wrap fixings specified for the selected system.'),
    ('Use the with-fitting entry in Table 6 for a fitting within the collar.',
     'Use the assessed fitting configuration when installing a fitting within the collar.'),
    ('Copper and steel material-specific source rows govern, not the generic metal-pipe diagram table.',
     'Use the limits specified for the selected pipe material.'),
    ('(table specification; common illustration shows 38 mm)',
     '(use the specified screw length even though the common illustration shows 38 mm)'),
    ('Space the remaining mounting tabs as shown in the ancillary fixing table.',
     'Space the remaining mounting tabs to the fixing pattern specified for the selected collar and service.'),
    ('Extend the wrap on each face to meet every applicable Table 14 row.',
     'On each face, extend the wrap to the length required for each service.'),
    ('Follow Figure 36 for the complete assembly.', 'Follow the assessed arrangement for the complete assembly.'),
    ('in Table 4 pp. 18–19', 'assessed in FC10266-01-5'),
    ('follow fig. 63 to replace it', 'replace it'),
    ('the Table 19 TPS cable type', 'the assessed TPS cable type'),
    ('Under FC10266-01-5 p. 46, combine only services covered by Table 19 and use the lowest applicable rating.',
     'Combine only services assessed together in FC10266-01-5. Use the lowest applicable rating.'),
    ('outside the table', 'outside the assessed service schedule'),
    ('Select each wrap length under Table 19.', 'Select the assessed wrap length for each service.'),
    ('under fig. 14 or 35 and §3.17', 'specified for the selected casing and tray'),
    ('the Figure 7 small-opening arrangement', 'the assessed small-opening arrangement'),
    ('the Figure 8 large-opening arrangement', 'the assessed large-opening arrangement'),
    ('Figure 8 large-opening arrangement with', 'Reinforce the large opening with'),
    (' in Barrier Construction table 1', ' in Barrier Construction'),
    ('The table assigns two tabs', 'Use two tabs'),
    ('Retain ancillary collar-tab diameter table intact as instructed.', 'Select the fixing-tab count for the collar diameter.'),
    (';source collar fixing table remains ancillary', '. Use the fixing pattern specified for the collar diameter'),
    ('the Table 16 Circular casing arrangement', 'the assessed Circular casing arrangement'),
    ('Use two brackets per collar and wall fixings from Table 4.',
     'Use two brackets per collar and the FCO3520 wall fixings specified for this substrate.'),
    ('Table 3 lists sealing as optional at 0–2 mm.', 'Sealing is optional for an annular gap of 0–2 mm.'),
    ('The size table lists ', 'Use '),
    ('the drawing on p. 13 of FyreFLEX', 'the tested arrangement in FyreFLEX'),
    ('FC10266 Table8 pp25–26;', 'For the selected FC10266 AAC arrangement, use'),
    ('FAS200363Table27 and exact concrete-anchor/washer installation', 'Use the concrete anchors and washers specified for this floor in FAS200363'),
    ('FAS200363Table27;full friction-fit installation', 'Use the full FAS200363 friction-fit installation'),
    ('FAS200363Table30;timber screw installation,not concrete anchors', 'Use FAS200363 timber screw fixings. Do not use concrete anchors'),
    ('FAS200363Table30;CLT independently rated60min;full timber/friction-fit installation',
     'Use independently rated 60 minute CLT and the full FAS200363 timber friction-fit installation'),
    ('Primary assessmentTable62p127corroboratesNB300,12mm pipe wall,HP-X and300/500mm asymmetric Servowrap',
     'Use NB300 pipe with a 12 mm wall, HP-X and asymmetric 300/500 mm ServoWrap'),
    ('use Tables2/3 and Table19a vertical arrangement', 'use the assessed vertical arrangement'),
    ('Explicit90min alternative Table3a', 'Use the assessed 90 minute alternative'),
    ('Only the explicit continuous extension inFAS200363Table22', 'Use only the continuous seal extension assessed in FAS200363'),
    (',verified in assessment appendixTable235;', '. '),
    ('FCO3527Table30/Figure4a;', 'For the assessed FCO3527 configuration, allow '),
    ('Use the with-fitting entry in Table 9 for a fitting within the collar.',
     'Use the assessed fitting configuration when installing a fitting within the collar.'),
)

_FOOTNOTE_PATTERNS = (
    # Standalone citations. No geometry or product specification is matched.
    (r'\bFCO3426 Rev H, Table \d+[a-z]?, pipe (\d+)\.', r'Use pipe configuration \1 in FCO3426 Rev H for the selected collar and construction.'),
    (r'\bSee (?:FCO3520 Rev D, Table \d+[a-z]?|FAR3933 pp7 and 10|FAS210123 R2\.0, pp\. 224–225|FSP2240 specimen 4 pp8–9)\.', ''),
    (r'\bSee Pages? \d+(?:[-–]\d+)? for details\.?', ''),
    (r'\bFollow FCO 2586 Rev I, Table 1 and Fig\. 20\.', ''),
    (r'\bFinish the wrapped assembly to FC10266-01-5 fig\. (?:14|35)\.', ''),
    (r"SNAP’s product page describes 29 segments\. The linked FCO3520 Rev D, Table 2, and Utility Collar Data Sheet V3, Table 4a, both specify 27 for UC90\+\. The installation summary follows the assessment and data sheet\.",
     'For UC90+, use the assessed 27-segment strip. The 29-segment product description does not apply to this installation.'),
    (r'\b(?:FCO 2586 Rev I|CSIRO FCO 2586 Rev I) [Ff]ig\. 54 permits (?:this slab-assessed service in a horizontal Maxilite seal|slab assessment evidence for the service inside the horizontal Maxilite seal)\.',
     'Use only the slab-assessed service in this horizontal Maxilite seal.'),
    (r'FAS220367 R1\.2 section 7\.5 \(page 40; basis in section 7\.1,page 35 and Table \d+,page 36\) permits transfer',
     'FAS220367 R1.2 permits transfer'),
    (r'\bMatch the pipe configuration in FCO3426 Table \d+, pipe (\d+)\.', r'Match pipe configuration \1 in FCO3426 for the selected collar, pipe and supporting construction.'),
    (r' \((?:FAS200363 R2\.4, Table 5 item 5 and Figure 9; Table 14|Table 14 notes 2 and 3|FCO 2586 Rev I Table 1, item 3a|Maxilite manual p\. 7 and FCO 2586 Rev I Fig\. 19|FC10266-01-5 Fig\. 12 and FCO 2586 Rev I Fig\. 44)\)', ''),
    (r' \((?:FC10266-01-5|FCO 2586 Rev I) ' + _REF + r'\)', ''),
    (r',? (?:in the arrangement shown in|in accordance with|as shown in|as|as described in) (?:' + _REPORT + r' )?' + _REF + r'(?: \(PDF p\d+\))?(?=[.,\n]|$)', ''),
    (r' as described on p9\b', ''),
    (r'(?<= )' + _REF + r' separating elements', 'assessed separating elements'),
    (r'\buse (?:[Tt]he )?Figure \d+ (small|large)-opening', r'use the \1-opening'),
    (r'\b(Secure|Fit) in place with Unicorn Collar Tabs as per table above(?: installed)? at equidistant centres',
     r'\1 the specified number of Unicorn Collar tabs at equal centres'),
    (r'\bFAS200363Table17\.', ''),
    (r'\b(?:in|per)?FAS200363§(\d+\.\d+\.\d+)/Table\d+(?:/AppendixA\d+)?', ' in the FAS200363 installation for this construction'),
    (r'\bFAS210123Table(?:62|93),', ''),
    (r' per Figure(?:38b?|39|51)\b', ' in the assessed arrangement'),
    (r'\s+on page\s+\d+', ''),
    (r'\s+on pp?\.\s*' + _LIST, ''),
    (r'\s+\((?:PDF )?' + _PAGE + r'\)', ''),
    (r' \(DLB manual, pages? \d+(?:–\d+)?\)', ''),
    (r',\s*' + _PAGE + r'(?=,|\.| and FC)', ''),
    (r'(?<=\d)\s+pp?\.?\s*' + _LIST + r'(?=[.,;]|\s+(?:specifies|describes|is shown))', ''),
    (r'(?<=[a-z]) pp\. ' + _LIST + r'(?= is shown)', ''),
    (r' in [Bb]arrier [Cc]onstruction table \d+\b', ' in Barrier Construction'),
)
_FOOTNOTES = tuple((re.compile(pattern), replacement) for pattern, replacement in _FOOTNOTE_PATTERNS)


def _selected_rows(fields, label):
    for field in fields:
        if field.get('label') != label:
            continue
        for table in [field.get('table'), *field.get('tables', [])]:
            if table and len(table.get('rows', [])) == 1:
                yield dict(zip(table['columns'], table['rows'][0]))


def _tie_instruction(row, column, value):
    lengths = re.findall(r'(?:\d+\s*[x×]\s*)?\d+\s*mm', row['Servowrap Length'], re.I)
    counts = re.findall(r'\d+', value)
    if not lengths or len(lengths) != len(counts):
        return 'Use the tie counts for the selected wrap lengths in Service Size / Configuration'
    instructions = [f"{number} {'tie' if number == '1' else 'ties'} for {length}" for length, number in zip(lengths, counts)]
    return ('On each side, use ' if 'side' in column.lower() else 'Use ') + ', '.join(instructions)


_FIREWALL_FIXINGS = {
    ('Concrete/Masonry', 'Min. M6x50mm Masonry Anchor/Steel Knock in Anchors'):
        'For a concrete or masonry firewall, use minimum M6 × 50 mm masonry anchors or steel knock-in anchors',
    ('FR Plasterboard', 'Min. 8gx50mm Plasterboard Screws'):
        'For a fire-rated plasterboard firewall, use minimum 8g × 50 mm plasterboard screws',
    ('Hebel/AAC', 'Min. 8gx45mm Plasterboard Screws'):
        'For a Hebel or AAC firewall, use minimum 8g × 45 mm plasterboard screws',
}


def firewall_fixing_instruction(row):
    fixing = _FIREWALL_FIXINGS.get((row.get('Substrate'), row.get('Fixings at Max. 200mm centres')))
    return fixing + ' at maximum 200 mm centres' if fixing else ''


def _specified_fixings(text, fields):
    if 'to the firewall as per above table' in text:
        wall = next((instruction for row in _selected_rows(fields, 'Barrier Construction')
                     if (instruction := firewall_fixing_instruction(row))), 'Use the fixings specified for the selected firewall')
        text = text.replace(', and to the firewall as per above table', '. ' + wall)
    if '(refer to table in "Application" section)' in text:
        tabs = next((r['No. of TABS'] for r in _selected_rows(fields, 'Service Size / Configuration')
                     if r.get('No. of TABS', '').isdigit()), '')
        condition = f'Use {tabs} tabs per collar' if tabs else 'Use the tab count specified for the selected pipe size'
        text = text.replace(' (refer to table in "Application" section)', '. ' + condition)
    if 'Unicorn Collar Tabs as per table above' in text:
        tabs = next((r['Number of Fixing Tabs'] for r in _selected_rows(fields, 'Collar')
                     if r.get('Number of Fixing Tabs', '').isdigit()), '')
        if tabs:
            text = re.sub(r'Unicorn Collar Tabs as per table above(?: installed)? at equidistant centres',
                          f'{tabs} Unicorn Collar tabs at equal centres', text)
    if re.search(r'\(see table above(?: for more details)?\)', text, re.I):
        side = 'Select the tie count for the pipe size and wrap lengths in Service Size / Configuration'
        for row in _selected_rows(fields, 'Service Size / Configuration'):
            for column, value in row.items():
                if column.lower().startswith('steel ties on wrap') and row.get('Servowrap Length'):
                    side = _tie_instruction(row, column, value)
                    break
        text = re.sub(r' \(see table above(?: for more details)?\)', '. ' + side, text, flags=re.I)
    return text


def resolve_installation_references(text, fields):
    """Resolve installation references while preserving the named technical fields and sources."""
    if not _MARKER.search(text):
        return text
    text = _specified_fixings(text, fields)
    for source, replacement in _WORDING:
        text = text.replace(source, replacement)
    # A bare pointer can be discarded only as an entire sentence. A labelled
    # one may be the only specification for a particular installation action.
    coordinate = r'(?:' + _REF + '|' + _PAGE + ')'
    text = re.sub(r'\b(?:See|Refer to) ' + coordinate + r'(?: for details)?(?:\.(?=\s|$)|(?=[ \t]*(?:\n|$)))', '', text, flags=re.I)
    text = re.sub(r'\b(?:See|Refer to) ' + coordinate + r' for ([^\n.!?]+)', r'Use the manufacturer’s installation details for \1', text, flags=re.I)
    for pattern, replacement in _FOOTNOTES:
        text = pattern.sub(replacement, text)
    # Named reports remain accessible through Report Number. Remove only their
    # coordinate suffix. The installation action, report ID and any limits survive.
    text = re.sub('(' + _REPORT + r')[, ]*' + _REF, r'\1', text)
    text = re.sub(r'(?<=[A-Z]) (?:figs?\.|Figs?\.)\s*' + _LIST, '', text)
    text = re.sub(r'(?<=\w),? ' + _PAGE + r'(?=\s+(?:specifies|describes|is shown)|[.;,])', '', text)
    text = re.sub(r'\s+\((?:see |refer to )?' + coordinate + r'\)', '', text, flags=re.I)
    text = re.sub(r'\b(?:according to|in accordance with|as shown in|as detailed in|as specified in|per) ' + _REF,
                  'as specified for the selected system', text, flags=re.I)
    text = re.sub(r'\b(?:listed|shown|specified) in ' + _REF,
                  'specified for the selected system', text, flags=re.I)
    text = re.sub(r'[ \t]+([.,;])', r'\1', text)
    return re.sub(r'[ \t]+\n', '\n', text).strip() or 'Obtain the manufacturer’s installation detail for this configuration before starting.'
