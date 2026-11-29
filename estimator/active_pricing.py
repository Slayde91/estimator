"""Maintain the current pricing library without rewriting frozen estimates."""

from copy import deepcopy
from functools import lru_cache
import json

from .catalog import ROOT, baseline, catalog_signature, product_service_name, validate_configuration
from .penetration_calculator import firestopping_group_keys


_RATE_PRICE_FIELDS = {"price", "supplier_price", "markup", "round_sell_price"}
DEFAULT_PRICING_WORKBOOK = ROOT / "data" / "default-pricing.xlsx"


@lru_cache(maxsize=1)
def retired_pricing_template_prices():
    """Visible prices keyed by the 128 unassigned IDs of the former template."""
    return json.loads((ROOT / "data" / "pricing-template-retired-prices.json").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def _workbook_defaults():
    from .pricing_workbook import import_pricing_workbook

    # The workbook's hidden row identities were created against the original
    # estimator catalog. Its visible cells supply the new prices and choices.
    imported = import_pricing_workbook(
        DEFAULT_PRICING_WORKBOOK.read_bytes(), "pricing.xlsx",
        {"catalog": baseline()}, active_library=True,
    )
    return imported["configuration"]


def default_pricing_configuration():
    """Return an independent draft of the bundled Pricing Library."""
    return deepcopy(_workbook_defaults())


def active_configuration(value, *, legacy=False):
    """Return current pricing with retired uses removed and linked prices reconciled.

    Unsigned shared edits use the current workbook. Old settings can explicitly
    request their historical base when first materialised from storage.
    """
    retired_prices = retired_pricing_template_prices()
    if isinstance(value, dict) and "catalog" not in value and "catalog_signature" not in value and not legacy:
        if value.keys() <= {"inventory", "rates"} and all(part == {} for part in value.values()):
            return default_pricing_configuration()
        catalog = _workbook_defaults()["catalog"]
        # Old clients may send overrides without their original catalog. Keep
        # those products available for validation and group inference below.
        overrides = value.get("inventory")
        if isinstance(overrides, dict) and (retired := retired_prices.keys() & overrides.keys()):
            missing = retired.difference(product["id"] for product in catalog["inventory"])
            if missing:
                restored = [product for product in baseline()["inventory"] if product["id"] in missing]
                for product in restored:
                    supplier, markup, sell = retired_prices[product["id"]]
                    product.update(supplier_price=supplier, markup=markup, sales_price=sell, calculated_sell_price=sell)
                catalog = {**catalog, "inventory": [*catalog["inventory"], *restored]}
        value = {**value, "catalog": catalog}
    config = validate_configuration(value)
    catalog = config.get("catalog") or baseline()
    uses = {}
    for group, rates in catalog["rate_groups"].items():
        for rate in rates:
            if rate.get("inventory_id") is not None:
                uses.setdefault(rate["inventory_id"], []).append((group, rate))

    products, removed_products, removed_rates = [], set(), set()
    for product in catalog["inventory"]:
        key = product["id"]
        linked = uses.get(key, [])
        current = {**product, **config["inventory"].get(key, {})}
        if key in retired_prices and not linked and not firestopping_group_keys(current):
            removed_products.add(key)
            continue
        label = product_service_name(current, linked).strip().casefold()
        groups = {group for group, _ in linked}
        # The original scissor lifts, EWPs and Athena have no estimator group;
        # match the equipment family too, rather than deleting unrelated rentals.
        equipment = (current["name"] + " " + label).casefold()
        hire = "access_hire" in groups or any(
            family in equipment for family in ("scissor", "athena", "ewp", "boom lift", "access platform")
        )
        labour = "labour_rates" in groups
        if (hire and label.endswith("daily hire")) or (labour and label.endswith("(sheeting)")):
            removed_products.add(key)
        else:
            products.append(product)
    catalog["inventory"] = products
    product_prices = {product["id"]: product["sales_price"] for product in products}
    linked_prices_changed = False
    for group, rates in catalog["rate_groups"].items():
        kept = []
        for rate in rates:
            key = rate["id"]
            owner = rate.get("inventory_id")
            patch = config["rates"].get(key, {})
            current = {**rate, **patch}
            label = product_service_name(records=[current]).strip().casefold()
            if (owner in removed_products
                or (group == "access_hire" and label.endswith("daily hire"))
                or (group == "labour_rates" and label.endswith("(sheeting)"))):
                removed_rates.add(key)
                continue
            if owner is not None:
                # Use the base product price here. The calculator applies
                # product-level price edits to inventory-priced uses later.
                price = product_prices[owner]
                if (rate["price"] != price or rate.get("price_mode", "inventory") != "inventory"
                    or {"supplier_price", "markup"} & rate.keys()):
                    rate.update(price=price, price_mode="inventory")
                    rate.pop("supplier_price", None)
                    rate.pop("markup", None)
                    linked_prices_changed = True
                if _RATE_PRICE_FIELDS & patch.keys():
                    retained = {field: value for field, value in patch.items() if field not in _RATE_PRICE_FIELDS}
                    if retained:
                        config["rates"][key] = retained
                    else:
                        del config["rates"][key]
            kept.append(rate)
        catalog["rate_groups"][group] = kept
    if removed_products or removed_rates or linked_prices_changed:
        config["catalog"] = catalog
        for key in removed_products:
            config["inventory"].pop(key, None)
        for key in removed_rates:
            config["rates"].pop(key, None)
        if "catalog_signature" in config:
            config["catalog_signature"] = catalog_signature(catalog)
    return config
