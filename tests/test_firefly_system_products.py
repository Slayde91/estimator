import unittest

from estimator.firefly_system_products import firefly_system_products


def products(instructions, source="FAS190236 RIR1.25A", code="", **details):
    fields = [{"label": "Installation Details", "value": instructions}]
    fields.extend({"label": key, "value": value} for key, value in details.items())
    return firefly_system_products(fields, {"source_label": source, "source_code": code})


class FireflyProductsTests(unittest.TestCase):
    def test_batt_and_protection_survive_a_split_installation_cell(self):
        result = products("The linked report preserves the source profiles and installation details.",
                          source="FAS190235 RIR1.29G", **{
                              "Service Wrap": "Pack using FIREFLY Penowrap or FIREFLYBatt. "
                                              "Coat the edge with FIREFLYMastic BG.",
                              "Local Protection": "FIREFLYMastic to full depth of FIREFLYBatt.",
                          })
        self.assertEqual(result, "FIREFLYBatt, FIREFLY Penowrap, FIREFLYMastic BG, FIREFLYMastic")

    def test_corehole_product_continuation_is_specific_to_its_report_and_code(self):
        self.assertEqual(products("Max. annular gap of 5 mm.", code="H270A"),
                         "FIREFLYMastic HP, FIREFLY FRF-150 Fire Collar")
        self.assertEqual(products("Max. annular gap of 5 mm.", ID="H270A"),
                         "FIREFLYMastic HP, FIREFLY FRF-150 Fire Collar")
        self.assertEqual(products("Max. annular gap of 5 mm.", code="H270B"), "")
        self.assertEqual(products("Install FIREFLY HP.", source="FAS190234", code="H270A"), "")

    def test_bare_and_lined_nextimber_products_differ(self):
        instructions = ("1. Install a FIREFLY Penowrap Gasket using FIREFLYMastic.\n"
                        "2. Install FIREFLY FRF-100 through the FIREFLY Penowrap Gasket. "
                        "For plasterboard lined floors, Penowrap Gasket is not required.")
        self.assertEqual(products(instructions, **{"Barrier Construction": "Bare NeXTimber floor"}),
                         "FIREFLY Penowrap Gasket, FIREFLYMastic, FIREFLY FRF-100 Fire Collar")
        self.assertEqual(products(instructions, **{"Barrier Construction": "NeXTimber floor lined with plasterboard"}),
                         "FIREFLY FRF-100 Fire Collar")

    def test_collars_keep_the_assessed_model_and_distinguish_sealants(self):
        result = products("Apply FIREFLYMasticHP. Install the FIREFLY modified FRF 100 fire collar. "
                          "Secure the FRF 100 collar. Attach the FIREFLY foil tape.")
        self.assertEqual(result, "FIREFLYMastic HP, FIREFLY modified FRF-100 Fire Collar, FIREFLY foil tape")
        self.assertEqual(products("Install the 50 mm FRF fire collar."), "FIREFLY FRF-50 Fire Collar")
        self.assertEqual(products("Fit the FRP40 fire collar."), "FRP40 Fire Collar")

    def test_plies_and_gaskets_are_separate_products(self):
        result = products("Use FIREFLY120 mm ID CLT Penowrap Gasket, FIREFLYMastic Brush Grade, "
                          "FIREFLY HP and two layers of FIREFLY12 mm Penowrap.")
        self.assertEqual(result, "FIREFLY CLT Penowrap Gasket, FIREFLYMastic BG, FIREFLYMastic HP, FIREFLY Penowrap")

    def test_recognizes_service_damper_as_a_system_product(self):
        result = products("Friction fit with FIREFLYMastic.", **{
            "Service": "Lorient LVH44 or Kilargo IFD44 intumescent fire damper",
        })
        self.assertEqual(result, "FIREFLYMastic, Lorient LVH44 or Kilargo IFD44")
