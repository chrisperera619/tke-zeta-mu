"""The admin side of Wash/Wait On: terms, the meal plan, days off, excusals and manual points."""
from datetime import date

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from auth import require_admin
from database import get_db
from points import Term, brother_names, delete, insert, log, update
from wash import bad, check_brothers, check_week, link_account, open_calendar, runs, short
from wash_points import clear_away_spots

router = APIRouter(prefix="/api/wash")


class CalendarIn(BaseModel):
    """A term: its dates, which days have meals, how many people each job needs, and the points."""
    name: str = Field(min_length=1, max_length=60, pattern=r"\S")
    term: Term
    starts_on: date
    ends_on: date
    lunch_days: set[int]
    dinner_days: set[int]
    people_per_job: int = Field(default=2, ge=1, le=10)
    per_week: int = Field(default=1, ge=0, le=14)
    points_done: int = Field(default=3, ge=0, le=1000)
    points_solo: int = Field(default=6, ge=0, le=1000)
    points_missed: int = Field(default=-6, ge=-1000, le=0)


class AccountIn(BaseModel):
    """Who an account is on the brother list, or nobody."""
    brother_id: int | None


class PeopleIn(BaseModel):
    """Everyone on the meal plan."""
    brother_ids: list[int] = Field(max_length=1000)


class Pair(BaseModel):
    """A new member and their big."""
    brother_id: int
    big_id: int | None


class PairsIn(BaseModel):
    pairs: list[Pair] = Field(min_length=1, max_length=1000)


class PointsIn(BaseModel):
    """Extra points an admin gives someone by hand."""
    points: int = Field(ge=-10000, le=10000)


class DayOffIn(BaseModel):
    day: date
    off: bool


class WeekExcusalIn(BaseModel):
    """Whether someone has to do a job in one week."""
    week: date
    brother_id: int
    excused: bool


class ClosedIn(BaseModel):
    closed: bool


def calendar_values(data):
    """Check a calendar's dates, and tidy it up to save."""
    if data.ends_on < data.starts_on:
        raise bad("The last day has to be after the first day.")
    if (data.ends_on - data.starts_on).days > 200:
        raise bad("That's more than 200 days. Check the years.")
    week = set(range(7))
    return {**data.model_dump(), "name": data.name.strip(),
            "lunch_days": sorted(data.lunch_days & week), "dinner_days": sorted(data.dinner_days & week)}


@router.post("/calendars")
def add_calendar(data: CalendarIn, user=Depends(require_admin)):
    """Start a term. The meal plan is copied from the last one."""
    values = calendar_values(data)
    with get_db() as conn:
        # Start with the same meal plan as last time.
        last = conn.execute(
            "SELECT id FROM wash_calendars ORDER BY starts_on DESC, id DESC LIMIT 1").fetchone()
        ident = insert(conn, "wash_calendars", values)
        if last:
            conn.execute(
                """
                INSERT INTO wash_meal_plan SELECT %s, p.brother_id FROM wash_meal_plan p
                JOIN brothers b ON b.id = p.brother_id WHERE p.calendar_id = %s AND NOT b.new_member
                """, (ident, last["id"]))
        log(conn, user, f"Added Wash/Wait On calendar {values['name']}")
    return {"id": ident}


@router.put("/calendars/{ident}")
def edit_calendar(ident: int, data: CalendarIn, user=Depends(require_admin)):
    """Change a term's setup. Refuses anything that would drop people who are signed up."""
    values = calendar_values(data)
    with get_db() as conn:
        open_calendar(conn, ident)
        # Don't quietly drop people who are signed up for something this would take away.
        spots = conn.execute(
            "SELECT day, meal, seat FROM wash_spots WHERE calendar_id = %s ORDER BY day", (ident,)).fetchall()
        lost = [s for s in spots if not runs(values, s["day"], s["meal"]) or s["seat"] > data.people_per_job]
        if lost:
            raise bad(f"People are signed up for {len(lost)} of the spots that would remove, starting with "
                      f"{lost[0]['meal']} on {short(lost[0]['day'])}. Take them off the calendar first.")
        update(conn, "wash_calendars", ident, values)
        clear_away_spots(conn)
        log(conn, user,
            f"Changed Wash/Wait On calendar {values['name']}: {short(data.starts_on)} to {short(data.ends_on)}, "
            f"points {data.points_done:+d} done, {data.points_solo:+d} solo, {data.points_missed:+d} missed")
    return {"id": ident}


@router.put("/calendars/{ident}/closed")
def close_calendar(ident: int, data: ClosedIn, user=Depends(require_admin)):
    """Closing keeps the points as they are and stops all changes."""
    with get_db() as conn:
        update(conn, "wash_calendars", ident, {"closed": data.closed})
        name = conn.execute("SELECT name FROM wash_calendars WHERE id = %s", (ident,)).fetchone()["name"]
        log(conn, user, f"{'Closed' if data.closed else 'Reopened'} Wash/Wait On calendar {name}")
    return {"ok": True}


@router.delete("/calendars/{ident}")
def remove_calendar(ident: int, user=Depends(require_admin)):
    """Delete a term, its jobs and all the points from it."""
    with get_db() as conn:
        name = delete(conn, "wash_calendars", ident, "name")
        log(conn, user, f"Deleted Wash/Wait On calendar {name} and its points")
    return {"id": ident}


@router.put("/calendars/{ident}/meal-plan")
def set_meal_plan(ident: int, data: PeopleIn, user=Depends(require_admin)):
    """Save who is on the meal plan. They're the ones who have to do wash and wait on."""
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        names = brother_names(conn, data.brother_ids)
        check_brothers(conn, data.brother_ids, calendar)
        # People away on IQP aren't on the form, so leave them as they are for when they're back.
        before = {r["brother_id"] for r in conn.execute(
            """
            DELETE FROM wash_meal_plan p USING brothers b
            WHERE p.calendar_id = %s AND b.id = p.brother_id AND b.iqp_term <> %s RETURNING p.brother_id
            """, (ident, calendar["term"])).fetchall()}
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO wash_meal_plan (calendar_id, brother_id) VALUES (%s, %s)",
                            [(ident, person) for person in names])
        added = [names[person] for person in names.keys() - before]
        removed = brother_names(conn, before - names.keys()).values()
        for change, people in (("added", added), ("took off", removed)):
            if people:
                log(conn, user, f"{calendar['name']} meal plan: {change} {', '.join(sorted(people))}")
    return {"saved": len(names)}


@router.put("/calendars/{ident}/week-excusal")
def excuse_week(ident: int, data: WeekExcusalIn, user=Depends(require_admin)):
    """Someone who doesn't need to sign up this week. Autofill skips them."""
    check_week(data.week)
    with get_db() as conn:
        open_calendar(conn, ident)
        name = brother_names(conn, (data.brother_id,))[data.brother_id]
        conn.execute(
            "INSERT INTO wash_week_excusals (calendar_id, week, brother_id) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING"
            if data.excused else
            "DELETE FROM wash_week_excusals WHERE calendar_id = %s AND week = %s AND brother_id = %s",
            (ident, data.week, data.brother_id))
        log(conn, user, f"Wash/Wait On: {name} {'is' if data.excused else 'is no longer'} excused "
                        f"for the week of {short(data.week)}")
    return {"ok": True}


@router.put("/calendars/{ident}/day-off")
def set_day_off(ident: int, data: DayOffIn, user=Depends(require_admin)):
    """Make a day off, when nobody gains or loses points, or undo that."""
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        if not calendar["starts_on"] <= data.day <= calendar["ends_on"]:
            raise bad("That day isn't in this calendar.")
        conn.execute(
            "INSERT INTO wash_days_off (calendar_id, day) VALUES (%s, %s) ON CONFLICT DO NOTHING"
            if data.off else "DELETE FROM wash_days_off WHERE calendar_id = %s AND day = %s", (ident, data.day))
        log(conn, user, f"Wash/Wait On: {short(data.day)} is {'a day off' if data.off else 'back on'}")
    return {"ok": True}


@router.put("/calendars/{ident}/adjustments/{brother_id}")
def adjust_points(ident: int, brother_id: int, data: PointsIn, user=Depends(require_admin)):
    """Extra points, up or down, like the sheet's Manual column."""
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        name = brother_names(conn, (brother_id,))[brother_id]
        conn.execute("DELETE FROM wash_adjustments WHERE calendar_id = %s AND brother_id = %s", (ident, brother_id))
        if data.points:
            conn.execute("INSERT INTO wash_adjustments (calendar_id, brother_id, points) VALUES (%s, %s, %s)",
                         (ident, brother_id, data.points))
        log(conn, user, f"{calendar['name']} manual wash/wait on points for {name}: {data.points:+d}")
    return {"ok": True}


@router.put("/bigs")
def set_bigs(data: PairsIn, user=Depends(require_admin)):
    """Pair new members with their bigs."""
    with get_db() as conn:
        names = brother_names(conn, [i for p in data.pairs for i in (p.brother_id, p.big_id)])
        new = {r["id"] for r in conn.execute("SELECT id FROM brothers WHERE new_member").fetchall()}
        for pair in data.pairs:
            if pair.brother_id not in new:
                raise bad(f"{names[pair.brother_id]} isn't marked as a new member on the Points page.")
            if pair.big_id in new:
                raise bad(f"{names[pair.big_id]} is a new member, so they can't be a big.")
            conn.execute("UPDATE brothers SET big_id = %s WHERE id = %s", (pair.big_id, pair.brother_id))
        log(conn, user, "Bigs: " + ", ".join(
            f"{names[p.brother_id]} with {names.get(p.big_id, 'nobody')}" for p in data.pairs))
    return {"saved": len(data.pairs)}


@router.put("/accounts/{user_id}")
def set_account(user_id: int, data: AccountIn, user=Depends(require_admin)):
    """Change who an account is on the brother list."""
    with get_db() as conn:
        account = link_account(conn, user_id, data.brother_id)
        name = brother_names(conn, (data.brother_id,)).get(data.brother_id, "nobody")
        log(conn, user, f"{account}'s account is now {name} on the brother list")
    return {"ok": True}
