"""Tables for the Rush and Social tabs. Run by init_db() each time the site starts."""

DEFAULT_QUESTIONS = [
    "Why are you interested in rushing TKE?",
    "What campus activities, clubs, or sports are you involved in?",
    "What qualities or values would you bring to the chapter?",
    "What are your academic and personal goals at WPI?",
]

TABLES = """
    -- Rush: '' (everyone), 'interviewer' or 'chair'. Social: '', 'social', 'hypophetes' or 'chair'.
    -- Website admins count as a chair in both. Members can add party guests once they've paid social,
    -- or if social_privileges was turned on for them by hand.
    ALTER TABLE users ADD COLUMN IF NOT EXISTS rush_role TEXT NOT NULL DEFAULT '';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS can_vote BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS social_role TEXT NOT NULL DEFAULT '';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS risk_manager TEXT NOT NULL DEFAULT '';
    ALTER TABLE users ADD COLUMN IF NOT EXISTS social_privileges BOOLEAN NOT NULL DEFAULT FALSE;
    -- The Front Door level is gone.
    UPDATE users SET social_role = '' WHERE social_role = 'front_door';

    CREATE TABLE IF NOT EXISTS photos (
        id TEXT PRIMARY KEY,
        area TEXT NOT NULL CHECK (area IN ('rush', 'party', 'blacklist')),
        full_size BYTEA NOT NULL,
        thumb BYTEA NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rush_questions (
        id SERIAL PRIMARY KEY,
        prompt TEXT NOT NULL,
        position INTEGER NOT NULL,
        active BOOLEAN NOT NULL DEFAULT TRUE
    );
    CREATE TABLE IF NOT EXISTS rushees (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        grad_year TEXT NOT NULL DEFAULT '',
        major TEXT NOT NULL DEFAULT '',
        hometown TEXT NOT NULL DEFAULT '',
        dorm TEXT NOT NULL DEFAULT '',
        phone TEXT NOT NULL DEFAULT '',
        grades TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        photo_id TEXT REFERENCES photos(id) ON DELETE SET NULL,
        decision TEXT NOT NULL DEFAULT '' CHECK (decision IN ('', 'Bid', 'No Bid', 'Abstain')),
        added_by TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS rush_answers (
        rushee_id INTEGER NOT NULL REFERENCES rushees(id) ON DELETE CASCADE,
        question_id INTEGER NOT NULL REFERENCES rush_questions(id) ON DELETE CASCADE,
        answer TEXT NOT NULL,
        PRIMARY KEY (rushee_id, question_id)
    );
    CREATE TABLE IF NOT EXISTS rush_ratings (
        rushee_id INTEGER NOT NULL REFERENCES rushees(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        stars INTEGER NOT NULL CHECK (stars BETWEEN 1 AND 5),
        PRIMARY KEY (rushee_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS rush_notes (
        id SERIAL PRIMARY KEY,
        rushee_id INTEGER NOT NULL REFERENCES rushees(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('comment', 'interview')),
        body TEXT NOT NULL,
        user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        author TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS rush_rounds (
        id SERIAL PRIMARY KEY,
        number TEXT NOT NULL,
        held_on DATE NOT NULL,
        present INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rush_round_rushees (
        round_id INTEGER NOT NULL REFERENCES rush_rounds(id) ON DELETE CASCADE,
        rushee_id INTEGER NOT NULL REFERENCES rushees(id) ON DELETE CASCADE,
        position INTEGER NOT NULL,
        decision TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (round_id, rushee_id)
    );
    CREATE TABLE IF NOT EXISTS rush_giveouts (
        rushee_id INTEGER PRIMARY KEY REFERENCES rushees(id) ON DELETE CASCADE,
        position INTEGER NOT NULL DEFAULT 0,
        driver TEXT NOT NULL DEFAULT '',
        brother2 TEXT NOT NULL DEFAULT '',
        brother3 TEXT NOT NULL DEFAULT '',
        sent_at TIMESTAMPTZ,
        returned_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS parties (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        held_on DATE NOT NULL,
        type TEXT NOT NULL,
        max_males INTEGER NOT NULL,
        max_females INTEGER NOT NULL,
        max_guests INTEGER NOT NULL,
        is_open BOOLEAN NOT NULL DEFAULT TRUE,
        archived BOOLEAN NOT NULL DEFAULT FALSE,
        jobs_url TEXT NOT NULL DEFAULT '',
        vouch_code TEXT NOT NULL DEFAULT '',
        photo_id TEXT REFERENCES photos(id) ON DELETE SET NULL,
        president_id INTEGER REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE TABLE IF NOT EXISTS party_guests (
        id SERIAL PRIMARY KEY,
        party_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        gender TEXT NOT NULL CHECK (gender IN ('male', 'female')),
        waitlisted BOOLEAN NOT NULL DEFAULT FALSE,
        added_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        added_by TEXT NOT NULL,
        checked_in TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS party_guests_party ON party_guests (party_id);
    CREATE TABLE IF NOT EXISTS party_sober (
        party_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (party_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS party_jobs (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        spots INTEGER NOT NULL CHECK (spots IN (1, 2)),
        position INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS party_slots (
        id SERIAL PRIMARY KEY,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        position INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS party_shifts (
        party_id INTEGER NOT NULL REFERENCES parties(id) ON DELETE CASCADE,
        job_id INTEGER NOT NULL REFERENCES party_jobs(id) ON DELETE CASCADE,
        slot_id INTEGER NOT NULL REFERENCES party_slots(id) ON DELETE CASCADE,
        spot INTEGER NOT NULL,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (party_id, job_id, slot_id, spot)
    );
    CREATE TABLE IF NOT EXISTS blacklist (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        aka TEXT[] NOT NULL DEFAULT '{}',
        reason TEXT NOT NULL DEFAULT '',
        photo_id TEXT REFERENCES photos(id) ON DELETE SET NULL,
        added_by TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS class_roster (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        class_year INTEGER NOT NULL CHECK (class_year BETWEEN 1 AND 4),
        added_by TEXT NOT NULL
    );
    -- owner_id is empty for the chapter's shared groups, and set for someone's own guest groups.
    CREATE TABLE IF NOT EXISTS guest_groups (
        id SERIAL PRIMARY KEY,
        owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'other',
        gender TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS guest_group_members (
        id SERIAL PRIMARY KEY,
        group_id INTEGER NOT NULL REFERENCES guest_groups(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        gender TEXT NOT NULL DEFAULT '',
        added_by TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS social_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        a_term BOOLEAN NOT NULL DEFAULT TRUE
    );
    ALTER TABLE social_settings ADD COLUMN IF NOT EXISTS payment_cents INTEGER NOT NULL DEFAULT 0;
    -- Amounts paid replaced a "has paid" tick (paid_social). Anyone ticked counts as paid in full.
    DO $$ BEGIN
        IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = current_schema() AND table_name = 'users'
                         AND column_name = 'paid_cents') THEN
            ALTER TABLE users ADD COLUMN paid_cents INTEGER NOT NULL DEFAULT 0;
            IF EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_schema = current_schema() AND table_name = 'users'
                         AND column_name = 'paid_social') THEN
                UPDATE users u SET paid_cents = CASE u.risk_manager
                    WHEN 'past' THEN (cfg.payment_cents + 1) / 2 ELSE cfg.payment_cents END
                FROM social_settings cfg WHERE u.paid_social AND u.risk_manager <> 'current';
            END IF;
        END IF;
    END $$;
    CREATE TABLE IF NOT EXISTS social_log (
        id SERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        user_name TEXT NOT NULL,
        action TEXT NOT NULL
    );
"""


def create_tables(cur):
    """Make the tables, and add the starting interview questions the first time."""
    cur.execute(TABLES)
    # The settings row only exists after the first run, so the starting questions are added once.
    cur.execute("INSERT INTO social_settings (id) VALUES (1) ON CONFLICT DO NOTHING")
    if cur.rowcount == 1:
        cur.executemany(
            "INSERT INTO rush_questions (prompt, position) VALUES (%s, %s)",
            [(prompt, i) for i, prompt in enumerate(DEFAULT_QUESTIONS)])
