"""The Points page: the brother list, typed points, chair positions, housing, importing and the history.

Everyone can see the standings, and only admins can change anything. The rules are in points_calc.py, and
points the website earns by itself are added in attendance_points.py. insert, update, delete and log are
used by the other tabs too.
"""
from typing import Literal

import psycopg
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from attendance_points import all_points, earned_points, linked_columns, typed_points
from auth import get_current_user, is_new_member, require_admin
from database import get_db
from points_calc import CATEGORIES, TERMS, compute
from points_import import ImportProblem, normalize, parse_housing, parse_inputs
from wash_points import clear_away_spots, read_wash, restore_wash

# Any logged-in member can read. Every route that changes something uses require_admin.
router = APIRouter(prefix="/api/points")

Year = Literal["Freshman", "Sophomore", "Junior", "Senior"]
Term = Literal["A", "B", "C", "D", "D_POST"]
Category = Literal[
    "meetings", "ritual", "work_party", "big_house", "small_house",
    "out_of_house", "wash_waiton", "risk", "party_jobs",
]
CATEGORY_LABELS = dict(CATEGORIES)
TERM_LABELS = dict(TERMS)
GONE = "That item no longer exists. Refresh the page."


def points_field(**kwargs):
    """A number of points, within a range that catches typos."""
    return Field(ge=-100000, le=100000, **kwargs)


def name_field():
    """A name that can't be blank."""
    return Field(min_length=1, max_length=80, pattern=r"\S")


class BrotherIn(BaseModel):
    """Everything on someone's row in the brother list."""
    last_name: str = name_field()
    first_name: str = Field(default="", max_length=80)
    school_year: Year
    rush_class: Year
    in_house: bool = False
    new_member: bool = False
    fbps: int = points_field(default=0)
    iqp_term: Literal["", "A", "B", "C", "D"] = ""
    iqp_weeks: int = Field(default=0, ge=0, le=52)
    prev_d_pre: int = points_field(default=0)
    prev_d_post: int = points_field(default=0)


class AwayIn(BaseModel):
    """The term someone is away on IQP, or nothing."""
    iqp_term: Literal["", "A", "B", "C", "D"]


class Entry(BaseModel):
    """The typed points for one person, in one term and column."""
    brother_id: int
    term: Term
    category: Category
    points: int = points_field()


class EntriesIn(BaseModel):
    entries: list[Entry] = Field(min_length=1, max_length=5000)


class AwardIn(BaseModel):
    """The same points for a group of people at once."""
    term: Term
    category: Category
    points: int = points_field()
    brother_ids: list[int] = Field(min_length=1, max_length=1000)


class PositionIn(BaseModel):
    """A chair position, with who holds it and its points for A/B term and C/D term."""
    title: str = name_field()
    ab_brother_id: int | None = None
    ab_points: int = points_field(default=0)
    cd_brother_id: int | None = None
    cd_points: int = points_field(default=0)


class SettingsIn(BaseModel):
    """The numbers the point rules use. See points_calc.py."""
    iqp_rate: float = Field(ge=0, le=1)
    class_factor: float = Field(ge=0, le=10)
    count_ab_positions: bool
    count_cd_positions: bool
    max_capacity: int = Field(ge=0, le=1000)


class RoomIn(BaseModel):
    house: str = name_field()
    name: str = name_field()
    capacity: int = Field(ge=1, le=50)


class AssignIn(BaseModel):
    """Who goes in which room. No room takes them out of the one they have."""
    brother_id: int
    room_id: int | None


class ImportIn(BaseModel):
    """Tabs pasted from the Master Point System spreadsheet."""
    inputs: str = Field(max_length=2_000_000)
    housing: str = Field(default="", max_length=2_000_000)
    replace: bool = False


# Table and column names below always come from this file, never from a request.
def insert(conn, table, values):
    columns = ", ".join(values)
    marks = ", ".join(["%s"] * len(values))
    return conn.execute(
        f"INSERT INTO {table} ({columns}) VALUES ({marks}) RETURNING id", list(values.values())
    ).fetchone()["id"]


def update(conn, table, ident, values):
    """Change one row, or say it's gone if someone else deleted it."""
    assignments = ", ".join(f"{column} = %s" for column in values)
    found = conn.execute(
        f"UPDATE {table} SET {assignments} WHERE id = %s", [*values.values(), ident]).rowcount
    if not found:
        raise HTTPException(status_code=404, detail=GONE)


def delete(conn, table, ident, label):
    """Delete one row, and return its name for the history."""
    row = conn.execute(
        f"DELETE FROM {table} WHERE id = %s RETURNING {label} AS label", (ident,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail=GONE)
    return row["label"]


def log(conn, user, *actions):
    """Add lines to the history that admins see. Call it for anything an admin changes."""
    with conn.cursor() as cur:
        cur.executemany(
            "INSERT INTO points_log (user_name, action) VALUES (%s, %s)",
            [(user["name"], action) for action in actions])


def brother_names(conn, ids):
    """{id: last name} for these people. Also makes sure they all still exist."""
    ids = {ident for ident in ids if ident is not None}
    rows = conn.execute(
        "SELECT id, last_name FROM brothers WHERE id = ANY(%s)", (list(ids),)).fetchall()
    if len(rows) != len(ids):
        raise HTTPException(
            status_code=404, detail="One of those brothers no longer exists. Refresh the page.")
    return {row["id"]: row["last_name"] for row in rows}


def duplicate_name(name):
    """The error for a last name that's taken.

    The spreadsheet tells people apart by last name, so it has to be different.
    """
    return HTTPException(
        status_code=400,
        detail=f'"{name}" is already on the list. Add an initial, like "{name} (J)".')


@router.get("")
def get_points(user=Depends(get_current_user)):
    """Everything the Points page shows, with the totals worked out."""
    # New members can't see ritual. It's left out of the totals too, or they could work it out from those.
    hidden = {"ritual"} if is_new_member(user) else set()
    with get_db() as conn:
        brothers = conn.execute(
            """
            SELECT id, last_name, first_name, school_year, rush_class, in_house, new_member,
                   fbps, iqp_term, iqp_weeks, prev_d_pre, prev_d_post
            FROM brothers
            """).fetchall()
        entries = all_points(conn)
        linked = linked_columns(conn)
        positions = conn.execute("SELECT * FROM positions ORDER BY id").fetchall()
        settings = conn.execute("SELECT * FROM point_settings WHERE id = 1").fetchone()
        rooms = conn.execute("SELECT * FROM rooms ORDER BY id").fetchall()
        assigned = conn.execute("SELECT * FROM room_assignments").fetchall()
    people = compute(brothers, {k: v for k, v in entries.items() if k[2] not in hidden}, positions, settings)
    for person in people:
        for values in (person["breakdown"], *person["terms"].values()):
            for key in hidden:
                del values[key]
    return {
        "can_edit": user["role"] == "admin",
        "categories": [{"key": key, "label": label} for key, label in CATEGORIES if key not in hidden],
        "terms": [{"key": key, "label": label} for key, label in TERMS],
        "brothers": people,
        "linked": [f"{term}:{category}" for term, category in linked if category not in hidden],
        "positions": positions,
        "settings": settings,
        "rooms": rooms,
        "assignments": {r["brother_id"]: r["room_id"] for r in assigned},
    }


@router.post("/brothers")
def add_brother(data: BrotherIn, user=Depends(require_admin)):
    """Add someone to the brother list."""
    values = {**data.model_dump(), "last_name": data.last_name.strip()}
    try:
        with get_db() as conn:
            ident = insert(conn, "brothers", values)
            log(conn, user, f"Added {values['last_name']}")
    except psycopg.errors.UniqueViolation:
        raise duplicate_name(values["last_name"])
    return {"id": ident}


@router.put("/brothers/{ident}")
def edit_brother(ident: int, data: BrotherIn, user=Depends(require_admin)):
    """Change someone's details. Moving out or going on IQP also opens up their room or coming jobs."""
    values = {**data.model_dump(), "last_name": data.last_name.strip()}
    try:
        with get_db() as conn:
            before = conn.execute("SELECT * FROM brothers WHERE id = %s", (ident,)).fetchone()
            update(conn, "brothers", ident, values)
            changes = [
                f"{key.replace('_', ' ')} {before[key]} → {value}"
                for key, value in values.items() if before[key] != value
            ]
            if changes:
                log(conn, user, f"Edited {before['last_name']}: {', '.join(changes)}")
            if not values["in_house"]:
                conn.execute("DELETE FROM room_assignments WHERE brother_id = %s", (ident,))
            clear_away_spots(conn)
    except psycopg.errors.UniqueViolation:
        raise duplicate_name(values["last_name"])
    return {"id": ident}


@router.put("/brothers/{ident}/iqp")
def set_away(ident: int, data: AwayIn, user=Depends(require_admin)):
    """Put someone away on IQP for a term, or bring them back."""
    with get_db() as conn:
        name = brother_names(conn, (ident,))[ident]
        update(conn, "brothers", ident, data.model_dump())
        cleared = clear_away_spots(conn)
        log(conn, user, f"{name} is {f'away on IQP for {TERM_LABELS[data.iqp_term]}' if data.iqp_term else 'not away on IQP'}")
    return {"cleared": cleared}


@router.delete("/brothers/{ident}")
def remove_brother(ident: int, user=Depends(require_admin)):
    """Delete someone from the brother list, and everything that belongs to them."""
    with get_db() as conn:
        name = delete(conn, "brothers", ident, "last_name")
        log(conn, user, f"Removed {name} and all their points")
    return {"id": ident}


@router.put("/entries")
def set_entries(data: EntriesIn, user=Depends(require_admin)):
    """Set term totals. Points the website works out stay separate, so only the difference is stored."""
    with get_db() as conn:
        names = brother_names(conn, {e.brother_id for e in data.entries})
        existing, earned = all_points(conn), earned_points(conn)
        with conn.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO point_entries (brother_id, term, category, points)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (brother_id, term, category) DO UPDATE SET points = EXCLUDED.points
                """,
                [(e.brother_id, e.term, e.category,
                  e.points - earned.get((e.brother_id, e.term, e.category), 0))
                 for e in data.entries])
        log(conn, user, *[
            f"{names[e.brother_id]}: {TERM_LABELS[e.term]} {CATEGORY_LABELS[e.category]} "
            f"{existing.get((e.brother_id, e.term, e.category), 0)} → {e.points}"
            for e in data.entries
        ])
    return {"saved": len(data.entries)}


@router.post("/award")
def award(data: AwardIn, user=Depends(require_admin)):
    """Add points on top of what each person already has in that column."""
    with get_db() as conn:
        names = brother_names(conn, data.brother_ids)
        with conn.cursor() as cur:
            cur.executemany(
                """
                INSERT INTO point_entries (brother_id, term, category, points)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (brother_id, term, category)
                DO UPDATE SET points = point_entries.points + EXCLUDED.points
                """,
                [(ident, data.term, data.category, data.points) for ident in names])
        log(conn, user,
            f"{data.points:+d} {TERM_LABELS[data.term]} {CATEGORY_LABELS[data.category]} for "
            f"{', '.join(sorted(names.values()))}")
    return {"saved": len(names)}


@router.post("/positions")
def add_position(data: PositionIn, user=Depends(require_admin)):
    """Add a chair position."""
    with get_db() as conn:
        brother_names(conn, (data.ab_brother_id, data.cd_brother_id))
        ident = insert(conn, "positions", data.model_dump())
        log(conn, user, f"Added position {data.title}")
    return {"id": ident}


@router.put("/positions/{ident}")
def edit_position(ident: int, data: PositionIn, user=Depends(require_admin)):
    """Change a chair position, who holds it or its points."""
    with get_db() as conn:
        names = brother_names(conn, (data.ab_brother_id, data.cd_brother_id))
        update(conn, "positions", ident, data.model_dump())
        log(conn, user,
            f"Position {data.title}: AB {names.get(data.ab_brother_id, 'empty')} ({data.ab_points}), "
            f"CD {names.get(data.cd_brother_id, 'empty')} ({data.cd_points})")
    return {"id": ident}


@router.delete("/positions/{ident}")
def remove_position(ident: int, user=Depends(require_admin)):
    """Delete a chair position, and the points it gave."""
    with get_db() as conn:
        log(conn, user, f"Removed position {delete(conn, 'positions', ident, 'title')}")
    return {"id": ident}


@router.put("/settings")
def edit_settings(data: SettingsIn, user=Depends(require_admin)):
    """Change the numbers the point rules use. Everyone's totals change right away."""
    with get_db() as conn:
        update(conn, "point_settings", 1, data.model_dump())
        log(conn, user,
            f"Settings: IQP {data.iqp_rate:.2%} per week, class points {data.class_factor:.0%}, "
            f"count AB positions {'on' if data.count_ab_positions else 'off'}, "
            f"count CD positions {'on' if data.count_cd_positions else 'off'}, "
            f"house capacity {data.max_capacity}")
    return {"ok": True}


@router.post("/rooms")
def add_room(data: RoomIn, user=Depends(require_admin)):
    """Add a room to housing."""
    with get_db() as conn:
        ident = insert(conn, "rooms", data.model_dump())
        log(conn, user, f"Added room {data.name}")
    return {"id": ident}


@router.put("/rooms/{ident}")
def edit_room(ident: int, data: RoomIn, user=Depends(require_admin)):
    """Change a room's name, house or how many people it holds."""
    with get_db() as conn:
        update(conn, "rooms", ident, data.model_dump())
        log(conn, user, f"Edited room {data.name} (holds {data.capacity})")
    return {"id": ident}


@router.delete("/rooms/{ident}")
def remove_room(ident: int, user=Depends(require_admin)):
    """Delete a room. Anyone in it goes back to not having one."""
    with get_db() as conn:
        log(conn, user, f"Removed room {delete(conn, 'rooms', ident, 'name')}")
    return {"id": ident}


@router.put("/assignments")
def assign_room(data: AssignIn, user=Depends(require_admin)):
    """Put someone in a room, if they live in the house and it isn't full."""
    with get_db() as conn:
        name = brother_names(conn, (data.brother_id,))[data.brother_id]
        conn.execute("DELETE FROM room_assignments WHERE brother_id = %s", (data.brother_id,))
        if data.room_id is None:
            log(conn, user, f"Housing: {name} left their room")
            return {"ok": True}
        living = conn.execute(
            "SELECT in_house FROM brothers WHERE id = %s", (data.brother_id,)).fetchone()["in_house"]
        if not living:
            raise HTTPException(
                status_code=400, detail=f"{name} isn't marked as living in the house.")
        # Lock the room so two admins can't both take its last spot.
        room = conn.execute(
            "SELECT * FROM rooms WHERE id = %s FOR UPDATE", (data.room_id,)).fetchone()
        if not room:
            raise HTTPException(status_code=404, detail=GONE)
        taken = conn.execute(
            "SELECT count(*) AS n FROM room_assignments WHERE room_id = %s",
            (data.room_id,)).fetchone()["n"]
        if taken >= room["capacity"]:
            raise HTTPException(status_code=400, detail=f"{room['name']} is full.")
        conn.execute(
            "INSERT INTO room_assignments (brother_id, room_id) VALUES (%s, %s)",
            (data.brother_id, data.room_id))
        log(conn, user, f"Housing: {name} picked {room['name']}")
    return {"ok": True}


@router.delete("/assignments")
def clear_assignments(user=Depends(require_admin)):
    """Take everyone out of their rooms, to start housing again."""
    with get_db() as conn:
        conn.execute("DELETE FROM room_assignments")
        log(conn, user, "Housing: cleared every room")
    return {"ok": True}


@router.post("/import")
def import_sheet(data: ImportIn, user=Depends(require_admin)):
    """Preview a pasted spreadsheet, or replace all point data with it when replace is set."""
    with get_db() as conn:
        rooms = conn.execute("SELECT * FROM rooms ORDER BY id").fetchall()
        try:
            brothers, entries, positions, settings, sheet_totals, warnings = parse_inputs(data.inputs)
            housed = parse_housing(data.housing, rooms, brothers) if data.housing.strip() else {}
        except ImportProblem as problem:
            raise HTTPException(status_code=400, detail=str(problem))

        # These three live on other tabs of the sheet, so keep the site's values.
        current = conn.execute("SELECT * FROM point_settings WHERE id = 1").fetchone()
        for key in ("iqp_rate", "class_factor", "max_capacity"):
            settings[key] = current[key]

        # Where the website works out the points itself, it stays in charge of them.
        old_ids = {normalize(b["last_name"]): b["id"]
                   for b in conn.execute("SELECT id, last_name FROM brothers").fetchall()}
        new_members = {r["id"] for r in conn.execute(
            "SELECT id FROM brothers WHERE new_member").fetchall()}
        points_now, typed_now, linked = all_points(conn), typed_points(conn), linked_columns(conn)
        to_store = dict(entries)
        for b in brothers:
            old = old_ids.get(normalize(b["last_name"]))
            b["new_member"] = old in new_members
            for term, category in linked:
                entries[(b["id"], term, category)] = points_now.get((old, term, category), 0)
                to_store[(b["id"], term, category)] = typed_now.get((old, term, category), 0)
        if linked:
            warnings.append(
                "Attendance, wash/wait on and house job points come from the website, so the sheet's numbers for "
                "those were skipped in the terms the website has them for.")

        mismatches = [
            {"name": b["last_name"], "sheet": sheet_totals[b["id"]], "site": b["total"]}
            for b in compute(brothers, entries, positions, settings)
            if b["total"] != sheet_totals[b["id"]]
        ]
        if data.replace:
            marks = conn.execute("SELECT * FROM attendance_marks").fetchall()
            excusals = conn.execute("SELECT * FROM excusals ORDER BY id").fetchall()
            wash = read_wash(conn)
            conn.execute("DELETE FROM positions")
            conn.execute("DELETE FROM brothers")
            new_ids = {
                b["id"]: insert(conn, "brothers", {k: v for k, v in b.items() if k != "id"})
                for b in brothers
            }
            with conn.cursor() as cur:
                cur.executemany(
                    "INSERT INTO point_entries (brother_id, term, category, points) "
                    "VALUES (%s, %s, %s, %s)",
                    [(new_ids[ident], term, category, points)
                     for (ident, term, category), points in to_store.items() if points])
                moved = {old_ids[normalize(b["last_name"])]: new_ids[b["id"]]
                         for b in brothers if normalize(b["last_name"]) in old_ids}
                cur.executemany(
                    "INSERT INTO attendance_marks (session_id, brother_id, status, no_vote) "
                    "VALUES (%s, %s, %s, %s)",
                    [(m["session_id"], moved[m["brother_id"]], m["status"], m["no_vote"])
                     for m in marks if m["brother_id"] in moved])
            for e in excusals:
                if e["brother_id"] in moved:
                    insert(conn, "excusals", {**e, "brother_id": moved[e["brother_id"]]})
            restore_wash(conn, wash, moved)
            clear_away_spots(conn)
            for p in positions:
                insert(conn, "positions", {
                    **p,
                    "ab_brother_id": new_ids.get(p["ab_brother_id"]),
                    "cd_brother_id": new_ids.get(p["cd_brother_id"]),
                })
            update(conn, "point_settings", 1, settings)
            for ident, room_id in housed.items():
                conn.execute(
                    "INSERT INTO room_assignments (brother_id, room_id) VALUES (%s, %s)",
                    (new_ids[ident], room_id))
            # The sheet doesn't list room sizes, so make sure each room fits who is in it.
            conn.execute(
                """
                UPDATE rooms SET capacity = GREATEST(capacity,
                    (SELECT count(*) FROM room_assignments a WHERE a.room_id = rooms.id))
                """)
            log(conn, user,
                f"Imported {len(brothers)} brothers from the spreadsheet, replacing all points")
    return {
        "brothers": len(brothers),
        "positions": len(positions),
        "housed": len(housed),
        "mismatches": mismatches,
        "warnings": warnings,
        "saved": data.replace,
    }


@router.get("/log")
def get_log(user=Depends(require_admin)):
    """The last 300 things that were changed, newest first."""
    with get_db() as conn:
        return conn.execute(
            "SELECT id, created_at, user_name, action FROM points_log ORDER BY id DESC LIMIT 300"
        ).fetchall()
