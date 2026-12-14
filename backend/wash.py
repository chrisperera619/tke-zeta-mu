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
from auth import get_current_user, is_new_member, require_admin
from database import get_db
from points import GONE, TERM_LABELS, brother_names, insert, log
from points_import import normalize
from wash_points import CATEGORY, JOIN, LITTLE_JOIN, LITTLE_POINTS, POINTS, switch_requests

router = APIRouter(prefix="/api/wash")

MEALS = ("lunch", "dinner")
JOBS = ("waiton", "wash")
JOB_LABELS = {"waiton": "wait on", "wash": "wash"}
STATUS_LABELS = {"planned": "not marked", "done": "done", "solo": "done solo",
                 "missed": "missed", "excused": "excused"}


class SpotIn(BaseModel):
    """One job at one meal."""
    day: date
    meal: Literal["lunch", "dinner"]
    job: Literal["waiton", "wash"]


class SignUpIn(SpotIn):
    """A job to sign up for, once or every week for the rest of the term."""
    every_week: bool = False


class AssignIn(SpotIn):
    """Who an admin is putting in a seat, or nobody to leave it open."""
    seat: int = Field(ge=1, le=10)
    brother_id: int | None


class ClaimIn(BaseModel):
    """Whether someone says they did their job, and if they did it alone."""
    done: bool
    solo: bool = False


class Mark(BaseModel):
    """How it went for one person on one job."""
    spot_id: int
    brother_id: int  # Whoever is on the spot, or a new member who is there with them.
    # "approve" goes with what each person said: done, or done solo.
    status: Literal["approve", "planned", "done", "solo", "missed", "excused"]


class MarksIn(BaseModel):
    marks: list[Mark] = Field(min_length=1, max_length=1000)


class BrotherIn(BaseModel):
    brother_id: int


class WeekIn(BaseModel):
    """A week, as the Sunday it starts on."""
    week: date


class Pick(SpotIn):
    """One person in one job, from the autofill preview."""
    brother_id: int


class PicksIn(BaseModel):
    week: date
    picks: list[Pick] = Field(min_length=1, max_length=500)


def bad(message, code=400):
    """An error with a message for the person. `raise` what it returns."""
    return HTTPException(status_code=code, detail=message)


def today(conn):
    """Today's date in New York, which can be different from the server's."""
    return conn.execute(f"SELECT {TODAY} AS today").fetchone()["today"]


def short(day):
    """A date like 9/12."""
    return f"{day.month}/{day.day}"


def sunday(day):
    """The Sunday that starts this date's week."""
    return day - timedelta(days=day.isoweekday() % 7)


def check_week(week):
    """Refuse a week that doesn't start on a Sunday."""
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
        raise bad(f"{calendar['name']} is closed. An admin can reopen it under Admin.")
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
    """Whether an admin made this a day off."""
    return conn.execute("SELECT 1 FROM wash_days_off WHERE calendar_id = %s AND day = %s",
                        (calendar["id"], day)).fetchone() is not None


def check_meal(calendar, spot):
    """Refuse a meal the house doesn't have that day."""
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


def check_brothers(conn, ids, calendar, jobs="wash and wait on"):
    """New members only do jobs with their big, and people on IQP are away, so neither can be put on one."""
    away = conn.execute("SELECT last_name FROM brothers WHERE id = ANY(%s) AND iqp_term = %s ORDER BY 1",
                        (list(ids), calendar["term"])).fetchall()
    if away:
        raise bad(f"Away on IQP this term: {', '.join(a['last_name'] for a in away)}.")
    new = conn.execute("SELECT last_name FROM brothers WHERE id = ANY(%s) AND new_member ORDER BY 1",
                       (list(ids),)).fetchall()
    if new:
        raise bad(f"New members do {jobs} with their big: {', '.join(n['last_name'] for n in new)}.")


def has_little(conn, spot, brother_id):
    """Whether this new member goes along with whoever is on the spot."""
    return conn.execute(
        """
        SELECT 1 FROM brothers b JOIN wash_calendars c ON c.id = %s
        WHERE b.id = %s AND b.new_member AND b.big_id = %s AND b.iqp_term <> c.term
        """, (spot["calendar_id"], brother_id, spot["brother_id"])).fetchone() is not None


def mark_little(conn, spot, brother_id, status):
    """Save how it went for a new member. No row means they haven't been marked."""
    if status == "planned":
        conn.execute("DELETE FROM wash_little_marks WHERE spot_id = %s AND brother_id = %s", (spot["id"], brother_id))
    else:
        conn.execute(
            """INSERT INTO wash_little_marks (spot_id, brother_id, status) VALUES (%s, %s, %s)
               ON CONFLICT (spot_id, brother_id) DO UPDATE SET status = EXCLUDED.status""",
            (spot["id"], brother_id, status))


def little_status(conn, spot, brother_id):
    """How it went for a new member, or "planned" if they haven't been marked."""
    row = conn.execute("SELECT status FROM wash_little_marks WHERE spot_id = %s AND brother_id = %s",
                       (spot["id"], brother_id)).fetchone()
    return row["status"] if row else "planned"


def describe(spot):
    """A job for messages and the history, like "dinner wash 9/12"."""
    return f"{spot['meal']} {JOB_LABELS[spot['job']]} {short(spot['day'])}"


# ---------- Accounts ----------

def link_account(conn, user_id, brother_id):
    """Set who an account is on the brother list. Nobody can have two accounts. Returns the account's name."""
    conn.execute("LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE")
    if brother_id is not None:
        name = brother_names(conn, (brother_id,))[brother_id]
        if conn.execute("SELECT 1 FROM users WHERE brother_id = %s AND id <> %s", (brother_id, user_id)).fetchone():
            raise bad(f"Another account is already set up as {name}. An admin can fix that under Admin.")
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
    """Say who you are on the brother list, if your account isn't set up yet."""
    with get_db() as conn:
        if my_brother(conn, user):
            raise bad("Your account already has a name. Ask an admin to change it under Admin.")
        link_account(conn, user["id"], data.brother_id)
        log(conn, user, f"Wash/Wait On: said they're {brother_names(conn, (data.brother_id,))[data.brother_id]}")
    return {"brother_id": data.brother_id}


# ---------- The page ----------

@router.get("")
def get_wash(calendar: int | None = None, user=Depends(get_current_user)):
    """Everything the Wash/Wait On page shows for one calendar. Admins also get what they need to set it up."""
    is_admin = user["role"] == "admin"
    with get_db() as conn:
        me, now = find_brother(conn, user), today(conn)
        brothers = conn.execute(
            "SELECT id, last_name, first_name, new_member, big_id, iqp_term FROM brothers ORDER BY lower(last_name)").fetchall()
        calendars = conn.execute("SELECT * FROM wash_calendars ORDER BY starts_on DESC, id DESC").fetchall()
        result = {
            "can_edit": is_admin, "view_only": is_new_member(user), "me": me, "today": now, "brothers": brothers,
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
            calendar=shown, requests=switch_requests(conn, "wash", shown["id"], me, is_admin),
            spots=rows(f"""SELECT w.id, w.day, w.meal, w.job, w.seat, w.brother_id, w.status, w.claimed_solo,
                           w.autofilled, w.self_signed, {POINTS} AS points
                           FROM {JOIN} WHERE w.calendar_id = %s ORDER BY w.day, w.meal DESC, w.job, w.seat"""),
            little_marks=rows(f"""SELECT l.spot_id, l.brother_id, l.status, {LITTLE_POINTS} AS points
                                  FROM {LITTLE_JOIN} WHERE w.calendar_id = %s"""),
            meal_plan=[r["brother_id"] for r in rows("SELECT brother_id FROM wash_meal_plan WHERE calendar_id = %s")],
            week_excusals=rows("SELECT week, brother_id FROM wash_week_excusals WHERE calendar_id = %s"),
            days_off=[r["day"] for r in rows("SELECT day FROM wash_days_off WHERE calendar_id = %s")],
            adjustments={r["brother_id"]: r["points"] for r in rows(
                "SELECT brother_id, points FROM wash_adjustments WHERE calendar_id = %s")})
    return result


# ---------- Members ----------

@router.post("/calendars/{ident}/signup")
def sign_up(ident: int, data: SignUpIn, user=Depends(get_current_user)):
    """Sign yourself up. Every week skips days off and jobs that are full."""
    with get_db() as conn:
        me = my_brother(conn, user)
        if not me:
            raise bad("Pick your name first.")
        calendar = open_calendar(conn, ident)
        check_brothers(conn, (me,), calendar)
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
            conn.execute("UPDATE wash_spots SET status = %s, claimed_solo = %s WHERE id = %s",
                         (status, data.done and data.solo, ident))
    return {"id": ident}


# ---------- Admins ----------

@router.put("/spots/status")
def mark_spots(data: MarksIn, user=Depends(require_admin)):
    """Mark brothers, and the new members with them, each with how it went for them."""
    ids = list({m.spot_id for m in data.marks})
    with get_db() as conn:
        # Always in the same order, so two admins at once can't get stuck waiting for each other.
        for row in conn.execute("SELECT DISTINCT calendar_id FROM wash_spots WHERE id = ANY(%s) ORDER BY 1",
                                (ids,)).fetchall():
            open_calendar(conn, row["calendar_id"])
        now = today(conn)
        spots = {s["id"]: s for s in conn.execute("SELECT * FROM wash_spots WHERE id = ANY(%s)", (ids,)).fetchall()}
        if len(spots) != len(ids):
            raise bad(GONE, 404)
        names = brother_names(conn, [m.brother_id for m in data.marks])
        saved = 0
        for mark in data.marks:
            spot, status = spots[mark.spot_id], mark.status
            is_little = mark.brother_id != spot["brother_id"]
            before = little_status(conn, spot, mark.brother_id) if is_little else spot["status"]
            if is_little and before == "planned" and not has_little(conn, spot, mark.brother_id):
                raise bad(f"{names[mark.brother_id]} isn't on that job. Refresh the page.")
            if status == "approve":
                if before != "claimed":
                    continue  # Another admin already decided, or they took it back.
                status = "solo" if spot["claimed_solo"] and not is_little else "done"
            if status in ("done", "solo", "missed") and spot["day"] > now:
                raise bad(f"{short(spot['day'])} hasn't happened yet.")
            if is_little:
                mark_little(conn, spot, mark.brother_id, status)
            else:
                conn.execute("UPDATE wash_spots SET status = %s, claimed_solo = FALSE WHERE id = %s",
                             (status, spot["id"]))
            log(conn, user, f"Wash/Wait On: {names[mark.brother_id]}, {describe(spot)}: {STATUS_LABELS[status]}")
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
            check_brothers(conn, (data.brother_id,), calendar)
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
        WHERE p.calendar_id = %(calendar)s AND b.iqp_term <> %(term)s AND NOT EXISTS (
            SELECT 1 FROM wash_week_excusals e
            WHERE e.calendar_id = p.calendar_id AND e.week = %(week)s AND e.brother_id = p.brother_id)
        """, {"week": week, "calendar": calendar["id"], "term": calendar["term"]}).fetchall()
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
