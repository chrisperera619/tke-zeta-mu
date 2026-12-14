"""Parties, guest lists and the front door.

Who can do what is checked here, not just hidden on the page. Members only get the blacklist,
duplicate and freshman warnings if they're social staff.
"""
import hmac
from collections import Counter
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from attendance_points import TODAY
from auth import (can_add_guests, can_edit_payments, get_current_user, is_new_member, is_social_chair,
                  is_social_staff, require_social_chair)
from database import get_db
from photos import PhotoIn, delete_with_photo, replace_photo
from points import GONE, insert, update
from rush import csv_file

router = APIRouter(prefix="/api/social")

Gender = Literal["male", "female"]
CLASS_YEARS = {1: "Freshman", 2: "Sophomore", 3: "Junior", 4: "Senior"}
# A party is still "now" the day after, because it runs past midnight.
PAST = f"(p.held_on < {TODAY} - 1)"


class PartyIn(BaseModel):
    """A party, and how many guests each member can bring."""
    name: str = Field(min_length=1, max_length=100, pattern=r"\S")
    held_on: date
    type: str = Field(min_length=1, max_length=40, pattern=r"\S")
    max_males: int = Field(ge=0, le=1000)
    max_females: int = Field(ge=0, le=1000)
    max_guests: int = Field(ge=1, le=2000)
    jobs_url: str = Field(default="", max_length=500)


class FlagIn(BaseModel):
    """Turning something on or off."""
    on: bool


class GuestIn(BaseModel):
    name: str = Field(min_length=1, max_length=100, pattern=r"\S")
    gender: Gender


class GuestsIn(BaseModel):
    """Guests to add. `door` means they're being added from the front door."""
    guests: list[GuestIn] = Field(min_length=1, max_length=300)
    door: bool = False


class NamesIn(BaseModel):
    names: list[str] = Field(min_length=1, max_length=300)


class VouchIn(GuestIn):
    """Someone being vouched in at the door, with the code a social chair set."""
    code: str = Field(max_length=10)


class CodeIn(BaseModel):
    code: str = Field(pattern=r"^[0-9]{4}$")


def tidy(name):
    """A name without extra spaces."""
    return " ".join(name.split())


def key(name):
    """Two spellings of a name match if they only differ in capitals, spaces or apostrophes."""
    return tidy(name).replace("’", "'").lower()


def social_log(conn, user, action):
    """Add a line to the Social history that social chairs see."""
    conn.execute("INSERT INTO social_log (user_name, action) VALUES (%s, %s)", (user["name"], action))


def get_party(conn, ident, lock=False):
    """A party, or an error if it's gone. `lock` makes other changes to it wait."""
    party = conn.execute(
        f"SELECT p.*, {PAST} AS past FROM parties p WHERE p.id = %s" + (" FOR UPDATE" if lock else ""),
        (ident,)).fetchone()
    if not party:
        raise HTTPException(status_code=404, detail="That party no longer exists.")
    return party


def public_party(party):
    """Never send the vouch code to the page, only whether there is one."""
    return {k: v for k, v in party.items() if k != "vouch_code"} | {"has_code": bool(party["vouch_code"])}


def blacklist_index(conn):
    """{name: entry} for the blacklist, including other names they go by."""
    index = {}
    for entry in conn.execute("SELECT * FROM blacklist").fetchall():
        for name in [entry["name"], *entry["aka"]]:
            index[key(name)] = entry
    return index


def affiliations(conn):
    """{name: {year, label, gender}} from the class years and the chapter's shared groups."""
    people = {}

    def person(name):
        return people.setdefault(key(name), {"year": None, "greek": [], "other": [], "genders": set()})
    for row in conn.execute("SELECT name, class_year FROM class_roster").fetchall():
        entry = person(row["name"])
        entry["year"] = min(entry["year"] or 4, row["class_year"])
    for row in conn.execute(
            """
            SELECT m.name, g.name AS group_name, g.kind, g.gender
            FROM guest_group_members m JOIN guest_groups g ON g.id = m.group_id
            WHERE g.owner_id IS NULL ORDER BY lower(g.name)
            """).fetchall():
        entry = person(row["name"])
        names = entry["greek"] if row["kind"] in ("fraternity", "sorority") else entry["other"]
        if row["group_name"] not in names:
            names.append(row["group_name"])
        if row["gender"]:
            entry["genders"].add(row["gender"])
    for entry in people.values():
        labels = entry.pop("greek") + entry.pop("other") + ([CLASS_YEARS[entry["year"]]] if entry["year"] else [])
        genders = entry.pop("genders")
        entry["label"] = " - ".join(labels)
        entry["gender"] = genders.pop() if len(genders) == 1 else None
    return people


def a_term_on(conn):
    """Whether the freshman warning is on."""
    return conn.execute("SELECT a_term FROM social_settings").fetchone()["a_term"]


def on_duty(conn, party_id):
    """Accounts with a job, sober shift or president shift at this party."""
    rows = conn.execute(
        """
        SELECT user_id FROM party_shifts WHERE party_id = %(id)s
        UNION SELECT user_id FROM party_sober WHERE party_id = %(id)s
        UNION SELECT president_id FROM parties WHERE id = %(id)s AND president_id IS NOT NULL
        """, {"id": party_id}).fetchall()
    return {row["user_id"] for row in rows}


def my_jobs(conn, party, user_id):
    """What this person is doing at a party, with the whole night ones first."""
    jobs = conn.execute(
        """
        SELECT j.title, s.start_time, s.end_time FROM party_shifts x
        JOIN party_jobs j ON j.id = x.job_id JOIN party_slots s ON s.id = x.slot_id
        WHERE x.party_id = %s AND x.user_id = %s ORDER BY s.position, j.position
        """, (party["id"], user_id)).fetchall()
    whole_night = {"start_time": "", "end_time": ""}
    if conn.execute("SELECT 1 FROM party_sober WHERE party_id = %s AND user_id = %s",
                    (party["id"], user_id)).fetchone():
        jobs.insert(0, {"title": "Sober", **whole_night})
    if party["president_id"] == user_id:
        jobs.insert(0, {"title": "President", **whole_night})
    return jobs


# ---------- Parties ----------

@router.get("")
def get_social(user=Depends(get_current_user)):
    """Everything the Social page opens with: the parties, your own guests, jobs and saved groups."""
    chair = is_social_chair(user)
    with get_db() as conn:
        parties = conn.execute(
            f"""
            SELECT p.*, {PAST} AS past,
                   (p.held_on BETWEEN {TODAY} - 1 AND {TODAY}) AS now,
                   count(g.id) FILTER (WHERE g.gender = 'female')::int AS girls,
                   count(g.id) FILTER (WHERE g.gender = 'male')::int AS guys,
                   array_agg(g.name ORDER BY lower(g.name))
                       FILTER (WHERE g.added_by_id = %(me)s AND g.gender = 'female') AS my_girls,
                   array_agg(g.name ORDER BY lower(g.name))
                       FILTER (WHERE g.added_by_id = %(me)s AND g.gender = 'male') AS my_guys
            FROM parties p LEFT JOIN party_guests g ON g.party_id = p.id AND NOT g.waitlisted
            WHERE %(chair)s OR NOT p.archived
            GROUP BY p.id ORDER BY p.held_on, p.id
            """, {"me": user["id"], "chair": chair}).fetchall()
        result = [{**public_party(p), "my_girls": p["my_girls"] or [], "my_guys": p["my_guys"] or [],
                   "jobs": [] if p["past"] else my_jobs(conn, p, user["id"])} for p in parties]
        groups = own_groups(conn, user)
    return {
        "parties": result, "groups": groups, "me": user["id"], "is_chair": chair,
        "is_staff": is_social_staff(user), "can_add": can_add_guests(user),
        "view_only": is_new_member(user),
        "can_edit_payments": can_edit_payments(user),
    }


def own_groups(conn, user):
    """Guest groups this person saved for themself. Nobody else can see them."""
    groups = conn.execute(
        "SELECT id, name FROM guest_groups WHERE owner_id = %s ORDER BY lower(name), id", (user["id"],)).fetchall()
    members = conn.execute(
        """
        SELECT m.id, m.group_id, m.name, m.gender FROM guest_group_members m
        JOIN guest_groups g ON g.id = m.group_id WHERE g.owner_id = %s ORDER BY lower(m.name), m.id
        """, (user["id"],)).fetchall()
    for group in groups:
        group["members"] = [m for m in members if m["group_id"] == group["id"]]
    return groups


def party_values(data):
    """Check a party's limits and tidy it up to save."""
    if data.max_males + data.max_females > data.max_guests:
        raise HTTPException(
            status_code=400, detail="Max invites has to be at least the guys and girls added together.")
    values = data.model_dump()
    url = values["jobs_url"].strip()
    if url and not url.lower().startswith(("http://", "https://")):
        url = "https://" + url
    return {**values, "name": tidy(data.name), "type": data.type.strip(), "jobs_url": url}


@router.post("/parties")
def add_party(data: PartyIn, user=Depends(require_social_chair)):
    """Add a party."""
    with get_db() as conn:
        ident = insert(conn, "parties", party_values(data))
        social_log(conn, user, f"Added party {tidy(data.name)}")
    return {"id": ident}


@router.put("/parties/{ident}")
def edit_party(ident: int, data: PartyIn, user=Depends(require_social_chair)):
    """Change a party's details or limits."""
    with get_db() as conn:
        update(conn, "parties", ident, party_values(data))
        social_log(conn, user, f"Edited party {tidy(data.name)}")
    return {"id": ident}


@router.delete("/parties/{ident}")
def delete_party(ident: int, user=Depends(require_social_chair)):
    """Delete a party with its photo and guest list."""
    with get_db() as conn:
        social_log(conn, user, f"Deleted party {delete_with_photo(conn, 'parties', ident)['name']}")
    return {"id": ident}


@router.put("/parties/{ident}/photo")
def set_party_photo(ident: int, data: PhotoIn, user=Depends(require_social_chair)):
    """Add or change a party's photo."""
    with get_db() as conn:
        return replace_photo(conn, "party", "parties", ident, data)


@router.put("/parties/{ident}/open")
def open_party(ident: int, data: FlagIn, user=Depends(require_social_chair)):
    """Open or close the guest list. It has to be closed to check people in."""
    with get_db() as conn:
        update(conn, "parties", ident, {"is_open": data.on})
        social_log(conn, user, f"{'Opened' if data.on else 'Closed'} the list for {get_party(conn, ident)['name']}")
    return {"id": ident}


@router.put("/parties/{ident}/archived")
def archive_party(ident: int, data: FlagIn, user=Depends(require_social_chair)):
    """Hide an old party from everyone but chairs, or bring it back."""
    with get_db() as conn:
        update(conn, "parties", ident, {"archived": data.on})
        social_log(conn, user, f"{'Archived' if data.on else 'Unarchived'} {get_party(conn, ident)['name']}")
    return {"id": ident}


@router.put("/parties/{ident}/vouch-code")
def set_vouch_code(ident: int, data: CodeIn, user=Depends(require_social_chair)):
    """Set the code needed to let someone in who isn't on the list."""
    with get_db() as conn:
        update(conn, "parties", ident, {"vouch_code": data.code})
        social_log(conn, user, f"Set the vouch code for {get_party(conn, ident)['name']}")
    return {"id": ident}


# ---------- One party's guest list ----------

def visible_party(conn, ident, user, lock=False):
    """Archived parties are only for chairs."""
    party = get_party(conn, ident, lock)
    if party["archived"] and not is_social_chair(user):
        raise HTTPException(status_code=404, detail="That party no longer exists.")
    return party


@router.get("/parties/{ident}")
def get_guest_list(ident: int, user=Depends(get_current_user)):
    """A party's guests. Warnings only go to social staff, and how often a guest came before only to chairs."""
    chair, staff = is_social_chair(user), is_social_staff(user)
    with get_db() as conn:
        party = visible_party(conn, ident, user)
        guests = conn.execute(
            """
            SELECT id, name, gender, waitlisted, added_by_id, added_by, checked_in
            FROM party_guests WHERE party_id = %s ORDER BY id
            """, (ident,)).fetchall()
        people = affiliations(conn)
        if staff:
            blacklist, duty, a_term = blacklist_index(conn), on_duty(conn, ident), a_term_on(conn)
        history = {}
        if chair:
            for row in conn.execute(
                    f"""
                    SELECT g.party_id, g.name, g.checked_in IS NOT NULL AS came
                    FROM party_guests g JOIN parties p ON p.id = g.party_id
                    WHERE NOT g.waitlisted AND {PAST} AND p.id <> %s
                    """, (ident,)).fetchall():
                was = history.setdefault(key(row["name"]), {})
                was[row["party_id"]] = was.get(row["party_id"], False) or row["came"]
    used = Counter()
    for guest in guests:
        name = key(guest["name"])
        person = people.get(name, {})
        guest["about"] = person.get("label", "")
        guest["mine"] = guest["added_by_id"] == user["id"]
        if staff:
            entry = blacklist.get(name)
            guest["blacklisted"] = entry and {"reason": entry["reason"], "photo_id": entry["photo_id"]}
            guest["freshman"] = a_term and person.get("year") == 1
            guest["duplicate"] = not entry and used[name] > 0
            guest["no_job"] = bool(duty) and guest["added_by_id"] not in duty  # Nothing to flag until shifts are set.
        if chair and name in history:
            guest["history"] = [sum(history[name].values()), len(history[name])]
        used[name] += 1
        del guest["added_by_id"]
    return {"party": public_party(party), "guests": guests}


@router.get("/parties/{ident}/export")
def export_guests(ident: int, user=Depends(get_current_user)):
    """Download the guest list, without the waitlist."""
    with get_db() as conn:
        visible_party(conn, ident, user)
        rows = conn.execute(
            """
            SELECT name, added_by, gender,
                   to_char(checked_in AT TIME ZONE 'America/New_York', 'YYYY-MM-DD HH12:MI AM') AS checked_in
            FROM party_guests WHERE party_id = %s AND NOT waitlisted ORDER BY gender DESC, lower(name)
            """, (ident,)).fetchall()
    return csv_file("guest-list", ["Guest Name", "Added By", "Gender", "Checked In"],
                    [[r["name"], r["added_by"], r["gender"].title(), r["checked_in"] or "Not Checked In"]
                     for r in rows])


def check_door(user, party):
    """Refuse unless this is a chair and the guest list is closed."""
    if not is_social_chair(user):
        raise HTTPException(status_code=403, detail="Only social chairs can check guests in.")
    if party["is_open"]:
        raise HTTPException(status_code=400, detail="Close the guest list before using front door mode.")


@router.post("/parties/{ident}/guests")
def add_guests(ident: int, data: GuestsIn, user=Depends(get_current_user)):
    """Guests over your limit go on the waitlist. Social chairs have no limit.

    In front door mode, a chair's new guests are checked in too, and someone already on the list
    is checked in instead of being added twice.
    """
    chair = is_social_chair(user)
    if not can_add_guests(user):
        raise HTTPException(status_code=403, detail="You need social privileges to add guests. You get them once you've paid social in full.")
    if data.door and not chair:
        raise HTTPException(status_code=403, detail="Use Vouch to add someone at the door.")
    added, waitlisted, blocked, arrived = [], [], [], []
    with get_db() as conn:
        party = visible_party(conn, ident, user, lock=True)
        if data.door:
            check_door(user, party)
        elif not party["is_open"] and not chair:
            raise HTTPException(status_code=400, detail="The list is closed, so no guests can be added.")
        blacklist = blacklist_index(conn)
        mine = Counter(g["gender"] for g in conn.execute(
            "SELECT gender FROM party_guests WHERE party_id = %s AND added_by_id = %s AND NOT waitlisted",
            (ident, user["id"])).fetchall())
        listed = {}
        if data.door:
            listed = {key(g["name"]): g["id"] for g in conn.execute(
                "SELECT id, name FROM party_guests WHERE party_id = %s AND NOT waitlisted", (ident,)).fetchall()}
        for guest in data.guests:
            name = tidy(guest.name)
            if key(name) in blacklist:
                blocked.append(name)
                continue
            if key(name) in listed:
                conn.execute("UPDATE party_guests SET checked_in = now() WHERE id = %s AND checked_in IS NULL",
                             (listed[key(name)],))
                arrived.append(name)
                continue
            limit = party["max_males"] if guest.gender == "male" else party["max_females"]
            full = not chair and (mine.total() >= party["max_guests"] or mine[guest.gender] >= limit)
            conn.execute(
                f"""
                INSERT INTO party_guests (party_id, name, gender, waitlisted, added_by_id, added_by, checked_in)
                VALUES (%s, %s, %s, %s, %s, %s, {'now()' if data.door else 'NULL'})
                """, (ident, name, guest.gender, full, user["id"], user["name"]))
            if full:
                waitlisted.append(name)
            else:
                mine[guest.gender] += 1
                added.append(name)
        for names, what in ((added, "Added and checked in" if data.door else "Added"),
                            (waitlisted, "Waitlisted"), (arrived, "Checked in")):
            if names:
                social_log(conn, user, f"{what} {', '.join(names)} for {party['name']}")
    return {"added": added, "waitlisted": waitlisted, "blocked": blocked, "arrived": arrived}


@router.post("/parties/{ident}/vouch")
def vouch(ident: int, data: VouchIn, user=Depends(get_current_user)):
    """Let someone in who isn't on the list. Needs the code, and never works for the blacklist."""
    with get_db() as conn:
        party = visible_party(conn, ident, user, lock=True)
        check_door(user, party)
        if not party["vouch_code"]:
            raise HTTPException(status_code=400, detail="A social chair has to set the vouch code first.")
        if not hmac.compare_digest(data.code.encode(), party["vouch_code"].encode()):
            raise HTTPException(status_code=400, detail="That vouch code isn't right.")
        name = tidy(data.name)
        if key(name) in blacklist_index(conn):
            raise HTTPException(status_code=400, detail=f"{name} is BLACKLISTED and can't be let in.")
        conn.execute(
            """
            INSERT INTO party_guests (party_id, name, gender, added_by_id, added_by, checked_in)
            VALUES (%s, %s, %s, %s, %s, now())
            """, (ident, name, data.gender, user["id"], user["name"]))
        social_log(conn, user, f"Vouched in {name} at {party['name']}")
    return {"name": name}


def get_guest(conn, ident):
    """A guest and the party they're on the list for. The guest is locked."""
    guest = conn.execute("SELECT * FROM party_guests WHERE id = %s FOR UPDATE", (ident,)).fetchone()
    if not guest:
        raise HTTPException(status_code=404, detail=GONE)
    return guest, get_party(conn, guest["party_id"])


@router.post("/guests/{ident}/approve")
def approve_guest(ident: int, user=Depends(get_current_user)):
    """Move a guest off the waitlist."""
    if not is_social_staff(user):
        raise HTTPException(status_code=403, detail="You don't have permission to approve guests.")
    with get_db() as conn:
        guest, party = get_guest(conn, ident)
        conn.execute("UPDATE party_guests SET waitlisted = FALSE WHERE id = %s", (ident,))
        social_log(conn, user, f"Approved {guest['name']} from the waitlist for {party['name']}")
    return {"id": ident}


@router.post("/guests/{ident}/check-in")
def check_in(ident: int, user=Depends(get_current_user)):
    """Mark a guest as having arrived."""
    with get_db() as conn:
        guest, party = get_guest(conn, ident)
        check_door(user, party)
        if guest["waitlisted"]:
            raise HTTPException(status_code=400, detail="They're still on the waitlist.")
        conn.execute("UPDATE party_guests SET checked_in = now() WHERE id = %s AND checked_in IS NULL", (ident,))
        social_log(conn, user, f"Checked in {guest['name']} at {party['name']}")
    return {"id": ident}


@router.post("/guests/{ident}/undo-check-in")
def undo_check_in(ident: int, user=Depends(require_social_chair)):
    """Undo checking in a guest."""
    with get_db() as conn:
        guest, party = get_guest(conn, ident)
        conn.execute("UPDATE party_guests SET checked_in = NULL WHERE id = %s", (ident,))
        social_log(conn, user, f"Undid the check-in for {guest['name']} at {party['name']}")
    return {"id": ident}


@router.delete("/guests/{ident}")
def delete_guest(ident: int, user=Depends(get_current_user)):
    """Take a guest off. Members can only take off their own, and not after they've arrived."""
    with get_db() as conn:
        guest, party = get_guest(conn, ident)
        if not is_social_chair(user) and not (can_add_guests(user) and guest["added_by_id"] == user["id"]):
            raise HTTPException(status_code=403, detail="You can only remove guests you added.")
        if guest["checked_in"] and not is_social_chair(user):
            raise HTTPException(status_code=400, detail="They're already checked in. Ask a social chair to remove them.")
        conn.execute("DELETE FROM party_guests WHERE id = %s", (ident,))
        social_log(conn, user, f"Removed {guest['name']} from {party['name']}")
    return {"id": ident}


@router.post("/lookup")
def look_up(data: NamesIn, user=Depends(get_current_user)):
    """What we know about names before they're added. Gender is a guess from the shared groups."""
    staff = is_social_staff(user)
    with get_db() as conn:
        people = affiliations(conn)
        blacklist = blacklist_index(conn) if staff else {}
        a_term = a_term_on(conn)
    result = []
    for name in data.names:
        person = people.get(key(name), {})
        entry = blacklist.get(key(name))
        result.append({"about": person.get("label", ""), "gender": person.get("gender"),
                       "freshman": bool(staff and a_term and person.get("year") == 1),
                       "blacklisted": entry and {"reason": entry["reason"], "photo_id": entry["photo_id"]}})
    return result
