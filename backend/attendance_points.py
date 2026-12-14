"""Turns attendance into points, using the same rules as the chapter's attendance sheets."""
from house_points import house_points, house_terms
from points_calc import CATEGORY_KEYS, TERMS
from wash_points import TODAY, wash_points, wash_terms

# An absence costs nothing until the day is over, and never does at an optional event.
# m = attendance_marks, s = attendance_sessions, r = attendance_rules, b = brothers
PENDING = f"(m.status = 'A' AND NOT s.optional AND s.held_on >= {TODAY})"
POINTS = f"""
    CASE WHEN m.status = 'P' THEN COALESCE(s.points_override, r.present)
         WHEN m.status = 'A' AND NOT s.optional AND s.held_on < {TODAY} THEN r.absent
         ELSE 0 END"""

# Someone away on IQP that term isn't on the list and can't lose points, unless they came anyway.
# Their marks are kept, so they come back if the IQP term is changed.
AWAY = "(b.iqp_term = s.term AND m.status <> 'P')"


def attendance_points(conn):
    """Return {(brother_id, term, category): points} earned through attendance."""
    rows = conn.execute(
        f"""
        SELECT m.brother_id, s.term, r.category, sum({POINTS})::int AS points
        FROM attendance_marks m
        JOIN attendance_sessions s ON s.id = m.session_id
        JOIN attendance_rules r ON r.type = s.type
        JOIN brothers b ON b.id = m.brother_id
        WHERE NOT {AWAY}
        GROUP BY m.brother_id, s.term, r.category
        """).fetchall()
    return {(r["brother_id"], r["term"], r["category"]): r["points"] for r in rows}


def earned_points(conn):
    """Points the website works out itself, from attendance, wash/wait on and house jobs."""
    return {**attendance_points(conn), **wash_points(conn), **house_points(conn)}  # They never share a category.


def linked_columns(conn):
    """The (term, category) pairs the website works out, from an event or a job calendar."""
    rows = conn.execute(
        """
        SELECT DISTINCT s.term, r.category
        FROM attendance_sessions s JOIN attendance_rules r ON r.type = s.type
        """).fetchall()
    found = {(r["term"], r["category"]) for r in rows} | wash_terms(conn) | house_terms(conn)
    return [(term, key) for term, _ in TERMS for key in CATEGORY_KEYS if (term, key) in found]


def typed_points(conn):
    """Return {(brother_id, term, category): points} that an admin typed or imported."""
    rows = conn.execute("SELECT * FROM point_entries").fetchall()
    return {(r["brother_id"], r["term"], r["category"]): r["points"] for r in rows}


def all_points(conn):
    """Typed points plus earned points: what each person's totals are built from."""
    entries = typed_points(conn)
    for key, points in earned_points(conn).items():
        entries[key] = entries.get(key, 0) + points
    return entries
