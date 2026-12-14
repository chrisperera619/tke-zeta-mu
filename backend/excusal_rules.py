"""Keeps attendance in step with approved excusals."""


def lock_excusals(conn):
    """Make approving an excusal and adding its event wait for each other.

    Without this, doing both at the same moment could leave the person marked absent.
    """
    conn.execute("LOCK TABLE excusals IN SHARE ROW EXCLUSIVE MODE")


def apply_excusals(conn, session_id=None):
    """Turn absences into excused for approved excusals. Anyone marked present stays present.

    Looks at one event, or at every excusal that hasn't been applied to its event yet.
    """
    conn.execute(
        """
        WITH due AS (
            SELECT e.id AS excusal_id, s.id AS session_id, e.brother_id
            FROM excusals e
            JOIN attendance_sessions s ON s.type = e.type AND s.held_on = e.held_on
            WHERE e.status = 'approved' AND (
                s.id = %(session)s OR (%(session)s::int IS NULL AND e.applied_to IS DISTINCT FROM s.id))
        ), marked AS (
            UPDATE attendance_marks m SET status = 'E' FROM due
            WHERE m.session_id = due.session_id AND m.brother_id = due.brother_id AND m.status = 'A'
        )
        UPDATE excusals SET applied_to = due.session_id FROM due WHERE excusals.id = due.excusal_id
        """, {"session": session_id})


def undo_excusal(conn, excusal):
    """An approved excusal was denied after all, so the person goes back to absent."""
    conn.execute(
        """
        UPDATE attendance_marks m SET status = 'A' FROM attendance_sessions s
        WHERE s.id = m.session_id AND s.type = %s AND s.held_on = %s
            AND m.brother_id = %s AND m.status = 'E'
        """, (excusal["type"], excusal["held_on"], excusal["brother_id"]))
    conn.execute("UPDATE excusals SET applied_to = NULL WHERE id = %s", (excusal["id"],))
