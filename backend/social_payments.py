"""Who has paid social. Everyone can see it; admins, social chairs and the Hypophetes can change it."""
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from auth import can_edit_payments, get_current_user, require_payment_editor
from database import get_db
from social import social_log

router = APIRouter(prefix="/api/social/payments")

RISK_LABELS = {"": "not a risk manager", "past": "a past risk manager (pays half)",
               "current": "a current risk manager (pays nothing)"}


class AmountIn(BaseModel):
    amount: Decimal = Field(ge=0, le=100_000, decimal_places=2)


class PaymentIn(BaseModel):
    paid: bool | None = None
    risk_manager: Literal["", "past", "current"] | None = None


def owed(cents, risk_manager):
    """Past risk managers pay half, rounded up to the cent. Current ones pay nothing."""
    return {"": cents, "past": (cents + 1) // 2, "current": 0}[risk_manager]


@router.get("")
def get_payments(user=Depends(get_current_user)):
    with get_db() as conn:
        cents = conn.execute("SELECT payment_cents FROM social_settings").fetchone()["payment_cents"]
        people = conn.execute(
            """
            SELECT id, name, risk_manager, paid_social AS paid FROM users
            WHERE approved = 1 ORDER BY lower(name), id
            """).fetchall()
    for person in people:
        person["owed_cents"] = owed(cents, person["risk_manager"])
    return {"payment_cents": cents, "can_edit": can_edit_payments(user), "people": people}


@router.put("")
def set_amount(data: AmountIn, user=Depends(require_payment_editor)):
    with get_db() as conn:
        conn.execute("UPDATE social_settings SET payment_cents = %s", (int(data.amount * 100),))
        social_log(conn, user, f"Set the social payment to ${data.amount:.2f}")
    return {}


@router.post("/reset")
def start_new_term(user=Depends(require_payment_editor)):
    """Everyone has to pay again. Risk managers stay as they are."""
    with get_db() as conn:
        count = conn.execute("UPDATE users SET paid_social = FALSE WHERE paid_social").rowcount
        social_log(conn, user, f"Marked everyone as not paid ({count} had paid)")
    return {"count": count}


@router.put("/{ident}")
def set_payment(ident: int, data: PaymentIn, user=Depends(require_payment_editor)):
    if data.paid is None and data.risk_manager is None:
        raise HTTPException(status_code=400, detail="Nothing to change.")
    with get_db() as conn:
        person = conn.execute(
            """
            UPDATE users SET paid_social = COALESCE(%s, paid_social), risk_manager = COALESCE(%s, risk_manager)
            WHERE id = %s AND approved = 1 RETURNING name
            """, (data.paid, data.risk_manager, ident)).fetchone()
        if not person:
            raise HTTPException(status_code=404, detail="That account is gone or not approved yet.")
        if data.paid is not None:
            social_log(conn, user, f"Marked {person['name']} as {'paid' if data.paid else 'not paid'}")
        if data.risk_manager is not None:
            social_log(conn, user, f"Marked {person['name']} as {RISK_LABELS[data.risk_manager]}")
    return {"id": ident}
