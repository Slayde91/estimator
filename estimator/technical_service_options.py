"""Approved Technical Library Services choices, separate from pricing routes.

The calculator's original ordered SERVICES tuple stays unchanged. Additional
library descriptions are available for reviewed discovery assignments only.
"""
from .library_facets import SERVICES
from .library_filter_groups import SERVICE_GROUPS


TECHNICAL_SERVICES = (
    *SERVICES,
    'PP pipe',
    'CPVC pipe',
    'Unlagged Iron Pipes',
    'Lagged Iron Pipes',
    'Beverage / Beer Lines',
    'Raupiano Plus pipe',
    'Unlagged Brass Pipes',
    'dBlue pipe',
    'PU air line',
    'Concentric plastic pipe',
    'Smoke Sampling Tubes',
    'ABS pipe',
    'PB pipe',
    'Insulated Gas Lines',
    'Kelox / KeKilit pipe',
    'Water Valves and Tap Sets',
    'Electrical Floorboxes',
    'GPO',
)


def options(values):
    """Return only the approved choices; observed custom values stay on records.

    As with calculator choices, observing a source token is not permission to
    introduce another dropdown option. Return a fresh list for each caller.
    """
    grouped = {service for _, services in SERVICE_GROUPS for service in services}
    return [*TECHNICAL_SERVICES, *sorted((set(values) & grouped) - set(TECHNICAL_SERVICES))]
