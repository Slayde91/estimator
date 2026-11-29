"""Mounting details shared by the assessed Maxilite panel configurations."""

BOARD_REPORT = 'FCO 2586 Revision I'
BOARD_REPORT_URL = 'https://tfire.com.au/documents/FyreBOARD-Maxilite-Bulkheads-Penetrations-Test-Report'

CASING_SIZES = {
    'Maxi': 'Select the assessed Maxi casing, 125 mm high and 250 mm deep, in a 350, 550, 650, 750 or '
            '1100 mm width. For spans above 850 mm, select the span and residual board widths for that '
            'model from FCO 2586 Rev I Table 1a.',
    'Mini': 'Select the 102 × 102 × 250 mm Square Mini for a board support span up to 850 mm.',
}
BOARD_SIZE = (
    'Measure the opening and support span. Size the board for the casing load with at least 100 mm overlap '
    'on every edge. Keep the opening within 1.8 m length, 1.62 m² area and the limits of the rated substrate '
    'and sheet size. For spans up to 850 mm, leave at least 150 mm of board beyond each cutout edge. '
    'Cut and joint to FCO 2586 Rev I figs. 9a–9b. Support the services independently.'
)

WALL_CASING_FIXINGS = {
    'Maxi': 'Centre the Maxi in the board thickness with a 5–10 mm clearance. Fill the gap through '
            'the full 60 mm board depth with FyreFLEX. Screw the steel mounting flanges to both faces '
            'with 8g × 50 mm screws at maximum 200 mm centres (FC10266-01-5 Fig. 12 and FCO 2586 '
            'Rev I Fig. 44).',
    'Mini': 'Centre the Square Mini in the board thickness with a 5–10 mm clearance. Fill the gap '
            'through the full 60 mm board depth with FyreFLEX. Fit the updated mounting flanges from '
            'both faces and use the screw-fixed option in FC10266-01-5 Figs. 24 and 33. Secure the '
            'flanges to the board with 8g × 50 mm screws at maximum 200 mm centres (FCO 2586 Rev I '
            'Fig. 44).',
}


def narrowed_casing_step(casing):
    if casing == 'Mini':
        return 'Cut the board for the Square Mini, leaving 150 mm or more around the cutout.'
    return 'Cut the board for the Maxi. Leave the minimum margin for its width and support span.'


NARROWED_BOARD_SIZE = (
    'Overlap all edges by at least 100 mm. Split a two-sheet cutout equally (±20 mm). '
    'Fill joints up to 10 mm wide with FyreFLEX through the full depth. Support services independently.'
)
NARROWED_WALL_FIXINGS = {
    casing: ('Centre the casing. Fill the 5–10 mm gap with FyreFLEX through the board. '
             f'Fix {flanges} to both faces with 8g × 50 mm screws at maximum 200 mm centres.')
    for casing, flanges in (('Maxi', 'the steel flanges'), ('Mini', 'the updated four-sided screw-fixed flanges'))
}


def narrowed_opening_field(field, casing):
    limit = ('Maximum opening 1.8 m long and 1.62 m², subject to the rated construction and board size. ')
    margin = 'Leave at least 150 mm from each casing cutout edge to the outer board edge'
    if casing == 'Mini':
        return {**field, 'value': limit + 'Use a 102 × 102 × 250 mm Square Mini and a board support span '
                'of 850 mm or less. ' + margin + '.'}
    return {**field, 'value': limit + 'Use a Maxi 125 mm high × 250 mm deep, in a width of 350, 550, 650, 750 '
                'or 1100 mm. ' + margin + ' for spans up to 850 mm. '
                'For longer spans, use the minimum board margin Trafalgar specifies for the casing width and support span.'}
