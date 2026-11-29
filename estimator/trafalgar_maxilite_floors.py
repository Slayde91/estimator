"""Wrapped Maxi and Square Mini installations through flat 60 mm Maxilite floor seals."""

from .trafalgar_maxilite_common import BOARD_SIZE, CASING_SIZES, NARROWED_BOARD_SIZE, narrowed_casing_step


_SERVICES = {
    ('Pipes - Steel', 'Up to 100mm OD'):
        'Measure nominal bore and outside diameter. Stay within NB100 and 100 mm OD. Extend the '
        'outer TWrap 450 mm from the panel. For pipes above NB50 or from 60 mm OD, first wrap each '
        'pipe individually for 600 mm from the foam. Then wrap the casing and services.',
    ('Pipes - Copper', 'Up to 100mm OD'):
        'Measure nominal bore and outside diameter. Stay within NB100 and 100 mm OD. Extend the '
        'outer TWrap 450 mm from the panel. For pipes above NB40 or from 42 mm OD, first wrap each '
        'pipe individually for 600 mm from the foam. Then wrap the casing and services.',
    ('Pipes - PEX', 'Up to 32mm'):
        'Use PEX within both the listed 32 mm size and the assessed NB32 limit. Extend TWrap '
        '450 mm from the top face of the panel.',
    ('Cables - Data & Comms', 'CAT6 cables'):
        'Limit each discrete off-tray bundle to ten CAT6 cables. Extend the topside TWrap 400 mm from '
        'the panel, as specified for this entry.',
    ('Cables - Power', '19mm 3C+E cables'):
        'Limit each discrete off-tray bundle to two 19 mm three-core-and-earth cables. Extend the topside '
        'TWrap 600 mm from the panel, as specified for this entry.',
    ('Cables - Fire', 'TPS Fire Cables'):
        'Match the cables to the Table 19 TPS cable type. Limit each discrete off-tray bundle to twelve TPS '
        'cables and extend the topside TWrap at least 300 mm from the panel.',
    ('Paircoil Bundle', 'Up to 9.5 and 19mm Copper with up to 13mm PE insulation or 20mm FR insulation'):
        'Limit the copper pair coil to 9.5 and 19 mm, with up to 13 mm PE insulation or 20 mm '
        'fire-rated insulation. Extend the topside TWrap at least 300 mm from the panel.',
    ('Pipes - Insulated', 'Stainless Steel pipes up to 50mm with EPS or PE insulation with rockwool'):
        'Use stainless steel within both the listed 50 mm size and NB50. For EPS or PE insulation '
        'on chilled-water pipes, fit the rockwool transition to the horizontal detail in FC10266-01-5 fig. 63. '
        'Extend the replacement insulation at least 250 mm above the casing and the topside TWrap '
        'at least 300 mm from the panel.',
    ('Pipes - Insulated', 'Copper pipes up to 50mm with FR or PE insulation'):
        'Keep PE insulation up to 20 mm thick continuous under FC10266-01-5 Table 19. For continuous '
        'FR insulation, use the NB50 copper service in Table 4 pp. 18–19. FCO 2586 Rev I fig. 54 '
        'permits this slab-assessed service in a horizontal Maxilite seal. For either branch, extend '
        'the topside TWrap at least 300 mm from the panel. If other lagging is present on a chilled-water '
        'pipe, follow fig. 63 to replace it on the top side with rockwool or the specified nitrile '
        'composite extending at least 250 mm above the casing. Maintain the topside TWrap.',
    ('Pipes - PVC Stack', 'Up to 80mm'):
        'Use uPVC within both the listed 80 mm size and NB80. Extend the topside TWrap at least '
        '300 mm from the panel.',
    ('PVC Conduits', 'Up to 32mm'):
        'Use rigid or flexible uPVC conduit within both the listed 32 mm size and NB32, empty '
        'or with the assessed cable loading. Extend the topside TWrap at least 300 mm from the panel.',
}

_MIXED = (
    'List each service, size, insulation, cable count and bundle in the proposed casing. Under '
    'FC10266-01-5 p. 46, combine only services covered by Table 19 and use the lowest applicable '
    'rating. Check the usable space in the lined casing and keep the foam tight at each service. '
    'Obtain a matching schedule for any service or load outside the table.',
    'Select each wrap length under Table 19. Apply the individual 600 mm pipe wraps from the foam '
    'where note 2 applies, then wrap the casing and remaining services to their specified lengths. '
    'Use 450 mm for the note 1 services and at least 300 mm for the other listed services. Follow '
    'the individual selector lengths for the chosen services, including 400 mm for CAT6 and 600 mm '
    'for 19 mm three-core-and-earth cables. For '
    'a tray, verify its cable load and the tested infill under fig. 14 or 35 and §3.17 before wrapping.',
)


def _insulated_stainless_steps(model, barrier):
    anchors = ('Top-mount 60 mm Maxilite rated at least -/120/120 on a floor rated with the opening. '
               'Set minimum M6 × 100 mm masonry anchors 50 mm from board edges, maximum 400 mm apart.')
    if barrier == 'Steel Deck floor slabs':
        anchors += (' Match the deck profile to the rated floor. Embed anchors at least '
                    '40 mm into concrete, excluding rib voids.')

    flanges = 'Fit steel flanges on both faces'
    if model == 'Mini':
        flanges = 'Fit the updated four-sided screw-fixed flanges on both faces'

    return (
        'Use EPS- or PE-insulated stainless-steel chilled-water pipe up to 50 mm OD and NB50. '
        'Check clearance for the insulation and foam plugs inside the lined casing.',
        narrowed_casing_step(model),
        NARROWED_BOARD_SIZE,
        anchors,
        'Seal the board-to-floor joint with a 15 × 15 mm FyreFLEX fillet. Centre the casing in '
        'the board and fill the 5–10 mm gap with FyreFLEX through the full board depth.',
        f'{flanges} with at least 10 mm overlap. Use minimum 8g × 25 mm screws at maximum 200 mm centres.',
        'Pass the pipe through the casing. Replace the EPS or PE on the top side with rockwool '
        'up to 20 mm thick. Extend it at least 250 mm above the casing. Fit 40 mm intumescent '
        'foam snugly around the insulated pipe at both casing ends.',
        'Wrap the casing, top flanges and insulated pipe in 25 mm TWrap. Extend it at least 300 mm '
        'from the panel top. Overlap the seam by at least 50 mm.',
        'Secure with 4 mm steel ties at 200 mm centres or reinforced aluminium tape bands at both ends and the midpoint.',
    )


def floor_installation_steps(values):
    """Called after the exact selector-field fingerprint and horizontal floor match."""
    service = values['Service'], values['Service Size / Configuration']
    model = values['System Products'].split()[-1]
    barrier = values.get('Barrier Construction')
    service_name, _ = service
    if service == ('Pipes - Stainless Steel', 'Up to 100mm OD'):
        return _insulated_stainless_steps(model, barrier)
    if service_name == 'Cables - Fibre Optic':
        selection = ('Identify the floor as a concrete slab or a steel-deck concrete slab and record its '
                     'thickness and rating with the opening. For a cable passing directly through the casing, '
                     'use the NBN-grade fibre-optic cable listed in BRANZ FC10266-01-5 Table 4, p. 19. '
                     'CSIRO FCO 2586 Rev I Fig. 54 permits slab assessment evidence for the service inside '
                     'the horizontal Maxilite seal. Verify any other exposed cable type, tray or bundle '
                     'against a matching assessed loading before installation.')
        wrap = ('For the conduit option, run the fibre inside rigid or flexible uPVC conduit through '
                f'the SuperSTOPPER {model}. Keep the conduit within 32 mm and NB32 and limit the cables '
                'to the capacity of the conduit. Use the floor conduit detail in the Trafalgar Maxilite '
                'manual, p. 24 and FC10266-01-5 Table 19. For either cable arrangement, extend TWrap at '
                'least 300 mm above the top face of the panel.')
    elif service_name == 'Mixed Service Penetration':
        selection, wrap = _MIXED
    else:
        wrap = _SERVICES[service]
        if service_name == 'Pipes - Insulated' and service[1].startswith('Copper'):
            selection = ('Measure the copper pipe and keep it within both 50 mm OD and NB50. Identify '
                         'the lagging from its product data and measure its thickness. Confirm the '
                         'insulated pipe fits the lined casing with room for both foam plugs. Use '
                         'the procedure below for PE, documented FR lagging or a chilled-water transition.')
        else:
            selection = ('Check the listed service size, insulation and load against FC10266-01-5 Table 19. '
                         'Verify that the services fit within the lined casing with room for the foam.')

    mounting = (
        'Confirm the floor is rated with the proposed opening and the flat panel itself achieves at '
        'least -/120/120. Mount the 60 mm Maxilite on the top face to FCO 2586 Rev I fig. 18 and '
        'Table 17. Fix to concrete with minimum M6 × 100 mm masonry anchors, 50 mm from the board '
        'edge at maximum 400 mm centres. Seal the board-to-floor junction with a 15 × 15 mm FyreFLEX fillet.'
    )
    if barrier == 'Steel Deck floor slabs':
        mounting += (' Verify the steel permanent-formwork profile and achieve at least 40 mm of anchor '
                     'embedment in concrete, excluding rib voids.')
    elif not barrier:
        mounting += (' For a steel-deck slab, match the assessed deck profile and achieve at least '
                     '40 mm of anchor embedment in concrete, excluding rib voids.')

    casing = CASING_SIZES[model]
    if model == 'Mini':
        casing += (' Select the updated four-sided screw-fixed flange in FC10266-01-5 fig. 24 '
                   'for the 5–10 mm gap. Locate the casing with screws through the flange.')
    figure = '14' if model == 'Maxi' else '35'
    return (
        selection,
        casing,
        BOARD_SIZE,
        mounting,
        'Centre the casing in the board with a 5–10 mm gap. Fill the gap through the full board depth '
        'with FyreFLEX. Overlap the opening by at least 10 mm with the flanges on both faces. '
        'Fix them with minimum 8g × 25 mm screws at maximum '
        '200 mm centres. Run the approved services through and fit 40 mm intumescent foam snugly '
        'around them at both ends (Table 19 and the Maxilite horizontal-board drawing).',
        wrap,
        f'Finish the wrapped assembly to FC10266-01-5 fig. {figure}. Take 25 mm TWrap from the top '
        'face of the panel over the exposed casing and mounting flanges and up the services. Lap the '
        'longitudinal seam by at least 50 mm. Secure it with 4 mm steel ties at 200 mm centres or '
        'three bands of reinforced aluminium tape, one at each end and one at the midpoint. '
        'Use the combined casing-and-service detail for the 120-minute insulation rating. FCO 2586 '
        'Rev I Table 20b gives -/120/- at the fig. 54 perimeter before this wrap is applied.',
    )
