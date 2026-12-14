"""Photos for rushees, parties and the blacklist.

They're kept in the database, not in a public folder, so only people who are logged in and
allowed to see them can open one. The browser shrinks each photo before sending it.
"""
import base64
import binascii
import secrets

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from auth import get_current_user, is_new_member, is_social_staff
from database import get_db

router = APIRouter(prefix="/api/photos")

MAX_FULL = 900_000
MAX_THUMB = 150_000


class PhotoIn(BaseModel):
    """A photo at two sizes, as base64 text. The browser makes both."""
    full: str = Field(max_length=MAX_FULL * 4 // 3 + 100)
    thumb: str = Field(max_length=MAX_THUMB * 4 // 3 + 100)


def decode(text):
    """Turn the text back into a photo, and make sure it's really a JPEG."""
    try:
        data = base64.b64decode(text, validate=True)
    except binascii.Error:
        data = b""
    if not data.startswith(b"\xff\xd8\xff"):
        raise HTTPException(status_code=400, detail="That photo couldn't be read. Try a different one.")
    return data


def replace_photo(conn, area, table, ident, photo):
    """Save a photo on a row of one of our tables, and delete the one it had."""
    old = conn.execute(f"SELECT photo_id FROM {table} WHERE id = %s", (ident,)).fetchone()
    if not old:
        raise HTTPException(status_code=404, detail="That item no longer exists. Refresh the page.")
    key = None
    if photo:
        key = secrets.token_urlsafe(16)
        conn.execute("INSERT INTO photos (id, area, full_size, thumb) VALUES (%s, %s, %s, %s)",
                     (key, area, decode(photo.full), decode(photo.thumb)))
    conn.execute(f"UPDATE {table} SET photo_id = %s WHERE id = %s", (key, ident))
    conn.execute("DELETE FROM photos WHERE id = %s", (old["photo_id"],))
    return {"photo_id": key}


def delete_with_photo(conn, table, ident):
    """Delete a row and the photo that went with it. Returns the deleted row."""
    row = conn.execute(f"DELETE FROM {table} WHERE id = %s RETURNING *", (ident,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="That item no longer exists. Refresh the page.")
    conn.execute("DELETE FROM photos WHERE id = %s", (row["photo_id"],))
    return row


@router.get("/{key}")
def get_photo(key: str, thumb: bool = False, user=Depends(get_current_user)):
    """Send a photo, if this person is allowed to see it. Blacklist photos are only for social staff."""
    column = "thumb" if thumb else "full_size"
    with get_db() as conn:
        row = conn.execute(f"SELECT area, {column} AS data FROM photos WHERE id = %s", (key,)).fetchone()
    if (not row or (row["area"] == "blacklist" and not is_social_staff(user))
            or (row["area"] != "party" and is_new_member(user))):
        raise HTTPException(status_code=404, detail="Photo not found")
    return Response(bytes(row["data"]), media_type="image/jpeg", headers={
        "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"})
