"""Reads a party job schedule pasted from a spreadsheet.

The first column is the job and the rest are time slots, with a header row like "9 pm - 10 pm".
A second name for the same job goes in the next row (or on a second line in the same cell).
"""
import re

from points_import import ImportProblem, normalize, read_grid

TIMES = re.compile(
    r"(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?m?\.?\s*(?:-|–|—|\bto\b)\s*(\d{1,2})(?::(\d{2}))?\s*([ap])?\.?m?\.?", re.I)
BLANK = {"", "-", "—", "–", "n/a", "na", "none", "open", "tbd", "x"}


def clock(hour, minute, half):
    """A time as 24 hour "HH:MM", from the hour, minute and "a" or "p"."""
    return f"{hour % 12 + (12 if half == 'p' else 0):02}:{minute:02}"


def read_times(text):
    """'9 pm - 10 pm', '9-10 pm' or '11 - 12' become ('21:00', '22:00') and so on."""
    match = TIMES.search(text)
    if not match:
        return None
    h1, m1, p1, h2, m2, p2 = match.groups()
    h1, h2 = int(h1), int(h2)
    if not (1 <= h1 <= 12 and 1 <= h2 <= 12):
        return None
    p1, p2 = (p1 or "").lower(), (p2 or "").lower()
    flip = {"p": "a", "a": "p"}
    if p1 and not p2:
        p2 = flip[p1] if h2 == 12 or h2 < h1 % 12 else p1
    elif p2 and not p1:
        crosses = h1 % 12 > h2 % 12
        p1 = flip[p2] if crosses else p2
    elif not p1:
        p1, p2 = ("a" if h == 12 or h < 6 else "p" for h in (h1, h2))
    start, end = clock(h1, int(m1 or 0), p1), clock(h2, int(m2 or 0), p2)
    return None if start == end else (start, end)


def simple(text):
    """Text with only lowercase letters, numbers and single spaces, to compare names with."""
    return re.sub(r"[^a-z0-9]+", " ", text.lower()).strip()


def match_person(text, people):
    """Find an account by full name, last name, or 'Last (F)' when two people share a last name."""
    found = re.match(r"^(.*?)[\s,]*\(([A-Za-z])\)\s*$", text.strip())
    base, initial = (found.group(1), found.group(2).lower()) if found else (text, "")
    words = simple(base).split()
    if not words:
        return []
    named = [(p["id"], simple(p["name"]).split()) for p in people]
    hits = [p for p in named if p[1] == words]
    if not hits and len(words) > 1:
        hits = [p for p in named if all(w in p[1] for w in words)]
    if not hits and len(words) == 1:
        hits = [p for p in named if p[1] and p[1][-1] == words[0]] or [
            p for p in named if p[1] and p[1][0] == words[0]]
    if initial:
        hits = [p for p in hits if p[1][0].startswith(initial)]
    return [p[0] for p in hits]


def parse_shifts(text, jobs, slots, people):
    """Return the shifts it could work out, and a list of things it couldn't."""
    grid = read_grid(text)
    header_at = max(range(len(grid)), key=lambda i: sum(bool(read_times(c)) for c in grid[i]), default=None)
    if header_at is None or not any(read_times(c) for c in grid[header_at]):
        raise ImportProblem('No time columns found. Include the headings, like "9 pm - 10 pm".')
    problems, columns = [], {}
    for index, cell in enumerate(grid[header_at]):
        times = read_times(cell)
        if times:
            slot = next((s for s in slots if (s["start_time"], s["end_time"]) == times), None)
            if slot and slot["id"] not in columns.values():
                columns[index] = slot["id"]
            else:
                problems.append(f'"{cell.strip()}" isn\'t one of the time slots in Setup.')
    shifts, job, filled = [], None, {}
    for row in grid[header_at + 1:]:
        title = simple(row[0]) if row else ""
        if title:
            exact = [j for j in jobs if simple(j["title"]) == title]
            close = exact or [j for j in jobs if title in simple(j["title"]) or simple(j["title"]) in title]
            job = close[0] if len(close) == 1 else None
            if not job:
                problems.append(f'"{row[0].strip()}" isn\'t one of the jobs in Setup.')
        if not job:
            continue
        for index, slot_id in columns.items():
            for name in (row[index] if index < len(row) else "").splitlines():
                if normalize(name) in BLANK or not simple(name):
                    continue
                key = (job["id"], slot_id)
                spot = filled.get(key, 0)
                filled[key] = spot + 1
                hits = match_person(name, people)
                where = f'{job["title"]}, {grid[header_at][index].strip()}'
                if spot >= job["spots"]:
                    problems.append(f"{where}: no spot left for {name.strip()}.")
                elif len(hits) == 1:
                    shifts.append({"job_id": job["id"], "slot_id": slot_id, "spot": spot, "user_id": hits[0]})
                else:
                    reason = "matches more than one account" if hits else "doesn't match anyone's account"
                    problems.append(f"{where}: {name.strip()} {reason}.")
    return shifts, problems
