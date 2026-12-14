// The Wash/Wait On page: the calendar, signing up, approving and autofill.
import { LINK, SMALL as SMALL_BUTTON, dialog, dialogForm, openDialog, plural, runPage, tabsEl, values, view } from "./page.js";
import { CARD, INPUT, PLAIN, PRIMARY, adminLink, button, choice, esc, options, showMessage, tabButton } from "./ui.js";
import {
  JOBS, MEALS, STATUS, WEEKDAYS, addDays, change, here, isAway, isOff, jobLabel, look, nameOf, notMarked, onSpot, people, person,
  refresh, send, setDraw, setMonth, setWeek, shortDay, spotById, spotLabel, spotsText, state, stillNeed, toApprove, weekday,
} from "./wash-data.js";
import { CORNER, EMPTY, EVENT, EVENT_LABEL, TAKEN, TAP, openSpot, termCalendar, weekBar } from "./month.js";
import { requests, switching } from "./switches.js";
import { peopleHtml as bigsAndAccountsHtml, pointsHtml, setupActions, setupChanges, setupForms, setupHtml } from "./wash-setup.js";

const signed = (n) => `${n > 0 ? "+" : ""}${n}`;
// Names that haven't been marked are plain, like on Sober Duty. Marked ones get their status color.
const NAME = `mt-1 block w-full rounded-md px-2 py-1 text-left ${TAP} max-md:px-3 max-md:py-2.5`;
const SMALL = `${SMALL_BUTTON} ${TAP}`;
const MEAL_COLORS = { lunch: "border-l-sky-400!", dinner: "border-l-red-500!" };
const WEEK_BAR = () => `<div class="mb-3 hidden md:block">${weekBar()}</div>`;

const switches = switching({ send, change, label: spotLabel,
  // Nobody can be on the same job twice.
  allowed: (s, me) => !state.data.spots.some((x) => x.day === s.day && x.meal === s.meal && x.job === s.job && x.brother_id === me) });

/* ---------- The top of the calendar: what this person has to do ---------- */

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
  const [label, color] = look(s);
  let buttons = "";
  if (!calendar.closed && !isOff(s.day) && !state.data.view_only) {
    if (s.status === "claimed") buttons = button("Undo", "undo-claim", SMALL, `data-id="${s.id}"`);
    else if (s.status === "planned" && s.day <= today) {
      buttons = button("I did it", "claim", SMALL, `data-id="${s.id}"`) + (s.little ? "" : button("I did it alone", "claim-solo", SMALL, `data-id="${s.id}"`));
    } else if (s.status === "planned" && !s.little && (s.self_signed || can_edit)) buttons = button("Take me off", "leave", LINK, `data-id="${s.id}"`);
  }
  return `<li class="flex flex-wrap items-center gap-2 py-2 border-t border-zinc-800"><span class="grow">${spotLabel(s)}</span>
    <span class="rounded border px-2 py-0.5 text-xs font-semibold ${color}">${label}</span>${buttons}</li>`;
}

/** This week's jobs, plus any older ones that still need marking. New members don't have to mark theirs. */
const toShow = (s) => (s.day >= state.week && s.day <= addDays(state.week, 6))
  || (s.day < state.data.today && (s.status === "claimed" || (s.status === "planned" && !s.little)) && !isOff(s.day));

/** New members don't sign up. They see the jobs their big is on. */
// A new member's jobs, which are whatever their big has.
function withBigHtml(me, big) {
  if (!big) return `<p class="${CARD} mb-6 text-sm">New members do wash and wait on with their big. Yours isn't set yet, so ask an admin.</p>`;
  const jobs = state.data.spots.flatMap((s) => onSpot(s).filter((p) => p.little && p.brother_id === me)).filter(toShow);
  return `<section class="${CARD} mb-6 text-sm">${WEEK_BAR()}<p>You do wash and wait on with your big, <b class="text-zinc-100">${nameOf(big)}</b>. They sign up, you go with them, and you both get points. You don't lose points if you can't make it.</p>
    ${jobs.length ? `<ul class="mt-3">${jobs.map(mySpotHtml).join("")}</ul>${markHelp()}` : '<p class="mt-2 text-zinc-400">They aren\'t on anything this week.</p>'}</section>`;
}

// This person's jobs for the week, and how many more they need.
function mineHtml() {
  const { me, calendar, spots, meal_plan, week_excusals, today } = state.data;
  if (!me) return state.data.view_only ? "" : pickNameHtml();
  if (person(me).new_member && !isAway(me)) return withBigHtml(me, person(me).big_id);
  const { week } = state;
  const mine = spots.filter((s) => s.brother_id === me && toShow(s));
  const done = spots.filter((s) => s.brother_id === me && s.day >= week && s.day <= addDays(week, 6)).length;
  const short = calendar.per_week - done;
  const status = isAway(me) ? "You're away on IQP this term, so you don't have wash or wait on."
    : !meal_plan.includes(me) ? "You're not on the meal plan, so you don't have to sign up. You still can."
    : week_excusals.some((e) => e.week === week && e.brother_id === me) ? "You're excused this week."
      : short <= 0 ? "You're all set this week."
        : `<b class="text-red-400">You still need to sign up for ${short} this week.</b>${addDays(week, 6) >= today ? " If you don't, you may be put in an open spot." : ""}`;
  return `<section class="${CARD} mb-6 text-sm">${WEEK_BAR()}<p>${status}</p>
    ${mine.length ? `<ul class="mt-3">${mine.map(mySpotHtml).join("")}</ul>${markHelp()}` : ""}</section>`;
}

/* ---------- The month ---------- */

// Who has a seat, or the button to take it.
function seatHtml(day, meal, job, seat, first) {
  const { spots, me, can_edit, today, calendar } = state.data;
  const at = `data-day="${day}" data-meal="${meal}" data-job="${job}" data-seat="${seat}"`;
  const onJob = spots.filter((s) => s.day === day && s.meal === meal && s.job === job);
  const s = onJob.find((x) => x.seat === seat);
  if (s) {
    const [label, color] = look(s);
    const others = onSpot(s).slice(1);
    const pair = others.map((p) => nameOf(p.brother_id)).join(", ");
    // Once a new member is marked, their name gets its own color, in case it isn't the same as their big's.
    const colored = others.map((p) => (p.status === "planned" ? nameOf(p.brother_id) : `<span class="rounded border px-1 ${look(p)[1]}">${nameOf(p.brother_id)}</span>`)).join(", ");
    const text = `${nameOf(s.brother_id)}${s.autofilled && s.status !== "planned" ? ' <span class="text-orange-300" aria-hidden="true">●</span>' : ""}${pair ? `<span class="block truncate font-normal">with ${colored}</span>` : ""}${switches.noteHtml(s)}`;
    const title = `title="${nameOf(s.brother_id)}: ${label}${s.autofilled ? ", autofilled" : ""}${others.map((p) => `. With ${nameOf(p.brother_id)}: ${look(p)[0]}`).join("")}"`;
    const plain = s.status === "planned" && !s.autofilled && !isOff(day);
    const style = `${NAME} ${plain ? `${TAKEN} ${can_edit ? "hover:bg-zinc-600" : ""}` : `border font-semibold ${color}`}${s.brother_id === me ? " font-bold text-white underline" : ""}`;
    return can_edit ? button(text, "edit-seat", style, `${at} ${title}`) : switches.askButton(s, text, style, title) || `<span class="${style}" ${title}>${text}</span>`;
  }
  if (calendar.closed || isOff(day)) return `<span class="${NAME} ${EMPTY}">Empty</span>`;
  const label = `aria-label="${can_edit ? "Put someone on" : "Sign up for"} ${WEEKDAYS[weekday(day)]} ${jobLabel({ meal, job })}"`;
  const open = `${NAME} ${openSpot(day < today)}`;
  if (can_edit) return button("+ Add", "edit-seat", open, `${at} ${label}`);
  const canSign = me && !state.data.view_only && !person(me).new_member && !isAway(me) && day >= today && first && !onJob.some((x) => x.brother_id === me);
  return canSign ? button("+ Sign up", "sign-up", open, `${at} ${label}`) : `<span class="${NAME} ${day < today ? EMPTY : "text-zinc-400"}">${day < today ? "Empty" : "Open"}</span>`;
}

const inTerm = (day) => day >= state.data.calendar.starts_on && day <= state.data.calendar.ends_on;
const hasMeal = (day, meal) => inTerm(day) && state.data.calendar[`${meal}_days`].includes(weekday(day));
const hasAny = (day) => MEALS.some(([meal]) => hasMeal(day, meal));

/** Undoing a day off, or making one. Everyone else just sees that it's off. */
// The day off label, or the button admins make one with.
function dayOffHtml(day) {
  const { calendar, can_edit } = state.data;
  const off = isOff(day);
  if (can_edit && hasAny(day) && !calendar.closed) return button(off ? "Day off (undo)" : "Make day off", "day-off", `${CORNER} ${off ? "text-purple-300" : "text-zinc-500 max-md:text-zinc-300"}`, `data-day="${day}"`);
  return off ? '<span class="text-[11px] text-purple-300">Day off</span>' : "";
}

// One meal on one day of the calendar.
function mealHtml(day, meal, label) {
  const { calendar, spots, me } = state.data;
  const seats = Array.from({ length: calendar.people_per_job }, (_, i) => i + 1);
  const here = spots.filter((s) => s.day === day && s.meal === meal);
  const mine = here.some((s) => onSpot(s).some((p) => p.brother_id === me));
  return `<div class="${EVENT} ${MEAL_COLORS[meal]} ${mine ? "ring-2 ring-white" : ""}"><p class="font-bold text-white max-md:text-base">${label}</p>
    <div class="grid grid-cols-2 gap-x-3 md:grid-cols-1">${JOBS.map(([job, jobName]) => {
      const free = seats.find((n) => !here.some((s) => s.job === job && s.seat === n));
      return `<div class="min-w-0"><p class="mt-1.5 ${EVENT_LABEL}">${jobName}</p>${seats.map((n) => seatHtml(day, meal, job, n, n === free)).join("")}</div>`;
    }).join("")}</div></div>`;
}

// For admins: who hasn't signed up this week, and the autofill button.
function needHtml() {
  const { can_edit, calendar, week_excusals } = state.data;
  if (!can_edit) return "";
  const need = stillNeed(state.week);
  const excused = week_excusals.filter((e) => e.week === state.week);
  const over = addDays(state.week, 6) < state.data.today;
  return `<section class="${CARD} mt-6 text-sm">${WEEK_BAR()}
    <div class="mb-3 flex flex-wrap items-center gap-3"><h2 class="grow text-lg font-bold">${over ? "Didn't sign up" : "Haven't signed up"} this week (${need.length})</h2>
      ${need.length && !over && !calendar.closed ? button("Autofill open spots", "autofill", PRIMARY) : ""}</div>
    ${need.length ? `<ul class="flex flex-wrap gap-2">${need.map((id) => `<li class="flex items-center gap-2 rounded-lg border border-zinc-700 px-2 py-1">${nameOf(id)}${calendar.closed ? "" : button("Excuse", "excuse-week", LINK, `data-id="${id}"`)}</li>`).join("")}</ul>`
      : `<p class="text-zinc-400">${state.data.meal_plan.length ? "Everyone on the meal plan is covered." : "Nobody is on the meal plan yet. Add people under Admin settings."}</p>`}
    ${excused.length ? `<h3 class="mt-4 mb-2 font-semibold">Excused this week</h3><ul class="flex flex-wrap gap-2">${excused.map((e) => `<li class="flex items-center gap-2 rounded-lg border border-purple-600 px-2 py-1">${nameOf(e.brother_id)}${calendar.closed ? "" : button("Undo", "unexcuse-week", LINK, `data-id="${e.brother_id}"`)}</li>`).join("")}</ul>` : ""}</section>`;
}

// The Calendar tab.
function calendarHtml() {
  const { calendar } = state.data;
  const days = [0, 1, 2, 3, 4, 5, 6].filter((d) => calendar.lunch_days.includes(d) || calendar.dinner_days.includes(d));
  return `${calendar.closed ? `<p class="${CARD} mb-6 text-sm">This term is closed, so nothing can be changed.</p>` : ""}
    ${mineHtml()}${switches.waitingHtml()}
    ${termCalendar({ corner: dayOffHtml, narrow: [0, 1, 2, 3, 4, 5, 6].filter((d) => !days.includes(d)), empty: "No meals this week.",
      phoneDays: days.map((d) => addDays(state.week, d)).filter(hasAny),
      body: (day) => MEALS.filter(([meal]) => hasMeal(day, meal)).map(([meal, label]) => mealHtml(day, meal, label)).join("") })}
    <ul class="mt-4 flex flex-wrap gap-2 text-xs" aria-label="What the colors mean">${Object.entries(STATUS).map(([key, [label, color]]) => {
      const points = { done: calendar.points_done, solo: calendar.points_solo, missed: calendar.points_missed, excused: 0 }[key];
      return `<li class="rounded border px-2 py-0.5 font-semibold ${color}">${label}${points === undefined ? "" : ` (${signed(points)})`}</li>`;
    }).join("")}</ul>
    ${needHtml()}`;
}

/* ---------- Approve ---------- */

const MARKS = [["done", "Did it"], ["solo", "Did it solo"], ["missed", "Missed it"], ["excused", "Excuse"]];
// New members can't lose points, so there's nothing to excuse.
const marksFor = (p, marks) => (p.little ? marks.filter(([key]) => key !== "excused").map(([key, label]) => [key, key === "missed" ? "Didn't go" : label]) : marks);
const markButtons = (p, marks = MARKS) => marksFor(p, marks).map(([status, label]) =>
  button(label, "mark", SMALL, `data-id="${p.id}" data-person="${p.brother_id}" data-status="${status}" aria-label="${nameOf(p.brother_id)}: ${label}"`)).join("");
const bothButton = (s) => (onSpot(s).length > 1 ? button(onSpot(s).length === 2 ? "Both did it" : "They all did it", "mark-both", PRIMARY, `data-id="${s.id}"`) : "");

/** One line for each person on the job, with their mark and buttons to change it. */
// Everyone on a job, with buttons for admins to mark how it went. `always` lets them change a mark.
function peopleHtml(s, marks, always = false) {
  return onSpot(s).map((p) => {
    const open = ["planned", "claimed"].includes(p.status);
    return `<div class="flex flex-wrap items-center gap-2 border-t border-zinc-800 py-2"><span class="grow"><b class="text-zinc-100">${nameOf(p.brother_id)}</b>${p.little ? ' <span class="text-zinc-400">(new member)</span>' : ""}
      <span class="ml-1 rounded border px-1.5 py-0.5 text-xs font-semibold ${look(p)[1]}">${p.status === "claimed" ? (p.claimed_solo ? "Says they did it alone" : "Says they did it") : p.status === "planned" ? "Not marked" : look(p)[0]}</span></span>
      ${open || always ? markButtons(p, marks) : ""}${always && p.status !== "planned" ? markButtons(p, [["planned", "Clear mark"]]) : ""}</div>`;
  }).join("");
}

// The Approve tab: requests to switch, jobs people say they did, and past ones nobody marked.
function approveHtml() {
  const waiting = toApprove(), late = notMarked();
  const card = (s) => `<li class="${CARD} text-sm"><div class="mb-2 flex flex-wrap items-center gap-3"><p class="grow text-zinc-300">${spotLabel(s)}${s.autofilled ? " (autofilled)" : ""}</p>${bothButton(s)}</div>${peopleHtml(s, MARKS)}</li>`;
  return `${switches.approveHtml()}<div class="mb-3 flex flex-wrap items-center gap-3"><h2 class="grow text-lg font-bold">Needs approval (${waiting.length})</h2>
      ${waiting.length > 1 ? button("Approve everyone who said they did it", "approve-all", PRIMARY) : ""}</div>
    ${waiting.length ? `<ul class="mb-8 space-y-3">${waiting.map(card).join("")}</ul>` : `<p class="${CARD} mb-8 text-zinc-400">Nothing to approve.</p>`}
    <h2 class="mb-3 text-lg font-bold">Past jobs that aren't marked (${late.length})</h2>
    ${late.length ? `<ul class="space-y-3">${late.map(card).join("")}</ul>` : `<p class="${CARD} text-zinc-400">None.</p>`}`;
}

/* ---------- Pop-ups ---------- */

// The box an admin gets from tapping a seat: mark it, or give it to someone.
function seatDialog({ day, meal, job, seat }) {
  const { spots, brothers, calendar, today } = state.data;
  const s = spots.find((x) => x.day === day && x.meal === meal && x.job === job && x.seat === Number(seat));
  const title = spotLabel({ day, meal, job });
  const list = people(brothers.filter((b) => !b.new_member && !isAway(b.id)));
  const marks = MARKS.filter(([status]) => status === "excused" || day <= today);
  openDialog(`<h2 class="text-xl font-bold mb-1">${title}</h2>
    ${!s ? '<p class="mb-4 text-zinc-400">Nobody is on this spot.</p>' : `<div class="mb-5 mt-3 text-sm">${calendar.closed ? peopleHtml(s, []) : `${day <= today ? `<p class="mb-3">${bothButton(s)}</p>` : ""}${peopleHtml(s, marks, true)}`}</div>`}
    ${calendar.closed ? button("Close", "close-dialog") : `<form data-form="seat" data-day="${day}" data-meal="${meal}" data-job="${job}" data-seat="${seat}" class="space-y-4">
      ${choice(s ? "Put someone else here instead" : "Who's doing it?", "brother_id", [{ key: "", label: "Choose..." }, ...list], "")}
      <p data-dialog-error role="alert" class="hidden text-sm text-red-400"></p>
      <div class="flex items-center gap-2"><button class="${PRIMARY}">Save</button>${button("Cancel", "close-dialog")}
      ${s ? `<span class="ml-auto">${button("Take them off", "leave", LINK, `data-id="${s.id}"`)}</span>` : ""}</div></form>`}`);
}

let plan = null;

// Show who autofill would put where. Nothing is saved until they confirm it.
async function planAutofill() {
  plan = { week: state.week, ...await send("POST", here("/autofill"), { week: state.week }) };
  const { picks, left_out: leftOut, still_open: open } = plan;
  openDialog(`<h2 class="text-xl font-bold mb-2">Autofill this week</h2>
    ${picks.length ? `<p class="mb-3 text-sm text-zinc-400">These people haven't signed up. Nothing is saved until you press the button.</p>
      <ul class="mb-4 max-h-72 overflow-y-auto text-sm">${picks.map((p) => `<li class="flex justify-between gap-3 border-t border-zinc-800 py-1.5"><b class="text-orange-400">${nameOf(p.brother_id)}</b><span>${spotLabel(p)}</span></li>`).join("")}</ul>`
      : '<p class="mb-4 text-sm">There are no open spots left this week.</p>'}
    ${leftOut.length ? `<p class="mb-3 text-sm text-amber-300">No spot left for: ${leftOut.map(nameOf).join(", ")}</p>` : ""}
    ${picks.length && open ? `<p class="mb-3 text-sm text-zinc-400">${spotsText(open)} will still be open.</p>` : ""}
    <div class="flex flex-wrap gap-2">${picks.length ? `${button(`Put ${picks.length === 1 ? "them" : `all ${picks.length}`} in`, "save-autofill", PRIMARY)}${button("Shuffle", "autofill")}` : ""}${button("Cancel", "close-dialog", PLAIN)}</div>`);
}

/* ---------- Putting it together ---------- */

// Under Admin this script shows one part of setup instead of the calendar: "setup" or "people".
const ADMIN = view.dataset.admin;
if (ADMIN) state.tab = "setup";

// Draw the tabs and whichever one is open.
function render() {
  const { data } = state;
  const { calendar, calendars, can_edit } = data;
  const count = calendar && can_edit ? toApprove().length + requests().length : 0;
  if (ADMIN === "people") {
    view.innerHTML = bigsAndAccountsHtml();
    return;
  }
  const tabs = [["calendar", "Calendar"], ...(can_edit ? [["approve", `Approve${count ? ` (${count})` : ""}`]] : []), ["points", "Points"]];
  if (!ADMIN) tabsEl.innerHTML = (calendar ? tabs.map(([key, label]) => tabButton(key, label, key === state.tab)).join("") : "") + (can_edit ? adminLink("/admin/wash") : "");
  if (!calendar && !ADMIN) {
    view.innerHTML = `<p class="${CARD}">There's no wash/wait on calendar yet.${can_edit ? " Start one under Admin settings." : ""}</p>`;
    return;
  }
  const picker = calendars.length > 1 ? `<label class="mb-4 block text-sm text-zinc-400">Term<select data-change="calendar" class="${INPUT} mt-1 block">${options(calendars.map((c) => ({ key: c.id, label: esc(c.name) + (c.closed ? " (closed)" : "") })), calendar.id)}</select></label>` : "";
  view.innerHTML = picker + { calendar: calendarHtml, approve: approveHtml, points: pointsHtml, setup: setupHtml }[state.tab]();
}
setDraw(render);

const claim = (id, body) => change(() => send("PUT", `/spots/${id}/claim`, body), body.done ? "Sent. An admin has to approve it." : "Undone.");
const saveMarks = (marks, message) => change(() => send("PUT", "/spots/status", { marks }), message);
const excuseWeek = (id, excused) => change(() => send("PUT", here("/week-excusal"), { week: state.week, brother_id: id, excused }), `${person(id).last_name} ${excused ? "is excused" : "isn't excused"} this week.`);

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
    week: (_, el) => showWeek(el.dataset.week),
    month(_, el) { setMonth(el.dataset.month); render(); },
    "edit-seat": (_, el) => seatDialog(el.dataset),
    "sign-up"(_, el) {
      const { day, meal, job } = el.dataset;
      dialogForm("sign-up", spotLabel({ day, meal, job }), `
        <input type="hidden" name="day" value="${day}" /><input type="hidden" name="meal" value="${meal}" /><input type="hidden" name="job" value="${job}" />
        <label class="flex items-center gap-2 text-sm"><input type="checkbox" name="every_week" class="accent-red-600" />Every ${WEEKDAYS[weekday(day)]} for the rest of the term, when it's open</label>
        <p class="text-sm text-zinc-400">You can take yourself off until the day before.</p>`, { save: "Sign me up" });
    },
    claim: (id) => claim(id, { done: true }),
    "claim-solo": (id) => claim(id, { done: true, solo: true }),
    "undo-claim": (id) => claim(id, { done: false }),
    async leave(id) {
      const s = spotById(id);
      if (confirm(`Take ${s.brother_id === state.data.me ? "yourself" : person(s.brother_id).last_name} off ${spotLabel(s)}?`)) await change(() => send("DELETE", `/spots/${id}`), "Taken off.");
    },
    mark: (id, el) => saveMarks([{ spot_id: id, brother_id: Number(el.dataset.person), status: el.dataset.status }]),
    "mark-both"(id) {
      const s = spotById(id);
      return saveMarks(onSpot(s).map((p) => ({ spot_id: id, brother_id: p.brother_id, status: p.claimed_solo ? "solo" : "done" })));
    },
    "approve-all": () => saveMarks(toApprove().flatMap(onSpot).filter((p) => p.status === "claimed").map((p) => ({ spot_id: p.id, brother_id: p.brother_id, status: "approve" })), ({ saved }) => `Approved ${plural(saved, "person", "people")}.`),
    "excuse-week": (id) => excuseWeek(id, true),
    "unexcuse-week": (id) => excuseWeek(id, false),
    async "day-off"(_, el) {
      const { day } = el.dataset;
      const off = !isOff(day);
      if (!off || confirm(`Make ${WEEKDAYS[weekday(day)]} ${shortDay(day)} a day off? Everyone on it is excused and nobody can sign up.`)) await change(() => send("PUT", here("/day-off"), { day, off }));
    },
    autofill: planAutofill,
    "save-autofill": () => change(() => send("POST", here("/autofill/save"), { week: plan.week, picks: plan.picks }),
      ({ added, skipped }) => `Put in ${plural(added, "person", "people")}.${skipped ? ` Skipped ${skipped}, because something changed while you were looking.` : ""}`),
  },
  changes: {
    ...setupChanges,
    week: (el) => showWeek(el.value),
    calendar: async (el) => { state.week = null; await refresh(Number(el.value)); render(); },
  },
  forms: {
    ...setupForms,
    me(form) {
      const id = Number(values(form).brother_id);
      if (!confirm(`Are you ${person(id).last_name}? You can't change this yourself later.`)) return;
      return change(() => send("PUT", "/me", { brother_id: id }), "You're all set to sign up.");
    },
    "sign-up": (form) => change(() => send("POST", here("/signup"), { ...values(form), every_week: form.every_week.checked }), ({ added }) => `Signed up for ${spotsText(added)}.`),
    async seat(form) {
      const id = values(form).brother_id;
      if (!id) throw new Error("Choose someone first.");
      const { day, meal, job, seat } = form.dataset;
      await change(() => send("PUT", here("/spot"), { day, meal, job, seat: Number(seat), brother_id: Number(id) }));
    },
  },
});

// Others are signing up too, so catch up when someone comes back to the page.
document.addEventListener("visibilitychange", async () => {
  if (document.hidden || dialog.open || state.tab !== "calendar" || !state.data) return;
  await refresh().catch(() => {});
  if (!dialog.open && state.tab === "calendar") render();
});

refresh().then(render).catch((error) => {
  view.innerHTML = "";
  showMessage(error.message, true);
});
