"""Parse tabs copied out of the Master Point System spreadsheet (tab-separated text)."""
import csv
import io

from points_calc import CATEGORIES, DEFAULT_SETTINGS

YEARS = ("Freshman", "Sophomore", "Junior", "Senior")


class ImportProblem(ValueError):
    """Something in the pasted text that the person can fix. The message is shown to them."""
    pass


def read_grid(text):
    """Pasted spreadsheet text as rows of cells."""
    return [[cell.strip() for cell in row] for row in csv.reader(io.StringIO(text), delimiter="\t")]


def cell(row, index):
    """A cell, or nothing if the row is too short."""
    return row[index] if index < len(row) else ""


def number(row, index, label):
    """A cell as a whole number. Blank and "-" are 0."""
    raw = cell(row, index).replace(",", "")
    if raw in ("", "-"):
        return 0
    try:
        return round(float(raw))
    except (ValueError, OverflowError):
        raise ImportProblem(f'Expected a number for {label} but found "{raw}".')


def find_cells(grid, text):
    """The (row, column) of every cell with exactly this text."""
    return [(r, c) for r, row in enumerate(grid) for c, value in enumerate(row) if value == text]


def normalize(name):
    """A name in a form that matches however the sheet typed it."""
    return name.replace("’", "'").strip().lower()


def parse_inputs(text):
    """Read the Inputs tab: the brothers, and their points for each term and column."""
    grid = read_grid(text)
    header_at = next(
        (i for i, row in enumerate(grid) if "Last Name" in row and "A-Total" in row), None)
    if header_at is None:
        raise ImportProblem(
            "Could not find the column headings. Open the Inputs tab, click the empty square above "
            "row 1 and left of column A to select everything, copy it, and paste it here.")
    header = grid[header_at]

    def column(name, after=0):
        try:
            return header.index(name, after)
        except ValueError:
            raise ImportProblem(f'The Inputs tab is missing the "{name}" column.')

    last, first = column("Last Name"), column("First Name")
    year, rush = column("School Year"), column("Rush Class")
    living, total = column("Living"), column("Total")
    fbps = column("FBP's")
    iqp_term, iqp_weeks = column("Term on IQP"), column("Weeks Gone")
    prev_pre, prev_post = column("Pre-Housing"), column("Post-Housing")

    term_columns = {}
    for term in ("A", "B", "C", "D"):
        start = column(f"{term}-Total")
        term_columns[term] = {key: column(label, start) for key, label in CATEGORIES}
    post_start = column("Total", term_columns["D"]["party_jobs"])
    post_columns = {key: column(label, post_start) for key, label in CATEGORIES}

    brothers, entries, sheet_totals, by_name = [], {}, {}, {}
    for row in grid[header_at + 1:]:
        name = cell(row, last)
        if not name:
            continue
        if normalize(name) in by_name:
            raise ImportProblem(f'"{name}" is listed twice in the Last Name column.')
        if cell(row, year) not in YEARS or cell(row, rush) not in YEARS:
            raise ImportProblem(f"{name} needs a valid School Year and Rush Class.")
        ident = len(brothers) + 1
        by_name[normalize(name)] = ident
        away = cell(row, iqp_term)
        brothers.append({
            "id": ident,
            "last_name": name,
            "first_name": cell(row, first),
            "school_year": cell(row, year),
            "rush_class": cell(row, rush),
            "in_house": cell(row, living).lower() == "yes",
            "fbps": number(row, fbps, f"{name}'s FBP's"),
            "iqp_term": away[0] if away in ("A Term", "B Term", "C Term", "D Term") else "",
            "iqp_weeks": number(row, iqp_weeks, f"{name}'s IQP weeks"),
            "prev_d_pre": number(row, prev_pre, f"{name}'s previous D term"),
            "prev_d_post": number(row, prev_post, f"{name}'s previous D term"),
        })
        sheet_totals[ident] = number(row, total, f"{name}'s total")
        for term, columns in term_columns.items():
            for key, index in columns.items():
                entries[(ident, term, key)] = number(row, index, f"{name}'s {term} term points")
        # The sheet's post-housing columns hold all of D term; keep only what came after.
        post = {key: number(row, i, f"{name}'s D term points") for key, i in post_columns.items()}
        if any(post.values()):
            for key, value in post.items():
                entries[(ident, "D_POST", key)] = value - entries[(ident, "D", key)]
    if not brothers:
        raise ImportProblem("No brothers were found under the column headings.")

    warnings = []
    positions = parse_positions(grid, by_name, warnings)

    settings = dict(DEFAULT_SETTINGS)
    for (r, c), key in zip(
        find_cells(grid, "Add to Total?"), ("count_ab_positions", "count_cd_positions")
    ):
        value = cell(grid[r], c + 1).upper()
        if value in ("TRUE", "FALSE"):
            settings[key] = value == "TRUE"
    return brothers, entries, positions, settings, sheet_totals, warnings


def parse_positions(grid, by_name, warnings):
    """Read the chair positions and who holds them. Problems become warnings, not errors."""
    anchors = {}
    for label in ("Position", "AB Positions", "AB Points", "CD Positions", "CD Points"):
        found = find_cells(grid, label)
        if not found:
            warnings.append("The list of positions was not found, so no positions were imported.")
            return []
        anchors[label] = found[0]

    def holder(row, label, title):
        name = cell(row, anchors[label][1])
        if not name:
            return None
        if normalize(name) not in by_name:
            warnings.append(f'{title}: "{name}" is not on the brother list, so it was left empty.')
            return None
        return by_name[normalize(name)]

    positions = []
    for row in grid[anchors["AB Positions"][0] + 1:]:
        title = cell(row, anchors["Position"][1])
        if not title:
            continue
        positions.append({
            "title": title,
            "ab_brother_id": holder(row, "AB Positions", title),
            "ab_points": number(row, anchors["AB Points"][1], f"{title} points"),
            "cd_brother_id": holder(row, "CD Positions", title),
            "cd_points": number(row, anchors["CD Points"][1], f"{title} points"),
        })
    return positions


def parse_housing(text, rooms, brothers):
    """Read who is listed under each known room name. Returns {brother_id: room_id}."""
    grid = read_grid(text)
    if not find_cells(grid, "BIG HOUSE"):
        raise ImportProblem(
            "That doesn't look like the Housing Selection tab. Open it, press Ctrl+A, copy, "
            "and paste it in the housing box.")
    by_name = {normalize(b["last_name"]): b["id"] for b in brothers if b["in_house"]}
    assignments = {}
    for room in rooms:
        for r, c in find_cells(grid, room["name"])[:1]:
            for row in grid[r + 1:]:
                ident = by_name.get(normalize(cell(row, c)))
                if ident is None:
                    break
                assignments.setdefault(ident, room["id"])
    return assignments
