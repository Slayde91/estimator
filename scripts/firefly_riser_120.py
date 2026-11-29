"""Host-specific FIREFLY riser details from FAS190234 RIR1.14, pp. 33–40.

The schedules list four horizontal hosts. The illustrated base anchorage is
into concrete. The two-, three- and one-sided enclosures also need anchors
into the surrounding walls. Preserve the assessed host and identify the
specific unresolved fixing instead of prescribing a masonry screw into board.
"""


_HORIZONTAL = {"Concrete floor", "Masonry floor", "AAC floor", "Fire-rated plasterboard ceiling"}
_WALLS = (
    ("concrete", "Concrete wall", "Concrete wall.", "solid"),
    ("masonry", "Masonry wall", "Masonry wall.", "solid"),
    ("aac-panel", "75 mm AAC wall", "75 mm AAC panel wall.", "aac"),
    ("solid-masonry", "Solid masonry wall (100 mm min.)", "Solid masonry wall at least 100 mm thick.", "solid"),
    ("concrete-block", "Concrete block wall (100 mm min.)", "Concrete block wall at least 100 mm thick.", "solid"),
    ("aac-block", "AAC block wall (100 mm min.)", "AAC block wall at least 100 mm thick.", "aac"),
    ("hollow-block", "Hollow block wall (116 mm min.)", "Hollow block wall at least 116 mm thick.", "hollow"),
    ("steel-110", "Steel-stud plasterboard wall (110 mm min.)",
     "Steel-stud wall at least 110 mm thick, with studs at maximum 525 mm centres and at least two layers "
     "of 13 mm fire-grade plasterboard.", "framed"),
    ("timber-116", "Timber-framed plasterboard wall (116 mm min.)",
     "Single- or double-stud timber frame at least 116 mm overall, with at least 26 mm of "
     "fire-grade plasterboard on each face.", "framed"),
    ("steel-116", "Steel-framed plasterboard wall (116 mm min.)",
     "Single- or double-stud steel frame at least 116 mm overall, with at least 26 mm of "
     "fire-grade plasterboard on each face.", "framed"),
    ("batt-timber-90", "FIREFLYBatt-faced non-loadbearing timber frame",
     "Non-loadbearing timber frame at least 90 mm deep, with one FIREFLYBatt layer on each face.", "batt"),
)


def reviewed_120_cases(code, horizontal, fields):
    if code not in {"V30", "V31", "V32", "V33"} or horizontal not in _HORIZONTAL:
        raise ValueError(f"Unrecognised 120-minute riser selection: {code}, {horizontal}")
    if fields.get("ID", "").upper() != code:
        raise ValueError("Riser source ID does not match the proposed detail")
    wall_count = int(code[1:]) - 30
    walls = _WALLS if wall_count else [("", "", "", "")]
    for wall_key, wall, wall_detail, fixing in walls:
        barrier = f"{horizontal}, minimum FRL 120/120/120."
        if wall_count:
            minimum = ("Minimum wall FRL -/120/120." if fixing == "batt" else
                       "Minimum wall FRL 120/120/120 for a loadbearing wall or -/120/120 for a non-loadbearing wall.")
            barrier += (f" {wall_count} supporting {'wall' if wall_count == 1 else 'walls'}. {wall_detail} "
                        f"{minimum} Confirm the rating in a NATA-accredited laboratory report")
            barrier += (" or by structural fire design under AS 3600 Section 5." if fixing == "solid" else ".")
        barrier += " The riser supports its own weight only."

        steps = ["Set 75 × 75 × 0.55 mm BMT steel base angles, maximum 1500 mm long, "
                 "50 mm back from each edge of the floor opening."]
        if horizontal == "Concrete floor":
            steps.append("Fix the base angles to the top of the concrete slab with 10g × 32 mm masonry screws "
                         "at 300 mm centres.")
        elif horizontal == "Fire-rated plasterboard ceiling":
            steps.append("Fix the base angles to the supporting concrete floor slab with 10g × 32 mm masonry "
                         "screws at 300 mm centres. Obtain an assessed head fixing for the plasterboard "
                         "ceiling before fixing the head angles to it.")
        else:
            steps.append(f"Obtain an assessed base fixing for the {horizontal.lower()} before securing the "
                         "base angles. The 10g × 32 mm masonry screw at 300 mm centres applies to a concrete slab.")
        steps.append("Fit 75 × 50 × 0.55 mm BMT head angles. Where the riser abuts an upper concrete slab, "
                     "fix to the underside with 10g × 32 mm masonry screws at 300 mm centres.")
        if wall_count:
            sides = {1: "the supporting wall", 2: "both supporting walls", 3: "all three supporting walls"}[wall_count]
            steps.append(f"Position 75 × 75 × 0.55 mm BMT steel angles vertically along {sides}.")
            if fixing == "solid":
                steps.append("Fix the vertical angles to the supporting walls with 10g × 32 mm masonry screws "
                             "at 300 mm centres.")
            else:
                steps.append(f"Obtain a fixing detail assessed for the {wall.split(' (')[0].lower()} before "
                             "securing the vertical angles. The masonry fixing is 10g × 32 mm at 300 mm centres.")
        steps.extend([
            "Brush FIREFLYMastic BG onto the base of the bottom angles and the slab beneath the batts. "
            "Fit the inner layer of 50 mm FIREFLYBatt between the base angles and the opening.",
            "Coat the faces and edges of the inner batts with FIREFLYMastic BG. Reinforce the vertical edges "
            "between the batt layers with 75 × 75 × 0.55 mm BMT steel angles.",
            "Fit horizontal steel support angles every 1200 mm in height. Join the vertical and horizontal "
            "angles with 8g × 12 mm button-head metal screws.",
            "Fit the outer layer of 50 mm FIREFLYBatt. Stagger the joints between touching batt layers by "
            "at least 200 mm.",
            "Screw the batts to the frame along all edges with 12g self-drilling 4.2 × 75 mm bugle-head screws "
            "and M6 × 25 × 1.5 mm penny washers.",
            "Fix the batt layers together with 90 mm FIREFLY pigtail screws at 600 mm centres, 35 mm "
            "from the edges.",
            "Run a thin bead of FIREFLYMastic between the batts and the top and base angles. Fill all "
            "intermediate batt joints and gaps, including gaps between the riser batts and walls, "
            "50 mm deep with FIREFLYMastic.",
        ])
        yield horizontal, wall_key, wall, barrier, "\n".join(f"{i}. {s}" for i, s in enumerate(steps, 1))
