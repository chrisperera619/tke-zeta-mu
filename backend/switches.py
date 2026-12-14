"""Switching jobs on the Wash/Wait On and House Jobs tabs.

A member asks to take a job someone else has. Nothing changes until an admin approves it.
"""
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel

import house
import wash
from auth import get_current_user, require_admin
from database import get_db
from points import brother_names, log
from wash import bad, check_brothers, my_brother, short, today

router = APIRouter(prefix="/api")

Tab = Literal["wash", "jobs"]
# The start of each tab's table names, its code, and what it's called in messages.
TABS = {"wash": ("wash", wash, "wash and wait on"), "jobs": ("house", house, "house jobs")}


class AnswerIn(BaseModel):
    """Whether an admin approves the switch."""
    approve: bool


def check_switch(conn, tab, spot, brother_id):
    """Make sure the job can still change hands, and that this person can do it."""
    table, code, jobs = TABS[tab]
    calendar = conn.execute(f"SELECT * FROM {table}_calendars WHERE id = %s", (spot["calendar_id"],)).fetchone()
    if spot["brother_id"] == brother_id:
        raise bad("That job is already theirs.")
    if spot["status"] != "planned":
        raise bad("That job was already marked, so it can't be switched.")
    if code.is_off(conn, calendar, spot["day"]):
        raise bad("That's a day off.")
    check_brothers(conn, (brother_id,), calendar, jobs)
    if tab == "wash" and conn.execute(
            """SELECT 1 FROM wash_spots WHERE calendar_id = %s AND day = %s AND meal = %s AND job = %s
               AND brother_id = %s""",
            (spot["calendar_id"], spot["day"], spot["meal"], spot["job"], brother_id)).fetchone():
        raise bad(f"{brother_names(conn, (brother_id,))[brother_id]} is already on that job.")
    return calendar


@router.post("/{tab}/spots/{ident}/request")
def ask_to_switch(tab: Tab, ident: int, user=Depends(get_current_user)):
    """Ask to take a job from whoever has it."""
    table, code, _ = TABS[tab]
    with get_db() as conn:
        me = my_brother(conn, user)
        if not me:
            raise bad("Pick your name first.")
        spot = code.get_spot(conn, ident)
        calendar = check_switch(conn, tab, spot, me)
        if spot["day"] < today(conn):
            raise bad("That day is over.")
        if tab == "jobs" and not conn.execute(
                "SELECT 1 FROM house_roster WHERE calendar_id = %s AND brother_id = %s", (calendar["id"], me)).fetchone():
            raise bad(f"You're not on the {house.HOUSES[calendar['house']]} list. An admin can add you under Admin.")
        conn.execute(f"INSERT INTO {table}_requests (spot_id, brother_id) VALUES (%s, %s) ON CONFLICT DO NOTHING",
                     (ident, me))
    return {"id": ident}


@router.delete("/{tab}/spots/{ident}/request")
def take_back_request(tab: Tab, ident: int, user=Depends(get_current_user)):
    """Cancel your own request."""
    with get_db() as conn:
        conn.execute(f"DELETE FROM {TABS[tab][0]}_requests WHERE spot_id = %s AND brother_id = %s",
                     (ident, my_brother(conn, user)))
    return {"id": ident}


@router.put("/{tab}/spots/{ident}/request/{brother_id}")
def answer_request(tab: Tab, ident: int, brother_id: int, data: AnswerIn, user=Depends(require_admin)):
    """Approve or deny a request. Approving moves the job, and drops everyone else's request for it."""
    table, code, _ = TABS[tab]
    with get_db() as conn:
        spot = code.get_spot(conn, ident)
        if not conn.execute(f"SELECT 1 FROM {table}_requests WHERE spot_id = %s AND brother_id = %s",
                            (ident, brother_id)).fetchone():
            raise bad("That request is gone. Refresh the page.", 404)
        names = brother_names(conn, (brother_id, spot["brother_id"]))
        if data.approve:
            check_switch(conn, tab, spot, brother_id)
            # An admin agreed to this, so they can't just drop it afterwards like one they signed up for.
            extra = ", autofilled = FALSE" if tab == "wash" else ""
            conn.execute(f"UPDATE {table}_spots SET brother_id = %s, self_signed = FALSE{extra} WHERE id = %s",
                         (brother_id, ident))
            conn.execute(f"DELETE FROM {table}_requests WHERE spot_id = %s", (ident,))
        else:
            conn.execute(f"DELETE FROM {table}_requests WHERE spot_id = %s AND brother_id = %s", (ident, brother_id))
        what = f"Wash/Wait On: {wash.describe(spot)}" if tab == "wash" else f"Jobs: {spot['job']} {short(spot['day'])}"
        log(conn, user, f"{what}: {'approved' if data.approve else 'denied'} {names[brother_id]} taking it from {names[spot['brother_id']]}")
    return {"id": ident}
