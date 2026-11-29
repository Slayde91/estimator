"""Installation evidence for reviewed Trafalgar selector entries with incomplete instructions."""

from .firefly_reference_review import fingerprint
from .trafalgar_maxilite_aac import aac_alternative_key, aac_effective_fields, aac_installation_steps
from .trafalgar_maxilite_common import BOARD_REPORT, BOARD_REPORT_URL, narrowed_opening_field
from .trafalgar_maxilite_floors import floor_installation_steps
from .trafalgar_maxilite_walls import sprinkler_wall_alternative_key, sprinkler_wall_construction, wall_installation_steps


# These fingerprints bind each review to the exact displayed source fields, including tables,
# figure identities and report links. The public catalogue may relabel the ID field.
_REVIEWED = {
    '4213': '1077e25b99b8ecc2c336855f051fa02ff3c3b00ec12b095ae36bb96a1c6de6b2',
    '4214': 'f0aa58cf22721c491b5aabdb50e1e718b696a413ce11d4142a383b62d503c460',
    '4215': '7f426f69bc7e1eba465d229a22367249bb3d5bac1e9e1851f1082b4bff766485',
    '4216': '364fcb4c1a0fa6fcb4203d6708739a2a8378affe8789b6c4fed57f8f5fd7a750',
    '4217': 'cdd41784603432bc38ca66e32e3a3633d9489b9e8c9398f3790102edb8325584',
    '4218': 'ff27c523a08892c78c506bc747c45c248e93aeb284a9a5f0074244adbdedf567',
    '4219': 'ef96156c2aec212d9c11ee790d5cb9e785ef6c61febaad1639a7b6d3c41fe74b',
    '4220': '58f68c1cf68bc477d0064061aea1fd6337c6e349daa26cbd7119596ffde8f764',
    '4221': '1191ba6b1576cf29cbd124d39e48db71747e6142969803a5cee3ab05ae78c9ea',
    '4222': 'e4b3a47e12d9f40f6574df60bfe803206caa9400c75c17915addd1a0ee3f794a',
    '4223': 'e3f31ca80d0d6dc72f3a0b5813418f91708bdc389b20263cf9265d93e65f08ee',
    '4224': '7077376b18b47eb514bc8704d87efd3d662c3d484f791a446c28dbb7eba95ca9',
    '4225': '62bdf8fc6a99202513a62e2549c56dfe472273c0772335f2e6e7b6b62c979792',
    '4226': '8c80b4c43ff5ea33d764aa6f10dd07b80dff4051ce1382f7b68d69336e817153',
    '4227': '33ee192720b46d475e02fa43734c4843f002efbde91398e7be7fd34085f9fdf9',
    '4228': 'dbd9c015d3dd5270527a0e56d00ade978a9ddaa695adc19dcc3a4f5c516fc326',
    '4229': '1353113c2f0161a253760faee7b2b8b4428ea295d0d3a4a4301bcd9dcf25a750',
    '4230': 'a5df4001cd8543b52a22c53a0d171dfd9296ad96ab2b137dbbdd8ddb8cd36ba2',
    '4231': '70f084492cb8842eb2ecd08aa398c2943d8cda5ae640990077b5f5e156098171',
    '4232': '82f56b9293ce25d5d75e726b8ed1bcd1bf6e302810113e039481bc030be54771',
    '4233': '544a6961e45f8bfcfbd28df2e30ecb2e622a7f9b93859ff1ad07962e5e51f8da',
    '4234': '8eb2d05d852aa9449c18bafcb7d6a70d48c44c1e688ccd9a46fb95f6cb2a3882',
    '4235': '679ec37691dfff54b5392fbf0ed2507918dabc5875891540bb95ced61a0f8414',
    '4236': '31f7961c18b8d993062d351f74ce37e7e96072586f2853e74c4ff92ff0261442',
    '4237': '89be0ff01a14c3b6b3047b7c86608efde1bb9d9159ceeaa88b1ee9a1df99f61d',
    '4238': '88d90c08a1d660aea477687853beee54a0a8f210b170cce33976a8dec5b4886c',
    '4281': 'f583dc289983f44e3a6b889a6bbcf0df9c8292f083d8d861eeca7c84db275c3b',
    '4287': '1f017e972cd0288e1b77dd7d9724b4183cb0b0fb85bb3e659d0a33d635e1b61d',
    '4289': '61cb9482fefa83b1e5cf747b21b3f20c0ccac0d05dd8e31cb87bbfcfd025783d',
    '4296': '0d13de2608c7bb60a84351c89ff8d533d7c79b8abf0e29b0330d1cc4a52171de',
    '4302': 'a40ee960b099cc1f5c355ad5f7d4666e2bf4f5cbe8d7aa4c2ffa01a76c50b96e',
    '4304': '23dfcf8344e3a7598bded2229b805d136dac00a1bf1825e7ddd39835f6eff6fe',
    '4376': '431495071fe050d97669e4ff2684a10661836cf16a737bcfd22759c38d4af568',
    '4378': '86e97d1df739b8c025c0a2a811ca4d4c0a2708fadab382220fcc7e8d57a65073',
    '4384': '472e3e938883f932c19c90142022be008247edca34dab4d24ab0591052825da3',
    '4391': 'd3f27e386a6cbef4cd61595fe104c01d5a78fe11a7f206f1ad466967c75b8f52',
    '4393': '5f9d4096a9d54f3daeda55df9c1bd30cff29765d88224de196a12874ee0b6629',
    '4399': '5c61e7bc37cea78bdb816c47530cace9b3eabe63fac347150853eddcee3b4193',
    '4450': 'eb17726059ee9443b0d2f7540c98073f617cd0a4ef00f75279aaf2e2e68677f7',
    '4452': '32004542b1ff8bae055b1176388a84891df949421f536e5ec698b97bc627bdb1',
    '4458': 'ab2f94be064d5f257b6b66ab06e461241b73d9f33120cb6294628c6e79ecf109',
    '4668': 'c522c0b46607c18438f7845ab1579f010debe43cecd9a1e7af36b1e1c4334174',
    '4671': '00e5687e2b8d9a62e82a6170cc368dd1955037d5aba406f576e3b0498332c9e6',
    '4672': '1e0ef54f1fdba2c20324b04106229e522f11c378998643d3e25b95a0b9dbc13a',
    '4673': '012594cdaf12a3c73aadf20ca15f7fbe915320b5befc97671eb156e851c6a9b1',
    '4674': 'e0baae34cfb3b509774e2153de6958a4e729aeef74a35f99838aa377dea6acd7',
    '4675': '325ec2cd64915012dfd15d21bfad2b3c9bc5d8b125b2a78abd377a6d37a8a1f6',
    '4676': '16683ae476188e91ee13ae0eb47b71dd607fa077aba7a8bf8de6efb513d332f3',
    '4677': 'f9c010a621b01f574d155007f86a6bd56f9625001c39fa2b5fde255d5b7e0080',
    '4678': '9ddac94910d1450655375ee439490ee6f9fde78469102ef7cbc9f3e650630bff',
    '4680': 'ab5f701c854d840591fe17f6cd2bb9ea3c7a7c694c0c138a916cee7a125b21f1',
    '4681': '94dacdcc6451c594afb3e868c649c1af5b594b04fc6f7de379594fb018f1c9ed',
    '4682': 'f93423e84ec99b0d8cc9ef8ad889530110fef9b7d3af372a5f8e371c9cdad0f1',
    '4683': 'a5f5ffc75ad9e12e28ec70bf78509ce9a178119655779cd7cd6a54c58b9f8a1c',
    '4686': '6f33787a4a24b85a767df1b3f3c7bd57344d4c786daa1c0f76251337d27ebd23',
    '4687': 'e227808f773053b7d2a407d18963cb4fb99dee743246ec285ba43ae325f397d9',
    '4688': 'ba9c6f62043d585b99780837e7b29855a978ba7c7821dd0b48df04d75231eabd',
    '4689': '1f000b40db1643f587eef9f08fbd57a729555efd2ec860ed0e3c8c98d3569c03',
    '4690': '604cb94c43dfb38a90281faa20a0fae73d972e7723c70c97185a1cc7f08ddfa4',
    '4691': '40dc260fa067f4f9efe24f7cf22d723c32a0f7405b11c91f7a895458b17f05c5',
    '4692': 'c9a8a5453a175d0495cd4a70adad3c820cdb14554ac80181af6f533aaa588d75',
    '4693': '941597141e7be596300d750639f60e346009d99d571ae362507a00f1679a3e95',
    '4695': '402e55a6f8294912a1545c6bf401624b85e7a2b3fc01fe4fcb5a1ad84758fc81',
    '4696': '3d55fe646a0916c1271d7498abe6364ccccee310a214b862cf50026af0b30829',
    '4697': '197511c2a5fd941dc71d826f072c1e520050507dea2509d250ca56b200e241b2',
    '4742': 'befe8828a79a4ff95558fb7a6d90d30c4adf22f8270065e827735b72e1ac35c3',
    '4745': '9d4f461d1b4f34ae4cc6c98834e65f351808cf0aaa733f94c687d97a2d3f8ad5',
    '4746': 'a91060d62da465a5f5f0dfa833c4fd8e7f8413abe873ffec30d1c612d5ef5127',
    '4747': 'f00d832a519aeadd9a51dceca3cdeaf0e7713f09624c6dba9eb75da3af9bf1bc',
    '4748': '7e8181fe128cca9d64d704f48dd691420fcfcc92eba43e27814047aaa9774809',
    '4749': 'fa9b1bcec5f509478656573fcb9c05d7b3632749fc162c1bce718b18f63c863a',
    '4750': '370df69fb9ebdaeecc8731b838f445a7b40bf7f2d48eccaa37809a832cd8e854',
    '4751': 'eca4188ae95f7ef1d99a42333214a341c1797e16ccaa4194df2bc69345cbc75f',
    '4752': 'cab0a30488fa5c2647b8b3a3c6bcf9ca1b42d317b0517f792c43768f708157b1',
    '4754': '271a3be259ddec15311b4940f6eb62038aa64fe939c7bc7086b05c3fbd3a23f9',
    '4755': 'e6cb1e602c66548398464d1232f677b6f7e69fc10348043164780ef779bf4341',
    '4756': '2835a14107f6e5981c22065a9519c44287f3d7f865d7d03b5701bb93fa103a86',
    '4757': '36f884278a95be177ce9ac425342f52c104b5ef0c12aed71938e41d54b27e55d',
    '4760': '48f6b8eda826b2564a7f8de804dd396f99611cdeb3711c7fc8bdfcf3c7012838',
    '4761': '41c800526be1a3a77e7ec93d44189b55b1d86f1ea629a2a01e4338c196c3598a',
    '4762': '7ff9b46b6230ba72333abc056b8cd4b453097c4633303192b5452877cda6faaf',
    '4763': 'bcb9d266686d1155cb48ba69b634544f19005e4a487cb3004d381cfb65f22736',
    '4764': '62805a7e2285e29a11bf1b18f560f1183c303724359f078ae9ff565438c46cd9',
    '4765': 'c292bca022d5cccb2f47058fd48e201af9a907a462c2108194d22ce93a0456ee',
    '4766': '552db432bc30c5dc60f40b8d5195d51eb35f3cd25007f0e5f3caba68ccbd9ea5',
    '4767': 'd58e6471a891111dd110aabb3fe82c51af9cd5175a46e192da902c82d2681ef9',
    '4769': '5a92b4e9058baa8d6243d5c5aedde5de7bf447ba4fb8b5422d4c409f23f8c338',
    '4770': '180ce244cb5637844365465465829662865bda01ee04d8ec82d66863cb637938',
    '4771': 'eca26b8f9388ad9c3d9fcee7289f572f78423f9e94c1a75f153aa1793598ab7b',
    '4856': '27f6003957853896ba86bbc60f64b6dca1356f00da735aed0c8ed54416fb95d9',
    '4857': '8b39dea1c11ff530f5a0724adcf25c1ab758df3238fb0c34f40eb79274a3af47',
    '4858': 'b3a834367cc5697cf31b7f0b3b7e602d3cbf656487f77a06bc8bf55bffd4c5da',
    '4859': '90ef775c389cc17abb17417a4b9122d34bb7bd6437bd7d476c5fc0660bd3da09',
    '4860': '7a0698a2b84e73023a2916354caf3313e42bc26a21d73e652cd44ed59ad94398',
    '4861': '6990d21c6bde821d934ebfc11e09ee75f725fffd4dffb93b95bfeb6acf1a4a27',
    '4862': '04711933ed2293ce1b8ffccf628f203ea58f84d9ef2c81f0e7022b91ddb21e94',
    '4863': '43e77fe5eb04f1e7769efe54a0b8d593aab6034bd8b7cf79e170cd66908ffeaa',
    '4864': '8a6414fd89ec25fb91788e4aab694c790a1822471fe577eda9905f434118d646',
    '4865': '5ab38ac41542c258f819246131a715f3d8d373f3b6f404ee712ea491b1cfcff3',
    '4866': 'd08e5d3030a6a2c542fdaba3a892bb73ebe62796c3e33727868006780137feb3',
    '4867': 'e62784924a2c6cb8aef5fa95156818a06a91226faff39b4e830660e07155bdf6',
    '4868': '4741f396648783b2f26ddca6984e4f1218f9256cd7033d44d5520a2c7f4d6ab0',
    '4869': '5dca64ff3a297d16ae7ed515d06528dad68ddc784c17f36bf862976ba821742b',
    '4870': '868b3faaa8148656842feeb83ab566087c0f0a63a454a60e31f39ee56fb21d55',
    '4871': 'ba08d9de2fd7e29f9c20b2f748fbddbdc20bc32115fe8dbb562cfe65b0d783ff',
    '4872': '9332005832ecef2cecc9460395f38310b19b788fe31779109073240b3e8dba73',
    '4873': '9b5c0d564c6721c0c7c7f7ddfad8a00f01bc6e9faf83a7d8f02f8f0c34de2ba0',
    '4874': 'e243478094e0f599852d1e54f049592e61bbd6e7845bd446b19d71147534fb3a',
    '4875': '213d6b9297d098fbaf7ba738a4fff9c60162dd99a1153cbc8b36ee0d8cb01c87',
    '4876': '42266d0a5d4d7ce979c54aaddb0eacad34a071a83c00bb3ada7d5bedb9932687',
    '4877': '14a57a71deeb9bda3ad0a289d0d8dd57885c733e46ccb0129b92a27bd5c688e7',
    '4878': 'd82a7b3b10ca34d6eec10f527d7328c5ea4c3318fdf711a7eb9e5095e60e0c16',
    '4879': 'c475cd0166a2a2c68918a8b4d1e9903cbdaa60b85ceebb60dfe7745d74d22740',
    '4880': '3c8f7de813ade064298bdfeb5507bb2920256639733e67f76e5d8046823304cb',
    '4881': '8940fe17022af32d957a1fa684b3c6759ee1a3ace0ebb04ad3b19dec13c2e4cc',
    '5612': '15cf77480c1c3a9107fdf07fd1d1672f45152747044dc247c178ff2f237b6e3d',
    '6057': '0b2cd4bd8a30b64eee3c4c0fb87fc3c205543527651c3b32a84dde847a77f639',
    '6894': '435fb926eb1df47888546c77fa8755b1a9df67ece488fb3e4d21addf5c0d1635',
    '6897': '9bf5d845389504122a81eb8d0fec6b1002c86250422fab48ace05338b0583f77',
    '7144': 'f99cde1a01e9a519e7080742e45cad63d7dc8b41409d50c9013630323042d187',
    '7934': '3d2d8ad824f01313a6d1277fb7dfc73f2edc4a7250a96e34fca46e099a60a77f',
    '7941': 'ff8d41293c8f6dcd74dac05a2470948aef284c21dad63ea963ae5f6dcf0b94fb',
}

_BOARD = 'CSIRO FCO 2586 Rev I'
_TRANSIT = 'BRANZ FC10266-01-5'
_MANUAL = 'Trafalgar FyreBOARD Maxilite Penetration Systems, March 2025'
# Manufacturer copies of the two assessments and the casing/board drawings:
# https://tfire.com.au/documents/FyreBOARD-Maxilite-Bulkheads-Penetrations-Test-Report
# https://tfire.com.au/documents/Superstopper-orange-box-Range-Test-Report
# https://docadmin.tfire.com.au/exfiles/TFire_Technical_Manual_Maxilite%20Penetration_190325.pdf
def _numbered(*steps):
    return '\n'.join(f'{index}. {step}' for index, step in enumerate(steps, 1))


_SINGLE_CASES = {
    '5612': ('FCO 3560; selector-linked steel pipe drawing; Trafalgar 3–4 Hour Penetration Systems p. 8',
        _numbered(
            'Hold installation until an FCO 3560 detail confirms this steel pipe size, seal depth and fillet.',
            'Check the proposed concrete or masonry wall and annular gap against the drawing’s minimum '
            '170 mm wall thickness and 5–10 mm clearance.',
            'Reconcile the drawing’s NB150 steel and 50 × 50 mm FyreFLEX fillets with the selector’s '
            'DN150 steel, 39 mm seal depth on each side and 15 × 15 mm fillets.')),
    '6057': ('FAS200424 R2.0 pp. 4–6, 23 and 33–34',
        _numbered(
            'Hold installation until the assessed flush or hob detail confirms the opening, mortar pad, '
            'service loading and wrap schedule.',
            'Compare the proposed dimensions with the FAS200424 R2.0 specimen on pp. 4–6, 23 and 33–34. '
            'It uses a 350 × 125 mm SuperSTOPPER in a 600 × 300 × 120 mm FyreSET pad in concrete.',
            'Check the correct service branch. The cable specimen has a 25 mm FyreFLEX casing-to-mortar '
            'fillet. The pipe and pair-coil specimen also has a 50 mm service fillet.')),
    '7144': ('FAS210023 R1.9 pp. 6, 20, 23 and 28',
        _numbered(
            'Hold installation at -/240/120 until the proposed floor seal has evidence of 240-minute integrity.',
            'Check the 1200 × 600 mm double-batt floor opening against FAS210023 R1.9 pp. 6, 20, 23 and 28. '
            'Its blank seal is rated -/180/180.',
            'Apply the report’s lowest-component rule to the listed coaxial cable specimen. Confirm the '
            'acceptable assembly rating, which is capped at -/180/120 for this combination.')),
    '7934': ('Trafalgar FyreFLEX and TWRAP for Electricians p. 13; 25SFR00003',
        _numbered(
            'Hold installation until the 25SFR00003 cable schedule confirms whether the two 20-cable TPS '
            'descriptions are alternatives or a combined load.',
            'Compare the proposed floor with the drawing on p. 13 of FyreFLEX and TWRAP for Electricians. '
            'Verify a 67 mm bore in at least 120 mm of concrete with annular clearance up to 10 mm.',
            'Check the matched detail for a 60 mm FyreFLEX seal from below, a 30 × 30 mm underside '
            'fillet and the wrap-free arrangement.')),
    '7941': ('Trafalgar IntRwall Penetrations manual pp. 5 and 15; 24SFR00065',
        _numbered(
            'Hold installation until a 24SFR00065 specimen or manufacturer detail covers the 25 mm PVC '
            'electrical conduit in 25 + 16 mm IntRwall.',
            'Confirm the tested collar, cable loading, opening and seal for that conduit. The inverted '
            '25 mm conduit collar in the IntRwall manual pp. 5 and 15 is shown around a PEX-A water pipe.')),
}


def _maxilite_installation(values):
    barrier = values.get('Barrier Construction')
    if barrier in ('Hebel 75mm', 'WALSC 75mm'):
        return _numbered(*aac_installation_steps(values))
    if values['Orientation'] == 'Vertical':
        return _numbered(*wall_installation_steps(values))
    return _numbered(*floor_installation_steps(values))


def _maxilite_reference_fields(fields, values):
    barrier = values.get('Barrier Construction')
    service = values['Service']
    wall = values['Orientation'] == 'Vertical'
    aac = barrier in ('Hebel 75mm', 'WALSC 75mm')
    seal = ('Fill the gap between the casing and the board through the full 60 mm depth with FyreFLEX. '
            f'Apply a separate 15 × 15 mm FyreFLEX fillet at the board-to-{"wall" if wall else "floor"} joint.')
    replacements = {'Seal Depth / Fillet Size': seal}
    if aac:
        replacements.update(aac_effective_fields(values))
        if service in _AAC_SERVICE_LABELS:
            replacements['Service'] = _AAC_SERVICE_LABELS[service]
    elif not wall and service == 'Cables - Fibre Optic':
        replacements['Service Size / Configuration'] = ('NBN-grade fibre-optic cable through the casing, or '
            'fibre-optic cables inside rigid or flexible uPVC conduit up to 32 mm and NB32. '
            'Verify any other exposed cable or bundle against its assessed loading.')
        replacements['Service Wrap'] = 'Extend 25 mm TWrap over the topside casing and flanges and along the service at least 300 mm from the panel.'
    elif service == 'Pipes - PVC Floor Waste, Pipes - PVC Stack':
        replacements.update({
            'Barrier Construction': sprinkler_wall_construction(barrier),
            'Service': 'cPVC sprinkler pipe',
            'Service Size / Configuration': 'cPVC fire sprinkler pipe up to NB50 and 60 mm outside diameter.',
            'Service Wrap': 'Cover the exposed casing and flanges on both faces with 25 mm TWrap. '
                            'Extend the wrap along the pipe at least 300 mm from each wall face.',
            'Seal Depth / Fillet Size': 'Fill the 5–10 mm casing gap through the full 60 mm board depth '
                'with FyreFLEX. Apply 15 × 15 mm FyreFLEX fillets around the opening and the outer board edge.',
        })
    elif service == 'Pipes - Stainless Steel':
        replacements.update({
            'Service': 'Insulated stainless-steel chilled-water pipe',
            'Service Size / Configuration': 'Stainless-steel chilled-water pipe up to 50 mm OD and NB50 '
                'with EPS or PE insulation and a topside rockwool transition.',
            'Service Wrap': 'Fit rockwool up to 20 mm thick, extending at least 250 mm above the casing. '
                'Cover the topside casing, flanges and pipe with 25 mm TWrap for at least 300 mm from the panel.',
        })
    elif service in ('Pipes - Steel', 'Pipes - Copper'):
        threshold = 'NB50' if service == 'Pipes - Steel' else 'NB40'
        replacements['Service Wrap'] = (f'450 mm from the top face through {threshold}. Above {threshold}, '
            'wrap each pipe for 600 mm from the foam. See Installation Details for casing coverage and size limits.')
    elif service == 'Pipes - Insulated' and values['Service Size / Configuration'].startswith('Copper'):
        replacements['Service Size / Configuration'] = ('Copper up to 50 mm OD and NB50, with continuous '
            'FR insulation under BRANZ Table 4 or PE insulation up to 20 mm thick under Table 19.')
        replacements['Service Wrap'] = ('Extend 25 mm TWrap over the topside casing and flanges and along the '
                                        'insulated copper pipe at least 300 mm from the panel.')

    reviewed = []
    for field in fields:
        label = field['label']
        if label == 'Maximum Opening Size' and (aac or service in (
                'Pipes - PVC Floor Waste, Pipes - PVC Stack', 'Pipes - Stainless Steel')):
            field = narrowed_opening_field(field, values['System Products'].split()[-1])
        if label == 'Report Number':
            field = {**field, 'value': f"{field['value']}\n{BOARD_REPORT}",
                     'report_links': [*field.get('report_links', []), {'label': BOARD_REPORT, 'url': BOARD_REPORT_URL}]}
        elif label in replacements:
            field = {**field, 'value': replacements[label], 'source_labels': [*field.get('source_labels', []), _TRANSIT, _BOARD]}
        reviewed.append(field)
    return reviewed


def reviewed_early_fields(record, fields):
    prefix = 'trafalgar-selector-'
    key = record.get('id', '')
    if not key.startswith(prefix):
        return fields
    selector = key[len(prefix):]
    expected = _REVIEWED.get(selector)
    if not expected or record.get('user_authored') or record.get('source_label') != 'Trafalgar selector · Service Penetrations':
        return fields
    evidence = [field for field in fields if field['label'] != 'ID']
    if fingerprint(evidence) != expected:
        return fields
    if selector in _SINGLE_CASES:
        source, text = _SINGLE_CASES[selector]
        sources = [source]
    else:
        values = {field['label']: field['value'] for field in fields}
        text = _maxilite_installation(values)
        fields = _maxilite_reference_fields(fields, values)
        sources = [_BOARD, _TRANSIT, _MANUAL]
    index = next(i for i, field in enumerate(fields) if field['label'] == 'Report Number')
    return [*fields[:index], {'label': 'Installation Details', 'value': text, 'source_labels': sources},
            *fields[index:]]


_AAC_SERVICE_LABELS = {
    'Cable Trays': 'Cable tray with D1 Group A power cables',
    'Mixed Service Penetration': 'Mixed services — bare copper pipe and RG6 coaxial cables',
    'Cables - Fibre Optic': 'NBN-grade fibre-optic cable',
    'Cables - Fire': 'Copper-core TPS cable bundles',
    'Cables - Power': 'D1 Group A power cables',
    'Cables - Data & Comms': 'D2 Group B communications cables',
}

_NARROWED_SERVICES = {
    'Pipes - PVC Floor Waste, Pipes - PVC Stack': ['CPVC pipe'],
    'Pipes - Stainless Steel': ['Lagged Steel Pipes'],
    'Cable Trays': ['Cable Trays', 'D1 Power Cables', 'Power Cables'],
    'Mixed Service Penetration': ['Mixed Services'],
    'Cables - Fire': ['TPS & Fire Alarm Cables'],
    'Cables - Fibre Optic': ['Fibre Optic'],
    'Cables - Power': ['D1 Power Cables', 'Power Cables'],
    'Cables - Data & Comms': ['D2 Comms Cables', 'Communications Cables'],
    'Pipes - Insulated': ['Lagged Copper Pipes'],
}


def project_narrowed_maxilite(data):
    """Publish the reviewed scope before captions, filters, editing and search consume it."""
    records = data['_technical_public_records']
    for selector in _REVIEWED:
        key = f'trafalgar-selector-{selector}'
        record = records.get(key)
        if not record or key in data['_manual_technical_sources']:
            continue
        fields = record['fields']
        original = {f['label']: f.get('value', '') for f in fields}
        if original.get('System Products') not in ('FyreBOARD Maxilite, SuperSTOPPER Maxi',
                                                   'FyreBOARD Maxilite, SuperSTOPPER Mini'):
            continue
        service = original.get('Service')
        aac = original.get('Barrier Construction') in ('Hebel 75mm', 'WALSC 75mm')
        if not aac and service not in ('Pipes - PVC Floor Waste, Pipes - PVC Stack', 'Pipes - Stainless Steel'):
            continue
        reviewed = reviewed_early_fields(record, fields)
        if reviewed is fields:
            continue
        values = {f['label']: f['value'] for f in reviewed}
        facets = dict(data['_technical_discovery'][key])
        alternative = None
        if aac:
            facets['frl'] = [values['FRL']]
            alternative = aac_alternative_key(original)
        elif service == 'Pipes - PVC Floor Waste, Pipes - PVC Stack':
            alternative = sprinkler_wall_alternative_key(original['Barrier Construction'])
        target = data['_technical_id_lookup'].get(data['_technical_public_ids'].get(alternative))
        if target and target != key:
            related = data['_technical_related_records']
            related[key] = list(dict.fromkeys([*related.get(key, []), target]))
        if service in _NARROWED_SERVICES:
            facets['services'] = list(_NARROWED_SERVICES[service])
        facets['report'] = list(dict.fromkeys([*facets.get('report', []), BOARD_REPORT]))
        public = {**record, 'fields': reviewed, 'filter_values': {**record['filter_values'], **facets}}
        for name in ('title', 'subtitle'):
            caption = record.get(name, '').replace(service, values['Service'])
            if aac:
                caption = caption.replace('-/90/90', values['FRL'])
            public[name] = caption
        records[key] = public
        data['_technical_discovery'][key] = facets
