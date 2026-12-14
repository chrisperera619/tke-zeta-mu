"""Everything social chairs set up: shifts, blacklist, class years, groups, stats and access."""
from collections import Counter
from typing import Literal

import psycopg
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from auth import HAS_PAID, get_current_user, is_social_chair, require_social_chair, require_social_staff
from database import get_db
from photos import PhotoIn, delete_with_photo, replace_photo
from points import GONE, insert, log, update
from points_import import ImportProblem
from shift_paste import parse_shifts
from social import CLASS_YEARS, FlagIn, a_term_on, get_party, key, social_log, tidy

router = APIRouter(prefix="/api/social")

NAME = {"min_length": 1, "max_length": 100, "pattern": r"\S"}
TIME = r"^([01][0-9]|2[0-3]):[0-5][0-9]$"


class JobIn(BaseModel):
    """A kind of party job, and how many people it needs at once."""
    id: int | None = None
    title: str = Field(**NAME)
    spots: Literal[1, 2]


class SlotIn(BaseModel):
    """A time slot for party jobs."""
    id: int | None = None
    start_time: str = Field(pattern=TIME)
    end_time: str = Field(pattern=TIME)


class SetupIn(BaseModel):
    """The whole list of jobs and time slots, in order."""
    jobs: list[JobIn] = Field(max_length=100)
    slots: list[SlotIn] = Field(max_length=24)


class Shift(BaseModel):
    """One person doing one job in one time slot."""
    job_id: int
    slot_id: int
    spot: int = Field(ge=0, le=1)
    user_id: int


class ShiftsIn(BaseModel):
    """A party's whole schedule: jobs, the president and who is sober."""
    shifts: list[Shift] = Field(max_length=5000)
    president_id: int | None = None
    sober: list[int] = Field(max_length=200)


class PasteIn(BaseModel):
    """A schedule copied from a spreadsheet."""
    text: str = Field(min_length=1, max_length=200_000)


class BlacklistIn(BaseModel):
    """Someone who can't come in, other names they go by, and why."""
    name: str = Field(**NAME)
    aka: list[str] = Field(default=[], max_length=30)
    reason: str = Field(default="", max_length=500)


class RosterIn(BaseModel):
    """Names to add to a class year, from 1 for freshmen to 4 for seniors."""
    names: list[str] = Field(min_length=1, max_length=5000)
    class_year: int = Field(ge=1, le=4)


class YearIn(BaseModel):
    class_year: int = Field(ge=1, le=4)


class GroupIn(BaseModel):
    """A group of people. `shared` ones are for the whole chapter, like a sorority's roster."""
    name: str = Field(min_length=1, max_length=60, pattern=r"\S")
    kind: Literal["fraternity", "sorority", "school", "other"] = "other"
    one_gender: bool = False
    shared: bool = False


class Member(BaseModel):
    name: str = Field(**NAME)
    gender: Literal["", "male", "female"] = ""


class MembersIn(BaseModel):
    members: list[Member] = Field(min_length=1, max_length=5000)


class PersonIn(BaseModel):
    """Someone's Social position."""
    social_role: Literal["", "social", "hypophetes", "chair"]


def get_jobs_and_slots(conn):
    """The party jobs and the time slots, each in order."""
    return (conn.execute("SELECT * FROM party_jobs ORDER BY position, id").fetchall(),
            conn.execute("SELECT * FROM party_slots ORDER BY position, id").fetchall())


def get_people(conn):
    """Every approved account, for the People tab and picking who does what."""
    return conn.execute(
        f"""
        SELECT u.id, u.name, u.email, u.role, u.social_role, u.risk_manager, {HAS_PAID} AS has_paid
        FROM users u CROSS JOIN social_settings cfg WHERE u.approved = 1 ORDER BY lower(u.name)
        """).fetchall()


@router.get("/setup")
def get_setup(user=Depends(require_social_staff)):
    """Class years and groups are for all social staff to see. The rest is only for chairs."""
    with get_db() as conn:
        groups = conn.execute(
            "SELECT id, name, kind, gender FROM guest_groups WHERE owner_id IS NULL ORDER BY lower(name)").fetchall()
        members = conn.execute(
            """
            SELECT m.id, m.group_id, m.name FROM guest_group_members m
            JOIN guest_groups g ON g.id = m.group_id WHERE g.owner_id IS NULL ORDER BY lower(m.name)
            """).fetchall()
        for group in groups:
            group["members"] = [m for m in members if m["group_id"] == group["id"]]
        result = {
            "roster": conn.execute("SELECT * FROM class_roster ORDER BY lower(name)").fetchall(),
            "shared_groups": groups, "a_term": a_term_on(conn),
        }
        if is_social_chair(user):
            jobs, slots = get_jobs_and_slots(conn)
            result |= {
                "jobs": jobs, "slots": slots, "people": get_people(conn),
                "blacklist": conn.execute("SELECT * FROM blacklist ORDER BY lower(name)").fetchall(),
                "log": conn.execute("SELECT * FROM social_log ORDER BY id DESC LIMIT 300").fetchall(),
            }
    return result


# ---------- Shifts ----------

def in_order(time):
    """Minutes into the night, where anything before 6 am belongs to the night before."""
    hour, minute = map(int, time.split(":"))
    return (hour + 24 if hour < 6 else hour) * 60 + minute


def save_list(conn, table, rows):
    """Save a whole ordered list. Anything left out is deleted."""
    conn.execute(f"DELETE FROM {table} WHERE NOT (id = ANY(%s))", ([row["id"] for row in rows if row["id"]],))
    for position, row in enumerate(rows):
        ident = row.pop("id")
        if ident:
            update(conn, table, ident, {**row, "position": position})
        else:
            insert(conn, table, {**row, "position": position})


@router.put("/jobs")
def save_jobs(data: SetupIn, user=Depends(require_social_chair)):
    """Save the jobs and time slots every party uses. Shifts for ones that are gone go too."""
    if any(in_order(s.end_time) <= in_order(s.start_time) for s in data.slots):
        raise HTTPException(status_code=400, detail="Each time slot has to end after it starts.")
    with get_db() as conn:
        save_list(conn, "party_jobs", [{**j.model_dump(), "title": tidy(j.title)} for j in data.jobs])
        save_list(conn, "party_slots", [s.model_dump() for s in data.slots])
        conn.execute("DELETE FROM party_shifts x USING party_jobs j WHERE j.id = x.job_id AND x.spot >= j.spots")
        social_log(conn, user, "Changed the party jobs and time slots")
    return {}


@router.get("/parties/{ident}/shifts")
def get_shifts(ident: int, user=Depends(require_social_chair)):
    """Who is doing what at a party."""
    with get_db() as conn:
        party = get_party(conn, ident)
        shifts = conn.execute(
            "SELECT job_id, slot_id, spot, user_id FROM party_shifts WHERE party_id = %s", (ident,)).fetchall()
        sober = conn.execute("SELECT user_id FROM party_sober WHERE party_id = %s", (ident,)).fetchall()
    return {"shifts": shifts, "president_id": party["president_id"], "sober": [s["user_id"] for s in sober]}


@router.put("/parties/{ident}/shifts")
def save_shifts(ident: int, data: ShiftsIn, user=Depends(require_social_chair)):
    """Replace a party's whole schedule."""
    try:
        with get_db() as conn:
            party = get_party(conn, ident, lock=True)
            spots = {j["id"]: j["spots"] for j in get_jobs_and_slots(conn)[0]}
            if any(s.spot >= spots.get(s.job_id, 0) for s in data.shifts):
                raise HTTPException(status_code=400, detail="The party jobs changed. Refresh the page.")
            update(conn, "parties", ident, {"president_id": data.president_id})
            conn.execute("DELETE FROM party_sober WHERE party_id = %s", (ident,))
            conn.execute("DELETE FROM party_shifts WHERE party_id = %s", (ident,))
            with conn.cursor() as cur:
                cur.executemany("INSERT INTO party_sober (party_id, user_id) VALUES (%s, %s)",
                                [(ident, person) for person in set(data.sober)])
                cur.executemany(
                    "INSERT INTO party_shifts (party_id, job_id, slot_id, spot, user_id) VALUES (%s, %s, %s, %s, %s)",
                    [(ident, s.job_id, s.slot_id, s.spot, s.user_id) for s in data.shifts])
            social_log(conn, user, f"Saved the shifts for {party['name']}")
    except (psycopg.errors.ForeignKeyViolation, psycopg.errors.UniqueViolation):
        raise HTTPException(
            status_code=400, detail="Someone or something on that schedule changed. Refresh the page.")
    return {}


@router.post("/read-shifts")
def read_shifts(data: PasteIn, user=Depends(require_social_chair)):
    """Works out a pasted schedule without saving it, so it can be checked first."""
    with get_db() as conn:
        jobs, slots = get_jobs_and_slots(conn)
        people = get_people(conn)
    try:
        shifts, problems = parse_shifts(data.text, jobs, slots, people)
    except ImportProblem as problem:
        raise HTTPException(status_code=400, detail=str(problem))
    return {"shifts": shifts, "problems": problems}


# ---------- Blacklist ----------

def blacklist_values(conn, data, ident=None):
    """Tidy up an entry and make sure none of its names are already on another one."""
    names = new_names([data.name, *data.aka], [])
    taken = {}
    for entry in conn.execute("SELECT * FROM blacklist").fetchall():
        if entry["id"] != ident:
            taken.update({key(n): entry["name"] for n in [entry["name"], *entry["aka"]]})
    for name in names:
        if key(name) in taken:
            raise HTTPException(
                status_code=400, detail=f"{name} is already on the blacklist, under {taken[key(name)]}.")
    return {"name": names[0], "aka": names[1:], "reason": data.reason.strip()}


@router.post("/blacklist")
def add_to_blacklist(data: BlacklistIn, user=Depends(require_social_chair)):
    """Add someone to the blacklist."""
    with get_db() as conn:
        values = blacklist_values(conn, data)
        ident = insert(conn, "blacklist", {**values, "added_by": user["name"]})
        social_log(conn, user, f"Added {values['name']} to the blacklist")
    return {"id": ident}


@router.put("/blacklist/{ident}")
def edit_blacklist(ident: int, data: BlacklistIn, user=Depends(require_social_chair)):
    """Change someone's blacklist entry."""
    with get_db() as conn:
        values = blacklist_values(conn, data, ident)
        update(conn, "blacklist", ident, values)
        social_log(conn, user, f"Edited {values['name']} on the blacklist")
    return {"id": ident}


@router.delete("/blacklist/{ident}")
def remove_from_blacklist(ident: int, user=Depends(require_social_chair)):
    """Take someone off the blacklist, and delete their photo."""
    with get_db() as conn:
        social_log(conn, user, f"Removed {delete_with_photo(conn, 'blacklist', ident)['name']} from the blacklist")
    return {"id": ident}


@router.put("/blacklist/{ident}/photo")
def set_blacklist_photo(ident: int, data: PhotoIn, user=Depends(require_social_chair)):
    """Add or change the photo on a blacklist entry."""
    with get_db() as conn:
        return replace_photo(conn, "blacklist", "blacklist", ident, data)


# ---------- Class years ----------

def new_names(names, taken):
    """Tidy names, skipping blanks and repeats."""
    taken, result = {key(name) for name in taken}, []
    for name in names:
        if key(name) and key(name) not in taken:
            taken.add(key(name))
            result.append(tidy(name)[:100])
    return result


@router.post("/roster")
def add_to_roster(data: RosterIn, user=Depends(require_social_chair)):
    """Add names to a class year, skipping any already on a list."""
    with get_db() as conn:
        names = new_names(data.names, [r["name"] for r in conn.execute("SELECT name FROM class_roster").fetchall()])
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO class_roster (name, class_year, added_by) VALUES (%s, %s, %s)",
                            [(name, data.class_year, user["name"]) for name in names])
        if names:
            social_log(conn, user, f"Added {len(names)} to the class list as {CLASS_YEARS[data.class_year]}")
    return {"added": len(names), "skipped": len(data.names) - len(names)}


@router.post("/roster/advance")
def advance_years(user=Depends(require_social_chair)):
    """Move everyone up a year, for the start of a school year. Seniors are removed."""
    with get_db() as conn:
        gone = conn.execute("DELETE FROM class_roster WHERE class_year = 4").rowcount
        conn.execute("UPDATE class_roster SET class_year = class_year + 1")
        social_log(conn, user, f"Moved everyone up a class year and removed {gone} seniors")
    return {"removed": gone}


@router.delete("/roster/year/{year}")
def clear_year(year: Literal["1", "2", "3", "4"], user=Depends(require_social_chair)):
    """Remove everyone in one class year."""
    with get_db() as conn:
        gone = conn.execute("DELETE FROM class_roster WHERE class_year = %s", (int(year),)).rowcount
        social_log(conn, user, f"Cleared all {gone} from the {CLASS_YEARS[int(year)]} list")
    return {"removed": gone}


@router.put("/roster/{ident}")
def move_year(ident: int, data: YearIn, user=Depends(require_social_chair)):
    """Move someone to another class year."""
    with get_db() as conn:
        update(conn, "class_roster", ident, {"class_year": data.class_year})
    return {"id": ident}


@router.delete("/roster/{ident}")
def remove_from_roster(ident: int, user=Depends(require_social_chair)):
    """Remove someone from the class list."""
    with get_db() as conn:
        if not conn.execute("DELETE FROM class_roster WHERE id = %s", (ident,)).rowcount:
            raise HTTPException(status_code=404, detail=GONE)
    return {"id": ident}


@router.put("/a-term")
def set_a_term(data: FlagIn, user=Depends(require_social_chair)):
    """Turn the freshman warning on or off."""
    with get_db() as conn:
        conn.execute("UPDATE social_settings SET a_term = %s", (data.on,))
        social_log(conn, user, f"Turned the freshman warning {'on' if data.on else 'off'}")
    return {}


# ---------- Groups ----------
# Shared groups are the chapter's (fraternities, schools...) and only chairs change them. Everyone
# can keep their own groups of guests they often bring.

def check_group(conn, ident, user):
    """A group this person can change: their own, or a shared one if they're a chair."""
    group = conn.execute("SELECT * FROM guest_groups WHERE id = %s FOR UPDATE", (ident,)).fetchone()
    if not group or group["owner_id"] not in (None, user["id"]):
        raise HTTPException(status_code=404, detail=GONE)
    if group["owner_id"] is None:
        require_social_chair(user)
    return group


def group_values(conn, data, owner, ident=None):
    """Check a group's name isn't taken, and tidy it up to save."""
    name = tidy(data.name)
    for other in conn.execute("SELECT id, name FROM guest_groups WHERE owner_id IS NOT DISTINCT FROM %s::int",
                              (owner,)).fetchall():
        if other["id"] != ident and key(other["name"]) == key(name):
            raise HTTPException(status_code=400, detail=f"There's already a group called {other['name']}.")
    gender = {"fraternity": "male", "sorority": "female"}.get(data.kind, "") if data.one_gender else ""
    return {"name": name, "kind": data.kind, "gender": gender}


@router.post("/groups")
def add_group(data: GroupIn, user=Depends(get_current_user)):
    """Make a group for yourself, or a shared one if you're a chair."""
    if data.shared:
        require_social_chair(user)
    owner = None if data.shared else user["id"]
    with get_db() as conn:
        ident = insert(conn, "guest_groups", {**group_values(conn, data, owner), "owner_id": owner})
        if data.shared:
            social_log(conn, user, f"Added group {tidy(data.name)}")
    return {"id": ident}


@router.put("/groups/{ident}")
def edit_group(ident: int, data: GroupIn, user=Depends(get_current_user)):
    """Change a group's name or kind."""
    with get_db() as conn:
        group = check_group(conn, ident, user)
        update(conn, "guest_groups", ident, group_values(conn, data, group["owner_id"], ident))
    return {"id": ident}


@router.delete("/groups/{ident}")
def delete_group(ident: int, user=Depends(get_current_user)):
    """Delete a group and everyone in it."""
    with get_db() as conn:
        group = check_group(conn, ident, user)
        conn.execute("DELETE FROM guest_groups WHERE id = %s", (ident,))
        if group["owner_id"] is None:
            social_log(conn, user, f"Deleted group {group['name']}")
    return {"id": ident}


@router.post("/groups/{ident}/members")
def add_members(ident: int, data: MembersIn, user=Depends(get_current_user)):
    """Add people to a group, skipping any already in it."""
    with get_db() as conn:
        group = check_group(conn, ident, user)
        if group["owner_id"] is not None and any(not m.gender for m in data.members):
            raise HTTPException(status_code=400, detail="Pick guy or girl for everyone.")
        genders = {key(m.name): m.gender for m in data.members}
        taken = [m["name"] for m in conn.execute(
            "SELECT name FROM guest_group_members WHERE group_id = %s", (ident,)).fetchall()]
        names = new_names([m.name for m in data.members], taken)
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO guest_group_members (group_id, name, gender, added_by) VALUES (%s, %s, %s, %s)",
                [(ident, name, genders[key(name)], user["name"]) for name in names])
        if group["owner_id"] is None and names:
            social_log(conn, user, f"Added {len(names)} to {group['name']}")
    return {"added": len(names), "skipped": len(data.members) - len(names)}


@router.delete("/groups/members/{ident}")
def remove_member(ident: int, user=Depends(get_current_user)):
    """Take someone out of a group."""
    with get_db() as conn:
        member = conn.execute("SELECT group_id FROM guest_group_members WHERE id = %s", (ident,)).fetchone()
        if not member:
            raise HTTPException(status_code=404, detail=GONE)
        check_group(conn, member["group_id"], user)
        conn.execute("DELETE FROM guest_group_members WHERE id = %s", (ident,))
    return {"id": ident}


# ---------- Stats and access ----------

@router.get("/stats/{ident}")
def get_stats(ident: int, user=Depends(require_social_chair)):
    """How a party went: who came, when, and who brought the most."""
    with get_db() as conn:
        get_party(conn, ident)
        guests = conn.execute(
            "SELECT gender, added_by, checked_in FROM party_guests WHERE party_id = %s AND NOT waitlisted",
            (ident,)).fetchall()
        # Check-ins in 15 minute blocks, New York time.
        times = conn.execute(
            """
            SELECT block AS at, count(*)::int AS guests FROM (
                SELECT date_bin('15 minutes', checked_in AT TIME ZONE 'America/New_York',
                                TIMESTAMP '2020-01-01') AS block
                FROM party_guests WHERE party_id = %s AND NOT waitlisted AND checked_in IS NOT NULL
            ) b GROUP BY block ORDER BY block
            """, (ident,)).fetchall()
    came = [g for g in guests if g["checked_in"]]

    def most(rows):
        counts = Counter(g["added_by"] for g in rows)
        best = max(counts.values(), default=0)
        return {"names": sorted(n for n, c in counts.items() if c == best), "count": best}

    def split(rows):
        return {g: sum(r["gender"] == g for r in rows) for g in ("female", "male")}
    return {
        "listed": split(guests), "came": split(came), "times": times, "most": most(came),
        "most_girls": most([g for g in came if g["gender"] == "female"]),
        "most_guys": most([g for g in came if g["gender"] == "male"]),
    }


@router.put("/people/{ident}")
def set_person(ident: int, data: PersonIn, user=Depends(require_social_chair)):
    """Change someone's Social position. Never your own."""
    if ident == user["id"]:
        raise HTTPException(status_code=400, detail="You cannot change your own access")
    with get_db() as conn:
        update(conn, "users", ident, {"social_role": data.social_role})
        name = conn.execute("SELECT name FROM users WHERE id = %s", (ident,)).fetchone()["name"]
        label = {"": "Member", "social": "Social", "hypophetes": "Hypophetes", "chair": "Social Chair"}
        log(conn, user, f"Set {name}'s Social position to {label[data.social_role]}")
    return {"id": ident}
