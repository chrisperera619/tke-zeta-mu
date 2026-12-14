// House meeting and work party attendance. Everyone can view; the server rejects
// changes from non-admins, so hiding the controls here is only for tidiness.
import {
  CARD, INPUT, PLAIN, PRIMARY, TABLE, TD, TH, WRAP, adminLink, button, choice, dialogButtons, dialogError, esc, field, options,
  request as send, showMessage, tabButton,
} from "./ui.js";
import { approvalsHtml, excusalFormHtml } from "./excusals.js";

const view = document.getElementById("attendance-view");
const tabsEl = document.getElementById("attendance-tabs");
const dialog = document.getElementById("attendance-dialog");
const kind = view.dataset.kind;
const admin = Boolean(view.dataset.admin); // the Points and Import page under Admin
const isParty = kind === "work_party";
const EVENT = isParty ? "work party" : "meeting";
const EVENTS = isParty ? "work parties" : "meetings";
const request = (method, path, body) => send(method, `/api/attendance${path}`, body);

// status, label, selected button style, text color
const STATUSES = [
  ["P", "Present", "bg-emerald-600 text-white", "text-emerald-400"],
  ["E", "Excused", "bg-sky-600 text-white", "text-sky-400"],
  ["I", "IQP", "bg-amber-500 text-zinc-950", "text-amber-300"],
  ["A", "Absent", "bg-red-600 text-white", "text-red-400"],
];
const STATUS = Object.fromEntries(STATUSES.map(([key, label, active, text]) => [key, { label, active, text }]));

// People on IQP are set as away on the Points page. Marks from before that still show as IQP,
// but it can't be picked for anyone new.
const oldIqp = () => data.sessions.some((s) => Object.values(s.marks).some((m) => m.status === "I"));
const shownStatuses = () => STATUSES.filter(([key]) => key !== "I" || oldIqp());
const orIqp = (word) => (oldIqp() ? ` ${word} IQP` : "");

let data = null;
let excusals = null;
let tab = admin ? "settings" : "totals";
let term = null;
let openId = null; // the event being viewed, if any
let edits = new Map(); // brother id -> { status, no_vote }
let votes = {}; // vote counts changed but not saved
let search = "";
let pendingImport = null;

const byId = (id) => data.sessions.find((s) => s.id === id);
const rule = (type) => data.rules.find((r) => r.type === type);
const signed = (n) => (n > 0 ? `+${n}` : `${n}`);
const unsaved = () => edits.size > 0 || Object.keys(votes).length > 0;
const termLabel = (key) => data.terms.find((t) => t.key === key).label;

// "2026-12-14" as 12/14/26, or written out in full.
function day(iso, long = false) {
  const [y, m, d] = iso.split("-").map(Number);
  return long
    ? new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : `${m}/${d}/${String(y).slice(2)}`;
}

// Get this page's events and excusals again. Opens on the term of the latest event.
async function refresh() {
  [data, excusals] = await Promise.all([request("GET", `/${kind}`), send("GET", `/api/excusals/${kind}`)]);
  const past = data.sessions.filter((s) => s.held_on <= data.today);
  term ??= (past.at(-1) ?? data.sessions[0])?.term ?? "A";
  if (openId && !byId(openId)) openId = null;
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

// Check before throwing away attendance that hasn't been saved. Returns false if they want to stay.
function leaveEdits() {
  if (unsaved() && !confirm("You have unsaved attendance. Leave without saving it?")) return false;
  edits = new Map();
  votes = {};
  return true;
}

window.addEventListener("beforeunload", (e) => {
  if (unsaved()) e.preventDefault();
});

tabsEl.addEventListener("click", (e) => {
  const next = e.target.closest("[data-tab]")?.dataset.tab;
  if (!next || (next === tab && !openId) || !leaveEdits()) return;
  tab = next;
  openId = null;
  showMessage("");
  render();
});

// Draw the tabs and whichever one is open.
function render() {
  if (admin) { renderSettings(); return; }
  const tabs = [["totals", "Totals"], ["events", isParty ? "Work Parties" : "Meetings"]];
  tabs.push(["excuse", "Excusal Form"]);
  if (data.can_edit) {
    const n = excusals.waiting.length;
    tabs.push(["approve", `Approve Excusals${n ? ` (${n})` : ""}`]);
  }
  tabsEl.innerHTML = tabs.map(([key, label]) => tabButton(key, label, key === tab)).join("")
    + (data.can_edit ? adminLink(isParty ? "/admin/work-party" : "/admin/attendance") : "");
  if (tab === "totals") renderTotals();
  else if (tab === "excuse") view.innerHTML = excusalFormHtml({ ...data, excusals, isParty, day });
  else if (tab === "approve") view.innerHTML = approvalsHtml({ ...data, excusals, isParty, day });
  else if (openId) renderEvent();
  else renderEvents();
}

const empty = () => `<p class="${CARD} text-zinc-400">No ${EVENTS} yet.${data.can_edit
  ? ` Add one under ${isParty ? "Work Parties" : "Meetings"}, or bring in the spreadsheet under Admin.` : ""}</p>`;

// Who is away on IQP in a term, since they aren't on its lists.
function awayHtml(key) {
  const names = data.brothers.filter((b) => b.iqp_term === key).map((b) => esc(b.last_name));
  return names.length ? `<p class="mb-4 text-sm text-zinc-400">Away on IQP in ${termLabel(key)}: ${names.join(", ")}.</p>` : "";
}

/* ---------- Totals ---------- */

// The Totals tab: everyone's points and attendance for one term.
function renderTotals() {
  if (!data.sessions.length) { view.innerHTML = empty(); return; }
  const events = data.sessions.filter((s) => s.term === term);
  // Meetings and ritual are separate columns on the Points page, so total them separately.
  const groups = [...new Set(events.map((s) => rule(s.type).category))].sort();
  const groupLabel = (g) => (isParty ? "Points" : g === "ritual" ? "Ritual points" : "Meeting points");
  const people = data.brothers.filter((b) => events.some((s) => s.marks[b.id]));
  const total = (b, group) => events
    .filter((s) => rule(s.type).category === group)
    .reduce((n, s) => n + (s.marks[b.id]?.points ?? 0), 0);
  // Why someone is in danger of a strike this term. Excused, IQP, optional events they skipped,
  // and absences that don't count yet are left out.
  const strikeReasons = (b) => {
    const counted = (ritual) => events
      .filter((s) => (rule(s.type).category === "ritual") === ritual)
      .filter((s) => {
        const m = s.marks[b.id];
        return m && !m.pending && (m.status === "P" || (m.status === "A" && !s.optional));
      });
    const isAbsent = (s) => s.marks[b.id].status === "A";
    const regular = counted(false);
    const there = regular.filter((s) => !isAbsent(s)).length;
    const rituals = counted(true).filter(isAbsent).length;
    return [
      there * 2 < regular.length && `Went to ${there} of ${regular.length}`,
      rituals && `Missed ${rituals === 1 ? "a ritual" : `${rituals} rituals`}`,
    ].filter(Boolean);
  };
  const nameCell = (b) => {
    const reasons = strikeReasons(b);
    if (!reasons.length) return esc(b.last_name);
    return `<span class="text-red-400 font-bold">${esc(b.last_name)}</span>
      <span class="block text-xs font-normal text-red-300">Danger of a strike</span>
      ${reasons.map((r) => `<span class="block text-xs font-normal text-zinc-400">${r}</span>`).join("")}`;
  };
  const mark = (m) => {
    if (!m) return "";
    if (m.pending) return `<span class="text-zinc-500" title="Not counted yet">-</span>`;
    const name = m.status === "I" ? "IQP" : m.status;
    return `<span class="${STATUS[m.status].text}" title="${STATUS[m.status].label}">${name}${m.points ? ` <span class="tabular-nums">${signed(m.points)}</span>` : ""}</span>`;
  };
  view.innerHTML = `
    <div class="flex flex-wrap items-end gap-x-6 gap-y-3 mb-4">
      <label class="text-sm text-zinc-400">Term<select data-term class="${INPUT} block mt-1">${options(data.terms, term)}</select></label>
      <p class="text-sm text-zinc-400 pb-2">P present, E excused,${oldIqp() ? " IQP away," : ""} A absent.
        <span class="text-red-400 font-semibold">Red name</span>: in danger of a strike this term for being under 50% attendance${isParty || !rule("R") ? "" : " or missing a ritual unexcused"}.</p>
    </div>
    ${awayHtml(term)}
    ${events.length ? `<div class="${WRAP} max-h-[75vh] overflow-y-auto"><table class="${TABLE}">
      <thead class="sticky top-0 z-20"><tr><th class="${TH} sticky left-0">Brother</th>
        ${groups.map((g) => `<th class="${TH} text-right">${groupLabel(g)}</th>`).join("")}
        ${events.map((s) => `<th class="${TH} text-center"><button type="button" data-open="${s.id}" class="hover:text-white underline decoration-zinc-600 underline-offset-4">${day(s.held_on)}</button>
          ${isParty ? "" : `<span class="block text-xs font-normal">${s.type === "HM" ? "Meeting" : esc(rule(s.type).label)}</span>`}</th>`).join("")}</tr></thead>
      <tbody>${people.map((b) => `<tr><td class="${TD} sticky left-0 bg-zinc-950 font-medium">${nameCell(b)}</td>
        ${groups.map((g) => {
          const points = total(b, g);
          return `<td class="${TD} text-right tabular-nums font-bold ${points < 0 ? "text-red-400" : ""}">${points}</td>`;
        }).join("")}
        ${events.map((s) => `<td class="${TD} text-center">${mark(s.marks[b.id])}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>
    <p class="text-sm text-zinc-500 mt-3">These points are part of everyone's total on the Points page. Excused${orIqp("and")} ${oldIqp() ? "don't" : "doesn't"} count for or against the 50%.</p>`
    : `<p class="${CARD} text-zinc-400">No ${EVENTS} in ${termLabel(term)}.</p>`}`;
}

/* ---------- List of events ---------- */

// How many people were marked each way at an event, counting changes that aren't saved yet.
function count(session) {
  const marks = data.brothers.map((b) => edits.get(b.id) ?? session.marks[b.id]).filter((m) => m?.status);
  const n = (status) => marks.filter((m) => m.status === status).length;
  return { marks, total: marks.length, P: n("P"), E: n("E"), I: n("I"), A: n("A") };
}
const percent = (part, whole) => (whole ? `${((part / whole) * 100).toFixed(0)}%` : "-");

// The list of every event, newest first.
function renderEvents() {
  view.innerHTML = `
    ${data.can_edit ? `<div class="mb-4">${button(`New ${EVENT}`, "edit-event", PRIMARY)}</div>` : ""}
    ${data.sessions.length ? `<div class="${WRAP}"><table class="${TABLE}">
      <thead><tr><th class="${TH}">Date</th>${isParty ? "" : `<th class="${TH}">Type</th>`}<th class="${TH}">Term</th>
        ${shownStatuses().map(([, label]) => `<th class="${TH} text-right">${label}</th>`).join("")}<th class="${TH} text-right">Attendance</th></tr></thead>
      <tbody>${[...data.sessions].reverse().map((s) => {
        const c = count(s);
        return `<tr><td class="${TD}"><button type="button" data-open="${s.id}" class="font-medium text-zinc-100 hover:text-red-400 underline decoration-zinc-600 underline-offset-4">${day(s.held_on)}</button>
            ${s.optional ? `<span class="text-zinc-400 ml-2">Optional</span>` : ""}${s.held_on > data.today ? `<span class="text-zinc-400 ml-2">Upcoming</span>` : ""}</td>
          ${isParty ? "" : `<td class="${TD}">${esc(rule(s.type).label)}</td>`}<td class="${TD}">${termLabel(s.term)}</td>
          ${shownStatuses().map(([key]) => `<td class="${TD} text-right tabular-nums">${c[key]}</td>`).join("")}
          <td class="${TD} text-right tabular-nums">${percent(c.P, c.total)}</td></tr>`;
      }).join("")}</tbody></table></div>` : empty()}`;
}

/* ---------- One event ---------- */

// What an event is worth, in words.
function pointsText(s) {
  const r = rule(s.type);
  return `Present ${signed(s.points_override ?? r.present)}, absent ${s.optional ? "0 (optional)" : signed(r.absent)}, excused${orIqp("and")} 0.`;
}

// The row of counts at the top of an event.
function statsHtml(s) {
  const c = count(s);
  const tile = (label, value) => `<div class="bg-zinc-900 border border-zinc-800 rounded-xl p-3">
    <p class="text-xs text-zinc-400">${label}</p><p class="text-xl font-bold tabular-nums">${value}</p></div>`;
  return `<div class="grid grid-cols-3 ${oldIqp() ? "sm:grid-cols-6" : "sm:grid-cols-5"} gap-2">
    ${shownStatuses().map(([key, label]) => tile(label, c[key])).join("")}
    ${tile("Attendance", percent(c.P, c.total))}${tile("Minus excused", percent(c.P, c.total - c.E - c.I))}</div>`;
}

// The vote counter for an event: whether enough people are there, and if the vote passes.
function votingHtml(s) {
  const c = count(s);
  const barred = c.marks.filter((m) => m.no_vote);
  const voters = c.P - barred.filter((m) => m.status === "P").length;
  // Same rule as the sheet: two thirds of the people who can vote and aren't on IQP.
  const needed = Math.floor((2 / 3) * (c.total - c.I - barred.filter((m) => m.status !== "I").length)) - voters;
  const vote = (key) => votes[key] ?? s[key];
  const cast = vote("votes_for") + vote("votes_against") + vote("votes_abstain");
  const result = (share) => (!cast ? "-" : vote("votes_for") / cast >= share ? "Pass" : "Fail");
  return `<p>Present and able to vote: <b class="text-zinc-100">${voters}</b>.
      ${needed > 0 ? `<b class="text-amber-300">${needed} more</b> needed to hold a vote.` : `<b class="text-emerald-400">Enough people to hold a vote.</b>`}</p>
    <p>Total votes: <b class="text-zinc-100">${cast}</b>. 50/50 vote: <b class="text-zinc-100">${result(1 / 2)}</b>. 2/3 vote: <b class="text-zinc-100">${result(2 / 3)}</b>.</p>`;
}

// One person on an event's list. Only people who can edit get the buttons.
function rosterRow(s, b) {
  const m = edits.get(b.id) ?? s.marks[b.id];
  if (!m?.status) return "";
  const name = `<span class="font-medium text-zinc-100">${esc(b.last_name)}</span> <span class="text-zinc-400">${esc(b.first_name)}</span>${b.new_member ? ` <span class="text-xs text-zinc-400">(new member)</span>` : ""}`;
  if (!data.can_edit) {
    return `<li class="flex justify-between gap-3 py-2 border-t border-zinc-800"><span>${name}</span><span class="${STATUS[m.status].text}">${STATUS[m.status].label}</span></li>`;
  }
  return `<li data-person="${b.id}" class="flex flex-wrap items-center gap-x-4 gap-y-2 py-2 border-t border-zinc-800 ${edits.has(b.id) ? "bg-amber-950/40" : ""}">
    <span class="grow min-w-40">${name}</span>
    ${isParty ? "" : `<label class="text-xs text-zinc-400 flex items-center gap-1.5"><input type="checkbox" data-no-vote ${m.no_vote ? "checked" : ""} class="accent-red-600" />Can't vote</label>`}
    <span role="group" aria-label="${esc(b.last_name)}" class="flex rounded-lg border border-zinc-700 overflow-hidden">
      ${STATUSES.filter(([key]) => key !== "I" || s.marks[b.id]?.status === "I").map(([key, label, active]) => `<button type="button" data-status="${key}" aria-pressed="${m.status === key}"
        class="px-3 py-1.5 text-xs font-semibold ${m.status === key ? active : "bg-zinc-950 text-zinc-400 hover:text-white"}">${label}</button>`).join("")}</span>
    <button type="button" data-off-list aria-label="Take ${esc(b.last_name)} off this list" title="Take off this list" class="text-zinc-500 hover:text-red-400 px-1">&times;</button></li>`;
}

// An event's whole list, or just the names that match the search.
function rosterHtml(s) {
  const needle = search.trim().toLowerCase();
  return data.brothers
    .filter((b) => `${b.first_name} ${b.last_name}`.toLowerCase().includes(needle))
    .map((b) => rosterRow(s, b)).join("") || `<li class="py-3 text-zinc-400">No one matches.</li>`;
}

// The names of everyone excused and absent.
function namesHtml(s) {
  const list = (label, wanted) => {
    const names = data.brothers.filter((b) => wanted.includes((edits.get(b.id) ?? s.marks[b.id])?.status)).map((b) => esc(b.last_name));
    return `<div class="${CARD}"><h3 class="font-semibold mb-1">${label} (${names.length})</h3><p class="text-sm text-zinc-400">${names.join(", ") || "No one"}</p></div>`;
  };
  return list(`Excused${orIqp("or")}`, ["E", "I"]) + list("Absent", ["A"]);
}

// People who aren't on this event's list, to add them.
function addOptions(s) {
  const off = data.brothers.filter((b) => !(edits.get(b.id) ?? s.marks[b.id])?.status);
  return `<option value="">Add someone to this list...</option>${off.map((b) => `<option value="${b.id}">${esc(b.last_name)}</option>`).join("")}`;
}

// The page for one event.
function renderEvent() {
  const s = byId(openId);
  const edit = data.can_edit;
  view.innerHTML = `
    <div class="flex flex-wrap items-center gap-3 mb-4">
      ${button("Back", "back")}
      <div class="grow"><h2 class="text-xl font-bold text-zinc-100">${esc(rule(s.type).label)}, ${day(s.held_on, true)}</h2>
        <p class="text-sm text-zinc-400">${termLabel(s.term)}. ${pointsText(s)}${s.held_on >= data.today && !s.optional ? " Absences start counting the day after." : ""}</p></div>
      ${edit ? button("Edit details", "edit-event", PLAIN, `data-id="${s.id}"`) : ""}
    </div>
    ${awayHtml(s.term)}
    <div id="stats" class="mb-4">${statsHtml(s)}</div>
    ${isParty ? "" : `<section class="${CARD} mb-4 text-sm space-y-2"><h3 class="font-semibold text-base text-zinc-100">Voting</h3>
      <div id="voting" class="space-y-1">${votingHtml(s)}</div>
      ${edit ? `<div class="flex flex-wrap gap-3 pt-1">${[["votes_for", "For"], ["votes_against", "Against"], ["votes_abstain", "Abstained"]].map(([key, label]) =>
        `<label class="text-zinc-400">${label}<input data-vote="${key}" type="number" min="0" max="10000" value="${votes[key] ?? s[key]}" class="${INPUT} block mt-1 w-24" /></label>`).join("")}</div>` : ""}</section>`}
    <div class="flex flex-wrap gap-3 mb-2">
      <input data-search type="search" value="${esc(search)}" placeholder="Search names" aria-label="Search names" class="${INPUT}" />
      ${edit ? `${button("Mark all absent as present", "all-present")}<select data-add aria-label="Add someone to this list" class="${INPUT} text-sm">${addOptions(s)}</select>` : ""}
    </div>
    <ul id="roster" class="text-sm">${rosterHtml(s)}</ul>
    <div id="names" class="grid sm:grid-cols-2 gap-4 my-6">${namesHtml(s)}</div>
    ${edit ? `<div class="sticky bottom-0 bg-zinc-950 border-t border-zinc-800 py-3 flex flex-wrap items-center gap-3">
      ${button("Save attendance", "save-roll", PRIMARY)}${button("Undo changes", "undo-roll")}<span id="edit-count" role="status" class="text-sm text-zinc-400"></span></div>` : ""}`;
  updateEvent();
}

// Refresh the numbers without redrawing the list, so focus and scrolling stay put.
function updateEvent() {
  const s = byId(openId);
  document.getElementById("stats").innerHTML = statsHtml(s);
  document.getElementById("names").innerHTML = namesHtml(s);
  if (!isParty) document.getElementById("voting").innerHTML = votingHtml(s);
  if (!data.can_edit) return;
  view.querySelector("[data-add]").innerHTML = addOptions(s);
  const n = edits.size + (Object.keys(votes).length ? 1 : 0);
  document.getElementById("edit-count").textContent = n ? `${n} unsaved ${n === 1 ? "change" : "changes"}` : "No unsaved changes";
  view.querySelector('[data-action="save-roll"]').disabled = !n;
  view.querySelector('[data-action="undo-roll"]').disabled = !n;
}

// Remember a change to someone's mark. Changing it back to what's saved isn't a change.
function setMark(id, patch) {
  const saved = byId(openId).marks[id];
  const was = { status: saved?.status ?? null, no_vote: saved?.no_vote ?? false };
  const next = { ...was, ...edits.get(id), ...patch };
  const same = next.status === was.status && (next.status === null || next.no_vote === was.no_vote);
  if (same) edits.delete(id);
  else edits.set(id, next);
}

// Redraw one person's row, keeping the keyboard on the button they just used.
function redrawPerson(id, selector) {
  const row = view.querySelector(`[data-person="${id}"]`);
  row.outerHTML = rosterRow(byId(openId), data.brothers.find((b) => b.id === id));
  view.querySelector(`[data-person="${id}"] ${selector}`)?.focus();
  updateEvent();
}

// The box for adding an event or changing its details.
function openDetails(id) {
  const s = data.sessions.find((x) => x.id === id);
  const last = data.sessions.filter((x) => x.held_on <= data.today).at(-1);
  const e = s ?? {
    type: data.rules[0].type, held_on: data.today, term: last?.term ?? "A",
    optional: false, points_override: null, include_new_members: last?.include_new_members ?? false,
  };
  const check = (name, label) => `<label class="flex items-center gap-2 text-sm"><input name="${name}" type="checkbox" ${e[name] ? "checked" : ""} class="accent-red-600" />${label}</label>`;
  dialog.innerHTML = `
    <form data-form="event" data-id="${s?.id ?? ""}" class="space-y-4">
      <h2 class="text-xl font-bold">${s ? `Edit ${EVENT}` : `New ${EVENT}`}</h2>
      <div class="grid grid-cols-2 gap-3">
        ${field("Date", "held_on", e.held_on, 'type="date" required')}
        ${choice("Term", "term", data.terms, e.term)}
        ${isParty ? "" : choice("Type", "type", data.rules.map((r) => ({ key: r.type, label: esc(r.label) })), e.type)}
        ${field("Points for being there", "points_override", e.points_override ?? "", 'type="number" step="1" min="-100000" max="100000" placeholder="Usual points"')}
      </div>
      ${check("include_new_members", "Include new members")}
      ${check("optional", "Optional (no points lost for missing it)")}
      <p class="text-xs text-zinc-400">${s ? "Turning off new members takes them off this list." : "Everyone starts as absent, then you mark who is there. Absences start counting the day after."}</p>
      ${dialogButtons(s && "delete-event", s?.id)}
    </form>`;
  dialog.showModal();
}

/* ---------- Points and import ---------- */

// The Admin page: what each kind of event is worth, and importing from the sheet.
function renderSettings() {
  const sheet = isParty
    ? "In the <b>Work Party Attendance and Jobs</b> sheet, open the <b>Calculations</b> tab"
    : "In the <b>Attendance</b> sheet, open the <b>Point Count</b> tab";
  view.innerHTML = `
    <form data-form="rules" class="${CARD} space-y-4 mb-6">
      <h2 class="text-lg font-bold">Points</h2>
      <p class="text-sm text-zinc-400">Changing these updates every ${EVENT} this year, including past ones.</p>
      ${data.rules.map((r) => `<fieldset data-rule="${r.type}" class="grid grid-cols-2 gap-3 max-w-md"><legend class="font-medium mb-1">${esc(r.label)}</legend>
        ${field("Present", "present", r.present, 'type="number" step="1" required')}${field("Absent", "absent", r.absent, 'type="number" step="1" required')}</fieldset>`).join("")}
      <button class="${PRIMARY}">Save points</button>
    </form>
    <form data-form="import" class="${CARD} space-y-4">
      <h2 class="text-lg font-bold">Import from the spreadsheet</h2>
      <p class="text-sm text-zinc-400">${sheet}, click the empty square above row 1 and left of column A to select everything, press Ctrl+C, and paste below. Checking doesn't change anything.</p>
      <label class="block text-sm text-zinc-400">${isParty ? "Calculations" : "Point Count"} tab<textarea name="text" required rows="5" wrap="off" class="${INPUT} block mt-1 w-full font-mono text-xs"></textarea></label>
      <button class="${PRIMARY}">Check the paste</button>
      <div id="import-result" role="status"></div>
    </form>`;
}

// Show what an import would do. Nothing is saved until they confirm it.
async function checkImport(form) {
  const out = document.getElementById("import-result");
  const body = { text: form.text.value };
  pendingImport = null;
  out.innerHTML = `<p class="text-sm text-zinc-400">Checking...</p>`;
  try {
    const r = await request("POST", `/${kind}/import`, body);
    pendingImport = body;
    out.innerHTML = `
      <div class="border-t border-zinc-800 pt-4 space-y-3 text-sm">
        <p>Found <b>${r.events}</b> ${EVENTS} and <b>${r.people}</b> people.</p>
        ${r.mismatches.length ? `<div class="text-amber-300"><p>${r.mismatches.length} totals don't match the sheet:</p><ul class="list-disc ml-5">${r.mismatches.slice(0, 20).map((m) => `<li>${esc(m.name)}, ${esc(m.what)}: sheet ${m.sheet}, website ${m.site}</li>`).join("")}</ul></div>`
          : `<p class="text-emerald-300">Every total matches the sheet.</p>`}
        ${r.missing.length ? `<p class="text-amber-300">Skipped because they aren't on the website: ${r.missing.map(esc).join(", ")}. Make the spelling match, or add them on the Points page, then check the paste again.</p>` : ""}
        ${r.new_members.length ? `<p>These ${r.new_members.length} weren't on every list, so they'll be marked as new members: ${r.new_members.map(esc).join(", ")}.</p>` : ""}
        <p>${r.changed ? `Importing changes the points of <b>${r.changed}</b> people on the Points page.` : "No one's points will change."}
          It replaces attendance for the dates in the sheet, along with any points typed in for ${isParty ? "work parties" : "meetings and ritual"} in those terms. Other dates stay as they are.</p>
        <p class="text-zinc-400">This tab of the sheet doesn't say who was on IQP and who was excused, so both come in as Excused. Points are the same.</p>
        ${button(`Import ${r.events} ${EVENTS}`, "run-import", PRIMARY)}
      </div>`;
  } catch (error) {
    out.innerHTML = `<p class="text-sm text-red-400">${esc(error.message)}</p>`;
  }
}

/* ---------- Excusals ---------- */

// Layout.astro listens for this to update the pop-up.
const excusalsChanged = () => window.dispatchEvent(new Event("excusals-changed"));

// Approve or deny an excusal.
async function decide(id, status) {
  await change(() => send("PUT", `/api/excusals/${id}/decision`, { status }),
    status === "approved" ? "Excusal approved." : "Excusal denied.");
  excusalsChanged();
}

// The pop-up's Review link, when it points at the page that's already open.
document.addEventListener("click", async (e) => {
  if (admin || !e.target.closest(`[data-review="${kind}"]`) || !data?.can_edit) return;
  e.preventDefault();
  if (!leaveEdits()) return;
  openId = null;
  tab = "approve";
  await change(() => {}, "");
  window.scrollTo(0, 0);
});

/* ---------- Events ---------- */

const ACTIONS = {
  "approve-excusal": (id) => decide(id, "approved"),
  "deny-excusal": (id) => decide(id, "denied"),
  "delete-excusal": async (id) => {
    const e = [...excusals.mine, ...(excusals.waiting ?? []), ...(excusals.decided ?? [])].find((x) => x.id === id);
    const effect = e.status !== "approved" ? "" : e.on_site
      ? " It was approved, so they'll go from excused back to absent." : " It was approved, so they won't be excused anymore.";
    if (!confirm(`Delete the excusal for ${`${e.first_name} ${e.last_name}`.trim()} on ${day(e.held_on)}?${effect} This can't be undone.`)) return;
    await change(() => send("DELETE", `/api/excusals/${id}`), "Excusal deleted.");
    excusalsChanged();
  },
  "close-dialog": () => dialog.close(),
  "edit-event": (id) => {
    if (unsaved()) return showMessage("Save or undo your attendance changes first.", true);
    openDetails(id);
  },
  back: () => {
    if (!leaveEdits()) return;
    openId = null;
    showMessage("");
    render();
  },
  "all-present": () => {
    const s = byId(openId);
    for (const b of data.brothers) {
      if ((edits.get(b.id) ?? s.marks[b.id])?.status === "A") setMark(b.id, { status: "P" });
    }
    document.getElementById("roster").innerHTML = rosterHtml(s);
  },
  "undo-roll": () => {
    edits = new Map();
    votes = {};
    renderEvent();
  },
  "save-roll": () => {
    const marks = [...edits].map(([brother_id, m]) => ({ brother_id, ...m }));
    return change(async () => {
      await request("PUT", `/sessions/${openId}/roll`, { marks, ...votes });
      edits = new Map();
      votes = {};
    }, "Attendance saved. Points are updated.");
  },
  "delete-event": (id) => {
    if (!confirm(`Remove the ${EVENT} on ${day(byId(id).held_on)} and its attendance? Its points go away too. This can't be undone.`)) return;
    dialog.close();
    return change(() => request("DELETE", `/sessions/${id}`), `Removed the ${EVENT}.`);
  },
  "run-import": () => pendingImport && change(async () => {
    await request("POST", `/${kind}/import`, { ...pendingImport, replace: true });
    pendingImport = null;
    term = null;
  }, "Import finished. Points are updated."),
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
    if (document.getElementById("roster")) updateEvent();
  }
}
view.addEventListener("click", runAction);
dialog.addEventListener("click", runAction);

view.addEventListener("click", (e) => {
  const open = e.target.closest("[data-open]");
  const status = e.target.closest("[data-status]");
  const off = e.target.closest("[data-off-list]");
  if (open) {
    openId = Number(open.dataset.open);
    tab = "events";
    search = "";
    showMessage("");
    render();
    window.scrollTo(0, 0);
  } else if (status || off) {
    const id = Number(e.target.closest("[data-person]").dataset.person);
    setMark(id, { status: status ? status.dataset.status : null });
    redrawPerson(id, status ? `[data-status="${status.dataset.status}"]` : "button");
  }
});

view.addEventListener("input", (e) => {
  if (e.target.matches("[data-search]")) {
    search = e.target.value;
    document.getElementById("roster").innerHTML = rosterHtml(byId(openId));
  } else if (e.target.matches("[data-vote]")) {
    const key = e.target.dataset.vote;
    const value = Math.min(10000, Math.max(0, Math.round(Number(e.target.value) || 0)));
    if (value === byId(openId)[key]) delete votes[key];
    else votes[key] = value;
    updateEvent();
  } else if (e.target.closest('[data-form="import"]') && pendingImport) {
    pendingImport = null;
    document.getElementById("import-result").innerHTML = `<p class="text-sm text-zinc-400">The paste changed. Check it again before importing.</p>`;
  }
});

view.addEventListener("change", (e) => {
  if (e.target.matches("[data-term]")) {
    term = e.target.value;
    renderTotals();
  } else if (e.target.matches("[data-no-vote]")) {
    const id = Number(e.target.closest("[data-person]").dataset.person);
    setMark(id, { no_vote: e.target.checked });
    redrawPerson(id, "[data-no-vote]");
  } else if (e.target.matches("[data-add]") && e.target.value) {
    setMark(Number(e.target.value), { status: "P" });
    document.getElementById("roster").innerHTML = rosterHtml(byId(openId));
    updateEvent();
  }
});

const FORMS = {
  async excusal(form) {
    const get = (name) => form.elements.namedItem(name)?.value;
    await change(() => send("POST", "/api/excusals", {
      brother_id: Number(get("brother_id")), type: isParty ? "WP" : get("type"),
      held_on: get("held_on"), reason: get("reason"),
    }), "Excusal sent. An admin will look at it.");
    excusalsChanged();
  },
  async event(form) {
    const get = (name) => form.elements.namedItem(name);
    const body = {
      type: get("type")?.value ?? data.rules[0].type,
      held_on: get("held_on").value,
      term: get("term").value,
      points_override: get("points_override").value === "" ? null : Number(get("points_override").value),
      include_new_members: get("include_new_members").checked,
      optional: get("optional").checked,
    };
    const id = form.dataset.id;
    try {
      const saved = await request(id ? "PUT" : "POST", id ? `/sessions/${id}` : "/sessions", body);
      dialog.close();
      await change(async () => {
        await refresh();
        openId = saved.id;
        tab = "events";
      }, id ? "Saved." : "Added. Now mark who is here.");
    } catch (error) {
      dialogError(form, error.message);
    }
  },
  rules: (form) => change(() => request("PUT", "/rules", {
    rules: [...form.querySelectorAll("[data-rule]")].map((set) => ({
      type: set.dataset.rule,
      present: Number(set.querySelector('[name="present"]').value),
      absent: Number(set.querySelector('[name="absent"]').value),
    })),
  }), "Points saved."),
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

refresh().then(() => {
  // The pop-up links here with #approve.
  if (!admin && location.hash === "#approve" && data.can_edit) tab = "approve";
  if (location.hash) history.replaceState(null, "", location.pathname);
  render();
}).catch((error) => {
  view.innerHTML = "";
  showMessage(error.message, true);
});
