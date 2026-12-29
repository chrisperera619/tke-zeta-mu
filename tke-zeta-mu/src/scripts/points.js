// The Points page, and the Points and Manage Brothers sections of Admin. The server rejects changes from non-admins,
// so keeping the admin tabs apart is only for tidiness.
import {
  CARD, INPUT, PLAIN, PRIMARY, TABLE, TD, TH, WRAP, adminLink, button, choice, dialogButtons, dialogError, esc, field, options,
  request as send, showMessage, tabButton,
} from "./ui.js";

const request = (method, path = "", body) => send(method, `/api/points${path}`, body);
const YEARS = ["Freshman", "Sophomore", "Junior", "Senior"];
const COLUMNS = [
  ["class_points", "Class Points"],
  ["meetings", "Meetings"],
  ["ritual", "Ritual"],
  ["work_party", "Work Party"],
  ["big_house", "Big House"],
  ["small_house", "Small House"],
  ["out_of_house", "Out of House"],
  ["wash_waiton", "Wash/Waiton"],
  ["chair", "Chair/Officer"],
  ["fbps", "FBP's"],
  ["risk", "Risk"],
  ["party_jobs", "Party Jobs"],
  ["iqp", "IQP"],
  ["carryover", "Last Year's D Term"],
];

let BREAKDOWN = COLUMNS;

const view = document.getElementById("points-view");
const tabsEl = document.getElementById("points-tabs");
const dialog = document.getElementById("points-dialog");
const admin = view.dataset.admin; // "points" or "brothers" on those Admin pages

let data = null;
let tab = { points: "enter", brothers: "brothers" }[admin] ?? "standings";
let group = "in_house";
let search = "";
let sortKey = "total";
let sortDown = true;
let term = "A";
let edits = new Map(); // "brotherId:category" -> new value, for the term being edited
const opened = new Set();

const byName = (a, b) => a.last_name.localeCompare(b.last_name);
// Like the master sheet: seniors are seniors, and everyone else goes by the class they rushed in.
const classOf = (b) => (b.school_year === "Senior" ? "Senior" : b.rush_class);
const brother = (id) => data.brothers.find((b) => b.id === id);
const tone = (n) => (n < 0 ? "text-red-400" : n === 0 ? "text-zinc-500" : "");

// Get the points again. The server leaves ritual out for new members, so its column goes too.
async function refresh() {
  data = await request("GET");
  // New members don't get ritual points.
  const noRitual = !data.categories.some((c) => c.key === "ritual");
  BREAKDOWN = COLUMNS.filter(([key]) => key !== "ritual" || !noRitual);
  document.getElementById("points-note")?.classList.toggle("hidden", !noRitual);
}

// Run a change, reload the numbers, and report the outcome.
async function change(action, success) {
  try {
    await action();
    await refresh();
    render();
    showMessage(success);
    return true;
  } catch (error) {
    showMessage(error.message, true);
    return false;
  }
}

/* ---------- Tabs ---------- */

// The tabs to show: the admin ones under Admin, or the ones everyone sees.
function tabs() {
  if (admin === "brothers") return []; // that page is only the list
  if (admin) {
    return [["enter", "Enter Points"], ["positions", "Positions"], ["settings", "Settings & Import"], ["log", "History"]];
  }
  return [
    ["standings", "Standings"], ["breakdown", "Breakdown"], ["stats", "Statistics"],
    // Admins have Positions under Admin, where they can change it.
    ...(data.can_edit ? [] : [["positions", "Positions"]]), ["housing", "Housing"],
  ];
}

// Check before throwing away points that haven't been saved. Returns false if they want to stay.
function leaveEdits() {
  if (edits.size && !confirm("You have unsaved points. Leave without saving them?")) return false;
  edits = new Map();
  return true;
}

window.addEventListener("beforeunload", (e) => {
  if (edits.size) e.preventDefault();
});

tabsEl.addEventListener("click", (e) => {
  const next = e.target.closest("[data-tab]")?.dataset.tab;
  if (!next || next === tab || !leaveEdits()) return;
  tab = next;
  showMessage("");
  render();
});

const VIEWS = {
  standings: renderStandings, breakdown: renderBreakdown, stats: renderStats, positions: renderPositions,
  housing: renderHousing, enter: renderEnter, brothers: renderBrothers, settings: renderSettings, log: renderLog,
};

// Draw the tabs and whichever one is open.
function render() {
  tabsEl.innerHTML = tabs().map(([key, label]) => tabButton(key, label, key === tab)).join("")
    + (data.can_edit && !admin ? adminLink("/admin") : "");
  VIEWS[tab]();
}

const empty = () => `<p class="${CARD} text-zinc-400">${data.can_edit
  ? "No brothers yet. In Admin, bring in the spreadsheet under Points, Settings &amp; Import, or add people under Manage Brothers."
  : "No points have been added yet."}</p>`;

/* ---------- Standings ---------- */

const GROUPS = [
  ["in_house", "In-House"], ["all", "All Brothers"], ["Senior", "Seniors"],
  ["Junior", "Juniors"], ["Sophomore", "Sophomores"], ["Freshman", "Freshmen"],
];

// The people in the chosen group, with their rank in it and how far behind the next person they are.
function ranked() {
  const people = data.brothers.filter((b) =>
    group === "all" || (group === "in_house" ? b.in_house : classOf(b) === group));
  return people.map((b, i) => ({ ...b, rank: i + 1, diff: i ? people[i - 1].total - b.total : 0 }));
}

// What opens under a name: where their points came from, by column and by term.
function detail(b) {
  const terms = data.terms.filter((t) => Object.values(b.terms[t.key]).some(Boolean));
  const parts = BREAKDOWN.filter(([key]) => b.breakdown[key]);
  return `
    <div class="flex flex-wrap gap-2 mb-3">
      ${parts.map(([key, label]) => `
        <span class="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1">${label}
          <b class="${tone(b.breakdown[key])}">${b.breakdown[key]}</b></span>`).join("") || "No points yet."}
    </div>
    ${terms.length ? `<table class="text-xs"><thead><tr><th class="pr-4 py-1 text-left text-zinc-400">Term</th>
      ${data.categories.map((c) => `<th class="pr-4 py-1 text-right text-zinc-400">${c.label}</th>`).join("")}
      <th class="py-1 text-right text-zinc-400">Total</th></tr></thead><tbody>
      ${terms.map((t) => `<tr><td class="pr-4 py-1">${t.label}</td>
        ${data.categories.map((c) => `<td class="pr-4 py-1 text-right tabular-nums ${tone(b.terms[t.key][c.key])}">${b.terms[t.key][c.key]}</td>`).join("")}
        <td class="py-1 text-right font-semibold tabular-nums">${b.term_totals[t.key]}</td></tr>`).join("")}
      </tbody></table>` : ""}
    ${b.term_totals.D_POST ? `<p class="text-xs text-zinc-400 mt-2">D Term points after housing count toward next year, not this total.</p>` : ""}`;
}

// The rows of the Standings table that match the search. Ranks don't change with the search.
function standingsRows() {
  const needle = search.trim().toLowerCase();
  const rows = ranked().filter((b) => `${b.first_name} ${b.last_name}`.toLowerCase().includes(needle));
  return rows.map((b) => `
    <tr>
      <td class="${TD} text-zinc-400 tabular-nums">${b.rank}</td>
      <td class="${TD}"><button type="button" data-open="${b.id}" aria-expanded="${opened.has(b.id)}"
        class="font-medium text-zinc-100 hover:text-red-400">${esc(b.last_name)}
        <span class="text-zinc-400 font-normal">${esc(b.first_name)}</span></button></td>
      <td class="${TD} text-right font-bold tabular-nums ${tone(b.total)}">${b.total}</td>
      <td class="${TD} text-right tabular-nums text-zinc-400">${b.diff}</td>
      <td class="${TD}">${classOf(b)}</td>
      <td class="${TD}">${b.in_house ? "In house" : ""}</td>
    </tr>
    ${opened.has(b.id) ? `<tr><td colspan="6" class="px-3 py-3 bg-zinc-900/60 whitespace-normal">${detail(b)}</td></tr>` : ""}`,
  ).join("") || `<tr><td colspan="6" class="${TD} text-zinc-400">No one matches.</td></tr>`;
}

// The Standings tab.
function renderStandings() {
  if (!data.brothers.length) { view.innerHTML = empty(); return; }
  view.innerHTML = `
    <div class="flex flex-wrap gap-2 items-center mb-4">
      ${GROUPS.map(([key, label]) => `<button type="button" data-group="${key}" aria-pressed="${key === group}"
        class="px-3 py-1 rounded-full text-sm ${key === group ? "bg-zinc-100 text-zinc-900 font-semibold" : "bg-zinc-900 border border-zinc-800 hover:text-white"}">${label}</button>`).join("")}
      <input data-search type="search" value="${esc(search)}" placeholder="Search names" aria-label="Search names" class="${INPUT} ml-auto" />
    </div>
    <div class="${WRAP}"><table class="${TABLE}">
      <thead><tr><th class="${TH}">Rank</th><th class="${TH}">Brother</th><th class="${TH} text-right">Points</th>
        <th class="${TH} text-right" title="Points behind the person above">Diff</th><th class="${TH}">Class</th><th class="${TH}">Living</th></tr></thead>
      <tbody id="standings-body">${standingsRows()}</tbody>
    </table></div>
    <p class="text-sm text-zinc-500 mt-3">Select a name to see where the points came from. Everyone except seniors is listed under the class they rushed in.</p>`;
}

/* ---------- Breakdown ---------- */

// The Breakdown tab: every column for everyone, sorted by whichever one was clicked.
function renderBreakdown() {
  if (!data.brothers.length) { view.innerHTML = empty(); return; }
  const value = (b) => (sortKey === "name" ? b.last_name : sortKey === "total" ? b.total : b.breakdown[sortKey]);
  const rows = [...data.brothers].sort((a, b) => {
    const order = sortKey === "name" ? byName(a, b) : value(a) - value(b);
    return (sortDown ? -order : order) || byName(a, b);
  });
  const head = (key, label, extra = "") => `
    <th class="${TH} ${extra}" aria-sort="${sortKey === key ? (sortDown ? "descending" : "ascending") : "none"}">
      <button type="button" data-sort="${key}" class="hover:text-white ${sortKey === key ? "text-red-400" : ""}">${label}${sortKey === key ? (sortDown ? " ↓" : " ↑") : ""}</button></th>`;
  view.innerHTML = `
    <div class="${WRAP} max-h-[75vh] overflow-y-auto"><table class="${TABLE}">
      <thead class="sticky top-0 z-20"><tr>${head("name", "Brother", "sticky left-0")}${head("total", "Total", "text-right")}
        ${BREAKDOWN.map(([key, label]) => head(key, label, "text-right")).join("")}</tr></thead>
      <tbody>${rows.map((b) => `<tr>
        <td class="${TD} sticky left-0 bg-zinc-950 font-medium">${esc(b.last_name)}</td>
        <td class="${TD} text-right font-bold tabular-nums ${tone(b.total)}">${b.total}</td>
        ${BREAKDOWN.map(([key]) => `<td class="${TD} text-right tabular-nums ${tone(b.breakdown[key])}">${b.breakdown[key]}</td>`).join("")}
      </tr>`).join("")}</tbody>
    </table></div>
    <p class="text-sm text-zinc-500 mt-3">Select a column heading to sort by it.</p>`;
}

/* ---------- Statistics ---------- */

// The Statistics tab: where the chapter's points come from, and averages by group.
function renderStats() {
  if (!data.brothers.length) { view.innerHTML = empty(); return; }
  const sums = BREAKDOWN.map(([key, label]) => [label, data.brothers.reduce((n, b) => n + b.breakdown[key], 0)]);
  const grand = sums.reduce((n, [, value]) => n + value, 0);
  const largest = Math.max(1, ...sums.map(([, value]) => Math.abs(value)));
  const percent = (n) => (grand ? `${((n / grand) * 100).toFixed(1)}%` : "");
  const people = (label, list) => {
    const total = list.reduce((n, b) => n + b.total, 0);
    return `<tr><td class="${TD}">${label}</td><td class="${TD} text-right">${list.length}</td>
      <td class="${TD} text-right tabular-nums">${total}</td>
      <td class="${TD} text-right tabular-nums">${list.length ? (total / list.length).toFixed(1) : ""}</td></tr>`;
  };
  view.innerHTML = `
    <div class="grid md:grid-cols-2 gap-6 items-start">
      <section class="${CARD}">
        <h2 class="text-lg font-bold mb-1">Where points come from</h2>
        <p class="text-sm text-zinc-400 mb-4">${grand} points across ${data.brothers.length} brothers. Red bars are points lost.</p>
        <div class="space-y-3">${[...sums].sort((a, b) => b[1] - a[1]).map(([label, value]) => `
          <div><div class="flex justify-between text-sm mb-1"><span>${label}</span>
            <span class="tabular-nums">${value} <span class="text-zinc-400">${percent(value)}</span></span></div>
            <div class="h-2 bg-zinc-800 rounded"><div class="h-2 rounded ${value < 0 ? "bg-red-500" : "bg-sky-500"}"
              style="width:${(Math.abs(value) / largest) * 100}%"></div></div></div>`).join("")}</div>
      </section>
      <section class="${WRAP}"><table class="${TABLE}">
        <thead><tr><th class="${TH}">Group</th><th class="${TH} text-right">Brothers</th><th class="${TH} text-right">Points</th><th class="${TH} text-right">Average</th></tr></thead>
        <tbody>${people("Everyone", data.brothers)}
          ${people("In house", data.brothers.filter((b) => b.in_house))}
          ${people("Out of house", data.brothers.filter((b) => !b.in_house))}
          ${[...YEARS].reverse().map((y) => people(y, data.brothers.filter((b) => classOf(b) === y))).join("")}</tbody>
      </table></section>
    </div>`;
}

/* ---------- Positions ---------- */

// Everyone for a drop-down, by last name, with Empty first.
function brotherOptions(selected, list = data.brothers) {
  return `<option value="">Empty</option>${[...list].sort(byName).map((b) =>
    `<option value="${b.id}" ${b.id === selected ? "selected" : ""}>${esc(b.last_name)}</option>`).join("")}`;
}

// The Positions list. Admins can type in it.
function renderPositions() {
  const edit = data.can_edit;
  const s = data.settings;
  const holder = (p, half) => edit
    ? `<select name="${half}_brother_id" aria-label="${esc(p.title)} ${half.toUpperCase()} holder" class="${INPUT} py-1">${brotherOptions(p[`${half}_brother_id`])}</select>`
    : esc(brother(p[`${half}_brother_id`])?.last_name ?? "Empty");
  const points = (p, half) => edit
    ? `<input name="${half}_points" type="number" value="${p[`${half}_points`]}" aria-label="${esc(p.title)} ${half.toUpperCase()} points" class="${INPUT} py-1 w-24" />`
    : p[`${half}_points`];
  view.innerHTML = `
    <p class="text-sm text-zinc-400 mb-4">Counting toward totals right now:
      <b class="text-zinc-100">${[s.count_ab_positions && "A/B terms", s.count_cd_positions && "C/D terms"].filter(Boolean).join(" and ") || "neither half of the year"}</b>.
      ${edit ? "Change this in Settings &amp; Import. Edits below save as you make them." : ""}</p>
    <div class="${WRAP}"><table class="${TABLE}">
      <thead><tr><th class="${TH}">Position</th><th class="${TH}">A/B holder</th><th class="${TH}">A/B points</th>
        <th class="${TH}">C/D holder</th><th class="${TH}">C/D points</th>${edit ? `<th class="${TH}"><span class="sr-only">Remove</span></th>` : ""}</tr></thead>
      <tbody>${data.positions.map((p) => `<tr data-position="${p.id}">
        <td class="${TD}">${edit ? `<input name="title" value="${esc(p.title)}" aria-label="Position title" class="${INPUT} py-1 w-40" />` : esc(p.title)}</td>
        <td class="${TD}">${holder(p, "ab")}</td><td class="${TD}">${points(p, "ab")}</td>
        <td class="${TD}">${holder(p, "cd")}</td><td class="${TD}">${points(p, "cd")}</td>
        ${edit ? `<td class="${TD}">${button("Remove", "remove-position", PLAIN, `data-id="${p.id}" aria-label="Remove ${esc(p.title)}"`)}</td>` : ""}
      </tr>`).join("") || `<tr><td colspan="6" class="${TD} text-zinc-400">No positions yet.</td></tr>`}</tbody>
    </table></div>
    ${edit ? `<form data-form="position" class="flex flex-wrap gap-2 mt-4">
      <input name="title" required maxlength="80" placeholder="New position" aria-label="New position" class="${INPUT}" />
      <button class="${PRIMARY}">Add position</button></form>` : ""}`;
}

// Save one row of Positions.
async function savePosition(row) {
  const get = (name) => row.querySelector(`[name="${name}"]`).value;
  const id = Number(row.dataset.position);
  const body = { title: get("title") };
  for (const half of ["ab", "cd"]) {
    body[`${half}_brother_id`] = get(`${half}_brother_id`) ? Number(get(`${half}_brother_id`)) : null;
    body[`${half}_points`] = Math.round(Number(get(`${half}_points`)) || 0);
  }
  try {
    await request("PUT", `/positions/${id}`, body);
    // Leave the table alone so keyboard focus isn't lost while tabbing through it.
    await refresh();
    showMessage(`Saved ${body.title}.`);
  } catch (error) {
    showMessage(error.message, true);
  }
}

/* ---------- Housing ---------- */

// The Housing tab: who is in each room, and who still needs one.
function renderHousing() {
  const edit = data.can_edit;
  const living = data.brothers.filter((b) => b.in_house);
  const waiting = living.filter((b) => !data.assignments[b.id]);
  const inRoom = (id) => living.filter((b) => data.assignments[b.id] === id);
  const houses = [...new Set(data.rooms.map((r) => r.house))];
  const over = living.length > data.settings.max_capacity;
  view.innerHTML = `
    <div class="grid sm:grid-cols-3 gap-4 mb-4">
      ${["At Bat", "On Deck", "In the Hole"].map((label, i) => `
        <div class="${CARD} ${i === 0 ? "border-red-500/60" : ""}">
          <p class="text-sm text-zinc-400">${label}</p>
          <p class="text-xl font-bold">${esc(waiting[i]?.last_name ?? "None")}</p>
          <p class="text-sm text-zinc-400">${waiting[i] ? `${waiting[i].total} points` : ""}</p>
        </div>`).join("")}
    </div>
    <p class="text-sm mb-6 ${over ? "text-red-400" : "text-zinc-400"}">${living.length} living in house, capacity ${data.settings.max_capacity}. ${waiting.length} still need a room.</p>
    ${houses.map((house) => `
      <h2 class="text-xl font-bold mb-3">${esc(house)}</h2>
      <div class="grid sm:grid-cols-2 md:grid-cols-3 gap-4 mb-8">
        ${data.rooms.filter((r) => r.house === house).map((r) => {
          const people = inRoom(r.id);
          return `<div class="${CARD}">
            <div class="flex justify-between gap-2 mb-2"><h3 class="font-semibold">${esc(r.name)}</h3>
              <span class="text-sm ${people.length > r.capacity ? "text-red-400" : "text-zinc-400"}">${people.length} of ${r.capacity}</span></div>
            <ul class="space-y-1 text-sm">${people.map((b) => `<li class="flex justify-between gap-2"><span>${esc(b.last_name)}</span>
              ${edit ? `<button type="button" data-action="unassign" data-id="${b.id}" class="text-zinc-400 hover:text-red-400" aria-label="Take ${esc(b.last_name)} out of ${esc(r.name)}">Remove</button>` : ""}</li>`).join("") || `<li class="text-zinc-500">Empty</li>`}</ul>
            ${edit ? `
              ${people.length < r.capacity && waiting.length ? `<select data-assign="${r.id}" aria-label="Put someone in ${esc(r.name)}" class="${INPUT} py-1 mt-3 w-full text-sm">
                <option value="">Add someone...</option>${waiting.map((b) => `<option value="${b.id}">${esc(b.last_name)} (${b.total})</option>`).join("")}</select>` : ""}
              <button type="button" data-action="edit-room" data-id="${r.id}" class="text-xs text-zinc-400 hover:text-white mt-3">Edit room</button>` : ""}
          </div>`;
        }).join("")}
      </div>`).join("")}
    ${edit ? `<div class="flex gap-2 mb-8">${button("Add room", "edit-room")}${button("Clear all rooms", "clear-rooms")}</div>` : ""}
    <h2 class="text-xl font-bold mb-3">Pick order</h2>
    <div class="${WRAP}"><table class="${TABLE}"><thead><tr><th class="${TH}">Rank</th><th class="${TH}">Brother</th><th class="${TH} text-right">Points</th><th class="${TH}">Room</th></tr></thead>
      <tbody>${living.map((b, i) => `<tr><td class="${TD} text-zinc-400">${i + 1}</td><td class="${TD}">${esc(b.last_name)}</td>
        <td class="${TD} text-right tabular-nums">${b.total}</td>
        <td class="${TD}">${esc(data.rooms.find((r) => r.id === data.assignments[b.id])?.name ?? "Not picked")}</td></tr>`).join("")
        || `<tr><td colspan="4" class="${TD} text-zinc-400">No one is marked as living in the house.</td></tr>`}</tbody></table></div>`;
}

// The box for adding or changing a room.
function openRoom(id) {
  const r = data.rooms.find((room) => room.id === id);
  openDialog(`
    <form data-form="room" data-id="${r?.id ?? ""}" class="space-y-4">
      <h2 class="text-xl font-bold">${r ? "Edit room" : "Add room"}</h2>
      ${field("Room name", "name", r?.name ?? "", 'required maxlength="80"')}
      ${field("House", "house", r?.house ?? "Big House", 'required maxlength="80" list="houses"')}
      <datalist id="houses">${[...new Set(data.rooms.map((room) => room.house))].map((h) => `<option value="${esc(h)}"></option>`).join("")}</datalist>
      ${field("How many people it holds", "capacity", r?.capacity ?? 2, 'type="number" min="1" max="50" required')}
      ${dialogButtons(r && "delete-room", r?.id)}
    </form>`);
}

/* ---------- Enter points ---------- */

// The Enter Points table, for typing or pasting points for one term.
function renderEnter() {
  if (!data.brothers.length) { view.innerHTML = empty(); return; }
  // Same order as the spreadsheet's rows, so a pasted column lines up with the right people.
  const people = [...data.brothers].sort((x, y) => x.id - y.id);
  const linked = data.categories.filter((c) => data.linked.includes(`${term}:${c.key}`)).map((c) => c.label);
  view.innerHTML = `
    <div class="flex flex-wrap items-end gap-3 mb-6">
      <label class="text-sm text-zinc-400">Term<select data-term class="${INPUT} block mt-1">${options(data.terms, term)}</select></label>
      ${term === "D_POST" ? `<p class="text-sm text-zinc-400 pb-2">These points count toward next year, not this year's total.</p>` : ""}
    </div>
    <details class="${CARD} mb-6"><summary class="font-semibold cursor-pointer">Give the same points to several people</summary>
      <form data-form="award" class="space-y-4 mt-4">
        <div class="flex flex-wrap gap-3">
          <label class="text-sm text-zinc-400">Category<select name="category" class="${INPUT} block mt-1">${options(data.categories)}</select></label>
          <label class="text-sm text-zinc-400">Points (use a minus to take away)<input name="points" type="number" required class="${INPUT} block mt-1 w-32" /></label>
        </div>
        <fieldset><legend class="text-sm text-zinc-400 mb-2">Who gets them</legend>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-1 max-h-60 overflow-y-auto text-sm">
            ${people.map((b) => `<label class="flex gap-2 items-center"><input type="checkbox" name="who" value="${b.id}" class="accent-red-600" />${esc(b.last_name)}</label>`).join("")}</div></fieldset>
        <button class="${PRIMARY}">Add points</button>
      </form></details>
    <p class="text-sm text-zinc-400 mb-3">Each box is the total for the term. You can paste a whole column copied from a spreadsheet: click the first box and press Ctrl+V. People are in the same order as the imported sheet, with anyone added later at the end, so check the names line up before saving.</p>
    ${linked.length ? `<p class="text-sm text-zinc-400 mb-3"><b class="text-zinc-100">${linked.join(", ")}</b> fill in by themselves this term, from attendance, Wash/Wait On and Jobs. If you change one of those boxes, the difference is kept as a correction and later events still add to it.</p>` : ""}
    <div class="${WRAP} max-h-[70vh] overflow-y-auto"><table class="${TABLE}">
      <thead class="sticky top-0 z-20"><tr><th class="${TH} sticky left-0">Brother</th>${data.categories.map((c) => `<th class="${TH}">${c.label}</th>`).join("")}</tr></thead>
      <tbody>${people.map((b) => `<tr><td class="${TD} sticky left-0 bg-zinc-950 font-medium">${esc(b.last_name)}</td>
        ${data.categories.map((c) => `<td class="border-t border-zinc-800 p-1"><input data-cell="${b.id}:${c.key}" inputmode="numeric" autocomplete="off"
          value="${b.terms[term][c.key]}" aria-label="${esc(b.last_name)} ${c.label}" class="w-20 bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-right focus:outline-none focus:border-red-500" /></td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>
    <div class="sticky bottom-0 bg-zinc-950 border-t border-zinc-800 py-3 mt-3 flex items-center gap-3">
      ${button("Save points", "save-points", PRIMARY)}${button("Undo changes", "undo-points")}
      <span id="edit-count" class="text-sm text-zinc-400"></span></div>`;
  updateEditCount();
}

// Remember what was typed in a box. Anything that isn't a whole number turns red.
function setCell(input) {
  const [id, category] = input.dataset.cell.split(":");
  const original = brother(Number(id)).terms[term][category];
  const text = input.value.trim().replace("−", "-");
  const value = text === "" || text === "-" ? 0 : Number(text);
  const valid = Number.isInteger(value);
  if (valid && value === original) edits.delete(input.dataset.cell);
  else edits.set(input.dataset.cell, valid ? value : null);
  input.classList.toggle("border-red-500", !valid);
  input.classList.toggle("bg-amber-950", valid && value !== original);
}

// Say how many changes aren't saved, and only allow saving if they're all whole numbers.
function updateEditCount() {
  const bad = [...edits.values()].filter((v) => v === null).length;
  document.getElementById("edit-count").textContent = bad
    ? `${bad} ${bad === 1 ? "box isn't" : "boxes aren't"} a whole number.`
    : edits.size ? `${edits.size} unsaved ${edits.size === 1 ? "change" : "changes"}` : "No unsaved changes";
  view.querySelector('[data-action="save-points"]').disabled = !edits.size || bad > 0;
  view.querySelector('[data-action="undo-points"]').disabled = !edits.size;
}

// Save every changed box at once.
async function savePoints() {
  const entries = [...edits].map(([key, points]) => {
    const [id, category] = key.split(":");
    return { brother_id: Number(id), term, category, points };
  });
  await change(async () => {
    await request("PUT", "/entries", { entries });
    edits = new Map();
  }, `Saved ${entries.length} ${entries.length === 1 ? "change" : "changes"}.`);
}

/* ---------- Manage brothers ---------- */

const AWAY = [{ key: "", label: "Not away" }, ...["A", "B", "C", "D"].map((t) => ({ key: t, label: `${t} Term` }))];

// Set the term someone is away on IQP, and say what that took them off.
async function setAway(select) {
  const b = brother(Number(select.dataset.away));
  const to = select.value;
  let cleared = 0;
  const saved = await change(async () => { ({ cleared } = await request("PUT", `/brothers/${b.id}/iqp`, { iqp_term: to })); }, "");
  if (!saved) { select.value = b.iqp_term; return; }
  showMessage([
    to ? `${b.last_name} is away on IQP for ${to} Term.` : `${b.last_name} isn't away anymore.`,
    cleared && `Took them off ${cleared} upcoming ${cleared === 1 ? "job" : "jobs"}.`,
    to && !b.iqp_weeks && "To give them IQP points, press Edit and fill in the weeks gone.",
  ].filter(Boolean).join(" "));
  view.querySelector(`[data-away="${b.id}"]`)?.focus();
}

// The Manage Brothers list.
function renderBrothers() {
  const people = [...data.brothers].sort(byName);
  view.innerHTML = `
    <div class="mb-4 flex flex-wrap items-center gap-4">${button("Add brother", "edit-brother", PRIMARY)}
      <p class="max-w-2xl text-sm text-zinc-400">Pick a term under Away on IQP and they're left off attendance, work parties, wash/wait on, house jobs and sober duty for that term. Pick Not away to bring them back.</p></div>
    ${people.length ? `<div class="${WRAP}"><table class="${TABLE}">
      <thead><tr>${["Last name", "First name", "School year", "Rush class", "Living", "Away on IQP", "FBP's", ""].map((h) => `<th class="${TH}">${h || '<span class="sr-only">Edit</span>'}</th>`).join("")}</tr></thead>
      <tbody>${people.map((b) => `<tr><td class="${TD} font-medium">${esc(b.last_name)}</td><td class="${TD}">${esc(b.first_name)}</td>
        <td class="${TD}">${b.school_year}</td><td class="${TD}">${b.rush_class}${b.new_member ? " (new member)" : ""}</td><td class="${TD}">${b.in_house ? "In house" : ""}</td>
        <td class="${TD}"><select data-away="${b.id}" aria-label="Away on IQP: ${esc(b.last_name)}" class="${INPUT} py-1! ${b.iqp_term ? "text-amber-300" : "text-zinc-400"}">${options(AWAY, b.iqp_term)}</select></td>
        <td class="${TD}">${b.fbps || ""}</td>
        <td class="${TD}">${button("Edit", "edit-brother", PLAIN, `data-id="${b.id}" aria-label="Edit ${esc(b.last_name)}"`)}</td></tr>`).join("")}</tbody></table></div>` : empty()}`;
}

// Show something in the pop-up box.
function openDialog(html) {
  dialog.innerHTML = html;
  dialog.showModal();
}

// The box for adding or changing someone on the brother list.
function openBrother(id) {
  const b = data.brothers.find((x) => x.id === id) ?? {
    last_name: "", first_name: "", school_year: "Freshman", rush_class: "Freshman", in_house: false, new_member: false,
    fbps: 0, iqp_term: "", iqp_weeks: 0, prev_d_pre: 0, prev_d_post: 0,
  };
  const years = YEARS.map((y) => ({ key: y, label: y }));
  const numeric = 'type="number" step="1" required';
  openDialog(`
    <form data-form="brother" data-id="${b.id ?? ""}" class="space-y-4">
      <h2 class="text-xl font-bold">${b.id ? `Edit ${esc(b.last_name)}` : "Add brother"}</h2>
      <div class="grid grid-cols-2 gap-3">
        ${field("Last name", "last_name", b.last_name, 'required maxlength="80"')}${field("First name", "first_name", b.first_name, 'maxlength="80"')}
        ${choice("School year", "school_year", years, b.school_year)}${choice("Rush class", "rush_class", years, b.rush_class)}
        ${field("FBP's", "fbps", b.fbps, numeric)}
        <label class="flex items-center gap-2 text-sm mt-6"><input name="in_house" type="checkbox" ${b.in_house ? "checked" : ""} class="accent-red-600" />Lives in the house</label>
        <label class="flex items-center gap-2 text-sm col-span-2"><input name="new_member" type="checkbox" ${b.new_member ? "checked" : ""} class="accent-red-600" />New member (only on attendance lists that include new members)</label>
        ${choice("Term on IQP", "iqp_term", AWAY, b.iqp_term)}
        ${field("Weeks gone on IQP", "iqp_weeks", b.iqp_weeks, `${numeric} min="0" max="52"`)}
        ${field("Last year's D Term, before housing", "prev_d_pre", b.prev_d_pre, numeric)}${field("Last year's D Term, after housing", "prev_d_post", b.prev_d_post, numeric)}
      </div>
      <p class="text-xs text-zinc-400">Last year's points after housing count toward this year. Points before housing are only used to work out A Term IQP.</p>
      ${dialogButtons(b.id && "delete-brother", b.id)}
    </form>`);
}

/* ---------- Settings and import ---------- */

// The numbers the point rules use, and importing the master sheet.
function renderSettings() {
  const s = data.settings;
  const check = (name, label) => `<label class="flex items-center gap-2 text-sm"><input name="${name}" type="checkbox" ${s[name] ? "checked" : ""} class="accent-red-600" />${label}</label>`;
  view.innerHTML = `
    <form data-form="settings" class="${CARD} space-y-4 mb-6">
      <h2 class="text-lg font-bold">Settings</h2>
      ${check("count_ab_positions", "Count A/B position points in totals")}
      ${check("count_cd_positions", "Count C/D position points in totals")}
      <div class="grid sm:grid-cols-3 gap-3">
        ${field("IQP, % of points per week", "iqp_rate", +(s.iqp_rate * 100).toFixed(4), 'type="number" step="any" min="0" max="100" required')}
        ${field("Class points, % counted", "class_factor", +(s.class_factor * 100).toFixed(4), 'type="number" step="any" min="0" max="1000" required')}
        ${field("House capacity", "max_capacity", s.max_capacity, 'type="number" min="0" max="1000" required')}
      </div>
      <button class="${PRIMARY}">Save settings</button>
    </form>
    <form data-form="import" class="${CARD} space-y-4">
      <h2 class="text-lg font-bold">Import from the spreadsheet</h2>
      <p class="text-sm text-zinc-400">In the Master Point System sheet, open the <b>Inputs</b> tab, click the empty square above row 1 and left of column A to select everything, press Ctrl+C, and paste below. Checking doesn't change anything.</p>
      <label class="block text-sm text-zinc-400">Inputs tab<textarea name="inputs" required rows="5" wrap="off" class="${INPUT} block mt-1 w-full font-mono text-xs"></textarea></label>
      <label class="block text-sm text-zinc-400">Housing Selection tab (optional)<textarea name="housing" rows="3" wrap="off" class="${INPUT} block mt-1 w-full font-mono text-xs"></textarea></label>
      <button class="${PRIMARY}">Check the paste</button>
      <div id="import-result" role="status"></div>
    </form>`;
}

let pendingImport = null;

// Show what an import would do. Nothing is saved until they confirm it.
async function checkImport(form) {
  const out = document.getElementById("import-result");
  pendingImport = null;
  const body = { inputs: form.inputs.value, housing: form.housing.value };
  out.innerHTML = `<p class="text-sm text-zinc-400">Checking...</p>`;
  try {
    const r = await request("POST", "/import", body);
    pendingImport = body;
    out.innerHTML = `
      <div class="border-t border-zinc-800 pt-4 space-y-3 text-sm">
        <p>Found <b>${r.brothers}</b> brothers, <b>${r.positions}</b> positions and <b>${r.housed}</b> room picks.</p>
        ${r.mismatches.length ? `<div class="text-amber-300"><p>${r.mismatches.length} totals don't match the sheet:</p><ul class="list-disc ml-5">${r.mismatches.slice(0, 20).map((m) => `<li>${esc(m.name)}: sheet ${m.sheet}, website ${m.site}</li>`).join("")}</ul></div>`
          : `<p class="text-emerald-300">Every total matches the sheet.</p>`}
        ${r.warnings.map((w) => `<p class="text-amber-300">${esc(w)}</p>`).join("")}
        <p>Importing <b>replaces all</b> brothers, points, positions and room picks on the website. This can't be undone.</p>
        ${button(`Replace with these ${r.brothers} brothers`, "run-import", PRIMARY)}
      </div>`;
  } catch (error) {
    out.innerHTML = `<p class="text-sm text-red-400">${esc(error.message)}</p>`;
  }
}

/* ---------- History ---------- */

// The History tab.
async function renderLog() {
  view.innerHTML = "Loading history...";
  try {
    const rows = await request("GET", "/log");
    if (tab !== "log") return;
    view.innerHTML = `<p class="text-sm text-zinc-400 mb-3">The last 300 changes, newest first.</p>
      <div class="${WRAP}"><table class="w-full text-sm"><thead><tr><th class="${TH}">When</th><th class="${TH}">Who</th><th class="${TH}">Change</th></tr></thead>
      <tbody>${rows.map((r) => `<tr><td class="${TD} whitespace-nowrap text-zinc-400">${new Date(r.created_at).toLocaleString()}</td>
        <td class="${TD} whitespace-nowrap">${esc(r.user_name)}</td><td class="${TD}">${esc(r.action)}</td></tr>`).join("")
        || `<tr><td colspan="3" class="${TD} text-zinc-400">No changes yet.</td></tr>`}</tbody></table></div>`;
  } catch (error) {
    view.innerHTML = "";
    showMessage(error.message, true);
  }
}

/* ---------- Events ---------- */

const ACTIONS = {
  "close-dialog": () => dialog.close(),
  "edit-brother": (id) => openBrother(id),
  "edit-room": (id) => openRoom(id),
  "save-points": () => savePoints(),
  "undo-points": () => { edits = new Map(); renderEnter(); },
  unassign: (id) => change(() => request("PUT", "/assignments", { brother_id: id, room_id: null }), `${brother(id).last_name} no longer has a room.`),
  "clear-rooms": () => confirm("Take everyone out of their rooms and start the draft over?")
    && change(() => request("DELETE", "/assignments"), "All rooms are empty."),
  "remove-position": (id) => {
    const { title } = data.positions.find((p) => p.id === id);
    if (confirm(`Remove the position ${title}?`)) change(() => request("DELETE", `/positions/${id}`), `Removed ${title}.`);
  },
  "delete-brother": (id) => {
    const name = brother(id).last_name;
    if (!confirm(`Remove ${name} and all their points? This can't be undone.`)) return;
    dialog.close();
    change(() => request("DELETE", `/brothers/${id}`), `Removed ${name}.`);
  },
  "delete-room": (id) => {
    const { name } = data.rooms.find((r) => r.id === id);
    if (!confirm(`Remove ${name}? Anyone in it goes back to the draft.`)) return;
    dialog.close();
    change(() => request("DELETE", `/rooms/${id}`), `Removed ${name}.`);
  },
  "run-import": () => {
    if (!pendingImport) return;
    if (data.brothers.length && !confirm("This deletes the points on the website now and replaces them with the pasted sheet. Continue?")) return;
    return change(async () => {
      await request("POST", "/import", { ...pendingImport, replace: true });
      pendingImport = null;
    }, "Import finished. Everyone is under Manage Brothers.");
  },
};

// Buttons: run the ACTIONS entry named in data-action.
async function runAction(e) {
  const target = e.target.closest("[data-action]");
  if (!target) return;
  target.disabled = true;
  try {
    await ACTIONS[target.dataset.action](target.dataset.id ? Number(target.dataset.id) : undefined);
  } finally {
    target.disabled = false;
    if (tab === "enter" && data.brothers.length) updateEditCount();
  }
}
view.addEventListener("click", runAction);
dialog.addEventListener("click", runAction);

view.addEventListener("click", (e) => {
  const open = e.target.closest("[data-open]");
  const pill = e.target.closest("[data-group]");
  const sort = e.target.closest("[data-sort]");
  if (open) {
    const id = Number(open.dataset.open);
    if (!opened.delete(id)) opened.add(id);
    document.getElementById("standings-body").innerHTML = standingsRows();
    view.querySelector(`[data-open="${id}"]`).focus();
  } else if (pill) {
    group = pill.dataset.group;
    renderStandings();
  } else if (sort) {
    const key = sort.dataset.sort;
    sortDown = key === sortKey ? !sortDown : key !== "name";
    sortKey = key;
    renderBreakdown();
  }
});

view.addEventListener("input", (e) => {
  if (e.target.matches("[data-search]")) {
    search = e.target.value;
    document.getElementById("standings-body").innerHTML = standingsRows();
  } else if (e.target.matches("[data-cell]")) {
    setCell(e.target);
    updateEditCount();
  } else if (e.target.closest('[data-form="import"]') && pendingImport) {
    pendingImport = null;
    document.getElementById("import-result").innerHTML = `<p class="text-sm text-zinc-400">The paste changed. Check it again before importing.</p>`;
  }
});

view.addEventListener("change", (e) => {
  const row = e.target.closest("[data-position]");
  if (row) {
    savePosition(row);
  } else if (e.target.matches("[data-away]")) {
    setAway(e.target);
  } else if (e.target.matches("[data-term]")) {
    if (leaveEdits()) { term = e.target.value; renderEnter(); } else e.target.value = term;
  } else if (e.target.matches("[data-assign]") && e.target.value) {
    const id = Number(e.target.value);
    const room_id = Number(e.target.dataset.assign);
    change(() => request("PUT", "/assignments", { brother_id: id, room_id }),
      `${brother(id).last_name} is in ${data.rooms.find((r) => r.id === room_id).name}.`);
  }
});

// Fill down and across when a block of cells is pasted from a spreadsheet.
view.addEventListener("paste", (e) => {
  if (!e.target.matches("[data-cell]")) return;
  const text = e.clipboardData.getData("text").replace(/\r/g, "").replace(/\n$/, "");
  if (!/[\n\t]/.test(text)) return;
  e.preventDefault();
  const rows = [...view.querySelectorAll("tbody tr")];
  const startRow = rows.indexOf(e.target.closest("tr"));
  const startColumn = [...rows[startRow].querySelectorAll("[data-cell]")].indexOf(e.target);
  text.split("\n").forEach((line, r) => line.split("\t").forEach((value, c) => {
    const input = rows[startRow + r]?.querySelectorAll("[data-cell]")[startColumn + c];
    if (!input) return;
    input.value = value.trim();
    setCell(input);
  }));
  updateEditCount();
});

// Save a box as a new item, or over the one it was opened for. Errors show inside the box.
async function submitDialog(form, path, body, success) {
  const save = form.querySelector("button:not([type])");
  save.disabled = true;
  try {
    const id = form.dataset.id;
    await request(id ? "PUT" : "POST", id ? `${path}/${id}` : path, body);
    dialog.close();
    await change(async () => {}, success);
  } catch (error) {
    dialogError(form, error.message);
  } finally {
    save.disabled = false;
  }
}

const FORMS = {
  brother(form) {
    const body = Object.fromEntries(new FormData(form));
    for (const key of ["fbps", "iqp_weeks", "prev_d_pre", "prev_d_post"]) body[key] = Number(body[key]);
    body.in_house = form.in_house.checked;
    body.new_member = form.new_member.checked;
    return submitDialog(form, "/brothers", body, `Saved ${body.last_name}.`);
  },
  room(form) {
    const body = Object.fromEntries(new FormData(form));
    body.capacity = Number(body.capacity);
    return submitDialog(form, "/rooms", body, `Saved ${body.name}.`);
  },
  position(form) {
    const title = form.elements.title.value;
    return change(() => request("POST", "/positions", { title }), `Added ${title}.`);
  },
  award(form) {
    const brother_ids = [...form.querySelectorAll('[name="who"]:checked')].map((c) => Number(c.value));
    if (!brother_ids.length) return showMessage("Pick at least one person to give points to.", true);
    if (edits.size) return showMessage("Save or undo your changes in the table first.", true);
    const points = Number(form.points.value);
    return change(
      () => request("POST", "/award", { term, category: form.category.value, points, brother_ids }),
      `Added ${points} points for ${brother_ids.length} ${brother_ids.length === 1 ? "brother" : "brothers"}.`);
  },
  settings(form) {
    return change(() => request("PUT", "/settings", {
      iqp_rate: Number(form.iqp_rate.value) / 100,
      class_factor: Number(form.class_factor.value) / 100,
      max_capacity: Number(form.max_capacity.value),
      count_ab_positions: form.count_ab_positions.checked,
      count_cd_positions: form.count_cd_positions.checked,
    }), "Settings saved.");
  },
  import: checkImport,
};

// Forms: run the FORMS entry named in data-form.
async function runForm(e) {
  const run = FORMS[e.target.dataset.form];
  if (!run) return;
  e.preventDefault();
  const submit = e.target.querySelector("button:not([type])");
  submit.disabled = true;
  try {
    await run(e.target);
  } finally {
    submit.disabled = false;
  }
}
view.addEventListener("submit", runForm);
dialog.addEventListener("submit", runForm);

/* ---------- Start ---------- */

refresh().then(render).catch((error) => {
  view.innerHTML = "";
  showMessage(error.message, true);
});
