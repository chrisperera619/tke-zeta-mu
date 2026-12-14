from fastapi import Cookie, Depends, HTTPException

from database import get_db


def get_current_user(session_token: str | None = Cookie(default=None)):
    if not session_token:
        raise HTTPException(status_code=401, detail="Not logged in")
    with get_db() as conn:
        user = conn.execute(
            """
            SELECT u.id, u.name, u.email, u.role, u.approved
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = %s
            """,
            (session_token,),
        ).fetchone()
    if not user:
        raise HTTPException(status_code=401, detail="Invalid session")
    return user


# Access levels: "member" can only view, "admin" can change everything, and "work_party" (for the
# pylortes) can change everything on the Work Party page and nothing else.
ROLES = {"member": "Member", "work_party": "Work Party only", "admin": "Admin"}


def can_manage(user, kind):
    """Whether this account can change the "house_meeting" or "work_party" page."""
    return user["role"] == "admin" or (user["role"] == "work_party" and kind == "work_party")


def check_manage(user, event_type):
    if not can_manage(user, "work_party" if event_type == "WP" else "house_meeting"):
        raise HTTPException(status_code=403, detail="You only have access to change Work Party.")


def require_manager(user=Depends(get_current_user)):
    """Admins and the pylortes. Routes using this must also check which page is being changed."""
    if user["role"] not in ("admin", "work_party"):
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


def require_admin(user=Depends(get_current_user)):
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return user
