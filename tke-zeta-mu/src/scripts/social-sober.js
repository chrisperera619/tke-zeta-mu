// The Sober Duty tab: a month calendar of who is sober. Everyone can see it, chairs can change it.
import { button, dialogError, esc, field, options, showMessage } from "./ui.js";
import { LINK, day, dialog, dialogForm, openDialog, plural, textArea, values } from "./page.js";
import { CARD, INPUT, PLAIN, PRIMARY, SMALL } from "./social-style.js";
import { send, render, state } from "./social.js";
import { EVENT, EVENT_LABEL, monthBar, monthGrid } from "./month.js";
import eboard from "../data/eboard.json";

const ROLES = [["officer", "Officers", "officers"], ["risk", "Risk managers", "risks"], ["brother", "Sober brothers", "brothers"]];
const COLORS = { Party: "border-l-red-500!", Social: "border-l-sky-400!", Semi: "border-l-purple-400!", "Bros Only": "border-l-emerald-500!", "Off Night": "border-l-zinc-400!" };
let month = ""; // "2026-12"
let roles = null; // the exec board and risk managers while they're being changed: { brother id: role }

// Get the sober dates again. Opens on this month.
export async function loadSober() {
  state.sober = await send("GET", "/sober");
  month ||= state.sober.today.slice(0, 7);
}

const person = (id) => state.sober.people.find((p) => p.id === id);
const nameOf = (id) => esc(person(id)?.last_name);
const night = (id) => state.sober.dates.find((d) => d.id === id);
const onIt = (d, role) => d.spots.filter((s) => s.role === role);
const openSpots = (d) => d.officers + d.risks + d.brothers - d.spots.length;
const title = (d) => `${esc(d.type)}${d.notes ? `: ${esc(d.notes)}` : ""}`;
const isPast = (d) => d.held_on < state.sober.today;

/** How many times someone has been on one kind of spot this school year. */
const duties = (id, role) => state.sober.dates.filter((d) => d.held_on >= state.sober.year_start
  && d.spots.some((s) => s.brother_id === id && s.role === role)).length;

/* ---------- The month ---------- */

// Who is on a date, and how many spots are open.
function namesHtml(d) {
  return ROLES.map(([role, label, count]) => {
    const on = onIt(d, role);
    const left = d[count] - on.length;
    if (!d[count]) return "";
    const names = on.map((s) => (s.brother_id === state.sober.me ? `<b class="text-white underline">${nameOf(s.brother_id)}</b>` : nameOf(s.brother_id)));
    if (left && !isPast(d)) names.push(`<span class="text-zinc-400">${left} open</span>`);
    return names.length ? `<span class="mt-1 block"><span class="${EVENT_LABEL}">${label}</span>${names.join(", ")}</span>` : "";
  }).join("");
}

const eventHtml = (d) => button(`<span class="block font-bold text-white">${title(d)}</span>${namesHtml(d)}`, "sober-night",
  `${EVENT} hover:bg-zinc-700 ${COLORS[d.type]} ${d.spots.some((s) => s.brother_id === state.sober.me) ? "ring-2 ring-white" : ""}`, `data-id="${d.id}"`);

// The calendar.
function monthHtml() {
  const { dates, today, can_edit } = state.sober;
  return monthGrid({ month, today, empty: "No dates this month.", phoneDays: [...new Set(dates.map((d) => d.held_on).filter((d) => d.startsWith(month)))],
    corner: (date) => (can_edit ? button("+", "sober-add", "rounded-md px-1.5 text-sm text-zinc-500 hover:bg-zinc-800 hover:text-white max-md:min-h-11 max-md:min-w-11 max-md:border max-md:border-zinc-700 max-md:text-lg max-md:text-zinc-300", `data-day="${date}" aria-label="Add a date on ${day(date)}"`) : ""),
    body: (date) => dates.filter((d) => d.held_on === date).map(eventHtml).join("") });
}

// The dates this person is sober, if there are any coming up.
function mineHtml() {
  const { dates, me, today } = state.sober;
  const next = dates.filter((d) => d.held_on >= today && d.spots.some((s) => s.brother_id === me));
  return me && next.length ? `<p class="${CARD} mb-6 p-4! text-center text-sm">You're sober on ${next.map((d) => `<b class="text-white">${day(d.held_on)}</b> (${title(d)})`).join(", ")}.</p>` : "";
}

/** Like the sheet's list, people who haven't been a sober brother yet. Officers and risk managers, current or past, and new members don't have to. */
// Brothers who haven't done one this school year.
function neededHtml() {
  const list = state.sober.people.filter((p) => !p.new_member && !p.role && !duties(p.id, "brother"));
  return `<details class="${CARD} mt-6 text-sm"><summary class="cursor-pointer font-semibold text-zinc-100">Still need to do a sober duty this year (${list.length})</summary>
    <p class="my-3 text-zinc-400">Current and past officers and risk managers, and new members, aren't listed.</p>
    <ul class="grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-6">${list.map((p) => `<li>${esc(p.last_name)}</li>`).join("")}</ul></details>`;
}

// The Sober Duty tab.
export function soberHtml() {
  const { can_edit, people, today } = state.sober;
  const ready = people.some((p) => ["prytanis", "exec"].includes(p.role)) && people.some((p) => p.role === "risk");
  return `${mineHtml()}
    ${can_edit && !ready ? `<div class="${CARD} mb-6 flex flex-wrap items-center gap-3 border-amber-500/50! text-sm"><p class="grow">Pick your exec board and risk managers first, so they can be put on dates at random.</p>${button("Set them up", "sober-people", PRIMARY)}</div>` : ""}
    <div class="mb-4 flex flex-wrap items-center gap-2">
      <div class="flex items-center gap-2 max-md:w-full">${monthBar({ month, today, action: "sober-month" })}</div>
      ${can_edit ? `<div class="flex flex-wrap gap-2 md:ml-auto">${button("+ Add date", "sober-add", PRIMARY)}${button("Exec & risks", "sober-people", PLAIN)}${button("Paste from sheet", "sober-paste", PLAIN)}</div>` : ""}</div>
    ${monthHtml()}${neededHtml()}`;
}

/* ---------- One night ---------- */

// The drop-down for one spot, with how many each person has done. People who usually do it come first.
function spotSelect(d, role, seat) {
  const on = onIt(d, role).find((s) => s.seat === seat);
  const taken = new Set(d.spots.filter((s) => s !== on).map((s) => s.brother_id));
  const free = state.sober.people.filter((p) => p.id === on?.brother_id || (!taken.has(p.id) && p.iqp_term !== d.term));
  const fits = { officer: (p) => ["prytanis", "exec"].includes(p.role), risk: (p) => p.role === "risk", brother: (p) => !p.role && !p.new_member }[role];
  const list = (people) => options(people.map((p) => ({ key: p.id, label: `${esc(p.last_name)} (${duties(p.id, role)})`, count: duties(p.id, role) })).sort((a, b) => a.count - b.count), on?.brother_id);
  return `<select data-change="sober-spot" data-id="${d.id}" data-role="${role}" data-seat="${seat}" data-was="${on?.brother_id ?? ""}" aria-label="${role} ${seat}" class="${INPUT} w-full ${on ? "" : "border-amber-500/60!"}">
    <option value="">Open</option><optgroup label="${{ officer: "Exec board", risk: "Risk managers", brother: "Brothers" }[role]}">${list(free.filter(fits))}</optgroup><optgroup label="Everyone else">${list(free.filter((p) => !fits(p)))}</optgroup></select>`;
}

// The box for one date: who is on it, and for chairs, changing that.
function nightDialog(id) {
  const d = night(id);
  const { can_edit } = state.sober;
  const pickButtons = { officer: () => button("Pick again at random", "sober-pick", SMALL, `data-id="${id}" data-role="officer" data-again="1"`),
    risk: () => "", brother: () => (d.brothers > onIt(d, "brother").length ? button("Fill open spots at random", "sober-pick", SMALL, `data-id="${id}" data-role="brother"`) : "") };
  openDialog(`<form data-form="sober-none" class="space-y-5"><div><h2 class="text-xl font-bold wrap-anywhere">${title(d)}</h2><p class="text-sm text-zinc-400">${day(d.held_on, true)}</p></div>
    ${can_edit ? ROLES.map(([role, label, count]) => `<section><div class="mb-2 flex items-center gap-2"><h3 class="grow text-sm font-semibold">${label} (${d[count]})</h3>
        ${d[count] ? pickButtons[role]() : ""}${button("−", "sober-count", SMALL, `data-id="${id}" data-count="${count}" data-step="-1" aria-label="One less: ${label}" ${d[count] ? "" : "disabled"}`)}${button("+", "sober-count", SMALL, `data-id="${id}" data-count="${count}" data-step="1" aria-label="One more: ${label}"`)}</div>
        <div class="grid grid-cols-2 gap-2">${Array.from({ length: d[count] }, (_, i) => spotSelect(d, role, i + 1)).join("")}</div></section>`).join("") + '<p class="text-xs text-zinc-400">Changes save right away. The number is how many times they\'ve done it this school year.</p>'
      : `<div class="text-sm">${namesHtml(d) || "Nobody is on this yet."}</div>`}
    <p data-dialog-error role="alert" class="hidden text-sm text-red-400"></p>
    <div class="flex items-center gap-2">${button(can_edit ? "Done" : "Close", "close-dialog", PRIMARY)}${can_edit ? `${button("Edit date", "sober-edit", PLAIN, `data-id="${id}"`)}<span class="ml-auto">${button("Delete", "sober-delete", LINK, `data-id="${id}"`)}</span>` : ""}</div></form>`);
}

// The box for adding or changing a date.
function dateDialog(d, held_on = "") {
  const v = d ?? { held_on, type: "Party", notes: "", ...countsFor("Party") };
  dialogForm("sober-date", d ? "Edit date" : "Add a date", `
    <div class="grid grid-cols-2 gap-3">${field("Date", "held_on", v.held_on, 'type="date" required')}
      <label class="block text-sm text-zinc-400">Type<select name="type" data-change="sober-type" class="${INPUT} mt-1 block w-full">${options(Object.keys(state.sober.types).map((t) => ({ key: t, label: t })), v.type)}</select></label></div>
    ${field("Name or notes (optional)", "notes", v.notes, 'maxlength="100" placeholder="White Lies"')}
    <div class="grid grid-cols-3 items-end gap-3">${ROLES.map(([, label, count]) => field(label, count, v[count], `type="number" min="0" max="${count === "brothers" ? 50 : 20}" required`)).join("")}</div>
    <p class="text-sm text-zinc-400">${d ? "If you lower a number, the last people are taken off. Changing it to a party picks the officers again." : "Officers and risk managers are picked at random when you save, unless the date has passed. Parties always get the Prytanis and other exec. You can change anyone after."}</p>`,
  { id: d?.id ?? "" });
}

const countsFor = (type) => Object.fromEntries(ROLES.map(([, , count], i) => [count, state.sober.types[type][i]]));

/** Save, then redraw the calendar and keep the night open. */
// Save something, then get the dates again. Stays on the date if its `id` is given.
async function save(task, id) {
  const result = await task();
  await loadSober();
  render();
  if (id && night(id)) nightDialog(id);
  else dialog.close();
  return result;
}

/* ---------- Exec board and risk managers ---------- */

const LISTS = [["prytanis", "Prytanis", "Always sober at parties."], ["exec", "Rest of the exec board", "Leave out the rush chair."],
  ["past_exec", "Past officers", "They don't have to be a sober brother."], ["risk", "Risk managers", ""],
  ["past_risk", "Past risk managers", "They don't have to be a sober brother."]];

/** The exec board from the home page, without rush chairs. */
// Match the exec board on the home page to the brother list. The rush chair isn't included.
function fromHomePage() {
  const found = {}, missing = [];
  for (const { role, name } of eboard.filter((o) => !/rush/i.test(o.role))) {
    const matches = state.sober.people.filter((p) => ` ${name}`.toLowerCase().endsWith(` ${p.last_name.replace(/ \(.*/, "").toLowerCase()}`));
    if (matches.length === 1) found[matches[0].id] = role === "Prytanis" ? "prytanis" : "exec";
    else missing.push(name);
  }
  return { found, missing };
}

// The box for who counts as exec board or a risk manager.
function peopleDialog(note = "") {
  const free = state.sober.people.filter((p) => !roles[p.id]);
  openDialog(`<form data-form="sober-people" class="space-y-5"><h2 class="text-xl font-bold">Exec board and risk managers</h2>${note ? `<p class="text-sm text-amber-300">${note}</p>` : ""}
    ${LISTS.map(([role, label, about]) => {
      const on = state.sober.people.filter((p) => roles[p.id] === role);
      return `<section><h3 class="text-sm font-semibold">${label}</h3><p class="mb-2 text-xs text-zinc-400">${about}</p><div class="flex flex-wrap gap-2">
        ${on.map((p) => button(`${esc(p.last_name)} ×`, "sober-drop", "rounded-full border border-zinc-700 bg-zinc-800 px-3 py-1 text-sm hover:border-red-500", `data-id="${p.id}" aria-label="Remove ${esc(p.last_name)}"`)).join("")}
        ${role === "prytanis" && on.length ? "" : `<select data-change="sober-role" data-role="${role}" aria-label="Add to ${label}" class="${INPUT} py-1!"><option value="">Add...</option>${options(free.map((p) => ({ key: p.id, label: esc(p.last_name) })))}</select>`}</div></section>`;
    }).join("")}
    <p data-dialog-error role="alert" class="hidden text-sm text-red-400"></p>
    <div class="flex gap-2"><button class="${PRIMARY}">Save</button>${button("Cancel", "close-dialog", PLAIN)}</div></form>`);
}

/* ---------- Buttons and forms ---------- */

export const soberActions = {
  "sober-month"(_, el) {
    month = el.dataset.month;
    render();
  },
  "sober-night": nightDialog,
  "sober-add": (_, el) => dateDialog(null, el.dataset.day),
  "sober-edit": (id) => dateDialog(night(id)),
  async "sober-delete"(id) {
    if (!confirm(`Delete ${night(id).type} on ${day(night(id).held_on)} and everyone on it? This can't be undone.`)) return;
    await save(() => send("DELETE", `/sober/dates/${id}`));
    showMessage("Deleted.");
  },
  async "sober-pick"(id, el) {
    const { role, again } = el.dataset;
    await save(() => send("POST", `/sober/dates/${id}/pick`, { role, again: Boolean(again) }), id);
    const d = night(id), [, label, count] = ROLES.find(([key]) => key === role);
    const left = d[count] - onIt(d, role).length;
    if (left) dialogError(dialog.querySelector("form"), `There weren't enough people free to fill ${label.toLowerCase()}, so ${plural(left, "spot is", "spots are")} open.`);
  },
  async "sober-count"(id, el) {
    const { spots, term, id: _, ...d } = night(id);
    const { count, step } = el.dataset;
    const role = ROLES.find(([, , key]) => key === count)[0];
    const last = spots.find((s) => s.role === role && s.seat === d[count]);
    if (Number(step) < 0 && last && !confirm(`Take ${person(last.brother_id).last_name} off?`)) return;
    await save(() => send("PUT", `/sober/dates/${id}`, { ...d, [count]: d[count] + Number(step) }), id);
  },
  "sober-people"() {
    roles = Object.fromEntries(state.sober.people.filter((p) => p.role).map((p) => [p.id, p.role]));
    if (Object.keys(roles).length) return peopleDialog();
    const { found, missing } = fromHomePage();
    roles = found;
    peopleDialog(`This is the exec board from the home page, so check it and add your risk managers.${missing.length ? ` Not found on the brother list: ${esc(missing.join(", "))}. Add them by hand.` : ""}`);
  },
  "sober-drop"(id) { delete roles[id]; peopleDialog(); },
  "sober-paste": () => dialogForm("sober-paste", "Paste from the sober sheet", `<p class="text-sm text-zinc-400">In the sheet, select the rows from the Date column to the last Sober Brothers column, copy them, and paste them here. Dates that are already on the calendar are skipped.</p>
    ${textArea("Rows", "text", "", 'required rows="8"')}`, { save: "Add them" }),
};

export const soberChanges = {
  "sober-type"(el) {
    for (const [count, n] of Object.entries(countsFor(el.value))) el.form.elements[count].value = n;
  },
  async "sober-spot"(el) {
    const { id, role, seat, was } = el.dataset;
    try {
      await save(() => send("PUT", `/sober/dates/${id}/spot`, { role, seat: Number(seat), brother_id: el.value ? Number(el.value) : null }), Number(id));
    } catch (error) {
      el.value = was;
      throw error;
    }
  },
  "sober-role"(el) { roles[el.value] = el.dataset.role; peopleDialog(); },
};

export const soberForms = {
  "sober-none": () => {},
  async "sober-date"(form) {
    const body = values(form);
    for (const [, , count] of ROLES) body[count] = Number(body[count]);
    const { id } = form.dataset;
    month = body.held_on.slice(0, 7);
    const saved = await send(id ? "PUT" : "POST", `/sober/dates${id ? `/${id}` : ""}`, body);
    await save(() => {}, saved.id);
  },
  async "sober-people"() {
    const list = (role) => Object.keys(roles).filter((id) => roles[id] === role).map(Number);
    await save(() => send("PUT", "/sober/people", { prytanis: list("prytanis")[0] ?? null, exec: list("exec"), risk: list("risk"), past_risk: list("past_risk"), past_exec: list("past_exec") }));
    showMessage("Saved. Dates that are already on the calendar stay the same.");
  },
  async "sober-paste"(form) {
    const { added, skipped, problems } = await save(() => send("POST", "/sober/paste", values(form)));
    showMessage(`Added ${plural(added, "date")}.${skipped ? ` Skipped ${skipped} already on the calendar.` : ""}${problems.length ? ` Check these: ${problems.join(". ")}.` : ""}`);
  },
};
