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


def require_admin(user=Depends(get_current_user)):
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return user
