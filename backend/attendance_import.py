"""Parse the summary tab of the Attendance or Work Party sheet (tab-separated text)."""
import re
from datetime import date

from points_import import ImportProblem, cell, find_cells, normalize, number, read_grid

TERM_NAMES = {"A Term": "A", "B Term": "B", "C Term": "C", "D Term": "D"}
MEETING_TYPES = ("HM", "R", "TH", "O")
TABS = {
    "house_meeting": "Point Count tab of the Attendance sheet",
    "work_party": "Calculations tab of the Work Party sheet",
}


def read_date(text):
    """A date like 9/12/26 or 9/12/2026, or None if it isn't one."""
    match = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{4}|\d{2})", text)
    if not match:
        return None
    month, day, year = map(int, match.groups())
    try:
        return date(year + 2000 if year < 100 else year, month, day)
    except ValueError:
        return None


def parse_attendance(text, kind):
    """Return (events, people).

    events: [{held_on, type, term, column}], people: [{name, marks, totals}] where marks
    holds each event's number, "-" (not counted yet) or None (not on that day's list).
    """
    grid = read_grid(text)
    wrong = ImportProblem(
        f"That doesn't look like the {TABS[kind]}. Open that tab, click the empty square above "
        "row 1 and left of column A to select everything, copy it, and paste it here.")
    names, terms = find_cells(grid, "Last Name"), find_cells(grid, "A Term")
    if not names or not terms:
        raise wrong
    name_row, last = names[0]
    term_row = terms[0][0]
    date_row = max(range(min(len(grid), name_row + 3)),
                   key=lambda r: sum(read_date(value) is not None for value in grid[r]))
    has_types = any(value in MEETING_TYPES for value in grid[name_row])
    if has_types != (kind == "house_meeting"):
        raise wrong

    events, totals, term, seen = [], [], None, set()
    labels = {"Points": "meetings", "Ritual": "ritual"} if has_types else {"Points": "work_party"}
    for column, heading in enumerate(grid[date_row]):
        term = TERM_NAMES.get(cell(grid[term_row], column), term)
        if term is None:
            continue
        if heading in labels:
            totals.append((term, labels[heading], column))
        held_on = read_date(heading)
        if held_on is None:
            continue  # TBD columns have no date yet
        event_type = cell(grid[name_row], column) if has_types else "WP"
        if has_types and event_type not in MEETING_TYPES:
            raise ImportProblem(f"The {heading} column has no meeting type above it.")
        if (held_on, event_type) in seen:
            raise ImportProblem(f"{heading} is in the sheet twice.")
        seen.add((held_on, event_type))
        events.append({"held_on": held_on, "type": event_type, "term": term, "column": column})
    if not events:
        raise wrong

    people, listed = [], set()
    for row in grid[max(date_row, name_row) + 1:]:
        name = cell(row, last)
        if not name:
            continue
        if normalize(name) in listed:
            raise ImportProblem(f'"{name}" is listed twice in the Last Name column.')
        listed.add(normalize(name))
        marks = []
        for event in events:
            raw = cell(row, event["column"])
            marks.append(None if raw == "" else "-" if raw == "-"
                         else number(row, event["column"], f"{name} on {event['held_on']}"))
        people.append({
            "name": name,
            "marks": marks,
            "totals": {(term, category): number(row, column, f"{name}'s {term} Term points")
                       for term, category, column in totals},
        })
    if not people:
        raise wrong
    return events, people
