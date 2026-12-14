"""The Wash/Wait On tab: a calendar of lunch and dinner jobs for each term.

Everyone can see it. Members sign themselves up and say when they've done a job. Admins approve
that, and can change everything. New members go along on their big's jobs instead. Setup and the meal plan are in wash_setup.py.
"""
import random
from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from attendance_points import TODAY
from auth import get_current_user, require_admin
from database import get_db
from points import GONE, TERM_LABELS, brother_names, insert, log
from points_import import normalize
from wash_points import CATEGORY, JOIN, POINTS

router = APIRouter(prefix="/api/wash")

MEALS = ("lunch", "dinner")
JOBS = ("waiton", "wash")
JOB_LABELS = {"waiton": "wait on", "wash": "wash"}
STATUS_LABELS = {"planned": "not marked", "done": "done", "solo": "done solo",
                 "missed": "missed", "excused": "excused"}


class SpotIn(BaseModel):
    day: date
    meal: Literal["lunch", "dinner"]
    job: Literal["waiton", "wash"]


class SignUpIn(SpotIn):
    every_week: bool = False


class AssignIn(SpotIn):
    seat: int = Field(ge=1, le=10)
    brother_id: int | None


class ClaimIn(BaseModel):
    done: bool
    solo: bool = False


class MarkIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=1000)
    # "approve" goes with what each person said: done, or done solo.
    status: Literal["approve", "planned", "done", "solo", "missed", "excused"]


class BrotherIn(BaseModel):
    brother_id: int


class WeekIn(BaseModel):
    week: date


class Pick(SpotIn):
    brother_id: int


class PicksIn(BaseModel):
    week: date
    picks: list[Pick] = Field(min_length=1, max_length=500)


def bad(message, code=400):
    return HTTPException(status_code=code, detail=message)


def today(conn):
    return conn.execute(f"SELECT {TODAY} AS today").fetchone()["today"]


def short(day):
    return f"{day.month}/{day.day}"


def sunday(day):
    return day - timedelta(days=day.isoweekday() % 7)


def check_week(week):
    if sunday(week) != week:
        raise bad("Weeks start on a Sunday.")


def runs(calendar, day, meal):
    """Whether the house has this meal on this date."""
    return (calendar["starts_on"] <= day <= calendar["ends_on"]
            and day.isoweekday() % 7 in calendar[f"{meal}_days"])


def open_calendar(conn, ident):
    """Lock the calendar, so two people can't take the same spot at the same moment."""
    calendar = conn.execute("SELECT * FROM wash_calendars WHERE id = %s FOR UPDATE", (ident,)).fetchone()
    if not calendar:
        raise bad(GONE, 404)
    if calendar["closed"]:
        raise bad(f"{calendar['name']} is closed. An admin can reopen it in Setup.")
    return calendar


def get_spot(conn, ident):
    """Lock the spot's calendar first, then read the spot."""
    found = conn.execute("SELECT calendar_id FROM wash_spots WHERE id = %s", (ident,)).fetchone()
    if found:
        open_calendar(conn, found["calendar_id"])
        found = conn.execute("SELECT * FROM wash_spots WHERE id = %s", (ident,)).fetchone()
    if not found:
        raise bad(GONE, 404)
    return found


def is_off(conn, calendar, day):
    return conn.execute("SELECT 1 FROM wash_days_off WHERE calendar_id = %s AND day = %s",
                        (calendar["id"], day)).fetchone() is not None


def check_meal(calendar, spot):
    if not runs(calendar, spot.day, spot.meal):
        raise bad(f"There's no {spot.meal} on {short(spot.day)} in {calendar['name']}.")


def add_to_job(conn, calendar, spot, brother_id, **extra):
    """Put someone in the first empty seat. Returns False if it's full or they're already on it."""
    taken = conn.execute(
        "SELECT seat, brother_id FROM wash_spots WHERE calendar_id = %s AND day = %s AND meal = %s AND job = %s",
        (calendar["id"], spot.day, spot.meal, spot.job)).fetchall()
    seats = set(range(1, calendar["people_per_job"] + 1)) - {t["seat"] for t in taken}
    if not seats or brother_id in {t["brother_id"] for t in taken}:
        return False
    insert(conn, "wash_spots", {
        "calendar_id": calendar["id"], "day": spot.day, "meal": spot.meal, "job": spot.job,
        "seat": min(seats), "brother_id": brother_id, **extra})
    return True


def check_brothers(conn, ids):
    """New members only do jobs with their big, so they can't be put on one themselves."""
    new = conn.execute("SELECT last_name FROM brothers WHERE id = ANY(%s) AND new_member ORDER BY 1",
                       (list(ids),)).fetchall()
    if new:
        raise bad(f"New members do wash and wait on with their big: {', '.join(n['last_name'] for n in new)}.")


def describe(spot):
    return f"{spot['meal']} {JOB_LABELS[spot['job']]} {short(spot['day'])}"


# ---------- Accounts ----------

def link_account(conn, user_id, brother_id):
    conn.execute("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
    if brother_id is not None:
        name = brother_names(conn, (brother_id,))[brother_id]
        if conn.execute("SELECT 1 FROM users WHERE brother_id = %s AND id <> %s", (brother_id, user_id)).fetchone():
            raise bad(f"Another account is already set up as {name}. An admin can fix that in Setup.")
    changed = conn.execute(
        "UPDATE users SET brother_id = %s WHERE id = %s AND approved = 1 RETURNING name",
        (brother_id, user_id)).fetchone()
    if not changed:
        raise bad("That account is gone or not approved yet.", 404)
    return changed["name"]


def my_brother(conn, user):
    """Who this account is on the brother list, or None if they haven't said."""
    return conn.execute("SELECT brother_id FROM users WHERE id = %s", (user["id"],)).fetchone()["brother_id"]


def find_brother(conn, user):
    """The same, but links the account the first time if exactly one free brother has their full name."""
    me = my_brother(conn, user)
    if me:
        return me
    free = conn.execute(
        """
        SELECT id, first_name, last_name FROM brothers b
        WHERE first_name <> '' AND NOT EXISTS (SELECT 1 FROM users u WHERE u.brother_id = b.id)
        """).fetchall()
    matches = [b["id"] for b in free
               if normalize(f"{b['first_name']} {b['last_name'].split(' (')[0]}") == normalize(user["name"])]
    if len(matches) != 1:
        return None
    link_account(conn, user["id"], matches[0])
    return matches[0]


@router.put("/me")
def pick_name(data: BrotherIn, user=Depends(get_current_user)):
    with get_db() as conn:
        if my_brother(conn, user):
            raise bad("Your account already has a name. Ask an admin to change it in Setup.")
        link_account(conn, user["id"], data.brother_id)
        log(conn, user, f"Wash/Wait On: said they're {brother_names(conn, (data.brother_id,))[data.brother_id]}")
    return {"brother_id": data.brother_id}


# ---------- The page ----------

@router.get("")
def get_wash(calendar: int | None = None, user=Depends(get_current_user)):
    is_admin = user["role"] == "admin"
    with get_db() as conn:
        me, now = find_brother(conn, user), today(conn)
        brothers = conn.execute(
            "SELECT id, last_name, first_name, new_member, big_id FROM brothers ORDER BY lower(last_name)").fetchall()
        calendars = conn.execute("SELECT * FROM wash_calendars ORDER BY starts_on DESC, id DESC").fetchall()
        result = {
            "can_edit": is_admin, "me": me, "today": now, "brothers": brothers,
            "terms": [{"key": key, "label": label} for key, label in TERM_LABELS.items()],
            "calendars": calendars, "calendar": None,
            "claimed": [r["brother_id"] for r in conn.execute(
                "SELECT brother_id FROM users WHERE brother_id IS NOT NULL").fetchall()],
        }
        if is_admin:
            result["accounts"] = conn.execute(
                "SELECT id, name, brother_id FROM users WHERE approved = 1 ORDER BY lower(name)").fetchall()
            # Terms that already have points typed in, because a calendar's points are added on top.
            result["typed_terms"] = [r["term"] for r in conn.execute(
                "SELECT DISTINCT term FROM point_entries WHERE category = %s AND points <> 0", (CATEGORY,)).fetchall()]
        if not calendars:
            return result

        # The one asked for, or the one going on now.
        shown = next((c for c in calendars if c["id"] == calendar), None) or min(
            calendars, key=lambda c: (c["closed"], not c["starts_on"] <= now <= c["ends_on"]))

        def rows(query):
            return conn.execute(query, (shown["id"],)).fetchall()

        result.update(
            calendar=shown,
            spots=rows(f"""SELECT w.id, w.day, w.meal, w.job, w.seat, w.brother_id, w.status, w.claimed_solo,
                           w.autofilled, w.self_signed, {POINTS} AS points
                           FROM {JOIN} WHERE w.calendar_id = %s ORDER BY w.day, w.meal DESC, w.job, w.seat"""),
            meal_plan=[r["brother_id"] for r in rows("SELECT brother_id FROM wash_meal_plan WHERE calendar_id = %s")],
            week_excusals=rows("SELECT week, brother_id FROM wash_week_excusals WHERE calendar_id = %s"),
            days_off=[r["day"] for r in rows("SELECT day FROM wash_days_off WHERE calendar_id = %s")],
            adjustments={r["brother_id"]: r["points"] for r in rows(
                "SELECT brother_id, points FROM wash_adjustments WHERE calendar_id = %s")})
    return result


# ---------- Members ----------

@router.post("/calendars/{ident}/signup")
def sign_up(ident: int, data: SignUpIn, user=Depends(get_current_user)):
    with get_db() as conn:
        me = my_brother(conn, user)
        if not me:
            raise bad("Pick your name first.")
        check_brothers(conn, (me,))
        calendar = open_calendar(conn, ident)
        check_meal(calendar, data)
        if data.day < today(conn):
            raise bad("That day is over.")
        if is_off(conn, calendar, data.day):
            raise bad("There's no wash or wait on that day.")
        if not add_to_job(conn, calendar, data, me, self_signed=True):
            raise bad("That spot was just taken, or you're already on it.")
        added, later = 1, data.day + timedelta(days=7)
        while data.every_week and later <= calendar["ends_on"]:
            if not is_off(conn, calendar, later):
                spot = SpotIn(day=later, meal=data.meal, job=data.job)
                added += add_to_job(conn, calendar, spot, me, self_signed=True)
            later += timedelta(days=7)
    return {"added": added}


@router.delete("/spots/{ident}")
def leave_spot(ident: int, user=Depends(get_current_user)):
    """Members can back out before the day if they signed themselves up. Admins can remove anyone."""
    with get_db() as conn:
        spot = get_spot(conn, ident)
        if user["role"] != "admin":
            if spot["brother_id"] != my_brother(conn, user):
                raise bad("You can only take yourself off.", 403)
            if not spot["self_signed"]:
                raise bad("An admin put you on this one. Ask them to change it.", 403)
            if spot["day"] <= today(conn) or spot["status"] != "planned":
                raise bad("It's too late to take yourself off. Ask an admin.")
        conn.execute("DELETE FROM wash_spots WHERE id = %s", (ident,))
        name = brother_names(conn, (spot["brother_id"],))[spot["brother_id"]]
        log(conn, user, f"Wash/Wait On: took {name} off {describe(spot)}")
    return {"id": ident}


@router.put("/spots/{ident}/claim")
def claim_spot(ident: int, data: ClaimIn, user=Depends(get_current_user)):
    """Say you did it. It doesn't count for points until an admin approves."""
    with get_db() as conn:
        spot = get_spot(conn, ident)
        if spot["brother_id"] != my_brother(conn, user):
            raise bad("You can only mark your own.", 403)
        if spot["status"] not in ("planned", "claimed"):
            raise bad("An admin already marked this one.")
        if spot["day"] > today(conn):
            raise bad("You can mark this once the day comes.")
        conn.execute("UPDATE wash_spots SET status = %s, claimed_solo = %s WHERE id = %s",
                     ("claimed" if data.done else "planned", data.done and data.solo, ident))
    return {"id": ident}


# ---------- Admins ----------

@router.put("/spots/status")
def mark_spots(data: MarkIn, user=Depends(require_admin)):
    with get_db() as conn:
        # Always in the same order, so two admins at once can't get stuck waiting for each other.
        for row in conn.execute("SELECT DISTINCT calendar_id FROM wash_spots WHERE id = ANY(%s) ORDER BY 1",
                                (data.ids,)).fetchall():
            open_calendar(conn, row["calendar_id"])
        now = today(conn)
        spots = conn.execute(
            """SELECT w.*, b.last_name FROM wash_spots w JOIN brothers b ON b.id = w.brother_id
               WHERE w.id = ANY(%s) ORDER BY w.id""", (data.ids,)).fetchall()
        if len(spots) != len(set(data.ids)):
            raise bad(GONE, 404)
        saved = 0
        for spot in spots:
            status = data.status
            if status == "approve":
                if spot["status"] != "claimed":
                    continue  # Another admin already decided, or they took it back.
                status = "solo" if spot["claimed_solo"] else "done"
            if status in ("done", "solo", "missed") and spot["day"] > now:
                raise bad(f"{short(spot['day'])} hasn't happened yet.")
            conn.execute("UPDATE wash_spots SET status = %s, claimed_solo = FALSE WHERE id = %s", (status, spot["id"]))
            log(conn, user, f"Wash/Wait On: {spot['last_name']}, {describe(spot)}: {STATUS_LABELS[status]}")
            saved += 1
    return {"saved": saved}


@router.put("/calendars/{ident}/spot")
def assign_spot(ident: int, data: AssignIn, user=Depends(require_admin)):
    """Put someone in a seat, swap who is in it, or empty it."""
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        check_meal(calendar, data)
        if data.seat > calendar["people_per_job"]:
            raise bad("That job doesn't have that many people.")
        here, result = (ident, data.day, data.meal, data.job), "spot emptied"
        if data.brother_id is not None:
            name = brother_names(conn, (data.brother_id,))[data.brother_id]
            result = f"is {name}"
            check_brothers(conn, (data.brother_id,))
            if conn.execute(
                    """SELECT 1 FROM wash_spots WHERE calendar_id = %s AND day = %s AND meal = %s AND job = %s
                       AND brother_id = %s""", (*here, data.brother_id)).fetchone():
                raise bad(f"{name} is already on that job.")
        conn.execute(
            "DELETE FROM wash_spots WHERE calendar_id = %s AND day = %s AND meal = %s AND job = %s AND seat = %s",
            (*here, data.seat))
        if data.brother_id is not None:
            insert(conn, "wash_spots", {"calendar_id": ident, **data.model_dump()})
        log(conn, user, f"Wash/Wait On: {describe(data.model_dump())} {result}")
    return {"ok": True}


def week_needs(conn, calendar, week):
    """People on the meal plan who are short that week, as {brother_id: how many more they need}."""
    rows = conn.execute(
        """
        SELECT p.brother_id, (SELECT count(*) FROM wash_spots w WHERE w.calendar_id = p.calendar_id
                AND w.brother_id = p.brother_id AND w.day BETWEEN %(week)s::date AND %(week)s::date + 6) AS spots
        FROM wash_meal_plan p JOIN brothers b ON b.id = p.brother_id AND NOT b.new_member
        WHERE p.calendar_id = %(calendar)s AND NOT EXISTS (
            SELECT 1 FROM wash_week_excusals e
            WHERE e.calendar_id = p.calendar_id AND e.week = %(week)s AND e.brother_id = p.brother_id)
        """, {"week": week, "calendar": calendar["id"]}).fetchall()
    return {r["brother_id"]: calendar["per_week"] - r["spots"]
            for r in rows if r["spots"] < calendar["per_week"]}


@router.post("/calendars/{ident}/autofill")
def plan_autofill(ident: int, data: WeekIn, user=Depends(require_admin)):
    """Work out who would go where. Nothing is saved until save_autofill."""
    check_week(data.week)
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        now, needs = today(conn), week_needs(conn, calendar, data.week)
        spots = conn.execute("SELECT * FROM wash_spots WHERE calendar_id = %s", (ident,)).fetchall()
        on_job = {}  # (day, meal, job): who is on it
        for day in (data.week + timedelta(days=n) for n in range(7)):
            if day >= now and not is_off(conn, calendar, day):
                for meal in MEALS:
                    if runs(calendar, day, meal):
                        on_job.update({(day, meal, job): [] for job in JOBS})
        busy, total = set(), {}
        for spot in spots:
            on_job.get((spot["day"], spot["meal"], spot["job"]), []).append(spot["brother_id"])
            busy.add((spot["day"], spot["brother_id"]))
            total[spot["brother_id"]] = total.get(spot["brother_id"], 0) + 1

        # If there isn't room for everyone, people with the fewest so far this term go first.
        people = [person for person, short_by in needs.items() for _ in range(short_by)]
        random.shuffle(people)
        people.sort(key=lambda person: total.get(person, 0))

        picks, left_out = [], []
        for person in people:
            free = [spot for spot, on in on_job.items()
                    if len(on) < calendar["people_per_job"] and (spot[0], person) not in busy]
            if not free:
                left_out.append(person)
                continue
            # Jobs with nobody on them come first.
            fewest = min(len(on_job[spot]) for spot in free)
            spot = random.choice([s for s in free if len(on_job[s]) == fewest])
            on_job[spot].append(person)
            busy.add((spot[0], person))
            picks.append({"day": spot[0], "meal": spot[1], "job": spot[2], "brother_id": person})
    picks.sort(key=lambda p: (p["day"], MEALS.index(p["meal"]), JOBS.index(p["job"])))
    return {"picks": picks, "left_out": left_out,
            "still_open": sum(calendar["people_per_job"] - len(on) for on in on_job.values())}


@router.post("/calendars/{ident}/autofill/save")
def save_autofill(ident: int, data: PicksIn, user=Depends(require_admin)):
    """Save what was previewed. Anyone who signed up, or whose spot was taken, meanwhile is skipped."""
    check_week(data.week)
    added = []
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        now, needs = today(conn), week_needs(conn, calendar, data.week)
        for pick in data.picks:
            if (sunday(pick.day) != data.week or pick.day < now or not runs(calendar, pick.day, pick.meal)
                    or is_off(conn, calendar, pick.day) or needs.get(pick.brother_id, 0) < 1):
                continue
            if add_to_job(conn, calendar, pick, pick.brother_id, autofilled=True):
                needs[pick.brother_id] -= 1
                added.append(pick.brother_id)
        if added:
            log(conn, user, f"Wash/Wait On: autofilled the week of {short(data.week)}: "
                            f"{', '.join(sorted(brother_names(conn, added).values()))}")
    return {"added": len(added), "skipped": len(data.picks) - len(added)}
