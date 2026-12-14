# The database

It's Postgres. The shared tables are in `backend/database.py`, and each tab's are in its `*_tables.py` file. Those files
are always right about the exact columns. This page says what each table is for.

## How tables get made

`init_db()` runs every time the server starts, and makes anything that's missing. So adding a column means adding a line
that's safe to run again, like `ADD COLUMN IF NOT EXISTS`. There's no separate step to run. See
[Making changes](making-changes.md#add-a-table-or-a-column).

## Two lists of people

This is the part that's easiest to mix up:

- **`users`** are accounts: an email, a password and what they can do. Rush and social use these.
- **`brothers`** are the chapter's list: class year, housing and IQP. Points, attendance, wash, jobs and sober duty use
  these.

`users.brother_id` says which brother an account is. People pick it themselves the first time, or it's matched by full
name, and admins can change it under Bigs & Accounts. `brothers.big_id` is a new member's big.

Terms are saved as `A`, `B`, `C`, `D`, and `D_POST` for D Term after housing. Weekdays are numbers, where 0 is Sunday.

## Accounts

| Table | What it keeps |
| --- | --- |
| `users` | Accounts, access levels, and what they've paid for social. Passwords are only kept scrambled (hashed). The `totp_` columns are for login codes. |
| `sessions` | Who is logged in. Deleting a row logs that browser out. |

## Points

| Table | What it keeps |
| --- | --- |
| `brothers` | The brother list. `bill_payments` and `strikes` aren't used anymore. |
| `point_entries` | Typed points, one row per person, term and column. Earned points aren't saved anywhere. |
| `positions` | Chair positions and who holds them |
| `point_settings` | The numbers the rules use. Always one row. |
| `rooms`, `room_assignments` | Housing |
| `points_log` | The history admins see |

## Attendance

| Table | What it keeps |
| --- | --- |
| `attendance_rules` | Each kind of event, and what it's worth |
| `attendance_sessions` | Events. Only one of each kind on a day. |
| `attendance_marks` | How each person did: `P` present, `E` excused, `I` IQP, `A` absent |
| `excusals` | Requests. They're for a date, so they can come before the event does. |

## Wash/Wait On

| Table | What it keeps |
| --- | --- |
| `wash_calendars` | A term: its dates, meals and points |
| `wash_spots` | Who has which job. No row means it's open. |
| `wash_little_marks` | How it went for a new member who was there with their big |
| `wash_requests` | People asking to take someone's job |
| `wash_meal_plan` | Who has to sign up |
| `wash_week_excusals` | Who doesn't have to in one week |
| `wash_days_off` | Days that don't count |
| `wash_adjustments` | Points added by hand |

A job goes from `planned` to `claimed` (they say they did it), then an admin makes it `done`, `solo`, `missed` or
`excused`.

## House Jobs

`house_calendars`, `house_spots`, `house_little_marks`, `house_requests`, `house_days_off` and `house_adjustments` work
the same as the wash ones, with one calendar for each house. `house_jobs` is the list of jobs, and `house_roster` is who
gets them.

## Sober Duty

| Table | What it keeps |
| --- | --- |
| `sober_dates` | Dates, and how many people each needs |
| `sober_spots` | Who is on each one. No row means it's open. |
| `sober_roles` | Who is exec or a risk manager, now or in the past |

## Rush

| Table | What it keeps |
| --- | --- |
| `rushees` | Rushees and their bid decision |
| `rush_questions`, `rush_answers` | The interview |
| `rush_ratings`, `rush_notes` | Stars, comments and interview notes |
| `rush_rounds`, `rush_round_rushees` | Voting rounds, who is in them and the result |
| `rush_giveouts` | Who drives out with each bid, and when |

Single votes are never saved, only the result.

## Social

| Table | What it keeps |
| --- | --- |
| `parties`, `party_guests` | Events, and their guest lists and waitlists |
| `party_jobs`, `party_slots`, `party_shifts`, `party_sober` | Jobs, times, and who is doing them |
| `blacklist` | Who can't come in |
| `class_roster` | Class years, for the freshman warning |
| `guest_groups`, `guest_group_members` | Groups. With an `owner_id` it's someone's own, without one it's the chapter's. |
| `social_settings` | What social costs, and the freshman warning. Always one row. |
| `social_log` | The history social chairs see |

## Photos

| Table | What it keeps |
| --- | --- |
| `photos` | Every photo at two sizes. `area` (rush, party or blacklist) decides who can open it. |
