"""Excusal requests for house meetings, rituals and work parties.

A request is for a date, not for an event, so it can be sent before the event is on the site.
"""
from datetime import date
from typing import Literal

import psycopg
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from attendance_points import TODAY
from auth import can_manage, check_manage, get_current_user, is_new_member, require_manager
from database import get_db
from excusal_rules import apply_excusals, lock_excusals, undo_excusal
from points import GONE, brother_names, insert, log
from points_import import normalize

router = APIRouter(prefix="/api/excusals")

Kind = Literal["house_meeting", "work_party"]
MAX_DAYS_AWAY = 366


class ExcusalIn(BaseModel):
    """A request to be excused from one kind of event on one date."""
    brother_id: int
    type: Literal["HM", "R", "WP"]
    held_on: date
    reason: str = Field(min_length=3, max_length=1000, pattern=r"\S")


class DecisionIn(BaseModel):
    status: Literal["approved", "denied"]


def describe(conn, excusal):
    """What an excusal is for, like "Ritual 9/12/2026"."""
    label = conn.execute(
        "SELECT label FROM attendance_rules WHERE type = %s", (excusal["type"],)).fetchone()["label"]
    day = excusal["held_on"]
    return f"{label} {day.month}/{day.day}/{day.year}"


def likely_brother(user, brothers, own):
    """Guess who on the brother list this account belongs to, to fill in the form."""
    name = normalize(user["name"])
    matches = [b["id"] for b in brothers
               if normalize(f"{b['first_name']} {b['last_name'].split(' (')[0]}") == name]
    if len(matches) == 1:
        return matches[0]
    return own[0]["brother_id"] if own else None


@router.get("/waiting")
def get_waiting(user=Depends(require_manager)):
    """How many requests need a decision on each page, for the pop-up."""
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT r.kind, count(*) AS waiting, max(e.id) AS newest
            FROM excusals e JOIN attendance_rules r ON r.type = e.type
            WHERE e.status = 'pending' GROUP BY r.kind
            """).fetchall()
    return {row["kind"]: {"waiting": row["waiting"], "newest": row["newest"]}
            for row in rows if can_manage(user, row["kind"])}


@router.get("/{kind}")
def get_excusals(kind: Kind, user=Depends(get_current_user)):
    """Members only get their own requests, because reasons can be personal."""
    query = """
        SELECT e.id, e.brother_id, b.last_name, b.first_name, e.type, e.held_on, e.reason, e.status,
               e.submitted_by, e.created_at, e.decided_by,
               EXISTS (SELECT 1 FROM attendance_sessions s
                       WHERE s.type = e.type AND s.held_on = e.held_on) AS on_site
        FROM excusals e
        JOIN brothers b ON b.id = e.brother_id
        JOIN attendance_rules r ON r.type = e.type
        WHERE r.kind = %s"""
    with get_db() as conn:
        mine = conn.execute(
            query + " AND e.user_id = %s AND (%s OR r.category <> 'ritual') ORDER BY e.held_on DESC, e.id DESC",
            (kind, user["id"], not is_new_member(user))).fetchall()
        brothers = conn.execute("SELECT id, last_name, first_name FROM brothers").fetchall()
        own = conn.execute(
            "SELECT brother_id FROM excusals WHERE user_id = %s ORDER BY id DESC LIMIT 1",
            (user["id"],)).fetchall()
        result = {"mine": mine, "me": likely_brother(user, brothers, own)}
        if can_manage(user, kind):
            result["waiting"] = conn.execute(
                query + " AND e.status = 'pending' ORDER BY e.held_on, e.id", (kind,)).fetchall()
            result["decided"] = conn.execute(
                query + " AND e.status <> 'pending' ORDER BY e.decided_at DESC LIMIT 200", (kind,)).fetchall()
    return result


@router.post("")
def submit_excusal(data: ExcusalIn, user=Depends(get_current_user)):
    """Send a request. It waits until an admin, or a pylortes for work parties, decides on it."""
    if data.type == "R" and is_new_member(user):
        raise HTTPException(status_code=403, detail="New members don't have access to that.")
    try:
        with get_db() as conn:
            brother_names(conn, (data.brother_id,))
            today = conn.execute(f"SELECT {TODAY} AS today").fetchone()["today"]
            if abs((data.held_on - today).days) > MAX_DAYS_AWAY:
                raise HTTPException(status_code=400, detail="Check the year on that date.")
            ident = insert(conn, "excusals", {
                **data.model_dump(), "reason": data.reason.strip(),
                "user_id": user["id"], "submitted_by": user["name"],
            })
    except psycopg.errors.UniqueViolation:
        raise HTTPException(
            status_code=400, detail="There's already an excusal for that person on that date.")
    return {"id": ident}


@router.delete("/{ident}")
def delete_excusal(ident: int, user=Depends(get_current_user)):
    """The sender or an admin can delete it. If it was approved, the person isn't excused anymore."""
    with get_db() as conn:
        lock_excusals(conn)
        excusal = conn.execute("SELECT * FROM excusals WHERE id = %s", (ident,)).fetchone()
        if not excusal:
            raise HTTPException(status_code=404, detail=GONE)
        kind = "work_party" if excusal["type"] == "WP" else "house_meeting"
        if not can_manage(user, kind) and excusal["user_id"] != user["id"]:
            raise HTTPException(status_code=403, detail="You can only delete excusals you sent.")
        if excusal["status"] == "approved":
            undo_excusal(conn, excusal)
        conn.execute("DELETE FROM excusals WHERE id = %s", (ident,))
        name = brother_names(conn, (excusal["brother_id"],))[excusal["brother_id"]]
        log(conn, user, f"Deleted excusal ({excusal['status']}): {name}, {describe(conn, excusal)}")
    return {"id": ident}


@router.put("/{ident}/decision")
def decide_excusal(ident: int, data: DecisionIn, user=Depends(require_manager)):
    """Approve or deny a request. Changing the answer later also fixes the attendance."""
    try:
        with get_db() as conn:
            lock_excusals(conn)
            before = conn.execute("SELECT * FROM excusals WHERE id = %s", (ident,)).fetchone()
            if not before:
                raise HTTPException(status_code=404, detail=GONE)
            check_manage(user, before["type"])
            if before["status"] == data.status:
                return {"id": ident}
            conn.execute(
                "UPDATE excusals SET status = %s, decided_by = %s, decided_at = now() WHERE id = %s",
                (data.status, user["name"], ident))
            if data.status == "approved":
                apply_excusals(conn)
            elif before["status"] == "approved":
                undo_excusal(conn, before)
            name = brother_names(conn, (before["brother_id"],))[before["brother_id"]]
            log(conn, user, f"Excusal {data.status}: {name}, {describe(conn, before)}")
    except psycopg.errors.UniqueViolation:
        raise HTTPException(
            status_code=400, detail="There's a newer excusal for that person on that date. Decide on that one.")
    return {"id": ident}
