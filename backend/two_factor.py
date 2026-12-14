"""Login codes from an authenticator app, like Microsoft Authenticator, for accounts that need them.

The app and the server share a secret key, given to the app once as a QR code. Both mix it with the time to
get the same 6-digit code, which changes every 30 seconds. Accounts made before this was added don't need one.
"""
import hmac
import time

import pyotp
import segno
from fastapi import APIRouter, Depends, HTTPException

from auth import require_admin
from database import get_db
from points import log

router = APIRouter()
ISSUER = "TKE Zeta Mu"   # the name people see in the app
STEP = 30                # seconds each code lasts


def start_setup(conn, user):
    """What the login page needs to show the QR code. The key stays the same until setup is finished."""
    secret = conn.execute(
        "UPDATE users SET totp_secret = COALESCE(totp_secret, %s) WHERE id = %s RETURNING totp_secret",
        (pyotp.random_base32(), user["id"]),
    ).fetchone()["totp_secret"]
    conn.commit()
    link = pyotp.TOTP(secret).provisioning_uri(name=user["email"], issuer_name=ISSUER)
    return {"step": "setup", "key": secret, "account": ISSUER,
            "qr": segno.make(link, error="l").svg_data_uri(scale=5, border=4, light="#fff")}


def matching_step(secret, code):
    """Which 30 seconds this code belongs to, or None if it's wrong. One either side is fine, for slow typing."""
    code = "".join(code.split())
    if not (code.isascii() and code.isdigit()):
        return None
    now = int(time.time()) // STEP
    for step in (now, now - 1, now + 1):
        if hmac.compare_digest(pyotp.TOTP(secret).generate_otp(step), code):
            return step
    return None


def use_code(conn, user, code):
    """Whether the code is right. Each one works once, and the first right one finishes setup."""
    step = matching_step(user["totp_secret"], code)
    if step is None:
        return False
    # One statement, so two logins at the same moment can't both use the same code.
    used = conn.execute(
        """
        UPDATE users SET totp_confirmed = TRUE, totp_last_step = %s
        WHERE id = %s AND totp_secret = %s AND totp_last_step < %s RETURNING id
        """,
        (step, user["id"], user["totp_secret"], step),
    ).fetchone()
    conn.commit()
    return used is not None


@router.post("/api/admin/users/{user_id}/reset-codes")
def reset_codes(user_id: int, user=Depends(require_admin)):
    """For a lost phone: logs them out everywhere, and they set up the app again at their next login. Never your own."""
    if user_id == user["id"]:
        raise HTTPException(status_code=400, detail="Another admin has to reset yours")
    with get_db() as conn:
        changed = conn.execute(
            """
            UPDATE users SET totp_secret = NULL, totp_confirmed = FALSE, totp_last_step = 0
            WHERE id = %s AND totp_required RETURNING name
            """,
            (user_id,),
        ).fetchone()
        if not changed:
            raise HTTPException(status_code=404, detail="That account is gone or doesn't use login codes")
        conn.execute("DELETE FROM sessions WHERE user_id = %s", (user_id,))
        log(conn, user, f"Reset {changed['name']}'s login codes")
    return {"id": user_id}
