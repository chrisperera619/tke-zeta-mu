"""Tables for Sober Duty on the Social tab, and the dates that go with them. Run by init_db()."""
from datetime import date

TABLES = """
    -- officers, risks and brothers are how many of each that date needs.
    CREATE TABLE IF NOT EXISTS sober_dates (
        id SERIAL PRIMARY KEY,
        held_on DATE NOT NULL,
        type TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        officers INTEGER NOT NULL,
        risks INTEGER NOT NULL,
        brothers INTEGER NOT NULL
    );
    -- A spot with no row is still open.
    CREATE TABLE IF NOT EXISTS sober_spots (
        date_id INTEGER NOT NULL REFERENCES sober_dates(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('officer', 'risk', 'brother')),
        seat INTEGER NOT NULL,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        PRIMARY KEY (date_id, role, seat),
        UNIQUE (date_id, brother_id)
    );
    -- Who can be picked as an officer or risk manager. The rush chair is left off the exec list.
    CREATE TABLE IF NOT EXISTS sober_roles (
        brother_id INTEGER PRIMARY KEY REFERENCES brothers(id) ON DELETE CASCADE,
        role TEXT NOT NULL
    );
    -- Replaced each time, because the first version didn't allow past officers.
    ALTER TABLE sober_roles DROP CONSTRAINT IF EXISTS sober_roles_role_check;
    ALTER TABLE sober_roles ADD CONSTRAINT sober_roles_role_check
        CHECK (role IN ('prytanis', 'exec', 'past_exec', 'risk', 'past_risk'));
"""


def create_sober_tables(cur):
    """Make the tables. Safe to run again."""
    cur.execute(TABLES)


def year_start(day):
    """The August 1st that starts this date's school year."""
    return date(day.year if day.month >= 8 else day.year - 1, 8, 1)


def term_of(day):
    """The WPI term a date is in. A break counts as part of the term next to it."""
    spot = (day.month, day.day)
    if spot >= (8, 1):
        return "A" if spot <= (10, 18) else "B"
    return "C" if spot <= (3, 7) else "D"


def clear_away_sober(conn, today):
    """Open up the coming sober spots of anyone away on IQP that term."""
    rows = conn.execute(
        """
        SELECT s.date_id, s.brother_id, d.held_on, b.iqp_term
        FROM sober_spots s JOIN sober_dates d ON d.id = s.date_id JOIN brothers b ON b.id = s.brother_id
        WHERE b.iqp_term <> '' AND d.held_on >= %s
        """, (today,)).fetchall()
    away = [(r["date_id"], r["brother_id"]) for r in rows if r["iqp_term"] == term_of(r["held_on"])]
    with conn.cursor() as cur:
        cur.executemany("DELETE FROM sober_spots WHERE date_id = %s AND brother_id = %s", away)
    return len(away)
