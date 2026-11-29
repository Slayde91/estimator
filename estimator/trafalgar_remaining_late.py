"""Qualified installation evidence for Trafalgar selectors with unresolved conditions."""

from .firefly_reference_review import fingerprint


_CIRCULAR = (
    '2. Once the service detail is confirmed for AFS RW156C, centre the SuperSTOPPER Circular '
    'in its opening. Fit the standard flange on each face for a gap up to 5 mm. For a gap '
    'above 5 mm and up to 20 mm, fit the four-sided flanges with the specified backing rod or locking screws.\n'
    '3. Fill the annular space with FyreFLEX to at least 20 mm deep from each face. Trim and '
    'fit one foam end plug closely around the approved services at each end.'
)
_CIRCULAR_SOURCE = ('FC10266-01-5, Table 16, Figures 24–26 and 34. Trafalgar Dincel & AFS '
                    'Style Concrete Walls manual, p. 4.')
_STAINLESS = (
    '1. Identify the supporting wall and obtain the TPD56 installation detail for that wall before '
    'cutting the opening. Reconcile the selector’s 1100 mm first wrap with the 1000 mm layer '
    'in FAS210023 R1.9.\n'
    '2. If TPD56 is confirmed for this wall, check the pipe is 316 stainless steel, up to 300 mm, '
    'with a 4.4 mm wall. Keep the opening within 410 × 410 mm.\n'
    '3. Form a 30 × 30 mm FyreFLEX fillet at the pipe-to-batt junction. On each face, fit one '
    '25 mm TWrap layer extending 1000 mm and two additional 25 mm layers extending 300 mm, '
    'with a 50 mm overlap. Follow Figure 36 for the complete assembly.\n\n'
    'Source: FAS210023 R1.9, p. 16, TPD56, and FSV2163 Rev C.'
)
_FLOOR = (
    '1. Confirm the floor and required FRL before cutting. If -/240/120 is required, obtain a '
    'matching floor assembly rated for 240 minutes integrity. Use the steps below only if the '
    'TBD5 concrete/masonry floor and the service detail are accepted at their combined rating, '
    'at most -/180/120.\n'
    '2. For TBD5, keep the floor aperture within 1200 × 600 mm. Friction-fit two 60 mm '
    'FyreBATT layers in the assessed arrangement, back-to-back or with the assessed cavity. '
    'Seal the perimeter with FyreFLEX.\n'
)
_FLOOR_SERVICE = (
    '4. Add a 60 mm wide batt layer around the service on the top face. Apply FyrePEX HP up to '
    '60 mm deep and form a 60 × 60 mm topside fillet as shown in Figure 37.'
)
_FLOOR_SOURCE = (
    '\n\nRating basis: FAS210023 R1.9, p. 6, rates TBD5 at -/180/180. The service result '
    'is -/240/120. The lower integrity and insulation values govern the combination (p. 28).'
)
_CONDUIT = (
    '1. Check for three {kind} conduits, each 25 mm OD and {bore} mm ID. Obtain 22SFR00037 '
    'specimen {specimen} or Trafalgar drawing T00213 confirming cable loading, strap fit and '
    'sealant placement for the selected 13 mm single-layer plasterboard wall.\n'
    '2. Once the detail is confirmed, frame and size the batt opening to that detail within the '
    '1100 × 1100 mm substrate limit. Fit the two FyreBATT 50 layers centrally in the wall.\n'
    '3. Fit the intumescent strap and seal the conduit bundle to the batts using the placement, '
    'gap and depths in the confirmed detail.\n\n'
    'Source comparison only. FAS210123 R2.0, pp. 140–141 and 258–259, records Ryanfire 502 '
    'board, RyanStrap and Ryanfire Mastic in a 102 mm plasterboard test wall. The separate '
    'single-layer wall aperture limit comes from the FyreBATT 50 substrate assessment, p. 71.'
)
_PAIRCOIL = (
    '1. Check the {wall} assembly and the bundle. Identify the 10 mm copper line with 25 mm '
    'insulation, the 6.4 mm line with 23 mm insulation, the three 2.5 mm² TPS cables and the '
    'PVC conduit bore.\n'
    '2. Obtain a Trafalgar detail covering this exact three-cable bundle without wrap in the '
    'selected wall. Confirm the maximum opening, annular gap and HP-R seal depth before cutting.\n'
    '3. Once confirmed, fit the batt around the bundle to the approved gap. Apply the HP-R seal '
    'through the depth shown in the confirmed detail. Check the service count and seal depth '
    'before closing the penetration.\n\n'
    'Source comparison only. In FAS210123 R2.0, pp. 121 and 251, specimen 21SFR00020 C used '
    'five TPS cables and a conduit with a 17 mm bore. Specimen B used three pair coils and ServoWrap.'
)
_JOIST = (
    '1. Verify the 190 × 45 mm joist and its position at the head of the {wall} assembly. '
    'Obtain the corrected opening limit and confirmation of the adjoining construction for '
    '22SFR00006 specimen B before cutting.\n'
    '2. Once the three-sided detail is confirmed for this wall, fit the batt to the approved '
    'opening and closely around the joist. Keep the annular gap nominally zero and at most 1 mm.\n'
    '3. Fit ServoWrap for 300 mm on each side of the wall. Secure the three-sided wrap to the '
    'approved adjoining construction using the fixing detail in the confirmed drawing. Finish '
    'with a 30 × 30 mm FyreMASTIC A-R fillet outside the wrap at the batt.\n\n'
    'Source conflict. FAS210123 R2.0 gives 355 × 540 mm on p. 56 and 90 × 45 mm on p. 158. '
    'The specimen used a concrete lintel. See Trafalgar Structural Penetration Systems, p. 21, '
    'and Ryanfire drawing V64.11.'
)
_PURLIN = (
    '1. Fit one layer of FyreBATT 50 inside the opening and fix the second layer to the wall face with a 100 mm overlap.\n'
    '2. Coat the exposed cut edges with brush-grade FyreMASTIC A-R and seal the batt joints with FyreMASTIC A-R.\n'
    '3. Support the steel independently. Cut the batts for a tight fit around the steel with a gap no greater than 1 mm.\n'
    '4. Fit 300 mm of ServoWrap on each side, tight to the batts. Fill the recesses around the web and flanges '
    'with ServoWrap so the wrap fits the section.\n'
    '5. Secure the wrap with stainless steel cable ties starting 50 mm from the batt face and spaced at 100 mm centres.\n'
    '6. Apply a 30 × 30 mm FyreMASTIC A-R fillet around the wrap at each batt face.'
)
# FAS210123 R2.0, pp. 10–11 and Table 98: check the service and the supporting batt seal together.
# CLASSIFIRE uses the discrete batt opening as the wall opening cap. Keep the conditions of the
# source mounting visible wherever they differ from the specified one-in, one-face-fixed detail.
_PURLIN_OPENINGS = {
    9324: '1080 mm wide × 450 mm high. FAS200363 R2.4, section 5.3.7 and Table 8 cover a plasterboard wall '
          'at least 90 mm thick adjoining concrete, with batts face-fixed on both sides and 100 mm overlap. '
          'The one-in, one-face-fixed mounting requires separate assessment for this wall.',
    9325: '2350 mm wide × 1000 mm high. FAS200363 R2.4, Table 8 gives this limit for a wall at least 116 mm '
          'thick with both batts face-fixed. The one-in, one-face-fixed mounting requires separate assessment.',
    9326: '900 mm wide × 590 mm high.',
    9327: '2350 mm wide × 1100 mm high.',
    9328: '900 mm wide × 900 mm high. FAS200363 R2.4, Table 14 gives this limit for CLT with both batts '
          'face-fixed and 100 mm overlap. The one-in, one-face-fixed mounting requires separate assessment.',
    9329: '2500 mm wide × 1000 mm high. Use 100 mm overlap on 51 mm KOROK at -/60/60 and follow the panel-joint '
          'detail in FAS200363 R2.4, section 4.4.5 and Table 17.',
    9330: '2350 mm wide × 900 mm high. Use 100 mm overlap and the interlayer fixings for 78 mm KOROK at -/90/90 '
          'in FAS200363 R2.4, section 4.4.5 and Table 17.',
    9331: '900 mm wide × 900 mm high.',
    9332: '1000 mm wide × 1000 mm high. Frame the opening with metal channel. Friction-fit the batt on the '
          'fire-exposed side and face-fix the other batt on the unexposed side with 100 mm overlap '
          '(FAS200363 R2.4, section 9.4 and Trafalgar Structural Penetration Systems, p. 13).',
    9333: '1100 mm wide × 600 mm high. FAS200363 R2.4, Table 22 gives this limit for 150 mm K-Roc with both '
          'batts friction-fitted. The one-in, one-face-fixed mounting requires separate assessment.',
    9334: '990 mm wide × 587 mm high. FAS200363 R2.4, section 11.4 gives this limit for AFS Rediwall 156C with '
          'both batts friction-fitted. The one-in, one-face-fixed mounting requires separate assessment.',
    9335: '1000 mm wide × 400 mm high. Trafalgar’s selector lists the blank seal (26SFR00025) and the '
          '300/18 purlin (FAS210123) for 75 mm Hebel at -/120/120. The Hebel detail on page 14 of the '
          'Structural Penetration Systems manual specifies a 100 mm overlap. FAS210123 records the purlin '
          'test in 150 mm concrete. The available reports do not independently verify the complete purlin '
          'assembly in the 75 mm panel.',
}
_DETAILS = {
    8583: ('1. Identify the pipe material and size. For bare copper up to NB50, verify the '
           'Table 16 Circular casing arrangement in AFS RW156C. For bare stainless steel, '
           'obtain its assessed casing and wrap detail before installing.\n' + _CIRCULAR +
           '\n4. For the assessed bare copper branch, fit TWrap at least 300 mm out from each '
           'wall face. For stainless steel, use the protection specified in the separately '
           'confirmed detail.\n\nSource: ' + _CIRCULAR_SOURCE),
    8589: ('1. Obtain the approved casing size, tray dimensions and loading diagram for the '
           'combined power and communications tray in AFS RW156C before installation.\n' + _CIRCULAR +
           '\n4. Fit the infill and external wrap to the dimensions on the confirmed combined-tray '
           'drawing.\n\nSource comparison only. Table 16 gives separate tray arrangements. Each '
           'uses 300 mm of loose foil-free infill. Group A power has 600 mm external wrap and '
           'Group B communications has 400 mm. Source: ' + _CIRCULAR_SOURCE),
    8591: ('1. Record the sizes, quantities and grouping of all services in the AFS RW156C '
           'opening. Obtain the assessed mixed-service loading schedule identifying the Circular '
           'casing, permitted combinations and wrap for each service.\n' + _CIRCULAR +
           '\n4. Position each bundle and apply its specified wrap to the approved mixed-service '
           'loading schedule.\n\nSource: ' + _CIRCULAR_SOURCE),
    8685: (_FLOOR + '3. Match the aluminium tray load to TPD66, p. 23, including conductor '
           'sizes and bundle counts. Form the 480 × 60 mm service opening.\n' + _FLOOR_SERVICE +
           '\n5. Fit 25 mm TWrap extending 600 mm above the batt.' + _FLOOR_SOURCE),
    8686: (_FLOOR + '3. Check that the 4C+E aluminium cable is at most 16 mm² and within the '
           'conductor area tested in FRT220259 specimen A4. Form the 45 mm TPD59 bore (p. 21).\n' +
           _FLOOR_SERVICE + '\n5. Fit 25 mm TWrap extending 300 mm above the batt.' + _FLOOR_SOURCE),
    8687: (_FLOOR + '3. Check that the VSD cable is at most 13 mm OD and within the conductor '
           'area tested in FRT220259 specimen A2. Form the 35 mm TPD57 bore (p. 20).\n' +
           _FLOOR_SERVICE + '\n5. Fit 25 mm TWrap extending 300 mm above the batt.' + _FLOOR_SOURCE),
    8688: (_FLOOR + '3. Verify the five fibre-optic cables specified in TPD60 (p. 21) and '
           'form the 30 mm service bore.\n' + _FLOOR_SERVICE +
           '\n5. Leave the TPD60 service unwrapped.' + _FLOOR_SOURCE),
    8879: _CONDUIT.format(specimen='E', kind='rigid PVC', bore='20.7'),
    8880: _CONDUIT.format(specimen='F', kind='flexible PVC', bore='20.4'),
    8993: ('1. Measure the concrete-floor opening and brass pipe. Obtain the assessed drawing '
           'covering the listed 2690 × 1000 mm opening, DN100 pipe, topside-only wrap and '
           '-/120/120 rating before cutting the batts.\n'
           '2. Once that drawing is confirmed, fit its specified batt layers and seal the pipe '
           'junction. Secure the wrap on the specified face or faces using the thickness, '
           'length, overlap and fixings shown on that drawing.\n\n'
           'Source comparison only. PF20101 R2 specimen D achieved -/120/60. It used a 105 mm bore '
           'in a double-batt 800 × 800 mm floor opening. See FAS210123 R2.0, pp. 224–225.'),
    9032: ('1. Confirm the Hebel panel is 75 mm thick and obtain the assessed 75 mm wall detail '
           'with its rated blank opening, fixings and spacing before cutting.\n'
           '2. If the issued detail confirms the manual’s pattress arrangement for this wall, '
           'keep the opening within 1000 mm wide × 400 mm high. Fit one FyreBATT 50 layer in '
           'the opening.\n'
           '3. Face-mount the second layer with 100 mm overlap. Install the fixings to the '
           'issued 75 mm wall detail and seal all batt edges with FyreMASTIC A-R.\n\n'
           'The Trafalgar Structural Penetration Systems manual, p. 14, gives this batt arrangement '
           'without a Hebel panel thickness.'),
    **dict.fromkeys(range(8655, 8660), _STAINLESS),
    **dict.fromkeys(range(9120, 9132), _PAIRCOIL),
    **dict.fromkeys(range(9276, 9288), _JOIST),
    **dict.fromkeys(_PURLIN_OPENINGS, _PURLIN),
}


# Bind each note to the exact reviewed fields, including tables and report links.
_FIELD_HASHES = {
    'trafalgar-selector-8583': '628233147861775b7381215b4f640ca9824498d69c0401cf4e4c424b1be7c507',
    'trafalgar-selector-8589': '2eefc1149dea05dd9399b6b9cbf10a1f55146f6003834f24f49c1b6a4d53b47d',
    'trafalgar-selector-8591': '43033aed0b87a90338b702f28dd8c966358010eaba4bb65fcb5e5584952a6627',
    'trafalgar-selector-8655': 'ec1684f21b8076dadca031669a2774d7d979881a04ff1101d2bdfa109af5912e',
    'trafalgar-selector-8656': '1bb88df8a1f690cfda9b8cd8431622ad9677374ccd7af93fb9c77031fb1c3ef9',
    'trafalgar-selector-8657': '07b33cde17d2fd3d26de9e5554f6bd587929368d883a9a273d9c408e5dd9771f',
    'trafalgar-selector-8658': '2f1a06a43213279ce7f818b69e0592dad4cdab9d4b8604d8d7f3354ae0006266',
    'trafalgar-selector-8659': 'b9cbf3bdb315d05e54ea6c477744177e982fa29aff2f63565c77bf1f423e5109',
    'trafalgar-selector-8685': 'f1a1384c09485ff23c4c75b599cb7cf3b08dd2c51172c0c10e2228027ac36183',
    'trafalgar-selector-8686': 'd28dc1e12df2536a234392d6835b28b2d6f782d739dd53cce30031517a41bba3',
    'trafalgar-selector-8687': '361f1d2fbb1130ac2dfa94e60d3dacf21b78013b098248e91451b5fde23cf702',
    'trafalgar-selector-8688': 'a99de7411193295349abc0d1eba57846fa1bae73cf12a7e4a35f06b54b2cc332',
    'trafalgar-selector-8879': '3ecbaa15271541a9432f22a821d60c848cef18d3047f5d21445801646be9e19e',
    'trafalgar-selector-8880': 'b72457995996cff52908426b7506c7a50a8dfdfb41a6b800f388bf18020dda17',
    'trafalgar-selector-8993': 'f07a91e895fba7131ad4bbff49115067bf4b0e25a1fb7bec6ece07cda16727e3',
    'trafalgar-selector-9032': 'ec99217d6f8347aa9016cd49dc714a0c4b0869075067b131f2e6ed56a6286c2b',
    'trafalgar-selector-9120': '8f235354b5dc1cc65004b9defa2d1d9bcc3487ef8d8511169dc774ed7c6aaead',
    'trafalgar-selector-9121': '90dc3ffaf400984540d7e9373004a96ee2902b94fd11c0389d2c143217981d13',
    'trafalgar-selector-9122': '61b4f200584626e5adcca7ef5a145e327da427499f89e7045597987675ccedf7',
    'trafalgar-selector-9123': '1c84f3f8b0baabbd21ce2e97caf584d5c4e407e61b6548783acd50b63bf1f31a',
    'trafalgar-selector-9124': 'fd5007c6ea7db254c87e0cfa0d1466e59428713c15041ef1f256e57624d25f44',
    'trafalgar-selector-9125': '3d3e081531f2731f21ba584fcced026747ddf0be015e1b54074aebd08f3a60b8',
    'trafalgar-selector-9126': 'f4b95bd9da6987b8fdc6995e441115be1722c82615463c8787924cb31e8e9b90',
    'trafalgar-selector-9127': '77b932a72717d450e41f1973a122db62c2899dcd56c5a2b8a1b56a07cf7b732a',
    'trafalgar-selector-9128': '52231cd9e96e9ac99a1270cb922f2f462569437807d0ca730472941242978605',
    'trafalgar-selector-9129': 'f4649f905a3536bf5abbb5c3edc7d40a98b810623c031df04b3e3e0fdf7e6f0d',
    'trafalgar-selector-9130': '067befec8e432c30ea413ae11636a7c4250a15c31dbcc85aa68cdf1a4b70d401',
    'trafalgar-selector-9131': 'a5068af49fd4f923f83d17ba9b7c918073eb60f6c6e97276be0611b79b4f0804',
    'trafalgar-selector-9276': 'efdaeae80379a36f562af1a52af127246483d70a9e68bb67a6f9000bc6fa6407',
    'trafalgar-selector-9277': '83dc0dbc894a2a0e4369a402836febfa14df8d3a8a033c6144f31a28fa02306f',
    'trafalgar-selector-9278': '9670b3fbb1f1131d0b8914ad6534555df2df494f2bfa81d0ad798f68aeb0d798',
    'trafalgar-selector-9279': 'd82b6bd01ecc0e89d1e7fcce9953211a2c0e60d593c8422bf024f72a6e6c1a20',
    'trafalgar-selector-9280': 'c347bd5ee5b0fd3b2b60d3dc58e1439e5542d057013ca921390109d6b198a2d9',
    'trafalgar-selector-9281': 'fea15fcddf2051ccfd837befe0ad988606508ad2cc0c44cc084484d0e3f72a60',
    'trafalgar-selector-9282': 'd42802fcf705163335056c52f628c437b1a0b8d6093c395f908df16a71650498',
    'trafalgar-selector-9283': '2236cdad2d36a729458f780bb418542640d7384a532d354d9f9d24bff2cba5ec',
    'trafalgar-selector-9284': '56ec1a011d545f92883c1fc52842e378e5531e730a6558380a2ad5147fd4d925',
    'trafalgar-selector-9285': 'd857382fbb205e44766a55d45511b444b408ae904bf0a7ddf0e7b4f1c9a5454a',
    'trafalgar-selector-9286': '34d78f87d4cdda5cb577144b421fa1142a86f95d24c7046dd4a7a6ccc05e9348',
    'trafalgar-selector-9287': '6fe0672679e0da71d662591de8c6a0b879cd21598704fe9c0b36e4256511d335',
    'trafalgar-selector-9324': '608cf89d288d53fd50ecaca794873916fd803df17f4d8afe442d7d87da0383b7',
    'trafalgar-selector-9325': '092d703b8ef13101d182170711dbf054b89803f9dcc9874c37db4bff9d37630e',
    'trafalgar-selector-9326': 'bd7a68333cb2cfff8f168573c534a5d1dd89be1a732951124ed52431188b9519',
    'trafalgar-selector-9327': '9a5ab972f21364c045f510cc84b69c756b24e0c0ffdb2c3130e05db005ca7203',
    'trafalgar-selector-9328': 'e065bb92f998b4aafb8b006dd1cb36eb92ec9402af7b10188a50847369ddaaa7',
    'trafalgar-selector-9329': '6d500dcad93539dea102112711a3052ee85545d75bd3077db43acb3ded7f8d1a',
    'trafalgar-selector-9330': 'a66f55754476e1ceeeee4803032e5e192928c4db6e2d666612e757404b8c1b2e',
    'trafalgar-selector-9331': 'e3d220790fc56492457c85f7fa14da0d673417af7e481aaf605cfe0217691b7f',
    'trafalgar-selector-9332': '728001f4520583408a7b285f3477aaf64fb26caeab218b5cf5fa83ed573d100c',
    'trafalgar-selector-9333': 'c48b908083c9579bc8888fe6642b38c10f5c18b18acd8f549a34fcc1153315ae',
    'trafalgar-selector-9334': 'd0f86e05311a868b1eb388155bd351f6ab5bcfe2f7c10dc99b04525ef86146cb',
    'trafalgar-selector-9335': 'f5486ea19f415ae3cc545573acb0c9de4062a0e44ca07ab900f8bf06ca1fcb5c',
}

def reviewed_late_fields(record, fields):
    """Attach the reviewed note only while the displayed selector evidence matches."""
    key = record.get('id', '')
    expected = _FIELD_HASHES.get(key)
    if expected is None or record.get('user_authored') or fingerprint(fields) != expected:
        return fields
    selector = int(key.rsplit('-', 1)[1])
    value = _DETAILS[selector]
    if '{wall}' in value:
        wall = next(field['value'] for field in fields if field['label'] == 'Barrier Construction')
        value = value.format(wall=wall)
    steps, _, scope = value.partition('\n\n')
    reviewed = [{'label': 'Installation Details', 'value': steps}]
    if selector in _PURLIN_OPENINGS:
        reviewed[0]['source_labels'] = ['CLASSIFIRE supplied installation detail']
        fields = [{**field, 'value': _PURLIN_OPENINGS[selector],
                   'source_labels': ['CLASSIFIRE wall opening limit based on the discrete batt opening']}
                  if field['label'] == 'Maximum Opening Size' else field for field in fields]
    if scope:
        reviewed.append({'label': 'Assessment Scope', 'value': scope})
    position = next(index for index, field in enumerate(fields) if field['label'] == 'Report Number')
    return [*fields[:position], *reviewed, *fields[position:]]
