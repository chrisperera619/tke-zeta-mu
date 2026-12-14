"""Points from the Jobs tab. They go in Big House, Small House and Out of House on the Points page."""

# w = house_spots, c = house_calendars, f = house_days_off, l = house_little_marks
JOIN = """house_spots w JOIN house_calendars c ON c.id = w.calendar_id
    LEFT JOIN house_days_off f ON f.calendar_id = w.calendar_id AND f.day = w.day"""
LITTLE_JOIN = f"{JOIN} JOIN house_little_marks l ON l.spot_id = w.id"

POINTS = """CASE WHEN f.day IS NOT NULL THEN 0 WHEN w.status = 'done' THEN c.points_done
    WHEN w.status = 'missed' THEN c.points_missed ELSE 0 END"""
# New members only ever gain points. Missing it counts against their big.
LITTLE_POINTS = "CASE WHEN f.day IS NULL AND l.status = 'done' THEN c.points_done ELSE 0 END"


def house_points(conn):
    """Return {(brother_id, term, category): points} from every calendar."""
    rows = conn.execute(
        f"""
        SELECT brother_id, term, house, sum(points)::int AS points FROM (
            SELECT w.brother_id, c.term, c.house, {POINTS} AS points FROM {JOIN}
            UNION ALL
            SELECT l.brother_id, c.term, c.house, {LITTLE_POINTS} FROM {LITTLE_JOIN}
            UNION ALL
            SELECT a.brother_id, c.term, c.house, a.points
            FROM house_adjustments a JOIN house_calendars c ON c.id = a.calendar_id
        ) every GROUP BY brother_id, term, house
        """).fetchall()
    return {(r["brother_id"], r["term"], r["house"]): r["points"] for r in rows}


def house_terms(conn):
    """The (term, category) pairs that have a jobs calendar."""
    return {(r["term"], r["house"])
            for r in conn.execute("SELECT DISTINCT term, house FROM house_calendars").fetchall()}
