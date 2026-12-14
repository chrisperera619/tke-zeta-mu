// The Jobs page: each house's week of jobs, taking open ones, saying they're done, and approving.
import { LINK, SMALL, dialog, openDialog, plural, runPage, tabsEl, values, view } from "./page.js";
import { CARD, INPUT, PRIMARY, button, choice, esc, options, request, showMessage, tabButton } from "./ui.js";
import {
  STATUS, WEEKDAYS, addDays, isAway, isOff, littles, look, nameOf, notMarked, onSpot, people, person, shortDay,
  spotById, state, toApprove, weekday, weeks,
} from "./wash-data.js";
import { change, here, houseLabel, jobById, refresh, send, setDraw, spotAt, spotName } from "./jobs-data.js";
import { pointsHtml, setupActions, setupChanges, setupForms, setupHtml } from "./jobs-setup.js";

const signed = (n) => `${n > 0 ? "+" : ""}${n}`;
const CHIP = "block w-full truncate rounded border px-1.5 py-1 text-left text-xs font-semibold";
// Most jobs are handed out, so "Signed up" would be wrong here.
const label = (s) => (s.status === "planned" && !isOff(s.day) ? "Not marked" : look(s)[0]);
const badge = (s) => `<span class="rounded border px-2 py-0.5 text-xs font-semibold ${look(s)[1]}">${label(s)}</span>`;

/* ---------- The top: what this person has to do ---------- */

function pickNameHtml() {
  const { brothers, claimed } = state.data;
  return `<form data-form="me" class="${CARD} mb-6 flex flex-wrap items-end gap-3">
    <label class="text-sm text-zinc-400 grow">Pick your name first. You only do this once.
      <select name="brother_id" required class="${INPUT} block mt-1 w-full"><option value="">Choose your name...</option>${options(people(brothers.filter((b) => !claimed.includes(b.id))))}</select></label>
    <button class="${PRIMARY}">That's me</button></form>`;
}

function mySpotHtml(s) {
  const { today, can_edit, calendar } = state.data;
  let buttons = "";
  if (!calendar.closed && !isOff(s.day)) {
    if (s.status === "claimed") buttons = button("Undo", "undo-claim", SMALL, `data-id="${s.id}"`);
    else if (s.status === "planned" && s.day <= today) buttons = button("I did it", "claim", SMALL, `data-id="${s.id}"`);
    else if (s.status === "planned" && !s.little && (s.self_signed || can_edit)) buttons = button("Take me off", "leave", LINK, `data-id="${s.id}"`);
  }
  return `<li class="flex flex-wrap items-center gap-2 border-t border-zinc-800 py-2"><div class="grow basis-60"><p class="font-semibold text-zinc-100">${esc(spotName(s))}</p>
    <p class="text-xs text-zinc-400">${esc(jobById(s.job_id).description)}</p></div>${badge(s)}${buttons}</li>`;
}

function mineHtml() {
  const { me, spots, today, roster } = state.data;
  if (!me) return pickNameHtml();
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
  return `<section class="${CARD} mb-6 text-sm"><p>${intro}</p>
    ${mine.length ? `<ul class="mt-3">${mine.map(mySpotHtml).join("")}</ul>
      <p class="mt-2 text-xs text-zinc-400">After you do a job, mark it here. An admin has to approve it before you get the points.</p>`
      : isAway(me) || (self.new_member && !big) ? "" : `<p class="mt-2 text-zinc-400">${big ? "They don't" : "You don't"} have any jobs this week.</p>`}</section>`;
}

/* ---------- The week ---------- */

function chipHtml(job, day) {
  const { me, can_edit, today, calendar, roster } = state.data;
  const s = spotAt(job.id, day);
  const at = `data-day="${day}" data-job="${job.id}"`;
  const where = `${esc(job.name)} ${WEEKDAYS[weekday(day)]} ${shortDay(day)}`;
  if (s) {
    const [, ...others] = onSpot(s);
    // Once a new member is marked, their name gets its own color, in case it isn't the same as their big's.
    const pair = others.map((p) => (p.status === "planned" ? nameOf(p.brother_id) : `<span class="rounded border px-1 ${look(p)[1]}">${nameOf(p.brother_id)}</span>`)).join(", ");
    const text = `${nameOf(s.brother_id)}${pair ? `<span class="block truncate font-normal">with ${pair}</span>` : ""}`;
    const style = `${CHIP} ${look(s)[1]}${s.brother_id === me ? " ring-2 ring-white" : ""}`;
    const title = `title="${where}. ${[s, ...others].map((p) => `${nameOf(p.brother_id)}: ${label(p)}`).join(". ")}"`;
    return can_edit ? button(text, "edit-spot", style, `${at} ${title}`) : `<span class="${style}" ${title}>${text}</span>`;
  }
  if (!runs(job, day)) return "";
  if (calendar.closed || isOff(day)) return `<span class="${CHIP} border-zinc-800 text-zinc-500">Empty</span>`;
  const open = `${CHIP} border-dashed border-zinc-600 text-zinc-300 hover:border-red-500 hover:text-white`;
  if (can_edit) return button("+ Add", "edit-spot", open, `${at} aria-label="Put someone on ${where}"`);
  return roster.includes(me) && !isAway(me) && day >= today ? button("+ Take it", "sign-up", open, `${at} aria-label="Take ${where}"`)
    : `<span class="${CHIP} border-zinc-800 text-zinc-500">Open</span>`;
}

const inTerm = (day) => day >= state.data.calendar.starts_on && day <= state.data.calendar.ends_on;
const runs = (job, day) => inTerm(day) && job.days.includes(weekday(day));

function weekHtml() {
  const { jobs, calendar, can_edit, today } = state.data;
  if (!jobs.length) return `<p class="${CARD} text-zinc-400">There are no jobs yet.${can_edit ? " Add some in Setup." : ""}</p>`;
  const days = [0, 1, 2, 3, 4, 5, 6].map((n) => addDays(state.week, n))
    .filter((day) => jobs.some((j) => j.days.includes(weekday(day)) || spotAt(j.id, day)));
  const offButton = (day) => (can_edit && inTerm(day) && !calendar.closed
    ? button(isOff(day) ? "Day off (undo)" : "Make it a day off", "day-off", `text-xs font-normal ${isOff(day) ? "text-purple-300" : "text-zinc-400"} hover:text-white`, `data-day="${day}"`)
    : isOff(day) ? '<span class="text-xs font-normal text-purple-300">Day off</span>' : "");
  const heading = (day) => `${WEEKDAYS[weekday(day)]} <span class="font-normal text-zinc-400">${shortDay(day)}</span>`;
  const table = `<div class="hidden overflow-x-auto rounded-xl border border-zinc-800 lg:block"><table class="w-full table-fixed text-sm">
    <thead><tr><th class="w-44 bg-zinc-900 px-3 py-2 text-left text-zinc-400">Job</th>${days.map((day) => `<th class="bg-zinc-900 px-2 py-2 text-left ${day === today ? "border-x border-t-2 border-red-500" : ""}">${heading(day)}<br />${offButton(day)}</th>`).join("")}</tr></thead>
    <tbody>${jobs.map((job) => `<tr><th class="border-t border-zinc-800 px-3 py-2 text-left text-xs font-semibold text-zinc-100" title="${esc(job.description)}">${esc(job.name)}</th>
      ${days.map((day) => `<td class="border-t border-zinc-800 p-1 ${day === today ? "border-x border-x-red-500" : ""}">${chipHtml(job, day)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  // On a phone, one day at a time reads better than a wide table.
  const cards = `<div class="grid gap-2 sm:grid-cols-2 lg:hidden">${days.map((day) => {
    const list = jobs.filter((j) => runs(j, day) || spotAt(j.id, day));
    return list.length ? `<section class="rounded-xl border ${day === today ? "border-red-500" : "border-zinc-800"} bg-zinc-900 p-3">
      <h3 class="flex justify-between gap-2 text-sm font-bold text-zinc-100"><span>${heading(day)}</span>${offButton(day)}</h3>
      ${list.map((job) => `<div class="mt-2 grid grid-cols-2 items-center gap-2"><p class="text-xs text-zinc-300">${esc(job.name)}</p>${chipHtml(job, day)}</div>`).join("")}</section>` : "";
  }).join("")}</div>`;
  return table + cards;
}

function calendarHtml() {
  const { calendar, today, can_edit } = state.data;
  const list = weeks();
  const at = list.indexOf(state.week);
  return `${calendar.closed ? `<p class="${CARD} mb-6 text-sm">This term is closed, so nothing can be changed.</p>` : ""}
    ${mineHtml()}
    <div class="mb-4 flex flex-wrap items-center gap-2">
      ${button("←", "week", SMALL, `data-week="${list[at - 1] ?? ""}" aria-label="Week before" ${at ? "" : "disabled"}`)}
      <select data-change="week" aria-label="Week" class="${INPUT} min-w-0">${list.map((w, i) => `<option value="${w}" ${w === state.week ? "selected" : ""}>Week ${i + 1}: ${shortDay(w)} to ${shortDay(addDays(w, 6))}${today >= w && today <= addDays(w, 6) ? " (now)" : ""}</option>`).join("")}</select>
      ${button("→", "week", SMALL, `data-week="${list[at + 1] ?? ""}" aria-label="Week after" ${at < list.length - 1 ? "" : "disabled"}`)}
      ${can_edit && !calendar.closed ? `<span class="sm:ml-auto">${button("Fill open jobs", "fill", PRIMARY)}</span>` : ""}
    </div>
    ${weekHtml()}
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

function approveHtml() {
  const waiting = toApprove(), late = notMarked();
  const card = (s) => `<li class="${CARD} text-sm"><div class="mb-2 flex flex-wrap items-center gap-3"><p class="grow text-zinc-300">${esc(spotName(s))}</p>${bothButton(s)}</div>${peopleHtml(s)}</li>`;
  return `<div class="mb-3 flex flex-wrap items-center gap-3"><h2 class="grow text-lg font-bold">Needs approval (${waiting.length})</h2>
      ${waiting.length > 1 ? button("Approve everyone who said they did it", "approve-all", PRIMARY) : ""}</div>
    ${waiting.length ? `<ul class="mb-8 space-y-3">${waiting.map(card).join("")}</ul>` : `<p class="${CARD} mb-8 text-zinc-400">Nothing to approve.</p>`}
    <div class="mb-3 flex flex-wrap items-center gap-3"><h2 class="grow text-lg font-bold">Past jobs that aren't marked (${late.length})</h2>
      ${late.length > 1 ? button(`Mark all ${late.length} as missed`, "miss-all") : ""}</div>
    ${late.length ? `<ul class="space-y-3">${late.map(card).join("")}</ul>` : `<p class="${CARD} text-zinc-400">None.</p>`}`;
}

/* ---------- Pop-ups ---------- */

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

function fillDialog() {
  const { roster, calendar, today } = state.data;
  const list = roster.filter((id) => !isAway(id));
  const when = [{ key: "week", label: `This week only (${shortDay(state.week)} to ${shortDay(addDays(state.week, 6))})` }, { key: "term", label: `From today to the end of the term (${shortDay(calendar.ends_on)})` }];
  openDialog(`<h2 class="text-xl font-bold mb-2">Fill open jobs</h2>
    <p class="mb-4 text-sm text-zinc-400">Splits the open jobs evenly between the ${plural(list.length, "person", "people")} on the ${houseLabel()} list. Jobs that already have someone stay the same, and days before today are skipped.</p>
    <form data-form="fill" class="space-y-4">${choice("Which days", "when", when, addDays(state.week, 6) < today ? "term" : "week")}
      <p data-dialog-error role="alert" class="hidden text-sm text-red-400"></p>
      <div class="flex flex-wrap items-center gap-2"><button class="${PRIMARY}">Fill them</button>${button("Cancel", "close-dialog")}
        <span class="ml-auto"><button value="clear" class="${LINK}">Empty them instead</button></span></div></form>`);
}

/* ---------- Putting it together ---------- */

function render() {
  const { data } = state;
  const { calendar, calendars, can_edit, houses, house, waiting } = data;
  document.getElementById("app-banner").innerHTML = `<div role="group" aria-label="House" class="grid max-w-xl grid-cols-3 rounded-xl border border-zinc-700 bg-zinc-900 p-1">${houses.map((h) =>
    button(`${h.label}${waiting?.[h.key] ? ` (${waiting[h.key]})` : ""}`, "house", `rounded-lg px-2 py-2 text-sm font-semibold ${h.key === house ? "bg-zinc-100 text-zinc-950" : "text-zinc-300 hover:text-white"}`, `data-house="${h.key}" aria-pressed="${h.key === house}"`)).join("")}</div>`;
  const count = calendar && can_edit ? toApprove().length : 0;
  const tabs = [["calendar", "Calendar"], ...(can_edit ? [["approve", `Approve${count ? ` (${count})` : ""}`]] : []), ["points", "Points"], ...(can_edit ? [["setup", "Setup"]] : [])];
  const tab = calendar || !can_edit ? state.tab : "setup";
  tabsEl.innerHTML = calendar ? tabs.map(([key, label]) => tabButton(key, label, key === tab)).join("") : "";
  if (!calendar && !can_edit) {
    view.innerHTML = `<p class="${CARD}">There are no ${houseLabel()} jobs yet.</p>`;
    return;
  }
  const picker = calendars.length > 1 ? `<label class="mb-4 block text-sm text-zinc-400">Term<select data-change="calendar" class="${INPUT} mt-1 block">${options(calendars.map((c) => ({ key: c.id, label: esc(c.name) + (c.closed ? " (closed)" : "") })), calendar.id)}</select></label>` : "";
  view.innerHTML = picker + { calendar: calendarHtml, approve: approveHtml, points: pointsHtml, setup: setupHtml }[tab]();
}
setDraw(render);

const claim = (id, done) => change(() => send("PUT", `/spots/${id}/claim`, { done }), done ? "Sent. An admin has to approve it." : "Undone.");
const saveMarks = (marks, message) => change(() => send("PUT", "/spots/status", { marks }), message);

function showWeek(week) {
  state.week = week;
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
    async house(_, el) {
      await refresh(el.dataset.house);
      showMessage("");
      render();
    },
    week: (_, el) => showWeek(el.dataset.week),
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
      const dates = form.when.value === "week" ? { first: state.week, last: addDays(state.week, 6) } : { first: state.data.today, last: state.data.calendar.ends_on };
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

refresh().then(render).catch((error) => {
  view.innerHTML = "";
  showMessage(error.message, true);
});
