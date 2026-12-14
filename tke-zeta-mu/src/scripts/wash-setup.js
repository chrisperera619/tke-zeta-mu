// The Points tab on the Wash/Wait On page, and its setup, the bigs and the accounts under Admin.
import { LINK, dialogForm, plural, readNames, values, view } from "./page.js";
import { CARD, INPUT, PLAIN, PRIMARY, TABLE, TD, TH, WRAP, button, choice, esc, field, options, showMessage } from "./ui.js";
import { WEEKDAYS, change, everyone, here, isAway, isOff, nameOf, people, person, send, shortDay, state } from "./wash-data.js";

/* ---------- Points ---------- */

// The Points tab: how many jobs everyone had, how they went, and points added by hand.
export function pointsHtml() {
  const { brothers, adjustments, meal_plan, can_edit, calendar, terms } = state.data;
  const jobs = everyone();
  const rows = brothers.map((b) => {
    const mine = jobs.filter((s) => s.brother_id === b.id);
    const sum = (status) => mine.filter((s) => s.status === status).reduce((total, s) => total + s.points, 0);
    const row = { id: b.id, assigned: mine.length, done: sum("done"), solo: sum("solo"), missed: sum("missed"),
      excused: mine.filter((s) => s.status === "excused" || isOff(s.day)).length, manual: adjustments[b.id] ?? 0 };
    return { ...row, total: row.done + row.solo + row.missed + row.manual };
  }).filter((r) => r.assigned || r.manual || (meal_plan.includes(r.id) && !isAway(r.id)));
  const number = (n, color) => `<td class="${TD} tabular-nums ${n ? color : "text-zinc-500"}">${n}</td>`;
  return `<p class="mb-4 text-sm text-zinc-400">These go into Wash/Waiton for ${terms.find((t) => t.key === calendar.term).label} on the Points page by themselves. Done is worth ${calendar.points_done}, solo is ${calendar.points_solo} and missed is ${calendar.points_missed}.</p>
    <div class="${WRAP}"><table class="${TABLE}"><thead><tr>${["Name", "Total", "Spots", "Done", "Solo", "Missed", "Excused", "Manual"].map((h) => `<th class="${TH}">${h}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr><td class="${TD} font-medium">${nameOf(r.id)}</td><td class="${TD} font-bold tabular-nums ${r.total < 0 ? "text-red-400" : "text-zinc-100"}">${r.total}</td>
      ${number(r.assigned, "")}${number(r.done, "text-green-400")}${number(r.solo, "text-blue-400")}${number(r.missed, "text-red-400")}${number(r.excused, "text-purple-300")}
      ${can_edit && !calendar.closed ? `<td class="${TD}"><input type="number" step="1" data-change="manual" data-person="${r.id}" value="${r.manual || ""}" placeholder="0" aria-label="Manual points for ${nameOf(r.id)}" class="${INPUT} w-20 py-1!" /></td>` : number(r.manual, "")}</tr>`).join("")
      || `<tr><td colspan="8" class="${TD} text-zinc-400">Nobody has signed up yet.</td></tr>`}</tbody></table></div>
    ${can_edit ? '<p class="mt-3 text-sm text-zinc-400">Manual adds extra points on top. Use a minus to take points away.</p>' : ""}`;
}

/* ---------- Setup ---------- */

// Who is on the meal plan.
function mealPlanHtml() {
  const { brothers, calendar, meal_plan } = state.data;
  const group = brothers.filter((b) => !b.new_member && !isAway(b.id));
  const away = brothers.filter((b) => isAway(b.id)).map((b) => esc(b.last_name));
  const on = group.filter((b) => meal_plan.includes(b.id)).length;
  return `<form data-form="meal-plan" class="${CARD} mb-6">
    <h2 class="mb-1 text-lg font-bold">Meal plan (<span id="plan-count">${on}</span>)</h2>
    <p class="mb-3 text-sm text-zinc-400">Everyone ticked has to sign up for ${calendar.per_week} a week. New members aren't listed, because they go with their big. Press Save when you're done.</p>
    ${away.length ? `<p class="mb-3 text-sm text-amber-300">Away on IQP: ${away.join(", ")}.</p>` : ""}
    <div class="mb-4 grid max-h-80 grid-cols-2 gap-1 overflow-y-auto text-sm sm:grid-cols-4">${people(group).map((b) => `<label class="flex items-center gap-2"><input type="checkbox" name="who" value="${b.key}" data-change="plan-count" ${meal_plan.includes(b.key) ? "checked" : ""} class="accent-red-600" />${b.label}</label>`).join("")}</div>
    <details class="mb-4 text-sm"><summary class="cursor-pointer font-semibold">Paste a list of names instead</summary>
      <textarea id="plan-names" rows="4" aria-label="Last names, one per line" placeholder="Copy the Meal Plan Bros column from the sheet and paste it here" class="${INPUT} my-2 block w-full"></textarea>
      ${button("Tick these names", "tick-names")}<p id="plan-missing" role="status" class="mt-2 text-amber-300"></p></details>
    <button class="${PRIMARY}">Save meal plan</button></form>`;
}

// Each new member's big.
function bigsHtml() {
  const { brothers } = state.data;
  const list = people(brothers.filter((b) => !b.new_member)).map((b) => (isAway(b.key) ? { ...b, label: `${b.label} (away on IQP)` } : b));
  const news = people(brothers.filter((b) => b.new_member));
  return `<section class="${CARD} mb-6 text-sm"><h2 class="mb-1 text-lg font-bold">New members and their bigs (${news.length})</h2>
    <p class="mb-3 text-zinc-400">New members go along on their big's Wash/Wait On and House Jobs. They don't sign up. They get points once you approve them, and don't lose any if they don't go. ${news.length ? "" : "To add some, press Edit next to them under Points, Manage Brothers, and tick New member."}</p>
    ${news.length ? `<ul class="mb-4 grid gap-2 sm:grid-cols-2">${news.map((b) => `<li class="flex items-center gap-2"><span class="w-32 truncate">${b.label}</span>
      <select data-change="big" data-person="${b.key}" aria-label="Big for ${b.label}" class="${INPUT} min-w-0 grow py-1!">${options([{ key: "", label: "No big set" }, ...list], person(b.key).big_id ?? "")}</select></li>`).join("")}</ul>
    <details><summary class="cursor-pointer font-semibold">Paste them from the sheet instead</summary>
      <textarea id="big-names" rows="4" aria-label="New member and big on each line" placeholder="Copy the New Members and Bigs columns together and paste them here" class="${INPUT} my-2 block w-full"></textarea>
      ${button("Save these pairs", "paste-bigs")}<p id="big-missing" role="status" class="mt-2 text-amber-300"></p></details>` : ""}</section>`;
}

// Who each account is on the brother list.
function accountsHtml() {
  const { accounts, brothers } = state.data;
  const list = people(brothers);
  return `<section class="${CARD}"><h2 class="text-lg font-bold">Who each account is (${accounts.filter((a) => !a.brother_id).length} not set)</h2>
    <p class="my-3 text-sm text-zinc-400">This is how the site knows whose spot it is when someone signs up. It matches people by full name, or they pick their own name the first time. Fix it here if someone picked wrong.</p>
    <ul class="space-y-2 text-sm">${accounts.map((a) => `<li class="flex flex-wrap items-center gap-2"><span class="w-48 truncate">${esc(a.name)}</span>
      <select data-change="account" data-account="${a.id}" aria-label="Who ${esc(a.name)} is" class="${INPUT} py-1!">${options([{ key: "", label: "Not set" }, ...list], a.brother_id ?? "")}</select></li>`).join("")}</ul></section>`;
}

// Everything admins set up for Wash/Wait On, starting with its term.
export function setupHtml() {
  const { calendar: c, terms } = state.data;
  if (!c) return `<section class="${CARD}"><h2 class="mb-2 text-lg font-bold">Start your first term</h2><p class="mb-4 text-sm text-zinc-400">Pick the dates and which days have meals. Then add the people on the meal plan.</p>${button("New term", "new-calendar", PRIMARY)}</section>`;
  const days = (list) => list.map((d) => WEEKDAYS[d].slice(0, 3)).join(", ") || "none";
  return `<section class="${CARD} mb-6 text-sm"><h2 class="mb-2 text-lg font-bold">${esc(c.name)}${c.closed ? " (closed)" : ""}</h2>
      <p>${shortDay(c.starts_on)} to ${shortDay(c.ends_on)}. Points go to ${terms.find((t) => t.key === c.term).label}.</p>
      <p>Lunch: ${days(c.lunch_days)}. Dinner: ${days(c.dinner_days)}. ${plural(c.people_per_job, "person", "people")} on each job.</p>
      <p>Done ${c.points_done}, solo ${c.points_solo}, missed ${c.points_missed}.</p>
      <div class="mt-4 flex flex-wrap items-center gap-2">${c.closed ? "" : button("Change", "edit-calendar", PLAIN)}${button(c.closed ? "Reopen term" : "Close term", "close-calendar", PLAIN)}${button("New term", "new-calendar", PRIMARY)}
        <span class="ml-auto">${button("Delete term", "delete-calendar", LINK)}</span></div></section>
    ${c.closed ? "" : mealPlanHtml()}`;
}

export const peopleHtml = () => bigsHtml() + accountsHtml();

// The box for starting or changing a term.
function calendarDialog(c) {
  const { terms, typed_terms: typed } = state.data;
  const numbers = (label, name, value, extra) => field(label, name, value, `type="number" step="1" required ${extra}`);
  const weekdays = (label, name, on) => `<fieldset><legend class="mb-1 text-sm text-zinc-400">${label}</legend><div class="flex flex-wrap gap-3 text-sm">${WEEKDAYS.map((d, i) =>
    `<label class="flex items-center gap-1.5"><input type="checkbox" name="${name}" value="${i}" ${on.includes(i) ? "checked" : ""} class="accent-red-600" />${d.slice(0, 3)}</label>`).join("")}</div></fieldset>`;
  const v = c ?? { name: "", term: "", starts_on: "", ends_on: "", lunch_days: [1, 2, 3, 4, 5], dinner_days: [0, 1, 2, 3, 4],
    people_per_job: 2, per_week: 1, points_done: 3, points_solo: 6, points_missed: -6 };
  dialogForm("calendar", c ? "Change this term" : "New term", `
    ${field("Name", "name", v.name, 'required maxlength="60" placeholder="C Term"')}
    <div class="grid grid-cols-2 gap-3">${field("First day", "starts_on", v.starts_on, 'type="date" required')}${field("Last day", "ends_on", v.ends_on, 'type="date" required')}
    </div>${choice("Points go to", "term", terms, v.term)}
    ${typed.length ? `<p class="text-xs text-amber-300">${terms.filter((t) => typed.includes(t.key)).map((t) => t.label).join(" and ")} already ${typed.length === 1 ? "has" : "have"} Wash/Waiton points typed in. Points from this calendar are added on top of those.</p>` : ""}
    ${weekdays("Days with lunch", "lunch_days", v.lunch_days)}${weekdays("Days with dinner", "dinner_days", v.dinner_days)}
    <div class="grid grid-cols-2 gap-3">${numbers("People on each job", "people_per_job", v.people_per_job, 'min="1" max="10"')}${numbers("Needed each week", "per_week", v.per_week, 'min="0" max="14"')}</div>
    <div class="grid grid-cols-3 gap-3">${numbers("Done", "points_done", v.points_done, 'min="0"')}${numbers("Solo", "points_solo", v.points_solo, 'min="0"')}${numbers("Missed", "points_missed", v.points_missed, 'max="0"')}</div>`, { id: c?.id ?? "" });
}

const plain = (name) => name.replace(/’/g, "'").trim().toLowerCase();
const countTicks = () => { document.getElementById("plan-count").textContent = view.querySelectorAll("[name=who]:checked").length; };

const byName = (name) => state.data.brothers.find((b) => plain(b.last_name) === plain(name));

export const setupActions = {
  async "paste-bigs"() {
    const pairs = [], missing = [];
    for (const line of document.getElementById("big-names").value.split(/\r?\n/)) {
      const [little, big] = line.split("\t").map((name) => name.trim());
      if (!little || !big || plain(little) === "new members") continue;
      const [a, b] = [byName(little), byName(big)];
      if (a?.new_member && b && !b.new_member) pairs.push({ brother_id: a.id, big_id: b.id });
      else missing.push(`${little} and ${big}`);
    }
    if (!pairs.length) throw new Error("No pairs found. Copy both columns together, so each line has a new member and their big, spelled like on the Points page.");
    await change(() => send("PUT", "/bigs", { pairs }), `Saved ${plural(pairs.length, "pair")}.`);
    if (missing.length) document.getElementById("big-missing").textContent = `Skipped: ${missing.join(", ")}. Check the spelling, and that the new member is ticked as one under Manage Brothers.`;
    document.getElementById("big-missing").closest("details").open = missing.length > 0;
  },
  "new-calendar": () => calendarDialog(),
  "edit-calendar": () => calendarDialog(state.data.calendar),
  async "close-calendar"() {
    const { closed, name } = state.data.calendar;
    if (closed || confirm(`Close ${name}? Points stay as they are and nothing can be changed until you reopen it.`)) await change(() => send("PUT", here("/closed"), { closed: !closed }));
  },
  async "delete-calendar"() {
    if (!confirm(`Delete ${state.data.calendar.name}? This removes everyone's spots and the points they got from it. This can't be undone.`)) return;
    await send("DELETE", here());
    state.data.calendar = null;
    await change(async () => {}, "Deleted.");
  },
  "tick-names"() {
    const missing = [];
    for (const name of readNames(document.getElementById("plan-names").value)) {
      const found = byName(name);
      const box = found && view.querySelector(`[name=who][value="${found.id}"]`);
      if (box) box.checked = true;
      else if (!found || !isAway(found.id)) missing.push(name);
    }
    countTicks();
    document.getElementById("plan-missing").textContent = missing.length ? `Couldn't find: ${missing.join(", ")}. Check the spelling on the Points page.` : "All found. Press Save meal plan.";
  },
};

export const setupChanges = {
  async big(el) {
    const id = Number(el.dataset.person), big = el.value ? Number(el.value) : null;
    try {
      await send("PUT", "/bigs", { pairs: [{ brother_id: id, big_id: big }] });
    } catch (error) {
      el.value = person(id).big_id ?? "";
      throw error;
    }
    person(id).big_id = big;
    showMessage("Saved.");
  },
  "plan-count": countTicks,
  async manual(el) {
    const points = Number(el.value || 0);
    if (!Number.isInteger(points)) throw new Error("Use a whole number.");
    await change(() => send("PUT", here(`/adjustments/${el.dataset.person}`), { points }), `Saved manual points for ${person(Number(el.dataset.person)).last_name}.`);
  },
  async account(el) {
    const { account } = el.dataset;
    try {
      await send("PUT", `/accounts/${account}`, { brother_id: el.value ? Number(el.value) : null });
    } catch (error) {
      el.value = state.data.accounts.find((a) => a.id === Number(account)).brother_id ?? "";
      throw error;
    }
    state.data.accounts.find((a) => a.id === Number(account)).brother_id = el.value ? Number(el.value) : null;
    showMessage("Saved.");
  },
};

export const setupForms = {
  calendar(form) {
    const data = new FormData(form);
    const body = { ...values(form), lunch_days: data.getAll("lunch_days").map(Number), dinner_days: data.getAll("dinner_days").map(Number) };
    const { id } = form.dataset;
    return id ? change(() => send("PUT", `/calendars/${id}`, body))
      : send("POST", "/calendars", body).then((made) => { state.week = null; return change(async () => {}, "Term added. Next, check the meal plan below.", made.id); });
  },
  "meal-plan": (form) => change(() => send("PUT", here("/meal-plan"), { brother_ids: new FormData(form).getAll("who").map(Number) }), ({ saved }) => `Saved. ${plural(saved, "person is", "people are")} on the meal plan.`),
};
