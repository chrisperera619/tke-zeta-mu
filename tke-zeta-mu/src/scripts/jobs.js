// The House Jobs page: each house's calendar of jobs, taking open ones, saying they're done, and approving.
import { LINK, SMALL as SMALL_BUTTON, dialog, openDialog, plural, runPage, tabsEl, values, view } from "./page.js";
import { CARD, INPUT, PRIMARY, adminLink, button, choice, esc, options, request, showMessage, tabButton } from "./ui.js";
import {
  STATUS, WEEKDAYS, addDays, isAway, isOff, littles, look, nameOf, notMarked, onSpot, people, person, shortDay,
  setMonth, setWeek, spotById, state, toApprove, weekday,
} from "./wash-data.js";
import { CORNER, EMPTY, EVENT, TAKEN, TAP, addMonths, openSpot, termCalendar, weekBar } from "./month.js";
import { change, here, houseLabel, jobById, refresh, send, setDraw, spotAt, spotName } from "./jobs-data.js";
import { requests, switching } from "./switches.js";
import { pointsHtml, setupActions, setupChanges, setupForms, setupHtml } from "./jobs-setup.js";

const signed = (n) => `${n > 0 ? "+" : ""}${n}`;
// On a phone the job is on the left and its person is a big button on the right.
const NAME = `rounded-md text-left ${TAP} max-md:w-1/2 max-md:shrink-0 max-md:px-3 max-md:py-2.5 md:mt-0.5 md:block md:w-full md:px-2 md:py-0.5`;
const SMALL = `${SMALL_BUTTON} ${TAP}`;
const HOUSE_COLORS = { big_house: "border-l-red-500!", small_house: "border-l-sky-400!", out_of_house: "border-l-emerald-500!" };
// Most jobs are handed out, so "Signed up" would be wrong here.
const label = (s) => (s.status === "planned" && !isOff(s.day) ? "Not marked" : look(s)[0]);
const badge = (s) => `<span class="rounded border px-2 py-0.5 text-xs font-semibold ${look(s)[1]}">${label(s)}</span>`;

const switches = switching({ send, change, label: spotName, allowed: (_, me) => state.data.roster.includes(me) });

/* ---------- The top: what this person has to do ---------- */

// Asks who they are on the brother list, if their account isn't set up yet.
function pickNameHtml() {
  const { brothers, claimed } = state.data;
  return `<form data-form="me" class="${CARD} mb-6 flex flex-wrap items-end gap-3">
    <label class="text-sm text-zinc-400 grow">Pick your name first. You only do this once.
      <select name="brother_id" required class="${INPUT} block mt-1 w-full"><option value="">Choose your name...</option>${options(people(brothers.filter((b) => !claimed.includes(b.id))))}</select></label>
    <button class="${PRIMARY}">That's me</button></form>`;
}

const markHelp = () => `<p class="mt-2 text-xs text-zinc-400">${state.data.view_only ? "After you do a job, an admin marks it and you get the points."
  : "After you do a job, mark it here. An admin has to approve it before you get the points."}</p>`;

// One of this person's own jobs, with what they can do about it.
function mySpotHtml(s) {
  const { today, can_edit, calendar } = state.data;
  let buttons = "";
  if (!calendar.closed && !isOff(s.day) && !state.data.view_only) {
    if (s.status === "claimed") buttons = button("Undo", "undo-claim", SMALL, `data-id="${s.id}"`);
    else if (s.status === "planned" && s.day <= today) buttons = button("I did it", "claim", SMALL, `data-id="${s.id}"`);
    else if (s.status === "planned" && !s.little && (s.self_signed || can_edit)) buttons = button("Take me off", "leave", LINK, `data-id="${s.id}"`);
  }
  return `<li class="flex flex-wrap items-center gap-2 border-t border-zinc-800 py-2"><div class="grow basis-60"><p class="font-semibold text-zinc-100">${esc(spotName(s))}</p>
    <p class="text-xs text-zinc-400">${esc(jobById(s.job_id).description)}</p></div>${badge(s)}${buttons}</li>`;
}

// This person's jobs for the week, or whose jobs they go along on.
function mineHtml() {
  const { me, spots, today, roster } = state.data;
  if (!me) return state.data.view_only ? "" : pickNameHtml();
  const { week } = state;
  const inWeek = (s) => s.day >= week && s.day <= addDays(week, 6);
  // This week's, plus any older ones that still need marking. New members don't have to mark theirs.
  const toShow = (s) => inWeek(s) || (s.day < today && !isOff(s.day) && (s.status === "claimed" || (s.status === "planned" && !s.little)));
  const mine = spots.flatMap(onSpot).filter((s) => s.brother_id === me && toShow(s));
  const self = person(me), big = self.new_member && person(self.big_id);
  const intro = isAway(me) ? "You're away on IQP this term, so you don't have jobs."
    : big ? `You can do these jobs with your big, <b class="text-zinc-100">${nameOf(big.id)}</b>, and you both get points. You don't lose points if you don't.`
      : self.new_member ? "New members do jobs with their big. Yours isn't set yet, so ask an admin."
        : roster.includes(me) || mine.length ? "Your jobs this week:" : `You're not on the ${houseLabel()} list.`;
  if (!mine.length && !self.new_member && !roster.includes(me) && !isAway(me)) return `<p class="mb-4 text-sm text-zinc-400">${intro}</p>`;
  return `<section class="${CARD} mb-6 text-sm"><div class="mb-3 hidden md:block">${weekBar()}</div><p>${intro}</p>
    ${mine.length ? `<ul class="mt-3">${mine.map(mySpotHtml).join("")}</ul>${markHelp()}`
      : isAway(me) || (self.new_member && !big) ? "" : `<p class="mt-2 text-zinc-400">${big ? "They don't" : "You don't"} have any jobs this week.</p>`}</section>`;
}

/* ---------- The month ---------- */

/** Who has a job, or a button to take it. */
// Who has a job on one day, or the button to take it.
function nameHtml(job, day) {
  const { me, can_edit, today, calendar, roster } = state.data;
  const s = spotAt(job.id, day);
  const at = `data-day="${day}" data-job="${job.id}"`;
  const where = `${esc(job.name)} ${WEEKDAYS[weekday(day)]} ${shortDay(day)}`;
  if (s) {
    const [, ...others] = onSpot(s);
    // Once a new member is marked, their name gets its own color, in case it isn't the same as their big's.
    const pair = others.map((p) => (p.status === "planned" ? nameOf(p.brother_id) : `<span class="rounded border px-1 ${look(p)[1]}">${nameOf(p.brother_id)}</span>`)).join(", ");
    const text = `${nameOf(s.brother_id)}${pair ? ` <span class="font-normal">with ${pair}</span>` : ""}${switches.noteHtml(s)}`;
    // Names that haven't been marked are plain, like on Sober Duty. Marked ones get their status color.
    const plain = s.status === "planned" && !isOff(day);
    const style = `${NAME} font-semibold ${plain ? `${TAKEN} ${can_edit ? "hover:bg-zinc-600" : ""}` : `border ${look(s)[1]}`}${s.brother_id === me ? " font-bold underline" : ""}`;
    const title = `title="${where}. ${[s, ...others].map((p) => `${nameOf(p.brother_id)}: ${label(p)}`).join(". ")}"`;
    return can_edit ? button(text, "edit-spot", style, `${at} ${title}`) : switches.askButton(s, text, style, title) || `<span class="${style}" ${title}>${text}</span>`;
  }
  if (calendar.closed || isOff(day)) return `<span class="${NAME} ${EMPTY}">Empty</span>`;
  const open = `${NAME} ${openSpot(day < today)}`;
  if (can_edit) return button("+ Add", "edit-spot", open, `${at} aria-label="Put someone on ${where}"`);
  return roster.includes(me) && !state.data.view_only && !isAway(me) && day >= today ? button("+ Take it", "sign-up", open, `${at} aria-label="Take ${where}"`)
    : `<span class="${NAME} ${day < today ? EMPTY : "text-zinc-400"}">${day < today ? "Empty" : "Open"}</span>`;
}

const inTerm = (day) => day >= state.data.calendar.starts_on && day <= state.data.calendar.ends_on;
const runs = (job, day) => inTerm(day) && job.days.includes(weekday(day));

const jobsOn = (day) => state.data.jobs.filter((job) => runs(job, day) || spotAt(job.id, day));

// The day off label, or the button admins make one with.
function dayOffHtml(day) {
  const { calendar, can_edit } = state.data;
  const off = isOff(day);
  if (can_edit && jobsOn(day).length && !calendar.closed) return button(off ? "Day off (undo)" : "Make day off", "day-off", `${CORNER} ${off ? "text-purple-300" : "text-zinc-500 max-md:text-zinc-300"}`, `data-day="${day}"`);
  return off ? '<span class="text-[11px] text-purple-300">Day off</span>' : "";
}

// Every job on one day of the calendar.
function dayHtml(day) {
  const { me, house, today, calendar } = state.data;
  const list = jobsOn(day);
  if (!list.length) return "";
  const spots = list.map((job) => spotAt(job.id, day)).filter(Boolean);
  const open = list.length - spots.length;
  const mine = spots.some((s) => onSpot(s).some((p) => p.brother_id === me));
  return `<div class="${EVENT} ${HOUSE_COLORS[house]} ${mine ? "ring-2 ring-white" : ""}"><p class="font-bold text-white max-md:text-base">${plural(list.length, "job")}${open && day >= today && !isOff(day) && !calendar.closed ? ` <span class="ml-1 font-normal text-zinc-400">${open} open</span>` : ""}</p>
    <ul class="mt-1.5 space-y-1.5">${list.map((job) => `<li title="${esc(job.description)}" class="max-md:flex max-md:items-center max-md:justify-between max-md:gap-3"><span class="text-zinc-400 max-md:text-zinc-300">${esc(job.name)}</span> ${nameHtml(job, day)}</li>`).join("")}</ul></div>`;
}

// The Calendar tab.
function calendarHtml() {
  const { calendar, can_edit, jobs, spots } = state.data;
  const used = new Set([...jobs.flatMap((j) => j.days), ...spots.map((s) => weekday(s.day))]);
  return `${calendar.closed ? `<p class="${CARD} mb-6 text-sm">This term is closed, so nothing can be changed.</p>` : ""}
    ${mineHtml()}${switches.waitingHtml()}
    ${jobs.length ? termCalendar({ corner: dayOffHtml, body: dayHtml, narrow: [0, 1, 2, 3, 4, 5, 6].filter((d) => !used.has(d)), empty: "No jobs this week.",
      phoneDays: [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(state.week, n)).filter((day) => jobsOn(day).length),
      extra: can_edit && !calendar.closed ? button("Fill open jobs", "fill", PRIMARY) : "" })
      : `<p class="${CARD} text-zinc-400">There are no jobs yet.${can_edit ? " Add some under Admin settings." : ""}</p>`}
    <ul class="mt-4 flex flex-wrap gap-2 text-xs" aria-label="What the colors mean">${["planned", "claimed", "done", "missed", "excused"].map((key) => {
      const points = { done: calendar.points_done, missed: calendar.points_missed, excused: 0 }[key];
      return `<li class="rounded border px-2 py-0.5 font-semibold ${STATUS[key][1]}">${key === "planned" ? "Not marked" : STATUS[key][0]}${points === undefined ? "" : ` (${signed(points)})`}</li>`;
    }).join("")}</ul>
    ${state.data.brothers.some((b) => littles(b.id).length) ? '<p class="mt-2 text-xs text-zinc-400">New members get the same points as their big for doing a job, and never lose any.</p>' : ""}`;
}

/* ---------- Approve ---------- */

const MARKS = [["done", "Did it"], ["missed", "Missed it"], ["excused", "Excuse"]];
const LITTLE_MARKS = [["done", "Did it"], ["missed", "Didn't go"]];
const markButtons = (p, marks) => marks.map(([status, label]) =>
  button(label, "mark", SMALL, `data-id="${p.id}" data-person="${p.brother_id}" data-status="${status}" aria-label="${nameOf(p.brother_id)}: ${label}"`)).join("");
const bothButton = (s) => (onSpot(s).length > 1 ? button(onSpot(s).length === 2 ? "Both did it" : "They all did it", "mark-both", PRIMARY, `data-id="${s.id}"`) : "");

/** One line for each person on the job, with their mark and buttons to change it. */
// Everyone on a job, with buttons for admins to mark how it went. `always` lets them change a mark.
function peopleHtml(s, always = false) {
  const { calendar, today } = state.data;
  return onSpot(s).map((p) => {
    const marks = (p.little ? LITTLE_MARKS : MARKS).filter(([key]) => key === "excused" || s.day <= today);
    const marked = !["planned", "claimed"].includes(p.status);
    return `<div class="flex flex-wrap items-center gap-2 border-t border-zinc-800 py-2"><span class="grow"><b class="text-zinc-100">${nameOf(p.brother_id)}</b>${p.little ? ' <span class="text-zinc-400">(new member)</span>' : ""}
      <span class="ml-1 rounded border px-1.5 py-0.5 text-xs font-semibold ${look(p)[1]}">${p.status === "claimed" ? "Says they did it" : label(p)}</span></span>
      ${calendar.closed || (marked && !always) ? "" : markButtons(p, marks)}${always && marked && !calendar.closed ? markButtons(p, [["planned", "Clear mark"]]) : ""}</div>`;
  }).join("");
}

// The Approve tab: requests to switch, jobs people say they did, and past ones nobody marked.
function approveHtml() {
  const waiting = toApprove(), late = notMarked();
  const card = (s) => `<li class="${CARD} text-sm"><div class="mb-2 flex flex-wrap items-center gap-3"><p class="grow text-zinc-300">${esc(spotName(s))}</p>${bothButton(s)}</div>${peopleHtml(s)}</li>`;
  return `${switches.approveHtml()}<div class="mb-3 flex flex-wrap items-center gap-3"><h2 class="grow text-lg font-bold">Needs approval (${waiting.length})</h2>
      ${waiting.length > 1 ? button("Approve everyone who said they did it", "approve-all", PRIMARY) : ""}</div>
    ${waiting.length ? `<ul class="mb-8 space-y-3">${waiting.map(card).join("")}</ul>` : `<p class="${CARD} mb-8 text-zinc-400">Nothing to approve.</p>`}
    <div class="mb-3 flex flex-wrap items-center gap-3"><h2 class="grow text-lg font-bold">Past jobs that aren't marked (${late.length})</h2>
      ${late.length > 1 ? button(`Mark all ${late.length} as missed`, "miss-all") : ""}</div>
    ${late.length ? `<ul class="space-y-3">${late.map(card).join("")}</ul>` : `<p class="${CARD} text-zinc-400">None.</p>`}`;
}

/* ---------- Pop-ups ---------- */

// The box an admin gets from tapping a job: mark it, or give it to someone.
function spotDialog(jobId, day) {
  const { brothers, calendar, today, roster } = state.data;
  const job = jobById(jobId), s = spotAt(jobId, day);
  const free = brothers.filter((b) => !b.new_member && !isAway(b.id));
  const group = (label, list) => (list.length ? `<optgroup label="${label}">${options(people(list))}</optgroup>` : "");
  openDialog(`<h2 class="text-xl font-bold mb-1">${esc(spotName({ job_id: jobId, day }))}</h2><p class="mb-4 text-sm text-zinc-400">${esc(job.description)}</p>
    ${!s ? '<p class="mb-4 text-zinc-400">Nobody has this job.</p>' : `<div class="mb-5 text-sm">${day <= today && !calendar.closed ? `<p class="mb-3">${bothButton(s)}</p>` : ""}${peopleHtml(s, true)}</div>`}
    ${calendar.closed ? button("Close", "close-dialog") : `<form data-form="spot" data-job="${jobId}" data-day="${day}" class="space-y-4">
      <label class="block text-sm text-zinc-400">${s ? "Give it to someone else" : "Who's doing it?"}<select name="brother_id" class="${INPUT} mt-1 block w-full"><option value="">Choose...</option>
        ${group(`${houseLabel()} list`, free.filter((b) => roster.includes(b.id)))}${group("Everyone else", free.filter((b) => !roster.includes(b.id)))}</select></label>
      <p data-dialog-error role="alert" class="hidden text-sm text-red-400"></p>
      <div class="flex items-center gap-2"><button class="${PRIMARY}">Save</button>${button("Cancel", "close-dialog")}
      ${s ? `<span class="ml-auto">${button("Take them off", "leave", LINK, `data-id="${s.id}"`)}</span>` : ""}</div></form>`}`);
}

const monthName = () => `All of ${new Date(`${state.month}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long" })}`;

// The box for splitting open jobs between everyone on the list.
function fillDialog() {
  const { roster, calendar, today } = state.data;
  const list = roster.filter((id) => !isAway(id));
  const when = [{ key: "week", label: `One week (${shortDay(state.week)} to ${shortDay(addDays(state.week, 6))})` }, { key: "term", label: `From today to the end of the term (${shortDay(calendar.ends_on)})` }];
  openDialog(`<h2 class="text-xl font-bold mb-2">Fill open jobs</h2>
    <p class="mb-4 text-sm text-zinc-400">Splits the open jobs evenly between the ${plural(list.length, "person", "people")} on the ${houseLabel()} list. Jobs that already have someone stay the same, and days before today are skipped.</p>
    <form data-form="fill" class="space-y-4">${choice("Which days", "when", [when[0], { key: "month", label: monthName() }, when[1]], addDays(state.week, 6) < today ? "term" : "week")}
      <p data-dialog-error role="alert" class="hidden text-sm text-red-400"></p>
      <div class="flex flex-wrap items-center gap-2"><button class="${PRIMARY}">Fill them</button>${button("Cancel", "close-dialog")}
        <span class="ml-auto"><button value="clear" class="${LINK}">Empty them instead</button></span></div></form>`);
}

/* ---------- Putting it together ---------- */

const ADMIN = Boolean(view.dataset.admin); // the House Jobs setup under Admin
if (ADMIN) state.tab = "setup";

// Draw the house picker, the tabs and whichever one is open.
function render() {
  const { data } = state;
  const { calendar, calendars, can_edit, houses, house, waiting } = data;
  document.getElementById("app-banner").innerHTML = `<div role="group" aria-label="House" class="grid max-w-xl grid-cols-3 rounded-xl border border-zinc-700 bg-zinc-900 p-1">${houses.map((h) =>
    button(`${h.label}${!ADMIN && waiting?.[h.key] ? ` (${waiting[h.key]})` : ""}`, "house", `rounded-lg px-2 py-2 text-sm font-semibold ${h.key === house ? "bg-zinc-100 text-zinc-950" : "text-zinc-300 hover:text-white"}`, `data-house="${h.key}" aria-pressed="${h.key === house}"`)).join("")}</div>`;
  const count = calendar && can_edit ? toApprove().length + requests().length : 0;
  const tabs = [["calendar", "Calendar"], ...(can_edit ? [["approve", `Approve${count ? ` (${count})` : ""}`]] : []), ["points", "Points"]];
  // The link opens setup for the house being shown.
  if (!ADMIN) tabsEl.innerHTML = (calendar ? tabs.map(([key, label]) => tabButton(key, label, key === state.tab)).join("") : "") + (can_edit ? adminLink(`/admin/jobs#${house}`) : "");
  if (!calendar && !ADMIN) {
    view.innerHTML = `<p class="${CARD}">There are no ${houseLabel()} jobs yet.${can_edit ? " Start them under Admin settings." : ""}</p>`;
    return;
  }
  const picker = calendars.length > 1 ? `<label class="mb-4 block text-sm text-zinc-400">Term<select data-change="calendar" class="${INPUT} mt-1 block">${options(calendars.map((c) => ({ key: c.id, label: esc(c.name) + (c.closed ? " (closed)" : "") })), calendar.id)}</select></label>` : "";
  view.innerHTML = picker + { calendar: calendarHtml, approve: approveHtml, points: pointsHtml, setup: setupHtml }[state.tab]();
}
setDraw(render);

const claim = (id, done) => change(() => send("PUT", `/spots/${id}/claim`, { done }), done ? "Sent. An admin has to approve it." : "Undone.");
const saveMarks = (marks, message) => change(() => send("PUT", "/spots/status", { marks }), message);

// Go to another week.
function showWeek(week) {
  setWeek(week);
  render();
}

runPage({
  openTab: async (tab) => {
    await refresh();
    state.tab = tab;
    render();
  },
  actions: {
    ...setupActions,
    ...switches.actions,
    async house(_, el) {
      await refresh(el.dataset.house);
      showMessage("");
      render();
    },
    week: (_, el) => showWeek(el.dataset.week),
    month(_, el) { setMonth(el.dataset.month); render(); },
    "edit-spot": (_, el) => spotDialog(Number(el.dataset.job), el.dataset.day),
    async "sign-up"(_, el) {
      const body = { job_id: Number(el.dataset.job), day: el.dataset.day };
      if (confirm(`Take ${spotName(body)}? You lose points if you take it and don't do it. You can take yourself off until the day before.`)) await change(() => send("POST", here("/signup"), body), "It's yours.");
    },
    claim: (id) => claim(id, true),
    "undo-claim": (id) => claim(id, false),
    async leave(id) {
      const s = spotById(id);
      if (confirm(`Take ${s.brother_id === state.data.me ? "yourself" : person(s.brother_id).last_name} off ${spotName(s)}?`)) await change(() => send("DELETE", `/spots/${id}`), "Taken off.");
    },
    mark: (id, el) => saveMarks([{ spot_id: id, brother_id: Number(el.dataset.person), status: el.dataset.status }]),
    "mark-both": (id) => saveMarks(onSpot(spotById(id)).map((p) => ({ spot_id: id, brother_id: p.brother_id, status: "done" }))),
    "approve-all": () => saveMarks(toApprove().flatMap(onSpot).filter((p) => p.status === "claimed").map((p) => ({ spot_id: p.id, brother_id: p.brother_id, status: "approve" })), ({ saved }) => `Approved ${plural(saved, "person", "people")}.`),
    async "miss-all"() {
      const late = notMarked();
      if (confirm(`Mark ${plural(late.length, "past job")} as missed? Each one is ${state.data.calendar.points_missed} points. New members don't lose any.`)) await saveMarks(late.map((s) => ({ spot_id: s.id, brother_id: s.brother_id, status: "missed" })), ({ saved }) => `Marked ${saved} as missed.`);
    },
    async "day-off"(_, el) {
      const { day } = el.dataset;
      const off = !isOff(day);
      if (!off || confirm(`Make ${WEEKDAYS[weekday(day)]} ${shortDay(day)} a day off for ${houseLabel()}? Everyone with a job is excused.`)) await change(() => send("PUT", here("/day-off"), { day, off }));
    },
    fill: fillDialog,
  },
  changes: {
    ...setupChanges,
    week: (el) => showWeek(el.value),
    calendar: async (el) => { state.week = null; await refresh(state.data.house, Number(el.value)); render(); },
  },
  forms: {
    ...setupForms,
    me(form) {
      const id = Number(values(form).brother_id);
      if (!confirm(`Are you ${person(id).last_name}? You can't change this yourself later.`)) return;
      return change(() => request("PUT", "/api/wash/me", { brother_id: id }), "You're all set.");
    },
    async spot(form) {
      const id = values(form).brother_id;
      if (!id) throw new Error("Choose someone first.");
      await change(() => send("PUT", here("/spot"), { job_id: Number(form.dataset.job), day: form.dataset.day, brother_id: Number(id) }));
    },
    async fill(form, submitter) {
      const dates = { week: { first: state.week, last: addDays(state.week, 6) }, month: { first: `${state.month}-01`, last: addDays(`${addMonths(state.month, 1)}-01`, -1) },
        term: { first: state.data.today, last: state.data.calendar.ends_on } }[form.when.value];
      if (submitter?.value !== "clear") return change(() => send("POST", here("/fill"), dates), ({ added }) => (added ? `Filled ${plural(added, "job")}.` : "There were no open jobs to fill."));
      if (confirm("Take everyone off the jobs that haven't happened yet on those days? Jobs people took themselves, and ones already marked, stay.")) await change(() => send("POST", here("/clear"), dates), ({ cleared }) => `Opened up ${plural(cleared, "job")}.`);
    },
  },
});

// Others are taking jobs too, so catch up when someone comes back to the page.
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || dialog.open || state.tab !== "calendar" || !state.data?.calendar) return;
  await refresh().catch(() => {});
  if (!dialog.open && state.tab === "calendar") render();
});

const linked = ["big_house", "small_house", "out_of_house"].find((h) => ADMIN && location.hash === `#${h}`);
refresh(linked).then(render).catch((error) => {
  view.innerHTML = "";
  showMessage(error.message, true);
});
