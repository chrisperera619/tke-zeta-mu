"""Points from the Wash/Wait On calendars. They go in the Wash/Waiton column on the Points page."""
CATEGORY = "wash_waiton"
TODAY = "(now() AT TIME ZONE 'America/New_York')::date"

# w = wash_spots, c = wash_calendars, f = wash_days_off, l = wash_little_marks
JOIN = """wash_spots w JOIN wash_calendars c ON c.id = w.calendar_id
    LEFT JOIN wash_days_off f ON f.calendar_id = w.calendar_id AND f.day = w.day"""
LITTLE_JOIN = f"{JOIN} JOIN wash_little_marks l ON l.spot_id = w.id"


def points_for(status):
    return f"""CASE WHEN f.day IS NOT NULL THEN 0 WHEN {status} = 'done' THEN c.points_done
        WHEN {status} = 'solo' THEN c.points_solo WHEN {status} = 'missed' THEN c.points_missed ELSE 0 END"""


POINTS, LITTLE_POINTS = points_for("w.status"), points_for("l.status")

# Everything here that belongs to a brother.
OWNED = ("wash_spots", "wash_little_marks", "wash_meal_plan", "wash_week_excusals", "wash_adjustments")


def wash_points(conn):
    """Return {(brother_id, term, category): points} from every calendar."""
    rows = conn.execute(
        f"""
        SELECT brother_id, term, sum(points)::int AS points FROM (
            SELECT w.brother_id, c.term, {POINTS} AS points FROM {JOIN}
            UNION ALL
            SELECT l.brother_id, c.term, {LITTLE_POINTS} FROM {LITTLE_JOIN}
            UNION ALL
            SELECT a.brother_id, c.term, a.points
            FROM wash_adjustments a JOIN wash_calendars c ON c.id = a.calendar_id
        ) every GROUP BY brother_id, term
        """).fetchall()
    return {(r["brother_id"], r["term"], CATEGORY): r["points"] for r in rows}


def wash_terms(conn):
    return {(r["term"], CATEGORY) for r in conn.execute("SELECT DISTINCT term FROM wash_calendars").fetchall()}


def clear_away_spots(conn):
    """Open up the coming spots of anyone away on IQP that term. Jobs they already did stay."""
    return len(conn.execute(
        f"""
        DELETE FROM wash_spots w USING wash_calendars c, brothers b
        WHERE c.id = w.calendar_id AND b.id = w.brother_id AND b.iqp_term = c.term
            AND NOT c.closed AND w.status = 'planned' AND w.day >= {TODAY}
        RETURNING w.id
        """).fetchall())


def read_wash(conn):
    """Everything tied to a brother, so importing the master sheet again doesn't lose it."""
    saved = {table: conn.execute(f"SELECT * FROM {table}").fetchall() for table in OWNED}
    accounts = conn.execute("SELECT id, brother_id FROM users WHERE brother_id IS NOT NULL").fetchall()
    bigs = conn.execute("SELECT id, big_id FROM brothers WHERE big_id IS NOT NULL").fetchall()
    return saved, accounts, bigs


def restore_wash(conn, before, moved):
    """Put it back under the new ids. moved maps each brother's old id to their new one."""
    saved, accounts, bigs = before
    # A new member's mark goes with their big's spot, so it needs both of them.
    kept = {s["id"] for s in saved["wash_spots"] if s["brother_id"] in moved}
    saved["wash_little_marks"] = [m for m in saved["wash_little_marks"] if m["spot_id"] in kept]
    with conn.cursor() as cur:
        for table, rows in saved.items():
            rows = [{**r, "brother_id": moved[r["brother_id"]]} for r in rows if r["brother_id"] in moved]
            if rows:
                columns = list(rows[0])
                cur.executemany(
                    f"INSERT INTO {table} ({', '.join(columns)}) VALUES ({', '.join(['%s'] * len(columns))})",
                    [list(r.values()) for r in rows])
        cur.executemany("UPDATE users SET brother_id = %s WHERE id = %s",
                        [(moved[a["brother_id"]], a["id"]) for a in accounts if a["brother_id"] in moved])
        cur.executemany("UPDATE brothers SET big_id = %s WHERE id = %s",
                        [(moved[b["big_id"]], moved[b["id"]]) for b in bigs
                         if b["id"] in moved and b["big_id"] in moved])
