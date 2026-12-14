"""Point rules, matching the chapter's Master Point System spreadsheet.

Pure functions only (no database), so the importer can check its totals
against the spreadsheet before anything is saved.
"""
import math

CATEGORIES = [
    ("meetings", "Meetings"),
    ("ritual", "Ritual"),
    ("work_party", "Work Party"),
    ("big_house", "Big House"),
    ("small_house", "Small House"),
    ("out_of_house", "Out of House"),
    ("wash_waiton", "Wash/Waiton"),
    ("risk", "Risk"),
    ("party_jobs", "Party Jobs"),
]
CATEGORY_KEYS = [key for key, _ in CATEGORIES]

TERMS = [
    ("A", "A Term"),
    ("B", "B Term"),
    ("C", "C Term"),
    ("D", "D Term (before housing)"),
    ("D_POST", "D Term (after housing)"),
]
# Points earned after housing selection count toward next year, not this one.
COUNTED_TERMS = ["A", "B", "C", "D"]

DEFAULT_SETTINGS = {
    "iqp_rate": 0.08,
    "class_factor": 1.0,
    "count_ab_positions": True,
    "count_cd_positions": False,
    "max_capacity": 39,
}


def round_half_up(value):
    """Round like the spreadsheet does, with halves going up. The tiny amount covers decimals like 2.4999999999."""
    return math.floor(value + 0.5 + 1e-9)


def class_points(brother, settings):
    """200 for juniors, or 100 for anyone else who rushed as a sophomore, times the class points setting."""
    if brother["school_year"] == "Junior":
        potential = 200
    elif brother["rush_class"] == "Sophomore":
        potential = 100
    else:
        potential = 0
    return round_half_up(potential * settings["class_factor"])


def iqp_points(brother, term_totals, settings):
    """A brother away on IQP earns a share of the previous term's points per week."""
    base = {
        "A": brother["prev_d_pre"] + brother["prev_d_post"],
        "B": term_totals["A"],
        "C": term_totals["B"],
        "D": term_totals["C"],
    }.get(brother["iqp_term"])
    if base is None:
        return 0
    return max(round_half_up(base * brother["iqp_weeks"] * settings["iqp_rate"]), 0)


def compute(brothers, entries, positions, settings):
    """Return the brothers with their point breakdown, ranked by total.

    entries maps (brother_id, term, category) to points.
    """
    chair = {}
    for position in positions:
        for half in ("ab", "cd"):
            holder = position[f"{half}_brother_id"]
            if holder is not None and settings[f"count_{half}_positions"]:
                chair[holder] = chair.get(holder, 0) + position[f"{half}_points"]

    results = []
    for brother in brothers:
        terms = {
            term: {key: entries.get((brother["id"], term, key), 0) for key in CATEGORY_KEYS}
            for term, _ in TERMS
        }
        term_totals = {term: sum(values.values()) for term, values in terms.items()}
        breakdown = {
            key: sum(terms[term][key] for term in COUNTED_TERMS) for key in CATEGORY_KEYS
        }
        breakdown.update(
            class_points=class_points(brother, settings),
            chair=chair.get(brother["id"], 0),
            iqp=iqp_points(brother, term_totals, settings),
            carryover=brother["prev_d_post"],
            fbps=brother["fbps"],
        )
        results.append({
            **brother,
            "terms": terms,
            "term_totals": term_totals,
            "breakdown": breakdown,
            "total": sum(breakdown.values()),
        })
    results.sort(key=lambda b: (-b["total"], b["last_name"].lower()))
    return results
