"""The Jobs tab: big house, small house and out of house jobs for each term.

Everyone can see it. People on a house's list can take open jobs and say when they've done one.
Admins approve that, and can change everything. New members can do jobs with their big, and never
lose points for it. Setup is in house_setup.py.
"""
import random
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from auth import get_current_user, is_new_member, require_admin
from database import get_db
from house_points import JOIN, LITTLE_JOIN, LITTLE_POINTS, POINTS
from points import GONE, TERM_LABELS, brother_names, insert, log
from wash import bad, check_brothers, find_brother, my_brother, short, today
from wash_points import switch_requests

router = APIRouter(prefix="/api/jobs")

House = Literal["big_house", "small_house", "out_of_house"]
HOUSES = {"big_house": "Big House", "small_house": "Small House", "out_of_house": "Out of House"}
STATUS_LABELS = {"planned": "not marked", "done": "done", "missed": "missed", "excused": "excused"}


class SpotIn(BaseModel):
    job_id: int
    day: date


class AssignIn(SpotIn):
    """Who an admin is giving a job to, or nobody to leave it open."""
    brother_id: int | None


class ClaimIn(BaseModel):
    """Whether someone says they did their job."""
    done: bool


class Mark(BaseModel):
    """How it went for one person on one job."""
    spot_id: int
    brother_id: int  # Whoever has the job, or a new member who can do it with them.
    status: Literal["approve", "planned", "done", "missed", "excused"]


class MarksIn(BaseModel):
    marks: list[Mark] = Field(min_length=1, max_length=2000)


class DatesIn(BaseModel):
    """The first and last day to fill or clear."""
    first: date
    last: date


def open_calendar(conn, ident):
    """Lock the calendar, so two people can't take the same job at the same moment."""
    calendar = conn.execute("SELECT * FROM house_calendars WHERE id = %s FOR UPDATE", (ident,)).fetchone()
    if not calendar:
        raise bad(GONE, 404)
    if calendar["closed"]:
        raise bad(f"{calendar['name']} is closed. An admin can reopen it under Admin.")
    return calendar


def get_spot(conn, ident):
    """Lock the spot's calendar first, then read the spot."""
    found = conn.execute("SELECT calendar_id FROM house_spots WHERE id = %s", (ident,)).fetchone()
    if found:
        open_calendar(conn, found["calendar_id"])
        found = conn.execute(
            "SELECT w.*, j.name AS job FROM house_spots w JOIN house_jobs j ON j.id = w.job_id WHERE w.id = %s",
            (ident,)).fetchone()
    if not found:
        raise bad(GONE, 404)
    return found


def check_job(conn, calendar, spot):
    """Make sure this job is done on this day, and return its name."""
    job = conn.execute("SELECT * FROM house_jobs WHERE id = %s AND calendar_id = %s",
                       (spot.job_id, calendar["id"])).fetchone()
    if not job:
        raise bad(GONE, 404)
    if (not calendar["starts_on"] <= spot.day <= calendar["ends_on"]
            or spot.day.isoweekday() % 7 not in job["days"]):
        raise bad(f"{job['name']} isn't done on {short(spot.day)}.")
    return job["name"]


def is_off(conn, calendar, day):
    """Whether an admin made this a day off."""
    return conn.execute("SELECT 1 FROM house_days_off WHERE calendar_id = %s AND day = %s",
                        (calendar["id"], day)).fetchone() is not None


def has_little(conn, spot, brother_id):
    """Whether this new member can do the job with whoever has it."""
    return conn.execute(
        """
        SELECT 1 FROM brothers b JOIN house_calendars c ON c.id = %s
        WHERE b.id = %s AND b.new_member AND b.big_id = %s AND b.iqp_term <> c.term
        """, (spot["calendar_id"], brother_id, spot["brother_id"])).fetchone() is not None


def mark_little(conn, spot, brother_id, status):
    """Save how it went for a new member. No row means they haven't been marked."""
    if status in ("planned", "excused"):  # Nothing to excuse, because it never costs them points.
        conn.execute("DELETE FROM house_little_marks WHERE spot_id = %s AND brother_id = %s",
                     (spot["id"], brother_id))
    else:
        conn.execute(
            """INSERT INTO house_little_marks (spot_id, brother_id, status) VALUES (%s, %s, %s)
               ON CONFLICT (spot_id, brother_id) DO UPDATE SET status = EXCLUDED.status""",
            (spot["id"], brother_id, status))


def little_status(conn, spot, brother_id):
    """How it went for a new member, or "planned" if they haven't been marked."""
    row = conn.execute("SELECT status FROM house_little_marks WHERE spot_id = %s AND brother_id = %s",
                       (spot["id"], brother_id)).fetchone()
    return row["status"] if row else "planned"


# ---------- The page ----------

@router.get("")
def get_jobs(house: House | None = None, calendar: int | None = None, user=Depends(get_current_user)):
    """Everything the House Jobs page shows for one calendar. Admins also get what they need to set it up."""
    is_admin = user["role"] == "admin"
    with get_db() as conn:
        me, now = find_brother(conn, user), today(conn)
        calendars = conn.execute("SELECT * FROM house_calendars ORDER BY starts_on DESC, id DESC").fetchall()

        def current(chosen):
            """The calendar going on now for this house, or the newest."""
            return min((c for c in calendars if c["house"] == chosen), default=None,
                       key=lambda c: (c["closed"], not c["starts_on"] <= now <= c["ends_on"]))

        if house is None:
            # Start on the house they, or their big, have jobs in.
            lists = {r["calendar_id"] for r in conn.execute(
                """SELECT calendar_id FROM house_roster WHERE brother_id = %s
                   OR brother_id = (SELECT big_id FROM brothers WHERE id = %s AND new_member)""", (me, me)).fetchall()}
            mine = [h for h in HOUSES if (c := current(h)) and c["id"] in lists]
            house = mine[0] if mine else next((h for h in HOUSES if current(h)), "big_house")
        shown = next((c for c in calendars if c["id"] == calendar and c["house"] == house), None) or current(house)

        result = {
            "can_edit": is_admin, "view_only": is_new_member(user), "me": me, "today": now, "house": house,
            "houses": [{"key": key, "label": label} for key, label in HOUSES.items()],
            "terms": [{"key": key, "label": label} for key, label in TERM_LABELS.items()],
            "brothers": conn.execute(
                """SELECT id, last_name, first_name, new_member, big_id, iqp_term, in_house
                   FROM brothers ORDER BY lower(last_name)""").fetchall(),
            "claimed": [r["brother_id"] for r in conn.execute(
                "SELECT brother_id FROM users WHERE brother_id IS NOT NULL").fetchall()],
            "calendars": [c for c in calendars if c["house"] == house], "calendar": shown,
        }
        if is_admin:
            # How many jobs need approval in each house's calendar for now.
            waiting = {r["calendar_id"]: r["n"] for r in conn.execute(
                f"""
                SELECT w.calendar_id, count(*) AS n FROM {JOIN}
                WHERE f.day IS NULL AND NOT c.closed AND (w.status = 'claimed' OR EXISTS (
                    SELECT 1 FROM house_little_marks l WHERE l.spot_id = w.id AND l.status = 'claimed')
                    OR w.status = 'planned' AND EXISTS (SELECT 1 FROM house_requests r WHERE r.spot_id = w.id))
                GROUP BY w.calendar_id
                """).fetchall()}
            result["waiting"] = {h: waiting.get(c["id"], 0) if (c := current(h)) else 0 for h in HOUSES}
            # Terms that already have points typed in, because a calendar's points are added on top.
            result["typed_terms"] = [r["term"] for r in conn.execute(
                "SELECT DISTINCT term FROM point_entries WHERE category = %s AND points <> 0", (house,)).fetchall()]
        if not shown:
            return result

        def rows(query):
            return conn.execute(query, (shown["id"],)).fetchall()

        result.update(
            requests=switch_requests(conn, "house", shown["id"], me, is_admin),
            jobs=rows("SELECT id, name, description, days FROM house_jobs WHERE calendar_id = %s ORDER BY id"),
            spots=rows(f"""SELECT w.id, w.job_id, w.day, w.brother_id, w.status, w.self_signed, {POINTS} AS points
                           FROM {JOIN} WHERE w.calendar_id = %s ORDER BY w.day, w.job_id"""),
            little_marks=rows(f"""SELECT l.spot_id, l.brother_id, l.status, {LITTLE_POINTS} AS points
                                  FROM {LITTLE_JOIN} WHERE w.calendar_id = %s"""),
            roster=[r["brother_id"] for r in rows("SELECT brother_id FROM house_roster WHERE calendar_id = %s")],
            days_off=[r["day"] for r in rows("SELECT day FROM house_days_off WHERE calendar_id = %s")],
            adjustments={r["brother_id"]: r["points"] for r in rows(
                "SELECT brother_id, points FROM house_adjustments WHERE calendar_id = %s")})
    return result


# ---------- Members ----------

@router.post("/calendars/{ident}/signup")
def sign_up(ident: int, data: SpotIn, user=Depends(get_current_user)):
    """Take an open job yourself."""
    with get_db() as conn:
        me = my_brother(conn, user)
        if not me:
            raise bad("Pick your name first.")
        calendar = open_calendar(conn, ident)
        check_brothers(conn, (me,), calendar, "house jobs")
        if not conn.execute("SELECT 1 FROM house_roster WHERE calendar_id = %s AND brother_id = %s",
                            (ident, me)).fetchone():
            raise bad(f"You're not on the {HOUSES[calendar['house']]} list. An admin can add you under Admin.")
        check_job(conn, calendar, data)
        if data.day < today(conn):
            raise bad("That day is over.")
        if is_off(conn, calendar, data.day):
            raise bad("There are no jobs that day.")
        if conn.execute("SELECT 1 FROM house_spots WHERE job_id = %s AND day = %s",
                        (data.job_id, data.day)).fetchone():
            raise bad("Someone just took that one.")
        insert(conn, "house_spots", {"calendar_id": ident, **data.model_dump(), "brother_id": me, "self_signed": True})
    return {"ok": True}


@router.delete("/spots/{ident}")
def leave_spot(ident: int, user=Depends(get_current_user)):
    """Members can back out before the day if they took it themselves. Admins can remove anyone."""
    with get_db() as conn:
        spot = get_spot(conn, ident)
        if user["role"] != "admin":
            if spot["brother_id"] != my_brother(conn, user):
                raise bad("You can only take yourself off.", 403)
            if not spot["self_signed"]:
                raise bad("An admin gave you this one. Ask them to change it.", 403)
            if spot["day"] <= today(conn) or spot["status"] != "planned":
                raise bad("It's too late to take yourself off. Ask an admin.")
        conn.execute("DELETE FROM house_spots WHERE id = %s", (ident,))
        name = brother_names(conn, (spot["brother_id"],))[spot["brother_id"]]
        log(conn, user, f"Jobs: took {name} off {spot['job']} {short(spot['day'])}")
    return {"id": ident}


@router.put("/spots/{ident}/claim")
def claim_spot(ident: int, data: ClaimIn, user=Depends(get_current_user)):
    """Say you did it. It doesn't count for points until an admin approves."""
    with get_db() as conn:
        spot = get_spot(conn, ident)
        me = my_brother(conn, user)
        is_little = has_little(conn, spot, me)
        if spot["brother_id"] != me and not is_little:
            raise bad("You can only mark your own.", 403)
        status = little_status(conn, spot, me) if is_little else spot["status"]
        if status not in ("planned", "claimed"):
            raise bad("An admin already marked this one.")
        if spot["day"] > today(conn):
            raise bad("You can mark this once the day comes.")
        status = "claimed" if data.done else "planned"
        if is_little:
            mark_little(conn, spot, me, status)
        else:
            conn.execute("UPDATE house_spots SET status = %s WHERE id = %s", (status, ident))
    return {"id": ident}


# ---------- Admins ----------

@router.put("/spots/status")
def mark_spots(data: MarksIn, user=Depends(require_admin)):
    """Mark brothers, and the new members with them, each with how it went for them."""
    ids = list({m.spot_id for m in data.marks})
    with get_db() as conn:
        # Always in the same order, so two admins at once can't get stuck waiting for each other.
        for row in conn.execute("SELECT DISTINCT calendar_id FROM house_spots WHERE id = ANY(%s) ORDER BY 1",
                                (ids,)).fetchall():
            open_calendar(conn, row["calendar_id"])
        now = today(conn)
        spots = {s["id"]: s for s in conn.execute(
            """SELECT w.*, j.name AS job FROM house_spots w JOIN house_jobs j ON j.id = w.job_id
               WHERE w.id = ANY(%s)""", (ids,)).fetchall()}
        if len(spots) != len(ids):
            raise bad(GONE, 404)
        names = brother_names(conn, [m.brother_id for m in data.marks])
        changes = []
        for mark in data.marks:
            spot, status = spots[mark.spot_id], mark.status
            is_little = mark.brother_id != spot["brother_id"]
            before = little_status(conn, spot, mark.brother_id) if is_little else spot["status"]
            if is_little and before == "planned" and not has_little(conn, spot, mark.brother_id):
                raise bad(f"{names[mark.brother_id]} isn't on that job. Refresh the page.")
            if status == "approve":
                if before != "claimed":
                    continue  # Another admin already decided, or they took it back.
                status = "done"
            if status in ("done", "missed") and spot["day"] > now:
                raise bad(f"{short(spot['day'])} hasn't happened yet.")
            if is_little:
                mark_little(conn, spot, mark.brother_id, status)
            else:
                conn.execute("UPDATE house_spots SET status = %s WHERE id = %s", (status, spot["id"]))
            changes.append(f"{names[mark.brother_id]}, {spot['job']} {short(spot['day'])}: {STATUS_LABELS[status]}")
        if changes:
            log(conn, user, f"Jobs: {'; '.join(changes)}")
    return {"saved": len(changes)}


@router.put("/calendars/{ident}/spot")
def assign_spot(ident: int, data: AssignIn, user=Depends(require_admin)):
    """Give someone a job, or leave it open."""
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        job, result = check_job(conn, calendar, data), "is open"
        if data.brother_id is not None:
            result = f"is {brother_names(conn, (data.brother_id,))[data.brother_id]}"
            check_brothers(conn, (data.brother_id,), calendar, "house jobs")
        conn.execute("DELETE FROM house_spots WHERE job_id = %s AND day = %s", (data.job_id, data.day))
        if data.brother_id is not None:
            insert(conn, "house_spots", {"calendar_id": ident, **data.model_dump()})
        log(conn, user, f"Jobs: {job} {short(data.day)} {result}")
    return {"ok": True}


@router.post("/calendars/{ident}/fill")
def fill_jobs(ident: int, data: DatesIn, user=Depends(require_admin)):
    """Split the open jobs evenly between everyone on the list. Past days are left alone."""
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        people = [r["brother_id"] for r in conn.execute(
            """SELECT r.brother_id FROM house_roster r JOIN brothers b ON b.id = r.brother_id
               WHERE r.calendar_id = %s AND NOT b.new_member AND b.iqp_term <> %s""",
            (ident, calendar["term"])).fetchall()]
        if not people:
            raise bad("Nobody is on this house's list yet. Add people under Admin.")
        jobs = conn.execute("SELECT * FROM house_jobs WHERE calendar_id = %s", (ident,)).fetchall()
        off = {r["day"] for r in conn.execute(
            "SELECT day FROM house_days_off WHERE calendar_id = %s", (ident,)).fetchall()}
        taken, total, that_day = set(), dict.fromkeys(people, 0), {}
        for spot in conn.execute("SELECT * FROM house_spots WHERE calendar_id = %s", (ident,)).fetchall():
            person = spot["brother_id"]
            taken.add((spot["job_id"], spot["day"]))
            total[person] = total.get(person, 0) + 1
            that_day[(spot["day"], person)] = that_day.get((spot["day"], person), 0) + 1

        added = []
        day, last = max(data.first, calendar["starts_on"], today(conn)), min(data.last, calendar["ends_on"])
        while day <= last:
            random.shuffle(jobs)
            for job in jobs:
                if day in off or day.isoweekday() % 7 not in job["days"] or (job["id"], day) in taken:
                    continue
                # Nobody gets two in a day if it can be helped. Then whoever has the fewest goes first.
                person = min(people, key=lambda p: (that_day.get((day, p), 0), total[p], random.random()))
                that_day[(day, person)] = that_day.get((day, person), 0) + 1
                total[person] += 1
                added.append((ident, job["id"], day, person))
            day += timedelta(days=1)
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO house_spots (calendar_id, job_id, day, brother_id) VALUES (%s, %s, %s, %s)", added)
        if added:
            log(conn, user, f"Jobs: filled {len(added)} open jobs in {HOUSES[calendar['house']]} {calendar['name']}")
    return {"added": len(added)}


@router.post("/calendars/{ident}/clear")
def clear_jobs(ident: int, data: DatesIn, user=Depends(require_admin)):
    """Undo filling: open up coming jobs nobody has marked. Ones people took themselves stay."""
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        cleared = len(conn.execute(
            """DELETE FROM house_spots WHERE calendar_id = %s AND status = 'planned' AND NOT self_signed
               AND day BETWEEN %s AND %s RETURNING id""",
            (ident, max(data.first, today(conn)), data.last)).fetchall())
        if cleared:
            log(conn, user, f"Jobs: opened up {cleared} jobs in {HOUSES[calendar['house']]} {calendar['name']}")
    return {"cleared": cleared}
