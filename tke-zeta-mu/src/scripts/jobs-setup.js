// The Points and Setup tabs on the Jobs page.
import { LINK, SMALL, dialogForm, plural, readNames, textArea, values, view } from "./page.js";
import { CARD, INPUT, PLAIN, PRIMARY, TABLE, TD, TH, WRAP, button, choice, esc, field, options, request, showMessage } from "./ui.js";
import { WEEKDAYS, everyone, isAway, isOff, littles, nameOf, people, person, shortDay, state } from "./wash-data.js";
import { change, here, houseLabel, jobById, send } from "./jobs-data.js";

const short = (days) => days.map((d) => WEEKDAYS[d].slice(0, 3)).join(", ");

/* ---------- Points ---------- */

export function pointsHtml() {
  const { brothers, adjustments, roster, can_edit, calendar, terms } = state.data;
  const jobs = everyone();
  const rows = brothers.map((b) => {
    const mine = jobs.filter((s) => s.brother_id === b.id);
    const sum = (status) => mine.filter((s) => s.status === status).reduce((total, s) => total + s.points, 0);
    const row = { id: b.id, assigned: mine.length, done: sum("done"), missed: sum("missed"),
      excused: mine.filter((s) => s.status === "excused" || isOff(s.day)).length, manual: adjustments[b.id] ?? 0 };
    return { ...row, total: row.done + row.missed + row.manual };
  }).filter((r) => r.assigned || r.manual || (roster.includes(r.id) && !isAway(r.id)));
  const number = (n, color) => `<td class="${TD} tabular-nums ${n ? color : "text-zinc-500"}">${n}</td>`;
  return `<p class="mb-4 text-sm text-zinc-400">These go into ${houseLabel()} for ${terms.find((t) => t.key === calendar.term).label} on the Points page by themselves. Done is worth ${calendar.points_done} and missed is ${calendar.points_missed}. New members never lose points.</p>
    <div class="${WRAP}"><table class="${TABLE}"><thead><tr>${["Name", "Total", "Jobs", "Done", "Missed", "Excused", "Manual"].map((h) => `<th class="${TH}">${h}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr><td class="${TD} font-medium">${nameOf(r.id)}</td><td class="${TD} font-bold tabular-nums ${r.total < 0 ? "text-red-400" : "text-zinc-100"}">${r.total}</td>
      ${number(r.assigned, "")}${number(r.done, "text-green-400")}${number(r.missed, "text-red-400")}${number(r.excused, "text-purple-300")}
      ${can_edit && !calendar.closed ? `<td class="${TD}"><input type="number" step="1" data-change="manual" data-person="${r.id}" value="${r.manual || ""}" placeholder="0" aria-label="Manual points for ${nameOf(r.id)}" class="${INPUT} w-20 py-1!" /></td>` : number(r.manual, "")}</tr>`).join("")
      || `<tr><td colspan="7" class="${TD} text-zinc-400">Nobody is on the list yet.</td></tr>`}</tbody></table></div>
    ${can_edit ? '<p class="mt-3 text-sm text-zinc-400">Manual adds extra points on top. Use a minus to take points away.</p>' : ""}`;
}

/* ---------- Setup ---------- */

function jobsHtml() {
  const { jobs } = state.data;
  return `<section class="${CARD} mb-6 text-sm"><div class="mb-3 flex flex-wrap items-center gap-3"><h2 class="grow text-lg font-bold">Jobs (${jobs.length})</h2>${button("Add job", "new-job", PRIMARY)}</div>
    <ul>${jobs.map((j) => `<li class="flex items-center gap-3 border-t border-zinc-800 py-2"><div class="grow"><p><b class="text-zinc-100">${esc(j.name)}</b> <span class="text-zinc-400">${short(j.days)}</span></p>
      <p class="text-xs text-zinc-400">${esc(j.description)}</p></div>${button("Edit", "edit-job", SMALL, `data-id="${j.id}" aria-label="Edit ${esc(j.name)}"`)}</li>`).join("")}</ul></section>`;
}

function rosterHtml() {
  const { brothers, roster, house } = state.data;
  const group = brothers.filter((b) => !b.new_member && !isAway(b.id));
  const away = brothers.filter((b) => isAway(b.id)).map((b) => esc(b.last_name));
  const out = house === "out_of_house";
  return `<form data-form="roster" class="${CARD} mb-6">
    <h2 class="mb-1 text-lg font-bold">${out ? "Out of house brothers who get jobs" : `${houseLabel()} brothers`} (<span id="roster-count">${group.filter((b) => roster.includes(b.id)).length}</span>)</h2>
    <p class="mb-3 text-sm text-zinc-400">${out ? "Tick the brothers with a little, so their littles have jobs to do with them." : "Tick everyone who lives here."} New members aren't listed, because they go with their big. Press Save when you're done.</p>
    ${away.length ? `<p class="mb-3 text-sm text-amber-300">Away on IQP: ${away.join(", ")}.</p>` : ""}
    ${out ? `<p class="mb-3">${button("Tick everyone out of house with a little", "tick-bigs")}</p>` : ""}
    <div class="mb-4 grid max-h-80 grid-cols-2 gap-1 overflow-y-auto text-sm sm:grid-cols-4">${people(group).map((b) => `<label class="flex items-center gap-2"><input type="checkbox" name="who" value="${b.key}" data-change="roster-count" ${roster.includes(b.key) ? "checked" : ""} class="accent-red-600" />${b.label}</label>`).join("")}</div>
    <details class="mb-4 text-sm"><summary class="cursor-pointer font-semibold">Paste a list of names instead</summary>
      <textarea id="roster-names" rows="4" aria-label="Last names, one per line" placeholder="Copy the ${houseLabel()} Bros column from the sheet and paste it here" class="${INPUT} my-2 block w-full"></textarea>
      ${button("Tick these names", "tick-names")}<p id="roster-missing" role="status" class="mt-2 text-amber-300"></p></details>
    <p data-dialog-error role="alert" class="mb-3 hidden text-sm text-red-400"></p>
    <button class="${PRIMARY}">Save list</button></form>`;
}

function bigsHtml() {
  const { brothers } = state.data;
  const bigs = people(brothers.filter((b) => !b.new_member)).map((b) => (isAway(b.key) ? { ...b, label: `${b.label} (away on IQP)` } : b));
  const news = people(brothers.filter((b) => b.new_member));
  return `<section class="${CARD} text-sm"><h2 class="mb-1 text-lg font-bold">New members and their bigs (${news.length})</h2>
    <p class="mb-3 text-zinc-400">New members can do any job their big has, in any house, and never lose points. These pairs are the same ones Wash/Wait On uses. ${news.length ? "" : "To add some, tick New member for them on the Points page."}</p>
    <ul class="grid gap-2 sm:grid-cols-2">${news.map((b) => `<li class="flex items-center gap-2"><span class="w-32 truncate">${b.label}</span>
      <select data-change="big" data-person="${b.key}" aria-label="Big for ${b.label}" class="${INPUT} min-w-0 grow py-1!">${options([{ key: "", label: "No big set" }, ...bigs], person(b.key).big_id ?? "")}</select></li>`).join("")}</ul></section>`;
}

export function setupHtml() {
  const { calendar: c, terms } = state.data;
  if (!c) return `<section class="${CARD}"><h2 class="mb-2 text-lg font-bold">Start ${houseLabel()} jobs</h2><p class="mb-4 text-sm text-zinc-400">Pick the dates for the term. The jobs from your spreadsheet are added for you, then you pick who's on the list.</p>${button("New term", "new-calendar", PRIMARY)}</section>`;
  return `<section class="${CARD} mb-6 text-sm"><h2 class="mb-2 text-lg font-bold">${houseLabel()}, ${esc(c.name)}${c.closed ? " (closed)" : ""}</h2>
      <p>${shortDay(c.starts_on)} to ${shortDay(c.ends_on)}. Points go to ${terms.find((t) => t.key === c.term).label}. Done ${c.points_done}, missed ${c.points_missed}.</p>
      <div class="mt-4 flex flex-wrap items-center gap-2">${c.closed ? "" : button("Change", "edit-calendar", PLAIN)}${button(c.closed ? "Reopen term" : "Close term", "close-calendar", PLAIN)}${button("New term", "new-calendar", PRIMARY)}
        <span class="ml-auto">${button("Delete term", "delete-calendar", LINK)}</span></div></section>
    ${c.closed ? "" : rosterHtml() + jobsHtml()}${bigsHtml()}`;
}

function calendarDialog(c) {
  const { terms, typed_terms: typed } = state.data;
  const number = (label, name, value, extra) => field(label, name, value, `type="number" step="1" required ${extra}`);
  const v = c ?? { name: "", term: "", starts_on: "", ends_on: "", points_done: 1, points_missed: -2 };
  dialogForm("calendar", c ? "Change this term" : `New ${houseLabel()} term`, `
    ${field("Name", "name", v.name, 'required maxlength="60" placeholder="C Term"')}
    <div class="grid grid-cols-2 gap-3">${field("First day", "starts_on", v.starts_on, 'type="date" required')}${field("Last day", "ends_on", v.ends_on, 'type="date" required')}</div>
    ${choice("Points go to", "term", terms, v.term)}
    ${typed.length ? `<p class="text-xs text-amber-300">${terms.filter((t) => typed.includes(t.key)).map((t) => t.label).join(" and ")} already ${typed.length === 1 ? "has" : "have"} ${houseLabel()} points typed in. Points from here are added on top of those.</p>` : ""}
    <div class="grid grid-cols-2 gap-3">${number("Points for doing it", "points_done", v.points_done, 'min="0"')}${number("Points for missing it", "points_missed", v.points_missed, 'max="0"')}</div>
    ${!c && state.data.calendar ? '<p class="text-xs text-zinc-400">The jobs and people from last time are copied over.</p>' : ""}`, { id: c?.id ?? "" });
}

function jobDialog(job) {
  const v = job ?? { name: "", description: "", days: [] };
  dialogForm("job", job ? `Edit ${esc(job.name)}` : "Add job", `
    ${field("Job", "name", v.name, 'required maxlength="80"')}${textArea("What to do", "description", v.description, 'rows="3" maxlength="500"')}
    <fieldset><legend class="mb-1 text-sm text-zinc-400">Days it's done</legend><div class="flex flex-wrap gap-3 text-sm">${WEEKDAYS.map((d, i) =>
      `<label class="flex items-center gap-1.5"><input type="checkbox" name="days" value="${i}" ${v.days.includes(i) ? "checked" : ""} class="accent-red-600" />${d.slice(0, 3)}</label>`).join("")}</div></fieldset>`,
  { id: job?.id ?? "", remove: job ? "delete-job" : "" });
}

const plain = (name) => name.replace(/’/g, "'").trim().toLowerCase();
const boxes = () => [...view.querySelectorAll("[name=who]")];
const countTicks = () => { document.getElementById("roster-count").textContent = boxes().filter((b) => b.checked).length; };

export const setupActions = {
  "new-calendar": () => calendarDialog(),
  "edit-calendar": () => calendarDialog(state.data.calendar),
  "new-job": () => jobDialog(),
  "edit-job": (id) => jobDialog(jobById(id)),
  async "delete-job"(id) {
    const count = state.data.spots.filter((s) => s.job_id === id).length;
    if (confirm(`Delete ${jobById(id).name}?${count ? ` People are on it ${count} times this term, and any points from it go away.` : ""} This can't be undone.`)) await change(() => send("DELETE", `/jobs/${id}`), "Deleted.");
  },
  async "close-calendar"() {
    const { closed, name } = state.data.calendar;
    if (closed || confirm(`Close ${houseLabel()} ${name}? Points stay as they are and nothing can be changed until you reopen it.`)) await change(() => send("PUT", here("/closed"), { closed: !closed }));
  },
  async "delete-calendar"() {
    if (!confirm(`Delete ${houseLabel()} ${state.data.calendar.name}? This removes its jobs and the points people got from them. This can't be undone.`)) return;
    await send("DELETE", here());
    state.data.calendar = null;
    await change(async () => {}, "Deleted.");
  },
  "tick-bigs"() {
    for (const box of boxes()) {
      const b = person(Number(box.value));
      if (!b.in_house && littles(b.id).length) box.checked = true;
    }
    countTicks();
  },
  "tick-names"() {
    const missing = [];
    for (const name of readNames(document.getElementById("roster-names").value)) {
      const found = state.data.brothers.find((b) => plain(b.last_name) === plain(name));
      const box = found && boxes().find((b) => Number(b.value) === found.id);
      if (box) box.checked = true;
      else if (!found || !isAway(found.id)) missing.push(name);
    }
    countTicks();
    document.getElementById("roster-missing").textContent = missing.length ? `Couldn't tick: ${missing.join(", ")}. Check the spelling on the Points page. New members can't be on the list.` : "All found. Press Save list.";
  },
};

export const setupChanges = {
  "roster-count": countTicks,
  async big(el) {
    const id = Number(el.dataset.person), big = el.value ? Number(el.value) : null;
    try {
      await request("PUT", "/api/wash/bigs", { pairs: [{ brother_id: id, big_id: big }] });
    } catch (error) {
      el.value = person(id).big_id ?? "";
      throw error;
    }
    person(id).big_id = big;
    showMessage("Saved.");
  },
  async manual(el) {
    const points = Number(el.value || 0);
    if (!Number.isInteger(points)) throw new Error("Use a whole number.");
    await change(() => send("PUT", here(`/adjustments/${el.dataset.person}`), { points }), `Saved manual points for ${person(Number(el.dataset.person)).last_name}.`);
  },
};

export const setupForms = {
  calendar(form) {
    const { id } = form.dataset;
    if (id) return change(() => send("PUT", `/calendars/${id}`, values(form)));
    return send("POST", "/calendars", { ...values(form), house: state.data.house }).then((made) => {
      state.week = null;
      state.tab = "setup";
      return change(async () => {}, "Term added. Next, pick who's on the list, then use Fill open jobs on the Calendar.", made.id);
    });
  },
  job(form) {
    const { id } = form.dataset;
    const body = { ...values(form), days: new FormData(form).getAll("days").map(Number) };
    if (!body.days.length) throw new Error("Pick at least one day of the week.");
    return change(() => send(id ? "PUT" : "POST", id ? `/jobs/${id}` : here("/jobs"), body));
  },
  roster: (form) => change(() => send("PUT", here("/roster"), { brother_ids: new FormData(form).getAll("who").map(Number) }), ({ saved }) => `Saved. ${plural(saved, "person is", "people are")} on the list.`),
};
