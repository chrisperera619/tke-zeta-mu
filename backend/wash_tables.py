"""Tables for the Wash/Wait On tab. Run by init_db() each time the site starts."""

TABLES = """
    -- Which person on the brother list an account belongs to, so people can sign themselves up.
    ALTER TABLE users ADD COLUMN IF NOT EXISTS brother_id INTEGER REFERENCES brothers(id) ON DELETE SET NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS users_brother_id_key ON users (brother_id);

    -- New members don't sign up. They go along on their big's jobs.
    ALTER TABLE brothers ADD COLUMN IF NOT EXISTS big_id INTEGER REFERENCES brothers(id) ON DELETE SET NULL;

    -- One calendar per term. lunch_days and dinner_days are weekdays with that meal, where 0 is Sunday.
    CREATE TABLE IF NOT EXISTS wash_calendars (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        term TEXT NOT NULL,
        starts_on DATE NOT NULL,
        ends_on DATE NOT NULL,
        lunch_days INTEGER[] NOT NULL,
        dinner_days INTEGER[] NOT NULL,
        people_per_job INTEGER NOT NULL DEFAULT 2,
        per_week INTEGER NOT NULL DEFAULT 1,
        points_done INTEGER NOT NULL DEFAULT 3,
        points_solo INTEGER NOT NULL DEFAULT 6,
        points_missed INTEGER NOT NULL DEFAULT -6,
        closed BOOLEAN NOT NULL DEFAULT FALSE
    );

    -- planned: hasn't been marked. claimed: they say they did it, and an admin has to approve.
    CREATE TABLE IF NOT EXISTS wash_spots (
        id SERIAL PRIMARY KEY,
        calendar_id INTEGER NOT NULL REFERENCES wash_calendars(id) ON DELETE CASCADE,
        day DATE NOT NULL,
        meal TEXT NOT NULL CHECK (meal IN ('lunch', 'dinner')),
        job TEXT NOT NULL CHECK (job IN ('waiton', 'wash')),
        seat INTEGER NOT NULL,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'planned'
            CHECK (status IN ('planned', 'claimed', 'done', 'solo', 'missed', 'excused')),
        claimed_solo BOOLEAN NOT NULL DEFAULT FALSE,
        autofilled BOOLEAN NOT NULL DEFAULT FALSE,
        self_signed BOOLEAN NOT NULL DEFAULT FALSE,
        UNIQUE (calendar_id, day, meal, job, seat),
        UNIQUE (calendar_id, day, meal, job, brother_id)
    );

    -- How it went for a new member who was there with their big. No row means not marked yet.
    CREATE TABLE IF NOT EXISTS wash_little_marks (
        spot_id INTEGER NOT NULL REFERENCES wash_spots(id) ON DELETE CASCADE,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('claimed', 'done', 'solo', 'missed', 'excused')),
        PRIMARY KEY (spot_id, brother_id)
    );

    -- Members who asked to take this spot from whoever has it. An admin has to approve it.
    CREATE TABLE IF NOT EXISTS wash_requests (
        spot_id INTEGER NOT NULL REFERENCES wash_spots(id) ON DELETE CASCADE,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        asked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (spot_id, brother_id)
    );
    CREATE TABLE IF NOT EXISTS wash_meal_plan (
        calendar_id INTEGER NOT NULL REFERENCES wash_calendars(id) ON DELETE CASCADE,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        PRIMARY KEY (calendar_id, brother_id)
    );
    -- People who don't have to sign up that week. week is its Sunday.
    CREATE TABLE IF NOT EXISTS wash_week_excusals (
        calendar_id INTEGER NOT NULL REFERENCES wash_calendars(id) ON DELETE CASCADE,
        week DATE NOT NULL,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        PRIMARY KEY (calendar_id, week, brother_id)
    );
    -- Everyone signed up on a day off is excused.
    CREATE TABLE IF NOT EXISTS wash_days_off (
        calendar_id INTEGER NOT NULL REFERENCES wash_calendars(id) ON DELETE CASCADE,
        day DATE NOT NULL,
        PRIMARY KEY (calendar_id, day)
    );
    CREATE TABLE IF NOT EXISTS wash_adjustments (
        calendar_id INTEGER NOT NULL REFERENCES wash_calendars(id) ON DELETE CASCADE,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        points INTEGER NOT NULL,
        PRIMARY KEY (calendar_id, brother_id)
    );
"""


def create_wash_tables(cur):
    """Make the tables. Safe to run again."""
    cur.execute(TABLES)
