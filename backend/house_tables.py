"""Tables for the Jobs tab. Run by init_db() each time the site starts."""

TABLES = """
    -- One calendar per house per term. The house is also the points column it fills in.
    CREATE TABLE IF NOT EXISTS house_calendars (
        id SERIAL PRIMARY KEY,
        house TEXT NOT NULL CHECK (house IN ('big_house', 'small_house', 'out_of_house')),
        name TEXT NOT NULL,
        term TEXT NOT NULL,
        starts_on DATE NOT NULL,
        ends_on DATE NOT NULL,
        points_done INTEGER NOT NULL DEFAULT 1,
        points_missed INTEGER NOT NULL DEFAULT -2,
        closed BOOLEAN NOT NULL DEFAULT FALSE
    );
    -- days are the weekdays the job is done on, where 0 is Sunday.
    CREATE TABLE IF NOT EXISTS house_jobs (
        id SERIAL PRIMARY KEY,
        calendar_id INTEGER NOT NULL REFERENCES house_calendars(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        days INTEGER[] NOT NULL
    );
    -- planned: hasn't been marked. claimed: they say they did it, and an admin has to approve.
    CREATE TABLE IF NOT EXISTS house_spots (
        id SERIAL PRIMARY KEY,
        calendar_id INTEGER NOT NULL REFERENCES house_calendars(id) ON DELETE CASCADE,
        job_id INTEGER NOT NULL REFERENCES house_jobs(id) ON DELETE CASCADE,
        day DATE NOT NULL,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        status TEXT NOT NULL DEFAULT 'planned'
            CHECK (status IN ('planned', 'claimed', 'done', 'missed', 'excused')),
        self_signed BOOLEAN NOT NULL DEFAULT FALSE,
        UNIQUE (job_id, day)
    );
    -- New members can do the job with their big. No row means they haven't said, which costs nothing.
    CREATE TABLE IF NOT EXISTS house_little_marks (
        spot_id INTEGER NOT NULL REFERENCES house_spots(id) ON DELETE CASCADE,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK (status IN ('claimed', 'done', 'missed')),
        PRIMARY KEY (spot_id, brother_id)
    );
    -- Members who asked to take this spot from whoever has it. An admin has to approve it.
    CREATE TABLE IF NOT EXISTS house_requests (
        spot_id INTEGER NOT NULL REFERENCES house_spots(id) ON DELETE CASCADE,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        asked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (spot_id, brother_id)
    );
    CREATE TABLE IF NOT EXISTS house_roster (
        calendar_id INTEGER NOT NULL REFERENCES house_calendars(id) ON DELETE CASCADE,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        PRIMARY KEY (calendar_id, brother_id)
    );
    CREATE TABLE IF NOT EXISTS house_days_off (
        calendar_id INTEGER NOT NULL REFERENCES house_calendars(id) ON DELETE CASCADE,
        day DATE NOT NULL,
        PRIMARY KEY (calendar_id, day)
    );
    CREATE TABLE IF NOT EXISTS house_adjustments (
        calendar_id INTEGER NOT NULL REFERENCES house_calendars(id) ON DELETE CASCADE,
        brother_id INTEGER NOT NULL REFERENCES brothers(id) ON DELETE CASCADE,
        points INTEGER NOT NULL,
        PRIMARY KEY (calendar_id, brother_id)
    );
"""

MWF, TTH, TTS, WEEKDAYS, NOT_SUNDAY = [1, 3, 5], [2, 4], [2, 4, 6], [1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 6]
BATHROOM = "Replenish supplies. Clean the sinks, toilets and showers, and sanitize anything people touch a lot."
HALF_BATHROOM = "Replenish supplies. Clean the sinks and toilets, and sanitize anything people touch a lot."
TIDY = "Sweep or mop as needed, clear clutter and trash, and neaten up."

# What each house starts with the first time. After that, a new term copies the last one.
DEFAULT_JOBS = {
    "big_house": [
        ("Foyer", TIDY, MWF),
        ("Charter", TIDY, MWF),
        ("Mott", HALF_BATHROOM, WEEKDAYS),
        ("Second Deck Bathroom", HALF_BATHROOM, WEEKDAYS),
        ("Second Deck Bathroom (with showers)", HALF_BATHROOM, WEEKDAYS),
        ("Second Deck Hallway & Landing", "Vacuum the carpet and clear trash and unwanted items from the hall.", MWF),
        ("Third Deck Bathroom", BATHROOM, WEEKDAYS),
        ("Third Deck Hallway & Landing", "Sweep the hallway and landing, and clear trash and unwanted items.", MWF),
        ("Laundry Room", "Clear lint from the dryers. No debris or random clothes on the floor.", TTH),
        ("Second Deck Showers", "Clean the showers thoroughly and organize the personal item rack if needed.", MWF),
        ("Basement", "Sweep every time and mop if needed. No empty cans around, and neat overall.", TTH),
    ],
    "small_house": [
        ("Kitchen Counters", "Wipe down the counters and island. Take out the kitchen trash if it's almost full.", NOT_SUNDAY),
        ("Sink/Dishwasher", "Clean, dry and put away dishes, clean and dry the sink, empty and run the dishwasher "
                            "if needed, and run the garbage disposal.", NOT_SUNDAY),
        ("Stovetop/Appliances", "Clean the stove, oven, microwave, toaster, air fryer and ice maker. "
                                "Refill the ice maker.", NOT_SUNDAY),
        ("Green Bathroom (blue paint)", BATHROOM, MWF),
        ("Quad Bathroom", BATHROOM, MWF),
        ("Exec Bathroom", BATHROOM, MWF),
        ("Blue Bathroom (green paint)", BATHROOM, MWF),
        ("1st Floor Floors", "Sweep the hallway, landing and kitchen, and clear trash from the hall.", TTS),
        ("2nd Floor Floors and Stairs", "Sweep the hallway, landing and stairs, and clear trash from the hall.", MWF),
        ("Laundry Room", "Sweep if needed, clear lint from the dryers, pick up clothes, wipe down the tops and fronts "
                         "of the machines, and empty the basement dehumidifiers.", TTH),
    ],
    "out_of_house": [
        ("Founders Room", "Vacuum, wipe down anything people touch a lot, put away controllers and remotes, "
                          "and neaten up.", TTH),
        ("Charter Room", "Wipe down anything people touch a lot, neaten up, and clear any clutter.", TTH),
        ("Dining Room", "Wipe down the tables, sweep if needed, clean up trash, and push in the chairs.", TTH),
        ("Side Yard", "Throw away trash, neaten up around the die table, and make sure the tables are covered.", TTH),
        ("Basement (General)", "Clean up trash, sweep the main floor and mop if needed, turn off the party lights, "
                               "and empty any cups.", TTH),
        ("Basement Bathrooms (M and F)", "Replenish supplies, especially toilet paper. Clean the sinks and toilets, "
                                         "and sanitize anything people touch a lot.", TTH),
        ("Front Staircase", "Vacuum the staircase all the way up and down.", TTH),
        ("Back Staircase", "Sweep and lightly mop the staircase all the way up and down. Wring out the mop well "
                           "so nobody slips.", TTH),
        ("Free Space", "Clean something that needs it and isn't already covered, and tell whoever runs jobs "
                       "what you did.", TTH),
    ],
}


def create_house_tables(cur):
    """Make the tables. Safe to run again."""
    cur.execute(TABLES)
