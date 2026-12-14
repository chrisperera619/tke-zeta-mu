# TKE Zeta Mu website

The chapter's website: points, attendance, excusals, wash and wait on, house jobs, sober duty, rush and social.
It's live at https://tke-zeta-mu.onrender.com. Everyone needs an account, and an admin has to approve it.

## Where things are

| Folder | What it is |
| --- | --- |
| `backend/` | The server, in Python (FastAPI). It stores everything in a Postgres database and decides who can do what. |
| `tke-zeta-mu/` | The pages people see (Astro, Tailwind and plain JavaScript). |
| `docs/` | The guides below. |

## Guides

- [How it works](docs/how-it-works.md): the parts, and which file does what
- [Who can do what](docs/access.md): access levels, and what new members can see
- [How points work](docs/points.md): where every number on the Points page comes from
- [The database](docs/database.md): every table
- [The API](docs/api.md): every address the pages use to talk to the server
- [Making changes](docs/making-changes.md): how to add a page, a table, a points column and so on

## Running it on your computer

You need Python 3.11 or newer, Node 22.23.4 or newer, and a Postgres database just for testing.

**Never use the live database for testing.** Anything you change there is real.

Start the server, in PowerShell:

```powershell
cd backend
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
$env:DATABASE_URL = "postgresql://user:password@localhost:5432/tke_test"
.venv\Scripts\python -m uvicorn main:app --reload
```

It makes its own tables the first time. Then start the pages in a second window:

```powershell
cd tke-zeta-mu
npm install
$env:API_TARGET = "http://localhost:8000"
npm run dev
```

Open http://localhost:4321.

**Set `API_TARGET` every time.** Without it, the pages on your computer talk to the live website, so anything
you save changes real data.

### The first admin

Only an admin can approve accounts, so on an empty database, sign up on the page, set up the login codes, and then run this once:

```sql
UPDATE users SET approved = 1, role = 'admin' WHERE email = 'you@example.com';
```

## Putting changes live

Pushing to `main` on GitHub makes Render build the pages and restart the server, which takes a minute or two.
There's no separate test website, so try things on your computer first.

## Settings

These are environment variables. On the live website they're set in Render, never in the code.

| Name | What it's for |
| --- | --- |
| `DATABASE_URL` | How to reach the database. It has a password in it, so never commit it or send it to anyone. |
| `FRONTEND_URL` | Another address that's allowed to use the API, if the pages are ever hosted separately. Defaults to `http://localhost:4321`. |
| `FRONTEND_DIST` | Where the built pages are. Defaults to `tke-zeta-mu/dist`. |
| `RENDER` | Render sets this itself. It makes the login cookie only work over https. |
| `API_TARGET` | Only for `npm run dev`: which server the pages talk to. |

## Keep private things out of the code

This repository is public. Don't commit passwords, the database address, points, rushees, guest lists or the
blacklist. All of that belongs in the database. The exec board in `tke-zeta-mu/src/data/eboard.json` is the one
list of names here, because the home page shows it.
