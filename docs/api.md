# The API

Every address the pages use to talk to the server, taken from the code. To try them out, run the server on your computer
and open http://localhost:8000/docs.

Who can use each one:

- **Logged in** is anyone with an account except new members. Some of these check more inside, like only letting you
  change your own things.
- **+ new members** means they're let in too, though they may get less back.
- **Admins** count as rush chair, interviewer, social chair, social staff and payment editor.

The rules themselves are in [Who can do what](access.md).

## Accounts

In `backend/main.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `POST /api/signup` | Anyone | Make an account. It can't log in until an admin approves it, and it needs a login code every time. |
| `POST /api/login` | Anyone | Check the password and login code, then start a session. |
| `POST /api/logout` | Anyone | End this session, and clear the cookie. |
| `GET /api/me` | Logged in + new members | Who is logged in. Every page asks for this first, to know what to show. |
| `GET /api/admin/users` | Admin | Every account, with the ones waiting for approval first. Admins only. |
| `POST /api/admin/approve/{user_id}` | Admin | Let a new account in, as a regular or a new member. Admins only. |
| `PUT /api/admin/users/{user_id}/role` | Admin | Change someone's website access. Admins only, and never their own. |
| `DELETE /api/admin/users/{user_id}` | Admin | Delete an account, or turn down a new one. Their place on the brother list stays. Admins only. |

## Login codes

In `backend/two_factor.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `POST /api/admin/users/{user_id}/reset-codes` | Admin | For a lost phone: logs them out everywhere, and they set up the app again at their next login. Never your own. |

## Points

In `backend/points.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/points` | Logged in + new members | Everything the Points page shows, with the totals worked out. |
| `POST /api/points/brothers` | Admin | Add someone to the brother list. |
| `PUT /api/points/brothers/{ident}` | Admin | Change someone's details. Moving out or going on IQP also opens up their room or coming jobs. |
| `PUT /api/points/brothers/{ident}/iqp` | Admin | Put someone away on IQP for a term, or bring them back. |
| `DELETE /api/points/brothers/{ident}` | Admin | Delete someone from the brother list, and everything that belongs to them. |
| `PUT /api/points/entries` | Admin | Set term totals. Points the website works out stay separate, so only the difference is stored. |
| `POST /api/points/award` | Admin | Add points on top of what each person already has in that column. |
| `POST /api/points/positions` | Admin | Add a chair position. |
| `PUT /api/points/positions/{ident}` | Admin | Change a chair position, who holds it or its points. |
| `DELETE /api/points/positions/{ident}` | Admin | Delete a chair position, and the points it gave. |
| `PUT /api/points/settings` | Admin | Change the numbers the point rules use. Everyone's totals change right away. |
| `POST /api/points/rooms` | Admin | Add a room to housing. |
| `PUT /api/points/rooms/{ident}` | Admin | Change a room's name, house or how many people it holds. |
| `DELETE /api/points/rooms/{ident}` | Admin | Delete a room. Anyone in it goes back to not having one. |
| `PUT /api/points/assignments` | Admin | Put someone in a room, if they live in the house and it isn't full. |
| `DELETE /api/points/assignments` | Admin | Take everyone out of their rooms, to start housing again. |
| `POST /api/points/import` | Admin | Preview a pasted spreadsheet, or replace all point data with it when replace is set. |
| `GET /api/points/log` | Admin | The last 300 things that were changed, newest first. |

## Attendance

In `backend/attendance.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/attendance/{kind}` | Logged in + new members | Everything the House Meeting or Work Party page shows. New members don't get rituals. |
| `POST /api/attendance/sessions` | Admin or Work Party | Add an event with everyone marked absent to start with, then apply any excusals already approved for it. |
| `PUT /api/attendance/sessions/{ident}` | Admin or Work Party | Change an event's details. Moving it to another day or kind checks the excusals again. |
| `DELETE /api/attendance/sessions/{ident}` | Admin or Work Party | Delete an event and its attendance, which also takes away the points it gave. |
| `PUT /api/attendance/sessions/{ident}/roll` | Admin or Work Party | Save only the people who changed, so two admins can take attendance together. |
| `PUT /api/attendance/rules` | Admin or Work Party | Change what each kind of event is worth. Past events change too. |
| `POST /api/attendance/{kind}/import` | Admin or Work Party | Preview a pasted attendance sheet, or save it when replace is set. |

## Excusals

In `backend/excusals.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/excusals/waiting` | Admin or Work Party | How many requests need a decision on each page, for the pop-up. |
| `GET /api/excusals/{kind}` | Logged in + new members | Members only get their own requests, because reasons can be personal. |
| `POST /api/excusals` | Logged in + new members | Send a request. It waits until an admin, or a pylortes for work parties, decides on it. |
| `DELETE /api/excusals/{ident}` | Logged in + new members | The sender or an admin can delete it. If it was approved, the person isn't excused anymore. |
| `PUT /api/excusals/{ident}/decision` | Admin or Work Party | Approve or deny a request. Changing the answer later also fixes the attendance. |

## Wash/Wait On

In `backend/wash.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `PUT /api/wash/me` | Logged in | Say who you are on the brother list, if your account isn't set up yet. |
| `GET /api/wash` | Logged in + new members | Everything the Wash/Wait On page shows for one calendar. Admins also get what they need to set it up. |
| `POST /api/wash/calendars/{ident}/signup` | Logged in | Sign yourself up. Every week skips days off and jobs that are full. |
| `DELETE /api/wash/spots/{ident}` | Logged in | Members can back out before the day if they signed themselves up. Admins can remove anyone. |
| `PUT /api/wash/spots/{ident}/claim` | Logged in | Say you did it. It doesn't count for points until an admin approves. |
| `PUT /api/wash/spots/status` | Admin | Mark brothers, and the new members with them, each with how it went for them. |
| `PUT /api/wash/calendars/{ident}/spot` | Admin | Put someone in a seat, swap who is in it, or empty it. |
| `POST /api/wash/calendars/{ident}/autofill` | Admin | Work out who would go where. Nothing is saved until save_autofill. |
| `POST /api/wash/calendars/{ident}/autofill/save` | Admin | Save what was previewed. Anyone who signed up, or whose spot was taken, meanwhile is skipped. |

## Wash/Wait On setup

In `backend/wash_setup.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `POST /api/wash/calendars` | Admin | Start a term. The meal plan is copied from the last one. |
| `PUT /api/wash/calendars/{ident}` | Admin | Change a term's setup. Refuses anything that would drop people who are signed up. |
| `PUT /api/wash/calendars/{ident}/closed` | Admin | Closing keeps the points as they are and stops all changes. |
| `DELETE /api/wash/calendars/{ident}` | Admin | Delete a term, its jobs and all the points from it. |
| `PUT /api/wash/calendars/{ident}/meal-plan` | Admin | Save who is on the meal plan. They're the ones who have to do wash and wait on. |
| `PUT /api/wash/calendars/{ident}/week-excusal` | Admin | Someone who doesn't need to sign up this week. Autofill skips them. |
| `PUT /api/wash/calendars/{ident}/day-off` | Admin | Make a day off, when nobody gains or loses points, or undo that. |
| `PUT /api/wash/calendars/{ident}/adjustments/{brother_id}` | Admin | Extra points, up or down, like the sheet's Manual column. |
| `PUT /api/wash/bigs` | Admin | Pair new members with their bigs. |
| `PUT /api/wash/accounts/{user_id}` | Admin | Change who an account is on the brother list. |

## House Jobs

In `backend/house.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/jobs` | Logged in + new members | Everything the House Jobs page shows for one calendar. Admins also get what they need to set it up. |
| `POST /api/jobs/calendars/{ident}/signup` | Logged in | Take an open job yourself. |
| `DELETE /api/jobs/spots/{ident}` | Logged in | Members can back out before the day if they took it themselves. Admins can remove anyone. |
| `PUT /api/jobs/spots/{ident}/claim` | Logged in | Say you did it. It doesn't count for points until an admin approves. |
| `PUT /api/jobs/spots/status` | Admin | Mark brothers, and the new members with them, each with how it went for them. |
| `PUT /api/jobs/calendars/{ident}/spot` | Admin | Give someone a job, or leave it open. |
| `POST /api/jobs/calendars/{ident}/fill` | Admin | Split the open jobs evenly between everyone on the list. Past days are left alone. |
| `POST /api/jobs/calendars/{ident}/clear` | Admin | Undo filling: open up coming jobs nobody has marked. Ones people took themselves stay. |

## House Jobs setup

In `backend/house_setup.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `POST /api/jobs/calendars` | Admin | Start a term. Jobs and people are copied from that house's last one. |
| `PUT /api/jobs/calendars/{ident}` | Admin | Change a term's name, dates or points. Refuses dates that would drop jobs people have. |
| `PUT /api/jobs/calendars/{ident}/closed` | Admin | Closing keeps the points as they are and stops all changes. |
| `DELETE /api/jobs/calendars/{ident}` | Admin | Delete a term, its jobs and all the points from it. |
| `POST /api/jobs/calendars/{ident}/jobs` | Admin | Add a job to a term. |
| `PUT /api/jobs/jobs/{ident}` | Admin | People already on it keep their days, even if it isn't done on that weekday anymore. |
| `DELETE /api/jobs/jobs/{ident}` | Admin | Delete a job, and the points people got from it. |
| `PUT /api/jobs/calendars/{ident}/roster` | Admin | Who lives in this house, or for out of house, who gets jobs. |
| `PUT /api/jobs/calendars/{ident}/day-off` | Admin | Make a day off, when nobody gains or loses points, or undo that. |
| `PUT /api/jobs/calendars/{ident}/adjustments/{brother_id}` | Admin | Extra points, up or down, like the sheet's Manual column. |

## Switching jobs

In `backend/switches.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `POST /api/{tab}/spots/{ident}/request` | Logged in | Ask to take a job from whoever has it. |
| `DELETE /api/{tab}/spots/{ident}/request` | Logged in | Cancel your own request. |
| `PUT /api/{tab}/spots/{ident}/request/{brother_id}` | Admin | Approve or deny a request. Approving moves the job, and drops everyone else's request for it. |

## Sober Duty

In `backend/sober.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/social/sober` | Logged in | Every date with who is on it, and the people who can be put on one. |
| `POST /api/social/sober/dates` | Social chair | Add a date. Officers and risk managers are picked right away if it isn't in the past. |
| `PUT /api/social/sober/dates/{ident}` | Social chair | Change a date. |
| `DELETE /api/social/sober/dates/{ident}` | Social chair | Delete a date and everyone on it. |
| `PUT /api/social/sober/dates/{ident}/spot` | Social chair | Put anyone on a spot, or open it up with no brother_id. |
| `POST /api/social/sober/dates/{ident}/pick` | Social chair | Fill what's open at random, or with `again`, start that role over. |
| `PUT /api/social/sober/people` | Social chair | Save the exec board and risk managers. Spots already filled don't change. |
| `POST /api/social/sober/paste` | Social chair | Add rows copied from the sober sheet: date, type, status, notes, 2 risks, 2 officers, then brothers. |

## Rush

In `backend/rush.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/rush` | Logged in | Everything the Rush page shows. Rush chairs also get the giveouts and everyone's access. |
| `GET /api/rush/rushees/{ident}` | Logged in | One rushee with their comments, interview notes and answers. |
| `POST /api/rush/rushees` | Logged in | Add a rushee. Any member can. |
| `PUT /api/rush/rushees/{ident}` | Logged in | Change a rushee's details. Any member can. |
| `DELETE /api/rush/rushees/{ident}` | Rush chair | Delete a rushee and their photo. If they're on the voting screen, that stops too. |
| `PUT /api/rush/rushees/{ident}/photo` | Logged in | Add or change a rushee's photo. |
| `PUT /api/rush/rushees/{ident}/rating` | Logged in | Give a rushee 1 to 5 stars, or change what you gave. Returns the new average. |
| `POST /api/rush/rushees/{ident}/notes` | Logged in | Add a comment, or an interview note if you're an interviewer. |
| `DELETE /api/rush/notes/{ident}` | Logged in | Delete what you wrote. Rush chairs can delete anyone's. |
| `PUT /api/rush/rushees/{ident}/answers` | Interviewer | Only saves the answers it's sent, so two interviewers can work at once. |
| `PUT /api/rush/rushees/{ident}/decision` | Rush chair | Set a bid decision by hand. It changes in their voting rounds too. |
| `PUT /api/rush/questions` | Rush chair | Takes the whole list in order. Removed questions are hidden, so their answers aren't lost. |
| `POST /api/rush/rounds` | Rush chair | Add a voting round. |
| `PUT /api/rush/rounds/{ident}` | Rush chair | Change a round's number, date or how many people are there. |
| `DELETE /api/rush/rounds/{ident}` | Rush chair | Delete a round. If it's being voted on, that stops too. Decisions on rushees stay. |
| `PUT /api/rush/rounds/{ident}/rushees` | Rush chair | Change who is in a round, or their order. |
| `POST /api/rush/rounds/{ident}/sort` | Rush chair | Add everyone who can be voted on, in a good order. People already decided stay at the top. |
| `PUT /api/rush/giveouts/order` | Rush chair | Save the order bids go out in. |
| `PUT /api/rush/giveouts/{ident}` | Rush chair | Save who is driving out to give a bid. |
| `POST /api/rush/giveouts/{ident}/{step}` | Rush chair | Note when a car left or got back. "undo" takes back the last one. |
| `PUT /api/rush/people/{ident}` | Rush chair | Change someone's Rush access, or whether they vote. Counts right away, even mid vote. |
| `GET /api/rush/export/bids` | Rush chair | Download everyone with a bid, and how to reach them. |
| `GET /api/rush/export/all` | Rush chair | Download every rushee with their answers, notes and comments. |

## Live voting

In `backend/rush_live.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/rush/live` | Logged in | Answers as soon as something changes, or after WAIT seconds if nothing does. |
| `POST /api/rush/live/vote` | Logged in | Vote, or change your vote while it's open. |
| `POST /api/rush/live/show` | Rush chair | Start the presentation, or move it to another rushee. |
| `POST /api/rush/live/open` | Rush chair | Put a rushee on the screen and start the timer. |
| `POST /api/rush/live/close` | Rush chair | End the vote before the timer does. |
| `POST /api/rush/live/reset` | Rush chair | Throw away the votes for the rushee on screen, and the result they gave. |
| `POST /api/rush/live/end` | Rush chair | End the presentation, saving the vote first if one is open. |

## Social

In `backend/social.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/social` | Logged in + new members | Everything the Social page opens with: the parties, your own guests, jobs and saved groups. |
| `POST /api/social/parties` | Social chair | Add a party. |
| `PUT /api/social/parties/{ident}` | Social chair | Change a party's details or limits. |
| `DELETE /api/social/parties/{ident}` | Social chair | Delete a party with its photo and guest list. |
| `PUT /api/social/parties/{ident}/photo` | Social chair | Add or change a party's photo. |
| `PUT /api/social/parties/{ident}/open` | Social chair | Open or close the guest list. It has to be closed to check people in. |
| `PUT /api/social/parties/{ident}/archived` | Social chair | Hide an old party from everyone but chairs, or bring it back. |
| `PUT /api/social/parties/{ident}/vouch-code` | Social chair | Set the code needed to let someone in who isn't on the list. |
| `GET /api/social/parties/{ident}` | Logged in + new members | A party's guests. Warnings only go to social staff, and how often a guest came before only to chairs. |
| `GET /api/social/parties/{ident}/export` | Logged in | Download the guest list, without the waitlist. |
| `POST /api/social/parties/{ident}/guests` | Logged in | Guests over your limit go on the waitlist. Social chairs have no limit. |
| `POST /api/social/parties/{ident}/vouch` | Logged in | Let someone in who isn't on the list. Needs the code, and never works for the blacklist. |
| `POST /api/social/guests/{ident}/approve` | Logged in | Move a guest off the waitlist. |
| `POST /api/social/guests/{ident}/check-in` | Logged in | Mark a guest as having arrived. |
| `POST /api/social/guests/{ident}/undo-check-in` | Social chair | Undo checking in a guest. |
| `DELETE /api/social/guests/{ident}` | Logged in | Take a guest off. Members can only take off their own, and not after they've arrived. |
| `POST /api/social/lookup` | Logged in | What we know about names before they're added. Gender is a guess from the shared groups. |

## Social setup

In `backend/social_setup.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/social/setup` | Social staff | Class years and groups are for all social staff to see. The rest is only for chairs. |
| `PUT /api/social/jobs` | Social chair | Save the jobs and time slots every party uses. Shifts for ones that are gone go too. |
| `GET /api/social/parties/{ident}/shifts` | Social chair | Who is doing what at a party. |
| `PUT /api/social/parties/{ident}/shifts` | Social chair | Replace a party's whole schedule. |
| `POST /api/social/read-shifts` | Social chair | Works out a pasted schedule without saving it, so it can be checked first. |
| `POST /api/social/blacklist` | Social chair | Add someone to the blacklist. |
| `PUT /api/social/blacklist/{ident}` | Social chair | Change someone's blacklist entry. |
| `DELETE /api/social/blacklist/{ident}` | Social chair | Take someone off the blacklist, and delete their photo. |
| `PUT /api/social/blacklist/{ident}/photo` | Social chair | Add or change the photo on a blacklist entry. |
| `POST /api/social/roster` | Social chair | Add names to a class year, skipping any already on a list. |
| `POST /api/social/roster/advance` | Social chair | Move everyone up a year, for the start of a school year. Seniors are removed. |
| `DELETE /api/social/roster/year/{year}` | Social chair | Remove everyone in one class year. |
| `PUT /api/social/roster/{ident}` | Social chair | Move someone to another class year. |
| `DELETE /api/social/roster/{ident}` | Social chair | Remove someone from the class list. |
| `PUT /api/social/a-term` | Social chair | Turn the freshman warning on or off. |
| `POST /api/social/groups` | Logged in | Make a group for yourself, or a shared one if you're a chair. |
| `PUT /api/social/groups/{ident}` | Logged in | Change a group's name or kind. |
| `DELETE /api/social/groups/{ident}` | Logged in | Delete a group and everyone in it. |
| `POST /api/social/groups/{ident}/members` | Logged in | Add people to a group, skipping any already in it. |
| `DELETE /api/social/groups/members/{ident}` | Logged in | Take someone out of a group. |
| `GET /api/social/stats/{ident}` | Social chair | How a party went: who came, when, and who brought the most. |
| `PUT /api/social/people/{ident}` | Social chair | Change someone's Social position. Never your own. |

## Social payments

In `backend/social_payments.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/social/payments` | Logged in | What social costs, who has paid, and who can add guests. Everyone but new members can see it. |
| `PUT /api/social/payments` | Payment editor | Change what social costs. What people have paid stays the same. |
| `POST /api/social/payments/reset` | Payment editor | Everyone has to pay again. Risk managers stay as they are. |
| `PUT /api/social/payments/{ident}` | Payment editor | Change what someone has paid, their risk manager status, or their social privileges. |

## Photos

In `backend/photos.py`.

| Address | Who | What it does |
| --- | --- | --- |
| `GET /api/photos/{key}` | Logged in + new members | Send a photo, if this person is allowed to see it. Blacklist photos are only for social staff. |
