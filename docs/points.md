# How points work

The rules copy the chapter's Master Point System spreadsheet. They're in `backend/points_calc.py`.

## Someone's total

| Part | Where it comes from |
| --- | --- |
| The nine columns: Meetings, Ritual, Work Party, Big House, Small House, Out of House, Wash/Waiton, Risk, Party Jobs | A, B, C and D Term added up |
| Class points | 200 for juniors, or 100 for anyone else who rushed as a sophomore, times the class points setting |
| Chair/Officer | Points for positions they hold. A/B and C/D positions can each be counted or not, in Settings. |
| IQP | See below |
| Last year's D Term | What they earned after housing last year |
| FBP's | Typed in by an admin |

Points from **D Term after housing** are kept but not counted this year. They count toward next year.

## Typed points and earned points

Each term and column is made of two things added together:

- **Typed**: entered on Admin, awarded, or imported. Kept in `point_entries`.
- **Earned**: worked out by the website every time someone looks. Never saved, so it can't be out of date.

| Column | Earned from |
| --- | --- |
| Meetings | House meetings, town halls and other events |
| Ritual | Rituals |
| Work Party | Work parties |
| Wash/Waiton | Wash/Wait On |
| Big House, Small House, Out of House | House Jobs |
| Risk, Party Jobs | Nothing yet, so these are always typed |

`all_points()` in `attendance_points.py` adds them together.

## What things are worth

These are the starting values. Admins can change all of them, and past ones change too.

| | Present or done | Absent or missed |
| --- | --- | --- |
| House meeting, town hall, other | +5 | -5 |
| Ritual | +10 | -20 |
| Work party | +5 | -10 |
| Wash or wait on | +3, or +6 alone | -6 |
| House job | +1 | -2 |

- Excused is always 0, and so is anything on a day off.
- An absence costs nothing until the day is over, and never does at an optional event.
- One event can be worth something different from the usual.
- A job someone says they did is worth nothing until an admin approves it.

## New members

They only ever gain points from jobs. They go along on their big's jobs, and if the job is missed, only the big loses
points. Attendance is different: if an event includes new members, they can lose points for missing it.

## IQP

Admins set the term someone is away under Admin, Manage Brothers, and nowhere else. During that term they:

- aren't on attendance, unless they came anyway
- can't be given jobs or sober duty, and lose the upcoming ones they had
- earn a share of the term before: those points × weeks away × the IQP setting (8% to start with)

For A Term, "the term before" is last year's D Term. Someone can't go below 0 from this.

## Importing the master sheet

Admin, Points, Settings & Import. It shows a preview first, including anyone whose total doesn't match the sheet.

Importing **replaces the brother list, typed points and positions**. Anyone missing from the sheet is removed. People
are matched by last name, so attendance, excusals, jobs and sober duty stay with them. In terms where the website works
out a column itself, the sheet's numbers for it are skipped.
