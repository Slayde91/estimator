"""Recover Firefly product names from the assessed protection for each variant."""

import re


_BATT_REPORT = "fas190235"
_COREHOLE_REPORT = "fas190236"
_REPORT = re.compile(r"\b(fas19023[56])\b", re.I)
_PROTECTION_FIELDS = {
    "collar", "installation details", "joint treatment", "local protection",
    "protection", "seal depth / fillet size", "service wrap",
}
_DAMPER_PRODUCTS = {
    # These products form the fire protection at the opening. Pipe, cable and
    # conduit brand names in the same service column are not system products.
    "LVH44": "Lorient LVH44", "LVH44C": "Lorient LVH44C",
    "IFD44": "Kilargo IFD44", "IFD44-LL": "Kilargo IFD44-LL",
    "IFDO-LL": "Kilargo IFDO-LL", "LVV": "Lorient LVV",
}

_PENOWRAP = r"pen(?:owrap|orwrap|worap)"
_PRODUCT = re.compile(
    r"(?P<collar>(?:modified\s+)?(?:FRF|FCR|FRP)[\s‐‑–—-]*\d+)\b"
    r"|(?P<reversed_collar>\d+)\s*mm\s+FRF\s+fire collar"
    r"|(?P<clt_gasket>CLT\s+Penowrap\s+Gasket)"
    r"|(?P<gasket>Penowrap\s+Gasket)"
    r"|(?P<wrap>" + _PENOWRAP + r")"
    r"|(?:FIREFLY\s*)(?:"
    r"(?P<hp>(?:Mastic\s*)?HP)"
    r"|(?P<brush>(?:Mastic\s*)?(?:BG|Brush[\s-]+Grade))"
    r"|(?P<mastic>Mastic)|(?P<batt>Batt)|(?P<strap>Strap)|(?P<span>Span)"
    r"|(?P<mortar>Mortar)|(?P<tape>foil\s+tape))\b",
    re.I,
)
_PRODUCT_NAMES = {
    "clt_gasket": "FIREFLY CLT Penowrap Gasket",
    "gasket": "FIREFLY Penowrap Gasket",
    "wrap": "FIREFLY Penowrap",
    "hp": "FIREFLYMastic HP",
    "brush": "FIREFLYMastic BG",
    "mastic": "FIREFLYMastic",
    "batt": "FIREFLYBatt",
    "strap": "FIREFLYStrap",
    "span": "FIREFLYSpan",
    "mortar": "FIREFLYMortar",
    "tape": "FIREFLY foil tape",
}


def _product_name(match):
    if match.lastgroup == "reversed_collar":
        return f"FIREFLY FRF-{match['reversed_collar']} Fire Collar"
    if match.lastgroup == "collar":
        modified, model, size = re.fullmatch(
            r"(modified\s+)?(FRF|FCR|FRP)[\s‐‑–—-]*(\d+)", match[0], re.I
        ).groups()
        if model.upper() == "FRP":
            return f"FRP{size} Fire Collar"
        return f"FIREFLY {'modified ' if modified else ''}{model.upper()}-{size} Fire Collar"
    return _PRODUCT_NAMES[match.lastgroup]


def _protection_text(fields):
    text = "\n".join(str(field.get("value") or "") for field in fields
                     if str(field.get("label") or "").casefold() in _PROTECTION_FIELDS)
    # The shared NeXTimber row describes both bare timber and lined variants.
    barrier = " ".join(str(field.get("value") or "") for field in fields
                       if field.get("label") == "Barrier Construction")
    if (re.search(r"\bnextimber\b", barrier, re.I)
            and re.search(r"\b(lined|encapsulated)\b", barrier, re.I)
            and re.search(r"gasket is not required|for bare walls only", text, re.I)):
        lines = []
        for line in text.splitlines():
            if "gasket" in line.casefold():
                if not re.search(r"\bFRF[\s-]*\d+", line, re.I):
                    continue  # The glue and screws in this step attach the optional gasket.
                line = re.sub(r"(?:CLT\s+)?Penowrap\s+Gasket", "", line, flags=re.I)
            lines.append(line)
        text = "\n".join(lines)
    return text


def firefly_system_products(fields, record):
    """Return the products documented for this service, including its batt when applicable."""
    source = _REPORT.search(str(record.get("source_label") or ""))
    if not source:
        source = next((match for entry in record.get("sources") or []
                       if (match := _REPORT.fullmatch(str(entry.get("document_id") or "")))), None)
    if not source:
        return ""
    report = source[1].lower()
    products = ["FIREFLYBatt"] if report == _BATT_REPORT else []
    text = _protection_text(fields)
    for match in _PRODUCT.finditer(text):
        product = _product_name(match)
        if product not in products:
            products.append(product)
    service = " ".join(str(field.get("value") or "") for field in fields
                       if field.get("label") in {"Service", "Services", "Service Size / Configuration"})
    if re.search(r"\b(damper|grille)\b", service, re.I):
        models = re.findall(r"\b(LVH44C?|IFD44(?:-LL)?|IFDO-LL|LVV)\b", service, re.I)
        if models:
            products.append(" or ".join(dict.fromkeys(_DAMPER_PRODUCTS[model.upper()] for model in models)))
    # H270A's protection cell continues on the following sheet of FAS190236
    # RIR1.25A (309–310). The extracted entry ends before the sealant and collar.
    ids = {str(record.get("source_code") or "").strip().upper()}
    ids.update(str(field.get("value") or "").strip().upper() for field in fields
               if field.get("label") in {"ID", "CLASSIFIRE System ID"})
    if report == _COREHOLE_REPORT and "H270A" in ids:
        for product in ("FIREFLYMastic HP", "FIREFLY FRF-150 Fire Collar"):
            if product not in products:
                products.append(product)
    # Subsequent fixing steps shorten the name of the modified FRF-100 collar.
    if "FIREFLY modified FRF-100 Fire Collar" in products and "FIREFLY FRF-100 Fire Collar" in products:
        products.remove("FIREFLY FRF-100 Fire Collar")
    return ", ".join(products)
