"""The admin side of the Jobs tab: terms, the jobs themselves, who is in each house, days off and manual points."""
from datetime import date

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from auth import require_admin
from database import get_db
from house import HOUSES, House, open_calendar
from house_tables import DEFAULT_JOBS
from points import Term, brother_names, delete, insert, log, update
from wash import bad, check_brothers, short
from wash_points import clear_away_spots

router = APIRouter(prefix="/api/jobs")


class CalendarIn(BaseModel):
    """A term for one house: its dates, and what a done or missed job is worth."""
    name: str = Field(min_length=1, max_length=60, pattern=r"\S")
    term: Term
    starts_on: date
    ends_on: date
    points_done: int = Field(default=1, ge=0, le=1000)
    points_missed: int = Field(default=-2, ge=-1000, le=0)


class NewCalendarIn(CalendarIn):
    house: House


class ClosedIn(BaseModel):
    closed: bool


class JobIn(BaseModel):
    """A job, and the weekdays it's done on."""
    name: str = Field(min_length=1, max_length=80, pattern=r"\S")
    description: str = Field(default="", max_length=500)
    days: set[int] = Field(min_length=1)


class PeopleIn(BaseModel):
    """Everyone on this house's list."""
    brother_ids: list[int] = Field(max_length=1000)


class DayOffIn(BaseModel):
    day: date
    off: bool


class PointsIn(BaseModel):
    """Extra points an admin gives someone by hand."""
    points: int = Field(ge=-10000, le=10000)


def calendar_values(data):
    """Check a calendar's dates, and tidy it up to save."""
    if data.ends_on < data.starts_on:
        raise bad("The last day has to be after the first day.")
    if (data.ends_on - data.starts_on).days > 200:
        raise bad("That's more than 200 days. Check the years.")
    return {**data.model_dump(), "name": data.name.strip()}


def job_values(data):
    """Check a job's days, and tidy it up to save."""
    days = sorted(data.days & set(range(7)))
    if not days:
        raise bad("Pick at least one day of the week.")
    return {"name": data.name.strip(), "description": data.description.strip(), "days": days}


def title(calendar):
    """A calendar's name for the history, like "Big House A Term"."""
    return f"{HOUSES[calendar['house']]} {calendar['name']}"


def get_job(conn, ident):
    """A job and its calendar, locked so nobody else can change it meanwhile."""
    job = conn.execute("SELECT * FROM house_jobs WHERE id = %s", (ident,)).fetchone()
    if not job:
        raise bad("That job is gone. Refresh the page.", 404)
    return job, open_calendar(conn, job["calendar_id"])


@router.post("/calendars")
def add_calendar(data: NewCalendarIn, user=Depends(require_admin)):
    """Start a term. Jobs and people are copied from that house's last one."""
    values = calendar_values(data)
    with get_db() as conn:
        # Start with the same jobs and people as last time.
        last = conn.execute(
            "SELECT id FROM house_calendars WHERE house = %s ORDER BY starts_on DESC, id DESC LIMIT 1",
            (data.house,)).fetchone()
        ident = insert(conn, "house_calendars", values)
        if last:
            conn.execute(
                """INSERT INTO house_jobs (calendar_id, name, description, days)
                   SELECT %s, name, description, days FROM house_jobs WHERE calendar_id = %s ORDER BY id""",
                (ident, last["id"]))
            conn.execute(
                """INSERT INTO house_roster (calendar_id, brother_id)
                   SELECT %s, r.brother_id FROM house_roster r JOIN brothers b ON b.id = r.brother_id
                   WHERE r.calendar_id = %s AND NOT b.new_member""", (ident, last["id"]))
        else:
            for name, description, days in DEFAULT_JOBS[data.house]:
                insert(conn, "house_jobs", {
                    "calendar_id": ident, "name": name, "description": description, "days": days})
        log(conn, user, f"Added jobs for {title(values)}")
    return {"id": ident}


@router.put("/calendars/{ident}")
def edit_calendar(ident: int, data: CalendarIn, user=Depends(require_admin)):
    """Change a term's name, dates or points. Refuses dates that would drop jobs people have."""
    values = calendar_values(data)
    with get_db() as conn:
        before = open_calendar(conn, ident)
        # Don't quietly drop jobs people have on days this would take away.
        lost = conn.execute(
            "SELECT count(*) AS n FROM house_spots WHERE calendar_id = %s AND day NOT BETWEEN %s AND %s",
            (ident, data.starts_on, data.ends_on)).fetchone()["n"]
        if lost:
            raise bad(f"People have {lost} jobs on days outside those dates. Take them off first.")
        update(conn, "house_calendars", ident, values)
        clear_away_spots(conn)
        log(conn, user, f"Changed jobs for {title({**before, **values})}: {short(data.starts_on)} to "
                        f"{short(data.ends_on)}, points {data.points_done:+d} done, {data.points_missed:+d} missed")
    return {"id": ident}


@router.put("/calendars/{ident}/closed")
def close_calendar(ident: int, data: ClosedIn, user=Depends(require_admin)):
    """Closing keeps the points as they are and stops all changes."""
    with get_db() as conn:
        update(conn, "house_calendars", ident, {"closed": data.closed})
        calendar = conn.execute("SELECT * FROM house_calendars WHERE id = %s", (ident,)).fetchone()
        log(conn, user, f"{'Closed' if data.closed else 'Reopened'} jobs for {title(calendar)}")
    return {"ok": True}


@router.delete("/calendars/{ident}")
def remove_calendar(ident: int, user=Depends(require_admin)):
    """Delete a term, its jobs and all the points from it."""
    with get_db() as conn:
        name = delete(conn, "house_calendars", ident, "name")
        log(conn, user, f"Deleted the jobs calendar {name} and its points")
    return {"id": ident}


@router.post("/calendars/{ident}/jobs")
def add_job(ident: int, data: JobIn, user=Depends(require_admin)):
    """Add a job to a term."""
    values = job_values(data)
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        made = insert(conn, "house_jobs", {"calendar_id": ident, **values})
        log(conn, user, f"{title(calendar)}: added the job {values['name']}")
    return {"id": made}


@router.put("/jobs/{ident}")
def edit_job(ident: int, data: JobIn, user=Depends(require_admin)):
    """People already on it keep their days, even if it isn't done on that weekday anymore."""
    values = job_values(data)
    with get_db() as conn:
        _, calendar = get_job(conn, ident)
        update(conn, "house_jobs", ident, values)
        log(conn, user, f"{title(calendar)}: changed the job {values['name']}")
    return {"id": ident}


@router.delete("/jobs/{ident}")
def remove_job(ident: int, user=Depends(require_admin)):
    """Delete a job, and the points people got from it."""
    with get_db() as conn:
        job, calendar = get_job(conn, ident)
        delete(conn, "house_jobs", ident, "name")
        log(conn, user, f"{title(calendar)}: deleted the job {job['name']} and its points")
    return {"id": ident}


@router.put("/calendars/{ident}/roster")
def set_roster(ident: int, data: PeopleIn, user=Depends(require_admin)):
    """Who lives in this house, or for out of house, who gets jobs."""
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        names = brother_names(conn, data.brother_ids)
        check_brothers(conn, data.brother_ids, calendar, "house jobs")
        other = conn.execute(
            """
            SELECT b.last_name, c.house FROM house_roster r JOIN house_calendars c ON c.id = r.calendar_id
            JOIN brothers b ON b.id = r.brother_id
            WHERE r.brother_id = ANY(%s) AND c.term = %s AND c.house <> %s AND NOT c.closed ORDER BY 1 LIMIT 1
            """, (list(names), calendar["term"], calendar["house"])).fetchone()
        if other:
            raise bad(f"{other['last_name']} is on the {HOUSES[other['house']]} list this term. Take them off that first.")
        # People away on IQP aren't on the form, so leave them as they are for when they're back.
        before = {r["brother_id"] for r in conn.execute(
            """
            DELETE FROM house_roster r USING brothers b
            WHERE r.calendar_id = %s AND b.id = r.brother_id AND b.iqp_term <> %s RETURNING r.brother_id
            """, (ident, calendar["term"])).fetchall()}
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO house_roster (calendar_id, brother_id) VALUES (%s, %s)",
                            [(ident, person) for person in names])
        added = [names[person] for person in names.keys() - before]
        removed = brother_names(conn, before - names.keys()).values()
        for change, people in (("added", added), ("took off", removed)):
            if people:
                log(conn, user, f"{title(calendar)} list: {change} {', '.join(sorted(people))}")
    return {"saved": len(names)}


@router.put("/calendars/{ident}/day-off")
def set_day_off(ident: int, data: DayOffIn, user=Depends(require_admin)):
    """Make a day off, when nobody gains or loses points, or undo that."""
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        if not calendar["starts_on"] <= data.day <= calendar["ends_on"]:
            raise bad("That day isn't in this term.")
        conn.execute(
            "INSERT INTO house_days_off (calendar_id, day) VALUES (%s, %s) ON CONFLICT DO NOTHING"
            if data.off else "DELETE FROM house_days_off WHERE calendar_id = %s AND day = %s", (ident, data.day))
        log(conn, user, f"{title(calendar)}: {short(data.day)} is {'a day off' if data.off else 'back on'}")
    return {"ok": True}


@router.put("/calendars/{ident}/adjustments/{brother_id}")
def adjust_points(ident: int, brother_id: int, data: PointsIn, user=Depends(require_admin)):
    """Extra points, up or down, like the sheet's Manual column."""
    with get_db() as conn:
        calendar = open_calendar(conn, ident)
        name = brother_names(conn, (brother_id,))[brother_id]
        conn.execute("DELETE FROM house_adjustments WHERE calendar_id = %s AND brother_id = %s", (ident, brother_id))
        if data.points:
            conn.execute("INSERT INTO house_adjustments (calendar_id, brother_id, points) VALUES (%s, %s, %s)",
                         (ident, brother_id, data.points))
        log(conn, user, f"{title(calendar)} manual job points for {name}: {data.points:+d}")
    return {"ok": True}
