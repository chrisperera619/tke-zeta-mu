"""House meeting and work party attendance: the events, who was at each one, and what they're worth.

Everyone can see it. Admins can change both, and the pylortes can change work parties. The points are
worked out in attendance_points.py from what's saved here, so they're never typed in twice.
"""
from datetime import date
from typing import Literal

import psycopg
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from attendance_import import parse_attendance
from attendance_points import AWAY, PENDING, POINTS, TODAY, all_points, attendance_points
from auth import can_manage, check_manage, get_current_user, is_new_member, require_manager
from database import get_db
from excusal_rules import apply_excusals, lock_excusals
from points import GONE, TERM_LABELS, Term, brother_names, insert, log, points_field, update
from points_calc import TERMS
from points_import import ImportProblem, normalize

# Any logged-in member can read. Every route that changes something uses require_manager, then
# check_manage, because the pylortes can only change work parties.
router = APIRouter(prefix="/api/attendance")

Kind = Literal["house_meeting", "work_party"]
EventType = Literal["HM", "R", "TH", "O", "WP"]
STATUS_LABELS = {"P": "present", "E": "excused", "I": "IQP", "A": "absent", None: "not on the list"}


class SessionIn(BaseModel):
    """One event: a house meeting, ritual, town hall, work party or other."""
    type: EventType
    held_on: date
    term: Term
    optional: bool = False
    points_override: int | None = points_field(default=None)
    include_new_members: bool = False


class Mark(BaseModel):
    """How one person did: present, excused, IQP or absent."""
    brother_id: int
    status: Literal["P", "E", "I", "A"] | None  # None takes them off this day's list
    no_vote: bool = False


class RollIn(BaseModel):
    """Changes to an event's attendance, and its vote counts if there was a vote."""
    marks: list[Mark] = Field(default=[], max_length=2000)
    votes_for: int | None = Field(default=None, ge=0, le=10000)
    votes_against: int | None = Field(default=None, ge=0, le=10000)
    votes_abstain: int | None = Field(default=None, ge=0, le=10000)


class Rule(BaseModel):
    """What one kind of event is worth when someone is present or absent."""
    type: EventType
    present: int = points_field()
    absent: int = points_field()


class RulesIn(BaseModel):
    rules: list[Rule] = Field(min_length=1, max_length=10)


class ImportIn(BaseModel):
    """Text pasted from the chapter's attendance sheet."""
    text: str = Field(max_length=2_000_000)
    replace: bool = False


def event_name(conn, event_type, held_on):
    """An event's name for messages and the history, like "House Meeting 9/12/2026"."""
    label = conn.execute(
        "SELECT label FROM attendance_rules WHERE type = %s", (event_type,)).fetchone()["label"]
    return f"{label} {held_on.month}/{held_on.day}/{held_on.year}"


def already_exists(data):
    """The error for adding a second event of the same kind on one day."""
    return HTTPException(
        status_code=400,
        detail=f"There's already one of those on {data.held_on.month}/{data.held_on.day}. Open it to edit it.")


def find_session(conn, ident):
    # Locked so two admins saving at once can't overwrite each other halfway.
    session = conn.execute(
        "SELECT * FROM attendance_sessions WHERE id = %s FOR UPDATE", (ident,)).fetchone()
    if not session:
        raise HTTPException(status_code=404, detail=GONE)
    return session


def add_people(conn, ident, new_members):
    """Put everyone (brothers, or just the new members) on the list, starting as absent."""
    conn.execute(
        """
        INSERT INTO attendance_marks (session_id, brother_id, status)
        SELECT %s, id, 'A' FROM brothers WHERE new_member = %s
        ON CONFLICT DO NOTHING
        """, (ident, new_members))


@router.get("/{kind}")
def get_attendance(kind: Kind, user=Depends(get_current_user)):
    """Everything the House Meeting or Work Party page shows. New members don't get rituals."""
    rituals = not is_new_member(user)
    with get_db() as conn:
        rules = conn.execute(
            "SELECT * FROM attendance_rules WHERE kind = %s AND (%s OR category <> 'ritual') ORDER BY position",
            (kind, rituals)).fetchall()
        sessions = conn.execute(
            """
            SELECT s.* FROM attendance_sessions s JOIN attendance_rules r ON r.type = s.type
            WHERE r.kind = %s AND (%s OR r.category <> 'ritual') ORDER BY s.held_on, r.position
            """, (kind, rituals)).fetchall()
        rows = conn.execute(
            f"""
            SELECT m.session_id, m.brother_id, m.status, m.no_vote,
                   {POINTS} AS points, {PENDING} AS pending
            FROM attendance_marks m
            JOIN attendance_sessions s ON s.id = m.session_id
            JOIN attendance_rules r ON r.type = s.type
            JOIN brothers b ON b.id = m.brother_id
            WHERE r.kind = %s AND (%s OR r.category <> 'ritual') AND NOT {AWAY}
            """, (kind, rituals)).fetchall()
        brothers = conn.execute(
            "SELECT id, last_name, first_name, new_member, iqp_term FROM brothers").fetchall()
        today = conn.execute(f"SELECT {TODAY} AS today").fetchone()["today"]
    marks = {session["id"]: {} for session in sessions}
    for r in rows:
        marks[r["session_id"]][r["brother_id"]] = {
            "status": r["status"], "no_vote": r["no_vote"],
            "points": r["points"], "pending": r["pending"],
        }
    return {
        "can_edit": can_manage(user, kind),
        "today": today,
        "terms": [{"key": key, "label": label} for key, label in TERMS],
        "rules": rules,
        "brothers": sorted(brothers, key=lambda b: (b["new_member"], b["last_name"].lower())),
        "sessions": [{**session, "marks": marks[session["id"]]} for session in sessions],
    }


@router.post("/sessions")
def add_session(data: SessionIn, user=Depends(require_manager)):
    """Add an event with everyone marked absent to start with, then apply any excusals already approved for it."""
    check_manage(user, data.type)
    try:
        with get_db() as conn:
            lock_excusals(conn)
            ident = insert(conn, "attendance_sessions", data.model_dump())
            add_people(conn, ident, False)
            if data.include_new_members:
                add_people(conn, ident, True)
            # Excusals can be approved before their event is added.
            apply_excusals(conn, ident)
            log(conn, user, f"Added {event_name(conn, data.type, data.held_on)}")
    except psycopg.errors.UniqueViolation:
        raise already_exists(data)
    return {"id": ident}


@router.put("/sessions/{ident}")
def edit_session(ident: int, data: SessionIn, user=Depends(require_manager)):
    """Change an event's details. Moving it to another day or kind checks the excusals again."""
    try:
        with get_db() as conn:
            lock_excusals(conn)
            before = find_session(conn, ident)
            check_manage(user, before["type"])
            if (before["type"] == "WP") != (data.type == "WP"):
                raise HTTPException(
                    status_code=400, detail="A work party can't be turned into a house meeting.")
            update(conn, "attendance_sessions", ident, data.model_dump())
            if data.include_new_members and not before["include_new_members"]:
                add_people(conn, ident, True)
            elif before["include_new_members"] and not data.include_new_members:
                conn.execute(
                    """
                    DELETE FROM attendance_marks WHERE session_id = %s
                        AND brother_id IN (SELECT id FROM brothers WHERE new_member)
                    """, (ident,))
            moved = (before["type"], before["held_on"]) != (data.type, data.held_on)
            if moved or (data.include_new_members and not before["include_new_members"]):
                apply_excusals(conn, ident)
            changes = [f"{key.replace('_', ' ')} {before[key]} → {value}"
                       for key, value in data.model_dump().items() if before[key] != value]
            if changes:
                log(conn, user,
                    f"Edited {event_name(conn, before['type'], before['held_on'])}: {', '.join(changes)}")
    except psycopg.errors.UniqueViolation:
        raise already_exists(data)
    return {"id": ident}


@router.delete("/sessions/{ident}")
def remove_session(ident: int, user=Depends(require_manager)):
    """Delete an event and its attendance, which also takes away the points it gave."""
    with get_db() as conn:
        session = find_session(conn, ident)
        check_manage(user, session["type"])
        conn.execute("DELETE FROM attendance_sessions WHERE id = %s", (ident,))
        log(conn, user, f"Removed {event_name(conn, session['type'], session['held_on'])} and its attendance")
    return {"id": ident}


@router.put("/sessions/{ident}/roll")
def save_roll(ident: int, data: RollIn, user=Depends(require_manager)):
    """Save only the people who changed, so two admins can take attendance together."""
    with get_db() as conn:
        session = find_session(conn, ident)
        check_manage(user, session["type"])
        names = brother_names(conn, {mark.brother_id for mark in data.marks})
        before = {r["brother_id"]: r["status"] for r in conn.execute(
            "SELECT * FROM attendance_marks WHERE session_id = %s", (ident,)).fetchall()}
        with conn.cursor() as cur:
            cur.executemany(
                "DELETE FROM attendance_marks WHERE session_id = %s AND brother_id = %s",
                [(ident, m.brother_id) for m in data.marks if m.status is None])
            cur.executemany(
                """
                INSERT INTO attendance_marks (session_id, brother_id, status, no_vote)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (session_id, brother_id)
                DO UPDATE SET status = EXCLUDED.status, no_vote = EXCLUDED.no_vote
                """,
                [(ident, m.brother_id, m.status, m.no_vote) for m in data.marks if m.status])
        votes = {key: value for key, value in data.model_dump(exclude={"marks"}).items()
                 if value is not None}
        if votes:
            update(conn, "attendance_sessions", ident, votes)
        changes = [
            f"{names[m.brother_id]} {STATUS_LABELS[before.get(m.brother_id)]} → {STATUS_LABELS[m.status]}"
            for m in data.marks if before.get(m.brother_id) != m.status]
        if changes:
            log(conn, user,
                f"{event_name(conn, session['type'], session['held_on'])}: {', '.join(changes)}")
    return {"saved": len(data.marks)}


@router.put("/rules")
def edit_rules(data: RulesIn, user=Depends(require_manager)):
    """Change what each kind of event is worth. Past events change too."""
    for rule in data.rules:
        check_manage(user, rule.type)
    with get_db() as conn:
        for rule in data.rules:
            label = conn.execute(
                "UPDATE attendance_rules SET present = %s, absent = %s WHERE type = %s RETURNING label",
                (rule.present, rule.absent, rule.type)).fetchone()["label"]
            log(conn, user, f"{label} points: {rule.present:+d} present, {rule.absent:+d} absent")
    return {"ok": True}


@router.post("/{kind}/import")
def import_attendance(kind: Kind, data: ImportIn, user=Depends(require_manager)):
    """Preview a pasted attendance sheet, or save it when replace is set."""
    check_manage(user, "WP" if kind == "work_party" else "HM")
    try:
        events, people = parse_attendance(data.text, kind)
    except ImportProblem as problem:
        raise HTTPException(status_code=400, detail=str(problem))

    with get_db() as conn:
        brothers = conn.execute("SELECT id, last_name FROM brothers").fetchall()
        by_name = {normalize(b["last_name"]): b["id"] for b in brothers}
        rules = {r["type"]: r for r in conn.execute("SELECT * FROM attendance_rules").fetchall()}
        missing = [p["name"] for p in people if normalize(p["name"]) not in by_name]
        people = [{**p, "id": by_name[normalize(p["name"])]}
                  for p in people if normalize(p["name"]) in by_name]
        if not people:
            raise HTTPException(
                status_code=400,
                detail="None of those people are on the website yet. Import the master sheet on the Points page first.")
        lock_excusals(conn)
        before = all_points(conn)

        # Everything is saved here, checked against the sheet, then undone if this is a preview.
        for index, event in enumerate(events):
            earned = {p["marks"][index] for p in people
                      if isinstance(p["marks"][index], int) and p["marks"][index] > 0}
            rule = rules[event["type"]]
            override = earned.pop() if len(earned) == 1 and earned != {rule["present"]} else None
            ident = conn.execute(
                """
                INSERT INTO attendance_sessions (type, held_on, term, points_override)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (held_on, type)
                DO UPDATE SET term = EXCLUDED.term, points_override = EXCLUDED.points_override
                RETURNING id
                """, (event["type"], event["held_on"], event["term"], override)).fetchone()["id"]
            rows = []
            for person in people:
                mark = person["marks"][index]
                if mark is not None:
                    status = "A" if mark == "-" or mark < 0 else "P" if mark > 0 else "E"
                    rows.append((ident, person["id"], status))
            with conn.cursor() as cur:
                # The sheet's summary shows 0 for both Excused and IQP, so keep IQP if it's known.
                cur.executemany(
                    """
                    INSERT INTO attendance_marks (session_id, brother_id, status) VALUES (%s, %s, %s)
                    ON CONFLICT (session_id, brother_id) DO UPDATE SET status =
                        CASE WHEN attendance_marks.status = 'I' AND EXCLUDED.status = 'E'
                             THEN 'I' ELSE EXCLUDED.status END
                    """, rows)
            apply_excusals(conn, ident)

        # The totals typed or imported earlier already include these events, so clear them.
        ids = [p["id"] for p in people]
        columns = {(event["term"], rules[event["type"]]["category"]) for event in events}
        for term, category in columns:
            conn.execute(
                "DELETE FROM point_entries WHERE term = %s AND category = %s AND brother_id = ANY(%s)",
                (term, category, ids))

        # New members are the people who weren't on the list for some of the events.
        new_members = [p for p in people if None in p["marks"]]
        conn.execute("UPDATE brothers SET new_member = TRUE WHERE id = ANY(%s)",
                     ([p["id"] for p in new_members],))
        conn.execute(
            """
            UPDATE attendance_sessions SET include_new_members = TRUE WHERE id IN (
                SELECT m.session_id FROM attendance_marks m
                JOIN brothers b ON b.id = m.brother_id WHERE b.new_member)
            """)

        after, earned = all_points(conn), attendance_points(conn)
        mismatches = [
            {"name": p["name"], "what": f"{TERM_LABELS[term]} {category.replace('_', ' ')}",
             "sheet": sheet, "site": earned.get((p["id"], term, category), 0)}
            for p in people for (term, category), sheet in p["totals"].items()
            if (term, category) in columns and earned.get((p["id"], term, category), 0) != sheet
        ]
        changed = {key[0] for key in before.keys() | after.keys()
                   if before.get(key, 0) != after.get(key, 0)}
        if data.replace:
            log(conn, user, f"Imported {len(events)} {'work parties' if kind == 'work_party' else 'meetings'} "
                            f"for {len(people)} people from the attendance spreadsheet")
        else:
            conn.rollback()
    return {
        "events": len(events),
        "people": len(people),
        "missing": missing,
        "new_members": [p["name"] for p in new_members],
        "mismatches": mismatches,
        "changed": len(changed),
        "saved": data.replace,
    }
