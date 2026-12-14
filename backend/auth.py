"""Who is logged in, and what they're allowed to do.

Nearly every route gets its user from one of the functions here, usually with Depends(...). The pages hide
buttons people can't use, but this is what actually stops them.
"""
from fastapi import Cookie, Depends, HTTPException, Request

from database import get_db


# What someone owes for social, for queries that join users u and social_settings cfg. Past risk
# managers pay half, rounded up to the cent, and current ones pay nothing.
OWED = """(CASE u.risk_manager WHEN 'current' THEN 0 WHEN 'past' THEN (cfg.payment_cents + 1) / 2
            ELSE cfg.payment_cents END)"""
# Until the payment is set, nobody counts as paid except current risk managers.
HAS_PAID = f"(u.risk_manager = 'current' OR (cfg.payment_cents > 0 AND u.paid_cents >= {OWED}))"


# Everything a new member can do. Anything that isn't here is refused, so new parts of the website are
# off for them until they're added to this list. The pages they can open are listed in Layout.astro.
NEW_MEMBER_CAN = {
    ("GET", "/api/me"),
    ("GET", "/api/points"),                # without ritual
    ("GET", "/api/attendance/{kind}"),     # without rituals
    ("GET", "/api/excusals/{kind}"),       # only their own
    ("POST", "/api/excusals"),             # not for rituals
    ("DELETE", "/api/excusals/{ident}"),   # only their own
    ("GET", "/api/wash"),
    ("GET", "/api/jobs"),
    ("GET", "/api/social"),                # events only, not sober duty or payments
    ("GET", "/api/social/parties/{ident}"),
    ("GET", "/api/photos/{key}"),          # only party photos
}


def is_new_member(user):
    return user["role"] == "new_member"


def check_new_member(user, request):
    """Refuse anything that isn't in NEW_MEMBER_CAN."""
    route = getattr(request.scope.get("route"), "path", None)
    if (request.method, route) not in NEW_MEMBER_CAN:
        raise HTTPException(status_code=403, detail="New members don't have access to that.")
    # Any Rush or Social position they were given doesn't count while they're a new member.
    user.update(rush_role="", can_vote=False, social_role="", social_privileges=False)


def get_current_user(request: Request, session_token: str | None = Cookie(default=None)):
    """The logged in account, from the session cookie. Use this for anything everyone can see."""
    if not session_token:
        raise HTTPException(status_code=401, detail="Not logged in")
    with get_db() as conn:
        user = conn.execute(
            f"""
            SELECT u.id, u.name, u.email, u.role, u.approved,
                   u.rush_role, u.can_vote, u.social_role, u.social_privileges, {HAS_PAID} AS has_paid
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            CROSS JOIN social_settings cfg
            WHERE s.token = %s
            """,
            (session_token,),
        ).fetchone()
    if not user:
        raise HTTPException(status_code=401, detail="Invalid session")
    if is_new_member(user):
        check_new_member(user, request)
    return user


# Access levels: "new_member" can only do what's in NEW_MEMBER_CAN, "member" can only view, "admin" can
# change everything, and "work_party" (for the pylortes) can change everything on the Work Party page
# and nothing else.
ROLES = {"new_member": "New member", "member": "Member", "work_party": "Work Party only", "admin": "Admin"}


def can_manage(user, kind):
    """Whether this account can change the "house_meeting" or "work_party" page."""
    return user["role"] == "admin" or (user["role"] == "work_party" and kind == "work_party")


def check_manage(user, event_type):
    """Refuse if this account can't change the page this type of event is on."""
    if not can_manage(user, "work_party" if event_type == "WP" else "house_meeting"):
        raise HTTPException(status_code=403, detail="You only have access to change Work Party.")


def require_manager(user=Depends(get_current_user)):
    """Admins and the pylortes. Routes using this must also check which page is being changed."""
    if user["role"] not in ("admin", "work_party"):
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


def require_admin(user=Depends(get_current_user)):
    """Website admins only."""
    if user["role"] != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


# Rush and Social each have their own levels, given out on their People tabs. Website admins can
# do everything in both.
def is_rush_chair(user):
    """Runs rush: decisions, voting rounds, bid giveouts and who has Rush access."""
    return user["role"] == "admin" or user["rush_role"] == "chair"


def is_interviewer(user):
    """Can fill in interviews. Rush chairs can too."""
    return is_rush_chair(user) or user["rush_role"] == "interviewer"


def is_social_chair(user):
    """Runs social: parties, the front door, the blacklist, sober duty and who has Social access."""
    return user["role"] == "admin" or user["social_role"] == "chair"


def is_social_staff(user):
    """People who approve the waitlist and see the warnings on guest lists."""
    return is_social_chair(user) or user["social_role"] == "social"


def can_add_guests(user):
    """Members need social privileges: from paying all of social, or turned on for them by hand."""
    return not is_new_member(user) and (is_social_staff(user) or user["has_paid"] or user["social_privileges"])


def can_edit_payments(user):
    """Can change who has paid social: admins, social chairs and the Hypophetes."""
    return is_social_chair(user) or user["social_role"] == "hypophetes"


def requires(check, message):
    """Make a Depends() check out of one of the functions above, with the message to show if it fails."""
    def dependency(user=Depends(get_current_user)):
        if not check(user):
            raise HTTPException(status_code=403, detail=message)
        return user
    return dependency


require_rush_chair = requires(is_rush_chair, "Only rush chairs can do that.")
require_interviewer = requires(is_interviewer, "Only interviewers and rush chairs can do that.")
require_social_chair = requires(is_social_chair, "Only social chairs can do that.")
require_payment_editor = requires(
    can_edit_payments, "Only admins, social chairs and the Hypophetes can change social payments.")
require_social_staff = requires(is_social_staff, "You don't have access to that.")
