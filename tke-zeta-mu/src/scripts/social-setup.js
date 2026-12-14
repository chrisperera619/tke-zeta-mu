// The Social tabs for chairs: shifts, blacklist, class years and groups, stats, people and history.
import { TABLE, TD, TH, WRAP, button, choice, esc, field, options } from "./ui.js";
import { LINK, day, dialogForm, photo, photoField, plural, readNames, readPhoto, stat, textArea, time, values, view } from "./page.js";
import { CARD, INPUT, PLAIN, PRIMARY, SMALL } from "./social-style.js";
import { paidText } from "./social-payments.js";
import { change, render, send, state } from "./social.js";

const YEARS = ["Freshmen", "Sophomores", "Juniors", "Seniors"];
const KINDS = [["fraternity", "Fraternity"], ["sorority", "Sorority"], ["school", "School"], ["other", "Other"]].map(([key, label]) => ({ key, label }));
const PRESET_SLOTS = ["21:00", "22:00", "23:00", "00:00", "01:00", "02:00"];

let partyId = null;     // the party picked on Shifts and Stats
let shifts = null;      // { cells: {"job:slot:spot": user id}, president_id, sober }
let problems = [];
let dirty = false;
let editingSetup = false;
let list = 1;           // a class year, or "g" + a group id
let find = "";
let stats = null;

export const unsavedShifts = () => dirty;

// "21:30" as 9:30 pm.
function clock(text) {
  const [hour, minute] = text.split(":").map(Number);
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "am" : "pm"}`;
}
export const clockRange = ({ start_time, end_time }) => `${clock(start_time)} – ${clock(end_time)}`;

/* ---------- Shifts ---------- */

const partyPicker = () => `<label class="block text-sm text-zinc-400 mb-5">Party<select data-change="pick-party" class="${INPUT} block mt-1">${
  options([...state.data.parties].reverse().map((p) => ({ key: p.id, label: `${esc(p.name)}, ${day(p.held_on)}` })), partyId)}</select></label>`;
const noParties = () => `<p class="${CARD} text-zinc-400">Add a party first.</p>`;

// Get who is doing what at the chosen party.
async function loadShifts() {
  const saved = await send("GET", `/parties/${partyId}/shifts`);
  shifts = { president_id: saved.president_id, sober: saved.sober, cells: {} };
  for (const s of saved.shifts) shifts.cells[`${s.job_id}:${s.slot_id}:${s.spot}`] = s.user_id;
  problems = [];
  dirty = false;
}

const person = (id, blank = "—") => `<option value="">${blank}</option>${options(state.setup.people.map((p) => ({ key: p.id, label: esc(p.name) })), id)}`;

// The table of jobs and times. Red means someone is in two places at once.
function gridHtml() {
  const { jobs, slots } = state.setup;
  const entries = Object.entries(shifts.cells).filter(([, id]) => id);
  const times = (id, slot) => entries.filter(([key, who]) => who === id && (!slot || Number(key.split(":")[1]) === slot)).length;
  const style = (id, slot) => (!id ? "" : times(id, slot) > 1 ? "border-red-500! bg-red-950!" : times(id) > 1 ? "border-sky-500!" : "");
  return `<div class="${WRAP} mb-3"><table class="${TABLE}"><thead><tr><th class="${TH}">Job</th>${slots.map((s) => `<th class="${TH}">${clockRange(s)}</th>`).join("")}</tr></thead>
    <tbody>${jobs.map((j) => `<tr><td class="${TD} font-medium">${esc(j.title)}</td>${slots.map((s) => `<td class="${TD} align-top">${[...Array(j.spots).keys()].map((spot) => {
      const key = `${j.id}:${s.id}:${spot}`;
      return `<select data-change="shift" data-cell="${key}" aria-label="${esc(j.title)}, ${clockRange(s)}" class="${INPUT} block w-40 mb-1 py-1! ${style(shifts.cells[key], s.id)}">${person(shifts.cells[key])}</select>`;
    }).join("")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="text-xs text-zinc-400 mb-6">Red: two jobs at the same time. Blue: more than one job that night.</p>`;
}

// The Shifts tab, or the jobs and times to set up first.
function shiftsHtml() {
  const { jobs, slots } = state.setup;
  if (editingSetup || !jobs.length || !slots.length) return setupHtml();
  if (!partyId) return noParties();
  return `<div class="flex flex-wrap items-end gap-3"><div class="grow">${partyPicker()}</div>
      <div class="flex gap-2 mb-5">${button("Paste schedule", "paste-shifts", PLAIN)}${button("Change jobs and times", "edit-setup", PLAIN)}</div></div>
    ${problems.length ? `<div class="${CARD} border-amber-700! mb-5 text-sm"><p class="font-semibold mb-2">Check these, then save</p><ul class="list-disc pl-5 space-y-1">${problems.map((p) => `<li>${esc(p)}</li>`).join("")}</ul></div>` : ""}
    ${gridHtml()}
    <div class="grid sm:grid-cols-2 gap-4 mb-5">
      <label class="block text-sm text-zinc-400">President for the night<select data-change="president" class="${INPUT} block mt-1 w-full">${person(shifts.president_id)}</select></label>
      <div><label class="block text-sm text-zinc-400">Sober brothers<select data-change="add-sober" class="${INPUT} block mt-1 w-full">${person(null, "Add someone...")}</select></label>
        <ul class="text-sm mt-2">${shifts.sober.map((id) => `<li class="flex gap-3 py-1"><span class="grow">${esc(state.setup.people.find((p) => p.id === id)?.name ?? "Removed account")}</span>${button("Remove", "remove-sober", LINK, `data-id="${id}"`)}</li>`).join("")}</ul></div></div>
    ${button("Save shifts", "save-shifts", PRIMARY)}${dirty ? '<span class="ml-3 text-sm text-amber-300">Not saved yet</span>' : ""}
    <p class="text-sm text-zinc-400 mt-3">Everyone sees their own jobs on the Events tab.</p>`;
}

const jobRow = (j = { spots: 2 }) => `<li data-job="${j.id ?? ""}" class="flex gap-2 items-center"><input value="${esc(j.title)}" maxlength="100" aria-label="Job" placeholder="Outside front door" class="${INPUT} grow min-w-0" />
  <select aria-label="Brothers per time slot" class="${INPUT}">${options([{ key: 2, label: "2 brothers" }, { key: 1, label: "1 brother" }], j.spots)}</select>
  ${button("↑", "row-up", SMALL, 'aria-label="Move up"')}${button("×", "row-remove", SMALL, 'aria-label="Remove"')}</li>`;
const slotRow = (s = {}) => `<li data-slot="${s.id ?? ""}" class="flex gap-2 items-center"><input type="time" value="${s.start_time ?? ""}" aria-label="Start" class="${INPUT}" /> to
  <input type="time" value="${s.end_time ?? ""}" aria-label="End" class="${INPUT}" />${button("×", "row-remove", SMALL, 'aria-label="Remove"')}</li>`;

const setupHtml = () => `<form data-form="jobs" class="space-y-6"><p class="text-sm text-zinc-400">Set these once and they're used for every party. Removing a job or time also removes the shifts in it, including at past parties.</p>
  <div class="${CARD}"><h2 class="font-bold mb-3">Party jobs</h2><ol id="job-rows" class="space-y-2 mb-3">${state.setup.jobs.map(jobRow).join("")}</ol>${button("+ Add job", "add-job", SMALL)}</div>
  <div class="${CARD}"><h2 class="font-bold mb-3">Time slots</h2><ol id="slot-rows" class="space-y-2 mb-3">${state.setup.slots.map(slotRow).join("")}</ol>
    <div class="flex gap-2">${button("+ Add time", "add-slot", SMALL)}${button("Use 9 pm to 2 am", "preset-slots", SMALL)}</div></div>
  <div class="flex gap-2"><button class="${PRIMARY}">Save jobs and times</button>${state.setup.jobs.length && state.setup.slots.length ? button("Cancel", "cancel-setup") : ""}</div></form>`;

/* ---------- Blacklist ---------- */

const matches = (...texts) => !find || texts.some((t) => t.toLowerCase().includes(find.trim().toLowerCase()));
const finder = (label) => `<input type="search" data-find value="${esc(find)}" placeholder="${label}" aria-label="${label}" class="${INPUT} w-full mb-4" />`;

const blacklistHtml = () => `<div class="mb-4">${button("+ Add to blacklist", "add-blacklist", PRIMARY)}</div>${finder("Search the blacklist")}
  <ul class="space-y-3" id="found">${blacklistRows()}</ul>`;
const blacklistRows = () => state.setup.blacklist.filter((b) => matches(b.name, b.reason, b.added_by, ...b.aka)).map((b) => `<li class="${CARD} flex gap-4 items-start">
  ${photo(b.photo_id, b.name, "w-16 h-16")}<div class="grow min-w-0 text-sm"><p class="font-bold text-base wrap-anywhere">${esc(b.name)}</p>
    ${b.aka.length ? `<p class="text-zinc-300 wrap-anywhere">Also known as ${esc(b.aka.join(", "))}</p>` : ""}<p class="wrap-anywhere">${esc(b.reason)}</p><p class="text-xs text-zinc-400">Added by ${esc(b.added_by)}</p></div>
  ${button("Edit", "edit-blacklist", SMALL, `data-id="${b.id}"`)}</li>`).join("") || `<li class="${CARD} text-zinc-400">No one here.</li>`;

const blacklistFields = (b = { aka: [] }) => `${field("Name", "name", b.name, 'required maxlength="100"')}
  ${field("Reason (optional)", "reason", b.reason, 'maxlength="500"')}
  ${textArea("Other names or spellings, one per line (optional)", "aka", b.aka.join("\n"), 'rows="3"')}${photoField("(optional)")}`;

/* ---------- Class years and groups ---------- */

const currentGroup = () => state.setup.shared_groups.find((g) => `g${g.id}` === list);

// The class years and shared groups tab.
function listsHtml() {
  const { roster, shared_groups, a_term } = state.setup;
  const chair = state.data.is_chair;
  const group = currentGroup();
  if (!group && typeof list !== "number") list = 1;
  const pick = (key, label) => `<button type="button" data-action="pick-list" data-list="${key}" aria-pressed="${list === key}"
    class="px-3 py-1.5 rounded-lg text-sm font-semibold ${list === key ? "bg-zinc-100 text-zinc-900" : "bg-zinc-900 border border-zinc-800 text-zinc-300"}">${label}</button>`;
  return `<p class="text-sm text-zinc-400 mb-4">A guest's class year and groups show under their name on guest lists.</p>
    <label class="flex items-center gap-3 mb-4 text-sm"><input type="checkbox" data-change="a-term" ${a_term ? "checked" : ""} ${chair ? "" : "disabled"} class="w-5 h-5 accent-red-600" />It's A Term, so warn about freshmen on guest lists</label>
    <div class="flex flex-wrap gap-2 mb-5">${YEARS.map((y, i) => pick(i + 1, `${y} (${roster.filter((r) => r.class_year === i + 1).length})`)).join("")}
      ${shared_groups.map((g) => pick(`g${g.id}`, `${esc(g.name)} (${g.members.length})`)).join("")}${chair ? button("+ New group", "new-shared", SMALL) : ""}</div>
    <section class="${CARD}"><div class="flex flex-wrap gap-2 items-center mb-3"><h2 class="font-bold text-lg grow wrap-anywhere">${group ? esc(group.name) : YEARS[list - 1]}
      ${group ? `<span class="text-sm font-normal text-zinc-400">${KINDS.find((k) => k.key === group.kind).label}${group.gender ? `, all ${group.gender === "male" ? "guys" : "girls"}` : ""}</span>` : ""}</h2>
      ${chair ? `${button("Add people", "add-listed", PLAIN)}${group ? button("Edit group", "edit-shared", PLAIN) : button("Clear this list", "clear-year", LINK)}` : ""}</div>
      ${finder("Search this list")}<ul id="found" class="text-sm divide-y divide-zinc-800 max-h-[60vh] overflow-y-auto">${listRows()}</ul></section>
    ${chair ? `<div class="${CARD} mt-5 flex flex-wrap gap-3 items-center"><p class="text-sm text-zinc-300 grow basis-64">New school year: everyone moves up a year, and seniors are deleted. Then add the new freshmen.</p>${button("Move everyone up a year", "advance-years", PLAIN)}</div>` : ""}`;
}

// The people in the chosen list who match the search.
function listRows() {
  const chair = state.data.is_chair;
  const group = currentGroup();
  const rows = (group ? group.members : state.setup.roster.filter((r) => r.class_year === list)).filter((r) => matches(r.name));
  return rows.map((r) => `<li class="py-2 flex gap-3 items-center"><span class="grow wrap-anywhere">${esc(r.name)}</span>
    ${chair && !group ? `<select data-change="class-year" data-person="${r.id}" aria-label="Class year for ${esc(r.name)}" class="${INPUT} py-1!">${options(["Freshman", "Sophomore", "Junior", "Senior"].map((label, i) => ({ key: i + 1, label })), r.class_year)}</select>` : ""}
    ${chair ? button("Remove", group ? "remove-member" : "remove-listed", `${LINK} text-xs`, `data-id="${r.id}"`) : ""}</li>`).join("") || '<li class="text-zinc-400 py-2">No one here.</li>';
}

const groupFields = (g = { kind: "fraternity", gender: "male" }) => `${field("Group name", "name", g.name, 'required maxlength="60"')}${choice("Type", "kind", KINDS, g.kind)}
  <label class="flex items-center gap-3 text-sm"><input type="checkbox" name="one_gender" ${g.gender ? "checked" : ""} class="w-5 h-5 accent-red-600" />Everyone in this fraternity is a guy, or in this sorority is a girl</label>`;

/* ---------- Stats ---------- */

const ratio = ({ female, male }) => (male ? `${(female / male).toFixed(2)} to 1` : "—");
const record = (title, { names, count }) => `<div><dt class="text-zinc-400">${title}</dt><dd>${count ? `${esc(names.join(", "))} (${count})` : "—"}</dd></div>`;

/** Every 15 minutes from the first check-in to the last, including the quiet ones. */
// Check-ins in 15 minute blocks, including the empty ones in between.
function blocks() {
  const step = 15 * 60000;
  const at = (text) => new Date(`${text}Z`).getTime();
  const found = new Map(stats.times.map((t) => [at(t.at), t.guests]));
  const result = [];
  for (let t = at(stats.times[0].at); t <= at(stats.times.at(-1).at) && result.length < 96; t += step) {
    result.push({ label: clock(new Date(t).toISOString().slice(11, 16)), guests: found.get(t) ?? 0 });
  }
  return result;
}

// The bar chart of check-ins.
function chartHtml() {
  const bars = blocks();
  const top = Math.max(...bars.map((b) => b.guests));
  const every = Math.ceil(bars.length / 8);
  return `<figure><figcaption class="font-bold mb-4">Check-ins every 15 minutes</figcaption>
    <div class="overflow-x-auto"><div class="flex items-end gap-0.5 h-48 border-b border-zinc-700 min-w-full" role="img" aria-label="Busiest 15 minutes had ${top} check-ins">
      ${bars.map((b) => `<div class="group relative flex-1 min-w-2.5 max-w-10 h-full flex items-end" title="${b.label}: ${plural(b.guests, "check-in")}">
        <div class="w-full rounded-t bg-red-500 group-hover:bg-red-400" style="height:${(b.guests / top) * 88}%"></div>
        ${b.guests === top ? `<span class="absolute inset-x-0 text-center text-xs text-zinc-300" style="bottom:${(b.guests / top) * 88 + 1}%">${b.guests}</span>` : ""}</div>`).join("")}</div>
      <div class="flex gap-0.5 text-xs text-zinc-400 mt-1" aria-hidden="true">${bars.map((b, i) => `<span class="flex-1 min-w-2.5 max-w-10 whitespace-nowrap overflow-visible w-0">${i % every ? "" : b.label}</span>`).join("")}</div></div>
    <details class="mt-4 text-sm"><summary class="cursor-pointer text-zinc-400">Show as a table</summary><table class="mt-2">${bars.map((b) => `<tr><td class="pr-6">${b.label}</td><td>${b.guests}</td></tr>`).join("")}</table></details></figure>`;
}

// The Stats tab for the chosen party.
function statsHtml() {
  if (!partyId) return noParties();
  const listed = stats.listed.female + stats.listed.male;
  const came = stats.came.female + stats.came.male;
  return `${partyPicker()}<div class="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-5">${stat(listed, "On the list")}${stat(came, "Checked in")}${stat(listed ? `${Math.round((came / listed) * 100)}%` : "—", "Showed up")}
      ${stat(ratio(stats.listed), "Girls to guys, listed")}${stat(ratio(stats.came), "Girls to guys, checked in")}</div>
    <div class="${CARD} mb-5"><h2 class="font-bold mb-3">Whose guests showed up most</h2><dl class="grid sm:grid-cols-3 gap-4 text-sm">${record("Overall", stats.most)}${record("Girls", stats.most_girls)}${record("Guys", stats.most_guys)}</dl></div>
    <div class="${CARD}">${stats.times.length ? chartHtml() : '<p class="text-zinc-400">No check-ins yet.</p>'}</div>`;
}

/* ---------- People and history ---------- */

const ROLES = [{ key: "", label: "Member" }, { key: "social", label: "Social" }, { key: "hypophetes", label: "Hypophetes" }, { key: "chair", label: "Social Chair" }];

const peopleHtml = () => `<ul class="text-sm text-zinc-400 mb-4 list-disc pl-5 space-y-1"><li><strong>Social</strong> adds guests, approves the waitlist and sees the warnings.</li><li><strong>Social Chair</strong> can do everything on this page. Website admins always can.</li>
    <li><strong>Hypophetes</strong> changes the Payments tab.</li>
    <li><strong>Has paid social</strong> lets a member add guests, up to each event's limit. Change it on the Payments tab.</li></ul>
  <div class="${WRAP}"><table class="${TABLE}"><thead><tr>${["Name", "Social position", "Has paid social"].map((h) => `<th class="${TH}">${h}</th>`).join("")}</tr></thead>
  <tbody>${state.setup.people.map((p) => {
    const fixed = p.role === "admin" || p.id === state.data.me;
    return `<tr><td class="${TD}"><p class="font-medium">${esc(p.name)}</p><p class="text-xs text-zinc-400">${esc(p.email)}</p></td>
      <td class="${TD}">${fixed ? (p.role === "admin" ? "Website admin" : "Social Chair (you)") : `<select data-change="social-role" data-person="${p.id}" aria-label="Social position for ${esc(p.name)}" class="${INPUT}">${options(ROLES, p.social_role)}</select>`}</td>
      <td class="${TD}">${paidText(p)}</td></tr>`;
  }).join("")}</tbody></table></div>`;

const historyHtml = () => `<ul class="${CARD} text-sm divide-y divide-zinc-800">${state.setup.log.map((l) => `<li class="py-2"><p class="wrap-anywhere">${esc(l.action)}</p>
  <p class="text-xs text-zinc-400">${esc(l.user_name)}, ${time(l.created_at)}</p></li>`).join("") || "<li>Nothing yet.</li>"}</ul>`;

/* ---------- Wiring ---------- */

export const setupTabs = ({ is_chair, is_staff }) => [
  ...(is_chair ? [["shifts", "Shifts", shiftsHtml], ["blacklist", "Blacklist", blacklistHtml]] : []),
  ...(is_staff ? [["lists", "Class Years & Groups", listsHtml]] : []),
  ...(is_chair ? [["stats", "Stats", statsHtml], ["people", "People", peopleHtml], ["history", "History", historyHtml]] : []),
];

// Pick a party if none is chosen, the next one coming up if there is one, and get what the tab needs.
async function loadParty(tab) {
  if (!state.data.parties.some((p) => p.id === partyId)) partyId = (state.data.parties.find((p) => !p.past) ?? state.data.parties.at(-1))?.id ?? null;
  if (!partyId) return;
  if (tab === "shifts") await loadShifts();
  if (tab === "stats") stats = await send("GET", `/stats/${partyId}`);
}

// Change the schedule on the page. It isn't saved until they press save.
function editShifts(task) {
  task();
  dirty = true;
  render();
}

// Save a blacklist entry and its photo.
async function saveBlacklist(form) {
  const image = await readPhoto(form);
  const { name, reason, aka } = values(form);
  const id = form.dataset.id;
  const saved = await send(id ? "PUT" : "POST", `/blacklist${id ? `/${id}` : ""}`, { name, reason, aka: readNames(aka) });
  form.dataset.id = saved.id;
  if (image) await send("PUT", `/blacklist/${saved.id}/photo`, image);
}

const entry = (id) => state.setup.blacklist.find((b) => b.id === id);

export const setupActions = {
  // Runs when a tab opens.
  async start(tab) {
    dirty = editingSetup = false;
    find = "";
    if (tab === "shifts" || tab === "stats") await loadParty(tab);
  },
  "edit-setup"() {
    if (dirty) throw new Error("Save the shifts first.");
    editingSetup = true;
    render();
  },
  "cancel-setup": () => { editingSetup = false; render(); },
  "add-job": () => document.getElementById("job-rows").insertAdjacentHTML("beforeend", jobRow()),
  "add-slot": () => document.getElementById("slot-rows").insertAdjacentHTML("beforeend", slotRow()),
  "preset-slots"() {
    document.getElementById("slot-rows").innerHTML = PRESET_SLOTS.slice(1).map((end_time, i) => slotRow({
      ...state.setup.slots.find((s) => s.start_time === PRESET_SLOTS[i] && s.end_time === end_time), start_time: PRESET_SLOTS[i], end_time })).join("");
  },
  "row-up": (_, el) => { const row = el.closest("li"); row.previousElementSibling?.before(row); },
  "row-remove": (_, el) => el.closest("li").remove(),
  "paste-shifts": () => dialogForm("paste-shifts", "Paste schedule", `<p class="text-sm text-zinc-400">Copy the grid from the sheet, with the job names and times like 9 pm - 10 pm. Names are matched to website accounts. A last name works, and so does Smith (J) when two people share one. Nothing is saved until you check it.</p>
    ${textArea("Schedule", "text", "", 'required rows="8"')}`, { save: "Read it" }),
  "remove-sober": (id) => editShifts(() => { shifts.sober = shifts.sober.filter((s) => s !== id); }),
  async "save-shifts"() {
    const body = { president_id: shifts.president_id, sober: shifts.sober, shifts: Object.entries(shifts.cells).filter(([, id]) => id).map(([key, user_id]) => {
      const [job_id, slot_id, spot] = key.split(":").map(Number);
      return { job_id, slot_id, spot, user_id };
    }) };
    await change(async () => {
      await send("PUT", `/parties/${partyId}/shifts`, body);
      dirty = false;
      problems = [];
    }, "Shifts saved.");
  },
  "add-blacklist": () => dialogForm("blacklist", "Add to blacklist", blacklistFields()),
  "edit-blacklist": (id) => dialogForm("blacklist", "Edit blacklist entry", blacklistFields(entry(id)), { id, remove: "delete-blacklist" }),
  "delete-blacklist": (id) => confirm(`Take ${entry(id).name} off the blacklist?`) && change(() => send("DELETE", `/blacklist/${id}`), "Removed from the blacklist."),
  "pick-list": (_, el) => { list = Number(el.dataset.list) || el.dataset.list; find = ""; render(); },
  "add-listed": () => dialogForm("add-listed", `Add to ${esc(currentGroup()?.name ?? YEARS[list - 1])}`, textArea("Names, one per line or separated by commas", "names", "", 'required rows="8"'), { save: "Add" }),
  "remove-listed": (id) => change(() => send("DELETE", `/roster/${id}`)),
  "clear-year": () => confirm(`Remove everyone from ${YEARS[list - 1]}? This can't be undone.`) && change(() => send("DELETE", `/roster/year/${list}`), "Cleared."),
  "advance-years": () => confirm("Move everyone up a class year? Seniors are deleted. This can't be undone.")
    && change(() => send("POST", "/roster/advance"), ({ removed }) => `Done. ${plural(removed, "senior")} removed.`),
  "new-shared": () => dialogForm("shared-group", "New group", groupFields()),
  "edit-shared": () => dialogForm("shared-group", "Edit group", groupFields(currentGroup()), { id: currentGroup().id, remove: "delete-group" }),
};

export const setupChanges = {
  async "pick-party"(el) {
    if (dirty && !confirm("Leave without saving the shifts?")) {
      el.value = partyId;
      return;
    }
    partyId = Number(el.value);
    await loadParty(state.tab);
    render();
  },
  shift: (el) => editShifts(() => { shifts.cells[el.dataset.cell] = Number(el.value) || null; }),
  president: (el) => editShifts(() => { shifts.president_id = Number(el.value) || null; }),
  "add-sober": (el) => el.value && editShifts(() => { shifts.sober = [...new Set([...shifts.sober, Number(el.value)])]; }),
  "a-term": (el) => change(() => send("PUT", "/a-term", { on: el.checked }), "Saved."),
  "class-year": (el) => change(() => send("PUT", `/roster/${el.dataset.person}`, { class_year: Number(el.value) })),
  "social-role": (el) => change(() => send("PUT", `/people/${el.dataset.person}`, { social_role: el.value }), "Position saved."),
};

export const setupForms = {
  jobs: (form) => change(async () => {
    const rows = (key) => [...form.querySelectorAll(`[data-${key}]`)];
    const jobs = rows("job").map((r) => ({ id: Number(r.dataset.job) || null, title: r.querySelector("input").value, spots: Number(r.querySelector("select").value) })).filter((j) => j.title.trim());
    const slots = rows("slot").map((r) => {
      const [start_time, end_time] = [...r.querySelectorAll("input")].map((i) => i.value);
      return { id: Number(r.dataset.slot) || null, start_time, end_time };
    }).filter((s) => s.start_time && s.end_time);
    await send("PUT", "/jobs", { jobs, slots });
    editingSetup = false;
    if (partyId) await loadShifts();
  }, "Jobs and times saved."),
  async "paste-shifts"(form) {
    const found = await send("POST", "/read-shifts", values(form));
    form.closest("dialog").close();
    editShifts(() => {
      shifts.cells = Object.fromEntries(found.shifts.map((s) => [`${s.job_id}:${s.slot_id}:${s.spot}`, s.user_id]));
      problems = found.problems.length ? found.problems : ["Everyone matched. Look it over."];
    });
  },
  blacklist: (form) => change(() => saveBlacklist(form), "Blacklist saved."),
  "add-listed": (form) => change(() => {
    const names = readNames(values(form).names);
    if (!names.length) throw new Error("Enter at least one name.");
    const group = currentGroup();
    return group ? send("POST", `/groups/${group.id}/members`, { members: names.map((name) => ({ name })) }) : send("POST", "/roster", { names, class_year: list });
  }, ({ added, skipped }) => `Added ${added}.${skipped ? ` Skipped ${skipped} already listed.` : ""}`),
  "shared-group": (form) => change(() => send(form.dataset.id ? "PUT" : "POST", `/groups${form.dataset.id ? `/${form.dataset.id}` : ""}`,
    { name: values(form).name, kind: values(form).kind, one_gender: form.elements.namedItem("one_gender").checked, shared: true }), "Group saved."),
};

view.addEventListener("input", (e) => {
  if (!e.target.matches("[data-find]")) return;
  find = e.target.value;
  document.getElementById("found").innerHTML = state.tab === "blacklist" ? blacklistRows() : listRows();
});
window.addEventListener("beforeunload", (e) => { if (dirty) e.preventDefault(); });
