"""The contact for an illustration belongs to the system, even when artwork is shared."""

CONTACT_CAPTION = 'Contact the manufacturer for further information'

_CONTACTS = {
    'allproof': 'https://allproof.com.au/contact/',
    'boss': 'https://bossfire.com/contact-us/',
    'fendix': 'https://fendix.com.au/#fx-contact',
    'firefly': 'https://tbafirefly.com.au/contact/',
    'hilti': 'https://www.hilti.com.au/content/resources/sales-channels/customer-service',
    'promat': 'https://www.promat.com/en-au/construction/contact-us/get-in-touch/',
    'ryanfire': 'https://www.ryanfire.co.nz/contact',
    # The standalone form returns 404 on direct navigation. The official homepage
    # publishes its helpline and email together and scrolls here on a direct visit.
    'snap': 'https://www.snapcollars.com.au/#:~:text=1300%2076%2046%2026',
    'trafalgar': 'https://tfire.com.au/contact-us/',
}
MANUFACTURER_ALIASES = {
    'boss fire': 'boss', 'boss fire & safety': 'boss', 'hilti australia': 'hilti',
    'promat australia': 'promat', 'snap fire systems': 'snap',
    'tba firefly': 'firefly', 'trafalgar fire': 'trafalgar',
}


def manufacturer_contacts():
    """Verified options for an unsaved calculator row with an explicit manufacturer."""
    return {**_CONTACTS, **{name: _CONTACTS[owner] for name, owner in MANUFACTURER_ALIASES.items()}}


def manufacturer_contact_url(record):
    """Resolve a verified contact from explicit manufacturer and source evidence."""
    names = (record.get('manufacturers') or record.get('filter_values', {}).get('manufacturer')
             or [field.get('value', '') for field in record.get('fields', [])
                 if field.get('label', '').strip().casefold() == 'manufacturer'])
    if isinstance(names, str):
        names = [names]
    owners = {line.strip().casefold() for name in names if isinstance(name, str)
              for line in name.splitlines() if line.strip()}
    owners = {MANUFACTURER_ALIASES.get(owner, owner) for owner in owners}
    if len(owners) == 1:
        return _CONTACTS.get(next(iter(owners)))
    # Ryanfire is also indexed when a Trafalgar selector entry specifies one
    # of its components. The selector publisher owns the system illustration.
    if owners == {'trafalgar', 'ryanfire'} and str(record.get('source_label', '')).casefold().startswith('trafalgar selector'):
        return _CONTACTS['trafalgar']
    return None


def present_illustration_contacts(record, *, for_editor=False):
    """Apply display captions to a detached record, retaining the stored source evidence."""
    url = manufacturer_contact_url(record)
    record['illustration_contact_url'] = url
    for container in [record, *record.get('fields', [])]:
        if not for_editor and container.get('label', '').strip().casefold() in {
                'diagrams & figures', 'artistic illustration', 'illustration', 'source diagram', 'source diagrams'}:
            container.update(label='Illustration', value='')
        for image in container.get('images', []):
            image.pop('captions', None)
            image.update(caption=CONTACT_CAPTION, caption_url=url)
    return record
