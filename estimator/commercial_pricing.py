"""Quote and invoice choices from the saved, effective Pricing Library."""
import math

from .catalog import ValidationError, currency_sell_price, effective_catalog, product_service_name


MAX_RESULTS = 30
QUOTE_PRICE_LIMIT = 1_000_000_000


def _choice(identity, name, price):
    # Never invent a zero for unavailable pricing or clamp a price that the
    # existing Quote validator cannot represent. Canonical zero is valid.
    if (not isinstance(name, str) or not name.strip() or name.strip().casefold() in {'n/a', 'n / a'}
            or isinstance(price, bool) or not isinstance(price, (int, float))
            or not math.isfinite(price) or abs(price) > QUOTE_PRICE_LIMIT):
        return None
    return {'id': identity, 'name': name, 'description': name, 'unit_price': price}


def _invoice_price(item, sell_price_key):
    supplier = item.get('supplier_price')
    if supplier is None:
        return item.get(sell_price_key)
    markup = item.get('markup') or 0
    sell = item.get(sell_price_key)
    if supplier == round(supplier, 2) and sell == currency_sell_price(supplier, markup):
        return sell
    return supplier * (1 + markup)


def search_pricing(configuration, search='', *, invoice=False):
    if not isinstance(search, str) or len(search) > 500:
        raise ValidationError('Search Pricing Library using up to 500 characters.')
    catalog = effective_catalog(configuration)
    inventory = {item['id']: item for item in catalog['inventory']}
    rates = [(group, rate) for group, rows in catalog['rate_groups'].items() for rate in rows]
    linked = {}
    for _, rate in rates:
        linked.setdefault(rate.get('inventory_id'), []).append(rate)
    choices, product_choices = [], {}

    def add(choice, record, uses=()):
        if choice is not None:
            searchable = [choice['name'], record.get('name', ''), record.get('sales_description', ''),
                          str(record.get('item_code', '')), record.get('manufacturer', '')]
            searchable.extend(value for rate in uses for value in (rate.get('name', ''), rate.get('display_name', '')))
            choices.append((choice, ' '.join(str(value) for value in searchable)))

    for identity, item in inventory.items():
        uses = linked.get(identity, [])
        price = _invoice_price(item, 'sales_price') if invoice else item.get('sales_price')
        choice = _choice('inventory:' + identity, product_service_name(item, uses), price)
        product_choices[identity] = choice
        add(choice, item, uses)
    for _, rate in rates:
        product = inventory.get(rate.get('inventory_id'))
        if invoice and product is not None:
            continue   # The inventory item already supplies the marked-up supplier price.
        price = _invoice_price(rate, 'price') if invoice else rate.get('price')
        choice = _choice('rate:' + rate['id'], product_service_name(product, [rate]), price)
        source = product_choices.get(rate.get('inventory_id'))
        # Keep a linked service/rate when its label or effective selling price
        # differs. Identical uses of the same canonical product are one choice.
        if choice is not None and source is not None and all(choice[key] == source[key] for key in ('name', 'unit_price')):
            continue
        add(choice, {**(product or {}), **rate}, [rate])
    needle = ' '.join(search.split()).casefold()
    matching = [choice for choice, text in choices if needle in ' '.join(text.split()).casefold()]
    matching.sort(key=lambda item: (not item['name'].casefold().startswith(needle), item['name'].casefold(), item['id']))
    return {'items': matching[:MAX_RESULTS]}
