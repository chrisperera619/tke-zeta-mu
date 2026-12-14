// The Social page: parties, guest lists and the front door. What chairs set up is in social-setup.js.
import { button, choice, esc, field, request, showMessage, tabButton } from "./ui.js";
import { LINK, day, dialog, dialogForm, openDialog, photo, photoField, plural, readNames, readPhoto, runPage, tabsEl, textArea, time, values, view } from "./page.js";
import { CARD, EYEBROW, INPUT, PLAIN, PRIMARY, SIDES, SMALL, toggle } from "./social-style.js";
import { paymentActions, paymentChanges, paymentForms, paymentsHtml, searchPayments } from "./social-payments.js";
import { loadSober, soberActions, soberChanges, soberForms, soberHtml } from "./social-sober.js";
import { clockRange, setupActions, setupChanges, setupForms, setupTabs, unsavedShifts } from "./social-setup.js";

const API = "/api/social";
export const send = (method, path, body) => request(method, API + path, body);

export const state = { data: null, setup: null, payments: null, sober: null, tab: "parties", party: null, guests: [] };
let search = "";
let door = false;
let pasted = null; // names waiting for guy or girl: { names: [{name, gender, about...}], groupId }

const PARTY_TYPES = ["Party", "Social", "Other"];
const isFuture = (p) => !p.past;

// Get everything again, but only what the open tab needs.
export async function refresh() {
  state.data = await send("GET", "");
  if (state.data.is_staff && !["parties", "groups", "payments", "sober"].includes(state.tab)) state.setup = await send("GET", "/setup");
  if (state.tab === "payments") state.payments = await send("GET", "/payments");
  if (state.tab === "sober") await loadSober();
  if (state.party) await loadGuests();
}

// Get the open party's guest list again. Front door mode ends if the list was opened.
async function loadGuests() {
  const { party, guests } = await send("GET", `/parties/${state.party.id}`);
  Object.assign(state, { party, guests });
  if (party.is_open || !state.data.is_chair) door = false;
}

// Save something, then get everything again and redraw.
export async function change(task, success) {
  const result = await task();
  if (dialog.open) dialog.close();
  await refresh();
  render();
  showMessage(typeof success === "function" ? success(result) : success ?? "");
  return result;
}

/* ---------- Home ---------- */

const pill = (p, note = "") => `<p class="inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs ${p.is_open ? "border-emerald-500/40 bg-emerald-500/15" : "border-red-500/50 bg-red-500/15"}">
  <span class="font-bold uppercase tracking-wider ${p.is_open ? "text-emerald-400" : "text-red-400"}">${p.is_open ? "Open" : "Closed"}</span>${note}</p>`;
const subtitle = (p) => `${day(p.held_on, true)} <span class="mx-2 text-red-500">|</span> ${esc(p.type)}`;
const openSwitch = (p) => toggle(`Guest list ${p.is_open ? "open" : "closed"}`, p.is_open, `data-change="open-list" data-party="${p.id}"`);

/** One party: its photo with the name on top, then the guest counts and your jobs. */
// One event on the home tab. The next one coming up is bigger.
function partyCard(p, next = false) {
  const total = p.girls + p.guys;
  const { female, male } = SIDES;
  const badge = (text, style) => `<p class="mb-3 inline-block rounded border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.2em] ${style}">${text}</p>`;
  const yours = (side, names) => (names.length ? `<p class="text-xs font-medium ${side.text}">${side.title}</p><p class="mb-2 text-sm text-zinc-300 wrap-anywhere">${esc(names.join(", "))}</p>` : "");
  return `<li class="space-y-4">
    <div class="relative flex flex-col justify-end overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950 ${next ? "min-h-[220px] md:min-h-[280px]" : "min-h-[180px]"} ${p.past ? "opacity-90" : ""}">
      <img src="${p.photo_id ? `/api/photos/${esc(p.photo_id)}` : "/images/tke-logo.png"}" alt="" class="absolute inset-0 h-full w-full ${p.photo_id ? "object-cover" : "object-contain object-right p-6 opacity-60"}" />
      <div class="absolute inset-0 bg-gradient-to-r from-zinc-950 from-[18%] via-zinc-950/80 via-[42%] to-transparent to-[85%]"></div>
      <div class="relative max-w-3xl p-5 md:p-8">
        ${p.past ? badge("Past event", "border-zinc-600 bg-zinc-800/80 text-zinc-300") : p.now ? badge("Happening now", "border-red-500 bg-red-600/30 text-red-300") : next ? badge("Next event", "border-red-500/60 bg-red-500/10 text-red-400") : ""}
        <button type="button" data-action="open-party" data-id="${p.id}" class="block text-left text-3xl font-black uppercase tracking-wide text-white drop-shadow-lg hover:text-red-300 md:text-5xl wrap-anywhere">${esc(p.name)}</button>
        <p class="mb-4 mt-2 text-xs font-semibold uppercase tracking-[0.15em] text-zinc-200 md:text-sm">${subtitle(p)}</p>
        ${p.past ? "" : pill(p, `<span class="hidden text-zinc-300 sm:inline">${p.is_open ? "accepting guests on the list" : "not accepting new guests"}</span>`)}</div></div>
    <div class="grid gap-4 ${p.jobs.length ? "lg:grid-cols-2" : ""}">
      <div class="${CARD}"><div class="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div><p class="text-4xl font-black text-white md:text-5xl">${total}</p><p class="${EYEBROW} text-zinc-400">Total guests</p></div>
          ${button("View guest list →", "open-party", PLAIN, `data-id="${p.id}"`)}</div>
        <div class="mb-2 flex justify-between text-sm"><span class="${female.text}">${plural(p.girls, "girl")}</span><span class="${male.text}">${plural(p.guys, "guy")}</span></div>
        <div aria-hidden="true" class="flex h-3 overflow-hidden rounded-full bg-zinc-800">${total ? `<div class="bg-pink-500" style="width:${(p.girls / total) * 100}%"></div><div class="bg-blue-500" style="width:${(p.guys / total) * 100}%"></div>` : ""}</div>
        <div class="mt-2 flex justify-between text-xs text-zinc-400"><span>You added ${plural(p.my_girls.length, "girl")}</span><span>You added ${plural(p.my_guys.length, "guy")}</span></div>
        ${p.past && p.my_girls.length + p.my_guys.length ? `<div class="mt-4 border-t border-zinc-800 pt-4"><p class="${EYEBROW} mb-3 text-zinc-400">Guests you added</p>${yours(female, p.my_girls)}${yours(male, p.my_guys)}</div>` : ""}</div>
      ${p.jobs.length ? `<div class="${CARD}"><p class="${EYEBROW} mb-4 text-red-400">Your party jobs (${p.jobs.length})</p><ul class="space-y-3">${p.jobs.map((j) => `<li class="rounded-lg border border-zinc-700 bg-zinc-950/60 px-4 py-3">
        <p class="text-sm font-medium text-zinc-300">${j.start_time ? clockRange(j) : "All night"}</p><p class="font-bold uppercase tracking-wide text-white">${esc(j.title)}</p></li>`).join("")}</ul></div>` : ""}</div>
    ${state.data.is_chair || p.jobs_url ? `<div class="flex flex-wrap items-center justify-center gap-4 rounded-xl border border-zinc-800 bg-zinc-900/50 px-4 py-3">
      ${state.data.is_chair && !p.past ? openSwitch(p) : ""}
      ${/^https?:\/\//i.test(p.jobs_url) ? `<a href="${esc(p.jobs_url)}" target="_blank" rel="noopener noreferrer" class="${LINK}">Party jobs sheet</a>` : ""}
      ${state.data.is_chair ? `${button("Edit", "edit-party", SMALL, `data-id="${p.id}"`)}${button(p.archived ? "Unarchive" : "Archive", "toggle-archive", SMALL, `data-id="${p.id}"`)}` : ""}</div>` : ""}</li>`;
}

// The Events tab: what's next, what's later, and past ones.
function homeHtml() {
  const active = state.data.parties.filter((p) => !p.archived);
  const [next, ...later] = active.filter(isFuture);
  const section = (title, list) => (list.length
    ? `<section class="mt-12 border-t border-zinc-800 pt-10"><h2 class="mb-6 text-sm font-bold uppercase tracking-[0.25em] text-zinc-400">${title}</h2><ul class="space-y-12">${list.map((p) => partyCard(p)).join("")}</ul></section>` : "");
  return `${state.data.is_chair ? `<div class="mb-6 text-center">${button("+ Add event", "add-party", PRIMARY)}</div>` : ""}
    ${next ? `<ul>${partyCard(next, true)}</ul>` : `<p class="rounded-xl border border-zinc-800 bg-zinc-900/50 py-10 text-center text-lg text-zinc-400">No upcoming events.</p>`}
    ${section("Upcoming events", later)}${section("Past events", active.filter((p) => p.past).reverse())}
    ${section("Archived", state.data.parties.filter((p) => p.archived).reverse())}`;
}

const partyFields = (p = { type: "Party", max_males: 0, max_females: 5, max_guests: 5 }) => `
  ${field("Event name", "name", p.name, 'required maxlength="100"')}
  <div class="grid grid-cols-2 gap-3">${field("Date", "held_on", p.held_on, 'type="date" required')}
    ${choice("Type", "type", [...new Set([...PARTY_TYPES, p.type])].map((t) => ({ key: esc(t), label: esc(t) })), esc(p.type))}</div>
  <div class="grid grid-cols-3 gap-3">${field("Girls per brother", "max_females", p.max_females, 'type="number" min="0" max="1000" required')}
    ${field("Guys per brother", "max_males", p.max_males, 'type="number" min="0" max="1000" required')}
    ${field("Max per brother", "max_guests", p.max_guests, 'type="number" min="1" max="2000" required')}</div>
  <p class="text-sm text-zinc-400">Guests past a brother's limit go on the waitlist.</p>
  ${field("Party jobs link (optional)", "jobs_url", p.jobs_url, 'maxlength="500"')}
  ${photoField("to show behind it (optional)")}`;

// Save an event and its photo.
async function saveParty(form) {
  const image = await readPhoto(form);
  const { photo: _, ...body } = values(form);
  for (const key of ["max_males", "max_females", "max_guests"]) body[key] = Number(body[key]);
  const id = form.dataset.id;
  const saved = await send(id ? "PUT" : "POST", id ? `/parties/${id}` : "/parties", body);
  form.dataset.id = saved.id;
  if (image) await send("PUT", `/parties/${saved.id}/photo`, image);
}

/* ---------- Guest list ---------- */

const counts = (list) => [list.length, list.filter((g) => g.gender === "female").length, list.filter((g) => g.gender === "male").length];
const countCard = (title, numbers, note = "") => `<div class="${CARD} p-4! text-center"><p class="${EYEBROW} text-zinc-400">${title}</p><p class="mt-1 min-h-4 text-xs text-zinc-400">${note}</p>
  <div class="mt-3 grid grid-cols-3 gap-2">${[["total", "text-white"], ["girls", SIDES.female.text], ["guys", SIDES.male.text]].map(([label, color], i) =>
    `<p class="text-[10px] font-semibold uppercase tracking-wider text-zinc-400"><span class="block text-2xl font-black tabular-nums ${color}">${numbers[i]}</span>${label}</p>`).join("")}</div></div>`;

// The guy and girl counts above the guest list.
function totalsHtml() {
  const on = state.guests.filter((g) => !g.waitlisted);
  return [["Total on list", counts(on)], ["Your guests", counts(on.filter((g) => g.mine)), `${state.party.max_guests} max per brother`],
    ["Checked in", counts(on.filter((g) => g.checked_in))], ["If all approved", counts(state.guests), "List and waitlist together"]].map((c) => countCard(...c)).join("");
}

const flag = (text, style) => `<span class="inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${style}">${text}</span>`;

// One guest, with any warnings and what this person can do about them.
function guestHtml(g) {
  const { is_chair, is_staff, can_add } = state.data;
  return `<li class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border bg-zinc-950/60 px-4 py-3 ${g.freshman || g.blacklisted ? "border-red-500" : SIDES[g.gender].row}">
    ${g.blacklisted?.photo_id ? photo(g.blacklisted.photo_id, g.name, "w-12 h-12") : ""}
    <div class="grow min-w-0 text-sm"><p class="font-semibold text-base text-white wrap-anywhere">${esc(g.name)}</p>
      <p class="space-x-1">${g.blacklisted ? flag("Blacklisted", "bg-red-600 text-white") : ""}${g.freshman ? flag("Possible freshman", "bg-red-950 text-red-300") : ""}${g.duplicate ? flag("Duplicate", "bg-amber-950 text-amber-300") : ""}</p>
      ${g.blacklisted?.reason ? `<p class="text-red-300">${esc(g.blacklisted.reason)}</p>` : ""}
      ${g.about ? `<p class="text-zinc-300">${esc(g.about)}</p>` : ""}
      <p class="text-xs text-zinc-400">Added by <span class="${g.no_job ? "text-red-400 font-semibold" : ""}">${esc(g.added_by)}${g.no_job ? " (no party job)" : ""}</span>${g.history ? `. Came to ${g.history[0]} of ${g.history[1]} past parties` : ""}</p></div>
    <div class="flex gap-2 items-center">
      ${g.waitlisted && is_staff ? button("Approve", "approve-guest", SMALL, `data-id="${g.id}"`) : ""}
      ${g.checked_in ? (is_chair ? button(`In at ${time(g.checked_in)}`, "undo-check-in", "text-emerald-300 hover:text-emerald-200 text-xs font-semibold", `data-id="${g.id}" title="Undo check-in"`)
        : `<span class="text-emerald-300 text-xs font-semibold">In at ${time(g.checked_in)}</span>`)
        : door && !g.waitlisted ? button("Check in", "check-in", "bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 rounded-lg px-4 py-2.5 text-sm font-semibold text-white", `data-id="${g.id}"`) : ""}
      ${is_chair || (can_add && g.mine && !g.checked_in) ? button("Remove", "remove-guest", `${LINK} text-xs`, `data-id="${g.id}"`) : ""}</div></li>`;
}

// The guest list and the waitlist, split into girls and guys.
function listsHtml() {
  const words = search.trim().toLowerCase();
  const found = state.guests.filter((g) => !words || g.name.toLowerCase().includes(words) || g.added_by.toLowerCase().includes(words))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const column = (gender, waitlisted) => {
    const list = found.filter((g) => g.gender === gender && g.waitlisted === waitlisted);
    const side = SIDES[gender];
    return `<section class="rounded-xl border p-4 ${side.panel}"><h3 class="mb-4 text-center text-lg font-bold uppercase tracking-wide text-white"><span class="${side.text}">${side.title}</span>${waitlisted ? " waitlist" : ""}
        <span class="ml-1 text-sm font-normal text-zinc-400">(${list.length})</span></h3>
      ${list.length ? `<ul class="space-y-3">${list.map(guestHtml).join("")}</ul>` : `<p class="py-8 text-center text-sm text-zinc-400">${words ? "No one found." : waitlisted ? "No one on the waitlist." : "No one added yet."}</p>`}</section>`;
  };
  return column("male", false) + column("female", false) + column("male", true) + column("female", true);
}

// One party's page, or its front door screen.
function partyHtml() {
  const { party: p, data } = state;
  const adding = data.can_add && (p.is_open || data.is_chair);
  const add = (gender) => `<button name="gender" value="${gender}" class="${SIDES[gender].button} flex-1">${door ? "Add + check in" : "Add"} ${SIDES[gender].one}</button>`;
  return `${button("← All events", "close-party", `${LINK} mb-4`)}
    <div class="mb-8 text-center"><h2 class="text-3xl font-black uppercase tracking-wide text-white md:text-4xl wrap-anywhere">${esc(p.name)}</h2>
      <p class="mb-4 mt-2 text-sm font-semibold uppercase tracking-[0.15em] text-zinc-400">${subtitle(p)}</p>${pill(p)}</div>
    ${data.is_chair ? `<div class="${CARD} mb-6 flex flex-wrap items-center justify-center gap-6">${openSwitch(p)}${toggle("Front door mode", door, 'data-change="door"')}</div>` : ""}
    ${door ? `<div class="${CARD} mb-6 flex flex-wrap items-center justify-center gap-3"><p class="text-sm">Tap Check in as people arrive. Anyone you add is checked in too.</p>
      ${button("Vouch", "vouch", PLAIN)}${button(p.has_code ? "Change vouch code" : "Set vouch code", "set-code", PLAIN)}</div>` : ""}
    <div id="totals" class="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">${totalsHtml()}</div>
    <form data-form="add-guest" class="${CARD} mb-8"><div class="mx-auto max-w-md space-y-3 text-center">
      <label class="block text-sm font-bold uppercase tracking-[0.2em] text-red-400">${adding ? "Add guest" : "Search guests"}
        <input name="name" data-search value="${esc(search)}" placeholder="${adding ? "Enter guest name" : "Search guests"}" autocomplete="off" maxlength="100" class="${INPUT} mt-4 block w-full text-base font-normal tracking-normal" /></label>
      <div id="name-warning" aria-live="polite"></div>
      ${adding ? `<div class="flex gap-3">${add("male")}${add("female")}</div>${button("Paste a list", "paste-guests", `${PLAIN} w-full`)}`
        : `<p class="text-sm text-zinc-400">${data.can_add ? "The list is closed, so you can't add anyone." : data.view_only ? "You can look at the list." : "You can look at the list. You need social privileges to add guests, which you get once you've paid social in full."}</p>`}</div></form>
    <div id="lists" class="grid items-start gap-4 lg:grid-cols-2">${listsHtml()}</div>
    ${adding && data.groups.length ? `<section class="${CARD} mt-8 text-center"><h3 class="mb-4 text-sm font-bold uppercase tracking-[0.2em] text-red-400">Add one of your groups</h3><div class="flex flex-wrap justify-center gap-2">${data.groups.map((g) =>
      button(`${esc(g.name)} (${g.members.length})`, "add-group-guests", PLAIN, `data-id="${g.id}" ${g.members.length ? "" : "disabled"}`)).join("")}</div></section>` : ""}
    ${data.view_only ? "" : `<p class="mt-6 text-center"><a class="${LINK}" href="${API}/parties/${p.id}/export" download>Download guest list</a></p>`}`;
}

/** Redraw the guests without touching the box someone might be typing in. */
// Redraw only the lists and totals, so what's typed in the search stays.
function updateLists() {
  const lists = document.getElementById("lists");
  if (!lists) return;
  lists.innerHTML = listsHtml();
  document.getElementById("totals").innerHTML = totalsHtml();
}

// Do something to a guest, then redraw the lists.
async function afterGuests(task, message = "") {
  const result = await task();
  if (dialog.open) dialog.close();
  await loadGuests();
  updateLists();
  showMessage(message);
  return result;
}

// Add guests, and say what happened to each one.
async function addGuests(guests) {
  const { added, waitlisted, blocked, arrived } = await send("POST", `/parties/${state.party.id}/guests`, { guests, door });
  if (dialog.open) dialog.close();
  search = "";
  await loadGuests();
  render();
  showMessage([added.length && `Added ${added.join(", ")}.`, arrived.length && `Already on the list, so checked in: ${arrived.join(", ")}.`,
    waitlisted.length && `You're at your limit, so these went on the waitlist: ${waitlisted.join(", ")}.`,
    blocked.length && `BLACKLISTED, not added: ${blocked.join(", ")}.`].filter(Boolean).join(" "), blocked.length > 0);
  document.querySelector("[data-search]")?.focus({ preventScroll: true });
}

let lookupTimer;
// Warn about a name while it's being typed, after a short pause.
function warnAbout(name) {
  clearTimeout(lookupTimer);
  const box = document.getElementById("name-warning");
  box.innerHTML = "";
  if (name.trim().length < 3 || state.data.view_only) return;
  lookupTimer = setTimeout(async () => {
    const [about] = await send("POST", "/lookup", { names: [name] }).catch(() => [null]);
    if (!about || search !== name) return;
    const same = state.guests.some((g) => g.name.toLowerCase() === name.trim().toLowerCase());
    box.innerHTML = about.blacklisted
      ? `<div class="flex items-center gap-3 text-red-300">${about.blacklisted.photo_id ? photo(about.blacklisted.photo_id, name, "w-14 h-14") : ""}<p><strong>Blacklisted.</strong> ${esc(about.blacklisted.reason)}</p></div>`
      : `<p class="text-sm text-amber-300">${[about.freshman && "Possible freshman.", same && state.data.is_staff && "Already on the list."].filter(Boolean).join(" ")}</p>`;
  }, 300);
}

/* ---------- Pasting names and picking guy or girl ---------- */

// The box for pasting a list of names, for a party or a saved group.
function pasteDialog(groupId = null) {
  pasted = { names: [], groupId };
  dialogForm("read-names", "Paste names", `<p class="text-sm text-zinc-400">One name per line, or separated by commas. You'll pick guy or girl next.</p>
    ${textArea("Names", "names", "", 'required rows="8"')}`, { save: "Next" });
}

// The next step: guy or girl for each pasted name, guessed where it can be.
function genderDialog() {
  const left = pasted.names.filter((n) => !n.gender).length;
  openDialog(`<form data-form="add-names" class="space-y-4"><h2 class="text-xl font-bold">Guy or girl?</h2>
    <div class="flex gap-2">${button("All guys", "all-gender", SIDES.male.button, 'data-gender="male"')}${button("All girls", "all-gender", SIDES.female.button, 'data-gender="female"')}</div>
    <ul class="divide-y divide-zinc-800 max-h-[50vh] overflow-y-auto">${pasted.names.map((n, i) => `<li class="py-2 flex items-center gap-2 text-sm">
      <div class="grow min-w-0"><p class="font-medium wrap-anywhere">${esc(n.name)}</p><p class="text-xs text-zinc-400">${esc(n.about)} ${n.blacklisted ? '<span class="text-red-400">Blacklisted</span>' : ""}${n.freshman ? '<span class="text-red-300">Possible freshman</span>' : ""}</p></div>
      ${[["male", "Guy"], ["female", "Girl"]].map(([key, label]) => `<button type="button" data-action="one-gender" data-id="${i}" data-gender="${key}" aria-pressed="${n.gender === key}"
        class="rounded-md border px-3 py-1.5 text-xs font-bold uppercase tracking-wide ${n.gender === key ? SIDES[key].picked : "border-zinc-700 bg-zinc-800 text-zinc-300"}">${label}</button>`).join("")}
      ${button("×", "drop-name", "text-zinc-400 hover:text-white px-2", `data-id="${i}" aria-label="Leave out ${esc(n.name)}"`)}</li>`).join("")}</ul>
    <p data-dialog-error role="alert" class="hidden text-sm text-red-400"></p>
    <div class="flex gap-2 items-center"><button class="${PRIMARY}" ${left || !pasted.names.length ? "disabled" : ""}>Add ${pasted.names.length}</button>${button("Cancel", "close-dialog")}
      ${left ? `<span class="text-sm text-zinc-400">${left} left to pick</span>` : ""}</div></form>`);
}

/* ---------- Your groups ---------- */

const groupsHtml = () => `<p class="text-sm text-zinc-400 mb-4">Save people you often bring, then add them all to a party at once. Only you can see these.</p>
  ${button("+ New group", "new-group", PRIMARY)}
  <ul class="space-y-3 mt-5">${state.data.groups.map((g) => `<li class="${CARD}"><div class="flex flex-wrap gap-2 items-center mb-2">
    <h2 class="font-bold grow wrap-anywhere">${esc(g.name)}</h2>${button("Add people", "add-to-group", SMALL, `data-id="${g.id}"`)}${button("Rename", "rename-group", SMALL, `data-id="${g.id}"`)}</div>
    ${g.members.length ? `<ul class="text-sm divide-y divide-zinc-800">${g.members.map((m) => `<li class="py-1.5 flex gap-3"><span class="grow wrap-anywhere">${esc(m.name)}</span>
      <span class="${SIDES[m.gender].text}">${SIDES[m.gender].one}</span>${button("Remove", "remove-member", `${LINK} text-xs`, `data-id="${m.id}"`)}</li>`).join("")}</ul>`
      : '<p class="text-sm text-zinc-400">No one in it yet.</p>'}</li>`).join("") || `<li class="${CARD} text-zinc-400">No groups yet.</li>`}</ul>`;

/* ---------- Page ---------- */

// Draw the tabs and whatever is open. New members only get Events.
export function render() {
  const { data } = state;
  const tabs = [["parties", "Events"], ...(data.view_only ? [] : [["sober", "Sober Duty"], ["payments", "Payments"]]), ...(data.can_add ? [["groups", "Your Groups"]] : []), ...setupTabs(data)];
  if (!tabs.some(([key]) => key === state.tab)) state.tab = "parties";
  tabsEl.innerHTML = tabs.map(([key, label]) => tabButton(key, label, key === state.tab)).join("");
  // The address remembers the party, so reloading at the door comes back to it.
  history.replaceState(null, "", state.party ? `#party-${state.party.id}${door ? "-door" : ""}` : location.pathname);
  if (state.party) view.innerHTML = partyHtml();
  else view.innerHTML = { parties: homeHtml, groups: groupsHtml, payments: paymentsHtml, sober: soberHtml, ...Object.fromEntries(setupTabs(data).map(([key, , html]) => [key, html])) }[state.tab]();
}

// Go to another tab, checking for unsaved shifts first.
async function openTab(tab) {
  if (unsavedShifts() && !confirm("Leave without saving the shifts?")) return;
  state.tab = tab;
  state.party = null;
  door = false;
  await refresh();
  await setupActions.start(tab);
  render();
}

const setFlag = (id, path, on, success) => change(() => send("PUT", `/parties/${id}/${path}`, { on }), success);
const party = (id) => state.data.parties.find((p) => p.id === id);
const guest = (id) => state.guests.find((g) => g.id === id);

runPage({
  openTab,
  actions: {
    ...setupActions,
    ...paymentActions,
    ...soberActions,
    async "open-party"(id) {
      state.party = { id };
      search = "";
      door = false;
      try {
        await loadGuests();
      } catch (error) {
        state.party = null;
        throw error;
      }
      state.tab = "parties";
      showMessage("");
      render();
      window.scrollTo(0, 0);
    },
    "close-party": () => openTab("parties"),
    "add-party": () => dialogForm("party", "Add event", partyFields()),
    "edit-party": (id) => dialogForm("party", "Edit event", partyFields(party(id)), { id, remove: "delete-party" }),
    "delete-party": (id) => confirm(`Delete ${party(id).name}? Its guest list, check-ins and shifts are deleted too. This can't be undone. You can archive it instead.`)
      && change(() => send("DELETE", `/parties/${id}`), "Event deleted."),
    "toggle-archive": (id) => setFlag(id, "archived", !party(id).archived),
    "check-in": (id) => afterGuests(() => send("POST", `/guests/${id}/check-in`), `Checked in ${guest(id).name}.`),
    "undo-check-in": (id) => confirm(`Undo the check-in for ${guest(id).name}?`) && afterGuests(() => send("POST", `/guests/${id}/undo-check-in`)),
    "approve-guest": (id) => afterGuests(() => send("POST", `/guests/${id}/approve`), `Approved ${guest(id).name}.`),
    "remove-guest": (id) => confirm(`Remove ${guest(id).name} from this party?`) && afterGuests(() => send("DELETE", `/guests/${id}`), "Removed."),
    vouch: () => dialogForm("vouch", "Vouch for someone", `${field("Guest's name", "name", "", 'required maxlength="100" autocomplete="off"')}
      ${field("4-digit vouch code", "code", "", 'required inputmode="numeric" maxlength="4" pattern="[0-9]{4}" type="password" autocomplete="off"')}
      ${choice("Guy or girl", "gender", [{ key: "female", label: "Girl" }, { key: "male", label: "Guy" }])}`, { save: "Let them in" }),
    "set-code": () => dialogForm("code", "Set vouch code", `<p class="text-sm text-zinc-400">The front door needs this code to let in someone who isn't on the list.</p>
      ${field("4-digit code", "code", "", 'required inputmode="numeric" maxlength="4" pattern="[0-9]{4}" autocomplete="off"')}`),
    "paste-guests": () => pasteDialog(),
    "all-gender": (_, el) => { pasted.names.forEach((n) => { n.gender = el.dataset.gender; }); genderDialog(); },
    "one-gender": (id, el) => { pasted.names[id].gender = el.dataset.gender; genderDialog(); },
    "drop-name": (id) => { pasted.names.splice(id, 1); genderDialog(); },
    async "add-group-guests"(id) {
      const group = state.data.groups.find((g) => g.id === id);
      const on = new Set(state.guests.map((g) => g.name.toLowerCase()));
      const fresh = group.members.filter((m) => !on.has(m.name.toLowerCase()));
      if (!fresh.length) throw new Error(`Everyone in ${group.name} is already on the list.`);
      await addGuests(fresh.map(({ name, gender }) => ({ name, gender })));
    },
    "new-group": () => dialogForm("my-group", "New group", field("Group name", "name", "", 'required maxlength="60"')),
    "rename-group": (id) => dialogForm("my-group", "Rename group", field("Group name", "name", state.data.groups.find((g) => g.id === id).name, 'required maxlength="60"'), { id, remove: "delete-group" }),
    "delete-group": (id) => confirm("Delete this group?") && change(() => send("DELETE", `/groups/${id}`), "Group deleted."),
    "add-to-group": (id) => pasteDialog(id),
    "remove-member": (id) => change(() => send("DELETE", `/groups/members/${id}`)),
  },
  changes: {
    ...setupChanges,
    ...paymentChanges,
    ...soberChanges,
    "open-list": (el) => setFlag(Number(el.dataset.party), "open", el.checked, el.checked ? "The list is open." : "The list is closed."),
    door(el) {
      if (state.party.is_open) {
        el.checked = false;
        throw new Error("Close the guest list before using front door mode.");
      }
      door = el.checked;
      render();
    },
  },
  forms: {
    ...setupForms,
    ...paymentForms,
    ...soberForms,
    party: (form) => change(() => saveParty(form), "Event saved."),
    "add-guest": (form, submitter) => {
      const name = form.elements.namedItem("name").value.trim();
      if (!submitter?.value || !state.data.can_add) return; // Pressing Enter just searches.
      if (!name) throw new Error("Type the guest's name first.");
      return addGuests([{ name, gender: submitter.value }]);
    },
    async "read-names"(form) {
      const names = readNames(values(form).names);
      if (!names.length) throw new Error("Paste at least one name.");
      if (names.length > 300) throw new Error("Paste up to 300 names at a time.");
      const found = await send("POST", "/lookup", { names });
      pasted.names = names.map((name, i) => ({ ...found[i], name }));
      genderDialog();
    },
    async "add-names"() {
      const people = pasted.names.map(({ name, gender }) => ({ name, gender }));
      if (!pasted.groupId) return addGuests(people);
      await change(() => send("POST", `/groups/${pasted.groupId}/members`, { members: people }), ({ added }) => `Added ${plural(added, "person", "people")}.`);
    },
    vouch: (form) => afterGuests(() => send("POST", `/parties/${state.party.id}/vouch`, values(form)), `${values(form).name} is checked in.`),
    code: (form) => change(() => send("PUT", `/parties/${state.party.id}/vouch-code`, values(form)), "Vouch code saved."),
    "my-group": (form) => change(() => send(form.dataset.id ? "PUT" : "POST", `/groups${form.dataset.id ? `/${form.dataset.id}` : ""}`, values(form)), "Group saved."),
  },
});

// Enter in the search box shouldn't add anyone by accident.
view.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[data-search]")) e.preventDefault(); });
view.addEventListener("input", (e) => {
  if (e.target.matches("[data-find-payment]")) searchPayments(e.target.value);
  if (!e.target.matches("[data-search]") || !state.party) return;
  search = e.target.value;
  updateLists();
  warnAbout(search);
});

// Several people can work the door at once, so keep the list up to date.
setInterval(async () => {
  if (!door || document.hidden || dialog.open) return;
  const id = state.party.id;
  await loadGuests().catch(() => {});
  if (state.party?.id === id) updateLists();
}, 8000);

// Open the page, going back to the party in the address if there is one.
async function start() {
  await refresh();
  const [, id, atDoor] = location.hash.match(/^#party-(\d+)(-door)?$/) ?? [];
  if (id && party(Number(id))) {
    state.party = { id: Number(id) };
    await loadGuests();
    door = Boolean(atDoor) && !state.party.is_open && state.data.is_chair;
  }
  render();
}

start().catch((error) => {
  view.innerHTML = "";
  showMessage(error.message, true);
});

