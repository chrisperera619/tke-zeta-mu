"""Where the website's server starts: accounts, logging in, and putting every other part together.

Each tab has its own file with a router, and they're all added near the bottom. The finished pages are
served from here too, so the whole website is one program at one address.
"""
import os
import secrets
import psycopg
from fastapi import FastAPI, HTTPException, Response, Cookie, Depends
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from pwdlib import PasswordHash
from attendance import router as attendance_router
from auth import ROLES, get_current_user, require_admin
from database import get_db, init_db
from excusals import router as excusals_router
from house import router as house_router
from house_setup import router as house_setup_router
from photos import router as photos_router
from points import log, router as points_router
from rush import router as rush_router
from rush_live import forget_users, router as rush_live_router
from sober import router as sober_router
from social import router as social_router
from social_payments import router as social_payments_router
from social_setup import router as social_setup_router
from switches import router as switches_router
from two_factor import router as two_factor_router, start_setup, use_code
from wash import router as wash_router
from wash_setup import router as wash_setup_router
from pathlib import Path
from typing import Literal
from fastapi.staticfiles import StaticFiles
import time

init_db()
app = FastAPI()
password_hash = PasswordHash.recommended()

FRONTEND_URL = os.getenv("FRONTEND_URL", "http://localhost:4321").rstrip("/")
IS_PROD = os.getenv("RENDER") is not None

app.add_middleware(
    CORSMiddleware,
    allow_origins=[FRONTEND_URL],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class SignUpRequest(BaseModel):
    name: str
    email: str
    password: str

class LoginRequest(BaseModel):
    email: str
    password: str
    code: str = Field(default="", max_length=20)

class RoleRequest(BaseModel):
    role: Literal["new_member", "member", "work_party", "admin"]

@app.post("/api/signup")
def signup(data: SignUpRequest):
    """Make an account. It can't log in until an admin approves it, and it needs a login code every time."""
    hashed = password_hash.hash(data.password)
    try:
        with get_db() as conn:
            conn.execute(
                "INSERT INTO users (name, email, password_hash, totp_required) VALUES (%s, %s, %s, TRUE)",
                (data.name, data.email.lower().strip(), hashed),
            )
            conn.commit()
    except psycopg.errors.UniqueViolation:
        raise HTTPException(status_code=400, detail="Email already registered")
    return {"message": "Account created. Waiting for E-Board approval."}

MAX_TRIES = 5
WINDOW = 15 * 60

failures = {}

def is_blocked(key):
    """Whether this key has failed too many times in the last WINDOW seconds."""
    now = time.time()
    times = failures.get(key, [])
    recent = [t for t in times if now - t < WINDOW]
    return len(recent) >= MAX_TRIES

def record_failure(key):
    """Remember that this key just failed, and forget its failures that are too old to matter."""
    now = time.time()
    times = failures.get(key, [])
    recent = [t for t in times if now - t < WINDOW]
    failures[key] = recent + [now]

@app.post("/api/login")
def login(data: LoginRequest, response: Response):
    """Check the password and login code, then start a session.

    The session is a cookie that lasts 30 days and that the page's scripts can't read. If the password is
    right but a code is still needed, this says which step is next instead: "setup" or "code".
    """
    email = data.email.lower().strip()
    # Before the password check, so the answer is the same whether or not the password is right.
    if is_blocked(email):
        raise HTTPException(status_code=429, detail="Too many failed login attempts. Try again in 15 minutes.")

    with get_db() as conn:
        user = conn.execute(
            "SELECT * FROM users WHERE email = %s",
            (email,),
        ).fetchone()

        if not user or not password_hash.verify(data.password, user["password_hash"]):
            record_failure(email)
            raise HTTPException(status_code=401, detail="Invalid email or password")

        if user["totp_required"]:
            if not user["totp_secret"] or not (user["totp_confirmed"] or data.code):
                return start_setup(conn, user)
            if not data.code:
                return {"step": "code"}
            # Again, because checking the password is slow and other guesses may have come in meanwhile.
            if is_blocked(email):
                raise HTTPException(status_code=429, detail="Too many failed login attempts. Try again in 15 minutes.")
            if not use_code(conn, user, data.code):
                record_failure(email)
                raise HTTPException(status_code=401, detail="That code isn't right, or it was already used. Wait for a new one and try again.")
        # Only now, so knowing the password doesn't give someone unlimited guesses at the code.
        failures.pop(email, None)

        if not user["approved"]:
            raise HTTPException(status_code=403, detail="Account pending E-Board approval")

        token = secrets.token_urlsafe(32)
        conn.execute(
            "INSERT INTO sessions (token, user_id) VALUES (%s, %s)",
            (token, user["id"]),
        )
        conn.commit()

    response.set_cookie(
        key="session_token",
        value=token,
        httponly=True,
        samesite="lax",
        secure=IS_PROD,
        max_age=60 * 60 * 24 * 30,
    )
    return {"message": "Logged in", "name": user["name"], "role": user["role"]}

@app.post("/api/logout")
def logout(response: Response, session_token: str | None = Cookie(default=None)):
    """End this session, and clear the cookie."""
    if session_token:
        with get_db() as conn:
            conn.execute("DELETE FROM sessions WHERE token = %s", (session_token,))
            conn.commit()
    response.delete_cookie(
        key="session_token",
        path="/",
        httponly=True,
        samesite="lax",
        secure=IS_PROD,
    )
    return {"message": "Logged out"}

@app.get("/api/me")
def me(user=Depends(get_current_user)):
    """Who is logged in. Every page asks for this first, to know what to show."""
    return user

@app.get("/api/admin/users")
def list_all_users(user=Depends(get_current_user)):
    """Every account, with the ones waiting for approval first. Admins only."""
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    with get_db() as conn:
        rows = conn.execute(
            "SELECT id, name, email, role, social_role, approved, created_at, totp_confirmed FROM users ORDER BY approved ASC, name ASC"
        ).fetchall()
    return rows

@app.post("/api/admin/approve/{user_id}")
def approve_user(user_id: int, new_member: bool = False, user=Depends(get_current_user)):
    """Let a new account in, as a regular or a new member. Admins only."""
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    with get_db() as conn:
        # Set together, so a new member never has full access in between.
        conn.execute(
            "UPDATE users SET approved = 1, role = CASE WHEN %s THEN 'new_member' ELSE role END WHERE id = %s AND approved = 0",
            (new_member, user_id))
        conn.commit()
    return {"message": f"User {user_id} approved"}

@app.put("/api/admin/users/{user_id}/role")
def set_user_role(user_id: int, data: RoleRequest, user=Depends(require_admin)):
    """Change someone's website access. Admins only, and never their own."""
    # Not being able to change your own also means there's always an admin left.
    if user_id == user["id"]:
        raise HTTPException(status_code=400, detail="You cannot change your own access")
    with get_db() as conn:
        changed = conn.execute(
            "UPDATE users SET role = %s WHERE id = %s AND approved = 1 RETURNING name",
            (data.role, user_id),
        ).fetchone()
        if not changed:
            raise HTTPException(status_code=404, detail="That account is gone or not approved yet")
        log(conn, user, f"Set {changed['name']}'s website access to {ROLES[data.role]}")
    forget_users()
    return {"id": user_id, "role": data.role}

@app.delete("/api/admin/users/{user_id}")
def delete_user(user_id: int, user=Depends(get_current_user)):
    """Delete an account, or turn down a new one. Their place on the brother list stays. Admins only."""
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    if user_id == user["id"]:
        raise HTTPException(status_code=400, detail="You cannot remove your own account")
    with get_db() as conn:
        conn.execute("DELETE FROM users WHERE id = %s", (user_id,))
        conn.commit()
    return {"message": f"User {user_id} removed"}

app.include_router(points_router)
app.include_router(attendance_router)
app.include_router(excusals_router)
app.include_router(photos_router)
app.include_router(rush_live_router)
app.include_router(rush_router)
app.include_router(social_payments_router)
app.include_router(social_setup_router)
app.include_router(social_router)
app.include_router(sober_router)
app.include_router(switches_router)
app.include_router(two_factor_router)
app.include_router(wash_router)
app.include_router(wash_setup_router)
app.include_router(house_router)
app.include_router(house_setup_router)

# The Astro site lives in ../tke-zeta-mu and builds to ../tke-zeta-mu/dist.
# Override with FRONTEND_DIST if the build output is placed elsewhere.
FRONTEND_DIST = Path(
    os.getenv("FRONTEND_DIST", Path(__file__).resolve().parent.parent / "tke-zeta-mu" / "dist"))
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")
else:
    print(f"WARNING: frontend build not found at {FRONTEND_DIST}; only the API will be served.")