"""Rushees, ratings, interviews, voting rounds and bid giveouts. Live voting is in rush_live.py.

Any member can add and edit rushees, rate and comment. Interviewers fill in interviews. Rush
chairs run everything else.
"""
import csv
import io
import re
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

import rush_live
from attendance_points import TODAY
from auth import (get_current_user, is_interviewer, is_rush_chair, require_interviewer,
                  require_rush_chair)
from database import get_db
from photos import PhotoIn, delete_with_photo, replace_photo
from points import GONE, insert, log, update

router = APIRouter(prefix="/api/rush")

Decision = Literal["", "Bid", "No Bid", "Abstain"]
INTERVIEWED = "EXISTS (SELECT 1 FROM rush_answers a WHERE a.rushee_id = r.id)"


class RusheeIn(BaseModel):
    """What we know about a rushee."""
    name: str = Field(min_length=1, max_length=100, pattern=r"\S")
    grad_year: str = Field(default="", max_length=20)
    major: str = Field(default="", max_length=120)
    hometown: str = Field(default="", max_length=120)
    dorm: str = Field(default="", max_length=120)
    phone: str = Field(default="", max_length=40)
    grades: str = Field(default="", max_length=200)
    description: str = Field(default="", max_length=3000)


class RatingIn(BaseModel):
    stars: int = Field(ge=1, le=5)


class NoteIn(BaseModel):
    """A brother's comment, or a note from their interview."""
    kind: Literal["comment", "interview"]
    body: str = Field(min_length=1, max_length=2000, pattern=r"\S")


class AnswersIn(BaseModel):
    """{question id: answer} from an interview."""
    answers: dict[int, str] = Field(max_length=200)


class DecisionIn(BaseModel):
    decision: Decision


class Question(BaseModel):
    """An interview question. A new one has no id yet."""
    id: int | None = None
    prompt: str = Field(min_length=1, max_length=300, pattern=r"\S")


class QuestionsIn(BaseModel):
    questions: list[Question] = Field(min_length=1, max_length=50)


class RoundIn(BaseModel):
    """A voting round: its number, date and how many people are there."""
    number: str = Field(min_length=1, max_length=20, pattern=r"\S")
    held_on: date
    present: int = Field(ge=1, le=500)


class OrderIn(BaseModel):
    """Rushees, in the order they should be in."""
    rushee_ids: list[int] = Field(max_length=1000)


class GiveoutIn(BaseModel):
    """Who is driving out to give a bid."""
    driver: str = Field(default="", max_length=80)
    brother2: str = Field(default="", max_length=80)
    brother3: str = Field(default="", max_length=80)


class PersonIn(BaseModel):
    """A member's Rush access, and whether they vote on bids."""
    rush_role: Literal["", "interviewer", "chair"] | None = None
    can_vote: bool | None = None


def format_phone(text):
    """A 10 digit number as (508) 555-0123. Anything else is left how it was typed."""
    digits = re.sub(r"\D", "", text)
    if len(digits) == 11 and digits.startswith("1"):
        digits = digits[1:]
    return f"({digits[:3]}) {digits[3:6]}-{digits[6:]}" if len(digits) == 10 else text.strip()


def cleaned(data):
    """Tidy up a rushee's details to save."""
    values = {key: value.strip() for key, value in data.model_dump().items()}
    values["phone"] = format_phone(values["phone"])
    return values


def get_rushees(conn, user_id, ident=None):
    """Rushees with their ratings, including this person's own. Just one if given an ident."""
    return conn.execute(
        f"""
        SELECT r.*, {INTERVIEWED} AS interviewed,
               COALESCE(s.average, 0)::float AS average, COALESCE(s.ratings, 0)::int AS ratings, s.mine,
               (SELECT count(*) FROM rush_notes n WHERE n.rushee_id = r.id AND n.kind = 'comment')::int AS comments
        FROM rushees r LEFT JOIN (
            SELECT rushee_id, avg(stars) AS average, count(*) AS ratings,
                   max(stars) FILTER (WHERE user_id = %s) AS mine
            FROM rush_ratings GROUP BY rushee_id
        ) s ON s.rushee_id = r.id
        WHERE %s::int IS NULL OR r.id = %s
        ORDER BY lower(r.name), r.id
        """, (user_id, ident, ident)).fetchall()


def get_rounds(conn):
    """Every voting round, with its rushees in order and how many votes a decision needs."""
    rounds = conn.execute("SELECT * FROM rush_rounds ORDER BY held_on, id").fetchall()
    members = conn.execute("SELECT * FROM rush_round_rushees ORDER BY position, rushee_id").fetchall()
    for item in rounds:
        item["needed"] = rush_live.votes_needed(item["present"])
        item["rushees"] = [{"id": m["rushee_id"], "decision": m["decision"]}
                           for m in members if m["round_id"] == item["id"]]
    return rounds


def get_questions(conn):
    """The interview questions being asked now."""
    return conn.execute("SELECT id, prompt FROM rush_questions WHERE active ORDER BY position, id").fetchall()


@router.get("")
def get_rush(user=Depends(get_current_user)):
    """Everything the Rush page shows. Rush chairs also get the giveouts and everyone's access."""
    with get_db() as conn:
        result = {
            "rushees": get_rushees(conn, user["id"]),
            "rounds": get_rounds(conn),
            "questions": get_questions(conn),
            "today": conn.execute(f"SELECT {TODAY} AS today").fetchone()["today"],
            "me": user["id"], "can_vote": user["can_vote"],
            "is_chair": is_rush_chair(user), "is_interviewer": is_interviewer(user),
        }
        if is_rush_chair(user):
            result["giveouts"] = conn.execute("SELECT * FROM rush_giveouts").fetchall()
            result["people"] = conn.execute(
                "SELECT id, name, email, role, rush_role, can_vote FROM users WHERE approved = 1 ORDER BY lower(name)"
            ).fetchall()
    return result


# ---------- Rushees ----------

@router.get("/rushees/{ident}")
def get_rushee(ident: int, user=Depends(get_current_user)):
    """One rushee with their comments, interview notes and answers."""
    with get_db() as conn:
        found = get_rushees(conn, user["id"], ident)
        if not found:
            raise HTTPException(status_code=404, detail=GONE)
        notes = conn.execute(
            "SELECT * FROM rush_notes WHERE rushee_id = %s ORDER BY id", (ident,)).fetchall()
        answers = conn.execute(
            "SELECT question_id, answer FROM rush_answers WHERE rushee_id = %s", (ident,)).fetchall()
    for note in notes:
        note["can_delete"] = is_rush_chair(user) or note.pop("user_id") == user["id"]
    return {**found[0], "notes": notes, "answers": {a["question_id"]: a["answer"] for a in answers}}


@router.post("/rushees")
def add_rushee(data: RusheeIn, user=Depends(get_current_user)):
    """Add a rushee. Any member can."""
    with get_db() as conn:
        return {"id": insert(conn, "rushees", {**cleaned(data), "added_by": user["name"]})}


@router.put("/rushees/{ident}")
def edit_rushee(ident: int, data: RusheeIn, user=Depends(get_current_user)):
    """Change a rushee's details. Any member can."""
    with get_db() as conn:
        update(conn, "rushees", ident, cleaned(data))
    return {"id": ident}


@router.delete("/rushees/{ident}")
def delete_rushee(ident: int, user=Depends(require_rush_chair)):
    """Delete a rushee and their photo. If they're on the voting screen, that stops too."""
    with get_db() as conn:
        delete_with_photo(conn, "rushees", ident)
    if rush_live.live.rushee_id == ident:
        rush_live.stop()
    return {"id": ident}


@router.put("/rushees/{ident}/photo")
def set_photo(ident: int, data: PhotoIn, user=Depends(get_current_user)):
    """Add or change a rushee's photo."""
    with get_db() as conn:
        return replace_photo(conn, "rush", "rushees", ident, data)


def check_rushee(conn, ident):
    """Refuse if this rushee was deleted."""
    if not conn.execute("SELECT 1 FROM rushees WHERE id = %s", (ident,)).fetchone():
        raise HTTPException(status_code=404, detail=GONE)


@router.put("/rushees/{ident}/rating")
def rate(ident: int, data: RatingIn, user=Depends(get_current_user)):
    """Give a rushee 1 to 5 stars, or change what you gave. Returns the new average."""
    with get_db() as conn:
        check_rushee(conn, ident)
        conn.execute(
            """
            INSERT INTO rush_ratings (rushee_id, user_id, stars) VALUES (%s, %s, %s)
            ON CONFLICT (rushee_id, user_id) DO UPDATE SET stars = EXCLUDED.stars
            """, (ident, user["id"], data.stars))
        row = get_rushees(conn, user["id"], ident)[0]
    return {key: row[key] for key in ("average", "ratings", "mine")}


@router.post("/rushees/{ident}/notes")
def add_note(ident: int, data: NoteIn, user=Depends(get_current_user)):
    """Add a comment, or an interview note if you're an interviewer."""
    if data.kind == "interview" and not is_interviewer(user):
        raise HTTPException(status_code=403, detail="Only interviewers and rush chairs can add interview notes.")
    with get_db() as conn:
        check_rushee(conn, ident)
        return {"id": insert(conn, "rush_notes", {
            "rushee_id": ident, "kind": data.kind, "body": data.body.strip(),
            "user_id": user["id"], "author": user["name"]})}


@router.delete("/notes/{ident}")
def delete_note(ident: int, user=Depends(get_current_user)):
    """Delete what you wrote. Rush chairs can delete anyone's."""
    with get_db() as conn:
        note = conn.execute("SELECT user_id FROM rush_notes WHERE id = %s", (ident,)).fetchone()
        if not note:
            raise HTTPException(status_code=404, detail=GONE)
        if note["user_id"] != user["id"] and not is_rush_chair(user):
            raise HTTPException(status_code=403, detail="You can only delete what you wrote.")
        conn.execute("DELETE FROM rush_notes WHERE id = %s", (ident,))
    return {"id": ident}


@router.put("/rushees/{ident}/answers")
def save_answers(ident: int, data: AnswersIn, user=Depends(require_interviewer)):
    """Only saves the answers it's sent, so two interviewers can work at once."""
    if any(len(answer) > 5000 for answer in data.answers.values()):
        raise HTTPException(status_code=400, detail="That answer is too long.")
    with get_db() as conn:
        check_rushee(conn, ident)
        known = {q["id"] for q in conn.execute("SELECT id FROM rush_questions").fetchall()}
        for question, answer in data.answers.items():
            if question not in known:
                raise HTTPException(status_code=404, detail=GONE)
            if answer.strip():
                conn.execute(
                    """
                    INSERT INTO rush_answers (rushee_id, question_id, answer) VALUES (%s, %s, %s)
                    ON CONFLICT (rushee_id, question_id) DO UPDATE SET answer = EXCLUDED.answer
                    """, (ident, question, answer.strip()))
            else:
                conn.execute("DELETE FROM rush_answers WHERE rushee_id = %s AND question_id = %s",
                             (ident, question))
        interviewed = conn.execute(
            f"SELECT {INTERVIEWED} AS yes FROM rushees r WHERE r.id = %s", (ident,)).fetchone()["yes"]
    return {"interviewed": interviewed}


@router.put("/rushees/{ident}/decision")
def set_decision(ident: int, data: DecisionIn, user=Depends(require_rush_chair)):
    """Set a bid decision by hand. It changes in their voting rounds too."""
    with get_db() as conn:
        row = conn.execute("UPDATE rushees SET decision = %s WHERE id = %s RETURNING name",
                           (data.decision, ident)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail=GONE)
        conn.execute("UPDATE rush_round_rushees SET decision = %s WHERE rushee_id = %s",
                     (data.decision, ident))
    return {"id": ident}


# ---------- Interview questions ----------

@router.put("/questions")
def save_questions(data: QuestionsIn, user=Depends(require_rush_chair)):
    """Takes the whole list in order. Removed questions are hidden, so their answers aren't lost."""
    with get_db() as conn:
        conn.execute("UPDATE rush_questions SET active = FALSE")
        for position, question in enumerate(data.questions):
            values = {"prompt": question.prompt.strip(), "position": position, "active": True}
            if question.id:
                update(conn, "rush_questions", question.id, values)
            else:
                insert(conn, "rush_questions", values)
        return {"questions": get_questions(conn)}


# ---------- Voting rounds ----------

def eligible(conn):
    """Interviewed, and not already given a Bid or No Bid."""
    return [r for r in get_rushees(conn, 0) if r["interviewed"] and r["decision"] in ("", "Abstain")]


def automatic_order(rushees):
    """Strongest rating, then someone who was abstained on before, then weakest, and repeat.

    The rating is weighted towards 3 stars, so one 5-star rating doesn't beat twenty 4-star ones.
    """
    ranked = sorted(rushees, key=lambda r: (
        -(12 + r["average"] * r["ratings"]) / (4 + r["ratings"]), r["name"].lower()))
    fresh = [r["id"] for r in ranked if r["decision"] != "Abstain"]
    again = [r["id"] for r in ranked if r["decision"] == "Abstain"]
    order = []
    while fresh or again:
        if fresh:
            order.append(fresh.pop(0))
        if again:
            order.append(again.pop(0))
        if fresh:
            order.append(fresh.pop())
    return order


def set_round(conn, ident, rushee_ids):
    """Save who is in a round and in what order, keeping decisions already made there."""
    had = {m["rushee_id"]: m["decision"] for m in conn.execute(
        "SELECT rushee_id, decision FROM rush_round_rushees WHERE round_id = %s", (ident,)).fetchall()}
    allowed = {r["id"] for r in eligible(conn)} | set(had)
    if len(set(rushee_ids)) != len(rushee_ids) or not set(rushee_ids) <= allowed:
        raise HTTPException(status_code=400, detail="Someone on that list can't be voted on. Refresh the page.")
    conn.execute("DELETE FROM rush_round_rushees WHERE round_id = %s", (ident,))
    with conn.cursor() as cur:
        cur.executemany(
            "INSERT INTO rush_round_rushees (round_id, rushee_id, position, decision) VALUES (%s, %s, %s, %s)",
            [(ident, rushee, i, had.get(rushee, "")) for i, rushee in enumerate(rushee_ids)])


@router.post("/rounds")
def add_round(data: RoundIn, user=Depends(require_rush_chair)):
    """Add a voting round."""
    with get_db() as conn:
        return {"id": insert(conn, "rush_rounds", data.model_dump())}


@router.put("/rounds/{ident}")
def edit_round(ident: int, data: RoundIn, user=Depends(require_rush_chair)):
    """Change a round's number, date or how many people are there."""
    with get_db() as conn:
        update(conn, "rush_rounds", ident, data.model_dump())
    return {"id": ident}


@router.delete("/rounds/{ident}")
def delete_round(ident: int, user=Depends(require_rush_chair)):
    """Delete a round. If it's being voted on, that stops too. Decisions on rushees stay."""
    with get_db() as conn:
        if not conn.execute("DELETE FROM rush_rounds WHERE id = %s", (ident,)).rowcount:
            raise HTTPException(status_code=404, detail=GONE)
    if rush_live.live.round_id == ident:
        rush_live.stop()
    return {"id": ident}


@router.put("/rounds/{ident}/rushees")
def set_round_rushees(ident: int, data: OrderIn, user=Depends(require_rush_chair)):
    """Change who is in a round, or their order."""
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM rush_rounds WHERE id = %s FOR UPDATE", (ident,)).fetchone():
            raise HTTPException(status_code=404, detail=GONE)
        set_round(conn, ident, data.rushee_ids)
    return {"id": ident}


@router.post("/rounds/{ident}/sort")
def sort_round(ident: int, user=Depends(require_rush_chair)):
    """Add everyone who can be voted on, in a good order. People already decided stay at the top."""
    with get_db() as conn:
        if not conn.execute("SELECT 1 FROM rush_rounds WHERE id = %s FOR UPDATE", (ident,)).fetchone():
            raise HTTPException(status_code=404, detail=GONE)
        done = [m["rushee_id"] for m in conn.execute(
            "SELECT rushee_id FROM rush_round_rushees WHERE round_id = %s AND decision <> '' ORDER BY position",
            (ident,)).fetchall()]
        order = automatic_order([r for r in eligible(conn) if r["id"] not in done])
        set_round(conn, ident, done + order)
    return {"id": ident}


# ---------- Bid giveouts ----------

def check_bid(conn, ident):
    """Refuse if they don't have a bid, and give them a row to save the giveout in."""
    row = conn.execute("SELECT decision FROM rushees WHERE id = %s", (ident,)).fetchone()
    if not row or row["decision"] != "Bid":
        raise HTTPException(status_code=404, detail="They don't have a bid anymore. Refresh the page.")
    conn.execute("INSERT INTO rush_giveouts (rushee_id, position) VALUES (%s, 1000) ON CONFLICT DO NOTHING", (ident,))


@router.put("/giveouts/order")
def order_giveouts(data: OrderIn, user=Depends(require_rush_chair)):
    """Save the order bids go out in."""
    with get_db() as conn:
        for position, ident in enumerate(data.rushee_ids):
            check_bid(conn, ident)
            conn.execute("UPDATE rush_giveouts SET position = %s WHERE rushee_id = %s", (position, ident))
    return {}


@router.put("/giveouts/{ident}")
def save_giveout(ident: int, data: GiveoutIn, user=Depends(require_rush_chair)):
    """Save who is driving out to give a bid."""
    with get_db() as conn:
        check_bid(conn, ident)
        conn.execute("UPDATE rush_giveouts SET driver = %s, brother2 = %s, brother3 = %s WHERE rushee_id = %s",
                     (data.driver.strip(), data.brother2.strip(), data.brother3.strip(), ident))
    return {}


@router.post("/giveouts/{ident}/{step}")
def move_car(ident: int, step: Literal["sent", "returned", "undo"], user=Depends(require_rush_chair)):
    """Note when a car left or got back. "undo" takes back the last one."""
    with get_db() as conn:
        check_bid(conn, ident)
        conn.execute({
            "sent": "UPDATE rush_giveouts SET sent_at = now() WHERE rushee_id = %s AND sent_at IS NULL",
            "returned": """UPDATE rush_giveouts SET returned_at = now()
                           WHERE rushee_id = %s AND sent_at IS NOT NULL AND returned_at IS NULL""",
            "undo": """UPDATE rush_giveouts SET returned_at = NULL,
                       sent_at = CASE WHEN returned_at IS NULL THEN NULL ELSE sent_at END WHERE rushee_id = %s""",
        }[step], (ident,))
    return {}


# ---------- People and exports ----------

@router.put("/people/{ident}")
def set_person(ident: int, data: PersonIn, user=Depends(require_rush_chair)):
    """Change someone's Rush access, or whether they vote. Counts right away, even mid vote."""
    values = data.model_dump(exclude_none=True)
    if not values:
        raise HTTPException(status_code=400, detail="Nothing to change.")
    if "rush_role" in values and ident == user["id"]:
        raise HTTPException(status_code=400, detail="You cannot change your own access")
    with get_db() as conn:
        update(conn, "users", ident, values)
        name = conn.execute("SELECT name FROM users WHERE id = %s", (ident,)).fetchone()["name"]
        if "rush_role" in values:
            label = {"": "Member", "interviewer": "Interviewer", "chair": "Rush Chair"}[data.rush_role]
            log(conn, user, f"Set {name}'s Rush access to {label}")
        if "can_vote" in values:
            log(conn, user, f"Set {name} as {'voting' if data.can_vote else 'not voting'} on bids")
    rush_live.forget_users()
    return {"id": ident}


def csv_file(name, header, rows):
    """A spreadsheet download. Text starting with = + - @ is quoted so it can't run as a formula."""
    def safe(value):
        text = "" if value is None else str(value)
        return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerows([[safe(v) for v in row] for row in [header, *rows]])
    return Response("\ufeff" + out.getvalue(), media_type="text/csv; charset=utf-8", headers={
        "Content-Disposition": f'attachment; filename="{name}.csv"', "Cache-Control": "no-store"})


@router.get("/export/bids")
def export_bids(user=Depends(require_rush_chair)):
    """Download everyone with a bid, and how to reach them."""
    with get_db() as conn:
        rows = [r for r in get_rushees(conn, 0) if r["decision"] == "Bid"]
    keys = ("name", "phone", "grad_year", "dorm", "major", "hometown")
    return csv_file("tke-bid-list", ["Name", "Phone Number", "Grad Year", "Dorm", "Major", "Hometown"],
                    [[r[k] for k in keys] for r in rows])


@router.get("/export/all")
def export_all(user=Depends(require_rush_chair)):
    """Download every rushee with their answers, notes and comments."""
    with get_db() as conn:
        rushees = get_rushees(conn, 0)
        questions = conn.execute(
            """
            SELECT id, prompt FROM rush_questions q
            WHERE active OR EXISTS (SELECT 1 FROM rush_answers a WHERE a.question_id = q.id)
            ORDER BY active DESC, position, id
            """).fetchall()
        answers = {(a["rushee_id"], a["question_id"]): a["answer"]
                   for a in conn.execute("SELECT * FROM rush_answers").fetchall()}
        notes = conn.execute("SELECT * FROM rush_notes ORDER BY id").fetchall()

    def joined(ident, kind):
        return " | ".join(f"{n['author']} ({n['created_at'].date()}): {n['body']}"
                          for n in notes if n["rushee_id"] == ident and n["kind"] == kind)
    header = ["Name", "Decision", "Phone Number", "Grad Year", "Major", "Hometown", "Dorm", "Grades",
              "Description", "Interviewed", "Average Rating", "Rating Count", "Added By", "Date Added",
              *[q["prompt"] for q in questions], "Interview Notes", "Brother Comments"]
    return csv_file("tke-rush-roster", header, [[
        r["name"], r["decision"], r["phone"], r["grad_year"], r["major"], r["hometown"], r["dorm"],
        r["grades"], r["description"], "Yes" if r["interviewed"] else "No",
        f"{r['average']:.2f}" if r["ratings"] else "", r["ratings"] or "", r["added_by"],
        r["created_at"].date(), *[answers.get((r["id"], q["id"]), "") for q in questions],
        joined(r["id"], "interview"), joined(r["id"], "comment")] for r in rushees])
