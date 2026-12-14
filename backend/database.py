"""The database connection, and the tables every part of the website shares.

init_db() runs each time the site starts, on a database that already has data in it. So everything in
it has to be safe to run again: CREATE TABLE IF NOT EXISTS, ADD COLUMN IF NOT EXISTS, and starting rows
that are only added once. The other tables are in the files ending in _tables.py.
"""
import os
import psycopg
from psycopg.rows import dict_row

from house_tables import create_house_tables
from rush_social_tables import create_tables
from sober_tables import create_sober_tables
from wash_tables import create_wash_tables

DATABASE_URL = os.getenv("DATABASE_URL")

DEFAULT_ROOMS = [
    ("Big House", "Goon Room", 2),
    ("Big House", "LN8", 3),
    ("Big House", "Pantry", 1),
    ("Big House", "Kitchen", 1),
    ("Big House", "Cave", 2),
    ("Big House", "L Room", 2),
    ("Big House", "Room 2", 2),
    ("Big House", "Oven", 1),
    ("Big House", "Cryso Suite", 1),
    ("Big House", "Cell Zero", 2),
    ("Big House", "Tool Shed", 3),
    ("Small House", "Quad Right", 2),
    ("Small House", "Quad Left", 2),
    ("Small House", "Aisle 10", 2),
    ("Small House", "Maroon Room", 1),
    ("Small House", "Snake Pit", 2),
    ("Small House", "Pine Room", 2),
    ("Small House", "Super Structure", 2),
    ("Small House", "Front Room", 1),
    ("Small House", "21", 3),
]

# type, page it belongs to, points category, label, points present, points absent, order
DEFAULT_ATTENDANCE_RULES = [
    ("HM", "house_meeting", "meetings", "House Meeting", 5, -5, 1),
    ("R", "house_meeting", "ritual", "Ritual", 10, -20, 2),
    ("TH", "house_meeting", "meetings", "Town Hall", 5, -5, 3),
    ("O", "house_meeting", "meetings", "Other", 5, -5, 4),
    ("WP", "work_party", "work_party", "Work Party", 5, -10, 5),
]

def get_db():
    """Open a connection. Use it with `with`: it saves if the block finishes, and undoes everything if it fails."""
    return psycopg.connect(DATABASE_URL, row_factory=dict_row)

def init_db():
    """Make any tables and columns that are missing, and add the starting rooms, rules and questions."""
    with get_db() as conn:
        with conn.cursor() as cur:
            cur.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    id SERIAL PRIMARY KEY,
                    name TEXT NOT NULL,
                    email TEXT UNIQUE NOT NULL,
                    password_hash TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'member',
                    approved INTEGER NOT NULL DEFAULT 0,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );

                -- Login codes. Accounts from before they were added don't need them; signing up turns them on.
                ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_required BOOLEAN NOT NULL DEFAULT FALSE;
                ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT;
                ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_confirmed BOOLEAN NOT NULL DEFAULT FALSE;
                ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_last_step BIGINT NOT NULL DEFAULT 0;

                CREATE TABLE IF NOT EXISTS sessions (
                    token TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );

                CREATE TABLE IF NOT EXISTS brothers (
                    id SERIAL PRIMARY KEY,
                    last_name TEXT NOT NULL,
                    first_name TEXT NOT NULL DEFAULT '',
                    school_year TEXT NOT NULL,
                    rush_class TEXT NOT NULL,
                    in_house BOOLEAN NOT NULL DEFAULT FALSE,
                    bill_payments INTEGER NOT NULL DEFAULT 0,
                    fbps INTEGER NOT NULL DEFAULT 0,
                    strikes INTEGER NOT NULL DEFAULT 0,
                    iqp_term TEXT NOT NULL DEFAULT '',
                    iqp_weeks INTEGER NOT NULL DEFAULT 0,
                    prev_d_pre INTEGER NOT NULL DEFAULT 0,
                    prev_d_post INTEGER NOT NULL DEFAULT 0
                );
                CREATE UNIQUE INDEX IF NOT EXISTS brothers_last_name_key
                    ON brothers (lower(last_name));

                ALTER TABLE brothers
                    ADD COLUMN IF NOT EXISTS new_member BOOLEAN NOT NULL DEFAULT FALSE;

                CREATE TABLE IF NOT EXISTS attendance_rules (
                    type TEXT PRIMARY KEY,
                    kind TEXT NOT NULL,
                    category TEXT NOT NULL,
                    label TEXT NOT NULL,
                    present INTEGER NOT NULL,
                    absent INTEGER NOT NULL,
                    position INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS attendance_sessions (
                    id SERIAL PRIMARY KEY,
                    type TEXT NOT NULL REFERENCES attendance_rules(type),
                    held_on DATE NOT NULL,
                    term TEXT NOT NULL,
                    optional BOOLEAN NOT NULL DEFAULT FALSE,
                    points_override INTEGER,
                    include_new_members BOOLEAN NOT NULL DEFAULT FALSE,
                    votes_for INTEGER NOT NULL DEFAULT 0,
                    votes_against INTEGER NOT NULL DEFAULT 0,
                    votes_abstain INTEGER NOT NULL DEFAULT 0,
                    UNIQUE (held_on, type)
                );

                CREATE TABLE IF NOT EXISTS attendance_marks (
                    session_id INTEGER NOT NULL REFERENCES attendance_sessions(id) ON DELETE CASCADE,
                    brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
                    status TEXT NOT NULL CHECK (status IN ('P', 'E', 'I', 'A')),
                    no_vote BOOLEAN NOT NULL DEFAULT FALSE,
                    PRIMARY KEY (session_id, brother_id)
                );

                -- applied_to is the event this excusal has already been used for.
                CREATE TABLE IF NOT EXISTS excusals (
                    id SERIAL PRIMARY KEY,
                    brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
                    type TEXT NOT NULL REFERENCES attendance_rules(type),
                    held_on DATE NOT NULL,
                    reason TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'approved', 'denied')),
                    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                    submitted_by TEXT NOT NULL,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    decided_by TEXT,
                    decided_at TIMESTAMPTZ,
                    applied_to INTEGER REFERENCES attendance_sessions(id) ON DELETE SET NULL
                );
                -- One open or approved excusal per person per event. A denied one can be sent again.
                CREATE UNIQUE INDEX IF NOT EXISTS excusals_one_each
                    ON excusals (brother_id, type, held_on) WHERE status <> 'denied';

                CREATE TABLE IF NOT EXISTS point_entries (
                    brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
                    term TEXT NOT NULL,
                    category TEXT NOT NULL,
                    points INTEGER NOT NULL,
                    PRIMARY KEY (brother_id, term, category)
                );

                CREATE TABLE IF NOT EXISTS positions (
                    id SERIAL PRIMARY KEY,
                    title TEXT NOT NULL,
                    ab_brother_id INTEGER REFERENCES brothers(id) ON DELETE SET NULL,
                    ab_points INTEGER NOT NULL DEFAULT 0,
                    cd_brother_id INTEGER REFERENCES brothers(id) ON DELETE SET NULL,
                    cd_points INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS point_settings (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    iqp_rate DOUBLE PRECISION NOT NULL DEFAULT 0.08,
                    class_factor DOUBLE PRECISION NOT NULL DEFAULT 1,
                    count_ab_positions BOOLEAN NOT NULL DEFAULT TRUE,
                    count_cd_positions BOOLEAN NOT NULL DEFAULT FALSE,
                    max_capacity INTEGER NOT NULL DEFAULT 39
                );

                CREATE TABLE IF NOT EXISTS rooms (
                    id SERIAL PRIMARY KEY,
                    house TEXT NOT NULL,
                    name TEXT NOT NULL,
                    capacity INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS room_assignments (
                    brother_id INTEGER PRIMARY KEY REFERENCES brothers(id) ON DELETE CASCADE,
                    room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS points_log (
                    id SERIAL PRIMARY KEY,
                    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
                    user_name TEXT NOT NULL,
                    action TEXT NOT NULL
                );
            """)
            # Points an admin changes later are kept.
            cur.executemany(
                """
                INSERT INTO attendance_rules (type, kind, category, label, present, absent, position)
                VALUES (%s, %s, %s, %s, %s, %s, %s) ON CONFLICT DO NOTHING
                """, DEFAULT_ATTENDANCE_RULES)
            # The settings row is only created on the first run, so use it to add the
            # starting rooms once. Rooms an admin deletes later stay deleted.
            cur.execute("INSERT INTO point_settings (id) VALUES (1) ON CONFLICT DO NOTHING")
            if cur.rowcount == 1:
                cur.executemany(
                    "INSERT INTO rooms (house, name, capacity) VALUES (%s, %s, %s)",
                    DEFAULT_ROOMS)
            create_tables(cur)
            create_wash_tables(cur)
            create_house_tables(cur)
            create_sober_tables(cur)
        conn.commit()