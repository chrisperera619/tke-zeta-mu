"""Who has paid social. Everyone can see it; admins, social chairs and the Hypophetes can change it."""
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from auth import HAS_PAID, OWED, can_edit_payments, get_current_user, require_payment_editor
from database import get_db
from social import social_log

router = APIRouter(prefix="/api/social/payments")

RISK_LABELS = {"": "not a risk manager", "past": "a past risk manager (pays half)",
               "current": "a current risk manager (pays nothing)"}


class AmountIn(BaseModel):
    """What social costs, in dollars."""
    amount: Decimal = Field(ge=0, le=100_000, decimal_places=2)


class PaymentIn(BaseModel):
    paid: Decimal | None = Field(default=None, ge=0, le=100_000, decimal_places=2)  # in total so far
    risk_manager: Literal["", "past", "current"] | None = None
    privileges: bool | None = None  # turned on by hand; paying in full turns them on anyway


@router.get("")
def get_payments(user=Depends(get_current_user)):
    """What social costs, who has paid, and who can add guests. Everyone but new members can see it."""
    with get_db() as conn:
        cents = conn.execute("SELECT payment_cents FROM social_settings").fetchone()["payment_cents"]
        people = conn.execute(
            f"""
            SELECT u.id, u.name, u.risk_manager, u.paid_cents, {OWED} AS owed_cents, {HAS_PAID} AS has_paid,
                   (u.role <> 'new_member' AND ({HAS_PAID} OR u.role = 'admin' OR u.social_role IN ('social', 'chair')))
                       AS auto_privileges,
                   (u.role <> 'new_member' AND u.social_privileges) AS social_privileges
            FROM users u CROSS JOIN social_settings cfg WHERE u.approved = 1 ORDER BY lower(u.name), u.id
            """).fetchall()
    return {"payment_cents": cents, "can_edit": can_edit_payments(user), "people": people}


@router.put("")
def set_amount(data: AmountIn, user=Depends(require_payment_editor)):
    """Change what social costs. What people have paid stays the same."""
    with get_db() as conn:
        conn.execute("UPDATE social_settings SET payment_cents = %s", (int(data.amount * 100),))
        social_log(conn, user, f"Set the social payment to ${data.amount:.2f}")
    return {}


@router.post("/reset")
def start_new_term(user=Depends(require_payment_editor)):
    """Everyone has to pay again. Risk managers stay as they are."""
    with get_db() as conn:
        count = conn.execute("UPDATE users SET paid_cents = 0, social_privileges = FALSE WHERE paid_cents > 0 OR social_privileges").rowcount
        social_log(conn, user, f"Started a new term: cleared payments and social privileges for {count} people")
    return {"count": count}


@router.put("/{ident}")
def set_payment(ident: int, data: PaymentIn, user=Depends(require_payment_editor)):
    """Change what someone has paid, their risk manager status, or their social privileges."""
    if data.paid is None and data.risk_manager is None and data.privileges is None:
        raise HTTPException(status_code=400, detail="Nothing to change.")
    with get_db() as conn:
        if data.privileges and conn.execute(
                "SELECT 1 FROM users WHERE id = %s AND role = 'new_member'", (ident,)).fetchone():
            raise HTTPException(status_code=400, detail="New members can't have social privileges.")
        person = conn.execute(
            """
            UPDATE users SET paid_cents = COALESCE(%s, paid_cents), risk_manager = COALESCE(%s, risk_manager),
                             social_privileges = COALESCE(%s, social_privileges)
            WHERE id = %s AND approved = 1 RETURNING name
            """, (None if data.paid is None else int(data.paid * 100), data.risk_manager, data.privileges,
                  ident)).fetchone()
        if not person:
            raise HTTPException(status_code=404, detail="That account is gone or not approved yet.")
        if data.paid:
            row = conn.execute(
                f"SELECT {OWED} AS owed, cfg.payment_cents FROM users u CROSS JOIN social_settings cfg WHERE u.id = %s",
                (ident,)).fetchone()
            if not row["payment_cents"]:
                raise HTTPException(status_code=400, detail="Set the social payment first.")
            if data.paid * 100 > row["owed"]:
                raise HTTPException(
                    status_code=400, detail=f"{person['name']} only owes ${row['owed'] / 100:.2f} in total.")
        if data.paid is not None:
            social_log(conn, user, f"Set {person['name']}'s social paid so far to ${data.paid:.2f}")
        if data.risk_manager is not None:
            social_log(conn, user, f"Marked {person['name']} as {RISK_LABELS[data.risk_manager]}")
        if data.privileges is not None:
            social_log(conn, user, f"Turned {person['name']}'s social privileges {'on' if data.privileges else 'off'}")
    return {"id": ident}
