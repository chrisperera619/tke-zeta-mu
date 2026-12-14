# Making changes

Set up your computer with the [main README](../README.md) first, and use a test database.

## Update the exec board

Edit `tke-zeta-mu/src/data/eboard.json`. Sober Duty also uses it to suggest who is on exec, so spell names the way the
brother list does.

## Add a page

1. Make `tke-zeta-mu/src/pages/something.astro`. Copy `wash.astro` to start with.
2. Make `tke-zeta-mu/src/scripts/something.js`, and use `runPage()` from `page.js` for its buttons.
3. Add it to `navLinks` in `Layout.astro`.
4. Make `backend/something.py` with a `router`, and add that to `main.py` with the others.
5. Give every route a check from [Who can do what](access.md).

New members can't see any of it yet. If they should, do the next one too.

## Let new members see something

Add the route to `NEW_MEMBER_CAN` in `backend/auth.py`, and the page to `NEW_MEMBER_PAGES` in `Layout.astro`.

Then read what that route sends back. Its whole answer reaches their browser, even the parts the page doesn't show, so
leave out anything they shouldn't have in the Python code.

## Add a table or a column

Add it to the right `*_tables.py` file. It runs every time the server starts, on the real data, so it has to be safe
to run again:

```sql
CREATE TABLE IF NOT EXISTS something (...);
ALTER TABLE brothers ADD COLUMN IF NOT EXISTS something TEXT NOT NULL DEFAULT '';
```

Never put a plain `DROP` or `DELETE` there.

**If the table has a `brother_id`, add it to `OWNED` in `wash_points.py`.** Importing the master sheet makes the
brother list again with new ids, and anything not in `OWNED` is deleted with the old ones.

## Add a points column

1. `CATEGORIES` in `backend/points_calc.py`
2. `COLUMNS` in `tke-zeta-mu/src/scripts/points.js`
3. `points_import.py`, if it's on the spreadsheet

To have the website work it out, write a function that returns `{(brother_id, term, category): points}`, and add it to
`earned_points()` and `linked_columns()` in `attendance_points.py`. No two functions can fill in the same column.

## Change someone's data safely

- Put changes that belong together in one `with get_db() as conn:` block. Either all of it is saved or none of it is.
- If two people could do it at once, like taking the last spot, lock the row first with `FOR UPDATE`.
- Call `log()` for anything an admin changes, or `social_log()` in Social, so it shows in the history.
- Send values to SQL with `%s`, never by putting them in the text yourself.
- Show problems with `raise HTTPException(status_code=400, detail="...")`. People see that message, so say what to do.

## Before you push

- Run `npm run build` in `tke-zeta-mu`. It has to finish without errors.
- Try it as an admin, a member and a new member, and on a phone-sized window.
- Check `git status` for anything private. This repository is public.
- Pushing to `main` puts it live.

## If something goes wrong

| What you see | What it usually is |
| --- | --- |
| "Could not reach the server" | The server is asleep or restarting. Wait a minute. |
| A push never shows up, or the site stops working after one | Look at the logs in Render. The pages didn't build, or an error stopped the server from starting. |
| "Some of those values aren't valid" | The page sent something the `...In` class in Python doesn't allow |
| A new page sends new members home | It isn't in `NEW_MEMBER_PAGES` |
| A new member gets "don't have access to that" | The route isn't in `NEW_MEMBER_CAN` |

To undo a push, use `git revert <commit>` and push that. It doesn't bring back data that was changed in the database.
