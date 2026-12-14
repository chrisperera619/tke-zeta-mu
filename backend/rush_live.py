"""Live bid voting.

The vote that's happening right now is kept in memory, and only the result is saved to the
database. That lets a whole room vote from their phones at once on a small server. It relies on
the site running as a single process, which is how it's hosted. If the server restarts during a
presentation, the rush chair just starts it again; saved results aren't affected.
"""
import asyncio
import math
import threading
import time
from typing import Literal

from fastapi import APIRouter, Cookie, Depends, HTTPException, Request, Request
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from auth import get_current_user, is_rush_chair, require_rush_chair
from database import get_db

router = APIRouter(prefix="/api/rush/live")

GRACE = 1.0          # seconds a vote can arrive late because of a slow connection
HERE_FOR = 8         # seconds since we last heard from someone before they've left the page
WAIT = 20            # seconds a page waits for news before asking again
REMEMBER_USER = 15   # seconds before checking someone's login again


class Live:
    """What's on the voting screen now. There's only ever one of these, shared by everyone."""
    active = False
    open = False
    round_id = rushee_id = None
    info = {}
    closes = 0.0
    result = ""
    final = None  # the vote counts once voting has closed
    news = 0    # goes up when everyone should hear about a change
    tally = 0   # goes up when only the rush chairs' vote counts changed


live = Live()
lock = threading.RLock()
ballots: dict[int, str] = {}
seen: dict[int, tuple[float, bool]] = {}   # user id: (last heard from, can vote)
users: dict[str, tuple[float, dict]] = {}


class ShowIn(BaseModel):
    """The rushee to put on the screen, and the round they're in."""
    round_id: int
    rushee_id: int


class OpenIn(ShowIn):
    """The same, and how long people have to vote."""
    seconds: int = Field(ge=1, le=600)


class VoteIn(BaseModel):
    """A vote, and who it's for, so a slow tap can't count for the next rushee."""
    rushee_id: int
    vote: Literal["Bid", "No Bid", "Abstain"]


def votes_needed(present):
    """Two thirds of the people present, rounded up."""
    return math.ceil(present * 2 / 3)


def decide(counts, needed):
    """The result, from the votes and how many are needed. Neither side having enough is an abstain."""
    if needed > 0 and counts["Bid"] >= needed:
        return "Bid"
    if needed > 0 and counts["No Bid"] >= needed:
        return "No Bid"
    return "Abstain"


def current_user(request: Request, session_token: str | None = Cookie(default=None)):
    """The logged in account, remembered for a few seconds so a whole room voting doesn't swamp the database."""
    now = time.monotonic()
    known = users.get(session_token)
    if known and now - known[0] < REMEMBER_USER:
        return known[1]
    user = get_current_user(request, session_token)
    if len(users) > 1000:
        users.clear()
    users[session_token] = (now, user)
    return user


def forget_users():
    """Call after changing who can vote or get in, so it counts straight away."""
    users.clear()


def people_here():
    """{user id: whether they can vote} for everyone with the voting page open."""
    cutoff = time.monotonic() - HERE_FOR
    return {ident: can_vote for ident, (at, can_vote) in list(seen.items()) if at > cutoff}


def count_votes():
    """Anyone on the voting page who can vote but hasn't picked counts as abstaining."""
    votes = {ident: "Abstain" for ident, can_vote in people_here().items() if can_vote and live.open}
    votes.update(ballots)
    counts = {"Bid": 0, "No Bid": 0, "Abstain": 0}
    for vote in list(votes.values()):
        counts[vote] += 1
    return counts


def save_decision(conn, round_id, rushee_id, decision):
    """Save the result, for this round and on the rushee."""
    conn.execute("UPDATE rush_round_rushees SET decision = %s WHERE round_id = %s AND rushee_id = %s",
                 (decision, round_id, rushee_id))
    conn.execute("UPDATE rushees SET decision = %s WHERE id = %s", (decision, rushee_id))


def time_is_up():
    """Whether the timer has run out, with a little extra for votes on their way."""
    return live.open and time.monotonic() > live.closes + GRACE


def finish_vote(early=False):
    """Close the vote and save the result. Safe to call from many pages at once."""
    with lock:
        if not (live.open if early else time_is_up()):
            return
        with get_db() as conn:
            row = conn.execute("SELECT present FROM rush_rounds WHERE id = %s", (live.round_id,)).fetchone()
            counts = count_votes()
            result = decide(counts, votes_needed(row["present"] if row else 0))
            save_decision(conn, live.round_id, live.rushee_id, result)
        live.final = counts
        live.open = False
        live.result = result
        live.news += 1


def stop():
    """End the presentation and clear the screen."""
    with lock:
        live.active = live.open = False
        live.round_id = live.rushee_id = None
        live.info = {}
        live.result = ""
        live.final = None
        ballots.clear()
        live.news += 1


def show_rushee(round_id, rushee_id):
    """Put a rushee on the screen with no votes. Voting isn't open yet. Hold `lock` when calling this."""
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT r.name, r.grad_year, r.photo_id, o.number
            FROM rush_round_rushees x JOIN rushees r ON r.id = x.rushee_id
            JOIN rush_rounds o ON o.id = x.round_id
            WHERE x.round_id = %s AND x.rushee_id = %s
            """, (round_id, rushee_id)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="They aren't in that round anymore. Refresh the page.")
    live.active, live.open = True, False
    live.round_id, live.rushee_id, live.info = round_id, rushee_id, row
    live.result = ""
    live.final = None
    ballots.clear()
    live.news += 1


def version(user):
    """A label that changes whenever this person's screen should. Only rush chairs see the votes come in."""
    if is_rush_chair(user):
        return f"{live.news}.{live.tally}.{len(people_here())}"
    return str(live.news)


def snapshot(user):
    """What this person's screen shows now. Only rush chairs get the counts."""
    state = {"version": version(user), "active": live.active, "can_vote": user["can_vote"]}
    if live.active:
        state.update(live.info, round_id=live.round_id, rushee_id=live.rushee_id, open=live.open,
                     seconds_left=max(0, live.closes - time.monotonic()) if live.open else 0,
                     result=live.result, my_vote=ballots.get(user["id"]))
    if is_rush_chair(user):
        state["people"] = len(people_here())
        state["counts"] = live.final or count_votes()
    return state


@router.get("")
async def get_live(request: Request, since: str = "", voting: bool = False,
                   user=Depends(current_user)):
    """Answers as soon as something changes, or after WAIT seconds if nothing does."""
    until = time.monotonic() + WAIT
    while True:
        now = time.monotonic()
        if voting:
            seen[user["id"]] = (now, user["can_vote"])
        if time_is_up():
            await run_in_threadpool(finish_vote)
        if version(user) != since or now > until or await request.is_disconnected():
            return snapshot(user)
        await asyncio.sleep(0.2)


@router.post("/vote")
async def vote(data: VoteIn, user=Depends(current_user)):
    """Vote, or change your vote while it's open."""
    if not user["can_vote"]:
        raise HTTPException(status_code=403, detail="You're marked as not voting. Ask a rush chair to change it.")
    if not live.open or data.rushee_id != live.rushee_id or time.monotonic() > live.closes + GRACE:
        raise HTTPException(status_code=400, detail="Voting is closed.")
    ballots[user["id"]] = data.vote
    live.tally += 1
    return {"vote": data.vote}


@router.post("/show")
def show(data: ShowIn, user=Depends(require_rush_chair)):
    """Start the presentation, or move it to another rushee."""
    with lock:
        if live.open:
            raise HTTPException(status_code=400, detail="Close the vote before moving on.")
        show_rushee(data.round_id, data.rushee_id)
    return snapshot(user)


@router.post("/open")
def open_voting(data: OpenIn, user=Depends(require_rush_chair)):
    """Put a rushee on the screen and start the timer."""
    with lock:
        if live.open:
            raise HTTPException(status_code=400, detail="Voting is already open.")
        show_rushee(data.round_id, data.rushee_id)
        live.closes = time.monotonic() + data.seconds
        live.open = True
    return snapshot(user)


@router.post("/close")
def close_voting(user=Depends(require_rush_chair)):
    """End the vote before the timer does."""
    finish_vote(early=True)
    return snapshot(user)


@router.post("/reset")
def reset_votes(user=Depends(require_rush_chair)):
    """Throw away the votes for the rushee on screen, and the result they gave."""
    with lock:
        if not live.active:
            raise HTTPException(status_code=400, detail="Nothing is being presented.")
        with get_db() as conn:
            save_decision(conn, live.round_id, live.rushee_id, "")
        show_rushee(live.round_id, live.rushee_id)
    return snapshot(user)


@router.post("/end")
def end(user=Depends(require_rush_chair)):
    """End the presentation, saving the vote first if one is open."""
    with lock:
        finish_vote(early=True)
        stop()
    return snapshot(user)
