# Who can do what

Everyone has one **website access** level, set in the Users panel. Rush and Social each have their own position on
top of that, set on their People tabs. The code for all of it is in `backend/auth.py`.

## Website access

| Level | In the code | What they can do |
| --- | --- | --- |
| New member | `new_member` | Only what's listed below |
| Member | `member` | See the regular pages, send excusals, sign up for jobs, and take part in rush and social |
| Work Party only | `work_party` | The same, plus everything on the Work Party page. For the pylortes. |
| Admin | `admin` | Everything, including being a chair in Rush and Social |

A new account can't log in until an admin approves it. Nobody can change their own level, so there's always at least
one admin left.

After 5 wrong passwords in 15 minutes, that email can't log in until some of them are 15 minutes old. The count is
kept in memory, so restarting the server clears it. The code is just above `login()` in `backend/main.py`.

## Positions

| Position | In the code | What it adds |
| --- | --- | --- |
| Interviewer | `rush_role = 'interviewer'` | Interview answers and notes |
| Rush chair | `rush_role = 'chair'` | Everything in Rush |
| Social | `social_role = 'social'` | Adding guests, the waitlist, and the warnings on guest lists |
| Hypophetes | `social_role = 'hypophetes'` | Changing social payments |
| Social chair | `social_role = 'chair'` | Everything in Social, including sober duty and payments |

`can_vote` says whether someone votes on bids. Members can add party guests once they've paid social in full, or if
it was turned on for them by hand.

## New members

New members are refused everything unless it's on a list. So anything added to the website is **off for them until
someone turns it on**. There are two lists, and something new needs to be on both:

- `NEW_MEMBER_CAN` in `backend/auth.py`: what the server lets them do
- `NEW_MEMBER_PAGES` in `tke-zeta-mu/src/layouts/Layout.astro`: the pages they can open

What they get now:

| They can see | They can't see |
| --- | --- |
| Points, and everyone's totals without ritual | Ritual points |
| House meetings and work parties | Rituals |
| Their own excusals, and they can send one | Excusals for rituals |
| Wash/Wait On and House Jobs, only to look at | Signing up, claiming or switching jobs |
| Social events and guest lists | Sober duty and payments |
| | Rush and Admin |

Ritual is taken out of the totals as well, because otherwise they could work it out by subtracting. A Rush or Social
position doesn't count while someone is a new member.

## Adding a check to a route

```python
@router.put("/something")
def change_something(data: SomethingIn, user=Depends(require_admin)):
```

| Use | Who gets in |
| --- | --- |
| `get_current_user` | Anyone logged in (new members only if the route is on their list) |
| `require_admin` | Admins |
| `require_manager` | Admins and Work Party. Also call `check_manage()` to make sure it's the right page. |
| `require_rush_chair`, `require_interviewer` | Rush positions |
| `require_social_chair`, `require_social_staff`, `require_payment_editor` | Social positions |

A route with none of these is open to the whole internet. Only signing up, logging in and logging out are like that.
