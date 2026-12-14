# How it works

```text
Browser  ->  Astro page (tke-zeta-mu/src/pages)
               its script (tke-zeta-mu/src/scripts) asks the server for data
         ->  /api/... (backend/*.py) checks who's asking
         ->  Postgres
```

It's all one program. Astro builds the pages into plain files, and the Python server sends those files and answers
everything under `/api`.

## What happens when someone opens a page

1. The server sends the page, which is nearly empty and starts out hidden.
2. `Layout.astro` asks `/api/me` who is logged in. If nobody is, they go to the login page. If they aren't allowed
   on this page, they go somewhere they are. Otherwise the menu is filled in and the page is shown.
3. The page's script asks for its data in one go, like `GET /api/wash`, and draws itself from it.
4. When someone changes something, the script sends it, gets the data again, and redraws.

Hiding a button only keeps the page tidy. The server checks every request by itself, so the rules can't be skipped
from the browser.

## The server (`backend/`)

`main.py` starts everything. Each tab has a file with its own routes.

| Files | What they do |
| --- | --- |
| `main.py` | Accounts, logging in, and adding the other files together |
| `auth.py` | Who is logged in and what they can do |
| `two_factor.py` | Login codes from Microsoft Authenticator |
| `database.py` | The connection, and the shared tables |
| `points.py` | The Points page. Also has `insert`, `update`, `delete` and `log`, which the other files use |
| `points_calc.py` | The point rules. No database, so they're easy to check |
| `points_import.py` | Reads the Master Point System spreadsheet |
| `attendance.py`, `attendance_import.py` | House meetings and work parties, and reading their sheets |
| `attendance_points.py` | Adds typed points and earned points together |
| `excusals.py`, `excusal_rules.py` | Excusals, and keeping attendance in step with them |
| `wash.py`, `wash_setup.py` | Wash/Wait On, and its admin side |
| `wash_points.py` | Wash points. Also keeps everyone's jobs when the master sheet is imported, and opens up the jobs of people on IQP |
| `house.py`, `house_setup.py`, `house_points.py` | House Jobs, set up the same way as Wash/Wait On |
| `switches.py` | Asking to take someone else's job, for both of those |
| `sober.py` | Sober Duty |
| `rush.py` | Rushees, interviews, voting rounds and bid giveouts |
| `rush_live.py` | Live voting |
| `social.py` | Parties, guest lists and the front door |
| `social_setup.py`, `shift_paste.py` | Shifts, blacklist, class years, groups and stats, and reading a pasted schedule |
| `social_payments.py` | Who has paid social |
| `photos.py` | Photos, kept in the database so only the right people can open them |
| `*_tables.py` | The tables for each tab |

## The pages (`tke-zeta-mu/src/`)

| Files | What they do |
| --- | --- |
| `layouts/Layout.astro` | The menu, the Users panel, the excusals pop-up and the login check |
| `layouts/AdminLayout.astro` | The tabs along the top of Admin |
| `scripts/ui.js` | What every page shares: styles, `request()`, buttons and boxes |
| `scripts/page.js` | `runPage()`, forms and photos, for every page but Points and attendance |
| `scripts/month.js` | The calendar Wash/Wait On, House Jobs and Sober Duty share |
| `scripts/switches.js` | Switch requests, for Wash/Wait On and House Jobs |
| `scripts/points.js` | Points |
| `scripts/attendance.js`, `excusals.js` | House Meeting and Work Party |
| `scripts/wash*.js` | Wash/Wait On: `-data` is shared, `-setup` is the Points tab and Admin |
| `scripts/jobs*.js` | House Jobs, split the same way |
| `scripts/rush.js`, `rush-live.js` | Rush, and live voting |
| `scripts/social*.js` | Social: `-setup` is for chairs, `-sober` and `-payments` are their tabs, `-style` is the look |

### Buttons and forms

Scripts don't add a listener to each button. A button has a name, and the page has a list of what each name does:

```js
button("I did it", "claim", SMALL, `data-id="${s.id}"`)   // draws the button

runPage({ actions: { claim: (id) => claim(id, true) } })  // says what "claim" does
```

`data-action` is for buttons, `data-change` for drop-downs and ticks, and `data-form` for forms. `runPage()` turns a
button off while it's working and shows any error. Points and attendance have their own small version of this.

### Always use `esc()`

The scripts build HTML out of text. Anything a person typed (names, notes, reasons) has to go through `esc()`, or
someone could type code into their name and have it run for everyone else.

### Admin pages

They're the same scripts as the regular pages. The page sets `data-admin` on its main element, and the script shows
the setup tabs when it sees that.

## Things worth knowing

- **The server has to be a single process.** Live voting keeps the current vote in memory, so two copies of the server
  would each have their own. If it restarts in the middle of a vote, the rush chair starts that vote again. Results that
  were already saved are fine.
- **Dates use New York time.** The server's own clock can already be on tomorrow, so use `TODAY` or `today(conn)`.
- **New members are called "littles" in the code**, and the people they're paired with are "bigs".
- **The database changes itself.** Every start runs `init_db()`. See [The database](database.md).
