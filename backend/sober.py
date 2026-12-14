"""Sober Duty on the Social tab: who is sober on each date.

Everyone can see it. Admins and social chairs add dates and change who's on them. Officers and risk
managers are picked at random when a date is added, starting with whoever has done it the least this
school year so it stays even. The Prytanis is always an officer at parties.
"""
import random
import re
from datetime import date
from typing import Literal

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from auth import get_current_user, is_social_chair, require_social_chair
from database import get_db
from points import brother_names, insert, update
from points_import import normalize, read_grid
from sober_tables import term_of, year_start
from social import social_log
from wash import bad, find_brother, short, today

router = APIRouter(prefix="/api/social/sober")

# How many officers, risk managers and sober brothers each kind of night starts with.
TYPES = {"Party": (2, 2, 5), "Social": (1, 2, 0), "Semi": (1, 2, 0), "Bros Only": (1, 2, 0), "Off Night": (1, 2, 0)}
COUNTS = {"officer": "officers", "risk": "risks", "brother": "brothers"}
Role = Literal["officer", "risk", "brother"]


class DateIn(BaseModel):
    """A date that needs people sober, and how many of each."""
    held_on: date
    type: Literal["Party", "Social", "Semi", "Bros Only", "Off Night"]
    notes: str = Field(default="", max_length=100)
    officers: int = Field(ge=0, le=20)
    risks: int = Field(ge=0, le=20)
    brothers: int = Field(ge=0, le=50)


class SpotIn(BaseModel):
    """Who an admin or social chair is putting on a spot, or nobody to open it up."""
    role: Role
    seat: int = Field(ge=1, le=50)
    brother_id: int | None


class PickIn(BaseModel):
    """Which spots to fill at random. `again` starts them over."""
    role: Role
    again: bool = False


class PeopleIn(BaseModel):
    """Who can be picked as an officer or risk manager, now and in the past."""
    prytanis: int | None = None
    exec: list[int] = Field(max_length=100)
    risk: list[int] = Field(max_length=100)
    past_risk: list[int] = Field(max_length=500)
    past_exec: list[int] = Field(default=[], max_length=500)


class PasteIn(BaseModel):
    """Rows copied from the chapter's sober sheet."""
    text: str = Field(min_length=1, max_length=200_000)


def get_date(conn, ident):
    """Lock the date, so two people can't change its spots at the same moment."""
    found = conn.execute("SELECT * FROM sober_dates WHERE id = %s FOR UPDATE", (ident,)).fetchone()
    if not found:
        raise bad("That date no longer exists.", 404)
    return found


def label(night):
    """A date for the history, like "Party on 9/12"."""
    return f"{night['type']} on {short(night['held_on'])}"


def pick(conn, night, role):
    """Fill the open spots for one role at random, taking people with the fewest duties first."""
    spots = conn.execute("SELECT * FROM sober_spots WHERE date_id = %s", (night["id"],)).fetchall()
    taken = {s["seat"] for s in spots if s["role"] == role}
    seats = [seat for seat in range(1, night[COUNTS[role]] + 1) if seat not in taken]
    if not seats:
        return 0
    start = year_start(night["held_on"])
    people = conn.execute(
        """
        SELECT b.id, b.iqp_term, b.new_member, r.role,
               (SELECT count(*) FROM sober_spots s JOIN sober_dates d ON d.id = s.date_id
                WHERE s.brother_id = b.id AND s.role = %s AND d.held_on >= %s AND d.held_on < %s) AS duties
        FROM brothers b LEFT JOIN sober_roles r ON r.brother_id = b.id
        """, (role, start, start.replace(year=start.year + 1))).fetchall()
    on = {s["brother_id"] for s in spots}
    # Officers and risk managers, current or past, and new members don't have to be a sober brother.
    wanted = {"officer": ("prytanis", "exec"), "risk": ("risk",), "brother": (None,)}[role]
    free = [p for p in people if p["role"] in wanted and p["id"] not in on and p["iqp_term"] != term_of(night["held_on"])
            and not (role == "brother" and p["new_member"])]
    random.shuffle(free)
    always = role == "officer" and night["type"] == "Party"
    free.sort(key=lambda p: (not (always and p["role"] == "prytanis"), p["duties"]))
    chosen = list(zip(seats, free))
    with conn.cursor() as cur:
        cur.executemany("INSERT INTO sober_spots (date_id, role, seat, brother_id) VALUES (%s, %s, %s, %s)",
                        [(night["id"], role, seat, person["id"]) for seat, person in chosen])
    return len(chosen)


@router.get("")
def get_sober(user=Depends(get_current_user)):
    """Every date with who is on it, and the people who can be put on one."""
    with get_db() as conn:
        dates = conn.execute("SELECT * FROM sober_dates ORDER BY held_on, id").fetchall()
        spots = conn.execute("SELECT * FROM sober_spots ORDER BY date_id, role, seat").fetchall()
        people = conn.execute(
            """
            SELECT b.id, b.last_name, b.new_member, b.iqp_term, COALESCE(r.role, '') AS role
            FROM brothers b LEFT JOIN sober_roles r ON r.brother_id = b.id ORDER BY lower(b.last_name)
            """).fetchall()
        result = {"can_edit": is_social_chair(user), "me": find_brother(conn, user), "today": today(conn)}
    for night in dates:
        night["term"] = term_of(night["held_on"])
        night["spots"] = []
    by_id = {night["id"]: night for night in dates}
    for spot in spots:
        by_id[spot.pop("date_id")]["spots"].append(spot)
    return {**result, "year_start": year_start(result["today"]), "types": TYPES, "dates": dates, "people": people}


@router.post("/dates")
def add_date(data: DateIn, user=Depends(require_social_chair)):
    """Add a date. Officers and risk managers are picked right away if it isn't in the past."""
    with get_db() as conn:
        night = {**data.model_dump(), "notes": data.notes.strip()}
        night["id"] = insert(conn, "sober_dates", night)
        if night["held_on"] >= today(conn):
            pick(conn, night, "officer")
            pick(conn, night, "risk")
        social_log(conn, user, f"Added sober duty for {label(night)}")
    return {"id": night["id"]}


@router.put("/dates/{ident}")
def edit_date(ident: int, data: DateIn, user=Depends(require_social_chair)):
    """Change a date.

    Extra spots are dropped, and open officer and risk manager spots are filled if it isn't in the past.
    """
    with get_db() as conn:
        before = get_date(conn, ident)
        night = {**data.model_dump(), "notes": data.notes.strip()}
        update(conn, "sober_dates", ident, night)
        night["id"] = ident
        for role, count in COUNTS.items():
            conn.execute("DELETE FROM sober_spots WHERE date_id = %s AND role = %s AND seat > %s",
                         (ident, role, night[count]))
        if night["held_on"] >= today(conn):
            # It may have moved into a term someone is away for.
            away = [b["id"] for b in conn.execute(
                "SELECT id FROM brothers WHERE iqp_term = %s", (term_of(night["held_on"]),)).fetchall()]
            conn.execute("DELETE FROM sober_spots WHERE date_id = %s AND brother_id = ANY(%s)", (ident, away))
            if night["type"] == "Party" and before["type"] != "Party":  # The Prytanis has to be on it now.
                conn.execute("DELETE FROM sober_spots WHERE date_id = %s AND role = 'officer'", (ident,))
            pick(conn, night, "officer")
            pick(conn, night, "risk")
        social_log(conn, user, f"Changed sober duty for {label(night)}")
    return {"id": ident}


@router.delete("/dates/{ident}")
def delete_date(ident: int, user=Depends(require_social_chair)):
    """Delete a date and everyone on it."""
    with get_db() as conn:
        night = get_date(conn, ident)
        conn.execute("DELETE FROM sober_dates WHERE id = %s", (ident,))
        social_log(conn, user, f"Deleted sober duty for {label(night)}")
    return {"id": ident}


@router.put("/dates/{ident}/spot")
def set_spot(ident: int, data: SpotIn, user=Depends(require_social_chair)):
    """Put anyone on a spot, or open it up with no brother_id."""
    with get_db() as conn:
        night = get_date(conn, ident)
        if data.seat > night[COUNTS[data.role]]:
            raise bad("That spot is gone. Refresh the page.")
        conn.execute("DELETE FROM sober_spots WHERE date_id = %s AND role = %s AND seat = %s",
                     (ident, data.role, data.seat))
        name = "Nobody"
        if data.brother_id:
            name = brother_names(conn, (data.brother_id,))[data.brother_id]
            if conn.execute("SELECT 1 FROM brothers WHERE id = %s AND iqp_term = %s",
                            (data.brother_id, term_of(night["held_on"]))).fetchone():
                raise bad(f"{name} is away on IQP that term.")
            if conn.execute("SELECT 1 FROM sober_spots WHERE date_id = %s AND brother_id = %s",
                            (ident, data.brother_id)).fetchone():
                raise bad(f"{name} is already sober that night.")
            conn.execute("INSERT INTO sober_spots (date_id, role, seat, brother_id) VALUES (%s, %s, %s, %s)",
                         (ident, data.role, data.seat, data.brother_id))
        social_log(conn, user, f"{name} is sober ({data.role} {data.seat}) for {label(night)}")
    return {"id": ident}


@router.post("/dates/{ident}/pick")
def pick_spots(ident: int, data: PickIn, user=Depends(require_social_chair)):
    """Fill what's open at random, or with `again`, start that role over."""
    with get_db() as conn:
        night = get_date(conn, ident)
        if data.again:
            conn.execute("DELETE FROM sober_spots WHERE date_id = %s AND role = %s", (ident, data.role))
        picked = pick(conn, night, data.role)
        social_log(conn, user, f"Picked {picked} sober {data.role} spots at random for {label(night)}")
    return {"picked": picked}


@router.put("/people")
def save_people(data: PeopleIn, user=Depends(require_social_chair)):
    """Save the exec board and risk managers. Spots already filled don't change."""
    rows = [(data.prytanis, "prytanis")] if data.prytanis else []
    rows += [(ident, role) for role in ("exec", "past_exec", "risk", "past_risk") for ident in getattr(data, role)]
    if len({ident for ident, _ in rows}) != len(rows):
        raise bad("Someone is on more than one list.")
    with get_db() as conn:
        brother_names(conn, [ident for ident, _ in rows])
        conn.execute("DELETE FROM sober_roles")
        with conn.cursor() as cur:
            cur.executemany("INSERT INTO sober_roles (brother_id, role) VALUES (%s, %s)", rows)
        social_log(conn, user, "Changed the exec board and risk managers for sober duty")
    return {"saved": len(rows)}


def read_date(text, start):
    """A date like 12/5/26. Without a year, it's in the school year that begins on `start`."""
    found = re.fullmatch(r"(\d{1,2})/(\d{1,2})(?:/(\d{4}|\d{2}))?", text.strip())
    if not found:
        return None
    month, day = int(found[1]), int(found[2])
    year = int(found[3]) if found[3] else start.year + (month < start.month)
    try:
        return date(year + 2000 if year < 100 else year, month, day)
    except ValueError:
        return None


@router.post("/paste")
def paste_dates(data: PasteIn, user=Depends(require_social_chair)):
    """Add rows copied from the sober sheet: date, type, status, notes, 2 risks, 2 officers, then brothers."""
    types = {name.lower(): name for name in TYPES}
    added, skipped, problems = 0, 0, []
    with get_db() as conn:
        conn.execute("LOCK TABLE sober_dates IN SHARE ROW EXCLUSIVE MODE")
        ids = {normalize(b["last_name"]): b["id"] for b in conn.execute("SELECT id, last_name FROM brothers").fetchall()}
        have = {row["held_on"] for row in conn.execute("SELECT held_on FROM sober_dates").fetchall()}
        start = year_start(today(conn))
        for row in read_grid(data.text):
            row = [cell.strip() for cell in row]
            at = next((i for i in (0, 1) if i < len(row) and read_date(row[i], start)), None)
            if at is None:
                continue
            held_on, row = read_date(row[at], start), row[at + 1:] + [""] * 8
            kind = types.get(row[0].lower())
            if not kind:
                problems.append(f'{short(held_on)}: "{row[0]}" isn\'t a type of night, so it was left out')
                continue
            if held_on in have:
                skipped += 1
                continue
            have.add(held_on)
            on, seats = set(), []
            groups = {"risk": row[3:5], "officer": row[5:7], "brother": row[7:]}
            for role, names in groups.items():
                names = [name for name in names if name]
                for name in names:
                    ident = ids.get(normalize(name))
                    if not ident or ident in on:
                        problems.append(f"{short(held_on)}: {name} {'is on it twice' if ident else 'was not found'}")
                        continue
                    on.add(ident)
                    seats.append((role, sum(s[0] == role for s in seats) + 1, ident))
                groups[role] = len(names)
            # Leave room for the usual number of people, unless the night is over.
            usual = TYPES[kind] if held_on >= today(conn) else (0, 0, 0)
            night = insert(conn, "sober_dates", {
                "held_on": held_on, "type": kind, "notes": row[2][:100], "officers": max(groups["officer"], usual[0]),
                "risks": max(groups["risk"], usual[1]), "brothers": max(groups["brother"], usual[2])})
            with conn.cursor() as cur:
                cur.executemany("INSERT INTO sober_spots (date_id, role, seat, brother_id) VALUES (%s, %s, %s, %s)",
                                [(night, *seat) for seat in seats])
            added += 1
        if not added and not skipped:
            raise bad("No dates were found. Copy the rows from the sheet, starting at the Date column. "
                      + " ".join(problems[:3]))
        social_log(conn, user, f"Pasted {added} sober duty dates")
    return {"added": added, "skipped": skipped, "problems": problems}
